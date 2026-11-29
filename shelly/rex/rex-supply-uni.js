// =====================================================================
// Rex — SUPPLY air + thermostat-wire relays (Shelly Plus Uni, inline on
// the cord to the supply plenum, powered from the 24 V DC rail).
//   DHT22 on the Uni        → supply air temperature + humidity
//   IN1 ← RIB relay on O/B  → reversing valve call (heat vs cool)
//   IN2 ← RIB relay on W1   → furnace call (optional)
//
// The Uni inputs trigger when pulled to its GND. Wire each RIB relay's
// dry contact (common + normally open) between the input and Uni GND.
// Never put 24 V AC from the thermostat wires on the Uni directly.
//
// If an input reads backwards (relay closed but state false), set its
// INVERT flag below instead of rewiring.
// =====================================================================

// ---- CONFIG ---------------------------------------------------------
var INGEST_URL = "https://mvp.elevateks.com/api/telemetry/ingest" // same address your house scripts post to
var SECRET = "PASTE_TELEMETRY_INGEST_SECRET_HERE" // never commit the real one
var SITE_ID = "rex"
var DEVICE_ID = "rex-supply-uni"
var TEMP_ID = 100
var HUM_ID = 100
var OB_INPUT = 0 // IN1; set to -1 if the O/B relay isn't installed
var W1_INPUT = 1 // IN2; set to -1 if the W1 relay isn't installed
var OB_INVERT = false
var W1_INVERT = false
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

function inputState(id, invert) {
  if (id < 0) return null
  var s = Shelly.getComponentStatus("input", id)
  if (!s || typeof s.state !== "boolean") return null
  return invert ? !s.state : s.state
}

function tick() {
  var t = Shelly.getComponentStatus("temperature", TEMP_ID)
  var h = Shelly.getComponentStatus("humidity", HUM_ID)
  var body = { device_id: DEVICE_ID, device_type: "supply", site_id: SITE_ID }
  if (t && typeof t.tF === "number") body.supply_temp_f = t.tF
  if (h && typeof h.rh === "number") body.supply_rh = h.rh
  var ob = inputState(OB_INPUT, OB_INVERT)
  if (ob !== null) body.ob_energized = ob
  var w1 = inputState(W1_INPUT, W1_INVERT)
  if (w1 !== null) body.w1_call = w1
  send(body)
}

// Also send right away when a relay changes, so short defrosts aren't missed.
Shelly.addStatusHandler(function (e) {
  if (e.component === "input:" + OB_INPUT || e.component === "input:" + W1_INPUT) tick()
})

Timer.set(EVERY_SECONDS * 1000, true, tick)
tick()
