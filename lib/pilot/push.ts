import "server-only"
import webpush from "web-push"

// Phone notifications (Web Push) for the homeowner app. Needs three
// environment variables on Vercel: NEXT_PUBLIC_VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto: address).
export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } }

let ready: boolean | null = null
export function pushReady(): boolean {
  if (ready != null) return ready
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const priv = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT
  if (!pub || !priv || !subject) return (ready = false)
  webpush.setVapidDetails(subject, pub, priv)
  return (ready = true)
}

export function isPushSub(v: unknown): v is PushSub {
  const o = v as PushSub | null
  return !!o && typeof o.endpoint === "string" && o.endpoint.startsWith("https://") && !!o.keys && typeof o.keys.p256dh === "string" && typeof o.keys.auth === "string"
}

/** Sends to every subscription; returns the ones that are still good. */
export async function sendToAll(subs: PushSub[], payload: { title: string; body: string; url?: string; tag?: string }): Promise<PushSub[]> {
  if (!pushReady()) return subs
  const keep: PushSub[] = []
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600 })
        keep.push(s)
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode
        // 404/410: the phone dropped this subscription; forget it.
        if (code !== 404 && code !== 410) keep.push(s)
      }
    }),
  )
  return keep
}
