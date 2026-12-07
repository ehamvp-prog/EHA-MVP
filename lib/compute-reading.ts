// =====================================================================
// Shared live-compute pipeline used by BOTH the display route
// (/api/compute/live) and the persistence route (/api/compute/persist).
// Keeping this in one place guarantees the number you SEE is the exact
// number that gets SAVED.
// =====================================================================

import { withOemChart } from "@/lib/airflow/oem-chart"
import { createAdminClient } from "@/lib/supabase/admin"
import { runEngine, type SystemProfileInputs, type ComputedReading } from "@/lib/engine"
import { extractHvacInputs, type LatestDevice, type HvacInputs } from "@/lib/engine/extract"
import { getWeatherByLatLon, type WeatherResult } from "@/lib/weather"
import { nestConfigured, getCachedHvacStatus, getCachedThermostatMode } from "@/lib/nest/client"
import type { FurnaceStage, FurnaceSignature } from "@/lib/engine/heating/furnace-sequence"
import type { SeasonMode, ThermostatMode } from "@/lib/engine/heating/operating-mode"
import type { DualFuelMode } from "@/lib/engine/heating/heat-pump"

// The original bench site (Josh's house). Other homes post telemetry with
// their own site_id (Rex's: "rex") and get their own system_profile row.
export const SITE_ID = "default"

// Only the home the Nest is linked to may read its cached status. Any other
// site must never borrow that thermostat's HEATING/COOLING.
const NEST_SITE_ID = "default"

/** site_id from a request, limited to safe characters; falls back to "default". */
export function siteIdFrom(raw: string | null | undefined): string {
  const v = (raw ?? "").trim().toLowerCase()
  return /^[a-z0-9_-]{1,40}$/.test(v) ? v : SITE_ID
}

// system_profile.furnace_signature is jsonb. Accept it when the bands the
// decoder can't do without are real numbers (others may be null, plus the
// commissioned flag and learn timestamps); otherwise use the default.
// (The old check required EVERY value to be a number, so a signature with
// `commissioned: false` or a null band was silently ignored.)
function parseFurnaceSignature(raw: unknown): FurnaceSignature | null {
  const obj = typeof raw === "string" ? safeJson(raw) : raw
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null
  const o = obj as Record<string, unknown>
  const required = ["idle_max_w", "fan_only_w", "inducer_only_w", "ignition_min_w", "tolerance_pct"]
  if (!required.every((k) => typeof o[k] === "number" && Number.isFinite(o[k] as number))) return null
  return o as unknown as FurnaceSignature
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

export interface ComputeBundle {
  hasProfile: boolean
  deviceCount: number
  inputs: HvacInputs
  weather: WeatherResult | null
  computed: ComputedReading
  readingAt: string
}

/**
 * Runs the full pipeline: profile -> latest telemetry per device ->
 * live weather -> temperature-conditioned baseline -> engine.
 * Pure read; performs no writes.
 */
export async function computeLiveReading(siteId: string = SITE_ID): Promise<ComputeBundle> {
  const supabase = createAdminClient()
  const readingAt = new Date().toISOString()

  const { data: profileRow } = await supabase
    .from("system_profile")
    .select("*")
    .eq("site_id", siteId)
    .maybeSingle()
  // Attach the manufacturer blower chart for the entered model, if the library has it.
  const profile = await withOemChart(supabase, profileRow as Record<string, unknown> | null)

  const { data: rows, error } = await supabase
    .from("telemetry")
    .select("device_id, device_type, payload, recorded_at, received_at")
    .eq("site_id", siteId)
    .order("received_at", { ascending: false })
    .limit(500)

  if (error) throw new Error(error.message)

  const latestByDevice = new Map<string, LatestDevice>()
  for (const r of rows ?? []) {
    if (!latestByDevice.has(r.device_id)) {
      latestByDevice.set(r.device_id, r as LatestDevice)
    }
  }
  const devices = Array.from(latestByDevice.values())
  const inputs = extractHvacInputs(devices)

  // Live outdoor conditions (internal) from the home's saved lat/lon.
  let weather: WeatherResult | null = null
  const lat = (profile as { weather_lat?: number | null } | null)?.weather_lat
  const lon = (profile as { weather_lon?: number | null } | null)?.weather_lon
  if (typeof lat === "number" && typeof lon === "number") {
    const w = await getWeatherByLatLon(lat, lon)
    if (w.ok) weather = w
  }

  // Rolling healthy baseline: recent computed readings with a usable EER.
  const { data: history } = await supabase
    .from("computed_readings")
    .select("outdoor_temp_f, live_eer")
    .eq("site_id", siteId)
    .not("live_eer", "is", null)
    .order("reading_at", { ascending: false })
    .limit(2000)

  const baselineSamples = (history ?? []).map((h) => ({
    outdoorTempF: h.outdoor_temp_f as number | null,
    liveEer: h.live_eer as number | null,
  }))

  // Previous reading's coil delta-T and static, used to detect a DECAYING
  // (off-cycle) trend so residual coil cooling is not flagged as a fault.
  // dual_fuel_mode only exists once the dual-fuel migration has run, and only
  // matters on heat pump sites — don't ask for it anywhere else.
  const isDualFuel = (profile as { heat_source?: string | null } | null)?.heat_source === "dual_fuel_heat_pump"
  const prevCols = isDualFuel
    ? "return_temp_f, supply_temp_f, static_pressure_inwc, furnace_stage, season_mode, dual_fuel_mode"
    : "return_temp_f, supply_temp_f, static_pressure_inwc, furnace_stage, season_mode"
  const { data: prevData } = await supabase
    .from("computed_readings")
    .select(prevCols)
    .eq("site_id", siteId)
    .order("reading_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const prevRow = prevData as Record<string, unknown> | null
  const prevReturn = (prevRow?.return_temp_f as number | null) ?? null
  const prevSupply = (prevRow?.supply_temp_f as number | null) ?? null
  const prevCoolingDeltaF =
    prevReturn != null && prevSupply != null ? prevReturn - prevSupply : null
  const prevRiseF =
    prevReturn != null && prevSupply != null ? prevSupply - prevReturn : null
  const prevStaticInWc = (prevRow?.static_pressure_inwc as number | null) ?? null
  const prevFurnaceStage = (prevRow?.furnace_stage as FurnaceStage | null) ?? null
  const prevSeasonMode = (prevRow?.season_mode as SeasonMode | null) ?? null
  const prevDualFuelMode = isDualFuel
    ? ((prevRow?.dual_fuel_mode as DualFuelMode | null) ?? null)
    : null

  const furnaceSignature = parseFurnaceSignature(
    (profile as { furnace_signature?: unknown } | null)?.furnace_signature,
  )

  // Authoritative thermostat on/off mode, read from the fresh cache only
  // (no SDM API call here — keeps Nest out of the compute hot path).
  const useNest = siteId === NEST_SITE_ID && nestConfigured()
  const hvacStatus = useNest ? await getCachedHvacStatus() : null
  const thermostatMode: ThermostatMode = useNest
    ? ((await getCachedThermostatMode()) as ThermostatMode)
    : null

  const computed = runEngine(devices, (profile as SystemProfileInputs) ?? null, {
    liveBarometricInHg: weather?.outdoor_pressure_inhg ?? null,
    outdoorTempF: weather?.outdoor_temp_f ?? null,
    weatherConfidence: weather?.weather_confidence ?? null,
    baselineSamples,
    readingAt,
    hvacStatus,
    prevCoolingDeltaF,
    prevStaticInWc,
    thermostatMode,
    prevFurnaceStage,
    prevSeasonMode,
    prevRiseF,
    furnaceSignature,
    prevDualFuelMode,
  })

  return {
    hasProfile: !!profile,
    deviceCount: devices.length,
    inputs,
    weather,
    computed,
    readingAt,
  }
}
