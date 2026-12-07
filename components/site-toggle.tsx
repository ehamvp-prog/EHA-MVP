"use client"

import { useEffect, useState } from "react"
import Link from "next/link"

// House toggle for the main dashboard. Only shows for a signed-in admin.
// Picking a house saves it in the eha_site cookie and reloads, and every
// screen's data then comes from that house. Signed out: just a Sign in link,
// and the dashboard stays on the original house exactly as before.
type Me = { signedIn: boolean; role?: string; current?: string; sites?: { id: string; label: string }[] }

export function SiteToggle() {
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    fetch("/api/me")
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setMe({ signedIn: false }))
  }, [])
  if (!me) return null
  if (!me.signedIn) {
    return (
      <Link href="/login" className="text-xs font-medium text-muted hover:text-foreground">
        Sign in
      </Link>
    )
  }
  const sites = me.sites ?? []
  if (me.role !== "admin" || sites.length < 2) return null
  const pick = (id: string) => {
    document.cookie = `eha_site=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax; secure`
    window.location.reload()
  }
  return (
    <div className="flex items-center rounded-full border border-border bg-card p-0.5" role="tablist" aria-label="House">
      {sites.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={me.current === s.id}
          onClick={() => pick(s.id)}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
            me.current === s.id ? "bg-accent text-accent-foreground" : "text-muted hover:text-foreground"
          }`}
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}
