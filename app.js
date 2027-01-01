const PAGE_TITLES = {
  dashboard: "Dashboard",
  map: "Care Map & Directory",
  triage: "Triage & Report Processor",
  schedule: "Care Calendar",
  assistant: "Care Chatbox",
  profile: "My Profile & Medical History",
  provenance: "Data Provenance",
};

let allPlaces = [];
let userPos = [17.385, 78.4867];
let map = null;
let markersLayer = null;
let routeLayer = null;
let schedCount = 0;

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function initMap() {
  if (map || typeof L === "undefined") return;
  map = L.map("map").setView(userPos, 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
}

// Multi-page hash router
function showPage(pageId) {
  const id = PAGE_TITLES[pageId] ? pageId : "dashboard";
  document.querySelectorAll(".page").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
  document.getElementById(`page-${id}`)?.classList.add("active");
  document.querySelector(`.nav-item[data-page="${id}"]`)?.classList.add("active");
  document.getElementById("pageTitle").textContent = PAGE_TITLES[id];
  if (id === "map") {
    initMap();
    setTimeout(() => { map?.invalidateSize(); renderPlaces(); }, 60);
  }
}

window.addEventListener("hashchange", () => showPage(location.hash.replace("#", "")));
showPage(location.hash.replace("#", "") || "dashboard");

// Load real snapshot
async function loadPlaces() {
  try {
    const res = await fetch("data/places.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allPlaces = Array.isArray(data.places) ? data.places : [];
    const govt = allPlaces.filter((p) => p.source_kind === "telangana_govt").length;
    const wc = allPlaces.filter((p) => ["yes", "designated"].includes(p.wheelchair)).length;
    document.getElementById("kpiTotal").textContent = allPlaces.length;
    document.getElementById("kpiGovt").textContent = govt;
    document.getElementById("kpiOsm").textContent = allPlaces.length - govt;
    document.getElementById("kpiWc").textContent = wc;
    document.getElementById("dashStatus").textContent = `Loaded ${allPlaces.length} verified records (fetched ${data.fetched_at || "unknown"}).`;
  } catch (err) {
    document.getElementById("dashStatus").textContent = `Could not load data/places.json (${err.message}). Run python scripts/fetch_hyderabad_data.py and push.`;
  }
  renderPlaces();
}

function googleMapsLink(p) {
  const dest = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : `${p.name}, ${p.address || "Hyderabad"}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}

function renderPlaces() {
  const listEl = document.getElementById("placesList");
  if (!listEl) return;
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

  if (markersLayer) {
    markersLayer.clearLayers();
    filtered.filter((p) => p.lat != null && p.lng != null).slice(0, 120).forEach((p) => {
      L.marker([p.lat, p.lng]).addTo(markersLayer).bindPopup(`<strong>${esc(p.name)}</strong><br>${esc(p.category)}`);
    });
  }

  listEl.innerHTML = filtered.slice(0, 24).map((p) => {
    const isGovt = p.source_kind === "telangana_govt";
    return `
      <article class="place-card">
        <div>
          <span class="badge ${isGovt ? "govt" : "osm"}">${isGovt ? "Telangana Govt" : "OpenStreetMap"}</span>
          <span class="badge">${esc(p.category)}</span>
        </div>
        <h3>${esc(p.name)}</h3>
        <div>${esc(p.address || "Address not listed in source")}</div>
        <div>Wheelchair: <code>${esc(p.wheelchair || "Not reported")}</code></div>
        <div class="actions">
          ${p.lat != null && p.lng != null ? `<button class="route-btn" type="button" data-lat="${p.lat}" data-lng="${p.lng}" data-name="${esc(p.name)}">Shortest Route</button>` : ""}
          <a href="${googleMapsLink(p)}" target="_blank" rel="noopener">Google Maps</a>
          ${p.phone ? `<a href="tel:${esc(p.phone)}">Call</a>` : ""}
        </div>
      </article>
    `;
  }).join("") || `<p class="muted">No matching records in the snapshot.</p>`;
}

document.getElementById("placesList")?.addEventListener("click", async (ev) => {
  const btn = ev.target.closest(".route-btn");
  if (!btn || !map) return;
  const { lat, lng, name } = btn.dataset;
  const info = document.getElementById("routeInfo");
  info.textContent = `Calculating shortest route to ${name}...`;
  try {
    const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${userPos[1]},${userPos[0]};${lng},${lat}?overview=full&geometries=geojson`);
    const route = (await res.json()).routes?.[0];
    if (!route) throw new Error("No route");
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer = L.geoJSON(route.geometry, { style: { color: "#0f766e", weight: 5 } }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
    info.innerHTML = `Shortest driving path to <strong>${esc(name)}</strong>: ${(route.distance / 1000).toFixed(2)} km (~${Math.round(route.duration / 60)} min).`;
  } catch {
    info.textContent = "OSRM unavailable; use the Google Maps button on the card.";
  }
});

["categoryFilter", "sourceFilter", "wheelchairOnly", "searchBox"].forEach((id) =>
  document.getElementById(id)?.addEventListener("input", renderPlaces)
);
document.getElementById("locateBtn")?.addEventListener("click", () => {
  navigator.geolocation?.getCurrentPosition((pos) => {
    userPos = [pos.coords.latitude, pos.coords.longitude];
    map?.setView(userPos, 14);
  });
});

// Triage
document.getElementById("evalBtn")?.addEventListener("click", () => {
  const score = Number(document.getElementById("severityScore").value || 0);
  const temp = parseFloat(document.getElementById("tempF").value);
  const flags = [...document.querySelectorAll(".redflag:checked")].map((el) => el.value);
  const pills = document.getElementById("currentPills").value.trim() || "None entered";
  const out = document.getElementById("triageOut");
  if (flags.length > 0 || score >= 8 || (!Number.isNaN(temp) && temp >= 103)) {
    out.className = "callout urgent";
    out.innerHTML = `<strong>Emergency escalation:</strong> Call <strong>112</strong> or <strong>108</strong> immediately. Carry your pill list (${esc(pills)}).`;
  } else if (score >= 5 || (!Number.isNaN(temp) && temp >= 100.4)) {
    out.className = "callout warn";
    out.innerHTML = `<strong>In-person doctor / diagnostic visit advised today.</strong> Rest, hydrate, and bring your current pills (${esc(pills)}).`;
  } else {
    out.className = "callout";
    out.innerHTML = `<strong>Routine monitoring:</strong> Rest, stay hydrated, continue only already-prescribed pills (${esc(pills)}), and escalate if symptoms worsen.`;
  }
});

// IndexedDB queue
function openQueueDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open("dhanvantri_db", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("uploads", { keyPath: "id" });
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

document.getElementById("processBtn")?.addEventListener("click", async () => {
  const file = document.getElementById("mediaInput").files[0];
  const out = document.getElementById("processorOut");
  if (!file) { out.textContent = "Select a file first."; return; }
  const db = await openQueueDB();
  const tx = db.transaction("uploads", "readwrite");
  tx.objectStore("uploads").put({ id: `upl_${Date.now()}`, name: file.name, status: "done", uploaded_at: new Date().toISOString() });
  const countReq = db.transaction("uploads").objectStore("uploads").count();
  countReq.onsuccess = () => { document.getElementById("queueCount").textContent = `${countReq.result} files`; };
  let msg = "Stored locally in IndexedDB for doctor review.";
  if (file.type.startsWith("text/") || /\.(txt|csv)$/i.test(file.name)) {
    const lines = (await file.text()).split(/\r?\n/).filter(Boolean).slice(0, 6);
    msg = lines.length ? `Parsed ${lines.length} line(s): ${lines.map(esc).join(" | ")}` : "File is empty.";
  }
  out.innerHTML = `<strong>${esc(file.name)}</strong> · status: <code>done</code><br>${msg}`;
});

// Care Calendar
function toUtc(dt) { return dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"); }
document.getElementById("addSchedBtn")?.addEventListener("click", () => {
  const title = document.getElementById("schedTitle").value.trim();
  const raw = document.getElementById("schedStart").value;
  if (!title || !raw) return;
  const start = new Date(raw);
  const end = new Date(start.getTime() + 30 * 60000);
  const gUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toUtc(start)}/${toUtc(end)}`;
  const mUrl = `https://outlook.live.com/calendar/0/deeplink/compose?subject=${encodeURIComponent(title)}&startdt=${encodeURIComponent(start.toISOString())}&enddt=${encodeURIComponent(end.toISOString())}`;
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART:${toUtc(start)}\r\nDTEND:${toUtc(end)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const icsUrl = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const li = document.createElement("li");
  li.innerHTML = `<span><strong>${esc(title)}</strong> — ${esc(start.toLocaleString())}</span><span class="actions"><a href="${gUrl}" target="_blank" rel="noopener">Google</a><a href="${mUrl}" target="_blank" rel="noopener">Outlook</a><a href="${icsUrl}" download="care-schedule.ics">.ics</a></span>`;
  document.getElementById("schedList").appendChild(li);
  schedCount += 1;
  document.getElementById("schedCount").textContent = `${schedCount} slots`;
});

// Interactive Care Chatbox
function appendMsg(container, text, who) {
  const div = document.createElement("div");
  div.className = `msg ${who}`;
  div.innerHTML = text;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function replyToChat(query) {
  const q = query.toLowerCase();
  if (/chest pain|breathing|bleeding|faint|unconscious|emergency/.test(q)) {
    return `<strong>Urgent warning:</strong> Call <a href="tel:112">112</a> or <a href="tel:108">108</a> right now. Sit or lie down safely and avoid extra unprescribed doses. You can also check the <a href="#triage">Triage page</a>.`;
  }
  const cat = q.includes("blood") ? "blood_bank" : q.includes("pharm") || q.includes("med") ? "pharmacy" : q.includes("lab") || q.includes("diag") ? "laboratory" : q.includes("hosp") ? "hospital" : null;
  if (cat) {
    const matches = allPlaces.filter((p) => p.category === cat && (!q.includes("wheelchair") || ["yes", "designated"].includes(p.wheelchair))).slice(0, 3);
    if (!matches.length) return `No matching <code>${cat}</code> records found in the current snapshot. Open <a href="#map">Care Map &amp; Directory</a> to browse all ${allPlaces.length} records.`;
    return `Found <strong>${matches.length}</strong> sample matches from your verified snapshot:<br>` + matches.map((m) => `• <strong>${esc(m.name)}</strong> (${esc(m.wheelchair || "not reported")})`).join("<br>") + `<br><a href="#map">Open Care Map &amp; Directory →</a>`;
  }
  return `I can search your verified Hyderabad snapshot (try <em>"Find wheelchair accessible hospitals"</em> or <em>"Show blood banks"</em>), check emergency red flags, or jump you to <a href="#triage">Triage</a>, <a href="#profile">My Profile</a>, or <a href="#schedule">Care Calendar</a>.`;
}

function wireChat(formId, inputId, logId) {
  const log = document.getElementById(logId);
  appendMsg(log, "Hi! Ask me for nearby hospitals, pharmacies, blood banks, wheelchair access, or red-flag first aid.", "bot");
  document.getElementById(formId)?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const input = document.getElementById(inputId);
    const q = input.value.trim();
    if (!q) return;
    appendMsg(log, esc(q), "user");
    appendMsg(log, replyToChat(q), "bot");
    input.value = "";
  });
}

wireChat("fullChatForm", "fullChatInput", "fullChatLog");
wireChat("miniChatForm", "miniChatInput", "miniChatLog");

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.getElementById("fullChatInput").value = chip.dataset.q;
    document.getElementById("fullChatForm").dispatchEvent(new Event("submit"));
  });
});

document.getElementById("chatToggleBtn")?.addEventListener("click", () => {
  document.getElementById("miniChat").classList.toggle("hidden");
});
document.getElementById("closeMiniChat")?.addEventListener("click", () => {
  document.getElementById("miniChat").classList.add("hidden");
});

// -------- Profile, Email Login & Doctor-Linked History --------
const ACTIVE_USER_KEY = "dhanvantri_active_email";

function getActiveEmail() {
  return localStorage.getItem(ACTIVE_USER_KEY) || "";
}
function profileKey(email) {
  return `dhanvantri_profile_${email.toLowerCase()}`;
}
function historyKey(email) {
  return `dhanvantri_history_${email.toLowerCase()}`;
}

function renderProfileState() {
  const email = getActiveEmail();
  const loginCard = document.getElementById("profileLoginCard");
  const workspace = document.getElementById("profileWorkspace");
  const badge = document.getElementById("profileBadge");
  if (!loginCard || !workspace) return;

  if (!email) {
    loginCard.classList.remove("hidden");
    workspace.classList.add("hidden");
    if (badge) { badge.textContent = "Guest"; badge.className = "badge"; }
    return;
  }

  loginCard.classList.add("hidden");
  workspace.classList.remove("hidden");
  document.getElementById("signedInEmail").textContent = `Signed in as ${email}`;
  if (badge) { badge.textContent = email; badge.className = "badge ok"; }

  const prof = JSON.parse(localStorage.getItem(profileKey(email)) || "{}");
  document.getElementById("profileGreeting").textContent = prof.name ? `${prof.name}'s Health Profile` : "Patient Profile";
  document.getElementById("profName").value = prof.name || "";
  document.getElementById("profAge").value = prof.age || "";
  document.getElementById("profBlood").value = prof.blood || "";
  document.getElementById("profAllergies").value = prof.allergies || "";
  document.getElementById("profMeds").value = prof.meds || "";
  document.getElementById("profEmergency").value = prof.emergency || "";

  renderHistory(email);
}

function renderHistory(email) {
  const list = document.getElementById("historyList");
  const items = JSON.parse(localStorage.getItem(historyKey(email)) || "[]");
  if (!items.length) {
    list.innerHTML = `<p class="muted">No medical reports or doctor visits saved yet.</p>`;
    return;
  }
  list.innerHTML = items.map((item, idx) => `
    <article class="history-item">
      <h3>${esc(item.title)}</h3>
      <div class="history-meta">
        <strong>Doctor:</strong> ${esc(item.doctor)} ·
        <strong>Date:</strong> ${esc(item.date)}
        ${item.facility ? ` · <strong>Facility:</strong> ${esc(item.facility)}` : ""}
      </div>
      ${item.notes ? `<div>${esc(item.notes)}</div>` : ""}
      ${item.fileName ? `<div class="muted" style="margin-top:4px;">Attached report: <code>${esc(item.fileName)}</code> (${esc(item.fileSize)})</div>` : ""}
      <div class="actions">
        <button type="button" data-del-idx="${idx}">Remove</button>
      </div>
    </article>
  `).join("");
}

document.getElementById("emailLoginForm")?.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const email = document.getElementById("loginEmail").value.trim().toLowerCase();
  if (!email) return;
  localStorage.setItem(ACTIVE_USER_KEY, email);
  renderProfileState();
});

document.getElementById("logoutBtn")?.addEventListener("click", () => {
  localStorage.removeItem(ACTIVE_USER_KEY);
  renderProfileState();
});

document.getElementById("profileForm")?.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const email = getActiveEmail();
  if (!email) return;
  const prof = {
    name: document.getElementById("profName").value.trim(),
    age: document.getElementById("profAge").value.trim(),
    blood: document.getElementById("profBlood").value,
    allergies: document.getElementById("profAllergies").value.trim(),
    meds: document.getElementById("profMeds").value.trim(),
    emergency: document.getElementById("profEmergency").value.trim(),
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(profileKey(email), JSON.stringify(prof));
  document.getElementById("profileGreeting").textContent = prof.name ? `${prof.name}'s Health Profile` : "Patient Profile";
  document.getElementById("profileSaveMsg").textContent = "Saved locally.";
});

document.getElementById("historyForm")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const email = getActiveEmail();
  if (!email) return;
  const file = document.getElementById("histFile").files[0];
  const entry = {
    doctor: document.getElementById("histDoctor").value.trim(),
    date: document.getElementById("histDate").value,
    facility: document.getElementById("histFacility").value.trim(),
    title: document.getElementById("histTitle").value.trim(),
    notes: document.getElementById("histNotes").value.trim(),
    fileName: file ? file.name : "",
    fileSize: file ? `${Math.max(1, Math.round(file.size / 1024))} KB` : "",
  };
  const items = JSON.parse(localStorage.getItem(historyKey(email)) || "[]");
  items.unshift(entry);
  localStorage.setItem(historyKey(email), JSON.stringify(items));

  if (file) {
    const db = await openQueueDB();
    db.transaction("uploads", "readwrite").objectStore("uploads").put({
      id: `hist_${Date.now()}`,
      name: file.name,
      doctor: entry.doctor,
      status: "done",
      uploaded_at: new Date().toISOString(),
    });
  }

  ev.target.reset();
  renderHistory(email);
});

document.getElementById("historyList")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-del-idx]");
  if (!btn) return;
  const email = getActiveEmail();
  const items = JSON.parse(localStorage.getItem(historyKey(email)) || "[]");
  items.splice(Number(btn.dataset.delIdx), 1);
  localStorage.setItem(historyKey(email), JSON.stringify(items));
  renderHistory(email);
});

document.getElementById("sendToTriageBtn")?.addEventListener("click", () => {
  const email = getActiveEmail();
  const prof = JSON.parse(localStorage.getItem(profileKey(email)) || "{}");
  const items = JSON.parse(localStorage.getItem(historyKey(email)) || "[]");
  const summary = [
    prof.meds,
    prof.allergies ? `Allergies: ${prof.allergies}` : "",
    items[0] ? `Last visit: ${items[0].doctor} (${items[0].date})` : "",
  ].filter(Boolean).join(" | ");
  document.getElementById("currentPills").value = summary;
  location.hash = "#triage";
});

loadPlaces();
renderProfileState();