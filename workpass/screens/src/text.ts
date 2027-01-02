import { useSyncExternalStore } from "react";
import { gu } from "./gu.ts";

/** Texts are written in English where they are used; gu.ts has the Gujarati for each of them. */
let lang: "en" | "gu" = "en";
const ears = new Set<() => void>();
export function setLanguage(l: "en" | "gu") { if (l !== lang) { lang = l; document.documentElement.lang = l; ears.forEach((f) => f()); } }
export const useLanguage = () => useSyncExternalStore((f) => { ears.add(f); return () => void ears.delete(f); }, () => lang);
export function t(s: string, v: Record<string, string | number> = {}): string {
  return ((lang === "gu" && gu[s]) || s).replace(/\{(\w+)\}/g, (m, k) => String(v[k] ?? m));
}

const where = () => (lang === "gu" ? "gu-IN-u-nu-latn" : "en-IN");
const p2 = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const today = () => dayOf(new Date());
export function plus(day: string, n: number) { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + n); return dayOf(d); }
export const dayName = (day: string, long = true) => new Date(`${day}T12:00`).toLocaleDateString(where(), long ? { weekday: "long", day: "numeric", month: "long" } : { day: "numeric", month: "short" });
export const clock = (at: string | null) => (at ? at.slice(-8, -3) : "–");
export const hm = (at: string | null) => (at ? (at.length > 5 ? at.slice(11, 16) : at) : "–");
export const length = (min: number | null) => (min === null ? "–" : min < 60 ? t("{n} min", { n: min }) : t("{h} h {m} min", { h: Math.floor(min / 60), m: min % 60 }));
export function ago(at: string | null) {
  if (!at) return "–";
  const s = Math.max(0, (Date.now() - Date.parse(at.replace(" ", "T"))) / 1000);
  return s < 60 ? t("just now") : s < 3600 ? t("{n} min ago", { n: Math.floor(s / 60) }) : s < 86400 ? t("{n} h ago", { n: Math.floor(s / 3600) }) : t("{n} days ago", { n: Math.floor(s / 86400) });
}
