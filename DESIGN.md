# DESIGN.md — Template Absensi & Laporan Tim (gate Product Design + copywriter + engineer)

Paket exact perintah Ryan 18 Des 2026: **setup Rp499rb + Rp199rb/bln**.
Gate: Product Design (UI/UX owner) → copywriter → software engineer → QA terpisah → DevOps.

## Product Design (UI/UX owner)
- Keluarga visual DoneForFlow: ink `#0F2A37`, teal `#0F766E`, amber `#E8A33D`, cream `#FAF7F1`,
  Sora (display) / Inter (teks) — sama dengan landing & template saudara (Web Bisnis, Booking Online)
  supaya katalog paket terasa satu brand.
- Layout aplikasi, bukan landing: sidebar desktop (brand klien + navigasi + kartu harga paket),
  bottom nav 6 item di mobile. Karyawan absen dari HP, owner pantau dari mana saja.
- Layar absen dirancang buat kecepatan: hero sapaan + statistik hari ini, kartu jam live gradasi
  teal→ink dengan progres shift, grid kartu karyawan (avatar inisial berwarna, pill status
  berwarna: hijau hadir / kuning terlambat / biru pulang / merah izin-sakit / abu belum),
  filter shift. Tap nama → modal PIN pad besar (target sentuh 58px) → tombol aksi besar.
  Target UX: check-in < 10 detik, tanpa mengetik nama.
- Dashboard owner: KPI (hadir x/y aksen teal, terlambat, belum, jam kerja), grafik batang
  kehadiran 7 hari (hari ini amber), daftar belum check-in + tombol ingatkan WA, aktivitas terakhir.
- Laporan: pratinjau persis gelembung WhatsApp (hijau muda, header WA) supaya owner membayangkan
  hasil akhirnya sebelum beli — bukti produk, bukan janji.
- Paket: kartu harga gelap featured (Rp499rb besar, Rp199rb/bln amber), langkah kerja bernomor,
  di luar scope jujur, FAQ accordion.
- Aksesibilitas: label aria, fokus terlihat, `prefers-reduced-motion`, kontras pill di atas putih,
  tidak ada overflow horizontal di 390px (diuji QA).

## Copywriter
- Bahasa Indonesia natural, manfaat konkret, tanpa janji angka penghematan/testimoni karangan:
  "Owner langsung tahu siapa yang sudah masuk — tanpa nanya-nanya di grup."
- Kejujuran demo: banner demo + label contoh di nama bisnis/karyawan/nomor WA; PIN demo 1234
  ditampilkan terang-terangan. Template dilarang mengarang testimoni/angka untuk klien.
- Kejujuran scope: selfie/GPS, hitung gaji, multi-outlet, fingerprint = di luar paket quote
  terpisah, ditulis di halaman Paket sebelum klien bertanya. Titip absen dijawab jujur
  (PIN pribadi + jam tercatat; bukti lebih kuat = add-on).
- Laporan terjadwal otomatis dinyatakan sebagai fitur pemasangan klien; demo manual 1 klik
  dinyatakan apa adanya di halaman Laporan.
- Harga exact di semua permukaan: sidebar, halaman Paket, meta description, pesan CTA WhatsApp.

## Software engineer
- Statis murni tanpa dependency runtime: `index.html` + `assets/config.js` (satu file data klien)
  + `assets/styles.css` + `assets/app.js`. Deploy di hosting statis mana pun, biaya ~nol.
- Demo: state di `localStorage` (karyawan + catatan absensi), seed riwayat contoh 13 hari
  deterministik + hari ini sebagian sudah check-in supaya rekap/grafik/laporan langsung hidup.
- Produksi: `apiEndpoint` di config — setiap check-in/out/izin POST JSON ke server DoneForFlow
  (sinkron antar perangkat + laporan terjadwal dari server). Kosong = mode demo, tidak ada
  data keluar browser.
- Logika: terlambat dihitung vs jam shift + toleransi config; anti dobel check-in; check-out
  hanya setelah check-in; izin/sakit tercatat; rekap per periode (hari ini/7/30/bulan ini)
  dengan total jam & rata-rata masuk; ekspor CSV (BOM UTF-8, koma desimal ala Excel ID);
  laporan teks format WhatsApp (*tebal*) dari data yang sama dengan rekap.
- Validasi kelola tim: nama ≥3, jabatan wajib, PIN tepat 4 digit, WA format 62…, anti nama dobel aktif.

## Backend nyata v2 (18 Des 2026, perintah Ryan: jangan localStorage)
- Arsitektur mengikuti platform ARSITEKTUR-SCALABLE: 1 klien = 1 instance Node + 1 file SQLite,
  satu `client_id`, event v1 `attendance.daily` (outbox + HMAC `x-dff-signature` + retry + idempoten
  per tanggal), `GET /health`, export CSV/JSON milik klien. Zero dependency (node:http + node:sqlite)
  supaya instance murah & tidak ada rantai supply-chain; cap compose 192MB.
- Auth: PIN karyawan ter-hash scrypt di server, verifikasi server -> token aksi 15 menit sekali pakai,
  lockout 5x salah/5 menit per karyawan+IP. Dashboard/rekap/laporan/tim terkunci login password owner
  (cookie HttpOnly 12 jam, sesi ter-hash di DB). Bootstrap publik tidak memuat PIN/nomor HP.
- Waktu mengikuti timezone bisnis klien (server), bukan perangkat; shift lewat tengah malam didukung
  check-out catatan kemarin. Koreksi owner + audit log. Backup = VACUUM INTO satu file.
- Frontend visual/copy tidak berubah dari gate sebelumnya; ditambah view Login Owner sekeluarga visual,
  banner demo & hint PIN kini dinamis dari server (hilang otomatis di mode produksi).

## Audit celah 18 Des 2026 malam
- Modal aksi: tombol Cuti (biru) sejajar Izin/Sakit + toggle lokasi bukti
  kehadiran (default nyala, bisa dimatikan, copy jujur hanya owner yang lihat).
- Rekap: rentang tanggal kustom, kolom izin/sakit/cuti/tanpa catatan/lembur,
  kartu Koreksi absensi (alasan wajib) + Riwayat audit berlabel Bahasa
  Indonesia di bawah detail hari ini.
- Kelola Tim: kartu Jam shift & toleransi (3 shift × nama/mulai/selesai).
- Link 📍 lokasi di aktivitas owner & detail hari ini (Google Maps), koordinat
  tidak pernah tampil di halaman publik karyawan.
