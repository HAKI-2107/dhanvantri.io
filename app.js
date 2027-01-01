const WORKER_URL = "https://dhanvantri-agent.krishnaindeevar123.workers.dev/";
let cfHistory = [];

// ─── Map & Snapshot Setup ───────────────────────────────────────────
const map = L.map("map").setView([17.385, 78.4867], 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

let allPlaces = [];
let allMedicines = [];
let userPos = [17.385, 78.4867];
const markersLayer = L.layerGroup().addTo(map);
let routeLayer = null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function extractSafeReply(raw) {
  if (typeof raw === "string") return raw.trim();
  if (raw && typeof raw === "object") {
    return String(raw.reply || raw.text || raw.message || raw.response || JSON.stringify(raw)).trim();
  }
  return "";
}

function googleMapsLink(p) {
  const dest =
    p.lat != null && p.lng != null
      ? `${p.lat},${p.lng}`
      : `${p.name}, ${p.address || "Hyderabad"}`;
  const pid = p.google_place_id
    ? `&destination_place_id=${encodeURIComponent(p.google_place_id)}`
    : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${pid}`;
}

// ─── Multi-Page Hash Router ─────────────────────────────────────────
function switchTab(tabName) {
  if (!document.getElementById(`panel-${tabName}`)) tabName = "dashboard";

  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabName}`);
  });

  if (window.location.hash !== `#${tabName}`) {
    history.replaceState(null, "", `#${tabName}`);
  }
  if (tabName === "explorer") {
    setTimeout(() => map.invalidateSize(), 150);
  }
}
window.switchTab = switchTab;

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

window.addEventListener("hashchange", () => {
  const next = window.location.hash.replace("#", "") || "dashboard";
  switchTab(next);
});

// ─── 1. Severity & First-Aid Escalation ─────────────────────────────
document.getElementById("evalBtn")?.addEventListener("click", () => {
  const score = Number(document.getElementById("severityScore")?.value || 0);
  const temp = parseFloat(document.getElementById("tempF")?.value);
  const flags = [...document.querySelectorAll(".redflag:checked")].map((el) => el.value);
  const pills = document.getElementById("currentPills")?.value.trim() || "None entered";
  const out = document.getElementById("triageOut");
  if (!out) return;

  if (flags.length > 0 || score >= 8 || (!Number.isNaN(temp) && temp >= 103)) {
    out.className = "callout urgent";
    out.innerHTML =
      `<strong>High-priority escalation:</strong> Call <strong>112</strong> or <strong>108</strong> or go to the nearest hospital emergency department immediately.<br>` +
      `Triggered by: ${esc(flags.join(", ") || `Severity ${score}/10` + (temp >= 103 ? `, Temp ${temp}°F` : ""))}.<br>` +
      `<strong>First-aid precautions while arranging help:</strong> Sit or lie down safely, keep airway clear, apply firm direct pressure with clean cloth for active bleeding, do not take extra unprescribed doses, and carry your pill list (${esc(pills)}).`;
  } else if (score >= 5 || (!Number.isNaN(temp) && temp >= 100.4)) {
    out.className = "callout warn";
    out.innerHTML =
      `<strong>Prompt doctor / diagnostic visit advised:</strong> Book an in-person review today at a nearby hospital, clinic, or diagnostic lab.<br>` +
      `<strong>Supportive precautions:</strong> Rest, sip oral fluids, keep track of temperature and symptom timing, and bring your current pills (${esc(pills)}) without altering prescribed doses on your own.`;
  } else {
    out.className = "callout";
    out.innerHTML =
      `<strong>Routine monitoring:</strong> No selected red flags crossed escalation thresholds. Rest, stay hydrated, continue only already-prescribed pills (${esc(pills)}), and escalate to a doctor if symptoms worsen.`;
  }
});

// ─── 2. IndexedDB Queue & Diagnostic Report Processor ───────────────
function openQueueDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("jarvis_care_hub", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("uploads", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.getElementById("processBtn")?.addEventListener("click", async () => {
  const file = document.getElementById("mediaInput")?.files?.[0];
  const out = document.getElementById("processorOut");
  if (!out) return;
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
  const put = (obj) =>
    new Promise((res) => {
      const tx = db.transaction("uploads", "readwrite");
      tx.objectStore("uploads").put(obj);
      tx.oncomplete = res;
    });

  await put(record);
  record.status = "processing";
  await put(record);

  let summary =
    "Stored locally in IndexedDB. Attach a doctor consultation to interpret findings.";

  if (file.type.startsWith("image/")) {
    try {
      out.innerHTML = `<strong>Analyzing image with Dhanvantri Vision AI...</strong>`;
      const imageBase64 = await fileToBase64(file);
      const res = await fetch(WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "Please review this uploaded health image or report objectively and empathetically.",
          imageBase64,
          history: [],
          appState: getAppState(),
        }),
      });
      const data = await res.json();
      summary = esc(extractSafeReply(data.reply || data.visionNotes) || summary);
    } catch {
      summary = "Stored locally. Vision AI is temporarily unreachable—please consult a clinician.";
    }
  } else if (file.type.startsWith("text/") || /\.(txt|csv)$/i.test(file.name)) {
    const text = await file.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8);
    summary = lines.length
      ? `Parsed ${lines.length} report line(s): ${lines.map(esc).join(" | ")}`
      : "Uploaded text report is empty.";
  }

  record.status = "done";
  record.processed_at = new Date().toISOString();
  await put(record);

  out.innerHTML = `<strong>Job ${esc(record.id)}</strong> — status: <code>${record.status}</code> (${esc(file.name)}, ${Math.round(file.size / 1024)} KB)<br>${summary}`;
});

// ─── 3. Hyderabad Snapshot, Filters & OSRM Shortest Route ───────────
async function loadPlaces() {
  try {
    const res = await fetch("data/places.json");
    const data = await res.json();
    allPlaces = data.places || [];
    window.allPlaces = allPlaces;

    const govtCount = allPlaces.filter((p) => p.source_kind === "telangana_govt").length;
    const osmCount = allPlaces.length - govtCount;
    const wcCount = allPlaces.filter((p) => ["yes", "designated"].includes(p.wheelchair)).length;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText("kpiTotal", allPlaces.length);
    setText("kpiGovt", govtCount);
    setText("kpiOsm", osmCount);
    setText("kpiWc", wcCount);

    setText(
      "snapshotMeta",
      `Loaded ${allPlaces.length} verified records (snapshot: ${data.fetched_at}). Medicine stock and blood-unit counts show "Not reported" unless supplied by an actual facility.`
    );
    setText(
      "dashMeta",
      `${allPlaces.length} Hyderabad care records loaded (${osmCount} OpenStreetMap, ${govtCount} Telangana Govt, ${wcCount} tagged wheelchair accessible). Select any page below or ask the AI Care Agent to take you there.`
    );
    renderPlaces();
  } catch (err) {
    console.error("Failed to load data/places.json:", err);
  }
}

function renderPlaces() {
  const cat = document.getElementById("categoryFilter")?.value || "all";
  const src = document.getElementById("sourceFilter")?.value || "all";
  const wcOnly = document.getElementById("wheelchairOnly")?.checked || false;
  const q = (document.getElementById("searchBox")?.value || "").trim().toLowerCase();

  const filtered = allPlaces.filter((p) => {
    if (cat !== "all" && p.category !== cat) return false;
    if (src === "telangana_govt" && p.source_kind !== "telangana_govt") return false;
    if (src === "osm" && p.source_kind === "telangana_govt") return false;
    if (wcOnly && !["yes", "designated"].includes(p.wheelchair)) return false;
    if (q && !`${p.name} ${p.address || ""} ${p.registration_no || ""} ${p.phone || ""}`.toLowerCase().includes(q)) return false;
    return true;
  });

  markersLayer.clearLayers();
  filtered
    .filter((p) => p.lat != null && p.lng != null)
    .slice(0, 120)
    .forEach((p) => {
      L.marker([p.lat, p.lng])
        .addTo(markersLayer)
        .bindPopup(
          `<strong>${esc(p.name)}</strong><br>${esc(p.category)}` +
          (p.phone ? `<br>Phone: <a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : "")
        );
    });

  const container = document.getElementById("placesList");
  if (!container) return;

  container.innerHTML =
    filtered
      .slice(0, 24)
      .map((p) => {
        const isGovt = p.source_kind === "telangana_govt";
        const routeBtn =
          p.lat != null && p.lng != null
            ? `<button type="button" class="route-btn" onclick="routeTo(${p.lat}, ${p.lng}, '${esc(p.name)}')">Shortest Route</button>`
            : "";

        const phoneText = p.phone
          ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>`
          : `<em>Not listed</em>`;

        const ratingText =
          p.rating != null
            ? `<strong>${esc(p.rating)} / 5</strong>${p.review_count ? ` (${esc(p.review_count)} reviews)` : ""}`
            : `<em>Not reported</em>`;

        return `
          <article class="place-card">
            <h3>${esc(p.name)}</h3>
            <div class="badges">
              <span class="badge">${esc(p.category)}</span>
              <span class="badge ${isGovt ? "govt" : "osm"}">${isGovt ? "Telangana Govt" : "OpenStreetMap"}</span>
            </div>
            <div><strong>Address:</strong> ${esc(p.address || "Not listed")}</div>
            <div><strong>Phone:</strong> ${phoneText}</div>
            <div><strong>Rating:</strong> ${ratingText}</div>
            <div>Wheelchair: <code>${esc(p.wheelchair || "Not reported")}</code> · Ramp: <code>${esc(p.ramp || "Not reported")}</code></div>
            <div>Stock / Blood units: <em>Not reported</em></div>
            <div class="actions">
              ${routeBtn}
              <a href="${googleMapsLink(p)}" target="_blank" rel="noopener">Directions / Ratings</a>
              ${p.phone ? `<a href="tel:${esc(p.phone)}">Call</a>` : ""}
              ${p.verify_licence_url ? `<a href="${esc(p.verify_licence_url)}" target="_blank" rel="noopener">Verify Licence</a>` : ""}
            </div>
          </article>
        `;
      })
      .join("") || `<p class="muted">No matching records in snapshot.</p>`;
}
window.renderPlaces = renderPlaces;

window.routeTo = async (lat, lng, name) => {
  const info = document.getElementById("routeInfo");
  if (info) info.textContent = `Calculating shortest road route to ${name}...`;
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${userPos[1]},${userPos[0]};${lng},${lat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    const data = await res.json();
    const route = data.routes?.[0];
    if (!route) {
      if (info) info.textContent = "Could not compute route right now.";
      return;
    }
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer = L.geoJSON(route.geometry, { style: { color: "#0c2d48", weight: 5 } }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
    if (info) {
      info.innerHTML = `Shortest driving path to <strong>${esc(name)}</strong>: ${(route.distance / 1000).toFixed(2)} km (~${Math.round(route.duration / 60)} min).`;
    }
  } catch {
    if (info) info.textContent = "Routing service temporarily unavailable.";
  }
};

document.getElementById("locateBtn")?.addEventListener("click", () => {
  navigator.geolocation?.getCurrentPosition((pos) => {
    userPos = [pos.coords.latitude, pos.coords.longitude];
    map.setView(userPos, 14);
  });
});

["categoryFilter", "sourceFilter", "wheelchairOnly", "searchBox"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", renderPlaces);
});

// ─── 4. Medicines (India) Page (data/medicines_india.json) ─────────
async function loadMedicines() {
  const meta = document.getElementById("medMeta");
  const list = document.getElementById("medList");
  if (!meta || !list) return;

  const candidates = ["data/medicines_india.json", "medicines_india.json", "data/medicines.json"];
  let loadedFrom = null;

  for (const path of candidates) {
    try {
      const res = await fetch(path);
      if (!res.ok) continue;
      const data = await res.json();
      allMedicines = Array.isArray(data) ? data : data.medicines || [];
      loadedFrom = path;
      break;
    } catch {
      // try next candidate path
    }
  }

  if (loadedFrom) {
    meta.textContent = `Loaded ${allMedicines.length} medicine records from ${loadedFrom}.`;
    renderMedicines();
  } else {
    meta.textContent =
      "Could not find data/medicines_india.json. Use the AI Care Agent below to look up any medicine.";
    renderMedicines();
  }
}

function renderMedicines() {
  const list = document.getElementById("medList");
  if (!list) return;
  const q = (document.getElementById("medSearchBox")?.value || "").trim().toLowerCase();
  const typeFilter = (document.getElementById("medTypeFilter")?.value || "all").toLowerCase();

  const filtered = allMedicines.filter((m) => {
    const mForm = String(m.form || m.type || "").toLowerCase();
    if (typeFilter !== "all" && mForm !== typeFilter) return false;
    if (!q) return true;
    const hay = `${m.brand_india || ""} ${m.generic_name || ""} ${m.manufacturer || ""} ${m.where_used || ""} ${m.why_used || ""} ${m.form || ""} ${m.schedule || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if (filtered.length === 0 && q) {
    list.innerHTML = `
      <div class="callout">
        No offline match for <strong>${esc(q)}</strong>.
        <div class="actions" style="margin-top:8px;">
          <button type="button" class="route-btn" onclick="switchTab('assistant'); document.getElementById('chatInput').value='Tell me about the medicine ${esc(q)} (composition, uses, and precautions)'; document.getElementById('chatSendBtn').click();">
            Ask AI Care Agent about "${esc(q)}"
          </button>
        </div>
      </div>`;
    return;
  }

  list.innerHTML =
    filtered
      .slice(0, 24)
      .map(
        (m) => `
      <article class="place-card">
        <h3>${esc(m.brand_india || "Unnamed medicine")}</h3>
        <div class="badges">
          ${m.form ? `<span class="badge osm">${esc(m.form)}</span>` : ""}
          ${m.schedule ? `<span class="badge govt">${esc(m.schedule)}</span>` : ""}
          ${m.india_only ? `<span class="badge">India</span>` : ""}
        </div>
        <div><strong>Composition:</strong> ${esc(m.generic_name || "Not listed")}</div>
        <div><strong>Manufacturer:</strong> ${esc(m.manufacturer || "Not listed")}</div>
        ${m.where_used ? `<div><strong>Uses:</strong> ${esc(m.where_used)}</div>` : ""}
        ${m.why_used ? `<div><strong>Class:</strong> ${esc(m.why_used)}</div>` : ""}
        ${m.when_used ? `<div><strong>Pack / Timing:</strong> ${esc(m.when_used)}</div>` : ""}
        ${m.dosage_parameters ? `<div class="muted">${esc(m.dosage_parameters)}</div>` : ""}
      </article>`
      )
      .join("") || `<p class="muted">No matching medicines found.</p>`;
}

["medSearchBox", "medTypeFilter"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", renderMedicines);
});

// ─── 5. Care Calendar Links (.ics, Google, Microsoft) ───────────────
function toUtcStamp(dt) {
  return dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

document.getElementById("addSchedBtn")?.addEventListener("click", () => {
  const title = document.getElementById("schedTitle")?.value.trim();
  const rawStart = document.getElementById("schedStart")?.value;
  const list = document.getElementById("schedList");
  if (!title || !rawStart || !list) return;

  const start = new Date(rawStart);
  const end = new Date(start.getTime() + 30 * 60000);

  const googleUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toUtcStamp(start)}/${toUtcStamp(end)}&ctz=Asia/Kolkata`;
  const msUrl = `https://outlook.live.com/calendar/0/deeplink/compose?subject=${encodeURIComponent(title)}&startdt=${encodeURIComponent(start.toISOString())}&enddt=${encodeURIComponent(end.toISOString())}`;
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART:${toUtcStamp(start)}\r\nDTEND:${toUtcStamp(end)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const icsUrl = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));

  const li = document.createElement("li");
  li.innerHTML =
    `<span><strong>${esc(title)}</strong> — ${esc(start.toLocaleString())}</span>` +
    `<span class="actions">` +
    `<a href="${googleUrl}" target="_blank" rel="noopener">Google Calendar</a>` +
    `<a href="${msUrl}" target="_blank" rel="noopener">Microsoft Calendar</a>` +
    `<a href="${icsUrl}" download="care-schedule.ics">.ics</a>` +
    `</span>`;
  list.appendChild(li);
});

// ─── 6. Zero-Key Empathetic AI Agent + Image Upload + App Takeover ──
function getAppState() {
  return {
    activeTab: document.querySelector(".tab.active")?.dataset?.tab || "dashboard",
    loadedPlaces: allPlaces.length,
    loadedMedicines: allMedicines.length,
    emergencyNumbers: { emergency: "112", ambulance: "108", maternal_infant: "102" },
    currentPills: document.getElementById("currentPills")?.value || "",
  };
}

function executeAppAction(action) {
  if (!action || !action.type) return;

  if (action.type === "navigate_tab" && action.tab) {
    switchTab(action.tab);
  }

  if (action.type === "search_facilities") {
    switchTab("explorer");
    const cat = document.getElementById("categoryFilter");
    const wc = document.getElementById("wheelchairOnly");
    const q = document.getElementById("searchBox");
    if (cat && action.category) cat.value = action.category;
    if (wc) wc.checked = Boolean(action.wheelchair_only);
    if (q && action.query) q.value = action.query;
    renderPlaces();
  }

  if (action.type === "run_triage_check") {
    switchTab("triage");
    const scoreEl = document.getElementById("severityScore");
    const tempEl = document.getElementById("tempF");
    if (scoreEl && action.severity) scoreEl.value = action.severity;
    if (tempEl && action.temp_f) tempEl.value = action.temp_f;
    document.getElementById("evalBtn")?.click();
  }

  if (action.type === "add_calendar_reminder") {
    switchTab("schedule");
    const titleEl = document.getElementById("schedTitle");
    const startEl = document.getElementById("schedStart");
    if (titleEl && startEl) {
      titleEl.value = action.title || "Care reminder";
      const dt = new Date(Date.now() + (action.hours_from_now || 4) * 3600 * 1000);
      startEl.value = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      document.getElementById("addSchedBtn")?.click();
    }
  }
}

window.sendChatWithOptionalImage = async function sendChatWithOptionalImage(userText, fileInputEl) {
  let imageBase64 = null;
  const file = fileInputEl?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    imageBase64 = await fileToBase64(file);
  }

  try {
    const res = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: userText,
        history: cfHistory,
        imageBase64,
        appState: getAppState(),
      }),
    });

    if (!res.ok) throw new Error(`Worker HTTP ${res.status}`);
    const data = await res.json();

    const safeReply =
      extractSafeReply(data.reply) ||
      "I'm here with you—could you tell me a bit more about how you're feeling?";

    cfHistory.push({ role: "user", content: userText || "[Image uploaded]" });
    cfHistory.push({ role: "assistant", content: safeReply });

    if (data.action) executeAppAction(data.action);

    return safeReply;
  } catch (err) {
    console.error("Dhanvantri Agent error:", err);
    return "I'm having a brief connection issue reaching the AI assistant. If you have urgent symptoms (chest pain, trouble breathing, heavy bleeding, or high fever), please call 112 or 108 immediately.";
  }
};

document.getElementById("chatSendBtn")?.addEventListener("click", async () => {
  const input = document.getElementById("chatInput");
  const log = document.getElementById("chatMessages");
  const fileEl = document.getElementById("chatImageInput");
  if (!input || !log) return;

  const text = input.value.trim();
  if (!text && !fileEl?.files?.length) return;

  input.value = "";
  const userDiv = document.createElement("div");
  userDiv.className = "msg user";
  userDiv.textContent = text || "[Uploaded image]";
  log.appendChild(userDiv);

  const botDiv = document.createElement("div");
  botDiv.className = "msg bot";
  botDiv.textContent = "Thinking...";
  log.appendChild(botDiv);
  log.scrollTop = log.scrollHeight;

  const reply = await window.sendChatWithOptionalImage(text, fileEl);
  botDiv.textContent = reply;
  if (fileEl) fileEl.value = "";
  log.scrollTop = log.scrollHeight;
});

document.getElementById("chatInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    document.getElementById("chatSendBtn")?.click();
  }
});

// Start on hash page if valid, otherwise Dashboard
const initialHash = window.location.hash.replace("#", "") || "dashboard";
switchTab(initialHash);

loadPlaces();
loadMedicines();