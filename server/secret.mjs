import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

export function hashSecret(secret) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(secret), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function verifySecret(secret, stored) {
  try {
    const [, n, r, p, saltB64, hashB64] = String(stored).split("$");
    const expected = Buffer.from(hashB64, "base64");
    const actual = scryptSync(String(secret), Buffer.from(saltB64, "base64"), expected.length,
      { N: +n, r: +r, p: +p });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch { return false; }
}

