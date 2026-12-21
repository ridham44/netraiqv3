// Camera passwords in the database: AES-256-GCM with a key derived from SECRETS_KEY (or AUTH_SECRET).
// Stored as "v1.<iv>.<tag>.<ciphertext>" (base64url). Only the API can read them back, to send to the edge device
// that connects to the camera; they are never returned to a browser.
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "./config";

const key = () => {
  if (!env.secretsKey) throw new Error("SECRETS_KEY (or AUTH_SECRET) is not set");
  return createHash("sha256").update(`netraiq-secrets:${env.secretsKey}`).digest();
};

export function encryptSecret(plain: string | null | undefined): string | null {
  if (!plain) return null;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf-8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), ct].map((x) => (typeof x === "string" ? x : x.toString("base64url"))).join(".");
}

/** The password, or null when there is none or it cannot be read (e.g. SECRETS_KEY changed). */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  try {
    const [v, iv, tag, ct] = stored.split(".");
    if (v !== "v1") return null;
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf-8");
  } catch {
    return null;
  }
}

/** sha256 hex of an edge device token (only the hash is stored). */
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new edge device token: "nqe_" + 32 random bytes. */
export const newToken = () => `nqe_${randomBytes(32).toString("base64url")}`;

// One-time setup codes for the edge installer: 8 characters without look-alikes (0/O, 1/I/L), shown as XXXX-XXXX.
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const SETUP_CODE_DAYS = 7;
export const newSetupCode = () => {
  const r = randomBytes(8), c = [...r].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
  return `${c.slice(0, 4)}-${c.slice(4)}`;
};
/** sha256 of a setup code as typed: case, spaces and dashes do not matter. */
export const setupCodeHash = (code: string) =>
  createHash("sha256").update(`netraiq-setup:${code.toUpperCase().replace(/[^A-Z0-9]/g, "")}`).digest("hex");
