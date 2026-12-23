import { randomBytes } from "node:crypto";
import { hashSecret } from "./secret.mjs";
import { addDays, hmOfMin, nowIso, toMin, tzParts } from "./time.mjs";

export const HUES = [174, 32, 210, 262, 150, 350, 24, 195, 120, 285];

export function seedEmployees({ db, clientId }, list) {
  const ins = db.prepare(`INSERT INTO employees(id,client_id,name,role,shift,phone,pin_hash,active,hue,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,1,?,?,?)`);
  list.forEach((e, i) => ins.run("emp_" + randomBytes(6).toString("hex"), clientId,
    e.name, e.role, e.shift, e.phone || "", hashSecret(e.pin), HUES[i % HUES.length], nowIso(), nowIso()));
}
/* Riwayat contoh demo (berlabel) supaya rekap/grafik langsung hidup; hanya mode demo. */
export function seedDemoHistory({ db, clientId, settings, timezone }) {
  const emps = db.prepare("SELECT * FROM employees ORDER BY created_at").all();
  if (!emps.length) return;
  let s = 20261218;
  const rand = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const today = tzParts(new Date(), timezone);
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
