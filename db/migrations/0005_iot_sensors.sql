-- IoT sensors: any device that measures something in the office (ESP32 / Arduino / Raspberry Pi, ...): temperature,
-- humidity, CO2, air quality (PM2.5 / PM10 / TVOC), pressure, noise, light, or any other number.
--
--   iot_sensors   = one sensor, added on the website's Setup page: which device it is, what it measures and where it
--                   is. It sends its readings to POST /api/sensors/readings
--                   with its own token (only the sha256 is stored). last_values holds the newest value of every metric
--                   it has sent, e.g. {"temperature": 24.5, "humidity": 55}.
--   iot_readings  = every reading (at most one per sensor every 10 s) as {"metric": number, ...}, kept for 90 days.
-- The dashboard shows the IoT card only when the company has at least one sensor that has sent a reading, and only
-- the metrics that sensor actually sends.

-- an earlier, unreleased version of this migration made temperature/humidity-only tables
drop table if exists env_readings;
drop table if exists env_sensors;

create table if not exists iot_sensors (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references companies(id) on delete cascade,
  name            text not null check (length(name) between 1 and 80),
  -- which device it is
  device_type     text not null default 'esp32' check (device_type in ('esp32', 'arduino', 'raspberry_pi', 'smart_meter', 'other')),
  model           text check (length(model) <= 80),                  -- e.g. "ESP32 + DHT22", "Sensirion SCD40"
  -- what it measures (the metric names it sends; lib/iot.ts has the known ones)
  metrics         text[] not null default '{}',
  -- where it is
  room            text check (length(room) <= 80),                   -- room / area, e.g. "Server room"
  notes           text check (length(notes) <= 300),                 -- placement, e.g. "on the rack, 1.5 m high"
  token_hash      text not null unique,
  last_seen       timestamptz,
  last_values     jsonb not null default '{}',
  created_at      timestamptz not null default now()
);
create index if not exists iot_sensors_company on iot_sensors (company_id);

create table if not exists iot_readings (
  id              bigserial primary key,
  sensor_id       uuid not null references iot_sensors(id) on delete cascade,
  at              timestamptz not null default now(),
  "values"        jsonb not null check (jsonb_typeof("values") = 'object')
);
create index if not exists iot_readings_sensor_at on iot_readings (sensor_id, at desc);
