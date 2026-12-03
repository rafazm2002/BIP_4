# Setup and operation

## Required hardware

- **Ubertooth One** with a working antenna and USB connection. It is the
  gateway's BLE receiver; an ordinary Wi-Fi adapter is not a replacement.
- **A compatible BLE beacon** that emits the KBeacon KSensor frame decoded by
  this project. The existing lab report uses a Blue Charm BC021 beacon. The
  code does not hard-code that model or MAC address.
- **A computer running Linux** for the capture path. The current command uses
  `ubertooth-btle` and `stdbuf`, and the lab instructions were tested on
  Ubuntu.
- Optionally, a phone running **KBeaconPro** to configure a compatible beacon.

## Required software

### Python application

`pyproject.toml` requires Python `>=3.12` and declares these direct
dependencies:

- **FastAPI** — HTTP API and static-file serving.
- **Uvicorn** — ASGI server.
- **PyShark** — declared as a project dependency, but not imported by the
  current live gateway code.

The dependency lock is in `uv.lock`. With `uv` installed, install the project
environment from the repository root:

```bash
uv sync
```

### Native capture and optional analysis tools

- **Ubertooth host tools**, including `ubertooth-btle` and `ubertooth-util`,
  are required for live capture and device checks.
- **`stdbuf`** (provided by GNU coreutils on typical Linux distributions) is
  used by the sniffer to receive line-buffered output.
- **Wireshark** is optional for manually recording and inspecting captures; it
  is not required by the live dashboard.

The existing report's Ubuntu installation example is:

```bash
sudo apt update
sudo apt install ubertooth wireshark
```

Follow the operating system's Ubertooth package and USB-permission guidance.
The report notes that USB permissions may need configuration. Avoid applying
world-writable USB permissions on a shared or production computer; use the
appropriate restricted device group/rule for that host. For Wireshark
`dumpcap` access, use the distribution's supported capture-permission setup.

Verify that the operating system sees the receiver and that the Ubertooth
utility can access it:

```bash
lsusb | grep -i ubertooth
ubertooth-util -v
```

## Configure the beacon

The lab's Blue Charm BC021 setup uses the KBeaconPro app. For a compatible
beacon, configure a slot to emit **KSensor** with the accelerometer axes
enabled. The report's working example uses a 300 ms advertising interval and
disables other slots to avoid mixing unrelated frames. The live decoder
specifically requires sensor mask `0x000B` (battery, temperature, and X/Y/Z
acceleration); verify that the beacon emits this layout.

Disconnect the configuration phone before capturing. The report observed
advertising pause while the phone was connected to the beacon.

## Start the gateway

From the repository root, run:

```bash
uv run uvicorn api:app --app-dir gateway --host 127.0.0.1 --port 8000
```

The server starts the sniffer during application startup. The terminal must
be able to find both `ubertooth-btle` and `stdbuf`, and the user must have
permission to access the USB receiver. Open `http://127.0.0.1:8000/` for the
dashboard. FastAPI serves its static files from `/interface`.

The sniffer prints startup/errors and decoded packet details to the server
terminal. If `ubertooth-btle` is not installed or not on `PATH`, the sniffer
prints an error and returns; the API process may still serve the dashboard,
but it will not have live readings.

## Optional manual capture with Wireshark

For a separate manual analysis—not for the API's live in-memory stream—the
report uses:

```bash
ubertooth-btle -n -q still.pcap
```

Stop with Ctrl+C, then open the capture in Wireshark. The report's display
filter for its example beacon is:

```text
btle.advertising_address == dd:88:00:00:38:8b
```

The example MAC belongs to the report's BC021 test device; use the address of
your own authorized test beacon. The report explains that `-q` produces a
Wireshark-readable BLE pseudo-header capture for this workflow. The live
gateway itself does not write PCAP files.

## Configuration in `gateway/sniffer.py`

- `ALLOWED_MACS`: empty means all otherwise-supported KSensor advertisers;
  populate it to restrict processing to known MAC addresses.
- `ALIASES`: optional display names keyed by lowercase MAC address.
- `INACTIVE_TIMEOUT`: number of seconds without a valid reading before a
  sensor is removed (default 20).
- `NEAR_DUPLICATE_BITS`: maximum bit distance for rejecting a new,
  near-identical address (default 1; `0` disables the heuristic).
- `CHECK_CRC`: CRC validation toggle (default `True`; keeping it enabled is
  recommended).

These are source-level constants; there is no environment-variable or web
settings interface for them.
