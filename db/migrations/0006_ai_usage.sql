-- AI cost log: one row per AI call an edge device makes for a company (OpenRouter: model, tokens, cost in USD as
-- OpenRouter reports it). kind: report | lunch | conference (AI reports), ask ("Ask the AI"), translate (Gujarati
-- version), other. Shown per company in the super-admin panel.
create table if not exists ai_usage (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references companies(id) on delete cascade,
  pc_id       uuid references company_pcs(id) on delete set null,
  kind        text not null check (kind in ('report', 'lunch', 'conference', 'ask', 'translate', 'other')),
  model       text,
  tokens_in   int,
  tokens_out  int,
  cost_usd    numeric(12, 6),
  ref         text,                                  -- e.g. the report id (backfilled rows)
  created_at  timestamptz not null default now()
);
create index if not exists ai_usage_company_time on ai_usage (company_id, created_at desc);

-- Backfill from the reports already stored (reports/<id>.json: cost_usd of the report, gu.cost_usd of its Gujarati
-- version) so the log starts with what was spent before it existed. Unreadable files are skipped.
do $$
declare f record; j jsonb; k text;
begin
  if exists (select 1 from ai_usage) then return; end if;
  for f in select company_id, path, content, updated_at from files where path ~ '^reports/[^/]+\.json$' loop
    begin
      j := convert_from(f.content, 'UTF8')::jsonb;
      k := case when j->>'kind' in ('lunch', 'conference') then j->>'kind' else 'report' end;
      if jsonb_typeof(j->'cost_usd') = 'number' then
        insert into ai_usage (company_id, kind, model, cost_usd, ref, created_at)
        values (f.company_id, k, j->>'model', (j->>'cost_usd')::numeric, j->>'id',
                coalesce((j->>'created_at')::timestamptz, f.updated_at));
      end if;
      if jsonb_typeof(j->'gu'->'cost_usd') = 'number' then
        insert into ai_usage (company_id, kind, model, cost_usd, ref, created_at)
        values (f.company_id, 'translate', j->>'model', (j->'gu'->>'cost_usd')::numeric, j->>'id',
                coalesce((j->'gu'->>'at')::timestamptz, (j->>'created_at')::timestamptz, f.updated_at));
      end if;
    exception when others then null;                 -- not JSON / odd values: skip this file
    end;
  end loop;
end $$;
