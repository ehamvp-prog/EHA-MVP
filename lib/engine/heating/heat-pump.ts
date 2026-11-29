// =====================================================================
// Dual-fuel heat pump — the heating brain for a home like Rex's:
// a heat pump outside, a gas (here propane) furnace inside, one blower.
//
// What can be running at any moment:
//
//   hp_heat      compressor on, reversing valve in HEAT, burner off.
//                Supply is warmer than return (usually 15–30 °F rise).
//   defrost      compressor on, the outdoor board has flipped the valve to
//                COOL to melt ice off the outdoor coil. Supply goes COLD
//                unless the furnace fires to "temper" it (most dual-fuel
//                setups fire the furnace during defrost).
//   furnace_heat compressor off, burner on (cold day below the lock-out /
//                balance point, or emergency heat).
//   cooling      compressor on, reversing valve in COOL, summer.
//   fan_only / off
//
// Why the furnace-and-AC logic gets this wrong:
//   - it treats "condenser drawing power" as "the AC is on", so every heat
//     pump minute was decoded as a cooling blower and a furnace burn during
//     defrost was never counted as gas;
//   - a defrost without furnace tempering looks exactly like cooling (cold
//     supply, compressor on), so it scored SEER2 in January and raised a
//     "cooling without a call" alarm.
//
// Signals, best first:
//   1. Reversing-valve (O/B) relay at the furnace — what the THERMOSTAT is
//      asking for: heat or cool. It does NOT flip during defrost (the outdoor
//      board does that on its own), which is exactly why it helps: valve
//      says HEAT + supply going cold = defrost, not cooling.
//   2. W1 relay — the furnace was called.
//   3. Furnace-channel watts — the inducer adds its watts on top of the
//      blower when the burner is lit (needs hp_blower_w from commissioning).
//   4. Sign of supply − return, outdoor temperature, and the last mode.
// =====================================================================

export type HeatSource = "furnace_ac" | "dual_fuel_heat_pump"

export type DualFuelMode = "hp_heat" | "defrost" | "furnace_heat" | "cooling" | "fan_only" | "off" | "unknown"

export const HEATING_FAMILY: DualFuelMode[] = ["hp_heat", "defrost", "furnace_heat"]

export interface HeatPumpSignature {
  // Condenser watts at/above this = compressor running. Below it is the
  // control board, and on cold days the crankcase heater (tens of watts).
  compressor_on_w: number
  // Furnace-channel watts while the heat pump runs ALONE (blower on the
  // heat-pump tap, no inducer). Captured at commissioning.
  hp_blower_w: number | null
  // Inducer alone, from the furnace signature (inducer_only_w).
  inducer_w: number | null
  // Most brands energize O for COOL. Rheem/Ruud energize B for HEAT.
  ob_energized_means: "cool" | "heat"
}

export const DEFAULT_HEAT_PUMP_SIGNATURE: HeatPumpSignature = {
  compressor_on_w: 100,
  hp_blower_w: null,
  inducer_w: null,
  ob_energized_means: "cool",
}

export interface DualFuelInputs {
  condenserWatts: number | null
  furnaceWatts: number | null
  riseF: number | null // supply − return
  outdoorTempF: number | null
  reversingValveEnergized: boolean | null // O/B relay contact; null = not wired
  furnaceCall: boolean | null // W1 relay contact; null = not wired
  // Burner state from the furnace decoder, used ONLY when the compressor is
  // off (then the furnace channel is the furnace alone and the decoder is right).
  furnaceDecoderBurnerOn: boolean
  furnaceDecoderBlowerOn: boolean
  prevMode: DualFuelMode | null
  sig?: HeatPumpSignature
}

export interface DualFuelResult {
  mode: DualFuelMode
  compressorOn: boolean
  burnerOn: boolean | null // null = can't tell (compressor on, not commissioned, no W1)
  valveCalls: "heat" | "cool" | null
  basis: string[]
  note: string
}

const HEAT_RISE_MIN_F = 8
const COOL_DROP_MIN_F = -4
// With the valve proven in HEAT, a supply this much colder than the return
// (or colder) means the outdoor board flipped it: defrost.
const DEFROST_DROP_F = -2
// Outdoor bands for when there's no valve signal.
const ALWAYS_HEATING_BELOW_F = 40
const NEVER_HEATING_ABOVE_F = 60
// Inducer watts must show up at least this much over the HP blower to call
// the burner lit (inducers ramp; ECM blowers wander a little).
const INDUCER_SHARE = 0.6

function valveCalls(energized: boolean | null, sig: HeatPumpSignature): "heat" | "cool" | null {
  if (energized == null) return null
  if (sig.ob_energized_means === "cool") return energized ? "cool" : "heat"
  return energized ? "heat" : "cool"
}

/** Burner state while the compressor runs. */
function burnerWithCompressor(i: DualFuelInputs, sig: HeatPumpSignature, basis: string[]): boolean | null {
  if (i.furnaceCall != null) {
    basis.push(i.furnaceCall ? "W1 (furnace call) energized" : "W1 off")
    return i.furnaceCall
  }
  if (i.furnaceWatts != null && sig.hp_blower_w != null && sig.inducer_w != null) {
    const threshold = sig.hp_blower_w + INDUCER_SHARE * sig.inducer_w
    const lit = i.furnaceWatts >= threshold
    basis.push(`furnace channel ${Math.round(i.furnaceWatts)} W vs ${Math.round(threshold)} W burner threshold`)
    return lit
  }
  return null
}

export function classifyDualFuel(i: DualFuelInputs): DualFuelResult {
  const sig = i.sig ?? DEFAULT_HEAT_PUMP_SIGNATURE
  const basis: string[] = []
  const compressorOn = i.condenserWatts != null && i.condenserWatts >= sig.compressor_on_w
  const valve = valveCalls(i.reversingValveEnergized, sig)
  if (valve) basis.push(`thermostat valve call: ${valve}`)
  const rise = i.riseF
  const prevHeating = i.prevMode != null && HEATING_FAMILY.includes(i.prevMode)

  // ---- Compressor OFF: the furnace channel is the furnace alone. ---------
  if (!compressorOn) {
    if (i.furnaceDecoderBurnerOn) {
      basis.push("burner lit, compressor off")
      return { mode: "furnace_heat", compressorOn, burnerOn: true, valveCalls: valve, basis, note: "Furnace heating (heat pump off)." }
    }
    if (i.furnaceDecoderBlowerOn) {
      return { mode: "fan_only", compressorOn, burnerOn: false, valveCalls: valve, basis, note: "Blower only." }
    }
    return { mode: "off", compressorOn, burnerOn: false, valveCalls: valve, basis, note: "System idle." }
  }

  basis.push(`compressor drawing ${Math.round(i.condenserWatts as number)} W`)
  const burner = burnerWithCompressor(i, sig, basis)

  // ---- Valve signal wired: it settles heat vs cool. -----------------------
  if (valve === "cool") {
    return { mode: "cooling", compressorOn, burnerOn: burner ?? false, valveCalls: valve, basis, note: "Cooling." }
  }
  if (valve === "heat") {
    if (burner) {
      return { mode: "defrost", compressorOn, burnerOn: true, valveCalls: valve, basis, note: "Defrost — furnace firing to keep the supply air warm." }
    }
    if (rise != null && rise <= DEFROST_DROP_F) {
      basis.push(`supply ${Math.abs(rise).toFixed(1)} °F colder than return`)
      return { mode: "defrost", compressorOn, burnerOn: burner, valveCalls: valve, basis, note: "Defrost — outdoor coil being cleared of ice." }
    }
    return { mode: "hp_heat", compressorOn, burnerOn: burner, valveCalls: valve, basis, note: "Heat pump heating." }
  }

  // ---- No valve signal: rise, outdoor temperature, last mode. -------------
  if (burner) {
    return { mode: "defrost", compressorOn, burnerOn: true, valveCalls: null, basis, note: "Compressor and furnace both running — defrost with furnace tempering." }
  }
  const out = i.outdoorTempF
  if (rise != null && rise >= HEAT_RISE_MIN_F) {
    basis.push(`supply ${rise.toFixed(1)} °F warmer than return`)
    return { mode: "hp_heat", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Heat pump heating." }
  }
  if (rise != null && rise <= COOL_DROP_MIN_F) {
    basis.push(`supply ${Math.abs(rise).toFixed(1)} °F colder than return`)
    const defrost =
      (out != null && out < ALWAYS_HEATING_BELOW_F) ||
      (prevHeating && (out == null || out < NEVER_HEATING_ABOVE_F))
    if (defrost) {
      return { mode: "defrost", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Defrost — cold supply on a heating day, not cooling." }
    }
    return { mode: "cooling", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Cooling." }
  }
  // Small split: start of a cycle or coming out of defrost. Stay with what
  // was running; on a first reading lean on the weather.
  if (prevHeating) {
    return { mode: "hp_heat", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Heat pump heating (warming up)." }
  }
  if (i.prevMode === "cooling") {
    return { mode: "cooling", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Cooling (starting up)." }
  }
  if (out != null) {
    const heat = out < 55
    return {
      mode: heat ? "hp_heat" : "cooling",
      compressorOn,
      burnerOn: burner,
      valveCalls: null,
      basis: [...basis, `outdoor ${Math.round(out)} °F`],
      note: heat ? "Heat pump heating (starting up)." : "Cooling (starting up).",
    }
  }
  return { mode: "unknown", compressorOn, burnerOn: burner, valveCalls: null, basis, note: "Compressor running; can't tell heat from cool yet." }
}

// ---------------------------------------------------------------------
// Heat pump COP — the heating twin of EER.
//   COP = heat delivered ÷ electricity used, both in the same units.
//   1 W = 3.412 BTU/hr.
// Electricity counts the outdoor unit AND the indoor blower, the same way
// the cooling side counts total watts for EER.
// ---------------------------------------------------------------------

export const BTUH_PER_WATT = 3.412

export function heatPumpCop(deliveredBtuh: number | null, totalWatts: number | null): number | null {
  if (deliveredBtuh == null || totalWatts == null) return null
  if (!Number.isFinite(deliveredBtuh) || !Number.isFinite(totalWatts) || totalWatts <= 0 || deliveredBtuh <= 0) return null
  return deliveredBtuh / (totalWatts * BTUH_PER_WATT)
}

/**
 * Rated COP at this outdoor temperature, straight-line between the two
 * AHRI test points (47 °F and 17 °F), held flat outside them. Returns null
 * unless both ratings were entered — no made-up defaults.
 */
export function expectedCop(outdoorTempF: number | null, copAt47: number | null | undefined, copAt17: number | null | undefined): number | null {
  if (outdoorTempF == null || copAt47 == null || copAt17 == null) return null
  if (!(copAt47 > 0) || !(copAt17 > 0)) return null
  const t = Math.min(47, Math.max(17, outdoorTempF))
  return copAt17 + ((t - 17) / 30) * (copAt47 - copAt17)
}

export type CopGrade = "on_rating" | "below" | "well_below" | "over_reading" | "unknown"

export function gradeCop(measured: number | null, expected: number | null): { grade: CopGrade; note: string } {
  if (measured == null) return { grade: "unknown", note: "COP can't be computed yet (need airflow, both air temps and power)." }
  if (measured > 6) {
    return { grade: "over_reading", note: `COP ${measured.toFixed(1)} is higher than a heat pump can do — check the supply sensor placement and the airflow setting.` }
  }
  if (expected == null) return { grade: "unknown", note: `COP ${measured.toFixed(1)}. Enter the AHRI COP at 47 °F and 17 °F to grade it.` }
  const ratio = measured / expected
  if (ratio >= 0.85) return { grade: "on_rating", note: `COP ${measured.toFixed(1)} — on rating (expect about ${expected.toFixed(1)} at this outdoor temperature).` }
  if (ratio >= 0.7) return { grade: "below", note: `COP ${measured.toFixed(1)} — under the ${expected.toFixed(1)} expected. Check airflow, filter, charge and the outdoor coil.` }
  return { grade: "well_below", note: `COP ${measured.toFixed(1)} — well under the ${expected.toFixed(1)} expected. Worth a service visit.` }
}

// ---------------------------------------------------------------------
// Which heat is cheaper right now? (the dual-fuel money question)
//
//   cost of 1 therm DELIVERED by the heat pump = $/kWh × 100,000 ÷ (3,412 × COP)
//   cost of 1 therm DELIVERED by the furnace   = $/therm of fuel ÷ AFUE
//
// They are equal at the break-even COP:
//   COP* = $/kWh × 100,000 × AFUE ÷ (3,412 × $/therm of fuel)
// Above COP*, the heat pump is cheaper. Below it, the furnace is.
// ---------------------------------------------------------------------

export function breakEvenCop(ratePerKwh: number | null, fuelPerTherm: number | null, afuePct: number | null): number | null {
  if (ratePerKwh == null || fuelPerTherm == null || afuePct == null) return null
  if (!(ratePerKwh > 0) || !(fuelPerTherm > 0) || !(afuePct > 0)) return null
  return (ratePerKwh * 100_000 * (afuePct / 100)) / (3_412 * fuelPerTherm)
}

export interface CheaperHeat {
  heatPumpPerDeliveredTherm: number
  furnacePerDeliveredTherm: number
  cheaper: "heat_pump" | "furnace"
}

export function cheaperHeat(cop: number | null, ratePerKwh: number | null, fuelPerTherm: number | null, afuePct: number | null): CheaperHeat | null {
  if (cop == null || !(cop > 0) || ratePerKwh == null || fuelPerTherm == null || afuePct == null || !(afuePct > 0)) return null
  const hp = (ratePerKwh * 100_000) / (3_412 * cop)
  const furnace = fuelPerTherm / (afuePct / 100)
  return { heatPumpPerDeliveredTherm: hp, furnacePerDeliveredTherm: furnace, cheaper: hp <= furnace ? "heat_pump" : "furnace" }
}

// ---------------------------------------------------------------------
// Runtime ledger — fold a day of readings into minutes and fuel by mode.
// ---------------------------------------------------------------------

export interface DualFuelSample {
  mode: DualFuelMode
  seconds: number
  totalWatts: number | null
  gasInputBtuh: number | null // only while the burner is lit
}

export interface DualFuelSummary {
  minutes: Record<DualFuelMode, number>
  defrostCount: number
  kwh: number
  burnerBtu: number
  propaneGallons: number
}

export function summarizeDualFuel(samples: DualFuelSample[], propaneBtuPerGallon = 91_452): DualFuelSummary {
  const minutes: Record<DualFuelMode, number> = { hp_heat: 0, defrost: 0, furnace_heat: 0, cooling: 0, fan_only: 0, off: 0, unknown: 0 }
  let defrostCount = 0
  let kwh = 0
  let burnerBtu = 0
  let prev: DualFuelMode | null = null
  for (const s of samples) {
    minutes[s.mode] += s.seconds / 60
    if (s.mode === "defrost" && prev !== "defrost") defrostCount++
    if (s.totalWatts != null && s.totalWatts > 0) kwh += (s.totalWatts * s.seconds) / 3_600_000
    if (s.gasInputBtuh != null && s.gasInputBtuh > 0) burnerBtu += (s.gasInputBtuh * s.seconds) / 3600
    prev = s.mode
  }
  return { minutes, defrostCount, kwh, burnerBtu, propaneGallons: burnerBtu / propaneBtuPerGallon }
}
