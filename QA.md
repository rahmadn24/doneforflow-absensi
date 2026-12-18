# QA.md — Template Absensi & Laporan Tim (gate QA terpisah dari pembuat)

Tanggal: 18 Des 2026 · Metode: Chromium headless (screenshot 1440×1100 & 390×844) + Puppeteer-core real-case di server lokal `python3 -m http.server 8812`. Skrip QA dijalankan dari luar repo agar template tetap tanpa dependency.

## Hasil real-case: 35/35 PASS
- Harga exact tampil di sidebar & halaman Paket: **Rp499rb setup + Rp199rb/bln**; CTA WhatsApp berisi harga exact; banner demo + PIN demo 1234 terlihat; brand contoh Kopi Senja; 8 kartu karyawan contoh.
- Jam live berjalan + label zona waktu mengikuti perangkat; tanpa overflow horizontal desktop 1440 & mobile 390.
- Filter shift Siang menyisakan tepat 3 karyawan.
- Modal PIN: PIN salah `9999` ditolak dengan pesan error; PIN benar membuka aksi; check-in tercatat (toast + pill status berubah hadir/terlambat); check-out tersedia lalu status jadi "Sudah pulang".
- Kelola tim: nomor WhatsApp format `08…` ditolak validasi; karyawan baru (Andi Saputra, PIN sendiri) berhasil ditambah (9 aktif); izin dengan catatan tercatat dan masuk laporan; karyawan dinonaktifkan hilang dari grid absen.
- Dashboard owner: KPI hadir/terlambat/belum/jam kerja tampil; grafik tepat 7 batang; daftar belum check-in + tombol ingatkan WA.
- Rekap: 9 baris karyawan aktif; ganti periode 30 hari bekerja; ekspor CSV benar-benar terunduh dan berisi header + nama karyawan.
- Laporan harian: pratinjau gelembung WhatsApp berisi ringkasan hadir, daftar belum check-in, dan izin Andi; link `wa.me` owner terisi teks laporan lengkap.
- Mobile: bottom nav 6 item tampil, modal PIN terbuka dan nyaman disentuh, halaman Paket tanpa overflow.
- Nol console/page error dari aplikasi. Catatan: Google Fonts (Sora/Inter) gagal dimuat di sandbox QA (`ERR_TUNNEL_CONNECTION_FAILED`), screenshot memakai fallback font sistem dan tetap rapi; di perangkat online font brand termuat, offline pun template tetap berfungsi penuh.

## Cacat ditemukan QA visual & sudah diperbaiki
1. Pill status karyawan wrap dua baris ("Hadir sejak / 07:03") dan jam di kanan kartu menduplikasi pill → pill `nowrap`, kanan kartu kini jam shift.
2. Label "Waktu Indonesia Barat" hardcoded padahal jam mengikuti perangkat → label zona waktu kini dinamis dari `Intl` perangkat.
3. Subjudul brand wrap "(contoh)" ke baris kedua di sidebar → dipersingkat "Kedai kopi (contoh)".

## Screenshot bukti (folder qa/)
- `desktop-absen.png`, `desktop-modal-pin.png`, `desktop-owner.png`, `desktop-rekap.png`, `desktop-laporan.png`, `desktop-tim.png`, `desktop-paket.png`, `fullpage-paket.png`
- `mobile-absen.png`, `mobile-owner.png`, `mobile-modal-pin.png`, `mobile-paket.png`

## Belum diuji / catatan jujur
- Mode `apiEndpoint` POST ke server produksi belum diuji end-to-end (demo memakai localStorage); wajib diuji saat pemasangan klien pertama dengan backend asli, termasuk sinkron antar perangkat dan laporan terjadwal pagi/malam.
- Kirim laporan WhatsApp di demo membuka `wa.me` nomor contoh; pengiriman otomatis terjadwal adalah pekerjaan backend pemasangan klien, bukan template statis ini.
- Halaman Kelola Tim/Dashboard Owner di demo terbuka tanpa PIN owner (agar bisa dicoba); penguncian PIN owner masuk checklist pemasangan di README.
- Belum deploy publik: demo berjalan lokal. Deploy = keputusan DevOps/Ryan (subdomain demo).

## QA backend nyata v2 — 18 Des 2026 (terpisah dari pembuat, server fresh + Chromium CDP)
- `npm test` **13/13 PASS**: health+client_id, bootstrap tanpa bocor PIN/nomor HP, endpoint owner
  tanpa login 401 semua, **PIN salah 401 `pin_wrong`**, token palsu ditolak, check-in -> token sekali
  pakai -> dobel 409 -> check-out, login owner salah/benar + cookie HttpOnly, dashboard/rekap/
  laporan/CSV konsisten, tambah karyawan PIN `scrypt$` di DB (bukan plaintext) + izin masuk laporan,
  koreksi owner 485 menit + nonaktif hilang dari grid, event `attendance.daily` v1 + tanda tangan
  HMAC webhook terverifikasi + idempoten (kirim sekali), export.json tanpa hash, **lockout setelah
  5x PIN salah (bahkan PIN benar ikut 429)**, **restart server data persisten** dari SQLite sama.
- QA UI Chromium (desktop 1440 + mobile 390) **15/15 PASS**: banner demo dari server, 8 kartu dari
  API, harga exact, `localStorage.length === 0`, **PIN salah 9999 ditolak di UI dengan pesan server**,
  PIN benar membuka aksi, check-in tercatat, dashboard terkunci login owner, password salah ditolak,
  login benar -> KPI server, rekap 8 baris, laporan WA server, kelola tim + reset PIN, mobile tanpa
  overflow, nol console error.
- Restart persisten live: stats sebelum/sesudah restart identik (hadir 8/8, catatan check-in QA tetap),
  104 baris attendance di SQLite, `pin_hash` berawalan `scrypt$16384$`, backup VACUUM INTO terbuat.
- Screenshot baru: `backend-desktop-absen.png`, `backend-desktop-pin-salah.png`,
  `backend-desktop-login-owner.png`, `backend-desktop-owner.png`, `backend-desktop-rekap.png`,
  `backend-desktop-laporan.png`, `backend-desktop-tim.png`, `backend-mobile-absen.png`,
  `backend-mobile-modal-pin.png`, `backend-mobile-owner.png`.
- Catatan jujur: check-in QA malam hari tercatat "terlambat 583 menit" karena shift contoh 09:00 —
  perilaku benar (jam server), bukan cacat. Pengiriman laporan WA terjadwal otomatis tetap butuh
  gateway WhatsApp resmi yang disepakati; event harian server + teks laporan sudah siap.
  Belum deploy publik/VPS: menunggu keputusan DevOps/Ryan.


## Audit ulang 18 Des 2026 malam (perintah Ryan: matang, standar jual)
- `npm test` diulang: **13/13 PASS** (health/client_id, bootstrap tanpa
  bocor PIN/HP, owner tanpa login 401, PIN salah 401 + lockout 5×,
  check-in/out, login owner cookie HttpOnly, dashboard/rekap/laporan/CSV
  konsisten, PIN scrypt di DB, koreksi + audit, event attendance.daily
  HMAC idempoten, export tanpa hash, restart persisten).
- Audit kode: nol localStorage/sessionStorage di frontend, innerHTML
  selalu lewat esc() untuk data karyawan, CSP + security header,
  PIN/password scrypt + timing-safe, sesi owner cookie HttpOnly 12 jam,
  audit log, event kontrak v1 client_id + HMAC outbox.
- Screenshot segar server demo lokal: `qa/audit-desktop-absen.png`
  (1440px) + `qa/audit-mobile-absen.png` (390px), scrollWidth ==
  innerWidth, banner demo + PIN contoh berlabel, harga exact tampil.
- Copy diperbaiki: README tidak lagi menyebut payroll sebagai isi HRIS
  (belum ada). "Ekspor CSV buat hitung gaji" tetap jujur (bahan hitung,
  bukan hitung gaji otomatis; itu di luar scope tertulis).
- Verdict: **lolos sebagai template siap pasang klien** dengan checklist
  pemasangan README (DEMO_SEED=false, password owner kuat, HTTPS).
  Belum deploy publik; kirim WA terjadwal otomatis tetap butuh gateway
  WhatsApp resmi yang disepakati.

## Audit celah kategori 18 Des 2026 malam (child agent, standar Ryan)
Celah ditemukan & ditutup: koreksi absensi hanya ada di API (owner tidak bisa
dari UI) dan tanpa alasan wajib; lembur tidak dihitung; izin/sakit/cuti
tercampur dan cuti tidak bisa dipilih karyawan; jam shift/toleransi tidak bisa
diatur owner padahal paket menjanjikan "jam bisa disesuaikan"; rentang tanggal
rekap hanya via API; tidak ada bukti lokasi; endpoint mutasi tanpa cek Origin
(CSRF) dan tanpa cek content-type; ekspor CSV rentan formula-injection; PIN
lemah 1234 diterima untuk karyawan baru; lockout PIN hanya per IP.
- `npm test` **17/17 PASS** (4 test baru: PIN lemah ditolak + Origin asing 403
  + content-type 415; koreksi tanpa alasan 400, beralasan masuk audit
  sebelum→sesudah, audit owner-only, settings shift/toleransi validasi;
  lembur 120 mnt dari kerja 07:00–17:00 shift pagi, rekap terpisah
  izin/sakit/cuti/tanpa catatan, CSV anti formula; lokasi check-in tersimpan,
  koordinat tidak bocor ke respons publik/bootstrap, owner melihat link lokasi,
  aksi cuti masuk laporan).
- QA browser baru `qa/run-qa.mjs` **13/13 PASS** desktop+mobile (modal aksi
  izin/sakit/cuti + toggle lokasi, check-in berlokasi via geolocation
  override, link lokasi di dashboard owner, kolom lembur/cuti rekap, koreksi
  tanpa alasan ditolak UI, koreksi beralasan masuk riwayat audit, form jam
  shift, mobile tanpa overflow, nol console error). Screenshot
  `qa/audit2-*.png` diperiksa visual.
Sisa jujur: selfie, geofencing radius, hitung gaji/lembur berbayar, roster
shift per hari, multi-outlet, fingerprint tetap di luar scope tertulis.
Lembur = di atas durasi shift, belum potong istirahat — dinyatakan di UI/README.
