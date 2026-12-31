// Combined XP preview (Panoz 2026-12-30). Only loads with league.html?combinedxp, and only shows the person viewing it:
// it changes nobody's XP. It reads every verified run on speedrun.com for the four games, replays them in date order to
// work out what each run was worth on the day it was set (a new PB, a top 3, a world record), then shows each League
// driver's XP with and without speedruns.
(() => {
  const API = "https://www.speedrun.com/api/v1";
  const GAMES_SR = [["mm1", "9d33e0dl", "MM1"], ["mm2", "o1yq5vdq", "MM2"], ["mtm1", "m1zjmz36", "MTM1"], ["mtm2", "46wn0l6r", "MTM2"]];
  const SCALES = { full: { run: 50, pb: 100, top3: 250, wr: 500, label: "+50 a run, +100 a PB, +250 a top 3, +500 a WR" },
                   tenth: { run: 5, pb: 10, top3: 25, wr: 50, label: "+5 a run, +10 a PB, +25 a top 3, +50 a WR" } };
  const CACHE = "madness-xp-preview-v2";
  let scale = "tenth", runsByName = null, status = "", beatRule = true, view = "A";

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
  const wrN = o => beatRule ? o.wrsb : o.wrs, t3N = o => beatRule ? o.top3b : o.top3;
  const xpOf = (o, sc = scale) => { const S = SCALES[sc]; return o.runs * S.run + o.pbs * S.pb + t3N(o) * S.top3 + wrN(o) * S.wr; };
  // B: a speedrun rank of its own, levels 1-60 from speedrun XP (full amounts), on the same curve as the League levels
  // speedrun prestiges: 60 levels a prestige, 15,000 speedrun XP each, 10 of them
  const SR_CFG = Object.assign({}, CFG, { prestigeXp: 15000 });
  const SR_P = [null, ["Pacer", "#c47a3a"], ["Splitter", "#c9d1d6"], ["Sub-Ten", "#ecd628"], ["Route Master", "#46dc5a"], ["Frame Perfect", "#3d8bfd"],
    ["Record Breaker", "#ff4d5e"], ["Clock Killer", "#b26bff"], ["Time Bender", "#7ff3ff"], ["Untouchable", "#ff7a1a"], ["Speed Legend", "#ff2fd0"]];
  const srLv = xp => { const lv = CORE.levelFor(Math.min(xp, 10 * 15000 - 1), 0, SR_CFG); return { prestige: Math.min(10, lv.prestige), level: lv.level }; };
  const srLevel = xp => srLv(xp).level;
  // a speedrun prestige badge: a stopwatch in the prestige colour, wings from P4, a laurel from P7, a star on top at P10
  const swP = (pr, lvl, px) => { if (!pr) return sw(lvl, px); const c = SR_P[pr][1];
    // wings: three feathers each side; laurel: leaves curving round the bottom of the stopwatch
    const wing = side => [[-6, -28, 5], [-1.5, -8, 5.6], [3, 14, 4.6]].map(([dy, rot, rx]) => { const x = 16 + side * 16.5, y = 17 + dy;
      return `<ellipse cx="${x.toFixed(1)}" cy="${y}" rx="${rx}" ry="1.8" transform="rotate(${side * rot} ${x.toFixed(1)} ${y})" fill="${c}" stroke="#101410" stroke-width=".6"/>`; }).join("");
    const laurel = side => [40, 62, 84].map(d => { const ang = side > 0 ? d : 180 - d, a = (Math.PI / 180) * ang, x = 16 + 15.6 * Math.cos(a), y = 18 + 15.6 * Math.sin(a);
      return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="3.2" ry="1.4" transform="rotate(${(ang + 90 + side * 35).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${c}" stroke="#101410" stroke-width=".5"/>`; }).join("");
    return `<svg class="swb" viewBox="0 0 32 32" width="${px}" height="${px}" style="overflow:visible;flex:none" aria-label="Speedrun prestige ${pr} (${SR_P[pr][0]}), level ${lvl}">` +
      (pr >= 4 ? wing(-1) + wing(1) : "") + (pr >= 7 ? laurel(-1) + laurel(1) : "") +
      `<rect x="12.5" y="0.2" width="7" height="4" rx="1.2" fill="${c}" stroke="#101410" stroke-width=".6"/><rect x="24.2" y="4.4" width="4.2" height="3" rx="1" transform="rotate(45 26.3 5.9)" fill="${c}"/>` +
      `<circle cx="16" cy="18" r="13" fill="${c}" stroke="#101410" stroke-width="1.2"/><circle cx="16" cy="18" r="9.6" fill="#101410" stroke="${c}" stroke-width="1.4"/>` +
      (pr >= 10 ? `<path d="M16 -6.5 l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#fff" stroke="#101410" stroke-width=".5"/>` : "") +
      `<text x="16" y="${lvl >= 10 ? 22.3 : 22.7}" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${lvl >= 10 ? 11.5 : 12.5}" fill="#fff">${lvl}</text></svg>`; };
  window.__swP = swP; window.__SR_P = SR_P;
  const SW_T = ["#8f9c93", "#46dc5a", "#3d8bfd", "#ecd628", "#ff8a1a", "#ff4d4d"];
  const sw = (lvl, px) => { const c = SW_T[Math.min(5, Math.floor((lvl - 1) / 10))];
    return `<svg class="swb" viewBox="0 0 32 32" width="${px}" height="${px}" style="overflow:visible;flex:none" aria-label="Speedrun rank level ${lvl}"><rect x="13" y="0.5" width="6" height="3.6" rx="1" fill="${c}"/><rect x="24.2" y="4.4" width="4.2" height="3" rx="1" transform="rotate(45 26.3 5.9)" fill="${c}"/>` +
      `<circle cx="16" cy="18" r="13" fill="#11161b" stroke="${c}" stroke-width="2.4"/><circle cx="16" cy="18" r="10" fill="none" stroke="${c}" stroke-width=".7" stroke-dasharray="1 2.14" opacity=".8"/>` +
      `<text x="16" y="${lvl >= 10 ? 22.2 : 22.6}" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-weight="800" font-size="${lvl >= 10 ? 11.5 : 12.5}" fill="#fff">${lvl}</text></svg>`; };

  async function load() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE) || "null");
      if (c && Date.now() - c.at < 6 * 3600e3) { runsByName = c.tally; draw(); return; }
    } catch (e) { /* no cache */ }
    const all = {};
    for (const [, id, label] of GAMES_SR) {
      const tally = replay(await gameRuns(id, label));
      for (const [k, o] of Object.entries(tally)) {
        const a = all[k] || (all[k] = { name: o.name, runs: 0, pbs: 0, top3: 0, wrs: 0, top3b: 0, wrsb: 0 });
        for (const f of ["runs", "pbs", "top3", "wrs", "top3b", "wrsb"]) a[f] += o[f];
      }
    }
    runsByName = all; status = "";
    try { localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), tally: all })); } catch (e) { /* full */ }
    draw();
  }

  function draw() {
    let sec = document.getElementById("xp-preview");
    if (!sec) {
      sec = document.createElement("section"); sec.id = "xp-preview";
      const ladder = document.querySelector("section:has(#ladder-sub)") || document.querySelector("main section");
      ladder.before(sec);
      const st = document.createElement("style");
      st.textContent = `#xp-preview .cx td,#xp-preview .cx th{padding:10px 12px;border-bottom:1px solid #ffffff14}
        #xp-preview .cx .who .av{width:36px;height:36px;border-radius:8px} #xp-preview .sp{color:#3ec6ff;font-weight:800}
        #xp-preview .sp small{display:block;color:var(--dim);font-weight:500;font-size:11px} #xp-preview .tot{font:800 18px var(--display);color:var(--yellow)}
        #xp-preview .lvx{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;font-weight:700} #xp-preview .lvx.up{color:#46dc5a}
        #xp-preview .cxpup{background:#46dc5a;color:#0b1a0f;border-radius:5px;padding:1px 6px;font-size:12px} #xp-preview .arr{color:var(--dim);font-size:20px}
        #xp-preview .xp-note{margin:0 0 10px;color:var(--dim)} #xp-preview .sr-guide{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:18px 10px;padding:10px 0 4px} #xp-preview .sr-guide>div{display:grid;justify-items:center;gap:10px;text-align:center;font-size:13px} #xp-preview .seg{margin:6px 0 12px}`;
      document.head.appendChild(st);
      sec.addEventListener("click", e => {
        const b = e.target.closest("[data-xpscale]"); if (b) { scale = b.dataset.xpscale; draw(); }
        const r = e.target.closest("[data-xprule]"); if (r) { beatRule = r.dataset.xprule === "beat"; draw(); }
        const v = e.target.closest("[data-xpview]"); if (v) { view = v.dataset.xpview; draw(); } });
    }
    const S = SCALES[scale];
    let body = "";
    if (!runsByName) body = `<p class="xp-note">${esc(status || "Reading runs from speedrun.com…")} This takes a minute the first time.</p>`;
    else {
      const byName = new Map();
      for (const o of Object.values(runsByName)) byName.set(sameName(o.name), o);
      const rows = [...L.P.values()].filter(p => !p.hidden).map(p => {
        const o = byName.get(sameName(p.src_name || p.name)); if (!o) return null;
        const add = xpOf(o), lv = CORE.levelFor(p.xp + add, 0, CFG);
        return { p, o, add, total: p.xp + add, lv };
      }).filter(Boolean).sort((a, b) => b.total - a.total);
      const lab = lv => lv.master ? "Madness Master" : lv.prestige ? `P${lv.prestige} ${lv.rank.name} · Lv ${lv.level}` : `Lv ${lv.level}`;
      const matched = new Set(rows.map(r => sameName(r.o.name)));
      const others = Object.values(runsByName).filter(o => !matched.has(sameName(o.name))).length;
      body = `<p class="xp-note">Real runs from speedrun.com, each scored as it stood on the day it was set. ${rows.length} League drivers have runs; ${others} speedrunners aren't in the League (or use a different name).</p>` +
        `<div class="tw"><table class="cx"><thead><tr><th>Driver</th><th class="num">League XP</th><th class="num">Speedrun XP</th><th class="num">Total</th><th>Now</th><th></th><th>With speedruns</th></tr></thead><tbody>` +
        rows.map(x => { const up = x.lv.prestige - x.p.lv.prestige;
          return `<tr><td>${who(x.p)}</td><td class="num">${x.p.xp.toLocaleString()}</td>` +
            `<td class="num sp">+${x.add.toLocaleString()}<small>${x.o.runs} runs · ${x.o.pbs} PBs · ${t3N(x.o)} top 3s · ${wrN(x.o)} WRs</small></td>` +
            `<td class="num tot">${x.total.toLocaleString()}</td><td><span class="lvx">${emblem(x.p.lv, 34)}${lab(x.p.lv)}</span></td><td class="arr">→</td>` +
            `<td><span class="lvx${up > 0 ? " up" : ""}">${emblem(x.lv, 34)}${lab(x.lv)}${up > 0 ? ` <b class="cxpup">+${up} prestige</b>` : ""}</span></td></tr>`; }).join("") +
        `</tbody></table></div>`;
      if (view === "B") {
        const all = [...L.P.values()].filter(p => !p.hidden).map(p => { const o = byName.get(sameName(p.src_name || p.name)); if (!o) return null; const xp = xpOf(o, "full"); return { p, o, xp, lvl: srLevel(xp), sr: srLv(xp) }; })
          .filter(Boolean).sort((a, b) => b.xp - a.xp);
        body = `<p class="xp-note">B: League prestige stays exactly as it is. Speedruns earn their own rank: 60 levels, then a speedrun prestige (15,000 speedrun XP each, 10 of them), with full amounts: ${esc(SCALES.full.label)}. The stopwatch shows next to the prestige badge.</p>` +
          `<div class="tw"><table class="cx"><thead><tr><th>Driver, as on the ladder</th><th class="num">Speedrun XP</th><th>Speedrun rank</th><th>League (unchanged)</th></tr></thead><tbody>` +
          all.map(x => `<tr><td><span class="lvx">${emblem(x.p.lv, 34)}${swP(x.sr.prestige, x.sr.level, 32)}${who(x.p, { noEmblem: true })}</span></td><td class="num sp">+${x.xp.toLocaleString()}<small>${x.o.runs} runs · ${x.o.pbs} PBs · ${t3N(x.o)} top 3s · ${wrN(x.o)} WRs</small></td>` +
            `<td><span class="lvx">${swP(x.sr.prestige, x.sr.level, 40)}<span>${x.sr.prestige ? `Speedrun P${x.sr.prestige} ${SR_P[x.sr.prestige][0]} · Lv ${x.sr.level}` : `Speedrun level ${x.sr.level}`}<small style="display:block;color:var(--dim);font-weight:500">${(xp => `${(xp % 15000).toLocaleString()} / 15,000 XP to the next speedrun prestige`)(x.xp)}</small></span></span></td>` +
            `<td><span class="lvx">${lab(x.p.lv)}</span></td></tr>`).join("") + `</tbody></table></div>` +
          `<h3 class="h3" style="margin-top:18px">Speedrun prestiges</h3><div class="sr-guide">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => `<div>${swP(i, i ? 60 : 42, 56)}<b>${i ? `P${i} ${SR_P[i][0]}` : "Levels 1–60"}</b></div>`).join("")}</div>`;
      }
    }
    sec.innerHTML = `<div class="sec-head"><h2>Combined XP</h2><p class="sub">Preview only: nobody's XP changes. A prestige is ${CORE.levelRules(CFG).perPrestige.toLocaleString()} XP.</p></div>` +
      `<div class="seg" role="group" aria-label="Idea"><button type="button" data-xpview="A" aria-pressed="${view === "A"}">A: Speedruns count towards prestige</button><button type="button" data-xpview="B" aria-pressed="${view === "B"}">B: A separate speedrun rank</button></div>` +
      (view === "A" ? `<div class="seg" role="group" aria-label="Speedrun XP">${Object.entries(SCALES).map(([k, v]) => `<button type="button" data-xpscale="${k}" aria-pressed="${k === scale}">${k === "full" ? "Full" : "A tenth"}: ${esc(v.label)}</button>`).join("")}</div>` : "") +
      `<div class="seg" role="group" aria-label="World records"><button type="button" data-xprule="beat" aria-pressed="${beatRule}">WR / top 3 only when you beat someone's time</button><button type="button" data-xprule="any" aria-pressed="${!beatRule}">Any WR / top 3 (first on an empty board counts)</button></div>` + body;
  }

  // wait for the League to load, then start
  const ready = setInterval(() => {
    if (typeof L === "undefined" || !L || !L.P || !L.P.size || !document.querySelector("#ladder-table tr")) return;
    clearInterval(ready); draw(); load().catch(e => { status = "Couldn't read speedrun.com: " + e.message; runsByName = null; draw(); });
  }, 400);
})();
