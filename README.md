# BLE Sensor Gateway

A passive Bluetooth Low Energy (BLE) gateway built around the **Ubertooth
One**. It listens for BLE advertising packets, decodes supported KBeacon
KSensor frames, and presents the latest sensor readings through a local HTTP
API and browser dashboard.

The current decoder supports KSensor frames with Service Data signature
`16 aa fe 21` and sensor mask `0x000B` (battery, temperature, and
three-axis acceleration). Other BLE devices and unsupported sensor-frame
layouts are ignored.

## How it works

1. The backend starts `ubertooth-btle -n` through `stdbuf` and reads its
   packet output in a background thread.
2. The sniffer validates packet CRCs, accepts advertising/scan-response types,
   optionally applies a MAC allowlist, and looks for the supported KSensor
   frame. Near-duplicate MAC addresses can also be filtered.
3. Decoded values—temperature, battery voltage, X/Y/Z acceleration, and
   RSSI—are kept in memory per sensor. Sensors with no valid reading for
   20 seconds are removed.
4. FastAPI exposes the current sensor list, details, and packet counters. The
   dashboard polls the API about once per second and displays readings and
   short in-browser graphs.

This is a receiver-only flow: the gateway does not pair with or configure
beacons. It requires the Ubertooth host tools and access to the Ubertooth USB
device. A normal Wi-Fi adapter cannot replace the BLE receiver.

## Requirements

- Python 3.12 or newer
- [Ubertooth One](https://greatscottgadgets.com/ubertoothone/) with a working
  antenna
- Ubertooth host tools, including `ubertooth-btle` and `ubertooth-util`
- `stdbuf` (available with GNU coreutils on typical Linux distributions)
- A BLE beacon configured to emit the supported KSensor frame

The Python project declares FastAPI, Uvicorn, and PyShark. PyShark is included
as a dependency but is not used by the current live capture path. Wireshark is
optional for saving and examining separate packet captures.

## Run locally

Install the Python dependencies from the repository root:

```bash
uv sync
```

Connect the Ubertooth One, ensure the current user has permission to access
it, and confirm the host tools can see it:

```bash
lsusb | grep -i ubertooth
ubertooth-util -v
```

Start the gateway:

```bash
uv run uvicorn api:app --app-dir gateway --host 127.0.0.1 --port 8000
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) to view the dashboard.
The API binds to loopback by default and has no authentication; keep it local
unless you add suitable access controls.

## API overview

- `GET /sensors` — active sensor IDs
- `GET /sensor/{sensor_id}` — sensor identity and latest readings
- `GET /sensor/{sensor_id}/{parameter}` — one reading
- `GET /stats` — packet-processing counters

Sensor state and dashboard graph history are in memory; they are not saved
across process restarts. See the [API and data documentation](docs/sensor-data-and-api.md)
for response details.

## Documentation

- [Architecture](docs/architecture.md)
- [Packet processing and filtering](docs/packet-processing.md)
- [Setup and operation](docs/setup-and-operation.md)
- [Sensor data and API](docs/sensor-data-and-api.md)
- [Documentation index and lab report](docs/README.md)