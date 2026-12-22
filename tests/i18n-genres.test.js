const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { overviewMs, genreIdsOf } = require('../api/_lib/tmdb-i18n');

// Semua ID genre TMDB (filem + TV) dari /genre/movie/list dan /genre/tv/list (en-US).
const TMDB_GENRES = {
  12: 'Adventure', 14: 'Fantasy', 16: 'Animation', 18: 'Drama', 27: 'Horror', 28: 'Action', 35: 'Comedy',
  36: 'History', 37: 'Western', 53: 'Thriller', 80: 'Crime', 99: 'Documentary', 878: 'Science Fiction',
  9648: 'Mystery', 10402: 'Music', 10749: 'Romance', 10751: 'Family', 10752: 'War', 10759: 'Action & Adventure',
  10762: 'Kids', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk',
  10768: 'War & Politics', 10770: 'TV Movie'
};
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/js/i18n.js'), 'utf8'), ctx);
const { en, ms } = ctx.window.SPY_I18N;

test('semua ID genre TMDB ada nama EN dan terjemahan BM', () => {
  for (const [id, name] of Object.entries(TMDB_GENRES)) {
    assert.equal(en[`genre.${id}`], name, `EN genre.${id}`);
    assert.ok(ms[`genre.${id}`], `BM genre.${id} (${name}) tiada`);
  }
  assert.equal(ms['genre.28'], 'Aksi');
  assert.equal(ms['genre.878'], 'Sains Fiksyen');
  assert.equal(ms['genre.10765'], 'Sains Fiksyen & Fantasi');
  assert.equal(ms['genre.10766'], 'Drama Bersiri');
  assert.equal(ms['genre.37'], 'Koboi');
});

test('teks UI musim, minit, akan datang ada dalam kedua-dua bahasa', () => {
  for (const k of ['title.seasons', 'title.minutes', 'watch.upcoming', 'title.noOverview']) {
    assert.ok(en[k] && ms[k] && en[k] !== ms[k], k);
  }
});

test('overviewMs: utamakan ms-MY, abaikan teks kosong, null jika tiada', () => {
  const tr = list => ({ translations: list });
  const e = (c, ov) => ({ iso_639_1: c.split('-')[0], iso_3166_1: c.split('-')[1], data: { overview: ov } });
  assert.equal(overviewMs(tr([e('ms-SG', 'SG'), e('ms-MY', 'MY')])), 'MY');
  assert.equal(overviewMs(tr([e('ms-MY', '   '), e('ms-SG', 'Teks SG')])), 'Teks SG');
  assert.equal(overviewMs(tr([e('ms-MY', '')])), null);
  assert.equal(overviewMs(tr([e('id-ID', 'Bahasa Indonesia'), e('en-US', 'English')])), null);
  assert.equal(overviewMs(undefined), null);
  assert.equal(overviewMs({}), null);
});

test('genreIdsOf: objek genre atau senarai ID, maks 3', () => {
  assert.deepEqual(genreIdsOf([{ id: 80, name: 'Crime' }, { id: 18 }, { id: 35 }, { id: 99 }]), [80, 18, 35]);
  assert.deepEqual(genreIdsOf([10759, 9648]), [10759, 9648]);
  assert.deepEqual(genreIdsOf(null), []);
});
