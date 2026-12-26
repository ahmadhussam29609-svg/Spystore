# SW2W (Where to Watch)

Repo GitHub: `ahmadhussam29609-svg/Sw2w` (nama lama: `Spystore`). Jangan cipta repo baharu bernama `Spystore`; pengalihan pautan lama akan terhenti.

Laman web yang memberitahu di platform mana sesuatu filem atau siri boleh ditonton di Malaysia.
Production: https://sw2w.vercel.app (projek Vercel `prj_wdiDDregk5H3z5eAjeR4zde1APs5`, pasukan `team_xXjOJK6m3IxUOQJDTxOP4uvt`).

## Cara bekerja dengan pemilik

- Balas dalam Bahasa Melayu.
- Jangan guna simbol em dash (U+2014) dalam teks, mesej commit atau PR.
- Setiap tugasan: cawangan baharu, satu draf PR, kemudian laporkan. JANGAN merge tanpa kebenaran jelas pemilik untuk PR itu.
- Jangan force-push.
- Jangan minta, cetak atau tampal rahsia (kunci API, token) dalam chat. Kunci disimpan di Vercel atau sebagai network secret environment.
- JANGAN guna sebarang perkhidmatan berbayar. JANGAN naik taraf pelan Movie of the Night. Untuk Movie of the Night, berhenti serta-merta jika dapat 401, 403 atau 429.
- Pelan percuma Movie of the Night: 1,000 permintaan sebulan (had keras). Had kod: 20 (carian) + 12 (Disney+) = 32 sehari. Jangan naikkan jumlahnya melebihi 32.
- Kedai SPYSTORE sudah dibuang. Jangan tambah semula kedai, harga, troli, butang beli, WhatsApp atau Telegram ke halaman awam.

## Nama dalaman yang TIDAK boleh diubah

Nama ini kekal dari zaman SPYSTORE dan masih digunakan oleh data sedia ada:
- Koleksi Firestore `spystore_*`: `spystore_snapshot`, `spystore_viu_index`, `spystore_viu_map`, `spystore_disney_my`, `spystore_motn_my`, `spystore_manual_availability`, `spystore_ratelimit`.
- Kunci localStorage sedia ada.

## Struktur

- `index.html`, `assets/` (css, js, img, brand, vendor): halaman awam, JavaScript tanpa framework.
- `api/`: fungsi Vercel Node.
  - `home.js`: snapshot halaman utama (dibina oleh `_lib/home.js`, disimpan dalam Firestore).
  - `warm.js`: bina semula snapshot. Cron `7 */3 * * *`.
  - `viu-sync.js`: segerak indeks Viu. Cron `23 19 * * *` (03:23 waktu Malaysia).
  - `search-title.js`, `availability.js`, `trending.js`, `report.js`.
  - `title.js` (halaman `/title/movie-123`) dan `sitemap.js` (`/sitemap.xml`), melalui rewrite dalam `vercel.json`.
  - `_lib/`: TMDB, penyedia platform, Viu, Firebase, had kadar, sekatan Movie of the Night (`motn-guard.js`).
- `admin.html`: halaman admin (dilindungi `ADMIN_API_KEY`).
- `tests/`: ujian `node --test`.

## Arahan

```
npm install
npm test
```

Jalankan `npm test` sebelum setiap commit.

## Pembolehubah persekitaran (di Vercel, bukan dalam repo)

`TMDB_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `STREAMING_AVAILABILITY_KEY`, `STREAMING_AVAILABILITY_PROVIDER`, `ADMIN_API_KEY`, `SITE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
Jangan ubah nilai env Vercel tanpa kebenaran.

## Pengesahan selepas merge

- Semak `https://sw2w.vercel.app/api/home`: `builtAt` terkini, setiap senarai platform ada 0 atau 10 tajuk (tiada senarai 1 hingga 9).
- Semak ralat runtime Vercel. Pelan Hobby hanya simpan log selama 1 jam.
- Imej TMDB boleh dapat 403 sementara jika ujian automatik berulang kerana cabaran bot Vercel. Itu bukan pepijat kod.
