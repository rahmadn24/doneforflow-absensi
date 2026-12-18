import { createApp, configFromEnv } from "./app.mjs";

const app = createApp(configFromEnv());
const addr = await app.listen();
console.log(`[absensi] DoneForFlow Absensi jalan di http://${addr.address}:${addr.port}`);
console.log(`[absensi] client_id=${app.clientId} demo=${!!app.settings.demo} brand="${app.settings.brand}"`);
if (app.generatedOwnerPassword)
  console.log(`[absensi] PASSWORD OWNER AWAL (catat sekarang, hanya tampil sekali): ${app.generatedOwnerPassword}`);
for (const sig of ["SIGTERM", "SIGINT"])
  process.on(sig, async () => { await app.close(); process.exit(0); });
