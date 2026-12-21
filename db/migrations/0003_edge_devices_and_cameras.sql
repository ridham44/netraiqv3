-- Edge devices and cameras are managed from the web panel instead of being fixed in code.
--
--   company_pcs   = edge devices: an office PC or a Raspberry Pi 5 that runs the camera AI. It connects to the API
--                   with its own token (only the sha256 is stored) and fetches its camera list from there.
--   camera_hubs   = an NVR / DVR on the edge device's network: one login, many channels.
--   devices       = cameras (and their live data, as before). kind:
--                     nvr    -> channel <channel> of hub <hub_id>
--                     ip     -> a Wi-Fi / IP camera: connection.rtsp_url and/or connection.snapshot_url
--                     webcam -> a USB or built-in camera of the edge device: connection.index (0, 1, ...)
--                   (devices.source is something else: the program that sent the last heartbeat)
-- Camera passwords are stored encrypted by the API (AES-256-GCM, *_enc columns) and are only ever sent to the edge
-- device the camera belongs to, never to a browser.

-- ---------------------------------------------------------------- edge devices
alter table company_pcs add column if not exists profile text not null default 'pc'
  check (profile in ('pc', 'pi5', 'other'));                 -- pc: OpenVINO on Intel/AMD; pi5: Raspberry Pi 5
alter table company_pcs add column if not exists max_ai int not null default 2 check (max_ai between 0 and 16);
alter table company_pcs add column if not exists info jsonb not null default '{}';    -- reported by the device
alter table company_pcs alter column name set default 'Edge device';

-- ---------------------------------------------------------------- camera hubs (NVR / DVR)
create table if not exists camera_hubs (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies(id) on delete cascade,
  pc_id         uuid references company_pcs(id) on delete set null,         -- the edge device that reaches it
  name          text not null check (length(name) between 1 and 80),
  brand         text not null default 'dahua' check (brand in ('dahua', 'hikvision', 'generic')),
  host          text not null check (length(host) between 1 and 253),
  http_port     int  not null default 443 check (http_port between 1 and 65535),
  https         boolean not null default true,
  rtsp_port     int  not null default 554 check (rtsp_port between 1 and 65535),
  username      text not null default 'admin',
  password_enc  text,
  channels      int  not null default 8 check (channels between 1 and 128),
  -- generic brand only: {channel}, {user}, {password}, {host}, {port} are filled in by the edge device
  rtsp_template     text,
  snapshot_template text,
  created_at    timestamptz not null default now()
);
create index if not exists camera_hubs_company on camera_hubs (company_id);

-- ---------------------------------------------------------------- cameras
alter table devices add column if not exists kind       text check (kind in ('nvr', 'ip', 'webcam'));
alter table devices add column if not exists hub_id     uuid references camera_hubs(id) on delete cascade;
alter table devices add column if not exists channel    int check (channel between 1 and 128);
alter table devices add column if not exists connection jsonb not null default '{}';
alter table devices add column if not exists secret_enc text;
alter table devices add column if not exists enabled    boolean not null default true;
alter table devices add column if not exists ai_on      boolean not null default false;  -- run the AI on it
alter table devices add column if not exists sort       int not null default 0;
alter table devices add column if not exists hint       text;
alter table devices add column if not exists settings   jsonb not null default '{}';    -- extra AI settings (lunch tables, ...)
alter table devices drop constraint if exists devices_nvr_has_hub;
alter table devices add constraint devices_nvr_has_hub check (kind is distinct from 'nvr' or (hub_id is not null and channel is not null));
create unique index if not exists devices_hub_channel on devices (hub_id, channel) where hub_id is not null;
create index if not exists devices_pc on devices (pc_id);

-- the dashboard's default camera per company (was fixed in code)
alter table companies add column if not exists default_device text references devices(id) on delete set null;

-- ---------------------------------------------------------------- commands for an edge device (not only a camera)
alter table commands add column if not exists pc_id uuid references company_pcs(id) on delete cascade;
alter table commands alter column device_id drop not null;
create index if not exists commands_pc on commands (pc_id, created_at desc);

-- ---------------------------------------------------------------- files belong to a company
alter table files add column if not exists company_id uuid references companies(id) on delete cascade;
update files set company_id = (select id from companies where slug = 'work24') where company_id is null;
alter table files alter column company_id set not null;
alter table files drop constraint if exists files_pkey;
alter table files add primary key (company_id, path);
drop index if exists files_prefix;
create index if not exists files_prefix on files (company_id, path text_pattern_ops);
