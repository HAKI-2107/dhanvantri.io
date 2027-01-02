const WORKER_URL = "https://dhanvantri-agent.krishnaindeevar123.workers.dev/";
let cfHistory = [];
let allPlaces = [];
let userPos = [17.385, 78.4867];
let routeLayer = null;
let medDebounce = null;
let authToken = localStorage.getItem("dhanvantri_token") || "";
let currentPatient = null;

// ─── Dark Mode ──────────────────────────────────────────────────────
if (localStorage.getItem("dhanvantri_dark") === "1") {
  document.body.classList.add("dark");
}
document.getElementById("darkModeBtn")?.addEventListener("click", () => {
  document.body.classList.toggle("dark");
  localStorage.setItem(
    "dhanvantri_dark",
    document.body.classList.contains("dark") ? "1" : "0"
  );
});

// ─── Map Setup ──────────────────────────────────────────────────────
const map = L.map("map").setView(userPos, 12);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);
const markersLayer = L.layerGroup().addTo(map);

// ─── Helpers ────────────────────────────────────────────────────────
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function authHeaders() {
  return {
    "Content-Type": "application/json",
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  };
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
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
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}

// ─── Hovering Left Sidebar Navigation ───────────────────────────────
function switchTab(tabName) {
  if (!document.getElementById(`panel-${tabName}`)) tabName = "dashboard";

  document.querySelectorAll(".sb-btn[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabName}`);
  });

  if (window.location.hash !== `#${tabName}`) {
    history.replaceState(null, "", `#${tabName}`);
  }
  if (tabName === "explorer") setTimeout(() => map.invalidateSize(), 150);
  if (tabName === "fitness") renderExercises();
  if (tabName === "diet") renderFoods();
}
window.switchTab = switchTab;

document.querySelectorAll(".sb-btn[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

window.addEventListener("hashchange", () => {
  const next = window.location.hash.replace("#", "") || "dashboard";
  switchTab(next);
});

// ─── 1. Hyderabad Facilities, Wheelchair & Ambulance Verification ─────
async function loadPlaces() {
  try {
    const res = await fetch(`${WORKER_URL}facilities?limit=1000`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allPlaces = data.facilities || [];
    window.allPlaces = allPlaces;

    const s = data.stats || {};
    const total = s.total ?? allPlaces.length;
    const govtCount = s.govt ?? allPlaces.filter((p) => p.source_kind === "telangana_govt").length;
    const osmCount = s.osm ?? total - govtCount;
    const wcCount = s.wc ?? allPlaces.filter((p) => ["yes", "designated"].includes(p.wheelchair)).length;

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
      `${total} Hyderabad care records live (${osmCount} OpenStreetMap, ${govtCount} Telangana Govt, ${wcCount} verified wheelchair accessible).`
    );
    renderPlaces();
  } catch (err) {
    console.error("Failed to load facilities:", err);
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
        return `
          <article class="place-card">
            <h3>${esc(p.name)}</h3>
            <div class="badges">
              <span class="badge">${esc(p.category)}</span>
              <span class="badge ${isGovt ? "govt" : "osm"}">${isGovt ? "Telangana Govt" : "OpenStreetMap"}</span>
            </div>
            <div><strong>Address:</strong> ${esc(p.address || "Not listed")}</div>
            <div><strong>Phone:</strong> ${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : "<em>Not listed</em>"}</div>
            ${p.registration_no ? `<div><strong>Reg. No:</strong> <code>${esc(p.registration_no)}</code></div>` : ""}
            <div>Wheelchair: <code>${esc(p.wheelchair || "Not reported")}</code> · Ramp: <code>${esc(p.ramp || "Not reported")}</code></div>
            <div class="actions">
              ${p.lat != null ? `<button type="button" class="route-btn" onclick="routeTo(${p.lat}, ${p.lng}, '${esc(p.name)}')">Shortest Route</button>` : ""}
              <button type="button" class="route-btn" style="background:#0f766e;" onclick="verifyFacility('${esc(p.id)}')">Verify Access</button>
              <a href="${googleMapsLink(p)}" target="_blank" rel="noopener" class="route-btn" style="background:#1d4e78;">Directions</a>
              <a href="tel:108" class="sos secondary" style="padding:5px 9px;font-size:0.78rem;">108 Ambulance</a>
            </div>
          </article>`;
      })
      .join("") || `<p class="muted">No matching records found.</p>`;
}
window.renderPlaces = renderPlaces;

window.verifyFacility = async (id) => {
  const wheelchair = prompt("Wheelchair accessible? Enter: yes / limited / no", "yes");
  if (!wheelchair) return;
  const ramp = prompt("Ramp available? Enter: yes / no", "yes");
  const ambulance = prompt("Ambulance bay available? Enter: yes / no", "yes");
  try {
    const res = await fetch(`${WORKER_URL}facilities/verify`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ facility_id: id, wheelchair, ramp, ambulance }),
    });
    if (res.ok) {
      alert("Accessibility verification saved to Cloudflare D1!");
      loadPlaces();
    }
  } catch (err) {
    alert("Could not save verification: " + err.message);
  }
};

window.routeTo = async (lat, lng, name) => {
  const info = document.getElementById("routeInfo");
  if (info) info.textContent = `Calculating shortest road route to ${name}...`;
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${userPos[1]},${userPos[0]};${lng},${lat}?overview=full&geometries=geojson`;
    const data = await (await fetch(url)).json();
    const route = data.routes?.[0];
    if (!route) return;
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer = L.geoJSON(route.geometry, {
      style: { color: "#0f766e", weight: 5 },
    }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
    if (info) {
      info.innerHTML = `Shortest driving route to <strong>${esc(name)}</strong>: ${(route.distance / 1000).toFixed(2)} km (~${Math.round(route.duration / 60)} min).`;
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

// ─── 2. Medicines (India) — Live Cloudflare D1 (MEDS_DB) ────────────
async function searchMedicinesFromDB() {
  const meta = document.getElementById("medMeta");
  const list = document.getElementById("medList");
  const q = (document.getElementById("medSearchBox")?.value || "").trim();
  const form = (document.getElementById("medTypeFilter")?.value || "all").toLowerCase();
  if (!meta || !list) return;

  meta.textContent = q
    ? `Searching D1 medicines database for "${q}"...`
    : "Loading sample medicines from Cloudflare D1...";

  try {
    const res = await fetch(
      `${WORKER_URL}medicines?q=${encodeURIComponent(q)}&form=${encodeURIComponent(form)}&limit=24`
    );
    const data = await res.json();
    const meds = data.medicines || [];
    meta.textContent = `Showing ${meds.length} result(s) from live Cloudflare D1 database.`;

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

// ─── 3. Diagnostics & Triage Backend (D1) ───────────────────────────
async function loadDiagnostics() {
  try {
    const data = await (
      await fetch(`${WORKER_URL}diagnostics`, { headers: authHeaders() })
    ).json();
    const box = document.getElementById("diagHistory");
    if (!box) return;
    box.innerHTML = (data.diagnostics || [])
      .map(
        (d) =>
          `<div class="report-item"><span><strong>${esc(d.title)}</strong> (${esc((d.created_at || "").slice(0, 10))})</span><span>${d.severity ? `Sev ${d.severity}/10` : esc(d.file_type || "report")}</span></div>`
      )
      .join("");
  } catch {}
}

document.getElementById("evalBtn")?.addEventListener("click", async () => {
  const sev = Number(document.getElementById("severityScore")?.value || 0);
  const temp = parseFloat(document.getElementById("tempF")?.value);
  const flags = [...document.querySelectorAll(".redflag:checked")].map((el) => el.value);
  const out = document.getElementById("triageOut");
  if (!out) return;

  const urgent = flags.length > 0 || sev >= 8 || (!Number.isNaN(temp) && temp >= 103);
  out.className = urgent ? "callout urgent" : sev >= 5 ? "callout warn" : "callout";
  out.innerHTML = urgent
    ? `<strong>High-priority escalation:</strong> Call <strong>112</strong> or <strong>108</strong> immediately.`
    : sev >= 5
    ? `<strong>Prompt doctor / diagnostic visit advised:</strong> Book an in-person check today.`
    : `<strong>Routine monitoring:</strong> Rest, stay hydrated, and monitor symptoms.`;

  await fetch(`${WORKER_URL}diagnostics`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      title: "Triage Check",
      severity: sev,
      temp_f: Number.isNaN(temp) ? null : temp,
      red_flags: flags,
      ai_summary: out.textContent,
    }),
  });
  loadDiagnostics();
});

document.getElementById("processBtn")?.addEventListener("click", async () => {
  const title = document.getElementById("diagTitle")?.value.trim() || "Diagnostic Report";
  const file = document.getElementById("mediaInput")?.files?.[0];
  await fetch(`${WORKER_URL}diagnostics`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      title,
      file_type: file?.type || "report",
      notes: file?.name || "Uploaded report",
    }),
  });
  document.getElementById("processorOut").textContent = `Saved "${title}" to D1 diagnostics backend.`;
  loadDiagnostics();
});

// ─── 4. Adaptive Fitness & Sports Library + Videos ──────────────────
const EXERCISES = [
  { name: "Seated Arm Circles & Band Press", cat: "seated", ability: "wheelchair", sets: "3 × 12 reps (60s rest)", cal: 80, video: "https://www.youtube.com/results?search_query=seated+wheelchair+upper+body+workout" },
  { name: "Chair Yoga & Deep Breathing", cat: "yoga", ability: "wheelchair", sets: "15 mins gentle flow", cal: 60, video: "https://www.youtube.com/results?search_query=chair+yoga+for+beginners" },
  { name: "Dumbbell Goblet Squats", cat: "weights", ability: "general", sets: "3 × 10 reps (90s rest)", cal: 140, video: "https://www.youtube.com/results?search_query=dumbbell+goblet+squat+form" },
  { name: "Push-Ups (Wall / Knee / Standard)", cat: "weights", ability: "general", sets: "3 × 8–12 reps", cal: 95, video: "https://www.youtube.com/results?search_query=proper+pushup+form+progression" },
  { name: "Badminton Footwork & Rally", cat: "sports", ability: "athlete", sets: "3 × 10 min games", cal: 280, video: "https://www.youtube.com/results?search_query=badminton+footwork+training+beginners" },
  { name: "Cricket Net Batting & Fielding", cat: "sports", ability: "athlete", sets: "40 mins session", cal: 240, video: "https://www.youtube.com/results?search_query=cricket+batting+warmup+drills" },
  { name: "Swimming (Freestyle / Water Walk)", cat: "sports", ability: "low_impact", sets: "20–30 mins steady pace", cal: 220, video: "https://www.youtube.com/results?search_query=low+impact+swimming+workout" },
  { name: "Brisk Walking (Zone 2)", cat: "cardio", ability: "cardiac", sets: "25–30 mins daily", cal: 130, video: "https://www.youtube.com/results?search_query=brisk+walking+heart+health+form" },
  { name: "Surya Namaskar (Sun Salutation)", cat: "yoga", ability: "general", sets: "6 rounds (45s rest)", cal: 110, video: "https://www.youtube.com/results?search_query=surya+namaskar+step+by+step" },
];

function renderExercises() {
  const ab = document.getElementById("fitAbility")?.value || "general";
  const cat = document.getElementById("fitCategory")?.value || "all";
  const list = EXERCISES.filter(
    (e) =>
      (cat === "all" || e.cat === cat) &&
      (ab === "general" || e.ability === ab || e.ability === "general")
  );
  const el = document.getElementById("exerciseList");
  if (!el) return;
  el.innerHTML = list
    .map(
      (e) => `
    <article class="place-card">
      <h3>${esc(e.name)}</h3>
      <div class="muted">${esc(e.cat)} · <strong>${esc(e.sets)}</strong></div>
      <div>Est. burn: ~${e.cal} kcal</div>
      <div class="actions">
        <a href="${e.video}" target="_blank" rel="noopener" class="route-btn">▶ How-to Video</a>
        <button type="button" class="route-btn" style="background:#0f766e;" onclick="logExercise('${esc(e.name)}', ${e.cal})">+ Log</button>
      </div>
    </article>`
    )
    .join("");
}

window.logExercise = async (name, cal) => {
  await fetch(`${WORKER_URL}fitness`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ activity: name, duration_min: 20, calories_burned: cal }),
  });
  loadFitnessLogs();
};

async function loadFitnessLogs() {
  try {
    const data = await (
      await fetch(`${WORKER_URL}fitness`, { headers: authHeaders() })
    ).json();
    const box = document.getElementById("fitLogsList");
    if (!box) return;
    box.innerHTML = (data.logs || [])
      .map(
        (l) =>
          `<div class="report-item"><span><strong>${esc(l.activity)}</strong> (${l.duration_min} min)</span><span>${l.calories_burned} kcal</span></div>`
      )
      .join("");
  } catch {}
}

document.getElementById("fitLogBtn")?.addEventListener("click", async () => {
  await fetch(`${WORKER_URL}fitness`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      activity: document.getElementById("fitLogName").value || "Workout",
      duration_min: document.getElementById("fitLogDur").value || 0,
      calories_burned: document.getElementById("fitLogCal").value || 0,
    }),
  });
  loadFitnessLogs();
});

["fitAbility", "fitCategory"].forEach((id) =>
  document.getElementById(id)?.addEventListener("input", renderExercises)
);

// ─── 5. Indian Household Foods & Diet Calorie Tracker ───────────────
const INDIAN_FOODS = [
  { name: "Idli (2 pcs) + Sambar", region: "South India", type: "veg", cal: 190, prot: 6 },
  { name: "Plain Dosa + Chutney", region: "South India", type: "veg", cal: 210, prot: 5 },
  { name: "Poha with Peanuts", region: "West/Central India", type: "veg", cal: 250, prot: 6 },
  { name: "Whole Wheat Roti (2 pcs)", region: "North India", type: "diabetic", cal: 200, prot: 6 },
  { name: "Dal Tadka (1 bowl)", region: "Pan-India", type: "diabetic", cal: 180, prot: 9 },
  { name: "Rajma Chawal (1 plate)", region: "North India", type: "veg", cal: 340, prot: 12 },
  { name: "Moong Dal Khichdi (1 bowl)", region: "Pan-India", type: "diabetic", cal: 230, prot: 10 },
  { name: "Paneer Bhurji (1 bowl)", region: "North India", type: "veg", cal: 260, prot: 16 },
  { name: "Curd Rice (1 bowl)", region: "South India", type: "veg", cal: 240, prot: 7 },
  { name: "Boiled Eggs (2 pcs)", region: "Pan-India", type: "egg", cal: 155, prot: 13 },
  { name: "Egg Bhurji (2 eggs)", region: "Pan-India", type: "egg", cal: 210, prot: 14 },
  { name: "Chicken Curry (1 bowl)", region: "Pan-India", type: "nonveg", cal: 280, prot: 24 },
  { name: "Fish Curry (Bengali/Coastal)", region: "East/South India", type: "nonveg", cal: 250, prot: 22 },
  { name: "Upma (1 bowl)", region: "South India", type: "veg", cal: 220, prot: 5 },
  { name: "Ragi Mudde / Finger Millet Ball", region: "South India", type: "diabetic", cal: 160, prot: 4 },
  { name: "Bajra Roti + Sabzi", region: "West/North India", type: "diabetic", cal: 220, prot: 6 },
  { name: "Dhokla (3 pcs)", region: "West India", type: "veg", cal: 150, prot: 6 },
  { name: "Chana Masala (1 bowl)", region: "North India", type: "diabetic", cal: 240, prot: 11 },
  { name: "Sprouts Chaat (1 bowl)", region: "Pan-India", type: "diabetic", cal: 130, prot: 9 },
  { name: "Masala Chai (1 cup, less sugar)", region: "Pan-India", type: "veg", cal: 70, prot: 2 },
];

let userTargets = { calorie_target: 2000, protein_target_g: 65, water_target_l: 2.5, diet_pref: "all" };

function renderFoods() {
  const pref = document.getElementById("tgtDiet")?.value || "all";
  const q = (document.getElementById("foodSearch")?.value || "").toLowerCase();
  const list = INDIAN_FOODS.filter(
    (f) =>
      (pref === "all" || f.type === pref) &&
      (!q || `${f.name} ${f.region} ${f.type}`.toLowerCase().includes(q))
  );
  const el = document.getElementById("foodCatalog");
  if (!el) return;
  el.innerHTML =
    list
      .map(
        (f) => `
    <article class="place-card">
      <h3>${esc(f.name)}</h3>
      <div class="muted">${esc(f.region)} · ${esc(f.type)}</div>
      <div><strong>${f.cal} kcal</strong> · ${f.prot} g protein</div>
      <div class="actions">
        <button type="button" class="route-btn" style="background:#0f766e;" onclick="logFood('${esc(f.name)}','${esc(f.region)}','${esc(f.type)}',${f.cal},${f.prot})">+ Log Meal</button>
      </div>
    </article>`
      )
      .join("") || `<p class="muted">No matching foods found.</p>`;
}

window.logFood = async (name, region, type, cal, prot) => {
  await fetch(`${WORKER_URL}diet`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      food_name: name,
      region,
      diet_type: type,
      servings: 1,
      calories: cal,
      protein_g: prot,
    }),
  });
  loadDietData();
};

async function loadDietData() {
  try {
    const data = await (
      await fetch(`${WORKER_URL}diet`, { headers: authHeaders() })
    ).json();
    if (data.targets) {
      userTargets = data.targets;
      const setV = (id, v) => {
        const e = document.getElementById(id);
        if (e && v != null) e.value = v;
      };
      setV("tgtCal", userTargets.calorie_target);
      setV("tgtProt", userTargets.protein_target_g);
      setV("tgtWater", userTargets.water_target_l);
      setV("tgtDiet", userTargets.diet_pref || "all");
    }
    const logs = data.logs || [];
    const totalCal = logs.reduce((s, x) => s + (Number(x.calories) || 0), 0);
    const totalProt = logs.reduce((s, x) => s + (Number(x.protein_g) || 0), 0);

    document.getElementById("calSummary").textContent = `${totalCal} / ${userTargets.calorie_target || 2000} kcal today`;
    document.getElementById("protSummary").textContent = `${totalProt} / ${userTargets.protein_target_g || 65} g protein`;
    document.getElementById("calProgress").style.width = `${Math.min((totalCal / (userTargets.calorie_target || 2000)) * 100, 100)}%`;

    document.getElementById("foodLogsList").innerHTML =
      logs
        .map(
          (l) =>
            `<div class="report-item"><span><strong>${esc(l.food_name)}</strong> (${esc(l.region)})</span><span>${l.calories} kcal · ${l.protein_g} g</span></div>`
        )
        .join("") || `<div class="muted">No meals logged yet.</div>`;
  } catch {}
}

document.getElementById("saveTargetBtn")?.addEventListener("click", async () => {
  await fetch(`${WORKER_URL}diet`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({
      calorie_target: Number(document.getElementById("tgtCal").value) || 2000,
      protein_target_g: Number(document.getElementById("tgtProt").value) || 65,
      water_target_l: Number(document.getElementById("tgtWater").value) || 2.5,
      diet_pref: document.getElementById("tgtDiet").value || "all",
    }),
  });
  loadDietData();
  renderFoods();
});

["tgtDiet", "foodSearch"].forEach((id) =>
  document.getElementById(id)?.addEventListener("input", renderFoods)
);

// ─── 6. Care Calendar (.ics, Google, Microsoft) ─────────────────────
const toUtcStamp = (dt) => dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
document.getElementById("addSchedBtn")?.addEventListener("click", () => {
  const title = document.getElementById("schedTitle")?.value.trim();
  const rawStart = document.getElementById("schedStart")?.value;
  const list = document.getElementById("schedList");
  if (!title || !rawStart || !list) return;
  const start = new Date(rawStart);
  const end = new Date(start.getTime() + 30 * 60000);
  const gUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toUtcStamp(start)}/${toUtcStamp(end)}&ctz=Asia/Kolkata`;
  const mUrl = `https://outlook.live.com/calendar/0/deeplink/compose?subject=${encodeURIComponent(title)}&startdt=${encodeURIComponent(start.toISOString())}&enddt=${encodeURIComponent(end.toISOString())}`;
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART:${toUtcStamp(start)}\r\nDTEND:${toUtcStamp(end)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const icsUrl = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const li = document.createElement("li");
  li.innerHTML = `<span><strong>${esc(title)}</strong> — ${esc(start.toLocaleString())}</span><span><a href="${gUrl}" target="_blank" rel="noopener">Google</a> · <a href="${mUrl}" target="_blank" rel="noopener">Outlook</a> · <a href="${icsUrl}" download="care.ics">.ics</a></span>`;
  list.appendChild(li);
});

// ─── 7. Multilingual Voice Agent + Live Video-Call Overlay ──────────
function getSelectedLang() {
  return document.getElementById("agentLang")?.value || "en-IN";
}

function speakText(text) {
  if (!("speechSynthesis" in window) || !text) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = getSelectedLang();
  const orb = document.getElementById("aiOrb");
  utter.onstart = () => orb?.classList.add("speaking");
  utter.onend = () => orb?.classList.remove("speaking");
  window.speechSynthesis.speak(utter);
}

function executeAppAction(action) {
  if (!action?.type) return;
  if (action.type === "navigate_tab" && action.tab) switchTab(action.tab);
  if (action.type === "search_facilities") {
    switchTab("explorer");
    if (action.category) document.getElementById("categoryFilter").value = action.category;
    document.getElementById("wheelchairOnly").checked = Boolean(action.wheelchair_only);
    if (action.query) document.getElementById("searchBox").value = action.query;
    renderPlaces();
  }
  if (action.type === "run_triage_check") {
    switchTab("triage");
    if (action.severity) document.getElementById("severityScore").value = action.severity;
    if (action.temp_f) document.getElementById("tempF").value = action.temp_f;
    document.getElementById("evalBtn")?.click();
  }
  if (action.type === "add_calendar_reminder") {
    switchTab("schedule");
    document.getElementById("schedTitle").value = action.title || "Care reminder";
    const dt = new Date(Date.now() + (action.hours_from_now || 4) * 3600000);
    document.getElementById("schedStart").value = new Date(
      dt.getTime() - dt.getTimezoneOffset() * 60000
    )
      .toISOString()
      .slice(0, 16);
    document.getElementById("addSchedBtn")?.click();
  }
}

async function askAgent(userText, { speakReply = false, captionEl = null } = {}) {
  const lang = getSelectedLang();
  const res = await fetch(WORKER_URL, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      message: `${userText} (Please respond concisely in language code: ${lang})`,
      history: cfHistory.slice(-8),
      appState: {
        activeTab: document.querySelector(".sb-btn.active")?.dataset?.tab || "dashboard",
        loadedPlaces: allPlaces.length,
      },
    }),
  });
  const data = await res.json();
  const reply = extractSafeReply(data.reply) || "I'm here with you—how can I help?";
  cfHistory.push({ role: "user", content: userText }, { role: "assistant", content: reply });
  if (data.action) executeAppAction(data.action);
  if (captionEl) captionEl.textContent = reply;
  if (speakReply || document.getElementById("autoSpeakChk")?.checked) speakText(reply);
  return reply;
}

function listenOnce(onText, btnEl) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    alert("Speech recognition is not supported in this browser. Try Chrome or Edge.");
    return;
  }
  const rec = new SpeechRec();
  rec.lang = getSelectedLang();
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  btnEl?.classList.add("listening");
  rec.onresult = (e) => {
    const transcript = e.results?.[0]?.[0]?.transcript || "";
    if (transcript) onText(transcript);
  };
  rec.onend = () => btnEl?.classList.remove("listening");
  rec.onerror = () => btnEl?.classList.remove("listening");
  rec.start();
}

document.getElementById("chatSendBtn")?.addEventListener("click", async () => {
  const input = document.getElementById("chatInput");
  const log = document.getElementById("chatMessages");
  const text = input?.value.trim();
  if (!text || !log) return;
  input.value = "";

  const uDiv = document.createElement("div");
  uDiv.className = "msg user";
  uDiv.textContent = text;
  log.appendChild(uDiv);

  const bDiv = document.createElement("div");
  bDiv.className = "msg bot";
  bDiv.textContent = "Thinking...";
  log.appendChild(bDiv);
  log.scrollTop = log.scrollHeight;

  try {
    bDiv.textContent = await askAgent(text);
  } catch {
    bDiv.textContent = "Connection issue. For emergencies please call 112 or 108 immediately.";
  }
  log.scrollTop = log.scrollHeight;
});

document.getElementById("chatInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    document.getElementById("chatSendBtn")?.click();
  }
});

document.getElementById("voiceToggleBtn")?.addEventListener("click", (e) => {
  listenOnce((spoken) => {
    const input = document.getElementById("chatInput");
    if (input) input.value = spoken;
    document.getElementById("chatSendBtn")?.click();
  }, e.currentTarget);
});

// Live Camera Video-Call Overlay
let camStream = null;
document.getElementById("startVideoCallBtn")?.addEventListener("click", async () => {
  const modal = document.getElementById("videoCallModal");
  const video = document.getElementById("userCam");
  modal?.classList.remove("hidden");
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (video) video.srcObject = camStream;
  } catch {
    document.getElementById("callCaption").textContent =
      "Camera unavailable—voice consultation is still active. Tap Speak.";
  }
});

document.getElementById("callSpeakBtn")?.addEventListener("click", (e) => {
  const caption = document.getElementById("callCaption");
  caption.textContent = "Listening...";
  listenOnce(async (spoken) => {
    caption.textContent = `You: "${spoken}" — thinking...`;
    try {
      await askAgent(spoken, { speakReply: true, captionEl: caption });
    } catch {
      caption.textContent = "Connection issue. Call 112 / 108 for emergencies.";
    }
  }, e.currentTarget);
});

document.getElementById("endVideoCallBtn")?.addEventListener("click", () => {
  document.getElementById("videoCallModal")?.classList.add("hidden");
  window.speechSynthesis?.cancel();
  if (camStream) {
    camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
});

// ─── 8. Patient Auth, Profile Picture & Health Chart Drawer ─────────
function updateHealthChart(hCm, wKg) {
  const txt = document.getElementById("bmiText");
  const marker = document.getElementById("bmiMarker");
  const h = parseFloat(hCm);
  const w = parseFloat(wKg);
  if (!h || !w) {
    if (txt) txt.textContent = "Add height & weight to calculate BMI.";
    if (marker) marker.style.display = "none";
    return;
  }
  const bmi = w / ((h / 100) ** 2);
  const cat = bmi < 18.5 ? "Underweight" : bmi < 25 ? "Normal" : bmi < 30 ? "Overweight" : "Obese";
  if (txt) txt.innerHTML = `BMI <strong>${bmi.toFixed(1)}</strong> (${cat}) · ${h} cm / ${w} kg`;
  if (marker) {
    marker.style.left = `${Math.min(Math.max(((bmi - 14) / 26) * 100, 2), 98)}%`;
    marker.style.display = "block";
  }
}

function renderPatientUI(patient, reports = []) {
  currentPatient = patient;
  const gate = document.getElementById("authGate");
  if (!patient) {
    gate?.classList.remove("hidden");
    return;
  }
  gate?.classList.add("hidden");

  const fabName = document.getElementById("fabName");
  if (fabName) fabName.textContent = patient.full_name || "Patient";
  const av = document.getElementById("fabAvatar");
  const dp = document.getElementById("drawerPhoto");
  if (patient.photo_base64) {
    if (av) av.outerHTML = `<img id="fabAvatar" src="${patient.photo_base64}" alt="Avatar" />`;
    if (dp) {
      dp.src = patient.photo_base64;
      dp.style.display = "block";
    }
  }

  const setV = (id, v) => {
    const e = document.getElementById(id);
    if (e) e.value = v ?? "";
  };
  setV("pfAge", patient.age);
  setV("pfHeight", patient.height_cm);
  setV("pfWeight", patient.weight_kg);
  setV("pfBlood", patient.blood_group);
  setV("pfAllergies", patient.allergies);
  setV("pfChronic", patient.chronic_conditions);
  setV("pfMeds", patient.current_medications);
  setV("pfHistory", patient.medical_history);
  updateHealthChart(patient.height_cm, patient.weight_kg);

  const rList = document.getElementById("reportsList");
  if (rList) {
    rList.innerHTML =
      reports
        .map(
          (r) =>
            `<div class="report-item"><span><strong>${esc(r.title)}</strong></span>${
              r.file_base64
                ? `<a href="${r.file_base64}" download="${esc(r.title)}">View</a>`
                : ""
            }</div>`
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

document.getElementById("profileFab")?.addEventListener("click", () => {
  document.getElementById("profileDrawer")?.classList.add("open");
});
document.getElementById("closeDrawerBtn")?.addEventListener("click", () => {
  document.getElementById("profileDrawer")?.classList.remove("open");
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
    m.style.display = "block";
    m.textContent = data.error || "Login failed";
    return;
  }
  authToken = data.token;
  localStorage.setItem("dhanvantri_token", authToken);
  renderPatientUI(data.patient);
  loadProfileFromDB();
  loadDiagnostics();
  loadFitnessLogs();
  loadDietData();
});

document.getElementById("signupForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await fetch(`${WORKER_URL}auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      full_name: document.getElementById("suName").value,
      email: document.getElementById("suEmail").value,
      password: document.getElementById("suPass").value,
      phone: document.getElementById("suPhone").value,
      age: document.getElementById("suAge").value,
      height_cm: document.getElementById("suHeight").value,
      weight_kg: document.getElementById("suWeight").value,
      blood_group: document.getElementById("suBlood").value,
      allergies: document.getElementById("suAllergies").value,
      chronic_conditions: document.getElementById("suChronic").value,
      medical_history: document.getElementById("suHistory").value,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const m = document.getElementById("authMsg");
    m.style.display = "block";
    m.textContent = data.error || "Enrollment failed";
    return;
  }
  authToken = data.token;
  localStorage.setItem("dhanvantri_token", authToken);
  renderPatientUI(data.patient);
});

async function loadProfileFromDB() {
  if (!authToken) {
    renderPatientUI(null);
    return;
  }
  try {
    const res = await fetch(`${WORKER_URL}profile`, { headers: authHeaders() });
    if (!res.ok) {
      localStorage.removeItem("dhanvantri_token");
      authToken = "";
      renderPatientUI(null);
      return;
    }
    const data = await res.json();
    renderPatientUI(data.patient, data.reports || []);
  } catch {}
}

document.getElementById("saveProfileBtn")?.addEventListener("click", async () => {
  let photo = currentPatient?.photo_base64 || null;
  const pFile = document.getElementById("photoUpload")?.files?.[0];
  if (pFile) photo = await fileToDataUrl(pFile);
  const res = await fetch(`${WORKER_URL}profile`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({
      age: document.getElementById("pfAge").value,
      height_cm: document.getElementById("pfHeight").value,
      weight_kg: document.getElementById("pfWeight").value,
      blood_group: document.getElementById("pfBlood").value,
      allergies: document.getElementById("pfAllergies").value,
      chronic_conditions: document.getElementById("pfChronic").value,
      current_medications: document.getElementById("pfMeds").value,
      medical_history: document.getElementById("pfHistory").value,
      photo_base64: photo,
    }),
  });
  if (res.ok) {
    document.getElementById("profileMsg").textContent = "Saved to D1 database!";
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
  await fetch(`${WORKER_URL}profile/reports`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      title: document.getElementById("reportTitle").value.trim() || file.name,
      file_type: file.type,
      file_base64: b64,
    }),
  });
  document.getElementById("reportTitle").value = "";
  document.getElementById("reportFile").value = "";
  loadProfileFromDB();
});

document.getElementById("logoutBtn")?.addEventListener("click", () => {
  localStorage.removeItem("dhanvantri_token");
  authToken = "";
  document.getElementById("profileDrawer")?.classList.remove("open");
  renderPatientUI(null);
});

// ─── Boot ───────────────────────────────────────────────────────────
switchTab(window.location.hash.replace("#", "") || "dashboard");
loadPlaces();
searchMedicinesFromDB();
loadProfileFromDB();
loadDiagnostics();
loadFitnessLogs();
loadDietData();
renderExercises();
renderFoods();