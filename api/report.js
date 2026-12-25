// POST /api/report { title, tmdbKey, note? }: butang "Platform salah atau tiada?".
// Dihantar ke Telegram admin dengan pautan terus ke admin.html#availability. Tiada data peribadi disimpan
// (had kadar guna cincangan IP sahaja, dalam api/_lib/ratelimit.js).
const { SITE_URL } = require('./_lib/site');
const { getDb } = require('./_lib/firebase');
const { hit, tooMany } = require('./_lib/ratelimit');
const { sendTelegram, escHtml } = require('./_lib/telegram');

const LIMIT = 5;
const WINDOW_SEC = 600;

function reportText({ title, tmdbKey, note }) {
  const params = new URLSearchParams();
  if (tmdbKey) params.set('key', tmdbKey);
  params.set('title', title);
  const link = `${SITE_URL}/admin.html#availability?${params.toString()}`;
  const tmdbUrl = tmdbKey ? `https://www.themoviedb.org/${tmdbKey.replace('-', '/')}` : '';
  return [
    '<b>LAPORAN PLATFORM | SW2W</b>',
    `Tajuk: <b>${escHtml(title)}</b>${tmdbKey ? ` (${escHtml(tmdbKey)})` : ''}`,
    note ? `Nota: ${escHtml(note)}` : 'Nota: tiada',
    tmdbUrl ? `TMDB: ${escHtml(tmdbUrl)}` : '',
    `Betulkan: <a href="${escHtml(link)}">${escHtml(link)}</a>`
  ].filter(Boolean).join('\n');
}

function parseReport(body) {
  const b = body || {};
  const title = String(b.title || '').trim().slice(0, 200);
  const key = String(b.tmdbKey || '').trim();
  const tmdbKey = /^(movie|tv)-\d{1,9}$/.test(key) ? key : '';
  const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  return { title, tmdbKey, note };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const r = parseReport(body);
  if (!r.title) return res.status(400).json({ error: 'Title is required.' });
  const rl = await hit(getDb(), 'report', req, { limit: LIMIT, windowSec: WINDOW_SEC });
  if (!rl.ok) return tooMany(res, rl.retryAfter, 'Too many reports. Please try again later.');
  const telegram = await sendTelegram(reportText(r));
  // Laporan tidak disimpan di tempat lain, jadi pengguna mesti tahu jika penghantaran gagal.
  if (telegram !== 'sent') return res.status(502).json({ ok: false, error: 'The report could not be delivered. Please try again shortly.' });
  return res.status(200).json({ ok: true, telegram });
};
module.exports._test = { reportText, parseReport, LIMIT, WINDOW_SEC };
