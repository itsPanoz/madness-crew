// The Madness Crew. Since 2026-12-12 organisers add and remove crew members on the League page
// (Organiser > Drivers > Crew), saved in the league database. The list below is only used if the
// database can't be reached. Names as on speedrun.com or the League (capitals don't matter).
window.CREW = {
  name: "Madness Crew",
  members: [
    "TigerHawk",
    "dading",
    "PhFoxy",
    "MadManMammoth",
    "xVJx",
    "jNoctal",
    "SweetPieCynthia",
    "fatiyesman",
    "KcRobin",
    "ScaredOwnage",
    "chargerbandit",
    "Mazik",
    "Swaggles",
    "SimonMV",
    "TacoTE",
    "EndlessSummer",
    "Blurdecai",
    "AardappelMASTER",
  ],
  // points for 1st, 2nd, 3rd ... on every board; any place after the last gets pointsAfter (1 for submitting, Panoz 2026-12-31)
  points: [15, 12, 10, 8, 7, 6, 5, 4, 3, 2],
  pointsAfter: 1,
  // full-game boards score their points times this (one run covers many races)
  fullGame: {
    "wkprgv2r": 3, // All Races
    "7kj7pzk3": 2, // All Blitz Races
    "xk99ggk0": 2, // All Checkpoint Races
    "z2796od0": 2, // All Circuit Races
  },
  fullGameOther: 2, // any full-game board added later
};
// the crew list from the league database: an array of names, or null if it couldn't be read
window.CREW.load = () => fetch("https://lrcesbkndpwrfpnbvsxv.supabase.co/rest/v1/crew_members?select=name", {
  headers: { apikey: "sb_publishable_65rdjdR-Sd-MA226_-1SuQ_VPtfmG2k", Authorization: "Bearer sb_publishable_65rdjdR-Sd-MA226_-1SuQ_VPtfmG2k" },
}).then(r => r.ok ? r.json() : null).then(rows => Array.isArray(rows) ? rows.map(r => r.name) : null).catch(() => null);
// swap a page's crew set for the database list (keeps the list above if the database had nothing)
window.CREW.apply = (set, names) => { if (!names) return false; set.clear(); for (const n of names) set.add(String(n).toLowerCase()); return true; };
