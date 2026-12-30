// ============================================================================
// ARCHIVAL V3 — 1-Click 9:16 Instagram Story Timeline PNG Exporter
// Lets every visitor save and share their own glowing life timeline card!
// ============================================================================

import { evalWave } from "./timeline.js";

function hexRgba(hex, a) {
  const s = (hex || "#ffe9c4").replace("#", "");
  const n = parseInt(s, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function exportTimelineStoryPng(model) {
  if (!model || !model.series.length) return;
  const W = 1080, H = 1920;
  const can = document.createElement("canvas");
  can.width = W;
  can.height = H;
  const ctx = can.getContext("2d");

  // Pure obsidian background + warm center ambient glow
  ctx.fillStyle = "#050506";
  ctx.fillRect(0, 0, W, H);
  const topPerson = model.series[0];
  const amb = ctx.createRadialGradient(W * 0.56, H * 0.56, 0, W * 0.56, H * 0.56, 680);
  amb.addColorStop(0, hexRgba(topPerson.color, 0.12));
  amb.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = amb;
  ctx.fillRect(0, 0, W, H);

  // Header
  const y0 = model.years[0], y1 = model.years[model.years.length - 1];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(243,241,235,0.34)";
  ctx.font = "500 18px Manrope, -apple-system, sans-serif";
  ctx.fillText("A R C H I V A L", W / 2, 170);

  ctx.fillStyle = "rgba(243,241,235,0.50)";
  ctx.font = "500 22px Manrope, -apple-system, sans-serif";
  ctx.fillText(`${y0} — ${y1}`, W / 2, 310);

  ctx.fillStyle = "#f4f2ec";
  ctx.font = "200 54px Manrope, -apple-system, sans-serif";
  ctx.fillText("THE PEOPLE IN MY LIFE", W / 2, 386);

  // Horizontal Wave Plot
  const padL = 70, padR = 70;
  const plotW = W - padL - padR;
  const bandTop = 620, plotTop = 740, plotBottom = 1480;
  const plotH = plotBottom - plotTop;
  const xOf = (nx) => padL + nx * plotW;
  const yOf = (v) => (v <= 0 ? plotBottom : plotBottom - Math.pow(Math.min(1, v / model.maxPeak), 0.76) * plotH);

  // Era spans
  for (let i = 0; i < model.eraSpans.length; i++) {
    const es = model.eraSpans[i];
    const sx0 = xOf(es.x0), sx1 = xOf(es.x1);
    if (i % 2 === 1) {
      ctx.fillStyle = "rgba(255,255,255,0.015)";
      ctx.fillRect(sx0, bandTop, sx1 - sx0, plotBottom - bandTop);
    }
    if (sx1 - sx0 > 95) {
      ctx.fillStyle = "rgba(243,241,235,0.32)";
      ctx.font = "500 15px Manrope, sans-serif";
      ctx.fillText(es.label, (sx0 + sx1) * 0.5, bandTop + 20);
    }
    if (i > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx0, bandTop + 38);
      ctx.lineTo(sx0, plotBottom);
      ctx.stroke();
    }
  }

  // Baseline
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(padL, plotBottom);
  ctx.lineTo(W - padR, plotBottom);
  ctx.stroke();

  // Waves
  const steps = 360;
  for (const person of [...model.series].reverse()) {
    const pts = [];
    let addedCut = false;
    for (let s = 0; s <= steps; s++) {
      const nx = s / steps;
      if (person.cutoffX !== null && !addedCut && nx >= person.cutoffX) {
        const cv = evalWave(model, person, person.cutoffX);
        pts.push([xOf(person.cutoffX), yOf(cv), cv]);
        pts.push([xOf(person.cutoffX), plotBottom, 0]);
        addedCut = true;
        if (nx === person.cutoffX) continue;
      }
      const v = evalWave(model, person, nx);
      pts.push([xOf(nx), yOf(v), v]);
    }

    const grad = ctx.createLinearGradient(0, yOf(person.peakVal), 0, plotBottom);
    grad.addColorStop(0, hexRgba(person.color, 0.36));
    grad.addColorStop(1, hexRgba(person.color, 0.01));
    ctx.beginPath();
    ctx.moveTo(pts[0][0], plotBottom);
    for (const pt of pts) ctx.lineTo(pt[0], pt[1]);
    ctx.lineTo(pts[pts.length - 1][0], plotBottom);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = person.color;
    ctx.lineWidth = 3.2;
    ctx.shadowColor = hexRgba(person.color, 0.72);
    ctx.shadowBlur = 16;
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

  // Non-overlapping Peak Name Pills (top 10 people)
  const placed = [];
  ctx.font = "600 18px Manrope, sans-serif";
  for (const p of model.series.slice(0, 10)) {
    const tw = ctx.measureText(p.name).width;
    const pw = tw + 30, ph = 34;
    const cx = Math.max(padL + pw * 0.5 + 4, Math.min(W - padR - pw * 0.5 - 4, xOf(p.peakX)));
    let cy = Math.max(bandTop + 56, yOf(p.peakVal) - 30);
    for (let iter = 0; iter < 8; iter++) {
      let bump = false;
      for (const o of placed) {
        if (Math.abs(cx - o.cx) < (pw + o.pw) * 0.5 + 10 && Math.abs(cy - o.cy) < (ph + o.ph) * 0.5 + 8) {
          cy = Math.max(bandTop + 52, o.cy - ph - 9);
          bump = true;
        }
      }
      if (!bump) break;
    }
    placed.push({ cx, cy, pw, ph });

    ctx.save();
    ctx.fillStyle = "rgba(8,9,14,0.92)";
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2;
    ctx.shadowColor = hexRgba(p.color, 0.65);
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.5, cy - ph * 0.5, pw, ph, ph * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = p.color;
    ctx.fillText(p.name, cx, cy + 0.5);
  }

  // Year Axis
  let lastX = -999;
  ctx.font = "400 18px Manrope, sans-serif";
  ctx.fillStyle = "rgba(243,241,235,0.42)";
  for (const yb of model.yearBounds) {
    const yx = xOf(yb.xCenter);
    if (yx - lastX < 64) continue;
    lastX = yx;
    ctx.fillText(String(yb.year), yx, plotBottom + 44);
  }

  // Footer Stat
  ctx.fillStyle = "rgba(243,241,235,0.34)";
  ctx.font = "500 17px Manrope, sans-serif";
  ctx.fillText(`${model.photos.length.toLocaleString()} MEMORIES  ·  MADE WITH ARCHIVAL`, W / 2, 1690);

  const a = document.createElement("a");
  a.download = `archival_timeline_${y0}_${y1}_9x16.png`;
  a.href = can.toDataURL("image/png");
  a.click();
}
