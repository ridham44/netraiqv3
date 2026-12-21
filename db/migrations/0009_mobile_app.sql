-- NetraIQ mobile app (owners and admins). Only new tables: nothing the website or the edge devices use is changed.

-- Phones that get a push notification for new alerts. user_id is null for the built-in owner login (DASHBOARD_USER).
create table if not exists push_devices (
  fid         text primary key,                  -- Firebase installation ID of the app on one phone
  company_id  uuid not null references companies(id) on delete cascade,
  user_id     uuid references app_users(id) on delete cascade,
  platform    text not null default 'android' check (platform in ('android', 'ios')),
  updated_at  timestamptz not null default now()
);
create index if not exists push_devices_company on push_devices (company_id);

-- Cameras switched off in the app, and whether their AI was running: switching them on again restores it.
create table if not exists mobile_paused_cameras (
  device_id   text primary key references devices(id) on delete cascade,
  ai_on       boolean not null,
  paused_at   timestamptz not null default now()
);

-- A camera switched on again (from the website's setup page, or by the app) is no longer "switched off in the app".
create or replace function mobile_camera_resumed() returns trigger language plpgsql as $$
begin
  delete from mobile_paused_cameras where device_id = new.id;
  return null;
end $$;
drop trigger if exists mobile_camera_resumed on devices;
create trigger mobile_camera_resumed after update of enabled on devices
  for each row when (new.enabled and not old.enabled) execute function mobile_camera_resumed();
