// ============================================================================
// ARCHIVAL V3 — Horizontal Monotone Hermite People-Presence Wave Timeline
// 100% generic: adapts automatically to ANY user's years, people & chapters!
// ============================================================================

import { pickColorForIndex } from "./storage.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const SEASONS = ["WINTER", "SPRING", "SUMMER", "FALL"];

export function buildDefaultChapters(years) {
  if (!years || !years.length) return [];
  const y0 = years[0], y1 = years[years.length - 1];
  const span = y1 - y0;
  if (span < 3) return [{ label: "MEMORIES", startYear: y0, endYear: y1 }];
  if (span < 8) {
    const mid = Math.floor((y0 + y1) / 2);
    return [
      { label: "EARLIER", startYear: y0, endYear: mid },
      { label: "RECENT", startYear: mid + 1, endYear: y1 }
    ];
  }
  const c1 = y0 + Math.floor(span * 0.35);
  const c2 = y0 + Math.floor(span * 0.70);
  return [
    { label: "EARLY YEARS", startYear: y0, endYear: c1 },
    { label: "MIDDLE YEARS", startYear: c1 + 1, endYear: c2 },
    { label: "RECENT YEARS", startYear: c2 + 1, endYear: y1 }
  ];
}

function computeMonotoneSlopes(xs, ys) {
  const n = xs.length;
  const m = new Float64Array(n);
  if (n < 2) return m;
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const h = Math.max(1e-5, xs[i + 1] - xs[i]);
    d[i] = (ys[i + 1] - ys[i]) / h;
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const h0 = Math.max(1e-5, xs[i] - xs[i - 1]);
      const h1 = Math.max(1e-5, xs[i + 1] - xs[i]);
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}

export function buildTimelineModel(photos, peopleRegistry, customChapters) {
  const validPhotos = (photos || []).filter((p) => p && p.year >= 1970 && p.year <= 2100);
  if (!validPhotos.length) return null;

  const yearSet = new Set(validPhotos.map((p) => p.year));
  const years = Array.from(yearSet).sort((a, b) => a - b);

  // Adaptive horizontal spacing: dense recent years get slightly more room than sparse early years
  const countsByYear = new Map();
  for (const p of validPhotos) countsByYear.set(p.year, (countsByYear.get(p.year) || 0) + 1);
  const avgCount = validPhotos.length / years.length;

  const yearBounds = [];
  let cursor = 0;
  const weights = years.map((yr) => ((countsByYear.get(yr) || 0) >= Math.max(4, avgCount * 0.35) ? 1.4 : 0.85));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < years.length; i++) {
    const w = weights[i] / totalW;
    yearBounds.push({ year: years[i], x0: cursor, x1: cursor + w, xCenter: cursor + w * 0.5 });
    cursor += w;
  }

  // Quarterly bins across every present year
  const bins = [];
  const binIdxMap = new Map();
  for (const yb of yearBounds) {
    for (let q = 1; q <= 4; q++) {
      const x = yb.x0 + ((q - 0.5) / 4) * (yb.x1 - yb.x0);
      binIdxMap.set(`${yb.year}|${q}`, bins.length);
      bins.push({ year: yb.year, quarter: q, x, season: SEASONS[q - 1], label: `${SEASONS[q - 1]} ${yb.year}` });
    }
  }

  // Discover active people names (from registry + photo tags)
  const personMap = new Map();
  for (let i = 0; i < (peopleRegistry || []).length; i++) {
    const p = peopleRegistry[i];
    if (!p || !p.name) continue;
    const nm = p.name.trim().toUpperCase();
    personMap.set(nm, {
      name: nm,
      color: p.color || pickColorForIndex(i),
      hardDropoff: !!p.hardDropoff
    });
  }
  let autoIdx = personMap.size;
  for (const ph of validPhotos) {
    for (const raw of ph.people || []) {
      const nm = String(raw || "").trim().toUpperCase();
      if (!nm) continue;
      if (!personMap.has(nm)) {
        personMap.set(nm, { name: nm, color: pickColorForIndex(autoIdx++), hardDropoff: false });
      }
    }
  }

  const binXs = bins.map((b) => b.x);
  const series = [];

  if (personMap.size > 0) {
    for (const meta of personMap.values()) {
      const vals = new Float64Array(bins.length);
      let total = 0;
      let lastNonZeroIdx = -1;
      for (const ph of validPhotos) {
        if ((ph.people || []).some((t) => String(t).trim().toUpperCase() === meta.name)) {
          const bi = binIdxMap.get(`${ph.year}|${ph.quarter || 2}`);
          if (bi !== undefined) {
            vals[bi] += 1;
            total++;
            if (bi > lastNonZeroIdx) lastNonZeroIdx = bi;
          }
        }
      }
      if (total <= 0) continue;

      // Gentle 3-tap smoothing so waves flow organically while preserving hard drop-off cliff!
      const smooth = new Float64Array(bins.length);
      for (let i = 0; i < bins.length; i++) {
        if (meta.hardDropoff && lastNonZeroIdx >= 0 && i > lastNonZeroIdx) {
          smooth[i] = 0;
          continue;
        }
        const prev = i > 0 ? vals[i - 1] : 0;
        const curr = vals[i];
        const next = (meta.hardDropoff && i === lastNonZeroIdx) ? curr * 0.8 : (i + 1 < bins.length ? vals[i + 1] : 0);
        smooth[i] = prev * 0.18 + curr * 0.64 + next * 0.18;
      }

      let peakVal = 0, peakIdx = 0;
      for (let i = 0; i < bins.length; i++) {
        if (smooth[i] > peakVal) { peakVal = smooth[i]; peakIdx = i; }
      }
      const cutoffX = meta.hardDropoff && lastNonZeroIdx >= 0 ? bins[lastNonZeroIdx].x : null;
      const slopes = computeMonotoneSlopes(binXs, smooth);
      series.push({
        name: meta.name,
        color: meta.color,
        values: Array.from(smooth),
        slopes: Array.from(slopes),
        total,
        peakVal,
        peakX: bins[peakIdx].x,
        peakYear: bins[peakIdx].year,
        cutoffX,
        hardDropoff: meta.hardDropoff
      });
    }
  }

  // Fallback: if user hasn't tagged any people yet, show a glowing TOTAL MEMORIES wave so timeline works immediately!
  if (!series.length) {
    const vals = new Float64Array(bins.length);
    for (const ph of validPhotos) {
      const bi = binIdxMap.get(`${ph.year}|${ph.quarter || 2}`);
      if (bi !== undefined) vals[bi] += 1;
    }
    const smooth = new Float64Array(bins.length);
    for (let i = 0; i < bins.length; i++) {
      smooth[i] = (i > 0 ? vals[i - 1] : 0) * 0.18 + vals[i] * 0.64 + (i + 1 < bins.length ? vals[i + 1] : 0) * 0.18;
    }
    let peakVal = 0, peakIdx = 0;
    for (let i = 0; i < bins.length; i++) {
      if (smooth[i] > peakVal) { peakVal = smooth[i]; peakIdx = i; }
    }
    series.push({
      name: "ALL MEMORIES",
      color: "#ffe9c4",
      values: Array.from(smooth),
      slopes: Array.from(computeMonotoneSlopes(binXs, smooth)),
      total: validPhotos.length,
      peakVal: Math.max(1, peakVal),
      peakX: bins[peakIdx].x,
      peakYear: bins[peakIdx].year,
      cutoffX: null,
      hardDropoff: false,
      isFallback: true
    });
  }

  series.sort((a, b) => b.total - a.total);
  const maxPeak = Math.max(1, ...series.map((s) => s.peakVal));

  // Map chapters to normalized [x0, x1] spans
  const chapters = customChapters && customChapters.length ? customChapters : buildDefaultChapters(years);
  const eraSpans = [];
  for (const ch of chapters) {
    const matching = yearBounds.filter((yb) => yb.year >= ch.startYear && yb.year <= ch.endYear);
    if (!matching.length) continue;
    eraSpans.push({
      label: String(ch.label || "").trim().toUpperCase(),
      x0: matching[0].x0,
      x1: matching[matching.length - 1].x1
    });
  }

  // Distribute every photo evenly across its year so hand-scrubbing smoothly flips through EVERY single photo!
  const yearBoundByYr = new Map(yearBounds.map((yb) => [yb.year, yb]));
  const photosByYr = new Map();
  for (let i = 0; i < validPhotos.length; i++) {
    const yr = validPhotos[i].year;
    if (!photosByYr.has(yr)) photosByYr.set(yr, []);
    photosByYr.get(yr).push(i);
  }
  const photoXs = new Array(validPhotos.length);
  for (const [yr, idxs] of photosByYr.entries()) {
    const yb = yearBoundByYr.get(yr) || yearBounds[0];
    const span = yb.x1 - yb.x0;
    for (let k = 0; k < idxs.length; k++) {
      const i = idxs[k];
      const ph = validPhotos[i];
      const dateFrac = ((Math.max(1, ph.month || 6) - 1) + (Math.max(1, ph.day || 15) - 1) / 31) / 12;
      const rankFrac = (k + 0.5) / Math.max(1, idxs.length);
      // Blend true calendar date with rank order so bursts/same-month photos still separate cleanly as you scrub!
      const frac = clamp(dateFrac * 0.55 + rankFrac * 0.45, 0.02, 0.98);
      photoXs[i] = clamp(yb.x0 + frac * span, 0.002, 0.998);
    }
  }

  return { years, yearBounds, bins, series, maxPeak, eraSpans, chapters, photos: validPhotos, photoXs };
}

export function evalWave(model, person, nx) {
  if (person.cutoffX !== null && nx > person.cutoffX) return 0;
  const bins = model.bins;
  const n = bins.length;
  if (!n) return 0;
  if (nx <= bins[0].x) return person.values[0];
  if (nx >= bins[n - 1].x) return person.values[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bins[mid].x <= nx) lo = mid; else hi = mid;
  }
  const x0 = bins[lo].x, x1 = bins[hi].x;
  const h = Math.max(1e-5, x1 - x0);
  const t = clamp((nx - x0) / h, 0, 1);
  const t2 = t * t, t3 = t2 * t;
  const v =
    (2 * t3 - 3 * t2 + 1) * person.values[lo] +
    (t3 - 2 * t2 + t) * h * person.slopes[lo] +
    (-2 * t3 + 3 * t2) * person.values[hi] +
    (t3 - t2) * h * person.slopes[hi];
  return Math.max(0, v);
}

export function yearAndChapterAtX(model, nx) {
  if (!model) return { year: 2026, chapter: "ARCHIVAL", season: "" };
  let year = model.years[0];
  for (const yb of model.yearBounds) {
    if (nx >= yb.x0 && nx <= yb.x1) { year = yb.year; break; }
    if (nx > yb.x1) year = yb.year;
  }
  let chapter = "";
  for (const es of model.eraSpans) {
    if (nx >= es.x0 && nx <= es.x1) { chapter = es.label; break; }
  }
  let season = "";
  let bestD = Infinity;
  for (const b of model.bins) {
    const d = Math.abs(b.x - nx);
    if (d < bestD) { bestD = d; season = b.season; }
  }
  return { year, chapter: chapter || "MEMORIES", season };
}

function hexToRgba(hex, a) {
  const s = (hex || "#ffe9c4").replace("#", "");
  const n = parseInt(s, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}

export function drawTimelineCanvas(canvas, model, state) {
  if (!canvas || !model) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = Math.max(10, canvas.clientWidth);
  const cssH = Math.max(10, canvas.clientHeight);
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = 12, padR = 12;
  const plotW = Math.max(20, cssW - padL - padR);
  const bandTop = 10;
  const plotTop = state.expanded ? 42 : 34;
  const plotBottom = cssH - 8;
  const plotH = Math.max(30, plotBottom - plotTop);

  const xOf = (nx) => padL + clamp(nx, 0, 1) * plotW;
  const yOf = (val) => {
    if (val <= 0) return plotBottom;
    return plotBottom - Math.pow(clamp(val / model.maxPeak, 0, 1), 0.76) * plotH;
  };

  // 1. Subtle Era Bands & Labels
  for (let i = 0; i < model.eraSpans.length; i++) {
    const es = model.eraSpans[i];
    const x0 = xOf(es.x0), x1 = xOf(es.x1);
    if (i % 2 === 1) {
      ctx.fillStyle = "rgba(255,255,255,0.015)";
      ctx.fillRect(x0, bandTop, x1 - x0, plotBottom - bandTop);
    }
    if (x1 - x0 >= 64) {
      ctx.fillStyle = "rgba(243,241,235,0.28)";
      ctx.font = "500 9px Manrope, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(es.label, (x0 + x1) * 0.5, bandTop + 9);
    }
    if (i > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, bandTop + 18);
      ctx.lineTo(x0, plotBottom);
      ctx.stroke();
    }
  }

  // Baseline
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, plotBottom);
  ctx.lineTo(cssW - padR, plotBottom);
  ctx.stroke();

  // 2. Highlight weights per person (Option A spotlight on active/isolated person)
  const isolated = state.isolatedPerson || "";
  const active = state.activePerson || "";
  const hlOf = (p) => {
    if (isolated) return p.name === isolated ? 1.0 : 0.08;
    if (state.showAllNames) return p.name === active ? 1.0 : 0.62;
    if (active && p.name === active) return 1.0;
    return state.expanded ? 0.30 : 0.20;
  };

  const ordered = [...model.series].sort((a, b) => hlOf(a) - hlOf(b) || b.peakVal - a.peakVal);
  const steps = Math.min(360, Math.max(160, Math.round(plotW / 2.5)));

  for (const person of ordered) {
    const hl = hlOf(person);
    const pts = [];
    let addedCut = false;
    for (let s = 0; s <= steps; s++) {
      const nx = s / steps;
      if (person.cutoffX !== null && !addedCut && nx >= person.cutoffX) {
        const cv = evalWave(model, person, person.cutoffX);
        const cx = xOf(person.cutoffX);
        pts.push([cx, yOf(cv), cv]);
        pts.push([cx, plotBottom, 0]);
        addedCut = true;
        if (nx === person.cutoffX) continue;
      }
      const v = evalWave(model, person, nx);
      pts.push([xOf(nx), yOf(v), v]);
    }

    // Fill
    const grad = ctx.createLinearGradient(0, yOf(person.peakVal), 0, plotBottom);
    grad.addColorStop(0, hexToRgba(person.color, lerp(0.03, 0.38, hl)));
    grad.addColorStop(1, hexToRgba(person.color, 0.005));
    ctx.beginPath();
    ctx.moveTo(pts[0][0], plotBottom);
    for (const pt of pts) ctx.lineTo(pt[0], pt[1]);
    ctx.lineTo(pts[pts.length - 1][0], plotBottom);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Glowing Ridge Stroke
    ctx.save();
    ctx.strokeStyle = hexToRgba(person.color, lerp(0.18, 0.98, hl));
    ctx.lineWidth = lerp(1.1, 2.8, hl);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (hl > 0.55) {
      ctx.shadowColor = hexToRgba(person.color, 0.72);
      ctx.shadowBlur = 12 * hl;
    }
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < pts.length; i++) {
      const [px, py, v] = pts[i];
      const pv = i > 0 ? pts[i - 1][2] : 0;
      const nv = i + 1 < pts.length ? pts[i + 1][2] : 0;
      if (v > 0.04 || pv > 0.04 || nv > 0.04) {
        if (!pen) { ctx.moveTo(px, py); pen = true; }
        else ctx.lineTo(px, py);
      } else pen = false;
    }
    ctx.stroke();
    ctx.restore();
  }

  // 3. Vertical Playhead Laser & Intersection Beads
  const playX = clamp(state.playX || 0, 0, 1);
  const px = xOf(playX);
  const wash = ctx.createLinearGradient(px - 24, 0, px + 24, 0);
  wash.addColorStop(0, "rgba(255,233,196,0)");
  wash.addColorStop(0.5, "rgba(255,233,196,0.12)");
  wash.addColorStop(1, "rgba(255,233,196,0)");
  ctx.fillStyle = wash;
  ctx.fillRect(px - 24, bandTop + 18, 48, plotBottom - (bandTop + 18));

  ctx.strokeStyle = "rgba(255,238,210,0.88)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(px, bandTop + 18);
  ctx.lineTo(px, plotBottom);
  ctx.stroke();

  ctx.fillStyle = "#ffe9c4";
  ctx.beginPath();
  ctx.arc(px, bandTop + 18, 3, 0, Math.PI * 2);
  ctx.fill();

  for (const p of model.series) {
    const hl = hlOf(p);
    if (hl < 0.45) continue;
    const v = evalWave(model, p, playX);
    if (v <= 0.1) continue;
    const by = yOf(v);
    ctx.save();
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(px, by, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#050506";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Crisp Peak Name Pills (Option A spotlight OR all stacked cleanly when Show All Names is ON!)
  const pillTargets = state.showAllNames
    ? model.series.filter((p) => !isolated || p.name === isolated).slice(0, 12)
    : model.series.filter((p) => p.name === (isolated || active));

  const placed = [];
  ctx.font = "600 9.5px Manrope, sans-serif";
  for (const p of pillTargets) {
    const label = p.name;
    const tw = ctx.measureText(label).width;
    const pw = tw + 18;
    const ph = 20;
    const cx = clamp(xOf(p.peakX), padL + pw * 0.5 + 4, cssW - padR - pw * 0.5 - 4);
    let cy = Math.max(bandTop + 28, yOf(p.peakVal) - 18);

    // Avoid pill overlaps
    for (let iter = 0; iter < 6; iter++) {
      let bump = false;
      for (const o of placed) {
        if (Math.abs(cx - o.cx) < (pw + o.pw) * 0.5 + 6 && Math.abs(cy - o.cy) < (ph + o.ph) * 0.5 + 5) {
          cy = Math.max(bandTop + 24, o.cy - ph - 5);
          bump = true;
        }
      }
      if (!bump) break;
    }
    placed.push({ cx, cy, pw, ph });

    const r = ph * 0.5;
    ctx.save();
    ctx.fillStyle = "rgba(8,9,14,0.92)";
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 1.3;
    ctx.shadowColor = hexToRgba(p.color, 0.55);
    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.5, cy - ph * 0.5, pw, ph, r);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = p.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, cy + 0.5);
  }
}
