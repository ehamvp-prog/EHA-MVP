-- =====================================================================
-- Homeowner screen settings (Rex's screen). NOT APPLIED automatically.
-- Run once in the Supabase SQL editor, after review.
-- Adds three nullable columns to the EXISTING comfort_profile table.
-- No new tables. Nothing existing changes; Josh's row is untouched.
-- (Comfort temp reuses the existing heat_target_f column.)
-- =====================================================================

alter table comfort_profile add column if not exists away_heat_target_f numeric;   -- away temp
alter table comfort_profile add column if not exists alerts_enabled boolean;       -- null = on
alter table comfort_profile add column if not exists alert_contacts jsonb;         -- [{ name, phone, on }]

-- Logins are NOT stored in any app table. They are Supabase Auth users
-- (Authentication > Users). Set each one's app_metadata with the service
-- role, for example from the SQL editor:
--
--   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"eha_role":"admin"}'
--     where email = '<Josh''s login email>';
--   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"eha_role":"owner","eha_site_id":"rex"}'
--     where email = '<Rex''s login email>';
--
-- (Create the two users first under Authentication > Users > Add user.)
