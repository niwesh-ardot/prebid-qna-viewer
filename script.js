/* =========================================================
   ARDOT Pre-Bid Q&A Decision History Viewer
   Single CSV source: ./data/PreBid-Q&A.csv
   Filters: Search + Category + Status + Year + Month
   Summary: Q -> Actions -> Resolution -> Key Numbers -> References
   ========================================================= */

const CSV_PATH = "./data/PreBid-Q&A.csv";

/* ---------- DOM ---------- */
const elNotice = document.getElementById("notice");

const elSearch = document.getElementById("search");
const elFilterCategory = document.getElementById("filterCategory");
const elFilterStatus = document.getElementById("filterStatus");

const elFilterYear = document.getElementById("filterYear");
const elFilterMonth = document.getElementById("filterMonth");
const elClearDates = document.getElementById("clearDates");

const elCaseList = document.getElementById("caseList");
const elSummary = document.getElementById("summaryPane");
const elTimeline = document.getElementById("timelinePane");

const elCountChip = document.getElementById("countChip");
const elProjectChip = document.getElementById("projectChip");
const elActiveChipWrap = document.getElementById("activeChipWrap");

const elKpiTotal = document.getElementById("kpiTotal");
const elKpiResolved = document.getElementById("kpiResolved");
const elKpiPlan = document.getElementById("kpiPlan");
const elKpiAddendum = document.getElementById("kpiAddendum");

/* ---------- STATE ---------- */
let CASES = [];
let activeId = null;

/* ---------- HELPERS ---------- */
function safeTrim(v){
  return (v === null || v === undefined) ? "" : String(v).trim();
}

function showNotice(msg){
  if (!elNotice) return;
  if (!msg){
    elNotice.style.display = "none";
    elNotice.textContent = "";
    return;
  }
  elNotice.style.display = "block";
  elNotice.textContent = msg;
}

function escapeHtml(str){
  const s = safeTrim(str);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function slugify(s){
  return safeTrim(s)
    .toLowerCase()
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 90);
}

/* Letting date is typically m/d/yyyy in your CSV */
function parseLettingDate(dateStr){
  const s = safeTrim(dateStr);
  if (!s) return null;

  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;

  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);

  if (!Number.isFinite(year)) return null;
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;

  return { year, month, day };
}

function normalizeYesNoTbd(v){
  const s = safeTrim(v);
  if (!s) return "Unknown";
  const up = s.toUpperCase();
  if (up === "YES") return "Yes";
  if (up === "NO") return "No";
  if (up === "TBD") return "TBD";
  return s;
}

/* If Resolution exists => Resolved, else TBD if addendum TBD, else Open */
function inferStatus(row){
  const resolution = safeTrim(row["Resolution"]);
  const add = normalizeYesNoTbd(row["Addendum Needed?"]);
  if (resolution) return "Resolved";
  if (add === "TBD") return "TBD";
  return "Open";
}

function splitBullets(s){
  const raw = safeTrim(s);
  if (!raw) return [];

  const lines = raw.split(/\r?\n/g).map(x => safeTrim(x)).filter(Boolean);
  if (lines.length > 1) return lines;

  if (raw.includes(";")) return raw.split(";").map(x => safeTrim(x)).filter(Boolean);
  if (raw.includes(" | ")) return raw.split(" | ").map(x => safeTrim(x)).filter(Boolean);

  return [raw];
}

/* Timeline event parsing: "when — who did what" (best-effort) */
function parseTimelineEvent(s){
  const raw = safeTrim(s);
  if (!raw) return null;

  const parts = raw.split("—").map(x => safeTrim(x));
  if (parts.length >= 2){
    const when = parts[0];
    const rest = parts.slice(1).join(" ");
    const { who, what } = splitWhoWhat(rest);
    return { when, who, what };
  }

  return { when: "Unknown", who: "Update", what: raw };
}

function splitWhoWhat(rest){
  const r = safeTrim(rest);
  if (!r) return { who: "Update", what: "" };

  const verbs = [
    "reviewed","forwarded","confirmed","concurred","replied","asked","provided",
    "updated","submitted","concluded","sent","attached","stated","requested",
    "clarified","resolved","issued","drafted","created","shared","noted","routed"
  ];
  const re = new RegExp(`^(.*?)(\\s+(${verbs.join("|")})\\b.*)$`, "i");
  const m = r.match(re);
  if (m) return { who: safeTrim(m[1]), what: safeTrim(m[2]) };

  return { who: "Update", what: r };
}

/* Robust CSV parsing (quotes/commas/newlines safe) */
function parseCSV(text){
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++){
    const c = text[i];
    const next = text[i + 1];

    if (c === '"'){
      if (inQuotes && next === '"'){
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && c === ","){
      row.push(field);
      field = "";
      continue;
    }

    if (!inQuotes && (c === "\n" || c === "\r")){
      if (c === "\r" && next === "\n") i++;
      row.push(field);
      field = "";

      const isEmpty = row.every(x => safeTrim(x) === "");
      if (!isEmpty) rows.push(row);

      row = [];
      continue;
    }

    field += c;
  }

  if (field.length || row.length){
    row.push(field);
    const isEmpty = row.every(x => safeTrim(x) === "");
    if (!isEmpty) rows.push(row);
  }

  if (!rows.length) return [];
  const header = rows[0].map(h => safeTrim(h));
  const out = [];

  for (let r = 1; r < rows.length; r++){
    const obj = {};
    for (let c = 0; c < header.length; c++){
      obj[header[c]] = (rows[r][c] === undefined) ? "" : rows[r][c];
    }
    out.push(obj);
  }
  return out;
}

/* Map CSV rows into case objects (your schema) */
function rowsToCases(rows){
  return rows.map((row, idx) => {
    const jobNumber = safeTrim(row["Job Number"]) || "Unknown";
    const lettingDate = safeTrim(row["Letting Date"]) || "Unknown";
    const contractor = safeTrim(row["Contractor"]) || "Unknown";

    const topicHeadline = safeTrim(row["Topic"]) || `Case ${idx + 1}`;
    const category = safeTrim(row["Contractor Question Category"]) || "Uncategorized";

    const question = safeTrim(row["Contractor Question"]);
    const actions = safeTrim(row["ARDOT Review Actions"]);
    const resolution = safeTrim(row["Resolution"]);

    const forwardedForReview = safeTrim(row["Forwarded for review"]);
    const planChange = normalizeYesNoTbd(row["Plan Change Needed?"]);
    const addendum = normalizeYesNoTbd(row["Addendum Needed?"]);

    const keyNumbers = safeTrim(row["Key Numbers"]);
    const references = safeTrim(row["References"]);

    const status = inferStatus(row);
    const lettingParts = parseLettingDate(lettingDate);

    // Timeline event 1..5
    const timelineCols = Object.keys(row)
      .filter(k => k.toLowerCase().startsWith("timeline event"))
      .sort((a, b) => {
        const na = Number(a.match(/\d+/)?.[0] || 0);
        const nb = Number(b.match(/\d+/)?.[0] || 0);
        return na - nb;
      });

    const timeline = timelineCols.map(k => parseTimelineEvent(row[k])).filter(Boolean);

    const id = `${jobNumber}-${slugify(topicHeadline)}-${idx + 1}`;

    return {
      id,
      jobNumber,
      lettingDate,
      lettingParts,
      contractor,
      topicHeadline,
      category,
      status,
      forwardedForReview,
      planChange,
      addendum,
      keyNumbers,
      references,
      questionLines: splitBullets(question),
      actionLines: splitBullets(actions),
      resolutionLines: splitBullets(resolution),
      timeline
    };
  });
}

/* ---------- FILTERS ---------- */
function matchesDateFilters(c){
  const ySel = safeTrim(elFilterYear?.value);
  const mSel = safeTrim(elFilterMonth?.value);

  if (!ySel && !mSel) return true;
  if (!c.lettingParts) return false;

  const { year, month } = c.lettingParts;

  if (ySel && year !== Number(ySel)) return false;
  if (mSel && month !== Number(mSel)) return false;

  return true;
}

function matchesFilters(c){
  const q = safeTrim(elSearch?.value).toLowerCase();
  const cat = safeTrim(elFilterCategory?.value);
  const st = safeTrim(elFilterStatus?.value);

  const hay = [
    c.jobNumber, c.lettingDate, c.contractor,
    c.topicHeadline, c.category, c.status,
    c.forwardedForReview, c.keyNumbers, c.references,
    ...(c.questionLines || []),
    ...(c.actionLines || []),
    ...(c.resolutionLines || [])
  ].join(" ").toLowerCase();

  const okQ = !q || hay.includes(q);
  const okCat = !cat || c.category === cat;
  const okSt = !st || c.status === st;
  const okDate = matchesDateFilters(c);

  return okQ && okCat && okSt && okDate;
}

/* ---------- DROPDOWNS ---------- */
function populateCategory(){
  const cats = Array.from(new Set(CASES.map(x => x.category).filter(Boolean)))
    .sort((a,b) => a.localeCompare(b));

  elFilterCategory.innerHTML =
    `<option value="">All categories</option>` +
    cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
}

function populateYears(){
  const years = Array.from(new Set(CASES.map(x => x.lettingParts?.year).filter(Boolean)))
    .sort((a,b) => a - b);

  elFilterYear.innerHTML =
    `<option value="">All years</option>` +
    years.map(y => `<option value="${y}">${y}</option>`).join("");
}

/* ---------- KPIs ---------- */
function setKpis(){
  const filtered = CASES.filter(matchesFilters);

  const total = filtered.length;
  const resolved = filtered.filter(x => x.status === "Resolved").length;
  const plan = filtered.filter(x => x.planChange === "Yes").length;
  const add = filtered.filter(x => x.addendum === "Yes").length;

  if (elKpiTotal) elKpiTotal.textContent = total;
  if (elKpiResolved) elKpiResolved.textContent = resolved;
  if (elKpiPlan) elKpiPlan.textContent = plan;
  if (elKpiAddendum) elKpiAddendum.textContent = add;
}

function projectKey(c){
  return `${c.jobNumber}|||${c.lettingDate}`;
}
function countProjects(list){
  return new Set(list.map(projectKey)).size;
}

/* ---------- UI CLASSES ---------- */
function statusBadgeClass(status){
  if (status === "Resolved") return "good";
  if (status === "TBD") return "warn";
  if (status === "Open") return "warn";
  return "";
}

/* ---------- RENDERING ---------- */
function renderList(){
  const filtered = CASES.filter(matchesFilters);

  if (elCountChip) elCountChip.textContent = `${filtered.length} cases`;
  if (elProjectChip) elProjectChip.textContent = `${countProjects(filtered)} projects`;

  // Keep selection valid
  if (!activeId && filtered.length) activeId = filtered[0].id;
  if (activeId && !filtered.some(x => x.id === activeId)) activeId = filtered.length ? filtered[0].id : null;

  elCaseList.innerHTML = "";

  if (!filtered.length){
    elCaseList.innerHTML = `<div class="emptyState">No cases match your filters.</div>`;
    return;
  }

  // Sort newest letting date first when possible
  const sorted = [...filtered].sort((a,b) => {
    const ad = a.lettingParts ? (a.lettingParts.year*10000 + a.lettingParts.month*100 + a.lettingParts.day) : 0;
    const bd = b.lettingParts ? (b.lettingParts.year*10000 + b.lettingParts.month*100 + b.lettingParts.day) : 0;
    if (ad !== bd) return bd - ad;
    return String(a.jobNumber).localeCompare(String(b.jobNumber));
  });

  for (const c of sorted){
    const div = document.createElement("div");
    div.className = "caseItem" + (c.id === activeId ? " active" : "");
    div.onclick = () => { activeId = c.id; renderAll(); };

    div.innerHTML = `
      <div class="caseTop">
        <div>
          <div class="caseTitle">${escapeHtml(c.jobNumber)} · ${escapeHtml(c.topicHeadline)}</div>
          <div class="caseSub">${escapeHtml(c.lettingDate)} · ${escapeHtml(c.contractor)}</div>
          <div class="pills">
            <span class="pill blue">${escapeHtml(c.category)}</span>
            ${c.planChange === "Yes" ? `<span class="pill emph">Plan change</span>` : ``}
            ${c.addendum === "Yes" ? `<span class="pill emph">Addendum</span>` : ``}
          </div>
        </div>
        <span class="badge ${statusBadgeClass(c.status)}">${escapeHtml(c.status)}</span>
      </div>
    `;
    elCaseList.appendChild(div);
  }
}

function renderSummary(){
  const c = CASES.find(x => x.id === activeId);
  if (!c){
    if (elActiveChipWrap) elActiveChipWrap.innerHTML = "";
    elSummary.innerHTML = `<div class="emptyState">Select a case to view the full decision history.</div>`;
    return;
  }

  if (elActiveChipWrap){
    elActiveChipWrap.innerHTML =
      `<span class="chip">${escapeHtml(c.jobNumber)}</span>` +
      `<span class="chip subtle">${escapeHtml(c.lettingDate)}</span>`;
  }

  const involved = safeTrim(c.forwardedForReview) ? c.forwardedForReview : "Not listed";

  const qText = (c.questionLines || []).length ? c.questionLines.map(x => `• ${x}`).join("\n") : "• Not provided";
  const aText = (c.actionLines || []).length ? c.actionLines.map(x => `• ${x}`).join("\n") : "• Not provided";
  const rText = (c.resolutionLines || []).length ? c.resolutionLines.map(x => `• ${x}`).join("\n") : "• Not provided";

  const refs = splitBullets(c.references || "").slice(0, 10);
  const refPills = refs.length
    ? refs.map(x => `<span class="pill">${escapeHtml(x)}</span>`).join("")
    : `<span class="pill">None</span>`;

  elSummary.innerHTML = `
    <div class="pills">
      <span class="pill blue">${escapeHtml(c.category)}</span>
      <span class="pill">Status: ${escapeHtml(c.status)}</span>
      <span class="pill">Plan change: ${escapeHtml(c.planChange)}</span>
      <span class="pill">Addendum: ${escapeHtml(c.addendum)}</span>
    </div>

    <div class="kvGrid">
      <div class="kv"><div class="k">Job Number</div><div class="v">${escapeHtml(c.jobNumber)}</div></div>
      <div class="kv"><div class="k">Letting Date</div><div class="v">${escapeHtml(c.lettingDate)}</div></div>
      <div class="kv"><div class="k">Contractor</div><div class="v">${escapeHtml(c.contractor)}</div></div>
      <div class="kv"><div class="k">Forwarded for review</div><div class="v normalText">${escapeHtml(involved)}</div></div>
    </div>

    <div class="section">
      <h3>Contractor Question</h3>
      <div class="box mono">${escapeHtml(qText)}</div>
    </div>

    <div class="section">
      <h3>ARDOT Review Actions</h3>
      <div class="box mono">${escapeHtml(aText)}</div>
    </div>

    <div class="section">
      <h3>Resolution</h3>
      <div class="box mono">${escapeHtml(rText)}</div>
    </div>

    <div class="section">
      <h3>Key Numbers</h3>
      <div class="box">${escapeHtml(c.keyNumbers || "None listed")}</div>
    </div>

    <div class="section">
      <h3>References</h3>
      <div class="pills">${refPills}</div>
    </div>
  `;
}

function renderTimeline(){
  const c = CASES.find(x => x.id === activeId);
  elTimeline.innerHTML = "";

  if (!c || !c.timeline || !c.timeline.length){
    elTimeline.innerHTML = `<div class="emptyState">No timeline events available for this case.</div>`;
    return;
  }

  for (const e of c.timeline){
    const row = document.createElement("div");
    row.className = "tRow";
    row.innerHTML = `
      <div class="tDot"></div>
      <div class="tCard">
        <div class="tTop">
          <div class="tWho">${escapeHtml(e.who || "Update")}</div>
          <div class="tWhen">${escapeHtml(e.when || "Unknown")}</div>
        </div>
        <div class="tWhat">${escapeHtml(e.what || "")}</div>
      </div>
    `;
    elTimeline.appendChild(row);
  }
}

function renderAll(){
  setKpis();
  renderList();
  renderSummary();
  renderTimeline();
}

/* ---------- EVENTS ---------- */
if (elSearch) elSearch.addEventListener("input", renderAll);
if (elFilterCategory) elFilterCategory.addEventListener("change", renderAll);
if (elFilterStatus) elFilterStatus.addEventListener("change", renderAll);

if (elFilterYear) elFilterYear.addEventListener("change", renderAll);
if (elFilterMonth) elFilterMonth.addEventListener("change", renderAll);

if (elClearDates){
  elClearDates.addEventListener("click", () => {
    if (elFilterYear) elFilterYear.value = "";
    if (elFilterMonth) elFilterMonth.value = "";
    renderAll();
  });
}

/* ---------- LOAD CSV ---------- */
async function loadCsv(){
  try{
    showNotice(`Loading ${CSV_PATH} ...`);
    const res = await fetch(CSV_PATH, { cache: "no-store" });
    if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);

    const text = await res.text();
    const rows = parseCSV(text);

    CASES = rowsToCases(rows);
    activeId = CASES.length ? CASES[0].id : null;

    populateCategory();
    populateYears();

    showNotice(`Loaded ${CASES.length} cases from ${CSV_PATH}`);
    renderAll();
  } catch (err){
    showNotice(`Could not load ${CSV_PATH}. Use Live Server and confirm /data/PreBid-Q&A.csv exists. Error: ${err.message}`);
    CASES = [];
    activeId = null;

    if (elFilterCategory) elFilterCategory.innerHTML = `<option value="">All categories</option>`;
    if (elFilterYear) elFilterYear.innerHTML = `<option value="">All years</option>`;

    renderAll();
  }
}

loadCsv();
renderAll();
