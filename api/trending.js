const TMDB_KEY = process.env.TMDB_API_KEY || '';

const APP_META = {
  netflix: { id: 'netflix', label: 'Netflix', price: 18 },
  disney: { id: 'disney', label: 'Disney+', price: 16 },
  hbomax: { id: 'hbomax', label: 'HBO Max', price: 16 },
  primevideo: { id: 'primevideo', label: 'Prime Video', price: 10 }
};

const PROVIDER_MAP = {
  8: 'netflix',
  1796: 'netflix',
  337: 'disney',
  122: 'disney',
  390: 'disney',
  1899: 'hbomax',
  384: 'hbomax',
  118: 'hbomax',
  119: 'primevideo',
  9: 'primevideo',
  10: 'primevideo'
};

// TMDB/JustWatch hampir tiada data Disney+ untuk Malaysia — guna katalog Disney+ negara
// Asia Tenggara terdekat sebagai anggaran; AS hanya sandaran terakhir.
const REGION_BY_APP = { disney: ['SG', 'ID', 'TH', 'PH', 'US'] };

async function pickRegion(regions, provStr, startKey, dayKey) {
  for (const r of regions) {
    const u = `https://api.themoviedb.org/3/discover/tv?api_key=${encodeURIComponent(TMDB_KEY)}&watch_region=${r}&with_watch_providers=${provStr}&with_watch_monetization_types=flatrate&first_air_date.gte=${startKey}&first_air_date.lte=${dayKey}&page=1`;
    const j = await fetchJsonSafe(u);
    if (j && j.total_results >= 10) return r;
  }
  return regions[regions.length - 1];
}

const PROVIDER_IDS_BY_APP = {
  netflix: '8|1796',
  disney: '337|122|390',
  hbomax: '1899|384|118',
  primevideo: '119|9|10'
};

function getTodayKeyMY() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
  } catch (e) {
    return new Date().toISOString().slice(0, 10);
  }
}

// Tetingkap "baharu": 12 bulan terakhir (tidak lagi ditetapkan pada tahun 2026)
function getWindowStartKey(todayKey, days = 365) {
  const d = new Date(`${todayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function isReleasedInWindow(relDateStr, todayKey, startKey, statusStr = '') {
  const s = String(relDateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  if (s < startKey || s > todayKey) return false;
  const st = String(statusStr || '').toLowerCase();
  if (st && (st.includes('planned') || st.includes('production') || st.includes('rumored'))) return false;
  return true;
}

async function fetchJsonSafe(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  }
}

function mapTmdbRawItem(item, mType, appId, dayKey, extraFlags = {}) {
  const title = item.title || item.name || 'Untitled';
  const rel = item.release_date || item.first_air_date || '';
  const year = rel ? rel.slice(0, 4) : '-';
  const origLang = String(item.original_language || '').toLowerCase();
  const isKdrama = mType === 'tv' && origLang === 'ko';
  const rating = typeof item.vote_average === 'number' && item.vote_average > 0 ? item.vote_average.toFixed(1) : 'N/A';
  const popScore = Math.round(item.popularity || 50);

  return {
    id: item.id,
    title,
    year,
    releaseDate: rel,
    mediaType: mType === 'tv' ? 'SERIES' : 'MOVIE',
    platformId: appId,
    platformLabel: APP_META[appId]?.label || 'Netflix',
    platforms: [{ id: appId, label: APP_META[appId]?.label || 'Netflix' }],
    price: APP_META[appId]?.price || 18,
    rating,
    popularity: popScore,
    dailySearchScore: popScore,
    day: dayKey,
    isNew: true,
    isKdrama,
    isRewatched: Boolean(extraFlags.isRewatched || popScore >= 80),
    isOnlyOn: Boolean(extraFlags.isOnlyOn),
    estimated: Boolean(REGION_BY_APP[appId]),
    overview: (item.overview || `${title} (${year}) — streaming on ${APP_META[appId]?.label || 'Platform'}.`).trim(),
    poster: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : '',
    backdrop: item.backdrop_path ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}` : ''
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  // Cache di CDN Vercel selama 1 jam — elak ~76 panggilan TMDB bagi setiap pelawat
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');

  const dayKey = getTodayKeyMY();
  const startKey = getWindowStartKey(dayKey);

  if (!TMDB_KEY) {
    return res.status(200).json({ day: dayKey, items: [], byApp: {}, categories: {} });
  }

  try {
    const appKeys = Object.keys(APP_META);
    const byApp = {};
    const allValidated = [];

    await Promise.all(appKeys.map(async (appId) => {
      const provStr = encodeURIComponent(PROVIDER_IDS_BY_APP[appId]);
      const wRegion = REGION_BY_APP[appId] ? await pickRegion(REGION_BY_APP[appId], provStr, startKey, dayKey) : 'MY';
      const baseMov = `https://api.themoviedb.org/3/discover/movie?api_key=${encodeURIComponent(TMDB_KEY)}&watch_region=${wRegion}&with_watch_providers=${provStr}&with_watch_monetization_types=flatrate|free&primary_release_date.gte=${startKey}&primary_release_date.lte=${dayKey}&language=en-US`;
      const baseTv = `https://api.themoviedb.org/3/discover/tv?api_key=${encodeURIComponent(TMDB_KEY)}&watch_region=${wRegion}&with_watch_providers=${provStr}&with_watch_monetization_types=flatrate|free&first_air_date.gte=${startKey}&first_air_date.lte=${dayKey}&language=en-US`;

      const [movPop, movNew, tvPop, tvNew, kdPop] = await Promise.all([
        fetchJsonSafe(`${baseMov}&sort_by=popularity.desc&vote_count.gte=5&page=1`),
        fetchJsonSafe(`${baseMov}&sort_by=primary_release_date.desc&vote_count.gte=5&page=1`),
        fetchJsonSafe(`${baseTv}&sort_by=popularity.desc&vote_count.gte=5&page=1`),
        fetchJsonSafe(`${baseTv}&sort_by=first_air_date.desc&vote_count.gte=3&page=1`),
        fetchJsonSafe(`${baseTv}&with_original_language=ko&sort_by=popularity.desc&vote_count.gte=5&page=1`)
      ]);

      const filterValid = (arr, mType, flags = {}) => {
        const out = [];
        const seen = new Set();
        for (const raw of (Array.isArray(arr) ? arr : [])) {
          if (!raw || !raw.id || seen.has(raw.id)) continue;
          if (!raw.poster_path) continue; // Ensure real poster image exists!
          const rel = raw.release_date || raw.first_air_date || '';
          if (!isReleasedInWindow(rel, dayKey, startKey)) continue;
          seen.add(raw.id);
          out.push(mapTmdbRawItem(raw, mType, appId, dayKey, flags));
        }
        return out;
      };

      const movies = filterValid(movPop?.results, 'movie');
      const newMovies = filterValid(movNew?.results, 'movie');
      const series = filterValid(tvPop?.results, 'tv');
      const newSeries = filterValid(tvNew?.results, 'tv');
      const kdrama = filterValid(kdPop?.results, 'tv').filter(x => x.isKdrama);

      const combinedMap = new Map();
      [...series, ...movies, ...kdrama, ...newSeries, ...newMovies].forEach(it => {
        if (!combinedMap.has(`${it.mediaType}-${it.id}`)) {
          combinedMap.set(`${it.mediaType}-${it.id}`, it);
        }
      });
      const allAppItems = Array.from(combinedMap.values());

      // Check true exclusivity ("Only On Platform") via watch providers
      const onlyOnCandidates = allAppItems.slice(0, 14);
      const onlyOnVerified = [];
      await Promise.all(onlyOnCandidates.map(async (it) => {
        const mType = it.mediaType === 'SERIES' ? 'tv' : 'movie';
        const wp = await fetchJsonSafe(`https://api.themoviedb.org/3/${mType}/${it.id}/watch/providers?api_key=${encodeURIComponent(TMDB_KEY)}`);
        const myObj = wp?.results?.[wRegion] || {};
        const flat = [...(Array.isArray(myObj.flatrate) ? myObj.flatrate : []), ...(Array.isArray(myObj.free) ? myObj.free : [])];
        const mappedApps = new Set();
        for (const p of flat) {
          const a = PROVIDER_MAP[p.provider_id];
          if (a) mappedApps.add(a);
        }
        if (mappedApps.size === 1 && mappedApps.has(appId)) {
          onlyOnVerified.push({ ...it, isOnlyOn: true });
        }
      }));

      const popcorn = movies.slice().sort((a, b) => ((Number(b.rating) || 0) * 10 + b.popularity) - ((Number(a.rating) || 0) * 10 + a.popularity)).slice(0, 10);
      const rewatched = series.slice().sort((a, b) => ((Number(b.rating) || 0) * 10 + b.popularity) - ((Number(a.rating) || 0) * 10 + a.popularity)).slice(0, 10);

      const newReleases = [];
      const seenNew = new Set();
      [...newSeries, ...newMovies, ...series, ...movies].forEach(it => {
        const k = `${it.mediaType}-${it.id}`;
        if (!seenNew.has(k) && newReleases.length < 10) {
          seenNew.add(k);
          newReleases.push(it);
        }
      });

      byApp[appId] = {
        label: APP_META[appId].label,
        price: APP_META[appId].price,
        all: allAppItems.slice(0, 20),
        movies: movies.slice(0, 10),
        series: series.slice(0, 10),
        newMovies: newMovies.slice(0, 10),
        newSeries: newSeries.slice(0, 10),
        newReleases,
        popcorn,
        kdrama: kdrama.slice(0, 10),
        rewatched,
        onlyOn: onlyOnVerified.slice(0, 10)
      };

      allValidated.push(...allAppItems);
    }));

    const dedupeSorted = (list) => {
      const seen = new Set();
      return list
        .filter(it => {
          const k = `${it.mediaType}-${it.id}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => b.popularity - a.popularity);
    };

    const sortedAll = dedupeSorted(allValidated);
    const categories = {
      tv_my: sortedAll.filter(x => x.mediaType === 'SERIES').slice(0, 10),
      movie_my: sortedAll.filter(x => x.mediaType === 'MOVIE').slice(0, 10),
      new_in: sortedAll.slice(0, 10),
      popcorn: sortedAll.filter(x => x.mediaType === 'MOVIE').sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)).slice(0, 10),
      kdrama: sortedAll.filter(x => x.isKdrama).slice(0, 10),
      rewatched: sortedAll.filter(x => x.mediaType === 'SERIES').sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)).slice(0, 10),
      only_on: sortedAll.filter(x => x.isOnlyOn).slice(0, 10)
    };

    const heroItems = sortedAll
      .filter(x => x.backdrop || x.poster)
      .slice(0, 6)
      .map((it, i) => ({ ...it, rank: i + 1 }));

    return res.status(200).json({
      day: dayKey,
      items: heroItems,
      byApp,
      categories
    });
  } catch (err) {
    console.error('[trending] error:', err);
    return res.status(500).json({ day: dayKey, items: [], byApp: {}, categories: {} });
  }
};
