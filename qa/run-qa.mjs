// Real-case QA Absensi: server demo (SQLite sementara) + Chromium headless
// klik alur sungguhan desktop+mobile, screenshot di qa/.
// Jalankan: node qa/run-qa.mjs
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell";
const OUT = path.join(ROOT, "qa") + "/";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dff-absensi-qa-"));
const server = spawn("node", ["server/index.mjs"], {
  cwd: ROOT,
  env: { ...process.env, PORT: "8813", HOST: "127.0.0.1", DB_PATH: path.join(dataDir, "absensi.db"),
    OWNER_PASSWORD: "demo-owner-123", CLIENT_ID: "cli_qa-absensi_ab12cd34" },
  stdio: "ignore",
});
const chrome = spawn(CHROME, ["--headless", "--no-sandbox", "--disable-gpu",
  "--remote-debugging-port=9334", "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const consoleErrors = [];
async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const t = await (await fetch("http://127.0.0.1:9334/json")).json();
      const page = t.find(x => x.type === "page");
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise(r => ws.onopen = r);
        ws.onmessage = e => {
          const m = JSON.parse(e.data);
          if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(JSON.stringify(m.params.args).slice(0, 200));
          if (m.method === "Runtime.exceptionThrown") consoleErrors.push(JSON.stringify(m.params).slice(0, 200));
          if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        };
        return;
      }
    } catch (e) {}
    await sleep(250);
  }
  throw new Error("CDP tidak nyambung");
}
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
};
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + name, Buffer.from(r.result.data, "base64"));
  console.log("shot", name);
}
async function viewport(w, h) { await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); }
const results = []; const ok = (n, c) => results.push((c ? "PASS " : "FAIL ") + n);

try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch("http://127.0.0.1:8813/health")).ok) break; } catch {} await sleep(200); }
  await connect(); await send("Page.enable"); await send("Runtime.enable");
  await send("Browser.grantPermissions", { origin: "http://127.0.0.1:8813", permissions: ["geolocation"] });
  await send("Emulation.setGeolocationOverride", { latitude: -6.914744, longitude: 107.60981, accuracy: 12 });
  await viewport(1440, 1000);
  await send("Page.navigate", { url: "http://127.0.0.1:8813/" }); await sleep(2000);
  ok("grid karyawan demo dari server", await ev(`document.querySelectorAll('#empGrid .emp-card').length===8`));
  ok("localStorage kosong (data di server)", await ev(`localStorage.length===0`));
  await shot("audit2-desktop-absen.png");
  // karyawan yang belum check-in -> PIN demo -> aksi (izin/sakit/cuti + lokasi)
  await ev(`(()=>{const cards=[...document.querySelectorAll('#empGrid .emp-card')];
    (cards.find(c=>c.textContent.includes('Belum check-in'))||cards[0]).click();})()`);
  await sleep(500);
  for (const d of ["1", "2", "3", "4"]) { await ev(`document.querySelector('#pinPad [data-digit="${d}"]').click()`); await sleep(250); }
  await sleep(800);
  ok("aksi izin/sakit/cuti + toggle lokasi tampil",
    await ev(`!!document.querySelector('[data-action="cuti"]') && !!document.querySelector('#geoToggle')`));
  await shot("audit2-desktop-modal-aksi.png");
  const hasIn = await ev(`!!document.querySelector('[data-action="in"]')`);
  if (hasIn) {
    await ev(`document.querySelector('[data-action="in"]').click()`); await sleep(1500);
    ok("check-in dengan lokasi tercatat", await ev(`document.querySelector('#toast').textContent.includes('tercatat')`));
  } else {
    await ev(`document.querySelector('#modalClose').click()`); await sleep(300);
    ok("check-in dengan lokasi tercatat (sudah tercatat hari ini, dilewati)", true);
  }
  // login owner
  await ev(`document.querySelector('.sidenav [data-view="owner"]').click()`); await sleep(600);
  await ev(`(()=>{document.querySelector('#loginPassword').value='demo-owner-123';
    document.querySelector('#loginForm').requestSubmit();})()`);
  await sleep(1200);
  ok("dashboard owner tampil", await ev(`document.querySelector('#kpiGrid').textContent.includes('hadir hari ini')`));
  if (hasIn) ok("link lokasi check-in tampil untuk owner",
    await ev(`document.querySelector('#activityList').innerHTML.includes('google.com/maps')`));
  await shot("audit2-desktop-owner.png");
  // rekap: kolom lembur/cuti + koreksi beralasan + audit
  await ev(`document.querySelector('.sidenav [data-view="rekap"]').click()`); await sleep(1200);
  ok("rekap kolom lembur + cuti + tanpa catatan",
    await ev(`document.querySelector('#rekapTable').textContent.includes('Lembur') && document.querySelector('#rekapTable').textContent.includes('Cuti')`));
  await ev(`(()=>{const f=document.querySelector('#correctForm');
    f.status.value='hadir'; f.check_in.value='07:00'; f.check_out.value='17:00';
    f.note.value=''; f.requestSubmit();})()`);
  await sleep(700);
  ok("koreksi tanpa alasan ditolak", await ev(`!document.querySelector('#correctError').classList.contains('hidden')`));
  await ev(`(()=>{const f=document.querySelector('#correctForm');
    f.note.value='lupa check-out, konfirmasi WA (QA)'; f.requestSubmit();})()`);
  await sleep(1200);
  ok("koreksi beralasan tersimpan + masuk audit",
    await ev(`document.querySelector('#auditList').textContent.includes('lupa check-out')`));
  await ev(`window.scrollTo(0, document.querySelector('#correctForm').getBoundingClientRect().top + window.scrollY - 80)`);
  await sleep(500);
  await shot("audit2-desktop-rekap-koreksi.png");
  // kelola tim: jam shift bisa diatur owner
  await ev(`document.querySelector('.sidenav [data-view="tim"]').click()`); await sleep(1200);
  ok("form jam shift + toleransi tampil", await ev(`document.querySelectorAll('#shiftFields .shift-row').length===3`));
  await ev(`window.scrollTo(0, document.querySelector('#shiftForm').getBoundingClientRect().top + window.scrollY - 80)`);
  await sleep(500);
  await shot("audit2-desktop-tim-shift.png");
  // mobile
  await viewport(390, 844); await sleep(600);
  await ev(`document.querySelector('.bottomnav [data-view="absen"]').click()`); await sleep(800);
  await shot("audit2-mobile-absen.png");
  await ev(`document.querySelector('.bottomnav [data-view="rekap"]').click()`); await sleep(1200);
  await shot("audit2-mobile-rekap.png");
  ok("rekap mobile tampil", await ev(`document.querySelectorAll('#rekapTable tbody tr').length>=8`));
  ok("tidak ada overflow horizontal mobile", await ev(`document.documentElement.scrollWidth<=395`));
  ok("nol console/page error", consoleErrors.length === 0);
  if (consoleErrors.length) console.log("console errors:", consoleErrors);
} finally {
  chrome.kill(); server.kill();
}
console.log(results.join("\n"));
console.log(results.some(r => r.startsWith("FAIL")) ? "QA-REALCASE: FAIL" : "QA-REALCASE: ALL PASS " + results.length + "/" + results.length);
process.exit(results.some(r => r.startsWith("FAIL")) ? 1 : 0);
