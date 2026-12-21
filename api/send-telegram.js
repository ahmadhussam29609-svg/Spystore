// /api/send-telegram — hantar notifikasi ke Telegram owner. HANYA admin.
const { requireAdmin } = require('./_lib/auth');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;

  const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
  const chatId = process.env.TELEGRAM_CHAT_ID || '';
  if (!botToken || !chatId) return res.status(500).json({ error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID missing.' });

  const text = String(req.body?.text || 'New order received on SPYSTORE.').slice(0, 4000);
  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text })
    });
    const tgJson = await tgRes.json();
    if (!tgJson.ok) {
      console.error('[send-telegram]', tgJson.description);
      return res.status(502).json({ error: tgJson.description || 'Telegram API error' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[send-telegram] error:', e.message);
    return res.status(502).json({ error: 'Failed to reach Telegram API.' });
  }
};
