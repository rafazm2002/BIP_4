# BIP IoT & Wireless Security Gateway

Erasmus 2026 BIP project — Group 4, by Alessandro G., Kéval G., Alexandru R., Rafael Z., and Adonis A.

This project studies the security of a Bluetooth Low Energy beacon and its **KSensor** data. It passively captures BLE advertising frames, decodes the beacon measurements, and exposes a live monitoring dashboard.

## Main features

- Passive BLE capture with no pairing or connection to the beacon.
- CRC validation and filtering of damaged or KSensor packets.
- Decoding of battery voltage, temperature, RSSI, and 3-axis accelerometer data.
- Detection of movement events and removal of inactive sensors.
- FastAPI REST API and web dashboard that update continuously.
- Automatic restart if the Ubertooth capture stops responding.

The gateway demonstrates that clear-text BLE advertisements reveal measurements and movement, even to a listener that never connects to the sensor.

## Hardware

| Hardware | Role |
| --- | --- |
| Blue Charm BC021 beacon (BLE 5.0) | Target KSensor sensor with battery, temperature, and 3-axis accelerometer |
| Ubertooth One + 2.4 GHz antenna | Passive BLE packet receiver |
| Ubuntu laptop | Runs packet capture, decoding, the API, and the dashboard |
| Smartphone with KBeaconPro | Configures beacon frame type, interval, and sensors |

The test beacon used MAC `dd:88:00:00:38:8b`, Bluetooth name `BCPro_221421`, and sensor ID `DD880000388B`.

## Software stack

- `ubertooth-btle` for BLE capture
- Wireshark for packet inspection
- Python 3 and FastAPI/Uvicorn
- `uv` for Python environment and dependency management
- HTML, CSS, and JavaScript for the dashboard

## Running the gateway

On Ubuntu, install the Ubertooth tools and configure USB access:

```bash
sudo apt update
sudo apt install ubertooth curl
echo 'ATTRS{idVendor}=="1d50", ATTRS{idProduct}=="6002", MODE="0666"' \
  | sudo tee /etc/udev/rules.d/40-ubertooth.rules
sudo udevadm control --reload-rules
```

From the project root:

```bash
uv sync
cd gateway
uv run python api.py
```

Open `http://127.0.0.1:8000` in a browser. Plug in the Ubertooth with its antenna and switch on the beacon; the dashboard will display live sensor data and capture status.
