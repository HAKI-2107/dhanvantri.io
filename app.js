const map = L.map("map").setView([17.385, 78.4867], 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

let allPlaces = [];
let userPos = [17.385, 78.4867];
const markersLayer = L.layerGroup().addTo(map);
let routeLayer = null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function googleMapsLink(p) {
  const dest = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : `${p.name}, ${p.address || "Hyderabad"}`;
  const pid = p.google_place_id ? `&destination_place_id=${encodeURIComponent(p.google_place_id)}` : "";
  return `https://google.com{encodeURIComponent(dest)}${pid}`;
}

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`panel-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "explorer") setTimeout(() => map.invalidateSize(), 60);
  });
});

async function loadPlaces() {
  try {
    const res = await fetch("data/places.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allPlaces = Array.isArray(data.places) ? data.places : [];
    const govtCount = allPlaces.filter((p) => p.source_kind === "telangana_govt").length;
    const osmCount = allPlaces.length - govtCount;
    const wcCount = allPlaces.filter((p) => ["yes", "designated"].includes(p.wheelchair)).length;

    document.getElementById("kpiTotal").textContent = allPlaces.length;
    document.getElementById("kpiGovt").textContent = govtCount;
    document.getElementById("kpiOsm").textContent = osmCount;
    document.getElementById("kpiWc").textContent = wcCount;
    document.getElementById("snapshotMeta").innerHTML =
      `Snapshot fetched <code>${esc(data.fetched_at || "unknown")}</code> · ${allPlaces.length} verified records. Medicine stock and blood-unit counts show <em>Not reported</em> until supplied by a facility.`;
  } catch (err) {
    document.getElementById("snapshotMeta").textContent =
      `Could not load data/places.json (${err.message}). Run scripts/fetch_hyderabad_data.py before deploying.`;
  }
  renderPlaces();
}

function renderPlaces() {
  const cat = document.getElementById("categoryFilter").value;
  const src = document.getElementById("sourceFilter").value;
  const wcOnly = document.getElementById("wheelchairOnly").checked;
  const q = document.getElementById("searchBox").value.trim().toLowerCase();

  const filtered = allPlaces.filter((p) => {
    const isGovt = p.source_kind === "telangana_govt";
    if (cat !== "all" && p.category !== cat) return false;
    if (src === "telangana_govt" && !isGovt) return false;
    if (src === "osm" && isGovt) return false;
    if (wcOnly && !["yes", "designated"].includes(p.wheelchair)) return false;
    if (q && !`${p.name} ${p.address || ""} ${p.registration_no || ""}`.toLowerCase().includes(q)) return false;
    return true;
  });

  markersLayer.clearLayers();
  filtered.filter((p) => p.lat != null && p.lng != null).slice(0, 150).forEach((p) => {
    L.marker([p.lat, p.lng]).addTo(markersLayer).bindPopup(`<strong>${esc(p.name)}</strong><br>${esc(p.category)}`);
  });

  document.getElementById("placesList").innerHTML = filtered.slice(0, 30).map((p) => {
    const isGovt = p.source_kind === "telangana_govt";
    return `
      <article class="place-card">
        <div class="badges">
          <span class="badge ${isGovt ? "govt" : "osm"}">${isGovt ? "Telangana Govt" : "OpenStreetMap"}</span>
          <span class="badge">${esc(p.category)}</span>
        </div>
        <h3>${esc(p.name)}</h3>
        <div>${esc(p.address || "Address not listed in source")}</div>
        ${p.registration_no ? `<div>Reg. No: <code>${esc(p.registration_no)}</code></div>` : ""}
        <div>Wheelchair: <code>${esc(p.wheelchair || "Not reported")}</code> · Ramp: <code>${esc(p.ramp || "Not reported")}</code></div>
        <div>Stock / Blood units: <em>Not reported</em></div>
        <div class="actions">
          ${p.lat != null && p.lng != null ? `<button class="route-btn" type="button" data-lat="${p.lat}" data-lng="${p.lng}" data-name="${esc(p.name)}">Shortest Route</button>` : ""}
          <a href="${googleMapsLink(p)}" target="_blank" rel="noopener">Google Maps</a>
          ${p.verify_licence_url ? `<a href="${esc(p.verify_licence_url)}" target="_blank" rel="noopener">Verify Licence</a>` : ""}
          ${p.source_url ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">Source</a>` : ""}
          ${p.phone ? `<a href="tel:${esc(p.phone)}">Call</a>` : ""}
        </div>
      </article>
    `;
  }).join("") || `<p class="muted">No matching records in the current snapshot.</p>`;
}

document.getElementById("placesList").addEventListener("click", async (ev) => {
  const btn = ev.target.closest(".route-btn");
  if (!btn) return;
  const lat = Number(btn.dataset.lat);
  const lng = Number(btn.dataset.lng);
  const name = btn.dataset.name;
  const info = document.getElementById("routeInfo");
  info.textContent = `Calculating shortest road route to ${name}...`;
  try {
    const url = `https://project-osrm.org{userPos[1]},${userPos[0]};${lng},${lat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    const data = await res.json();
    const route = data.routes && data.routes[0];
    if (!route) throw new Error("No route returned");
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer = L.geoJSON(route.geometry, { style: { color: "#0f766e", weight: 5 } }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
    info.innerHTML = `Shortest driving path to <strong>${esc(name)}</strong>: ${(route.distance / 1000).toFixed(2)} km (~${Math.round(route.duration / 60)} min).`;
  } catch {
    info.textContent = "OSRM routing is temporarily unavailable; use the Google Maps link on the card.";
  }
});

document.getElementById("locateBtn").addEventListener("click", () => {
  navigator.geolocation?.getCurrentPosition((pos) => {
    userPos = [pos.coords.latitude, pos.coords.longitude];
    map.setView(userPos, 14);
  });
});
["categoryFilter", "sourceFilter", "wheelchairOnly", "searchBox"].forEach((id) =>
  document.getElementById(id).addEventListener("input", renderPlaces)
);

document.getElementById("evalBtn").addEventListener("click", () => {
  const score = Number(document.getElementById("severityScore").value || 0);
  const temp = parseFloat(document.getElementById("tempF").value);
  const flags = [...document.querySelectorAll(".redflag:checked")].map((el) => el.value);
  const pills = document.getElementById("currentPills").value.trim() || "None listed";
  const out = document.getElementById("triageOut");

  if (flags.length > 0 || score >= 8 || (!Number.isNaN(temp) && temp >= 103)) {
    out.className = "callout urgent";
    out.innerHTML =
      `<strong>Emergency escalation:</strong> Call <strong>112</strong> or <strong>108</strong> or reach the nearest hospital emergency unit immediately.<br>` +
      `Triggered by: ${esc(flags.join(", ") || `Severity ${score}/10${temp >= 103 ? `, ${temp}°F` : ""}`)}.<br>` +
      `<strong>First-aid precautions:</strong> Rest safely, keep the airway clear, apply firm direct pressure with clean cloth for active bleeding, avoid extra unprescribed doses, and carry your pill list (${esc(pills)}).`;
  } else if (score >= 5 || (!Number.isNaN(temp) && temp >= 100.4)) {
    out.className = "callout warn";
    out.innerHTML =
      `<strong>In-person doctor / diagnostic review advised:</strong> Visit a nearby clinic, hospital, or diagnostic centre listed in Care Map &amp; Directory.<br>` +
      `<strong>Precautions:</strong> Rest, sip oral fluids, log temperature and symptom changes, and bring your current pills (${esc(pills)}) without altering prescribed doses on your own.`;
  } else {
    out.className = "callout";
    out.innerHTML =
      `<strong>Routine monitoring:</strong> No selected red flags crossed escalation thresholds. Rest, stay hydrated, continue only already-prescribed pills (${esc(pills)}), and escalate promptly if symptoms worsen.`;
  }
});

function openQueueDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("jarvis_care_hub", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("uploads", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

document.getElementById("processBtn").addEventListener("click", async () => {
  const file = document.getElementById("mediaInput").files[0];
  const out = document.getElementById("processorOut");
  if (!file) {
    out.textContent = "Select a real image, video, or diagnostic report first.";
    return;
  }
  const record = {
    id: `upl_${Date.now()}`,
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    status: "queued",
    uploaded_at: new Date().toISOString(),
  };
  const db = await openQueueDB();
  const put = (obj) => new Promise((res) => {
    const tx = db.transaction("uploads", "readwrite");
    tx.objectStore("uploads").put(obj);
    tx.oncomplete = res;
  });

  await put(record);
  record.status = "processing";
  await put(record);

  let note = "Stored in IndexedDB for clinician review; automated visual diagnosis is not performed client-side.";
  if (file.type.startsWith("text/") || /\.(txt|csv)$/i.test(file.name)) {
    const lines = (await file.text()).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8);
    note = lines.length
