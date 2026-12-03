# Code to define the data structure for the gateway
import time
from datetime import datetime


class SensorData:
    def __init__(self, mac_address: str, sensor_type: str, sensor_id: str, name: str = ""):
        self.mac_address = mac_address      # ex. "dd:88:00:00:38:8b"
        self.sensor_type = sensor_type      # ex. "KSensor"
        self.sensor_id = sensor_id          # ex. "DD880000388B" (comme sur l'étiquette de la balise)
        self.name = name                    # ex. "BCPro_221421" ou un surnom choisi
        self.last_seen = time.time()        # horodatage (en secondes) de la dernière donnée reçue
        self.data = {}

    def update_data(self, new_data: dict):
        for key in ("temp", "battery_V", "battery_mv", "x", "y", "z", "rssi"):
            if key in new_data:
                self.data[key] = new_data[key]
        # Horodatage de la dernière donnée reçue pour ce capteur
        self.last_seen = time.time()
        self.data["timestamp"] = datetime.now().isoformat(timespec="seconds")
