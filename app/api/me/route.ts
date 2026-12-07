// =====================================================================
// GET /api/me
// Who is signed in, and (for an admin) which houses the dashboard toggle
// can switch between. Not signed in -> { signedIn: false } and the
// dashboard shows no toggle.
// =====================================================================

import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { getViewer } from "@/lib/auth/viewer"
import { createAdminClient } from "@/lib/supabase/admin"
import { SITE_ID, siteIdFrom } from "@/lib/compute-reading"
import { SITE_COOKIE } from "@/lib/site"
import { siteLabel } from "@/lib/pilot/labels"

export const dynamic = "force-dynamic"

export async function GET() {
  const viewer = await getViewer()
  if (!viewer) return NextResponse.json({ ok: true, signedIn: false })

  let sites: { id: string; label: string }[] = []
  if (viewer.role === "admin") {
    const { data } = await createAdminClient().from("system_profile").select("site_id")
    const ids = Array.from(new Set([SITE_ID, ...((data ?? []) as { site_id: string }[]).map((r) => r.site_id)]))
    sites = ids.filter(Boolean).map((id) => ({ id, label: siteLabel(id) }))
  } else if (viewer.siteId) {
    sites = [{ id: viewer.siteId, label: siteLabel(viewer.siteId) }]
  }
  const raw = (await cookies()).get(SITE_COOKIE)?.value
  const current = siteIdFrom(raw)
  return NextResponse.json({
    ok: true,
    signedIn: true,
    role: viewer.role,
    email: viewer.email,
    siteId: viewer.siteId,
    current: sites.some((s) => s.id === current) ? current : SITE_ID,
    sites,
  })
}
