import time
from threading import Thread
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from sniffer import SensorSniffer

app = FastAPI()
sniffer = SensorSniffer()
interface_dir = Path(__file__).resolve().parent.parent / "interface"
interface_file = interface_dir / "index.html"
app.mount("/interface", StaticFiles(directory=interface_dir), name="interface")


@app.on_event("startup")
def start_sniffing():
    # Keep packet sniffing from blocking the API server.
    Thread(target=sniffer.start_sniffing, daemon=True).start()


def find_sensor(sensor_id: str):
    for sensor in sniffer.sensor_list:
        if sensor.sensor_id.lower() == sensor_id.lower() or sensor.mac_address == sensor_id.lower():
            return sensor

    raise HTTPException(status_code=404, detail="Sensor not found")


@app.get("/")
def read_root():
    return FileResponse(interface_file)


@app.get("/sensors")
def get_sensors():
    # Les capteurs silencieux depuis plus de INACTIVE_TIMEOUT secondes (20 s) sont retirés
    sniffer.remove_inactive()
    return [sensor.sensor_id for sensor in sniffer.sensor_list]


@app.get("/stats")
def get_stats():
    # Nombre de paquets lus, rejetés (CRC faux) et gardés (trames KSensor décodées)
    return sniffer.stats


@app.get("/sensor/{sensor_id}")
def get_sensor(sensor_id: str):
    sensor = find_sensor(sensor_id)
    return {
        "sensor_id": sensor.sensor_id,      # ex. DD880000388B (comme sur l'étiquette)
        "name": sensor.name,                # ex. BCPro_221421 ou surnom
        "mac": sensor.mac_address,          # ex. dd:88:00:00:38:8b
        "type": sensor.sensor_type,         # ex. KSensor
        "last_seen_s": round(time.time() - sensor.last_seen, 1),
        "data": sensor.data,
    }


@app.get("/sensor/{sensor_id}/{parameter}")
def get_sensor_parameter(sensor_id: str, parameter: str):
    sensor = find_sensor(sensor_id)

    if parameter not in sensor.data:
        raise HTTPException(status_code=404, detail="Parameter not found")

    return {
        "sensor_id": sensor.sensor_id,
        "parameter": parameter,
        "value": sensor.data[parameter],
    }


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)