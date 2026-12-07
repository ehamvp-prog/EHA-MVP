import "server-only"
import { getViewer, type Viewer } from "@/lib/auth/viewer"
import { siteIdFrom } from "@/lib/compute-reading"

// Which house a signed-in person may open on the homeowner screen.
// Owner: always their own house, whatever they ask for.
// Admin: the house they ask for (default "rex").
export async function pilotSiteFor(requested: string | null): Promise<{ viewer: Viewer; site: string } | null> {
  const viewer = await getViewer()
  if (!viewer) return null
  if (viewer.role === "owner") return { viewer, site: viewer.siteId! }
  return { viewer, site: siteIdFrom(requested ?? "rex") }
}
