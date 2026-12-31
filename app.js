// Madness Crew - everything is read live from speedrun.com's public API (it allows any website to
// read it), so the site needs no server. Four requests per visit, kept for 10 minutes in the
// visitor's browser:
//   categories            the board names (new categories show up by themselves)
//   records, levels       every single-race board in one go (32 races x each per-level category)
//   records, full-game    the full-game boards
//   runs, newest verified the latest runs feed
"use strict";

const API = "https://www.speedrun.com/api/v1";
// the games on the Speedruns page (Robby 2026-12-12: a tab per game, points per game, same scale as MM1)
const GAMES = {
  mm1: { id: "9d33e0dl", short: "MM1", name: "Midtown Madness", web: "midtown1", sub: "Midtown Madness speedruns · Chicago · 32 races", cache: "madness-crew-v1" },
  mm2: { id: "o1yq5vdq", short: "MM2", name: "Midtown Madness 2", web: "midtown2", sub: "Midtown Madness 2 speedruns · San Francisco + London · 90 races", cache: "madness-crew-v1-mm2" },
  mm3: { id: "46we776r", short: "MM3", name: "Midtown Madness 3", web: "midtown3", sub: "Midtown Madness 3 speedruns · Paris + Washington D.C. · missions and races", cache: "madness-crew-v1-mm3" },
  mtm1: { id: "m1zjmz36", short: "MTM1", name: "Monster Truck Madness", web: "monster_truck_madness", sub: "Monster Truck Madness speedruns · 16 events", cache: "madness-crew-v1-mtm1" },
  mtm2: { id: "46wn0l6r", short: "MTM2", name: "Monster Truck Madness 2", web: "mtm2", sub: "Monster Truck Madness 2 speedruns · 12 tracks", cache: "madness-crew-v1-mtm2" },
  mcm2: { id: "m1mxk9x6", short: "MCM2", name: "Motocross Madness 2", web: "motocross_madness_2", sub: "Motocross Madness 2 speedruns · Enduro, Baja, Nationals + Supercross · 63 tracks", cache: "madness-crew-v1-mcm2" },
};
const GAME_KEYS = Object.keys(GAMES);
let gameKey = (() => {
  const q = new URLSearchParams(location.search).get("game");
  if (q && GAMES[q]) return q;
  try { const k = localStorage.getItem("madness-crew-game"); if (GAMES[k]) return k; } catch (e) { /* no storage */ }
  return "mm1";
})();
let GAME = GAMES[gameKey].id;
let CACHE_KEY = GAMES[gameKey].cache;
const CACHE_MS = 10 * 60 * 1000;

// the 32 Chicago races in game order (= speedrun.com's level order), with their race type
const LEVELS = [
  ["ywemr7dl", "Dearborn Dash", "Blitz"], ["69znyg91", "River Wild & Wacker", "Blitz"], ["r9g1ep92", "Under the El", "Blitz"],
  ["o9x38p9l", "Double-Back Blitz", "Blitz"], ["495l33dp", "Grant Park Parade", "Blitz"], ["rdq5p2dx", "Wild Blue Blitz", "Blitz"],
  ["5d7zk6wy", "Navy Pier Peel-Out", "Blitz"], ["kwj1l7wg", "Bear Cub Blitz", "Blitz"], ["owoq1kd6", "Race for a Space", "Blitz"],
  ["xd18e5wo", "Tall Tower Blitz", "Blitz"], ["ewp0mjdn", "Beginner's Luck", "Checkpoint"], ["y9m1qx95", "Tough Turns & a Tunnel", "Checkpoint"],
  ["5wk1zpd4", "North River Run", "Checkpoint"], ["592ng396", "Soldier Sneaker", "Checkpoint"], ["29v5eldv", "Freeway Flyer", "Checkpoint"],
  ["xd4r7r9m", "Nocturnal Navigator", "Checkpoint"], ["xd03r4dq", "Beat the Bridges", "Checkpoint"], ["rw6epgd7", "Crosstown Switchback", "Checkpoint"],
  ["n93y5zd0", "Perimeter Perils", "Checkpoint"], ["z98gvpwl", "Aptitude Test", "Checkpoint"], ["rdn2j7dm", "Beetle Blast-a-Thon", "Checkpoint"],
  ["ldy87rw3", "Frosty Finale", "Checkpoint"], ["gdr14lwz", "The Littler Loop", "Circuit"], ["nwlpxe9v", "Riverside Run", "Circuit"],
  ["ywemk7dl", "Tunnel Turner", "Circuit"], ["69znog91", "Downtown Driver", "Circuit"], ["r9g10p92", "Museum Marathon", "Circuit"],
  ["o9x35p9l", "South End Circuit", "Circuit"], ["495lo3dp", "City Central", "Circuit"], ["rdq522dx", "North End Navigator", "Circuit"],
  ["5d7266wy", "Old Town Twist", "Circuit"], ["kwjvo7wg", "Loop-De-Loop", "Circuit"],
];
let LEVEL = Object.fromEntries(LEVELS.map(([id, name, mode], i) => [id, { id, name, mode, order: i }]));
// the other games' races come from speedrun.com's level list: type and grouping from the names
const MM2_TYPES = ["Blitz", "Checkpoint", "Circuit", "Crash Course"];
const MTM1_TYPES = ["Drag", "Drag", "Drag", "Drag", "Drag", "Circuit", "Circuit", "Circuit", "Circuit", "Circuit", "Rally", "Rally", "Rally", "Tournament", "Tournament", "Tournament"];
function levelsFor(key, list) {
  if (key === "mm1") return Object.fromEntries(LEVELS.map(([id, name, mode], i) => [id, { id, name, mode, order: i }]));
  const out = {};
  list.forEach((l, i) => {
    let name = l.name, mode = "", order = i;
    if (key === "mm2") { // "SF Blitz: Ignorance Is Blitz" -> San Francisco first, then by race type
      const m = name.match(/^(SF|London)\s+(.+?):\s*(.+)$/);
      if (m) {
        const t = MM2_TYPES.findIndex(x => m[2].toLowerCase().startsWith(x.toLowerCase()));
        mode = (m[1] === "SF" ? "SF " : "London ") + (t >= 0 ? MM2_TYPES[t] : m[2]);
        name = m[3]; order = (m[1] === "SF" ? 0 : 1000) + (t >= 0 ? t : 9) * 100 + i;
      }
    } else if (key === "mtm1") mode = MTM1_TYPES[i] || "";
    else if (key === "mcm2") { // "Enduro: Bear Mountain - Black Diamond Run" -> the race type is the type, in game order
      const m = name.match(/^(Enduro|Baja|Nationals|Supercross):\s*(.+)$/);
      if (m) { mode = m[1]; name = m[2]; order = ["Enduro", "Baja", "Nationals", "Supercross"].indexOf(m[1]) * 1000 + i; }
    }
    else if (key === "mm3") { // "[Paris] Delivery By Dawn", "[D.C] Rental Racers" -> the city is the type, Paris first
      const m = name.match(/^\[([^\]]+)\]\s*(.+)$/);
      if (m) { const dc = /^(D\.?C|Washington)/i.test(m[1]); mode = dc ? "Washington D.C." : m[1]; name = m[2]; order = (dc ? 1000 : 0) + i; }
    }
    out[l.id] = { id: l.id, name, mode, order };
  });
  return out;
}
// MTM2's six per-track categories are two tabs with a transmission switch
const splitCat = name => { const m = String(name).match(/^(.*?)\s*\(([^)]+)\)\s*$/); return m ? { group: m[1], variant: m[2] } : { group: name, variant: "" }; };

const CREW = window.CREW || {};
// 1st-10th score 15 down to 2; 11th and below get 1 for submitting (Panoz 2026-12-31)
const POINTS = Array.isArray(CREW.points) && CREW.points.length ? CREW.points : [15, 12, 10, 8, 7, 6, 5, 4, 3, 2];
const POINTS_AFTER = CREW.pointsAfter != null ? Number(CREW.pointsAfter) || 0 : 1;
const crewSet = new Set((CREW.members || []).map(n => String(n).toLowerCase()));
const isCrew = name => crewSet.has(String(name).toLowerCase());
const COLS = ["#d6453f", "#2e86de", "#27ae60", "#9b59b6", "#e67e22", "#16a085", "#c0392b", "#34495e"];

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const pointsFor = place => !(place >= 1) ? 0 : place <= POINTS.length ? POINTS[place - 1] : POINTS_AFTER;
const FULL_X = CREW.fullGame || {};
// full-game boards: MM1 from crew.js; the other games: "All Races" boards x3, every other full-game board x2
const fullMult = cat => gameKey === "mm1" ? Number(FULL_X[cat]) || Number(CREW.fullGameOther) || 1
  : /^all races/i.test(catNames[cat] || "") ? 3 : 2;
function T(t) { // seconds -> 1:23.45 / 19.63
  const cs = Math.round(t * 100), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, h = cs % 100;
  return m ? `${m}:${String(s).padStart(2, "0")}.${String(h).padStart(2, "0")}` : `${s}.${String(h).padStart(2, "0")}`;
}
function colour(name) { let h = 0; for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLS[h % COLS.length]; }

// ------------------------------------------------------------------ loading

async function getAll(path) { // follows speedrun.com's "next" pages
  let url = API + path, out = [];
  for (let i = 0; url && i < 10; i++) {
    const r = await fetch(url);
    if (!r.ok) throw new Error("speedrun.com answered " + r.status);
    const j = await r.json();
    out = out.concat(j.data);
    const next = (j.pagination && j.pagination.links || []).find(l => l.rel === "next");
    url = next ? next.uri : null;
  }
  return out;
}

async function fetchRaw() {
  const [cats, levelList, levels, full, latest] = await Promise.all([
    getAll(`/games/${GAME}/categories`),
    gameKey === "mm1" ? Promise.resolve([]) : getAll(`/games/${GAME}/levels`),
    getAll(`/games/${GAME}/records?scope=levels&top=100&max=200&embed=players`),
    getAll(`/games/${GAME}/records?scope=full-game&top=100&embed=players`),
    fetch(`${API}/runs?game=${GAME}&status=verified&orderby=verify-date&direction=desc&max=12&embed=players`)
      .then(r => { if (!r.ok) throw new Error("speedrun.com answered " + r.status); return r.json(); }).then(j => j.data),
  ]);
  return { cats, levelList, levels, full, latest, at: Date.now() };
}

async function loadRaw() {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch (e) { cached = null; }
  if (cached && Date.now() - cached.at < CACHE_MS) return { raw: cached, note: "" };
  try {
    const raw = await fetchRaw();
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(raw)); } catch (e) { /* full or blocked: fine */ }
    return { raw, note: "" };
  } catch (e) {
    if (cached) return { raw: cached, note: "speedrun.com didn't answer, so these are the boards from " + new Date(cached.at).toLocaleString() + "." };
    throw e;
  }
}

// ------------------------------------------------------------------ the model

const people = {};   // name -> {name, pic, flag, pts, cups[5], boards, runs[]}
const boards = [];   // {cat, catName, level, runs: [{place, name, time, date, id}]}
const fullBoards = [];
let catNames = {}, perLevelCats = [];

function picUrl(p) { // speedrun.com profile picture; ".png" before "?" gets past its bot check
  const u = p && p.assets && p.assets.image && p.assets.image.uri;
  if (!u) return "";
  return u.includes("?") ? u.replace(/\/image\?/, "/image.png?") : u.replace(/\/image$/, "/image.png");
}
function flagUrl(p) {
  const c = p && p.location && p.location.country && p.location.country.code;
  return c ? `https://flagcdn.com/w40/${c.replace("/", "-")}.png` : "";
}

function playerMap(board) {
  const m = {};
  for (const p of (board.players && board.players.data) || []) {
    if (!p.id) continue;
    const name = (p.names && p.names.international) || p.name || "?";
    m[p.id] = name;
    if (!people[name]) people[name] = { name, pic: picUrl(p), flag: flagUrl(p), pts: 0, cups: [0, 0, 0, 0, 0], boards: 0, runs: [] };
  }
  return m;
}
function runnerName(run, pm) {
  return run.players.map(q => (q.rel === "user" ? pm[q.id] : q.name) || "?").join(" & ");
}
const person = name => people[name] || (people[name] = { name, pic: "", flag: "", pts: 0, cups: [0, 0, 0, 0, 0], boards: 0, runs: [] });

function build(raw) {
  catNames = Object.fromEntries(raw.cats.map(c => [c.id, c.name.trim()]));
  LEVEL = levelsFor(gameKey, raw.levelList || []);
  perLevelCats = raw.cats.filter(c => c.type === "per-level").map(c => c.id);
  for (const b of raw.levels) {
    if (!LEVEL[b.level]) continue;
    const pm = playerMap(b);
    const runs = b.runs.map(r => ({ place: r.place, name: runnerName(r.run, pm), time: r.run.times.primary_t, date: r.run.date || "", id: r.run.id }));
    const board = { cat: b.category, catName: catNames[b.category] || b.category, level: LEVEL[b.level], runs };
    boards.push(board);
    for (const r of runs) {
      if (r.name.includes(" & ")) continue; // co-op runs: no points
      const p = person(r.name);
      p.runs.push({ ...r, board });
      p.boards++;
      p.pts += pointsFor(r.place);
      if (r.place <= 4) p.cups[r.place]++;
    }
  }
  // full-game boards: points times the board's multiplier (crew.js); shaped like a race board so
  // player cards and the latest feed treat them the same
  raw.full.forEach((b, i) => {
    const pm = playerMap(b);
    const catName = catNames[b.category] || b.category;
    const board = {
      cat: b.category, catName, mult: fullMult(b.category), full: true,
      level: { id: b.category, name: catName, mode: "Full game", order: 100 + i },
      runs: b.runs.map(r => ({ place: r.place, name: runnerName(r.run, pm), time: r.run.times.primary_t, date: r.run.date || "", id: r.run.id })),
    };
    fullBoards.push(board);
    for (const r of board.runs) {
      if (r.name.includes(" & ")) continue;
      const p = person(r.name);
      p.runs.push({ ...r, board });
      p.boards++;
      p.pts += pointsFor(r.place) * board.mult;
      if (r.place <= 4) p.cups[r.place]++;
    }
  });
  boards.sort((a, b) => a.level.order - b.level.order);
}

// ------------------------------------------------------------------ bits

function av(name) {
  const p = people[name] || {};
  const inner = p.pic ? `<img class="pic" src="${esc(p.pic)}" alt="" loading="lazy" onerror="this.remove()">` : esc((name[0] || "?").toUpperCase());
  return `<span class="av" style="background:${colour(name)}">${inner}${p.flag ? `<img class="flag" src="${esc(p.flag)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>`;
}
// trophies: MM1 keeps its own car trophies; the other games use speedrun.com's trophies, as their boards there do
// (Panoz 2026-12-31). speedrun.com has no 4th-place trophy, so 4th gets a green one drawn to match theirs (img/trophy-src-4.png).
const SRC_TROPHY = ["1st", "2nd", "3rd"].map(n => `https://www.speedrun.com/images/${n}.png`);
const cup = p => gameKey === "mm1" ? (p >= 1 && p <= 4 ? `<img class="cup" src="img/trophy-${p}.png" alt="${ord(p)}">` : "")
  : p >= 1 && p <= 3 ? `<img class="cup src" src="${SRC_TROPHY[p - 1]}" alt="${ord(p)}">` : p === 4 ? `<img class="cup src" src="img/trophy-src-4.png" alt="4th">` : "";
const placeMark = p => cup(p) || `<span class="place">${ord(p)}</span>`;
const nameBtn = name => `<button type="button" data-player="${esc(name)}">${esc(name)}</button>`;
// Madness Crew members get the crew logo after their name
const crewTag = name => isCrew(name) ? ` <img class="crewbadge" src="img/logo.png" alt="Madness Crew" title="Madness Crew">` : "";

// ------------------------------------------------------------------ standings

let table = [];
let crewOnly = false;
// the newest world record, big, with the game's city or track on a street sign (Panoz 2026-12-30)
const SIGN = { mm1: "Chicago", mm2: "San Francisco + London", mtm1: "Tacoma Dome", mtm2: "Voodoo Island", mm3: "Paris + Washington D.C.", mcm2: "Bear Mountain" };
function renderBanner() {
  const wr = boards.concat(fullBoards).flatMap(b => b.runs.filter(r => r.place === 1 && r.date).map(r => ({ ...r, b })))
    .sort((a, c) => c.date.localeCompare(a.date))[0];
  $("latest-hero").innerHTML = wr
    ? `<div><span class="stamp">NEW WR</span><span id="city-sign">${esc(SIGN[gameKey] || "")}</span><h3>${esc(wr.b.level.name)}</h3>` +
      `<p>${esc(wr.b.catName)} · ${T(wr.time)} · ${esc(wr.date)}</p><div class="pd">${av(wr.name.split(" & ")[0])}${nameBtn(wr.name)}${crewTag(wr.name)}</div></div>` +
      `<img class="wr-logo" src="img/games/${gameKey}.png" alt="${esc(GAMES[gameKey].name)}">`
    : `<div><span class="stamp">WR</span><h3>No world records yet</h3></div>`;
}
// the top 3 on a podium above the table
function renderPodium(rows) {
  const top = rows.slice(0, 3);
  $("podium").innerHTML = top.length < 3 ? "" : [1, 0, 2].map(i => { const s = top[i];
    return `<div class="pod pod${i + 1}">${av(s.name)}<span class="pod-name">${nameBtn(s.name)}${crewTag(s.name)}</span>` +
      `<span class="pod-meta">${s.pts} pts · ${s.cups[1]} WR${s.cups[1] === 1 ? "" : "s"}</span><div class="pod-step">${table.indexOf(s) + 1}</div></div>`; }).join("");
}
function renderStandings() {
  const rows = crewOnly ? table.filter(s => isCrew(s.name)) : table;
  renderPodium(rows);
  let h = `<thead><tr><th>#</th><th>Runner</th><th class="num">Points</th>${[1, 2, 3, 4].map(p => `<th class="num cuph c${p}">${ord(p)}</th>`).join("")}<th class="num">Boards</th></tr></thead><tbody>`;
  if (!rows.length) h += `<tr><td colspan="8" class="loading">${crewOnly ? "Nobody from the crew list is on a board yet. Add names in crew.js." : "No runs."}</td></tr>`;
  for (const s of rows) {
    h += `<tr class="${isCrew(s.name) ? "crew" : ""}"><td class="rank">${table.indexOf(s) + 1}</td>` +
      `<td class="who">${av(s.name)}${nameBtn(s.name)}${crewTag(s.name)}</td><td class="num pts">${s.pts}</td>` +
      [1, 2, 3, 4].map(p => `<td class="num cupc c${p}${s.cups[p] ? "" : " zero"}">${cup(p)}<b>${s.cups[p]}</b></td>`).join("") + `<td class="num">${s.boards}</td></tr>`;
  }
  $("standings-table").innerHTML = h + "</tbody>";
  if ($("runner-names")) $("runner-names").innerHTML = table.map(x => `<option value="${esc(x.name)}">`).join("");
  $("show-all").setAttribute("aria-pressed", String(!crewOnly));
  $("show-crew").setAttribute("aria-pressed", String(crewOnly));
}

// ------------------------------------------------------------------ race grid

let curCat = null, curVar = "";
function renderGrid() {
  const bs = boards.filter(b => b.cat === curCat);
  const typed = bs.some(b => b.level.mode);
  const pts = {};
  for (const b of bs) for (const r of b.runs) if (!r.name.includes(" & ")) pts[r.name] = (pts[r.name] || 0) + pointsFor(r.place);
  const ranked = Object.keys(pts).sort((a, b) => pts[b] - pts[a]);
  const cols = ranked.slice(0, 8);
  for (const n of ranked) if (isCrew(n) && !cols.includes(n)) cols.push(n);
  let g = `<thead><tr><th>${gameKey === "mtm2" ? "Track" : gameKey === "mtm1" ? "Event" : "Race"}</th>${typed ? "<th>Type</th>" : ""}${cols.map((n, i) => `<th class="pl${isCrew(n) ? " crewcol" : ""}${i % 2 ? "" : " alt"}"><span class="who">${av(n)}<span class="nm">${esc(n)}</span></span></th>`).join("")}</tr></thead><tbody>`;
  for (const b of bs) {
    g += `<tr data-level="${b.level.id}"><td class="race"><button type="button" aria-expanded="false">${esc(b.level.name)}</button></td>${typed ? `<td class="mode">${esc(b.level.mode)}</td>` : ""}`;
    cols.forEach((n, i) => {
      const r = b.runs.find(x => x.name === n), alt = i % 2 ? "" : " alt";
      g += r ? `<td class="cell p${r.place}${alt}"><span class="t">${placeMark(r.place)}${T(r.time)}</span></td>` : `<td class="empty${alt}">-</td>`;
    });
    g += "</tr>";
  }
  if (!bs.length) g += `<tr><td class="loading">No runs on this board yet.</td></tr>`;
  $("grid").innerHTML = g + "</tbody>";
  $("grid").dataset.cols = String(cols.length + (typed ? 2 : 1));
  const sc = splitCat(catNames[curCat] || "");
  if (gameKey === "mtm2") curVar = sc.variant;
  for (const btn of $("cat-tabs").children) {
    if (btn.dataset.group) btn.setAttribute("aria-selected", String(btn.dataset.group === sc.group));
    else if (btn.dataset.cat) btn.setAttribute("aria-selected", String(btn.dataset.cat === curCat));
    else for (const v of btn.children) v.setAttribute("aria-pressed", String(v.dataset.variant === sc.variant));
  }
}
function toggleBoard(tr) {
  const next = tr.nextElementSibling;
  const btn = tr.querySelector(".race button");
  if (next && next.classList.contains("board-row")) {
    next.remove(); tr.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); return;
  }
  const b = boards.find(x => x.cat === curCat && x.level.id === tr.dataset.level);
  const lines = b.runs.map(r => `<div class="board-line${isCrew(r.name) ? " crew" : ""}"><span>${placeMark(r.place)}</span>` +
    `<span class="who">${av(r.name.split(" & ")[0])}${nameBtn(r.name)}${crewTag(r.name)}</span><span class="when">${esc(r.date)}</span><b>${T(r.time)}</b></div>`).join("");
  const row = document.createElement("tr");
  row.className = "board-row";
  row.innerHTML = `<td colspan="${$("grid").dataset.cols}"><div class="board">${lines || `<span class="none">No runs yet.</span>`}</div></td>`;
  tr.after(row); tr.classList.add("open"); btn.setAttribute("aria-expanded", "true");
}

// ------------------------------------------------------------------ player card

function renderCard(name) {
  const s = people[name];
  if (!s) return;
  const best = [...s.runs].sort((a, b) => a.place - b.place || a.board.level.order - b.board.level.order).slice(0, 8);
  const recent = [...s.runs].filter(r => r.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const rank = table.indexOf(s) + 1;
  const opts = table.map(x => `<option${x.name === name ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  $("card").innerHTML =
    `<div class="card-head">${av(name)}<div><h3>${esc(name)}${crewTag(name)}</h3><div class="meta">${rank ? `rank ${rank} of ${table.length}` : "no single-race runs"}</div><a class="xlink" href="league.html#name=${encodeURIComponent(name)}">🏆 League profile →</a></div>` +
    `<label for="pick" style="position:absolute;left:-9999px">Player</label><select id="pick">${opts}</select></div>` +
    `<div class="stats"><div class="stat"><b>${s.pts}</b><span>points</span></div><div class="stat"><b>${s.cups[1]}</b><span>world records</span></div>` +
    `<div class="stat"><b>${s.cups[1] + s.cups[2] + s.cups[3]}</b><span>podiums</span></div><div class="stat"><b>${s.runs.length}</b><span>boards</span></div></div>` +
    `<div class="tw"><table><thead><tr><th>Best results</th><th>Board</th><th class="num">Time</th></tr></thead><tbody>` +
    best.map(r => `<tr><td>${placeMark(r.place)}</td><td>${esc(r.board.level.name)} <span class="place">${esc(r.board.catName)}</span></td><td class="num">${T(r.time)}</td></tr>`).join("") +
    `</tbody></table></div>` +
    (recent.length ? `<div class="meta" style="color:var(--dim);font-size:13px">Latest: ${recent.map(r => `${esc(r.board.level.name)} ${T(r.time)} (${esc(r.date)})`).join(" · ")}</div>` : "");
  $("pick").addEventListener("change", e => showPlayer(e.target.value, false));
}
function showPlayer(name, scroll) {
  if (!people[name] || !people[name].runs.length) return;
  renderCard(name);
  history.replaceState(null, "", "#player=" + encodeURIComponent(name));
  if (scroll) $("player").scrollIntoView();
}

// ------------------------------------------------------------------ latest + full game

function renderLatest(raw) {
  const byRunId = {};
  for (const b of boards.concat(fullBoards)) for (const r of b.runs) byRunId[r.id] = { r, b };
  const rows = raw.latest.map(run => {
    // here the players come embedded in the run itself: users (with names) and guests
    const list = (run.players && run.players.data) || [];
    playerMap({ players: { data: list } });
    const name = list.map(p => (p.names && p.names.international) || p.name || "?").join(" & ") || "?";
    const hit = byRunId[run.id];
    const lvl = LEVEL[run.level];
    const where = (lvl ? lvl.name + " · " : "") + (catNames[run.category] || "");
    const mark = hit ? placeMark(hit.r.place) : `<span class="place">older</span>`;
    return `<div class="feed-row${isCrew(name) ? " crew" : ""}">${av(name.split(" & ")[0])}<div class="what"><b>${esc(name)}</b>${crewTag(name)} <small>${esc(where)} · ${esc(run.date || "")}</small></div>` +
      `<div class="tm">${mark}${T(run.times.primary_t)}</div></div>`;
  });
  $("feed").innerHTML = rows.join("") || `<div class="feed-row"><span class="none">No runs.</span></div>`;
}
function renderFull() {
  $("fg").innerHTML = fullBoards.map(b => `<div class="fg-card"><h3>${esc(b.catName)}<span class="place">points ×${b.mult}</span></h3>` +
    (b.runs.slice(0, 5).map(r => `<div class="fg-line${isCrew(r.name) ? " crew" : ""}"><span>${placeMark(r.place)}</span><span class="who">${av(r.name.split(" & ")[0])}<span class="nm" title="${esc(r.name)}">${esc(r.name)}</span>${crewTag(r.name)}</span><b class="tm">${T(r.time)}</b></div>`).join("") ||
      `<span class="none">No runs yet.</span>`) + `</div>`).join("");
}

// ------------------------------------------------------------------ start

// one game's boards at a time; the game buttons swap everything below them
let loadSeq = 0, crewLoaded = null;
function resetGame() {
  for (const k in people) delete people[k];
  boards.length = 0; fullBoards.length = 0; table = []; curCat = null; curVar = "";
}
function catTabs() {
  const order = ["zd3rwedn", "xd1zxl72", "rkl6z7qk", "jdrjrw02"]; // MM1: Pro, Am, Bus, Cadillac first; new ones after
  const cats = [...new Set(boards.map(b => b.cat))].sort((a, b) => ((order.indexOf(a) + 1) || 99) - ((order.indexOf(b) + 1) || 99) || perLevelCats.indexOf(a) - perLevelCats.indexOf(b));
  const tabs = $("cat-tabs");
  tabs.innerHTML = "";
  if (gameKey === "mtm2") { // two tabs (Default Laps, Fast Lap) and a Manual / Automatic / No Shortcuts switch
    const all = perLevelCats.map(id => ({ id, ...splitCat(catNames[id]) }));
    const groups = [...new Set(all.map(c => c.group))];
    for (const g of groups) {
      const btn = document.createElement("button");
      btn.type = "button"; btn.setAttribute("role", "tab"); btn.dataset.group = g; btn.textContent = g;
      btn.addEventListener("click", () => { const c = all.find(x => x.group === g && x.variant === curVar) || all.find(x => x.group === g); curCat = c.id; renderGrid(); });
      tabs.appendChild(btn);
    }
    const sw = document.createElement("div");
    sw.className = "seg cat-var"; sw.setAttribute("role", "group"); sw.setAttribute("aria-label", "Transmission");
    for (const v of [...new Set(all.map(c => c.variant))]) {
      const b = document.createElement("button");
      b.type = "button"; b.dataset.variant = v; b.textContent = v;
      b.addEventListener("click", () => { const g = splitCat(catNames[curCat]).group; const c = all.find(x => x.group === g && x.variant === v); if (c) { curCat = c.id; renderGrid(); } });
      sw.appendChild(b);
    }
    tabs.appendChild(sw);
    curCat = all[0] && all[0].id;
    return;
  }
  for (const id of cats) {
    const btn = document.createElement("button");
    btn.type = "button"; btn.setAttribute("role", "tab"); btn.dataset.cat = id; btn.textContent = catNames[id] || id;
    btn.addEventListener("click", () => { curCat = id; renderGrid(); });
    tabs.appendChild(btn);
  }
  curCat = cats[0];
}
async function loadGame(key) {
  const seq = ++loadSeq, G = GAMES[key];
  gameKey = key; GAME = G.id; CACHE_KEY = G.cache;
  try { localStorage.setItem("madness-crew-game", key); } catch (e) { /* fine */ }
  for (const b of $("game-tabs").children) b.setAttribute("aria-pressed", String(b.dataset.game === key));
  document.body.classList.remove("allmode"); if ($("allgames")) $("allgames").hidden = true;
  if ($("head-sign")) $("head-sign").textContent = SIGN[key] || "";
  document.body.dataset.look = key; // the League look for this game (look.css)
  $("sr-link").href = "https://www.speedrun.com/" + G.web;
  $("status").classList.remove("err");
  $("status").textContent = `Loading the ${G.name} boards from speedrun.com…`;
  resetGame();
  for (const id of ["standings-table", "grid"]) $(id).innerHTML = `<tbody><tr><td class="loading">Loading…</td></tr></tbody>`;
  for (const id of ["card", "feed", "fg", "cat-tabs", "podium", "latest-hero"]) $(id).innerHTML = "";
  let got;
  try { got = await loadRaw(); }
  catch (e) {
    if (seq !== loadSeq) return;
    $("status").textContent = "Couldn't reach speedrun.com (" + e.message + "). Try again in a minute.";
    $("status").classList.add("err");
    return;
  }
  if (seq !== loadSeq) return; // another game was picked while this one loaded
  if (CREW.apply) CREW.apply(crewSet, await crewLoaded);
  build(got.raw);
  table = Object.values(people).filter(s => s.boards).sort((a, b) => b.pts - a.pts || b.cups[1] - a.cups[1] || a.name.localeCompare(b.name));
  $("status").textContent = got.note || `${G.name} · live from speedrun.com · ${boards.length} boards, ${table.length} runners · updated ${new Date(got.raw.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  if (got.note) $("status").classList.add("err");
  if (!window.CREW) { // crew.js didn't load: almost always a missing quote or comma after an edit
    $("status").textContent += " · crew.js has a typo (check every name has \"quotes\" and a comma), so no crew is shown";
    $("status").classList.add("err");
  }
  renderBanner();
  renderStandings();
  catTabs();
  renderGrid();
  renderLatest(got.raw);
  renderFull();
  const m = location.hash.match(/^#player=(.+)$/);
  const want = m ? decodeURIComponent(m[1]) : null;
  const first = table.find(s => isCrew(s.name)) || table[0];
  if (want && people[want]) renderCard(want);
  else if (first) renderCard(first.name);
}
// all games: every runner's 1st, 2nd, 3rd and 4th places added up across the games (Panoz 2026-12-31)
let allSeq = 0;
async function showAllGames() {
  const seq = ++allSeq, back = gameKey;
  for (const b of $("game-tabs").children) b.setAttribute("aria-pressed", String(b.dataset.game === "all"));
  if (!$("allgames")) return; // an old copy of the page is still cached: it has no All games section yet
  document.body.classList.add("allmode"); $("allgames").hidden = false;
  if ($("head-sign")) $("head-sign").textContent = "All games";
  $("status").classList.remove("err");
  const tot = {};
  for (const k of GAME_KEYS) {
    $("status").textContent = `Adding up every game… ${GAMES[k].name}`;
    gameKey = k; GAME = GAMES[k].id; CACHE_KEY = GAMES[k].cache;
    let got; try { got = await loadRaw(); } catch (e) { continue; }
    if (seq !== allSeq) return;
    resetGame(); build(got.raw);
    for (const p of Object.values(people)) { if (!p.boards) continue;
      const t = tot[p.name.toLowerCase()] || (tot[p.name.toLowerCase()] = { name: p.name, pic: p.pic, flag: p.flag, cups: [0, 0, 0, 0, 0], games: [] });
      for (let i = 1; i <= 4; i++) t.cups[i] += p.cups[i];
      if (!t.pic && p.pic) t.pic = p.pic; t.games.push(k); }
  }
  // put the last game back, so its tabs and cards still work after this
  gameKey = back; GAME = GAMES[back].id; CACHE_KEY = GAMES[back].cache;
  try { const got = await loadRaw(); resetGame(); build(got.raw); table = Object.values(people).filter(x => x.boards).sort((a, b) => b.pts - a.pts); } catch (e) { /* fine */ }
  if (seq !== allSeq) return;
  const rows = Object.values(tot).filter(t => t.cups[1] + t.cups[2] + t.cups[3] + t.cups[4])
    .sort((a, b) => b.cups[1] - a.cups[1] || b.cups[2] - a.cups[2] || b.cups[3] - a.cups[3] || b.cups[4] - a.cups[4] || a.name.localeCompare(b.name));
  for (const t of rows) if (!people[t.name]) people[t.name] = { name: t.name, pic: t.pic, flag: t.flag, pts: 0, cups: [0, 0, 0, 0, 0], boards: 0, runs: [] }; // pictures for av()
  const trophy = p => `<img class="cup src" src="${p <= 3 ? SRC_TROPHY[p - 1] : "img/trophy-src-4.png"}" alt="${ord(p)}">`;
  $("all-table").innerHTML = `<thead><tr><th>#</th><th>Runner</th>${[1, 2, 3, 4].map(p => `<th class="num cuph c${p}">${ord(p)}</th>`).join("")}<th>Games</th></tr></thead><tbody>` +
    rows.map((t, i) => `<tr class="${isCrew(t.name) ? "crew" : ""}"><td class="rank">${i + 1}</td><td class="who">${av(t.name)}<button type="button" data-allp="${esc(t.name)}" data-game1="${t.games[0]}">${esc(t.name)}</button>${crewTag(t.name)}</td>` +
      [1, 2, 3, 4].map(p => `<td class="num cupc c${p}${t.cups[p] ? "" : " zero"}">${trophy(p)}<b>${t.cups[p]}</b></td>`).join("") +
      `<td class="games">${t.games.map(k => `<img src="img/games/${k}.png" alt="${GAMES[k].short}" title="${esc(GAMES[k].name)}">`).join("")}</td></tr>`).join("") + "</tbody>";
  $("status").textContent = `All games · ${rows.length} runners with a top-4 place · live from speedrun.com`;
  if (typeof window.srDecorateAll === "function") window.srDecorateAll();
}
// a name in All games opens that runner's card in their first game
document.addEventListener("click", e => { const b = e.target.closest("button[data-allp]"); if (!b) return;
  const n = b.dataset.allp, g = b.dataset.game1; history.replaceState(null, "", "?game=" + g);
  loadGame(g).then(() => showPlayer(n, true)); });
function start() {
  if (CREW.name) { $("site-name").textContent = CREW.name; document.title = CREW.name; }
  // option B (Panoz 2026-12-31): a chip per place in the trophy colours, one small line under
  $("points-rule").innerHTML = `<span class="pr-chips">${POINTS.map((n, i) => `<span class="p${i + 1}">${ord(i + 1)} <b>${n}</b></span>`).join("")}` +
    `${POINTS_AFTER ? `<span class="pafter">${ord(POINTS.length + 1)}+ <b>${POINTS_AFTER}</b></span>` : ""}</span>` +
    `<span class="pr-note">points per board${POINTS_AFTER ? ` · ${ord(POINTS.length + 1)} and below get ${POINTS_AFTER} for submitting` : ""} · full game counts extra · co-op doesn't score</span>`;
  crewLoaded = CREW.load ? CREW.load() : Promise.resolve(null);
  // the games' logos are the tabs (Panoz 2026-12-30)
  $("game-tabs").innerHTML = GAME_KEYS.map(k => `<button type="button" data-game="${k}" aria-pressed="false" title="${esc(GAMES[k].name)}"><img src="img/games/${k}.png" alt="${esc(GAMES[k].short)}"></button>`).join("") +
    `<button type="button" class="all-btn" data-game="all" aria-pressed="false" title="Every game added up">All<br>games</button>`;
  $("game-tabs").addEventListener("click", e => {
    const b = e.target.closest("button[data-game]");
    if (!b) return;
    if (b.dataset.game === "all") { history.replaceState(null, "", "?game=all"); showAllGames(); return; }
    if (b.dataset.game === gameKey && !document.body.classList.contains("allmode")) return;
    history.replaceState(null, "", "?game=" + b.dataset.game);
    loadGame(b.dataset.game);
  });
  // find a runner: jump to their card in the game on show
  if ($("find-runner")) $("find-runner").addEventListener("change", e => { const v = e.target.value.trim(), n = Object.keys(people).find(x => x.toLowerCase() === v.toLowerCase());
    if (n) { if (document.body.classList.contains("allmode")) loadGame(gameKey).then(() => showPlayer(n, true)); else showPlayer(n, true); e.target.value = ""; } });
  $("show-all").addEventListener("click", () => { crewOnly = false; renderStandings(); });
  $("show-crew").addEventListener("click", () => { crewOnly = true; renderStandings(); });
  $("grid").addEventListener("click", e => {
    const b = e.target.closest(".race button");
    if (b) toggleBoard(b.closest("tr"));
  });
  document.body.addEventListener("click", e => {
    const b = e.target.closest("button[data-player]");
    if (b) showPlayer(b.dataset.player, true);
  });
  if (new URLSearchParams(location.search).get("game") === "all") { loadGame(gameKey).then(showAllGames); return; }
  loadGame(gameKey).then(() => { if (/^#player=/.test(location.hash) && $("card").innerHTML) $("player").scrollIntoView(); });
}
start();
