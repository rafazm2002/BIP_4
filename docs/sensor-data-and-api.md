# Sensor data and API

## Supported sensor frame and fields

The current decoder in `gateway/sniffer.py` recognizes Service Data beginning
with `16 aa fe 21` and a sensor mask of `0x000B`. The repository report
identifies that mask as battery, temperature, and accelerometer data. The
decoder reads the following fields in big-endian order:

| Payload bytes after the frame signature | Field | Gateway value |
| --- | --- | --- |
| 0–1 | Sensor mask (`0x000B`) | Used to validate supported layout |
| 2–3 | Battery voltage, unsigned 16-bit millivolts | `battery_mv`, and `battery_V` in volts |
| 4–5 | Temperature: signed integer byte plus fractional byte / 256 | `temp`, degrees Celsius |
| 6–7 | X acceleration, signed 16-bit | `x`, in mg |
| 8–9 | Y acceleration, signed 16-bit | `y`, in mg |
| 10–11 | Z acceleration, signed 16-bit | `z`, in mg |

The decoder also attaches the packet RSSI as `rssi`. Each accepted update sets
an ISO-8601 local timestamp in `data.timestamp`. `last_seen_s` in the detail
API is computed separately as the number of seconds since the last accepted
reading.

The public data keys are intentionally concise (`temp`, `battery_V`,
`battery_mv`, `x`, `y`, `z`, `rssi`, and `timestamp`). The dashboard displays
these keys and values; it does not add unit labels or perform additional
conversion. Other frame types, sensor masks, and measurements are not
currently decoded.

## HTTP endpoints

The FastAPI application is served on `127.0.0.1:8000` by default.

| Method and path | Response |
| --- | --- |
| `GET /` | Dashboard HTML. |
| `GET /interface/...` | Dashboard JavaScript and CSS static assets. |
| `GET /sensors` | JSON array of active `sensor_id` strings. Also removes inactive sensors before responding. |
| `GET /stats` | JSON object with `total`, `crc_errors`, `near_duplicates`, and `kept` counters. |
| `GET /sensor/{sensor_id}` | Sensor identity, type, `last_seen_s`, and latest `data`. The identifier may be the label-style ID or MAC address. |
| `GET /sensor/{sensor_id}/{parameter}` | One value from the sensor's `data`; returns 404 if the sensor or parameter does not exist. |

Example sensor detail response:

```json
{
  "sensor_id": "DD880000388B",
  "name": "BCPro_221421",
  "mac": "dd:88:00:00:38:8b",
  "type": "KSensor",
  "last_seen_s": 0.4,
  "data": {
    "temp": 26.25,
    "battery_V": 3.059,
    "battery_mv": 3059,
    "x": -15,
    "y": 13,
    "z": -977,
    "rssi": -60,
    "timestamp": "2026-12-03T09:30:00"
  }
}
```

The values above illustrate the response shape; the readings, RSSI, and
timestamp are examples, not fixed output. `sensor_id` is the MAC address with
colons removed and uppercased. Sensor records exist only in process memory
and are removed after the inactivity timeout.

## Dashboard behavior

The page fetches `/sensors`, then requests each sensor's detail and refreshes
about once per second. It shows the sensor name, ID, MAC, type, latest data,
and whether the last reading is recent (under five seconds) or stale. Its MAC
filter also matches sensor IDs and display names, accepts common MAC
punctuation variants, and is stored in the page URL as `?mac=...`.

For each numeric field, the browser keeps up to 60 values in memory and draws
a small graph. This is dashboard-session history only: it is not persisted by
the server and disappears on page reload. If the API request fails, the page
shows an unavailable status and the error message.

## Scope and privacy note

The gateway is a passive receiver. It does not pair with, configure, or
transmit to the beacon. BLE addresses and readings may identify or reveal
activity around a device; use the receiver only with devices and radio traffic
you are authorized to monitor. The default API has no authentication and is
bound to loopback; do not expose it to an untrusted network without adding
appropriate access controls.
