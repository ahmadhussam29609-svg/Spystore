const test = require('node:test');
const assert = require('node:assert');
const { dropWrapperDuplicates } = require('../api/search-title')._test;

// Data sebenar TMDB untuk carian "Polis Evo" (22 Dis 2026).
const polisEvo = [
  { media_type: 'movie', id: 362817, title: 'Polis Evo', vote_count: 11 },
  { media_type: 'movie', id: 556801, title: 'Polis Evo 2', vote_count: 10 },
  { media_type: 'movie', id: 1072136, title: 'Polis Evo 3', vote_count: 7 },
  { media_type: 'movie', id: 1728736, title: 'Sinopsis Polis Evo 3', vote_count: 0 }
];

test('"Sinopsis Polis Evo 3" dibuang, filem sebenar kekal', () => {
  assert.deepStrictEqual(dropWrapperDuplicates(polisEvo).map(r => r.id), [362817, 556801, 1072136]);
});

test('tajuk pembungkus tanpa tajuk asal dalam hasil tidak dibuang', () => {
  const list = [{ media_type: 'movie', id: 1, title: 'Sinopsis Polis Evo 3', vote_count: 0 }];
  assert.strictEqual(dropWrapperDuplicates(list).length, 1);
});

test('tajuk pembungkus dengan banyak undian kekal (cth. tajuk sah)', () => {
  const list = [
    { media_type: 'tv', id: 1, name: 'Review', vote_count: 3 },
    { media_type: 'movie', id: 2, title: 'The Review', vote_count: 40 }
  ];
  assert.strictEqual(dropWrapperDuplicates(list).length, 2);
});

test('trailer/review dengan ejaan lain juga dibuang', () => {
  const list = [
    { media_type: 'movie', id: 1, title: 'Mat Kilau', vote_count: 30 },
    { media_type: 'movie', id: 2, title: 'Mat Kilau - Official Trailer', vote_count: 0 },
    { media_type: 'movie', id: 3, title: 'Ulasan Filem Mat Kilau', vote_count: 1 }
  ];
  assert.deepStrictEqual(dropWrapperDuplicates(list).map(r => r.id), [1]);
});
