// =====================================================================
// Rex — RETURN air + STATIC pressure (Shelly 1 Gen3 + Plus Add-On, on the
// 24 V DC rail inside the sensor box).
//   Add-On DHT22      → return air temperature + humidity
//   Add-On voltmeter  → 0–10 V static pressure transducer
//
// In the Shelly app, add the Add-On peripherals first (Settings → Add-on):
// one DHT22 and one Voltmeter. They show up as temperature:100,
// humidity:100 and voltmeter:100. If yours got other numbers, change the
// IDs below.
// =====================================================================

// ---- CONFIG ---------------------------------------------------------
var INGEST_URL = "https://mvp.elevateks.com/api/telemetry/ingest" // same address your house scripts post to
var SECRET = "PASTE_TELEMETRY_INGEST_SECRET_HERE" // never commit the real one
var SITE_ID = "rex"
var DEVICE_ID = "rex-return-static"
var TEMP_ID = 100
var HUM_ID = 100
var VOLT_ID = 100
// Transducer full scale: 10 V = this many inches of water column.
// Set it to match the range the transducer is jumpered/ordered for.
var TRANSDUCER_FULL_SCALE_INWC = 2.007 // Rex's XKFY-001-V10: 0-500 Pa = 0-2.007 in. wc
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
  var t = Shelly.getComponentStatus("temperature", TEMP_ID)
  var h = Shelly.getComponentStatus("humidity", HUM_ID)
  var v = Shelly.getComponentStatus("voltmeter", VOLT_ID)
  var body = { device_id: DEVICE_ID, device_type: "dht22_static", site_id: SITE_ID }
  if (t && typeof t.tF === "number") body.return_temp_f = t.tF
  if (h && typeof h.rh === "number") body.return_rh = h.rh
  if (v && typeof v.voltage === "number") {
    body.static_volts = v.voltage
    body.static_pressure_inwc = (v.voltage / 10) * TRANSDUCER_FULL_SCALE_INWC
  }
  send(body)
}

Timer.set(EVERY_SECONDS * 1000, true, tick)
tick()
