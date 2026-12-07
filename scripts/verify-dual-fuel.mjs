// Verifies the dual-fuel heat pump path (Rex's site: 3-ton heat pump +
// 88,000 BTU/h 80 % furnace converted to propane), the propane fuel math,
// and that the furnace + AC site behaves exactly as before.
// Run: node scripts/verify-dual-fuel.mjs
import "./_ts-resolve.mjs"

const { runEngine } = await import("../lib/engine/index.ts")
const { DEFAULT_FURNACE_SIGNATURE } = await import("../lib/engine/heating/furnace-sequence.ts")
const fuel = await import("../lib/engine/heating/fuel.ts")
const hp = await import("../lib/engine/heating/heat-pump.ts")

let pass = 0
let fail = 0
function check(name, ok, detail = "") {
  if (ok) pass++
  else fail++
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  →  ${detail}` : ""}`)
}
const near = (got, want, tol) => typeof got === "number" && Math.abs(got - want) <= tol

// ---------------------------------------------------------------------
// 1. Propane fuel math (hand-calc: 91,452 BTU per gallon, EIA)
// ---------------------------------------------------------------------
{
  const perTherm = fuel.pricePerTherm("propane", { propanePerGallon: 2.5 })
  check("propane $2.50/gal = $2.7337/therm", near(perTherm, 2.5 / 0.91452, 0.0001), perTherm?.toFixed(4))
  const use = fuel.fuelUsePerHour(88000, "propane")
  check("88,000 BTU/h burns 0.962 gal/h", near(use.gallonsPerHour, 88000 / 91452, 0.0001), use.gallonsPerHour.toFixed(4))
  check("88,000 BTU/h = 0.88 therm/h", near(use.thermsPerHour, 0.88, 1e-9), String(use.thermsPerHour))
  const cost = fuel.fuelCostPerHour(true, 88000, "propane", { propanePerGallon: 2.5 })
  check("88,000 BTU/h propane at $2.50/gal = $2.41/h", near(cost, 0.88 * (2.5 / 0.91452), 0.0001), cost.toFixed(4))
  check("burner off costs 0", fuel.fuelCostPerHour(false, 88000, "propane", { propanePerGallon: 2.5 }) === 0)
  check("propane with no gallon price = null (never the KGS rate)", fuel.fuelCostPerHour(true, 88000, "propane", { gasRatePerTherm: 1.2 }) === null)
  const ng = fuel.fuelCostPerHour(true, 70000, "natural_gas", { gasRatePerTherm: 1.2 })
  check("natural gas unchanged: 70,000 × $1.20/therm = $0.84/h", near(ng, 0.84, 1e-9), String(ng))
}

// ---------------------------------------------------------------------
// 2. Break-even COP — when the heat pump beats propane
//    COP* = $/kWh × 100,000 × AFUE ÷ (3,412 × $/therm)
// ---------------------------------------------------------------------
{
  const perTherm = 2.5 / 0.91452
  const offPeak = hp.breakEvenCop(0.05758, perTherm, 80)
  check("winter off-peak vs $2.50 propane: break-even COP ≈ 0.49", near(offPeak, (0.05758 * 100000 * 0.8) / (3412 * perTherm), 1e-9), offPeak.toFixed(3))
  const onPeak = hp.breakEvenCop(0.20151, perTherm, 80)
  check("winter on-peak vs $2.50 propane: break-even COP ≈ 1.73", near(onPeak, 1.7285, 0.001), onPeak.toFixed(3))
  const c = hp.cheaperHeat(2.5, 0.20151, perTherm, 80)
  check("COP 2.5 on-peak: heat pump cheaper", c.cheaper === "heat_pump", JSON.stringify(c))
  const c2 = hp.cheaperHeat(1.5, 0.20151, perTherm, 80)
  check("COP 1.5 on-peak: furnace cheaper", c2.cheaper === "furnace", JSON.stringify(c2))
}

// ---------------------------------------------------------------------
// 3. COP math
// ---------------------------------------------------------------------
{
  const cop = hp.heatPumpCop(30000, 2600)
  check("COP = 30,000 ÷ (2,600 × 3.412) = 3.38", near(cop, 30000 / (2600 * 3.412), 1e-9), cop.toFixed(3))
  check("COP null with no watts", hp.heatPumpCop(30000, 0) === null)
  check("expected COP: straight line 17→47 °F", near(hp.expectedCop(32, 3.6, 2.3), 2.95, 1e-9))
  check("expected COP held flat below 17 °F", near(hp.expectedCop(5, 3.6, 2.3), 2.3, 1e-9))
  check("expected COP null without both ratings", hp.expectedCop(32, 3.6, null) === null)
  check("grade: 2.8 vs 2.95 = on_rating", hp.gradeCop(2.8, 2.95).grade === "on_rating")
  check("grade: 2.2 vs 2.95 = below", hp.gradeCop(2.2, 2.95).grade === "below")
  check("grade: 1.5 vs 2.95 = well_below", hp.gradeCop(1.5, 2.95).grade === "well_below")
  check("grade: 7 = over_reading (sensor)", hp.gradeCop(7, 2.95).grade === "over_reading")
}

// ---------------------------------------------------------------------
// 4. Mode classifier
// ---------------------------------------------------------------------
const base = {
  condenserWatts: 0,
  furnaceWatts: 5,
  riseF: 0,
  outdoorTempF: 30,
  reversingValveEnergized: null,
  furnaceCall: null,
  furnaceDecoderBurnerOn: false,
  furnaceDecoderBlowerOn: false,
  prevMode: null,
}
const m = (o) => hp.classifyDualFuel({ ...base, ...o })
check("compressor off + burner = furnace_heat", m({ furnaceDecoderBurnerOn: true, riseF: 50 }).mode === "furnace_heat")
check("compressor off + blower = fan_only", m({ furnaceDecoderBlowerOn: true }).mode === "fan_only")
check("crankcase heater 45 W is not the compressor", m({ condenserWatts: 45 }).mode === "off")
check("compressor + hot supply = hp_heat", m({ condenserWatts: 2400, riseF: 22 }).mode === "hp_heat")
check("compressor + cold supply at 30 °F after hp_heat = defrost", m({ condenserWatts: 2200, riseF: -10, prevMode: "hp_heat" }).mode === "defrost")
check("compressor + cold supply at 28 °F, first reading = defrost", m({ condenserWatts: 2200, riseF: -10, outdoorTempF: 28 }).mode === "defrost")
check("compressor + cold supply at 92 °F = cooling", m({ condenserWatts: 2400, riseF: -18, outdoorTempF: 92 }).mode === "cooling")
check("compressor + cold supply at 50 °F after cooling = cooling", m({ condenserWatts: 2400, riseF: -15, outdoorTempF: 50, prevMode: "cooling" }).mode === "cooling")
check("start-up split +2 after hp_heat stays hp_heat", m({ condenserWatts: 2300, riseF: 2, prevMode: "hp_heat" }).mode === "hp_heat")
check("start-up split +2 after cooling stays cooling", m({ condenserWatts: 2300, riseF: 2, prevMode: "cooling", outdoorTempF: 80 }).mode === "cooling")
check("no weather, no history, small split = unknown", m({ condenserWatts: 2300, riseF: 1, outdoorTempF: null }).mode === "unknown")

// With the O/B relay wired (O energized = cool, most brands).
check("O energized = cooling", m({ condenserWatts: 2400, riseF: -18, reversingValveEnergized: true, outdoorTempF: 85 }).mode === "cooling")
check("O off + cold supply = defrost (valve proves it isn't cooling)", m({ condenserWatts: 2200, riseF: -6, reversingValveEnergized: false, outdoorTempF: 55 }).mode === "defrost")
check("O off + hot supply = hp_heat", m({ condenserWatts: 2400, riseF: 20, reversingValveEnergized: false }).mode === "hp_heat")
check("B wiring (Rheem/Ruud): energized = heat", m({ condenserWatts: 2400, riseF: 20, reversingValveEnergized: true, sig: { ...hp.DEFAULT_HEAT_PUMP_SIGNATURE, ob_energized_means: "heat" } }).mode === "hp_heat")

// Burner while the compressor runs.
{
  const r = m({ condenserWatts: 2200, riseF: 12, reversingValveEnergized: false, furnaceCall: true })
  check("W1 on with compressor = defrost with furnace tempering", r.mode === "defrost" && r.burnerOn === true, `${r.mode} ${r.burnerOn}`)
  const sig = { ...hp.DEFAULT_HEAT_PUMP_SIGNATURE, hp_blower_w: 300, inducer_w: 80 }
  check("watts method: 360 W (300 blower + inducer) = burner lit", m({ condenserWatts: 2200, riseF: 10, furnaceWatts: 360, sig }).burnerOn === true)
  check("watts method: 320 W = burner off", m({ condenserWatts: 2200, riseF: 20, furnaceWatts: 320, sig }).burnerOn === false)
  check("not commissioned + no W1 = burner unknown (null)", m({ condenserWatts: 2200, riseF: 20 }).burnerOn === null)
}

// ---------------------------------------------------------------------
// 5. Runtime ledger
// ---------------------------------------------------------------------
{
  const s = hp.summarizeDualFuel([
    { mode: "hp_heat", seconds: 600, totalWatts: 2600, gasInputBtuh: null },
    { mode: "defrost", seconds: 60, totalWatts: 2500, gasInputBtuh: 88000 },
    { mode: "defrost", seconds: 60, totalWatts: 2500, gasInputBtuh: 88000 },
    { mode: "hp_heat", seconds: 600, totalWatts: 2600, gasInputBtuh: null },
    { mode: "defrost", seconds: 60, totalWatts: 2500, gasInputBtuh: 88000 },
  ])
  check("ledger: 2 defrosts counted", s.defrostCount === 2, String(s.defrostCount))
  check("ledger: 20 min heat pump", near(s.minutes.hp_heat, 20, 1e-9))
  check("ledger: 3 min of burner = 4,400 BTU", near(s.burnerBtu, 4400, 1e-6), String(s.burnerBtu))
  check("ledger: 0.048 gal propane", near(s.propaneGallons, 4400 / 91452, 1e-9), s.propaneGallons.toFixed(4))
  check("ledger: kWh = 1.0917", near(s.kwh, (2600 * 1200 + 2500 * 180) / 3_600_000, 1e-9), s.kwh.toFixed(4))
}

// ---------------------------------------------------------------------
// 6. End to end through runEngine — Rex's profile
// ---------------------------------------------------------------------
function devices({ condW, furnaceW, supplyF, supplyRh, returnF, returnRh, staticInWc = 0.5, ob = null, w1 = null }) {
  const t = new Date().toISOString()
  const d = (device_id, payload) => ({ device_id, device_type: null, payload, recorded_at: t, received_at: t })
  const supply = { supply_temp_f: supplyF, supply_rh: supplyRh }
  if (ob != null) supply.ob_energized = ob
  if (w1 != null) supply.w1_call = w1
  return [
    d("rex-condenser-em", { condenser_total_watts: condW }),
    d("rex-furnace-em", { blower_watts: furnaceW }),
    d("rex-supply", supply),
    d("rex-dht22_static", { return_temp_f: returnF, return_rh: returnRh, static_pressure_inwc: staticInWc }),
  ]
}
const REX = {
  system_tonnage: 3,
  cfm_per_ton: 400,
  blower_type: "psc",
  equipment_class: "heat_pump",
  heat_source: "dual_fuel_heat_pump",
  gas_type: "propane",
  propane_price_per_gallon: 2.5,
  furnace_input_nameplate_btuh: 88000,
  furnace_afue_rated_pct: 80,
  furnace_condensing: false,
  heat_cfm: 1200,
}
const OPTS = { liveBarometricInHg: 28.6, readingAt: "2026-12-08T13:00:00Z" } // 7 AM CST Tuesday, off-peak

// (A) Heat pump heating on a 35 °F morning.
{
  const r = runEngine(devices({ condW: 2400, furnaceW: 300, supplyF: 94, supplyRh: 15, returnF: 68, returnRh: 35 }), REX, {
    ...OPTS,
    outdoorTempF: 35,
    prevDualFuelMode: "hp_heat",
    hvacStatus: "HEATING",
  })
  check("(A) dual_fuel_mode = hp_heat", r.dual_fuel_mode === "hp_heat", r.dual_fuel_mode)
  check("(A) operating_mode = heating", r.operating_mode === "heating", r.operating_mode)
  check("(A) no SEER2 in heat pump heat", r.measured_seer2_estimate === null && r.live_eer === null)
  check("(A) COP computed and believable (1.5–5)", typeof r.hp_cop === "number" && r.hp_cop > 1.5 && r.hp_cop < 5, String(r.hp_cop?.toFixed(2)))
  check("(A) no gas burned", r.gas_cost_per_hour === 0 && r.gas_input_btuh === null, `${r.gas_cost_per_hour} ${r.gas_input_btuh}`)
  check("(A) no false alarms", r.mode_disagreements.length === 0, JSON.stringify(r.mode_disagreements))
  check("(A) break-even COP reported", typeof r.break_even_cop === "number", String(r.break_even_cop))
  check("(A) heat pump is the cheaper heat off-peak", r.cheaper_heat_now === "heat_pump", String(r.cheaper_heat_now))
  check("(A) furnace_stage not called a cooling blower", r.furnace_stage !== "cooling_blower", r.furnace_stage)
}

// (B) Defrost without furnace tempering (cold supply) — must NOT read as cooling.
{
  const r = runEngine(devices({ condW: 2200, furnaceW: 300, supplyF: 55, supplyRh: 60, returnF: 68, returnRh: 35 }), REX, {
    ...OPTS,
    outdoorTempF: 28,
    prevDualFuelMode: "hp_heat",
    hvacStatus: "HEATING",
  })
  check("(B) dual_fuel_mode = defrost", r.dual_fuel_mode === "defrost", r.dual_fuel_mode)
  check("(B) operating_mode = heating, not cooling", r.operating_mode === "heating", r.operating_mode)
  check("(B) no SEER2 during defrost", r.measured_seer2_estimate === null && r.capacity_btuh === null)
  check("(B) no 'cooling without a call' alarm", !r.mode_disagreements.some((d) => d.code === "cool_without_call"))
  check("(B) no 'calling for heat, no heat' alarm", !r.mode_disagreements.some((d) => d.code === "stat_heating_no_heat"))
  check("(B) system_state = heating", r.system_state === "heating", r.system_state)
}

// (C) Defrost WITH the propane furnace firing (W1 relay wired).
{
  const r = runEngine(devices({ condW: 2200, furnaceW: 420, supplyF: 82, supplyRh: 20, returnF: 68, returnRh: 35, ob: false, w1: true }), REX, {
    ...OPTS,
    outdoorTempF: 26,
    prevDualFuelMode: "hp_heat",
  })
  check("(C) dual_fuel_mode = defrost", r.dual_fuel_mode === "defrost", r.dual_fuel_mode)
  check("(C) furnace counted as burning", r.furnace_stage === "burn", r.furnace_stage)
  check("(C) propane input = nameplate 88,000", r.gas_input_btuh === 88000, String(r.gas_input_btuh))
  check("(C) propane cost ≈ $2.41/h", near(r.gas_cost_per_hour, 0.88 * (2.5 / 0.91452), 0.001), String(r.gas_cost_per_hour?.toFixed(4)))
  check("(C) gallons/h ≈ 0.962", near(r.fuel_gallons_per_hour, 0.9622, 0.0005), String(r.fuel_gallons_per_hour?.toFixed(4)))
  check("(C) furnace efficiency NOT graded during defrost", r.live_thermal_eff_pct === null, String(r.live_thermal_eff_pct))
  check("(C) no COP during defrost", r.hp_cop === null)
}

// (D) Heat pump locked out, furnace alone on propane (single stage).
{
  const r = runEngine(devices({ condW: 40, furnaceW: 230, supplyF: 120, supplyRh: 10, returnF: 68, returnRh: 35 }), REX, {
    ...OPTS,
    outdoorTempF: 10,
    prevFurnaceStage: "burn",
    prevDualFuelMode: "furnace_heat",
  })
  check("(D) dual_fuel_mode = furnace_heat", r.dual_fuel_mode === "furnace_heat", r.dual_fuel_mode)
  check("(D) burner input 88,000", r.gas_input_btuh === 88000, String(r.gas_input_btuh))
  check("(D) thermal efficiency computed", typeof r.live_thermal_eff_pct === "number", String(r.live_thermal_eff_pct?.toFixed(1)))
  check("(D) priced as propane, not natural gas", near(r.gas_cost_per_hour, 0.88 * (2.5 / 0.91452), 0.001), String(r.gas_cost_per_hour?.toFixed(4)))
  check("(D) no COP with the compressor off", r.hp_cop === null)
}

// (E) Summer cooling on the same heat pump — SEER2 still works.
{
  const r = runEngine(devices({ condW: 2400, furnaceW: 300, supplyF: 55, supplyRh: 92, returnF: 75, returnRh: 50 }), REX, {
    ...OPTS,
    readingAt: "2027-07-14T19:00:00Z",
    outdoorTempF: 92,
    prevDualFuelMode: "cooling",
    prevFurnaceStage: "cooling_blower",
  })
  check("(E) dual_fuel_mode = cooling", r.dual_fuel_mode === "cooling", r.dual_fuel_mode)
  check("(E) SEER2 scored in cooling", typeof r.measured_seer2_estimate === "number" && r.measured_seer2_estimate > 0, String(r.measured_seer2_estimate?.toFixed(2)))
  check("(E) no COP in cooling", r.hp_cop === null)
}

// (F) Josh's furnace + AC site: identical to before (no heat_source set).
{
  const JOSH = {
    system_tonnage: 2,
    cfm_per_ton: 420,
    blower_type: "psc",
    gas_type: "natural_gas",
    gas_rate_per_therm: 1.2,
    furnace_input_nameplate_btuh: 70000,
    furnace_afue_rated_pct: 80,
    heat_cfm: 840,
  }
  const r = runEngine(devices({ condW: 0, furnaceW: 260, supplyF: 128, supplyRh: 10, returnF: 68, returnRh: 40 }), JOSH, {
    ...OPTS,
    outdoorTempF: 40,
    prevFurnaceStage: "burn",
    prevSeasonMode: "heating",
  })
  check("(F) heat_source = furnace_ac", r.heat_source === "furnace_ac", r.heat_source)
  check("(F) dual-fuel fields stay null", r.dual_fuel_mode === null && r.hp_cop === null && r.break_even_cop === null)
  check("(F) natural gas cost = 70,000 × $1.20 = $0.84/h", near(r.gas_cost_per_hour, 0.84, 1e-9), String(r.gas_cost_per_hour))
}

// (G) Older propane furnace profile with only a per-therm price keeps working.
{
  const r = runEngine(devices({ condW: 0, furnaceW: 260, supplyF: 128, supplyRh: 10, returnF: 68, returnRh: 40 }), {
    system_tonnage: 2, cfm_per_ton: 420, blower_type: "psc", gas_type: "propane", gas_rate_per_therm: 2.9,
    furnace_input_nameplate_btuh: 60000, furnace_afue_rated_pct: 80, heat_cfm: 840,
  }, { ...OPTS, outdoorTempF: 40, prevFurnaceStage: "burn", prevSeasonMode: "heating" })
  check("(G) legacy propane per-therm price still used", near(r.gas_cost_per_hour, 0.6 * 2.9, 1e-9), String(r.gas_cost_per_hour))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
