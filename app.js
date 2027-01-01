const PAGE_TITLES = {
  dashboard: "Dashboard",
  map: "Care Map & Directory",
  medicines: "India Medicines Directory",
  triage: "Triage & Report Processor",
  schedule: "Care Calendar",
  assistant: "Gemini Agent",
  profile: "My Profile & Medical History",
  provenance: "Data Provenance",
};

let allPlaces = [];
let allMedicines = [];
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

// -------- Load Real Snapshot (data/places.json) --------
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

// -------- India Medicines Directory + Typo-Tolerant Fuzzy Search --------
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = curr;
  }
  return prev[n];
}

function fuzzyScore(haystack, query) {
  const q = query.trim().toLowerCase();
  if (!q) return 100;
  const text = haystack.toLowerCase();
  if (text.includes(q)) return 100;

  const qTokens = q.split(/\s+/).filter(Boolean);
  const words = text.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  let total = 0;

  for (const qt of qTokens) {
    let best = 0;
    for (const w of words) {
      if (w.includes(qt) || qt.includes(w)) {
        best = 1;
        break;
      }
      const dist = editDistance(qt, w);
      const sim = 1 - dist / Math.max(qt.length, w.length);
      if (sim > best) best = sim;
    }
    if (best < 0.62) return 0;
    total += best;
  }
  return Math.round((total / qTokens.length) * 90);
}

async function loadMedicines() {
  const meta = document.getElementById("medMeta");
  if (!meta) return;
  try {
    const res = await fetch("data/medicines_india.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allMedicines = Array.isArray(data.medicines) ? data.medicines : [];
    meta.innerHTML = allMedicines.length
      ? `Loaded <strong>${allMedicines.length}</strong> India-approved entries from <code>data/medicines_india.json</code> (source: ${esc(data.source_name || "CDSCO / Jan Aushadhi PMBJP")}).`
      : `<code>data/medicines_india.json</code> is empty. Add verified CDSCO / Jan Aushadhi records to populate this directory.`;
  } catch {
    meta.innerHTML = `No <code>data/medicines_india.json</code> found yet. Create it with verified Indian drug records for Section 4 compliance (0 fabricated entries shown).`;
  }
  renderMedicines();
}

function renderMedicines() {
  const grid = document.getElementById("medGrid");
  const meta = document.getElementById("medMeta");
  if (!grid) return;

  const form = document.getElementById("medFormFilter").value;
  const rx = document.getElementById("medRxFilter").value;
  const q = document.getElementById("medSearch").value.trim();

  const scored = allMedicines
    .filter((m) => {
      if (form !== "all" && (m.form || "").toLowerCase() !== form) return false;
      if (rx !== "all" && (m.schedule || "").toUpperCase() !== rx.toUpperCase()) return false;
      return true;
    })
    .map((m) => {
      const searchable = `${m.generic_name || ""} ${m.brand_india || ""} ${m.where_used || ""} ${m.why_used || ""} ${m.manufacturer || ""}`;
      return { m, score: fuzzyScore(searchable, q) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  if (meta && q) {
    const exactHit = scored.some((x) => x.score === 100);
    meta.innerHTML = scored.length
      ? (exactHit
          ? `Showing <strong>${scored.length}</strong> match(es) for "<strong>${esc(q)}</strong>".`
          : `No exact match for "<strong>${esc(q)}</strong>" — showing <strong>${scored.length}</strong> closest match(es) (typo-corrected).`)
      : `No close matches found for "<strong>${esc(q)}</strong>". Try another symptom, brand, generic name, or pharma company.`;
  }

  grid.innerHTML = scored.slice(0, 48).map(({ m }) => {
    const isRx = (m.schedule || "").toUpperCase() === "RX";
    const imgBlock = m.image_url
      ? `<img class="med-img" src="${esc(m.image_url)}" alt="${esc(m.generic_name)}" loading="lazy" />`
      : `<div class="med-img">${esc((m.form || "Medicine").toUpperCase())} · INDIA</div>`;
    return `
      <article class="med-card">
        ${imgBlock}
        <div class="med-body">
          <div>
            <span class="badge ${isRx ? "rx" : "otc"}">${esc(m.schedule || "Verify Rx")}</span>
            <span class="badge">${esc(m.form || "form")}</span>
            ${m.india_only ? `<span class="badge ok">India</span>` : ""}
          </div>
          <h3>${esc(m.generic_name)}</h3>
          ${m.brand_india ? `<div class="muted">Common India brands: ${esc(m.brand_india)}</div>` : ""}
          ${m.manufacturer ? `<div class="muted">Manufacturer: ${esc(m.manufacturer)}</div>` : ""}
          <ul class="med-kv">
            <li><strong>Where used:</strong> ${esc(m.where_used || "Not listed")}</li>
            <li><strong>When used:</strong> ${esc(m.when_used || "Per physician advice")}</li>
            <li><strong>Why used:</strong> ${esc(m.why_used || "Not listed")}</li>
            <li><strong>Dosage parameters:</strong> ${esc(m.dosage_parameters || "Confirm dose with doctor")}</li>
          </ul>
          <div class="actions">
            <button class="btn-primary" type="button" data-find-med="${esc(m.generic_name)}">Find Nearby Pharmacy →</button>
            ${m.source_url ? `<a href="${esc(m.source_url)}" target="_blank" rel="noopener">Source</a>` : ""}
          </div>
        </div>
      </article>
    `;
  }).join("") || `<p class="muted">No medicines match this filter yet.</p>`;
}

["medFormFilter", "medRxFilter", "medSearch"].forEach((id) =>
  document.getElementById(id)?.addEventListener("input", renderMedicines)
);
document.getElementById("medGrid")?.addEventListener("click", (ev) => {
  if (!ev.target.closest("[data-find-med]")) return;
  document.getElementById("categoryFilter").value = "pharmacy";
  document.getElementById("searchBox").value = "";
  location.hash = "#map";
});

// -------- Triage & IndexedDB Report Processor --------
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
  db.transaction("uploads", "readwrite").objectStore("uploads").put({
    id: `upl_${Date.now()}`, name: file.name, status: "done", uploaded_at: new Date().toISOString(),
  });
  const countReq = db.transaction("uploads").objectStore("uploads").count();
  countReq.onsuccess = () => { document.getElementById("queueCount").textContent = `${countReq.result} files`; };
  let msg = "Stored locally in IndexedDB for doctor review.";
  if (file.type.startsWith("text/") || /\.(txt|csv)$/i.test(file.name)) {
    const lines = (await file.text()).split(/\r?\n/).filter(Boolean).slice(0, 6);
    msg = lines.length ? `Parsed ${lines.length} line(s): ${lines.map(esc).join(" | ")}` : "File is empty.";
  }
  out.innerHTML = `<strong>${esc(file.name)}</strong> · status: <code>done</code><br>${msg}`;
});

// -------- Care Calendar --------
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

// -------- Gemini Streaming Agent --------
const GEMINI_KEY_STORAGE = "dhanvantri_gemini_key";

function appendMsg(container, html, who) {
  const div = document.createElement("div");
  div.className = `msg ${who}`;
  div.innerHTML = html;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

function localReply(query) {
  const q = query.toLowerCase();
  const cat = q.includes("blood") ? "blood_bank" : q.includes("pharm") || q.includes("med") ? "pharmacy" : q.includes("lab") || q.includes("diag") ? "laboratory" : q.includes("hosp") ? "hospital" : null;
  if (cat) {
    const matches = allPlaces.filter((p) => p.category === cat && (!q.includes("wheelchair") || ["yes", "designated"].includes(p.wheelchair))).slice(0, 3);
    if (!matches.length) return `No matching <code>${cat}</code> records in the snapshot. Open <a href="#map">Care Map &amp; Directory</a> to browse all ${allPlaces.length} records.`;
    return `Found <strong>${matches.length}</strong> verified matches:<br>` + matches.map((m) => `• <strong>${esc(m.name)}</strong> (${esc(m.wheelchair || "not reported")})`).join("<br>") + `<br><a href="#map">Open Care Map &amp; Directory →</a>`;
  }
  return `I can search your verified Hyderabad snapshot, check emergency red flags, or navigate you to <a href="#medicines">Medicines</a>, <a href="#triage">Triage</a>, <a href="#profile">My Profile</a>, or <a href="#schedule">Care Calendar</a>.`;
}

function routeAgentAction(q) {
  const lower = q.toLowerCase();
  if (/open medicine|tablet|syrup|injection|painkiller|drug/.test(lower)) { location.hash = "#medicines"; return "Navigated to <strong>India Medicines Directory</strong>."; }
  if (/open profile|my report|doctor history|login|sign in/.test(lower)) { location.hash = "#profile"; return "Navigated to <strong>My Profile &amp; Medical History</strong>."; }
  if (/open calendar|schedule|reminder/.test(lower)) { location.hash = "#schedule"; return "Navigated to <strong>Care Calendar</strong>."; }
  if (/open triage|symptom|fever|check severity/.test(lower)) { location.hash = "#triage"; return "Navigated to <strong>Triage &amp; Report Processor</strong>."; }
  if (/open map|hospital|pharmacy|blood bank/.test(lower)) { location.hash = "#map"; return "Navigated to <strong>Care Map &amp; Directory</strong>."; }
  return "";
}

function updateAgentBadge() {
  const hasKey = Boolean(localStorage.getItem(GEMINI_KEY_STORAGE));
  const label = hasKey ? "Gemini Live Agent Active" : "Local Agent Mode";
  const b1 = document.getElementById("agentModeBadge");
  const b2 = document.getElementById("dashAgentBadge");
  if (b1) { b1.textContent = label; b1.className = hasKey ? "badge ok" : "badge"; }
  if (b2) { b2.textContent = hasKey ? "Gemini Live" : "Local Agent"; b2.className = hasKey ? "badge ok" : "badge"; }
}

document.getElementById("saveGeminiKeyBtn")?.addEventListener("click", () => {
  const val = document.getElementById("geminiKeyInput").value.trim();
  if (val) localStorage.setItem(GEMINI_KEY_STORAGE, val);
  else localStorage.removeItem(GEMINI_KEY_STORAGE);
  updateAgentBadge();
});

async function runAgentTurn(query, logEl) {
  const actionNote = routeAgentAction(query);
  if (/chest pain|breathing|bleeding|faint|unconscious|stroke|emergency/.test(query.toLowerCase())) {
    appendMsg(logEl, `<strong>PRIORITY 1 — EMERGENCY:</strong> Call <a href="tel:112">112</a> or <a href="tel:108">108</a> immediately. ${actionNote}`, "bot");
    return;
  }

  const key = localStorage.getItem(GEMINI_KEY_STORAGE);
  if (!key) {
    appendMsg(logEl, `${actionNote ? `${actionNote}<br>` : ""}${localReply(query)}`, "bot");
    return;
  }

  const model = document.getElementById("geminiModelSelect")?.value || "gemini-2.5-flash";
  const botEl = appendMsg(logEl, `${actionNote ? `${actionNote}<br>` : ""}<em>Thinking with ${esc(model)}...</em>`, "bot");
  const context = `You are Dhanvantri Care Agent for Hyderabad, India. Verified facilities: ${allPlaces.length}. India medicines loaded: ${allMedicines.length}. Prioritize: (1) emergencies 112/108, (2) doctor visit/triage, (3) navigation and medicine verification. Never prescribe new drugs or invent stock.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: `${context}\n\nUser: ${query}` }] }] }),
      }
    );
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let acc = "";
    let buf = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload).candidates?.[0]?.content?.parts?.[0]?.text || "";
          acc += chunk;
          botEl.innerHTML = `${actionNote ? `${actionNote}<br>` : ""}${esc(acc).replace(/\n/g, "<br>")}`;
          logEl.scrollTop = logEl.scrollHeight;
        } catch {}
      }
    }
    if (!acc) botEl.innerHTML = `${actionNote ? `${actionNote}<br>` : ""}No response from ${esc(model)}.`;
  } catch {
    botEl.innerHTML = `${actionNote ? `${actionNote}<br>` : ""}Gemini stream failed—using local agent.<br>${localReply(query)}`;
  }
}

function wireChat(formId, inputId, logId) {
  const log = document.getElementById(logId);
  if (!log) return;
  appendMsg(log, "Hi! I'm your Dhanvantri Care Agent. Ask to navigate tabs, find hospitals/pharmacies/blood banks, or check red-flag priorities.", "bot");
  document.getElementById(formId)?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = document.getElementById(inputId);
    const q = input.value.trim();
    if (!q) return;
    appendMsg(log, esc(q), "user");
    input.value = "";
    await runAgentTurn(q, log);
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
const getActiveEmail = () => localStorage.getItem(ACTIVE_USER_KEY) || "";
const profileKey = (email) => `dhanvantri_profile_${email.toLowerCase()}`;
const historyKey = (email) => `dhanvantri_history_${email.toLowerCase()}`;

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
      <div class="actions"><button type="button" data-del-idx="${idx}">Remove</button></div>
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
      id: `hist_${Date.now()}`, name: file.name, doctor: entry.doctor, status: "done", uploaded_at: new Date().toISOString(),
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
loadMedicines();
renderProfileState();
updateAgentBadge();