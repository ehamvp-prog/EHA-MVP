import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { comfortContext, loadComfortModel } from "@/lib/comfort/load"
import { scoreAgainstBand } from "@/lib/comfort/model"
import { MIN_BAND_F } from "@/lib/comfort/targets"
import { viewSiteId } from "@/lib/site"

export const dynamic = "force-dynamic"

const AGE_GROUPS = new Set(["young_adults", "adults", "seniors", "mixed"])
const OCCUPANTS = new Set(["seniors", "adults", "young_adults", "children"])
const ACTIVITY = new Set(["sedentary", "moderate", "active"])
const HEALTH = new Set([
  "asthma",
  "allergies",
  "copd",
  "arthritis",
  "migraines",
  "skin_sensitivity",
  "sleep_issues",
])

// GET: read the comfort profile for this home.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const siteId = await viewSiteId(request)
  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("comfort_profile")
      .select("*")
      .eq("site_id", siteId)
      .maybeSingle()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })

    // Derive the unified comfort model server-side (the band needs the RPC-
    // resolved constraints). The DISPLAYED Happy Number uses the BASELINE band
    // (sleep overlay excluded) so it's a stable household fingerprint. We also
    // compute the Comfort Score at the household's own stated preferred
    // conditions and surface a note when that preference sits below the band's
    // own floor (e.g. a senior floor above the stated 68°F).
    const ctx = comfortContext({ blowerOn: false })
    const baseCtx = { ...ctx, night: false }
    const model = await loadComfortModel(supabase, siteId, baseCtx)
    const band = model.band
    const prefTemp = model.inputs.preferred_temp_f
    const prefRh = model.inputs.preferred_rh
    const prefScore = scoreAgainstBand(prefTemp, prefRh, band, model.inputs, baseCtx)

    const preferredBelowFloor = band.active.some(
      (c) => c.min_temp_f != null && prefTemp < c.min_temp_f,
    )
    const preferredFloor =
      band.active.reduce<number | null>(
        (acc, c) => (c.min_temp_f != null ? Math.max(acc ?? -Infinity, c.min_temp_f) : acc),
        null,
      ) ?? null

    return NextResponse.json({
      ok: true,
      profile: data ?? null,
      model: {
        happyNumber: band.happyNumber,
        preferredScore: prefScore.score,
        factors: prefScore.factors,
        // Full serializable band + inputs + ctx so the client can score LIVE
        // reality against the exact same math (scoreAgainstBand is pure).
        band,
        inputs: model.inputs,
        ctx: baseCtx,
        summary: {
          tLo: band.tLo,
          tHi: band.tHi,
          rhLo: band.rhLo,
          rhHi: band.rhHi,
          // The suggested setpoint is now the household's PREFERRED temperature
          // (spec v2.1 §5), not a band center. Sent under the same key so the
          // client's "suggested setpoint" display keeps working.
          targetTempF: model.inputs.preferred_temp_f,
          targetRh: model.inputs.preferred_rh,
          empty: band.empty,
          dropped: band.dropped.map((d) => d.trigger_source || d.constraint_name),
          tolerance: band.tolerance,
        },
        preferredBelowFloor,
        preferredFloor,
      },
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 },
    )
  }
}

// POST: save the comfort profile (upsert single row by site_id).
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const siteId: string = await viewSiteId(request, body.site_id)
    const update: Record<string, unknown> = {
      site_id: siteId,
      updated_at: new Date().toISOString(),
    }

    if ("preferred_temp_f" in body) {
      const n = Number(body.preferred_temp_f)
      if (!Number.isNaN(n)) update.preferred_temp_f = Math.min(80, Math.max(60, n))
    }
    if ("preferred_rh" in body) {
      const n = Number(body.preferred_rh)
      if (!Number.isNaN(n)) update.preferred_rh = Math.min(70, Math.max(20, n))
    }
    if ("age_group" in body && AGE_GROUPS.has(body.age_group)) update.age_group = body.age_group
    // occupants is the new multi-select that drives the senior floor / child
    // ceiling constraints. Validate + dedupe against the known set.
    if ("occupants" in body && Array.isArray(body.occupants)) {
      const occ = Array.from(
        new Set(body.occupants.map((o: unknown) => String(o)).filter((o: string) => OCCUPANTS.has(o))),
      )
      update.occupants = occ
    }
    if ("activity_level" in body && ACTIVITY.has(body.activity_level)) {
      update.activity_level = body.activity_level
    }
    if ("household_size" in body) {
      const n = Number(body.household_size)
      if (!Number.isNaN(n)) update.household_size = Math.min(6, Math.max(1, Math.round(n)))
    }
    if ("health_considerations" in body && Array.isArray(body.health_considerations)) {
      update.health_considerations = body.health_considerations
        .map((h: unknown) => String(h).toLowerCase())
        .filter((h: string) => HEALTH.has(h))
    }

    // Sleep schedule (spec v2.3 §8) — a first-class setting, decoupled from any
    // health flag. Times are "HH:MM"; target/floor are °F.
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/
    if ("sleep_start" in body && timeRe.test(String(body.sleep_start))) update.sleep_start = body.sleep_start
    if ("sleep_end" in body && timeRe.test(String(body.sleep_end))) update.sleep_end = body.sleep_end
    if ("sleep_enabled" in body) update.sleep_enabled = !!body.sleep_enabled
    if ("sleep_target_f" in body) {
      const n = Number(body.sleep_target_f)
      if (!Number.isNaN(n)) update.sleep_target_f = Math.min(80, Math.max(60, n))
    }
    // Comfort minimum (spec v2.3 §6.4) — the coldest the household will accept.
    // Raising it above the sleep target correctly disables overnight overcool.
    if ("min_comfort_temp_f" in body) {
      const n = Number(body.min_comfort_temp_f)
      if (!Number.isNaN(n)) update.min_comfort_temp_f = Math.min(78, Math.max(60, n))
    }

    // Heat and cool targets (day + sleep). Cool must stay at least 2°F above
    // heat so Auto changeover never has the system fighting itself.
    for (const k of ["heat_target_f", "cool_target_f", "sleep_heat_target_f", "sleep_cool_target_f"]) {
      if (k in body) {
        const n = Number(body[k])
        if (!Number.isNaN(n)) update[k] = Math.min(85, Math.max(50, Math.round(n)))
      }
    }

    // Automation limits: the lowest / highest the app may ever set. At least
    // 4°F apart so the heat and cool targets (2°F apart) always fit inside.
    if ("auto_limit_min_f" in body) {
      const n = Number(body.auto_limit_min_f)
      if (!Number.isNaN(n)) update.auto_limit_min_f = Math.min(75, Math.max(50, Math.round(n)))
    }
    if ("auto_limit_max_f" in body) {
      const n = Number(body.auto_limit_max_f)
      if (!Number.isNaN(n)) update.auto_limit_max_f = Math.min(90, Math.max(60, Math.round(n)))
    }
    if ("dry_rewarm_enabled" in body) update.dry_rewarm_enabled = !!body.dry_rewarm_enabled
    if ("dry_rewarm_drop_f" in body) {
      const n = Number(body.dry_rewarm_drop_f)
      if (!Number.isNaN(n)) update.dry_rewarm_drop_f = Math.min(4, Math.max(1, Math.round(n)))
    }

    const supabase = createAdminClient()
    if ("auto_limit_min_f" in update || "auto_limit_max_f" in update) {
      const { data: cur } = await supabase.from("comfort_profile").select("auto_limit_min_f, auto_limit_max_f").eq("site_id", siteId).maybeSingle()
      const lo = Number(update.auto_limit_min_f ?? cur?.auto_limit_min_f ?? 60)
      const hi = Number(update.auto_limit_max_f ?? cur?.auto_limit_max_f ?? 80)
      if (hi < lo + 4) {
        return NextResponse.json(
          { ok: false, error: "The highest limit must be at least 4°F above the lowest." },
          { status: 400 },
        )
      }
    }
    if (["heat_target_f", "cool_target_f", "sleep_heat_target_f", "sleep_cool_target_f"].some((k) => k in update)) {
      const { data: cur } = await supabase.from("comfort_profile").select("*").eq("site_id", siteId).maybeSingle()
      const merged = { ...(cur ?? {}), ...update } as Record<string, unknown>
      const pairs: [string, string, string][] = [
        ["heat_target_f", "cool_target_f", "Daytime"],
        ["sleep_heat_target_f", "sleep_cool_target_f", "Sleep"],
      ]
      for (const [h, c, label] of pairs) {
        const hv = merged[h] == null ? null : Number(merged[h])
        const cv = merged[c] == null ? null : Number(merged[c])
        if (hv != null && cv != null && cv < hv + MIN_BAND_F) {
          return NextResponse.json(
            { ok: false, error: `${label} cool target must be at least ${MIN_BAND_F}°F above the heat target.` },
            { status: 400 },
          )
        }
      }
    }
    const { data, error } = await supabase
      .from("comfort_profile")
      .upsert(update, { onConflict: "site_id" })
      .select("*")
      .maybeSingle()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, profile: data })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 },
    )
  }
}

// PATCH: Training Mode anchor — capture the current felt-perfect conditions as
// the new preferred temp/humidity (and record the anchor timestamp).
export async function PATCH(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const siteId: string = await viewSiteId(request, body.site_id)
    const temp = Number(body.anchor_temp_f)
    const rh = Number(body.anchor_rh)
    if (Number.isNaN(temp) || Number.isNaN(rh)) {
      return NextResponse.json(
        { ok: false, error: "No live temperature/humidity available to anchor." },
        { status: 400 },
      )
    }

    const update = {
      site_id: siteId,
      preferred_temp_f: Math.round(temp),
      preferred_rh: Math.round(rh),
      anchor_temp_f: temp,
      anchor_rh: rh,
      anchor_set_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("comfort_profile")
      .upsert(update, { onConflict: "site_id" })
      .select("*")
      .maybeSingle()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, profile: data })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 },
    )
  }
}
