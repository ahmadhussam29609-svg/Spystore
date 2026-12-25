// /api/search-title?q=...&region=MY — cari filem/siri dan platform tontonan.
const TMDB_KEY = process.env.TMDB_API_KEY || '';
const TMDB = 'https://api.themoviedb.org/3';

const { waitUntil } = require('@vercel/functions');
const { providersFor, verifyDisney, cacheDb } = require('./_lib/providers');
const { overviewMs, genreIdsOf } = require('./_lib/tmdb-i18n');
const { loadSources, mergeAvailability, motnFallback } = require('./_lib/availability');

const BLOCKED = ['fan film', 'fan-made', 'fanmade', 'parody', 'making of', 'behind the scenes', 'featurette', 'deleted scenes', 'gag reel', 'bloopers'];
// Entri "sampah" yang meniru tajuk sebenar (cth. "Sinopsis Polis Evo 3"): awalan ini + hampir tiada undian.
const JUNK_PREFIX = /^(sinopsis|synopsis|ulasan|review|recap|trailer|teaser|reaction|explained)\b/i;
const compact = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

function matchScore(item, q) {
  const qc = compact(q);
  let best = 0;
  for (const t of [item.title, item.name, item.original_title, item.original_name]) {
    const tc = compact(t);
    if (!tc || !qc) continue;
    if (tc === qc) best = Math.max(best, 2.5);
    else if (tc.startsWith(qc)) best = Math.max(best, 1.5);
    else if (tc.includes(qc)) best = Math.max(best, 1);
  }
  return best;
}

// Kedudukan: padanan tajuk + populariti sebenar (bilangan undian) — elak tajuk lama yang tidak dikenali mendahului.
function rankScore(item, q) {
  return matchScore(item, q) + 1.5 * Math.log10((item.vote_count || 0) + 1) + Math.log10((item.popularity || 0) + 1);
}

async function tmdb(path, params = {}) {
  const u = new URL(TMDB + path);
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}

// Pendua: jenis sama, tajuk sama (selepas dipadatkan) dan tahun sama (atau satu tiada tahun).
// Simpan entri yang lebih dikenali (undian, kemudian populariti).
function dedupe(list) {
  const fame = r => (r.vote_count || 0) * 1000 + (r.popularity || 0);
  const year = r => String(r.release_date || r.first_air_date || '').slice(0, 4);
  const sorted = list.slice().sort((a, b) => fame(b) - fame(a));
  const kept = [];
  for (const r of sorted) {
    const t = compact(r.title || r.name);
    const dup = kept.some(k => k.media_type === r.media_type && t && compact(k.title || k.name) === t &&
      (!year(k) || !year(r) || year(k) === year(r)));
    if (!dup) kept.push(r);
  }
  return list.filter(r => kept.includes(r));
}

const { hit } = require('./_lib/ratelimit');
const { todayMY, addOfficial } = require('./_lib/home');

// Semakan Movie of the Night (Disney+ dan sandaran) boleh mengambil beberapa saat. Selepas had ini jawapan
// dihantar dengan pending: true, semakan disiapkan di latar (masuk cache) dan pelayar bertanya sekali lagi.
const VERIFY_BUDGET_MS = 1500;
async function within(promise, ms) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); });
  try { return await Promise.race([promise.then(() => true), late]); } finally { clearTimeout(timer); }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
  const q = String(req.query.q || '').trim().slice(0, 100);
  const region = /^[A-Z]{2}$/i.test(String(req.query.region || '')) ? String(req.query.region).toUpperCase() : 'MY';

  if (!q) return res.status(200).json({ items: [] });
  if (!TMDB_KEY) return res.status(503).json({ items: [], error: 'TMDB_API_KEY is not configured.' });
  // Had kadar: 45 carian / 10 minit setiap IP, termasuk semakan kedua pelayar (carian sama sudah di-cache CDN, jadi ini hanya carian baharu)
  const rl = await hit(await cacheDb(), 'search', req, { limit: 45, windowSec: 600 });
  if (!rl.ok) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', String(rl.retryAfter));
    return res.status(429).json({ items: [], error: 'Too many searches. Please wait a few minutes.' });
  }

  try {
    let degraded = false; // sebahagian data TMDB gagal: jawapan tidak boleh di-cache
    const pages = await Promise.all([1, 2].map(page =>
      tmdb('/search/multi', { query: q, include_adult: 'false', language: 'en-US', page: String(page) }).catch(e => { console.error('[search-title] search:', e.message); degraded = true; return null; })));
    if (!pages.some(Boolean)) throw new Error('TMDB tidak tersedia');
    const maxYear = new Date().getFullYear() + 2;
    const seen = new Set();
    const candidates = pages.flatMap(p => (p && p.results) || []).filter(r => {
      if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) return false;
      const key = `${r.media_type}-${r.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      const title = String(r.title || r.name || '').toLowerCase();
      if (!title || BLOCKED.some(b => title.includes(b))) return false;
      const year = parseInt(String(r.release_date || r.first_air_date || '').slice(0, 4), 10);
      if (year > maxYear) return false;
      // Buang entri tanpa poster dan hampir tiada undian (biasanya data sampah)
      if (!r.poster_path && (r.vote_count || 0) < 5) return false;
      if (JUNK_PREFIX.test(String(r.title || r.name || '').trim()) && (r.vote_count || 0) < 5) return false;
      return true;
    });
    const unique = dedupe(candidates);

    const top = unique
      .map(r => ({ r, s: rankScore(r, q) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map(x => x.r);

    const today = todayMY();
    const details = new Map(); // butiran TMDB bagi platform asal tajuk baharu
    const items = await Promise.all(top.map(async item => {
      const type = item.media_type;
      let d = null;
      try {
        d = await tmdb(`/${type}/${item.id}`, { language: 'en-US', append_to_response: 'watch/providers,translations' });
      } catch (e) {
        console.error('[search-title] details:', e.message);
        degraded = true;
      }
      details.set(`${type}-${item.id}`, d);
      const { apps, others } = providersFor(d && d['watch/providers'], region);
      const releaseDate = item.release_date || item.first_air_date || '';
      return {
        id: `${type}-${item.id}`,
        title: item.title || item.name || 'Untitled',
        originalTitle: item.original_title || item.original_name || '',
        year: releaseDate.slice(0, 4) || '',
        releaseDate,
        upcoming: Boolean(releaseDate && releaseDate > today),
        mediaType: type === 'tv' ? 'SERIES' : 'MOVIE',
        rating: item.vote_average > 0 && item.vote_count >= 5 ? item.vote_average.toFixed(1) : '',
        overview: String((d && d.overview) || item.overview || '').trim(),
        overview_ms: overviewMs(d && d.translations),
        runtime: (d && (d.runtime || (d.episode_run_time || [])[0])) || null,
        seasons: (d && d.number_of_seasons) || null,
        genres: ((d && d.genres) || []).map(g => g.name).filter(Boolean).slice(0, 3),
        genreIds: genreIdsOf(d ? d.genres : item.genre_ids),
        poster: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : '',
        backdrop: item.backdrop_path ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}` : '',
        availableApps: apps,
        otherProviders: others,
        unverified: !d, // platform tidak dapat disemak: jangan kata "tiada"
        _type: type,
        _tmdbId: item.id
      };
    }));

    // Gabung sumber: TMDB (di atas), sitemap Viu ('medium' dipaparkan sebagai "Mungkin"), entri manual.
    // Movie of the Night hanya untuk tajuk yang masih tiada platform; kemudian entri manual sekali lagi
    // supaya 'remove' juga menyembunyikan platform dari Movie of the Night.
    const db = await cacheDb();
    const sources = region === 'MY' ? await loadSources(db) : {};
    const checkable = items.filter(it => !it.unverified);
    const merge = it => mergeAvailability(it, it.id, { ...sources, minConfidence: 'medium' });
    const verify = (async () => {
      if (region === 'MY') checkable.forEach(merge);
      await verifyDisney(checkable);
      if (region !== 'MY') return;
      checkable.forEach(merge);
      await motnFallback(checkable, { db });
    })().catch(e => console.error('[search-title] verify:', e.message));
    const pending = !(await within(verify, VERIFY_BUDGET_MS));
    if (pending) waitUntil(verify);

    // Salinan: semakan di latar mungkin masih mengubah item asal.
    const out = items.map(({ _type, _tmdbId, _checked, ...it }) => {
      const copy = { ...it, availableApps: it.availableApps.map(a => ({ ...a })) };
      if (region === 'MY') { merge(copy); addOfficial(copy, details.get(copy.id), () => merge(copy)); }
      if (pending && !_checked && !copy.availableApps.length && !copy.upcoming) copy.unverified = true;
      return copy;
    });
    if (pending || degraded) res.setHeader('Cache-Control', 'no-store');
    // Tajuk baru keluar yang belum disahkan: jangan simpan jawapan lama di CDN.
    else if (out.some(it => it.justReleased || it.availableApps.some(a => a.source === 'official'))) res.setHeader('Cache-Control', 'public, s-maxage=600');
    return res.status(200).json({ region, items: out, ...(pending ? { pending: true } : {}) });
  } catch (err) {
    console.error('[search-title] error:', err.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'Search failed', items: [] });
  }
};

module.exports._test = { rankScore, providersFor, verifyDisney, dedupe, JUNK_PREFIX };
