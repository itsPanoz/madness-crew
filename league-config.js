// Madness Crew League settings: edit this file on GitHub to change them.
// Until supabaseUrl and supabaseKey are filled in, the League page runs on made-up demo data
// that only lives in your own browser (see LEAGUE-SETUP.md for connecting it).
window.LEAGUE = {
  // Supabase > Project Settings > API: "Project URL" and the "anon public" key (safe to publish)
  supabaseUrl: "https://lrcesbkndpwrfpnbvsxv.supabase.co",
  supabaseKey: "sb_publishable_65rdjdR-Sd-MA226_-1SuQ_VPtfmG2k", // public (publishable) key - never the secret/service_role one

  // what the race report form offers
  historyXp: true,     // true: the Challonge races and tournaments give XP again (Robin 2026-10-22; false = everyone from level 1)
  rivalMinRaces: 10,   // races together before someone can be your Rival
  cities: ["Chicago", "Madness City", "Moronville", "Archipelago", "Super Squeeze", "Other"],
  // the races you can pick when reporting a Circuit, Checkpoint or Blitz race, by city and mode. Stock
  // Chicago has 10 Blitz, 10 Circuit and 12 Checkpoint (3 per season). Rename them to match the game,
  // or add a city's list; "Other" in the report box always lets you type any race name.
  raceList: {
    Chicago: {
      Blitz: ["Blitz 1", "Blitz 2", "Blitz 3", "Blitz 4", "Blitz 5", "Blitz 6", "Blitz 7", "Blitz 8", "Blitz 9", "Blitz 10"],
      Circuit: ["Circuit 1", "Circuit 2", "Circuit 3", "Circuit 4", "Circuit 5", "Circuit 6", "Circuit 7", "Circuit 8", "Circuit 9", "Circuit 10"],
      Checkpoint: {
        Spring: ["Spring 1", "Spring 2", "Spring 3"], Summer: ["Summer 1", "Summer 2", "Summer 3"],
        Fall: ["Fall 1", "Fall 2", "Fall 3"], Winter: ["Winter 1", "Winter 2", "Winter 3"],
      },
    },
  },
  modes: ["Circuit", "Checkpoint", "Blitz", "Cops & Robbers"],

  // the games on the League (Robby 2026-12-12): each race has a game, and each game its own ratings.
  // "place" is what the report box calls the city field; MTM races are named by their track.
  games: {
    mm1: { short: "MM1", name: "Midtown Madness" }, // uses cities, modes and raceList above
    mm2: {
      short: "MM2", name: "Midtown Madness 2", place: "City",
      cities: ["San Francisco", "London", "Other"],
      modes: ["Circuit", "Checkpoint", "Blitz", "Cops & Robbers", "Crash Course"],
      raceList: {
        "San Francisco": { "Blitz": ["Ignorance Is Blitz", "Hold On Tight", "Wrong Way!", "Golden Race", "Presidio Push", "Amazing Grace", "Lombard Lunacy", "Embarca-dare-o", "Telegraph Turnaround", "Coit Nightmare"], "Checkpoint": ["Racing 101", "Deck The Hall", "Golden Hour", "City Tour", "Foggy Memory", "Park & Ride", "The Hills Are Alive", "Lookout!", "Wanted!", "After Hours", "Full Speed Ahead", "Panoz Pressure"], "Circuit": ["Take It Easy", "Hang Time", "Gimme SOMA", "Wind It Up", "Midtown Mayhem", "Chinatown", "Presidio!", "Square Dancing", "Circuit Breaker", "Floor It!"], "Crash Course": ["Frequent Flyer", "Hit or Miss", "Turn it Up!", "Midterm 1", "Brake Dancing", "The Heat is On", "Bonnie & Collide", "Midterm 2", "Keep it Clean", "About Face", "Straight, With Chaser", "Midterm 3", "Final Exam"] },
        "London": { "Blitz": ["London's Calling", "Embank On It", "Tower Tour", "Hyde And Go Seek", "Going Underground", "Battle of Trafalgar", "Crosstown Sprint", "Alley Cats", "Midnight Mash", "Five-Ring Circus"], "Checkpoint": ["Top Of The Morning", "Bridge Bash", "Through The Park", "V & A Visit", "South Bank Brawl", "River Thames Run", "Circuit Within", "Check This!", "Splish Splash", "Cut It Short", "Dizzy Driving", "Foggy, Foggy Night"], "Circuit": ["Mini Race", "Round Westminster", "View From Two Bridges", "Parks But No Parking", "City Circuit", "Underground", "London Run", "Gimme Some Royalties", "Soho Mojo", "Zany Zigzag"], "Crash Course": ["London Leap", "Cutting Corners", "The Weaver's Tale", "Midterm 1", "The Knowledge", "Round You'll Go", "Follow That Car!", "Midterm 2", "Give Me A Brake!", "River Dancing", "Artful Dodging", "Midterm 3", "Final Exam"] }
      },
      cars: ["Audi TT", "Aston Martin DB7", "Mini Cooper", "New Beetle", "VW Dune Buggy", "London Cab", "Land Rover", "Freightliner", "Ford F-350", "Double-decker Bus", "City Bus",
        "Mustang GT", "Mustang Fastback", "Cadillac Eldorado", "Panoz Roadster", "Panoz GTR-1"],
    },
    // Midtown Madness World (mmworld.cc, Panoz 2026-12-31): the browser remake of MM2 with Chicago added.
    // Its races and cars are MM2's (raceList filled in below); no Madness HUD, so races go in with Report a race.
    mmw: {
      short: "MMW", name: "Midtown Madness World", place: "City",
      cities: ["San Francisco", "London", "Chicago", "Other"],
      modes: ["Circuit", "Checkpoint", "Blitz", "Cops & Robbers"],
      raceList: {},
      cars: [],
    },
    mtm1: {
      short: "MTM1", name: "Monster Truck Madness", place: "Track",
      cities: ["B.C. Place", "Indiana State Fairgrounds", "RCA Dome", "Tacoma Dome", "Trans World Dome", "A Crazy Eight", "Canyon Adventure", "Mud Pies",
        "Round and Round", "Winding Way", "Arizona", "Highlands Rally", "Yucatan Adventure", "Other"],
      modes: ["Circuit", "Rally"],
      cars: [],
    },
    mtm2: {
      short: "MTM2", name: "Monster Truck Madness 2", place: "Track",
      cities: ["Farm Road 29", "The Heights", "The Graveyard", "Scrapyard Run", "Crazy '98", "Sidewinder Canyon", "Torture Pit", "Voodoo Island", "The Excavation",
        "Tinhorn Junction", "Breakneck Ridge", "Tumbleweed Flats", "Other"],
      modes: ["Circuit", "Rally", "Summit Rumble"],
      split: "Summit Rumble", splitLabel: "Rumbles", splitShort: "Rumbles", // rated apart from racing, like Cops & Robbers in MM1 / MM2
      cars: [],
    },
  },

  // XP for every counted race
  xp: {
    finish: 100,      // finishing a race
    dnf: 40,          // starting but not finishing
    perBeaten: 25,    // for every driver you finish ahead of
    win: 150,         // winning (on top of the above)
    podium: 50,       // 2nd or 3rd in a field of 3 or more
    firstOfDay: 100,  // your first race of the day
    matchWin: 100,    // winning a bracket / round robin / Swiss match
    tournament: [1000, 600, 400, 250], // finishing a tournament 1st, 2nd, 3rd, 4th
    tournamentEntry: 150,              // finishing a tournament anywhere else
  },

  // levels: 60 levels sharing a fixed prestigeXp along the curve levelBase + levelStep x L (Panoz 2026-12-30, option B:
  // quick early levels, 50-60 are a grind). 24,516 XP a prestige, roughly 80 races, the same as before, so nobody's
  // prestige moved when the 55 levels became 60.
  // 20 prestiges, automatic, then Madness Master levels every masterStep.
  maxLevel: 60, prestigeXp: 24516, levelBase: 40, levelStep: 16, maxPrestige: 20, masterStep: 5000,

  // season points from tournament places (1st, 2nd, ...); everyone else who finished gets seasonEntry
  seasonPoints: [100, 80, 65, 55, 45, 40, 35, 30],
  seasonEntry: 10,

  // a driver needs this many counted races before they get a place on the rating ladder
  ladderMinRaces: 3,
};
// MMW uses MM2's San Francisco and London races and cars, and MM1's Chicago races
(function (L) { const w = L.games.mmw, m2 = L.games.mm2; if (!w || !m2) return;
  w.raceList = Object.assign({}, m2.raceList, L.raceList && L.raceList.Chicago ? { Chicago: L.raceList.Chicago } : {});
  w.cars = m2.cars.slice(); })(window.LEAGUE);
