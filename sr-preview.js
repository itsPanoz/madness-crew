// Speedrun ranks, preview (Panoz 2026-12-30, idea B). Only loads with league.html?speedrunranks (remembered after that,
// until ?speedrunranks=off), and only for whoever opens it: nothing is saved, nobody else sees it.
// Speedruns earn their own rank: 60 levels, then a speedrun prestige (15,000 speedrun XP each, 20 of them), from every
// verified run on speedrun.com, each scored as it stood on the day it was set (+50 a run, +100 a PB, +250 a top 3 and
// +500 a WR, the last two only when the run beat someone else's time). League prestige doesn't change.
(() => {
  const API = "https://www.speedrun.com/api/v1";
  const GAMES_SR = [["mm1", "9d33e0dl", "MM1"], ["mm2", "o1yq5vdq", "MM2"], ["mtm1", "m1zjmz36", "MTM1"], ["mtm2", "46wn0l6r", "MTM2"]];
  const CACHE = "madness-xp-preview-v2";
  let status = "", tally = null, openRunner = null;
  const draw = () => drawPanel();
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
        const k = n.toLowerCase(), o = tally[k] || (tally[k] = { name: n, runs: 0, pbs: 0, top3: 0, wrs: 0, top3b: 0, wrsb: 0 });
        o.runs++;
        const prev = best.get(k);
        if (prev != null && r.t >= prev) continue; // not a PB: only the run counts
        let place = 1, beaten = 0; for (const [who, t] of best) if (who !== k) { if (t < r.t) place++; else if (t > r.t) beaten++; }
        best.set(k, r.t);
        o.pbs++;
        if (place === 1) o.wrs++; else if (place <= 3) o.top3++;
        if (beaten > 0) { if (place === 1) o.wrsb++; else if (place <= 3) o.top3b++; } // a WR / top 3 that beat someone's time
      }
    }
    return tally;
  }

// speedrun prestiges 1-20: P1-10 as before; P11-20 start the extras over and add a ring (11+) and a dashed outer ring (16+)
const SR_P20 = [null, ["Pacer", "#c47a3a"], ["Splitter", "#c9d1d6"], ["Sub-Ten", "#ecd628"], ["Route Master", "#46dc5a"], ["Frame Perfect", "#3d8bfd"],
  ["Record Breaker", "#ff4d5e"], ["Clock Killer", "#b26bff"], ["Time Bender", "#7ff3ff"], ["Untouchable", "#ff7a1a"], ["Speed Legend", "#ff2fd0"],
  ["Splitsecond", "#e5e4e2"], ["Ghost Racer", "#9aa6bb"], ["Timeless", "#00b37a"], ["Warp Driver", "#ffc35a"], ["Lightspeed", "#2f6bff"],
  ["Overclock", "#e0143c"], ["Zero Frame", "#a98bff"], ["Chrono King", "#39ff14"], ["Hypersonic", "#bfe6ff"], ["Eternal", "#ffd84a"]];
const SW_T = ["#8f9c93", "#46dc5a", "#3d8bfd", "#ecd628", "#ff8a1a", "#ff4d4d"];
function swP20(pr, lvl, px) {
  const c = pr ? SR_P20[pr][1] : SW_T[Math.min(5, Math.floor((lvl - 1) / 10))];
  const r = pr > 10 ? pr - 10 : pr; // the extras start over at 11
  const wing = side => [[-6, -28, 5], [-1.5, -8, 5.6], [3, 14, 4.6]].map(([dy, rot, rx]) => { const x = 16 + side * 16.5, y = 17 + dy;
    return `<ellipse cx="${x.toFixed(1)}" cy="${y}" rx="${rx}" ry="1.8" transform="rotate(${side * rot} ${x.toFixed(1)} ${y})" fill="${c}" stroke="#101410" stroke-width=".6"/>`; }).join("");
  const laurel = side => [40, 62, 84].map(d => { const ang = side > 0 ? d : 180 - d, a = (Math.PI / 180) * ang, x = 16 + 15.6 * Math.cos(a), y = 18 + 15.6 * Math.sin(a);
    return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="3.2" ry="1.4" transform="rotate(${(ang + 90 + side * 35).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${c}" stroke="#101410" stroke-width=".5"/>`; }).join("");
  const face = pr ? `<circle cx="16" cy="18" r="13" fill="${c}" stroke="#101410" stroke-width="1.2"/><circle cx="16" cy="18" r="9.6" fill="#101410" stroke="${c}" stroke-width="1.4"/>`
    : `<circle cx="16" cy="18" r="13" fill="#11161b" stroke="${c}" stroke-width="2.4"/><circle cx="16" cy="18" r="10" fill="none" stroke="${c}" stroke-width=".7" stroke-dasharray="1 2.14" opacity=".8"/>`;
  return `<svg class="swb" data-pr="${pr}" style="--c:${c};overflow:visible;flex:none" viewBox="0 0 32 32" width="${px}" height="${px}">` +
    (pr > 15 ? `<circle cx="16" cy="18" r="19.6" fill="none" stroke="${c}" stroke-width=".9" stroke-dasharray="2.2 1.6"/>` : "") +
    (pr > 10 ? `<circle cx="16" cy="18" r="17.6" fill="none" stroke="${c}" stroke-width="1.3"/>` : "") +
    (pr && r >= 4 ? `<g class="sw-wl">${wing(-1)}</g><g class="sw-wr">${wing(1)}</g>` : "") +
    `<circle class="sw-pulse" cx="16" cy="18" r="13" fill="none" stroke="${c}" stroke-width="1.6" opacity="0"/>` + (pr && r >= 7 ? `<g class="sw-laurel">${laurel(-1) + laurel(1)}</g>` : "") +
    `<rect x="12.5" y="0.2" width="7" height="4" rx="1.2" fill="${c}" stroke="#101410" stroke-width=".6"/><rect x="24.2" y="4.4" width="4.2" height="3" rx="1" transform="rotate(45 26.3 5.9)" fill="${c}"/>` + face +
    (pr && r >= 10 ? `<path class="sw-star" d="M16 -6.5 l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#fff" stroke="#101410" stroke-width=".5"/>` : "") +
    `<g class="sw-tick"><circle cx="16" cy="9.6" r="1.25" fill="#fff"/></g><text x="16" y="${lvl >= 10 ? 22.3 : 22.7}" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${lvl >= 10 ? 11.5 : 12.5}" fill="#fff">${lvl}</text></svg>`;
}

  const xpOf = o => o.runs * 50 + o.pbs * 100 + o.top3b * 250 + o.wrsb * 500;
  const SRC = Object.assign({}, CFG, { prestigeXp: 15000 });
  const srLv = xp => { const lv = CORE.levelFor(Math.min(xp, 20 * 15000 - 1), 0, SRC); return { pr: Math.min(20, lv.prestige), lvl: lv.level, xp }; };
  const srLabel = s => s.pr ? `Speedrun P${s.pr} ${SR_P20[s.pr][0]} · Lv ${s.lvl}` : `Speedrun level ${s.lvl}`;
  const SR = new Map(); // League driver id -> their speedrun rank
  let others = [];

  function link() {
    SR.clear();
    const byName = new Map(Object.values(tally).map(o => [sameName(o.name), o]));
    const used = new Set();
    for (const p of L.P.values()) { const o = byName.get(sameName(p.src_name || p.name)); if (!o) continue; used.add(sameName(o.name)); SR.set(p.id, Object.assign({ o }, srLv(xpOf(o)))); }
    others = Object.values(tally).filter(o => !used.has(sameName(o.name))).map(o => Object.assign({ o }, srLv(xpOf(o)))).sort((a, b) => b.xp - a.xp);
  }

  // the stopwatch next to the prestige badge, wherever a name shows with its badge
  const whoBase = who;
  who = function (p, opts) {
    const h = whoBase(p, opts), s = p && SR.get(p.id), o = opts || {};
    if (!p || o.noEmblem || !SR.size) return h;
    const px = Math.round((o.size || 44) * 0.86);
    // drivers without a speedrun rank keep an empty slot of the same width, so names stay lined up
    return h.replace('<span class="av"', s ? `<span class="sw-slot" title="${esc(srLabel(s))}">${swP20(s.pr, s.lvl, px)}</span><span class="av"`
      : `<span class="sw-slot" style="width:${px}px" aria-hidden="true"></span><span class="av"`);
  };
  // the speedrun rank on a profile, under the name
  const profBase = renderProfile;
  renderProfile = function () {
    profBase.apply(this, arguments);
    const p = openP && L.P.get(openP), s = p && SR.get(p.id), head = document.querySelector("#profile .me-head h3");
    if (!s || !head) return;
    head.insertAdjacentHTML("afterend", `<div class="sr-rank"><span class="sr-big">${swP20(s.pr, s.lvl, 52)}</span><div><b>${srLabel(s)}</b>` +
      `<small>${s.xp.toLocaleString()} speedrun XP · ${s.o.runs} runs · ${s.o.pbs} PBs · ${s.o.top3b} top 3s · ${s.o.wrsb} WRs</small>` +
      `<span class="sr-bar"><i style="width:${Math.round(((s.xp % 15000) / 15000) * 100)}%;background:${s.pr ? SR_P20[s.pr][1] : "#ff8a1a"}"></i></span></div></div>`);
  };

  function drawPanel() {
    let sec = document.getElementById("sr-panel");
    if (!sec) {
      sec = document.createElement("section"); sec.id = "sr-panel";
      (document.querySelector("section:has(#ladder-sub)") || document.querySelector("main section")).before(sec);
      sec.addEventListener("click", e => { const c = e.target.closest("[data-runner]"); if (c) { openRunner = openRunner === c.dataset.runner ? null : c.dataset.runner; drawPanel(); } });
    }
    if (!tally) { sec.innerHTML = `<div class="sec-head"><h2>Speedrun ranks</h2><p class="sub">Preview: only you see this.</p></div><p class="xp-note">${esc(status || "Reading runs from speedrun.com…")} This takes a minute the first time.</p>`; return; }
    const r = openRunner && others.find(x => x.o.name === openRunner);
    sec.innerHTML = `<div class="sec-head"><h2>Speedrun ranks</h2><p class="sub">Preview: only you see this, nothing is saved. Stopwatches now show next to the prestige badges on this page, and speedrun ranks on profiles.</p></div>` +
      `<div class="card"><div class="sr-org"><div><h3 class="h3">Organiser · Speedrunners not in the League yet</h3><p class="sub">${others.length} people with runs on speedrun.com have no League driver. Added as unclaimed, speedrun-only drivers, they'd get their rank now and could claim themselves with Discord. Click one to see their profile.</p></div>` +
      `<button class="btn" disabled title="Works once this is installed">Add ${others.length} speedrunners</button></div>` +
      `<div class="sr-chips">${others.map(x => `<button type="button" class="sr-chip${openRunner === x.o.name ? " on" : ""}" data-runner="${esc(x.o.name)}">${swP20(x.pr, x.lvl, 30)}<b>${esc(x.o.name)}</b><small>${x.o.runs} runs</small></button>`).join("")}</div>` +
      (r ? `<div class="card sr-ghost"><div class="me-head"><span class="me-pic"><span class="av" style="background:${colour(r.o.name)}">${esc(r.o.name[0].toUpperCase())}</span></span><div>` +
        `<h3 class="h3">${esc(r.o.name)}</h3><div class="mini"><span class="sr-tag">Speedrun-only</span> · not claimed yet · no League races</div>` +
        `<div class="sr-rank"><span class="sr-big">${swP20(r.pr, r.lvl, 52)}</span><div><b>${srLabel(r)}</b><small>${r.xp.toLocaleString()} speedrun XP · ${r.o.runs} runs · ${r.o.pbs} PBs · ${r.o.top3b} top 3s · ${r.o.wrsb} WRs</small>` +
        `<span class="sr-bar"><i style="width:${Math.round(((r.xp % 15000) / 15000) * 100)}%;background:${r.pr ? SR_P20[r.pr][1] : "#ff8a1a"}"></i></span></div></div></div>` +
        `<div class="sr-ghost-btns"><a class="xlink" href="index.html#player=${encodeURIComponent(r.o.name)}">🏁 Speedrun stats →</a><button class="btn sr-discord" disabled>Is this you? Claim with Discord</button></div></div></div>` : "") +
      `</div><h3 class="h3" style="margin:18px 0 6px">Speedrun prestiges</h3><div class="sr-guide">${[...Array(21).keys()].map(i => `<div>${swP20(i, i ? 60 : 42, 52)}<span>${i ? `P${i} ${SR_P20[i][0]}` : "Levels 1–60"}</span></div>`).join("")}</div>`;
  }

  const st = document.createElement("style");
  st.textContent = `.swb .sw-tick, .swb .sw-pulse { transform-box: view-box; transform-origin: 16px 18px; }
.swb .sw-pulse { opacity: 0; }
.swb .sw-wl { transform-box: view-box; transform-origin: 4px 17px; } .swb .sw-wr { transform-box: view-box; transform-origin: 28px 17px; }
.swb .sw-star { transform-box: fill-box; transform-origin: center; }
.swb .sw-laurel { transform-box: view-box; transform-origin: 16px 18px; }
@keyframes sw-tick { to { transform: rotate(360deg) } }
@keyframes sw-glow { 0%,100% { filter: drop-shadow(0 0 1px var(--c)) } 50% { filter: drop-shadow(0 0 7px var(--c)) } }
@keyframes sw-pulse { 0% { transform: scale(1); opacity: .8 } 100% { transform: scale(1.6); opacity: 0 } }
@keyframes sw-flapL { 0%,100% { transform: rotate(0) } 50% { transform: rotate(14deg) } }
@keyframes sw-flapR { 0%,100% { transform: rotate(0) } 50% { transform: rotate(-14deg) } }
@keyframes sw-laurel { 0%,100% { filter: brightness(1) } 50% { filter: brightness(1.6) } }
@keyframes sw-twinkle { 0%,100% { transform: scale(1) rotate(0) } 50% { transform: scale(1.35) rotate(36deg) } }
@keyframes sw-rain { to { filter: hue-rotate(360deg) drop-shadow(0 0 6px var(--c)) } }
/* B: Ticking + flair - every stopwatch ticks; the higher the prestige the faster it ticks and the brighter it glows */
.swb[data-pr="0"] .sw-tick { animation: sw-tick 6s steps(60) infinite } .swb[data-pr="0"] { animation: sw-glow 5s ease-in-out infinite }
.swb[data-pr="1"] .sw-tick, .swb[data-pr="2"] .sw-tick, .swb[data-pr="3"] .sw-tick { animation: sw-tick 8s steps(60) infinite }
.swb[data-pr="1"], .swb[data-pr="2"], .swb[data-pr="3"] { animation: sw-glow 4s ease-in-out infinite }
.swb[data-pr="4"] .sw-tick, .swb[data-pr="5"] .sw-tick, .swb[data-pr="6"] .sw-tick { animation: sw-tick 5s steps(60) infinite }
.swb[data-pr="4"], .swb[data-pr="5"], .swb[data-pr="6"] { animation: sw-glow 3s ease-in-out infinite }
.swb[data-pr="7"] .sw-tick, .swb[data-pr="8"] .sw-tick, .swb[data-pr="9"] .sw-tick { animation: sw-tick 3s steps(60) infinite }
.swb[data-pr="7"], .swb[data-pr="8"], .swb[data-pr="9"] { animation: sw-glow 2s ease-in-out infinite }
.swb[data-pr="10"] .sw-tick { animation: sw-tick 2s linear infinite } .swb[data-pr="10"] { animation: sw-glow 1.5s ease-in-out infinite }

.swb[data-pr="1"] .sw-pulse, .swb[data-pr="2"] .sw-pulse, .swb[data-pr="3"] .sw-pulse { animation: sw-pulse 3s ease-out infinite }
.swb[data-pr="4"] .sw-wl, .swb[data-pr="5"] .sw-wl, .swb[data-pr="6"] .sw-wl { animation: sw-flapL 1.6s ease-in-out infinite }
.swb[data-pr="4"] .sw-wr, .swb[data-pr="5"] .sw-wr, .swb[data-pr="6"] .sw-wr { animation: sw-flapR 1.6s ease-in-out infinite }
.swb[data-pr="4"] .sw-pulse, .swb[data-pr="5"] .sw-pulse, .swb[data-pr="6"] .sw-pulse { animation: sw-pulse 2.4s ease-out infinite }
.swb[data-pr="7"] .sw-wl, .swb[data-pr="8"] .sw-wl, .swb[data-pr="9"] .sw-wl, .swb[data-pr="10"] .sw-wl { animation: sw-flapL 1.1s ease-in-out infinite }
.swb[data-pr="7"] .sw-wr, .swb[data-pr="8"] .sw-wr, .swb[data-pr="9"] .sw-wr, .swb[data-pr="10"] .sw-wr { animation: sw-flapR 1.1s ease-in-out infinite }
.swb[data-pr="7"] .sw-laurel, .swb[data-pr="8"] .sw-laurel, .swb[data-pr="9"] .sw-laurel, .swb[data-pr="10"] .sw-laurel { animation: sw-laurel 1.6s ease-in-out infinite }
.swb[data-pr="7"] .sw-pulse, .swb[data-pr="8"] .sw-pulse, .swb[data-pr="9"] .sw-pulse { animation: sw-pulse 1.8s ease-out infinite }
.swb[data-pr="10"] .sw-pulse { animation: sw-pulse 1.2s ease-out infinite } .swb[data-pr="10"] .sw-star { animation: sw-twinkle 1.4s ease-in-out infinite }
.swb[data-pr="10"] { animation: sw-rain 3s linear infinite }

    /* P11-P20: the same as P1-P10 */
.swb[data-pr="11"] .sw-tick, .swb[data-pr="12"] .sw-tick, .swb[data-pr="13"] .sw-tick { animation: sw-tick 8s steps(60) infinite }
.swb[data-pr="11"], .swb[data-pr="12"], .swb[data-pr="13"] { animation: sw-glow 4s ease-in-out infinite }
.swb[data-pr="14"] .sw-tick, .swb[data-pr="15"] .sw-tick, .swb[data-pr="16"] .sw-tick { animation: sw-tick 5s steps(60) infinite }
.swb[data-pr="14"], .swb[data-pr="15"], .swb[data-pr="16"] { animation: sw-glow 3s ease-in-out infinite }
.swb[data-pr="17"] .sw-tick, .swb[data-pr="18"] .sw-tick, .swb[data-pr="19"] .sw-tick { animation: sw-tick 3s steps(60) infinite }
.swb[data-pr="17"], .swb[data-pr="18"], .swb[data-pr="19"] { animation: sw-glow 2s ease-in-out infinite }
.swb[data-pr="20"] .sw-tick { animation: sw-tick 2s linear infinite } .swb[data-pr="20"] { animation: sw-glow 1.5s ease-in-out infinite }
.swb[data-pr="11"] .sw-pulse, .swb[data-pr="12"] .sw-pulse, .swb[data-pr="13"] .sw-pulse { animation: sw-pulse 3s ease-out infinite }
.swb[data-pr="14"] .sw-wl, .swb[data-pr="15"] .sw-wl, .swb[data-pr="16"] .sw-wl { animation: sw-flapL 1.6s ease-in-out infinite }
.swb[data-pr="14"] .sw-wr, .swb[data-pr="15"] .sw-wr, .swb[data-pr="16"] .sw-wr { animation: sw-flapR 1.6s ease-in-out infinite }
.swb[data-pr="14"] .sw-pulse, .swb[data-pr="15"] .sw-pulse, .swb[data-pr="16"] .sw-pulse { animation: sw-pulse 2.4s ease-out infinite }
.swb[data-pr="17"] .sw-wl, .swb[data-pr="18"] .sw-wl, .swb[data-pr="19"] .sw-wl, .swb[data-pr="20"] .sw-wl { animation: sw-flapL 1.1s ease-in-out infinite }
.swb[data-pr="17"] .sw-wr, .swb[data-pr="18"] .sw-wr, .swb[data-pr="19"] .sw-wr, .swb[data-pr="20"] .sw-wr { animation: sw-flapR 1.1s ease-in-out infinite }
.swb[data-pr="17"] .sw-laurel, .swb[data-pr="18"] .sw-laurel, .swb[data-pr="19"] .sw-laurel, .swb[data-pr="20"] .sw-laurel { animation: sw-laurel 1.6s ease-in-out infinite }
.swb[data-pr="17"] .sw-pulse, .swb[data-pr="18"] .sw-pulse, .swb[data-pr="19"] .sw-pulse { animation: sw-pulse 1.8s ease-out infinite }
.swb[data-pr="20"] .sw-pulse { animation: sw-pulse 1.2s ease-out infinite } .swb[data-pr="20"] .sw-star { animation: sw-twinkle 1.4s ease-in-out infinite }
.swb[data-pr="20"] { animation: sw-rain 3s linear infinite }
    .who .sw-slot { display: inline-grid; place-items: center; padding: 0 7px; margin: 0 2px; flex: none; box-sizing: content-box; }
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
    for (const [, id, label] of GAMES_SR) {
      const t = replay(await gameRuns(id, label));
      for (const [k, o] of Object.entries(t)) { const a = all[k] || (all[k] = { name: o.name, runs: 0, pbs: 0, top3: 0, wrs: 0, top3b: 0, wrsb: 0 }); for (const f of ["runs", "pbs", "top3", "wrs", "top3b", "wrsb"]) a[f] += o[f]; }
    }
    tally = all;
    try { localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), tally: all })); } catch (e) { /* full */ }
  }
  const ready = setInterval(() => {
    if (typeof L === "undefined" || !L || !L.P || !L.P.size || !document.querySelector("#ladder-table tr")) return;
    clearInterval(ready); drawPanel();
    loadAll().then(() => { link(); renderAll(); drawPanel(); }).catch(e => { status = "Couldn't read speedrun.com: " + e.message; drawPanel(); });
  }, 400);
})();
