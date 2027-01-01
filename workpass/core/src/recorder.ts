import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
type Answer = { status: number; login: string[]; body: Buffer };
/** The user name or password was refused. Never tried again by itself: recorders lock an address out after a few tries. */
export class Refused extends Error {}

function get(url: string, auth: string | undefined, ms: number): Promise<Answer> {
  return new Promise((ok, no) => {
    // recorders in the office have their own, unsigned certificates
    const o = { headers: auth ? { authorization: auth } : {}, timeout: ms, agent: false as const }, done = (res: http.IncomingMessage) => {
      const parts: Buffer[] = [];
      res.on("data", (p) => parts.push(p)).on("error", no).on("end", () => ok({ status: res.statusCode ?? 0, login: [res.headers["www-authenticate"] ?? []].flat(), body: Buffer.concat(parts) }));
    };
    const req = url.startsWith("https:") ? https.get(url, { ...o, rejectUnauthorized: false }, done) : http.get(url, o, done);
    const end = setTimeout(() => req.destroy(new Error("timed out")), ms);
    req.on("timeout", () => req.destroy(new Error("timed out"))).on("error", no).on("close", () => clearTimeout(end));
  });
}

/** GET with the login recorders use (digest, or basic). One login per call. */
export async function fetchFrom(url: string, user: string, password: string, ms = 8000): Promise<Buffer> {
  const first = await get(url, undefined, ms);
  if (first.status === 200) return first.body;
  if (first.status !== 401) throw new Error(`the recorder answered ${first.status}`);
  const d = first.login.find((h) => /^digest/i.test(h));
  let auth: string;
  if (d) {
    const c: Record<string, string> = {};
    for (const m of d.slice(6).matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) c[m[1].toLowerCase()] = m[2] ?? m[3];
    if (c.algorithm && !/^md5$/i.test(c.algorithm)) throw new Error(`login type ${c.algorithm} is not supported`);
    const u = new URL(url), uri = u.pathname + u.search, nc = "00000001", cn = randomBytes(8).toString("hex"), qop = c.qop?.split(",").some((x) => x.trim() === "auth");
    const a = md5(`${user}:${c.realm}:${password}`), b = md5(`GET:${uri}`), r = md5(qop ? `${a}:${c.nonce}:${nc}:${cn}:auth:${b}` : `${a}:${c.nonce}:${b}`);
    auth = `Digest username="${user}", realm="${c.realm}", nonce="${c.nonce}", uri="${uri}", response="${r}"${c.opaque ? `, opaque="${c.opaque}"` : ""}${c.algorithm ? `, algorithm=${c.algorithm}` : ""}${qop ? `, qop=auth, nc=${nc}, cnonce="${cn}"` : ""}`;
  } else if (first.login.some((h) => /^basic/i.test(h))) auth = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
  else throw new Refused("The recorder refused the user name or password.");
  const second = await get(url, auth, ms);
  if (second.status === 200) return second.body;
  if (second.status === 401 || second.status === 403) throw new Refused("The recorder refused the user name or password.");
  throw new Error(`the recorder answered ${second.status}`);
}

export interface Place { brand: string; web: string; picture: (channel: number) => string | null; username: string; password: string; max: number }
/** The channels of a recorder with their names: from its own list, else the channels that give a picture. */
export async function findChannels(r: Place): Promise<{ channel: number; name: string }[]> {
  const ask = async (p: string) => (await fetchFrom(r.web + p, r.username, r.password)).toString("utf8"), found = new Map<number, string>();
  const lists = r.brand === "dahua" ? [["/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle", /ChannelTitle\[(\d+)\]\.Name=(.*)/g, 1] as const]
    : r.brand === "hikvision" ? [["/ISAPI/ContentMgmt/InputProxy/channels", /<id>(\d+)<\/id>[\s\S]*?<name>([^<]*)<\/name>/g, 0] as const, ["/ISAPI/System/Video/inputs/channels", /<id>(\d+)<\/id>[\s\S]*?<name>([^<]*)<\/name>/g, 0] as const] : [];
  for (const [path, re, add] of lists) {
    if (found.size) break;
    try {
      for (const m of (await ask(path)).matchAll(re)) found.set(Number(m[1]) + add, m[2].trim());
    } catch (e) {
      if (e instanceof Refused) throw e;
    }
  }
  for (let ch = 1; !found.size && ch <= r.max;) {                      // no list: the first picture alone, so a wrong password is tried once
    const url = (n: number) => r.picture(n), now = ch === 1 ? [1] : Array.from({ length: Math.min(4, r.max - ch + 1) }, (_, i) => ch + i);
    const got = await Promise.all(now.map(async (n) => {
      const u = url(n);
      if (!u) return false;
      try { return isJpeg(await fetchFrom(u, r.username, r.password, 6000)); } catch (e) { if (e instanceof Refused) throw e; return false; }
    }));
    ch += now.length;
    if (got.some(Boolean)) {
      now.forEach((n, i) => got[i] && found.set(n, ""));
      for (; ch <= r.max; ch++) { const u = url(ch); try { if (u && isJpeg(await fetchFrom(u, r.username, r.password, 6000))) found.set(ch, ""); } catch { /* an empty channel */ } }
    }
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(([channel, name]) => ({ channel, name }));
}
export const isJpeg = (b: Buffer) => b.length > 100 && b[0] === 0xff && b[1] === 0xd8;
