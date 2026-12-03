# BLE Sensor Gateway documentation

This folder documents the gateway as it is implemented in this repository. The
live application passively receives BLE advertising output from an Ubertooth
One, decodes a supported KBeacon KSensor frame, serves the latest readings
through a FastAPI API, and displays them in a browser dashboard.

## Documents

- [Architecture](architecture.md) — components and data flow.
- [Packet processing and filtering](packet-processing.md) — packet selection,
  CRC checking, KSensor decoding, and sensor expiry.
- [Setup and operation](setup-and-operation.md) — hardware, software,
  installation, beacon preparation, and startup.
- [Sensor data and API](sensor-data-and-api.md) — supported readings, data
  lifetime, API routes, and dashboard behavior.

The existing [mini-project report](Report_Mini-project_1_BLE_KSensor_EN.docx)
describes a lab capture of a Blue Charm BC021 beacon, including manual
Wireshark analysis. Those capture notes are useful background, but the live
gateway behavior documented here is taken from the Python and interface source
files in this repository.
