// Penghantar Telegram ringkas (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID sedia ada) untuk laporan pengguna.
// Terpisah daripada api/orders.js supaya aliran pesanan tidak berubah.
const escHtml = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function sendTelegram(text, { fetchImpl = fetch } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) { console.warn('[telegram] TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID tidak ditetapkan'); return 'off'; }
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { console.error(`[telegram] gagal: HTTP ${r.status}`); return 'failed'; }
    return 'sent';
  } catch (e) {
    console.error('[telegram] ralat:', e.message);
    return 'failed';
  }
}

module.exports = { sendTelegram, escHtml };
