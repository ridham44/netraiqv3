// The AI model that writes the reports: a platform default and an optional override per company, both set in the
// super-admin panel. The list of models (with prices) comes from OpenRouter's public model list, kept for an hour.
import "server-only";
import { singleton } from "./config";
import { exec, one } from "./db";

export const BUILTIN_MODEL = "anthropic/claude-sonnet-5.5";       // the edge device's own default (edge/.env can change it)
export type AiModel = { id: string; name: string; in_per_m: number | null; out_per_m: number | null; context: number | null };

const cache = singleton("aiModels", () => ({ at: 0, list: [] as AiModel[] }));

/** OpenRouter's text models with their prices in US dollars per million tokens (cached for an hour). */
export async function modelList(): Promise<AiModel[]> {
  if (cache.list.length && Date.now() - cache.at < 3600_000) return cache.list;
  try {
    const r = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- OpenRouter's model objects, read field by field below
    const j = (await r.json()) as { data?: Record<string, any>[] };
    const perM = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1000) / 1000 : null; };
    cache.list = (j.data ?? [])
      .filter((m) => typeof m.id === "string" && (m.architecture?.output_modalities ?? ["text"]).includes("text"))
      .map((m) => ({ id: m.id, name: String(m.name ?? m.id), in_per_m: perM(m.pricing?.prompt), out_per_m: perM(m.pricing?.completion),
        context: typeof m.context_length === "number" ? m.context_length : null }))
      .sort((a, b) => a.id.localeCompare(b.id));
    cache.at = Date.now();
  } catch (e) {
    console.warn(`[ai-models] OpenRouter model list not available: ${(e as Error).message}`);
  }
  return cache.list;
}

/** A model id the panel may save: one of OpenRouter's models, or (when the list cannot be loaded) a well-formed id. */
export async function validModel(id: string): Promise<boolean> {
  if (!/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i.test(id) || id.length > 120) return false;
  const list = await modelList();
  return !list.length || list.some((m) => m.id === id);
}

/** The platform settings this file keeps: the report model, and the (cheaper) model that makes Gujarati versions. */
type ModelKey = "ai_model" | "ai_model_translate";

async function getModel(key: ModelKey): Promise<string | null> {
  const r = await one<{ value: unknown }>("select value from platform_settings where key = $1", [key]).catch(() => null);
  return typeof r?.value === "string" && r.value ? r.value : null;
}

async function setModel(key: ModelKey, id: string | null) {
  if (id) await exec(`insert into platform_settings (key, value, updated_at) values ($1, $2, now())
                      on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, JSON.stringify(id)]);
  else await exec("delete from platform_settings where key = $1", [key]);
}

export const defaultModel = () => getModel("ai_model");
export const setDefaultModel = (id: string | null) => setModel("ai_model", id);
/** The model for Gujarati versions of reports (translation only); null = the same model that wrote the report. */
export const translateModel = () => getModel("ai_model_translate");
export const setTranslateModel = (id: string | null) => setModel("ai_model_translate", id);

/** The model a company's edge devices use: the company's own, else the platform default (null = the device's own). */
export async function companyModel(companyModelId: string | null | undefined): Promise<string | null> {
  return companyModelId || (await defaultModel());
}
