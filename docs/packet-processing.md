# Packet processing and filtering

This describes the live path in `gateway/sniffer.py`. It is not the same as
the optional workflow in the existing report that writes `.pcap` files for
Wireshark.

## Capture and parse

The sniffer launches:

```text
stdbuf -oL ubertooth-btle -n
```

`-n` requests advertising packets from `ubertooth-btle`; `stdbuf -oL` makes
the program's text output line-buffered so the gateway can process packets as
they arrive. The gateway groups output lines for each packet and extracts the
RSSI, packet type, advertiser address (`AdvA`), raw packet bytes, and
advertising or scan-response data.

## Acceptance stages

Packets pass through these stages, in order:

1. **Output parsing:** a packet must have parsed packet metadata, an address,
   and `AdvData` or `ScanRspData` for it to reach the main handler.
2. **CRC:** with `CHECK_CRC = True`, the sniffer checks the BLE advertising
   CRC-24 using polynomial `0x00065B` and initial value `0x555555`. A missing
   raw packet or invalid CRC is rejected.
3. **Packet type:** only `ADV_IND`, `ADV_NONCONN_IND`, `ADV_SCAN_IND`, and
   `SCAN_RSP` are accepted. `SCAN_REQ` and other packet types are ignored.
4. **Optional MAC allowlist:** `ALLOWED_MACS` is empty by default, which means
   no address allowlist is applied. If configured, only listed MAC addresses
   are considered.
5. **KSensor frame signature and layout:** the advertising data must contain
   `16 aa fe 21` (Service Data type `0x16`, UUID `0xFEAA` in advertising byte
   order, and frame type `0x21`). At least 12 payload bytes must follow.
6. **Sensor mask:** the first two payload bytes must be `0x000B`, the code's
   supported combination of battery, temperature, and three-axis
   accelerometer data. Other masks/layouts are not decoded.
7. **Near-duplicate address check:** for a not-yet-known MAC, the sniffer
   rejects the packet if its address is within `NEAR_DUPLICATE_BITS` bits of a
   known sensor address. The default is one bit. Set it to `0` to disable this
   check. The check is an error-noise heuristic, not a way to identify a real
   sensor.
8. **Store readings:** accepted readings update or create a `KSensor` entry in
   the in-memory sensor list.

Before attempting KSensor decoding, the code also looks for Bluetooth local
name fields (AD types `0x08` and `0x09`) and remembers a decoded name for
display. A name alone does not create a sensor entry.

## Meaning of the counters

`GET /stats` returns the sniffer's in-process counters:

- `total`: parsed advertising/scan-response data blocks that reached the
  CRC-checking step. It is not a count of every radio frame.
- `crc_errors`: those blocks rejected because the raw packet was missing or
  its CRC did not validate.
- `near_duplicates`: decoded KSensor packets rejected by the near-duplicate
  address heuristic.
- `kept`: decoded packets that passed the near-duplicate check and were
  accepted for sensor updates.

The counters are cumulative for the lifetime of the process. Rejections at
other stages (for example unsupported packet types or non-KSensor data) do
not have individual counters.

## Sensor expiry

`INACTIVE_TIMEOUT` defaults to 20 seconds. A cleanup thread checks once per
second and removes a sensor if it has received no accepted KSensor reading
within that period. `GET /sensors` also invokes cleanup before returning the
current list. Thus the dashboard displays currently active sensors, not a
permanent inventory.

## Capture limits

The gateway relies on the output format produced by the installed
`ubertooth-btle` version and on the Ubertooth radio receiver. Radio conditions,
advertising-channel coverage, beacon configuration, and the receiver's
hardware/firmware can affect which packets are observed. A missing packet is
not evidence that the beacon stopped transmitting.
