import { join } from "node:path";

export function configFromEnv(env, root) {
  return {
    port: +(env.PORT || 8812),
    host: env.HOST || "0.0.0.0",
    dbPath: env.DB_PATH || join(root, "data", "absensi.db"),
    clientId: env.CLIENT_ID || "",
    integrationSecret: env.INTEGRATION_SECRET || "",
    ownerPassword: env.OWNER_PASSWORD || "",
    demoSeed: env.DEMO_SEED === undefined ? true : /^(1|true|yes)$/i.test(env.DEMO_SEED),
    timezone: env.TIMEZONE || "Asia/Jakarta",
    brand: env.BRAND || "", brandKind: env.BRAND_KIND || "", outlet: env.OUTLET || "",
    ownerName: env.OWNER_NAME || "", ownerWhatsApp: env.OWNER_WHATSAPP || "",
    salesWhatsApp: env.SALES_WHATSAPP || "",
    toleranceMin: env.TOLERANCE_MIN === undefined ? null : +env.TOLERANCE_MIN,
    eventWebhookUrl: env.EVENT_WEBHOOK_URL || "",
    reportTime: env.REPORT_TIME || "21:00", // jam lokal klien: event attendance.daily dibuat
    cookieSecure: /^(1|true|yes)$/i.test(env.COOKIE_SECURE || ""),
    trustProxy: /^(1|true|yes)$/i.test(env.TRUST_PROXY || ""),
    allowedOrigins: (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    seedFile: env.SEED_FILE || "",
    quiet: /^(1|true)$/i.test(env.QUIET || ""),
  };
}

export const DEFAULT_SETTINGS = {
  demo: false, brand: "Bisnis Anda", brandKind: "", outlet: "Outlet utama",
  ownerName: "Owner", ownerWhatsApp: "", salesWhatsApp: "", toleranceMin: 10,
  shifts: {
    pagi: { label: "Pagi", start: "07:00", end: "15:00" },
    siang: { label: "Siang", start: "14:00", end: "22:00" },
    full: { label: "Full", start: "09:00", end: "17:00" },
  },
};
