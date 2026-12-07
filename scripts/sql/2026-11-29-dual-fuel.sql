-- =====================================================================
-- Dual-fuel heat pump support (Rex's site). NOT APPLIED automatically.
-- Run once in the Supabase SQL editor, after review.
-- Every column is nullable, so the furnace + AC site keeps working with
-- or without it, and nothing existing changes.
-- =====================================================================

-- Installer profile: what kind of system, and the propane price.
alter table system_profile add column if not exists heat_source text;                -- 'dual_fuel_heat_pump' or null
alter table system_profile add column if not exists propane_price_per_gallon numeric;
alter table system_profile add column if not exists hp_cop_rated_47 numeric;         -- AHRI COP at 47 °F
alter table system_profile add column if not exists hp_cop_rated_17 numeric;         -- AHRI COP at 17 °F
alter table system_profile add column if not exists hp_blower_w numeric;             -- furnace-channel W, heat pump alone
alter table system_profile add column if not exists ob_energized_means text;         -- 'cool' (O) or 'heat' (B)

-- Saved readings: heat pump results.
alter table computed_readings add column if not exists dual_fuel_mode text;
alter table computed_readings add column if not exists hp_cop numeric;
alter table computed_readings add column if not exists hp_cop_expected numeric;
alter table computed_readings add column if not exists hp_cop_grade text;
alter table computed_readings add column if not exists fuel_gallons_per_hour numeric;
alter table computed_readings add column if not exists break_even_cop numeric;
alter table computed_readings add column if not exists cheaper_heat_now text;

-- Rex's profile row. Fill in the blanks from the install day before running.
-- weather_lat / weather_lon are left out on purpose so the home's location
-- never lands in this public repo. Add them afterwards in the SQL editor:
--   update system_profile set weather_lat = ..., weather_lon = ... where site_id = 'rex';
insert into system_profile (
  site_id, heat_source, system_tonnage, cfm_per_ton, equipment_class,
  gas_type, propane_price_per_gallon,
  furnace_input_nameplate_btuh, furnace_afue_rated_pct, furnace_condensing,
  ob_energized_means
)
select
  'rex', 'dual_fuel_heat_pump', 3, 400, 'heat_pump',
  'propane', null,           -- propane $/gal from Rex's latest delivery ticket
  null, null, false,          -- furnace input BTU and AFUE: fill from Rex's own rating plate on install day
  'cool'                      -- O wire = cool on most brands; 'heat' if it's a B (Rheem/Ruud)
where not exists (select 1 from system_profile where site_id = 'rex');
