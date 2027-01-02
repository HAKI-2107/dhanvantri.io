const WORKER_URL = "https://dhanvantri-agent.krishnaindeevar123.workers.dev/";
let cfHistory = [];

// ─── Map Setup ──────────────────────────────────────────────────────
const map = L.map("map").setView([17.385, 78.4867], 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

let allPlaces = [];
let userPos = [17.385, 78.4867];
const markersLayer = L.layerGroup().addTo(map);
let routeLayer = null;
let medDebounce = null;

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
    return String(
      raw.reply || raw.text || raw.message || raw.response || JSON.stringify(raw)
    ).trim();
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

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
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
      const imageBase64 = await fileToDataUrl(file);
      const res = await fetch(WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message:
            "Please review this uploaded health image or report objectively and empathetically.",
          imageBase64,
          history: [],
          appState: getAppState(),
        }),
      });
      const data = await res.json();
      summary = esc(extractSafeReply(data.reply || data.visionNotes) || summary);
    } catch {
      summary =
        "Stored locally. Vision AI is temporarily unreachable—please consult a clinician.";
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

// ─── 3. Hyderabad Facilities — Live Cloudflare D1 (FACILITIES_DB) ────
async function loadPlaces() {
  try {
    const res = await fetch(`${WORKER_URL}facilities?limit=1000`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allPlaces = data.facilities || [];
    window.allPlaces = allPlaces;

    const s = data.stats || {};
    const total = s.total ?? allPlaces.length;
    const govtCount =
      s.govt ?? allPlaces.filter((p) => p.source_kind === "telangana_govt").length;
    const osmCount = s.osm ?? total - govtCount;
    const wcCount =
      s.wc ?? allPlaces.filter((p) => ["yes", "designated"].includes(p.wheelchair)).length;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText("kpiTotal", total);
    setText("kpiGovt", govtCount);
    setText("kpiOsm", osmCount);
    setText("kpiWc", wcCount);

    setText(
      "snapshotMeta",
      `Loaded ${allPlaces.length} of ${total} verified records from live Cloudflare D1 (dhanvantri-facilities).`
    );
    setText(
      "dashMeta",
      `${total} Hyderabad care records in D1 (${osmCount} OpenStreetMap, ${govtCount} Telangana Govt, ${wcCount} tagged wheelchair accessible). Select any page below or ask the AI Care Agent to take you there.`
    );
    renderPlaces();
  } catch (err) {
    console.error("Failed to load facilities from D1:", err);
    const meta = document.getElementById("snapshotMeta");
    if (meta) meta.textContent = `Could not reach facilities D1 endpoint (${err.message}).`;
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
    if (
      q &&
      !`${p.name} ${p.address || ""} ${p.registration_no || ""} ${p.phone || ""}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });

  markersLayer.clearLayers();
  filtered
    .filter((p) => p.lat != null && p.lng != null)
    .slice(0, 250)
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
      .slice(0, 60)
      .map((p) => {
        const isGovt = p.source_kind === "telangana_govt";
        const routeBtn =
          p.lat != null && p.lng != null
            ? `<button type="button" class="route-btn" onclick="routeTo(${p.lat}, ${p.lng}, '${esc(p.name)}')">Shortest Route</button>`
            : "";

        const phoneText = p.phone
          ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>`
          : `<em>Not listed</em>`;

        return `
          <article class="place-card">
            <h3>${esc(p.name)}</h3>
            <div class="badges">
              <span class="badge">${esc(p.category)}</span>
              <span class="badge ${isGovt ? "govt" : "osm"}">${isGovt ? "Telangana Govt" : "OpenStreetMap"}</span>
            </div>
            <div><strong>Address:</strong> ${esc(p.address || "Not listed")}</div>
            <div><strong>Phone:</strong> ${phoneText}</div>
            ${p.registration_no ? `<div><strong>Reg. No:</strong> <code>${esc(p.registration_no)}</code></div>` : ""}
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
      .join("") || `<p class="muted">No matching records in D1.</p>`;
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
    routeLayer = L.geoJSON(route.geometry, {
      style: { color: "#0c2d48", weight: 5 },
    }).addTo(map);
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

// ─── 4. Medicines (India) — Live Cloudflare D1 (MEDS_DB) ────────────
async function searchMedicinesFromDB() {
  const meta = document.getElementById("medMeta");
  const list = document.getElementById("medList");
  const q = (document.getElementById("medSearchBox")?.value || "").trim();
  const form = (document.getElementById("medTypeFilter")?.value || "all").toLowerCase();
  if (!meta || !list) return;

  meta.textContent = q
    ? `Searching Cloudflare D1 medicines database for "${q}"...`
    : "Loading sample medicines from Cloudflare D1...";

  try {
    const endpoint = `${WORKER_URL}medicines?q=${encodeURIComponent(q)}&form=${encodeURIComponent(form)}&limit=24`;
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const meds = data.medicines || [];

    meta.textContent = `Showing ${meds.length} result(s) from live Cloudflare D1 database.`;

    if (meds.length === 0 && q) {
      list.innerHTML = `
        <div class="callout">
          No database match for <strong>${esc(q)}</strong>.
          <div class="actions" style="margin-top:8px;">
            <button type="button" class="route-btn" onclick="switchTab('assistant'); document.getElementById('chatInput').value='Tell me about the medicine ${esc(q)} (composition, uses, and precautions)'; document.getElementById('chatSendBtn').click();">
              Ask AI Care Agent about "${esc(q)}"
            </button>
          </div>
        </div>`;
      return;
    }

    list.innerHTML =
      meds
        .map(
          (m) => `
      <article class="place-card">
        <h3>${esc(m.brand_india || "Unnamed medicine")}</h3>
        <div class="badges">
          ${m.form ? `<span class="badge osm">${esc(m.form)}</span>` : ""}
          ${m.schedule ? `<span class="badge govt">${esc(m.schedule)}</span>` : ""}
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
  } catch (err) {
    meta.textContent = `Could not reach medicines database (${err.message}).`;
  }
}

["medSearchBox", "medTypeFilter"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", () => {
    clearTimeout(medDebounce);
    medDebounce = setTimeout(searchMedicinesFromDB, 250);
  });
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

// ─── 6. Zero-Key Empathetic AI Agent + App Navigation ───────────────
function getAppState() {
  return {
    activeTab: document.querySelector(".tab.active")?.dataset?.tab || "dashboard",
    loadedPlaces: allPlaces.length,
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

window.sendChatWithOptionalImage = async function sendChatWithOptionalImage(
  userText,
  fileInputEl
) {
  let imageBase64 = null;
  const file = fileInputEl?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    imageBase64 = await fileToDataUrl(file);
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

// ─── 7. Patient Auth, Bottom-Left Profile Drawer & Health Chart ─────
let authToken = localStorage.getItem("dhanvantri_token") || "";
let currentPatient = null;

function updateHealthChart(heightCm, weightKg) {
  const txt = document.getElementById("bmiText");
  const marker = document.getElementById("bmiMarker");
  const h = parseFloat(heightCm);
  const w = parseFloat(weightKg);
  if (!h || !w || h <= 0) {
    if (txt) txt.textContent = "Add height & weight to calculate BMI.";
    if (marker) marker.style.display = "none";
    return;
  }
  const bmi = w / ((h / 100) ** 2);
  let cat = "Normal";
  if (bmi < 18.5) cat = "Underweight";
  else if (bmi >= 30) cat = "Obese";
  else if (bmi >= 25) cat = "Overweight";
  if (txt) txt.innerHTML = `BMI <strong>${bmi.toFixed(1)}</strong> (${cat}) · ${h} cm / ${w} kg`;
  if (marker) {
    const pct = Math.min(Math.max(((bmi - 14) / 26) * 100, 2), 98);
    marker.style.left = `${pct}%`;
    marker.style.display = "block";
  }
}

function renderPatientUI(patient, reports = []) {
  currentPatient = patient;
  const gate = document.getElementById("authGate");
  const fab = document.getElementById("profileFab");
  if (!patient) {
    gate?.classList.remove("hidden");
    fab?.classList.add("hidden");
    return;
  }
  gate?.classList.add("hidden");
  fab?.classList.remove("hidden");
  switchTab("dashboard");

  const fabName = document.getElementById("fabName");
  if (fabName) fabName.textContent = patient.full_name || "Patient";

  const fabAv = document.getElementById("fabAvatar");
  const dPhoto = document.getElementById("drawerPhoto");
  if (patient.photo_base64) {
    if (fabAv) {
      fabAv.outerHTML = `<img id="fabAvatar" src="${patient.photo_base64}" alt="Avatar" />`;
    }
    if (dPhoto) {
      dPhoto.src = patient.photo_base64;
      dPhoto.style.display = "block";
    }
  } else if (fabAv) {
    fabAv.outerHTML = `<span id="fabAvatar" class="avatar-fallback">${esc((patient.full_name || "P").charAt(0).toUpperCase())}</span>`;
    if (dPhoto) dPhoto.style.display = "none";
  }

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? "";
  };
  setVal("pfAge", patient.age);
  setVal("pfHeight", patient.height_cm);
  setVal("pfWeight", patient.weight_kg);
  setVal("pfBlood", patient.blood_group);
  setVal("pfPhone", patient.phone);
  setVal("pfAllergies", patient.allergies);
  setVal("pfChronic", patient.chronic_conditions);
  setVal("pfMeds", patient.current_medications);
  setVal("pfHistory", patient.medical_history);
  updateHealthChart(patient.height_cm, patient.weight_kg);

  const rList = document.getElementById("reportsList");
  if (rList) {
    rList.innerHTML =
      reports
        .map(
          (r) =>
            `<div class="report-item"><span><strong>${esc(r.title)}</strong></span>` +
            (r.file_base64
              ? `<a href="${r.file_base64}" download="${esc(r.title)}">View/Download</a>`
              : "") +
            `</div>`
        )
        .join("") || `<div class="muted">No reports uploaded yet.</div>`;
  }
}

document.getElementById("showLoginBtn")?.addEventListener("click", () => {
  document.getElementById("loginForm").style.display = "block";
  document.getElementById("signupForm").style.display = "none";
  document.getElementById("showLoginBtn").classList.add("active");
  document.getElementById("showSignupBtn").classList.remove("active");
});

document.getElementById("showSignupBtn")?.addEventListener("click", () => {
  document.getElementById("loginForm").style.display = "none";
  document.getElementById("signupForm").style.display = "block";
  document.getElementById("showSignupBtn").classList.add("active");
  document.getElementById("showLoginBtn").classList.remove("active");
});

document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await fetch(`${WORKER_URL}auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: document.getElementById("loginEmail").value,
      password: document.getElementById("loginPassword").value,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const m = document.getElementById("authMsg");
    if (m) {
      m.style.display = "block";
      m.textContent = data.error || "Login failed";
    }
    return;
  }
  authToken = data.token;
  localStorage.setItem("dhanvantri_token", authToken);
  renderPatientUI(data.patient, []);
  loadProfileFromDB();
});

document.getElementById("signupForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    full_name: document.getElementById("suName").value,
    email: document.getElementById("suEmail").value,
    password: document.getElementById("suPass").value,
    phone: document.getElementById("suPhone").value,
    dob: document.getElementById("suDob").value,
    age: document.getElementById("suAge").value,
    gender: document.getElementById("suGender").value,
    blood_group: document.getElementById("suBlood").value,
    height_cm: document.getElementById("suHeight").value,
    weight_kg: document.getElementById("suWeight").value,
    address: document.getElementById("suAddress").value,
    emergency_contact_name: document.getElementById("suEcName").value,
    emergency_contact_phone: document.getElementById("suEcPhone").value,
    allergies: document.getElementById("suAllergies").value,
    chronic_conditions: document.getElementById("suChronic").value,
    current_medications: document.getElementById("suMeds").value,
    medical_history: document.getElementById("suHistory").value,
  };
  const res = await fetch(`${WORKER_URL}auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const m = document.getElementById("authMsg");
    if (m) {
      m.style.display = "block";
      m.textContent = data.error || "Enrollment failed";
    }
    return;
  }
  authToken = data.token;
  localStorage.setItem("dhanvantri_token", authToken);
  renderPatientUI(data.patient, []);
});

async function loadProfileFromDB() {
  if (!authToken) {
    renderPatientUI(null);
    return;
  }
  try {
    const res = await fetch(`${WORKER_URL}profile`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      localStorage.removeItem("dhanvantri_token");
      authToken = "";
      renderPatientUI(null);
      return;
    }
    const data = await res.json();
    renderPatientUI(data.patient, data.reports || []);
  } catch (err) {
    console.error("Profile load error:", err);
  }
}

document.getElementById("profileFab")?.addEventListener("click", () => {
  document.getElementById("profileDrawer")?.classList.add("open");
});
document.getElementById("closeDrawerBtn")?.addEventListener("click", () => {
  document.getElementById("profileDrawer")?.classList.remove("open");
});

document.getElementById("saveProfileBtn")?.addEventListener("click", async () => {
  let photo = currentPatient?.photo_base64 || null;
  const pFile = document.getElementById("photoUpload")?.files?.[0];
  if (pFile) photo = await fileToDataUrl(pFile);

  const res = await fetch(`${WORKER_URL}profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify({
      age: document.getElementById("pfAge").value,
      height_cm: document.getElementById("pfHeight").value,
      weight_kg: document.getElementById("pfWeight").value,
      blood_group: document.getElementById("pfBlood").value,
      phone: document.getElementById("pfPhone").value,
      allergies: document.getElementById("pfAllergies").value,
      chronic_conditions: document.getElementById("pfChronic").value,
      current_medications: document.getElementById("pfMeds").value,
      medical_history: document.getElementById("pfHistory").value,
      photo_base64: photo,
    }),
  });
  if (res.ok) {
    const data = await res.json();
    renderPatientUI(data.patient);
    const msg = document.getElementById("profileMsg");
    if (msg) msg.textContent = "Saved to D1 database!";
    loadProfileFromDB();
  }
});

document.getElementById("uploadReportBtn")?.addEventListener("click", async () => {
  const file = document.getElementById("reportFile")?.files?.[0];
  if (!file) return;
  if (file.size > 1.5 * 1024 * 1024) {
    alert("Please keep report files under 1.5 MB for D1 storage.");
    return;
  }
  const b64 = await fileToDataUrl(file);
  const title = document.getElementById("reportTitle").value.trim() || file.name;
  const res = await fetch(`${WORKER_URL}profile/reports`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify({ title, file_type: file.type, file_base64: b64 }),
  });
  if (res.ok) {
    document.getElementById("reportTitle").value = "";
    document.getElementById("reportFile").value = "";
    loadProfileFromDB();
  }
});

document.getElementById("logoutBtn")?.addEventListener("click", () => {
  localStorage.removeItem("dhanvantri_token");
  authToken = "";
  document.getElementById("profileDrawer")?.classList.remove("open");
  renderPatientUI(null);
});

// Start on hash page if valid, otherwise Dashboard
const initialHash = window.location.hash.replace("#", "") || "dashboard";
switchTab(initialHash);

loadPlaces();
searchMedicinesFromDB();
loadProfileFromDB();