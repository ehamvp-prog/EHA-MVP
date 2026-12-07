// =====================================================================
// POST /api/compute/persist
// Runs the SAME shared pipeline as /api/compute/live, then writes one
// row to computed_readings at a locked sample interval. Also maintains
// the month-to-date accumulated cost (seeded each month by the Evergy
// $14.25 customer charge) without overbilling for offline gaps.
//
// Intended to be called on a fixed cadence (e.g. a 1-minute cron).
// =====================================================================

import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { computeLiveReading, siteIdFrom } from "@/lib/compute-reading"
import { chicagoParts } from "@/lib/chicago-time"

export const dynamic = "force-dynamic"

// Minimum spacing between persisted rows. Calls that arrive sooner are
// acknowledged but skipped, so the locked interval can't be flooded.
const LOCK_INTERVAL_SEC = 55

// Never bill more than this much wall-clock per interval. Protects the
// accumulator from large jumps after the system/sensors were offline.
const MAX_INTERVAL_HOURS = 0.5

// Evergy Schedule RTOU fixed monthly customer charge.
const MONTHLY_CUSTOMER_CHARGE = 14.25

// Billing month in local prevailing time, the same clock as the tariff.
function cstMonthKey(iso: string): string {
  const { year, month } = chicagoParts(new Date(iso))
  return `${year}-${String(month).padStart(2, "0")}`
}

export async function POST(request: Request) {
  try {
    const supabase = createAdminClient()
    // ?site_id=rex persists Rex's home; no parameter keeps the original site.
    const siteId = siteIdFrom(new URL(request.url).searchParams.get("site_id"))

    // Enforce the locked sample interval using the most recent saved row.
    const { data: lastRows } = await supabase
      .from("computed_readings")
      .select("reading_at, accumulated_cost")
      .eq("site_id", siteId)
      .order("reading_at", { ascending: false })
      .limit(1)

    // Explicitly type the row shape: the untyped Supabase client otherwise
    // infers `never` for the selected columns, which breaks .reading_at below.
    const last =
      (lastRows?.[0] as { reading_at: string; accumulated_cost: number | null } | undefined) ?? null
    const now = Date.now()
    if (last) {
      const sinceSec = (now - new Date(last.reading_at).getTime()) / 1000
      if (sinceSec < LOCK_INTERVAL_SEC) {
        return NextResponse.json({
          ok: true,
          persisted: false,
          reason: "locked_interval",
          nextInSec: Math.ceil(LOCK_INTERVAL_SEC - sinceSec),
        })
      }
    }

    const bundle = await computeLiveReading(siteId)
    // Another house with no sensors reporting yet (e.g. before install day):
    // save nothing, so its history starts with real readings.
    if (siteId !== "default" && bundle.deviceCount === 0) {
      return NextResponse.json({ ok: true, persisted: false, reason: "no_devices" })
    }
    const c = bundle.computed
    const w = bundle.weather

    // --- Month-to-date accumulated cost ---------------------------------
    const thisMonth = cstMonthKey(bundle.readingAt)
    const lastMonth = last ? cstMonthKey(last.reading_at) : null
    const sameMonth = last != null && lastMonth === thisMonth

    // Base: continue this month's total, or seed a new month with the
    // fixed customer charge.
    const base = sameMonth
      ? Number(last!.accumulated_cost ?? 0)
      : MONTHLY_CUSTOMER_CHARGE

    // Electric + gas added since the last row (capped against offline gaps).
    let increment = 0
    const hourlyCost =
      c.cost_per_hour == null && c.gas_cost_per_hour == null
        ? null
        : (c.cost_per_hour ?? 0) + (c.gas_cost_per_hour ?? 0)
    if (hourlyCost != null && last) {
      const elapsedHours = Math.min(
        MAX_INTERVAL_HOURS,
        (now - new Date(last.reading_at).getTime()) / 3_600_000,
      )
      // Only accrue within the same month; a fresh month starts clean.
      if (sameMonth) increment = hourlyCost * elapsedHours
    }
    const accumulatedCost = Math.round((base + increment) * 10000) / 10000

    const row: Record<string, unknown> = {
      site_id: siteId,
      reading_at: bundle.readingAt,
      return_temp_f: c.return_temp_f,
      return_rh: c.return_rh,
      supply_temp_f: c.supply_temp_f,
      supply_rh: c.supply_rh,
      static_pressure_inwc: c.static_pressure_inwc,
      condenser_watts_leg1: c.condenser_watts_leg1,
      condenser_watts_leg2: c.condenser_watts_leg2,
      blower_watts: c.blower_watts,
      airflow_cfm: c.airflow_cfm,
      airflow_confidence: c.airflow_confidence,
      return_enthalpy: c.return_enthalpy,
      supply_enthalpy: c.supply_enthalpy,
      capacity_btuh: c.capacity_btuh,
      total_watts: c.total_watts,
      live_eer: c.live_eer,
      measured_seer2_estimate: c.measured_seer2_estimate,
      season: c.tou_season,
      tou_period: c.tou_period,
      rate_per_kwh: c.rate_per_kwh,
      cost_per_hour: c.cost_per_hour,
      accumulated_cost: accumulatedCost,
      outdoor_temp_f: c.outdoor_temp_f,
      outdoor_rh: w?.outdoor_rh ?? null,
      outdoor_pressure_inhg: c.barometric_pressure_inhg,
      weather_source: w?.weather_source ?? null,
      weather_station_id: w?.weather_station_id ?? null,
      weather_obs_timestamp: w?.weather_obs_timestamp ?? null,
      weather_obs_age_min: w?.weather_obs_age_min ?? null,
      weather_confidence: c.weather_confidence,
      efficiency_color: c.efficiency_color,
      operating_mode: c.operating_mode,
      season_mode: c.season_mode,
      mode_source: c.mode_source,
      furnace_stage: c.furnace_stage,
      fire_stage: c.fire_stage,
      temp_rise_f: c.temp_rise_f,
      delivered_btuh: c.delivered_btuh,
      gas_input_btuh: c.gas_input_btuh,
      live_thermal_eff_pct: c.live_thermal_eff_pct,
      rise_verdict: c.rise_verdict,
      mode_disagreements: c.mode_disagreements,
    }

    // Heat pump columns exist only after scripts/sql/2026-11-29-dual-fuel.sql
    // runs, and only dual-fuel homes fill them. Furnace + AC homes insert
    // exactly the same row as before.
    if (c.heat_source === "dual_fuel_heat_pump") {
      Object.assign(row, {
        dual_fuel_mode: c.dual_fuel_mode,
        hp_cop: c.hp_cop,
        hp_cop_expected: c.hp_cop_expected,
        hp_cop_grade: c.hp_cop_grade,
        fuel_gallons_per_hour: c.fuel_gallons_per_hour,
        break_even_cop: c.break_even_cop,
        cheaper_heat_now: c.cheaper_heat_now,
      })
    }

    const { error: insErr } = await supabase.from("computed_readings").insert(row)
    if (insErr) {
      return NextResponse.json({ ok: false, error: insErr.message }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      persisted: true,
      reading_at: bundle.readingAt,
      accumulated_cost: accumulatedCost,
      month: thisMonth,
      efficiency_color: c.efficiency_color,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error"
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
