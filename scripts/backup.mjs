// Backup SQLite satu file (VACUUM INTO) — data plane per klien, arsip = salin file ini.
// Pakai: DB_PATH=data/absensi.db BACKUP_DIR=backups npm run backup
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
const dbPath = process.env.DB_PATH || "data/absensi.db";
const dir = process.env.BACKUP_DIR || "backups";
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const out = join(dir, `absensi-${stamp}.db`);
const db = new DatabaseSync(dbPath, { readOnly: true });
db.prepare("VACUUM INTO ?").run(out);
db.close();
console.log("Backup tersimpan:", out);
