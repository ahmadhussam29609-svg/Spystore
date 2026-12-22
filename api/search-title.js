// /api/search-title?q=...&region=MY — cari filem/siri dan platform tontonan.
const TMDB_KEY = process.env.TMDB_API_KEY || '';
const TMDB = 'https://api.themoviedb.org/3';

const { providersFor, verifyDisney, cacheDb } = require('./_lib/providers');

const BLOCKED = ['fan film', 'fan-made', 'fanmade', 'parody', 'making of', 'behind the scenes', 'featurette', 'deleted scenes', 'gag reel', 'bloopers'];
// Entri "pembungkus" (cth. "Sinopsis Polis Evo 3", "Polis Evo 3 Review") ialah salinan sampah tajuk lain.
const WRAPPER_WORDS = ['sinopsis', 'synopsis', 'ulasan', 'review', 'reviews', 'trailer', 'teaser', 'recap', 'reaction',
  'explained', 'summary', 'ringkasan', 'official', 'filem', 'cerita'];
const WRAPPER_RE = new RegExp(`\\b(${WRAPPER_WORDS.join('|')})\\b`, 'g');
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

const titleOf = r => r.title || r.name || '';
const stripWrappers = t => compact(String(t || '').toLowerCase().replace(WRAPPER_RE, ' '));

// Buang salinan sampah: tajuknya = tajuk calon lain + perkataan pembungkus sahaja, dan undiannya
// tidak lebih banyak (dan < 5). Tajuk sah yang serupa (cth. "Polis Evo" vs "Polis Evo 3") tidak terjejas.
function dropWrapperDuplicates(list) {
  return list.filter(a => {
    const own = compact(titleOf(a));
    const stripped = stripWrappers(titleOf(a));
    if (!stripped || stripped === own || (a.vote_count || 0) >= 5) return true;
    return !list.some(b => b !== a && compact(titleOf(b)) === stripped && (b.vote_count || 0) >= (a.vote_count || 0));
  });
}

async function tmdb(path, params = {}) {
  const u = new URL(TMDB + path);
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u.toString());
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}

const { hit } = require('./_lib/ratelimit');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  const q = String(req.query.q || '').trim().slice(0, 100);
  const region = /^[A-Z]{2}$/i.test(String(req.query.region || '')) ? String(req.query.region).toUpperCase() : 'MY';

  if (!q) return res.status(200).json({ items: [] });
  if (!TMDB_KEY) return res.status(503).json({ items: [], error: 'TMDB_API_KEY is not configured.' });
  // Had kadar: 30 carian / 10 minit setiap IP (carian sama sudah di-cache CDN, jadi ini hanya carian baharu)
  const rl = await hit(await cacheDb(), 'search', req, { limit: 30, windowSec: 600 });
  if (!rl.ok) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', String(rl.retryAfter));
    return res.status(429).json({ items: [], error: 'Too many searches. Please wait a few minutes.' });
  }

  try {
    const pages = await Promise.all([1, 2].map(page =>
      tmdb('/search/multi', { query: q, include_adult: 'false', language: 'en-US', page: String(page) }).catch(() => ({ results: [] }))));
    const maxYear = new Date().getFullYear() + 2;
    const seen = new Set();
    const candidates = pages.flatMap(p => p.results || []).filter(r => {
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
      return true;
    });

    const top = dropWrapperDuplicates(candidates)
      .map(r => ({ r, s: rankScore(r, q) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map(x => x.r);

    const today = new Date().toISOString().slice(0, 10);
    const items = await Promise.all(top.map(async item => {
      const type = item.media_type;
      let d = null;
      try {
        d = await tmdb(`/${type}/${item.id}`, { language: 'en-US', append_to_response: 'watch/providers' });
      } catch (e) {
        console.error('[search-title] details:', e.message);
      }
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
        runtime: (d && (d.runtime || (d.episode_run_time || [])[0])) || null,
        seasons: (d && d.number_of_seasons) || null,
        genres: ((d && d.genres) || []).map(g => g.name).filter(Boolean).slice(0, 3),
        poster: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : '',
        backdrop: item.backdrop_path ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}` : '',
        availableApps: apps,
        otherProviders: others,
        _type: type,
        _tmdbId: item.id
      };
    }));

    await verifyDisney(items);
    for (const it of items) { delete it._type; delete it._tmdbId; }

    return res.status(200).json({ region, items });
  } catch (err) {
    console.error('[search-title] error:', err.message);
    return res.status(502).json({ error: 'Search failed', items: [] });
  }
};

module.exports._test = { rankScore, dropWrapperDuplicates, providersFor, verifyDisney };
