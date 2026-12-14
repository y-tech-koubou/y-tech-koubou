// お問い合わせフォームの送り先（Vercel の関数）。2026-12-14 本人「メールでの問い合わせではなくフォームで」
// 手本: hugtime-hp/app/contact/actions.ts（項目・ボット除けの隠し欄・Resend）
// 環境変数: RESEND_API_KEY（必須）/ CONTACT_TO_EMAIL（届け先・カンマ区切り）/ RESEND_FROM_EMAIL（差出人）
const TO = (process.env.CONTACT_TO_EMAIL || 'ytech.koubou@gmail.com').split(',').map((s) => s.trim()).filter(Boolean);
const FROM = process.env.RESEND_FROM_EMAIL || 'Yテック工房 <noreply@y-tech-koubou.com>';

// 1つの実行環境ごとの簡単な回数制限（同じIPから10分に5通まで）
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 2000) hits.clear();
  return list.length > 5;
}
const ALLOWED_HOSTS = ['www.y-tech-koubou.com', 'y-tech-koubou.com', 'localhost'];
function fromOurSite(req) {
  const src = req.headers.origin || req.headers.referer || '';
  try { const h = new URL(src).hostname; return ALLOWED_HOSTS.includes(h) || h.endsWith('-y-tech-koubou.vercel.app'); } catch { return false; }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'method' }); }

  if (!fromOurSite(req)) return res.status(403).json({ ok: false, error: 'send' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ ok: false, error: 'send' });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim();
  const message = String(body.message ?? '').trim();
  const honeypot = String(body.hp_x7 ?? '').trim();
  const elapsed = Number(body.elapsed ?? 0);

  // ボット除け: 隠し欄が埋まっている・開いてすぐ送られた・経過時間が無い → 成功を装って黙って捨てる
  if (honeypot || !(elapsed >= 2500)) { console.warn('contact: dropped as bot', { honeypot: !!honeypot, elapsed }); return res.status(200).json({ ok: true }); }

  if (!name || !email || !message) return res.status(400).json({ ok: false, error: 'missing' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ ok: false, error: 'email' });
  if (name.length > 100 || message.length > 5000) return res.status(400).json({ ok: false, error: 'toolong' });

  const key = process.env.RESEND_API_KEY;
  if (!key) { console.error('contact: RESEND_API_KEY is not set'); return res.status(500).json({ ok: false, error: 'send' }); }

  const oneLine = (s) => s.replace(/[\r\n]+/g, ' ');
  const text = `Yテック工房のサイト（お問い合わせフォーム）から届きました。
このメールに返信すると、そのまま ${oneLine(email)} 宛てに届きます。

────────────────────────
お名前: ${oneLine(name)}
メールアドレス: ${oneLine(email)}
────────────────────────

${message}
`;

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: TO,
        reply_to: email,
        subject: `【お問い合わせ】${oneLine(name).slice(0, 60)} 様 — Yテック工房`,
        text,
      }),
    });
    if (!r.ok) { console.error('contact: resend', r.status, (await r.text()).slice(0, 300)); return res.status(502).json({ ok: false, error: 'send' }); }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('contact: fetch failed', err && err.message);
    return res.status(502).json({ ok: false, error: 'send' });
  }
};
