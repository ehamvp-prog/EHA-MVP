import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { SITE_ID } from "@/lib/compute-reading"

// Every house that has a system_profile row, the original house first.
// Background jobs (weather, furnace decode) run for each of them.
export async function allSiteIds(): Promise<string[]> {
  const { data } = await createAdminClient().from("system_profile").select("site_id")
  const ids = ((data ?? []) as { site_id: string | null }[]).map((r) => r.site_id).filter((v): v is string => !!v)
  return [SITE_ID, ...Array.from(new Set(ids)).filter((id) => id !== SITE_ID)]
}
