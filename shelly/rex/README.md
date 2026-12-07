# Rex's site — Shelly scripts

Four devices, four scripts. Each posts to the same ingest address as the
bench site, tagged `site_id: "rex"` so Rex's data never mixes with the
bench house.

| Device | Script | Sends |
|---|---|---|
| Shelly EM Gen3 in the sensor box (furnace 120 V hot leg) | `rex-furnace-em.js` | `blower_watts` (whole furnace) |
| Shelly EM Gen3 at the heat pump (powered 240 V, clamp on one leg) | `rex-condenser-em.js` | `condenser_total_watts` |
| Shelly 1 Gen3 + Plus Add-On (return DHT22 + 0–10 V transducer) | `rex-return-static.js` | `return_temp_f`, `return_rh`, `static_pressure_inwc` |
| Shelly Plus Uni (supply DHT22, O/B and W1 relays) | `rex-supply-uni.js` | `supply_temp_f`, `supply_rh`, `ob_energized`, `w1_call` |

Paste the ingest secret into each script on the device. Never commit it.

## Commissioning on install day (about 30 minutes)

The engine needs Rex's own watt numbers. With the furnace channel watching:

1. Idle (nothing running): note the watts.
2. Fan only (thermostat fan ON): note the watts.
3. Heat pump heat alone (furnace locked out or outdoor warm enough): note the
   furnace-channel watts once the blower settles → `hp_blower_w`.
4. Emergency/aux heat (furnace alone): note inducer-only watts before the
   blower starts, igniter watts, and steady burn watts.
5. Cooling (or test mode): note the blower watts on the cooling tap.

Those go into Rex's `furnace_signature` and `hp_blower_w`. Until they are in,
the furnace burn and the defrost-with-furnace numbers are flagged
"uncommissioned".

## After the PRs are approved

1. Run `scripts/sql/2026-11-29-dual-fuel.sql` in Supabase (heat pump columns +
   Rex's profile row; fill the furnace rating-plate numbers on install day).
2. Run `scripts/sql/2026-12-06-per-house-mirror.sql` (per-house weather,
   homeowner settings and phone notifications, Rex's background jobs).
3. Merge. Rex's readings then fill every dashboard screen (house toggle) and
   his own app at /my-home.

The scripts send the same device types as the original house (`dht22`,
`dht22_static`, `shelly_em_ahu`, `shelly_em_condenser`), so the minute
rollups, cost ledger and furnace decoder treat both houses the same way.
