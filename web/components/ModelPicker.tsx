"use client";
import { usePrefs } from "@/lib/prefs";

/** An AI model as GET /api/admin/ai-models lists it (OpenRouter; prices in US dollars per million tokens). */
export type AiModel = { id: string; name: string; in_per_m: number | null; out_per_m: number | null; context: number | null };

export const price = (m?: AiModel | null) => m && m.in_per_m != null && m.out_per_m != null ? `$${m.in_per_m} / $${m.out_per_m}` : "—";

/** A searchable model field: type part of a name or id (e.g. "haiku"); shows the chosen model's price. */
export default function ModelPicker({ models, value, onChange, placeholder, id }:
  { models: AiModel[]; value: string; onChange: (v: string) => void; placeholder: string; id: string }) {
  const { t } = usePrefs();
  const m = models.find((x) => x.id === value);
  return (
    <div className="space-y-1">
      <input className="field w-full font-mono text-sm" list={`${id}-list`} value={value} placeholder={placeholder} spellCheck={false}
        autoComplete="off" onChange={(e) => onChange(e.target.value.trim())} aria-label={placeholder} />
      <datalist id={`${id}-list`}>
        {models.map((x) => <option key={x.id} value={x.id}>{`${x.name} · ${price(x)}`}</option>)}
      </datalist>
      <p className="text-xs text-muted">
        {!value ? null : m ? <>{m.name} · {t("mPrice")}: <b className="num text-fg">{price(m)}</b>{m.context ? ` · ${t("mContext").replace("{n}", m.context.toLocaleString())}` : ""}</>
          : models.length ? <span className="text-bad">{t("mUnknown")}</span> : null}
      </p>
    </div>);
}
