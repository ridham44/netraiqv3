-- When a company's AI reports get their Gujarati version (a second AI call), set in the super-admin panel:
--   auto        right after every report (the behaviour so far; existing companies keep it)
--   on_request  only when someone opens the report in Gujarati (the default for new companies)
--   off         never
alter table companies add column if not exists gujarati text not null default 'on_request'
  check (gujarati in ('auto', 'on_request', 'off'));
update companies set gujarati = 'auto' where created_at < now();   -- existing companies: no change
