import { randomBytes } from "node:crypto";

/** A mistake the user can understand and fix; the text is shown on the screen. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export const fail = (message: string, status = 400): never => { throw new UserError(message, status); };

const p2 = (n: number) => String(n).padStart(2, "0");
/** Local day, YYYY-MM-DD. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
/** Local time as stored in the database, YYYY-MM-DD HH:MM:SS. */
export const timeOf = (d: Date) => `${dayOf(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
export const msOf = (at: string) => Date.parse(at.replace(" ", "T"));
export const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const isTime = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s) && !Number.isNaN(msOf(s));

export const newId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;
export const text = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
export function whole(v: unknown, lo: number, hi: number, what: string): number {
  const n = typeof v === "string" && !v.trim() ? NaN : Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`${what} must be a whole number from ${lo} to ${hi}.`);
  return n;
}
export type Body = Record<string, unknown>;
