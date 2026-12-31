// Speedrun ranks (Panoz 2026-12-30, idea B, badges placed as option A), on the League and Speedruns pages for everyone.
// Speedruns earn their own rank: 60 levels, then a speedrun prestige (15,000 speedrun XP each, 20 of them), from every
// verified run on speedrun.com, each scored as it stood on the day it was set (+50 a run, +100 a PB, +250 a top 3 and
// a place bonus from chart B: 500 for a WR, 450 for 2nd, 400 for 3rd, down to 20 for 10th (Panoz 2026-12-31). League prestige doesn't change.
// Option A: the League pages show only League badges, the Speedruns page shows only stopwatches, and the driver card on both shows both.
(() => {
  const API = "https://www.speedrun.com/api/v1";
  const GAMES_SR = [["mm1", "9d33e0dl", "MM1"], ["mm2", "o1yq5vdq", "MM2"], ["mm3", "46we776r", "MM3"], ["mtm1", "m1zjmz36", "MTM1"], ["mtm2", "46wn0l6r", "MTM2"], ["mcm2", "m1mxk9x6", "MCM2"]];
  const CACHE = "madness-sr-xp-v6"; // v6: MCM2 added, and each game kept on its own, so every browser reads the runs again once
  // XP for the place a new PB got on the day it was set (Panoz 2026-12-31, chart B), on top of +50 a run and +100 a PB
  const PLACE_XP = [500, 450, 400, 250, 150, 100, 80, 60, 40, 20];
  let tally = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function get(url) {
    for (let tries = 0; ; tries++) {
      const res = await fetch(url);
      if (res.status === 420 || res.status === 429) { await sleep(4000); continue; } // speedrun.com rate limit
      if (!res.ok) { if (tries < 2) { await sleep(1500); continue; } throw new Error(res.status + " " + url); }
      return res.json();
    }
  }
  const pname = p => p.rel === "user" ? (p.names && p.names.international) || p.name : p.name;

  // every verified run of one game, oldest first, with the subcategory values that split its boards
  async function gameRuns(id, label) {
    const vars = (await get(`${API}/games/${id}/variables?max=200`)).data.filter(v => v["is-subcategory"]).map(v => v.id);
    const out = [];
    for (let off = 0; off < 10000; off += 200) {
      status = `Reading ${label} runs from speedrun.com… ${out.length}`; draw();
      const page = await get(`${API}/runs?game=${id}&status=verified&orderby=date&direction=asc&max=200&offset=${off}&embed=players`);
      for (const r of page.data) {
        const names = (r.players && r.players.data || []).map(pname).filter(Boolean);
        const sub = vars.filter(v => r.values && r.values[v]).map(v => v + "=" + r.values[v]).sort().join("&");
        out.push({ board: `${r.category}|${r.level || ""}|${sub}`, t: r.times.primary_t, at: r.date || (r.submitted || "").slice(0, 10), sub: r.submitted || "", names });
      }
      if (page.data.length < 200) break;
    }
    return out;
  }
  // replay: each run is scored as it stood on the day it was set
  function replay(runs) {
    runs.sort((a, b) => (a.at || "").localeCompare(b.at || "") || a.sub.localeCompare(b.sub));
    const boards = new Map(), tally = {};
    for (const r of runs) {
      const best = boards.get(r.board) || boards.set(r.board, new Map()).get(r.board);
      for (const n of r.names) {
        const k = n.toLowerCase(), o = tally[k] || (tally[k] = { name: n, runs: 0, pbs: 0, top3: 0, wrs: 0, top3b: 0, wrsb: 0, placeXp: 0 });
        o.runs++;
        const prev = best.get(k);
        if (prev != null && r.t >= prev) continue; // not a PB: only the run counts
        let place = 1, beaten = 0; for (const [who, t] of best) if (who !== k) { if (t < r.t) place++; else if (t > r.t) beaten++; }
        best.set(k, r.t);
        o.pbs++;
        if (place === 1) o.wrs++; else if (place <= 3) o.top3++; else o.p4 = (o.p4 || 0) + 1;
        o.placeXp += PLACE_XP[place - 1] || 0; // the place chart (B)
        if (beaten > 0) { if (place === 1) o.wrsb++; else if (place <= 3) o.top3b++; } // a WR / top 3 that beat someone's time
      }
    }
    return tally;
  }

// speedrun prestiges, in order: 20 different colours (only P2 is silver; P20 shifts through every colour), and the extras only ever add up
const SR_P20 = [null, ["Pacer", "#c47a3a", "#ffb27a"], ["Splitter", "#c9d1d6", "#ffffff"], ["Sub-Ten", "#ecd628", "#fff3a0"], ["Route Master", "#2ecc71", "#b6ffd0"], ["Frame Perfect", "#3d8bfd", "#9fd0ff"], ["Record Breaker", "#ff4d5e", "#ffb0b8"], ["Clock Killer", "#b26bff", "#e2c6ff"], ["Shadow Split", "#14d8c4", "#b0fff5"], ["Time Bender", "#ff7a1a", "#ffd84a"], ["Untouchable", "#ff2fd0", "#ffd1f4"], ["Splitsecond", "#94a3ff", "#3d8bfd"], ["Ghost Racer", "#a3e635", "#ecd628"], ["Timeless", "#ff8fa3", "#ffd84a"], ["Warp Driver", "#ffb000", "#ff4d1a"], ["Lightspeed", "#00e5ff", "#ffffff"], ["Overclock", "#e0143c", "#ffb000"], ["Zero Frame", "#7c3aed", "#00e5ff"], ["Chrono King", "#39ff14", "#ecd628"], ["Hypersonic", "#00ffa3", "#3d8bfd"], ["Speed Legend", "#ffd84a", "#ff2fd0"], ["Master", "#ff4d5e", "#ffd84a"]];  // 1-20, then 21 = Master
const SW_T = ["#8f9c93", "#46dc5a", "#3d8bfd", "#ecd628", "#ff8a1a", "#ff4d4d"];
function swP20(pr, lvl, px, label) {
  const c2 = pr ? SR_P20[pr][2] : "#fff", c = pr ? SR_P20[pr][1] : SW_T[Math.min(5, Math.floor((lvl - 1) / 10))];
  const feathers = pr >= 10 ? 3 : pr >= 7 ? 2 : pr >= 4 ? 1 : 0;           // wings: 1 feather at P4, 2 at P7, 3 at P10
  const leaves = pr >= 13 ? 3 : pr >= 10 ? 2 : 0;                            // laurel from P10, fuller from P13
  const F = [[-1.5, -8, 5.6], [-6, -28, 5], [3, 14, 4.6]].slice(0, feathers);
  const wing = side => F.map(([dy, rot, rx]) => { const x = 16 + side * 16.5, y = 17 + dy;
    return `<ellipse cx="${x.toFixed(1)}" cy="${y}" rx="${rx}" ry="1.8" transform="rotate(${side * rot} ${x.toFixed(1)} ${y})" fill="${c}" stroke="#101410" stroke-width=".6"/>`; }).join("");
  const laurel = side => [62, 84, 40].slice(0, leaves).map(d => { const ang = side > 0 ? d : 180 - d, a = (Math.PI / 180) * ang, x = 16 + 15.6 * Math.cos(a), y = 18 + 15.6 * Math.sin(a);
    return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="3.2" ry="1.4" transform="rotate(${(ang + 90 + side * 35).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${c2}" stroke="#101410" stroke-width=".5"/>`; }).join("");
  const rays = pr >= 20 ? [...Array(12)].map((_, i) => { const a = (Math.PI / 6) * i; return `<line x1="${(16 + 20.5 * Math.cos(a)).toFixed(1)}" y1="${(18 + 20.5 * Math.sin(a)).toFixed(1)}" x2="${(16 + 23.5 * Math.cos(a)).toFixed(1)}" y2="${(18 + 23.5 * Math.sin(a)).toFixed(1)}" stroke="${c}" stroke-width="1.4" stroke-linecap="round"/>`; }).join("") : "";
  const face = pr ? `<circle cx="16" cy="18" r="13" fill="${c}" stroke="#101410" stroke-width="1.2"/><circle cx="16" cy="18" r="9.6" fill="#101410" stroke="${c2}" stroke-width="1.6"/>`
    : `<circle cx="16" cy="18" r="13" fill="#11161b" stroke="${c}" stroke-width="2.4"/><circle cx="16" cy="18" r="10" fill="none" stroke="${c}" stroke-width=".7" stroke-dasharray="1 2.14" opacity=".8"/>`;
  return `<svg class="swb" data-pr="${pr}"${label ? ` role="img" aria-label="${label}"` : ""} style="--c:${c};overflow:visible;flex:none" viewBox="0 0 32 32" width="${px}" height="${px}">` +
    `<g class="sw-body"><g class="sw-rays">${rays}</g>` +
    (pr >= 16 ? `<circle class="sw-ring2" cx="16" cy="18" r="19.4" fill="none" stroke="${c}" stroke-width=".9" stroke-dasharray="2.2 1.6"/>` : "") +
    (pr >= 13 ? `<circle cx="16" cy="18" r="17.4" fill="none" stroke="${c2}" stroke-width="1.3"/>` : "") +
    (feathers ? `<g class="sw-wl">${wing(-1)}</g><g class="sw-wr">${wing(1)}</g>` : "") +
    `<circle class="sw-pulse" cx="16" cy="18" r="13" fill="none" stroke="${c}" stroke-width="1.6" opacity="0"/>` + (leaves ? `<g class="sw-laurel">${laurel(-1) + laurel(1)}</g>` : "") +
    `<rect x="12.5" y="0.2" width="7" height="4" rx="1.2" fill="${c}" stroke="#101410" stroke-width=".6"/><rect x="24.2" y="4.4" width="4.2" height="3" rx="1" transform="rotate(45 26.3 5.9)" fill="${c}"/>` + face +
    ((pr === 19 || pr === 20) ? `<path class="sw-star" d="M16 -6.5 l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#fff" stroke="#101410" stroke-width=".5"/>` : "") +
    `<g class="sw-tick"><circle cx="16" cy="9.6" r="1.25" fill="#fff"/></g><text x="16" y="${lvl >= 10 ? 22.3 : 22.7}" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${lvl >= 10 ? 11.5 : 12.5}" fill="#fff">${lvl}</text></g>` + (pr >= 21 ? `<path class="sw-crown" d="M8.5 -1.5 L10.5 -7.5 L13.3 -3.6 L16 -9 L18.7 -3.6 L21.5 -7.5 L23.5 -1.5 Z" fill="#ffd84a" stroke="#101410" stroke-width=".7" stroke-linejoin="round"/><circle cx="16" cy="-9" r="1" fill="#ffd84a"/>` : "") + `</svg>`;
}

  const PAGE = /league\.html/.test(location.pathname) ? "league" : "speedruns";
  const CORE_ = window.LeagueCore, CFG_ = window.LEAGUE || {};
  const esc_ = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ord_ = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  const same = s => String(s || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const LGCACHE = "madness-league-lv"; // the League badges, written by the League page for the Speedruns page's driver card
  const xpOf = o => o.runs * 50 + o.pbs * 100 + (o.placeXp || 0);
  const SRC = Object.assign({}, CFG_, { prestigeXp: 15000, maxPrestige: 20, masterStep: 5000 });
  const srLv = xp => { const lv = CORE_.levelFor(xp, 0, SRC); return { pr: lv.master ? 21 : lv.prestige, lvl: lv.level, master: lv.master, mlv: lv.masterLevel, into: lv.into, need: lv.need, xp }; };
  // worded like the League badges' hover (Panoz 2026-12-31): "Prestige 4 · Route Master · Level 28"
  const srLabel = s => s.master ? `Master ${s.mlv}` : s.pr ? `Prestige ${s.pr} · ${SR_P20[s.pr][0]} · Level ${s.lvl}` : `Level ${s.lvl}`;
  const srColour = s => s.pr ? SR_P20[s.pr][1] : "#ff8a1a";
  const pct = s => s.need ? Math.round((s.into / s.need) * 100) : 100;
  const srBlock = (s, px) => `<div class="sr-rank"><span class="sr-big">${swP20(s.pr, s.lvl, px)}</span><div><b>${srLabel(s)}</b>` +
    `<small>${s.xp.toLocaleString()} speedrun XP · ${s.o.runs} runs · ${s.o.pbs} PBs · ${s.o.top3} top 3s · ${s.o.wrs} WRs</small>` +
    `<span class="sr-bar"><i style="width:${pct(s)}%;background:${srColour(s)}"></i></span></div></div>`;
  // profile option B (Panoz 2026-12-30): two matching tiles, League on the left, Speedruns on the right
  const srShort = s => s.master ? `Master ${s.mlv}` : s.pr ? `P${s.pr} ${SR_P20[s.pr][0]} · Lv ${s.lvl}` : `Level ${s.lvl}`;
  const tiles = (lg, s, name) => `<div class="rk-tiles">` +
    (lg && lg.link ? `<div class="rk-tile"><div><span class="rk-lab">League</span><b>League driver</b><small><a href="league.html#name=${encodeURIComponent(name || "")}">See their League rank →</a></small></div></div>` :
    `<div class="rk-tile">${lg ? `${lg.html}<div><span class="rk-lab">League</span><b>${esc_(lg.label)}</b><small>${lg.xp.toLocaleString()} XP${lg.extra ? ` · ${lg.extra}` : ""}</small>${lg.pct != null ? `<span class="sr-bar"><i style="width:${lg.pct}%;background:${lg.col}"></i></span>` : ""}</div>`
      : `<div><span class="rk-lab">League</span><b>Not in the League yet</b><small>Race in the League to get a League rank</small></div>`}</div>`) +
    `<div class="rk-tile">${s ? `${swP20(s.pr, s.lvl, 44, srLabel(s))}<div><span class="rk-lab">Speedruns</span><b>${srShort(s)}</b><small>${s.xp.toLocaleString()} XP · ${s.o.wrs} WR${s.o.wrs === 1 ? "" : "s"}</small>` +
      `<span class="sr-bar"><i style="width:${pct(s)}%;background:${srColour(s)}"></i></span></div>`
      : `<div><span class="rk-lab">Speedruns</span><b>No speedrun rank yet</b><small>Verified runs on speedrun.com give a speedrun rank</small></div>`}</div></div>`;
  const lgTile = p => { const lv = p.lv; return { html: emblem(lv, 44), xp: lv.xp, claimed: !!p.user_id, pct: lv.need ? Math.round((lv.into / lv.need) * 100) : 100, col: lv.master ? CORE.MASTER.colour : lv.prestige ? lv.rank.colour : "#ecd628",
    label: lv.master ? CORE.MASTER.name : lv.prestige ? `P${lv.prestige} ${lv.rank.name} · Lv ${lv.level}` : `${lv.title} · Level ${lv.level}` }; };
  const SRN = new Map(); // speedrun.com name (lower case) -> speedrun rank
  let others = [];

  function link() {
    SRN.clear();
    for (const o of Object.values(tally)) SRN.set(same(o.name), Object.assign({ o }, srLv(xpOf(o))));
    if (PAGE !== "league") return;
    const used = new Set();
    for (const p of L.P.values()) { used.add(same(p.name)); if (p.src_name) used.add(same(p.src_name)); }
    others = [...SRN.entries()].filter(([k]) => !used.has(k)).map(([, s]) => s).sort((a, b) => b.xp - a.xp);
  }
  const forDriver = p => SRN.get(same(p.src_name || p.name));

  // ---------------------------------------------------------------- claiming a speedrun name (Panoz 2026-12-30: A and B)
  // Sign in with Discord, then ask to be a driver: an organiser approves it in the League's "Claims to approve" list.
  // Someone who already has a League driver just links the speedrun.com name to it (as Edit on their profile does).
  const WANT = "madness-claim-want"; // the name someone pressed "Claim" on, kept across the Discord sign-in
  const findDriver = (players, name) => players.find(p => !p.hidden && p.src_name && same(p.src_name) === same(name)) || players.find(p => !p.hidden && same(p.name) === same(name));
  async function claim(api, name) {
    const mine = api.players.find(p => !p.hidden && p.user_id === api.user.id), t = findDriver(api.players, name);
    if (mine) {
      if (t && t.id === mine.id) return `${name} is already yours.`;
      await api.update(mine.id, { src_name: name });
      return `Done: ${name} on speedrun.com is now linked to your driver ${mine.name}.`;
    }
    if (!t) return `${name} isn't a driver yet. Ask an organiser to add the speedrunners first.`;
    if (t.user_id) return `${t.name} is already claimed. If that's wrong, ask an organiser.`;
    if (t.claim_by === api.user.id) return `You already asked to be ${t.name}. An organiser will approve it.`;
    await api.update(t.id, { claim_by: api.user.id });
    return `Sent: you asked to be ${t.name}. Once an organiser approves it, the driver and the speedrun rank are yours.`;
  }

  // ---------------------------------------------------------------- League page: League badges only, both on the profile
  let status = "", openRunner = null, adding = false;
  const draw = () => { if (PAGE === "league") drawPanel(); else drawSpeedruns(); };
  function saveLeagueBadges() {
    const out = {};
    for (const p of L.P.values()) {
      if (p.hidden || !p.lv) continue;
      const v = Object.assign({ name: p.name }, lgTile(p));
      out[same(p.name)] = v; if (p.src_name) out[same(p.src_name)] = v;
    }
    try { localStorage.setItem(LGCACHE, JSON.stringify(out)); } catch (e) { /* full */ }
  }
  function leagueHooks() {
    const profBase = renderProfile;
    renderProfile = function () {
      profBase.apply(this, arguments);
      const p = openP && L.P.get(openP), head = document.querySelector("#profile .me-head");
      if (!(p && head && p.lv && SRN.size)) return;
      // the tiles show the title and level, so the line under the name keeps only the Speedrun stats link,
      // and the ladder place moves into the League tile (Panoz 2026-12-30)
      const meta = head.querySelector(".meta"), m = meta && meta.textContent.match(/ladder (\d+\w+)/), lg = lgTile(p);
      if (meta) { const a = meta.querySelector(".xlink"); meta.textContent = ""; if (a) meta.append(a); }
      const pe = head.querySelector(".me-pic .emb"); if (pe) pe.remove(); // the League tile shows the badge now
      head.insertAdjacentHTML("afterend", tiles(lg.xp ? Object.assign(lg, { extra: m ? `ladder ${m[1]}` : "" }) : null, forDriver(p))); // no League XP yet: "Not in the League yet"
    };
    const allBase = renderAll;
    renderAll = function () { const r = allBase.apply(this, arguments); try { saveLeagueBadges(); if (tally) { link(); drawPanel(); } } catch (e) { /* not ready */ } return r; };
  }
  // a claim started on the Speedruns page whose Discord sign-in came back here
  async function finishClaimHere() {
    let want = null; try { want = localStorage.getItem(WANT); } catch (e) { /* none */ }
    if (!want || !store.user || store.demo) return;
    try { localStorage.removeItem(WANT); } catch (e) { /* fine */ }
    const msg = await claim({ user: store.user, players: [...L.P.values()], update: (id, patch) => store.update("players", { id }, patch) }, want);
    setStatus(msg); refresh();
  }

  // organisers only: the speedrunners who have no League driver, and the button that adds them
  const ORGOPEN = "madness-sr-org-open";
  function drawPanel() {
    let sec = document.getElementById("sr-panel");
    if (!isOrg || !tally || !others.length) { if (sec) sec.remove(); return; }
    if (!sec) {
      // at the bottom of the page, folded away until you open it (Panoz 2026-12-30)
      sec = document.createElement("section"); sec.id = "sr-panel";
      const foot = document.querySelector("main .foot"); if (foot) foot.before(sec); else document.querySelector("main").append(sec);
      sec.addEventListener("click", e => {
        const c = e.target.closest("[data-runner]"); if (c) { openRunner = openRunner === c.dataset.runner ? null : c.dataset.runner; drawPanel(); return; }
        if (e.target.closest("[data-sr-add]")) addSpeedrunners();
      });
      sec.addEventListener("toggle", e => { if (e.target.tagName === "DETAILS") try { localStorage.setItem(ORGOPEN, e.target.open ? "1" : ""); } catch (x) { /* fine */ } }, true);
    }
    let open = false; try { open = !!localStorage.getItem(ORGOPEN); } catch (e) { /* closed */ }
    const r = openRunner && others.find(x => x.o.name === openRunner);
    sec.innerHTML = `<details class="card sr-orgbox"${open ? " open" : ""}><summary><b>Organiser · Speedrunners not in the League yet</b> <span class="mini">· ${others.length} · only organisers see this</span></summary>` +
      `<div class="sr-org"><p class="sub">${others.length} ${others.length === 1 ? "person" : "people"} with runs on speedrun.com ${others.length === 1 ? "has" : "have"} no League driver. Added, they become unclaimed drivers with their speedrun rank, stay off the ladder until they race, and can claim themselves with Discord. Click one to see their profile.</p>` +
      `<button class="btn" data-sr-add${adding ? " disabled" : ""}>${adding ? "Adding…" : `Add ${others.length} speedrunner${others.length === 1 ? "" : "s"}`}</button></div>` +
      `<div class="sr-chips">${others.map(x => `<button type="button" class="sr-chip${openRunner === x.o.name ? " on" : ""}" data-runner="${esc(x.o.name)}">${swP20(x.pr, x.lvl, 30, esc(srLabel(x)))}<b>${esc(x.o.name)}</b><small>${x.o.runs} run${x.o.runs === 1 ? "" : "s"}</small></button>`).join("")}</div>` +
      (r ? `<div class="card sr-ghost"><div class="me-head"><span class="me-pic"><span class="av" style="background:${colour(r.o.name)}">${esc(r.o.name[0].toUpperCase())}</span></span><div>` +
        `<h3 class="h3">${esc(r.o.name)}</h3><div class="mini"><span class="sr-tag">Speedrun-only</span> · not added yet</div>${tiles(null, r)}</div></div>` +
        `<div class="sr-ghost-btns"><a class="xlink" href="index.html#player=${encodeURIComponent(r.o.name)}">🏁 Speedrun stats →</a></div></div>` : "") + `</details>`;
  }
  async function addSpeedrunners() {
    if (adding || !others.length) return;
    if (!confirm(`Add ${others.length} speedrunners as unclaimed League drivers? They stay off the ladder until they race.`)) return;
    adding = true; drawPanel();
    try { await store.insert("players", others.map(x => ({ name: x.o.name, src_name: x.o.name }))); setStatus(`Added ${others.length} speedrunners.`); openRunner = null; await refresh(); }
    catch (e) { setStatus("Couldn't add them: " + e.message, true); }
    adding = false; drawPanel();
  }

  // ---------------------------------------------------------------- Speedruns page: stopwatches only, both on the driver card
  // the League's sign-in and drivers, read straight from the League's database (no League page needed)
  const SB = { sb: null, user: null, players: [], ready: false, msg: "" };
  async function sbInit() {
    if (!window.supabase || !CFG_.supabaseUrl) return;
    SB.sb = window.supabase.createClient(CFG_.supabaseUrl, CFG_.supabaseKey);
    const { data } = await SB.sb.auth.getSession();
    const setU = s => { const u = s && s.user, m = (u && u.user_metadata) || {}; SB.user = u ? { id: u.id, name: (m.custom_claims && m.custom_claims.global_name) || m.full_name || m.name || "driver", avatar: m.avatar_url || "" } : null; };
    setU(data.session);
    SB.sb.auth.onAuthStateChange((_e, s) => { const was = SB.user && SB.user.id; setU(s); if ((SB.user && SB.user.id) !== was) sbLoad().then(sbAfterSignIn); });
    await sbLoad(); await sbAfterSignIn();
  }
  async function sbLoad() {
    if (!SB.sb) return;
    const { data, error } = await SB.sb.from("players").select("id,name,src_name,user_id,claim_by,hidden");
    if (!error) { SB.players = data || []; SB.ready = true; }
    redraw();
  }
  async function sbAfterSignIn() {
    let want = null; try { want = localStorage.getItem(WANT); } catch (e) { /* none */ }
    if (!want || !SB.user) return;
    try { localStorage.removeItem(WANT); } catch (e) { /* fine */ }
    await doClaim(want);
  }
  const sbApi = () => ({ user: SB.user, players: SB.players, update: async (id, patch) => { const { error } = await SB.sb.from("players").update(patch).eq("id", id); if (error) throw new Error(error.message); } });
  async function doClaim(name) {
    if (!SB.user) return signIn(name);
    try { SB.msg = await claim(sbApi(), name); } catch (e) { SB.msg = "Couldn't send it: " + e.message; }
    await sbLoad();
  }
  function signIn(name) {
    try { if (name) localStorage.setItem(WANT, name); } catch (e) { /* fine */ }
    // back to this page after Discord; if the database only allows the League page, the claim finishes there
    SB.sb.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname + location.search } });
  }
  const myDriver = () => SB.user && SB.players.find(p => !p.hidden && p.user_id === SB.user.id);
  const myAsk = () => SB.user && SB.players.find(p => !p.hidden && !p.user_id && p.claim_by === SB.user.id);
  function redraw() { drawSpeedruns(); const c = document.querySelector("#card .rk-tiles"); if (c) { const p = document.getElementById("pick"); if (p) renderCard(p.value); } }

  // who's signed in, top right, like on the League page
  function drawAccount() {
    if (!SB.sb) return;
    let a = document.getElementById("sr-account");
    if (!a) { const row = document.querySelector(".site-head .head-row"); if (!row) return; a = document.createElement("div"); a.id = "sr-account"; a.className = "account"; row.append(a);
      a.addEventListener("click", e => { const b = e.target.closest("[data-sr]"); if (!b) return; if (b.dataset.sr === "signin") signIn(); if (b.dataset.sr === "signout") SB.sb.auth.signOut(); }); }
    const mine = myDriver();
    a.innerHTML = SB.user ? `${SB.user.avatar ? `<img class="me-av" src="${esc_(SB.user.avatar)}" alt="">` : ""}<span class="mini">${esc_(SB.user.name)}${mine ? ` · <a href="league.html#name=${encodeURIComponent(mine.name)}">${esc_(mine.name)}</a>` : ""}</span>` +
      `<button type="button" class="btn ghost small" data-sr="signout">Sign out</button>` : `<button type="button" class="btn sr-discord small" data-sr="signin">Sign in with Discord</button>`;
  }
  function drawSpeedruns() {
    const sec = document.getElementById("standings"); if (!sec) return;
    drawAccount();
    let n = document.getElementById("sr-note");
    if (!n) {
      n = document.createElement("div"); n.id = "sr-note"; sec.prepend(n);
      n.addEventListener("click", e => {
        const b = e.target.closest("[data-sr]"); if (!b) return;
        if (b.dataset.sr === "signin") signIn();
        if (b.dataset.sr === "claim") { const v = document.getElementById("sr-pick"); if (v) doClaim(v.value); }
        if (b.dataset.sr === "cancel") { const a = myAsk(); if (a) sbApi().update(a.id, { claim_by: null }).then(() => { SB.msg = ""; return sbLoad(); }); }
        if (b.dataset.sr === "signout") SB.sb.auth.signOut();
      });
    }
    let box = "";
    // claiming option A: the same "link your name" box as the League's, until you're linked
    const mine = myDriver(), ask = myAsk(), linked = mine && mine.src_name && SRN.has(same(mine.src_name));
    if (SB.sb && SB.ready && !linked) {
      if (!SB.user) box = `<div class="card sr-link"><h3 class="h3">Link your speedrun.com name</h3><p class="sub">Sign in with Discord and pick your speedrun.com name, so your runs, your speedrun rank and your League driver are one account. An organiser approves it first.</p>` +
        `<div class="row"><button type="button" class="btn sr-discord" data-sr="signin">Sign in with Discord</button></div></div>`;
      else if (ask) box = `<div class="card sr-link"><h3 class="h3">Waiting for an organiser</h3><p class="sub">You asked to be <b>${esc_(ask.name)}</b>. Once an organiser approves it, the driver and the speedrun rank are yours.</p>` +
        `<div class="row"><button type="button" class="btn ghost" data-sr="cancel">Cancel the request</button></div></div>`;
      else {
        const names = mine ? [...SRN.values()].map(s => s.o.name) : SB.players.filter(p => !p.hidden && !p.user_id && !p.claim_by && SRN.has(same(p.src_name || p.name))).map(p => p.src_name || p.name);
        names.sort((x, y) => x.localeCompare(y));
        box = `<div class="card sr-link"><h3 class="h3">Link your speedrun.com name</h3><p class="sub">Signed in as <b>${esc_(SB.user.name)}</b>. ${mine ? `Pick your speedrun.com name to link it to your driver <b>${esc_(mine.name)}</b>.` : "Pick your speedrun.com name. An organiser approves it first."}</p>` +
          (names.length ? `<div class="row"><label>I'm <select id="sr-pick">${names.map(x => `<option>${esc_(x)}</option>`).join("")}</select></label><button type="button" class="btn" data-sr="claim">${mine ? "Link it" : "That's me, ask an organiser"}</button>` +
            `</div>` : `<p class="mini">No speedrun names are free to claim yet. An organiser adds the speedrunners on the League page.</p>`) + `</div>`;
      }
    }
    // a pointer to the explanation, right where people look at the stopwatches (Panoz 2026-12-31)
    const pointer = `<a class="sr-pointer" href="#sr-ranks">⏱ The stopwatch next to each runner is their speedrun rank, from all six games. <b>How speedrun XP works →</b></a>`;
    n.innerHTML = pointer + (tally ? "" : `<p class="sub">${esc_(status || "Reading runs from speedrun.com for the speedrun ranks…")} (a minute the first time)</p>`) +
      (SB.msg ? `<p class="sr-msg">${esc_(SB.msg)}</p>` : "") + box;
    drawHow();
  }
  // speedrun levels & prestige, set out like the League's "Levels & prestige" (Panoz 2026-12-30)
  const ADDS = { 1: "plain stopwatch, name in its colour", 4: "+ wings", 7: "+ bigger wings", 10: "+ laurel, name shines", 13: "+ ring", 16: "+ second ring", 19: "+ star", 20: "+ light rays" };
  function drawHow() {
    if (document.getElementById("sr-ranks")) return;
    const foot = document.querySelector("main .foot"); if (!foot) return;
    const R = CORE_.levelRules(SRC);
    const lv = [1, 11, 21, 31, 41, 51].map(l => `<div class="embrow">${swP20(0, l, 40, `Levels ${l}–${l + 9}`)}<span>Levels ${l}–${l + 9}</span></div>`).join("");
    const pres = [...Array(20).keys()].map(i => i + 1).map(i => `<div class="embrow sr-prow">${swP20(i, i, 40, `Prestige ${i} · ${SR_P20[i][0]}`)}<span><b style="color:${SR_P20[i][1]}">P${i} ${SR_P20[i][0]}</b>${ADDS[i] ? `<small>${ADDS[i]}</small>` : ""}</span></div>`).join("") +
      `<div class="embrow sr-prow">${swP20(21, "M", 40, "Master")}<span><b class="sr-name" data-spr="m" style="--c:#ff4d5e">Master</b><small>+ gold crown, every colour</small></span></div>`;
    foot.insertAdjacentHTML("beforebegin", `<section id="sr-ranks"><div class="sec-head"><h2>Speedrun levels &amp; prestige</h2><p class="sub">How speedrun XP works, and every speedrun stopwatch. The League has its own levels and badges.</p></div><div class="ranks">` +
      `<div class="card sr-guidecard"><h3 class="h3">How speedrun XP works</h3>` +
      `<ol class="sr-steps"><li><b>Where it comes from.</b> Every verified run on speedrun.com in <b>MM1, MM2, MM3, MTM1, MTM2 and MCM2</b> earns speedrun XP. All six games add up to one speedrun rank, and the same stopwatch shows on every game's tab.</li>` +
      `<li><b>Every run: +50.</b> Even a run that's slower than your best still gets the 50.</li>` +
      `<li><b>A new personal best: +100,</b> plus a bonus for the place it got on its board (one race or track, in one category, like Pro or Amateur) on the day you set it:</li></ol>` +
      `<table class="sr-xpt"><thead><tr><th>Place</th><th>Bonus</th><th>A new PB in total</th></tr></thead><tbody>${PLACE_XP.map((x, i) => `<tr><td>${i === 0 ? "1st (WR)" : ord_(i + 1)}</td><td>+${x}</td><td><b>${150 + x}</b></td></tr>`).join("")}<tr><td>11th and below</td><td>+0</td><td><b>150</b></td></tr></tbody></table>` +
      `<ol class="sr-steps" start="4"><li><b>XP never goes down.</b> If someone takes your record or pushes you down a place, you keep what you earned. Take it back and you earn it again.</li>` +
      `<li><b>Updates.</b> A run counts once speedrun.com's moderators verify it. The site reads the runs again at most every 6 hours.</li></ol>` +
      `<h4>Examples</h4><ul class="sr-ex"><li>You're first on an empty board: that's a WR, <b>50 + 100 + 500 = 650 XP</b>.</li>` +
      `<li>A week later someone beats your time: they get <b>650 XP</b> for the new WR. You keep your 650.</li>` +
      `<li>You get a new PB that lands 4th: <b>50 + 100 + 250 = 400 XP</b>.</li>` +
      `<li>You run again but don't beat your own time: <b>50 XP</b>.</li></ul>` +
      `<h4>Why is someone ranked above a runner who holds more records today?</h4><p class="mini">Speedrun XP counts every record and place you've ever set, not only the ones you still hold. Someone who set lots of records over the years, even ones they later lost, can be ahead of someone who holds more right now.</p>` +
      `<p class="mini">Speedrun XP is separate from League XP: League races give League levels and badges, speedrun.com runs give speedrun levels and stopwatches.</p></div>` +
      `<div class="card"><h3 class="h3">Levels</h3><p class="mini">${R.max} levels make one prestige: ${R.perPrestige.toLocaleString()} speedrun XP from level 1 to ${R.max}. Each level costs a bit more than the last. The stopwatch's colour changes every 10 levels.</p><div class="embs">${lv}</div></div>` +
      `<div class="card sr-pcard"><h3 class="h3">Prestige</h3><p class="mini">At level ${R.max} you prestige automatically: back to level 1 with a new stopwatch and your name in its colour. Extra XP carries over. Each prestige adds something to the stopwatch, and after P${R.maxPrestige} at level ${R.max} you become Master. Hover any stopwatch on the site to see its rank.</p><div class="embs">${pres}</div></div>` +
      `</div></section>`);
    const nav = document.querySelector('.site-head nav'); if (nav && !nav.querySelector('[href="#sr-ranks"]')) nav.insertAdjacentHTML("beforeend", `<a href="#sr-ranks">Ranks</a>`);
  }
  const slot = (name, px, keep) => { const s = SRN.get(same(name));
    return s ? `<span class="sw-slot">${swP20(s.pr, s.lvl, px, esc_(srLabel(s)))}</span>` : keep ? `<span class="sw-slot" style="width:${px}px" aria-hidden="true"></span>` : ""; };
  // speedrun names take their speedrun prestige's colour, like League names do (P10 and up shine in both colours, Master cycles)
  function paint(btn, name) {
    const s = SRN.get(same(name || btn.dataset.player)); if (!s || !s.pr) return;
    const [, c, c2] = SR_P20[s.pr];
    btn.classList.add("sr-name"); btn.dataset.spr = s.pr >= 21 ? "m" : s.pr >= 10 ? "hi" : "lo";
    btn.style.setProperty("--c", c); btn.style.setProperty("--c2", c2); btn.style.color = c;
  }
  function decorate() {
    if (!SRN.size) return;
    // standings: every row gets a slot, so names stay lined up
    for (const td of document.querySelectorAll("#standings-table td.who")) { const b = td.querySelector("button[data-player]"), a = td.querySelector(".av");
      if (b && a && !td.querySelector(".sw-slot")) a.insertAdjacentHTML("beforebegin", slot(b.dataset.player, 44, true)); if (b) paint(b); }
    // podium: the stopwatch sits beside the picture, so the name gets the whole width under them (Panoz 2026-12-31)
    for (const pod of document.querySelectorAll("#podium .pod")) { const b = pod.querySelector(".pod-name button[data-player]"), a = pod.querySelector(":scope > .av");
      if (b && a && !pod.querySelector(".pod-top")) { const top = document.createElement("div"); top.className = "pod-top"; a.before(top); top.append(a); top.insertAdjacentHTML("afterbegin", slot(b.dataset.player, 40)); }
      if (b) paint(b); }
    // podium names always fit: a long name gets a smaller size instead of running out of its box (Panoz 2026-12-31)
    requestAnimationFrame(() => { for (const b of document.querySelectorAll("#podium .pod-name button")) {
      b.style.fontSize = ""; let fs = parseFloat(getComputedStyle(b).fontSize), pod = b.closest(".pod"); if (!pod) continue;
      while (fs > 12 && (b.scrollWidth > b.clientWidth + 1 || b.closest(".pod-name").scrollWidth > pod.clientWidth - 28)) { fs -= 1; b.style.fontSize = fs + "px"; } } });
    for (const pd of document.querySelectorAll("#latest-hero .pd")) { const b = pd.querySelector("button[data-player]"), a = pd.querySelector(".av");
      if (b && a && !pd.querySelector(".sw-slot")) a.insertAdjacentHTML("beforebegin", slot(b.dataset.player.split(" & ")[0], 40)); if (b) paint(b, b.dataset.player.split(" & ")[0]); }
    const pick = document.getElementById("pick"), head = document.querySelector("#card .card-head");
    if (pick && head && !document.querySelector("#card .rk-tiles")) {
      const name = pick.value, s = SRN.get(same(name));
      let lg = null; try { lg = (JSON.parse(localStorage.getItem(LGCACHE) || "{}"))[same(name)]; } catch (e) { /* none */ }
      const d = SB.ready ? findDriver(SB.players, name) : null;
      // a League driver whose badge this browser hasn't loaded yet: point to their League profile
      if (!lg && d) lg = { link: true };
      // claiming option B: the button on the runner's own card, for drivers nobody has claimed
      let claimRow = "";
      if (d && !d.user_id && !(myDriver() && myDriver().id === d.id)) {
        claimRow = SB.user && d.claim_by === SB.user.id
          ? `<div class="claimrow wait"><span class="sr-tag">Waiting</span><div><b>You asked to be this runner</b><small>An organiser will approve it soon.</small></div></div>`
          : `<div class="claimrow"><span class="sr-tag">Not claimed yet</span><div><b>Is this you?</b><small>${SB.user ? "Ask to claim this name. An organiser approves it." : "Sign in with Discord and ask to claim this name. An organiser approves it."}</small></div>` +
            `<button type="button" class="btn sr-discord" data-sr-claim="${esc_(name)}">${SB.user ? "Claim this name" : "Claim with Discord"}</button></div>`;
      }
      head.insertAdjacentHTML("afterend", claimRow + tiles(lg, s, name) + (s ? xpFrom(s) : ""));
      const h3 = head.querySelector("h3"); if (h3 && s && s.pr) { h3.dataset.player = name; paint(h3); }
    }
  }
  // where a runner's speedrun XP comes from: one bar split by game, then a row per game (Panoz 2026-12-31, A + B)
  const GCOL = { mm1: "#ffd21a", mm2: "#3b6bff", mm3: "#b26bff", mtm1: "#ff4040", mtm2: "#3ddc6a", mcm2: "#ff7a1a" };
  function xpFrom(s) {
    const g = s.o.g; if (!g) return "";
    const rows = GAMES_SR.map(([k, , label]) => Object.assign({ k, label }, g[k] || {})).filter(r => r.xp);
    const tot = rows.reduce((a, r) => a + r.xp, 0) || 1, sum = f => rows.reduce((a, r) => a + (r[f] || 0), 0);
    const pc = x => Math.round((100 * x) / tot) + "%";
    return `<div class="xpf"><h4>Where the speedrun XP comes from</h4>` +
      `<div class="xpf-bar">${rows.map(r => `<i title="${r.label} · ${r.xp.toLocaleString()} XP · ${pc(r.xp)}" style="width:${((100 * r.xp) / tot).toFixed(2)}%;background:${GCOL[r.k]}"></i>`).join("")}</div>` +
      `<table class="xpf-t"><thead><tr><th>Game</th><th>Runs</th><th>New PBs</th><th>WRs</th><th>2nd–3rd</th><th>4th+</th><th>XP</th><th>Share</th></tr></thead><tbody>` +
      rows.map(r => `<tr><td><span class="xpf-dot" style="background:${GCOL[r.k]}"></span><img src="img/games/${r.k}.png" alt="${r.label}" title="${r.label}"></td><td>${r.runs}</td><td>${r.pbs}</td><td>${r.wrs}</td><td>${r.top3}</td><td>${r.p4}</td><td><b>${r.xp.toLocaleString()}</b></td><td class="dim">${pc(r.xp)}</td></tr>`).join("") +
      `</tbody><tfoot><tr><td>Total</td><td>${sum("runs")}</td><td>${sum("pbs")}</td><td>${sum("wrs")}</td><td>${sum("top3")}</td><td>${sum("p4")}</td><td>${tot.toLocaleString()}</td><td></td></tr></tfoot></table></div>`;
  }
  // the All games table gets stopwatches and coloured names too
  window.srDecorateAll = () => { if (!SRN.size) return;
    for (const td of document.querySelectorAll("#all-table td.who")) { const b = td.querySelector("button[data-allp]"), a = td.querySelector(".av");
      if (b && a && !td.querySelector(".sw-slot")) a.insertAdjacentHTML("beforebegin", slot(b.dataset.allp, 44, true)); if (b) paint(b, b.dataset.allp); } };
  function speedrunHooks() {
    for (const f of ["renderStandings", "renderBanner", "renderCard"]) {
      const base = window[f]; if (typeof base !== "function") continue;
      window[f] = function () { const r = base.apply(this, arguments); decorate(); return r; };
    }
    document.addEventListener("click", e => { const b = e.target.closest("[data-sr-claim]"); if (b) { b.disabled = true; doClaim(b.dataset.srClaim); } });
  }

  const st = document.createElement("style");
  st.textContent = `.swb .sw-tick,.swb .sw-rays,.swb .sw-ring2{transform-box:view-box;transform-origin:16px 18px}
.swb .sw-wl{transform-box:view-box;transform-origin:4px 17px}.swb .sw-wr{transform-box:view-box;transform-origin:28px 17px}
.swb .sw-pulse{transform-box:view-box;transform-origin:16px 18px}
@keyframes sw-tick{to{transform:rotate(360deg)}}
@keyframes sw-glow{0%,100%{filter:drop-shadow(0 0 2px var(--c))}50%{filter:drop-shadow(0 0 7px var(--c))}}
@keyframes sw-flapL{0%,100%{transform:rotate(0)}50%{transform:rotate(-12deg)}}
@keyframes sw-flapR{0%,100%{transform:rotate(0)}50%{transform:rotate(12deg)}}
@keyframes sw-laurel{0%,100%{opacity:1}50%{opacity:.55}}
@keyframes sw-pulse{0%{opacity:.8;transform:scale(1)}100%{opacity:0;transform:scale(1.5)}}
@keyframes sw-twinkle{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.6;transform:scale(.8)}}
@keyframes sw-master{0%{filter:hue-rotate(0) drop-shadow(0 0 6px var(--c))}100%{filter:hue-rotate(360deg) drop-shadow(0 0 6px var(--c))}}
.swb .sw-star,.swb .sw-crown{transform-box:fill-box;transform-origin:center}
/* every step adds one more motion */
.swb .sw-tick{animation:sw-tick 6s linear infinite}
.swb:not([data-pr="0"]) .sw-tick{animation-duration:4s}
.swb[data-pr="4"],.swb[data-pr="5"],.swb[data-pr="6"],.swb[data-pr="7"],.swb[data-pr="8"],.swb[data-pr="9"]{animation:sw-glow 2.6s ease-in-out infinite}
.swb .sw-wl{animation:sw-flapL 1.4s ease-in-out infinite}.swb .sw-wr{animation:sw-flapR 1.4s ease-in-out infinite}
.swb .sw-laurel{animation:sw-laurel 2s ease-in-out infinite}
.swb[data-pr="10"],.swb[data-pr="11"],.swb[data-pr="12"],.swb[data-pr="13"],.swb[data-pr="14"],.swb[data-pr="15"],.swb[data-pr="16"],.swb[data-pr="17"],.swb[data-pr="18"],.swb[data-pr="19"],.swb[data-pr="20"]{animation:sw-glow 1.8s ease-in-out infinite}
.swb[data-pr="10"] .sw-tick,.swb[data-pr="11"] .sw-tick,.swb[data-pr="12"] .sw-tick{animation-duration:3s}
.swb[data-pr="13"] .sw-pulse,.swb[data-pr="14"] .sw-pulse,.swb[data-pr="15"] .sw-pulse,.swb[data-pr="16"] .sw-pulse,.swb[data-pr="17"] .sw-pulse,.swb[data-pr="18"] .sw-pulse,.swb[data-pr="19"] .sw-pulse,.swb[data-pr="20"] .sw-pulse,.swb[data-pr="21"] .sw-pulse{animation:sw-pulse 1.6s ease-out infinite}
.swb[data-pr="13"] .sw-tick,.swb[data-pr="14"] .sw-tick,.swb[data-pr="15"] .sw-tick,.swb[data-pr="16"] .sw-tick,.swb[data-pr="17"] .sw-tick,.swb[data-pr="18"] .sw-tick{animation-duration:2.2s}
.swb .sw-ring2{animation:sw-tick 10s linear infinite reverse}
.swb[data-pr="19"] .sw-tick,.swb[data-pr="20"] .sw-tick,.swb[data-pr="21"] .sw-tick{animation-duration:1.5s}
.swb .sw-star{animation:sw-twinkle 1.4s ease-in-out infinite}
.swb .sw-rays{animation:sw-tick 14s linear infinite}
.swb[data-pr="21"] .sw-body{animation:sw-master 3s linear infinite}
.swb .sw-crown{animation:sw-twinkle 2s ease-in-out infinite}

    .who .sw-slot, #latest-hero .sw-slot { display: inline-grid; place-items: center; padding: 0 7px; margin: 0 2px; flex: none; box-sizing: content-box; vertical-align: middle; }
    #podium .sw-slot { display: inline-grid; vertical-align: middle; } #podium .pod-top { display: flex; align-items: center; justify-content: center; gap: 10px; } #podium .pod-top > .av { width: 60px; height: 60px; font-size: 26px; border-radius: 10px; } @media (max-width: 640px) { #podium .pod-top > .av { width: 44px; height: 44px; font-size: 20px; } #podium .pod-top { gap: 4px; } } #podium .pod-name { justify-content: center; }
    #standings-table td.who .sw-slot { padding: 0 8px 0 4px; }
    #standings-table td.who { padding-top: 10px; padding-bottom: 10px; } #standings-table td.who > * { vertical-align: middle; }
    #standings-table td.who .av { display: inline-grid; width: 40px; height: 40px; border-radius: 8px; font-size: 18px; margin-right: 10px; } #standings-table td.who .av img.flag { width: 18px; right: -5px; bottom: -4px; }
    #standings-table td.who button, #all-table td.who button { font-size: 17px; } #all-table td.who { padding-top: 10px; padding-bottom: 10px; white-space: nowrap; } #all-table td.who > * { vertical-align: middle; } #all-table td.who .av { display: inline-grid; width: 40px; height: 40px; border-radius: 8px; font-size: 18px; margin-right: 10px; } #all-table td.who .sw-slot { display: inline-grid; padding: 0 12px 0 4px; } #all-table td.who button { all: unset; cursor: pointer; font-weight: 700; } #standings-table td.who .sw-slot { padding: 0 12px 0 4px; }
    .sr-name { font-weight: 800; } .sr-name[data-spr="hi"] { background: linear-gradient(90deg, var(--c), var(--c2), var(--c)) 0 0 / 200% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; animation: sr-shine 4s linear infinite; }
    .sr-name[data-spr="m"] { animation: sr-master 3s linear infinite; text-shadow: 0 0 8px var(--c); }
    @keyframes sr-shine { to { background-position: 200% 0; } } @keyframes sr-master { to { filter: hue-rotate(360deg); } }
    .rk-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0 6px; } @media (max-width: 640px) { .rk-tiles { grid-template-columns: 1fr; } }
    .rk-tile { display: flex; align-items: center; gap: 14px; padding: 10px 16px; border-radius: 10px; background: #0000002a; border: 1px solid #ffffff22; min-width: 0; }
    .rk-tile > div { min-width: 0; flex: 1; } .rk-tile b { display: block; font: 800 16px var(--display, system-ui); } .rk-tile small { display: block; opacity: .8; }
    .rk-lab { display: block; font: 800 11px var(--display, system-ui); letter-spacing: .08em; text-transform: uppercase; opacity: .75; } .rk-tile .sr-bar { width: 100%; }
    .rk-tile .emb, .rk-tile .swb { flex: none; padding: 0 4px; }
    .claimrow { display: flex; align-items: center; gap: 12px; margin: 12px 0 0; padding: 10px 14px; border-radius: 10px; background: #5865f222; border: 1px solid #5865f288; }
    .claimrow small { display: block; opacity: .8; } .claimrow .sr-tag, .claimrow .btn { white-space: nowrap; flex: none; } .claimrow .btn { margin-left: auto; } .sr-link { margin: 0 0 16px; } .sr-link .sub { margin: 4px 0 10px; }
    .sr-msg { background: #ffffff10; border-left: 3px solid var(--yellow); padding: 8px 12px; border-radius: 6px; } #sr-ranks { margin-top: 28px; } .sr-pcard, .sr-guidecard { grid-column: 1 / -1; } .xpf { margin: 6px 0 14px; } .xpf h4 { margin: 0 0 6px; font-size: 14px; } .xpf-bar { display: flex; height: 22px; border-radius: 6px; overflow: hidden; border: 2px solid #000; margin: 0 0 8px; } .xpf-bar i { display: block; height: 100%; } .xpf-t { width: 100%; border-collapse: collapse; font-size: 14px; } .xpf-t th { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; opacity: .75; text-align: right; padding: 4px 6px; } .xpf-t td { text-align: right; padding: 5px 6px; border-top: 1px solid #ffffff14; font-variant-numeric: tabular-nums; } .xpf-t th:first-child, .xpf-t td:first-child { text-align: left; white-space: nowrap; } .xpf-t td img { height: 20px; vertical-align: middle; } .xpf-dot { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: middle; } .xpf-t tfoot td { font-weight: 800; color: var(--yellow); } .xpf-t .dim { opacity: .7; } .sr-pointer { display: block; margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #ffffff0d; border: 1px solid #ffffff26; color: inherit; text-decoration: none; font-size: 14px; } .sr-pointer b { color: var(--yellow); } .sr-pointer:hover { border-color: var(--yellow); } .sr-steps { margin: 6px 0; padding-left: 20px; display: grid; gap: 6px; font-size: 14px; } .sr-ex { margin: 4px 0 8px; padding-left: 18px; display: grid; gap: 4px; font-size: 14px; } .sr-guidecard h4 { margin: 12px 0 4px; } .sr-xpt th { text-align: left; font-size: 12px; opacity: .75; padding: 3px 8px; } .sr-xpt { max-width: 420px; margin: 6px 0 6px 20px; } .sr-xpt { border-collapse: collapse; width: 100%; max-width: 320px; font-size: 14px; } .sr-xpt td { padding: 3px 8px; border-bottom: 1px solid #ffffff14; } .sr-xpt td:last-child { text-align: right; color: var(--yellow); } .sr-prow span { display: grid; } .sr-prow small { font: 500 12px var(--body, system-ui); opacity: .75; letter-spacing: 0; } .sr-prow { padding: 8px 0; gap: 14px; } .sr-prow .swb { margin: 0 6px; } .sr-pcard .embs { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px 18px; }
    .sr-orgbox summary { cursor: pointer; } .sr-orgbox .sr-org { margin-top: 10px; } #sr-account { margin-left: auto; } #sr-account a { color: inherit; } .claimrow.wait { background: #ffffff0a; border-color: #ffffff33; }
    .sr-tile .sr-rank { margin: 4px 0; } .sr-big.lg { padding: 0 6px; } #sr-note { margin: 0 0 8px; }
    .sr-rank { display: flex; align-items: center; gap: 16px; margin: 8px 0 4px; } .sr-big { padding: 6px 12px 0; flex: none; }
    .sr-rank b { font: 800 17px var(--display); } .sr-rank small { display: block; color: var(--dim); }
    .sr-bar { display: block; width: 280px; max-width: 100%; height: 8px; border-radius: 4px; background: #ffffff14; overflow: hidden; margin-top: 6px; } .sr-bar i { display: block; height: 100%; }
    .sr-org { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; } .sr-org .sub { margin: 4px 0 0; }
    .sr-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .sr-chip { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px 6px 8px; border: 1px solid #ffffff22; border-radius: 8px; background: #ffffff08; }
    .sr-chip:hover, .sr-chip.on { border-color: var(--yellow); background: #ffffff14; } .sr-chip small { color: var(--dim); }
    .sr-ghost { margin-top: 14px; } .sr-ghost .me-head { align-items: center; } .sr-ghost-btns { margin-left: auto; display: grid; gap: 8px; justify-items: end; }
    .sr-tag { background: #ffffff18; border-radius: 5px; padding: 2px 8px; font-weight: 800; } .sr-discord { background: #5865f2 !important; color: #fff !important; border-color: #5865f2 !important; }
    .sr-guide { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 22px 10px; padding: 14px 0 6px; } .sr-guide > div { display: grid; justify-items: center; gap: 12px; text-align: center; font-size: 13px; font-weight: 700; }
    #sr-panel .xp-note { color: var(--dim); }`;
  document.head.appendChild(st);

  async function loadAll() {
    try { const c = JSON.parse(localStorage.getItem(CACHE) || "null"); if (c && Date.now() - c.at < 6 * 3600e3) { tally = c.tally; return; } } catch (e) { /* no cache */ }
    const all = {};
    for (const [key, id, label] of GAMES_SR) {
      const t = replay(await gameRuns(id, label));
      for (const [k, o] of Object.entries(t)) { const a = all[k] || (all[k] = { name: o.name, runs: 0, pbs: 0, top3: 0, wrs: 0, top3b: 0, wrsb: 0, placeXp: 0, g: {} }); for (const f of ["placeXp", "runs", "pbs", "top3", "wrs", "top3b", "wrsb"]) a[f] += o[f];
        // each game on its own too, for "Where the XP comes from" on the player card
        a.g[key] = { runs: o.runs, pbs: o.pbs, wrs: o.wrs, top3: o.top3, p4: o.p4 || 0, xp: o.runs * 50 + o.pbs * 100 + o.placeXp }; }
    }
    tally = all;
    try { localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), tally: all })); } catch (e) { /* full */ }
  }

  // a stopwatch's speedrun rank, shown when you hover it (or tap it on a phone), like the League badges
  (() => {
    const tip = document.createElement("div"); tip.className = "emb-tip"; tip.hidden = true; document.body.appendChild(tip);
    let timer = null;
    const show = svg => { const text = svg.getAttribute("aria-label"); if (!text) return;
      tip.textContent = text; tip.hidden = false; tip.style.setProperty("--c", svg.style.getPropertyValue("--c") || "#ffd84a");
      const r = svg.getBoundingClientRect(), w = tip.offsetWidth;
      tip.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + "px"; tip.style.top = (r.top + scrollY - tip.offsetHeight - 8) + "px"; };
    const hide = () => { tip.hidden = true; };
    document.addEventListener("mouseover", e => { const v = e.target.closest && e.target.closest("svg.swb"); if (v) show(v); });
    document.addEventListener("mouseout", e => { if (e.target.closest && e.target.closest("svg.swb")) hide(); });
    document.addEventListener("touchstart", e => { const v = e.target.closest && e.target.closest("svg.swb"); if (v) { show(v); clearTimeout(timer); timer = setTimeout(hide, 2200); } }, { passive: true });
    addEventListener("scroll", hide, { passive: true });
  })();

  if (PAGE === "league") {
    leagueHooks();
    const ready = setInterval(() => {
      if (typeof L === "undefined" || !L || !L.P || !L.P.size || !document.querySelector("#ladder-table tr")) return;
      clearInterval(ready); saveLeagueBadges(); finishClaimHere().catch(e => setStatus("Couldn't send the claim: " + e.message, true));
      loadAll().then(() => { link(); renderAll(); drawPanel(); }).catch(e => { status = "Couldn't read speedrun.com: " + e.message; });
    }, 400);
  } else {
    speedrunHooks();
    sbInit().catch(() => { /* the claim boxes just don't show */ });
    const ready = setInterval(() => {
      if (typeof table === "undefined" || !table.length || !document.querySelector("#standings-table td.who")) return;
      clearInterval(ready); drawSpeedruns();
      loadAll().then(() => { link(); drawSpeedruns(); renderStandings(); renderBanner(); window.srDecorateAll(); const p = document.getElementById("pick"); if (p) renderCard(p.value); })
        .catch(e => { status = "Couldn't read speedrun.com: " + e.message; drawSpeedruns(); });
    }, 400);
  }
})();
