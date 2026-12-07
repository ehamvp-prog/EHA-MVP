import "server-only"
import { cookies } from "next/headers"
import { SITE_ID, siteIdFrom } from "@/lib/compute-reading"
import { getViewer } from "@/lib/auth/viewer"

// Which house a request is looking at.
//
// The original dashboard never sends anything, so it keeps reading the
// original site ("default") exactly as before, with no login and no extra
// work. A different house is used only when:
//   - the request names it (?site_id=..., or site_id in a JSON body), or
//   - the house toggle on the dashboard set the eha_site cookie,
// AND the signed-in viewer is allowed to see it (admin: any house; owner:
// their own house). Anyone else silently gets the original site, so a
// customer's house is never readable without a login.
export const SITE_COOKIE = "eha_site"

export async function viewSiteId(request: Request, explicit?: unknown): Promise<string> {
  let raw: string | null = typeof explicit === "string" && explicit ? explicit : null
  if (!raw) raw = new URL(request.url).searchParams.get("site_id")
  if (!raw) {
    try {
      raw = (await cookies()).get(SITE_COOKIE)?.value ?? null
    } catch {
      raw = null
    }
  }
  const site = siteIdFrom(raw)
  if (site === SITE_ID) return SITE_ID
  const viewer = await getViewer()
  if (viewer && (viewer.role === "admin" || viewer.siteId === site)) return site
  return SITE_ID
}
