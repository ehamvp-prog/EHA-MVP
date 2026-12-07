import { NextResponse } from "next/server"
import { runAutomationTick } from "@/lib/automation/engine"
import { ingestWeather } from "@/lib/weather-ingest"
import { allSiteIds } from "@/lib/site-list"
import { runPilotAlerts } from "@/lib/pilot/alerts"
import { runFanSchedule } from "@/lib/nest/fan-schedule"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const maxDuration = 30

// =====================================================================
// Automation tick  ->  POST /api/automation/tick
//
// CRON-ONLY. This endpoint is the single, always-on trigger for the
// automation engine. It is invoked every 5 minutes by a Supabase
// pg_cron job (via pg_net.http_post) so automation runs server-side
// around the clock, whether or not anyone has the app open.
//
// It is secured exactly like the telemetry ingest route: the caller
// must send "Authorization: Bearer <AUTOMATION_TICK_SECRET>". No other
// trigger path exists — the client never calls this.
// =====================================================================

export async function POST(request: Request) {
  const secret = process.env.AUTOMATION_TICK_SECRET
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "Server is missing AUTOMATION_TICK_SECRET." },
      { status: 500 },
    )
  }

  const authHeader = request.headers.get("authorization") ?? ""
  const provided = authHeader.replace(/^Bearer\s+/i, "").trim()
  if (provided !== secret) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Bad or missing Bearer secret." },
      { status: 401 },
    )
  }

  try {
    // Run the automation engine and a rolling weather self-heal together. The
    // weather ingest keeps weather_observations current going forward (and
    // backfills any recent gap) on the same 5-minute cron, independent of
    // whether any automation is enabled. A weather failure never fails the tick.
    const [result, weather, , alerts] = await Promise.all([
      runAutomationTick(),
      ingestWeather().catch((err) => ({
        ok: false as const,
        error: err instanceof Error ? err.message : "weather ingest failed",
      })),
      // Every other house's weather too (its own location), so each house's
      // outdoor history and charts match the original's. Never fails the tick.
      allSiteIds()
        .then((ids) => Promise.all(ids.filter((id) => id !== "default").map((siteId) => ingestWeather({ siteId }).catch(() => null))))
        .catch(() => null),
      // Homeowner phone alerts (houses that turned notifications on).
      runPilotAlerts().catch((err) => ({ sent: 0, error: err instanceof Error ? err.message : "alerts failed" })),
    ])
    if (!weather.ok) console.log("[v0] weather ingest (tick) skipped:", weather.error)
    // Fan schedule runs after the automation so the two never send Nest
    // commands at the same moment. It's the household's own setting, so it
    // runs in every automation mode, including Manual.
    const fan = await runFanSchedule(createAdminClient()).catch((err) => ({
      action: null,
      detail: err instanceof Error ? err.message : "fan schedule failed",
    }))
    return NextResponse.json({ ok: true, ...result, weather, fan, alerts })
  } catch (err) {
    console.log("[v0] automation tick failed:", err instanceof Error ? err.message : err)
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "tick failed" },
      { status: 500 },
    )
  }
}
