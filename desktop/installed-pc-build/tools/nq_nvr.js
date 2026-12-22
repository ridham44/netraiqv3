// --- NVR login: one-time password file, clear error messages, saved password for Setup ---
// An installer or update may leave <data>\nvr-password.pending (plain text). On first use it is encrypted
// for this Windows user (safeStorage), saved for every NVR, and the file is deleted.
var nqPwDone = false;
function nqPendingPw() {
  if (nqPwDone) return;
  const f = path.join(DATA, "nvr-password.pending");
  if (!fs.existsSync(f)) { nqPwDone = true; return; }
  try {
    if (!import_electron2.safeStorage.isEncryptionAvailable()) return;
    const pw = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").replace(/[\r\n]+$/, "");
    if (pw) db.prepare("update hubs set password_enc = ?").run(encrypt(pw.slice(0, 200)));
    fs.unlinkSync(f);
    nqPwDone = true;
  } catch {
  }
}
function nqIsAuth(e) {
  return /\b401\b|unauthori[sz]ed/i.test(String(e?.message ?? e));
}
// Plain-language reason for a failed NVR / camera login. Never contains the password.
function nqNetErr(e, src) {
  let m = String(e?.message ?? e);
  const pw = src?.password ?? "";
  if (pw) m = m.split(pw).join("***").split(encodeURIComponent(pw)).join("***");
  const code = String(e?.code ?? "");
  let host = "the NVR";
  try { host = new URL(String(src?.snapshot_url || src?.rtsp_url || "").replace("{password}", "x")).hostname || host; } catch {}
  if (/lock/i.test(m)) return `The NVR has LOCKED this login after too many wrong tries. Wait about 30 minutes (or restart the NVR), then try once.`;
  if (nqIsAuth(e)) return `The NVR refused the login (401): the username or password is wrong, OR the NVR has locked the account after too many failed tries (Dahua locks it for about 30 minutes). If the password is right: wait 30 minutes or restart the NVR, then try once.`;
  if (/\b403\b|forbidden/i.test(m)) return `The NVR blocked this PC (403 Forbidden): its IP filter / blocklist does not allow this PC's IP address. Allow this PC in the NVR's network security (IP filter) settings.`;
  if (/\b(400|404)\b/.test(m)) return `The NVR has no picture for this channel (${m.match(/\b(400|404)\b/)[1]}): is a camera connected to it? If not, switch this channel off.`;
  if (code === "ECONNREFUSED" || /refused/i.test(m)) return `${host} refused the connection: wrong port or HTTPS setting, or the NVR is blocking this PC's IP address (IP filter).`;
  if (code === "ECONNRESET" || /reset|hang up/i.test(m)) return `${host} cut the connection: usually the NVR's IP filter blocking this PC's IP address, or the wrong HTTPS setting.`;
  if (/timed out|timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|no route|unreachable/i.test(m + " " + code)) return `Cannot reach ${host}: this PC is not on the NVR's network, the address is wrong, or a firewall / the NVR is blocking this PC's IP address.`;
  return m;
}
route("GET /api/manage/hubs/:id/password", ({ params }) => {
  const h = db.prepare("select password_enc from hubs where id = ?").get(params.id) ?? fail("not found", 404);
  return { password: decrypt(h.password_enc) ?? "" };
});
