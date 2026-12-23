import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hashSecret, sha256, verifySecret } from "./secret.mjs";
import { addDays, nowIso, toMin } from "./time.mjs";
import { HttpError, bad, unauth, sendJson, readJson, cookieOf } from "./http.mjs";
import { validateEmployee } from "./employee-validation.mjs";
import { HUES } from "./seed.mjs";

export const VERSION = "2.0.0";

export function createHandleApi({ db, cfg, settings, clientId, domain, events, auth,
  audit, getMeta, setMeta, seedEmployees, seedDemoHistory, root: ROOT }) {
  const { today, activeEmps, allEmps, empById, recordOn, statusOf, workMinutes,
    publicRecord, ownerRecord, publicEmp, ownerEmp, daySummary, rekap, reportText } = domain;
  const { createDailyEvent, dispatchOutbox } = events;
  const { clientIp, checkLock, recordFail, clearFails, createSession, sessionOf, requireOwner } = auth;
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
        const v = validateEmployee(await readJson(req), { requirePin: true, shifts: settings.shifts });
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
          phone: emp.phone, ...body }, { requirePin: false, shifts: settings.shifts });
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
  return handleApi;
}
