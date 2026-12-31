// Madness Crew League - the page. Reads every table from Supabase (or the demo data), hands them to
// league-core.js to work out ratings, levels and brackets, and draws the result. Writes go straight
// to Supabase, whose own rules (supabase/schema.sql) decide who may do what; the buttons here only
// show what those rules would allow.
"use strict";

const CFG = window.LEAGUE || {};
const CORE = window.LeagueCore;
const CREWCFG = window.CREW || {};
const POINTS = Array.isArray(CREWCFG.points) && CREWCFG.points.length ? CREWCFG.points : [15, 12, 10, 8, 7, 6, 5, 4, 3, 2, 1];
const crewSet = new Set((CREWCFG.members || []).map(n => String(n).toLowerCase()));
const TABLES = ["players", "organisers", "seasons", "tournaments", "entries", "races", "race_results", "race_confirms", "race_list", "changes"];

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// a note's text with its web links made clickable (opens in a new tab); everything else stays plain text
const linkify = t => esc(t).replace(/\bhttps?:\/\/[^\s<>"']+/g, u => {
  const end = u.match(/[).,!?;:]+$/); const url = end ? u.slice(0, -end[0].length) : u;
  return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${end ? end[0] : ""}`;
});
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const fmtDay = t => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const fmtClock = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmtWhen = t => new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const COLS = ["#d6453f", "#2e86de", "#27ae60", "#9b59b6", "#e67e22", "#16a085", "#c0392b", "#34495e"];
function colour(name) { let h = 0; for (const c of String(name).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLS[h % COLS.length]; }

// ---------------------------------------------------------------- the store (Supabase or demo)

function supabaseStore() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const store = {
    demo: false, user: null,
    async init() {
      const { data } = await sb.auth.getSession();
      this.setUser(data.session);
      sb.auth.onAuthStateChange((_e, s) => { const was = this.user && this.user.id; this.setUser(s); if ((this.user && this.user.id) !== was) refresh(); });
    },
    setUser(s) {
      const u = s && s.user;
      const m = (u && u.user_metadata) || {};
      this.user = u ? { id: u.id, name: (m.custom_claims && m.custom_claims.global_name) || m.full_name || m.name || "driver", avatar: m.avatar_url || "" } : null;
    },
    async loadAll() {
      const out = {};
      await Promise.all(TABLES.map(async t => {
        let rows = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from(t).select("*").range(from, from + 999);
          if (error) throw new Error(t + ": " + error.message);
          rows = rows.concat(data);
          if (data.length < 1000) break;
        }
        out[t] = rows;
      }));
      return out;
    },
    async insert(t, rows) { const { data, error } = await sb.from(t).insert(rows).select(); if (error) throw new Error(error.message); return data; },
    async update(t, match, patch) {
      let q = sb.from(t).update(patch);
      for (const k in match) q = q.eq(k, match[k]);
      const { error } = await q; if (error) throw new Error(error.message);
    },
    async remove(t, match) {
      let q = sb.from(t).delete();
      for (const k in match) q = q.eq(k, match[k]);
      const { error } = await q; if (error) throw new Error(error.message);
    },
    async pendingClaims() { const { data, error } = await sb.rpc("pending_claims"); if (error) throw new Error(error.message); return data || []; },
    // the private key Madness HUD sends your online races with (supabase/game-results.sql, -v3.sql)
    async gameKey(rotate) { const { data, error } = await sb.rpc("my_game_key", { rotate: !!rotate }); if (error) throw new Error(error.message); return data; },
    // a race file from Madness HUD (Madness HUD results\*.json), sent with your own game key like the game does
    async submitRace(race) {
      const key = await this.gameKey(false);
      const { data, error } = await sb.rpc("submit_game_race", { p_key: key, p_race: race });
      if (error) throw new Error(error.message);
      return data;
    },
    // a race screenshot into the public race-shots bucket, in the sender's own folder (supabase/teams-shots.sql)
    async uploadShot(blob) {
      if (!this.user) throw new Error("Sign in to send a screenshot.");
      const path = `${this.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      const { error } = await sb.storage.from("race-shots").upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (error) throw new Error("Screenshot: " + error.message);
      return sb.storage.from("race-shots").getPublicUrl(path).data.publicUrl;
    },
    signIn() { return sb.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname } }); },
    async signOut() { await sb.auth.signOut(); this.user = null; },
    onChange(cb) { sb.channel("league").on("postgres_changes", { event: "*", schema: "public" }, cb).subscribe(); },
  };
  return store;
}

const LIVE = !!(CFG.supabaseUrl && CFG.supabaseKey && window.supabase);
const store = LIVE ? supabaseStore() : window.LeagueDemo;

// ---------------------------------------------------------------- state

let D = null;      // raw tables
let L = null;      // worked out by league-core
let me = null;     // my player row (from L.P), if signed in and linked
let isOrg = false;
let ladderSort = "rating";
let ladderOpen = null; // the driver whose stat sheet is open on the ladder
// Racing and Cops & Robbers are rated apart (Robin 2026-10-22): the ladder's switch, the records' switch.
// Level and XP stay one number for everything (they come from L, every game).
let ladderKind = "race", recKind = "race";
try { ladderKind = localStorage.getItem("madness-league-kind") || "race"; } catch (e) { /* private window: fine */ }
let LK = { race: null, cnr: null };   // the League worked out on racing only / Cops & Robbers only (for the picked game)
// games (Robby 2026-12-12, L1): every race has a game; the ladder, races, records and head to head follow the picked
// game, each game with its own ratings. Levels, XP and tournaments stay one for everything.
const GAMES = CFG.games && CFG.games.mm1 ? CFG.games : { mm1: { short: "MM1", name: "Midtown Madness" } };
const GKEYS = Object.keys(GAMES);
const gameOf = r => (r && r.game) || "mm1";
const gameCfg = k => { const g = GAMES[k] || GAMES.mm1; return k === "mm1" || !g.cities ? { ...g, place: "City", cities: CFG.cities, modes: CFG.modes, raceList: CFG.raceList } : g; };
// the mode rated apart from racing: Cops & Robbers in MM1 / MM2, Summit Rumble ("Rumbles") in MTM2, none in MTM1.
// Only games that have one show its switches, boxes and labels.
const splitMode = (k = curGame) => gameCfg(k).split || ((gameCfg(k).modes || []).includes("Cops & Robbers") ? "Cops & Robbers" : null);
const hasCnR = (k = curGame) => !!splitMode(k);
const splitLabel = (k = curGame) => gameCfg(k).splitLabel || splitMode(k) || "";
const splitShort = (k = curGame) => gameCfg(k).splitShort || (splitMode(k) === "Cops & Robbers" ? "CNR" : splitLabel(k));
let curGame = "mm1";
try { const k = localStorage.getItem("madness-league-game"); if (GAMES[k]) curGame = k; } catch (e) { /* fine */ }
let LG = {}, GL = null;   // the League worked out per game; GL = the picked game's
let openRace = null;                  // the race opened under its row in Latest results
let openT = null;  // open tournament id
let openP = null;  // open profile id
let seasonPick = null;
let showOldT = false; // every finished tournament in the list, not just the latest
let claims = [];      // organisers: who asked to be which driver
// Robby 2026-12-12: This week / This month / All-time on the ladder (weeks start Monday 00:00 US Eastern),
// "My races" in Latest results
let boardPeriod = "all";
try { boardPeriod = localStorage.getItem("madness-league-period") || "all"; } catch (e) { /* fine */ }
let mineOnly = false;
let feedTab = "results"; // Latest results: "results" (races) or "prest" (prestige-ups, on their own tab: Panoz 2026-12-29)
let feedShown = 15;   // how many races the Latest results list shows (Show more adds 30)

const P = id => L.P.get(id);
// drivers an organiser removed keep their name in old tournaments and race results (plain text, no
// profile), but leave every list, record and head-to-head
const nameOf = id => (P(id) ? P(id).name : "?");
const drivers = () => [...L.P.values()].filter(p => !p.hidden);
const isCrew = p => p && (crewSet.has(String(p.src_name || "").toLowerCase()) || crewSet.has(String(p.name).toLowerCase()));
const crewTag = p => isCrew(p) ? ` <img class="crewbadge" src="img/logo.png" alt="Madness Crew" title="Madness Crew">` : "";

// Cops & Robbers games (and C&R tournaments) on their own, or everything else (racing)
const isCnR = (mode, k = curGame) => !!mode && mode === splitMode(k);
// modes reported by score (highest wins) instead of finishing order
const SCORE_MODES = ["Cops & Robbers", "Summit Rumble"];
const scoredMode = mode => SCORE_MODES.includes(mode);
function gameData(D, k) {
  const races = D.races.filter(r => gameOf(r) === k);
  const ids = new Set(races.map(r => r.id));
  // each game only counts its own tournaments (Panoz 2026-12-30: MM1 tournaments were showing up in every game's records)
  const tournaments = D.tournaments.filter(t => tourGame(t) === k);
  return { ...D, races, tournaments, race_results: D.race_results.filter(x => ids.has(x.race_id)), race_confirms: D.race_confirms.filter(x => ids.has(x.race_id)) };
}
function pickGame(k) {
  curGame = GAMES[k] ? k : "mm1";
  try { localStorage.setItem("madness-league-game", curGame); } catch (e) { /* fine */ }
  if (!hasCnR()) { ladderKind = "race"; recKind = "race"; } // MTM1 / MTM2: racing only
  else { try { ladderKind = localStorage.getItem("madness-league-kind") || "race"; } catch (e) { /* fine */ } }
  for (const b of document.querySelectorAll('[data-kind="cnr"], [data-reckind="cnr"]')) b.textContent = splitLabel() || "Cops & Robbers";
  GL = LG[curGame];
  const gd = gameData(D, curGame);
  LK = { race: CORE.compute(splitData(gd, false), CFG, POINTS), cnr: CORE.compute(splitData(gd, true), CFG, POINTS) };
}
function splitData(D, cnr) {
  const races = D.races.filter(r => isCnR(r.mode) === cnr);
  const ids = new Set(races.map(r => r.id));
  // a tournament is C&R / Rumbles when most of its races were (its set mode only decides before any race is in) (Panoz 2026-12-30: an MTM2 Rumble tourney was counting as racing)
  const tourSplit = t => {
    const rs = D.races.filter(r => r.tournament_id === t.id);
    if (rs.length) return rs.filter(r => isCnR(r.mode)).length * 2 > rs.length;
    return isCnR(t.settings && t.settings.mode);
  };
  const tours = D.tournaments.filter(t => tourSplit(t) === cnr);
  const tids = new Set(tours.map(t => t.id));
  return { ...D, races, tournaments: tours, entries: D.entries.filter(e => tids.has(e.tournament_id)),
    race_results: D.race_results.filter(x => ids.has(x.race_id)), race_confirms: D.race_confirms.filter(x => ids.has(x.race_id)) };
}
// one driver's numbers for a kind of game ("all" = everything); a driver who never played that kind gets zeros
const NONE = { races: 0, wins: 0, podiums: 0, ratingValue: 0, recent: [], bestStreak: null, tournaments: [], h2h: new Map(), rival: null };
const statOf = (p, kind) => kind === "all" ? (GL && GL.P.get(p.id)) || NONE : !LK[kind] ? p : (LK[kind].P.get(p.id) || NONE);
const gamesWord = kind => kind === "race" ? "races" : "games"; // Overall mixes both, so it counts games too

// ---------------------------------------------------------------- how it works (idea 1): open unless you hid it
function renderHow() {
  let hidden = false;
  try { hidden = localStorage.getItem("madness-league-how") === "hidden"; } catch (e) { /* no storage: keep it open */ }
  $("how-body").hidden = hidden;
  $("how-hide").textContent = hidden ? "Show" : "Hide";
  $("how-hide").setAttribute("aria-expanded", String(!hidden));
}

// ---------------------------------------------------------------- head to head (idea 5, Robby 2026-12-12)
let h2hA = null, h2hB = null;
function renderH2H() {
  const el = $("h2h-body");
  if (!el) return;
  const G = p => GL.P.get(p.id) || NONE;
  const list = drivers().filter(p => G(p).races > 0).sort((a, b) => a.name.localeCompare(b.name));
  if (list.length < 2) { el.innerHTML = `<p class="none">Not enough ${esc(GAMES[curGame].short)} drivers yet: head to head needs two drivers with ${esc(GAMES[curGame].short)} races.</p>`; return; }
  if (!list.some(p => p.id === h2hA)) h2hA = null;
  if (!list.some(p => p.id === h2hB)) h2hB = null;
  const most = p => [...G(p).h2h.values()].filter(h => P(h.id) && !P(h.id).hidden).sort((x, y) => y.races - x.races)[0];
  if (!h2hA || !P(h2hA) || P(h2hA).hidden) {
    const start = (me && G(me).races ? me : null) || list.slice().sort((a, b) => G(b).races - G(a).races)[0];
    h2hA = start.id; h2hB = null;
  }
  if (!P(h2hB) || h2hB === h2hA) { const m = most(P(h2hA)); h2hB = m ? m.id : list.find(p => p.id !== h2hA).id; }
  const A = P(h2hA), B = P(h2hB), h = G(A).h2h.get(B.id) || { races: 0, w: 0, l: 0 };
  const opts = sel => list.map(p => `<option value="${p.id}"${p.id === sel ? " selected" : ""}>${esc(p.name)}</option>`).join("");
  const both = GL.races.filter(r => r.counted && r.results.some(x => x.player_id === A.id) && r.results.some(x => x.player_id === B.id))
    .sort((a, b) => b.at - a.at).slice(0, 8);
  const pl = (r, p) => { const x = r.results.find(y => y.player_id === p.id); return x.dnf ? "DNF" : ordinal(x.place); };
  const tot = h.w + h.l;
  el.innerHTML = `<div class="hth"><div class="h2h-side"><div class="h2h-pic" style="--c:${A.lv.rank.colour}">${mePic(A, A.lv)}</div><select id="h2h-a" aria-label="First driver">${opts(A.id)}</select><div class="h2h-n">${h.w}</div><div class="mini">wins</div></div>` +
    `<div class="mini h2h-vs"><b class="h2h-vsword">VS</b>${h.races} ${h.races === 1 ? "race" : "races"}</div>` +
    `<div class="h2h-side"><div class="h2h-pic" style="--c:${B.lv.rank.colour}">${mePic(B, B.lv)}</div><select id="h2h-b" aria-label="Second driver">${opts(B.id)}</select><div class="h2h-n r">${h.l}</div><div class="mini">wins</div></div></div>` +
    (tot ? `<div class="h2h-bar" role="img" aria-label="${esc(A.name)} ${h.w}, ${esc(B.name)} ${h.l}"><i style="width:${100 * h.w / tot}%"></i><b style="width:${100 * h.l / tot}%"></b></div>` : "") +
    (both.length ? `<div class="feed">${both.map(r => `<div class="feed-row"><span class="mini when">${fmtDay(r.at)}</span><div class="what">${esc([r.city, r.mode, r.race_name].filter(Boolean).join(" · ") || "Race")}</div>` +
      `<span class="h2h-res">${esc(A.name)} <b>${pl(r, A)}</b> · ${esc(B.name)} <b>${pl(r, B)}</b></span></div>`).join("")}</div>`
      : `<p class="none">${esc(A.name)} and ${esc(B.name)} haven't been in a counted race together yet.</p>`);
}
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

// crew members as saved in the database (exact spellings, for removing); null = not set up yet
let crewNames = null;
async function refresh() {
  try {
    const crewList = CREWCFG.load ? CREWCFG.load() : Promise.resolve(null);
    D = await store.loadAll();
    crewNames = await crewList;
    if (CREWCFG.apply) CREWCFG.apply(crewSet, crewNames);
    L = CORE.compute(D, CFG, POINTS);
    LG = Object.fromEntries(GKEYS.map(k => [k, CORE.compute(gameData(D, k), CFG, POINTS)]));
    pickGame(curGame);
  } catch (e) {
    setStatus("Couldn't load the league (" + e.message + "). Try again in a minute.", true);
    return;
  }
  const u = store.user;
  isOrg = !!(u && L.organisers.has(u.id));
  me = u ? [...L.P.values()].find(p => p.user_id === u.id) || null : null;
  claims = [];
  if (isOrg) try { claims = await store.pendingClaims(); } catch (e) { /* the list just stays empty */ }
  renderAll();
}
function setStatus(text, err) { $("status").textContent = text; $("status").classList.toggle("err", !!err); }

// ---------------------------------------------------------------- emblems (inline SVG, no images)

// a game's desktop icon as its tag; hover shows the name (Panoz 2026-12-30)
function gameTag(g) {
  const G = GAMES[g] ? g : "mm1";
  return `<span class="gtag g-${G}" title="${esc(GAMES[G].name)}"><img src="img/games/icons/${G}.png" alt="${esc(GAMES[G].short)}" width="20" height="20"></span>`;
}
// little twinkling sparkles for the top prestiges and Madness Master
const EMB_SPARKS = `<g class="e-sparks" fill="#fff">` + [[4, 5, 1], [28, 9, 0.8], [6, 27, 0.7]].map(([x, y, k], i) =>
  `<path class="e-sp e-sp${i}" d="M${x} ${y - 3 * k} L${x + k} ${y - k} L${x + 3 * k} ${y} L${x + k} ${y + k} L${x} ${y + 3 * k} L${x - k} ${y + k} L${x - 3 * k} ${y} L${x - k} ${y - k} Z"/>`).join("") + `</g>`;
// the moving parts around a prestige badge: colour pulses (P4+), a light sweep, rising sparks (P7+), circling sparks (P16+)
let embN = 0, lvTierClass = "", lvTierColour = "";
const LV_TIERS = ["#8f9c93", "#46dc5a", "#3d8bfd", "#ecd628", "#ff8a1a", "#ff4d4d"]; // grey, green, blue, yellow, orange, red: heats up to the top
function embFx(tier, body) {
  const lvl = { t0: 0, t1: 1, t2: 2, t3: 3, t4: 4, t5: 5, t6: 6, tm: 7 }[tier], id = "emc" + (++embN); // t0: level badges, a light sweep only
  const shape = (body.match(/<path [^>]*d="([^"]+)"/) || [])[1] || "";
  const scaled = /scale\(0\.86\)/.test(body) ? ` transform="translate(16 16) scale(0.86) translate(-16 -16)"` : "";
  const rips = lvl >= 2 ? `<g class="e-rips">${(lvl >= 4 ? [0, 1] : [0]).map(i => `<circle class="e-rip e-rip${i}" cx="16" cy="16" r="11" fill="none" stroke="${"var(--c)"}" stroke-width="1.4"/>`).join("")}</g>` : "";
  const sheen = `<defs><clipPath id="${id}"><path d="${shape}"${scaled}/>${tier === "tm" ? `<rect x="4" y="25" width="24" height="4"/>` : ""}</clipPath>` +
    `<linearGradient id="${id}g" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>` +
    `<g clip-path="url(#${id})"><rect class="e-sheen" x="-14" y="-4" width="9" height="40" fill="url(#${id}g)"/></g>`;
  const embers = lvl >= 3 ? `<g class="e-embers">${[[11, 0], [20, .6], [15, 1.2], [23, 1.8], [8, 2.4]].slice(0, lvl === 3 ? 2 : lvl === 4 ? 3 : 5)
    .map(([x, d], i) => `<circle class="e-em" cx="${x}" cy="24" r="1.1" fill="var(--c)" style="animation-delay:${d}s"/>`).join("")}</g>` : "";
  const orbs = lvl >= 5 ? `<g class="e-orbs">${(lvl >= 6 ? [0, 1] : [0]).map(i => `<g class="e-orb e-orb${i}"><circle cx="16" cy="0.8" r="1.5" fill="#fff"/></g>`).join("")}</g>` : "";
  return rips + body + sheen + orbs + embers;
}
const embTier = lv => lv.master ? "tm" : !lv.prestige ? "t0" : lv.prestige >= 20 ? "t6" : lv.prestige >= 16 ? "t5" : lv.prestige >= 11 ? "t4" : lv.prestige >= 7 ? "t3" : lv.prestige >= 4 ? "t2" : "t1";
function emblem(lv, px) {
  const c = lv.rank.colour;
  const s = px || 28;
  let body;
  if (lv.master) {
    body = `<path d="M4 25 L6 9 L12 16 L16 5 L20 16 L26 9 L28 25 Z" fill="${c}" stroke="#2b1d00" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<rect x="4" y="25" width="24" height="4" rx="1" fill="#ff7a1a" stroke="#2b1d00" stroke-width="1.2"/>` +
      `<circle cx="16" cy="18" r="2.4" fill="#ff4d5e"/>` + EMB_SPARKS;
  } else if (lv.prestige === 0) {
    // before prestige: a hexagon plate with the level, its rim and five dots in the tier colour (Panoz 2026-12-30)
    // 1–10 grey, 11–20 green, 21–30 blue, 31–40 yellow, 41–50 orange, 51–60 red (Panoz 2026-12-30)
    const t = Math.min(5, Math.floor((lv.level - 1) / 10));
    const tier = LV_TIERS[t], gid = "lvg" + (++embN);
    lvTierClass = " lt" + t; lvTierColour = tier;
    const hex = [0, 1, 2, 3, 4, 5].map(i => { const a = (Math.PI / 3) * i - Math.PI / 2; return (16 + 14 * Math.cos(a)).toFixed(1) + " " + (16 + 14 * Math.sin(a)).toFixed(1); }).join(" L");
    body = `<defs><radialGradient id="${gid}" cx=".5" cy=".35" r=".75"><stop offset="0" stop-color="#2c3640"/><stop offset="1" stop-color="#11161b"/></radialGradient></defs>` +
      `<path d="M${hex} Z" fill="url(#${gid})" stroke="${tier}" stroke-width="2" stroke-linejoin="round"/>` +
      [0, 1, 2, 3, 4, 5].map(i => `<circle cx="${8.5 + i * 3}" cy="8.2" r="1.05" fill="${i <= t ? tier : "#ffffff30"}"/>`).join("") +
      `<text x="16" y="22.4" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${lv.level >= 10 ? 12 : 13}" fill="${tier}">${lv.level}</text>`;
  } else {
    // a star in the prestige colour; more points every few prestiges. 11-20 start the points over and add a ring (11+),
    // which turns dashed with a dotted outer ring at 16+
    // the star shows the driver's level; hovering shows the prestige (Panoz 2026-12-30). The prestige guide, roll,
    // feed and pop-up pass showP to show the prestige number instead.
    const p = lv.prestige, round = p > 10 ? p - 10 : p, num = lv.showP ? p : lv.level;
    const pts = round >= 7 ? 8 : round >= 4 ? 6 : 5;
    // sunburst coin (Panoz 2026-12-30): the star's points burst out from behind a round coin that holds the number
    const R = p > 10 ? 14 : 15.5;
    let d = "";
    for (let i = 0; i < pts * 2; i++) {
      const r = i % 2 ? 9 : R, a = (Math.PI * i) / pts - Math.PI / 2;
      d += (i ? "L" : "M") + (16 + r * Math.cos(a)).toFixed(1) + " " + (16 + r * Math.sin(a)).toFixed(1) + " ";
    }
    const rings = (p > 10 ? `<circle class="e-r1" cx="16" cy="16" r="15.6" fill="none" stroke="${c}" stroke-width="1.3" stroke-dasharray="${p > 15 ? "3 1.6" : "none"}"/>` : "") +
      (p > 15 ? `<circle class="e-r2" cx="16" cy="16" r="17.6" fill="none" stroke="${c}" stroke-width=".7" stroke-dasharray="1 2.4" opacity=".8"/>` : "");
    body = rings + `<g class="e-star"><path d="${d}Z" fill="${c}" stroke="#101410" stroke-width="1.2" stroke-linejoin="round"/></g>` +
      `<circle class="e-coin" cx="16" cy="16" r="9.6" fill="#101410" stroke="${c}" stroke-width="1.6"/>` +
      `<text x="16" y="${num >= 10 ? 20.3 : 20.6}" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${num >= 10 ? 12.5 : 13.5}" fill="#fff">${num}</text>` + (p > 15 ? EMB_SPARKS : "");
  }
  const label = lv.master ? `${lv.rank.name} ${lv.masterLevel}` : lv.prestige ? (lv.showP ? `Prestige ${lv.prestige} · ${lv.rank.name}` : `Prestige ${lv.prestige} · ${lv.rank.name} · Level ${lv.level}`) : `Level ${lv.level}`;
  // animation tier: the higher the prestige, the more it moves (Panoz 2026-12-30)
  const tier = embTier(lv);
  return `<svg class="emb ${tier}${lv.prestige === 0 && !lv.master ? lvTierClass : ""}" style="--c:${lv.prestige === 0 && !lv.master ? lvTierColour : c}" width="${s}" height="${s}" viewBox="0 0 32 32" role="img" aria-label="${esc(label)}">${embFx(tier, body)}</svg>`;
}
const lvText = lv => lv.master ? `Master ${lv.masterLevel}` : (lv.prestige ? `P${lv.prestige} · ` : "") + `Lv ${lv.level}`;
const nameStyle = p => p.lv.prestige >= 1 || p.lv.master ? ` data-pt="${embTier(p.lv)}" data-p="${p.lv.master ? "m" : p.lv.prestige}" style="color:${p.lv.rank.colour};--c:${p.lv.rank.colour}"` : "";
// a driver's big picture (or first letter) with their prestige star as a badge in its corner (Panoz 2026-12-30)
function mePic(p, lv) {
  const pic = p.avatar_url ? `<img class="pic" src="${esc(p.avatar_url)}" alt="" loading="lazy" onerror="this.remove()">` : "";
  return `<span class="me-pic"><span class="av" style="background:${colour(p.name)}">${esc((p.name[0] || "?").toUpperCase())}${pic}</span>${emblem(lv, 38)}</span>`;
}
function who(p, opts) {
  const o = opts || {};
  if (p.hidden) return `<span class="who former" title="No longer in the League">${esc(p.name)}</span>`;
  const av = p.avatar_url ? `<img class="pic" src="${esc(p.avatar_url)}" alt="" loading="lazy" onerror="this.remove()">` : esc((p.name[0] || "?").toUpperCase());
  return `<span class="who">${o.noEmblem ? "" : emblem(p.lv, o.size || 44)}<span class="av" style="background:${colour(p.name)}">${av}</span>` +
    `<button type="button" data-act="profile" data-id="${p.id}"${nameStyle(p)}>${esc(p.name)}</button>${crewTag(p)}</span>`;
}
const placeChip = (place, field) => place == null ? `<span class="chip dnf" title="did not finish">DNF</span>` :
  `<span class="chip p${Math.min(place, 4)}" title="${ord(place)} of ${field}">${place}</span>`;

// ---------------------------------------------------------------- account + me

function renderAccount() {
  const a = $("account");
  if (store.demo) {
    const opts = D.players.filter(p => p.user_id && !p.hidden).map(p => `<option value="${esc(p.user_id || "")}"${store.user && store.user.id === p.user_id ? " selected" : ""}>${esc(p.name)}</option>`).join("");
    const guest = `<option value="u-guest"${store.user && store.user.id === "u-guest" ? " selected" : ""}>a new Discord user</option>`;
    a.innerHTML = `<label class="mini">Try as <select id="demo-as"><option value="">nobody (signed out)</option>${guest}${opts}</select></label>` +
      `<label class="mini"><input type="checkbox" id="demo-org"${isOrg ? " checked" : ""}> organiser</label>`;
    return;
  }
  if (store.user) {
    a.innerHTML = `${store.user.avatar ? `<img class="me-av" src="${esc(store.user.avatar)}" alt="">` : ""}<span class="mini">${esc(store.user.name)}${isOrg ? " · organiser" : ""}</span>` +
      `<button type="button" class="btn ghost" data-act="signout">Sign out</button>`;
  } else {
    a.innerHTML = `<button type="button" class="btn discord" data-act="signin">Sign in with Discord</button>`;
  }
}

function renderMe() {
  const s = $("me");
  if (!store.user) { s.hidden = true; return; }
  s.hidden = false;
  if (!me) {
    const asked = D.players.find(p => !p.user_id && p.claim_by === store.user.id);
    if (asked) {
      s.innerHTML = `<div class="card"><h3 class="h3">Waiting for an organiser</h3>
        <p class="sub">You asked to be <b>${esc(asked.name)}</b>. Once an organiser approves it, the driver and all its old races are yours.</p>
        <div class="row"><button type="button" class="btn ghost" data-act="claim-cancel" data-id="${asked.id}">Cancel the request</button></div></div>`;
      return;
    }
    const free = drivers().filter(p => !p.user_id && !p.claim_by).sort((a, b) => a.name.localeCompare(b.name));
    s.innerHTML = `<div class="card"><h3 class="h3">Link your driver</h3>
      <p class="sub">Raced on our Challonge, or an organiser already added you? Claim your name so your old races come with you${isOrg ? "" : ". An organiser approves it first"}. New here? Make a new driver.</p>
      <div class="row">${free.length ? `<label>Claim <select id="claim-pick">${free.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></label>
      <button type="button" class="btn" data-act="claim">${isOrg ? "That's me" : "That's me, ask an organiser"}</button><span class="mini">or</span>` : ""}
      <label>New driver <input id="new-name" maxlength="32" value="${esc(store.user.name)}"></label>
      <button type="button" class="btn" data-act="create-me">Create</button></div></div>`;
    return;
  }
  const lv = me.lv;
  const pct = lv.need ? Math.round((100 * lv.into) / lv.need) : 100;
  const R = CORE.levelRules(CFG);
  const prestigeBtn = ""; // prestige is automatic now (Robby 2026-12-22)
  const ch = me.thisWeek.map(c => `<div class="chal${c.got >= c.goal ? " done" : ""}"><span>${esc(c.text)}</span><span class="mini">${c.got}/${c.goal} · ${c.xp} XP</span>` +
    `<span class="bar"><i style="width:${Math.round((100 * c.got) / c.goal)}%"></i></span></div>`).join("");
  const wk = CORE.weekStart(L.nowWeek);
  s.innerHTML = `<div class="card me-card">
    <div class="me-head">${mePic(me, lv)}<div>
      <h3 class="h3"${nameStyle(me)}>${esc(me.name)}${crewTag(me)}</h3>
      <div class="meta">${esc(lv.master ? `${lv.rank.name} · Master level ${lv.masterLevel}` : `${lv.title} · ${lv.prestige ? `Prestige ${lv.prestige} ${lv.rank.name} · ` : ""}Level ${lv.level}`)} · rating ${me.ratingValue}</div>
      <div class="lvbar" title="${lv.into} / ${lv.need} XP"><i style="width:${pct}%"></i></div>
      <div class="mini">${lv.need ? `${lv.into.toLocaleString()} / ${lv.need.toLocaleString()} XP to ${lv.master ? "the next Master level" : "level " + (lv.level + 1)}` : "Top level"} · ${me.xp.toLocaleString()} XP in total</div>
    </div><div class="me-actions">${prestigeBtn}<button type="button" class="btn" data-act="report">Report a race</button>
      <button type="button" class="btn ghost" data-act="upload">Upload race files</button>
      <button type="button" class="btn ghost" data-act="profile" data-id="${me.id}">My profile</button></div></div>
    <div><div class="mini" style="margin-bottom:6px">This week's challenges (from ${fmtDay(wk)}, same for everyone)</div><div class="chals">${ch}</div></div>
  </div>`;
}

// ---------------------------------------------------------------- ladder

// ---------------------------------------------------------------- week / month boards
// points by place (POINTS) from the counted races of the period, the ladder's kind of game
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", hourCycle: "h23" });
function nyParts(t) { const o = {}; for (const x of NY.formatToParts(new Date(t))) o[x.type] = x.value; return o; }
// 00:00 in New York on that date, as a time (EST or EDT: 05:00 UTC is 00:00 or 01:00 there)
function nyMidnight(y, m, d) { const t = Date.UTC(y, m - 1, d, 5); return t - (+nyParts(t).hour % 24) * 36e5; }
function periodStart(t, per) {
  const p = nyParts(t), y = +p.year, m = +p.month, d = +p.day;
  if (per === "month") return nyMidnight(y, m, 1);
  const back = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  const day = new Date(Date.UTC(y, m - 1, d - back));
  return nyMidnight(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
}
const kindRaces = k => GL.races.filter(r => r.counted && (k === "all" || isCnR(r.mode) === (k === "cnr")));
function periodRows(races) {
  const rows = new Map();
  for (const r of races) for (const x of r.results) {
    const p = P(x.player_id);
    if (!p || p.hidden) continue;
    const row = rows.get(p.id) || rows.set(p.id, { p, pts: 0, wins: 0, races: 0 }).get(p.id);
    row.races++;
    // weekly / monthly points go by field size (Robby 2026-12-12, max 8 online): 1 for finishing + 1 for every
    // driver beaten, so winning an 8-car race is 8 and last is 1; a DNF scores nothing
    if (!x.dnf) { row.pts += Math.max(1, r.results.length - x.place + 1); if (x.place === 1) row.wins++; }
  }
  return [...rows.values()].sort((a, b) => b.pts - a.pts || b.wins - a.wins || a.races - b.races || a.p.name.localeCompare(b.p.name));
}
// "Driver of the week / month": the top of every finished week and month, racing and Cops & Robbers apart
let titleCache = null;
function titles() {
  if (titleCache && titleCache.L === GL) return titleCache.by;
  const by = new Map(), now = Date.now();
  for (const k of ["race", "cnr"]) for (const per of ["week", "month"]) {
    const cur = periodStart(now, per), groups = new Map();
    for (const r of kindRaces(k)) {
      const st = periodStart(r.at, per);
      if (st < cur) (groups.get(st) || groups.set(st, []).get(st)).push(r);
    }
    for (const list of groups.values()) {
      const top = periodRows(list)[0];
      if (!top || !top.pts) continue;
      const t = by.get(top.p.id) || by.set(top.p.id, {}).get(top.p.id);
      t[k + per] = (t[k + per] || 0) + 1;
    }
  }
  titleCache = { L: GL, by };
  return by;
}
const TITLE_NAMES = [["raceweek", "Driver of the week"], ["racemonth", "Driver of the month"], ["cnrweek", "CNR player of the week"], ["cnrmonth", "CNR player of the month"]];
function titlesHtml(p) {
  const t = titles().get(p.id);
  if (!t) return "";
  return `<div class="titles">${TITLE_NAMES.filter(([k]) => t[k]).map(([k, n]) => `<span class="title-badge">${n}${t[k] > 1 ? ` ×${t[k]}` : ""}</span>`).join("")}</div>`;
}
function renderPeriod() {
  const k = ladderKind, per = boardPeriod, word = gamesWord(k), now = Date.now();
  const from = periodStart(now, per), rows = periodRows(kindRaces(k).filter(r => r.at >= from));
  const prevFrom = periodStart(from - 36e5, per);
  const prev = periodRows(kindRaces(k).filter(r => r.at >= prevFrom && r.at < from))[0];
  const which = k === "race" ? "race" : k === "cnr" ? `${splitLabel()} game` : `race and ${splitLabel()} game`;
  const when = per === "week" ? `this week (since Monday ${fmtDay(from + 12 * 36e5)}, 00:00 US Eastern)`
    : `in ${new Date(from + 12 * 36e5).toLocaleDateString([], { month: "long", year: "numeric" })}`;
  $("ladder-sub").textContent = GAMES[curGame].short + ` · Points from every counted ${which} ${when}: 1 for finishing + 1 for every driver you beat (win an 8-car race = 8).` +
    (prev && prev.pts ? ` Last ${per}: ${prev.p.name} (${prev.pts} points).` : "");
  let h = `<thead><tr><th>#</th><th>Driver</th><th class="num">Points</th><th class="num">Wins</th><th class="num">${word === "games" ? "Games" : "Races"}</th></tr></thead><tbody>`;
  h += rows.map((r, i) => `<tr class="${isCrew(r.p) ? "crew" : ""}${me && r.p.id === me.id ? " mine" : ""}"><td class="rank">${i + 1}</td><td>${who(r.p)}</td>` +
    `<td class="num pts">${r.pts}</td><td class="num">${r.wins}</td><td class="num">${r.races}</td></tr>`).join("");
  if (!rows.length) h += `<tr><td colspan="5" class="loading">No ${word} yet ${per === "week" ? "this week" : "this month"}.</td></tr>`;
  $("ladder-table").innerHTML = h + "</tbody>";
}
// won-lost against other drivers: every race, one win for each driver you finished ahead of, a loss for each ahead of you
function wlOf(s) {
  let w = 0, l = 0;
  for (const h of s.h2h.values()) { const o = P(h.id); if (o && !o.hidden) { w += h.w; l += h.l; } }
  return { w, l, pct: w + l ? Math.round((100 * w) / (w + l)) : null };
}
const wlText = s => { const r = wlOf(s); return r.w + r.l ? `${r.w}–${r.l}` : "–"; };
// the car a driver drives most (races that carry cars: sent by the game, or picked in a report)
// a driver's most-used car / truck in one game (the picked one if none given): every mode counts
function favouriteCar(p, g = curGame) {
  const n = new Map(), paint = new Map();
  for (const r of L.races) if (gameOf(r) === g) for (const x of r.results) {
    if (x.player_id !== p.id || !x.car) continue;
    const m = isCustomCar(x.car) ? x.car : String(x.car).replace(/_\d+$/, "");
    n.set(m, (n.get(m) || 0) + 1);
    paint.set(x.car, (paint.get(x.car) || 0) + 1);
  }
  if (!n.size) return null;
  const [model, count] = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
  const car = [...paint.entries()].filter(([c]) => (isCustomCar(c) ? c : c.replace(/_\d+$/, "")) === model).sort((a, b) => b[1] - a[1])[0][0];
  return { car, count };
}

// ladder stats (Panoz 2026-12-30)
const curStreak = s => { let n = 0; for (const r of s.recent) { if (r.place === 1) n++; else break; } return n; };
// average finishing place, racing only (C&R / Rumbles games don't have a finishing order that means the same)
function avgFinish(p) {
  const f = statOf(p, "race").recent.filter(r => r.place != null);
  return f.length ? (f.reduce((a, r) => a + r.place, 0) / f.length).toFixed(2) : "–";
}
// C&R points (Panoz 2026-12-30): average points per game with a score entered, best score, times top scorer on their team
function cnrPoints(p) {
  let sum = 0, n = 0, best = null, mvp = 0;
  for (const x of statOf(p, "cnr").recent) {
    const r = x.race, me = r.results.find(y => y.player_id === p.id);
    if (!me || me.score == null) continue;
    const v = +me.score || 0; sum += v; n++;
    if (!best || v > best.score) best = { score: v, at: r.at };
    const mates = me.team ? r.results.filter(y => y.team === me.team) : [];
    if (mates.length > 1 && mates.every(y => (+y.score || 0) <= v)) mvp++;
  }
  return { avg: n ? Math.round(sum / n) : null, n, best, mvp };
}
function statSheet(p, s) {
  const rs = statOf(p, "race").recent, best = s.bestStreak ? s.bestStreak.n : 0, now = curStreak(s);
  const box = (v, l) => `<div class="sx"><b>${v}</b><span>${l}</span></div>`;
  if (ladderKind === "all" && hasCnR()) { // Overall: racing numbers from races, C&R / Rumbles numbers from those games
    const c = cnrPoints(p), lbl = splitShort();
    return `<tr class="sheet"><td colspan="${ladderKind === "cnr" ? 11 : 10}"><div class="sheet-in c3">` +
      box(s.races ? peakOf(s) : "–", "peak rating") + box(now >= 2 ? "🔥 " + now : now, "current win streak") + box(best, "best win streak") +
      box(avgFinish(p), "avg finish (racing)") +
      box(c.avg == null ? "–" : c.avg.toLocaleString(), `avg points (${esc(lbl)})`) + box(c.best ? c.best.score.toLocaleString() : "–", `best score (${esc(lbl)})` + (c.best ? " · " + fmtDay(c.best.at) : "")) +
      `</div></td></tr>`;
  }
  if (ladderKind === "cnr") {
    const c = cnrPoints(p);
    return `<tr class="sheet"><td colspan="${ladderKind === "cnr" ? 11 : 10}"><div class="sheet-in c3">` +
      box(s.races ? peakOf(s) : "–", "peak rating") + box(c.avg == null ? "–" : c.avg.toLocaleString(), "avg points") +
      box(c.best ? c.best.score.toLocaleString() : "–", "best score ever" + (c.best ? " · " + fmtDay(c.best.at) : "")) +
      box(now >= 2 ? "🔥 " + now : now, "current win streak") + box(best, "best win streak") + box(wlText(s), "won–lost") +
      `</div></td></tr>`;
  }
  return `<tr class="sheet"><td colspan="${ladderKind === "cnr" ? 11 : 10}"><div class="sheet-in">` +
    box(s.races ? peakOf(s) : "–", "peak rating") + box(avgFinish(p), "avg finish (racing)") + box(now >= 2 ? "🔥 " + now : now, "current win streak") +
    box(best, "best win streak") +
    `</div></td></tr>`;
}
function renderLadder() {
  const min = CFG.ladderMinRaces || 3;
  // the game logos by Find a driver: the same picker as the ladder's MM1 / MM2 / MTM1 / MTM2 buttons
  if ($("game-logos")) $("game-logos").innerHTML = GKEYS.map(k => `<button type="button" data-game="${k}" aria-pressed="${!allMode && k === curGame}" title="${esc(GAMES[k].name)}"><img src="img/games/${k}.png" alt="${esc(GAMES[k].name)}"></button>`).join("") +
    `<button type="button" data-game="all" class="all-btn" aria-pressed="${allMode}" title="Every game added up">All games</button>`;
  $("game-seg").innerHTML = GKEYS.map(k => `<button type="button" data-game="${k}" aria-pressed="${k === curGame}" title="${esc(GAMES[k].name)}">${esc(GAMES[k].short)}</button>`).join("");
  for (const b of document.querySelectorAll("[data-period]")) b.setAttribute("aria-pressed", String(b.dataset.period === boardPeriod));
  const sortSeg = document.querySelector('[aria-label="Sort the ladder by"]');
  if (sortSeg) sortSeg.hidden = boardPeriod !== "all";
  const kindSeg = document.querySelector('[aria-label="Which games"]');
  if (kindSeg) kindSeg.hidden = !hasCnR();
  if (boardPeriod !== "all") {
    for (const b of document.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === ladderKind));
    renderPeriod();
    return;
  }
  // speedrun-only drivers (added from speedrun.com, no League races in any game yet) stay off the ladder until they race (Panoz 2026-12-30)
  const raced = p => p.races || GKEYS.some(g => { const x = LG[g] && LG[g].P.get(p.id); return x && x.races; });
  const all = drivers().filter(p => !p.src_name || raced(p));
  const k = ladderKind, S = p => statOf(p, k), word = gamesWord(k);
  let ranked, rest = [];
  if (ladderSort === "rating") {
    ranked = all.filter(p => S(p).races >= min).sort((a, b) => S(b).ratingValue - S(a).ratingValue || S(b).wins - S(a).wins);
    // the other games list only drivers who've raced them (MM1 keeps everyone, as before)
    rest = all.filter(p => S(p).races < min && (curGame === "mm1" || S(p).races > 0)).sort((a, b) => S(b).races - S(a).races || a.name.localeCompare(b.name));
  } else if (ladderSort === "level") {
    ranked = all.slice().sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name));
  } else {
    ranked = all.filter(p => S(p).races).sort((a, b) => S(b).wins - S(a).wins || S(b).podiums - S(a).podiums || S(b).ratingValue - S(a).ratingValue);
    rest = all.filter(p => !S(p).races);
  }
  const which = k === "race" ? "racing" : k === "cnr" ? splitLabel() : `every game, racing and ${splitLabel()} together`;
  $("ladder-sub").textContent = GAMES[curGame].short + " · " + (ladderSort === "rating"
    ? `Skill rating from ${which}. It needs ${min} ${word} to get a place; new drivers start at 1000.`
    : ladderSort === "level" ? `Everyone by total XP, prestige included (one level for every game${hasCnR() ? `, racing and ${splitLabel()}` : ""}).` : `Most wins in ${which}.`);
  for (const b of document.querySelectorAll("[data-sort]")) b.setAttribute("aria-pressed", String(b.dataset.sort === ladderSort));
  for (const b of document.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === ladderKind));
  // the ladder (Panoz 2026-12-30, option E1): rating with its move over the last 5, wins, games,
  // win %, podium %, a 🔥 win streak, won–lost and the last 5 (average finish lives in the stat sheet only); a click on a row opens that driver's stat sheet
  const MEDAL = { 1: "#ecd628", 2: "#c9d1d6", 3: "#c47a3a" };
  const pct = (a, b) => b ? Math.round((100 * a) / b) + "%" : "–";
  const formOf = s => s.recent.slice(0, 5).map(r => r.place == null ? `<i class="lf dnf" title="did not finish">DNF</i>` :
    `<i class="lf"${MEDAL[r.place] ? ` style="background:${MEDAL[r.place]};color:#141414"` : ""} title="${ord(r.place)} of ${r.field}">${r.place}</i>`).join("");
  const trendOf = s => { const h = s.history; if (h.length < 2) return "";
    const d = h[h.length - 1].rating - h[Math.max(0, h.length - 6)].rating;
    return `<small class="ltr${d > 0 ? " up" : d < 0 ? " dn" : ""}" title="rating change over the last 5">${d > 0 ? "▲ " + d : d < 0 ? "▼ " + -d : "–"}</small>`; };
  const avgPts = p => { const c = cnrPoints(p); return c.avg == null ? `<span class="ldim">–</span>` : c.avg.toLocaleString(); };
  const fireOf = s => { const n = curStreak(s); return n >= 2 ? `<b class="lhot" title="${n} wins in a row">🔥 ${n}</b>` : `<span class="ldim">–</span>`; };
  const row = (p, i) => {
    const s = S(p), open = ladderOpen === p.id;
    return `<tr class="lrow${isCrew(p) ? " crew" : ""}${me && p.id === me.id ? " mine" : ""}${open ? " open" : ""}" data-lrow="${p.id}" title="Click for ${esc(p.name)}'s stat sheet"><td class="rank">${i == null ? "–" : i + 1}</td><td>${who(p)}</td>` +
      `<td class="num pts">${s.races ? s.ratingValue : "–"}${s.races ? trendOf(s) : ""}</td><td class="num">${s.wins}</td><td class="num">${s.races}</td>` +
      `<td class="num">${pct(s.wins, s.races)}</td><td class="num">${k === "all" ? pct(statOf(p, "race").podiums, statOf(p, "race").races) : pct(s.podiums, s.races)}</td>${k === "cnr" ? `<td class="num">${avgPts(p)}</td>` : ""}<td class="num">${fireOf(s)}</td><td class="num wl">${wlText(s)}</td>` +
      `<td><span class="form">${formOf(s)}</span></td></tr>` + (open ? statSheet(p, s) : "");
  };
  let h = `<thead><tr><th>#</th><th>Driver</th><th class="num">Rating</th><th class="num">Wins</th><th class="num">${word === "games" ? "Games" : "Races"}</th>` +
    `<th class="num">Win %</th><th class="num"${k === "all" ? ` title="Racing only: ${esc(splitLabel())} games have no podium"` : ""}>Podium</th>${k === "cnr" ? `<th class="num" title="Average points per game (games with a score entered)">Avg points</th>` : ""}<th class="num" title="Wins in a row right now">Streak</th>` +
    `<th class="num" title="Won–lost against other drivers: one win for each driver you finish ahead of, one loss for each who finishes ahead of you">W–L</th><th>Last 5</th></tr></thead><tbody>`;
  h += ranked.map((p, i) => row(p, i)).join("");
  if (rest.length) h += `<tr class="divider"><td colspan="${k === "cnr" ? 11 : 10}">${ladderSort === "rating" ? `Fewer than ${min} ${word}` : `No ${word} yet`}</td></tr>` + rest.map(p => row(p, null)).join("");
  if (!all.length) h += `<tr><td colspan="${k === "cnr" ? 11 : 10}" class="loading">No drivers yet. Sign in and create yours.</td></tr>`;
  $("ladder-table").innerHTML = h + "</tbody>";
}

// ---------------------------------------------------------------- tournaments

const STATUS = { signup: "Sign-up open", checkin: "Check-in", live: "Live", done: "Finished" };
function tourSort(a, b) {
  const o = { live: 0, checkin: 1, signup: 2, done: 3 };
  return o[a.status] - o[b.status] || (a.status === "done" ? String(b.starts_at).localeCompare(String(a.starts_at)) : String(a.starts_at).localeCompare(String(b.starts_at)));
}
// a tournament the organiser marked "Counts as: casual races": it leaves the Tournaments list, and its races show as casual
const isCasualT = t => !!t && (t.settings || {}).counts === "races";
const tourOf = r => { const t = r.tournament_id && D.tournaments.find(x => x.id === r.tournament_id); return t && !isCasualT(t) ? t : null; };
const tourGame = t => (t.settings && t.settings.game) || "mm1";
function renderTourList() {
  $("new-tournament").hidden = !isOrg;
  // finished ones beyond the latest few fold away (the Challonge history alone is 25)
  // the picked game's tournaments only (Robby 2026-12-13: MM2 / MTM2 Challonge history; settings.game, MM1 if none)
  const all = D.tournaments.filter(t => tourGame(t) === curGame && (!isCasualT(t) || t.id === openT)).sort(tourSort);
  const keep = all.filter(t => t.status !== "done").length + 6;
  const ts = showOldT ? all : all.filter((t, i) => i < keep || t.id === openT);
  const more = all.length - ts.length;
  $("tlist").innerHTML = ts.map(t => {
    const v = L.tours.get(t.id);
    const n = D.entries.filter(e => e.tournament_id === t.id).length;
    const champ = (v.awarded || (v.raceOnly && !v.casual)) && v.places.find(x => x.place === 1);
    return `<button type="button" class="tcard${openT === t.id ? " open" : ""}" data-act="open-t" data-id="${t.id}">
      <span class="st ${t.status}">${STATUS[t.status]}</span><b>${gameTag(tourGame(t))}${esc(t.name)}</b>
      <span class="mini">${esc(CORE.FORMATS[t.format])} · ${n} driver${n === 1 ? "" : "s"}${t.starts_at ? " · " + fmtWhen(t.starts_at) : ""}</span>
      ${champ ? `<span class="mini win">Won by ${esc(nameOf(champ.id))}</span>` : ""}</button>`;
  }).join("") + (more ? `<button type="button" class="tcard more" data-act="old-t"><b>+ ${more} older</b><span class="mini">Show every finished tournament</span></button>` : "") ||
    `<p class="none">No tournaments yet.${isOrg ? " Make one with New tournament." : ""}</p>`;
  renderTour();
}

function matchBox(t, m, v) {
  const nm = id => id === null ? `<i class="bye">bye</i>` : id === undefined ? `<i class="tbd">waiting</i>` : bkAv(id) + esc(nameOf(id));
  const side = (id, wins) => `<div class="side${m.done && m.winner === id && id ? " won" : ""}${me && id === me.id ? " mine" : ""}"><span>${nm(id)}</span><b>${m.a != null && m.b != null ? wins : ""}</b></div>`;
  const ready = m.a && m.b && !m.done && t.status === "live";
  const can = ready && (isOrg || (me && (me.id === m.a || me.id === m.b)));
  const pend = v.pending.some(r => r.match_key === m.key);
  return `<div class="match${m.done ? " done" : ""}${ready ? " ready" : ""}">${m.table ? `<div class="mlabel">table ${m.table}</div>` : ""}${side(m.a, m.winsA)}${side(m.b, m.winsB)}` +
    (can ? `<button type="button" class="btn small" data-act="report" data-t="${t.id}" data-key="${esc(m.key)}" data-players="${m.a},${m.b}">Report</button>` : "") +
    (pend ? `<div class="mini warn">result waiting to be verified</div>` : "") + `</div>`;
}

// ---------------------------------------------------------------- brackets: the whole tree on wide
// screens, one round at a time on phones; tapping a driver lights up their path

const BK = { W: 188, H: 56, SLOT: 34, PITCH: 236, HEAD: 26, PAD: 14 };
let follow = null;      // player id whose matches are lit up
const roundPick = {};   // tournament id -> which round the phone view shows
const seedPick = { t: null, sel: null }; // bracket preview before Start: tap two drivers to swap their seeds

// every match with a short code (A, B, C… like Challonge), a section (W winners, L losers, P placement),
// a column, and src: where each side came from ([match key, loser?])
function bracketModel(v, t) {
  // a score tournament played over single races shows the scores instead of race wins
  if (t && t.settings && t.settings.scoring === "scores" && (t.settings.bestOf || 1) === 1 && v.kind === "bracket") {
    const show = m => (m.scoreA != null ? { ...m, winsA: m.scoreA, winsB: m.scoreB } : m);
    v = { ...v, rounds: v.rounds.map(r => r.map(show)), final: v.final.map(show), losers: v.losers.map(r => r.map(show)) };
  }
  if (v.kind === "imported") {
    const ms = v.rounds.flat();
    const reset = m => m.src[0] && m.src[1] && m.src[0][0] === m.src[1][0];
    return ms.map(m => ({ ...m, sec: m.r > 0 ? "W" : m.r < 0 ? "L" : "P", col: Math.abs(m.r) - 1 + (reset(m) ? 1 : 0) }));
  }
  const k = v.rounds.length;
  const colOf = m => +m.key.slice(1).split("-")[0] - 1;
  const ms = [...v.rounds.flat().map(m => ({ ...m, sec: "W", col: colOf(m) })), ...v.final.map((m, i) => ({ ...m, sec: "W", col: k + i })),
    ...v.losers.flat().map(m => ({ ...m, sec: "L", col: colOf(m) }))]
    .filter(m => m.a !== null && m.b !== null); // byes aren't matches: that driver just shows up a round later
  const letter = i => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
  ms.forEach((m, i) => { m.code = letter(i); });
  return ms;
}

// each match sits between the two matches that feed it; a side with no feeding match in this section
// (a bye, or a driver dropping in from the winners' side) takes one slot
function treeLayout(part) {
  const byKey = new Map(part.map(m => [m.key, m]));
  const feed = (m, i) => { const s = m.src[i]; return s && !s[1] && byKey.has(s[0]) && s[0] !== m.key ? byKey.get(s[0]) : null; };
  const fed = new Set(part.flatMap(m => [feed(m, 0), feed(m, 1)]).filter(Boolean).map(m => m.key));
  const pos = new Map();
  let slot = 0;
  const place = m => {
    if (pos.has(m.key)) return pos.get(m.key);
    pos.set(m.key, null); // guards a reset match fed twice by the same final
    const ys = [0, 1].map(i => { const c = feed(m, i); return c && pos.get(c.key) !== null ? place(c) : (slot++ + 0.5) * BK.SLOT; });
    pos.set(m.key, (ys[0] + ys[1]) / 2);
    return pos.get(m.key);
  };
  part.filter(m => !fed.has(m.key)).sort((a, b) => b.col - a.col).forEach(place);
  return { pos, height: slot * BK.SLOT };
}

function canReport(t, m) {
  const ready = m.a && m.b && !m.done && t.status === "live";
  return ready && (isOrg || (me && (me.id === m.a || me.id === m.b)));
}
// a driver's profile picture (or their first letter) for bracket rows (Panoz 2026-12-29)
function bkAv(id) {
  const p = P(id); if (!p) return "";
  // the first letter sits under the picture, so a picture that fails to load still leaves the letter
  const pic = esc((p.name[0] || "?").toUpperCase()) + (p.avatar_url && !p.hidden ? `<img class="pic" src="${esc(p.avatar_url)}" alt="" loading="lazy" onerror="this.remove()">` : "");
  return `<span class="av bk-av" style="background:${colour(p.name)}" aria-hidden="true">${pic}</span>`;
}
function bkName(id, v) {
  if (id === null) return `<span class="bk-nm"><i class="bye">bye</i></span>`;
  if (id === undefined) return `<span class="bk-nm"><i class="tbd">waiting</i></span>`;
  const seed = v.seeds.indexOf(id) + 1;
  if (seedPick.t) return `<span class="bk-nm${seedPick.sel === id ? " me" : ""}" role="button" tabindex="0" data-act="seed-pick" data-t="${seedPick.t}" data-id="${id}" title="Tap another driver to swap">${seed ? `<small>${seed}</small>` : ""}${bkAv(id)}${esc(nameOf(id))}</span>`;
  if (P(id) && P(id).hidden) return `<span class="bk-nm former" title="No longer in the League">${seed ? `<small>${seed}</small>` : ""}${bkAv(id)}${esc(nameOf(id))}</span>`;
  return `<span class="bk-nm${follow === id ? " me" : ""}${me && me.id === id ? " mine" : ""}" role="button" tabindex="0" data-act="follow" data-id="${id}">${seed ? `<small>${seed}</small>` : ""}${bkAv(id)}${esc(nameOf(id))}</span>`;
}
function bkRows(v, m, byKey) {
  const row = (id, wins, s) => {
    // always three cells, so the score lines up on the right
    const from = `<span class="from">${s && s[1] && byKey.get(s[0]) ? `from ${esc(byKey.get(s[0]).code)}` : ""}</span>`;
    const shown = m.a != null && m.b != null && (m.done || wins) ? wins : "";
    return `<div class="bk-row${m.done && id && m.winner === id ? " w" : ""}">${bkName(id, v)}${from}<b>${shown}</b></div>`;
  };
  return row(m.a, m.winsA, m.src[0]) + row(m.b, m.winsB, m.src[1]);
}
function bkClass(t, v, m) {
  const lit = follow && (m.a === follow || m.b === follow);
  return `${m.done ? " done" : ""}${canReport(t, m) ? " ready" : ""}${v.pending.some(r => r.match_key === m.key) ? " pend" : ""}${lit ? " hl" : ""}`;
}
const reportBtn = (t, m, cls) => canReport(t, m) ? `<button type="button" class="${cls}" data-act="report" data-t="${t.id}" data-key="${esc(m.key)}" data-players="${m.a},${m.b}">Report</button>` : "";

// how wide a name is in the bracket's font
const bkTextWidth = (() => {
  let c = null;
  return text => {
    if (!c) c = document.createElement("canvas").getContext("2d");
    c.font = `600 13.5px ${getComputedStyle(document.body).fontFamily}`;
    return c.measureText(text).width;
  };
})();
function bracketTree(t, v, ms) {
  const byKey = new Map(ms.map(m => [m.key, m]));
  // boxes as wide as the longest name needs (seed, picture, name, score), so names show in full (Panoz 2026-12-29)
  // measured in the bracket's own font (bold 13.5px), plus seed number, picture, match code and score, with a little room to spare
  const longest = Math.max(0, ...(v.seeds || []).map(id => bkTextWidth(String(nameOf(id) || ""))));
  const W = Math.max(BK.W, Math.min(440, Math.ceil(longest * 1.08 + 22 + 24 + 58 + 44))), PITCH = W + (BK.PITCH - BK.W);
  const hasL = ms.some(m => m.sec === "L");
  let html = "", svg = "", y0 = 0, w = 0;
  for (const [sec, title] of [["W", hasL ? "Winners' bracket" : ""], ["L", "Losers' bracket"]]) {
    const part = ms.filter(m => m.sec === sec);
    if (!part.length) continue;
    const L = treeLayout(part);
    if (title) html += `<div class="bk-sect" style="top:${y0}px">${title}</div>`;
    const top = y0 + (title ? 32 : 0) + BK.HEAD;
    const heads = new Map();
    for (const m of part) {
      const x = BK.PAD + m.col * PITCH, y = top + L.pos.get(m.key);
      heads.set(m.col, heads.get(m.col) || m.label);
      html += `<div class="bk-m${bkClass(t, v, m)}" style="left:${x}px;top:${y - BK.H / 2}px;width:${W}px"><span class="bk-id">${esc(m.code)}</span><div class="bk-rows">${bkRows(v, m, byKey)}</div>${reportBtn(t, m, "bk-go")}</div>`;
      m.src.forEach((s, i) => {
        const c = s && !s[1] && byKey.get(s[0]);
        if (!c || c.sec !== sec || c === m || !L.pos.has(c.key)) return;
        const x1 = BK.PAD + c.col * PITCH + W, y1 = top + L.pos.get(c.key), y2 = y + (i ? 13 : -13), mx = (x1 + x) / 2;
        svg += `<path class="${follow && c.winner === follow ? "hl" : ""}" d="M${x1} ${y1}H${mx}V${y2}H${x}"/>`;
      });
      w = Math.max(w, x + W + BK.PAD);
    }
    for (const [c, l] of heads) html += `<div class="bk-col" style="left:${BK.PAD + c * PITCH}px;top:${top - BK.HEAD + 4}px">${esc(l)}</div>`;
    y0 = top + L.height + 22;
  }
  const place = ms.filter(m => m.sec === "P");
  const placeHtml = place.length ? `<h4 class="lbh">Placement matches</h4><div class="bk-place" style="grid-template-columns:repeat(auto-fill, minmax(${W}px, 1fr))">${place.map(m =>
    `<div><div class="bk-col">${esc(m.label)}</div><div class="bk-m${bkClass(t, v, m)}"><span class="bk-id">${esc(m.code)}</span><div class="bk-rows">${bkRows(v, m, byKey)}</div></div></div>`).join("")}</div>` : "";
  return `<div class="bk-stage"><div class="bk-tree${follow ? " has-hl" : ""}" style="width:${w}px;height:${y0}px"><svg width="${w}" height="${y0}" aria-hidden="true">${svg}</svg>${html}</div></div>${placeHtml}`;
}

function bracketCards(t, v, ms) {
  const byKey = new Map(ms.map(m => [m.key, m]));
  const rank = m => ({ W: 0, L: 1, P: 2 }[m.sec]) * 1000 + m.col;
  const groups = [];
  for (const m of ms.slice().sort((a, b) => rank(a) - rank(b))) {
    const g = groups.find(x => x.label === m.label);
    if (g) g.ms.push(m); else groups.push({ label: m.label, sec: m.sec, ms: [m] });
  }
  if (!groups.length) return "";
  // phones open on the round being played, or the last one when it's over
  let i = roundPick[t.id];
  if (i == null || i >= groups.length) {
    i = groups.findIndex(g => g.ms.some(m => m.a && m.b && !m.done));
    if (i < 0) i = groups.findIndex(g => g.sec !== "P" && g.ms.some(m => !m.done));
    if (i < 0) i = groups.filter(g => g.sec !== "P").length - 1;
  }
  const next = (m, loser) => ms.find(x => x.src.some(s => s && s[0] === m.key && s[1] === loser));
  const who = id => id ? `<b>${esc(nameOf(id))}</b>` : "The winner";
  const card = m => {
    const wn = next(m, false), ln = next(m, true);
    const win = m.done ? m.winner : null, lose = m.done ? m.loser : null;
    const goes = wn ? `${who(win)} goes to ${esc(wn.label)} (${esc(wn.code)})` : m.sec === "P" ? `${who(win)} takes ${esc(m.label.replace(/ match.*/, ""))}` : `${who(win)} wins the tournament`;
    const drops = ln ? `${lose ? who(lose) : "The loser"} drops to ${esc(ln.label)} (${esc(ln.code)})` : `${lose ? who(lose) : "The loser"} is out`;
    return `<div class="bk-card${bkClass(t, v, m)}"><div class="bk-ctop"><span>Match ${esc(m.code)}</span><span>${esc(m.label)}</span></div>${bkRows(v, m, byKey)}` +
      `<div class="bk-next"><span>${goes}</span><span>${drops}</span></div>${reportBtn(t, m, "btn small")}` +
      (v.pending.some(r => r.match_key === m.key) ? `<div class="mini warn">result waiting to be verified</div>` : "") + `</div>`;
  };
  return `<div class="bk-chips" role="group" aria-label="Rounds">${groups.map((g, n) => `<button type="button" class="${g.sec === "L" ? "lb" : ""}" aria-pressed="${n === i}" data-act="bk-round" data-t="${t.id}" data-i="${n}">${esc(g.label)}</button>`).join("")}</div>` +
    `<div class="bk-cards${follow ? " has-hl" : ""}">${groups[i].ms.map(card).join("")}</div>` +
    `<div class="bk-pager"><button type="button" class="btn ghost small" data-act="bk-round" data-t="${t.id}" data-i="${i - 1}"${i ? "" : " disabled"}>← Previous round</button>` +
    `<button type="button" class="btn ghost small" data-act="bk-round" data-t="${t.id}" data-i="${i + 1}"${i < groups.length - 1 ? "" : " disabled"}>Next round →</button></div>`;
}

function bracketView(t, v) {
  const ms = bracketModel(v, t);
  const fol = follow && P(follow) ? `<div class="bk-follow">Following <b>${esc(nameOf(follow))}</b><button type="button" class="btn ghost small" data-act="profile" data-id="${follow}">Profile</button><button type="button" class="btn ghost small" data-act="unfollow">Stop following</button></div>`
    : seedPick.t ? `<p class="mini">${seedPick.sel ? `Now tap who <b>${esc(nameOf(seedPick.sel))}</b> swaps places with.` : "Tap two drivers to swap their places."}</p>`
    : `<p class="mini">Tap a driver's name to follow their path.${ms.some(m => canReport(t, m)) ? " Matches you can report are lit up." : ""}</p>`;
  return `<div class="bk-box"><div class="bk-tools"><button type="button" class="btn ghost small" data-act="bk-full" aria-pressed="false">⛶ Full screen</button></div>` + fol +
    `<div class="bk-wide">${bracketTree(t, v, ms)}</div><div class="bk-narrow">${bracketCards(t, v, ms)}</div></div>`;
}

function standingsTable(rows, cols) {
  return `<div class="tw"><table><thead><tr><th>#</th><th>Driver</th>${cols.map(c => `<th class="num">${c[0]}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r, i) => `<tr class="${me && r.id === me.id ? "mine" : ""}"><td class="rank">${i + 1}</td><td>${P(r.id) ? who(P(r.id), { size: 32 }) : "?"}</td>${cols.map(c => `<td class="num">${c[1](r)}</td>`).join("")}</tr>`).join("") +
    `</tbody></table></div>`;
}

function renderTour() {
  const box = $("tview");
  const t = D.tournaments.find(x => x.id === openT);
  if (!t) { box.innerHTML = ""; return; }
  const v = L.tours.get(t.id);
  const st = t.settings || {};
  const entries = D.entries.filter(e => e.tournament_id === t.id);
  const mine = me && entries.find(e => e.player_id === me.id);
  const open = t.status === "signup" || t.status === "checkin";

  const facts = [t.format === "imported" ? `${st.original || "Tournament"} on Challonge` : CORE.FORMATS[t.format]];
  if (["single_elim", "double_elim", "round_robin", "swiss"].includes(t.format)) facts.push(`best of ${st.bestOf || 1}`);
  if (t.format === "heats") facts.push(`heats of ${v.heatSize}, top ${v.advance} go through, final over ${st.finalRaces || 1} race${(st.finalRaces || 1) > 1 ? "s" : ""}`);
  if (t.format === "points") facts.push(st.races ? `${st.races} races` : "races until the organiser ends it");
  if (t.format === "swiss") facts.push(`${v.total} rounds`);
  if (t.format === "double_elim") facts.push(st.gfReset === false ? "no grand final reset" : "grand final reset");
  if (st.scoring === "scores") facts.push("results by score");
  if (st.city) facts.push(st.city);
  if (st.mode) facts.push(st.mode);
  const season = D.seasons.find(s => s.id === t.season_id);
  if (season) facts.push(season.name);

  let acts = "";
  if (me && open && !mine) acts += `<button type="button" class="btn" data-act="signup" data-t="${t.id}">Sign up</button>`;
  if (mine && t.status === "checkin" && !mine.checked_in) acts += `<button type="button" class="btn hot" data-act="checkin" data-t="${t.id}">Check in</button>`;
  if (mine && open) acts += `<button type="button" class="btn ghost" data-act="dropout" data-t="${t.id}">Drop out</button>`;
  if (!store.user && open) acts += `<span class="mini">Sign in to sign up.</span>`;
  if (isOrg) acts += `<button type="button" class="btn ghost" data-act="org-edit-t" data-t="${t.id}">✎ Edit</button>`;
  if (isOrg && t.format === "imported") acts += `<button type="button" class="btn ghost danger" data-act="del-t" data-t="${t.id}">Delete</button>`;
  else if (isOrg) {
    if (t.status === "signup") acts += `<button type="button" class="btn ghost" data-act="status" data-t="${t.id}" data-s="checkin">Open check-in</button>`;
    if (open) acts += `<button type="button" class="btn hot" data-act="start" data-t="${t.id}">Start</button>`;
    if (t.status === "live") acts += `<button type="button" class="btn" data-act="status" data-t="${t.id}" data-s="done">Mark finished</button>`;
    if (t.status === "done") acts += `<button type="button" class="btn ghost" data-act="status" data-t="${t.id}" data-s="live">Reopen</button>`;
    acts += `<button type="button" class="btn ghost danger" data-act="del-t" data-t="${t.id}">Delete</button>`;
  }

  // who's in
  // before Start, organisers set the seeds: arrows here, By rating / Shuffle, or swap two in the preview
  const seeding = isOrg && open && t.format !== "imported";
  const seedList = v.seeds.map((id, i) => {
    const e = entries.find(x => x.player_id === id);
    return `<li><span class="seed">${i + 1}</span>${P(id) ? who(P(id), { size: 32 }) : "?"}${t.status === "checkin" ? (e && e.checked_in ? ` <span class="ok">checked in</span>` : ` <span class="mini">not checked in</span>`) : ""}` +
      (seeding ? ` <span class="seedctl"><button type="button" class="x" data-act="seed-move" data-t="${t.id}" data-id="${id}" data-d="-1" aria-label="Seed higher"${i ? "" : " disabled"}>▲</button>` +
        `<button type="button" class="x" data-act="seed-move" data-t="${t.id}" data-id="${id}" data-d="1" aria-label="Seed lower"${i < v.seeds.length - 1 ? "" : " disabled"}>▼</button>` +
        `<button type="button" class="x" data-act="kick" data-t="${t.id}" data-id="${id}" title="Remove">×</button></span>` : "") + `</li>`;
  }).join("");
  const seedTools = seeding && v.seeds.length > 1 ? `<div class="row seedtools"><button type="button" class="btn ghost small" data-act="seed-rating" data-t="${t.id}">By rating</button>` +
    `<button type="button" class="btn ghost small" data-act="seed-shuffle" data-t="${t.id}">Shuffle</button></div>` : "";
  const benched = open ? "" : entries.filter(e => e.seed == null).map(e => esc(nameOf(e.player_id))).join(", ");
  const addable = isOrg && open ? drivers().filter(p => !entries.some(e => e.player_id === p.id)).sort((a, b) => a.name.localeCompare(b.name)) : [];

  let body = "";
  if (!v.started) {
    const manual = entries.some(e => e.seed != null);
    body = `<p class="mini">${seeding
      ? `Set the seeds with the arrows, By rating or Shuffle${v.kind === "bracket" ? ", or tap two drivers in the preview to swap them" : ""}. Everything locks when you press Start.`
      : `${t.format === "points" || t.format === "heats" ? "Heats and seeds" : "The bracket"} are locked when the organiser presses Start.`} ` +
      `${manual ? "Seeded by the organiser." : `Seeded by rating for now${t.status === "checkin" ? ", checked-in drivers first; anyone not checked in by Start sits it out" : ""}.`}</p>`;
    if (v.kind === "bracket" && v.seeds.length >= 2) {
      seedPick.t = seeding ? t.id : null;
      body += `<h4>Bracket preview</h4>${bracketView(t, v)}`;
      seedPick.t = null;
    }
  } else if (v.kind === "points") {
    const can = t.status === "live" && (isOrg || (me && v.seeds.includes(me.id)));
    body = standingsTable(v.table, [["Points", r => `<b class="pts">${r.pts}</b>`], ["Wins", r => r.wins], ["Races", r => r.races]]) +
      `<p class="mini">${v.races.length}${v.planned ? ` of ${v.planned}` : ""} races counted. Points per place: ${POINTS.join(", ")}.</p>` +
      (can ? `<button type="button" class="btn" data-act="report" data-t="${t.id}" data-players="${v.seeds.join(",")}">Report a race</button>` : "");
  } else if (v.kind === "heats") {
    body = v.rounds.map(rd => `<div class="hround"><h4>${rd.final ? "Final" : `Round ${rd.round}`}</h4><div class="heats">` + rd.heats.map(hh => {
      const can = t.status === "live" && (isOrg || (me && hh.players.includes(me.id)));
      const label = rd.final ? `Final · ${hh.races.length}/${hh.need} races` : `Heat ${hh.heat} · top ${hh.advance} go through`;
      return `<div class="heat${hh.done ? " done" : ""}"><div class="mlabel">${label}</div>` +
        hh.table.map((r, i) => `<div class="hline${!rd.final && hh.done && i < hh.advance ? " adv" : ""}${me && r.id === me.id ? " mine" : ""}"><span class="seed">${i + 1}</span><span>${esc(nameOf(r.id))}</span><b>${r.races ? r.pts : ""}</b></div>`).join("") +
        (can && (!hh.done || rd.final) ? `<button type="button" class="btn small" data-act="report" data-t="${t.id}" data-round="${rd.round}" data-heat="${hh.heat || 1}" data-players="${hh.players.join(",")}">Report ${rd.final ? "a final race" : "heat"}</button>` : "") + `</div>`;
    }).join("") + `</div></div>`).join("");
  } else if (v.kind === "imported") {
    const link = `<p class="mini">Brought over from Challonge.${v.raceOnly ? " A free-for-all was one race, so it counts as a race: rating and race XP, no tournament XP or season points." : ""} <a href="${esc(st.url)}" target="_blank" rel="noopener">See the original</a></p>`;
    if (v.rounds.length) {
      body = bracketView(t, v) + link;
    } else {
      // free for all: one race, everyone's finishing place
      const rows = v.places.slice().sort((a, b) => a.place - b.place);
      body = `<div class="tw"><table><thead><tr><th>#</th><th>Driver</th></tr></thead><tbody>` +
        rows.map(r => `<tr class="${me && r.id === me.id ? "mine" : ""}"><td class="rank">${r.place}</td><td>${P(r.id) ? who(P(r.id), { size: 32 }) : "?"}</td></tr>`).join("") +
        `</tbody></table></div>` + link;
    }
  } else if (v.kind === "bracket") {
    body = bracketView(t, v);
  } else {
    body = standingsTable(v.table, [["W", r => `<b class="pts">${r.w}</b>`], ["L", r => r.l], ["Races", r => `${r.rw}-${r.rl}`]].concat(t.format === "swiss" ? [["Opp. wins", r => r.buch]] : [])) +
      v.rounds.map(ms => `<div class="hround"><h4>${esc(ms.length ? ms[0].label : "")}${ms.bye ? ` <span class="mini">· bye: ${esc(nameOf(ms.bye))}</span>` : ""}</h4><div class="heats">${ms.map(m => matchBox(t, m, v)).join("")}</div></div>`).join("") +
      (t.format === "swiss" && !v.done && v.rounds.length < v.total ? `<p class="mini">The next round is paired when this one is finished.</p>` : "");
  }

  let result = "";
  if (v.done) {
    const top = v.places.slice().sort((a, b) => a.place - b.place).slice(0, 4);
    result = `<div class="podium">${top.map(x => `<div class="pod p${Math.min(x.place, 4)}"><img class="cup" src="img/trophy-${Math.min(x.place, 4)}.png" alt="">${esc(ord(x.place))}<b>${esc(nameOf(x.id))}</b></div>`).join("")}</div>` +
      (t.status !== "done" ? `<p class="mini">All results are in.${isOrg ? " Mark it finished to hand out XP and season points." : " XP and season points come when an organiser marks it finished."}</p>` : "");
  }
  const pend = v.pending.map(r => raceLine(r)).join("");

  box.innerHTML = `<div class="card tcard-open">
    <div class="sec-head"><h3 class="h3">${esc(t.name)}</h3><span class="st ${t.status}">${STATUS[t.status]}</span><p class="sub">${facts.map(esc).join(" · ")}${t.starts_at ? " · starts " + fmtWhen(t.starts_at) : ""}</p></div>
    ${st.rules ? `<p class="rules">${esc(st.rules)}</p>` : ""}
    <div class="row">${acts}</div>
    ${result}
    <div class="tgrid"><div><h4>Drivers (${v.seeds.length})</h4>${seedTools}<ol class="entrants">${seedList || `<li class="none">Nobody yet.</li>`}</ol>
      ${benched ? `<p class="mini">Sat out: ${benched}</p>` : ""}
      ${addable.length ? `<div class="row"><select id="add-driver">${addable.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select><button type="button" class="btn small" data-act="add-entry" data-t="${t.id}">Add</button></div>` : ""}
    </div><div class="tbody">${body}</div></div>
    ${pend ? `<h4>Waiting to be verified</h4><div class="feed">${pend}</div>` : ""}
  </div>`;
}

// ---------------------------------------------------------------- races feed

function raceLine(r, openable) {
  const t = tourOf(r);
  const res = r.results.map(x => `<span class="${me && x.player_id === me.id ? "mine" : ""}">${x.dnf ? "DNF" : x.place + "."} ${x.car ? carImg(x.car, "fcar") : ""}${esc(nameOf(x.player_id))}${x.score != null ? ` <b class="rscore">${x.score}</b>` : ""}</span>`);
  const shown = res.join(" ");   // every driver (Panoz 2026-12-29), not the top 4 and "+N"
  const canConfirm = !r.counted && isOrg;
  const canDelete = store.user && (isOrg || (store.user.id === r.entered_by && !r.confirms.length));
  const where = `${gameTag(gameOf(r))}` + [t ? t.name : "Casual", r.city, r.mode, r.race_name].filter(Boolean).map(esc).join(" · ");
  const open = openable && openRace === r.id;
  return `<div class="feed-row race${r.counted ? "" : " pending"}${open ? " open" : ""}"><span class="mini when">${fmtDay(r.at)}<br>${fmtClock(r.at)}</span>` +
    `<div class="what"${openable ? ` data-act="race-open" data-id="${r.id}" role="button" tabindex="0" aria-expanded="${open}" title="${open ? "Close" : "See the whole race"}"` : ""}>` +
    `<small>${where}${openable ? ` <span class="opener">${open ? "▲" : "▼"}</span>` : ""}</small><div class="res">${shown}</div>${r.note ? `<small class="note">${linkify(r.note)}</small>` : ""}</div>` +
    `<div class="ra">${r.counted ? "" : `<span class="mini warn">not verified yet</span>`}` +
    (canConfirm ? `<button type="button" class="btn small" data-act="confirm" data-id="${r.id}">Verify</button>` : "") +
    (isOrg ? `<button type="button" class="x" data-act="edit-race" data-id="${r.id}" title="Edit this race">✎</button>` : "") +
    (canDelete ? `<button type="button" class="x" data-act="del-race" data-id="${r.id}" title="Delete this race">×</button>` : "") + `</div></div>`;
}
// newest SENT-IN first: a race typed in today tops the list even when it was played long ago
// (Challonge imports keep their played date, so they stay below everything sent in since)
const sentAt = r => (!r.imported && Date.parse(r.created_at)) || r.at;
const bySent = () => L.races.slice().sort((a, b) => sentAt(b) - sentAt(a));
// the new looks (Robby 2026-12-23): the page wears the picked game's look (look.css), a street sign with
// that game's city or track, and a big banner with its latest counted race above the ladder
const LOOK_SIGN = { mm1: "Chicago", mm2: "San Francisco", mmw: "San Francisco · London · Chicago", mtm1: "Tacoma Dome", mtm2: "Voodoo Island" };
function renderLook() {
  document.body.dataset.look = curGame;
  const sign = $("city-sign");
  if (sign) sign.textContent = LOOK_SIGN[curGame] || "";
  const el = $("latest-hero");
  if (!el) return;
  const r = bySent().filter(x => x.counted && gameOf(x) === curGame)[0];
  if (!r) { el.innerHTML = `<div><span class="stamp">LATEST</span><h3>No races yet</h3></div>`; return; }
  const top = r.results.slice().sort((a, b) => a.place - b.place);
  const w = top[0], score = x => x.score != null ? ` · ${x.score}` : "";
  const t = r.tournament_id && D.tournaments.find(x => x.id === r.tournament_id);
  el.innerHTML = `<div><span class="stamp">LATEST</span><h3>${esc(nameOf(w.player_id))} wins!</h3>` +
    `<p>${[t && t.name, r.mode, r.race_name, r.city, `${r.results.length} players`].filter(Boolean).map(esc).join(" · ")}${score(w)}</p>` +
    top.slice(1, 3).map((x, i) => `<div class="pd">${x.car ? carImg(x.car, "pdcar") : ""}<b>${["2nd", "3rd"][i]}</b> ${esc(nameOf(x.player_id))}${score(x)}</div>`).join("") +
    `</div>${w.car ? carImg(w.car, "big") : ""}`;
}
// prestige is automatic, and every prestige-up goes in the race feed (Robby 2026-12-22, option D)
function prestigeEvents() {
  const ev = [];
  for (const p of L.P.values()) if (!p.hidden && p.unlocks) p.unlocks.forEach((at, n) => { if (n >= 1 && at) ev.push({ p, n, at: (p.unlocksSent && p.unlocksSent[n]) || at }); });
  return ev.sort((a, b) => b.at - a.at);
}
function prestigeRank(n) {
  const R = CORE.levelRules(CFG), master = n > R.maxPrestige;
  const rank = master ? CORE.MASTER : CORE.PRESTIGES[n];
  return { master, rank, fake: { prestige: Math.min(n, R.maxPrestige), level: 1, master, masterLevel: 1, rank, showP: true } };
}
function prestigeLine(e) {
  const { master, rank, fake } = prestigeRank(e.n);
  return `<div class="feed-row prest"><span class="mini when">${fmtDay(e.at)}<br>${fmtClock(e.at)}</span><div class="what">${emblem(fake, 26)}` +
    `<span>${who(e.p, { size: 24, noEmblem: true })} ${master ? `became a <b style="color:${rank.colour}">${esc(rank.name)}</b>` : `reached <b style="color:${rank.colour}">Prestige ${e.n} · ${esc(rank.name)}</b>`}</span></div></div>`;
}
function renderRaces() {
  $("report-casual").hidden = !(me || isOrg);
  const mb = $("mine-only");
  if (mb) { mb.hidden = !me; mb.setAttribute("aria-pressed", String(!!(me && mineOnly))); }
  const all = L.races.slice().sort((a, b) => b.at - a.at || sentAt(b) - sentAt(a)).filter(r => gameOf(r) === curGame).filter(r => !(me && mineOnly) || r.results.some(x => x.player_id === me.id));
  const list = all.slice(0, feedShown);
  for (const b of document.querySelectorAll("#feed-tabs [data-act=feed-tab]")) b.setAttribute("aria-selected", String(b.dataset.id === feedTab));
  const more = n => n > feedShown ? `<div class="feed-row"><button type="button" class="btn ghost small" data-act="feed-more">Show more (${n - feedShown} older)</button></div>` : "";
  if (feedTab === "prest") {
    // prestige-ups on their own tab (one level for every game, so not split by game)
    const ev = prestigeEvents().filter(e => !(me && mineOnly) || e.p.id === me.id);
    $("race-feed").innerHTML = (ev.slice(0, feedShown).map(prestigeLine).join("") ||
      `<div class="feed-row"><span class="none">No prestige-ups yet.</span></div>`) + more(ev.length);
    return;
  }
  $("race-feed").innerHTML = (list.map(r => raceLine(r, true) + (openRace === r.id ? raceDetail(r) : "")).join("") ||
    `<div class="feed-row"><span class="none">No races yet.</span></div>`) + more(all.length);
}
// a "Prestige up!" card the first time you open the site after going up (or after prestige became automatic)
let prestigeShownFor = null;
function prestigeCheck() {
  if (!me || prestigeShownFor === me.id) return;
  prestigeShownFor = me.id;
  const key = "madness-prestige-seen-" + me.id, R = CORE.levelRules(CFG);
  let seen = null;
  try { seen = localStorage.getItem(key); } catch (e) { /* no storage: compare with the old button's choice */ }
  const was = seen != null ? +seen : (me.prestige | 0);
  const now = me.lv.master ? R.maxPrestige + 1 : me.lv.prestige;
  try { localStorage.setItem(key, String(now)); } catch (e) { /* fine */ }
  if (now > was) showPrestigeUp(now);
}
function showPrestigeUp(n) {
  const { master, rank, fake } = prestigeRank(n);
  const el = document.createElement("div");
  el.className = "pup";
  el.innerHTML = `<canvas></canvas><div class="pup-card" role="dialog" aria-label="Prestige up">${emblem(fake, 96)}<b>Prestige up!</b>` +
    `<span>${master ? `You're a <b style="color:${rank.colour}">${esc(rank.name)}</b>` : `You're now <b style="color:${rank.colour}">Prestige ${n} · ${esc(rank.name)}</b>`}</span>` +
    `<small>Back to level 1 with a new emblem. Your XP, rating and stats stay.</small><button type="button" class="btn">Nice!</button></div>`;
  document.body.appendChild(el);
  el.querySelector("button").addEventListener("click", () => el.remove());
  el.addEventListener("click", e => { if (e.target === el) el.remove(); });
  el.querySelector("button").focus();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = el.querySelector("canvas"), x = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight;
  const cols = [rank.colour, "#f2dc28", "#ffffff", "#ff4d5e", "#3d8bfd"];
  const bits = Array.from({ length: 160 }, () => ({ x: innerWidth / 2, y: innerHeight / 3, vx: (Math.random() - .5) * 14, vy: -Math.random() * 12 - 4, r: Math.random() * 6 + 3, c: cols[Math.random() * 5 | 0], a: Math.random() * 6 }));
  let t = 0;
  (function step() {
    x.clearRect(0, 0, c.width, c.height);
    for (const b of bits) { b.x += b.vx; b.y += b.vy; b.vy += .35; b.a += .2; x.save(); x.translate(b.x, b.y); x.rotate(b.a); x.fillStyle = b.c; x.fillRect(-b.r, -b.r / 2, b.r * 2, b.r); x.restore(); }
    if (++t < 130 && el.isConnected) requestAnimationFrame(step); else x.clearRect(0, 0, c.width, c.height);
  })();
}

// a race opened from Latest results: every driver's place, score, time and car, and where it came from
const fmtTime = ms => { const cs = Math.round(ms / 10), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60; return `${m}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const CAR_NAMES = { vpmustang99: "Mustang GT", vppanozgt: "Panoz GTR-1", vppanoz: "Panoz Roadster", vpbug: "New Beetle", vpbullet: "Mustang Fastback",
  vpford: "Ford F-350", vpcaddie: "Cadillac Eldorado", vpcop: "Police Mustang", vpbus: "City Bus", vpsemi: "Freightliner", vpmtruck: "Monster Truck", vppanozirt: "IRT Panoz GTR-1",
  vpdisco: "Disco Ball", vpredcar: "Red Rocket", vp66stanggt: "'66 Mustang GT", vphavoc: "Stock Car", vpstock1: "Stock Car", vpstock2: "Stock Car", vpstock3: "Stock Car", vpstock4: "Stock Car",
  vpstock5: "Stock Car", vpstock6: "Stock Car", vpstock7: "Stock Car", vpstock8: "Stock Car" };
// "custom:Havoc #39" = a car the HUD has no picture for, typed in a report (Robby 2026-12-12)
const isCustomCar = car => String(car).startsWith("custom:");
const carName = car => isCustomCar(car) ? String(car).slice(7) : CAR_NAMES[String(car).replace(/_\d+$/, "")] || String(car).replace(/_\d+$/, "");
// the cars a report can pick, with their paints: the Madness HUD's car pictures (img/cars, Robby 2026-12-12)
const CAR_LIST = [["vppanozgt", 12], ["vpmustang99", 14], ["vppanoz", 12], ["vpbug", 15], ["vpbullet", 16], ["vpford", 16],
  ["vpcaddie", 13], ["vpcop", 12], ["vpbus", 15], ["vpsemi", 12], ["vpmtruck", 18], ["vppanozirt", 12],
  ["vpdisco", 50], ["vpredcar", 12], ["vphavoc", 184], ["vp66stanggt", 16]];
// MM2: every car and paint of the Madness Crew RV6 pack, [id, name, paint names in menu order]. Pictures are cut from the
// colour list's tiles and turned to face right like MM1's: img/cars/mm2_<id>_<paint-1>.png (Robby 2026-12-22)
const MM2_CARS = [
  ["vpauditt", "Audi TT", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28"]],
  ["vpdb7", "Aston Martin DB7", ["Islay", "Sutherland Red", "Mendip", "Chiltern", "Scorcher", "6", "7", "8", "9", "10", "11", "12", "13", "14", "Purple", "Rosegold", "Amethyst Red", "Buckinghamshire Green", "Cognac", "Lindisfarn Gold", "Suffolk Red", "Xenon Grey"]],
  ["vpcoop", "Classic Mini", ["Flame Red", "British Racing Green", "Volcano", "Tahiti Blue", "Spoon!", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"]],
  ["vpcoop2k", "New Mini Cooper", ["Racing Green", "Sienna", "Laser Blue", "Tech Silver", "Gumdrop", "Eden Green", "Chili Red", "Dolo Blue", "Black", "10", "11", "12", "13"]],
  ["vpbug", "New Beetle", ["Yellow", "Blue", "Silver", "Red", "Green", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "Fati Orange", "Midnight Purple", "Tiger", "Yellow", "Mocha", "36"]],
  ["vpvwcup", "New Beetle RSi", ["Reflex", "Vapor", "Silver", "Cup", "Emon", "Angel", "MSN", "Panek", "Green", "Cup '99", "Lupo", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22"]],
  ["vpdune", "New Beetle Dune", ["Green", "Yellow", "Blue", "Purple", "Meow", "Matomow", "7", "8", "9", "10", "11", "12", "13", "14", "Cherry", "Coral", "Cream", "18", "19"]],
  ["vpcab", "London Cab", ["Black", "Bathtub Floral", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"]],
  ["vp4x4", "LTV", ["Camo", "Olive", "Sand", "Snow", "Hippie", "6", "7", "Love", "Storm", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28"]],
  ["vpcentury", "Freightliner", ["Blue", "Black", "Orange", "White", "Red", "Grey", "Tan", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "Giga Green", "Midnight Purple", "Midnight Mint", "Navy Blueish", "Abyssal Blue", "Hot Pink", "Light Pink", "Olive", "Teal", "28"]],
  ["vpford", "Ford F-350", ["Blue", "Black", "Green", "Red", "White", "Tan", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "Giga Green", "Orange"]],
  ["vpddbus", "Double-decker Bus", ["Red", "Blue", "Green", "Groovy", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14"]],
  ["vpbus", "City Bus", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32", "33", "34", "35", "A", "B"]],
  ["vpmustang99", "Mustang GT", ["Yellow", "Green", "White", "Red", "Black", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "Blue", "Ice Blue", "Violet", "Royal Blue"]],
  ["vpbullet", "Mustang Fastback", ["Grn", "Blue", "Red", "Wht", "Chrome", "Highland", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "Lucifer #13", "Midnight Purple", "26", "27", "28", "29", "30", "Snow White", "Yellow Bullet", "Yellow Stars"]],
  ["vpcaddie", "Cadillac Eldorado", ["Crimson Pearl", "Blue", "Polo Green", "Gold", "Chrome Yellow", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "Ice Blue", "Giga Green", "Copper", "Denim", "Lime", "Orchid", "Red with White Stripe", "Tyrian Purple"]],
  ["vppanoz", "Panoz Roadster", ["Yel", "Silver", "Blue", "Red", "Purple", "Green", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "Mocha Mist", "Giga Test", "Gigalikedit", "Donutmobile"]],
  ["vppanozgt", "Panoz GTR-1", ["Decals", "Purple", "Red", "Yellow", "Shadow", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30", "31", "32", "33", "34", "35", "36", "Fati Orange", "Midnight Purple", "Cherry Cola", "Midnight Mint", "Peridot", "Blue Flames", "Navy Blueish"]],
  ["vpcop", "Police Cruiser", ["San Francisco", "London", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "Moronville PD"]],
  ["vpsemi", "LaFrance Fire Truck", ["Red", "Yellow", "Green", "Dalmatian", "5", "6", "7", "8", "9", "10", "Black", "Brown", "13", "Lime", "Mint"]],
  ["vpeagle", "Silver Eagle Fire Truck", ["Red", "Yellow", "Green", "Dalmatian", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"]],
  ["vpcaddie59", "'59 Cadillac", ["Flamingo Pink", "Brenton Blue", "Hampton Green", "Beaumont Beige", "Old Kitty", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17"]],
  ["vpmtruck", "Monster Truck", ["Yellow", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21"]],
  ["vpredcar", "Red Rocket", ["Red", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21"]],
  ["vpdisco", "Disco Ball", ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "17", "18", "19", "American Football", "21", "Volleyball", "23", "Golf Ball", "Bowling Ball", "26", "Bouncy Ball", "Marble", "Helmet", "30", "31", "32", "33", "34", "Tie-Dye", "Earth", "Death Star", "Smiley Emoji", "Eyeball", "Glazed Donut", "Meatball", "Watermelon", "Valentine", "St Patrick's Day", "Easter Egg", "Fourth of July", "Fall Leaves", "Jack-o'-Lantern", "49", "Snow Globe"]],
  ["vpmoonrover", "Moon Rover", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o"]]];
const MM2_CAR_LIST = MM2_CARS.map(([id, , names]) => ["mm2_" + id, names.length]);
const PAINT_NAMES = {};
for (const [id, name, names] of MM2_CARS) { CAR_NAMES["mm2_" + id] = name; PAINT_NAMES["mm2_" + id] = names; }
// MTM1 / MTM2 trucks (Robby 2026-12-23, A + D: every installed truck): 3D pictures drawn from the games' own
// truck files, one picture each (img/cars/<id>_0.png); [id, name] with the stock trucks first
const MTM1_TRUCKS = [
  ["mtm1_bearfoot", "Bear Foot"],
  ["mtm1_bigfoot", "Bigfoot"],
  ["mtm1_boogey", "Boogey Van"],
  ["mtm1_crusher", "Carolina Crusher"],
  ["mtm1_grave", "Grave Digger"],
  ["mtm1_monster", "Monster Patrol"],
  ["mtm1_overkill", "Overkill"],
  ["mtm1_powerbig", "Power Wheels"],
  ["mtm1_rampage", "Rampage"],
  ["mtm1_samson", "Samson"],
  ["mtm1_snakebit", "Snake Bite"],
  ["mtm1_wildfoot", "Wildfoot"],
  ["mtm1_24", "24"],
  ["mtm1_chx3", "Patriot"]];
const MTM2_TRUCKS = [
  ["mtm2_bearfoot", "Bear Foot"],
  ["mtm2_bigfoot", "Bigfoot"],
  ["mtm2_stallion", "Black Stallion"],
  ["mtm2_boogey", "Boogey Van"],
  ["mtm2_hitman", "Bret \"The Hitman\" Hart"],
  ["mtm2_bulldzr", "Bulldozer"],
  ["mtm2_crusher", "Carolina Crusher"],
  ["mtm2_execute", "Executioner"],
  ["mtm2_firestn", "Firestone Wilderness"],
  ["mtm2_digger", "Grave Digger"],
  ["mtm2_hogan", "Hollywood Hogan"],
  ["mtm2_monster", "Monster Patrol"],
  ["mtm2_nitemare", "Nitemare"],
  ["mtm2_overkill", "Overkill"],
  ["mtm2_rampage", "Rampage"],
  ["mtm2_samson", "Samson"],
  ["mtm2_snakebit", "Snake Bite"],
  ["mtm2_stinger", "Stinger"],
  ["mtm2_outsdr", "The Outsiders"],
  ["mtm2_wildfoot", "Wildfoot"],
  ["mtm2_bearss", "Bear Foot HD"],
  ["mtm2_bcss", "Bigfoot Cruiser HD"],
  ["mtm2_bigfss", "Bigfoot HD"],
  ["mtm2_blss", "Black Stallion 2000 HD"],
  ["mtm2_bvss", "Boogey Van HD"],
  ["mtm2_bullss", "Bulldozer HD"],
  ["mtm2_ccss", "Carolina Crusher HD"],
  ["mtm2_eqss", "Equalizer HD"],
  ["mtm2_exss", "Executioner HD"],
  ["mtm2_fwss", "Firestone Wilderness HD"],
  ["mtm2_gd7ss", "Grave Digger HD"],
  ["mtm2_mpss", "Monster Patrol HD"],
  ["mtm2_nitess", "Nitemare HD"],
  ["mtm2_overss", "Overkill HD"],
  ["mtm2_pwss", "Power Wheels HD"],
  ["mtm2_predss", "Predator HD"],
  ["mtm2_ramss", "Rampage HD"],
  ["mtm2_samss", "Samson HD"],
  ["mtm2_sbss", "Snake Bite HD"],
  ["mtm2_wfss", "Wildfoot HD"],
  ["mtm2_earbig", "BETA Bigfoot MTM-1"],
  ["mtm2_crubeta", "BETA Carolina Crusher MTM-1"],
  ["mtm2_stalmtm", "Black Stallion MTM-1"],
  ["mtm2_bretmtm", "Bret Hart MTM-1"],
  ["mtm2_bullmtm", "Bulldozer MTM-1"],
  ["mtm2_camomtm", "Camouflaged Pickup MTM-1"],
  ["mtm2_pickmtm", "Dodge Pickup MTM-1"],
  ["mtm2_exemtm", "Executioner MTM-1"],
  ["mtm2_firemtm", "Firestone Wilderness MTM-1"],
  ["mtm2_hogmtm", "Hollywood Hogan MTM-1"],
  ["mtm2_metcru", "MetalCrush 1 MTM-1"],
  ["mtm2_mr52", "MisakoRule52 MTM-1"],
  ["mtm2_gtamtm", "Monster A MTM-1"],
  ["mtm2_001mtm1", "MTM1 - Bear Foot"],
  ["mtm2_002mtm1", "MTM1 - Bigfoot"],
  ["mtm2_003mtm1", "MTM1 - Boogey Van"],
  ["mtm2_004mtm1", "MTM1 - Carolina Crusher"],
  ["mtm2_005mtm1", "MTM1 - Grave Digger"],
  ["mtm2_006mtm1", "MTM1 - Monster Patrol"],
  ["mtm2_007mtm1", "MTM1 - Overkill"],
  ["mtm2_000mtm1", "MTM1 - Patriot"],
  ["mtm2_008mtm1", "MTM1 - Power Wheels"],
  ["mtm2_009mtm1", "MTM1 - Rampage"],
  ["mtm2_010mtm1", "MTM1 - Samson"],
  ["mtm2_011mtm1", "MTM1 - Snake Bite"],
  ["mtm2_012mtm1", "MTM1 - Wildfoot"],
  ["mtm2_nitemtm", "Nitemare MTM-1"],
  ["mtm2_patmtm", "Patriot MTM-1"],
  ["mtm2_polbro", "Police Bronco MTM-1"],
  ["mtm2_spatrol", "Scam Patrol MTM-1"],
  ["mtm2_snicam", "Sniper's Camper Van MTM-1"],
  ["mtm2_stinmtm", "Stinger MTM-1"],
  ["mtm2_theside", "The Outsiders MTM-1"],
  ["mtm2_thunmtm", "The Thunder MTM-1"]];
for (const [id, name] of MTM1_TRUCKS.concat(MTM2_TRUCKS)) CAR_NAMES[id] = name;
const TRUCK_LISTS = { mtm1: MTM1_TRUCKS.map(([id]) => [id, 1]), mtm2: MTM2_TRUCKS.map(([id]) => [id, 1]) };
const carListFor = g => g === "mm2" || g === "mmw" ? MM2_CAR_LIST : TRUCK_LISTS[g] || CAR_LIST; // MMW has MM2's cars
const hasPicker = g => g === "mm1" || g === "mm2" || g === "mmw" || !!TRUCK_LISTS[g];
const carGame = car => { const m = String(car).match(/^(mm2|mtm1|mtm2)_/); return m ? m[1] : "mm1"; };
const paintLabel = (model, k) => { const n = (PAINT_NAMES[model] || [])[k]; return `Paint ${k + 1}${n && n !== String(k + 1) && n !== String(k) ? " · " + n : ""}`; };
// MM2 cars typed in by name before there were pictures: they show that car's first paint
const MM2_ALIAS = {"audi tt": "mm2_vpauditt", "aston martin db7": "mm2_vpdb7", "db7": "mm2_vpdb7", "mini cooper": "mm2_vpcoop", "classic mini": "mm2_vpcoop", "mini cooper 2k": "mm2_vpcoop2k", "new mini cooper": "mm2_vpcoop2k", "new beetle": "mm2_vpbug", "beetle": "mm2_vpbug", "vwcuprsi": "mm2_vpvwcup", "new beetle rsi": "mm2_vpvwcup", "vw dune buggy": "mm2_vpdune", "new beetle dune": "mm2_vpdune", "london cab": "mm2_vpcab", "land rover": "mm2_vp4x4", "ltv": "mm2_vp4x4", "light tactical vehicle": "mm2_vp4x4", "freightliner": "mm2_vpcentury", "ford f-350": "mm2_vpford", "double-decker bus": "mm2_vpddbus", "city bus": "mm2_vpbus", "mustang gt": "mm2_vpmustang99", "mustang fastback": "mm2_vpbullet", "cadillac eldorado": "mm2_vpcaddie", "panoz roadster": "mm2_vppanoz", "panoz gtr-1": "mm2_vppanozgt", "police cruiser": "mm2_vpcop", "caddie59": "mm2_vpcaddie59", "'59 cadillac": "mm2_vpcaddie59", "monster truck": "mm2_vpmtruck", "red rocket": "mm2_vpredcar", "disco ball": "mm2_vpdisco", "moon rover": "mm2_vpmoonrover"};
// the '66 Mustang GT add-on (Robby 2026-12-23): typed in by name before it had pictures
Object.assign(MM2_ALIAS, {"bear foot": "mtm1_bearfoot", "bigfoot": "mtm1_bigfoot", "boogey van": "mtm1_boogey", "carolina crusher": "mtm1_crusher", "grave digger": "mtm1_grave", "monster patrol": "mtm1_monster", "overkill": "mtm1_overkill", "power wheels": "mtm1_powerbig", "rampage": "mtm1_rampage", "samson": "mtm1_samson", "snake bite": "mtm1_snakebit", "wildfoot": "mtm1_wildfoot", "big foot": "mtm1_bigfoot"});   // truck names typed in before there were pictures
Object.assign(MM2_ALIAS, { "vp66stanggt": "vp66stanggt", "'66 mustang gt": "vp66stanggt", "66 mustang": "vp66stanggt", "66 mustang gt": "vp66stanggt" });
const aliasPic = car => isCustomCar(car) ? MM2_ALIAS[String(car).slice(7).trim().toLowerCase()] : null;
// the stock car's paints in order (paint k = car number STOCK_NUMS[k]); its picker asks for the number (Robby 2026-12-12)
const STOCK_NUMS = ["0","00","1","01","2","02","3","03","4","04","5","05","6","06","7","07","8","08","9","09","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25","26","27","28","29","30","31","32","33","34","35","36","37","38","39","40","41","42","43","44","45","46","47","48","49","50","51","52","53","54","55","56","57","58","59","60","61","62","63","64","65","66","67","68","69","70","71","72","73","74","75","76","77","78","79","80","81","82","83","84","85","86","87","88","89","90","91","92","93","94","95","96","97","98","99","100","101","102","103","104","106","107","108","109","110","111","112","113","116","117","118","120","122","130","131","133","135","141","169","178","188","193","204","222","223","224","303","333","339","373","395","404","429","458","505","542","550","555","556","600","602","606","666","707","711","712","778","808","909","911","914","961","990","1163","1245","1386","1427","1560","1588","1776","1946","1996","1998","2000","2012","2222","2296","8510","9811"];
function stockPaints(q, cur) {
  q = String(q || "").replace(/[^0-9]/g, "");
  if (!q) return `<div class="mini">Type the car number to find its paint.</div>`;
  const hits = STOCK_NUMS.map((n, k) => [n, k]).filter(([n]) => n.startsWith(q)).sort((a, b) => (b[0] === q) - (a[0] === q) || a[0].length - b[0].length || +a[0] - +b[0]).slice(0, 12);
  if (!hits.length) return `<div class="mini">No stock car paint has number ${esc(q)}.</div>`;
  return hits.map(([n, k]) => `<button type="button" class="cp pt${cur === "vphavoc_" + k ? " on" : ""}" data-act="r-carpaint" data-c="vphavoc_${k}" aria-label="Number ${n}"><img src="img/cars/vphavoc_${k}.png" alt=""><span>#${n}</span></button>`).join("");
}
const carTitle = car => { const m = String(car).match(/^(.*)_(\d+)$/); return m && PAINT_NAMES[m[1]] ? `${carName(car)} · ${paintLabel(m[1], +m[2])}` : carName(car); };
// a car's picture; a custom car, or one with no picture (a mod car the game sent), shows its name instead
const carImg = (car, cls) => aliasPic(car) ? `<img class="${cls || "rcar"}" src="img/cars/${aliasPic(car)}_0.png" alt="${esc(carName(car))}" title="${esc(carName(car))}" loading="lazy">`
  : isCustomCar(car) ? `<span class="carchip ${cls || "rcar"}" title="${esc(carName(car))}">${esc(carName(car))}</span>`
  : `<img class="${cls || "rcar"}" src="img/cars/${esc(car)}.png" alt="${esc(carName(car))}" title="${esc(carTitle(car))}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'carchip '+this.className,textContent:this.alt}))">`;
function raceDetail(r) {
  const t = tourOf(r);
  const by = r.entered_by && [...L.P.values()].find(p => p.user_id === r.entered_by);
  const scores = r.results.some(x => x.score != null), times = r.results.some(x => x.time_ms), cars = r.results.some(x => x.car), teams = r.results.some(x => x.team);
  const rows = r.results.slice().sort((a, b) => a.place - b.place).map(x => `<tr${me && x.player_id === me.id ? ` class="mine"` : ""}>` +
    `<td>${x.dnf ? `<span class="dnf">DNF</span>` : placeChip(x.place, 0)}</td><td>${P(x.player_id) && !P(x.player_id).hidden ? who(P(x.player_id), { size: 32 }) : esc(nameOf(x.player_id))}</td>` +
    (teams ? `<td>${x.team ? `<span class="teamchip ${x.team}">${x.team === "cops" ? "Cops" : "Robbers"}</span>` : ""}</td>` : "") +
    (scores ? `<td class="num">${x.score != null ? x.score : "–"}</td>` : "") +
    (times ? `<td class="num">${x.time_ms ? fmtTime(x.time_ms) : "–"}</td>` : "") +
    (cars ? `<td>${x.car ? carImg(x.car) : ""}</td>` : "") + `</tr>`).join("");
  const facts = [t ? t.name : "Casual race", fmtWhen(r.at), by ? `entered by ${esc(by.name)}` : "", r.source === "game" ? "sent by the game" : r.imported ? "from Challonge" : "",
    r.counted ? "counted" : "waiting to be verified"].filter(Boolean);
  const tot = teams ? r.results.reduce((t, x) => { if (x.team) t[x.team] = (t[x.team] || 0) + (x.score || 0); return t; }, {}) : null;
  const teamLine = tot ? `<p class="teamsum"><span class="teamchip cops">Cops ${(tot.cops || 0).toLocaleString()}</span> <span class="teamchip robbers">Robbers ${(tot.robbers || 0).toLocaleString()}</span> ` +
    `<b>${(tot.cops || 0) === (tot.robbers || 0) ? "Level" : ((tot.cops || 0) > (tot.robbers || 0) ? "Cops" : "Robbers") + " win"}</b></p>` : "";
  const shot = goodShot(r.shot) ? `<a class="rshot" href="${esc(r.shot)}" target="_blank" rel="noopener"><img src="${esc(r.shot)}" alt="Screenshot of the result" loading="lazy"></a>` : "";
  return `<div class="race-detail">${teamLine}<div class="tw"><table class="rtable"><thead><tr><th>Place</th><th>Driver</th>${teams ? "<th>Team</th>" : ""}${scores ? `<th class="num">Score</th>` : ""}${times ? `<th class="num">Time</th>` : ""}${cars ? `<th>Car</th>` : ""}</tr></thead>` +
    `<tbody>${rows}</tbody></table></div>${shot}<p class="mini">${facts.join(" · ")}</p></div>`;
}

// ---------------------------------------------------------------- seasons

function renderSeasons() {
  if (!L.seasons.length) { $("season-tabs").innerHTML = ""; $("season-table").innerHTML = `<tbody><tr><td class="loading">No seasons yet.</td></tr></tbody>`; return; }
  if (!seasonPick || !L.seasons.some(s => s.season.id === seasonPick)) seasonPick = L.seasons[0].season.id;
  $("season-tabs").innerHTML = L.seasons.map(s => `<button type="button" role="tab" data-act="season" data-id="${s.season.id}" aria-selected="${s.season.id === seasonPick}">${esc(s.season.name)}</button>`).join("") +
    (isOrg ? `<button type="button" data-act="new-season">+ season</button>` : "");
  const s = L.seasons.find(x => x.season.id === seasonPick);
  $("season-sub").textContent = `Points from finished tournaments: ${CFG.seasonPoints.join(", ")} for 1st, 2nd, 3rd…, ${CFG.seasonEntry} for everyone else. ${s.season.starts_on ? "Started " + fmtDay(s.season.starts_on) + "." : ""}`;
  $("season-table").innerHTML = `<thead><tr><th>#</th><th>Driver</th><th class="num">Points</th><th class="num">Played</th><th class="num">Won</th><th class="num">Best</th></tr></thead><tbody>` +
    (s.table.filter(r => !P(r.id).hidden).map((r, i) => `<tr class="${me && r.id === me.id ? "mine" : ""}"><td class="rank">${i + 1}</td><td>${who(P(r.id), { size: 32 })}</td><td class="num pts">${r.pts}</td><td class="num">${r.played}</td><td class="num">${r.wins}</td><td class="num">${ord(r.best)}</td></tr>`).join("") ||
      `<tr><td colspan="6" class="loading">No finished tournaments this season yet.</td></tr>`) + "</tbody>";
}

// ---------------------------------------------------------------- profile

// a driver's racing and Cops & Robbers numbers side by side (each rated on its own)
function kindBoxes(p) {
  const min = CFG.ladderMinRaces || 3;
  const box = (k, title, cls) => {
    const s = statOf(p, k), word = gamesWord(k);
    const rated = drivers().filter(x => statOf(x, k).races >= min).sort((a, b) => statOf(b, k).ratingValue - statOf(a, k).ratingValue);
    const rank = rated.indexOf(p) + 1;
    return `<div class="kbox ${cls}"><h4>${title}</h4>` +
      `<div class="krow"><span>Rating</span><span>${s.races ? s.ratingValue : "–"}${rank ? ` · ${ord(rank)}` : ""}</span></div>` +
      `<div class="krow"><span>${word === "games" ? "Games" : "Races"}</span><span>${s.races}</span></div>` +
      `<div class="krow"><span>Wins</span><span>${s.wins}</span></div>` +
      `<div class="krow"><span>W–L vs drivers</span><span>${wlText(s)}${wlOf(s).pct != null ? ` (${wlOf(s).pct}%)` : ""}</span></div>` +
      `<div class="krow"><span>Podium rate</span><span>${s.races ? Math.round(100 * s.podiums / s.races) + "%" : "–"}</span></div></div>`;
  };
  return `<div class="kboxes">${box("race", "Racing", "kr")}${hasCnR() ? box("cnr", esc(splitLabel()), "kc") : ""}</div>`;
}

// drivers that races made (sent by the game, or typed into a report): a quick delete for typos and one-offs
const low = s => String(s || "").toLowerCase();
// names compared the way the database's one-name-per-driver rule sees them: capitals, extra or
// doubled spaces and look-alike characters don't make a new driver ("km " is KM)
const sameName = s => String(s || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const nameMatch = (p, name) => sameName(p.name) === sameName(name) || (p.aliases || []).some(y => sameName(y) === sameName(name));
function newDriversHtml() {
  const made = drivers().filter(p => p.source).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (!made.length) return `<h3 class="h3">New drivers from races</h3><p class="mini">None. Names a race brings in that aren't on the League show up here, to keep or delete.</p>`;
  return `<h3 class="h3">New drivers from races (${made.length})</h3>
    <p class="mini">Made when a race had a name nobody on the League uses. Keep the real ones; delete typos and one-off names (their places in those races go too). If it's someone who's already here under another name, use Merge, or add it to their "Also races as" names.</p>
    <div class="olist">${made.map(p => `<div class="trow"><span>${who(p, { size: 32 })} <span class="mini">· ${p.source === "game" ? "from the game" : "typed in a report"} · ${fmtDay(p.created_at)} · ${p.races} ${p.races === 1 ? "race" : "races"}</span></span>
      <span class="acts"><button type="button" class="btn ghost small" data-act="org-keep" data-id="${p.id}">Keep</button>
      <button type="button" class="btn ghost small danger" data-act="org-delete" data-id="${p.id}">Delete</button></span></div>`).join("")}</div>`;
}

// ---------------------------------------------------------------- game key (races sent by the game)

let gameKey = "";   // shown on your own profile once asked for
function gameKeyHtml() {
  return `<div class="gamekey"><h4>Game key</h4>
    <p class="mini">Every online race you are in (MM1 2026 with Madness HUD) goes to the League by itself: paste this into Madness HUD's Settings &gt; Race board &gt; League key. Keep it private, like a password.</p>
    ${gameKey ? `<div class="row"><code id="gk-text">${esc(gameKey)}</code><button type="button" class="btn small" data-act="game-key-copy">Copy</button>
      <button type="button" class="btn ghost small" data-act="game-key-new">Make a new key</button></div>
      <p class="mini">A new key stops the old one working (do that if someone else saw it).</p>`
    : `<button type="button" class="btn small" data-act="game-key">Show my game key</button>`}</div>`;
}
async function showGameKey(rotate) {
  if (rotate && !confirm("Make a new game key? The old one stops working, so paste the new one into the race board settings.")) return;
  try { gameKey = await store.gameKey(rotate); } catch (e) { setStatus("Couldn't get your game key (" + e.message + ").", true); return; }
  renderProfile();
}
function copyGameKey() {
  const done = () => setStatus("Game key copied.");
  if (navigator.clipboard) navigator.clipboard.writeText(gameKey).then(done, () => selectKey());
  else selectKey();
}
function selectKey() {
  const el = $("gk-text");
  if (!el) return;
  const r = document.createRange(); r.selectNodeContents(el);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  setStatus("Press Ctrl+C to copy the selected key.");
}

function renderProfile() {
  const s = $("profile");
  const p = openP && P(openP);
  if (!p || p.hidden) { s.hidden = true; return; }
  s.hidden = false;
  if (rivalB && P(rivalB)) { s.innerHTML = rivalryHtml(p, P(rivalB)); return; }
  const lv = p.lv;
  const rated = drivers().filter(x => x.races >= (CFG.ladderMinRaces || 3)).sort((a, b) => b.ratingValue - a.ratingValue);
  const rank = rated.indexOf(p) + 1;
  const peak = peakOf(p) || (p.races ? 0 : 1000);
  const xb = p.xpBy;
  // the Drivers page is gone (Panoz 2026-12-30): a button straight to their card on the Speedruns page instead
  const src = `<a class="xlink" href="index.html?game=${curGame}#player=${encodeURIComponent(p.src_name || p.name)}">🏁 Speedrun stats →</a>`;
  const canEdit = isOrg || (me && me.id === p.id);
  s.innerHTML = `<div class="sec-head"><h2>Driver</h2><button type="button" class="btn ghost small" data-act="close-p">Close</button></div>
  <div class="card">
    <div class="me-head">${mePic(p, lv)}<div><h3 class="h3"${nameStyle(p)}>${esc(p.name)}${crewTag(p)}</h3>
      <div class="meta">${esc(lv.master ? `${lv.rank.name} · Master level ${lv.masterLevel}` : `${lv.title} · ${lv.prestige ? `Prestige ${lv.prestige} ${lv.rank.name} · ` : ""}Level ${lv.level}`)}${rank ? ` · ladder ${ord(rank)}` : ""} ${src}</div></div>
      ${canEdit || isOrg ? `<div class="me-actions">${canEdit ? `<button type="button" class="btn ghost small" data-act="edit-player" data-id="${p.id}">Edit</button>` : ""}` +
        `${isOrg ? `<button type="button" class="btn ghost small" data-act="org-merge" data-id="${p.id}">Merge</button><button type="button" class="btn ghost small danger" data-act="org-remove" data-id="${p.id}">Remove</button>` : ""}</div>` : ""}</div>
    <div class="gratings">${GKEYS.map(k => { const g = LG[k] && LG[k].P.get(p.id); return `<div class="${k === curGame ? "on" : ""}"><b>${g && g.races ? g.ratingValue : "–"}</b><span>${gameTag(k)}${esc(GAMES[k].short)} ${g && g.races ? `rating · ${g.races} ${g.races === 1 ? "game" : "games"}` : "· no races"}</span></div>`; }).join("")}</div>
    <div class="stats">
      <div class="stat"><b>${p.races ? p.ratingValue : "–"}</b><span>rating, all games (peak ${peak || "–"})</span></div>
      <div class="stat"><b>${p.races}</b><span>games played</span><small>${esc(GAMES[curGame].short)}: ${statOf(p, "race").races} Races${hasCnR() ? ` · ${statOf(p, "cnr").races} ${esc(splitShort())}` : ""}</small></div>
      <div class="stat"><b>${wlText(p)}</b><span>won–lost vs other drivers${wlOf(p).pct != null ? ` (${wlOf(p).pct}%)` : ""}</span></div>
      ${(o => o.w + o.l ? `<div class="stat" title="2-player games and bracket matches"><b>${o.w}–${o.l}</b><span>1v1 record (${Math.round((100 * o.w) / (o.w + o.l))}%)</span></div>` : "")([...p.h2h.values()].reduce((s, h) => ({ w: s.w + h.mw, l: s.l + h.ml }), { w: 0, l: 0 }))}
      <div class="stat"><b>${p.wins}</b><span>wins</span></div>
      <div class="stat"><b>${p.podiums}</b><span>podiums</span></div>
      <div class="stat"><b>${p.beaten}</b><span>drivers beaten</span></div>
      <div class="stat"><b>${p.dnfs}</b><span>DNFs</span></div>
      <div class="stat"><b>${p.xp.toLocaleString()}</b><span>total XP</span></div>
      <div class="stat"><b>${p.tournaments.filter(x => x.place === 1).length}</b><span>tournaments won</span></div>
      <div class="stat"><b>${p.bestStreak ? p.bestStreak.n : 0}</b><span>longest win streak${p.streak > 1 ? ` (on ${p.streak} now)` : ""}</span></div>
      ${(f => f ? `<div class="stat fav">${carImg(f.car, "favcar")}<span>favourite ${GAMES[curGame].place === "Track" ? "truck" : "car"}: ${esc(carName(f.car))} (${f.count} ${f.count === 1 ? "game" : "games"})</span></div>` : "")(favouriteCar(p))}
      ${(list => list.length ? `<div class="stat favs"><span>in their other games:</span>${list.map(([g, f]) => `<span class="favother" title="${esc(GAMES[g].name)}: ${esc(carName(f.car))} (${f.count} ${f.count === 1 ? "game" : "games"})">${gameTag(g)}${carImg(f.car, "favmini")}<small>${esc(carName(f.car))}</small></span>`).join("")}</div>` : "")(GKEYS.filter(g => g !== curGame).map(g => [g, favouriteCar(p, g)]).filter(([, f]) => f))}
    </div>
    ${titlesHtml(p)}
    ${kindBoxes(p)}
    ${me && me.id === p.id ? gameKeyHtml() : ""}
    ${ratingGraph(p)}
    ${rivalHtml(p)}
    ${h2hHtml(p)}
    <p class="mini">XP from racing ${xb.races.toLocaleString()} · wins &amp; podiums ${xb.wins.toLocaleString()} · first race of the day ${xb.daily.toLocaleString()} · match wins ${xb.matches.toLocaleString()} · tournaments ${xb.tournaments.toLocaleString()} · weekly challenges ${xb.challenges.toLocaleString()}</p>
    <div class="twocol">
      <div><h4>Tournaments</h4><div class="feed">${p.tournaments.slice().reverse().map(x => `<div class="feed-row"><span>${x.place <= 4 ? `<img class="cup" src="img/trophy-${x.place}.png" alt="">` : ""}${ord(x.place)}</span><div class="what">${esc(x.t.name)}</div><span class="mini">of ${x.of}</span></div>`).join("") || `<div class="feed-row"><span class="none">None finished yet.</span></div>`}</div></div>
      <div><h4>Recent races</h4><div class="feed">${p.recent.slice(0, 10).map(r => `<div class="feed-row">${placeChip(r.place, r.field)}<div class="what">${esc([r.race.city, r.race.mode, r.race.race_name].filter(Boolean).join(" · ") || "Race")} <small>of ${r.field} · ${fmtDay(r.race.at)}</small></div><span class="mini">${r.race.imported ? "Challonge" : `+${r.xp} XP`}</span></div>`).join("") || `<div class="feed-row"><span class="none">No races yet.</span></div>`}</div></div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- rivalries (on profiles)

let h2hAll = false; // the profile's head-to-head list: top 5 or everyone
const MIN_RATED = () => CFG.ladderMinRaces || 3;
// highest rating once they had enough races for the ladder (a new driver's first races swing a lot)
const peakOf = p => p.history.slice(MIN_RATED() - 1).reduce((m, h) => Math.max(m, h.rating), 0);
const rec = (w, l) => `<span class="wl"><b>${w}</b>–${l}</span>`;

function ratingGraph(p) {
  const h = p.history;
  if (h.length < 2) return "";
  const W = 640, H = 150, L = 40, B = 20, T = 10;
  const rs = h.map(x => x.rating), lo = Math.floor(Math.min(...rs) / 100) * 100, hi = Math.ceil(Math.max(...rs) / 100) * 100 || lo + 100;
  const x = i => L + (i / (h.length - 1)) * (W - L - 6), y = r => T + (1 - (r - lo) / (hi - lo || 1)) * (H - T - B);
  const step = (hi - lo) / 100 > 6 ? 200 : 100;
  let grid = "";
  for (let r = lo; r <= hi; r += step) grid += `<line x1="${L}" x2="${W - 6}" y1="${y(r)}" y2="${y(r)}"/><text x="${L - 6}" y="${y(r) + 4}" text-anchor="end">${r}</text>`;
  const pts = h.map((pt, i) => `${x(i).toFixed(1)},${y(pt.rating).toFixed(1)}`).join(" ");
  const pk = rs.indexOf(Math.max(...rs));
  return `<div class="rgraph"><h4>Rating over ${h.length} races</h4><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating from ${rs[0]} to ${rs[rs.length - 1]}, peak ${rs[pk]}">` +
    `<g class="grid">${grid}</g><polygon class="area" points="${x(0)},${H - B} ${pts} ${x(h.length - 1)},${H - B}"/><polyline points="${pts}"/>` +
    `<circle cx="${x(h.length - 1)}" cy="${y(rs[rs.length - 1])}" r="4"/>` +
    `<text class="lab" x="${Math.min(x(h.length - 1) - 6, W - 10)}" y="${Math.max(y(rs[rs.length - 1]) - 8, 12)}" text-anchor="end">${rs[rs.length - 1]}</text>` +
    `<text class="dates" x="${L}" y="${H - 4}">${fmtDay(h[0].at)}</text><text class="dates" x="${W - 6}" y="${H - 4}" text-anchor="end">${fmtDay(h[h.length - 1].at)}</text></svg></div>`;
}

function rivalHtml(p) {
  const r = p.rival;
  if (!r || !P(r.id)) return "";
  const lead = r.w === r.l ? "dead level" : r.w > r.l ? `${esc(p.name)} leads by ${r.w - r.l}` : `${esc(nameOf(r.id))} leads by ${r.l - r.w}`;
  return `<div class="rival"><span class="mini">Rival</span>${who(P(r.id))}<span>${rec(r.w, r.l)} in ${r.races} races together · ${lead}` +
    `${r.mw + r.ml ? ` · 1v1 matches ${rec(r.mw, r.ml)}` : ""}</span></div>`;
}

// the rivalry page (Robby 2026-12-22, option B): every race two drivers had together, W or L, streaks, by game
let rivalB = null, rivalGame = "all";
const RIVAL_GAMES = [["all", "All games"], ...GKEYS.map(k => [k, GAMES[k].short])];
const inRivalGame = (r, g) => g === "all" || gameOf(r) === g;
function rivalryHtml(a, b) {
  const both = L.races.filter(r => r.counted && r.results.some(x => x.player_id === a.id) && r.results.some(x => x.player_id === b.id));
  const games = RIVAL_GAMES.filter(([g]) => g === "all" || both.some(r => inRivalGame(r, g)));
  if (!games.some(([g]) => g === rivalGame)) rivalGame = "all";
  const races = both.filter(r => inRivalGame(r, rivalGame)).sort((x, y) => x.at - y.at).map(r => {
    const ra = r.results.find(x => x.player_id === a.id), rb = r.results.find(x => x.player_id === b.id);
    const ka = ra.dnf ? 1000 : ra.place, kb = rb.dnf ? 1000 : rb.place;
    return { r, ra, rb, res: ka < kb ? "W" : ka > kb ? "L" : "T" };
  });
  const w = races.filter(x => x.res === "W").length, l = races.filter(x => x.res === "L").length, t = races.length - w - l;
  // longest run of wins for each driver (a tie ends a run), and the run going on now
  const best = { W: null, L: null };
  let run = 0, from = 0, last = null;
  races.forEach((x, i) => {
    if (x.res === last) run++; else { last = x.res; run = 1; from = i; }
    if (last !== "T" && (!best[last] || run > best[last].n)) best[last] = { n: run, from: races[from].r.at, to: x.r.at };
  });
  const span = s => s ? (s.n > 1 ? `${fmtDate(s.from)} – ${fmtDate(s.to)}` : fmtDate(s.from)) : "";
  const cur = last && last !== "T" ? `${run} ${last === "W" ? "win" : "loss"}${run === 1 ? "" : last === "W" ? "s" : "es"} for ${esc(a.name)}` : last === "T" ? "last race was a tie" : "–";
  const h = a.h2h.get(b.id);
  const place = x => x.dnf ? `<span class="chip dnf">DNF</span>` : ord(x.place);
  const rows = races.slice().reverse().map(x => {
    const t = x.r.tournament_id && D.tournaments.find(y => y.id === x.r.tournament_id);
    const score = x.ra.score != null && x.rb.score != null ? ` <small>${x.ra.score}</small>` : "";
    const scoreB = x.ra.score != null && x.rb.score != null ? ` <small>${x.rb.score}</small>` : "";
    return `<tr><td>${fmtDate(x.r.at)}</td><td>${esc(GAMES[gameOf(x.r)] ? GAMES[gameOf(x.r)].short : gameOf(x.r))}</td>` +
      `<td>${esc(x.r.mode || "")}${x.r.race_name ? ` · ${esc(x.r.race_name)}` : ""}<small class="rv-where">${esc(x.r.city || "")}${t ? ` · ${esc(t.name)}` : ""} · ${x.r.results.length} players</small></td>` +
      `<td class="num">${place(x.ra)}${score}</td><td class="num">${place(x.rb)}${scoreB}</td><td><span class="rv-res ${x.res}">${x.res}</span></td></tr>`;
  }).join("");
  return `<div class="sec-head"><h2>Rivalry</h2><button type="button" class="btn ghost small" data-act="rival-back">Back to ${esc(a.name)}</button></div>
  <div class="card">
    <div class="rv-top"><div>${who(a, { size: 40 })}<b class="rv-n">${w}</b></div><span class="rv-vs">vs</span><div>${who(b, { size: 40 })}<b class="rv-n">${l}</b></div></div>
    <p class="mini rv-sub">${races.length} ${races.length === 1 ? "race" : "races"} together${t ? ` · ${t} ${t === 1 ? "tie" : "ties"}` : ""}${h && (h.mw + h.ml) && rivalGame === "all" ? ` · 1v1 matches ${rec(h.mw, h.ml)}` : ""}</p>
    <div class="rtiles">
      <div class="rtile"><span class="mini">${esc(a.name)}'s longest win streak</span><b>${best.W ? best.W.n : 0}</b><small>${span(best.W)}</small></div>
      <div class="rtile"><span class="mini">${esc(b.name)}'s longest win streak</span><b>${best.L ? best.L.n : 0}</b><small>${span(best.L)}</small></div>
      <div class="rtile"><span class="mini">Right now</span><b>${last && last !== "T" ? run : "–"}</b><small>${cur}</small></div>
    </div>
    ${games.length > 2 ? `<div class="tabs rv-games" role="tablist">${games.map(([g, n]) => `<button type="button" role="tab" data-act="rival-game" data-g="${g}" aria-selected="${g === rivalGame}">${n}</button>`).join("")}</div>` : ""}
    ${races.length ? `<div class="tw"><table class="rtable rv-log"><thead><tr><th>When</th><th>Game</th><th>Race</th><th class="num">${esc(a.name)}</th><th class="num">${esc(b.name)}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="mini">No races together in this game.</p>`}
  </div>`;
}
const fmtDate = t => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
function h2hHtml(p) {
  const all = [...p.h2h.values()].filter(h => P(h.id) && !P(h.id).hidden).sort((a, b) => b.races - a.races || (b.mw + b.ml) - (a.mw + a.ml));
  if (!all.length) return "";
  const shown = h2hAll ? all : all.slice(0, 5);
  return `<div><h4>Head-to-head</h4><div class="tw"><table class="h2h"><thead><tr><th>Against</th><th class="num">Races together</th><th class="num">Won–lost</th><th class="num">1v1 matches</th><th></th></tr></thead><tbody>` +
    shown.map(h => `<tr${p.rival && p.rival.id === h.id ? ` class="is-rival"` : ""}><td>${who(P(h.id), { size: 32 })}</td><td class="num">${h.races}</td><td class="num">${rec(h.w, h.l)}</td><td class="num">${h.mw + h.ml ? rec(h.mw, h.ml) : "–"}</td><td><button type="button" class="btn ghost small" data-act="rival" data-id="${h.id}" title="Every race against ${esc(nameOf(h.id))}">Races</button></td></tr>`).join("") +
    `</tbody></table></div>${all.length > 5 ? `<button type="button" class="btn ghost small" data-act="h2h-all">${h2hAll ? "Show top 5" : `Show all ${all.length}`}</button>` : ""}</div>`;
}

// ---------------------------------------------------------------- records / hall of fame

function renderRecords() {
  const ps = drivers();
  // the record tiles are for racing or for Cops & Robbers (the switch); the wall, seasons and prestige roll cover everything
  const S = p => statOf(p, recKind), word = gamesWord(recKind);
  for (const b of document.querySelectorAll("[data-reckind]")) b.setAttribute("aria-pressed", String(b.dataset.reckind === recKind));
  const recSeg = document.querySelector('[aria-label="Records for"]');
  if (recSeg) recSeg.hidden = !hasCnR();
  const rated = ps.filter(p => S(p).races >= MIN_RATED());
  const top = (list, score) => list.filter(p => score(p) > 0).sort((a, b) => score(b) - score(a))[0];
  // the records that matter, each with its top 3 (Panoz 2026-12-30)
  const rank = (list, score) => list.filter(p => score(p) > 0).sort((a, b) => score(b) - score(a)).slice(0, 3);
  const twins = p => S(p).tournaments.filter(x => x.place === 1).length;
  const RATE_MIN = 25, rate = p => S(p).races >= RATE_MIN ? Math.round((100 * S(p).wins) / S(p).races) : 0;
  const u = LK[recKind] ? LK[recKind].upset : L.upset;
  const label = recKind === "cnr" ? splitLabel() : "race";
  const MEDAL = ["#ecd628", "#c9d1d6", "#c47a3a"];
  const card = (icon, title, list, value, detail) => `<div class="rc-card"><span class="rc-k">${icon} ${title}</span>${list.length ? list.map((p, i) =>
    `<div class="rc-row${i ? "" : " first"}"><span class="rc-m" style="background:${MEDAL[i]}">${i + 1}</span>${who(p, { size: i ? 32 : 40 })}<b>${value(p)}</b></div>`).join("") : `<span class="none">Nobody yet</span>`}` +
    `${list.length && detail ? `<small>${detail(list[0])}</small>` : ""}</div>`;
  const records = [
    card("🏆", "Most tournament wins", rank(ps, twins), twins, p => `${S(p).tournaments.length} entered`),
    card("📈", "Highest peak rating", rank(rated, p => peakOf(S(p))), p => peakOf(S(p))),
    card("🏁", `Most ${label} wins`, rank(ps, p => S(p).wins), p => S(p).wins, p => `from ${S(p).races} ${word}`),
    card("🎯", "Best win rate", rank(ps, rate), p => rate(p) + "%", p => `${S(p).wins} of ${S(p).races} · needs ${RATE_MIN}+ ${word}`),
    card("🔥", "Longest win streak", rank(ps, p => S(p).bestStreak ? S(p).bestStreak.n : 0), p => S(p).bestStreak.n, p => `${fmtDay(S(p).bestStreak.from)} – ${fmtDay(S(p).bestStreak.to)}`),
    u && P(u.winner) ? `<div class="rc-card"><span class="rc-k">⚡ Biggest upset</span><div class="rc-row first"><span class="rc-m" style="background:${MEDAL[0]}">1</span>${who(P(u.winner), { size: 40 })}<b>+${u.gap}</b></div>` +
      `<small>${u.wr} beat ${esc(nameOf(u.loser))} (${u.lr}) · ${esc([D.tournaments.find(t => t.id === u.race.tournament_id)?.name, fmtDay(u.race.at)].filter(Boolean).join(" · "))}</small></div>` : card("⚡", "Biggest upset", [], () => ""),
  ].join("");

  // champions: every tournament that hands out placings, newest first, and trophies per driver
  const champs = D.tournaments.filter(t => tourGame(t) === curGame).map(t => ({ t, v: L.tours.get(t.id) })).filter(x => x.v.awarded)
    .map(x => ({ ...x, at: Date.parse(x.t.starts_at) || 0, podium: x.v.places.slice().sort((a, b) => a.place - b.place) }))
    .sort((a, b) => b.at - a.at);
  const cups = new Map();
  for (const c of champs) for (const x of c.podium) if (x.place <= 3) { const r = cups.get(x.id) || cups.set(x.id, [0, 0, 0]).get(x.id); r[x.place - 1]++; }
  const cupRows = [...cups.entries()].filter(([id]) => P(id) && !P(id).hidden).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || b[1][2] - a[1][2]);
  // the wall is a record, so a removed driver's wins stay on their tournament pages, not here
  const wallRows = champs.filter(c => { const w = c.podium.find(x => x.place === 1); return w && !(P(w.id) && P(w.id).hidden); });
  const byYear = new Map();
  for (const c of wallRows) { const y = c.at ? new Date(c.at).getFullYear() : "Undated"; (byYear.get(y) || byYear.set(y, []).get(y)).push(c); }
  const podName = (c, n) => { const x = c.podium.find(y => y.place === n); return x ? `<span class="nw">${n === 2 ? "2nd" : "3rd"} ${esc(nameOf(x.id))}</span>` : ""; };
  const wall = [...byYear].map(([y, list]) => `<div class="wall-year">${y}</div>` + list.map(c => { const w = c.podium.find(x => x.place === 1);
    return `<button type="button" class="wall-row" data-act="open-t" data-id="${c.t.id}"><span class="mini">${c.at ? fmtDay(c.at) : ""}</span><img class="cup" src="img/trophy-1.png" alt="">` +
      `<span class="wall-champ">${bkAv(w.id)}<b>${esc(nameOf(w.id))}</b></span><span class="wall-t">${esc(c.t.name)}</span><span class="mini">${[podName(c, 2), podName(c, 3)].filter(Boolean).join(" · ")}</span></button>`; }).join("")).join("");

  // seasons: the winner of every finished season, the leader of the running one
  const today = new Date().toISOString().slice(0, 10);
  const seasons = L.seasons.map(s => {
    const lead = s.table.find(r => !P(r.id).hidden);
    const over = s.season.ends_on && s.season.ends_on < today;
    return `<div class="rtile"><span class="mini">${esc(s.season.name)} · ${over ? "champion" : "leading"}</span>${lead ? who(P(lead.id), { size: 22 }) : `<span class="none">No finished tournaments yet</span>`}<b>${lead ? lead.pts + " pts" : ""}</b></div>`;
  }).join("");

  // prestige roll: first driver to unlock each prestige (enough XP for it), from their race history
  const R = CORE.levelRules(CFG);
  const roll = [];
  for (let n = 1; n <= R.maxPrestige + 1; n++) {
    const when = p => (p.unlocksSent && p.unlocksSent[n]) || p.unlocks[n];   // when they really hit it (see league-core)
    const first = ps.filter(p => p.unlocks[n]).sort((a, b) => when(a) - when(b))[0];
    const rank = n > R.maxPrestige ? CORE.MASTER : CORE.PRESTIGES[n];
    const fake = { prestige: Math.min(n, R.maxPrestige), level: 1, master: n > R.maxPrestige, masterLevel: 1, rank, showP: true };
    roll.push(`<div class="proll${first ? "" : " empty"}">${emblem(fake, 30)}<span style="color:${rank.colour}">${esc(n > R.maxPrestige ? rank.name : `P${n} ${rank.name}`)}</span>` +
      `${first ? `<span>${who(first, { size: 24, noEmblem: true })}<small>${fmtDay(when(first))}</small></span>` : `<small class="none">Nobody yet</small>`}</div>`);
  }

  $("records-body").innerHTML = `
    <div class="card"><h3 class="h3">All-time records</h3><div class="recC">${records}</div></div>
    <div class="card"><h3 class="h3">Champions · ${esc(GAMES[curGame].short)}</h3>
      <div class="twocol"><div class="champs">${wall || `<p class="none">No finished ${esc(GAMES[curGame].short)} tournaments yet.</p>`}</div>
      <div><h4>Trophy cabinet</h4><div class="tw"><table><thead><tr><th>Driver</th><th class="num">1st</th><th class="num">2nd</th><th class="num">3rd</th></tr></thead><tbody>${cupRows.map(([id, c]) => `<tr><td>${who(P(id), { size: 32 })}</td><td class="num pts">${c[0]}</td><td class="num">${c[1]}</td><td class="num">${c[2]}</td></tr>`).join("")}</tbody></table></div></div></div></div>
    <!-- Season winners hidden (Panoz 2026-12-30) -->
    <div class="card"><h3 class="h3">Prestige roll</h3><p class="mini">The first driver to earn enough XP for each prestige.</p><div class="prolls">${roll.join("")}</div></div>`;
}

// ---------------------------------------------------------------- ranks explainer

function renderRanks() {
  const x = CFG.xp, R = CORE.levelRules(CFG);
  const fake = (prestige, level, master) => ({ prestige, level, master, masterLevel: 1, rank: master ? CORE.MASTER : CORE.PRESTIGES[prestige], showP: true });
  const lvl = [1, 11, 21, 31, 41, 51].filter(l => l <= R.max).map(l => `<div class="embrow">${emblem(fake(0, l), 40)}<span>Levels ${l}–${l === 51 ? R.max : Math.min(l + 9, R.max)}</span></div>`).join("");
  const pres = CORE.PRESTIGES.slice(1).map((p, i) => `<div class="embrow">${emblem(fake(i + 1, 1), 40)}<span style="color:${p.colour}">P${i + 1} ${esc(p.name)}</span></div>`).join("") +
    `<div class="embrow">${emblem(fake(R.maxPrestige, R.max, true), 40)}<span style="color:${CORE.MASTER.colour}">${CORE.MASTER.name}</span></div>`;
  const titles = CORE.LEVEL_TITLES.map(([l, t]) => `<li><b>${l}</b> ${esc(t)}</li>`).join("");
  $("ranks-body").innerHTML = `
  <div class="card"><h3 class="h3">Earning XP</h3><ul class="xp">
    <li>Finish a race <b>${x.finish}</b> (didn't finish ${x.dnf})</li><li>Every driver you beat <b>+${x.perBeaten}</b></li>
    <li>Win <b>+${x.win}</b>, 2nd or 3rd <b>+${x.podium}</b></li><li>First race of the day <b>+${x.firstOfDay}</b></li>
    <li>Win a bracket match <b>+${x.matchWin}</b></li><li>Tournament 1st / 2nd / 3rd / 4th <b>${x.tournament.join(" / ")}</b>, anyone else who finishes <b>${x.tournamentEntry}</b></li>
    <li>Weekly challenges <b>300–500</b> each, three new ones every Monday</li></ul>
    <p class="mini">Only races with 2 or more drivers that an organiser has verified count. XP never goes down.</p></div>
  <div class="card"><h3 class="h3">Levels</h3><p class="mini">${R.max} levels, ${R.perPrestige.toLocaleString()} XP from 1 to ${R.max} (about ${Math.round(R.perPrestige / 300)} races). Each level costs a bit more than the last.</p>
    <ul class="titles">${titles}</ul><div class="embs">${lvl}</div></div>
  <div class="card"><h3 class="h3">Prestige</h3><p class="mini">At level ${R.max} you prestige automatically: back to level 1 with a new emblem and your name in the prestige colour. Extra XP carries over. After prestige ${R.maxPrestige} at level ${R.max} you become a ${CORE.MASTER.name} and keep earning Master levels every ${R.masterStep.toLocaleString()} XP.</p>
    <div class="embs">${pres}</div></div>`;
}

// ---------------------------------------------------------------- organiser panel

// tabs: Drivers (add, rename, merge, remove, bring back, claims), Races (enter, edit, delete), Tournaments
// (new, edit, delete, seasons), Race list (what the report box offers), Changes (everything organisers did)
let orgTab = "drivers", orgFind = "", raceFilter = "", racesShown = 30, raceGame = null, raceQuery = "";
const rlPick = { city: null, mode: "Checkpoint" };

// one line in the change log
const logChange = what => store.insert("changes", [{ what, who: (me && me.name) || (store.user && store.user.name) || "organiser" }]);
const raceText = r => r.results.map(x => `${x.dnf ? "DNF" : x.place + "."} ${nameOf(x.player_id)}${x.score != null ? " " + x.score : ""}`).join(", ");
const raceWhere = r => { const t = tourOf(r); return [t ? t.name : "casual race", r.city, r.mode, r.race_name].filter(Boolean).join(" · ") + " on " + fmtDay(r.at); };

// the report box's race list for a city and mode, as [[heading, [names]]]
function raceGroups(city, mode) {
  const rows = (D.race_list || []).filter(r => r.city === city && r.mode === mode).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const out = [];
  for (const r of rows) { const g = out.find(x => x[0] === (r.grp || "")); if (g) g[1].push(r.name); else out.push([r.grp || "", [r.name]]); }
  return out;
}

function orgDriverRows() {
  const f = orgFind.trim().toLowerCase();
  const match = p => !f || p.name.toLowerCase().includes(f);
  const row = (p, acts) => `<div class="trow${p.hidden ? " gone" : ""}"><span>${p.hidden ? `<span class="who former">${esc(p.name)}</span>` : who(p, { size: 32 })}` +
    ` <span class="mini">· ${p.races} race${p.races === 1 ? "" : "s"}${p.user_id ? " · signed in" : ""}</span></span><span class="acts">${acts}</span></div>`;
  const live = drivers().filter(match).sort((a, b) => a.name.localeCompare(b.name));
  const gone = [...L.P.values()].filter(p => p.hidden && match(p)).sort((a, b) => a.name.localeCompare(b.name));
  const crewBtn = p => `<button type="button" class="btn small${isCrew(p) ? " crew-on" : " ghost"}" data-act="org-crew" data-id="${p.id}" aria-pressed="${isCrew(p)}" title="${isCrew(p) ? "Take the Madness Crew logo away" : "Give the Madness Crew logo"}">${isCrew(p) ? "✓ Crew" : "+ Crew"}</button>`;
  return live.map(p => row(p, crewBtn(p) + `<button type="button" class="btn ghost small" data-act="org-rename" data-id="${p.id}">Rename</button>` +
      `<button type="button" class="btn ghost small" data-act="org-merge" data-id="${p.id}">Merge</button>` +
      `<button type="button" class="btn ghost small danger" data-act="org-remove" data-id="${p.id}">Remove</button>`)).join("") +
    (live.length ? "" : `<p class="none">No driver called that.</p>`) +
    (gone.length ? `<h4>Removed (${gone.length})</h4>` + gone.map(p => row(p, `<button type="button" class="btn small" data-act="org-restore" data-id="${p.id}">Bring back</button>`)).join("") : "");
}

function renderOrganiser() {
  const s = $("organiser");
  s.hidden = !isOrg;
  if (!isOrg) return;
  const tabs = [["drivers", "Drivers"], ["races", "Races"], ["tournaments", "Tournaments"], ["racelist", "Race list"], ["changes", "Changes"]];
  let body = "";
  if (orgTab === "drivers") {
    body = `<div class="row"><label>Find <input id="org-find" type="search" maxlength="32" placeholder="driver name" value="${esc(orgFind)}"></label>
      <label>Add a driver <input id="org-new-driver" maxlength="32" placeholder="name"></label><button type="button" class="btn ghost" data-act="org-add-driver">Add</button></div>
      <div class="row"><label>Crew logo for a speedrun.com name <input id="org-crew-name" maxlength="40" placeholder="e.g. xVJx"></label><button type="button" class="btn ghost" data-act="org-crew-add">Add to crew</button>
        <span class="mini">${crewNames ? `${crewNames.length} in the crew: ` + crewNames.slice().sort((a, b) => a.localeCompare(b)).map(esc).join(", ") : "Run crew-members.sql in Supabase to turn the Crew switches on."}</span></div>
      <p class="mini"><b>+ Crew</b> gives a driver the Madness Crew logo on every page (League, Speedruns, Drivers); <b>✓ Crew</b> takes it away. Merge joins two names that are one person. Removed drivers keep their name in old tournaments and races, and leave everything else.</p>
      <div class="olist" id="org-dlist">${orgDriverRows()}</div>
      ${newDriversHtml()}
      <h3 class="h3">Claims to approve${claims.length ? ` (${claims.length})` : ""}</h3>
      ${claims.length ? `<div class="feed">${claims.map(c => `<div class="feed-row"><div class="what"><b>${esc(c.discord_name || "someone")}</b> <span class="mini">on Discord wants to be</span> <b>${esc(nameOf(c.player_id))}</b></div>
        <div class="ra"><button type="button" class="btn small" data-act="claim-ok" data-id="${c.player_id}" data-u="${esc(c.user_id)}" data-av="${esc(c.avatar_url || "")}">Approve</button>
        <button type="button" class="btn ghost small" data-act="claim-no" data-id="${c.player_id}">Reject</button></div></div>`).join("")}</div>`
        : `<p class="mini">Nobody is waiting. When someone signs in and claims an existing driver (like their Challonge name), it shows up here.</p>`}`;
  } else if (orgTab === "races") {
    const rg = raceGame === null ? curGame : raceGame;   // starts on the game picked at the top; "" = every game
    const q = raceQuery.trim().toLowerCase();
    const list = bySent().filter(r => !rg || gameOf(r) === rg).filter(r => !raceFilter || r.results.some(x => x.player_id === raceFilter))
      .filter(r => !q || [r.city, r.mode, r.race_name, r.note, r.tournament_id && (D.tournaments.find(t => t.id === r.tournament_id) || {}).name].some(v => v && String(v).toLowerCase().includes(q)));
    body = `<div class="row"><button type="button" class="btn" data-act="report">Enter a casual race</button><button type="button" class="btn ghost" data-act="upload">Upload race files</button>
      <label>Races with <select id="org-rfilter"><option value="">everyone</option>${drivers().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${p.id}"${p.id === raceFilter ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label>Game <select id="org-rgame"><option value=""${rg ? "" : " selected"}>every game</option>${GKEYS.map(k => `<option value="${k}"${k === rg ? " selected" : ""}>${esc(GAMES[k].short)}</option>`).join("")}</select></label>
      <label>Search <input id="org-rtext" value="${esc(raceQuery)}" placeholder="track, mode, tournament…" autocomplete="off"></label></div>
      <p class="mini">${list.length} race${list.length === 1 ? "" : "s"}. ✎ opens a race already filled in, Challonge ones too.</p>
      <div class="feed">${list.slice(0, racesShown).map(raceLine).join("") || `<div class="feed-row"><span class="none">No races.</span></div>`}</div>
      ${list.length > racesShown ? `<button type="button" class="btn ghost small" data-act="org-more-races">Show more (${list.length - racesShown} older)</button>` : ""}`;
  } else if (orgTab === "tournaments") {
    body = `<div class="row"><button type="button" class="btn" data-act="new-tournament">New tournament</button><button type="button" class="btn ghost" data-act="new-season">New season</button></div>
      <div class="olist">${D.tournaments.slice().sort(tourSort).map(t => `<div class="trow"><span><b>${esc(t.name)}</b> <span class="mini">· ${esc(STATUS[t.status])} · ${esc(t.format === "imported" ? "Challonge" : CORE.FORMATS[t.format])}${t.starts_at ? " · " + fmtDay(t.starts_at) : ""}</span></span>
        <span class="acts"><button type="button" class="btn ghost small" data-act="open-t" data-id="${t.id}">Open</button><button type="button" class="btn ghost small" data-act="org-edit-t" data-t="${t.id}">✎ Edit</button>
        <button type="button" class="btn ghost small danger" data-act="del-t" data-t="${t.id}">Delete</button>
        <label class="counts-as">Counts as <select class="t-counts" data-t="${t.id}">${[["", t.format === "imported" ? `Auto (${(t.settings.matches || []).length ? "tournament" : "races"})` : "Tournament"], ["tournament", "Tournament"], ["races", "Casual races"]].filter(([k], i) => !(t.format !== "imported" && k === "tournament")).map(([k, n]) => `<option value="${k}"${(t.settings.counts || "") === k ? " selected" : ""}>${n}</option>`).join("")}</select></label></span></div>`).join("") || `<p class="none">No tournaments yet.</p>`}</div>`;
  } else if (orgTab === "racelist") {
    if (!rlPick.city) rlPick.city = CFG.cities[0];
    const groups = raceGroups(rlPick.city, rlPick.mode);
    const rows = (D.race_list || []).filter(r => r.city === rlPick.city && r.mode === rlPick.mode).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    body = `<p class="mini">These are the races the report box offers for Circuit, Checkpoint and Blitz. Renaming a race also renames every race already saved with that name.</p>
      <div class="row"><label>City <select id="rl-city">${CFG.cities.map(c => `<option${c === rlPick.city ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label>Mode <select id="rl-mode">${RACE_MODES.map(c => `<option${c === rlPick.mode ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label></div>
      <div class="olist">${rows.map(r => `<div class="trow"><span>${esc(r.name)}${r.grp ? ` <span class="mini">· ${esc(r.grp)}</span>` : ""} <span class="mini">· used ${D.races.filter(x => x.city === r.city && x.mode === r.mode && x.race_name === r.name).length}×</span></span>
        <span class="acts"><button type="button" class="btn ghost small" data-act="rl-rename" data-id="${r.id}">Rename</button><button type="button" class="btn ghost small danger" data-act="rl-del" data-id="${r.id}">×</button></span></div>`).join("") ||
        `<p class="none">No races for ${esc(rlPick.city)} ${esc(rlPick.mode)} yet. The report box will just ask for a name.</p>`}</div>
      <div class="row"><label>New race <input id="rl-name" maxlength="60" placeholder="e.g. Lakefront Loop"></label>
      <label>Heading (optional) <input id="rl-grp" maxlength="30" placeholder="${esc(groups.length && groups[0][0] ? groups[0][0] : "e.g. Spring")}"></label>
      <button type="button" class="btn" data-act="rl-add">Add</button></div>`;
  } else {
    const ch = (D.changes || []).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    body = `<p class="mini">Everything organisers changed, newest first. Entries can't be edited or deleted.</p>
      <div class="feed">${ch.slice(0, 200).map(c => `<div class="feed-row"><span class="mini when">${fmtDay(c.created_at)}<br>${fmtClock(c.created_at)}</span><div class="what"><b>${esc(c.who || "organiser")}</b> ${esc(c.what)}</div></div>`).join("") ||
        `<div class="feed-row"><span class="none">Nothing changed yet.</span></div>`}</div>`;
  }
  const waiting = L.races.filter(r => !r.counted && r.results.length >= 2).sort((a, b) => sentAt(a) - sentAt(b));
  const vq = `<div class="card vq"><h3 class="h3">Waiting to be verified${waiting.length ? ` (${waiting.length})` : ""}</h3>` + (waiting.length
    ? `<p class="mini">Oldest first. <b>Count it</b> verifies the race; <b>Reject</b> deletes it.</p><div class="feed">${waiting.map(r => {
        const by = r.entered_by && [...L.P.values()].find(p => p.user_id === r.entered_by);
        const t = r.tournament_id && D.tournaments.find(x => x.id === r.tournament_id);
        return `<div class="feed-row"><div class="what"><small>${gameTag(gameOf(r))}${esc([t ? t.name : "Casual", r.city, r.mode, r.race_name].filter(Boolean).join(" · "))} · ${r.results.length} drivers · ${r.source === "game" ? "sent by the game" : by ? "reported by " + esc(by.name) : "reported"} · ${fmtWhen(r.at)}</small>` +
          `<div class="res">${r.results.slice().sort((a, b) => a.place - b.place).map(x => `<span>${x.dnf ? "DNF" : x.place + "."} ${x.car ? carImg(x.car, "fcar") : ""}${esc(nameOf(x.player_id))}</span>`).join(" ")}</div></div>` +
          `<div class="ra"><button type="button" class="btn small hot" data-act="confirm" data-id="${r.id}">✓ Count it</button><button type="button" class="btn ghost small danger" data-act="del-race" data-id="${r.id}">✕ Reject</button></div></div>`;
      }).join("")}</div>`
    : `<p class="mini">Nothing waiting. Races sent by the game or reported by players show up here until an organiser counts them.</p>`) + `</div>`;
  s.innerHTML = `<div class="sec-head"><h2>Organiser</h2><p class="sub">Only organisers see this.</p></div>
  ${vq}
  <div class="card"><div class="otabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${orgTab === k}" data-act="org-tab" data-id="${k}">${l}${k === "drivers" && claims.length ? ` <span class="badge">${claims.length}</span>` : ""}</button>`).join("")}</div>
  <div class="obody">${body}</div></div>`;
}

// ---------------------------------------------------------------- organiser actions

function renameDriverDialog(p) {
  openDialog("Rename driver", `<label class="block">Name <input id="e-name" maxlength="32" value="${esc(p.name)}"></label>
    <p class="mini">The new name shows everywhere, old tournaments included.</p>`, "Rename", async () => {
    const name = $("e-name").value.trim();
    if (!name) throw new Error("Type a name.");
    if (name === p.name) return;
    if (D.players.some(x => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`There's already a driver called ${name}.`);
    await store.update("players", { id: p.id }, { name });
    await logChange(`renamed ${p.name} to ${name}`);
  });
}

// merge: everything of `from` moves to `into`, then `from` is deleted
function mergeDialog(from) {
  const others = drivers().filter(p => p.id !== from.id).sort((a, b) => a.name.localeCompare(b.name));
  openDialog(`Merge ${from.name}`, `<label class="block">Into <select id="m-into">${others.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></label>
    <p class="mini">Use this when two names are the same person. Every race and tournament of <b>${esc(from.name)}</b> moves to the driver you pick, and the name ${esc(from.name)} disappears. Ratings are worked out again.</p>`, "Merge", async () => {
    const into = P($("m-into").value);
    const raceIds = new Set(D.race_results.filter(r => r.player_id === from.id).map(r => r.race_id));
    const both = D.race_results.filter(r => r.player_id === into.id && raceIds.has(r.race_id)).length;
    if (both) throw new Error(`${from.name} and ${into.name} raced each other ${both} time${both === 1 ? "" : "s"}, so they can't be the same person.`);
    const tIds = new Set(D.entries.filter(e => e.player_id === from.id).map(e => e.tournament_id));
    if (D.entries.some(e => e.player_id === into.id && tIds.has(e.tournament_id))) throw new Error(`${from.name} and ${into.name} were both in the same tournament, so they can't be the same person.`);
    if (from.user_id && into.user_id) throw new Error("Both drivers are signed in with Discord. Remove one of them instead.");
    for (const r of D.race_results.filter(r => r.player_id === from.id)) await store.update("race_results", { race_id: r.race_id, player_id: from.id }, { player_id: into.id });
    for (const e of D.entries.filter(e => e.player_id === from.id)) await store.update("entries", { tournament_id: e.tournament_id, player_id: from.id }, { player_id: into.id });
    // Challonge brackets name the drivers inside the tournament itself
    for (const t of D.tournaments.filter(t => t.format === "imported" && JSON.stringify(t.settings).includes(from.id)))
      await store.update("tournaments", { id: t.id }, { settings: JSON.parse(JSON.stringify(t.settings).split(from.id).join(into.id)) });
    if (from.user_id) { await store.update("players", { id: from.id }, { user_id: null }); await store.update("players", { id: into.id }, { user_id: from.user_id }); }
    await store.remove("players", { id: from.id });
    await logChange(`merged ${from.name} into ${into.name}`);
  });
}

function editTournamentDialog(t) {
  const st = t.settings || {};
  const seasons = D.seasons.slice().sort((a, b) => String(b.starts_on).localeCompare(String(a.starts_on)));
  const opt = (list, v) => list.map(([k, n]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(n)}</option>`).join("");
  const local = v => v ? new Date(Date.parse(v) - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : "";
  const imported = t.format === "imported";
  openDialog(`Edit ${t.name}`, `<div class="fgrid">
    <label>Name <input id="te-name" maxlength="60" value="${esc(t.name)}"></label>
    <label>Season <select id="te-season"><option value="">none</option>${opt(seasons.map(s => [s.id, s.name]), t.season_id)}</select></label>
    <label>Starts <input type="datetime-local" id="te-start" value="${local(t.starts_at)}"></label>
    ${`<label>${esc(gameCfg(tourGame(t)).place || "City")} <select id="te-city"><option value="">any</option>${opt(gameCfg(tourGame(t)).cities.map(c => [c, c]), st.city)}</select></label>
    <label>Mode <select id="te-mode"><option value="">any</option>${opt(gameCfg(tourGame(t)).modes.map(c => [c, c]), st.mode)}</select></label>
    <label>Results by <select id="te-scoring">${opt([["order", "Finishing order"], ["scores", "Scores"]], st.scoring === "scores" ? "scores" : "order")}</select></label>`}
  </div><label class="block">Rules shown to drivers <textarea id="te-rules" rows="2" maxlength="500">${esc(st.rules || "")}</textarea></label>
  <p class="mini">The format and bracket settings can't change once a tournament exists.${imported ? " This one is from Challonge: edit its races from the race list." : ""}</p>`, "Save", async () => {
    const name = $("te-name").value.trim();
    if (!name) throw new Error("Give it a name.");
    const s = { ...st };
    const set = (k, v) => { if (v) s[k] = v; else delete s[k]; };
    set("rules", $("te-rules").value.trim());
    set("city", $("te-city").value); set("mode", $("te-mode").value); set("scoring", $("te-scoring").value === "scores" ? "scores" : "");
    await store.update("tournaments", { id: t.id }, { name, season_id: $("te-season").value || null, starts_at: $("te-start").value ? new Date($("te-start").value).toISOString() : null, settings: s });
    await logChange(name === t.name ? `edited the tournament ${name}` : `edited the tournament ${t.name} (now called ${name})`);
  });
}

function renderAll() {
  const u = store.user;
  const pend = L.races.filter(r => !r.counted).length;
  setStatus(`${drivers().length} drivers · ${L.counted.length} races counted${pend ? ` · ${pend} waiting to be verified` : ""} · ${D.tournaments.length} tournaments${u ? "" : store.demo ? "" : " · sign in with Discord to sign up and report races"}`);
  const note = $("demo-note");
  note.hidden = !store.demo;
  if (store.demo) note.innerHTML = `<b>Demo mode.</b> ${store.history ? "This is the real Madness Crew history from Challonge, so you can check it before going live. Anything you add here is just for testing." : "These drivers are crew names but the races are made up, so you can try everything."} Pick someone in <i>Try as</i> (top right) to sign up and report races; tick <i>organiser</i> to verify races and run tournaments. Changes stay in this browser only. <button type="button" class="btn ghost small" data-act="demo-reset">Reset demo</button> To go live, follow <code>LEAGUE-SETUP.md</code>.`;
  $("find-names").innerHTML = drivers().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.name)}"></option>`).join("");
  renderLook(); renderAccount(); renderMe(); prestigeCheck(); renderLadder(); renderH2H(); renderHow(); renderTourList(); renderRaces(); renderSeasons(); renderProfile(); renderRecords(); renderRanks(); renderOrganiser();
  if (allMode) renderAllGames();
}

// ---------------------------------------------------------------- All games (Panoz 2026-12-31): 1st/2nd/3rd added up over every game,
// with Madness Crew trophies (podium: spinning rays + sparkles, rows: sparkles + shine)
let allMode = false, lgaView = "all", lgaSort = "wins";
function setAllMode(on) {
  allMode = on;
  document.body.classList.toggle("allmode", on);
  $("allgames").hidden = !on;
  const u = new URL(location.href);
  if (on) u.searchParams.set("game", "all"); else u.searchParams.delete("game");
  history.replaceState(null, "", u.pathname + u.search + (on ? "" : u.hash));
}
const LGA_MIN = 10;
const lgaCup = (n, small) => `<span class="ccup c${n}${small ? " sm" : ""}" style="--m:url(img/cup-${n}.png)">${small ? "" : '<i class="rays"></i>'}<img src="img/cup-${n}.png" alt="${ord(n)}"><i class="glint"></i><i class="sp"></i><i class="sp"></i>${n === 1 ? '<i class="sp"></i>' : ""}</span>`;
function allGamesRows() {
  const by = new Map();
  for (const g of GKEYS) {
    const lg = LG[g]; if (!lg) continue;
    for (const [id, s] of lg.P) for (const r of s.recent || []) {
      const c = isCnR(r.race.mode);
      if ((lgaView === "race" && c) || (lgaView === "cnr" && !c)) continue;
      const o = by.get(id) || by.set(id, { n: 0, c: [0, 0, 0, 0], g: {} }).get(id);
      o.n++;
      // a win needs 2 drivers, a 2nd or 3rd needs 3 (same as the ladder's podiums)
      if (r.place != null && r.place <= 3 && (r.place === 1 ? r.field >= 2 : r.field >= 3)) { o.c[r.place]++; if (r.place === 1) o.g[g] = (o.g[g] || 0) + 1; }
    }
  }
  return [...by].map(([id, o]) => ({ p: P(id), ...o })).filter(x => x.p && !x.p.hidden && x.n);
}
function renderAllGames() {
  for (const b of document.querySelectorAll("[data-lgav]")) b.setAttribute("aria-pressed", String(b.dataset.lgav === lgaView));
  for (const b of document.querySelectorAll("[data-lgas]")) b.setAttribute("aria-pressed", String(b.dataset.lgas === lgaSort));
  const word = lgaView === "race" ? "races" : "games";
  const which = lgaView === "race" ? "racing" : lgaView === "cnr" ? "Cops & Robbers and Rumbles" : "racing, Cops & Robbers and Rumbles";
  $("lga-sub").textContent = `Every game added up (${GKEYS.map(k => GAMES[k].short).join(", ")}): ${which}. ` +
    (lgaSort === "pct" ? `Best win %, from ${LGA_MIN} ${word} or more.` : "Most wins first, then 2nds, then 3rds.");
  const rows = allGamesRows();
  const byWins = (a, b) => b.c[1] - a.c[1] || b.c[2] - a.c[2] || b.c[3] - a.c[3] || a.p.name.localeCompare(b.p.name);
  let ranked, rest = [];
  if (lgaSort === "pct") {
    ranked = rows.filter(x => x.n >= LGA_MIN).sort((a, b) => b.c[1] / b.n - a.c[1] / a.n || byWins(a, b));
    rest = rows.filter(x => x.n < LGA_MIN).sort(byWins);
  } else ranked = rows.sort(byWins);
  const pct = (a, b) => b ? Math.round((100 * a) / b) + "%" : "–";
  const pod = ranked.slice(0, 3).filter(x => x.c[1] || lgaSort === "pct");
  $("lga-pod").innerHTML = pod.length === 3 ? [1, 0, 2].map(i => { const x = pod[i];
    return `<div class="lga-step s${i + 1}">${lgaCup(i + 1)}<button type="button" data-act="profile" data-id="${x.p.id}"${nameStyle(x.p)}>${esc(x.p.name)}</button>` +
      `<small>${lgaSort === "pct" ? pct(x.c[1], x.n) + " wins" : x.c[1] + " win" + (x.c[1] === 1 ? "" : "s")} · ${x.n} ${word}</small></div>`; }).join("") : "";
  const cell = (x, n) => `<td class="num lga-c${x.c[n] ? "" : " zero"}">${lgaCup(n, true)}${x.c[n]}</td>`;
  const chips = x => GKEYS.filter(g => x.g[g]).map(g => `<span class="lga-chip" title="${x.g[g]} win${x.g[g] === 1 ? "" : "s"} in ${esc(GAMES[g].name)}"><img src="img/games/${g}.png" alt="${esc(GAMES[g].short)}">${x.g[g]}</span>`).join("");
  const row = (x, i) => `<tr class="lrow${isCrew(x.p) ? " crew" : ""}${me && x.p.id === me.id ? " mine" : ""}"><td class="rank">${i == null ? "–" : i + 1}</td><td>${who(x.p)}</td>` +
    cell(x, 1) + cell(x, 2) + cell(x, 3) + `<td class="num">${x.n}</td><td class="num${lgaSort === "pct" ? " lga-hi" : ""}">${pct(x.c[1], x.n)}</td><td class="num">${pct(x.c[1] + x.c[2] + x.c[3], x.n)}</td><td class="lga-chips">${chips(x)}</td></tr>`;
  let h = `<thead><tr><th>#</th><th>Driver</th><th class="num${lgaSort === "wins" ? " on" : ""}">1st</th><th class="num">2nd</th><th class="num">3rd</th><th class="num">${word === "races" ? "Races" : "Games"}</th>` +
    `<th class="num${lgaSort === "pct" ? " on" : ""}">Win %</th><th class="num" title="1st, 2nd or 3rd">Podium %</th><th>Wins by game</th></tr></thead><tbody>`;
  h += ranked.map((x, i) => row(x, i)).join("");
  if (rest.length) h += `<tr class="divider"><td colspan="9">Fewer than ${LGA_MIN} ${word}</td></tr>` + rest.map(x => row(x, null)).join("");
  if (!rows.length) h += `<tr><td colspan="9" class="loading">No ${word} yet.</td></tr>`;
  $("lga-table").innerHTML = h + "</tbody>";
}
for (const b of document.querySelectorAll("[data-lgav]")) b.addEventListener("click", () => { lgaView = b.dataset.lgav; renderAllGames(); });
for (const b of document.querySelectorAll("[data-lgas]")) b.addEventListener("click", () => { lgaSort = b.dataset.lgas; renderAllGames(); });

// ---------------------------------------------------------------- dialogs

const dlg = $("dlg"), form = $("dlg-form");
let onSubmit = null;
function openDialog(title, inner, submitText, handler) {
  form.innerHTML = `<h3 class="h3">${esc(title)}</h3>${inner}<p class="err" id="dlg-err" role="alert"></p>
    <div class="row end"><button type="button" class="btn ghost" data-act="dlg-cancel">Cancel</button><button type="submit" class="btn hot">${esc(submitText)}</button></div>`;
  onSubmit = handler;
  dlg.showModal();
}
form.addEventListener("submit", async e => {
  e.preventDefault();
  if (!onSubmit) return;
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  try { await onSubmit(); dlg.close(); await refresh(); }
  catch (err) { $("dlg-err").textContent = err.message; }
  finally { btn.disabled = false; }
});

// upload race files: the files Madness HUD saves in "Madness HUD results" (one race each). Each one is
// sent the moment it's picked or dropped, and the list says what the League did with it.
function uploadDialog() {
  if (!me) { setStatus("Sign in and claim your driver first, then you can upload race files.", true); return; }
  openDialog("Upload race files", `<p class="mini">Madness HUD saves every online race in your game folder, in <b>Madness HUD results</b>. Races it couldn't send are the files at the top of that folder (sent ones move into <b>sent</b>). Pick them or drop them here. They wait for an organiser's Verify like races from the game.</p>
    <label class="drop" id="up-drop"><input type="file" id="up-files" accept=".json,application/json" multiple><span>Drop race files here, or <u>pick them</u></span></label>
    <div class="feed up-list" id="up-list"></div>`, "Done", async () => {});
  const list = $("up-list"), drop = $("up-drop");
  const send = async files => {
    for (const f of files) {
      const row = document.createElement("div");
      row.className = "feed-row";
      row.innerHTML = `<div class="what"><b>${esc(f.name)}</b> <span class="mini">sending...</span></div>`;
      list.prepend(row);
      const say = (cls, text) => { row.querySelector(".mini").outerHTML = `<span class="mini ${cls}">${esc(text)}</span>`; };
      try {
        let race;
        try { race = JSON.parse(await f.text()); } catch (e) { throw new Error("this isn't a Madness HUD race file"); }
        if (!race || !Array.isArray(race.results) || !race.mode) throw new Error("this isn't a Madness HUD race file");
        const got = await store.submitRace({ ...race, uploaded: true });
        if (got.duplicate) say("", "Already on the League");
        else say("ok", `Added (${got.matched} drivers${got.made && got.made.length ? ", new: " + got.made.join(", ") : ""})${got.unmatched && got.unmatched.length ? " - not on the League: " + got.unmatched.join(", ") : ""}`);
      } catch (e) { say("warn", "Not added: " + e.message); }
    }
  };
  $("up-files").addEventListener("change", e => { send([...e.target.files]); e.target.value = ""; });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); send([...e.dataTransfer.files]); });
}

// report a race: drivers in finishing order (up / down buttons and a DNF box each), or by score for
// Cops & Robbers and score tournaments (highest score first)
let order = [];
let byScore = false;
const RACE_MODES = ["Circuit", "Checkpoint", "Blitz", "Crash Course"];
let repGame = "mm1";   // the game of the race being reported
// a game's race list for a city and mode: MM1 from the organisers' race list, the others from league-config.js
function gameRaceGroups(k, city, mode) {
  if (k === "mm1") return raceGroups(city, mode);
  const v = ((gameCfg(k).raceList || {})[city] || {})[mode];
  if (!v) return [];
  return Array.isArray(v) ? [["", v]] : Object.entries(v);
}
function reportDialog(opt) {
  // opt.edit: an existing race to change (organisers), opened already filled in
  const old = opt.edit ? L.races.find(r => r.id === opt.edit) : null;
  if (old) Object.assign(opt, { t: old.tournament_id, key: old.match_key || undefined, round: old.round || undefined, heat: old.heat || undefined });
  const t = opt.t ? D.tournaments.find(x => x.id === opt.t) : null;
  const fixed = !!opt.players || !!(old && old.match_key);
  renameI = null;
  order = old ? old.results.map(x => ({ id: x.player_id, dnf: !!x.dnf, score: x.score != null ? String(x.score) : "", car: x.car || "", team: x.team || "" }))
    : (opt.players || (me ? [me.id] : [])).map(id => ({ id, dnf: false, score: "", car: "" }));
  pickI = null;
  teamsOn = !!(old && old.results.some(x => x.team));
  shotBlob = null; shotDrop = false;
  const st = (t && t.settings) || {};
  repGame = old ? gameOf(old) : t ? "mm1" : curGame;
  const gc = () => gameCfg(repGame);
  // the game's own tracks / cities, then any custom names already used in it, then "Other" (type a new one)
  const cityList = () => {
    const base = gc().cities.filter(c => c !== "Other");
    const used = [...new Set(L.races.filter(r => gameOf(r) === repGame && r.city && r.city !== "Other" && !base.includes(r.city)).map(r => r.city))].sort((a, b) => a.localeCompare(b));
    return [...base, ...used, "Other"];
  };
  const sel = (id, list, val) => `<select id="${id}">${list.map(c => `<option${c === val ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>`;
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const title = t ? `${t.name}${opt.key ? " · " + (L.tours.get(t.id).all ? (L.tours.get(t.id).all[opt.key] || {}).label || opt.key : "match") : opt.round ? ` · round ${opt.round}` : ""}` : "Casual race";
  openDialog(old ? "Edit race" : "Report a race", `<p class="mini">${esc(title)}. <span id="r-how"></span>${opt.key ? " One race per report; report again for the next race of a best-of." : ""}</p>
    <div class="row">${t ? "" : `<label>Game <select id="r-game">${GKEYS.map(k => `<option value="${k}"${k === repGame ? " selected" : ""}>${esc(GAMES[k].short)} · ${esc(GAMES[k].name)}</option>`).join("")}</select></label>`}
    <label><span id="r-place">${esc(gc().place)}</span> ${sel("r-city", cityList(), st.city || gc().cities[0])}</label>
    <label id="r-city-other-w" hidden>Name <input id="r-city-other" maxlength="60" autocomplete="off" placeholder="Type the ${esc(gc().place.toLowerCase())} name"></label><label>Mode ${sel("r-mode", gc().modes, st.mode || gc().modes[0])}</label>
    <label id="r-race-w">Race <input id="r-race" list="r-races" maxlength="60" autocomplete="off" placeholder="Type or pick a race (optional)"><datalist id="r-races"></datalist></label>
    <label>Played <input type="datetime-local" id="r-when" value="${now}"></label></div>
    <div class="row" id="r-teams-w" hidden><label class="mini"><input type="checkbox" id="r-teams"${teamsOn ? " checked" : ""}> Team game: Cops vs Robbers</label></div>
    <ol class="order" id="r-order"></ol>
    <div class="teamsum" id="r-teamsum"></div>
    <div class="carpick" id="r-carpick" hidden></div>
    ${fixed ? "" : `<div class="row"><input id="r-find" list="r-names" maxlength="32" autocomplete="off" placeholder="Type a driver's name" aria-label="Driver's name"><datalist id="r-names"></datalist>
      <button type="button" class="btn small" data-act="r-addnew">Add driver</button></div>
      <p class="mini">Pick a name from the list as you type. A name that isn't on the League yet is added as a new driver. Tap "+ car" to pick each driver's car.</p>`}
    <div class="row r-extra"><label class="block">Note (optional) <input id="r-note" maxlength="120"></label>
    <label class="block">Screenshot (optional) <input type="file" id="r-shot" accept="image/*"></label></div>
    <div id="r-shotprev" class="shotprev">${old && goodShot(old.shot) ? `<img src="${esc(old.shot)}" alt="Screenshot"><label class="mini"><input type="checkbox" id="r-shotdrop"> Remove this screenshot</label>` : ""}</div>
    ${old ? `<p class="mini">Saving replaces the old result, and the change goes in the Organiser change log.</p>` : isOrg ? "" : `<p class="mini">An organiser has to verify it before it counts.</p>`}`, old ? "Save changes" : "Save race", async () => {
    if (order.length < 2) throw new Error("A race needs at least 2 drivers.");
    // names typed in as new: make those drivers now (organisers only), then save as usual
    // (Robby 2026-12-12: anyone can type a new name now; supabase/report-names.sql lets them)
    // a "new" name that's really someone on the League (or a driver an organiser removed): use them,
    // or say so plainly, instead of the database's "duplicate key" error
    for (const o of order.filter(o => !o.id && o.newName)) {
      const p = [...L.P.values()].find(x => nameMatch(x, o.newName));
      if (p && p.hidden) throw new Error(`"${o.newName}" was removed from the League by an organiser. Ask an organiser to bring them back, or use another name.`);
      if (p) { o.id = p.id; delete o.newName; }
    }
    const fresh = order.filter(o => !o.id && o.newName);
    if (fresh.length) {
      const made = await store.insert("players", fresh.map(o => ({ name: o.newName, source: "report" })));
      for (const o of fresh) o.id = (made.find(m => sameName(m.name) === sameName(o.newName)) || {}).id;
      if (isOrg) await logChange(`added ${fresh.map(o => o.newName).join(", ")} from a race report`);
    }
    if (!isOrg && !(me && order.some(o => o.id === me.id))) throw new Error("You can only report races you were in.");
    let rows;
    if (byScore) {
      if (order.some(o => o.score === "" || !Number.isFinite(+o.score))) throw new Error("Type a score for every driver.");
      // highest score first; equal scores share the place
      const s = order.map(o => ({ ...o, score: Math.round(+o.score) })).sort((a, b) => b.score - a.score);
      if (opt.key && s.length === 2 && s[0].score === s[1].score) throw new Error("The scores are level. A bracket match needs a winner.");
      rows = s.map(o => ({ player_id: o.id, place: 1 + s.filter(x => x.score > o.score).length, dnf: false, score: o.score, car: o.car || null }));
      if (teamsUsed()) {
        // team game (Robby 2026-12-22): everyone on the team with the higher total wins; level totals share 1st
        if (order.some(o => o.team !== "cops" && o.team !== "robbers")) throw new Error("Put every player on Cops or Robbers.");
        if (!order.some(o => o.team === "cops") || !order.some(o => o.team === "robbers")) throw new Error("Both teams need at least one player.");
        const tot = teamTotals(), win = tot.cops === tot.robbers ? null : tot.cops > tot.robbers ? "cops" : "robbers";
        const winners = s.filter(o => o.team === win).length;
        rows = s.slice().sort((a, b) => (b.team === win) - (a.team === win) || b.score - a.score)
          .map(o => ({ player_id: o.id, place: !win || o.team === win ? 1 : winners + 1, dnf: false, score: o.score, car: o.car || null, team: o.team }));
      }
    } else {
      // finishers first, DNFs after them
      rows = order.filter(o => !o.dnf).concat(order.filter(o => o.dnf)).map((o, i) => ({ player_id: o.id, place: i + 1, dnf: o.dnf, car: o.car || null }));
    }
    // the race name is typed; the list only suggests (Robby 2026-12-22)
    const raceName = $("r-race-w").hidden ? null : $("r-race").value.trim().slice(0, 60) || null;
    const typed = $("r-city").value === "Other" ? $("r-city-other").value.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    const fields = { game: repGame, city: typed || $("r-city").value, mode: $("r-mode").value, race_name: raceName, played_at: new Date($("r-when").value).toISOString(), note: $("r-note").value.trim() || null };
    // a screenshot of the result (Robby 2026-12-22): sent to Supabase Storage, its link kept on the race
    if (shotBlob) fields.shot = await store.uploadShot(shotBlob);
    else if (old && old.shot && shotDrop) fields.shot = null;
    if (old) {
      await store.update("races", { id: old.id }, fields);
      await store.remove("race_results", { race_id: old.id });
      await store.insert("race_results", rows.map(r => ({ race_id: old.id, ...r })));
      const now = rows.map(r => `${r.dnf ? "DNF" : r.place + "."} ${nameOf(r.player_id)}${r.score != null ? " " + r.score : ""}`).join(", ");
      await logChange(`changed the ${raceWhere(old)}: ${raceText(old)} → ${now}`);
      return;
    }
    const [race] = await store.insert("races", [{
      tournament_id: t ? t.id : null, season_id: t ? t.season_id : (L.seasons[0] ? L.seasons[0].season.id : null),
      match_key: opt.key || null, round: opt.round ? +opt.round : null, heat: opt.heat ? +opt.heat : null,
      ...fields, entered_by: store.user.id,
    }]);
    await store.insert("race_results", rows.map(r => ({ race_id: race.id, ...r })));
  });
  // the race list follows the city and mode; scores show for Cops & Robbers, Summit Rumble and score tournaments
  const sync = () => {
    const mode = $("r-mode").value, city = $("r-city").value;
    $("r-city-other-w").hidden = city !== "Other";
    byScore = st.scoring === "scores" || scoredMode(mode);
    $("r-teams-w").hidden = mode !== "Cops & Robbers" || !!opt.key;
    $("r-how").textContent = byScore ? "Type each driver's score; the highest wins." : "Put the drivers in finishing order.";
    const track = gc().place === "Track";   // MTM: the track is the race
    const groups = !track && RACE_MODES.includes(mode) ? gameRaceGroups(repGame, city, mode) : [];
    const seen = new Set();
    $("r-races").innerHTML = groups.map(([g, names]) => names.filter(n => !seen.has(n) && seen.add(n)).map(n => `<option value="${esc(n)}"${g ? ` label="${esc(g)}"` : ""}></option>`).join("")).join("");
    $("r-race-w").hidden = track || !RACE_MODES.includes(mode);
    drawOrder(fixed);
  };
  if ($("r-find")) $("r-find").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addTyped(); } });
  $("r-city").addEventListener("change", sync);
  if ($("r-game")) $("r-game").addEventListener("change", () => { // a new game: its own cities / tracks and modes
    repGame = $("r-game").value; pickI = null; pickModel = null;
    const g = gc();
    $("r-place").textContent = g.place;
    $("r-city").innerHTML = cityList().map(c => `<option>${esc(c)}</option>`).join("");
    $("r-city-other").placeholder = `Type the ${g.place.toLowerCase()} name`;
    $("r-mode").innerHTML = g.modes.map(c => `<option>${esc(c)}</option>`).join("");
    for (const o of order) if (o.car && !isCustomCar(o.car) && carGame(o.car) !== repGame) o.car = "";
    sync();
  });
  $("r-mode").addEventListener("change", sync);
  $("r-teams").addEventListener("change", () => { teamsOn = $("r-teams").checked; drawOrder(fixed); });
  $("r-shot").addEventListener("change", async e => {
    const f = e.target.files && e.target.files[0];
    shotBlob = null;
    if (!f) { $("r-shotprev").innerHTML = ""; return; }
    try {
      shotBlob = await shrinkShot(f);
      $("r-shotprev").innerHTML = `<img src="${URL.createObjectURL(shotBlob)}" alt="Screenshot to send"><span class="mini">${Math.round(shotBlob.size / 1024)} KB · sent when you save</span>`;
    } catch (err) { e.target.value = ""; $("r-shotprev").innerHTML = `<span class="mini warn">That picture couldn't be opened.</span>`; }
  });
  $("r-shotprev").addEventListener("change", e => { if (e.target.id === "r-shotdrop") shotDrop = e.target.checked; });
  if (old) {
    // fill in what was saved
    if (old.city && cityList().includes(old.city)) $("r-city").value = old.city;
    if (old.mode && gc().modes.includes(old.mode)) $("r-mode").value = old.mode;
    sync();
    if (old.race_name) $("r-race").value = old.race_name;
    $("r-when").value = new Date(old.at - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    $("r-note").value = old.note || "";
    return;
  }
  sync();
}
// team Cops & Robbers (Robby 2026-12-22): each player's team, the totals, who wins
let teamsOn = false, shotBlob = null, shotDrop = false;
const teamsUsed = () => teamsOn && byScore && $("r-teams-w") && !$("r-teams-w").hidden;
const teamTotals = () => order.reduce((t, o) => { if (o.team === "cops" || o.team === "robbers") t[o.team] += Math.round(+o.score) || 0; return t; }, { cops: 0, robbers: 0 });
function drawTeamSum() {
  const el = $("r-teamsum");
  if (!el) return;
  if (!teamsUsed()) { el.innerHTML = ""; return; }
  const t = teamTotals();
  el.innerHTML = `<span class="teamchip cops">Cops ${t.cops.toLocaleString()}</span> <span class="teamchip robbers">Robbers ${t.robbers.toLocaleString()}</span> ` +
    `<span class="mini">${t.cops === t.robbers ? "Level: both teams share 1st." : (t.cops > t.robbers ? "Cops" : "Robbers") + " win: everyone on the team gets the win."} Tap a player's team to switch it.</span>`;
}
const SHOT_RE = /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/race-shots\/[\w\/.-]+$/;
const goodShot = u => !!u && (SHOT_RE.test(u) || (!LIVE && /^blob:/.test(u)));
// a screenshot made smaller before it's sent: at most 1600 px across, JPEG
function shrinkShot(file) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob(b => b ? ok(b) : bad(new Error("no picture")), "image/jpeg", 0.85);
    };
    img.onerror = () => bad(new Error("not a picture"));
    img.src = URL.createObjectURL(file);
  });
}
// a driver's name in the report, with a pencil to fix it when it's the wrong driver (Panoz 2026-12-30)
let renameI = null;
function nmCell(o, i, fixed) {
  const shown = o.newName ? o.newName + " (new)" : nameOf(o.id);
  if (renameI === i) return `<span class="nm rn"><input class="r-rename" id="r-rename" list="r-allnames" maxlength="32" autocomplete="off" value="${esc(o.newName || nameOf(o.id))}" aria-label="The right driver's name">` +
    `<button type="button" class="btn small" data-act="r-renameok" data-i="${i}">OK</button><button type="button" class="x" data-act="r-renamecancel" aria-label="Cancel">×</button></span>`;
  return `<span class="nm">${esc(shown)}${`<button type="button" class="x rn-btn" data-act="r-rename" data-i="${i}" title="Wrong driver? Change the name" aria-label="Change ${esc(shown)}">✎</button>`}</span>`; // also in bracket and imported races, where the line-up is otherwise fixed
}
function renameRow(i) {
  const box = $("r-rename"), o = order[i];
  const name = box ? box.value.replace(/\s+/g, " ").trim().slice(0, 32) : "";
  if (!o || !name) return;
  const known = drivers().find(x => nameMatch(x, name));
  if (known) {
    if (order.some((x, j) => j !== i && x.id === known.id)) { alert(`${known.name} is already in this race.`); return; }
    o.id = known.id; delete o.newName;
  } else {
    if (order.some((x, j) => j !== i && x.newName && sameName(x.newName) === sameName(name))) { alert(`${name} is already in this race.`); return; }
    o.id = null; o.newName = name;
  }
  renameI = null;
  drawOrder($("r-order").dataset.fixed);
}
function drawOrder(fixed) {
  const ol = $("r-order");
  if (!ol) return;
  if (!$("r-allnames")) ol.insertAdjacentHTML("afterend", `<datalist id="r-allnames"></datalist>`);
  $("r-allnames").innerHTML = drivers().slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.name)}"></option>`).join("");
  ol.innerHTML = order.map((o, i) => byScore
    ? `<li><span class="seed">${i + 1}</span><button type="button" class="carbtn" data-act="r-car" data-i="${i}" title="Pick ${esc(o.newName || nameOf(o.id))}'s car">${o.car ? carImg(o.car, "ocar") : "+ car"}</button>${nmCell(o, i, fixed)}
      ${teamsUsed() ? `<button type="button" class="teamchip ${o.team || "none"}" data-act="r-team" data-i="${i}" title="Tap to switch team">${o.team === "cops" ? "Cops" : o.team === "robbers" ? "Robbers" : "Pick team"}</button>` : ""}
      <label class="mini">Score <input class="r-score" type="number" inputmode="numeric" data-i="${i}" value="${esc(o.score)}" aria-label="${esc(o.newName ? o.newName + " (new)" : nameOf(o.id))}'s score"></label>
      ${fixed ? "" : `<button type="button" class="x" data-act="r-remove" data-i="${i}" aria-label="Remove">×</button>`}</li>`
    : `<li><span class="seed">${i + 1}</span><button type="button" class="carbtn" data-act="r-car" data-i="${i}" title="Pick ${esc(o.newName || nameOf(o.id))}'s car">${o.car ? carImg(o.car, "ocar") : "+ car"}</button>${nmCell(o, i, fixed)}
    <button type="button" class="x" data-act="r-up" data-i="${i}" aria-label="Move up"${i ? "" : " disabled"}>▲</button>
    <button type="button" class="x" data-act="r-down" data-i="${i}" aria-label="Move down"${i < order.length - 1 ? "" : " disabled"}>▼</button>
    <label class="mini"><input type="checkbox" data-act="r-dnf" data-i="${i}"${o.dnf ? " checked" : ""}> DNF</label>
    ${fixed ? "" : `<button type="button" class="x" data-act="r-remove" data-i="${i}" aria-label="Remove">×</button>`}</li>`).join("");
  ol.dataset.fixed = fixed ? "1" : "";
  drawTeamSum();
  const names = $("r-names");
  if (names) names.innerHTML = drivers().filter(p => !order.some(o => o.id === p.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.name)}"></option>`).join("");
  drawCarPick();
}
// the car picker under the order: a driver's car, then its paint (the HUD's pictures)
let pickI = null, pickModel = null;
function drawCarPick() {
  setTimeout(() => {
    const sn = $("r-stocknum");
    if (sn && !sn.dataset.bound) { sn.dataset.bound = "1"; sn.focus(); }
    const c = $("r-customcar");
    if (c && !c.dataset.bound) { c.dataset.bound = "1"; c.focus(); c.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); document.querySelector('[data-act="r-customsave"]').click(); } }); }
  });
  const el = $("r-carpick");
  if (!el) return;
  const o = pickI != null && order[pickI];
  if (!o) { el.hidden = true; el.innerHTML = ""; return; }
  if (!hasPicker(repGame)) { // no pictures yet for the other games: their cars by name, or type one
    const cars = gameCfg(repGame).cars || [];
    el.hidden = false;
    el.innerHTML = `<div class="cp-head"><b>${esc(o.newName || nameOf(o.id))}'s ${repGame.startsWith("mtm") ? "truck" : "car"}</b><button type="button" class="x" data-act="r-carclose" aria-label="Close">×</button></div>` +
      (cars.length ? `<div class="namecars">${cars.map(c => `<button type="button" class="btn ghost small${o.car === "custom:" + c ? " on" : ""}" data-act="r-carname" data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : "") +
      `<div class="row cp-custom"><input id="r-customcar" maxlength="32" placeholder="${repGame.startsWith("mtm") ? "The truck's name, e.g. Bigfoot" : "The car's name"}" aria-label="Car name" value="${esc(isCustomCar(o.car) && !cars.includes(carName(o.car)) ? carName(o.car) : "")}"><button type="button" class="btn small" data-act="r-customsave">Use this ${repGame.startsWith("mtm") ? "truck" : "car"}</button></div>` +
      (o.car ? `<button type="button" class="btn ghost small" data-act="r-carclear">No car</button>` : "");
    return;
  }
  const model = pickModel || (isCustomCar(o.car) ? "custom" : String(o.car || "").replace(/_\d+$/, ""));
  const paints = (carListFor(repGame).find(c => c[0] === model) || [0, 0])[1];
  el.hidden = false;
  const thing = repGame.startsWith("mtm") ? "truck" : "car";
  el.innerHTML = `<div class="cp-head"><b>${esc(o.newName || nameOf(o.id))}'s ${thing}</b><button type="button" class="x" data-act="r-carclose" aria-label="Close">×</button></div>` +
    `<div class="cp-grid">${carListFor(repGame).map(([m]) => `<button type="button" class="cp${m === model ? " on" : ""}" data-act="r-carmodel" data-m="${m}"><img src="img/cars/${m}_0.png" alt=""><span>${esc(carName(m))}</span></button>`).join("")}` +
    `<button type="button" class="cp custom${model === "custom" ? " on" : ""}" data-act="r-carmodel" data-m="custom"><b>+</b><span>Custom ${thing}</span></button></div>` +
    (model === "custom" ? `<div class="row cp-custom"><input id="r-customcar" maxlength="32" placeholder="The car's name, e.g. Havoc #39" aria-label="Custom car name" value="${esc(isCustomCar(o.car) ? carName(o.car) : "")}"><button type="button" class="btn small" data-act="r-customsave">Use this car</button></div>` : "") +
    (model === "vphavoc" ? `<div class="row cp-custom"><input id="r-stocknum" inputmode="numeric" maxlength="5" placeholder="Car number, e.g. 39" aria-label="Stock car number" value="${esc(o.car && /^vphavoc_\d+$/.test(o.car) ? STOCK_NUMS[+o.car.slice(8)] : "")}"></div><div class="cp-paints" id="r-stockhits">${stockPaints(o.car && /^vphavoc_\d+$/.test(o.car) ? STOCK_NUMS[+o.car.slice(8)] : "", o.car)}</div>` : "") +
    (model && model !== "custom" && model !== "vphavoc" && paints > 1 ? `<div class="mini">Paint</div><div class="cp-paints">${Array.from({ length: paints }, (_, k) => `<button type="button" class="cp pt${o.car === model + "_" + k ? " on" : ""}" data-act="r-carpaint" data-c="${model}_${k}" aria-label="${esc(paintLabel(model, k))}" title="${esc(paintLabel(model, k))}"><img src="img/cars/${model}_${k}.png" alt=""></button>`).join("")}</div>` : "") +
    (o.car ? `<button type="button" class="btn ghost small" data-act="r-carclear">No car</button>` : "");
}
// a typed name: a driver on the League (name or other name), or a new one made when the race is saved
function addTyped() {
  const box = $("r-find");
  const name = box ? box.value.replace(/\s+/g, " ").trim().slice(0, 32) : "";
  if (!name) return;
  const known = drivers().find(x => nameMatch(x, name));
  if (known) { if (!order.some(o => o.id === known.id)) order.push({ id: known.id, dnf: false, score: "", car: "" }); }
  else if (!order.some(o => o.newName && sameName(o.newName) === sameName(name))) order.push({ id: null, newName: name, dnf: false, score: "", car: "" });
  box.value = "";
  drawOrder(false);
  box.focus();
}

function tournamentDialog() {
  const seasons = D.seasons.slice().sort((a, b) => String(b.starts_on).localeCompare(String(a.starts_on)));
  const opt = (list, v) => list.map(([k, n]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(n)}</option>`).join("");
  openDialog("New tournament", `<div class="fgrid">
    <label>Name <input id="t-name" required maxlength="60" placeholder="Friday Night Madness"></label>
    <label>Format <select id="t-format">${opt(Object.entries(CORE.FORMATS).filter(([k]) => k !== "imported"), "double_elim")}</select></label>
    <label>Season <select id="t-season"><option value="">none</option>${opt(seasons.map(s => [s.id, s.name]), seasons[0] && seasons[0].id)}</select></label>
    <label>Starts <input type="datetime-local" id="t-start"></label>
    <label>${esc(gameCfg(curGame).place || "City")} <select id="t-city"><option value="">any</option>${opt(gameCfg(curGame).cities.map(c => [c, c]))}</select></label>
    <label>Mode <select id="t-mode"><option value="">any</option>${opt(gameCfg(curGame).modes.map(c => [c, c]))}</select></label>
    <label>Results by <select id="t-scoring">${opt([["order", "Finishing order"], ["scores", "Scores"]], "order")}</select></label>
    <label data-f="single_elim double_elim round_robin swiss">Best of <select id="t-bo">${opt([["1", "1 race"], ["3", "3 races"], ["5", "5 races"]], "1")}</select></label>
    <label data-f="double_elim"><span><input type="checkbox" id="t-reset" checked> Grand final reset</span></label>
    <label data-f="heats">Drivers per heat <input type="number" id="t-heat" min="2" max="16" value="8"></label>
    <label data-f="heats">Go through per heat <input type="number" id="t-adv" min="1" max="15" value="4"></label>
    <label data-f="heats">Races in the final <input type="number" id="t-fin" min="1" max="10" value="1"></label>
    <label data-f="points">Races <input type="number" id="t-races" min="0" max="50" value="5"></label>
    <label data-f="swiss">Rounds <input type="number" id="t-rounds" min="1" max="12" placeholder="auto"></label>
  </div><label class="block">Rules shown to drivers (optional) <textarea id="t-rules" rows="2" maxlength="500" placeholder="Stock cars only, no shortcuts through the park…"></textarea></label>
  <p class="mini" id="t-help"></p>`, "Create", async () => {
    const f = $("t-format").value;
    const s = {};
    if ($("t-city").value) s.city = $("t-city").value;
    if ($("t-mode").value) s.mode = $("t-mode").value;
    if ($("t-rules").value.trim()) s.rules = $("t-rules").value.trim();
    if ($("t-scoring").value === "scores") s.scoring = "scores";
    if (["single_elim", "double_elim", "round_robin", "swiss"].includes(f)) s.bestOf = +$("t-bo").value;
    if (f === "double_elim") s.gfReset = $("t-reset").checked;
    if (f === "heats") { s.heatSize = +$("t-heat").value; s.advance = +$("t-adv").value; s.finalRaces = +$("t-fin").value; if (s.advance >= s.heatSize) throw new Error("Fewer drivers must go through than are in a heat."); }
    if (f === "points") s.races = +$("t-races").value;
    if (f === "swiss" && $("t-rounds").value) s.rounds = +$("t-rounds").value;
    const name = $("t-name").value.trim();
    if (!name) throw new Error("Give it a name.");
    const [t] = await store.insert("tournaments", [{ name, format: f, season_id: $("t-season").value || null, starts_at: $("t-start").value ? new Date($("t-start").value).toISOString() : null, status: "signup", settings: { ...s, game: curGame } }]);
    openT = t.id;
  });
  const help = {
    points: "Every driver races every race; points per place from crew.js. Set Races to 0 to keep going until you mark it finished.",
    heats: "Big fields: drivers are split into heats by rating, the top finishers of each heat go through, until one final heat is left.",
    single_elim: "One-on-one bracket, lose once and you're out. Byes fill an uneven field.",
    double_elim: "One-on-one bracket with a losers' bracket: you're out after two losses. Like Challonge's double elimination.",
    round_robin: "Everyone races everyone one-on-one; most wins takes it.",
    swiss: "One-on-one rounds where drivers with the same record meet; nobody is knocked out. Good for big groups in a fixed number of rounds.",
  };
  const sync = () => {
    const f = $("t-format").value;
    for (const el of form.querySelectorAll("[data-f]")) el.hidden = !el.dataset.f.split(" ").includes(f);
    $("t-help").textContent = help[f];
  };
  $("t-format").addEventListener("change", sync);
  // Cops & Robbers tournaments are reported by score (it can still be switched back)
  $("t-mode").addEventListener("change", () => { $("t-scoring").value = scoredMode($("t-mode").value) ? "scores" : "order"; });
  sync();
}

// ---------------------------------------------------------------- actions

// save a seed order before Start (ids best first), or null to go back to seeding by rating
async function writeSeeds(tid, ids) {
  const es = D.entries.filter(e => e.tournament_id === tid);
  for (const e of es) {
    const seed = ids ? ids.indexOf(e.player_id) + 1 || null : null;
    if (e.seed !== seed) await store.update("entries", { tournament_id: tid, player_id: e.player_id }, { seed });
  }
}

async function act(fn) {
  try { await fn(); await refresh(); }
  catch (e) { setStatus("That didn't work: " + e.message, true); }
}

document.addEventListener("click", e => {
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const a = b.dataset.act, id = b.dataset.id, tid = b.dataset.t;
  if (a === "r-dnf") { order[+b.dataset.i].dnf = b.checked; return; }
  switch (a) {
    case "signin": store.signIn(); break;
    case "signout": act(() => store.signOut()); break;
    case "rival": rivalB = id; rivalGame = "all"; renderProfile(); $("profile").scrollIntoView(); break;
    case "rival-back": rivalB = null; renderProfile(); $("profile").scrollIntoView(); break;
    case "rival-game": rivalGame = b.dataset.g; renderProfile(); break;
    case "profile": if (allMode) { setAllMode(false); renderLadder(); } openP = id; rivalB = null; renderProfile(); history.replaceState(null, "", "#p=" + id); $("profile").scrollIntoView(); break;
    case "game-key": case "game-key-new": showGameKey(a === "game-key-new"); break;
    case "race-open": openRace = openRace === id ? null : id; renderRaces(); break;
    case "game-key-copy": copyGameKey(); break;
    case "close-p": openP = null; rivalB = null; renderProfile(); history.replaceState(null, "", location.pathname); break;
    case "open-t":
      openT = openT === id ? null : id; renderTourList();
      history.replaceState(null, "", openT ? "#t=" + openT : location.pathname);
      if (openT) $("tview").scrollIntoView({ block: "nearest" });
      break;
    case "season": seasonPick = id; renderSeasons(); break;
    case "old-t": showOldT = true; renderTourList(); break;
    case "follow": follow = follow === id ? null : id; renderTour(); break;
    case "unfollow": follow = null; renderTour(); break;
    case "h2h-all": h2hAll = !h2hAll; renderProfile(); break;
    case "seed-move": {
      const s = L.tours.get(tid).seeds.slice(), i = s.indexOf(id), j = i + +b.dataset.d;
      if (j < 0 || j >= s.length) break;
      [s[i], s[j]] = [s[j], s[i]];
      act(() => writeSeeds(tid, s)); break;
    }
    case "seed-rating": act(() => writeSeeds(tid, null)); break;
    case "seed-shuffle": {
      const s = L.tours.get(tid).seeds.slice();
      for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
      act(() => writeSeeds(tid, s)); break;
    }
    case "seed-pick": {
      if (!seedPick.sel || seedPick.sel === id) { seedPick.sel = seedPick.sel === id ? null : id; renderTour(); break; }
      const s = L.tours.get(tid).seeds.slice(), i = s.indexOf(seedPick.sel), j = s.indexOf(id);
      seedPick.sel = null;
      [s[i], s[j]] = [s[j], s[i]];
      act(() => writeSeeds(tid, s)); break;
    }
    case "bk-round": roundPick[tid] = +b.dataset.i; renderTour(); break;
    // organisers take a driver straight away; everyone else asks and waits for an organiser
    case "claim": act(() => store.update("players", { id: $("claim-pick").value }, isOrg ? { user_id: store.user.id, avatar_url: store.user.avatar || null } : { claim_by: store.user.id })); break;
    case "claim-cancel": act(() => store.update("players", { id }, { claim_by: null })); break;
    case "claim-ok": act(() => store.update("players", { id }, { user_id: b.dataset.u, claim_by: null, ...(b.dataset.av ? { avatar_url: b.dataset.av } : {}) })); break;
    case "claim-no": act(() => store.update("players", { id }, { claim_by: null })); break;
    case "create-me": act(() => {
      const name = $("new-name").value.trim();
      if (!name) throw new Error("Pick a name.");
      return store.insert("players", [{ name, user_id: store.user.id, avatar_url: store.user.avatar || null }]);
    }); break;
    case "signup": act(() => store.insert("entries", [{ tournament_id: tid, player_id: me.id }])); break;
    case "checkin": act(() => store.update("entries", { tournament_id: tid, player_id: me.id }, { checked_in: true })); break;
    case "dropout": act(() => store.remove("entries", { tournament_id: tid, player_id: me.id })); break;
    case "kick": act(() => store.remove("entries", { tournament_id: tid, player_id: id })); break;
    case "add-entry": act(() => store.insert("entries", [{ tournament_id: tid, player_id: $("add-driver").value, checked_in: true }])); break;
    case "status": act(() => store.update("tournaments", { id: tid }, { status: b.dataset.s })); break;
    case "start": act(async () => {
      const t = D.tournaments.find(x => x.id === tid);
      const v = L.tours.get(tid);
      const entries = D.entries.filter(x => x.tournament_id === tid);
      const inn = v.seeds.filter(pid => t.status !== "checkin" || (entries.find(x => x.player_id === pid) || {}).checked_in);
      if (inn.length < 2) throw new Error("It needs at least 2 drivers" + (t.status === "checkin" ? " checked in." : "."));
      if (!confirm(`Start ${t.name} with ${inn.length} drivers? Seeds are locked from here.`)) return;
      for (let i = 0; i < inn.length; i++) await store.update("entries", { tournament_id: tid, player_id: inn[i] }, { seed: i + 1 });
      // anyone sitting out loses a seed the organiser gave them before Start
      for (const e of entries) if (!inn.includes(e.player_id) && e.seed != null) await store.update("entries", { tournament_id: tid, player_id: e.player_id }, { seed: null });
      await store.update("tournaments", { id: tid }, { status: "live" });
    }); break;
    case "del-t": if (confirm("Delete this tournament and all its races? This can't be undone.")) act(async () => {
      const t = D.tournaments.find(x => x.id === tid);
      await store.remove("tournaments", { id: tid }); openT = null;
      if (isOrg) await logChange(`deleted the tournament ${t.name}`);
    }); break;
    case "report": reportDialog({ t: tid, key: b.dataset.key, round: b.dataset.round, heat: b.dataset.heat, players: b.dataset.players ? b.dataset.players.split(",") : null }); break;
    case "upload": uploadDialog(); break;
    case "confirm": act(() => store.insert("race_confirms", [{ race_id: id, user_id: store.user.id }])); break;
    case "del-race": if (confirm("Delete this race?")) act(async () => {
      const r = L.races.find(x => x.id === id);
      await store.remove("races", { id });
      if (isOrg) await logChange(`deleted the ${raceWhere(r)}: ${raceText(r)}`);
    }); break;
    case "edit-race": reportDialog({ edit: id }); break;
    case "org-tab": orgTab = id; renderOrganiser(); break;
    case "how-hide": {
      const hide = !$("how-body").hidden;
      try { localStorage.setItem("madness-league-how", hide ? "hidden" : "open"); } catch (e) { /* fine */ }
      renderHow(); break;
    }
    case "org-more-races": racesShown += 50; renderOrganiser(); break;
    case "org-rename": renameDriverDialog(P(id)); break;
    case "org-merge": mergeDialog(P(id)); break;
    case "org-remove": {
      const p = P(id);
      if (confirm(`Remove ${p.name} from the League? Their name stays in old tournaments and races; everything else about them goes. You can bring them back from Organiser > Drivers.`))
        act(async () => {
          await store.update("players", { id }, { hidden: true, avatar_url: null, src_name: null, user_id: null, claim_by: null });
          await logChange(`removed ${p.name}`);
          if (openP === id) openP = null;
        });
      break;
    }
    case "org-restore": { const p = P(id); act(async () => { await store.update("players", { id }, { hidden: false }); await logChange(`brought back ${p.name}`); }); break; }
    case "org-edit-t": editTournamentDialog(D.tournaments.find(x => x.id === tid)); break;
    case "rl-add": act(async () => {
      const name = $("rl-name").value.trim(), grp = $("rl-grp").value.trim() || null;
      if (!name) throw new Error("Type the race name first.");
      const same = (D.race_list || []).filter(r => r.city === rlPick.city && r.mode === rlPick.mode);
      if (same.some(r => r.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already on the list.`);
      await store.insert("race_list", [{ city: rlPick.city, mode: rlPick.mode, grp, name, sort: same.reduce((m, r) => Math.max(m, r.sort), 0) + 1 }]);
      await logChange(`added the race ${name} (${rlPick.city} ${rlPick.mode})`);
    }); break;
    case "rl-del": {
      const r = D.race_list.find(x => x.id === id);
      if (confirm(`Take ${r.name} off the list? Races already saved keep the name.`))
        act(async () => { await store.remove("race_list", { id }); await logChange(`took ${r.name} off the race list (${r.city} ${r.mode})`); });
      break;
    }
    case "rl-rename": {
      const r = D.race_list.find(x => x.id === id);
      const used = D.races.filter(x => x.city === r.city && x.mode === r.mode && x.race_name === r.name);
      openDialog(`Rename ${r.name}`, `<label class="block">Name <input id="rl-new" maxlength="60" value="${esc(r.name)}"></label>
        <label class="block">Heading (optional) <input id="rl-newgrp" maxlength="30" value="${esc(r.grp || "")}"></label>
        <p class="mini">${used.length ? `${used.length} saved race${used.length === 1 ? "" : "s"} will be renamed too.` : "No saved races use this name yet."}</p>`, "Rename", async () => {
        const name = $("rl-new").value.trim(), grp = $("rl-newgrp").value.trim() || null;
        if (!name) throw new Error("Type a name.");
        await store.update("race_list", { id }, { name, grp });
        for (const x of used) await store.update("races", { id: x.id }, { race_name: name });
        if (name !== r.name) await logChange(`renamed the race ${r.name} to ${name} (${r.city} ${r.mode}, ${used.length} saved race${used.length === 1 ? "" : "s"})`);
      });
      break;
    }
    case "new-tournament": tournamentDialog(); break;
    case "new-season":
      openDialog("New season", `<label class="block">Name <input id="s-name" maxlength="40" value="Season ${D.seasons.length + 1}"></label><label class="block">Starts <input type="date" id="s-start" value="${new Date().toISOString().slice(0, 10)}"></label>`, "Create", async () => {
        const [s] = await store.insert("seasons", [{ name: $("s-name").value.trim() || "Season", starts_on: $("s-start").value }]);
        seasonPick = s.id;
      });
      break;
    case "org-keep": act(() => store.update("players", { id }, { source: null })); break;
    case "org-delete": {
      const p = P(id);
      if (confirm(`Delete ${p.name}? ${p.races ? `Their place in ${p.races} ${p.races === 1 ? "race" : "races"} goes too. ` : ""}This can't be undone.`))
        act(async () => { await store.remove("players", { id }); await logChange(`deleted driver ${p.name}`); });
      break;
    }
    case "org-crew": { // give or take the crew logo: by League name and speedrun.com name
      const p = P(id);
      if (!crewNames) { setStatus("Run crew-members.sql in Supabase first: the crew list isn't in the database yet.", true); break; }
      const mine = crewNames.filter(n => low(n) === low(p.name) || (p.src_name && low(n) === low(p.src_name)));
      act(async () => {
        if (mine.length) { for (const n of mine) await store.remove("crew_members", { name: n }); await logChange(`took ${p.name} out of the crew`); }
        else { await store.insert("crew_members", [{ name: p.name }]); await logChange(`put ${p.name} in the crew`); }
      });
      break;
    }
    case "org-crew-add": {
      const name = ($("org-crew-name").value || "").trim().slice(0, 40);
      if (!crewNames) { setStatus("Run crew-members.sql in Supabase first: the crew list isn't in the database yet.", true); break; }
      if (!name) { setStatus("Type a name first.", true); break; }
      if (crewNames.some(n => low(n) === low(name))) { setStatus(`${name} is already in the crew.`, true); break; }
      act(async () => { await store.insert("crew_members", [{ name }]); await logChange(`put ${name} in the crew`); });
      break;
    }
    case "org-add-driver": act(() => {
      const name = $("org-new-driver").value.trim();
      if (!name) throw new Error("Type a name first.");
      return store.insert("players", [{ name }]);
    }); break;
    case "edit-player": {
      const p = P(id);
      openDialog("Edit driver", `<label class="block">Name <input id="e-name" maxlength="32" value="${esc(p.name)}"></label>
        <label class="block">speedrun.com name (links their speedrun card) <input id="e-src" maxlength="40" value="${esc(p.src_name || "")}"></label>
        <label class="block">Also races as <input id="e-aliases" maxlength="200" value="${esc((p.aliases || []).join(", "))}" placeholder="e.g. TigerHawk[MC], THawk"></label>
        <p class="mini">Other names they use in the game, with a comma between them. Races sent by the game under any of them count for ${esc(p.name)}.</p>`, "Save", () => {
        const aliases = [...new Set($("e-aliases").value.split(",").map(a => a.trim()).filter(Boolean).map(a => a.slice(0, 32)))];
        const taken = aliases.find(a => drivers().some(x => x.id !== id && (low(x.name) === low(a) || (x.aliases || []).some(y => low(y) === low(a)))));
        if (taken) throw new Error(`"${taken}" is already another driver's name.`);
        return store.update("players", { id }, { name: $("e-name").value.trim() || p.name, src_name: $("e-src").value.trim() || null, aliases });
      });
      break;
    }
    case "dlg-cancel": dlg.close(); break;
    case "r-car": pickI = +b.dataset.i; pickModel = null; drawCarPick(); break;
    case "r-carmodel": {
      // a truck has one picture: picking it picks it
      const one = (carListFor(repGame).find(c => c[0] === b.dataset.m) || [0, 0])[1] === 1;
      if (one && order[pickI]) { order[pickI].car = b.dataset.m + "_0"; pickI = null; drawOrder($("r-order").dataset.fixed); break; }
      pickModel = b.dataset.m; drawCarPick(); break;
    }
    case "r-carpaint": if (order[pickI]) order[pickI].car = b.dataset.c; pickI = null; drawOrder($("r-order").dataset.fixed); break;
    case "r-carclear": if (order[pickI]) order[pickI].car = ""; pickI = null; drawOrder($("r-order").dataset.fixed); break;
    case "r-carclose": pickI = null; drawCarPick(); break;
    case "r-carname": if (order[pickI]) { order[pickI].car = "custom:" + b.dataset.c; pickI = null; drawOrder($("r-order").dataset.fixed); } break;
    case "r-customsave": {
      const name = ($("r-customcar").value || "").trim().slice(0, 32);
      if (!name || !order[pickI]) break;
      order[pickI].car = "custom:" + name; pickI = null; drawOrder($("r-order").dataset.fixed);
      break;
    }
    case "mine-only": mineOnly = !mineOnly; feedShown = 15; renderRaces(); break;
    case "feed-more": feedShown += 30; renderRaces(); break;
    case "bk-full": {   // the bracket full screen; phones without full screen get it filling the window
      const box = b.closest(".bk-box"); if (!box) break;
      const on = !(document.fullscreenElement === box || box.classList.contains("bk-max"));
      if (on) {
        if (box.requestFullscreen) box.requestFullscreen().catch(() => box.classList.add("bk-max")); else box.classList.add("bk-max");
      } else {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        box.classList.remove("bk-max");
      }
      b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "✕ Close full screen" : "⛶ Full screen";
      break;
    }
    case "feed-tab": feedTab = id === "prest" ? "prest" : "results"; feedShown = 15; renderRaces(); break;
    case "r-up": { pickI = null; const i = +b.dataset.i; [order[i - 1], order[i]] = [order[i], order[i - 1]]; drawOrder($("r-order").dataset.fixed); break; }
    case "r-down": { pickI = null; const i = +b.dataset.i; [order[i + 1], order[i]] = [order[i], order[i + 1]]; drawOrder($("r-order").dataset.fixed); break; }
    case "r-team": { const o = order[+b.dataset.i]; if (o) { o.team = o.team === "cops" ? "robbers" : "cops"; drawOrder($("r-order").dataset.fixed); } break; }
    case "r-rename": renameI = +b.dataset.i; pickI = null; drawOrder($("r-order").dataset.fixed); { const x = $("r-rename"); if (x) { x.focus(); x.select(); } } break;
    case "r-renameok": renameRow(+b.dataset.i); break;
    case "r-renamecancel": renameI = null; drawOrder($("r-order").dataset.fixed); break;
    case "r-remove": renameI = null; pickI = null; order.splice(+b.dataset.i, 1); drawOrder(false); break;
    case "r-add": if ($("r-add").value) { order.push({ id: $("r-add").value, dnf: false }); drawOrder(false); } break;
    case "r-addnew": addTyped(); break;
    case "demo-reset": if (confirm("Put the demo back to how it started?")) act(() => store.reset()); break;
  }
});
document.addEventListener("input", e => {
  if (e.target.classList && e.target.classList.contains("r-score")) { order[+e.target.dataset.i].score = e.target.value; drawTeamSum(); }
  // Organiser > Races > Search: redraw the list, then put the cursor back in the box
  if (e.target.id === "org-rtext") {
    raceQuery = e.target.value; racesShown = 30; renderOrganiser();
    const box = $("org-rtext"); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    return;
  }
  // typing in Organiser > Drivers > Find only redraws the list, so the box keeps focus
  // typing a stock car number only redraws the matching paints, so the box keeps focus
  if (e.target.id === "r-stocknum") { const o = pickI != null && order[pickI]; $("r-stockhits").innerHTML = stockPaints(e.target.value, o && o.car); }
  if (e.target.id === "org-find") { orgFind = e.target.value; $("org-dlist").innerHTML = orgDriverRows(); }
});
// names in brackets are tappable spans: Enter / Space work like a click
document.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("span[data-act], div[role=button][data-act]")) { e.preventDefault(); e.target.click(); }
  if (e.key === "Enter" && e.target.id === "r-rename") { e.preventDefault(); renameRow(renameI); }
  if (e.key === "Escape" && e.target.id === "r-rename") { e.preventDefault(); e.stopPropagation(); renameI = null; drawOrder($("r-order").dataset.fixed); }
});
document.addEventListener("change", e => {
  if (e.target.id === "h2h-a") { h2hA = e.target.value; if (h2hB === h2hA) h2hB = null; renderH2H(); return; }
  if (e.target.id === "h2h-b") { h2hB = e.target.value; renderH2H(); return; }
  if (e.target.id === "org-rfilter") { raceFilter = e.target.value; racesShown = 30; renderOrganiser(); return; }
  if (e.target.id === "org-rgame") { raceGame = e.target.value; racesShown = 30; renderOrganiser(); return; }
  // Organiser > Tournaments: count a tournament as one, or as casual races (champion, podium, tournament XP, season points)
  if (e.target.classList && e.target.classList.contains("t-counts")) {
    const t = D.tournaments.find(x => x.id === e.target.dataset.t);
    if (!t) return;
    const settings = { ...t.settings };
    if (e.target.value) settings.counts = e.target.value; else delete settings.counts;
    act(() => store.update("tournaments", { id: t.id }, { settings }));
    return;
  }
  if (e.target.id === "rl-city" || e.target.id === "rl-mode") { rlPick.city = $("rl-city").value; rlPick.mode = $("rl-mode").value; renderOrganiser(); return; }
  if (e.target.id === "demo-as" || e.target.id === "demo-org") {
    const who = $("demo-as").value;
    if (who) store.signInAs(who, $("demo-org").checked); else store.signOut();
    refresh();
  }
});
for (const b of document.querySelectorAll("[data-sort]")) b.addEventListener("click", () => { ladderSort = b.dataset.sort; renderLadder(); });
for (const b of document.querySelectorAll("[data-period]")) b.addEventListener("click", () => {
  boardPeriod = b.dataset.period;
  try { localStorage.setItem("madness-league-period", boardPeriod); } catch (e) { /* fine */ }
  renderLadder();
});
// Find a driver (top of the page): a name from the list opens that profile
function findDriver() {
  const box = $("find-driver"), name = low(box.value.trim());
  if (!name || !L) return;
  const p = drivers().find(x => low(x.name) === name || (x.aliases || []).some(y => low(y) === name))
    || drivers().find(x => low(x.name).startsWith(name));
  if (!p) { setStatus(`No driver called "${box.value.trim()}".`, true); return; }
  box.value = "";
  openP = p.id; renderProfile(); history.replaceState(null, "", "#p=" + p.id); $("profile").scrollIntoView();
}
$("find-driver").addEventListener("change", findDriver);
$("find-driver").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); findDriver(); } });
for (const b of document.querySelectorAll("[data-kind]")) b.addEventListener("click", () => {
  ladderKind = b.dataset.kind;
  try { localStorage.setItem("madness-league-kind", ladderKind); } catch (e) { /* fine */ }
  renderLadder();
});
const onGamePick = e => {
  const b = e.target.closest("button[data-game]");
  if (!b) return;
  if (b.dataset.game === "all") { setAllMode(true); renderAll(); window.scrollTo(0, 0); return; }
  const was = allMode; setAllMode(false);
  if (b.dataset.game === curGame) { if (was) renderAll(); return; }
  pickGame(b.dataset.game);
  h2hA = h2hB = null; feedShown = 15; racesShown = 30;
  renderAll();
};
$("game-seg").addEventListener("click", onGamePick);
if ($("game-logos")) $("game-logos").addEventListener("click", onGamePick);
for (const b of document.querySelectorAll("[data-reckind]")) b.addEventListener("click", () => { recKind = b.dataset.reckind; renderRecords(); });
$("new-tournament").addEventListener("click", tournamentDialog);
$("report-casual").addEventListener("click", () => reportDialog({}));

// ---------------------------------------------------------------- start

(async function start() {
  if (CREWCFG.name) $("site-name").textContent = CREWCFG.name;
  if (!CORE) { setStatus("league-core.js didn't load.", true); return; }
  if (new URLSearchParams(location.search).get("game") === "all") setAllMode(true);
  if (CFG.supabaseUrl && !window.supabase) setStatus("Couldn't load the database library; showing the demo.", true);
  if (store.init) await store.init();
  await refresh();
  const m = location.hash.match(/^#([tp])=(.+)$/);
  if (m && m[1] === "t" && D.tournaments.some(t => t.id === m[2])) { openT = m[2]; renderTourList(); $("tview").scrollIntoView(); }
  if (m && m[1] === "p" && L.P.has(m[2])) { openP = m[2]; renderProfile(); $("profile").scrollIntoView(); }
  // league.html#name=<name>: from a Speedruns player card (or an old Drivers page link)
  const nm = location.hash.match(/^#name=(.+)$/);
  if (nm) {
    const want = decodeURIComponent(nm[1]);
    const p = drivers().find(x => nameMatch(x, want) || (x.src_name && sameName(x.src_name) === sameName(want)));
    if (p) { openP = p.id; renderProfile(); history.replaceState(null, "", "#p=" + p.id); $("profile").scrollIntoView(); }
  }
  let timer = null;
  store.onChange(() => { clearTimeout(timer); timer = setTimeout(refresh, 400); });
})();

// once the site's fonts have loaded, redraw an open bracket so its boxes are measured in the real font
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { try { if (openT) renderAll(); } catch (e) { /* not drawn yet */ } });

// a badge's prestige, shown when you hover it (or tap it on a phone) (Panoz 2026-12-30)
(() => {
  const tip = document.createElement("div");
  tip.className = "emb-tip"; tip.hidden = true; document.body.appendChild(tip);
  let timer = null;
  const show = svg => {
    const text = svg.getAttribute("aria-label"); if (!text) return;
    tip.textContent = text; tip.hidden = false;
    tip.style.setProperty("--c", svg.style.getPropertyValue("--c") || "var(--yellow)");
    const r = svg.getBoundingClientRect(), w = tip.offsetWidth;
    tip.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + "px";
    tip.style.top = (r.top + scrollY - tip.offsetHeight - 8) + "px";
  };
  const hide = () => { tip.hidden = true; };
  document.addEventListener("mouseover", e => { const s = e.target.closest && e.target.closest("svg.emb"); if (s) show(s); });
  document.addEventListener("mouseout", e => { if (e.target.closest && e.target.closest("svg.emb")) hide(); });
  document.addEventListener("touchstart", e => { const s = e.target.closest && e.target.closest("svg.emb"); if (s) { show(s); clearTimeout(timer); timer = setTimeout(hide, 2200); } }, { passive: true });
  addEventListener("scroll", hide, { passive: true });
})();

// ladder: a click on a driver's row (not on their name) opens or closes their stat sheet (Panoz 2026-12-30)
document.getElementById("ladder-table").addEventListener("click", e => {
  if (e.target.closest("button, a, select, input")) return;
  const tr = e.target.closest("tr[data-lrow]");
  if (!tr) return;
  ladderOpen = ladderOpen === tr.dataset.lrow ? null : tr.dataset.lrow;
  renderLadder();
});
