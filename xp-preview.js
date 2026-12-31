// Combined XP preview (Panoz 2026-12-30). Only loads with league.html?combinedxp, and only shows the person viewing it:
// it changes nobody's XP. It reads every verified run on speedrun.com for the four games, replays them in date order to
// work out what each run was worth on the day it was set (a new PB, a top 3, a world record), then shows each League
// driver's XP with and without speedruns.
(() => {
  const API = "https://www.speedrun.com/api/v1";
  const GAMES_SR = [["mm1", "9d33e0dl", "MM1"], ["mm2", "o1yq5vdq", "MM2"], ["mtm1", "m1zjmz36", "MTM1"], ["mtm2", "46wn0l6r", "MTM2"]];
  const SCALES = { full: { run: 50, pb: 100, top3: 250, wr: 500, label: "+50 a run, +100 a PB, +250 a top 3, +500 a WR" },
                   tenth: { run: 5, pb: 10, top3: 25, wr: 50, label: "+5 a run, +10 a PB, +25 a top 3, +50 a WR" } };
  const CACHE = "madness-xp-preview-v1";
  let scale = "full", runsByName = null, status = "";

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
        const k = n.toLowerCase(), o = tally[k] || (tally[k] = { name: n, runs: 0, pbs: 0, top3: 0, wrs: 0 });
        o.runs++;
        const prev = best.get(k);
        if (prev != null && r.t >= prev) continue; // not a PB: only the run counts
        let place = 1; for (const [who, t] of best) if (who !== k && t < r.t) place++;
        best.set(k, r.t);
        o.pbs++;
        if (place === 1) o.wrs++; else if (place <= 3) o.top3++;
      }
    }
    return tally;
  }
  const xpOf = o => { const S = SCALES[scale]; return o.runs * S.run + o.pbs * S.pb + o.top3 * S.top3 + o.wrs * S.wr; };

  async function load() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE) || "null");
      if (c && Date.now() - c.at < 6 * 3600e3) { runsByName = c.tally; draw(); return; }
    } catch (e) { /* no cache */ }
    const all = {};
    for (const [, id, label] of GAMES_SR) {
      const tally = replay(await gameRuns(id, label));
      for (const [k, o] of Object.entries(tally)) {
        const a = all[k] || (all[k] = { name: o.name, runs: 0, pbs: 0, top3: 0, wrs: 0 });
        a.runs += o.runs; a.pbs += o.pbs; a.top3 += o.top3; a.wrs += o.wrs;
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
        #xp-preview .xp-note{margin:0 0 10px;color:var(--dim)} #xp-preview .seg{margin:6px 0 12px}`;
      document.head.appendChild(st);
      sec.addEventListener("click", e => { const b = e.target.closest("[data-xpscale]"); if (b) { scale = b.dataset.xpscale; draw(); } });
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
            `<td class="num sp">+${x.add.toLocaleString()}<small>${x.o.runs} runs · ${x.o.pbs} PBs · ${x.o.top3} top 3s · ${x.o.wrs} WRs</small></td>` +
            `<td class="num tot">${x.total.toLocaleString()}</td><td><span class="lvx">${emblem(x.p.lv, 34)}${lab(x.p.lv)}</span></td><td class="arr">→</td>` +
            `<td><span class="lvx${up > 0 ? " up" : ""}">${emblem(x.lv, 34)}${lab(x.lv)}${up > 0 ? ` <b class="cxpup">+${up} prestige</b>` : ""}</span></td></tr>`; }).join("") +
        `</tbody></table></div>`;
    }
    sec.innerHTML = `<div class="sec-head"><h2>Combined XP</h2><p class="sub">Preview only: nobody's XP changes. A prestige is ${CORE.levelRules(CFG).perPrestige.toLocaleString()} XP.</p></div>` +
      `<div class="seg" role="group" aria-label="Speedrun XP">${Object.entries(SCALES).map(([k, v]) => `<button type="button" data-xpscale="${k}" aria-pressed="${k === scale}">${k === "full" ? "Full" : "A tenth"}: ${esc(v.label)}</button>`).join("")}</div>` + body;
  }

  // wait for the League to load, then start
  const ready = setInterval(() => {
    if (typeof L === "undefined" || !L || !L.P || !L.P.size || !document.querySelector("#ladder-table tr")) return;
    clearInterval(ready); draw(); load().catch(e => { status = "Couldn't read speedrun.com: " + e.message; runsByName = null; draw(); });
  }, 400);
})();
