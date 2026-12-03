const sensorsElement = document.getElementById("sensors");
const connectionElement = document.getElementById("connection");
const connectionText = document.getElementById("connection-text");
const sensorCount = document.getElementById("sensor-count");
const updatedElement = document.getElementById("updated");
const filterInput = document.getElementById("mac-filter");
const clearButton = document.getElementById("mac-clear");
const suggestions = document.getElementById("mac-suggestions");
const countLabel = document.getElementById("sensor-count-label");
const historyBySensor = new Map();
let lastSensors = [];

// "dd:88:00:00:38:8b", "DD-88-00..." ou "DD880000388B" -> "dd880000388b"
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
  // Garder le filtre dans l'adresse de la page : ?mac=...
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
const historyLimit = 60;

function setConnection(isConnected, message) {
  connectionElement.classList.toggle("error", !isConnected);
  connectionText.textContent = message;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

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

  context.strokeStyle = "#30404c";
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
  context.lineWidth = 2;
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
    const recent = sensor.last_seen_s === undefined || sensor.last_seen_s < 5;
    const live = makeElement("span", recent ? "sensor-live" : "sensor-live stale");
    live.append(
      makeElement("span", "dot"),
      makeElement("span", "", recent ? "Connected" : `Last seen ${Math.round(sensor.last_seen_s)} s ago`)
    );
    heading.append(live);
    card.append(heading);

    const metrics = makeElement("div", "metrics");
    const entries = Object.entries(sensor.data || {});

    if (!entries.length) {
      metrics.append(makeElement("div", "waiting", "Waiting for readings"));
    } else {
      const sensorHistory = historyBySensor.get(String(sensor.sensor_id)) || new Map();
      for (const [parameter, value] of entries) {
        const metric = makeElement("div", "metric");
        const top = makeElement("div", "metric-top");
        top.append(
          makeElement("span", "metric-name", parameter),
          makeElement("span", "metric-value", String(value))
        );
        const canvas = document.createElement("canvas");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${parameter} history for sensor ${sensor.sensor_id}`);
        metric.append(top, canvas);
        metrics.append(metric);
        graphs.push({ canvas, values: sensorHistory.get(parameter) || [] });
      }
    }

    card.append(metrics);
    sensorsElement.append(card);
  }

  for (const graph of graphs) drawGraph(graph.canvas, graph.values);
}

async function refreshSensors() {
  try {
    const response = await fetch("/sensors", { cache: "no-store" });
    if (!response.ok) throw new Error(`Sensors request failed (${response.status})`);
    const sensorIds = await response.json();
    if (!Array.isArray(sensorIds)) throw new Error("The sensors endpoint returned an invalid response");

    const sensorData = await Promise.all(sensorIds.map(async (sensorId) => {
      const sensorResponse = await fetch(`/sensor/${encodeURIComponent(sensorId)}`, { cache: "no-store" });
      if (!sensorResponse.ok) throw new Error(`Could not load sensor ${sensorId} (${sensorResponse.status})`);
      const sensor = await sensorResponse.json();
      updateHistory(sensor.sensor_id, sensor.data || {});
      return sensor;
    }));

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

refreshSensors();
window.setInterval(refreshSensors, 1000);
