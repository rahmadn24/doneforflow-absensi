# Template Absensi & Laporan Tim — DoneForFlow

Paket **Absensi & Laporan Tim: setup Rp499rb + Rp199rb/bln** (harga exact perintah Ryan, 18 Des 2026).
Positioning: absensi ini pintu masuk murah; upsell lengkapnya **DoneForFlow HRIS** (dulu KantorKit, nama dibuang 18 Des 2026) untuk data karyawan, absensi, cuti, dan workflow. Payroll/BPJS/PPh 21 di HRIS **belum ada** dan tidak dijanjikan.
Absensi karyawan siap pasang klien: **check-in/out PIN + lokasi opsional, izin/sakit/cuti, dashboard owner, rekap lembur + ekspor CSV, koreksi beralasan + audit, laporan harian WhatsApp, kelola tim & shift**.

**Backend nyata (v2, 18 Des 2026): Node + SQLite persisten per klien — tidak ada lagi data di browser/localStorage.**
Mengikuti `ARSITEKTUR-SCALABLE.md` platform: 1 klien = 1 instance + 1 volume SQLite, satu `client_id`,
event kontrak v1, health endpoint, export data milik klien. Zero dependency (Node ≥ 22 bawaan:
`node:http`, `node:sqlite`, scrypt/HMAC) — tidak ada `npm install`, RAM idle kecil, cap compose 192MB.

Demo contoh: **Kopi Senja** (kedai kopi fiktif Bandung, 8 karyawan contoh, PIN demo `1234`) — semua nama, nomor WhatsApp, dan riwayat kehadiran di demo adalah contoh berlabel, wajib diganti data asli klien sebelum live. Template ini tidak mengarang testimoni/angka untuk klien.

## Isi paket (scope tetap)

- Check-in/out karyawan pakai PIN pribadi dari HP (tanpa install aplikasi), status tepat waktu/terlambat otomatis vs jam shift + toleransi — **PIN diverifikasi & ter-hash (scrypt) di server**, 5× salah terkunci 5 menit (+ kunci global anti ganti IP), PIN lemah (1234/berulang) ditolak saat dibuat/direset
- Lokasi check-in/out opsional sebagai bukti kehadiran (toggle di modal, izin browser; koordinat hanya tampil untuk owner, tidak pernah di bootstrap publik)
- Izin, sakit & cuti tercatat dengan catatan, langsung masuk laporan owner
- Dashboard owner **terkunci login password owner** (sesi cookie HttpOnly 12 jam): hadir x/y, terlambat, belum check-in (+ tombol ingatkan via WhatsApp), jam kerja, grafik kehadiran 7 hari, aktivitas terakhir
- Rekap per periode (hari ini / 7 hari / 30 hari / bulan ini / rentang tanggal dari UI): hadir, terlambat (kali + total menit), izin/sakit/cuti terpisah, tanpa catatan, total jam, **lembur tercatat** (jam kerja di atas durasi shift, belum potong istirahat), rata-rata jam masuk + **ekspor CSV dari server** anti formula-injection buat hitung gaji
- Laporan harian format WhatsApp dibuat server dari data yang sama dengan rekap (kirim manual 1 klik / salin teks; pengiriman terjadwal otomatis mengikuti gateway WhatsApp resmi yang disepakati)
- Kelola tim (owner): tambah karyawan, reset PIN, aktif/nonaktif, **atur jam shift + toleransi sendiri**, **koreksi catatan absensi dari UI Rekap dengan alasan wajib** + riwayat audit terbaca owner (sebelum → sesudah + alasan)
- Sinkron antar perangkat: semua HP membaca/menulis server yang sama; jam & tanggal mengikuti timezone bisnis klien, bukan perangkat
- Dipasang dengan nama, outlet, dan data tim bisnis klien; responsif desktop + mobile

Di luar scope (custom quote terpisah): absensi selfie + geofencing outlet (lokasi opsional sudah termasuk, tanpa penegakan radius), hitung gaji/lembur berbayar & slip gaji otomatis, multi-outlet laporan terpisah per cabang, integrasi mesin fingerprint, jadwal shift per hari per karyawan (roster).

Biaya bulanan Rp199rb mencakup: hosting, SSL, pemeliharaan, cadangan data, dan dukungan. Domain/subdomain milik klien atau subdomain DoneForFlow (disepakati saat pemasangan).

## Menjalankan

```bash
# Demo (seed Kopi Senja, PIN karyawan 1234; password owner dicetak sekali saat DB pertama dibuat
# bila OWNER_PASSWORD tidak diisi)
npm start                      # http://127.0.0.1:8812

# Produksi per klien (Docker, di belakang Caddy/HTTPS)
cp .env.example .env           # isi CLIENT_ID, INTEGRATION_SECRET, OWNER_PASSWORD, BRAND, dst
# DEMO_SEED=false wajib untuk klien asli
docker compose up -d --build
curl http://127.0.0.1:8812/health

npm test                       # QA backend 17 kasus (PIN, auth, koreksi+audit, lembur, lokasi, CSRF, event HMAC, restart)
node qa/run-qa.mjs             # QA browser real-case desktop+mobile + screenshot qa/audit2-*.png
npm run backup                 # backup SQLite satu file ke backups/ (VACUUM INTO)
```

## Cara pasang klien (checklist DevOps/engineer)

1. Provisioning platform menghasilkan `client_id` (`cli_<slug>_<8hex>`) + `INTEGRATION_SECRET` per klien; salin folder ini per klien, isi `.env` dari `.env.example` (jangan commit `.env`).
2. `DEMO_SEED=false`, `OWNER_PASSWORD` kuat (atau kosongkan: server generate & cetak sekali di log pertama), `BRAND/OUTLET/OWNER_NAME/OWNER_WHATSAPP/TIMEZONE/TOLERANCE_MIN` sesuai klien, `COOKIE_SECURE=true` + `TRUST_PROXY=true` di belakang HTTPS.
3. Tambah karyawan asli + PIN unik per karyawan lewat halaman Kelola Tim (login owner) — PIN langsung ter-hash server, tidak pernah tampil lagi. Shift bawaan pagi 07:00–15:00 / siang 14:00–22:00 / full 09:00–17:00.
4. (Opsional integrasi) `EVENT_WEBHOOK_URL` ke penerima event modul lain (mis. CRM `/api/events`): server mengirim event `attendance.daily` kontrak v1 bertanda tangan HMAC `x-dff-signature` tiap `REPORT_TIME` (default 21:00 waktu klien), retry backoff dari outbox, idempoten per tanggal.
5. Deploy di belakang reverse-proxy HTTPS (Caddy): port container hanya bind `127.0.0.1`, volume `absensi-data` = SQLite klien itu saja. Backup terjadwal: `npm run backup` / salin volume; klien berhenti = arsip satu folder.
6. QA sebelum live (wajib, lihat `QA.md`): `npm test` hijau, check-in tepat waktu & terlambat, check-out, izin/sakit, PIN salah ditolak + lockout, dashboard terkunci tanpa login, rekap & CSV cocok, laporan ke nomor owner asli, restart container data tetap, desktop 1440 + mobile 390, tidak ada sisa data demo (cari "contoh", "Kopi Senja", "1234", "6281234567").
7. Serah terima: latih owner 15 menit (login, dashboard, rekap, kelola tim, reset PIN), bagikan link absensi ke karyawan + PIN masing-masing secara pribadi.

## API ringkas

| Endpoint | Auth | Fungsi |
|---|---|---|
| `GET /health` | publik | status, `client_id`, versi, db |
| `GET /api/bootstrap` | publik | brand/shift/status hari ini (tanpa PIN & nomor HP) |
| `POST /api/attendance/pin` | PIN karyawan | verifikasi PIN server → token aksi 15 mnt sekali pakai |
| `POST /api/attendance/action` | token PIN | `in` / `out` / `izin` / `sakit` + catatan |
| `POST /api/owner/login` · `logout` | password owner | sesi cookie HttpOnly 12 jam, lockout 5× salah |
| `GET /api/owner/dashboard` · `rekap` · `report` | owner | KPI+grafik, rekap periode, teks laporan WA |
| `GET/POST/PATCH /api/owner/employees[/:id]` | owner | kelola tim, reset PIN, aktif/nonaktif |
| `POST /api/owner/attendance/correct` | owner | koreksi catatan, alasan wajib (audit sebelum→sesudah) |
| `PUT /api/owner/settings` · `GET /api/owner/audit` | owner | jam shift + toleransi / riwayat audit |
| `GET /api/owner/export.csv` · `export.json` | owner | ekspor rekap CSV / seluruh data klien (tanpa hash PIN) |
| `GET /api/owner/events` · `POST /api/owner/events/daily` | owner | status outbox / buat event `attendance.daily` v1 |

Keamanan: PIN & password owner scrypt+salt, perbandingan timing-safe, rate-limit/lockout per karyawan+IP dan global, cek Origin (CSRF) + content-type JSON untuk semua mutasi API,
token sesi tersimpan ter-hash, security header + CSP, body limit, error JSON terstruktur,
audit log aksi owner/absensi, secret tidak pernah ke browser/Git.

## Struktur

```
index.html            <- 7 view: Absen, Login Owner, Dashboard, Rekap, Laporan, Kelola Tim, Paket
assets/app.js         <- frontend ke API server (tanpa penyimpanan browser)
assets/styles.css      <- design system DoneForFlow (token warna brand)
server/app.mjs         <- backend Node+SQLite: auth, absensi, rekap, laporan, event v1, export, health
server/index.mjs       <- entrypoint (cetak password owner awal sekali bila digenerate)
server/seed-demo.json  <- data contoh demo berlabel (hanya DEMO_SEED=true)
tests/backend.test.mjs <- QA backend 13 kasus (npm test)
scripts/backup.mjs     <- backup SQLite satu file
Dockerfile, docker-compose.yml, .env.example
DESIGN.md / QA.md      <- keputusan gate + bukti QA (screenshot di qa/)
```

## Gate produksi (aturan DoneForFlow)

Product Design (UI/UX owner) → copywriter → software engineer → QA terpisah → DevOps deploy.
Keputusan desain, copy, dan hasil QA template ini dicatat di `DESIGN.md` dan `QA.md`.
Belum deploy publik: demo berjalan lokal; deploy = keputusan DevOps/Ryan (subdomain demo).
