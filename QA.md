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
