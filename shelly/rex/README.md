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

## After the PR is approved

1. Run `scripts/sql/2026-11-29-dual-fuel.sql` in Supabase (adds nullable
   columns + Rex's profile row).
2. Add a second cron call: `POST /api/compute/persist?site_id=rex` every minute.
3. Live view for Rex: `GET /api/compute/live?site_id=rex`.
