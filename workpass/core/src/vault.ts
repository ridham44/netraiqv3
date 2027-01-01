import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Camera passwords in the database, sealed with a key the host gives (Windows: kept by the user's own Windows login). */
export class Vault {
  #key: Buffer;
  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("vault key must be 32 bytes");
    this.#key = key;
  }
  seal(plain: string | null | undefined): Buffer | null {
    if (!plain) return null;
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.#key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
  }
  /** null when there is none or it was sealed with another key (data moved to another PC): the password is asked again. */
  open(sealed: Uint8Array | null | undefined): string | null {
    if (!sealed || sealed[0] !== 1) return null;
    try {
      const b = Buffer.from(sealed), d = createDecipheriv("aes-256-gcm", this.#key, b.subarray(1, 13));
      d.setAuthTag(b.subarray(13, 29));
      return Buffer.concat([d.update(b.subarray(29)), d.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
