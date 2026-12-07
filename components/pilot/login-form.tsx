"use client"

import { useState } from "react"
import { createBrowserSupabase } from "@/lib/supabase/browser"
import "./pilot.css"

export function LoginForm({ next }: { next: string | null }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr("")
    const supabase = createBrowserSupabase()
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error || !data.user) {
      setErr("That email and password didn't match.")
      setBusy(false)
      return
    }
    const role = (data.user.app_metadata as Record<string, unknown> | undefined)?.eha_role
    window.location.href = next ?? (role === "admin" ? "/" : "/my-home")
  }

  return (
    <div className="pv-root">
      <section className="pv-scr" aria-label="Sign in">
        <div className="pv-top">
          <div className="pv-brand">
            <span className="pv-mark">
              <i />
            </span>
            Elevate Home
          </div>
        </div>
        <div className="pv-lhero">
          <div className="pv-dial">
            <div className="pv-face">
              <svg viewBox="0 0 100 100" aria-hidden>
                <circle className="pv-trk" cx="50" cy="50" r="40" />
                <circle className="pv-arc" cx="50" cy="50" r="40" strokeDasharray={251.3} strokeDashoffset={60} transform="rotate(-90 50 50)" />
              </svg>
            </div>
          </div>
          <div>
            <h1>Welcome home</h1>
            <p>Your system, watched around the clock.</p>
          </div>
        </div>
        <form className="pv-form" onSubmit={submit}>
          <label htmlFor="pv-email">
            Email
            <input id="pv-email" className="pv-in" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label htmlFor="pv-pass">
            Password
            <input id="pv-pass" className="pv-in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <p className="pv-err" role="alert">
            {err}
          </p>
          <button className="pv-btn" type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="pv-foot">Installed and monitored by Elevate Heating &amp; Cooling</p>
      </section>
    </div>
  )
}
