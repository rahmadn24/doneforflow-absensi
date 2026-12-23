import { addDays, dateKeysBetween, fmtDateLong, hmOfMin, toMin, tzParts } from "./time.mjs";
import { bad } from "./http.mjs";

export function createAttendanceDomain({ db, clientId, settings, timezone }) {
  const today = () => tzParts(new Date(), timezone);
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
  return { today, activeEmps, allEmps, empById, recordOn, isLate, statusOf,
    workMinutes, shiftMinutes, overtimeMinutes, publicRecord, ownerRecord,
    publicEmp, ownerEmp, daySummary, periodRange, rekap, reportText };
}
