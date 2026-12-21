// Creating edge devices and their one-time setup codes: shared by the company's Setup page (server/api/manage.ts)
// and the super-admin panel (server/api/admin.ts).
import "server-only";
import { one, exec } from "./db";
import { SETUP_CODE_DAYS, newSetupCode, newToken, setupCodeHash, tokenHash } from "./secrets";

export const PROFILES = ["pc", "pi5", "other"];

/** A fresh setup code: the code (shown once), its hash (stored) and when it expires. */
export function setupCode() {
  const code = newSetupCode();
  return { code, hash: setupCodeHash(code), expires: new Date(Date.now() + SETUP_CODE_DAYS * 86400e3) };
}

export type NewEdge = { edge: { id: string; name: string; profile: string; max_ai: number; created_at: string };
  token: string; setup_code: string; setup_code_expires: Date };

/** A new edge device of a company, with a token (for installing by hand) and a setup code (for the installers). */
export async function createEdge(co: string, name: string, profile: string, maxAi: number): Promise<NewEdge> {
  const token = newToken(), sc = setupCode();
  const edge = await one<NewEdge["edge"]>(
    `insert into company_pcs (company_id, name, profile, max_ai, token_hash, setup_code_hash, setup_code_expires)
     values ($1, $2, $3, $4, $5, $6, $7) returning id, name, profile, max_ai, created_at`,
    [co, name, profile, maxAi, tokenHash(token), sc.hash, sc.expires]);
  return { edge: edge!, token, setup_code: sc.code, setup_code_expires: sc.expires };
}

/** A new setup code for an edge device; its current token keeps working until the code is used. */
export async function renewSetupCode(co: string, id: string) {
  const sc = setupCode();
  await exec("update company_pcs set setup_code_hash = $3, setup_code_expires = $4 where id = $1 and company_id = $2",
    [id, co, sc.hash, sc.expires]);
  return { setup_code: sc.code, setup_code_expires: sc.expires };
}
