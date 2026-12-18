# Template Absensi & Laporan Tim — DoneForFlow

Paket **Absensi & Laporan Tim: setup Rp499rb + Rp199rb/bln** (harga exact perintah Ryan, 18 Des 2026).
Absensi karyawan siap pasang klien: **check-in/out PIN, izin/sakit, dashboard owner, rekap + ekspor CSV, laporan harian WhatsApp, kelola tim & shift**.

Demo contoh: **Kopi Senja** (kedai kopi fiktif Bandung, 8 karyawan contoh, PIN demo `1234`) — semua nama, nomor WhatsApp, dan riwayat kehadiran di demo adalah contoh berlabel, wajib diganti data asli klien sebelum live. Template ini tidak mengarang testimoni/angka untuk klien.

## Isi paket (scope tetap)

- Check-in/out karyawan pakai PIN pribadi dari HP (tanpa install aplikasi), status tepat waktu/terlambat otomatis vs jam shift + toleransi
- Izin & sakit tercatat dengan catatan, langsung masuk laporan owner
- Dashboard owner: hadir x/y, terlambat, belum check-in (+ tombol ingatkan via WhatsApp), jam kerja, grafik kehadiran 7 hari, aktivitas terakhir
- Rekap per periode (hari ini / 7 hari / 30 hari / bulan ini): hadir, terlambat, izin/sakit, total jam, rata-rata jam masuk + **ekspor CSV** buat hitung gaji
- Laporan harian format WhatsApp ke owner (demo: kirim manual 1 klik / salin teks; pemasangan klien: terjadwal otomatis pagi & malam dari server)
- Kelola tim: tambah karyawan, shift pagi/siang/full (jam bisa disesuaikan di config), aktif/nonaktif
- Dipasang dengan nama, outlet, dan data tim bisnis klien; responsif desktop + mobile

Di luar scope (custom quote terpisah): absensi selfie + GPS/geofencing, hitung gaji & slip gaji otomatis, multi-outlet laporan terpisah per cabang, integrasi mesin fingerprint.

Biaya bulanan Rp199rb mencakup: hosting, SSL, pengiriman laporan harian terjadwal, pemeliharaan, cadangan data, dan dukungan. Domain/subdomain milik klien atau subdomain DoneForFlow (disepakati saat pemasangan).

## Cara pasang klien (checklist DevOps/engineer)

1. Salin folder ini per klien: `cp -r doneforflow-template-absensi klien-<nama>`
2. Edit **`assets/config.js`** — satu-satunya file data:
   - `brand`, `brandKind`, `outlet` — nama bisnis & outlet klien
   - `ownerName`, `ownerWhatsApp` — penerima laporan harian (format `62...` tanpa `+`/spasi)
   - `toleranceMin` — toleransi terlambat (menit)
   - `shifts` — jam masuk/pulang tiap shift sesuai operasional klien
   - `employees[]` — nama asli, jabatan, shift, **PIN unik per karyawan** (jangan samakan; demo semua `1234`), nomor WhatsApp karyawan
   - `salesWhatsApp` — nomor DoneForFlow untuk CTA halaman Paket (atau hapus view Paket untuk instalasi klien murni)
   - `apiEndpoint` — URL POST JSON server DoneForFlow (langkah 4). Kosong = mode demo lokal, **tidak boleh live ke klien dalam mode ini** karena data hanya di satu browser.
3. Hapus banner demo di `index.html` (blok `.demo-banner`), label "(contoh)", dan petunjuk PIN demo di modal (`pin-hint`).
4. Siapkan backend produksi di server DoneForFlow (termasuk biaya bulanan):
   - Endpoint terima POST JSON per aksi: `{action, employee, role, shift, date, record, brand, outlet, at}` — simpan ke database (mis. Cloudflare D1 / Postgres VPS).
   - Halaman absensi klien membaca status hari ini dari server agar sinkron antar perangkat (pengembangan saat pemasangan pertama; template demo memakai localStorage).
   - Cron laporan: pagi (daftar belum check-in per shift) & malam (rekap hari ini) kirim ke WhatsApp owner lewat gateway resmi yang disepakati; format teks sama dengan `reportText()` di `assets/app.js`.
   - Kunci halaman Kelola Tim & Dashboard Owner dengan PIN owner (template demo terbuka untuk keperluan mencoba).
5. Deploy file statis (`index.html` + `assets/`) ke hosting: Cloudflare Pages / VPS Caddy / static hosting mana pun. Tidak ada dependency runtime.
6. QA sebelum live (wajib, lihat `QA.md`): check-in tepat waktu & terlambat, check-out, izin/sakit, PIN salah ditolak, rekap & CSV cocok dengan catatan, laporan terkirim ke nomor owner asli, desktop 1440 + mobile 390, tidak ada sisa data demo (cari kata "contoh", "Kopi Senja", "1234", "6281234567").
7. Serah terima: latih owner 15 menit (dashboard, rekap, kelola tim), bagikan link absensi ke karyawan + PIN masing-masing secara pribadi.

## Demo lokal

```bash
python3 -m http.server 8812
# buka http://127.0.0.1:8812 — PIN demo semua karyawan: 1234
```

Data demo tersimpan di `localStorage` browser (`dff-absensi-v1`); tombol "Atur ulang data demo" di Kelola Tim mengembalikan tim contoh awal.

## Struktur

```
index.html          <- 6 view: Absen, Dashboard Owner, Rekap, Laporan, Kelola Tim, Paket
assets/config.js    <- edit ini saat pasang klien (brand, owner, shift, karyawan, endpoint)
assets/app.js       <- logika absensi, rekap, CSV, laporan, seed data contoh
assets/styles.css   <- design system DoneForFlow (token warna brand)
DESIGN.md           <- keputusan gate Product Design + copywriter + engineer
QA.md               <- hasil QA real-case + screenshot di qa/
```

## Gate produksi (aturan DoneForFlow)

Product Design (UI/UX owner) → copywriter → software engineer → QA terpisah → DevOps deploy.
Keputusan desain, copy, dan hasil QA template ini dicatat di `DESIGN.md` dan `QA.md`.
Belum deploy publik: demo berjalan lokal; deploy = keputusan DevOps/Ryan (subdomain demo).
