-- One-time setup codes for new edge devices: the website shows a short code (e.g. K7Q2-M9XF) with the installer
-- download; the installer exchanges it once for the device's token (POST /api/edge/pair). Only the sha256 of the
-- code is stored; it expires after a few days and is cleared when used.
alter table company_pcs add column if not exists setup_code_hash text unique;
alter table company_pcs add column if not exists setup_code_expires timestamptz;
