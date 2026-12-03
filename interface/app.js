// ===================================================================
// Super Sensor Monitoring Center — Erasmus 2026, Group 4
// Two views: Home (#/) and Dashboard (#/dashboard)
// ===================================================================
const $ = (id) => document.getElementById(id);

const sensorsElement = $("sensors");
const connectionElement = $("connection");
const connectionText = $("connection-text");
const sensorCount = $("sensor-count");
const updatedElement = $("updated");
const filterInput = $("mac-filter");
const clearButton = $("mac-clear");
const suggestions = $("mac-suggestions");
const countLabel = $("sensor-count-label");
const pauseButton = $("btn-pause");
const exportButton = $("btn-export");
const clearGraphsButton = $("btn-clear");
const logCount = $("log-count");
const toast = $("toast");

const historyLimit = 60;
const historyBySensor = new Map();
let lastSensors = [];
let paused = false;
let view = "home";

// Units shown next to each value
const UNITS = { temp: "°C", battery_V: "V", battery_mv: "mV", x: "mg", y: "mg", z: "mg", rssi: "dBm" };

// ---------------- Readings log (for CSV export) ----------------
const LOG_LIMIT = 20000;
const CSV_FIELDS = ["temp", "battery_V", "battery_mv", "x", "y", "z", "rssi"];
const readingsLog = [];
const lastLogged = new Map();   // sensor_id -> last timestamp logged

function logReading(sensor) {
  const data = sensor.data || {};
  const key = String(sensor.sensor_id);
  const stamp = data.timestamp || "";
  if (!stamp || lastLogged.get(key) === stamp) return;   // same reading as before
  lastLogged.set(key, stamp);
  readingsLog.push([stamp, sensor.sensor_id, sensor.name || "", sensor.mac || "", ...CSV_FIELDS.map((f) => data[f] ?? "")]);
  if (readingsLog.length > LOG_LIMIT) readingsLog.shift();
  logCount.textContent = String(readingsLog.length);
}

function exportCsv() {
  if (!readingsLog.length) {
    showToast("Nothing to export yet: no readings received");
    return;
  }
  const header = ["timestamp", "sensor_id", "name", "mac", ...CSV_FIELDS];
  const escape = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [header, ...readingsLog].map((row) => row.map(escape).join(",")).join("\n");
  const blob = new Blob([csv + "\n"], { type: "text/csv" });
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `ssmc_readings_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.csv`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast(`Exported ${readingsLog.length} readings → ${name}`);
}

// ---------------- Small helpers ----------------
let toastTimer = null;
function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function setConnection(isConnected, message) {
  connectionElement.classList.toggle("error", !isConnected);
  connectionElement.classList.toggle("paused", isConnected && paused && view === "dashboard");
  connectionText.textContent = message;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatDuration(seconds) {
  seconds = Math.max(0, Math.round(seconds));
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`;
}

// ---------------- Routing (Home / Dashboard) ----------------
function currentView() {
  if (location.hash.startsWith("#/dashboard")) return "dashboard";
  if (location.hash === "" && new URL(location.href).searchParams.get("mac")) return "dashboard";
  return "home";
}

function showView() {
  view = currentView();
  $("view-home").hidden = view !== "home";
  $("view-dashboard").hidden = view !== "dashboard";
  document.querySelectorAll(".nav-link[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  document.title = view === "home" ? "Super Sensor Monitoring Center" : "Dashboard · SSMC";
  window.scrollTo(0, 0);
  tick();
}
window.addEventListener("hashchange", showView);

// ---------------- MAC filter ----------------
function normalize(text) {
  return String(text || "").toLowerCase().replace(/[^0-9a-z_]/g, "");
}

function matchesFilter(sensor) {
  const query = normalize(filterInput.value);
  if (!query) return true;
  return [sensor.sensor_id, sensor.mac, sensor.name].some((field) => normalize(field).includes(query));
}

function updateSuggestions(sensors) {
  suggestions.replaceChildren();
  for (const sensor of sensors) {
    const option = document.createElement("option");
    option.value = sensor.mac || String(sensor.sensor_id);
    option.label = `${sensor.name || ""} (${sensor.sensor_id})`;
    suggestions.append(option);
  }
}

function applyFilter() {
  const url = new URL(window.location.href);
  if (filterInput.value.trim()) url.searchParams.set("mac", filterInput.value.trim());
  else url.searchParams.delete("mac");
  window.history.replaceState(null, "", url);
  clearButton.hidden = !filterInput.value;
  renderSensors(lastSensors);
}

filterInput.value = new URL(window.location.href).searchParams.get("mac") || "";
clearButton.hidden = !filterInput.value;
filterInput.addEventListener("input", applyFilter);
clearButton.addEventListener("click", () => {
  filterInput.value = "";
  applyFilter();
  filterInput.focus();
});

// ---------------- Graph history ----------------
function updateHistory(sensorId, data) {
  let sensorHistory = historyBySensor.get(String(sensorId));
  if (!sensorHistory) {
    sensorHistory = new Map();
    historyBySensor.set(String(sensorId), sensorHistory);
  }
  for (const [parameter, value] of Object.entries(data)) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const values = sensorHistory.get(parameter) || [];
    values.push(value);
    if (values.length > historyLimit) values.shift();
    sensorHistory.set(parameter, values);
  }
}

function drawGraph(canvas, values) {
  const bounds = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  context.scale(scale, scale);

  context.strokeStyle = "#2a3743";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, height - 1);
  context.lineTo(width, height - 1);
  context.stroke();

  if (values.length < 2) return;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const padding = 5;

  context.strokeStyle = "#68d6c3";
  context.lineWidth = 1.6;
  context.lineJoin = "round";
  context.lineCap = "round";
  context.beginPath();
  values.forEach((value, index) => {
    const x = padding + (index / (historyLimit - 1)) * (width - padding * 2);
    const y = height - padding - ((value - min) / range) * (height - padding * 2);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();
}

// RSSI quality: strong / medium / weak
function rssiClass(value) {
  if (typeof value !== "number") return "";
  return value >= -65 ? "good" : value >= -80 ? "medium" : "weak";
}

function formatValue(parameter, value) {
  if (parameter === "timestamp" && typeof value === "string") return value.replace("T", " ");
  const unit = UNITS[parameter];
  return unit ? `${value} ${unit}` : String(value);
}

// ---------------- Dashboard rendering ----------------
function renderSensors(allSensors) {
  sensorsElement.replaceChildren();
  const sensorData = allSensors.filter(matchesFilter);
  const filtered = Boolean(normalize(filterInput.value));
  sensorCount.textContent = filtered ? `${sensorData.length} / ${allSensors.length}` : String(sensorData.length);
  countLabel.textContent = filtered ? "sensors shown (filter active)" : "connected sensors";
  const graphs = [];

  if (!sensorData.length) {
    const empty = makeElement("div", "empty");
    if (filtered && allSensors.length) {
      empty.append(
        makeElement("strong", "", "No sensor matches this MAC address"),
        makeElement("span", "", `Detected: ${allSensors.map((s) => s.mac || s.sensor_id).join(", ")}`)
      );
    } else if (filtered) {
      empty.append(
        makeElement("strong", "", "Waiting for this sensor"),
        makeElement("span", "", "It will appear as soon as one of its packets is received.")
      );
    } else {
      empty.append(
        makeElement("strong", "", "No sensors connected"),
        makeElement("span", "", "Waiting for sensor data to arrive.")
      );
    }
    sensorsElement.append(empty);
    return;
  }

  for (const sensor of sensorData) {
    const card = makeElement("article", "sensor-card");
    const heading = makeElement("div", "sensor-heading");
    const title = makeElement("div", "sensor-title");
    title.append(
      makeElement("h2", "", sensor.name || `Sensor ${sensor.sensor_id}`),
      makeElement("p", "sensor-ident", `ID ${sensor.sensor_id} · ${sensor.mac || ""} · ${sensor.type || ""}`)
    );
    heading.append(title);

    const side = makeElement("div", "sensor-side");
    const recent = sensor.last_seen_s === undefined || sensor.last_seen_s < 5;
    const live = makeElement("span", recent ? "sensor-live" : "sensor-live stale");
    live.append(
      makeElement("span", "dot"),
      makeElement("span", "", recent ? "Connected" : `Last seen ${Math.round(sensor.last_seen_s)} s ago`)
    );
    const json = makeElement("a", "json-link", "JSON ↗");
    json.href = `/sensor/${encodeURIComponent(sensor.sensor_id)}`;
    json.target = "_blank";
    json.rel = "noopener";
    json.title = "Open the raw API response for this sensor";
    side.append(live, json);
    heading.append(side);
    card.append(heading);

    const metrics = makeElement("div", "metrics");
    const entries = Object.entries(sensor.data || {});

    if (!entries.length) {
      metrics.append(makeElement("div", "waiting", "Waiting for readings"));
    } else {
      const sensorHistory = historyBySensor.get(String(sensor.sensor_id)) || new Map();
      for (const [parameter, value] of entries) {
        const metric = makeElement("div", parameter === "timestamp" ? "metric wide" : "metric");
        const top = makeElement("div", "metric-top");
        const valueEl = makeElement("span", "metric-value", formatValue(parameter, value));
        if (parameter === "rssi") valueEl.classList.add("rssi", rssiClass(value));
        top.append(makeElement("span", "metric-name", parameter), valueEl);
        metric.append(top);
        if (parameter !== "timestamp") {
          const canvas = document.createElement("canvas");
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${parameter} history for sensor ${sensor.sensor_id}`);
          metric.append(canvas);
          graphs.push({ canvas, values: sensorHistory.get(parameter) || [] });
        }
        metrics.append(metric);
      }
    }

    card.append(metrics);
    sensorsElement.append(card);
  }

  for (const graph of graphs) drawGraph(graph.canvas, graph.values);
}

// ---------------- Data refresh ----------------
async function refreshSensors() {
  try {
    const response = await fetch("/sensors", { cache: "no-store" });
    if (!response.ok) throw new Error(`Sensors request failed (${response.status})`);
    const sensorIds = await response.json();
    if (!Array.isArray(sensorIds)) throw new Error("The sensors endpoint returned an invalid response");

    const results = await Promise.all(sensorIds.map(async (sensorId) => {
      const sensorResponse = await fetch(`/sensor/${encodeURIComponent(sensorId)}`, { cache: "no-store" });
      if (sensorResponse.status === 404) return null;   // removed in the meantime (inactive)
      if (!sensorResponse.ok) throw new Error(`Could not load sensor ${sensorId} (${sensorResponse.status})`);
      return sensorResponse.json();
    }));
    const sensorData = results.filter(Boolean);

    // Always keep logging for the CSV, even while the display is paused
    for (const sensor of sensorData) logReading(sensor);
    if (paused) {
      setConnection(true, "Paused");
      return;
    }
    for (const sensor of sensorData) updateHistory(sensor.sensor_id, sensor.data || {});
    lastSensors = sensorData;
    updateSuggestions(sensorData);
    renderSensors(sensorData);
    setConnection(true, "API connected");
    updatedElement.textContent = `Last updated ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    setConnection(false, "API unavailable");
    updatedElement.textContent = error.message;
  }
}

async function refreshHealth() {
  try {
    const response = await fetch("/health", { cache: "no-store" });
    if (!response.ok) throw new Error(`Health request failed (${response.status})`);
    const h = await response.json();
    const st = h.stats || {};
    $("st-api").textContent = "Online";
    $("st-api").className = "tile-value ok";
    $("st-capture").textContent = h.capture_running ? "Running" : "Stopped";
    $("st-capture").className = `tile-value ${h.capture_running ? "ok" : "bad"}`;
    $("st-last").textContent = h.last_data_s == null ? "—" : `${h.last_data_s.toFixed(1)} s ago`;
    $("st-last").className = `tile-value ${h.last_data_s != null && h.last_data_s < 5 ? "ok" : "warn"}`;
    $("st-sensors").textContent = String(h.sensors);
    $("st-total").textContent = (st.total ?? 0).toLocaleString("en");
    const pct = st.total ? ` (${Math.round((100 * st.crc_errors) / st.total)} %)` : "";
    $("st-crc").textContent = `${(st.crc_errors ?? 0).toLocaleString("en")}${pct}`;
    $("st-kept").textContent = (st.kept ?? 0).toLocaleString("en");
    $("st-uptime").textContent = `${formatDuration(h.uptime_s)} · ${h.restarts}`;
    setConnection(true, "API connected");
  } catch (error) {
    $("st-api").textContent = "Offline";
    $("st-api").className = "tile-value bad";
    setConnection(false, "API unavailable");
  }
}

// Also fetch sensors on the home page, so the CSV log keeps filling
function tick() {
  if (view === "home") refreshHealth();
  refreshSensors();
}

// ---------------- Buttons ----------------
pauseButton.addEventListener("click", () => {
  paused = !paused;
  pauseButton.textContent = paused ? "▶ Resume" : "❚❚ Pause";
  pauseButton.classList.toggle("active", paused);
  updatedElement.textContent = paused ? "Display paused (readings are still logged for the CSV export)" : updatedElement.textContent;
  setConnection(true, paused ? "Paused" : "API connected");
  if (!paused) refreshSensors();
});

exportButton.addEventListener("click", exportCsv);

clearGraphsButton.addEventListener("click", () => {
  historyBySensor.clear();
  renderSensors(lastSensors);
  showToast("Graph history cleared");
});

document.querySelectorAll('[data-action="restart"]').forEach((button) => {
  button.addEventListener("click", async () => {
    const buttons = document.querySelectorAll('[data-action="restart"]');
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const response = await fetch("/capture/restart", { method: "POST" });
      if (!response.ok) throw new Error(`Restart failed (${response.status})`);
      const result = await response.json();
      showToast(result.restarted ? "Capture restarting… sensors will be back in a few seconds" : "Capture is not running right now: check the Ubertooth (the gateway retries automatically)");
    } catch (error) {
      showToast(error.message, true);
    }
    setTimeout(() => buttons.forEach((b) => { b.disabled = false; }), 4000);
  });
});

showView();
window.setInterval(tick, 1000);
