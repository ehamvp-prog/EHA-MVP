// =====================================================================
// Fuel use and fuel cost — natural gas AND propane.
//
// The engine already knows the burner's INPUT (BTU/hr) while it burns.
// This file turns that into:
//   - how much fuel is going in   (ft³/hr natural gas, gallons/hr propane)
//   - what that fuel costs per hour
//
// Why propane needs its own path:
//   - Propane is bought by the GALLON from a dealer, not by the therm from
//     Kansas Gas Service. The KGS cost-of-gas price must never be applied
//     to a propane home.
//   - Most propane homes have NO gas meter, so the "clock the meter" method
//     in afue.ts can't be used. Input comes from the furnace nameplate
//     (an LP-converted furnace is set up to fire at its rated input).
//
// One gallon of propane = 91,452 BTU (U.S. EIA conversion factor).
// One therm = 100,000 BTU.
// =====================================================================

import type { GasType } from "./afue"

export const BTU_PER_THERM = 100_000
export const PROPANE_BTU_PER_GALLON = 91_452

export interface FuelPrices {
  // $ per therm, all-in (natural gas). For KGS this is filled in by the DB.
  gasRatePerTherm?: number | null
  // $ per gallon delivered (propane). Typed from the propane bill.
  propanePerGallon?: number | null
}

/** $/therm for the fuel actually burned at this home, or null if unknown. */
export function pricePerTherm(gasType: GasType | null, prices: FuelPrices): number | null {
  if (gasType === "propane") {
    const g = prices.propanePerGallon
    if (g == null || !Number.isFinite(g) || g <= 0) return null
    // $/gal ÷ (therms per gallon)
    return g / (PROPANE_BTU_PER_GALLON / BTU_PER_THERM)
  }
  const t = prices.gasRatePerTherm
  if (t == null || !Number.isFinite(t) || t <= 0) return null
  return t
}

export interface FuelUse {
  thermsPerHour: number
  gallonsPerHour: number | null // propane only
}

/** Fuel going into the burner per hour. Null when input is unknown. */
export function fuelUsePerHour(inputBtuh: number | null, gasType: GasType | null): FuelUse | null {
  if (inputBtuh == null || !Number.isFinite(inputBtuh) || inputBtuh < 0) return null
  const thermsPerHour = inputBtuh / BTU_PER_THERM
  const gallonsPerHour = gasType === "propane" ? inputBtuh / PROPANE_BTU_PER_GALLON : null
  return { thermsPerHour, gallonsPerHour }
}

/**
 * Burner cost per hour. 0 when the burner is off, null when we can't price
 * it (no input or no price). Never falls back to the natural-gas price for
 * a propane home.
 */
export function fuelCostPerHour(
  burnerOn: boolean,
  inputBtuh: number | null,
  gasType: GasType | null,
  prices: FuelPrices,
): number | null {
  if (!burnerOn) return 0
  const use = fuelUsePerHour(inputBtuh, gasType)
  const perTherm = pricePerTherm(gasType, prices)
  if (use == null || perTherm == null) return null
  return use.thermsPerHour * perTherm
}
