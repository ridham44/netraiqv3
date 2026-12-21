-- Which AI model writes the reports, set in the super-admin panel: a platform default (platform_settings 'ai_model')
-- and an optional override per company (companies.ai_model). Empty = the platform default; no default = the edge
-- device's own setting (OPENROUTER_MODEL in edge/.env, else its built-in model).
create table if not exists platform_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table companies add column if not exists ai_model text;
