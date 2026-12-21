-- Per-company AI settings, edited on the website (AI & reports page) by the company's owner or admins:
--   {description, goals, look_out_for, prompts: {report?, lunch?, conference?, ask?}}
-- A camera's own description and look-out notes are stored with the camera (devices.settings.description,
-- devices.settings.look_out_for). The edge device receives both in its config and gives them to the AI model with the
-- team-level numbers; the platform's privacy rules are always added under the prompts (web/server/prompts.ts).
alter table companies add column if not exists ai_profile jsonb not null default '{}';
