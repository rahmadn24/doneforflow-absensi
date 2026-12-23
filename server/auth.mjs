import { randomBytes } from "node:crypto";
import { sha256 } from "./secret.mjs";
import { nowIso } from "./time.mjs";
import { HttpError, cookieOf, unauth } from "./http.mjs";

export function createAuth({ db, cfg }) {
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
  const requireOwner = (req) => {
    const s = sessionOf(cookieOf(req, "dff_owner"), "owner");
    if (!s) throw unauth();
    return s;
  };
  return { clientIp, checkLock, recordFail, clearFails, createSession, sessionOf, requireOwner };
}
