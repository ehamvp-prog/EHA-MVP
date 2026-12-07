// =====================================================================
// /api/pilot/push
// GET:  the public key the phone needs to subscribe (or ready: false).
// POST: { subscription } adds this phone; { unsubscribe: endpoint } removes it.
// Stored on the signed-in homeowner's own comfort_profile row.
// =====================================================================

import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { pilotSiteFor } from "@/lib/pilot/access"
import { isPushSub, pushReady, sendToAll, type PushSub } from "@/lib/pilot/push"

export const dynamic = "force-dynamic"

export async function GET() {
  return NextResponse.json({ ok: true, ready: pushReady(), publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null })
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const access = await pilotSiteFor(typeof body.site_id === "string" ? body.site_id : null)
  if (!access) return NextResponse.json({ ok: false, error: "signed_out" }, { status: 401 })
  const supabase = createAdminClient()
  const { data: row, error: readErr } = await supabase.from("comfort_profile").select("push_subscriptions").eq("site_id", access.site).maybeSingle()
  if (readErr) return NextResponse.json({ ok: false, error: "Notifications need the one-time database update first." }, { status: 409 })
  let subs = ((row?.push_subscriptions as unknown[]) ?? []).filter(isPushSub) as PushSub[]

  if (typeof body.unsubscribe === "string") {
    subs = subs.filter((s) => s.endpoint !== body.unsubscribe)
  } else if (isPushSub(body.subscription)) {
    const s = body.subscription as PushSub
    subs = [...subs.filter((x) => x.endpoint !== s.endpoint), { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }].slice(-10)
  } else {
    return NextResponse.json({ ok: false, error: "No subscription sent." }, { status: 400 })
  }
  const { error } = await supabase
    .from("comfort_profile")
    .upsert({ site_id: access.site, push_subscriptions: subs, notifications_enabled: subs.length > 0, updated_at: new Date().toISOString() }, { onConflict: "site_id" })
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  if (isPushSub(body.subscription)) {
    await sendToAll([body.subscription as PushSub], { title: "Notifications are on", body: "You'll hear from Elevate here if your system needs attention.", url: "/my-home", tag: "welcome" })
  }
  return NextResponse.json({ ok: true, count: subs.length })
}
