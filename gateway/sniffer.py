import struct
import subprocess
import re
import time
import threading

from data_strcut import SensorData

# ===========================================================================
# CONFIGURATION (à adapter)
# ===========================================================================

# 1) Liste blanche : n'afficher QUE ces balises (adresses MAC).
#    Laisser vide  set()  pour afficher toutes les balises KBeacon captées.
ALLOWED_MACS = set()      # vide = données de TOUS les capteurs KBeacon

# 2) Surnoms facultatifs, pour qu'un utilisateur reconnaisse facilement chaque balise.
#    Sans surnom, on affiche le nom Bluetooth de la balise (ex. BCPro_221421),
#    qui est aussi imprimé sur son étiquette.
ALIASES = {
    # "dd:88:00:00:38:8b": "Balise du TP (BCPro_221421)",
}

# ===========================================================================
# Source des paquets : l'Ubertooth One (Bluetooth Low Energy).
# Une carte Wi-Fi ne reçoit pas le Bluetooth : on lit donc la sortie de ubertooth-btle.
#   stdbuf -oL : sortie ligne par ligne     -n : paquets d'advertising uniquement
# ===========================================================================
UBERTOOTH_CMD = ["stdbuf", "-oL", "ubertooth-btle", "-n"]

# Seuls les paquets ÉMIS par une balise sont gardés (les SCAN_REQ viennent d'autres appareils).
EMITTED_TYPES = {"ADV_IND", "ADV_NONCONN_IND", "ADV_SCAN_IND", "SCAN_RSP"}

# Trame KSensor des balises KKM (KBeacon) : Service Data (0x16), UUID 0xFEAA, Frame Type 0x21.
# Les téléphones, montres, iBeacon, etc. n'envoient jamais cette trame : ils sont ignorés.
KSENSOR_HEADER = bytes.fromhex("16 aa fe 21")

# 3) Un capteur qui n'envoie plus aucun paquet pendant ce délai (en secondes)
#    est retiré de la liste, donc du tableau de bord.
INACTIVE_TIMEOUT = 20

# 4) Protection supplémentaire contre les « fausses copies » : une adresse qui ne diffère
#    que de 1 bit d'un capteur déjà connu est considérée comme un paquet abîmé et ignorée
#    (ex. 9d:88:00:00:38:8b au lieu de dd:88:00:00:38:8b). 0 = désactivé.
NEAR_DUPLICATE_BITS = 1

# Vérification du CRC : les paquets abîmés pendant la transmission radio sont rejetés.
# Sans cette vérification, un seul bit faux dans l'adresse crée un « faux capteur »
# (ex. dd:88:80:00:38:8b au lieu de dd:88:00:00:38:8b).
CHECK_CRC = True

# 5) Surveillance de la capture : si ubertooth-btle s'arrête, ou n'écrit plus rien pendant
#    STALL_TIMEOUT secondes (Ubertooth figé), il est relancé automatiquement.
STALL_TIMEOUT = 15

RE_SYSTIME = re.compile(r"systime=\d+.*rssi=(-?\d+)")
RE_RAW = re.compile(r"^([0-9a-fA-F]{2}(?: [0-9a-fA-F]{2})+)\s*$")
RE_TYPE = re.compile(r"^\s*Type:\s+(\S+)")
RE_ADVA = re.compile(r"^\s*AdvA:\s+([0-9a-fA-F:]{17})")
RE_DATA = re.compile(r"^\s*(?:AdvData|ScanRspData):\s+([0-9a-fA-F ]+)")


def ble_crc_ok(raw: bytes) -> bool:
    """raw = en-tête + données + CRC (3 octets), tel qu'affiché par ubertooth-btle.
    CRC 24 bits du BLE : polynôme 0x00065B, valeur initiale 0x555555 (canaux d'advertising)."""
    if len(raw) < 5:
        return False
    pdu, received = raw[:-3], raw[-3:]
    crc = 0x555555
    for byte in pdu:
        for i in range(8):
            feedback = ((crc >> 23) & 1) ^ ((byte >> i) & 1)
            crc = (crc << 1) & 0xFFFFFF
            if feedback:
                crc ^= 0x00065B
    # Les bits du CRC sont transmis dans l'ordre inverse
    expected = bytes(int(f"{(crc >> s) & 0xFF:08b}"[::-1], 2) for s in (16, 8, 0))
    return expected == received


def mac_bit_distance(mac_a: str, mac_b: str) -> int:
    """Nombre de bits différents entre deux adresses MAC."""
    a = int(mac_a.replace(":", ""), 16)
    b = int(mac_b.replace(":", ""), 16)
    return bin(a ^ b).count("1")


def mac_to_id(mac: str) -> str:
    """'dd:88:00:00:38:8b' -> 'DD880000388B' (format imprimé sur l'étiquette de la balise)."""
    return mac.replace(":", "").upper()


def local_name(adv_bytes: bytes):
    """Cherche le nom Bluetooth (AD type 0x09 complet ou 0x08 abrégé) dans les données du paquet."""
    i = 0
    while i < len(adv_bytes):
        length = adv_bytes[i]
        if length == 0 or i + 1 + length > len(adv_bytes):
            break
        ad_type = adv_bytes[i + 1]
        value = adv_bytes[i + 2:i + 1 + length]
        if ad_type in (0x08, 0x09):
            try:
                return value.decode("utf-8").strip("\x00 ")
            except UnicodeDecodeError:
                return None
        i += 1 + length
    return None


class SensorSniffer:
    def __init__(self):
        self.sensor_list = []
        self.names = {}          # mac -> nom Bluetooth lu dans les paquets (ex. BCPro_221421)
        self.process = None
        self.running = False
        self.started_at = time.time()
        self.last_line = 0.0          # heure de la dernière ligne lue depuis ubertooth-btle
        self.restarts = 0
        self.stop_reason = None       # pourquoi on a arrêté ubertooth-btle nous-mêmes
        self.stats = {"total": 0, "crc_errors": 0, "near_duplicates": 0, "kept": 0}

    # ------------------------------------------------------------------
    # Gestion des capteurs
    # ------------------------------------------------------------------
    def display_name(self, mac: str) -> str:
        return ALIASES.get(mac) or self.names.get(mac) or f"KBeacon {mac_to_id(mac)}"

    def find_sensor(self, mac_address: str, sensor_type: str):
        for sensor in self.sensor_list:
            if sensor.mac_address == mac_address and sensor.sensor_type == sensor_type:
                return sensor
        return None

    def add_sensor(self, mac_address: str, sensor_type: str):
        if self.find_sensor(mac_address, sensor_type):
            return
        sensor = SensorData(mac_address, sensor_type, mac_to_id(mac_address), self.display_name(mac_address))
        self.sensor_list.append(sensor)

    def update_sensor_data(self, mac_address: str, sensor_type: str, new_data: dict):
        sensor = self.find_sensor(mac_address, sensor_type)
        if sensor is None:
            self.add_sensor(mac_address, sensor_type)
            sensor = self.find_sensor(mac_address, sensor_type)
        sensor.name = self.display_name(mac_address)
        sensor.update_data(new_data)

    def remove_inactive(self, timeout: float = INACTIVE_TIMEOUT):
        """Retire les capteurs qui n'ont envoyé aucun paquet depuis plus de `timeout` secondes."""
        now = time.time()
        inactive = [s for s in self.sensor_list if now - s.last_seen > timeout]
        for sensor in inactive:
            print(f"Capteur retiré (inactif depuis plus de {timeout} s) : {sensor.name} [{sensor.mac_address}]")
            self.sensor_list.remove(sensor)
        return len(inactive)

    def delete_sensor(self, mac_address: str, sensor_type: str):
        sensor = self.find_sensor(mac_address, sensor_type)
        if sensor:
            self.sensor_list.remove(sensor)

    def get_sensor_data(self, mac_address: str, sensor_type: str):
        sensor = self.find_sensor(mac_address, sensor_type)
        return sensor.data if sensor else None

    def get_sensor_data_by_id(self, sensor_id: str):
        for sensor in self.sensor_list:
            if sensor.sensor_id == sensor_id:
                return sensor.data
        return None

    # ------------------------------------------------------------------
    # Décodage de la trame KSensor
    # ------------------------------------------------------------------
    def decode_ksensor(self, mac: str, raw: bytes):
        try:
            index = raw.find(KSENSOR_HEADER)
            if index == -1:
                return None                      # pas une trame KBeacon KSensor
            payload = raw[index + 4:]
            if len(payload) < 12:
                return None
            sensor_mask, battery_mv = struct.unpack('>HH', payload[0:4])
            if sensor_mask != 0x000B:            # batterie + température + accéléromètre
                return None
            temperature = payload[4] + payload[5] / 256
            if payload[4] >= 128:
                temperature -= 256
            x, y, z = struct.unpack('>hhh', payload[6:12])
            return {
                'MAC': mac,
                'Battery_mV': battery_mv,
                'Battery_V': round(battery_mv / 1000, 3),
                'Temperature_C': round(temperature, 2),
                'X_mg': x, 'Y_mg': y, 'Z_mg': z,
            }
        except Exception as e:
            print("Decoding error:", e)
            return None

    def handle_packet(self, pkt_type, mac, rssi, adv_bytes):
        """Appelée pour chaque paquet d'advertising lu dans la sortie de l'Ubertooth."""
        if pkt_type not in EMITTED_TYPES:
            return
        mac = mac.lower()
        if ALLOWED_MACS and mac not in {m.lower() for m in ALLOWED_MACS}:
            return

        # Nom Bluetooth (souvent dans les SCAN_RSP) : on le retient pour l'affichage
        name = local_name(adv_bytes)
        if name:
            self.names[mac] = name
            sensor = self.find_sensor(mac, 'KSensor')
            if sensor:
                sensor.name = self.display_name(mac)

        decoded_data = self.decode_ksensor(mac, adv_bytes)
        if not decoded_data:
            return

        # Nouvelle adresse presque identique (1 bit) à un capteur connu : copie abîmée, ignorée
        if NEAR_DUPLICATE_BITS and not self.find_sensor(mac, 'KSensor'):
            known = [s.mac_address for s in self.sensor_list] + [m.lower() for m in ALLOWED_MACS]
            if any(0 < mac_bit_distance(mac, k) <= NEAR_DUPLICATE_BITS for k in known):
                self.stats["near_duplicates"] += 1
                return
        self.stats["kept"] += 1
        print(f"Decoded Packet [{self.display_name(mac)}]:", decoded_data, "RSSI:", rssi)
        self.update_sensor_data(mac, 'KSensor', {
            'temp': decoded_data['Temperature_C'],
            'battery_V': decoded_data['Battery_V'],
            'battery_mv': decoded_data['Battery_mV'],
            'x': decoded_data['X_mg'],
            'y': decoded_data['Y_mg'],
            'z': decoded_data['Z_mg'],
            'rssi': rssi,
        })

    # ------------------------------------------------------------------
    # Capture
    # ------------------------------------------------------------------
    def cleanup_loop(self, period: float = 1.0):
        """Toutes les secondes : retire les capteurs inactifs depuis plus de INACTIVE_TIMEOUT
        secondes, et relance ubertooth-btle s'il ne produit plus rien (Ubertooth figé)."""
        while self.running:
            self.remove_inactive()
            p = self.process
            if p and p.poll() is None and self.last_line and time.time() - self.last_line > STALL_TIMEOUT:
                print(f"Aucune donnée de l'Ubertooth depuis {STALL_TIMEOUT} s : relance de la capture...")
                self.last_line = time.time()
                self.stop_reason = "Ubertooth figé"
                p.terminate()
            time.sleep(period)

    def capture_running(self) -> bool:
        return bool(self.process and self.process.poll() is None)

    def restart_capture(self):
        """Arrête ubertooth-btle ; la boucle de start_sniffing le relance aussitôt."""
        if self.capture_running():
            print("Relance de la capture demandée depuis le site...")
            self.stop_reason = "relance demandée depuis le site"
            self.process.terminate()
            return True
        return False

    def read_output(self):
        """Lit la sortie de ubertooth-btle ligne par ligne et décode les paquets."""
        rssi, pkt_type, mac, raw = None, None, None, None
        for line in self.process.stdout:
            self.last_line = time.time()
            m = RE_SYSTIME.search(line)
            if m:                                   # début d'un nouveau paquet
                rssi, pkt_type, mac, raw = int(m.group(1)), None, None, None
                continue
            m = RE_RAW.match(line)
            if m and raw is None and pkt_type is None:   # ligne brute : en-tête + données + CRC
                raw = bytes.fromhex(m.group(1).replace(" ", ""))
                continue
            m = RE_TYPE.match(line)
            if m and pkt_type is None:
                pkt_type = m.group(1)
                continue
            m = RE_ADVA.match(line)
            if m and mac is None:
                mac = m.group(1)
                continue
            m = RE_DATA.match(line)
            if m and mac:
                try:
                    adv_bytes = bytes.fromhex(m.group(1).strip())
                except ValueError:
                    continue
                self.stats["total"] += 1
                if CHECK_CRC and (raw is None or not ble_crc_ok(raw)):
                    self.stats["crc_errors"] += 1     # paquet abîmé : ignoré
                    continue
                self.handle_packet(pkt_type, mac, rssi, adv_bytes)

    def start_sniffing(self):
        print("Starting packet sniffing with the Ubertooth...")
        self.running = True
        threading.Thread(target=self.cleanup_loop, daemon=True).start()
        if ALLOWED_MACS:
            print("Balises autorisées :", ", ".join(sorted(ALLOWED_MACS)))

        first = True
        while self.running:
            if not first:
                self.restarts += 1
                time.sleep(2)                       # laisser l'Ubertooth se libérer
                if not self.running:
                    break
                print(f"Ubertooth relancé (relance n° {self.restarts})")
            first = False
            try:
                self.process = subprocess.Popen(
                    UBERTOOTH_CMD, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    text=True, bufsize=1,
                )
            except FileNotFoundError:
                print("ERREUR : ubertooth-btle introuvable. Installer : sudo apt install ubertooth")
                self.running = False
                return
            self.last_line = time.time()
            self.read_output()
            code = self.process.wait()
            if self.running and self.stop_reason:
                print(f"Capture arrêtée ({self.stop_reason}), relance...")
            elif self.running:
                print(f"ubertooth-btle s'est arrêté (code {code}). L'Ubertooth est-il branché et libre ?")
            self.stop_reason = None

    def stop_sniffing(self):
        print("Stopping packet sniffing...")
        self.running = False
        if self.process and self.process.poll() is None:
            self.process.terminate()
