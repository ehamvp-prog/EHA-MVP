import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { computeLiveReading } from "@/lib/compute-reading"
import { homeName } from "@/lib/pilot/labels"

// =====================================================================
// One-screen homeowner summary (Rex's screen). Pure read: builds every
// number on that screen from the same live engine the dashboard uses, plus
// today's saved readings. Nothing here writes.
// =====================================================================

// Rated external static most residential blowers are built for.
const RATED_STATIC_INWC = 0.5
const DEFAULT_LOW_F = 68
const DEFAULT_HIGH_F = 74

export type Insight = { text: string; tone: "good" | "info" | "warn" }
export type Automation = { name: string; detail: string; state: "on" | "watching" | "needs_thermostat" | "off" }

export interface PilotSummary {
  ok: true
  site: string
  home: string
  updatedAt: string
  live: boolean
  modeLabel: string
  comfort: {
    indoorF: number | null
    rh: number | null
    lowF: number
    highF: number
    outdoorF: number | null
    inRangePct: number | null
    dewPointF: number | null
    hourly: (number | null)[]
  }
  efficiency: {
    kind: "heat_pump" | "furnace" | "cooling" | "idle"
    cop: number | null
    copExpected: number | null
    copGrade: string | null
    furnaceEffPct: number | null
    furnaceAfueRated: number | null
    seer2: number | null
    breakEvenCop: number | null
    cheaperNow: "heat_pump" | "furnace" | null
    runtimeTodayMin: number
    copHourly: (number | null)[]
  }
  cost: {
    todayTotal: number | null
    electricToday: number | null
    kwhToday: number | null
    propaneToday: number | null
    propaneGalToday: number | null
    propanePrice: number | null
    ratePerKwh: number | null
    costPerHourNow: number | null
    hourly: (number | null)[]
  }
  airflow: {
    staticInwc: number | null
    ratedInwc: number
    supplyF: number | null
    returnF: number | null
    tempRiseF: number | null
    filterDaysSinceChange: number | null
    staticHourly: (number | null)[]
  }
  health: { score: number | null; label: string }
  insights: Insight[]
  automations: Automation[]
  settings: {
    comfortF: number | null
    awayF: number | null
    alertsEnabled: boolean
    contacts: { name: string; phone: string; on: boolean }[]
    savedColumns: boolean
  }
  thermostat: { brand: string; connected: boolean }
}

type Row = Record<string, unknown>
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10)
const r2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100)

// Midnight today in America/Chicago, as an ISO instant.
function chicagoMidnightIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value)
  const secondsIntoDay = get("hour") * 3600 + get("minute") * 60 + get("second")
  return new Date(Math.floor(now.getTime() / 1000 - secondsIntoDay) * 1000).toISOString()
}

function chicagoHour(iso: string): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)))
}

function hourlyAvg(rows: Row[], key: string, filter?: (r: Row) => boolean): (number | null)[] {
  const sum = new Array(24).fill(0)
  const cnt = new Array(24).fill(0)
  for (const r of rows) {
    if (filter && !filter(r)) continue
    const v = num(r[key])
    if (v == null) continue
    const h = chicagoHour(String(r.reading_at))
    sum[h] += v
    cnt[h] += 1
  }
  const nowH = chicagoHour(new Date().toISOString())
  return sum.slice(0, nowH + 1).map((s, i) => (cnt[i] ? s / cnt[i] : null))
}

// Dew point (Magnus) and a simple feels-like that only differs when humid.
function dewPointF(tF: number | null, rh: number | null): number | null {
  if (tF == null || rh == null || rh <= 0) return null
  const tC = ((tF - 32) * 5) / 9
  const a = 17.62
  const b = 243.12
  const g = Math.log(rh / 100) + (a * tC) / (b + tC)
  return ((b * g) / (a - g)) * (9 / 5) + 32
}

async function todaysReadings(site: string): Promise<Row[]> {
  const supabase = createAdminClient()
  const since = chicagoMidnightIso()
  const out: Row[] = []
  // A full day is up to 1,440 one-minute rows; the API returns 1,000 at a time.
  for (let from = 0; from < 3000; from += 1000) {
    const { data, error } = await supabase
      .from("computed_readings")
      .select("*")
      .eq("site_id", site)
      .gte("reading_at", since)
      .order("reading_at", { ascending: true })
      .range(from, from + 999)
    if (error || !data) break
    out.push(...(data as Row[]))
    if (data.length < 1000) break
  }
  return out
}

export async function buildPilotSummary(site: string): Promise<PilotSummary> {
  const supabase = createAdminClient()
  const [bundle, rows, comfortRes, profileRes, filterRes] = await Promise.all([
    computeLiveReading(site),
    todaysReadings(site),
    supabase.from("comfort_profile").select("*").eq("site_id", site).maybeSingle(),
    supabase.from("system_profile").select("*").eq("site_id", site).maybeSingle(),
    supabase.from("filter_events").select("occurred_at").eq("site_id", site).order("occurred_at", { ascending: false }).limit(1),
  ])
  const c = bundle.computed
  const comfortRow = (comfortRes.data ?? {}) as Row
  const profile = (profileRes.data ?? {}) as Row

  // ---- comfort ----
  const heatT = num(comfortRow.heat_target_f)
  const coolT = num(comfortRow.cool_target_f)
  let lowF = heatT ?? num(comfortRow.auto_limit_min_f) ?? DEFAULT_LOW_F
  let highF = coolT ?? num(comfortRow.auto_limit_max_f) ?? DEFAULT_HIGH_F
  if (highF < lowF + 2) highF = lowF + 4
  lowF = Math.round(lowF)
  highF = Math.round(highF)
  const indoor = c.return_temp_f
  const rh = c.return_rh
  const temps = rows.map((r) => num(r.return_temp_f)).filter((v): v is number => v != null)
  const inRangePct = temps.length ? Math.round((100 * temps.filter((t) => t >= lowF - 0.5 && t <= highF + 0.5).length) / temps.length) : null
  const dew = dewPointF(indoor, rh)

  // ---- efficiency ----
  const isDual = c.heat_source === "dual_fuel_heat_pump"
  const kind: PilotSummary["efficiency"]["kind"] =
    isDual && (c.dual_fuel_mode === "hp_heat" || c.dual_fuel_mode === "defrost")
      ? "heat_pump"
      : c.operating_mode === "heating"
        ? "furnace"
        : c.operating_mode === "cooling"
          ? "cooling"
          : isDual
            ? "heat_pump"
            : "idle"
  const runningRows = rows.filter((r) => {
    const m = String(r.operating_mode ?? "")
    return m === "heating" || m === "cooling"
  })

  // ---- cost (today, from saved minute readings) ----
  let electric = 0
  let kwh = 0
  let gallons = 0
  let anyGal = false
  for (const r of rows) {
    const cph = num(r.cost_per_hour)
    if (cph != null) electric += cph / 60
    const w = num(r.total_watts) ?? 0
    kwh += w / 1000 / 60
    const gph = num(r.fuel_gallons_per_hour)
    if (gph != null) {
      gallons += gph / 60
      anyGal = true
    }
  }
  const propanePrice = num(profile.propane_price_per_gallon)
  const propaneCost = anyGal && propanePrice != null ? gallons * propanePrice : anyGal ? null : isDual ? 0 : null
  const haveCost = rows.length > 0
  const todayTotal = haveCost ? electric + (propaneCost ?? 0) : null

  // ---- airflow ----
  const staticNow = c.static_pressure_inwc
  const staticHourly = hourlyAvg(rows, "static_pressure_inwc", (r) => {
    const m = String(r.operating_mode ?? "")
    return m === "heating" || m === "cooling" || m === "fan_only"
  })
  const lastFilter = (filterRes.data ?? [])[0] as Row | undefined
  const filterDays = lastFilter ? Math.floor((Date.now() - new Date(String(lastFilter.occurred_at)).getTime()) / 86400000) : null

  // ---- health score ----
  const live = bundle.deviceCount > 0 && (c.return_temp_f != null || c.supply_temp_f != null)
  const base: Record<string, number> = { green: 96, yellow: 84, orange: 68, red: 48 }
  let score: number | null = base[c.efficiency_color] ?? (live ? 92 : null)
  if (score != null) {
    score -= 8 * c.sensor_faults.filter((f) => f.severity === "fault").length
    score -= 3 * c.sensor_faults.filter((f) => f.severity === "warn").length
    if (staticNow != null && staticNow > RATED_STATIC_INWC + 0.1) score -= 8
    if (c.hp_cop_grade === "well_below") score -= 12
    else if (c.hp_cop_grade === "below") score -= 5
    score = Math.max(0, Math.min(100, Math.round(score)))
  }
  const label =
    score == null ? "Waiting for sensors" : score >= 90 ? "Running great" : score >= 75 ? "Good" : score >= 60 ? "Needs a look" : "Call Elevate"

  // ---- insights (plain-language reads of the live engine) ----
  const insights: Insight[] = []
  if (!live) insights.push({ tone: "info", text: "Sensors haven't reported yet. Numbers fill in a few minutes after they come online." })
  if (isDual && c.cheaper_heat_now && c.break_even_cop != null) {
    if (c.dual_fuel_mode === "furnace_heat" && c.cheaper_heat_now === "heat_pump")
      insights.push({ tone: "warn", text: `Propane is heating right now, but the heat pump would be cheaper at this outdoor temp (it only has to beat COP ${c.break_even_cop.toFixed(1)}).` })
    else if (c.dual_fuel_mode === "hp_heat" && c.cheaper_heat_now === "furnace")
      insights.push({ tone: "info", text: `It's cold enough that propane is cheaper than the heat pump right now (heat pump COP ${c.hp_cop?.toFixed(1) ?? "?"} vs ${c.break_even_cop.toFixed(1)} to break even).` })
    else if (c.dual_fuel_mode === "hp_heat")
      insights.push({ tone: "good", text: "The heat pump is the cheaper heat right now, and it's the one running." })
  }
  if (c.hp_cop_grade === "well_below" || c.hp_cop_grade === "below")
    insights.push({ tone: "warn", text: `The heat pump is making less heat than it should for this outdoor temp (COP ${c.hp_cop?.toFixed(1) ?? "?"}, expected ${c.hp_cop_expected?.toFixed(1) ?? "?"}). Elevate will take a look.` })
  if (staticNow != null && staticNow > RATED_STATIC_INWC + 0.05)
    insights.push({ tone: "warn", text: `Static pressure is ${staticNow.toFixed(2)} in., over the ${RATED_STATIC_INWC.toFixed(2)} most blowers are built for. A loaded filter is the usual cause.` })
  if (filterDays != null && filterDays > 90) insights.push({ tone: "warn", text: `The filter was last changed ${filterDays} days ago. Time for a new one.` })
  for (const f of c.sensor_faults.slice(0, 2)) insights.push({ tone: "warn", text: f.message })
  if (inRangePct != null && inRangePct < 85)
    insights.push({ tone: "info", text: `The house was in its comfort range ${inRangePct}% of today.` })
  if (live && insights.length === 0) insights.push({ tone: "good", text: "Everything looks normal today." })

  const alertsEnabled = comfortRow.alerts_enabled !== false
  const contactsRaw = Array.isArray(comfortRow.alert_contacts) ? (comfortRow.alert_contacts as Row[]) : []
  const contacts = contactsRaw
    .map((x) => ({ name: String(x.name ?? "").slice(0, 60), phone: String(x.phone ?? "").slice(0, 20), on: x.on !== false }))
    .filter((x) => x.name || x.phone)
    .slice(0, 5)

  const automations: Automation[] = [
    ...(isDual
      ? [{ name: "Smart switchover", detail: "Tracks which heat is cheaper every minute. Takes control once the thermostat is connected.", state: "needs_thermostat" as const }]
      : []),
    { name: "Filter watch", detail: "Watches static pressure for a loading filter.", state: "watching" },
    { name: "Freeze watch", detail: "Watches for the house dropping below 50°.", state: alertsEnabled ? "watching" : "off" },
    { name: "Away setback", detail: "Drops to your away temp when the house is empty.", state: "needs_thermostat" },
  ]

  const modeLabel = !live
    ? "Waiting for sensors"
    : isDual
      ? c.dual_fuel_mode === "hp_heat"
        ? "Heat pump heating"
        : c.dual_fuel_mode === "defrost"
          ? "Heat pump defrosting"
          : c.dual_fuel_mode === "furnace_heat"
            ? "Propane furnace heating"
            : c.dual_fuel_mode === "cooling"
              ? "Cooling"
              : c.dual_fuel_mode === "fan_only"
                ? "Fan only"
                : "Idle"
      : c.operating_mode === "heating"
        ? "Furnace heating"
        : c.operating_mode === "cooling"
          ? "Cooling"
          : c.operating_mode === "fan_only"
            ? "Fan only"
            : "Idle"

  return {
    ok: true,
    site,
    home: homeName(site),
    updatedAt: bundle.readingAt,
    live,
    modeLabel,
    comfort: {
      indoorF: r1(indoor),
      rh: rh == null ? null : Math.round(rh),
      lowF,
      highF,
      outdoorF: c.outdoor_temp_f == null ? null : Math.round(c.outdoor_temp_f),
      inRangePct,
      dewPointF: dew == null ? null : Math.round(dew),
      hourly: hourlyAvg(rows, "return_temp_f").map(r1),
    },
    efficiency: {
      kind,
      cop: r1(c.hp_cop),
      copExpected: r1(c.hp_cop_expected),
      copGrade: c.hp_cop_grade,
      furnaceEffPct: c.live_thermal_eff_pct == null ? null : Math.round(c.live_thermal_eff_pct),
      furnaceAfueRated: num(profile.furnace_afue_rated_pct),
      seer2: r1(c.measured_seer2_estimate),
      breakEvenCop: r1(c.break_even_cop),
      cheaperNow: c.cheaper_heat_now,
      runtimeTodayMin: runningRows.length,
      copHourly: hourlyAvg(rows, "hp_cop").map(r1),
    },
    cost: {
      todayTotal: r2(todayTotal),
      electricToday: haveCost ? r2(electric) : null,
      kwhToday: haveCost ? r1(kwh) : null,
      propaneToday: r2(propaneCost),
      propaneGalToday: anyGal ? r2(gallons) : null,
      propanePrice,
      ratePerKwh: c.rate_per_kwh ?? null,
      costPerHourNow: r2(c.cost_per_hour),
      hourly: hourlyAvg(rows, "cost_per_hour").map(r2),
    },
    airflow: {
      staticInwc: r2(staticNow),
      ratedInwc: RATED_STATIC_INWC,
      supplyF: r1(c.supply_temp_f),
      returnF: r1(c.return_temp_f),
      tempRiseF: r1(c.temp_rise_f ?? (c.supply_temp_f != null && c.return_temp_f != null ? c.supply_temp_f - c.return_temp_f : null)),
      filterDaysSinceChange: filterDays,
      staticHourly: staticHourly.map(r2),
    },
    health: { score, label },
    insights: insights.slice(0, 5),
    automations,
    settings: {
      comfortF: heatT,
      awayF: num(comfortRow.away_heat_target_f),
      alertsEnabled,
      contacts,
      savedColumns: "alerts_enabled" in comfortRow || "away_heat_target_f" in comfortRow,
    },
    thermostat: { brand: site === "default" ? "Nest" : "Honeywell", connected: site === "default" },
  }
}
