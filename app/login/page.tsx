import { LoginForm } from "@/components/pilot/login-form"

export const dynamic = "force-dynamic"

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams
  // Only same-site paths, so a sign-in link can't send someone elsewhere.
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : null
  return <LoginForm next={next} />
}
