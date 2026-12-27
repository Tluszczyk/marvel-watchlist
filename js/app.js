// The Marvel watchlist. Titles come from data/, texts from translations/.
const WATCHED = new Set(window.MARVEL_WATCHED || []);   // titles ticked from the start (none on the public page)

// Titles sharing a series name are skipped together.
const seriesOf = t => {
  if (t.startsWith("Agents of S.H.I.E.L.D.")) return "Agents of S.H.I.E.L.D.";
  const m = t.match(/^(.*): Season \d+/);
  return m ? m[1].replace("…", "...") : null;
};
const ITEMS = (window.MARVEL_LIST || []).map((title, i) => ({
  n: i + 1, title, def: WATCHED.has(title) ? "watched" : "unwatched", series: seriesOf(title)
}));
const count = {};
ITEMS.forEach(i => i.series && (count[i.series] = (count[i.series] || 0) + 1));

const KEY = "marvel-watchlist-v1";
const $ = id => document.getElementById(id);
let state = { version: 1, savedAt: 0, items: {}, skippedSeries: [], lists: [] };
let view = "todo", history = [], handle = null, connected = false, queue = Promise.resolve();

const valid = d => d && d.version === 1 && typeof d.items === "object" && Array.isArray(d.skippedSeries);
// Saves made before custom lists existed have none, so keep the lists already here.
const adopt = d => ({ ...d, lists: Array.isArray(d.lists) ? d.lists.filter(l => l && l.id && typeof l.name === "string" && Array.isArray(l.items)) : state.lists });
try { const d = JSON.parse(localStorage.getItem(KEY)); if (valid(d)) state = adopt(d); } catch (e) {}

const statusOf = i => i.series && state.skippedSeries.includes(i.series) ? "skipped" : state.items[i.title] || i.def;

// ---- Prerequisite graph (data/dependencies.js) ----
const DEPS = window.MARVEL_DEPS && Array.isArray(window.MARVEL_DEPS.edges) ? window.MARVEL_DEPS : null;
const known = new Set(ITEMS.map(i => i.title));
const EDGES = DEPS ? DEPS.edges.filter(e => {
  const ok = known.has(e.from) && known.has(e.to);
  if (!ok) console.warn("data/dependencies.js: edge uses a title that is not in the list", e);
  return ok;
}) : [];
const badEdges = DEPS ? DEPS.edges.length - EDGES.length : 0;
const hasPrereq = new Set(EDGES.map(e => e.to));
const prefs = { helpful: false, hideSeen: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY + "-prefs"))); } catch (e) {}
let planTarget = null;

// ---- Languages (translations/). Progress is always stored under the original titles. ----
const LANGS = window.MARVEL_LANG || {};
let lang = [prefs.lang, ...(navigator.languages || []).map(l => l.slice(0, 2)), "en"].find(l => LANGS[l]) || "en";
const L = () => LANGS[lang] || {};
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => k in vars ? vars[k] : m);
function t(key, vars = {}) {
  let from = lang, text = L().ui && L().ui[key];
  if (text === undefined) { from = "en"; text = LANGS.en && LANGS.en.ui[key]; }
  if (text === undefined) return key;
  if (typeof text === "object") text = text[new Intl.PluralRules(from).select(vars.n)] || text.other;
  return fill(text, vars);
}
const seriesName = s => (L().titles || {})[s] || s;
function titleOf(item) {
  const exact = (L().titles || {})[item.title];
  if (exact) return exact;
  const m = item.title.match(/: Season (\d+)(?:, episodes (.+))?$/);
  if (!m || !item.series || !L().season) return item.title;
  return seriesName(item.series) + ": " + fill(L().season, { n: m[1] }) + (m[2] ? ", " + fill(L().episodes, { range: m[2] }) : "");
}
const byTitle = Object.fromEntries(ITEMS.map(i => [i.title, i]));
const reasonOf = e => (L().reasons || {})[e.from + " > " + e.to] || e.why;
// Searching finds both the translated and the original title.
const found = (i, q) => titleOf(i).toLowerCase().includes(q) || i.title.toLowerCase().includes(q);

// One bar per title. Taller bars have more titles that build on them.
const bars = (() => {
  const next = {};
  EDGES.forEach(e => (next[e.from] = next[e.from] || []).push(e.to));
  const weight = ITEMS.map(i => {
    const seen = new Set(), stack = [i.title];
    while (stack.length) for (const x of next[stack.pop()] || []) if (!seen.has(x)) { seen.add(x); stack.push(x); }
    return seen.size;
  });
  const max = Math.max(1, ...weight);
  return ITEMS.map((i, k) => {
    const bar = document.createElement("i");
    bar.style.setProperty("--h", 14 + 86 * Math.sqrt(weight[k] / max) + "%");
    bar.onclick = () => openPlan(i);
    $("skyline").append(bar);
    return bar;
  });
})();
function renderSkyline() {
  const next = ITEMS.find(i => statusOf(i) === "unwatched");
  ITEMS.forEach((i, k) => { bars[k].className = i === next ? "next" : statusOf(i); bars[k].title = titleOf(i); });
}
// Back to the start of the current tab, below the big heading.
const toStart = () => window.scrollTo(0, document.querySelector("main").offsetTop - document.querySelector(".bar").offsetHeight - 14);

// Each button has its own column in the lists. A column is as wide as its longest label in this language.
function sizeColumns() {
  const probe = document.createElement("div");
  probe.className = "acts probe";
  document.body.append(probe);
  const columns = { w: ["watched"], u: ["notWatched"], s: ["skip", "skipSeries", "unskip", "unskipSeries"], p: ["prereqs"] };
  for (const [cls, keys] of Object.entries(columns)) {
    const widths = keys.map(k => {
      const b = document.createElement("button");
      b.className = cls + " on";
      b.textContent = t(k);
      probe.append(b);
      return b.getBoundingClientRect().width;
    });
    document.documentElement.style.setProperty("--col-" + cls, Math.ceil(Math.max(...widths)) + "px");
  }
  probe.remove();
}
if (document.fonts) document.fonts.ready.then(sizeColumns);

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-t]").forEach(e => e.textContent = t(e.dataset.t));
  document.querySelectorAll("[data-ph]").forEach(e => e.placeholder = t(e.dataset.ph));
  $("lang").replaceChildren(...Object.keys(LANGS).map(k => new Option(LANGS[k].name, k, false, k === lang)));
  $("lang").setAttribute("aria-label", t("language"));
  for (const [id, key] of [["settingsBtn", "settings"], ["settingsClose", "close"], ["addDlgClose", "close"]]) { $(id).title = t(key); $(id).setAttribute("aria-label", t(key)); }
  $("titles").replaceChildren(...ITEMS.map(i => new Option("", titleOf(i))));
  const many = Object.keys(count).filter(s => count[s] > 1);
  $("listTitles").replaceChildren(...many.map(s => new Option(t("wholeSeries", { n: count[s] }), seriesName(s))), ...ITEMS.map(i => new Option("", titleOf(i))));
  sizeColumns();
  if (planTarget) $("target").value = titleOf(planTarget);
  showNote();
}
$("lang").onchange = () => { lang = prefs.lang = $("lang").value; savePrefs(); applyLang(); render(); };

// Everything that has to be watched before `target`, as a set of titles.
function plan(target, mode) {
  const into = {};
  EDGES.filter(e => e.graphs.includes(mode)).forEach(e => (into[e.to] = into[e.to] || []).push(e));
  const need = new Set(), stack = [target.title];
  while (stack.length) for (const e of into[stack.pop()] || []) if (!need.has(e.from)) { need.add(e.from); stack.push(e.from); }
  return need;
}

function openPlan(item) {
  leavePage();
  planTarget = item;
  $("target").value = titleOf(item);
  view = "plan";
  render();
  toStart();
}

function renderPlan() {
  const sum = $("planSummary"), ul = $("list");
  const stop = msg => { sum.textContent = msg; ul.replaceChildren(); };
  $("planSave").hidden = !DEPS || !planTarget;
  if (!DEPS) return stop(t("depsMissing"));
  if (!planTarget) return stop(t("pickTitle"));

  const mode = prefs.helpful ? "full" : "essential";
  const need = plan(planTarget, mode);
  const must = prefs.helpful ? plan(planTarget, "essential") : need;
  const steps = ITEMS.filter(i => need.has(i.title));          // list order is a valid watching order
  const left = steps.filter(i => statusOf(i) !== "watched");
  const next = left[0] || (statusOf(planTarget) !== "watched" ? planTarget : null);
  const inPlan = new Set([...need, planTarget.title]);

  const title = titleOf(planTarget);
  const text = [steps.length ? t("planCount", { n: steps.length, left: left.length, title }) : t(prefs.helpful ? "planNone" : "planNoneEssential", { title })];
  if (left.some(i => statusOf(i) === "skipped")) text.push(t("planSkipped"));
  if (statusOf(planTarget) === "watched") text.push(t("planSeen"));
  if (badEdges) text.push(t("badEdges", { n: badEdges }));
  sum.textContent = text.join(" ");

  const shown = [...steps, planTarget].filter(i => !(prefs.hideSeen && i !== planTarget && statusOf(i) === "watched"));
  $("planSave").onclick = () => makeList(titleOf(planTarget), shown.map(i => i.title));
  ul.className = "cols-plan" + (shown.some(i => statusOf(i) === "skipped") ? " with-skip" : "");
  const rows = shown.map(i => {
    const st = statusOf(i), li = document.createElement("li");
    li.className = i === planTarget ? "target" : st === "skipped" ? "need-skipped" : st;
    li.innerHTML = `<span class="n">${i.n}</span><span class="t"><span class="name"></span></span><span class="acts"></span>`;
    const name = li.querySelector(".name"), box = li.querySelector(".t");
    name.append(titleLink(i));
    const chip = (cls, label) => { const c = document.createElement("span"); c.className = cls; c.textContent = label; name.append(c); };
    if (i === next) chip("next", i === planTarget ? t("ready") : t("nextUp"));
    if (st === "skipped") chip("chip red", t("skippedNeeded"));
    if (i !== planTarget && !must.has(i.title)) chip("chip", t("helpfulChip"));
    const tag = text => { const d = document.createElement("span"); d.className = "tag"; d.textContent = text; box.append(d); };
    if (i === planTarget) tag(t("picked"));
    else {
      const outs = EDGES.filter(e => e.graphs.includes(mode) && e.from === i.title && inPlan.has(e.to));
      outs.slice(0, 3).forEach(e => tag(t("neededFor", { title: titleOf(byTitle[e.to]), why: reasonOf(e) })));
      if (outs.length > 3) tag(t("more", { n: outs.length - 3 }));
    }
    const btn = (cls, label, on, fn) => {
      const b = document.createElement("button");
      b.className = cls + (on ? " on" : "");
      b.textContent = label;
      b.onclick = fn;
      li.querySelector(".acts").append(b);
    };
    if (st === "skipped") btn("s", i.series && count[i.series] > 1 ? t("unskipSeries") : t("unskip"), true, () => unskip(i));
    btn("w", t("watched"), st === "watched", () => setStatus(i, st === "watched" ? "unwatched" : "watched"));
    return li;
  });
  ul.replaceChildren(...rows);
}

// ---- Custom lists. Stored in state.lists as { id, name, items: [original titles] }. ----
const currentList = () => state.lists.find(l => l.id === prefs.listId) || state.lists[0];
// One undoable change.
function change(fn) { history.push(JSON.stringify(state)); fn(); persist(); }
function openList(id) { leavePage(); prefs.listId = id; savePrefs(); view = "lists"; }

function makeList(name, items, show = true) {
  const base = name.trim() || t("defaultListName");
  let unique = base;
  for (let n = 2; state.lists.some(l => l.name === unique); n++) unique = `${base} (${n})`;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  if (show) openList(id);
  change(() => state.lists.push({ id, name: unique, items }));
  if (show) toStart();
}

function renderLists() {
  const ul = $("list"), cur = currentList();
  $("listPick").hidden = $("listTools").hidden = !cur;
  if (!cur) { $("listSummary").textContent = t("noLists"); ul.replaceChildren(); return; }
  $("listPick").replaceChildren(...state.lists.map(l => new Option(`${l.name} (${l.items.length})`, l.id, false, l === cur)));
  $("listPick").setAttribute("aria-label", t("tabLists"));
  $("listName").value = cur.name;
  $("hideSeenList").checked = prefs.hideSeen;

  const all = cur.items.map(x => byTitle[x]).filter(Boolean);
  const seen = all.filter(i => statusOf(i) === "watched").length;
  const next = all.find(i => statusOf(i) === "unwatched");
  $("listSummary").textContent = !all.length ? t("listEmpty") : t("listProgress", { n: all.length, seen }) + (seen === all.length ? " " + t("listDone") : "");
  const shown = all.filter(i => !(prefs.hideSeen && statusOf(i) === "watched"));

  ul.className = "cols-list" + (shown.some(i => statusOf(i) === "skipped") ? " with-skip" : "");
  ul.replaceChildren(...shown.map((i, at) => {
    const st = statusOf(i), li = document.createElement("li");
    li.className = st === "watched" ? "watched" : "";
    li.innerHTML = `<span class="n">${all.indexOf(i) + 1}</span><span class="t"><span class="name"></span></span><span class="acts"></span>`;
    const name = li.querySelector(".name");
    name.append(titleLink(i));
    const chip = (cls, label) => { const c = document.createElement("span"); c.className = cls; c.textContent = label; name.append(c); };
    if (i === next) chip("next", t("nextUp"));
    if (st === "skipped") chip("chip red", t("skippedChip"));
    const btn = (cls, label, fn, hint) => {
      const b = document.createElement("button");
      b.className = cls; b.textContent = label; b.onclick = fn;
      if (hint) { b.title = hint; b.setAttribute("aria-label", hint + ": " + titleOf(i)); }
      li.querySelector(".acts").append(b);
      return b;
    };
    // Moves past the neighbour you can see, even when watched titles in between are hidden.
    const move = (step, cls) => {
      change(() => {
        const to = cur.items.indexOf(shown[at + step].title);
        cur.items.splice(cur.items.indexOf(i.title), 1);
        cur.items.splice(to, 0, i.title);
      });
      const row = $("list").children[at + step], b = row && row.querySelector("." + cls);
      if (b) (b.disabled ? row.querySelector(cls === "up" ? ".down" : ".up") : b).focus();
    };
    if (st === "skipped") btn("s on", i.series && count[i.series] > 1 ? t("unskipSeries") : t("unskip"), () => unskip(i));
    btn("w" + (st === "watched" ? " on" : ""), t("watched"), () => setStatus(i, st === "watched" ? "unwatched" : "watched"));
    btn("up", "↑", () => move(-1, "up"), t("moveUp")).disabled = at === 0;
    btn("down", "↓", () => move(1, "down"), t("moveDown")).disabled = at === shown.length - 1;
    btn("rm", "✕", () => change(() => { cur.items = cur.items.filter(x => x !== i.title); }), t("removeFromList"));
    return li;
  }));
}

$("newListForm").onsubmit = e => { e.preventDefault(); const name = $("newListName").value; $("newListName").value = ""; makeList(name, []); };
$("listPick").onchange = () => { openList($("listPick").value); render(); };
$("listName").onchange = () => {
  const name = $("listName").value.trim(), cur = currentList();
  if (name && name !== cur.name) change(() => { cur.name = name; }); else $("listName").value = cur.name;
};
$("listSort").onclick = () => change(() => { const cur = currentList(); cur.items.sort((a, b) => (byTitle[a] || {}).n - (byTitle[b] || {}).n); });
$("listDelete").onclick = () => change(() => { const id = currentList().id; state.lists = state.lists.filter(l => l.id !== id); });
$("hideSeenList").onchange = () => { prefs.hideSeen = $("hideSeen").checked = $("hideSeenList").checked; savePrefs(); render(); };
$("addForm").onsubmit = e => {
  e.preventDefault();
  const q = $("addTitle").value.trim().toLowerCase(), cur = currentList();
  if (!q) return;
  // A title, a whole series, or part of a title when only one matches.
  let hits = ITEMS.filter(i => titleOf(i).toLowerCase() === q || i.title.toLowerCase() === q);
  if (!hits.length) hits = ITEMS.filter(i => i.series && (i.series.toLowerCase() === q || seriesName(i.series).toLowerCase() === q));
  if (!hits.length) { hits = ITEMS.filter(i => found(i, q)); if (hits.length > 1) return void ($("listSummary").textContent = t("addMany", { n: hits.length })); }
  if (!hits.length) return void ($("listSummary").textContent = t("addNone"));
  const fresh = hits.filter(i => !cur.items.includes(i.title));
  $("addTitle").value = "";
  if (!fresh.length) return void ($("listSummary").textContent = t("addDuplicate"));
  change(() => cur.items.push(...fresh.map(i => i.title)));
};

// The "+" button on a row: tick the lists this title belongs to.
let addItem = null;
function openAdd(item) {
  addItem = item;
  $("addDlgTitle").textContent = t("addToList", { title: titleOf(item) });
  $("addDlgName").value = "";
  drawAdd();
  if (!$("addDlg").open) $("addDlg").showModal();
}
function drawAdd() {
  $("addDlgLists").replaceChildren(...state.lists.map(l => {
    const label = document.createElement("label"), c = document.createElement("input"), name = document.createElement("span");
    c.type = "checkbox"; c.checked = l.items.includes(addItem.title); name.textContent = l.name;
    c.onchange = () => change(() => { l.items = c.checked ? [...l.items, addItem.title] : l.items.filter(x => x !== addItem.title); });
    label.append(c, name);
    return label;
  }));
}
$("addDlgForm").onsubmit = e => { e.preventDefault(); makeList($("addDlgName").value, [addItem.title], false); $("addDlgName").value = ""; drawAdd(); };
$("addDlgClose").onclick = () => $("addDlg").close();
$("addDlg").onclick = e => { if (e.target === $("addDlg")) { const r = $("addDlg").getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $("addDlg").close(); } };

$("target").oninput = () => {
  const v = $("target").value.trim().toLowerCase();
  planTarget = ITEMS.find(i => titleOf(i).toLowerCase() === v || i.title.toLowerCase() === v) || null;
  render();
};
for (const key of ["helpful", "hideSeen"]) {
  $(key).checked = prefs[key];
  $(key).onchange = () => {
    prefs[key] = $(key).checked;
    savePrefs();
    render();
  };
}

function setStatus(item, status) {
  history.push(JSON.stringify(state));
  const s = item.series;
  if (status === "skipped" && s) {
    if (!state.skippedSeries.includes(s)) state.skippedSeries.push(s);
  } else {
    if (s) state.skippedSeries = state.skippedSeries.filter(x => x !== s);
    state.items[item.title] = status;
  }
  persist();
}

// Unskipping a series keeps what you had already watched in it.
function unskip(item) {
  history.push(JSON.stringify(state));
  if (item.series) state.skippedSeries = state.skippedSeries.filter(x => x !== item.series);
  else state.items[item.title] = "unwatched";
  persist();
}

function persist() {
  state.savedAt = Date.now();
  saveLocal();
  writeFile();
  render();
}
// A complete copy of the state, so it also works on a page with different starting ticks.
const fullState = () => JSON.stringify({ ...state, items: Object.fromEntries(ITEMS.map(i => [i.title, state.items[i.title] || i.def])) }, null, 2);
function saveLocal() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

let lastNote = null;   // kept so the message can be redrawn in another language
function note(key, vars, warn) { lastNote = { key, vars, warn }; showNote(); }
function showNote() {
  if (!lastNote) return;
  $("save").textContent = t(lastNote.key, lastNote.vars);
  $("save").className = lastNote.warn ? "warn" : "";
  // Problems also show on the main page, where they're seen with the settings closed.
  $("alert").hidden = !lastNote.warn;
  $("alertText").textContent = lastNote.warn ? $("save").textContent : "";
}

const canUseFile = !!window.showSaveFilePicker;
let wantFile = false;   // the user's choice; "connected" says whether a file is actually in use

function writeFile() {
  if (!connected) return renderSaving();
  const h = handle;
  queue = queue.then(async () => {
    const w = await h.createWritable();
    await w.write(fullState());
    await w.close();
    if (connected && handle === h) note("savedFile", { file: h.name, time: new Date().toLocaleTimeString() });
  }).catch(e => { if (handle === h) note("writeError", { error: e.message }, true); });
}

function renderSaving() {
  $("useBrowser").classList.toggle("on", !wantFile);
  $("useFile").classList.toggle("on", wantFile);
  $("fileRow").hidden = !wantFile || !canUseFile || connected;
  $("reconnect").hidden = !handle || connected;
  if (!wantFile) note("savedBrowser");
  else if (!canUseFile) note("noFileSupport");
  else if (!connected) handle ? note("needReconnect", { file: handle.name }, true) : note("chooseFile");
  renderReminder();
}

// Shown only for browser-only saving, when something changed since the last backup.
const DAY = 864e5;
function renderReminder() {
  const last = Math.max(prefs.backupAt || 0, prefs.snoozeAt || 0);
  $("remind").hidden = connected || !!handle || state.savedAt <= (prefs.backupAt || 0) || Date.now() - last < 14 * DAY;
}
function savePrefs() { try { localStorage.setItem(KEY + "-prefs", JSON.stringify(prefs)); } catch (e) {} }

// Watched / Not watched / Skip / Prereqs / + for a row in the main list or for a title page.
function rowButtons(li, i) {
  const st = statusOf(i), grouped = view === "skipped" && !pageItem;
  const add = (cls, label, on, fn) => {
    const b = document.createElement("button");
    b.className = cls + (on ? " on" : "");
    b.textContent = label;
    b.onclick = fn;
    li.querySelector(".acts").append(b);
  };
  if (!(grouped && i.series)) add("w", t("watched"), st === "watched", () => setStatus(i, "watched"));
  if (!(grouped && i.series)) add("u", t("notWatched"), st === "unwatched", () => setStatus(i, "unwatched"));
  const series = i.series && (count[i.series] > 1 || grouped);
  add("s", st === "skipped" ? t(series ? "unskipSeries" : "unskip") : t(series ? "skipSeries" : "skip"),
      st === "skipped", () => st === "skipped" ? unskip(i) : setStatus(i, "skipped"));
  if (hasPrereq.has(i.title) && !(grouped && i.series)) {
    add("p", t("prereqs"), false, () => openPlan(i));
    li.querySelector(".acts").lastChild.title = t("prereqsHint");
  }
  if (!(grouped && i.series)) {
    add("add", "+", false, () => openAdd(i));
    const b = li.querySelector(".acts").lastChild;
    b.title = t("addHint"); b.setAttribute("aria-label", t("addToList", { title: titleOf(i) }));
  }
}

// ---- Title pages: index.html#/iron-man and so on ----
const FACTS = window.MARVEL_TITLES || {};
const INFO_VERSION = 7;   // raise after editing a descriptions.js file
const slug = i => i.title.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const bySlug = Object.fromEntries(ITEMS.map(i => [slug(i), i]));
let pageItem = null, listScroll = 0;
const infoState = {};     // language -> "loading" | "ready" | "failed"

function titleLink(i) {
  const a = document.createElement("a");
  a.href = "#/" + slug(i);
  a.textContent = titleOf(i);
  a.onclick = () => { if (!pageItem) listScroll = window.scrollY; };
  return a;
}
function leavePage() {
  if (!pageItem) return;
  pageItem = null;
  location.hash = "";
}
function route() {
  const item = bySlug[decodeURIComponent(location.hash.replace(/^#\/?/, ""))] || null;
  if (item === pageItem) return;
  pageItem = item;
  render();
  window.scrollTo(0, item ? 0 : listScroll);
}
window.addEventListener("hashchange", route);

// The texts are large, so only the language in use is loaded, the first time a title is opened.
function loadInfo(l) {
  if (infoState[l]) return;
  infoState[l] = "loading";
  const s = document.createElement("script");
  s.src = `translations/${l}/descriptions.js?v=${INFO_VERSION}`;
  s.onload = () => { infoState[l] = "ready"; if (pageItem) renderPage(); };
  s.onerror = () => { infoState[l] = "failed"; if (l !== "en") loadInfo("en"); if (pageItem) renderPage(); };
  document.head.append(s);
}

function renderPage() {
  const i = pageItem, f = FACTS[i.title] || {}, page = $("page");
  loadInfo(lang);
  const use = infoState[lang] === "failed" ? "en" : lang;
  const info = ((window.MARVEL_INFO || {})[use] || {})[i.title];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const link = (label, href) => { const a = el("a", "btn", label); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
  const wasOpen = page.dataset.slug === slug(i) && page.querySelector("details") && page.querySelector("details").open;
  page.dataset.slug = slug(i);
  document.title = titleOf(i) + " | " + t("pageTitle");

  const back = el("button", "back", t("backToList"));
  back.onclick = () => { location.hash = ""; };
  const head = el("div", "page-head"), box = el("div");
  box.append(el("h2", "", titleOf(i)));
  if (titleOf(i) !== i.title) box.append(el("p", "orig", t("originalTitle", { title: i.title })));
  if (f.year) box.append(el("p", "facts", `${t("kind_" + f.kind)}, ${f.year}`));
  head.append(el("span", "big", String(i.n)), box);

  const links = el("div", "row"), plain = i.title.replace(/: Season .*/, "").replace("…", "...");
  if (f.kind !== "unknown") links.append(f.imdb ? link("IMDb", `https://www.imdb.com/title/${f.imdb}/`) : link(t("searchImdb"), "https://www.imdb.com/find/?s=tt&q=" + encodeURIComponent(plain)));
  if (f.disney) links.append(link("Disney+", "https://www.disneyplus.com/browse/entity-" + f.disney));
  else if (f.disney !== false) links.append(link(t("searchDisney"), "https://www.google.com/search?q=" + encodeURIComponent("site:disneyplus.com " + plain)));

  const status = el("div", statusOf(i)), acts = el("div", "acts");
  status.append(acts);
  rowButtons(status, i);
  const parts = [back, head, links, status];

  if (info) {
    parts.push(el("p", "about", info.about), el("h3", "", t("goodToKnow")));
    const ul = el("ul", "know");
    info.know.forEach(k => ul.append(el("li", "", k)));
    const d = el("details", "spoiler"), sum = el("summary");
    d.open = !!wasOpen;
    sum.append(el("strong", "", t("spoilerTitle")), el("span", "", t("spoilerText")));
    d.append(sum, el("p", "", info.plot));
    parts.push(ul, el("h3", "", t("plot")), d);
  } else parts.push(el("p", "about", infoState[use] === "loading" ? t("loading") : t("infoMissing")));

  const linked = (key, titles) => {
    if (!titles.length) return;
    const row = el("div", "row links");
    titles.map(x => byTitle[x]).sort((a, b) => a.n - b.n).forEach(x => row.append(titleLink(x)));
    parts.push(el("h3", "", t(key)), row);
  };
  const near = EDGES.filter(e => e.graphs.includes("essential"));
  linked("watchFirst", near.filter(e => e.to === i.title).map(e => e.from));
  linked("leadsTo", near.filter(e => e.from === i.title).map(e => e.to));

  const nav = el("nav", "pager");
  [[ITEMS[i.n - 2], "previous"], [ITEMS[i.n], "next"]].forEach(([x, key]) => {
    const cell = el("div");
    if (x) cell.append(el("span", "", t(key)), titleLink(x));
    nav.append(cell);
  });
  parts.push(nav);
  page.replaceChildren(...parts);
}

function render() {
  const q = $("q").value.toLowerCase();
  const n = { todo: 0, watched: 0, skipped: 0, all: ITEMS.length };
  const map = { unwatched: "todo", watched: "watched", skipped: "skipped" };
  ITEMS.forEach(i => n[map[statusOf(i)]]++);
  $("stats").textContent = t("stats", n);
  renderSkyline();

  $("tabs").replaceChildren(...[["todo","tabTodo"],["all","tabAll"],["watched","tabWatched"],["skipped","tabSkipped"],["plan","tabPlan"],["lists","tabLists"]].map(([k, label]) => {
    const b = document.createElement("button");
    b.className = "tab" + (view === k && !pageItem ? " on" : "");
    const shown = k !== "skipped" ? n[k] : new Set(ITEMS.filter(i => statusOf(i) === "skipped").map(i => i.series || i.title)).size;
    b.textContent = k === "plan" ? t(label) : `${t(label)} (${k === "lists" ? state.lists.length : shown})`;
    b.onclick = () => { const open = pageItem; leavePage(); view = k; render(); if (open) toStart(); };
    return b;
  }));

  const on = $("tabs").querySelector(".on");
  if (on && $("tabs").scrollWidth > $("tabs").clientWidth) $("tabs").scrollLeft = on.offsetLeft - 60;
  document.body.classList.toggle("on-page", !!pageItem);
  $("page").hidden = !pageItem;
  $("list").hidden = !!pageItem;
  $("planBox").hidden = view !== "plan" || !!pageItem;
  $("listsBox").hidden = view !== "lists" || !!pageItem;
  $("q").hidden = !!pageItem || view === "plan" || view === "lists";
  $("undo").disabled = !history.length;
  if (pageItem) return renderPage();
  document.title = t("pageTitle");
  if (view === "plan") return renderPlan();
  if (view === "lists") return renderLists();

  // In the Skipped view a series is one row, however many entries it has.
  const seen = new Set();
  const list = view !== "skipped" ? ITEMS : ITEMS.filter(i => !i.series || (!seen.has(i.series) && seen.add(i.series)));
  const matches = i => (view === "skipped" && i.series ? ITEMS.filter(x => x.series === i.series) : [i])
    .some(x => found(x, q));
  const rows = list.filter(i => (view === "all" || map[statusOf(i)] === view) && matches(i)).map(i => {
    const st = statusOf(i), li = document.createElement("li");
    li.className = st;
    li.innerHTML = `<span class="n">${i.n}</span><span class="t"><span class="name"></span><span class="tag"></span></span><span class="acts"></span>`;
    li.querySelector(".name").append(titleLink(i));
    if (i.series && count[i.series] > 1)
      li.querySelector(".tag").textContent = t("seriesInfo", { series: seriesName(i.series), n: count[i.series] });
    if (view === "skipped" && i.series) {
      const c = count[i.series];
      li.querySelector(".n").textContent = "";
      li.querySelector(".name").textContent = seriesName(i.series);
      li.querySelector(".tag").textContent = t("entries", { n: c });
    }
    rowButtons(li, i);
    return li;
  });
  if (!rows.length) { const li = document.createElement("li"); li.textContent = t("empty"); rows.push(li); }
  $("list").className = "cols-main";
  $("list").replaceChildren(...rows);
  $("undo").disabled = !history.length;
}

$("q").oninput = render;
$("undo").onclick = () => { state = JSON.parse(history.pop()); persist(); };

// ---- Save file (Chrome / Edge) ----
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const open = indexedDB.open(KEY, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("h");
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const r = fn(open.result.transaction("h", mode).objectStore("h"));
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    };
  });
}
async function readHandle(h) {
  const text = await (await h.getFile()).text();
  if (!text.trim()) return null;
  const d = JSON.parse(text);
  if (!valid(d)) throw new Error(t("badFile"));
  return d;
}
async function connect(h, preferFile) {
  const d = await readHandle(h);
  if (d && (preferFile || d.savedAt >= state.savedAt)) {
    // Opening a file replaces what's on screen, so let Undo bring it back.
    history = preferFile && state.savedAt ? [JSON.stringify(state)] : [];
    state = adopt(d); saveLocal();
  }
  handle = h; connected = wantFile = true;
  renderSaving();
  idb("readwrite", s => s.put(h, "file")).catch(() => {});
  writeFile(); render();
}
const types = () => [{ description: t("fileType"), accept: { "application/json": [".json"] } }];
const fail = e => { if (e.name !== "AbortError") note("fileError", { error: e.message }, true); };

$("settingsBtn").onclick = () => $("settings").showModal();
$("settingsClose").onclick = () => $("settings").close();
// A click on the dimmed page beside the panel closes it.
$("settings").onclick = e => { if (e.target === $("settings") && e.clientX < $("settings").getBoundingClientRect().left) $("settings").close(); };

$("useBrowser").onclick = () => {
  // Stops using the file but leaves it on disk as it is.
  wantFile = connected = false; handle = null;
  idb("readwrite", s => s.delete("file")).catch(() => {});
  renderSaving();
};
$("useFile").onclick = () => { wantFile = true; renderSaving(); };

$("create").onclick = async () => {
  try { await connect(await showSaveFilePicker({ suggestedName: "marvel-status.json", types: types() }), false); } catch (e) { fail(e); }
};
$("open").onclick = async () => {
  try {
    const [h] = await showOpenFilePicker({ types: types() });
    if (await h.requestPermission({ mode: "readwrite" }) !== "granted") return;
    await connect(h, true);
  } catch (e) { fail(e); }
};
$("reconnect").onclick = async () => {
  try { if (await handle.requestPermission({ mode: "readwrite" }) === "granted") await connect(handle, false); } catch (e) { fail(e); }
};

// ---- Export / import (any browser) ----
$("export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([fullState()], { type: "application/json" }));
  a.download = "marvel-status.json";
  a.click();
  URL.revokeObjectURL(a.href);
  prefs.backupAt = Date.now(); savePrefs(); renderReminder();
};
$("remindExport").onclick = () => $("export").click();
$("remindLater").onclick = () => { prefs.snoozeAt = Date.now(); savePrefs(); renderReminder(); };
$("importBtn").onclick = () => $("import").click();
$("import").onchange = async e => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!valid(d)) throw new Error(t("badFile"));
    history.push(JSON.stringify(state));
    state = adopt(d); persist();
  } catch (err) { fail(err); }
  e.target.value = "";
};

(async () => {
  if (!LANGS.en) document.body.prepend("Could not load translations/en/interface.js. Keep the translations folder next to this page, then reload.");
  applyLang();
  route();
  render();
  renderSaving();
  if (!canUseFile) return;
  try {
    const h = await idb("readonly", s => s.get("file"));
    if (!h) return;
    handle = h; wantFile = true;
    renderSaving();
    if (await h.queryPermission({ mode: "readwrite" }) === "granted") await connect(h, false);
  } catch (e) { fail(e); }
})();
