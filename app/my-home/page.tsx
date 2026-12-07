import { redirect } from "next/navigation"
import { PilotView } from "@/components/pilot/pilot-view"
import { pilotSiteFor } from "@/lib/pilot/access"

export const dynamic = "force-dynamic"

// The homeowner's own screen. Signed out -> sign-in page.
// A homeowner always lands on their own house; an admin can pass ?site=.
export default async function MyHomePage({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const sp = await searchParams
  const access = await pilotSiteFor(sp.site ?? null)
  if (!access) redirect("/login?next=/my-home")
  return <PilotView site={access.site} />
}
