-- NetraIQ base schema for plain PostgreSQL.
-- Generated from supabase/schema*.sql (schema.sql .. schema8_files.sql) with the Supabase-only parts left out:
-- row-level security and policies, anon/authenticated/service_role grants, realtime publication, check queries.
-- Only the API connects to the database now, so it needs none of them.

-- ================================================================ from supabase/schema.sql
-- People Counter: Supabase schema.
-- Run once in Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
-- The Pi never gets a secret Supabase key. It calls ingest() with the public anon key
-- plus its own device key, which is checked inside the database.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table if not exists devices (
  id          text primary key,                 -- e.g. 'work24rspi'
  name        text not null default 'Cabin camera',
  device_key  text not null default encode(gen_random_bytes(24), 'hex'),
  last_seen   timestamptz,
  online      boolean not null default false,
  fps         real,
  cpu_temp    real,
  source      text,
  error       text,
  video_url   text,                              -- current Cloudflare quick-tunnel URL
  created_at  timestamptz not null default now()
);

create table if not exists live_state (
  device_id   text primary key references devices(id) on delete cascade,
  inside      int  not null default 0,
  total_in    int  not null default 0,
  total_out   int  not null default 0,
  tracking    int  not null default 0,
  doors       jsonb not null default '[]',
  objects     jsonb not null default '{}',       -- e.g. {"person":2,"laptop":1}
  updated_at  timestamptz not null default now()
);

create table if not exists crossings (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  ts          timestamptz not null default now(),
  door        text not null,
  direction   text not null check (direction in ('in','out')),
  track_id    int
);

create index if not exists crossings_device_ts on crossings (device_id, ts desc);

create table if not exists visits (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  track_id    int,
  door_in     text,
  door_out    text,
  in_time     timestamptz not null default now(),
  out_time    timestamptz,
  duration_s  int,
  status      text not null default 'inside' check (status in ('inside','completed')),
  snapshot_url text,
  clothing    jsonb,                              -- later: {"top":"blue","bottom":"black"}
  ppe         jsonb,                              -- later: {"helmet":true,...}
  attention_pct real                              -- later
);

create index if not exists visits_device_in on visits (device_id, in_time desc);

create index if not exists visits_open on visits (device_id, status) where status = 'inside';

create table if not exists corrections (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  ts          timestamptz not null default now(),
  delta       int not null check (delta in (-1, 1)),
  reason      text
);

-- ---------------------------------------------------------------- history views (IST)
create or replace view hourly_stats as
select device_id,
       date_trunc('hour', ts at time zone 'Asia/Kolkata') as hour,
       count(*) filter (where direction = 'in')  as ins,
       count(*) filter (where direction = 'out') as outs
from crossings group by 1, 2;

create or replace view daily_stats as
select c.device_id, c.day, c.ins, c.outs,
       v.visits, v.avg_duration_s
from (select device_id, (ts at time zone 'Asia/Kolkata')::date as day,
             count(*) filter (where direction = 'in')  as ins,
             count(*) filter (where direction = 'out') as outs
      from crossings group by 1, 2) c
left join (select device_id, (in_time at time zone 'Asia/Kolkata')::date as day,
                  count(*) as visits,
                  round(avg(duration_s))::int as avg_duration_s
           from visits group by 1, 2) v
  on v.device_id = c.device_id and v.day = c.day;

-- ---------------------------------------------------------------- ingest (called by the Pi)
-- p: {"type": "heartbeat"|"live"|"crossing", ...}
create or replace function ingest(p_device text, p_key text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if not exists (select 1 from devices where id = p_device and device_key = p_key) then
    raise exception 'bad device key' using errcode = '28000';
  end if;

  if p->>'type' = 'heartbeat' then
    update devices set last_seen = now(), online = true,
      fps = (p->>'fps')::real, cpu_temp = (p->>'cpu_temp')::real,
      source = p->>'source', error = p->>'error',
      video_url = coalesce(p->>'video_url', video_url)
    where id = p_device;

  elsif p->>'type' = 'live' then
    insert into live_state (device_id, inside, total_in, total_out, tracking, doors, objects, updated_at)
    values (p_device, (p->>'inside')::int, (p->>'total_in')::int, (p->>'total_out')::int,
            coalesce((p->>'tracking')::int, 0), coalesce(p->'doors', '[]'), coalesce(p->'objects', '{}'), now())
    on conflict (device_id) do update set
      inside = excluded.inside, total_in = excluded.total_in, total_out = excluded.total_out,
      tracking = excluded.tracking, doors = excluded.doors, objects = excluded.objects,
      updated_at = now();

  elsif p->>'type' = 'crossing' then
    insert into crossings (device_id, ts, door, direction, track_id)
    values (p_device, coalesce((p->>'ts')::timestamptz, now()), p->>'door', p->>'direction', (p->>'track_id')::int);

    if p->>'direction' = 'in' then
      insert into visits (device_id, track_id, door_in, in_time)
      values (p_device, (p->>'track_id')::int, p->>'door', coalesce((p->>'ts')::timestamptz, now()))
      returning id into v_id;
    else
      -- close the oldest open visit (people often get a new track id on the way out)
      update visits set out_time = coalesce((p->>'ts')::timestamptz, now()),
             door_out = p->>'door', status = 'completed',
             duration_s = extract(epoch from (coalesce((p->>'ts')::timestamptz, now()) - in_time))::int
      where id = (select id from visits where device_id = p_device and status = 'inside'
                  order by in_time limit 1)
      returning id into v_id;
    end if;

  elsif p->>'type' = 'reset' then
    -- counts reset on the Pi (button or new day): close visits still open
    update visits set status = 'completed', out_time = now(),
           duration_s = extract(epoch from (now() - in_time))::int
    where device_id = p_device and status = 'inside';
  else
    raise exception 'unknown type %', p->>'type';
  end if;

  return jsonb_build_object('ok', true, 'visit_id', v_id);
end $$;

-- mark devices offline if no heartbeat for 3 minutes (called by the website)
create or replace function refresh_online() returns void
language sql security definer set search_path = public as $$
  update devices set online = false where online and last_seen < now() - interval '3 minutes';
$$;


-- ================================================================ from supabase/schema2_cabin.sql
-- Cabin Monitor additions: live cabin snapshot, object in/out log, richer visits.
-- Safe to run more than once.

create table if not exists live_cabin (
  device_id      text primary key references devices(id) on delete cascade,
  in_cabin       int not null default 0,
  visitors_today int not null default 0,
  peak_today     int not null default 0,
  objects_now    jsonb not null default '{}',   -- {"chair":2,"laptop":2}
  objects_unique jsonb not null default '{}',   -- {"chair":2,"laptop":3,"tv":1}
  people         jsonb not null default '[]',   -- person cards from Cabin Monitor
  system         jsonb not null default '{}',   -- mode, temp, heat
  updated_at     timestamptz not null default now()
);

create table if not exists object_events (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  label       text not null,
  track_key   text,
  in_time     timestamptz not null,
  out_time    timestamptz,
  duration_s  int,
  status      text not null default 'in_view' check (status in ('in_view','gone'))
);

create index if not exists object_events_dev_in on object_events (device_id, in_time desc);

create index if not exists object_events_open on object_events (device_id, label, track_key) where status = 'in_view';

alter table visits add column if not exists source text default 'door';

-- 'door' (counter) | 'frame' (cabin monitor)
alter table visits add column if not exists doing text;

alter table visits add column if not exists gender jsonb;

alter table visits add column if not exists attention text;

-- ---------------------------------------------------------------- ingest v2
create or replace function ingest(p_device text, p_key text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_ts timestamptz := coalesce((p->>'ts')::timestamptz, now());
begin
  if not exists (select 1 from devices where id = p_device and device_key = p_key) then
    raise exception 'bad device key' using errcode = '28000';
  end if;

  if p->>'type' = 'heartbeat' then
    update devices set last_seen = now(), online = true,
      fps = (p->>'fps')::real, cpu_temp = (p->>'cpu_temp')::real,
      source = p->>'source', error = p->>'error',
      video_url = coalesce(p->>'video_url', video_url)
    where id = p_device;

  elsif p->>'type' = 'live' then
    insert into live_state (device_id, inside, total_in, total_out, tracking, doors, objects, updated_at)
    values (p_device, (p->>'inside')::int, (p->>'total_in')::int, (p->>'total_out')::int,
            coalesce((p->>'tracking')::int, 0), coalesce(p->'doors', '[]'), coalesce(p->'objects', '{}'), now())
    on conflict (device_id) do update set
      inside = excluded.inside, total_in = excluded.total_in, total_out = excluded.total_out,
      tracking = excluded.tracking, doors = excluded.doors, objects = excluded.objects, updated_at = now();

  elsif p->>'type' = 'crossing' then
    insert into crossings (device_id, ts, door, direction, track_id)
    values (p_device, v_ts, p->>'door', p->>'direction', (p->>'track_id')::int);
    if p->>'direction' = 'in' then
      insert into visits (device_id, track_id, door_in, in_time, source)
      values (p_device, (p->>'track_id')::int, p->>'door', v_ts, 'door') returning id into v_id;
    else
      update visits set out_time = v_ts, door_out = p->>'door', status = 'completed',
             duration_s = extract(epoch from (v_ts - in_time))::int
      where id = (select id from visits where device_id = p_device and status = 'inside' and source = 'door'
                  order by in_time limit 1)
      returning id into v_id;
    end if;

  elsif p->>'type' = 'reset' then
    update visits set status = 'completed', out_time = now(),
           duration_s = extract(epoch from (now() - in_time))::int
    where device_id = p_device and status = 'inside'
      and (p->>'source' is null or source = p->>'source');
    if p->>'source' = 'frame' then
      update object_events set status = 'gone', out_time = now(),
             duration_s = extract(epoch from (now() - in_time))::int
      where device_id = p_device and status = 'in_view';
    end if;

  -- ---------- Cabin Monitor
  elsif p->>'type' = 'cabin' then
    insert into live_cabin (device_id, in_cabin, visitors_today, peak_today, objects_now, objects_unique, people, system, updated_at)
    values (p_device, coalesce((p->>'in_cabin')::int, 0), coalesce((p->>'visitors_today')::int, 0),
            coalesce((p->>'peak_today')::int, 0), coalesce(p->'objects_now', '{}'), coalesce(p->'objects_unique', '{}'),
            coalesce(p->'people', '[]'), coalesce(p->'system', '{}'), now())
    on conflict (device_id) do update set
      in_cabin = excluded.in_cabin, visitors_today = excluded.visitors_today, peak_today = excluded.peak_today,
      objects_now = excluded.objects_now, objects_unique = excluded.objects_unique,
      people = excluded.people, system = excluded.system, updated_at = now();

  elsif p->>'type' = 'person_in' then
    insert into visits (device_id, track_id, door_in, in_time, source)
    values (p_device, (p->>'person_id')::int, 'camera', v_ts, 'frame') returning id into v_id;

  elsif p->>'type' = 'person_out' then
    update visits set out_time = v_ts, door_out = 'camera', status = 'completed',
           duration_s = extract(epoch from (v_ts - in_time))::int,
           doing = p->>'doing', gender = p->'gender', attention = p->>'attention',
           ppe = p->'ppe', clothing = p->'clothing'
    where id = (select id from visits where device_id = p_device and status = 'inside' and source = 'frame'
                  and track_id = (p->>'person_id')::int order by in_time desc limit 1)
    returning id into v_id;

  elsif p->>'type' = 'object_in' then
    insert into object_events (device_id, label, track_key, in_time)
    values (p_device, p->>'label', p->>'track_key', v_ts) returning id into v_id;

  elsif p->>'type' = 'object_out' then
    update object_events set out_time = v_ts, status = 'gone',
           duration_s = extract(epoch from (v_ts - in_time))::int
    where id = (select id from object_events where device_id = p_device and status = 'in_view'
                  and label = p->>'label' and track_key = p->>'track_key' order by in_time desc limit 1)
    returning id into v_id;

  else
    raise exception 'unknown type %', p->>'type';
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end $$;


-- ================================================================ from supabase/schema3_identity.sql
-- Re-identification: one "person of the day" across many entries/exits.
create table if not exists identities (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  day         date not null,
  person_no   int not null,                      -- "Person 3" of that day
  first_in    timestamptz not null,
  last_in     timestamptz,
  last_out    timestamptz,
  entries     int not null default 0,
  total_s     int not null default 0,            -- completed sessions only; live session added by the website
  status      text not null default 'inside' check (status in ('inside','out')),
  last_card   jsonb,
  unique (device_id, day, person_no)
);

create index if not exists identities_dev_day on identities (device_id, day desc);

alter table visits add column if not exists person_no int;

alter table visits add column if not exists match_score real;

-- person_in / person_out now carry person_no (decided on the Pi) and the day (IST)
create or replace function ingest_identity(p_device text, p jsonb, v_ts timestamptz)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_day date := (v_ts at time zone 'Asia/Kolkata')::date; v_dur int;
begin
  if p->>'type' = 'person_in' then
    insert into visits (device_id, track_id, door_in, in_time, source, person_no, match_score)
    values (p_device, (p->>'person_id')::int, 'camera', v_ts, 'frame', (p->>'person_no')::int, (p->>'match_score')::real)
    returning id into v_id;
    insert into identities (device_id, day, person_no, first_in, last_in, entries, status)
    values (p_device, v_day, (p->>'person_no')::int, v_ts, v_ts, 1, 'inside')
    on conflict (device_id, day, person_no) do update
      set entries = identities.entries + 1, last_in = v_ts, status = 'inside';
  else
    update visits set out_time = v_ts, door_out = 'camera', status = 'completed',
           duration_s = greatest(0, extract(epoch from (v_ts - in_time))::int),
           doing = p->>'doing', gender = p->'gender', attention = p->>'attention',
           ppe = p->'ppe', clothing = p->'clothing'
    where id = (select id from visits where device_id = p_device and status = 'inside' and source = 'frame'
                  and track_id = (p->>'person_id')::int order by in_time desc limit 1)
    returning id, duration_s into v_id, v_dur;
    if p ? 'person_no' then
      update identities set total_s = total_s + coalesce(v_dur, 0), last_out = v_ts, status = 'out',
             last_card = jsonb_build_object('doing', p->>'doing', 'gender', p->'gender', 'clothing', p->'clothing')
      where device_id = p_device and day = v_day and person_no = (p->>'person_no')::int;
    end if;
  end if;
  return v_id;
end $$;

-- route person_in/person_out in ingest() to the function above
do $$
declare src text;
begin
  select pg_get_functiondef('ingest(text,text,jsonb)'::regprocedure) into src;
  if position('ingest_identity' in src) = 0 then
    src := replace(src,
      $r$  elsif p->>'type' = 'person_in' then$r$,
      $r$  elsif p->>'type' in ('person_in', 'person_out') and p ? 'person_no' then
    v_id := ingest_identity(p_device, p, v_ts);

  elsif p->>'type' = 'person_in' then$r$);
    execute src;
  end if;
end $$;

-- reset (Pi restart) also marks identities out
create or replace function close_identities(p_device text) returns void
language sql security definer set search_path = public as $$
  update identities set status = 'out', last_out = now() where device_id = p_device and status = 'inside';
$$;

-- Totals computed from visits (always consistent, also after a Pi restart closes sessions)
create or replace view person_days as
select device_id, (in_time at time zone 'Asia/Kolkata')::date as day, person_no,
       count(*) as entries, coalesce(sum(duration_s), 0)::int as total_s,
       min(in_time) as first_in, max(out_time) as last_out,
       bool_or(status = 'inside') as inside,
       max(in_time) filter (where status = 'inside') as current_in,
       jsonb_agg(jsonb_build_object('in', in_time, 'out', out_time, 's', duration_s) order by in_time) as sessions
from visits where source = 'frame' and person_no is not null
group by 1, 2, 3;


-- ================================================================ from supabase/schema4_tables.sql
-- Smart Table Monitoring: live state per table + history of changes (state, seats, meals).
create table if not exists live_tables (
  device_id   text not null references devices(id) on delete cascade,
  table_id    text not null,
  data        jsonb not null,                       -- table_monitor output (state, food, seated, meals...)
  updated_at  timestamptz not null default now(),
  primary key (device_id, table_id)
);

create table if not exists table_events (
  id              bigint generated always as identity primary key,
  device_id       text not null references devices(id) on delete cascade,
  table_id        text not null,
  ts              timestamptz not null,
  from_state      text,
  to_state        text,
  prev_duration_s int,
  kind            text,                             -- state | seat | meal
  notes           jsonb not null default '[]',
  food_items      jsonb not null default '[]',
  objects         jsonb not null default '[]',
  person_count    int
);

create index if not exists table_events_dev_ts on table_events (device_id, ts desc);

create unique index if not exists table_events_dedupe on table_events (device_id, table_id, ts, md5(notes::text), coalesce(to_state, ''));

-- route the new message types in ingest()
create or replace function ingest_tables(p_device text, p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare t jsonb; v_id bigint;
begin
  if p->>'type' = 'tables' then
    for t in select * from jsonb_array_elements(coalesce(p->'tables', '[]')) loop
      insert into live_tables (device_id, table_id, data, updated_at)
      values (p_device, t->>'table_id', t, now())
      on conflict (device_id, table_id) do update set data = excluded.data, updated_at = now();
    end loop;
    -- tables removed on the Pi disappear here too
    delete from live_tables where device_id = p_device
      and table_id not in (select x->>'table_id' from jsonb_array_elements(coalesce(p->'tables', '[]')) x);
  else  -- table_event
    insert into table_events (device_id, table_id, ts, from_state, to_state, prev_duration_s, kind, notes,
                              food_items, objects, person_count)
    values (p_device, p->>'table_id', (p->>'time')::timestamptz, p->>'from', p->>'to', (p->>'prev_duration_s')::int,
            coalesce(p->>'kind', case when p->>'from' = p->>'to' then 'seat' else 'state' end),
            coalesce(p->'notes', '[]'), coalesce(p->'food_items', '[]'), coalesce(p->'objects', '[]'),
            (p->>'person_count')::int)
    on conflict do nothing
    returning id into v_id;
  end if;
  return v_id;
end $$;

do $$
declare src text;
begin
  select pg_get_functiondef('ingest(text,text,jsonb)'::regprocedure) into src;
  if position('ingest_tables' in src) = 0 then
    src := replace(src,
      $r$  elsif p->>'type' = 'cabin' then$r$,
      $r$  elsif p->>'type' in ('tables', 'table_event') then
    v_id := ingest_tables(p_device, p);

  elsif p->>'type' = 'cabin' then$r$);
    execute src;
  end if;
end $$;


-- ================================================================ from supabase/schema5_commands.sql
-- Commands from the website to the Pi (e.g. "record a 2-minute test video").
create table if not exists commands (
  id          bigint generated always as identity primary key,
  device_id   text not null references devices(id) on delete cascade,
  kind        text not null check (kind in ('record', 'ai_select')),
  params      jsonb not null default '{}',
  status      text not null default 'pending' check (status in ('pending','running','done','failed')),
  result      jsonb,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);

-- 'ai_select' (the website's AI on/off switches) was added later; this brings older databases up to date.
alter table commands drop constraint if exists commands_kind_check;

alter table commands add constraint commands_kind_check check (kind in ('record', 'ai_select'));

create index if not exists commands_dev on commands (device_id, created_at desc);

-- the Pi asks for the next command (device key checked); it is marked running
create or replace function claim_command(p_device text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c commands;
begin
  if not exists (select 1 from devices where id = p_device and device_key = p_key) then
    raise exception 'bad device key' using errcode = '28000';
  end if;
  -- commands nobody picked up within 10 minutes are dropped
  update commands set status = 'failed', result = '{"error":"not picked up in time"}', finished_at = now()
  where device_id = p_device and status = 'pending' and created_at < now() - interval '10 minutes';
  select * into c from commands where device_id = p_device and status = 'pending' order by created_at limit 1
    for update skip locked;
  if c.id is null then return null; end if;
  update commands set status = 'running', started_at = now() where id = c.id;
  return jsonb_build_object('id', c.id, 'kind', c.kind, 'params', c.params);
end $$;

create or replace function finish_command(p_device text, p_key text, p_id bigint, p_status text, p_result jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from devices where id = p_device and device_key = p_key) then
    raise exception 'bad device key' using errcode = '28000';
  end if;
  update commands set status = p_status, result = p_result,
         finished_at = case when p_status in ('done','failed') then now() else finished_at end
  where id = p_id and device_id = p_device;
end $$;


-- ================================================================ from supabase/schema6_companies.sql
-- NetraIQ schema 6: companies (multi-company SaaS), step 1 of 6.
-- Run once in Supabase Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.
--
-- What it adds:
--   companies     one row per customer (Work24 = company #1)
--   app_users     logins: username + bcrypt password hash (never the password), role, company
--   company_pcs   one row per customer PC; only a hash of the PC's token is stored (the token stays on the PC)
--   devices.company_id / devices.pc_id   every camera belongs to one company (and the PC that runs it)
--
-- Every data table (live_cabin, visits, identities, live_tables, table_events, ...) already points to a
-- camera in `devices`, so its company is always devices.company_id. The website and API filter by that.
-- Nothing in the running system changes yet: the existing website and office PC keep working as they are.
--
-- These new tables are private: no access with the public (anon) key at all, only the server's API
-- (service role) through the functions below.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table if not exists companies (
  id          uuid primary key default gen_random_uuid(),       -- the company's ID ("token" in the plan)
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}$'),   -- short name, e.g. 'work24'
  name        text not null,
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default now()
);

create table if not exists app_users (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid references companies(id) on delete cascade,      -- null only for super-admins
  username             text not null check (username ~ '^[A-Za-z0-9._@-]{3,40}$'),   -- unique, any letter case
  password_hash        text not null,                     -- bcrypt (pgcrypto crypt); the password is never stored
  role                 text not null check (role in ('superadmin', 'owner', 'admin', 'viewer')),
  disabled             boolean not null default false,
  password_changed_at  timestamptz,
  last_login           timestamptz,
  created_at           timestamptz not null default now(),
  constraint app_users_superadmin_no_company check ((role = 'superadmin') = (company_id is null))
);

create unique index if not exists app_users_username on app_users (lower(username));

create index if not exists app_users_company on app_users (company_id);

create table if not exists company_pcs (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references companies(id) on delete cascade,
  name        text not null default 'Office PC',
  token_hash  text not null unique,                       -- sha256 of the PC token; the token itself is only on the PC
  created_by  uuid references app_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz,
  revoked_at  timestamptz                                 -- set = this PC can no longer send data
);

create index if not exists company_pcs_company on company_pcs (company_id);

alter table devices add column if not exists company_id uuid references companies(id) on delete cascade;

alter table devices add column if not exists pc_id uuid references company_pcs(id) on delete set null;

create index if not exists devices_company on devices (company_id);

-- ---------------------------------------------------------------- Work24 = company #1 (all existing cameras)
insert into companies (slug, name) values ('work24', 'Work24') on conflict (slug) do nothing;

update devices set company_id = (select id from companies where slug = 'work24') where company_id is null;

alter table devices alter column company_id set not null;

-- ---------------------------------------------------------------- functions for the API (service role only)
-- Log in: returns the user + company only when the password matches and the account and company are active.
create or replace function check_login(p_username text, p_password text)
returns table (user_id uuid, username text, role text, company_id uuid, company_slug text, company_name text)
language plpgsql security definer set search_path = public, extensions as $$
declare r record;
begin
  select a.id, a.username as uname, a.role as urole, a.company_id as cid, c.slug as cslug, c.name as cname into r
  from app_users a left join companies c on c.id = a.company_id
  where lower(a.username) = lower(p_username) and not a.disabled
    and a.password_hash = crypt(p_password, a.password_hash)
    and (a.company_id is null or c.status = 'active');
  if not found then return; end if;
  update app_users set last_login = now() where app_users.id = r.id;
  user_id := r.id; username := r.uname; role := r.urole;
  company_id := r.cid; company_slug := r.cslug; company_name := r.cname;
  return next;
end $$;

-- Set or change a password (8+ characters), stored as a bcrypt hash.
create or replace function set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'password must be at least 8 characters' using errcode = '22023';
  end if;
  update app_users set password_hash = crypt(p_password, gen_salt('bf', 12)), password_changed_at = now()
  where id = p_user;
  if not found then raise exception 'no such user' using errcode = 'P0002'; end if;
end $$;

-- Add a login to a company (or a super-admin when p_company is null).
create or replace function create_user(p_company uuid, p_username text, p_password text, p_role text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'password must be at least 8 characters' using errcode = '22023';
  end if;
  insert into app_users (company_id, username, password_hash, role)
  values (p_company, p_username, crypt(p_password, gen_salt('bf', 12)), p_role)
  returning id into v_id;
  return v_id;
end $$;

-- Super-admin "New company": the company and its owner login in one step.
create or replace function create_company(p_slug text, p_name text, p_owner_username text, p_owner_password text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_company uuid;
begin
  insert into companies (slug, name) values (lower(p_slug), p_name) returning id into v_company;
  perform create_user(v_company, p_owner_username, p_owner_password, 'owner');
  return v_company;
end $$;


-- ================================================================ from supabase/schema7_contact_firstlogin.sql
-- NetraIQ schema 7: company contact details + "change your password on first sign-in".
-- Run once in Supabase Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.
--
-- What it adds:
--   companies.email / phone / location     contact details of each customer company
--   app_users.email                        where a login's details are e-mailed (optional)
--   app_users.must_change_password         true = this login must pick its own password before anything else.
--                                          Every NEW login starts with true; an admin password reset sets it again.
--                                          Existing logins are not affected (false).

alter table companies add column if not exists email    text check (email is null or length(email) <= 120);

alter table companies add column if not exists phone    text check (phone is null or length(phone) <= 20);

alter table companies add column if not exists location text check (location is null or length(location) <= 120);

alter table app_users add column if not exists email text check (email is null or length(email) <= 120);

alter table app_users add column if not exists must_change_password boolean not null default false;

-- existing logins: false
alter table app_users alter column must_change_password set default true;


-- ================================================================ from supabase/schema8_files.sql
-- NetraIQ schema 8 (self-hosted PostgreSQL only): files that lived in Supabase Storage (bucket ai-reports):
-- notification snapshots + index, AI reports, staff photos, samples. Same paths as in the bucket.
create table if not exists files (
  path          text primary key check (path !~ '(^/|\.\.)'),    -- e.g. alerts/2026-12-12/20261212-162756-fall-28dc.jpg
  content       bytea not null,
  content_type  text not null default 'application/octet-stream',
  size          int generated always as (octet_length(content)) stored,
  updated_at    timestamptz not null default now()
);

create index if not exists files_prefix on files (path text_pattern_ops);

