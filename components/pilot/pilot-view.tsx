"use client"

import { useEffect, useRef, useState } from "react"
import useSWR from "swr"
import { createBrowserSupabase } from "@/lib/supabase/browser"
import type { PilotSummary } from "@/lib/pilot/summary"
import "./pilot.css"

// The homeowner's one-screen view: one ring, five tabs, no page scroll.
// It shows only the signed-in homeowner's own house; there is no switcher.

type Tab = "eff" | "cost" | "air" | "cmf" | "ai"
const TABS: { id: Tab; label: string; color: string }[] = [
  { id: "eff", label: "Efficiency", color: "#34d3bf" },
  { id: "cost", label: "Cost", color: "#f5b13d" },
  { id: "air", label: "Airflow", color: "#4aa3ff" },
  { id: "cmf", label: "Comfort", color: "#29d17e" },
  { id: "ai", label: "AI", color: "#9a8cff" },
]
const CIRC = 251.3

const fetcher = async (url: string) => {
  const r = await fetch(url)
  if (r.status === 401) {
    window.location.href = "/login?next=/my-home"
    return null
  }
  return r.json()
}

const f1 = (v: number | null | undefined, d = 1) => (v == null ? "—" : v.toFixed(d))
const money = (v: number | null | undefined) => (v == null ? "—" : `$${v.toFixed(2)}`)
const deg = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}°`)
const runtime = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`)

type Ring = { frac: number; label: string; big: string; unit?: string; sub: string }

function ringFor(tab: Tab, s: PilotSummary): Ring {
  const e = s.efficiency
  switch (tab) {
    case "eff":
      if (e.kind === "heat_pump")
        return { frac: (e.cop ?? 0) / 4, label: "Heat pump", big: f1(e.cop), unit: "COP", sub: e.copExpected != null ? `Expected ${f1(e.copExpected)} now` : "Measured live" }
      if (e.kind === "furnace")
        return { frac: (e.furnaceEffPct ?? 0) / 100, label: "Furnace", big: e.furnaceEffPct == null ? "—" : String(e.furnaceEffPct), unit: "%", sub: e.furnaceAfueRated ? `Rated ${e.furnaceAfueRated}%` : "Measured live" }
      if (e.kind === "cooling")
        return { frac: (e.seer2 ?? 0) / 20, label: "Cooling", big: f1(e.seer2), unit: "SEER2", sub: "Measured live" }
      return { frac: 0, label: "Efficiency", big: "—", sub: "Shows while it runs" }
    case "cost": {
      const t = s.cost.todayTotal
      return { frac: t == null ? 0 : Math.min(1, t / Math.max(5, t * 1.3)), label: "Today so far", big: money(t), sub: s.cost.costPerHourNow != null ? `${money(s.cost.costPerHourNow)} an hour now` : "Since midnight" }
    }
    case "air": {
      const sp = s.airflow.staticInwc
      return { frac: sp == null ? 0 : sp / 0.8, label: "Static pressure", big: sp == null ? "—" : sp.toFixed(2), unit: "in. wc", sub: sp == null ? "Shows while the blower runs" : sp <= s.airflow.ratedInwc ? `In range, rated ${s.airflow.ratedInwc.toFixed(2)}` : `Over the ${s.airflow.ratedInwc.toFixed(2)} rating` }
    }
    case "cmf":
      return { frac: (s.comfort.inRangePct ?? 0) / 100, label: "In comfort range", big: s.comfort.inRangePct == null ? "—" : String(s.comfort.inRangePct), unit: "%", sub: "Of today so far" }
    case "ai":
      return { frac: (s.health.score ?? 0) / 100, label: "System health", big: s.health.score == null ? "—" : String(s.health.score), sub: s.health.label }
  }
}

function Spark({ values, color, band }: { values: (number | null)[]; color: string; band?: [number, number] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const el = ref.current
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const H = 54
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null)
  if (pts.length < 2 || w === 0) return <div className="pv-fig" ref={ref} />
  let lo = Math.min(...pts.map((p) => p.v))
  let hi = Math.max(...pts.map((p) => p.v))
  if (band) {
    lo = Math.min(lo, band[0] - 1)
    hi = Math.max(hi, band[1] + 1)
  }
  const r = hi - lo || 1
  const n = Math.max(values.length - 1, 1)
  const x = (i: number) => 3 + (i * (w - 6)) / n
  const y = (v: number) => H - 4 - ((v - lo) / r) * (H - 12)
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ")
  const last = pts[pts.length - 1]
  return (
    <div className="pv-fig" ref={ref}>
      <svg viewBox={`0 0 ${w} ${H}`} aria-hidden>
        {band ? <rect x={0} y={y(band[1])} width={w} height={y(band[0]) - y(band[1])} rx={6} fill="#29d17e1c" /> : null}
        {!band ? <path d={`${d} L${x(last.i)} ${H} L${x(pts[0].i)} ${H}Z`} fill={color} opacity={0.14} /> : null}
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        <circle cx={x(last.i)} cy={y(last.v)} r={3.5} fill={color} />
      </svg>
    </div>
  )
}

const Tile = ({ k, v, u, e, wide }: { k: string; v: string; u?: string; e?: string; wide?: boolean }) => (
  <div className={`pv-tile${wide ? " pv-wide" : ""}`}>
    <span>{k}</span>
    <b className="pv-num">
      {v}
      {u && v !== "—" ? <u>{u}</u> : null}
    </b>
    {e ? <em>{e}</em> : null}
  </div>
)

function Panel({ tab, s }: { tab: Tab; s: PilotSummary }) {
  const color = TABS.find((t) => t.id === tab)!.color
  if (tab === "eff") {
    const e = s.efficiency
    return (
      <div className="pv-grid">
        {e.kind === "heat_pump" || s.efficiency.breakEvenCop != null ? (
          <>
            <Tile k="Heat pump COP" v={f1(e.cop)} e={e.copExpected != null ? `Expected ${f1(e.copExpected)}` : undefined} />
            <Tile k="Break-even COP" v={f1(e.breakEvenCop)} e={e.cheaperNow ? (e.cheaperNow === "heat_pump" ? "Heat pump is cheaper" : "Propane is cheaper") : undefined} />
          </>
        ) : (
          <Tile k="Cooling SEER2" v={f1(e.seer2)} e="While cooling" />
        )}
        <Tile k="Furnace" v={e.furnaceEffPct == null ? "—" : String(e.furnaceEffPct)} u="%" e={e.furnaceAfueRated ? `Rated ${e.furnaceAfueRated}%` : "While burning"} />
        <Tile k="Runtime today" v={runtime(e.runtimeTodayMin)} e="Heating or cooling" />
        {e.copHourly.some((v) => v != null) ? (
          <div className="pv-tile pv-wide pv-spark">
            <div className="h">
              <span>Heat pump COP today</span>
              <span className="pv-num">{f1(e.cop)}</span>
            </div>
            <Spark values={e.copHourly} color={color} />
          </div>
        ) : null}
      </div>
    )
  }
  if (tab === "cost") {
    const c = s.cost
    return (
      <div className="pv-grid">
        <Tile k="Electric" v={money(c.electricToday)} e={c.kwhToday != null && c.ratePerKwh != null ? `${f1(c.kwhToday)} kWh at ${(c.ratePerKwh * 100).toFixed(1)}¢` : undefined} />
        <Tile k="Propane" v={money(c.propaneToday)} e={c.propaneGalToday != null ? `${c.propaneGalToday.toFixed(2)} gal${c.propanePrice ? ` at $${c.propanePrice.toFixed(2)}` : ""}` : c.propanePrice ? `At $${c.propanePrice.toFixed(2)} a gallon` : "Price not entered yet"} />
        <Tile k="Right now" v={money(c.costPerHourNow)} u="/hr" />
        <Tile k="Today" v={money(c.todayTotal)} e="Since midnight" />
        <div className="pv-tile pv-wide pv-spark">
          <div className="h">
            <span>Cost per hour today</span>
            <span className="pv-num">{money(c.costPerHourNow)}</span>
          </div>
          <Spark values={c.hourly} color={color} />
        </div>
      </div>
    )
  }
  if (tab === "air") {
    const a = s.airflow
    return (
      <div className="pv-grid">
        <Tile k="Supply air" v={deg(a.supplyF)} u="F" />
        <Tile k="Return air" v={deg(a.returnF)} u="F" />
        <Tile k="Temp rise" v={a.tempRiseF == null ? "—" : String(Math.round(a.tempRiseF))} u="°F" />
        <Tile k="Filter" v={a.filterDaysSinceChange == null ? "—" : String(a.filterDaysSinceChange)} u="days" e="Since last change" />
        <div className="pv-tile pv-wide pv-spark">
          <div className="h">
            <span>Static pressure today</span>
            <span className="pv-num">{a.staticInwc == null ? "—" : `${a.staticInwc.toFixed(2)} in.`}</span>
          </div>
          <Spark values={a.staticHourly} color={color} />
        </div>
      </div>
    )
  }
  if (tab === "cmf") {
    const c = s.comfort
    return (
      <div className="pv-grid">
        <Tile k="Comfort range" v={`${c.lowF}–${c.highF}°`} e="Set in Settings" />
        <Tile k="Dew point" v={deg(c.dewPointF)} u="F" e={c.dewPointF != null ? (c.dewPointF < 35 ? "Dry" : c.dewPointF > 60 ? "Muggy" : "Comfortable") : undefined} />
        <div className="pv-tile pv-wide pv-tstat">
          <div className="i">
            <b>{s.thermostat.brand} thermostat</b>
            <span className={`pv-pill ${s.thermostat.connected ? "ok" : "wa"}`}>{s.thermostat.connected ? "Connected" : "Not connected yet"}</span>
          </div>
          <div className="pv-step">
            <button type="button" disabled aria-label="Lower setpoint">
              −
            </button>
            <span className="v pv-num">{deg(s.settings.comfortF)}</span>
            <button type="button" disabled aria-label="Raise setpoint">
              +
            </button>
          </div>
        </div>
        <div className="pv-tile pv-wide pv-spark">
          <div className="h">
            <span>Inside temp today</span>
            <span className="pv-num">
              {c.lowF}–{c.highF}° range
            </span>
          </div>
          <Spark values={c.hourly} color={color} band={[c.lowF, c.highF]} />
        </div>
      </div>
    )
  }
  return (
    <div className="pv-ins">
      <p className="pv-sec">Insights</p>
      {s.insights.map((x, i) => (
        <div key={i} className={`pv-card ${x.tone}`}>
          <i>AI</i>
          <p>{x.text}</p>
        </div>
      ))}
      <p className="pv-sec">Automations</p>
      <div className="pv-list">
        {s.automations.map((a) => (
          <div key={a.name} className="pv-row">
            <p>
              {a.name}
              <small>{a.detail}</small>
            </p>
            <span className={`pv-pill ${a.state === "watching" || a.state === "on" ? "ok" : a.state === "needs_thermostat" ? "wa" : ""}`}>
              {a.state === "watching" ? "Watching" : a.state === "on" ? "On" : a.state === "needs_thermostat" ? "Needs thermostat" : "Off"}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Settings({ s, onBack, onSaved }: { s: PilotSummary; onBack: () => void; onSaved: () => void }) {
  const [comfort, setComfort] = useState(s.settings.comfortF ?? 70)
  const [away, setAway] = useState(s.settings.awayF ?? 64)
  const [alerts, setAlerts] = useState(s.settings.alertsEnabled)
  const [contacts, setContacts] = useState(s.settings.contacts)
  const [adding, setAdding] = useState(false)
  const [nm, setNm] = useState("")
  const [ph, setPh] = useState("")
  const [msg, setMsg] = useState("")
  const save = async (patch: Record<string, unknown>) => {
    setMsg("")
    const r = await fetch("/api/pilot/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ site_id: s.site, ...patch }) })
    const j = await r.json().catch(() => ({}))
    if (!j.ok) setMsg(j.error ?? "Couldn't save that.")
    else onSaved()
  }
  const step = (k: "comfort" | "away", d: number) => {
    if (k === "comfort") {
      const v = Math.max(50, Math.min(85, comfort + d))
      setComfort(v)
      save({ comfortF: v })
    } else {
      const v = Math.max(50, Math.min(85, away + d))
      setAway(v)
      save({ awayF: v })
    }
  }
  const signOut = async () => {
    await createBrowserSupabase().auth.signOut()
    window.location.href = "/login"
  }
  return (
    <section className="pv-scr" aria-label="Settings">
      <div className="pv-top">
        <button type="button" className="pv-ico" onClick={onBack} aria-label="Back">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="pv-pill">{s.home}</span>
      </div>
      <div className="pv-body">
        <h2>Settings</h2>
        <p className="pv-sec">Temperatures</p>
        <div className="pv-list">
          {(
            [
              ["comfort", "Comfort temp", "When someone's home", comfort],
              ["away", "Away temp", "When the house is empty", away],
            ] as const
          ).map(([k, t, sub, v]) => (
            <div key={k} className="pv-row">
              <p>
                {t}
                <small>{sub}</small>
              </p>
              <div className="pv-step">
                <button type="button" onClick={() => step(k, -1)} aria-label={`Lower ${t}`}>
                  −
                </button>
                <span className="v pv-num">{v}°</span>
                <button type="button" onClick={() => step(k, 1)} aria-label={`Raise ${t}`}>
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="pv-sec">Alerts</p>
        <div className="pv-list">
          <div className="pv-row">
            <p>
              Text me about problems
              <small>Freeze risk, no heat, dirty filter</small>
            </p>
            <button
              type="button"
              className="pv-sw"
              role="switch"
              aria-checked={alerts}
              aria-label="Alerts"
              onClick={() => {
                setAlerts(!alerts)
                save({ alertsEnabled: !alerts })
              }}
            />
          </div>
          {contacts.map((c, i) => (
            <div key={i} className="pv-row">
              <div className="pv-who">
                <span className="pv-av">{(c.name || "?").slice(0, 1).toUpperCase()}</span>
                <p>
                  {c.name || "No name"}
                  <small>{c.phone}</small>
                </p>
              </div>
              <button
                type="button"
                className="pv-x"
                onClick={() => {
                  const next = contacts.filter((_, j) => j !== i)
                  setContacts(next)
                  save({ contacts: next })
                }}
              >
                Remove
              </button>
            </div>
          ))}
          {adding ? (
            <form
              className="pv-row"
              style={{ flexWrap: "wrap" }}
              onSubmit={(ev) => {
                ev.preventDefault()
                if (!nm.trim() && !ph.trim()) return
                const next = [...contacts, { name: nm.trim(), phone: ph.trim(), on: true }].slice(0, 5)
                setContacts(next)
                setAdding(false)
                setNm("")
                setPh("")
                save({ contacts: next })
              }}
            >
              <input className="pv-in" style={{ marginTop: 0 }} id="pv-cname" placeholder="Name" value={nm} onChange={(e) => setNm(e.target.value)} />
              <input className="pv-in" style={{ marginTop: 0 }} id="pv-cphone" type="tel" placeholder="Mobile number" value={ph} onChange={(e) => setPh(e.target.value)} />
              <button type="submit" className="pv-add">
                Save
              </button>
            </form>
          ) : contacts.length < 5 ? (
            <div className="pv-row">
              <button type="button" className="pv-add" onClick={() => setAdding(true)}>
                + Add someone to text
              </button>
            </div>
          ) : null}
        </div>
        <p className="pv-sec">Thermostat</p>
        <div className="pv-list">
          <div className="pv-row">
            <p>
              {s.thermostat.brand}
              <small>{s.thermostat.connected ? "Connected" : "Elevate connects this for you"}</small>
            </p>
            <span className={`pv-pill ${s.thermostat.connected ? "ok" : "wa"}`}>{s.thermostat.connected ? "Connected" : "Not connected"}</span>
          </div>
        </div>
        {msg ? <p className="pv-err">{msg}</p> : null}
        <button type="button" className="pv-out" onClick={signOut}>
          Sign out
        </button>
      </div>
    </section>
  )
}

export function PilotView({ site }: { site: string }) {
  const { data, mutate } = useSWR<PilotSummary | null>(`/api/pilot/summary?site_id=${encodeURIComponent(site)}`, fetcher, { refreshInterval: 30000 })
  const [tab, setTab] = useState<Tab>("eff")
  const [screen, setScreen] = useState<"dash" | "settings">("dash")
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i * 6 * Math.PI) / 180
    const r2 = i % 5 ? 45.4 : 44.2
    return <line key={i} className="pv-tick" x1={50 + 47 * Math.sin(a)} y1={50 - 47 * Math.cos(a)} x2={50 + r2 * Math.sin(a)} y2={50 - r2 * Math.cos(a)} />
  })
  const color = TABS.find((t) => t.id === tab)!.color
  const s = data && data.ok ? data : null

  if (s && screen === "settings")
    return (
      <div className="pv-root">
        <Settings s={s} onBack={() => setScreen("dash")} onSaved={() => mutate()} />
      </div>
    )

  const ring = s ? ringFor(tab, s) : { frac: 0, label: "Loading", big: "—", sub: "" }
  return (
    <div className="pv-root" style={{ ["--pv-c" as string]: color }}>
      <section className="pv-scr" aria-label="Your system">
        <div className="pv-top">
          <div className="pv-brand">
            <span className="pv-mark">
              <i />
            </span>
            {s?.home ?? "Elevate Home"}
          </div>
          <button type="button" className="pv-ico" aria-label="Settings" onClick={() => setScreen("settings")} disabled={!s}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
            </svg>
          </button>
        </div>
        <div className="pv-hero">
          <div className="pv-dial">
            <div className="pv-face">
              <svg viewBox="0 0 100 100" aria-hidden>
                <g>{ticks}</g>
                <circle className="pv-trk" cx="50" cy="50" r="40" />
                <circle className="pv-arc" cx="50" cy="50" r="40" strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - Math.max(0, Math.min(1, ring.frac)))} transform="rotate(-90 50 50)" />
              </svg>
              <div className="pv-read">
                <span className="l">{ring.label}</span>
                <span className="b pv-num">
                  {ring.big}
                  {ring.unit && ring.big !== "—" ? <sup>{ring.unit}</sup> : null}
                </span>
                <span className="s">{ring.sub}</span>
              </div>
            </div>
          </div>
          <div className="pv-mode">
            <span className={`pv-dot${s?.live ? "" : " off"}`} />
            <span>{s?.modeLabel ?? "Connecting…"}</span>
          </div>
        </div>
        <div className="pv-strip" aria-label="Comfort now">
          <div>
            <span>Inside</span>
            <b className="pv-num">{s ? (s.comfort.indoorF == null ? "—" : `${s.comfort.indoorF.toFixed(1)}°`) : "—"}</b>
          </div>
          <div>
            <span>Humidity</span>
            <b className="pv-num">{s?.comfort.rh == null ? "—" : `${s.comfort.rh}%`}</b>
          </div>
          <div>
            <span>Comfort</span>
            <b className="pv-num">{s ? `${s.comfort.lowF}–${s.comfort.highF}°` : "—"}</b>
          </div>
          <div>
            <span>Outside</span>
            <b className="pv-num">{deg(s?.comfort.outdoorF)}</b>
          </div>
        </div>
        <div className="pv-tabs" role="tablist" aria-label="Metrics">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="pv-panel">{s ? <Panel tab={tab} s={s} /> : null}</div>
        <p className="pv-foot">Installed and monitored by Elevate Heating &amp; Cooling</p>
      </section>
    </div>
  )
}
