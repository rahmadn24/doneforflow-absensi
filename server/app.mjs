// DoneForFlow Absensi — backend produksi per klien.
// 1 klien = 1 instance + 1 file SQLite (lihat ARSITEKTUR-SCALABLE platform).
// Zero dependency: node:http + node:sqlite + crypto (scrypt/HMAC) bawaan Node >= 22.
// PIN karyawan & password owner TIDAK pernah disimpan plaintext / dikirim ke browser.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { hashSecret, verifySecret } from "./secret.mjs";
import { nowIso, tzParts } from "./time.mjs";
import { HttpError, SECURITY_HEADERS, sendJson } from "./http.mjs";
import { configFromEnv as configFromEnvBase, DEFAULT_SETTINGS } from "./config.mjs";
import { openDatabase } from "./db.mjs";
import { seedEmployees as seedEmployeesBase, seedDemoHistory as seedDemoHistoryBase } from "./seed.mjs";
import { createAttendanceDomain } from "./domain.mjs";
import { createEventOutbox } from "./events.mjs";
import { createAuth } from "./auth.mjs";
import { createHandleApi, VERSION } from "./routes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export { VERSION, hashSecret, verifySecret, tzParts };
export const configFromEnv = (env = process.env) => configFromEnvBase(env, ROOT);

export function createApp(overrides = {}) {
  const cfg = { ...configFromEnv({}), ...overrides };
  const db = openDatabase(cfg.dbPath);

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

  const seedEmployees = (list) => seedEmployeesBase({ db, clientId }, list);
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
    if (settings.demo) seedDemoHistoryBase({ db, clientId, settings, timezone: cfg.timezone });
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

  const domain = createAttendanceDomain({ db, clientId, settings, timezone: cfg.timezone });
  const events = createEventOutbox({ db, clientId, cfg, settings, domain, audit });
  const { createDailyEvent, dispatchOutbox } = events;
  const auth = createAuth({ db, cfg });
  const seedDemoHistory = () => seedDemoHistoryBase({ db, clientId, settings, timezone: cfg.timezone });
  const handleApi = createHandleApi({ db, cfg, settings, clientId, domain, events, auth,
    audit, getMeta, setMeta, seedEmployees, seedDemoHistory, root: ROOT });
  const today = domain.today;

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
