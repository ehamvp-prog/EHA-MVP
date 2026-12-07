import "server-only"
import { cache } from "react"
import { createClient } from "@/lib/supabase/server"

// Who is signed in, from the Supabase Auth session cookie.
// Logins live in Supabase Auth (auth.users), not in any app table. Each
// user's role and house are kept in that user's app_metadata, which only
// the service role can change:
//   { "eha_role": "admin" }                    -> Josh: may view any house
//   { "eha_role": "owner", "eha_site_id": "rex" } -> a homeowner: their house only
// No session (the normal case for the original dashboard) -> null.
export type Viewer = {
  id: string
  email: string | null
  role: "admin" | "owner"
  siteId: string | null
}

export const getViewer = cache(async (): Promise<Viewer | null> => {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return null
  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    const u = data.user
    if (!u) return null
    const meta = (u.app_metadata ?? {}) as Record<string, unknown>
    const role = meta.eha_role === "admin" ? "admin" : meta.eha_role === "owner" ? "owner" : null
    const siteId = typeof meta.eha_site_id === "string" ? meta.eha_site_id : null
    if (!role) return null
    if (role === "owner" && !siteId) return null
    return { id: u.id, email: u.email ?? null, role, siteId }
  } catch {
    return null
  }
})
