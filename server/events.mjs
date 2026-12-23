import { createHmac, randomUUID } from "node:crypto";
import { nowIso } from "./time.mjs";

export function createEventOutbox({ db, clientId, cfg, settings, domain, audit }) {
  function createDailyEvent(date, actor = "system") {
    const dedupe = `attendance.daily:${date}`;
    const existing = db.prepare("SELECT * FROM events_outbox WHERE dedupe_key=?").get(dedupe);
    if (existing) return { event: JSON.parse(existing.envelope), created: false,
      delivered: !!existing.delivered_at };
    const sum = domain.daySummary(date);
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
  return { createDailyEvent, dispatchOutbox };
}
