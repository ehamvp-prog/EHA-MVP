// =====================================================================
// Rex — FURNACE power meter (Shelly EM Gen3, inside the sensor box,
// 120 V corner). Clamp on the furnace's 120 V hot leg so it sees the
// whole furnace: board + inducer + igniter + blower.
//
// Paste into the device: Shelly app → device → Scripts → Add script.
// Fill in the two CONFIG lines, save, turn on "Run on startup", Start.
// =====================================================================

// ---- CONFIG ---------------------------------------------------------
var INGEST_URL = "https://mvp.elevateks.com/api/telemetry/ingest" // same address your house scripts post to
var SECRET = "PASTE_TELEMETRY_INGEST_SECRET_HERE" // never commit the real one
var SITE_ID = "rex"
var DEVICE_ID = "rex-furnace-em"
var CHANNEL = 0 // the EM channel the furnace clamp is plugged into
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
    device_type: "shelly_em_ahu",
    site_id: SITE_ID,
    blower_watts: em.act_power,
    voltage: em.voltage,
    current: em.current,
  })
}

Timer.set(EVERY_SECONDS * 1000, true, tick)
tick()
