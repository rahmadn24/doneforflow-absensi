/* ============================================================
   KONFIGURASI KLIEN — satu-satunya file yang diedit saat pasang.
   Semua data di bawah adalah CONTOH demo. Ganti dengan data asli
   klien sebelum live (lihat README.md checklist pemasangan).
   ============================================================ */
window.ABSENSI_CONFIG = {
  // Identitas bisnis klien
  brand: "Kopi Senja",
  brandKind: "Kedai kopi (contoh)",
  outlet: "Outlet Dago",

  // Owner penerima laporan harian (format 62..., tanpa +/spasi)
  ownerName: "Bu Ratna (contoh)",
  ownerWhatsApp: "6281234567890",

  // Toleransi terlambat (menit) sebelum status jadi "Terlambat"
  toleranceMin: 10,

  // Shift kerja: jam masuk & pulang standar
  shifts: {
    pagi:  { label: "Pagi",  start: "07:00", end: "15:00" },
    siang: { label: "Siang", start: "14:00", end: "22:00" },
    full:  { label: "Full",  start: "09:00", end: "17:00" }
  },

  // Karyawan awal. pin = PIN pribadi check-in (ganti per karyawan!).
  // phone = nomor WhatsApp karyawan untuk pengingat (format 62...).
  employees: [
    { id: "e1", name: "Dimas Prasetyo", role: "Barista",    shift: "pagi",  pin: "1234", phone: "6281234567001" },
    { id: "e2", name: "Sari Wulandari", role: "Kasir",      shift: "pagi",  pin: "1234", phone: "6281234567002" },
    { id: "e3", name: "Bima Aditya",    role: "Barista",    shift: "siang", pin: "1234", phone: "6281234567003" },
    { id: "e4", name: "Putri Ayu",      role: "Dapur",      shift: "pagi",  pin: "1234", phone: "6281234567004" },
    { id: "e5", name: "Rizky Ramadhan", role: "Dapur",      shift: "siang", pin: "1234", phone: "6281234567005" },
    { id: "e6", name: "Nadia Safira",   role: "Kasir",      shift: "siang", pin: "1234", phone: "6281234567006" },
    { id: "e7", name: "Fajar Nugroho",  role: "Supervisor", shift: "full",  pin: "1234", phone: "6281234567007" },
    { id: "e8", name: "Laras Puspita",  role: "Barista",    shift: "full",  pin: "1234", phone: "6281234567008" }
  ],

  // Endpoint produksi (opsional). Kosong = mode demo (data di browser).
  // Diisi URL POST JSON server DoneForFlow saat pemasangan klien:
  // setiap check-in/out & izin dikirim sebagai JSON ke endpoint ini.
  apiEndpoint: "",

  // Nomor WhatsApp DoneForFlow untuk CTA halaman Paket (contoh di demo)
  salesWhatsApp: "6281234567890"
};
