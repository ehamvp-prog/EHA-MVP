// =====================================================================
// GET /api/compute/live
// Computes live efficiency from the latest reading per device + the
// installer profile, using the shared compute pipeline. Display only —
// does NOT persist. Persistence happens in /api/compute/persist.
// =====================================================================

import { NextResponse } from "next/server"
import { computeLiveReading, siteIdFrom } from "@/lib/compute-reading"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  try {
    // ?site_id=rex reads Rex's home; no parameter keeps the original site.
    const siteId = siteIdFrom(new URL(request.url).searchParams.get("site_id"))
    const bundle = await computeLiveReading(siteId)
    return NextResponse.json({
      ok: true,
      hasProfile: bundle.hasProfile,
      deviceCount: bundle.deviceCount,
      computed: bundle.computed,
      weather: bundle.weather,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error"
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
