// DoneForFlow Absensi — backend produksi per klien.
// 1 klien = 1 instance + 1 file SQLite (lihat ARSITEKTUR-SCALABLE platform).
// Zero dependency: node:http + node:sqlite + crypto (scrypt/HMAC) bawaan Node >= 22.
// PIN karyawan & password owner TIDAK pernah disimpan plaintext / dikirim ke browser.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const VERSION = "2.0.0";
const HUES = [174, 32, 210, 262, 150, 350, 24, 195, 120, 285];
const OWNER_VIEWS_NOTE = "owner";
void OWNER_VIEWS_NOTE;

/* ---------------- util ---------------- */
const pad = (n) => String(n).padStart(2, "0");
const nowIso = () => new Date().toISOString();
const toMin = (hm) => { const p = String(hm).split(":"); return (+p[0]) * 60 + (+p[1] || 0); };
const hmOfMin = (m) => pad(Math.floor(((m % 1440) + 1440) % 1440 / 60)) + ":" + pad(((m % 60) + 60) % 60);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

export function hashSecret(secret) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(secret), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function verifySecret(secret, stored) {
  try {
    const [, n, r, p, saltB64, hashB64] = String(stored).split("$");
    const expected = Buffer.from(hashB64, "base64");
    const actual = scryptSync(String(secret), Buffer.from(saltB64, "base64"), expected.length,
      { N: +n, r: +r, p: +p });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch { return false; }
}

/* Waktu lokal klien (timezone bisnis), bukan timezone server/browser. */
export function tzParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return { date: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour}:${o.minute}`,
    minutes: (+o.hour) * 60 + (+o.minute), seconds: +o.second };
}
function addDays(dateKey, delta) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function dateKeysBetween(from, to) {
  const keys = []; let cur = from;
  while (cur <= to && keys.length < 400) { keys.push(cur); cur = addDays(cur, 1); }
  return keys;
}
function fmtDateLong(dateKey, timeZone) {
  return new Date(dateKey + "T12:00:00Z").toLocaleDateString("id-ID",
    { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
void fmtDateLong;

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (msg) => new HttpError(400, "validation", msg);
const unauth = (msg = "Sesi owner tidak valid. Silakan login lagi.") => new HttpError(401, "unauthorized", msg);

/* ---------------- konfigurasi ---------------- */
export function configFromEnv(env = process.env) {
  return {
    port: +(env.PORT || 8812),
    host: env.HOST || "0.0.0.0",
    dbPath: env.DB_PATH || join(ROOT, "data", "absensi.db"),
    clientId: env.CLIENT_ID || "",
    integrationSecret: env.INTEGRATION_SECRET || "",
    ownerPassword: env.OWNER_PASSWORD || "",
    demoSeed: env.DEMO_SEED === undefined ? true : /^(1|true|yes)$/i.test(env.DEMO_SEED),
    timezone: env.TIMEZONE || "Asia/Jakarta",
    brand: env.BRAND || "", brandKind: env.BRAND_KIND || "", outlet: env.OUTLET || "",
    ownerName: env.OWNER_NAME || "", ownerWhatsApp: env.OWNER_WHATSAPP || "",
    salesWhatsApp: env.SALES_WHATSAPP || "",
    toleranceMin: env.TOLERANCE_MIN === undefined ? null : +env.TOLERANCE_MIN,
    eventWebhookUrl: env.EVENT_WEBHOOK_URL || "",
    reportTime: env.REPORT_TIME || "21:00", // jam lokal klien: event attendance.daily dibuat
    cookieSecure: /^(1|true|yes)$/i.test(env.COOKIE_SECURE || ""),
    trustProxy: /^(1|true|yes)$/i.test(env.TRUST_PROXY || ""),
    allowedOrigins: (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    seedFile: env.SEED_FILE || "",
    quiet: /^(1|true)$/i.test(env.QUIET || ""),
  };
}

const DEFAULT_SETTINGS = {
  demo: false, brand: "Bisnis Anda", brandKind: "", outlet: "Outlet utama",
  ownerName: "Owner", ownerWhatsApp: "", salesWhatsApp: "", toleranceMin: 10,
  shifts: {
    pagi: { label: "Pagi", start: "07:00", end: "15:00" },
    siang: { label: "Siang", start: "14:00", end: "22:00" },
    full: { label: "Full", start: "09:00", end: "17:00" },
  },
};

/* ---------------- aplikasi ---------------- */
export function createApp(overrides = {}) {
  const cfg = { ...configFromEnv({}), ...overrides };
  if (cfg.dbPath !== ":memory:") mkdirSync(dirname(cfg.dbPath), { recursive: true });
  const db = new DatabaseSync(cfg.dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
      shift TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', pin_hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, hue INTEGER NOT NULL DEFAULT 174,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('hadir','izin','sakit','cuti')),
      check_in_at TEXT, check_out_at TEXT, check_in_hm TEXT, check_out_hm TEXT,
      late_min INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'pin', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(employee_id, date));
    CREATE INDEX IF NOT EXISTS idx_att_date ON attendance(date);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('owner','employee')),
      employee_id TEXT, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pin_attempts (
      subject TEXT NOT NULL, ip TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
      PRIMARY KEY(subject, ip));
    CREATE TABLE IF NOT EXISTS events_outbox (
      event_id TEXT PRIMARY KEY, client_id TEXT NOT NULL, type TEXT NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE, envelope TEXT NOT NULL,
      created_at TEXT NOT NULL, delivered_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL,
      action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');`);

  /* Migrasi lokasi check-in/out (opsional, bukti kehadiran untuk owner saja) */
  {
    const cols = db.prepare("PRAGMA table_info(attendance)").all().map((c) => c.name);
    for (const col of ["in_geo_lat", "in_geo_lng", "in_geo_acc", "out_geo_lat", "out_geo_lng", "out_geo_acc"])
      if (!cols.includes(col)) db.exec(`ALTER TABLE attendance ADD COLUMN ${col} REAL`);
  }

  const getMeta = (k) => db.prepare("SELECT value FROM meta WHERE key=?").get(k)?.value ?? null;
  const setMeta = (k, v) => db.prepare(
    "INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, String(v));
  const audit = (actor, action, detail = "") =>
    db.prepare("INSERT INTO audit_log(at,actor,action,detail) VALUES(?,?,?,?)")
      .run(nowIso(), actor, action, String(detail).slice(0, 500));
  const log = (...a) => { if (!cfg.quiet) console.log("[absensi]", ...a); };

  /* client_id: satu identitas untuk semua modul klien (kontrak platform) */
  let clientId = cfg.clientId || getMeta("client_id") || "";
  if (clientId && !/^cli_[a-z0-9-]+_[a-f0-9]{8}$/.test(clientId))
    throw new Error(`CLIENT_ID tidak valid (format cli_<slug>_<8hex>): ${clientId}`);
  if (!clientId) clientId = `cli_absensi_${randomBytes(4).toString("hex")}`;
  setMeta("client_id", clientId);

  /* settings: seed pertama, lalu env eksplisit menimpa (provisioning/rename) */
  let settings;
  const storedSettings = getMeta("settings");
  if (storedSettings) settings = { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(storedSettings) };
  else {
    let seed = null;
    if (cfg.seedFile) seed = JSON.parse(readFileSync(cfg.seedFile, "utf8"));
    else if (cfg.demoSeed) seed = JSON.parse(readFileSync(join(ROOT, "server", "seed-demo.json"), "utf8"));
    settings = { ...structuredClone(DEFAULT_SETTINGS), ...(seed || {}) };
    delete settings.employees;
    setMeta("settings", JSON.stringify(settings));
    if (seed?.employees?.length) seedEmployees(seed.employees);
    if (settings.demo) seedDemoHistory();
  }
  for (const [envKey, setKey] of [["brand","brand"],["brandKind","brandKind"],["outlet","outlet"],
      ["ownerName","ownerName"],["ownerWhatsApp","ownerWhatsApp"],["salesWhatsApp","salesWhatsApp"]])
    if (cfg[envKey]) settings[setKey] = cfg[envKey];
  if (cfg.toleranceMin !== null && cfg.toleranceMin !== undefined && !Number.isNaN(cfg.toleranceMin))
    settings.toleranceMin = cfg.toleranceMin;
  setMeta("settings", JSON.stringify(settings));

  /* password owner: env = sumber rotasi; kosong+belum ada = generate & laporkan sekali */
  let generatedOwnerPassword = null;
  if (cfg.ownerPassword) {
    const cur = getMeta("owner_password_hash");
    if (!cur || !verifySecret(cfg.ownerPassword, cur)) setMeta("owner_password_hash", hashSecret(cfg.ownerPassword));
  } else if (!getMeta("owner_password_hash")) {
    generatedOwnerPassword = randomBytes(9).toString("base64url");
    setMeta("owner_password_hash", hashSecret(generatedOwnerPassword));
  }

  function seedEmployees(list) {
    const ins = db.prepare(`INSERT INTO employees(id,client_id,name,role,shift,phone,pin_hash,active,hue,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,1,?,?,?)`);
    list.forEach((e, i) => ins.run("emp_" + randomBytes(6).toString("hex"), clientId,
      e.name, e.role, e.shift, e.phone || "", hashSecret(e.pin), HUES[i % HUES.length], nowIso(), nowIso()));
  }
  /* Riwayat contoh demo (berlabel) supaya rekap/grafik langsung hidup; hanya mode demo. */
  function seedDemoHistory() {
    const emps = db.prepare("SELECT * FROM employees ORDER BY created_at").all();
    if (!emps.length) return;
    let s = 20261218;
    const rand = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const today = tzParts(new Date(), cfg.timezone);
    const ins = db.prepare(`INSERT OR IGNORE INTO attendance(id,client_id,employee_id,date,status,
      check_in_at,check_out_at,check_in_hm,check_out_hm,late_min,note,source,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'seed-demo',?,?)`);
    const put = (emp, date, status, inMin, outMin, late, note) => ins.run(
      "att_" + randomBytes(6).toString("hex"), clientId, emp.id, date, status,
      inMin == null ? null : `${date}T${hmOfMin(inMin)}:00`, outMin == null ? null : `${date}T${hmOfMin(outMin)}:00`,
      inMin == null ? null : hmOfMin(inMin), outMin == null ? null : hmOfMin(outMin),
      late, note, nowIso(), nowIso());
    for (let back = 13; back >= 1; back--) {
      const date = addDays(today.date, -back);
      for (const emp of emps) {
        const r = rand();
        if (r < 0.08) continue;
        if (r < 0.13) { put(emp, date, r < 0.105 ? "izin" : "sakit", null, null, 0, "Contoh data demo"); continue; }
        const sh = settings.shifts[emp.shift];
        const late = rand() < 0.22 ? 12 + Math.floor(rand() * 33) : Math.floor(rand() * 9) - 4;
        put(emp, date, "hadir", toMin(sh.start) + late, toMin(sh.end) + Math.floor(rand() * 31) - 5,
          Math.max(0, late), "");
      }
    }
    emps.forEach((emp, i) => {
      const sh = settings.shifts[emp.shift];
      if (today.minutes < toMin(sh.start) + 5) return;
      if (i === emps.length - 1) return; // satu orang belum masuk, demo hidup
      const late = i === 1 ? 24 : Math.floor(rand() * 8) - 3;
      const out = today.minutes > toMin(sh.end) + 10 ? toMin(sh.end) + 6 : null;
      put(emp, today.date, "hadir", toMin(sh.start) + late, out, Math.max(0, late), "");
    });
  }

  /* ---------------- domain ---------------- */
  const today = () => tzParts(new Date(), cfg.timezone);
  const activeEmps = () => db.prepare(
    "SELECT * FROM employees WHERE client_id=? AND active=1 ORDER BY name").all(clientId);
  const allEmps = () => db.prepare(
    "SELECT * FROM employees WHERE client_id=? ORDER BY active DESC, name").all(clientId);
  const empById = (id) => db.prepare("SELECT * FROM employees WHERE id=? AND client_id=?").get(id, clientId);
  const recordOn = (empId, date) => db.prepare(
    "SELECT * FROM attendance WHERE employee_id=? AND date=?").get(empId, date) || null;

  const isLate = (rec) => !!rec && rec.status === "hadir" && rec.late_min > settings.toleranceMin;
  function statusOf(emp, date) {
    const rec = recordOn(emp.id, date);
    if (!rec) return { key: "belum", label: "Belum check-in", record: null };
    if (rec.status !== "hadir") {
      const lbl = { izin: "Izin", sakit: "Sakit", cuti: "Cuti" }[rec.status] || rec.status;
      return { key: rec.status, label: lbl + " hari ini", record: publicRecord(rec) };
    }
    if (rec.check_out_hm) return { key: "pulang", label: "Sudah pulang " + rec.check_out_hm, record: publicRecord(rec) };
    if (isLate(rec)) return { key: "telat", label: "Terlambat " + rec.late_min + " mnt", record: publicRecord(rec) };
    return { key: "hadir", label: "Hadir sejak " + rec.check_in_hm, record: publicRecord(rec) };
  }
  function workMinutes(rec) {
    if (!rec || rec.status !== "hadir" || !rec.check_in_hm || !rec.check_out_hm) return 0;
    let diff = toMin(rec.check_out_hm) - toMin(rec.check_in_hm);
    if (diff < 0) diff += 1440; // shift lewat tengah malam
    return diff;
  }
  function shiftMinutes(emp) {
    const sh = settings.shifts[emp.shift];
    if (!sh) return 0;
    let diff = toMin(sh.end) - toMin(sh.start);
    if (diff <= 0) diff += 1440; // shift lewat tengah malam
    return diff;
  }
  /* Lembur tercatat = jam kerja di atas durasi shift (belum potong istirahat;
     aturan bayar lembur tetap keputusan owner/HRIS). */
  const overtimeMinutes = (emp, rec) =>
    rec && rec.check_out_hm ? Math.max(0, workMinutes(rec) - shiftMinutes(emp)) : 0;
  function publicRecord(rec) {
    if (!rec) return null;
    /* Koordinat TIDAK pernah ke publik: hanya penanda ada lokasi. */
    return { id: rec.id, employee_id: rec.employee_id, date: rec.date, status: rec.status,
      check_in: rec.check_in_hm, check_out: rec.check_out_hm, late_min: rec.late_min,
      note: rec.note, work_minutes: workMinutes(rec),
      has_location: rec.in_geo_lat != null || rec.out_geo_lat != null };
  }
  const ownerRecord = (rec) => rec ? { ...publicRecord(rec),
    in_location: rec.in_geo_lat != null ? { lat: rec.in_geo_lat, lng: rec.in_geo_lng, accuracy_m: rec.in_geo_acc } : null,
    out_location: rec.out_geo_lat != null ? { lat: rec.out_geo_lat, lng: rec.out_geo_lng, accuracy_m: rec.out_geo_acc } : null } : null;
  const publicEmp = (e, date) => ({ id: e.id, name: e.name, role: e.role, shift: e.shift,
    hue: e.hue, active: !!e.active, ...(date ? { today: statusOf(e, date) } : {}) });
  const ownerEmp = (e) => ({ ...publicEmp(e), phone: e.phone, created_at: e.created_at });

  function daySummary(date) {
    const emps = activeEmps();
    const rows = emps.map((e) => ({ emp: e, ...statusOf(e, date) }));
    const count = (keys) => rows.filter((r) => keys.includes(r.key)).length;
    return { date, total: emps.length,
      hadir: count(["hadir", "telat", "pulang"]), terlambat: count(["telat"]),
      belum: count(["belum"]), izin: count(["izin", "cuti"]), sakit: count(["sakit"]),
      pulang: count(["pulang"]),
      work_minutes: rows.reduce((sum, r) => sum + (r.record?.work_minutes || 0), 0),
      overtime_minutes: rows.reduce((sum, r) => sum + overtimeMinutes(r.emp, recordOn(r.emp.id, date)), 0),
      rows };
  }

  function periodRange(period, fromQ, toQ) {
    const t = today().date;
    if (fromQ && toQ) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromQ) || !/^\d{4}-\d{2}-\d{2}$/.test(toQ) || fromQ > toQ)
        throw bad("Rentang tanggal tidak valid (format YYYY-MM-DD).");
      return { from: fromQ, to: toQ, label: `${fromQ} s.d. ${toQ}` };
    }
    switch (period || "7") {
      case "today": return { from: t, to: t, label: "hari ini" };
      case "30": return { from: addDays(t, -29), to: t, label: "30 hari terakhir" };
      case "month": return { from: t.slice(0, 8) + "01", to: t, label: "bulan ini" };
      case "7": default: return { from: addDays(t, -6), to: t, label: "7 hari terakhir" };
    }
  }
  function rekap(period, fromQ, toQ) {
    const range = periodRange(period, fromQ, toQ);
    const keys = dateKeysBetween(range.from, range.to);
    const rows = activeEmps().map((e) => {
      let hadir = 0, telat = 0, telatMenit = 0, izin = 0, sakit = 0, cuti = 0,
        jam = 0, lembur = 0, tercatat = 0, inSum = 0, inCount = 0;
      for (const k of keys) {
        const r = recordOn(e.id, k); if (!r) continue;
        tercatat++;
        if (r.status === "hadir") {
          hadir++; jam += workMinutes(r); lembur += overtimeMinutes(e, r);
          if (isLate(r)) { telat++; telatMenit += r.late_min; }
          if (r.check_in_hm) { inSum += toMin(r.check_in_hm); inCount++; }
        } else if (r.status === "sakit") sakit++;
        else if (r.status === "cuti") cuti++;
        else izin++;
      }
      return { employee: publicEmp(e), hadir, terlambat: telat, late_minutes: telatMenit,
        izin, sakit, cuti, izin_sakit: izin + sakit + cuti,
        tanpa_catatan: keys.length - tercatat,
        work_minutes: jam, overtime_minutes: lembur,
        avg_check_in: inCount ? hmOfMin(Math.round(inSum / inCount)) : null };
    });
    return { ...range, days: keys.length, rows };
  }

  function reportText(date) {
    const sum = daySummary(date);
    const lines = [`*Laporan Absensi ${settings.brand}*`,
      `${fmtDateLong(date)} · ${settings.outlet}`, "",
      `Hadir: *${sum.hadir} dari ${sum.total} karyawan*` +
        (sum.terlambat ? ` (${sum.terlambat} terlambat)` : "")];
    const hadir = [], belum = [], izin = [];
    for (const r of sum.rows) {
      const sh = settings.shifts[r.emp.shift];
      if (["hadir", "telat", "pulang"].includes(r.key))
        hadir.push(`✓ ${r.emp.name} (${r.emp.role}) — masuk ${r.record.check_in}` +
          (r.key === "telat" ? `, terlambat ${r.record.late_min} mnt` : "") +
          (r.record.check_out ? `, pulang ${r.record.check_out}` : ""));
      else if (r.key === "belum")
        belum.push(`• ${r.emp.name} (${r.emp.role}, shift ${sh.label} ${sh.start})`);
      else izin.push(`• ${r.emp.name} — ${r.label.replace(" hari ini", "")}` +
        (r.record?.note ? `: ${r.record.note}` : ""));
    }
    if (hadir.length) lines.push("", "*Sudah hadir*", hadir.join("\n"));
    if (belum.length) lines.push("", "*Belum check-in*", belum.join("\n"));
    if (izin.length) lines.push("", "*Izin / sakit / cuti*", izin.join("\n"));
    if (sum.overtime_minutes > 0) lines.push("", `Lembur tercatat hari ini: *${Math.floor(sum.overtime_minutes / 60)} jam${sum.overtime_minutes % 60 ? " " + (sum.overtime_minutes % 60) + " mnt" : ""}* (di atas durasi shift).`);
    lines.push("", `_Dikirim oleh sistem Absensi DoneForFlow pukul ${today().hm}._`);
    return lines.join("\n");
  }

  /* ---------------- event v1 (kontrak platform) ---------------- */
  function createDailyEvent(date, actor = "system") {
    const dedupe = `attendance.daily:${date}`;
    const existing = db.prepare("SELECT * FROM events_outbox WHERE dedupe_key=?").get(dedupe);
    if (existing) return { event: JSON.parse(existing.envelope), created: false,
      delivered: !!existing.delivered_at };
    const sum = daySummary(date);
    const envelope = {
      version: 1, event_id: randomUUID(), client_id: clientId, module: "absensi",
      type: "attendance.daily", occurred_at: nowIso(),
      data: { date, brand: settings.brand, outlet: settings.outlet,
        total_active: sum.total, hadir: sum.hadir, terlambat: sum.terlambat,
        belum: sum.belum, izin: sum.izin, sakit: sum.sakit, pulang: sum.pulang,
        work_minutes: sum.work_minutes, overtime_minutes: sum.overtime_minutes,
        employees: sum.rows.map((r) => ({ name: r.emp.name, role: r.emp.role, shift: r.emp.shift,
          status: r.key, check_in: r.record?.check_in ?? null,
          check_out: r.record?.check_out ?? null, late_min: r.record?.late_min ?? 0 })) },
    };
    db.prepare(`INSERT INTO events_outbox(event_id,client_id,type,dedupe_key,envelope,created_at)
      VALUES(?,?,?,?,?,?)`).run(envelope.event_id, clientId, envelope.type, dedupe,
      JSON.stringify(envelope), nowIso());
    audit(actor, "event.attendance.daily.created", date);
    dispatchOutbox().catch(() => {});
    return { event: envelope, created: true, delivered: false };
  }
  let dispatchInFlight = null;
  function dispatchOutbox() {
    if (dispatchInFlight) return dispatchInFlight; // cegah kirim dobel konkuren
    dispatchInFlight = dispatchOutboxInner().finally(() => { dispatchInFlight = null; });
    return dispatchInFlight;
  }
  async function dispatchOutboxInner() {
    if (!cfg.eventWebhookUrl || !cfg.integrationSecret) return { skipped: "webhook/secret belum dikonfigurasi" };
    const due = db.prepare(`SELECT * FROM events_outbox WHERE delivered_at IS NULL
      AND next_attempt_at<=? ORDER BY created_at LIMIT 20`).all(Date.now());
    let delivered = 0;
    for (const row of due) {
      const body = row.envelope;
      const sig = "sha256=" + createHmac("sha256", cfg.integrationSecret).update(body).digest("hex");
      try {
        const res = await fetch(cfg.eventWebhookUrl, { method: "POST",
          headers: { "Content-Type": "application/json", "x-dff-signature": sig,
            "x-dff-client-id": clientId }, body, signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error("HTTP " + res.status);
        db.prepare("UPDATE events_outbox SET delivered_at=?, attempts=attempts+1, last_error=NULL WHERE event_id=?")
          .run(nowIso(), row.event_id);
        delivered++;
      } catch (e) {
        const attempts = row.attempts + 1;
        const backoff = Math.min(3600, 30 * 2 ** attempts) * 1000;
        db.prepare(`UPDATE events_outbox SET attempts=?, next_attempt_at=?, last_error=? WHERE event_id=?`)
          .run(attempts, Date.now() + backoff, String(e.message || e).slice(0, 300), row.event_id);
      }
    }
    return { delivered };
  }

  /* ---------------- auth ---------------- */
  function clientIp(req) {
    if (cfg.trustProxy && req.headers["x-forwarded-for"])
      return String(req.headers["x-forwarded-for"]).split(",")[0].trim();
    return req.socket.remoteAddress || "unknown";
  }
  function checkLock(subject, ip) {
    const row = db.prepare("SELECT * FROM pin_attempts WHERE subject=? AND ip=?").get(subject, ip);
    if (row && row.locked_until > Date.now()) {
      const mins = Math.ceil((row.locked_until - Date.now()) / 60000);
      throw new HttpError(429, "locked", `Terlalu banyak percobaan salah. Coba lagi dalam ${mins} menit.`);
    }
  }
  function recordFail(subject, ip, threshold = 5, lockMinutes = 5) {
    const row = db.prepare("SELECT * FROM pin_attempts WHERE subject=? AND ip=?").get(subject, ip);
    const fails = (row?.fails || 0) + 1;
    const locked = fails >= threshold ? Date.now() + lockMinutes * 60000 : 0;
    db.prepare(`INSERT INTO pin_attempts(subject,ip,fails,locked_until,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(subject,ip) DO UPDATE SET fails=excluded.fails,
      locked_until=excluded.locked_until, updated_at=excluded.updated_at`)
      .run(subject, ip, locked ? 0 : fails, locked, nowIso());
    return locked > 0;
  }
  const clearFails = (subject, ip) =>
    db.prepare("DELETE FROM pin_attempts WHERE subject=? AND ip=?").run(subject, ip);

  function createSession(kind, employeeId, ttlMs) {
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions(token_hash,kind,employee_id,expires_at,created_at) VALUES(?,?,?,?,?)")
      .run(sha256(token), kind, employeeId, Date.now() + ttlMs, nowIso());
    return token;
  }
  function sessionOf(token, kind) {
    if (!token) return null;
    const row = db.prepare("SELECT * FROM sessions WHERE token_hash=? AND kind=?").get(sha256(token), kind);
    if (!row) return null;
    if (row.expires_at < Date.now()) {
      db.prepare("DELETE FROM sessions WHERE token_hash=?").run(row.token_hash);
      return null;
    }
    return row;
  }
  const cookieOf = (req, name) => {
    const raw = req.headers.cookie || "";
    for (const part of raw.split(";")) {
      const [k, ...v] = part.trim().split("=");
      if (k === name) return decodeURIComponent(v.join("="));
    }
    return null;
  };
  const requireOwner = (req) => {
    const s = sessionOf(cookieOf(req, "dff_owner"), "owner");
    if (!s) throw unauth();
    return s;
  };

  /* ---------------- HTTP helpers ---------------- */
  function sendJson(res, status, obj, extraHeaders = {}) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store", ...extraHeaders });
    res.end(body);
  }
  async function readJson(req) {
    if (!(req.headers["content-type"] || "").includes("application/json"))
      throw new HttpError(415, "unsupported_media_type", "Content-Type harus application/json.");
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 65536) throw bad("Body terlalu besar."); chunks.push(c); }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw bad("Body harus JSON valid."); }
  }
  const SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY", "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  };

  /* ---------------- validasi karyawan ---------------- */
  function validateEmployee(input, { requirePin }) {
    const name = String(input.name || "").trim();
    const role = String(input.role || "").trim();
    const shift = String(input.shift || "");
    const phone = String(input.phone || "").replace(/[^0-9]/g, "");
    const pin = input.pin === undefined || input.pin === "" ? "" : String(input.pin);
    if (name.length < 3) throw bad("Nama karyawan minimal 3 huruf.");
    if (!role) throw bad("Jabatan wajib diisi.");
    if (!settings.shifts[shift]) throw bad("Shift tidak dikenal.");
    if (phone && !/^62[0-9]{8,13}$/.test(phone)) throw bad("Nomor WhatsApp harus format 62… (cth. 6281234567890).");
    if ((requirePin || pin) && !/^[0-9]{4}$/.test(pin)) throw bad("PIN harus tepat 4 digit angka.");
    if (pin && (/^(\d)\1{3}$/.test(pin) || ["1234", "4321", "0123", "3210", "1230"].includes(pin)))
      throw bad("PIN terlalu mudah ditebak. Hindari 1234, 4321, atau angka berulang.");
    return { name, role, shift, phone, pin };
  }

  /* ---------------- routes ---------------- */
  async function handleApi(req, res, url) {
    const path = url.pathname;
    const method = req.method;
    const ip = clientIp(req);

    if (path === "/health" && method === "GET") {
      db.prepare("SELECT 1").get();
      return sendJson(res, 200, { ok: true, service: "doneforflow-absensi", version: VERSION,
        client_id: clientId, demo: !!settings.demo, timezone: cfg.timezone, time: nowIso(), db: "ok" });
    }

    if (path === "/api/bootstrap" && method === "GET") {
      const t = today();
      const sum = daySummary(t.date);
      return sendJson(res, 200, {
        client_id: clientId, demo: !!settings.demo, brand: settings.brand,
        brand_kind: settings.brandKind, outlet: settings.outlet,
        tolerance_min: settings.toleranceMin, shifts: settings.shifts,
        sales_whatsapp: settings.salesWhatsApp, timezone: cfg.timezone,
        server_now: nowIso(), today: t.date, now_hm: t.hm,
        stats: { total: sum.total, hadir: sum.hadir, terlambat: sum.terlambat,
          belum: sum.belum, izin_sakit: sum.izin + sum.sakit, pulang: sum.pulang },
        employees: activeEmps().map((e) => publicEmp(e, t.date)),
        owner_authenticated: !!sessionOf(cookieOf(req, "dff_owner"), "owner"),
      });
    }

    /* --- PIN karyawan: diverifikasi server, balas token aksi 15 menit --- */
    if (path === "/api/attendance/pin" && method === "POST") {
      const body = await readJson(req);
      const emp = empById(String(body.employee_id || ""));
      if (!emp || !emp.active) throw new HttpError(404, "not_found", "Karyawan tidak ditemukan / nonaktif.");
      checkLock(emp.id, ip); checkLock(emp.id + ":global", "*");
      if (!verifySecret(String(body.pin || ""), emp.pin_hash)) {
        const locked = recordFail(emp.id, ip) || recordFail(emp.id + ":global", "*", 15, 15);
        audit(emp.name, "attendance.pin.failed", ip);
        throw new HttpError(locked ? 429 : 401, locked ? "locked" : "pin_wrong",
          locked ? "PIN salah 5 kali. Terkunci 5 menit demi keamanan." : "PIN salah. Coba lagi ya.");
      }
      clearFails(emp.id, ip); clearFails(emp.id + ":global", "*");
      const token = createSession("employee", emp.id, 15 * 60000);
      const t = today();
      return sendJson(res, 200, { token, expires_in_sec: 900,
        employee: publicEmp(emp, t.date), today: statusOf(emp, t.date) });
    }

    if (path === "/api/attendance/action" && method === "POST") {
      const auth = String(req.headers.authorization || "");
      const session = sessionOf(auth.startsWith("Bearer ") ? auth.slice(7) : "", "employee");
      if (!session) throw unauth("Sesi PIN kedaluwarsa. Masukkan PIN lagi ya.");
      const emp = empById(session.employee_id);
      if (!emp || !emp.active) throw unauth("Karyawan nonaktif.");
      const body = await readJson(req);
      const action = String(body.action || "");
      const note = String(body.note || "").trim().slice(0, 300);
      const geo = (() => {
        const g = body.geo;
        if (!g || typeof g !== "object") return null;
        const lat = Number(g.lat), lng = Number(g.lng), acc = Number(g.accuracy);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180)
          throw bad("Koordinat lokasi tidak valid.");
        return { lat, lng, acc: Number.isFinite(acc) && acc >= 0 && acc <= 100000 ? Math.round(acc) : null };
      })();
      const t = today();
      const first = emp.name.split(" ")[0];
      let rec = recordOn(emp.id, t.date);
      let message;
      if (action === "in" || action === "izin" || action === "sakit" || action === "cuti") {
        if (rec) throw new HttpError(409, "already_recorded",
          `Kamu sudah tercatat hari ini (${statusOf(emp, t.date).label}). Hubungi owner bila keliru.`);
        const sh = settings.shifts[emp.shift];
        const late = action === "in" ? Math.max(0, t.minutes - toMin(sh.start)) : 0;
        const g = action === "in" ? geo : null;
        db.prepare(`INSERT INTO attendance(id,client_id,employee_id,date,status,check_in_at,check_in_hm,
          late_min,note,source,in_geo_lat,in_geo_lng,in_geo_acc,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,'pin',?,?,?,?,?)`)
          .run("att_" + randomBytes(6).toString("hex"), clientId, emp.id, t.date,
            action === "in" ? "hadir" : action,
            action === "in" ? nowIso() : null, action === "in" ? t.hm : null,
            late, note, g?.lat ?? null, g?.lng ?? null, g?.acc ?? null, nowIso(), nowIso());
        message = action === "in"
          ? (late > settings.toleranceMin
            ? `Check-in tercatat, ${first} — terlambat ${late} menit. Tetap semangat ya!`
            : `Check-in tercatat. Selamat bekerja, ${first}! ✓`)
          : action === "sakit"
            ? `Kabar sakit tercatat & masuk laporan owner. Lekas sembuh, ${first}.`
            : action === "cuti"
              ? `Cuti tercatat & masuk laporan owner. Selamat beristirahat, ${first}.`
              : `Izin tercatat & masuk laporan owner. Terima kasih sudah berkabar, ${first}.`;
      } else if (action === "out") {
        // dukung shift lewat tengah malam: cari catatan terbuka hari ini / kemarin
        if (!rec || rec.status !== "hadir" || rec.check_out_hm) {
          const y = recordOn(emp.id, addDays(t.date, -1));
          if (y && y.status === "hadir" && !y.check_out_hm) rec = y;
        }
        if (!rec || rec.status !== "hadir" || rec.check_out_hm)
          throw new HttpError(409, "no_open_checkin", "Belum ada check-in yang bisa di-check-out.");
        db.prepare(`UPDATE attendance SET check_out_at=?, check_out_hm=?,
          note=CASE WHEN ?<>'' THEN ? ELSE note END,
          out_geo_lat=COALESCE(?,out_geo_lat), out_geo_lng=COALESCE(?,out_geo_lng),
          out_geo_acc=COALESCE(?,out_geo_acc), updated_at=? WHERE id=?`)
          .run(nowIso(), t.hm, note, note, geo?.lat ?? null, geo?.lng ?? null, geo?.acc ?? null, nowIso(), rec.id);
        rec = recordOn(emp.id, rec.date);
        const wm = workMinutes(rec);
        message = `Check-out tercatat pukul ${t.hm}. Total kerja ${Math.floor(wm / 60)} jam` +
          (wm % 60 ? ` ${wm % 60} mnt` : "") + `. Hati-hati di jalan, ${first}!`;
      } else throw bad("Aksi tidak dikenal (in/out/izin/sakit/cuti).");
      db.prepare("DELETE FROM sessions WHERE token_hash=?").run(session.token_hash); // token sekali pakai
      audit(emp.name, "attendance." + action, t.date);
      return sendJson(res, 200, { ok: true, message, record: publicRecord(recordOn(emp.id, rec?.date || t.date)) });
    }

    /* --- auth owner --- */
    if (path === "/api/owner/login" && method === "POST") {
      const body = await readJson(req);
      checkLock("__owner__", ip); checkLock("__owner__:global", "*");
      if (!verifySecret(String(body.password || ""), getMeta("owner_password_hash"))) {
        const locked = recordFail("__owner__", ip) || recordFail("__owner__:global", "*", 15, 15);
        audit("owner", "owner.login.failed", ip);
        throw new HttpError(locked ? 429 : 401, locked ? "locked" : "password_wrong",
          locked ? "Terlalu banyak percobaan. Terkunci 5 menit." : "Password owner salah.");
      }
      clearFails("__owner__", ip); clearFails("__owner__:global", "*");
      const token = createSession("owner", null, 12 * 3600000);
      audit("owner", "owner.login", ip);
      const secure = cfg.cookieSecure || (cfg.trustProxy && req.headers["x-forwarded-proto"] === "https");
      return sendJson(res, 200, { ok: true }, { "Set-Cookie":
        `dff_owner=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 3600}` + (secure ? "; Secure" : "") });
    }
    if (path === "/api/owner/logout" && method === "POST") {
      const token = cookieOf(req, "dff_owner");
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha256(token));
      return sendJson(res, 200, { ok: true },
        { "Set-Cookie": "dff_owner=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" });
    }

    /* --- semua endpoint owner di bawah wajib sesi owner --- */
    if (path.startsWith("/api/owner/")) {
      requireOwner(req);
      const q = url.searchParams;

      if (path === "/api/owner/dashboard" && method === "GET") {
        const date = q.get("date") || today().date;
        const sum = daySummary(date);
        const week = [];
        for (let back = 6; back >= 0; back--) {
          const d = addDays(today().date, -back);
          const s = daySummary(d);
          week.push({ date: d, hadir: s.hadir, total: s.total,
            pct: s.total ? Math.round(s.hadir / s.total * 100) : 0, is_today: back === 0 });
        }
        const activity = db.prepare(`SELECT a.*, e.name, e.hue FROM attendance a
          JOIN employees e ON e.id=a.employee_id WHERE a.client_id=?
          ORDER BY a.date DESC, COALESCE(a.check_out_hm, a.check_in_hm, '') DESC LIMIT 8`)
          .all(clientId).map((r) => ({ name: r.name, hue: r.hue, date: r.date,
            status: r.status, check_in: r.check_in_hm, check_out: r.check_out_hm,
            late_min: r.late_min, note: r.note,
            in_location: r.in_geo_lat != null ? { lat: r.in_geo_lat, lng: r.in_geo_lng, accuracy_m: r.in_geo_acc } : null,
            out_location: r.out_geo_lat != null ? { lat: r.out_geo_lat, lng: r.out_geo_lng, accuracy_m: r.out_geo_acc } : null }));
        return sendJson(res, 200, { date, outlet: settings.outlet,
          tolerance_min: settings.toleranceMin,
          kpi: { hadir: sum.hadir, total: sum.total, terlambat: sum.terlambat,
            belum: sum.belum, pulang: sum.pulang, work_minutes: sum.work_minutes,
            overtime_minutes: sum.overtime_minutes },
          week,
          missing: sum.rows.filter((r) => r.key === "belum")
            .map((r) => ({ ...ownerEmp(r.emp), shift_label: settings.shifts[r.emp.shift].label,
              shift_start: settings.shifts[r.emp.shift].start })),
          activity });
      }

      if (path === "/api/owner/rekap" && method === "GET") {
        const r = rekap(q.get("period"), q.get("from"), q.get("to"));
        const t = today().date;
        return sendJson(res, 200, { ...r, shifts: settings.shifts,
          today_detail: activeEmps().map((e) => ({ employee: publicEmp(e), ...statusOf(e, t),
            record: ownerRecord(recordOn(e.id, t)) })) });
      }

      if (path === "/api/owner/report" && method === "GET") {
        const date = q.get("date") || today().date;
        return sendJson(res, 200, { date, text: reportText(date),
          owner_name: settings.ownerName, owner_whatsapp: settings.ownerWhatsApp,
          demo: !!settings.demo });
      }

      if (path === "/api/owner/settings" && method === "PUT") {
        const body = await readJson(req);
        const hmOk = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
        if (body.toleranceMin !== undefined) {
          const tol = Math.round(Number(body.toleranceMin));
          if (!Number.isFinite(tol) || tol < 0 || tol > 120) throw bad("Toleransi terlambat harus 0–120 menit.");
          settings.toleranceMin = tol;
        }
        if (body.shifts !== undefined) {
          if (!body.shifts || typeof body.shifts !== "object") throw bad("Format shift tidak valid.");
          for (const [key, val] of Object.entries(body.shifts)) {
            if (!settings.shifts[key]) throw bad(`Shift "${key}" tidak dikenal.`);
            const label = String(val?.label || "").trim().slice(0, 30);
            if (!label || !hmOk(val?.start) || !hmOk(val?.end) || val.start === val.end)
              throw bad(`Shift ${key}: nama dan jam mulai/selesai (HH:MM, tidak sama) wajib valid.`);
            settings.shifts[key] = { label, start: val.start, end: val.end };
          }
        }
        setMeta("settings", JSON.stringify(settings));
        audit("owner", "settings.update",
          `toleransi ${settings.toleranceMin} mnt; ` +
          Object.values(settings.shifts).map((x) => `${x.label} ${x.start}-${x.end}`).join(", "));
        return sendJson(res, 200, { tolerance_min: settings.toleranceMin, shifts: settings.shifts });
      }

      if (path === "/api/owner/audit" && method === "GET") {
        const limit = Math.min(100, Math.max(1, Math.round(Number(q.get("limit")) || 50)));
        return sendJson(res, 200, { audit: db.prepare(
          "SELECT id,at,actor,action,detail FROM audit_log ORDER BY id DESC LIMIT ?").all(limit) });
      }

      if (path === "/api/owner/employees" && method === "GET")
        return sendJson(res, 200, { employees: allEmps().map(ownerEmp), shifts: settings.shifts });

      if (path === "/api/owner/employees" && method === "POST") {
        const v = validateEmployee(await readJson(req), { requirePin: true });
        const dup = db.prepare(`SELECT id FROM employees WHERE client_id=? AND active=1
          AND lower(name)=lower(?)`).get(clientId, v.name);
        if (dup) throw bad("Nama itu sudah ada di tim aktif.");
        const id = "emp_" + randomBytes(6).toString("hex");
        const count = db.prepare("SELECT COUNT(*) c FROM employees").get().c;
        db.prepare(`INSERT INTO employees(id,client_id,name,role,shift,phone,pin_hash,active,hue,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,1,?,?,?)`).run(id, clientId, v.name, v.role, v.shift, v.phone,
          hashSecret(v.pin), HUES[count % HUES.length], nowIso(), nowIso());
        audit("owner", "employee.create", v.name);
        return sendJson(res, 201, { employee: ownerEmp(empById(id)) });
      }

      const empMatch = path.match(/^\/api\/owner\/employees\/([\w-]+)$/);
      if (empMatch && method === "PATCH") {
        const emp = empById(empMatch[1]);
        if (!emp) throw new HttpError(404, "not_found", "Karyawan tidak ditemukan.");
        const body = await readJson(req);
        if (body.active !== undefined && Object.keys(body).length === 1) {
          db.prepare("UPDATE employees SET active=?, updated_at=? WHERE id=?")
            .run(body.active ? 1 : 0, nowIso(), emp.id);
          audit("owner", body.active ? "employee.activate" : "employee.deactivate", emp.name);
          return sendJson(res, 200, { employee: ownerEmp(empById(emp.id)) });
        }
        const v = validateEmployee({ name: emp.name, role: emp.role, shift: emp.shift,
          phone: emp.phone, ...body }, { requirePin: false });
        db.prepare(`UPDATE employees SET name=?, role=?, shift=?, phone=?,
          pin_hash=CASE WHEN ?<>'' THEN ? ELSE pin_hash END,
          active=COALESCE(?, active), updated_at=? WHERE id=?`)
          .run(v.name, v.role, v.shift, v.phone, v.pin, v.pin ? hashSecret(v.pin) : "",
            body.active === undefined ? null : (body.active ? 1 : 0), nowIso(), emp.id);
        audit("owner", v.pin ? "employee.pin_reset" : "employee.update", v.name);
        return sendJson(res, 200, { employee: ownerEmp(empById(emp.id)) });
      }

      /* koreksi catatan oleh owner (tercatat di audit log) */
      if (path === "/api/owner/attendance/correct" && method === "POST") {
        const body = await readJson(req);
        const emp = empById(String(body.employee_id || ""));
        if (!emp) throw new HttpError(404, "not_found", "Karyawan tidak ditemukan.");
        const date = String(body.date || today().date);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("Tanggal tidak valid.");
        const status = String(body.status || "hadir");
        if (!["hadir", "izin", "sakit", "cuti"].includes(status)) throw bad("Status tidak dikenal.");
        const hm = (v) => v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
        const inHm = status === "hadir" ? hm(body.check_in) : null;
        const outHm = status === "hadir" ? hm(body.check_out) : null;
        if (status === "hadir" && !inHm) throw bad("Jam masuk (HH:MM) wajib untuk status hadir.");
        const reason = String(body.note || "").trim();
        if (reason.length < 3) throw bad("Alasan koreksi wajib diisi (minimal 3 huruf) supaya tercatat di audit.");
        if (status === "hadir" && outHm && outHm === inHm) throw bad("Jam pulang tidak boleh sama dengan jam masuk.");
        const before = recordOn(emp.id, date);
        const beforeTxt = before ? `${before.status} ${before.check_in_hm || "-"}-${before.check_out_hm || "-"}` : "belum tercatat";
        const late = inHm ? Math.max(0, toMin(inHm) - toMin(settings.shifts[emp.shift].start)) : 0;
        db.prepare(`INSERT INTO attendance(id,client_id,employee_id,date,status,check_in_hm,check_out_hm,
            late_min,note,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'owner-correct',?,?)
          ON CONFLICT(employee_id,date) DO UPDATE SET status=excluded.status,
            check_in_hm=excluded.check_in_hm, check_out_hm=excluded.check_out_hm,
            late_min=excluded.late_min, note=excluded.note, source='owner-correct',
            updated_at=excluded.updated_at`)
          .run("att_" + randomBytes(6).toString("hex"), clientId, emp.id, date, status,
            inHm, outHm, late, reason.slice(0, 300), nowIso(), nowIso());
        audit("owner", "attendance.correct",
          `${emp.name} ${date}: ${beforeTxt} -> ${status} ${inHm || "-"}-${outHm || "-"}; alasan: ${reason.slice(0, 200)}`);
        return sendJson(res, 200, { record: publicRecord(recordOn(emp.id, date)) });
      }

      if (path === "/api/owner/export.csv" && method === "GET") {
        const r = rekap(q.get("period"), q.get("from"), q.get("to"));
        const csvCell = (v) => {
          let x = String(v ?? "");
          if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; // anti formula-injection Excel
          return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
        };
        const lines = ["Nama,Jabatan,Shift,Hadir,Terlambat (kali),Total terlambat (menit),Izin,Sakit,Cuti,Tanpa catatan,Total jam kerja,Lembur (jam),Rata-rata jam masuk"];
        for (const row of r.rows) lines.push([row.employee.name, row.employee.role,
          settings.shifts[row.employee.shift].label, row.hadir, row.terlambat, row.late_minutes,
          row.izin, row.sakit, row.cuti, row.tanpa_catatan,
          (row.work_minutes / 60).toFixed(2).replace(".", ","),
          (row.overtime_minutes / 60).toFixed(2).replace(".", ","), row.avg_check_in || "—"]
          .map(csvCell).join(","));
        audit("owner", "export.csv", r.label);
        res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="rekap-absensi-${r.from}_${r.to}.csv"`,
          "Cache-Control": "no-store" });
        return res.end("﻿" + lines.join("\n"));
      }

      if (path === "/api/owner/export.json" && method === "GET") {
        audit("owner", "export.json", "");
        return sendJson(res, 200, { exported_at: nowIso(), client_id: clientId,
          service: "doneforflow-absensi", version: VERSION,
          settings: { brand: settings.brand, brand_kind: settings.brandKind,
            outlet: settings.outlet, owner_name: settings.ownerName,
            owner_whatsapp: settings.ownerWhatsApp, tolerance_min: settings.toleranceMin,
            shifts: settings.shifts, timezone: cfg.timezone, demo: !!settings.demo },
          employees: allEmps().map(ownerEmp), // tanpa pin_hash, selamanya
          attendance: db.prepare(`SELECT a.*, e.name AS employee_name FROM attendance a
            JOIN employees e ON e.id=a.employee_id WHERE a.client_id=? ORDER BY a.date, e.name`)
            .all(clientId).map((r) => ({ ...ownerRecord(r), employee_name: r.employee_name })),
          events: db.prepare(`SELECT event_id,type,created_at,delivered_at,attempts,last_error
            FROM events_outbox ORDER BY created_at`).all() });
      }

      if (path === "/api/owner/events" && method === "GET")
        return sendJson(res, 200, { webhook_configured: !!(cfg.eventWebhookUrl && cfg.integrationSecret),
          events: db.prepare(`SELECT event_id,type,created_at,delivered_at,attempts,last_error
            FROM events_outbox ORDER BY created_at DESC LIMIT 50`).all() });

      if (path === "/api/owner/events/daily" && method === "POST") {
        const body = await readJson(req);
        const date = String(body.date || today().date);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("Tanggal tidak valid.");
        const out = createDailyEvent(date, "owner");
        const dispatch = await dispatchOutbox();
        return sendJson(res, out.created ? 201 : 200, { ...out, dispatch });
      }

      if (path === "/api/owner/demo/reset" && method === "POST") {
        if (!settings.demo) throw new HttpError(403, "not_demo", "Reset hanya tersedia di mode demo.");
        db.exec("DELETE FROM attendance; DELETE FROM employees; DELETE FROM events_outbox;");
        const seed = JSON.parse(readFileSync(join(ROOT, "server", "seed-demo.json"), "utf8"));
        seedEmployees(seed.employees);
        seedDemoHistory();
        audit("owner", "demo.reset", "");
        return sendJson(res, 200, { ok: true });
      }
    }

    throw new HttpError(404, "not_found", "Endpoint tidak ditemukan.");
  }

  /* ---------------- static frontend ---------------- */
  const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
    ".ico": "image/x-icon", ".json": "application/json" };
  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/index.html";
    if (!rel.startsWith("/assets/") && rel !== "/index.html")
      throw new HttpError(404, "not_found", "Halaman tidak ditemukan.");
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(ROOT) || !existsSync(file))
      throw new HttpError(404, "not_found", "Halaman tidak ditemukan.");
    const body = readFileSync(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream",
      "Cache-Control": rel === "/index.html" ? "no-cache" : "public, max-age=3600",
      "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  const server = createServer(async (req, res) => {
    const started = Date.now();
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const origin = req.headers.origin;
    if (origin && cfg.allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
      if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    }
    try {
      const url = new URL(req.url, "http://localhost");
      if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && url.pathname.startsWith("/api/")) {
        const o = req.headers.origin;
        if (o && !cfg.allowedOrigins.includes(o)) {
          let host = "";
          try { host = new URL(o).host; } catch { throw new HttpError(403, "origin", "Origin tidak valid."); }
          if (host !== req.headers.host) throw new HttpError(403, "origin", "Origin tidak diizinkan.");
        }
      }
      if (url.pathname === "/health" || url.pathname.startsWith("/api/"))
        await handleApi(req, res, url);
      else if (req.method === "GET" || req.method === "HEAD") serveStatic(req, res, url);
      else throw new HttpError(405, "method", "Method tidak diizinkan.");
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error("[absensi] error", e);
      if (!res.headersSent)
        sendJson(res, status, { error: { code: e.code || "internal",
          message: status === 500 ? "Terjadi kesalahan di server." : e.message } });
      else res.end();
    } finally {
      log(req.method, req.url?.split("?")[0], res.statusCode, `${Date.now() - started}ms`);
    }
  });

  /* scheduler event harian + retry outbox (ringan, tanpa dependency) */
  const timers = [];
  if (!overrides.disableTimers) {
    const tick = () => {
      const t = today();
      if (t.hm >= cfg.reportTime) {
        const exists = db.prepare("SELECT 1 FROM events_outbox WHERE dedupe_key=?")
          .get(`attendance.daily:${t.date}`);
        if (!exists) createDailyEvent(t.date, "scheduler");
      }
      dispatchOutbox().catch(() => {});
      db.prepare("DELETE FROM sessions WHERE expires_at<?").run(Date.now());
    };
    timers.push(setInterval(tick, 60000));
    timers.forEach((t) => t.unref());
  }

  return { server, db, clientId, settings, generatedOwnerPassword, config: cfg,
    createDailyEvent, dispatchOutbox,
    listen: () => new Promise((resolve) => server.listen(cfg.port, cfg.host, () => resolve(server.address()))),
    close: () => new Promise((resolve) => { timers.forEach(clearInterval); server.close(() => { db.close(); resolve(); }); }) };
}
