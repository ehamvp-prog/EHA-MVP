import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { computeLiveReading } from "@/lib/compute-reading"
import { isPushSub, pushReady, sendToAll, type PushSub } from "@/lib/pilot/push"

// Homeowner phone alerts. Runs on the 5-minute automation cron for every
// house that turned notifications on. Each kind of alert goes out at most
// once every 12 hours, and only while the problem is still there.
const COOLDOWN_MS = 12 * 3600 * 1000
const FREEZE_F = 50
const HIGH_STATIC_INWC = 0.6
const SILENT_MIN = 30

type Alert = { kind: string; title: string; body: string }

export async function runPilotAlerts(): Promise<{ sent: number; sites: number; ready: boolean }> {
  if (!pushReady()) return { sent: 0, sites: 0, ready: false }
  const supabase = createAdminClient()
  const { data: rows } = await supabase
    .from("comfort_profile")
    .select("site_id, notifications_enabled, push_subscriptions, alert_state")
    .eq("notifications_enabled", true)
  let sent = 0
  const list = (rows ?? []) as Record<string, unknown>[]
  for (const row of list) {
    const site = String(row.site_id)
    let subs = (Array.isArray(row.push_subscriptions) ? row.push_subscriptions : []).filter(isPushSub) as PushSub[]
    if (subs.length === 0) continue
    const state = (row.alert_state && typeof row.alert_state === "object" ? row.alert_state : {}) as Record<string, string>

    const alerts: Alert[] = []
    const { data: last } = await supabase.from("telemetry").select("received_at").eq("site_id", site).order("received_at", { ascending: false }).limit(1).maybeSingle()
    const silentMin = last ? (Date.now() - new Date(String(last.received_at)).getTime()) / 60000 : null
    if (silentMin != null && silentMin > SILENT_MIN) {
      alerts.push({ kind: "silent", title: "Sensors offline", body: "Your Elevate sensors haven't checked in for over 30 minutes." })
    } else if (silentMin != null) {
      const c = (await computeLiveReading(site)).computed
      if (c.return_temp_f != null && c.return_temp_f < FREEZE_F)
        alerts.push({ kind: "freeze", title: "House is getting cold", body: `It's ${Math.round(c.return_temp_f)}° inside. Check that the heat is on.` })
      if (c.system_running && c.static_pressure_inwc != null && c.static_pressure_inwc > HIGH_STATIC_INWC)
        alerts.push({ kind: "static", title: "Airflow is restricted", body: "Static pressure is high. The filter probably needs changing." })
      if (c.hp_cop_grade === "well_below")
        alerts.push({ kind: "hp", title: "Heat pump check", body: "Your heat pump is making less heat than it should for the weather." })
      for (const f of c.sensor_faults.filter((x) => x.severity === "fault").slice(0, 1))
        alerts.push({ kind: `fault:${f.code}`, title: "Sensor problem", body: f.message })
    }

    const now = Date.now()
    const next = { ...state }
    let sentHere = 0
    for (const a of alerts) {
      const prev = state[a.kind] ? new Date(state[a.kind]).getTime() : 0
      if (now - prev < COOLDOWN_MS) continue
      subs = await sendToAll(subs, { title: a.title, body: a.body, url: "/my-home", tag: a.kind })
      next[a.kind] = new Date(now).toISOString()
      sentHere++
    }
    sent += sentHere
    if (sentHere || subs.length !== (row.push_subscriptions as unknown[]).length) {
      await supabase.from("comfort_profile").update({ alert_state: next, push_subscriptions: subs }).eq("site_id", site)
    }
  }
  return { sent, sites: list.length, ready: true }
}
