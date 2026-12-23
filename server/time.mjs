export const pad = (n) => String(n).padStart(2, "0");
export const nowIso = () => new Date().toISOString();
export const toMin = (hm) => { const p = String(hm).split(":"); return (+p[0]) * 60 + (+p[1] || 0); };
export const hmOfMin = (m) => pad(Math.floor(((m % 1440) + 1440) % 1440 / 60)) + ":" + pad(((m % 60) + 60) % 60);

export function tzParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return { date: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour}:${o.minute}`,
    minutes: (+o.hour) * 60 + (+o.minute), seconds: +o.second };
}
export function addDays(dateKey, delta) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export function dateKeysBetween(from, to) {
  const keys = []; let cur = from;
  while (cur <= to && keys.length < 400) { keys.push(cur); cur = addDays(cur, 1); }
  return keys;
}
export function fmtDateLong(dateKey, timeZone) {
  return new Date(dateKey + "T12:00:00Z").toLocaleDateString("id-ID",
    { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
