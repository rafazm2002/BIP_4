# Architecture

## Overview

The application has three runtime parts:

1. **BLE capture process** — `gateway/sniffer.py` starts
   `stdbuf -oL ubertooth-btle -n` as a child process. The Ubertooth One receives
   BLE radio traffic; the Python process reads and parses the command's
   line-oriented output.
2. **Gateway API and in-memory state** — `gateway/api.py` starts the sniffer
   on application startup in a daemon thread and exposes FastAPI endpoints.
   `gateway/data_strcut.py` holds each detected sensor's identity, latest
   readings, and last-seen time. No database or file-based sensor history is
   used.
3. **Browser dashboard** — `interface/index.html`, `interface/app.js`, and
   `interface/styles.css` provide a static dashboard served by FastAPI. The
   JavaScript polls the API and renders sensor cards and short-lived graphs.

```text
BLE sensor beacon
      │ BLE advertising
      ▼
Ubertooth One ──USB──> ubertooth-btle
                           │ text output
                           ▼
                    gateway/sniffer.py
                    CRC + frame filters
                    KSensor decoding
                           │
                    SensorData objects
                           │
                           ▼
                  gateway/api.py (FastAPI)
                    │               │
             JSON API routes    static interface
                    │               │
                    └────── browser dashboard
```

## Responsibilities by file

- `main.py` is currently only a placeholder that prints a greeting; it does
  not launch the gateway.
- `gateway/sniffer.py` owns the Ubertooth subprocess, parses packet output,
  validates CRCs, filters and decodes packets, and updates the sensor list.
- `gateway/data_strcut.py` defines `SensorData`: MAC address, sensor type,
  label-style ID, display name, last-seen timestamp, and the latest supported
  values.
- `gateway/api.py` starts the sniffer, removes stale sensors when listing
  sensors, serves the API, and mounts the `interface/` directory at
  `/interface`.
- `interface/index.html` defines the dashboard structure;
  `interface/app.js` handles polling, filtering, and graphs; `styles.css`
  provides the responsive dark theme.
- `pyproject.toml` and `uv.lock` describe the Python project and its
  dependencies.

## Runtime and data flow

When FastAPI starts, it launches `SensorSniffer.start_sniffing()` on a
background daemon thread so the blocking subprocess read does not block API
requests. A second daemon thread periodically removes sensors that have been
silent longer than the configured inactivity timeout.

For each recognized KSensor packet, the sniffer extracts the measurement
values and calls `SensorData.update_data()`. The API returns the current
in-memory sensor state; the dashboard requests `/sensors` and then fetches
each sensor's detail once per second. Restarting the process loses all
in-memory readings and dashboard-side graph history.

## Network exposure

Running `gateway/api.py` directly binds Uvicorn to `127.0.0.1:8000`, so the
default instance is accessible only from the same machine. The API has no
authentication. If you change the bind address to expose it to a network,
restrict access appropriately; the readings and stable BLE identifiers may be
sensitive.
