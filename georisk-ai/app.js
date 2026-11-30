/* ==========================================================
   GEORISK AI — INTERACTIVE GIS DEMO
   CB Web & GIS

   Structure
   1. Configuration
   2. Helpers
   3. Map, base maps and overlays
   4. Legend
   5. Point analysis (API) and result panel
   6. Example sites + screening
   7. Controls (terrain, scenario, toggles)
========================================================== */

(function () {
"use strict";

/* ---------- 1. CONFIGURATION ---------- */

const API_BASE = "https://georisk-ai-api.onrender.com";

// Extent of the Lantmäteriet study area (WGS84, from linkoping_study_area.tif)
const STUDY_BOUNDS = L.latLngBounds(
    [58.40487152, 15.61499142],
    [58.41812297, 15.64000533]
);

// The depression raster covers a smaller area (terrain_depressions.tif)
const DEPRESSION_BOUNDS = L.latLngBounds(
    [58.40695687, 15.61499225],
    [58.41304889, 15.62498966]
);

const THRESHOLDS = { slope: 15, depression: 0.20 };

const SCENARIO_REFERENCE_M = 36.60; // DEM-based reference level, RH 2000

const SCENARIO_COLORS = {
    0: "#00cfff", 0.5: "#1688ff", 1: "#00b5a8", 1.5: "#e9c44a",
    2: "#ff982e", 2.5: "#f05b36", 3: "#e5364e"
};

const CATEGORY = {
    green:  { color: "#22c55e", label: "0 indikatorer" },
    yellow: { color: "#f59e0b", label: "1 indikator" },
    red:    { color: "#ef4444", label: "2–3 indikatorer" },
    gray:   { color: "#94a3b8", label: "Data saknas" }
};

const SITES = [
    { id: "norra",     name: "Linköping – Norra",     lat: 58.4165, lon: 15.6180 },
    { id: "centrum",   name: "Linköping – Centrum",   lat: 58.4100, lon: 15.6200 },
    { id: "stangan",   name: "Stångån – Centrala",    lat: 58.4100, lon: 15.6280 },
    { id: "ostra",     name: "Stångån – Östra",       lat: 58.4135, lon: 15.6350 },
    { id: "sodra",     name: "Linköping – Södra",     lat: 58.4080, lon: 15.6190 }
];


/* ---------- 2. HELPERS ---------- */

const $ = id => document.getElementById(id);

const isNum = v => v !== null && v !== undefined && Number.isFinite(Number(v));

// Swedish number format: 1,25
const fmt = (v, d = 2) => isNum(v) ? Number(v).toFixed(d).replace(".", ",") : "–";

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

const waterLevel = () => Number($("water-level").value);

async function fetchAnalysis(lat, lon, level) {
    const url = `${API_BASE}/elevation?lat=${lat}&lon=${lon}&water_level=${level}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);

    try {
        const response = await fetch(url, { signal: controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || `Serverfel (${response.status})`);
        return data;
    } catch (error) {
        if (error.name === "AbortError") throw new Error("Servern svarade inte i tid.");
        if (error instanceof TypeError) throw new Error("Kunde inte nå analysservern.");
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

// Turn an API response into the three screening indicators
function evaluate(data) {
    const scenario = data.stangan_scenario;

    const indicators = [
        {
            key: "slope",
            label: "Brant terräng",
            rule: `gräns ≥ ${THRESHOLDS.slope}°`,
            value: isNum(data.slope_degrees) ? `${fmt(data.slope_degrees, 1)}°` : "–",
            triggered: isNum(data.slope_degrees) ? Number(data.slope_degrees) >= THRESHOLDS.slope : null
        },
        {
            key: "depression",
            label: "Terrängsänka",
            rule: `gräns ≥ ${fmt(THRESHOLDS.depression)} m djup`,
            value: isNum(data.depression_depth_m) ? `${fmt(data.depression_depth_m)} m` : "–",
            triggered: isNum(data.depression_depth_m) ? Number(data.depression_depth_m) >= THRESHOLDS.depression : null
        },
        {
            key: "scenario",
            label: "Inom Stångån-scenariot",
            rule: `vid +${fmt(scenario?.water_level_increase_m ?? waterLevel(), 1)} m`,
            value: typeof scenario?.within_scenario === "boolean" ? (scenario.within_scenario ? "Inom" : "Utanför") : "–",
            triggered: typeof scenario?.within_scenario === "boolean" ? scenario.within_scenario : null
        }
    ];

    const available = indicators.filter(i => i.triggered !== null);
    const triggered = available.filter(i => i.triggered).length;
    const total = available.length;

    const category = total === 0 ? "gray" : triggered >= 2 ? "red" : triggered === 1 ? "yellow" : "green";

    return { indicators, triggered, total, category };
}

function terrainAdvice(slope) {
    if (!isNum(slope)) return "Lutningsdata saknas för punkten.";
    if (slope < 5) return "Flack terräng. Undersök lokal dagvattenavrinning och närliggande lågpunkter där vatten kan samlas.";
    if (slope < 15) return "Måttlig lutning. Undersök avrinningsriktning och eventuell risk för markerosion.";
    return "Brant terräng. En mer detaljerad bedömning av släntstabilitet och erosion kan vara lämplig.";
}

function depressionAdvice(depth) {
    if (!isNum(depth)) return "Punkten ligger utanför området där terrängsänkor har beräknats.";
    if (depth < 0.01) return "Ingen terrängsänka vid punkten.";
    if (depth < 0.20) return "En mindre terrängsänka. Kontrollera om ytvatten kan samlas här.";
    if (depth < 1.0) return "En tydlig terrängsänka. En mer detaljerad analys av avrinningen rekommenderas.";
    return "En större terrängsänka. Undersök avrinningsvägar, dagvattenhantering och behov av hydrologisk analys.";
}

function scenarioAdvice(scenario) {
    if (scenario?.within_scenario === true) return "Punkten ligger inom det illustrativa scenarioområdet. En faktisk bedömning kräver verifierade hydrologiska underlag.";
    if (scenario?.within_scenario === false) return "Punkten ligger utanför scenarioområdet vid vald nivå. Det utesluter inte översvämningsrisk.";
    return "Scenarioresultat saknas för punkten.";
}


/* ---------- 3. MAP ---------- */

const map = L.map("map", { zoomControl: true, minZoom: 12 });
map.fitBounds(STUDY_BOUNDS, { padding: [20, 20] });

const basemaps = {
    satellite: L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Bild © Esri", maxZoom: 19 }
    ),
    streets: L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        { attribution: "© OpenStreetMap", maxZoom: 19 }
    )
};
basemaps.satellite.addTo(map);

// Study area outline — tells the user where clicking works
L.rectangle(STUDY_BOUNDS, {
    color: "#a5ff65", weight: 1.5, dashArray: "6 6", fill: false, interactive: false
}).addTo(map);

const terrainLayers = {
    elevation: L.imageOverlay("images/linkoping_overlay.png", STUDY_BOUNDS,
        { opacity: 0.6, attribution: "Höjddata © Lantmäteriet" }),
    slope: L.imageOverlay("images/linkoping_slope_overlay.png", STUDY_BOUNDS,
        { opacity: 0.65, attribution: "Höjddata © Lantmäteriet" }),
    depressions: L.imageOverlay("images/linkoping_depressions_overlay.png", DEPRESSION_BOUNDS,
        { opacity: 0.85, attribution: "Höjddata © Lantmäteriet" })
};

const scenarioLayer = L.imageOverlay("images/stangan_scenario_1m.png", STUDY_BOUNDS,
    { opacity: 0.75, attribution: "Scenario: CB Web & GIS" });

const riverLayer = L.geoJSON(null, {
    style: { color: "#00e5ff", weight: 3, opacity: 0.9, dashArray: "8 6" },
    interactive: false
}).addTo(map);

const lowPointsLayer = L.geoJSON(null, {
    pointToLayer: (f, latlng) => L.circleMarker(latlng, {
        radius: 3, color: "#ffffff", weight: 1, fillColor: "#00bfff", fillOpacity: 0.9
    }),
    onEachFeature: (f, layer) => layer.bindTooltip(`Lågpunkt · ${fmt(f.properties.elevation_m)} m`)
});

const sitesLayer = L.layerGroup().addTo(map);

let terrainMode = "elevation";
let selectionMarker = null;
let lastResult = null;     // { data, evaluation, name }
let currentPoint = null;   // { lat, lon, name }
let analysisRequest = 0;

terrainLayers.elevation.addTo(map);

fetch("backend/stangan_river.geojson")
    .then(r => r.ok ? r.json() : Promise.reject(r.status))
    .then(data => riverLayer.addData(data))
    .catch(err => console.warn("Stångån centreline not loaded:", err));

let lowPointsLoaded = false;
function loadLowPoints() {
    if (lowPointsLoaded) return;
    lowPointsLoaded = true;
    fetch("low_points.geojson")
        .then(r => r.ok ? r.json() : Promise.reject(r.status))
        .then(data => lowPointsLayer.addData(data))
        .catch(err => console.warn("Low points not loaded:", err));
}


/* ---------- 4. LEGEND ---------- */

function renderLegend() {
    const parts = [];

    if (terrainMode === "elevation") {
        parts.push(`
            <div class="legend-block">
                <strong>Markhöjd (RH 2000)</strong>
                <div class="ramp ramp--elevation"></div>
                <div class="ramp-scale"><span>35 m</span><span>70 m</span></div>
            </div>`);
    } else if (terrainMode === "slope") {
        parts.push(`
            <div class="legend-block">
                <strong>Marklutning</strong>
                <div class="ramp ramp--slope"></div>
                <div class="ramp-scale"><span>0° flackt</span><span>30°+ brant</span></div>
            </div>`);
    } else if (terrainMode === "depressions") {
        parts.push(`
            <div class="legend-block">
                <strong>Terrängsänkor (djup)</strong>
                <div class="ramp ramp--depression"></div>
                <div class="ramp-scale"><span>0 m</span><span>4 m</span></div>
                <small>Beräknat endast i västra delen.</small>
            </div>`);
    }

    if (map.hasLayer(scenarioLayer)) {
        const level = waterLevel();
        parts.push(`
            <div class="legend-block">
                <div class="legend-row">
                    <i class="swatch" style="background:${SCENARIO_COLORS[level]}"></i>
                    <span>Stångån +${fmt(level, 1)} m
                    <small>(${fmt(SCENARIO_REFERENCE_M + level)} m RH 2000)</small></span>
                </div>
            </div>`);
    }

    if (map.hasLayer(sitesLayer)) {
        parts.push(`
            <div class="legend-block legend-block--grid">
                ${["green", "yellow", "red", "gray"].map(c => `
                    <div class="legend-row"><i class="dot" style="background:${CATEGORY[c].color}"></i>${CATEGORY[c].label}</div>
                `).join("")}
            </div>`);
    }

    if (map.hasLayer(lowPointsLayer)) {
        parts.push(`<div class="legend-block"><div class="legend-row"><i class="dot" style="background:#00bfff"></i>Lokal lågpunkt</div></div>`);
    }

    parts.push(`<div class="legend-block"><div class="legend-row"><i class="line"></i>Stångån (ungefärlig)</div></div>`);

    $("legend").innerHTML = parts.join("");
}


/* ---------- 5. POINT ANALYSIS ---------- */

const result = $("result");

function showLoading(name) {
    result.innerHTML = `
        <div class="loading">
            <span class="spinner" aria-hidden="true"></span>
            <div>
                <strong>Analyserar ${escapeHtml(name)}…</strong>
                <small id="slow-hint" hidden>Servern startar efter att ha varit inaktiv. Det kan ta upp till en minut första gången.</small>
            </div>
        </div>`;
    setTimeout(() => { const h = $("slow-hint"); if (h) h.hidden = false; }, 3500);
}

function showMessage(text, kind = "empty") {
    result.innerHTML = `<p class="${kind}">${escapeHtml(text)}</p>`;
}

function showResult(data, name) {
    const ev = evaluate(data);
    const distance = distanceToRiver(Number(data.latitude), Number(data.longitude));
    lastResult = { data, evaluation: ev, name, distance };

    const pill = t => t === null ? `<span class="pill pill--na">Data saknas</span>`
        : t ? `<span class="pill pill--yes">Ja</span>` : `<span class="pill pill--no">Nej</span>`;

    result.innerHTML = `
        <div class="result-place">
            <strong>${escapeHtml(name)}</strong>
            <small>${fmt(data.latitude, 5)} N, ${fmt(data.longitude, 5)} E</small>
        </div>

        <div class="score score--${ev.category}">
            <span class="score-num">${ev.triggered}<small>/${ev.total}</small></span>
            <span class="score-text">${ev.total
                ? `screeningindikatorer uppfyllda`
                : "Inga indikatorer kunde beräknas"}</span>
        </div>

        <ul class="indicators">
            ${ev.indicators.map(i => `
                <li>
                    <span class="ind-label">${i.label}<small>${i.rule}</small></span>
                    <span class="ind-value">${i.value}</span>
                    ${pill(i.triggered)}
                </li>`).join("")}
        </ul>

        <dl class="facts">
            <div><dt>Markhöjd</dt><dd>${fmt(data.elevation_m)} m <small>RH 2000</small></dd></div>
            <div><dt>Till Stångån</dt><dd>${distance !== null ? `${Math.round(distance)} m` : "–"}</dd></div>
        </dl>

        <details class="advice">
            <summary>Tolkning och rekommendationer</summary>
            <p><strong>Lutning.</strong> ${terrainAdvice(data.slope_degrees)}</p>
            <p><strong>Sänkor.</strong> ${depressionAdvice(data.depression_depth_m)}</p>
            <p><strong>Scenario.</strong> ${scenarioAdvice(data.stangan_scenario)}</p>
        </details>

        <button type="button" id="report-btn" class="primary-button">Skapa rapport</button>`;

    $("report-btn").addEventListener("click", createReport);
}

async function analyzePoint(lat, lon, name) {
    currentPoint = { lat, lon, name };
    const requestId = ++analysisRequest;

    if (selectionMarker) map.removeLayer(selectionMarker);
    selectionMarker = L.marker([lat, lon], { title: name }).addTo(map);

    document.querySelectorAll(".chip").forEach(c =>
        c.classList.toggle("is-active", c.dataset.name === name));

    if (!STUDY_BOUNDS.contains([lat, lon])) {
        showMessage("Punkten ligger utanför studieområdet (den streckade rektangeln). Välj en plats inom området.", "error");
        return;
    }

    showLoading(name);

    try {
        const data = await fetchAnalysis(lat, lon, waterLevel());
        if (requestId !== analysisRequest) return; // a newer click took over
        showResult(data, name);
    } catch (error) {
        if (requestId !== analysisRequest) return;
        console.error("GeoRisk AI analysis error:", error);
        showMessage(`Analysen misslyckades: ${error.message}`, "error");
    }
}

map.on("click", e => analyzePoint(e.latlng.lat, e.latlng.lng, "Vald punkt"));

// Shortest distance (m) from a point to the Stångån centreline
function distanceToRiver(lat, lon) {
    if (!isNum(lat) || !isNum(lon)) return null;
    const mPerDeg = Math.PI * 6371000 / 180;
    const cosLat = Math.cos(lat * Math.PI / 180);
    const project = p => ({ x: (p.lng - lon) * mPerDeg * cosLat, y: (p.lat - lat) * mPerDeg });
    let best = Infinity;

    const walk = pts => {
        if (!pts.length) return;
        if (Array.isArray(pts[0])) { pts.forEach(walk); return; }
        for (let i = 0; i < pts.length - 1; i++) {
            const a = project(pts[i]), b = project(pts[i + 1]);
            const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len)) : 0;
            best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
        }
    };

    riverLayer.eachLayer(layer => { if (layer instanceof L.Polyline) walk(layer.getLatLngs()); });
    return Number.isFinite(best) ? best : null;
}

function createReport() {
    if (!lastResult) return;
    const btn = $("report-btn");
    btn.disabled = true;
    btn.textContent = "Skapar rapport…";

    const overlays = [
        terrainMode !== "none" ? terrainLayers[terrainMode] : null,
        map.hasLayer(scenarioLayer) ? scenarioLayer : null
    ].filter(Boolean);

    window.GeoRiskReport.open({
        map, overlays, ...lastResult,
        terrainMode,
        scenarioVisible: map.hasLayer(scenarioLayer),
        scenarioColor: SCENARIO_COLORS[waterLevel()],
        advice: {
            terrain: terrainAdvice(lastResult.data.slope_degrees),
            depression: depressionAdvice(lastResult.data.depression_depth_m),
            scenario: scenarioAdvice(lastResult.data.stangan_scenario)
        },
        fmt
    }).finally(() => {
        btn.disabled = false;
        btn.textContent = "Skapa rapport";
    });
}


/* ---------- 6. EXAMPLE SITES + SCREENING ---------- */

const siteMarkers = {};
let screeningRequest = 0;

SITES.forEach(site => {
    const marker = L.circleMarker([site.lat, site.lon], {
        radius: 10, weight: 3, color: "#ffffff",
        fillColor: CATEGORY.gray.color, fillOpacity: 0.9
    }).bindTooltip(site.name);

    marker.on("click", e => {
        L.DomEvent.stopPropagation(e);
        analyzePoint(site.lat, site.lon, site.name);
    });

    siteMarkers[site.id] = marker;
    sitesLayer.addLayer(marker);

    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.name = site.name;
    chip.innerHTML = `<i class="dot" data-site="${site.id}"></i>${escapeHtml(site.name)}`;
    chip.addEventListener("click", () => {
        map.setView([site.lat, site.lon], 16);
        analyzePoint(site.lat, site.lon, site.name);
    });
    $("site-chips").appendChild(chip);
});

async function runScreening() {
    const requestId = ++screeningRequest;
    const countsEl = $("screening-counts");
    countsEl.hidden = false;
    countsEl.innerHTML = `<span class="muted">Screenar exempelplatser…</span>`;

    const level = waterLevel();
    const results = await Promise.all(SITES.map(site =>
        fetchAnalysis(site.lat, site.lon, level)
            .then(data => evaluate(data).category)
            .catch(() => "gray")
    ));

    if (requestId !== screeningRequest) return;

    const counts = { green: 0, yellow: 0, red: 0, gray: 0 };
    results.forEach((category, i) => {
        counts[category]++;
        const site = SITES[i];
        siteMarkers[site.id].setStyle({ fillColor: CATEGORY[category].color });
        siteMarkers[site.id].setTooltipContent(`${site.name} · ${CATEGORY[category].label}`);
        const dot = document.querySelector(`.dot[data-site="${site.id}"]`);
        if (dot) dot.style.background = CATEGORY[category].color;
    });

    countsEl.innerHTML = ["green", "yellow", "red", "gray"]
        .filter(c => counts[c] > 0)
        .map(c => `<span class="count"><i class="dot" style="background:${CATEGORY[c].color}"></i><strong>${counts[c]}</strong> ${CATEGORY[c].label.toLowerCase()}</span>`)
        .join("");
}


/* ---------- 7. CONTROLS ---------- */

// Base map
document.querySelectorAll("[data-basemap]").forEach(btn => {
    btn.addEventListener("click", () => {
        Object.entries(basemaps).forEach(([key, layer]) => {
            if (key === btn.dataset.basemap) layer.addTo(map).bringToBack();
            else map.removeLayer(layer);
        });
        document.querySelectorAll("[data-basemap]").forEach(b =>
            b.classList.toggle("is-active", b === btn));
    });
});

// Terrain layer: only one at a time
document.querySelectorAll("[data-terrain]").forEach(btn => {
    btn.addEventListener("click", () => {
        terrainMode = btn.dataset.terrain;
        Object.entries(terrainLayers).forEach(([key, layer]) => {
            if (key === terrainMode) layer.addTo(map);
            else map.removeLayer(layer);
        });
        if (terrainMode === "depressions") map.fitBounds(DEPRESSION_BOUNDS.pad(0.3));
        document.querySelectorAll("[data-terrain]").forEach(b => {
            b.classList.toggle("is-active", b === btn);
            b.setAttribute("aria-checked", b === btn);
        });
        renderLegend();
    });
});

// Scenario
const scenarioToggle = $("toggle-scenario");
const slider = $("water-level");

scenarioToggle.addEventListener("change", () => {
    if (scenarioToggle.checked) scenarioLayer.addTo(map);
    else map.removeLayer(scenarioLayer);
    $("scenario-controls").hidden = !scenarioToggle.checked;
    renderLegend();
});

slider.addEventListener("input", () => {
    const level = waterLevel();
    $("water-level-value").textContent = `+${fmt(level, 1)} m`;
    scenarioLayer.setUrl(`images/stangan_scenario_${String(level).replace(".", "_")}m.png`);
    renderLegend();
});

slider.addEventListener("change", () => {
    if (currentPoint) analyzePoint(currentPoint.lat, currentPoint.lon, currentPoint.name);
    if (map.hasLayer(sitesLayer)) runScreening();
});

// Example sites
$("toggle-sites").addEventListener("change", e => {
    if (e.target.checked) { sitesLayer.addTo(map); runScreening(); }
    else { map.removeLayer(sitesLayer); $("screening-counts").hidden = true; }
    renderLegend();
});

// Low points
$("toggle-lowpoints").addEventListener("change", e => {
    if (e.target.checked) { loadLowPoints(); lowPointsLayer.addTo(map); }
    else map.removeLayer(lowPointsLayer);
    renderLegend();
});

renderLegend();
runScreening();
setTimeout(() => map.invalidateSize(), 200);

})();
