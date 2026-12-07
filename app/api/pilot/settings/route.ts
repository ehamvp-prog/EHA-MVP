// =====================================================================
// POST /api/pilot/settings
// Saves the homeowner's simple settings on their own comfort_profile row:
//   comfort temp -> heat_target_f (existing column)
//   away temp, alerts on/off, who gets texted -> the three columns added by
//   scripts/sql/2026-12-06-pilot-settings.sql (must be run first).
// =====================================================================

import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { pilotSiteFor } from "@/lib/pilot/access"

export const dynamic = "force-dynamic"

const clampTemp = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 50 && n <= 85 ? Math.round(n) : null
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const access = await pilotSiteFor(typeof body.site_id === "string" ? body.site_id : null)
  if (!access) return NextResponse.json({ ok: false, error: "signed_out" }, { status: 401 })

  const update: Record<string, unknown> = { site_id: access.site, updated_at: new Date().toISOString() }
  if ("comfortF" in body) {
    const t = clampTemp(body.comfortF)
    if (t == null) return NextResponse.json({ ok: false, error: "Comfort temp must be 50 to 85." }, { status: 400 })
    update.heat_target_f = t
  }
  if ("awayF" in body) {
    const t = clampTemp(body.awayF)
    if (t == null) return NextResponse.json({ ok: false, error: "Away temp must be 50 to 85." }, { status: 400 })
    update.away_heat_target_f = t
  }
  if ("alertsEnabled" in body) update.alerts_enabled = body.alertsEnabled === true
  if ("contacts" in body) {
    if (!Array.isArray(body.contacts)) return NextResponse.json({ ok: false, error: "contacts must be a list" }, { status: 400 })
    update.alert_contacts = (body.contacts as Record<string, unknown>[])
      .map((c) => ({
        name: String(c?.name ?? "").trim().slice(0, 60),
        phone: String(c?.phone ?? "").replace(/[^\d+()\-. ]/g, "").trim().slice(0, 20),
        on: c?.on !== false,
      }))
      .filter((c) => c.name || c.phone)
      .slice(0, 5)
  }

  const { error } = await createAdminClient().from("comfort_profile").upsert(update, { onConflict: "site_id" })
  if (error) {
    const missing = /column .* does not exist|schema cache/i.test(error.message)
    return NextResponse.json(
      { ok: false, error: missing ? "Settings need the one-time database update first." : error.message },
      { status: missing ? 409 : 500 },
    )
  }
  return NextResponse.json({ ok: true })
}
