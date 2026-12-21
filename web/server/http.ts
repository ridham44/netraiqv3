// How every API route runs: route(options, handler) checks the login (or the edge device token), parses the body,
// turns the handler's return value into JSON and errors into {"error": "..."} with their status.
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ready } from "./db";
import { type Edge, type Role, type Session, edgeFromRequest, sessionFromRequest } from "./guard";

/** The error shape the website expects: {"error": "..."} with the given status. */
export class HttpError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error ?? status)); }
}
export function fail(message: string, status = 500, extra: Record<string, unknown> = {}): never {
  throw new HttpError(status, { error: message, ...extra });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = Record<string, any>;

export type Ctx = {
  req: NextRequest;
  /** Route parameters ([id], [...path]). */
  params: Record<string, string | string[]>;
  query: URLSearchParams;
  /** The JSON body ({} when none). Not read for `raw` routes: use req.arrayBuffer(). */
  body: Body;
};
export type UserCtx = Ctx & { s: Session; /** the user's company (camera-data routes only) */ co: string };
export type EdgeCtx = Ctx & { edge: Edge };

type Opts = {
  /** Anyone may call it (login, logout, health). */
  public?: boolean;
  /** Only these roles. */
  roles?: Role[];
  /** Every logged-in user, even before the first password change, and with no company (account, own password). */
  anyCompany?: boolean;
  /** Called by an edge device with "Authorization: Bearer nqe_...". */
  edge?: boolean;
  /** Leave the body unread (pictures and files). */
  raw?: boolean;
};

const MAX_JSON = 12 * 1024 * 1024;                     // staff face photos: max 5 x 1.5 MB in base64

type RouteArgs = { params: Promise<Record<string, string | string[]>> };

/* eslint-disable @typescript-eslint/no-explicit-any */
export function route(o: Opts & { edge: true }, fn: (c: EdgeCtx) => unknown): (req: NextRequest, a: RouteArgs) => Promise<Response>;
export function route(o: Opts & { public: true }, fn: (c: Ctx) => unknown): (req: NextRequest, a: RouteArgs) => Promise<Response>;
export function route(o: Opts, fn: (c: UserCtx) => unknown): (req: NextRequest, a: RouteArgs) => Promise<Response>;
export function route(o: Opts, fn: (c: any) => unknown) {
  return async (req: NextRequest, a: RouteArgs): Promise<Response> => {
    try {
      await ready().catch(() => fail("The database is not available right now. Please try again in a minute.", 503));
      const ctx: Ctx & Partial<UserCtx & EdgeCtx> = { req, params: (await a?.params) ?? {}, query: req.nextUrl.searchParams, body: {} };
      if (o.edge) ctx.edge = await edgeFromRequest(req);
      else if (!o.public) {
        const { s, co } = await sessionFromRequest(req, o);
        ctx.s = s;
        ctx.co = co as string;
      }
      if (!o.raw && req.method !== "GET" && req.method !== "HEAD") ctx.body = await readJson(req);
      const out = await fn(ctx);
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? null);
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json(e.body, { status: e.status });
      console.error(`[api] ${req.method} ${req.nextUrl.pathname}:`, e);
      return NextResponse.json({ error: "Something went wrong on the server." }, { status: 500 });
    }
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function readJson(req: NextRequest): Promise<Body> {
  if (Number(req.headers.get("content-length") || 0) > MAX_JSON) fail("request too large", 413);
  const text = await req.text();
  if (text.length > MAX_JSON) fail("request too large", 413);
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    fail("The request body is not valid JSON.", 400);
  }
}

/** A binary body (edge pictures and files), at most `max` bytes. */
export async function readBytes(req: NextRequest, max = 25 * 1024 * 1024): Promise<Buffer> {
  if (Number(req.headers.get("content-length") || 0) > max) fail("request too large", 413);
  const b = Buffer.from(await req.arrayBuffer());
  if (b.length > max) fail("request too large", 413);
  return b;
}

/** One route parameter as text. */
export const param = (c: Ctx, k: string) => {
  const v = c.params[k];
  return Array.isArray(v) ? v.join("/") : (v ?? "");
};

/** An image (or other bytes) response. */
export const bytes = (b: Buffer | Uint8Array, type: string, cache = "no-store") =>
  new Response(new Uint8Array(b), { status: 200, headers: { "Content-Type": type, "Cache-Control": cache } });

/** Protocol and host the browser used (also behind a reverse proxy). */
export function origin(req: NextRequest) {
  const h = (k: string) => req.headers.get(k)?.split(",")[0].trim();
  return { proto: h("x-forwarded-proto") || req.nextUrl.protocol.replace(":", ""), host: h("x-forwarded-host") || h("host") || req.nextUrl.host };
}

/** Delay for wrong passwords (slows down guessing). */
export const slow = () => new Promise((r) => setTimeout(r, 600));
