// =====================================================================
// GET /api/pilot/summary
// Everything on the homeowner's one-screen view, for the signed-in
// homeowner's own house (an admin may pass ?site_id=). Read only.
// =====================================================================

import { NextResponse } from "next/server"
import { pilotSiteFor } from "@/lib/pilot/access"
import { buildPilotSummary } from "@/lib/pilot/summary"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const access = await pilotSiteFor(new URL(request.url).searchParams.get("site_id"))
  if (!access) return NextResponse.json({ ok: false, error: "signed_out" }, { status: 401 })
  try {
    return NextResponse.json(await buildPilotSummary(access.site))
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 500 })
  }
}
