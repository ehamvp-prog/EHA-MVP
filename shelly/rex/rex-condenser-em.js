// =====================================================================
// Rex — OUTDOOR UNIT power meter (its own Shelly EM Gen3 + 50 A clamp,
// in the heat pump's electrical compartment).
//
// IMPORTANT wiring for a 240 V outdoor unit: power the Shelly from BOTH
// legs (L1 and L2, 240 V) and put the clamp on ONE leg. The Shelly
// multiplies the voltage it sees by the clamp's amps, so 240 V supply +
// one-leg clamp = the true watts of the compressor + fan. Powered from
// 120 V, it would read about half.
//
// The heat pump also has a crankcase heater on cold days (tens of watts)
// — that's normal; the engine only calls the compressor "on" above 100 W.
// =====================================================================

// ---- CONFIG ---------------------------------------------------------
var INGEST_URL = "https://mvp.elevateks.com/api/telemetry/ingest" // same address your house scripts post to
var SECRET = "PASTE_TELEMETRY_INGEST_SECRET_HERE" // never commit the real one
var SITE_ID = "rex"
var DEVICE_ID = "rex-condenser-em"
var CHANNEL = 0
var EVERY_SECONDS = 10
// ---------------------------------------------------------------------

function send(body) {
  Shelly.call(
    "HTTP.Request",
    {
      method: "POST",
      url: INGEST_URL,
      body: JSON.stringify(body),
      headers: { Authorization: "Bearer " + SECRET },
      timeout: 8,
    },
    function (res, errCode, errMsg) {
      if (errCode !== 0 || !res || res.code !== 200) {
        print("ingest failed: " + errCode + " " + errMsg + " " + (res ? res.code : ""))
      }
    },
  )
}

function tick() {
  var em = Shelly.getComponentStatus("em1", CHANNEL)
  if (!em) {
    print("no em1:" + CHANNEL + " status")
    return
  }
  send({
    device_id: DEVICE_ID,
    device_type: "shelly_em_condenser",
    site_id: SITE_ID,
    condenser_total_watts: em.act_power,
    voltage: em.voltage,
    current: em.current,
  })
}

Timer.set(EVERY_SECONDS * 1000, true, tick)
tick()
