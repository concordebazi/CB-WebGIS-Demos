/* ==========================================================
   GEORISK AI — PRINTABLE GIS REPORT
   Opens a new window with an A4 report for the analysed point.
   Used by app.js: window.GeoRiskReport.open({...})
========================================================== */

(function () {
"use strict";

// Capture the Leaflet map (tiles + vectors) and draw image overlays on top,
// because leaflet-image does not include L.imageOverlay layers.
function captureMap(map, overlays) {
    return new Promise((resolve, reject) => {
        if (typeof leafletImage !== "function") {
            reject(new Error("Kartbiblioteket för skärmbilder kunde inte laddas."));
            return;
        }

        leafletImage(map, async (error, canvas) => {
            if (error || !canvas) { reject(error || new Error("Ingen kartbild")); return; }

            const ctx = canvas.getContext("2d");

            for (const layer of overlays) {
                const img = layer.getElement();
                if (!img) continue;
                if (!img.complete || img.naturalWidth === 0) {
                    await new Promise(r => {
                        img.addEventListener("load", r, { once: true });
                        img.addEventListener("error", r, { once: true });
                    });
                }
                const b = layer.getBounds();
                const nw = map.latLngToContainerPoint(b.getNorthWest());
                const se = map.latLngToContainerPoint(b.getSouthEast());
                ctx.save();
                ctx.globalAlpha = layer.options.opacity ?? 1;
                ctx.drawImage(img, nw.x, nw.y, se.x - nw.x, se.y - nw.y);
                ctx.restore();
            }

            try { resolve(canvas.toDataURL("image/png")); }
            catch (e) { reject(e); } // tainted canvas (tile server without CORS)
        });
    });
}

const TERRAIN_LABEL = {
    elevation: "Markhöjd (RH 2000)",
    slope: "Marklutning (0–30°)",
    depressions: "Terrängsänkor (0–4 m)",
    none: null
};

async function open(opts) {
    const { map, overlays, data, evaluation, name, distance, terrainMode, scenarioVisible, scenarioColor, advice, fmt } = opts;

    // Open the window synchronously-ish so popup blockers allow it
    const win = window.open("", "_blank");
    if (!win) {
        alert("Tillåt popup-fönster för att skapa rapporten.");
        return;
    }
    win.document.write("<p style='font-family:sans-serif;padding:40px'>Skapar rapport…</p>");

    let snapshot = null;
    try {
        snapshot = await captureMap(map, overlays);
    } catch (error) {
        console.warn("Map snapshot failed:", error);
    }

    const scenario = data.stangan_scenario;
    const level = scenario?.water_level_increase_m;
    const date = new Date().toLocaleDateString("sv-SE");
    const status = t => t === null ? "Data saknas" : t ? "Uppfylld" : "Ej uppfylld";

    const html = `<!DOCTYPE html>
<html lang="sv">
<head>
<meta charset="UTF-8">
<title>GeoRisk AI – GIS-rapport ${date}</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #17251e; line-height: 1.5;
         max-width: 820px; margin: 32px auto; padding: 0 20px; font-size: 14px; }
  header { background: #062016; color: #fff; border-radius: 12px; padding: 24px 28px; }
  .brand { font-weight: 800; font-size: 20px; } .brand span { color: #8dff6a; }
  header h1 { margin: 18px 0 4px; font-size: 28px; }
  header p { margin: 0; color: #c8e1d2; }
  h2 { font-size: 17px; color: #124c35; border-bottom: 2px solid #43b977; padding-bottom: 6px; margin: 28px 0 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #dce8df; }
  th { background: #e8f4ed; color: #124c35; }
  .score { display: flex; gap: 18px; align-items: center; background: #eef7f1;
           border: 1px solid #cce8d5; border-radius: 10px; padding: 16px 20px; }
  .score b { font-size: 30px; background: #0d5137; color: #fff; padding: 10px 16px; border-radius: 10px; }
  .map img { width: 100%; border: 1px solid #d7e5dd; border-radius: 8px; display: block; }
  .legend { display: flex; flex-wrap: wrap; gap: 18px; font-size: 12px; margin-top: 8px; color: #445a4d; }
  .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; vertical-align: -2px; margin-right: 6px; }
  .notice { background: #fff7e6; border-left: 4px solid #f59e0b; padding: 12px 16px; margin-top: 24px; font-size: 13px; }
  footer { display: flex; justify-content: space-between; border-top: 2px solid #176a45;
           margin-top: 28px; padding-top: 10px; font-size: 12px; color: #536a5c; }
  .print { background: #176a45; color: #fff; border: 0; padding: 10px 18px; border-radius: 6px;
           cursor: pointer; font-size: 14px; margin-bottom: 16px; }
  @media print {
    body { margin: 0; max-width: none; padding: 0; font-size: 11pt; }
    .print { display: none; }
    header, .score, th, .notice { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .map, table, .score, .notice { break-inside: avoid; }
  }
</style>
</head>
<body>
<button class="print" onclick="window.print()">Skriv ut / Spara som PDF</button>

<header>
  <div class="brand">GeoRisk <span>AI</span> · CB Web &amp; GIS</div>
  <h1>GIS-screeningrapport</h1>
  <p>${name} · ${fmt(data.latitude, 5)} N, ${fmt(data.longitude, 5)} E · ${date}</p>
</header>

<h2>1. Sammanfattning</h2>
<div class="score">
  <b>${evaluation.triggered}/${evaluation.total}</b>
  <div>screeningindikatorer uppfyllda vid vald punkt.<br>
  <small>Indikatorerna är en förenklad GIS-screening, inte en riskklassning.</small></div>
</div>

${snapshot ? `
<h2>2. Karta</h2>
<div class="map">
  <img src="${snapshot}" alt="Kartbild över analysområdet">
  <div class="legend">
    ${TERRAIN_LABEL[terrainMode] ? `<span>Terränglager: ${TERRAIN_LABEL[terrainMode]}</span>` : ""}
    ${scenarioVisible
        ? `<span><i class="sw" style="background:${scenarioColor}"></i>Stångån-scenario +${fmt(level, 1)} m</span>` : ""}
  </div>
</div>` : ""}

<h2>${snapshot ? 3 : 2}. Terrängdata</h2>
<table>
  <tr><th>Parameter</th><th>Värde</th><th>Källa</th></tr>
  <tr><td>Markhöjd</td><td><b>${fmt(data.elevation_m)} m</b> (RH 2000)</td><td>Lantmäteriets höjdmodell</td></tr>
  <tr><td>Marklutning</td><td><b>${fmt(data.slope_degrees)}°</b></td><td>Beräknad från höjdmodellen</td></tr>
  <tr><td>Terrängsänka</td><td><b>${data.depression_depth_m != null ? fmt(data.depression_depth_m) + " m" : "Ej beräknad"}</b></td><td>Indikativ terränganalys</td></tr>
  <tr><td>Avstånd till Stångån</td><td><b>${distance != null ? Math.round(distance) + " m" : "–"}</b></td><td>Ungefärlig mittlinje</td></tr>
</table>

<h2>${snapshot ? 4 : 3}. Screeningindikatorer</h2>
<table>
  <tr><th>Indikator</th><th>Regel</th><th>Värde</th><th>Resultat</th></tr>
  ${evaluation.indicators.map(i =>
      `<tr><td>${i.label}</td><td>${i.rule}</td><td>${i.value}</td><td><b>${status(i.triggered)}</b></td></tr>`
  ).join("")}
</table>

<h2>${snapshot ? 5 : 4}. Tolkning</h2>
<p><b>Lutning.</b> ${advice.terrain}</p>
<p><b>Terrängsänkor.</b> ${advice.depression}</p>
<p><b>Stångån-scenario.</b> ${advice.scenario}</p>

<div class="notice">
  <b>Viktigt:</b> Detta är en demonstrationsrapport. Stångån-scenariot bygger på
  DEM-baserad terränganslutning från en illustrativ referensnivå
  (${fmt(scenario?.scenario_elevation_m)} m RH 2000), inte på uppmätta vattennivåer
  eller hydraulisk modellering. Rapporten är inte en officiell riskbedömning och får
  inte användas som ensamt beslutsunderlag.
</div>

<p style="font-size:12px;color:#536a5c;margin-top:18px">
  Höjddata: Markhöjdmodell Nedladdning © Lantmäteriet, CC BY 4.0. Bearbetad av CB Web &amp; GIS.
</p>

<footer><span><b>GeoRisk AI</b> · Demonstration</span><span>CB Web &amp; GIS · cbwebgis.se</span></footer>
</body>
</html>`;

    win.document.open();
    win.document.write(html);
    win.document.close();
}

window.GeoRiskReport = { open };

})();
