// Terjemahan BM yang SUDAH ADA dalam TMDB (tiada servis terjemahan luar).
// Tajuk TIDAK diambil dari terjemahan: tanpa terjemahan BM, TMDB memulangkan tajuk asal
// (cth. tulisan Korea), jadi tajuk kekal versi en-US.

// Sinopsis BM dari `translations` (append_to_response=translations).
// Utamakan ms-MY, kemudian mana-mana ms-*; abaikan teks kosong; null jika tiada.
function overviewMs(translations) {
  const list = translations && Array.isArray(translations.translations) ? translations.translations : [];
  const ms = list.filter(x => x && x.iso_639_1 === 'ms' && x.data && String(x.data.overview || '').trim());
  const best = ms.find(x => x.iso_3166_1 === 'MY') || ms[0];
  return best ? String(best.data.overview).trim() : null;
}

// ID genre TMDB (nombor) — nama dipaparkan oleh frontend melalui i18n.js.
const genreIdsOf = (genres, max = 3) => (Array.isArray(genres) ? genres : [])
  .map(g => (typeof g === 'object' && g ? g.id : g)).filter(n => Number.isInteger(n)).slice(0, max);

module.exports = { overviewMs, genreIdsOf };
