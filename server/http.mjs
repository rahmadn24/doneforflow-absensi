export class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
export const bad = (msg) => new HttpError(400, "validation", msg);
export const unauth = (msg = "Sesi owner tidak valid. Silakan login lagi.") => new HttpError(401, "unauthorized", msg);

export function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", ...extraHeaders });
  res.end(body);
}
export async function readJson(req) {
  if (!(req.headers["content-type"] || "").includes("application/json"))
    throw new HttpError(415, "unsupported_media_type", "Content-Type harus application/json.");
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 65536) throw bad("Body terlalu besar."); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw bad("Body harus JSON valid."); }
}
export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY", "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};


export const cookieOf = (req, name) => {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
};
