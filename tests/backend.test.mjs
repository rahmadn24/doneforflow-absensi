// QA backend nyata: PIN salah, auth owner, absen masuk/pulang, rekap/laporan,
// event v1 + HMAC, restart persisten. Jalankan: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.mjs";

const dir = mkdtempSync(join(tmpdir(), "absensi-test-"));
const dbPath = join(dir, "absensi.db");
const SECRET = "test-integration-secret";
let app, base, cookie = "", empId, newEmpId;
let webhookHits = [];
let webhook;

async function req(path, { method = "GET", body, token, cookie: c } = {}) {
  const res = await fetch(base + path, { method,
    headers: { "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(c ? { Cookie: c } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const owner = (path, opts = {}) => req(path, { ...opts, cookie });

before(async () => {
  webhook = createServer((rq, rs) => {
    const chunks = [];
    rq.on("data", (c) => chunks.push(c));
    rq.on("end", () => {
      webhookHits.push({ headers: rq.headers, body: Buffer.concat(chunks).toString() });
      rs.writeHead(200); rs.end("{}");
    });
  });
  await new Promise((r) => webhook.listen(0, "127.0.0.1", r));
  app = createApp({ port: 0, host: "127.0.0.1", dbPath, quiet: true, disableTimers: true,
    clientId: "cli_kopi-senja_ab12cd34", ownerPassword: "owner-test-123",
    integrationSecret: SECRET,
    eventWebhookUrl: `http://127.0.0.1:${webhook.address().port}/api/events` });
  const addr = await app.listen();
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => { await app.close(); webhook.close(); rmSync(dir, { recursive: true, force: true }); });

test("health: client_id + db ok", async () => {
  const r = await req("/health");
  assert.equal(r.status, 200);
  assert.equal(r.json.client_id, "cli_kopi-senja_ab12cd34");
  assert.equal(r.json.db, "ok");
});

test("bootstrap publik tidak membocorkan PIN/nomor HP karyawan", async () => {
  const r = await req("/api/bootstrap");
  assert.equal(r.status, 200);
  assert.equal(r.json.employees.length, 8);
  assert.ok(!r.text.includes("6281234567001"), "nomor HP bocor");
  assert.ok(!/pin/i.test(r.text), "field PIN bocor");
  empId = r.json.employees.find((e) => e.today.key === "belum")?.id
    || r.json.employees[0].id;
});

test("endpoint owner tanpa login ditolak 401", async () => {
  for (const p of ["/api/owner/dashboard", "/api/owner/rekap", "/api/owner/report",
                   "/api/owner/employees", "/api/owner/export.json", "/api/owner/export.csv"])
    assert.equal((await req(p)).status, 401, p);
});

test("PIN salah ditolak server 401, PIN benar dapat token aksi", async () => {
  const wrong = await req("/api/attendance/pin", { method: "POST",
    body: { employee_id: empId, pin: "9999" } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error.code, "pin_wrong");
  const ok = await req("/api/attendance/pin", { method: "POST",
    body: { employee_id: empId, pin: "1234" } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.token.length > 20);
  // token palsu tidak bisa absen
  const fake = await req("/api/attendance/action", { method: "POST", token: "palsu",
    body: { action: "in" } });
  assert.equal(fake.status, 401);
  app._token = ok.json.token; app._today = ok.json.today;
});

test("absen masuk -> dobel ditolak -> pulang tercatat (atau izin bila sudah tercatat)", async () => {
  let token = app._token;
  if (!app._today.record) {
    const masuk = await req("/api/attendance/action", { method: "POST", token,
      body: { action: "in", note: "tes QA" } });
    assert.equal(masuk.status, 200, masuk.text);
    assert.equal(masuk.json.record.status, "hadir");
    assert.ok(masuk.json.record.check_in);
    // token sekali pakai
    const reuse = await req("/api/attendance/action", { method: "POST", token,
      body: { action: "out" } });
    assert.equal(reuse.status, 401);
    // PIN lagi -> dobel check-in ditolak, check-out jalan
    const again = await req("/api/attendance/pin", { method: "POST",
      body: { employee_id: empId, pin: "1234" } });
    const dobel = await req("/api/attendance/action", { method: "POST",
      token: again.json.token, body: { action: "in" } });
    assert.equal(dobel.status, 409);
    const again2 = await req("/api/attendance/pin", { method: "POST",
      body: { employee_id: empId, pin: "1234" } });
    const pulang = await req("/api/attendance/action", { method: "POST",
      token: again2.json.token, body: { action: "out" } });
    assert.equal(pulang.status, 200, pulang.text);
    assert.ok(pulang.json.record.check_out);
  }
});

test("login owner salah 401, benar dapat cookie HttpOnly", async () => {
  assert.equal((await req("/api/owner/login", { method: "POST",
    body: { password: "salah" } })).status, 401);
  const ok = await req("/api/owner/login", { method: "POST",
    body: { password: "owner-test-123" } });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get("set-cookie").split(";")[0];
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/);
});

test("dashboard, rekap, laporan, CSV dari server konsisten", async () => {
  const dash = await owner("/api/owner/dashboard");
  assert.equal(dash.status, 200);
  assert.equal(dash.json.week.length, 7);
  assert.equal(dash.json.kpi.total, 8);
  const rekap = await owner("/api/owner/rekap?period=30");
  assert.equal(rekap.json.rows.length, 8);
  assert.ok(rekap.json.rows.some((r) => r.hadir > 0));
  const report = await owner("/api/owner/report");
  assert.match(report.json.text, /Laporan Absensi Kopi Senja/);
  const csv = await owner("/api/owner/export.csv?period=30");
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Nama,Jabatan,Shift,Hadir/);
  assert.match(csv.headers.get("content-disposition"), /rekap-absensi-.*\.csv/);
});

test("tambah karyawan: PIN ter-hash di DB, bisa absen izin, validasi jalan", async () => {
  const badPhone = await owner("/api/owner/employees", { method: "POST", body: {
    name: "Andi Saputra", role: "Barista", shift: "pagi", pin: "4321", phone: "081234567890" } });
  assert.equal(badPhone.status, 400);
  const created = await owner("/api/owner/employees", { method: "POST", body: {
    name: "Andi Saputra", role: "Barista", shift: "pagi", pin: "4321", phone: "6281234567010" } });
  assert.equal(created.status, 201, created.text);
  newEmpId = created.json.employee.id;
  const row = app.db.prepare("SELECT pin_hash FROM employees WHERE id=?").get(newEmpId);
  assert.match(row.pin_hash, /^scrypt\$/);
  assert.ok(!row.pin_hash.includes("4321"));
  const pin = await req("/api/attendance/pin", { method: "POST",
    body: { employee_id: newEmpId, pin: "4321" } });
  assert.equal(pin.status, 200);
  const izin = await req("/api/attendance/action", { method: "POST", token: pin.json.token,
    body: { action: "izin", note: "urusan keluarga" } });
  assert.equal(izin.status, 200);
  assert.equal(izin.json.record.status, "izin");
  const report = await owner("/api/owner/report");
  assert.match(report.json.text, /Andi Saputra/);
});

test("koreksi owner + nonaktifkan karyawan", async () => {
  const fix = await owner("/api/owner/attendance/correct", { method: "POST", body: {
    employee_id: newEmpId, status: "hadir", check_in: "07:05", check_out: "15:10",
    note: "koreksi QA" } });
  assert.equal(fix.status, 200, fix.text);
  assert.equal(fix.json.record.work_minutes, 485);
  const off = await owner(`/api/owner/employees/${newEmpId}`, { method: "PATCH",
    body: { active: false } });
  assert.equal(off.json.employee.active, false);
  const boot = await req("/api/bootstrap");
  assert.ok(!boot.json.employees.some((e) => e.id === newEmpId));
});

test("event attendance.daily kontrak v1 + HMAC webhook + idempoten", async () => {
  const first = await owner("/api/owner/events/daily", { method: "POST", body: {} });
  assert.equal(first.status, 201, first.text);
  const ev = first.json.event;
  assert.equal(ev.version, 1);
  assert.equal(ev.module, "absensi");
  assert.equal(ev.type, "attendance.daily");
  assert.equal(ev.client_id, "cli_kopi-senja_ab12cd34");
  assert.match(ev.event_id, /^[0-9a-f-]{36}$/);
  assert.ok(ev.data.hadir >= 1 && Array.isArray(ev.data.employees));
  assert.ok(!JSON.stringify(ev).includes("6281234567"), "nomor HP tidak boleh di event");
  const second = await owner("/api/owner/events/daily", { method: "POST", body: {} });
  assert.equal(second.status, 200);
  assert.equal(second.json.created, false);
  assert.equal(second.json.event.event_id, ev.event_id);
  assert.equal(webhookHits.length, 1);
  const expected = "sha256=" + createHmac("sha256", SECRET).update(webhookHits[0].body).digest("hex");
  assert.equal(webhookHits[0].headers["x-dff-signature"], expected);
});

test("export.json milik klien tanpa pin_hash", async () => {
  const r = await owner("/api/owner/export.json");
  assert.equal(r.status, 200);
  assert.ok(r.json.attendance.length > 50);
  assert.ok(!r.text.includes("pin_hash") && !r.text.includes("scrypt$"));
});

test("lockout PIN setelah 5x salah", async () => {
  const boot = await req("/api/bootstrap");
  const victim = boot.json.employees[0].id;
  let last;
  for (let i = 0; i < 5; i++)
    last = await req("/api/attendance/pin", { method: "POST",
      body: { employee_id: victim, pin: "0000" } });
  assert.equal(last.status, 429);
  const evenCorrect = await req("/api/attendance/pin", { method: "POST",
    body: { employee_id: victim, pin: "1234" } });
  assert.equal(evenCorrect.status, 429);
});

test("restart server: data persisten dari SQLite yang sama", async () => {
  const beforeCount = app.db.prepare("SELECT COUNT(*) c FROM attendance").get().c;
  await app.close();
  app = createApp({ port: 0, host: "127.0.0.1", dbPath, quiet: true, disableTimers: true,
    clientId: "cli_kopi-senja_ab12cd34", ownerPassword: "owner-test-123" });
  const addr = await app.listen();
  base = `http://127.0.0.1:${addr.port}`;
  const health = await req("/health");
  assert.equal(health.json.client_id, "cli_kopi-senja_ab12cd34");
  const afterCount = app.db.prepare("SELECT COUNT(*) c FROM attendance").get().c;
  assert.equal(afterCount, beforeCount);
  assert.ok(afterCount > 50);
  const login = await req("/api/owner/login", { method: "POST",
    body: { password: "owner-test-123" } });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  const exp = await owner("/api/owner/export.json");
  assert.ok(exp.json.employees.some((e) => e.name === "Andi Saputra"),
    "karyawan hasil tambah harus tetap ada setelah restart");
});
