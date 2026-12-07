import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { Dashboard } from "@/components/dashboard"
import { getViewer } from "@/lib/auth/viewer"

export const dynamic = "force-dynamic"

export default async function Page() {
  // A homeowner who opens the installed app lands on their own one-screen
  // view. Everyone else (signed out, or the admin) gets the dashboard as
  // before. The session lookup only happens when a login cookie is present.
  const hasLogin = (await cookies()).getAll().some((c) => c.name.startsWith("sb-"))
  if (hasLogin) {
    const viewer = await getViewer()
    if (viewer?.role === "owner") redirect("/my-home")
  }
  return <Dashboard />
}
