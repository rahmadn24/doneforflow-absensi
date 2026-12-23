import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDatabase(dbPath) {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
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
  return db;
}
