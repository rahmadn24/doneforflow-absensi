import { bad } from "./http.mjs";

export function validateEmployee(input, { requirePin, shifts }) {
  const name = String(input.name || "").trim();
  const role = String(input.role || "").trim();
  const shift = String(input.shift || "");
  const phone = String(input.phone || "").replace(/[^0-9]/g, "");
  const pin = input.pin === undefined || input.pin === "" ? "" : String(input.pin);
  if (name.length < 3) throw bad("Nama karyawan minimal 3 huruf.");
  if (!role) throw bad("Jabatan wajib diisi.");
  if (!shifts[shift]) throw bad("Shift tidak dikenal.");
  if (phone && !/^62[0-9]{8,13}$/.test(phone)) throw bad("Nomor WhatsApp harus format 62… (cth. 6281234567890).");
  if ((requirePin || pin) && !/^[0-9]{4}$/.test(pin)) throw bad("PIN harus tepat 4 digit angka.");
  if (pin && (/^(\d)\1{3}$/.test(pin) || ["1234", "4321", "0123", "3210", "1230"].includes(pin)))
    throw bad("PIN terlalu mudah ditebak. Hindari 1234, 4321, atau angka berulang.");
  return { name, role, shift, phone, pin };
}
