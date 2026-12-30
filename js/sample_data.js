// ============================================================================
// ARCHIVAL V3 — 100% Synthetic Procedural Demo Timeline (ZERO Personal Data!)
// Lets visitors experience the 3D particles & glowing waves in 0.5 seconds.
// ============================================================================

import { formatDateLabel } from "./importer.js";

function mulberry32(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Paint a lush, luminous synthetic memory scene on canvas (golden sunset, starry camp, coastal glow, etc.)
function paintSyntheticMemory(seed, primaryHex, secondaryHex, mood) {
  const w = 512, h = 512;
  const can = document.createElement("canvas");
  can.width = w;
  can.height = h;
  const ctx = can.getContext("2d");
  const rng = mulberry32(seed);

  // Deep atmospheric sky/backdrop
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.44, 24, w * 0.5, h * 0.5, w * 0.62);
  bg.addColorStop(0, primaryHex);
  bg.addColorStop(0.45, secondaryHex);
  bg.addColorStop(1, "#07080d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Warm dreamy bokeh / horizon light layers
  for (let i = 0; i < 28; i++) {
    const x = 60 + rng() * (w - 120);
    const y = 70 + rng() * (h - 140);
    const r = 18 + rng() * 90;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? "rgba(255,244,224,0.34)" : `${primaryHex}55`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sculptural luminous cinema lightscape so 3D particle relief looks gallery-grade!
  ctx.save();
  if (mood === "pet") {
    // Golden hour sunlit meadow with warm sun flare & soft horizon grasses
    const sun = ctx.createRadialGradient(w * 0.5, h * 0.44, 12, w * 0.5, h * 0.44, 175);
    sun.addColorStop(0, "rgba(255, 246, 212, 0.96)");
    sun.addColorStop(0.35, "rgba(245, 184, 65, 0.72)");
    sun.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.44, 175, 0, Math.PI * 2);
    ctx.fill();
    // Rolling golden hill horizon
    ctx.fillStyle = "rgba(255, 204, 108, 0.46)";
    ctx.beginPath();
    ctx.moveTo(20, h * 0.78);
    ctx.quadraticCurveTo(w * 0.34, h * 0.56, w * 0.58, h * 0.64);
    ctx.quadraticCurveTo(w * 0.80, h * 0.70, w - 20, h * 0.58);
    ctx.lineTo(w - 20, h * 0.82);
    ctx.lineTo(20, h * 0.82);
    ctx.closePath();
    ctx.fill();
  } else if (mood === "couple") {
    // Romantic rose-gold twilight horizon reflected across calm coastal water
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.46, 16, w * 0.5, h * 0.46, 210);
    glow.addColorStop(0, "rgba(255, 240, 236, 0.94)");
    glow.addColorStop(0.38, "rgba(255, 143, 163, 0.72)");
    glow.addColorStop(0.72, "rgba(185, 80, 128, 0.32)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.46, 210, 0, Math.PI * 2);
    ctx.fill();
    // Shimmering water reflection bands
    for (let k = 0; k < 14; k++) {
      const yy = h * 0.56 + k * 11;
      const ww = (180 - k * 10) * (0.7 + rng() * 0.4);
      ctx.fillStyle = `rgba(255, 214, 224, ${(0.52 - k * 0.03).toFixed(2)})`;
      ctx.fillRect(w * 0.5 - ww * 0.5, yy, ww, 3.2);
    }
  } else if (mood === "mountains") {
    // Glowing layered twilight mountain ridge + luminous moon/sun disc
    ctx.fillStyle = "rgba(255, 238, 206, 0.94)";
    ctx.beginPath();
    ctx.arc(w * 0.54, h * 0.35, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 210, 168, 0.52)";
    ctx.beginPath();
    ctx.moveTo(35, h * 0.76);
    ctx.lineTo(w * 0.30, h * 0.46);
    ctx.lineTo(w * 0.52, h * 0.62);
    ctx.lineTo(w * 0.75, h * 0.42);
    ctx.lineTo(w - 35, h * 0.76);
    ctx.closePath();
    ctx.fill();
  } else {
    // Atmospheric starry nebula & warm lantern bokeh constellation
    for (let k = 0; k < 7; k++) {
      const lx = w * (0.24 + rng() * 0.52);
      const ly = h * (0.28 + rng() * 0.42);
      const lr = 34 + rng() * 44;
      const lg = ctx.createRadialGradient(lx, ly, 4, lx, ly, lr);
      lg.addColorStop(0, "rgba(255, 246, 228, 0.90)");
      lg.addColorStop(0.5, `${primaryHex}88`);
      lg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Crisp subtle film sparkle
  for (let i = 0; i < 65; i++) {
    ctx.fillStyle = `rgba(255, 248, 236, ${(0.25 + rng() * 0.55).toFixed(2)})`;
    const r = 1 + rng() * 2.4;
    ctx.beginPath();
    ctx.arc(70 + rng() * (w - 140), 70 + rng() * (h - 140), r, 0, Math.PI * 2);
    ctx.fill();
  }

  return can.toDataURL("image/jpeg", 0.86);
}

export function buildDemoDataset() {
  const people = [
    { id: "demo_dog", name: "CHILDHOOD DOG", color: "#f5b841", hardDropoff: true, avatar: "" },
    { id: "demo_bestie", name: "BEST FRIEND", color: "#ffb84d", hardDropoff: false, avatar: "" },
    { id: "demo_mom", name: "MOM", color: "#ff9e6d", hardDropoff: false, avatar: "" },
    { id: "demo_crew", name: "COLLEGE CREW", color: "#5ce1e6", hardDropoff: false, avatar: "" },
    { id: "demo_sibling", name: "SIBLING", color: "#b98aff", hardDropoff: false, avatar: "" },
    { id: "demo_partner", name: "PARTNER", color: "#ff8fa3", hardDropoff: false, avatar: "" }
  ];

  const chapters = [
    { label: "EARLY YEARS", startYear: 2012, endYear: 2015 },
    { label: "HIGH SCHOOL", startYear: 2016, endYear: 2019 },
    { label: "COLLEGE", startYear: 2020, endYear: 2023 },
    { label: "NEW CHAPTER", startYear: 2024, endYear: 2026 }
  ];

  const scenes = {
    "CHILDHOOD DOG": [
      paintSyntheticMemory(101, "#f5b841", "#6b4714", "pet"),
      paintSyntheticMemory(102, "#ffd27a", "#5c3d16", "pet")
    ],
    "BEST FRIEND": [
      paintSyntheticMemory(201, "#ffb84d", "#5a321a", "friends"),
      paintSyntheticMemory(202, "#f59e0b", "#2d3b5c", "mountains")
    ],
    "MOM": [
      paintSyntheticMemory(301, "#ff9e6d", "#4b2638", "friends"),
      paintSyntheticMemory(302, "#fca5a5", "#3a2534", "mountains")
    ],
    "COLLEGE CREW": [
      paintSyntheticMemory(401, "#5ce1e6", "#1c3858", "friends"),
      paintSyntheticMemory(402, "#6ea8ff", "#1f2b4d", "mountains")
    ],
    "SIBLING": [
      paintSyntheticMemory(501, "#b98aff", "#32204f", "friends")
    ],
    "PARTNER": [
      paintSyntheticMemory(601, "#ff8fa3", "#562038", "couple"),
      paintSyntheticMemory(602, "#fb7185", "#4c2235", "couple"),
      paintSyntheticMemory(603, "#fda4af", "#3d1e32", "couple")
    ]
  };

  // Assign circular mini avatars to demo people cards
  for (const p of people) {
    p.avatar = scenes[p.name][0];
  }

  // Synthesize rich seasonal counts (exact bell/story curves so the demo immediately shows the emotional storytelling power!)
  const schedules = [
    { name: "CHILDHOOD DOG", counts: [
      [2012,2,4],[2012,3,6],[2012,4,8],
      [2013,1,9],[2013,2,11],[2013,3,13],[2013,4,14],
      [2014,1,15],[2014,2,17],[2014,3,19],[2014,4,20],
      [2015,1,21],[2015,2,23],[2015,3,24],[2015,4,25],
      [2016,1,26],[2016,2,28],[2016,3,27],[2016,4,26],
      [2017,1,25],[2017,2,24],[2017,3,22],[2017,4,20],
      [2018,1,18]
    ]},
    { name: "BEST FRIEND", counts: [
      [2016,2,5],[2016,3,10],[2016,4,14],
      [2017,1,18],[2017,2,24],[2017,3,30],[2017,4,36],
      [2018,1,42],[2018,2,48],[2018,3,52],[2018,4,56],
      [2019,1,60],[2019,2,64],[2019,3,48],[2019,4,32],
      [2020,1,18],[2020,2,10],[2020,3,6],[2021,2,4]
    ]},
    { name: "MOM", counts: [
      [2012,2,6],[2012,3,8],[2012,4,10],[2013,1,8],[2013,2,9],[2013,3,10],[2013,4,12],
      [2014,1,9],[2014,2,10],[2014,3,11],[2014,4,14],[2015,1,10],[2015,2,11],[2015,3,12],[2015,4,14],
      [2016,1,10],[2016,2,12],[2016,3,13],[2016,4,15],[2017,1,11],[2017,2,12],[2017,3,14],[2017,4,16],
      [2018,1,12],[2018,2,13],[2018,3,14],[2018,4,17],[2019,1,12],[2019,2,14],[2019,3,15],[2019,4,18],
      [2020,1,13],[2020,2,14],[2020,3,16],[2020,4,19],[2021,1,14],[2021,2,15],[2021,3,17],[2021,4,20],
      [2022,1,15],[2022,2,16],[2022,3,18],[2022,4,22],[2023,1,16],[2023,2,18],[2023,3,20],[2023,4,24],
      [2024,1,17],[2024,2,18],[2024,3,20],[2024,4,24],[2025,1,16],[2025,2,17],[2025,3,19],[2025,4,22],[2026,1,18]
    ]},
    { name: "SIBLING", counts: [
      [2013,2,5],[2013,3,7],[2013,4,9],[2014,2,7],[2014,3,9],[2014,4,11],
      [2015,2,9],[2015,3,10],[2015,4,12],[2016,2,9],[2016,3,11],[2016,4,13],
      [2017,2,11],[2017,3,12],[2017,4,14],[2018,2,11],[2018,3,13],[2018,4,14],
      [2019,2,13],[2019,3,15],[2019,4,16],[2020,2,12],[2020,3,14],[2020,4,15],
      [2021,2,14],[2021,3,16],[2021,4,18],[2022,2,14],[2022,3,16],[2022,4,17],
      [2023,2,16],[2023,3,18],[2023,4,18],[2024,2,14],[2024,3,15],[2024,4,16],
      [2025,2,13],[2025,3,14],[2025,4,15]
    ]},
    { name: "COLLEGE CREW", counts: [
      [2020,3,14],[2020,4,22],
      [2021,1,28],[2021,2,34],[2021,3,38],[2021,4,42],
      [2022,1,44],[2022,2,48],[2022,3,44],[2022,4,40],
      [2023,1,38],[2023,2,42],[2023,3,32],[2023,4,24],
      [2024,1,18],[2024,2,14],[2024,4,10],[2025,2,8]
    ]},
    { name: "PARTNER", counts: [
      [2023,3,14],[2023,4,38],
      [2024,1,74],[2024,2,118],[2024,3,106],[2024,4,112],
      [2025,1,92],[2025,2,98],[2025,3,86],[2025,4,94],
      [2026,1,84]
    ]}
  ];

  const photos = [];
  let seq = 0;
  for (const sc of schedules) {
    const imgs = scenes[sc.name];
    for (const [yr, q, cnt] of sc.counts) {
      const month = (q - 1) * 3 + 2;
      for (let k = 0; k < cnt; k++) {
        const day = 1 + ((k * 7 + seq) % 27);
        const dt = new Date(yr, month - 1, day, 12, 0, 0);
        photos.push({
          id: `demo_${seq++}`,
          name: `demo_${yr}_q${q}_${k}.jpg`,
          year: yr,
          month,
          day,
          quarter: q,
          timestamp: dt.getTime(),
          dateLabel: formatDateLabel(yr, month, day),
          people: [sc.name],
          album: "DEMO",
          source: "demo",
          imageUrl: imgs[(yr + q + k) % imgs.length],
          previewBlob: null,
          thumbBlob: null
        });
      }
    }
  }

  photos.sort((a, b) => a.timestamp - b.timestamp);
  return { photos, people, chapters, isDemo: true };
}
