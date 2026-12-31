// ============================================================================
// ARCHIVAL V3 — Main Application Controller (100% Client-Side Shareable App)
// ============================================================================

import {
  clearAllData,
  loadSavedState,
  pickColorForIndex,
  saveMeta,
  savePeople,
  savePhotos
} from "./storage.js";
import {
  collectFilesFromDrop,
  importLocalFileEntries,
  normalizeFileList
} from "./importer.js";
import {
  getConfiguredClientId,
  preloadGisScript,
  runGooglePhotosPickerFlow
} from "./gphotos_picker.js";
import { scanAndClusterFaces } from "./face_engine.js";
import { ParticleEngine } from "./particles.js";
import {
  buildDefaultChapters,
  buildTimelineModel,
  drawTimelineCanvas,
  evalWave,
  yearAndChapterAtX
} from "./timeline.js";
import { AmbientAudio } from "./audio.js";
import { exportTimelineStoryPng } from "./story_export.js";

const $ = (id) => document.getElementById(id);

const app = {
  photos: [],
  people: [],
  chapters: [],
  settings: {},
  isDemo: false,
  isImporting: false,
  pickingFiles: false,
  pickerFocusTimer: null,
  model: null,

  playX: 0.08,
  autoGlide: true,
  glideSeconds: 220,
  showAllNames: false,
  isolatedPerson: "",
  activePerson: "",
  expanded: false,
  scrubbing: false,
  lastPhotoSwitch: 0,
  activePhotoId: "",

  faceAbort: null,
  gpAbort: null,
  pendingFaceClusters: [],
  taggingPersonName: "",
  hudTimer: null,
  expandTimer: null
};

const particles = new ParticleEngine($("glCanvas"));
const audio = new AmbientAudio();

// ---------------------------------------------------------------------------
// Toast & HUD Helpers
// ---------------------------------------------------------------------------
let toastTimer = null;
function showToast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.toggle("bad", !!isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 5200 : 3200);
}

function wakeHud() {
  const hud = $("topLeftHud");
  hud.classList.remove("quiet");
  clearTimeout(app.hudTimer);
  if (!$("menuDrawer").hidden || !$("welcomeOverlay").hidden) return;
  app.hudTimer = setTimeout(() => {
    if ($("menuDrawer").hidden) hud.classList.add("quiet");
  }, 3200);
}

function setTimelineExpanded(exp) {
  // Never grow/shift the timeline on phones while scrubbing
  const allowExpand = window.innerWidth > 760;
  app.expanded = allowExpand && !!exp;
  $("timelineStage").classList.toggle("expanded", app.expanded);
  particles.setExpanded(app.expanded);
}

// ---------------------------------------------------------------------------
// Rebuild Timeline Model, Person Chips, & Year Axis
// ---------------------------------------------------------------------------
function rebuildModel(keepPlayX = true) {
  const hasPhotos = app.photos.length > 0;
  app.model = hasPhotos ? buildTimelineModel(app.photos, app.people, app.chapters) : null;
  $("photoCountTag").textContent = String(app.photos.length);
  $("peopleCountTag").textContent = String(app.people.length);
  $("momentMeta").hidden = !hasPhotos;
  $("timelineStage").hidden = !hasPhotos;
  const nudge = $("scanNudgeBtn");
  if (nudge) nudge.hidden = !hasPhotos || app.people.length > 0;

  if (!app.model) return;
  if (!app.chapters || !app.chapters.length) {
    app.chapters = app.model.chapters;
  }
  if (!keepPlayX) app.playX = 0.06;

  renderPillStrip();
  renderYearAxis();
  syncPlayheadPhoto(true);
}

function renderPillStrip() {
  const strip = $("pillStrip");
  strip.textContent = "";
  if (!app.model) return;

  for (const s of app.model.series) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "person-chip" + (app.isolatedPerson === s.name ? " active" : "");
    btn.style.setProperty("--chip-col", s.color);
    btn.innerHTML = `<span class="swatch"></span><span>${s.name}</span><span class="cnt">${s.total}</span>`;
    btn.onclick = () => {
      app.isolatedPerson = app.isolatedPerson === s.name ? "" : s.name;
      if (app.isolatedPerson) {
        app.playX = s.peakX;
        syncPlayheadPhoto(true);
      }
      renderPillStrip();
    };
    strip.appendChild(btn);
  }
}

function renderYearAxis() {
  const axis = $("yearAxis");
  axis.textContent = "";
  if (!app.model) return;

  const axisW = Math.max(220, axis.clientWidth || window.innerWidth - 40);
  const minGapPct = Math.max(5.5, (56 / axisW) * 100);
  let lastPct = -100;
  for (const yb of app.model.yearBounds) {
    const rawPct = yb.xCenter * 100;
    const pct = Math.max(4.5, Math.min(95.5, rawPct));
    if (pct - lastPct < minGapPct) continue;
    lastPct = pct;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "year-tick";
    btn.dataset.year = String(yb.year);
    btn.style.left = `${pct.toFixed(2)}%`;
    btn.textContent = String(yb.year);
    btn.onclick = () => {
      app.playX = yb.xCenter;
      syncPlayheadPhoto(true);
    };
    axis.appendChild(btn);
  }
}

function updateReadout(photo) {
  if (!app.model) return;
  const { year, chapter, season } = yearAndChapterAtX(app.model, app.playX);
  $("mmKicker").textContent = season ? `${season} · ${chapter}` : chapter;
  $("mmYear").textContent = String(year);

  const activeName = app.isolatedPerson || app.activePerson;
  const activeSeries = app.model.series.find((s) => s.name === activeName);
  const whoEl = $("mmWho");
  if (activeSeries && !activeSeries.isFallback) {
    whoEl.textContent = `WITH ${activeSeries.name}`;
    whoEl.style.setProperty("--who-col", activeSeries.color);
  } else {
    whoEl.textContent = `${app.photos.length.toLocaleString()} MEMORIES`;
    whoEl.style.setProperty("--who-col", "#ffe9c4");
  }
  $("mmDate").textContent = photo && photo.dateLabel ? photo.dateLabel : "";

  for (const el of $("yearAxis").children) {
    el.classList.toggle("active", Number(el.dataset.year) === year);
  }
}

function syncPlayheadPhoto(force = false) {
  if (!app.model || !app.model.photos.length) return;
  const now = performance.now() / 1000;
  if (!force && now - app.lastPhotoSwitch < (app.scrubbing ? 0.045 : 6.5)) return;

  // Determine active dominant person right under the playhead
  let bestP = null, bestV = 0;
  for (const s of app.model.series) {
    if (app.isolatedPerson && s.name !== app.isolatedPerson) continue;
    const v = evalWave(app.model, s, app.playX);
    if (v > bestV) { bestV = v; bestP = s; }
  }
  app.activePerson = bestP ? bestP.name : (app.model.series[0]?.name || "");

  // Pick nearest photo with an image preview (when hand-scrubbing, step cleanly through every photo!)
  const photos = app.model.photos;
  const xs = app.model.photoXs;
  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < photos.length; i++) {
    const ph = photos[i];
    if (!ph.previewBlob && !ph.thumbBlob && !ph.imageUrl) continue;
    const dist = Math.abs(xs[i] - app.playX);
    const hasPerson = app.activePerson && (ph.people || []).some((t) => String(t).toUpperCase() === app.activePerson);
    const penalty = app.isolatedPerson ? (hasPerson ? 0 : 0.85) : (app.scrubbing ? 0 : (hasPerson ? 0 : 0.035));
    const repeatPenalty = !force && !app.scrubbing && ph.id === app.activePhotoId ? 0.035 : 0;
    const score = dist + penalty + repeatPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const chosen = bestIdx >= 0 ? photos[bestIdx] : photos[0];
  if (chosen) {
    const changed = chosen.id !== app.activePhotoId;
    app.activePhotoId = chosen.id;
    app.lastPhotoSwitch = now;
    if (changed || force) particles.showPhoto(chosen);
    updateReadout(chosen);
  }
}

// ---------------------------------------------------------------------------
// Main 60fps Animation Loop
// ---------------------------------------------------------------------------
let lastFrameT = performance.now() / 1000;
function loop() {
  const now = performance.now() / 1000;
  const dt = Math.min(0.05, Math.max(0, now - lastFrameT));
  lastFrameT = now;

  if (app.model && app.autoGlide && !app.scrubbing) {
    app.playX += dt / Math.max(15, app.glideSeconds);
    if (app.playX >= 0.998) app.playX = 0.004;
    syncPlayheadPhoto(false);
    updateReadout(app.model.photos.find((p) => p.id === app.activePhotoId));
  }

  particles.render(now);
  if (app.model) {
    drawTimelineCanvas($("waveCanvas"), app.model, {
      playX: app.playX,
      expanded: app.expanded,
      isolatedPerson: app.isolatedPerson,
      activePerson: app.activePerson,
      showAllNames: app.showAllNames
    });
  }
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------------------
// Timeline Scrubbing & Pointer Interactions
// ---------------------------------------------------------------------------
function setupScrubbing() {
  const stage = $("timelineStage");
  const wrap = $("waveCanvas").parentElement;
  const yearAxis = $("yearAxis");

  const scrubFromClientX = (clientX, immediate = false) => {
    const rect = wrap.getBoundingClientRect();
    app.playX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    syncPlayheadPhoto(immediate);
    updateReadout(app.model?.photos.find((p) => p.id === app.activePhotoId));
  };

  stage.addEventListener("pointerenter", () => {
    clearTimeout(app.expandTimer);
    setTimelineExpanded(true);
  });
  stage.addEventListener("pointerleave", () => {
    if (app.scrubbing) return;
    clearTimeout(app.expandTimer);
    app.expandTimer = setTimeout(() => setTimelineExpanded(false), 1200);
  });

  const startScrub = (ev) => {
    ev.preventDefault();
    app.scrubbing = true;
    particles.setScrubbing(true);
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch {}
    setTimelineExpanded(true);
    scrubFromClientX(ev.clientX, true);
  };
  wrap.addEventListener("pointerdown", startScrub);
  yearAxis.addEventListener("pointerdown", startScrub);

  window.addEventListener("pointermove", (ev) => {
    if (!app.scrubbing) return;
    scrubFromClientX(ev.clientX, false);
  });
  const endScrub = () => {
    if (!app.scrubbing) return;
    app.scrubbing = false;
    particles.setScrubbing(false);
    syncPlayheadPhoto(true);
  };
  window.addEventListener("pointerup", endScrub);
  window.addEventListener("pointercancel", endScrub);

  // Also allow direct touch/drag 3D Gaussian-splat orbiting right on the upper photo canvas!
  const glCan = $("glCanvas");
  let orbitDrag = false;
  let lastOx = 0, lastOy = 0;
  glCan.addEventListener("pointerdown", (ev) => {
    orbitDrag = true;
    lastOx = ev.clientX;
    lastOy = ev.clientY;
    particles.setUserOrbiting(true);
    try { glCan.setPointerCapture(ev.pointerId); } catch {}
  });
  glCan.addEventListener("pointermove", (ev) => {
    if (!orbitDrag) return;
    const dx = ev.clientX - lastOx;
    const dy = ev.clientY - lastOy;
    lastOx = ev.clientX;
    lastOy = ev.clientY;
    particles.nudgeOrbit(-dx * 0.0075, dy * 0.0055);
  });
  const endOrbit = () => {
    if (!orbitDrag) return;
    orbitDrag = false;
    particles.setUserOrbiting(false);
  };
  glCan.addEventListener("pointerup", endOrbit);
  glCan.addEventListener("pointercancel", endOrbit);
  glCan.addEventListener("dblclick", () => particles.resetOrbit());

  // Subtle 3D parallax + wake top-left Settings pill on cursor/touch move
  window.addEventListener("pointermove", (ev) => {
    wakeHud();
    if (!orbitDrag) {
      particles.setPointer((ev.clientX / window.innerWidth) * 2 - 1, (ev.clientY / window.innerHeight) * 2 - 1);
    }
  });
  window.addEventListener("pointerdown", () => wakeHud());
}

// ---------------------------------------------------------------------------
// Import Pipeline (Photo Library / Drag-Drop / Google Photos Picker)
// ---------------------------------------------------------------------------
function showLoadingOverlay({ title = "Loading your photos…", text = "Reading photos…", pct = 0, indeterminate = false, showCancel = false, cancelLabel = "Cancel", pickerUrl = "" } = {}) {
  $("welcomeOverlay").hidden = true;
  $("importModal").hidden = true;
  $("menuDrawer").hidden = true;
  $("loadingOverlay").hidden = false;
  $("loadingTitle").textContent = title;
  $("importProgressText").textContent = text;
  const fill = $("importProgressFill");
  if (indeterminate) {
    fill.classList.add("indeterminate");
    $("importProgressPct").textContent = "";
  } else {
    fill.classList.remove("indeterminate");
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    fill.style.width = `${clamped}%`;
    $("importProgressPct").textContent = `${clamped}%`;
  }
  const link = $("loadingPickerLink");
  if (link) {
    if (pickerUrl) {
      link.href = pickerUrl;
      link.hidden = false;
    } else {
      link.hidden = true;
    }
  }
  const cancelBtn = $("loadingCancelBtn");
  cancelBtn.textContent = cancelLabel;
  cancelBtn.hidden = !showCancel;
}

function hideLoadingOverlay() {
  $("loadingOverlay").hidden = true;
  $("importProgressFill").classList.remove("indeterminate");
  if ($("loadingPickerLink")) $("loadingPickerLink").hidden = true;
  $("loadingCancelBtn").hidden = true;
}

function setImportProgress(pct, text) {
  showLoadingOverlay({
    title: pct >= 90 ? "Finishing your timeline…" : "Loading your photos…",
    text,
    pct,
    indeterminate: false,
    showCancel: false
  });
}

async function ingestImportedPhotos(newPhotos, summaryExtra = "") {
  if (!newPhotos || !newPhotos.length) {
    hideLoadingOverlay();
    if (!app.photos.length) $("welcomeOverlay").hidden = false;
    showToast("No readable photos found in that selection.", true);
    return;
  }

  // Merge deduplicated by id
  const byId = new Map(app.photos.map((p) => [p.id, p]));
  for (const p of newPhotos) byId.set(p.id, p);
  app.photos = Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);

  // Auto-register any person tags that have >= 2 photos
  const tagCounts = new Map();
  for (const p of app.photos) {
    for (const t of p.people || []) {
      const nm = String(t).trim().toUpperCase();
      if (nm) tagCounts.set(nm, (tagCounts.get(nm) || 0) + 1);
    }
  }
  const existingNames = new Set(app.people.map((x) => x.name.toUpperCase()));
  for (const [nm, cnt] of tagCounts.entries()) {
    if (cnt >= 2 && !existingNames.has(nm)) {
      app.people.push({
        id: `p_${Date.now()}_${app.people.length}`,
        name: nm,
        color: pickColorForIndex(app.people.length),
        hardDropoff: false,
        avatar: ""
      });
      existingNames.add(nm);
    }
  }

  const years = Array.from(new Set(app.photos.map((p) => p.year))).sort((a, b) => a - b);
  if (!app.chapters.length) app.chapters = buildDefaultChapters(years);

  // Automatically group faces on-device right inside the loading bar when no people are named yet!
  let autoClusters = [];
  if (!app.people.length && app.photos.length >= 2) {
    app.faceAbort = new AbortController();
    try {
      const maxAuto = window.innerWidth < 760 ? 120 : 220;
      showLoadingOverlay({
        title: "Finding the people in your photos…",
        text: "Starting on-device face grouping…",
        pct: 56,
        indeterminate: false,
        showCancel: true,
        cancelLabel: "Skip"
      });
      autoClusters = await scanAndClusterFaces(app.photos, {
        maxPhotosToScan: maxAuto,
        signal: app.faceAbort.signal,
        onProgress: (fpct, ftxt) => {
          const mapped = 56 + Math.round((fpct / 100) * 34);
          showLoadingOverlay({
            title: "Finding the people in your photos…",
            text: ftxt,
            pct: mapped,
            indeterminate: false,
            showCancel: true,
            cancelLabel: "Skip"
          });
        }
      });
      if (app.faceAbort.signal.aborted) autoClusters = [];
    } catch {
      autoClusters = [];
    } finally {
      app.faceAbort = null;
    }
  }

  setImportProgress(92, `Saving ${newPhotos.length.toLocaleString()} photos on your device…`);
  await Promise.all([
    savePhotos(app.photos),
    savePeople(app.people),
    saveMeta("chapters", app.chapters)
  ]);

  setImportProgress(98, "Rendering your 3D timeline…");
  rebuildModel(false);
  await new Promise((r) => setTimeout(r, 120));
  setImportProgress(100, "Ready!");
  await new Promise((r) => setTimeout(r, 140));

  hideLoadingOverlay();
  $("welcomeOverlay").hidden = true;
  $("importModal").hidden = true;
  wakeHud();

  showToast(`Loaded ${newPhotos.length.toLocaleString()} photos${summaryExtra}!`);

  // Pop up the effortless "Who's in your photos?" quick-name sheet with the top grouped faces!
  if (autoClusters.length) {
    openQuickNameModal(autoClusters.slice(0, 6));
  }
}

function openQuickNameModal(clusters) {
  app.pendingFaceClusters = clusters.map((cl, idx) => ({
    ...cl,
    color: pickColorForIndex(app.people.length + idx)
  }));
  const list = $("quickNameList");
  list.textContent = "";

  app.pendingFaceClusters.forEach((cl, idx) => {
    const row = document.createElement("div");
    row.className = "qn-row";
    row.style.setProperty("--p-col", cl.color);
    const nPhotos = cl.photoIds.length;
    row.innerHTML = `
      <img class="qn-avatar" src="${cl.avatar}" alt="Person ${idx + 1}" />
      <div class="qn-field">
        <input class="qn-input" type="text" data-idx="${idx}" placeholder="Name (e.g. Mom, Sarah, Me)…" autocomplete="off" />
        <div class="qn-count">Found in ${nPhotos} photo${nPhotos === 1 ? "" : "s"}</div>
      </div>
    `;
    list.appendChild(row);
  });

  $("quickNameModal").hidden = false;
  const firstInput = list.querySelector(".qn-input");
  if (firstInput && window.innerWidth > 760) firstInput.focus();
}

async function commitQuickNames() {
  const inputs = Array.from($("quickNameList").querySelectorAll(".qn-input"));
  const photoById = new Map(app.photos.map((p) => [p.id, p]));
  let added = 0;

  for (const inp of inputs) {
    const idx = Number(inp.dataset.idx);
    const cl = app.pendingFaceClusters[idx];
    const name = (inp.value || "").trim().toUpperCase();
    if (!cl || !name) continue;

    if (!app.people.some((p) => p.name.toUpperCase() === name)) {
      app.people.push({
        id: `face_${Date.now()}_${app.people.length}`,
        name,
        color: cl.color,
        hardDropoff: false,
        avatar: cl.avatar || ""
      });
    }
    for (const pid of cl.photoIds) {
      const ph = photoById.get(pid);
      if (!ph) continue;
      const set = new Set((ph.people || []).map((t) => String(t).toUpperCase()));
      set.add(name);
      ph.people = Array.from(set);
    }
    added++;
  }

  app.pendingFaceClusters = [];
  $("quickNameModal").hidden = true;

  if (added > 0) {
    await Promise.all([savePeople(app.people), savePhotos(app.photos)]);
    rebuildModel(false);
    showToast(`Added ${added} ${added === 1 ? "person" : "people"} to your glowing timeline!`);
  }
}

async function handleLocalEntries(entries) {
  app.pickingFiles = false;
  clearTimeout(app.pickerFocusTimer);
  if (!entries || !entries.length) {
    hideLoadingOverlay();
    if (!app.photos.length) $("welcomeOverlay").hidden = false;
    return;
  }
  app.isImporting = true;
  try {
    setImportProgress(4, `Loading ${entries.length.toLocaleString()} selected photo${entries.length === 1 ? "" : "s"}…`);
    await new Promise((r) => setTimeout(r, 0));
    const res = await importLocalFileEntries(
      entries,
      {
        filterScreenshots: $("filterScreenshotsChk").checked,
        useFolderNames: false
      },
      (pct, txt) => setImportProgress(Math.round((pct / 90) * 54), txt)
    );
    const notes = [];
    if (res.skippedScreenshots > 0) notes.push(` · skipped ${res.skippedScreenshots} screenshots`);
    if (res.heicSkipped > 0) notes.push(` · ${res.heicSkipped} HEIC skipped`);
    await ingestImportedPhotos(res.photos, notes.join(""));
  } catch (err) {
    hideLoadingOverlay();
    if (!app.photos.length) $("welcomeOverlay").hidden = false;
    showToast(err.message || "Import failed.", true);
  } finally {
    app.isImporting = false;
  }
}

// ---------------------------------------------------------------------------
// People & On-Device Face Clustering Studio ("Who is this?")
// ---------------------------------------------------------------------------
function openPeopleModal() {
  $("menuDrawer").hidden = true;
  $("tagPickerSection").hidden = true;
  app.taggingPersonName = "";
  renderPeopleGrid();
  $("peopleModal").hidden = false;
}

function renderPeopleGrid() {
  const grid = $("peopleGrid");
  grid.textContent = "";

  if (!app.people.length) {
    const empty = document.createElement("div");
    empty.className = "modal-desc";
    empty.textContent = "No named people waves yet. Click 'Scan Faces On-Device' above to detect recurring people automatically, or click '+ Add Person / Pet Wave' to tag manually.";
    grid.appendChild(empty);
    return;
  }

  for (const person of app.people) {
    const count = app.photos.filter((ph) =>
      (ph.people || []).some((t) => String(t).toUpperCase() === person.name.toUpperCase())
    ).length;

    const card = document.createElement("div");
    card.className = "person-card";
    card.style.setProperty("--p-col", person.color);

    const avatarHtml = person.avatar
      ? `<img class="pc-avatar" src="${person.avatar}" alt="${person.name}" />`
      : `<div class="pc-avatar">${(person.name || "?").slice(0, 2)}</div>`;

    card.innerHTML = `
      <div class="pc-top">
        ${avatarHtml}
        <div style="flex:1;min-width:0;">
          <input class="pc-name-input" type="text" value="${person.name}" aria-label="Person Name" />
          <div class="pc-meta">${count} photo${count === 1 ? "" : "s"}</div>
        </div>
      </div>
      <div class="pc-controls">
        <input class="pc-color" type="color" value="${person.color}" title="Wave Color" />
        <button type="button" class="pc-mini-btn ${person.hardDropoff ? "on" : ""}" data-act="cliff" title="Draw a crisp vertical drop-off at their last photo">Hard Stop</button>
        <button type="button" class="pc-mini-btn" data-act="tag">Tag Photos</button>
        <button type="button" class="pc-mini-btn danger" data-act="del" title="Remove">✕</button>
      </div>
    `;

    const nameInput = card.querySelector(".pc-name-input");
    nameInput.addEventListener("change", async () => {
      const oldName = person.name.toUpperCase();
      const nextName = nameInput.value.trim().toUpperCase();
      if (!nextName || nextName === oldName) { nameInput.value = oldName; return; }
      person.name = nextName;
      for (const ph of app.photos) {
        if (Array.isArray(ph.people)) {
          ph.people = ph.people.map((t) => (String(t).toUpperCase() === oldName ? nextName : t));
        }
      }
      if (!app.isDemo) await Promise.all([savePeople(app.people), savePhotos(app.photos)]);
      rebuildModel(true);
      renderPeopleGrid();
    });

    card.querySelector(".pc-color").addEventListener("input", async (ev) => {
      person.color = ev.target.value;
      card.style.setProperty("--p-col", person.color);
      rebuildModel(true);
      if (!app.isDemo) await savePeople(app.people);
    });

    card.querySelector('[data-act="cliff"]').addEventListener("click", async () => {
      person.hardDropoff = !person.hardDropoff;
      if (!app.isDemo) await savePeople(app.people);
      rebuildModel(true);
      renderPeopleGrid();
    });

    card.querySelector('[data-act="tag"]').addEventListener("click", () => {
      openQuickTagGrid(person.name);
    });

    card.querySelector('[data-act="del"]').addEventListener("click", async () => {
      const nm = person.name.toUpperCase();
      app.people = app.people.filter((p) => p.id !== person.id);
      for (const ph of app.photos) {
        if (Array.isArray(ph.people)) ph.people = ph.people.filter((t) => String(t).toUpperCase() !== nm);
      }
      if (app.isolatedPerson === nm) app.isolatedPerson = "";
      if (!app.isDemo) await Promise.all([savePeople(app.people), savePhotos(app.photos)]);
      rebuildModel(true);
      renderPeopleGrid();
    });

    grid.appendChild(card);
  }
}

function openQuickTagGrid(personName) {
  app.taggingPersonName = personName.toUpperCase();
  $("tpPersonName").textContent = app.taggingPersonName;
  $("tagPickerSection").hidden = false;

  const grid = $("tpGrid");
  grid.textContent = "";
  const showable = app.photos.filter((p) => p.thumbBlob || p.previewBlob || p.imageUrl).slice(0, 160);

  for (const ph of showable) {
    const item = document.createElement("div");
    const isTagged = (ph.people || []).some((t) => String(t).toUpperCase() === app.taggingPersonName);
    item.className = "tp-item" + (isTagged ? " selected" : "");
    const blob = ph.thumbBlob || ph.previewBlob;
    const src = blob ? URL.createObjectURL(blob) : ph.imageUrl;
    const img = document.createElement("img");
    img.src = src;
    img.loading = "lazy";
    if (blob) img.onload = () => URL.revokeObjectURL(src);
    const yr = document.createElement("span");
    yr.className = "tp-yr";
    yr.textContent = String(ph.year);
    item.append(img, yr);

    item.onclick = async () => {
      const list = new Set((ph.people || []).map((t) => String(t).toUpperCase()));
      if (list.has(app.taggingPersonName)) list.delete(app.taggingPersonName);
      else list.add(app.taggingPersonName);
      ph.people = Array.from(list);
      item.classList.toggle("selected", list.has(app.taggingPersonName));
      rebuildModel(true);
      if (!app.isDemo) await savePhotos(app.photos);
    };
    grid.appendChild(item);
  }
}

async function runOnDeviceFaceScan() {
  if (!app.photos.length) {
    showToast("Import your photos first before scanning faces.", true);
    return;
  }
  const runBtn = $("runFaceScanBtn");
  const cancelBtn = $("cancelFaceScanBtn");
  const progWrap = $("faceProgressWrap");
  app.faceAbort = new AbortController();

  runBtn.disabled = true;
  cancelBtn.hidden = false;
  progWrap.hidden = false;

  try {
    const clusters = await scanAndClusterFaces(app.photos, {
      signal: app.faceAbort.signal,
      onProgress: (pct, txt) => {
        $("faceProgressText").textContent = txt;
        $("faceProgressPct").textContent = `${Math.round(pct)}%`;
        $("faceProgressFill").style.width = `${pct}%`;
      }
    });

    if (!clusters.length) {
      showToast("No recurring face clusters detected — try tagging manually or importing closer portraits.");
    } else {
      const photoById = new Map(app.photos.map((p) => [p.id, p]));
      for (const cl of clusters) {
        const nm = cl.tempName.toUpperCase();
        if (!app.people.some((p) => p.name.toUpperCase() === nm)) {
          app.people.push({
            id: `face_${Date.now()}_${app.people.length}`,
            name: nm,
            color: pickColorForIndex(app.people.length),
            hardDropoff: false,
            avatar: cl.avatar || ""
          });
        }
        for (const pid of cl.photoIds) {
          const ph = photoById.get(pid);
          if (!ph) continue;
          const set = new Set((ph.people || []).map((t) => String(t).toUpperCase()));
          set.add(nm);
          ph.people = Array.from(set);
        }
      }
      if (!app.isDemo) await Promise.all([savePeople(app.people), savePhotos(app.photos)]);
      rebuildModel(true);
      renderPeopleGrid();
      showToast(`Found ${clusters.length} recurring people! Rename them below to personalize your waves.`);
    }
  } catch (err) {
    showToast(`On-device face scan unavailable (${err.message}). You can still tag people manually!`, true);
  } finally {
    runBtn.disabled = false;
    cancelBtn.hidden = true;
    setTimeout(() => { progWrap.hidden = true; }, 1200);
  }
}

// ---------------------------------------------------------------------------
// Life Chapters Editor Modal
// ---------------------------------------------------------------------------
function openChaptersModal() {
  $("menuDrawer").hidden = true;
  renderChaptersList();
  $("chaptersModal").hidden = false;
}

function renderChaptersList() {
  const list = $("chaptersList");
  list.textContent = "";
  for (let i = 0; i < app.chapters.length; i++) {
    const ch = app.chapters[i];
    const row = document.createElement("div");
    row.className = "chapter-row";
    row.innerHTML = `
      <input class="text-input ch-label" type="text" value="${ch.label}" placeholder="Chapter name (e.g. College)" />
      <input class="text-input ch-start" type="number" value="${ch.startYear}" min="1970" max="2100" />
      <input class="text-input ch-end" type="number" value="${ch.endYear}" min="1970" max="2100" />
      <button type="button" class="icon-btn ch-del" title="Remove">✕</button>
    `;
    row.querySelector(".ch-del").onclick = () => {
      app.chapters.splice(i, 1);
      renderChaptersList();
    };
    list.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// Event Wiring & Boot
// ---------------------------------------------------------------------------
function bindEvents() {
  setupScrubbing();

  // Settings drawer
  $("settingsBtn").onclick = () => {
    $("menuDrawer").hidden = !$("menuDrawer").hidden;
    wakeHud();
  };
  $("drawerCloseBtn").onclick = () => { $("menuDrawer").hidden = true; };

  // Welcome onboarding actions (2 clean options: Photos from Phone + Google Photos!)
  const hasPublicClientId = !!getConfiguredClientId(app.settings);
  if (hasPublicClientId) preloadGisScript().catch(() => {});
  if ($("welcomeGPhotosBtn")) $("welcomeGPhotosBtn").hidden = !hasPublicClientId;
  if ($("gpDirectWrap")) $("gpDirectWrap").hidden = !hasPublicClientId;

  const openImportModal = () => {
    $("menuDrawer").hidden = true;
    $("importModal").hidden = false;
    const cid = getConfiguredClientId(app.settings);
    if ($("gpDirectWrap")) $("gpDirectWrap").hidden = !cid;
  };

  const launchGooglePicker = async () => {
    const cid = getConfiguredClientId(app.settings);
    if (!cid) {
      openImportModal();
      return;
    }
    app.isImporting = true;
    app.gpAbort = new AbortController();
    showLoadingOverlay({
      title: "Connecting Google Photos…",
      text: "Sign in with Google to choose your photos…",
      indeterminate: true,
      showCancel: true
    });
    if ($("gpLaunchBtn")) $("gpLaunchBtn").disabled = true;
    let currentPickerUrl = "";
    try {
      const res = await runGooglePhotosPickerFlow(
        cid,
        { filterScreenshots: $("filterScreenshotsChk").checked },
        {
          signal: app.gpAbort.signal,
          onStatus: (st) => {
            showLoadingOverlay({
              title: currentPickerUrl ? "Pick Your Photos" : "Connecting Google Photos…",
              text: st,
              indeterminate: true,
              showCancel: true,
              pickerUrl: currentPickerUrl
            });
          },
          onPickerReady: (url, popupOpened) => {
            currentPickerUrl = url || "";
            if (url) {
              showLoadingOverlay({
                title: popupOpened ? "Choose Photos in Google Photos" : "Open Google Photos",
                text: popupOpened
                  ? "Select your photos in the Google Photos window and tap Done — or tap below to reopen it."
                  : "Tap the button below to pick your photos in Google Photos, then return to this tab.",
                indeterminate: true,
                showCancel: true,
                pickerUrl: url
              });
            }
          },
          onProgress: (pct, txt) => setImportProgress(Math.round((pct / 90) * 54), txt)
        }
      );
      if ($("gpStatusLine")) $("gpStatusLine").textContent = "";
      await ingestImportedPhotos(res.photos, " from Google Photos");
    } catch (err) {
      if ($("gpStatusLine")) $("gpStatusLine").textContent = "";
      hideLoadingOverlay();
      if (!app.photos.length) $("welcomeOverlay").hidden = false;
      showToast(err.message || "Google Photos import cancelled", true);
    } finally {
      app.isImporting = false;
      app.gpAbort = null;
      if ($("gpLaunchBtn")) $("gpLaunchBtn").disabled = false;
    }
  };

  $("welcomeAddPhotosBtn").onclick = () => {
    $("welcomeOverlay").hidden = true;
    openImportModal();
  };
  if ($("welcomeGPhotosBtn")) $("welcomeGPhotosBtn").onclick = launchGooglePicker;

  $("openImportBtn").onclick = openImportModal;
  $("importCloseBtn").onclick = () => {
    $("importModal").hidden = true;
    if (!app.photos.length && !app.isImporting) $("welcomeOverlay").hidden = false;
  };
  if ($("scanNudgeBtn")) $("scanNudgeBtn").onclick = openPeopleModal;

  // Drag & drop + Photo Library picker (with instant iOS Safari pre-change loading indicator!)
  const dz = $("dropZone");
  dz.addEventListener("dragover", (ev) => { ev.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    dz.classList.remove("dragover");
    const entries = await collectFilesFromDrop(ev.dataTransfer);
    await handleLocalEntries(entries);
  });

  const filesInput = $("filesInput");
  filesInput.addEventListener("click", () => {
    app.pickingFiles = true;
    clearTimeout(app.pickerFocusTimer);
  });
  filesInput.addEventListener("cancel", () => {
    app.pickingFiles = false;
    clearTimeout(app.pickerFocusTimer);
    if (!app.isImporting) {
      hideLoadingOverlay();
      $("importModal").hidden = false;
    }
  });
  const onPickerReturned = () => {
    if (!app.pickingFiles || app.isImporting) return;
    // On iOS Safari / Chrome, after tapping "Add" in the Camera Roll sheet, the OS can take several
    // seconds to export HEIC files before firing `onchange`. Show the loading bar right away!
    clearTimeout(app.pickerFocusTimer);
    app.pickerFocusTimer = setTimeout(() => {
      if (app.pickingFiles && !app.isImporting) {
        showLoadingOverlay({
          title: "Preparing your photos…",
          text: "Importing from your photo library…",
          indeterminate: true,
          showCancel: true
        });
      }
    }, 280);
  };
  window.addEventListener("focus", onPickerReturned);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) onPickerReturned();
  });
  $("loadingCancelBtn").onclick = () => {
    // If we're in the auto face-scan stage, "Skip" skips face grouping and goes straight to timeline!
    if (app.faceAbort) {
      app.faceAbort.abort();
      return;
    }
    app.pickingFiles = false;
    clearTimeout(app.pickerFocusTimer);
    if (app.gpAbort) app.gpAbort.abort();
    hideLoadingOverlay();
    if (!app.photos.length) $("welcomeOverlay").hidden = false;
  };
  $("quickNameDoneBtn").onclick = commitQuickNames;
  const dismissQuickName = () => {
    app.pendingFaceClusters = [];
    $("quickNameModal").hidden = true;
  };
  $("quickNameSkipBtn").onclick = dismissQuickName;
  $("quickNameCloseBtn").onclick = dismissQuickName;
  filesInput.onchange = async (ev) => {
    app.pickingFiles = false;
    clearTimeout(app.pickerFocusTimer);
    const list = normalizeFileList(ev.target.files);
    ev.target.value = "";
    await handleLocalEntries(list);
  };

  if ($("gpLaunchBtn")) $("gpLaunchBtn").onclick = launchGooglePicker;

  // People & Face Scan Modal
  $("openPeopleBtn").onclick = openPeopleModal;
  $("peopleCloseBtn").onclick = () => { $("peopleModal").hidden = true; };
  $("runFaceScanBtn").onclick = runOnDeviceFaceScan;
  $("cancelFaceScanBtn").onclick = () => { if (app.faceAbort) app.faceAbort.abort(); };
  $("addManualPersonBtn").onclick = async () => {
    const raw = prompt("Enter a person or pet's name (e.g. MOM, ALEX, BUDDY):");
    const nm = (raw || "").trim().toUpperCase();
    if (!nm) return;
    if (!app.people.some((p) => p.name.toUpperCase() === nm)) {
      app.people.push({
        id: `man_${Date.now()}`,
        name: nm,
        color: pickColorForIndex(app.people.length),
        hardDropoff: false,
        avatar: ""
      });
      if (!app.isDemo) await savePeople(app.people);
      rebuildModel(true);
      renderPeopleGrid();
    }
    openQuickTagGrid(nm);
  };
  $("tpDoneBtn").onclick = () => {
    $("tagPickerSection").hidden = true;
    renderPeopleGrid();
  };

  // Chapters Modal
  $("openChaptersBtn").onclick = openChaptersModal;
  $("chaptersCloseBtn").onclick = () => { $("chaptersModal").hidden = true; };
  $("addChapterBtn").onclick = () => {
    const last = app.chapters[app.chapters.length - 1];
    const start = last ? last.endYear + 1 : new Date().getFullYear();
    app.chapters.push({ label: "NEW CHAPTER", startYear: start, endYear: start + 2 });
    renderChaptersList();
  };
  $("saveChaptersBtn").onclick = async () => {
    const rows = Array.from($("chaptersList").querySelectorAll(".chapter-row"));
    app.chapters = rows
      .map((r) => ({
        label: r.querySelector(".ch-label").value.trim().toUpperCase() || "CHAPTER",
        startYear: Number(r.querySelector(".ch-start").value) || 2020,
        endYear: Number(r.querySelector(".ch-end").value) || 2026
      }))
      .sort((a, b) => a.startYear - b.startYear);
    if (!app.isDemo) await saveMeta("chapters", app.chapters);
    rebuildModel(true);
    $("chaptersModal").hidden = true;
    showToast("Saved life chapters!");
  };

  // Timeline View & Sound Controls
  $("glideToggleBtn").onclick = () => {
    app.autoGlide = !app.autoGlide;
    $("glideToggleBtn").textContent = app.autoGlide ? "ON" : "OFF";
    $("glideToggleBtn").classList.toggle("on", app.autoGlide);
  };
  for (const btn of $("paceGroup").querySelectorAll(".seg-btn")) {
    btn.onclick = () => {
      app.glideSeconds = Number(btn.dataset.pace) || 110;
      for (const b of $("paceGroup").querySelectorAll(".seg-btn")) b.classList.toggle("active", b === btn);
    };
  }
  $("showAllNamesBtn").onclick = () => {
    app.showAllNames = !app.showAllNames;
    $("showAllNamesBtn").textContent = app.showAllNames ? "ON" : "OFF";
    $("showAllNamesBtn").classList.toggle("on", app.showAllNames);
  };
  $("reliefSlider").oninput = (ev) => {
    particles.setRelief(Number(ev.target.value) / 100);
  };
  $("musicToggleBtn").onclick = () => {
    const on = audio.toggle();
    $("musicToggleBtn").textContent = on ? "ON" : "OFF";
    $("musicToggleBtn").classList.toggle("on", on);
  };
  $("audioFileInput").onchange = (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    audio.loadFile(f);
    $("trackNameTag").textContent = audio.trackName;
    if (!audio.playing) {
      audio.start();
      $("musicToggleBtn").textContent = "ON";
      $("musicToggleBtn").classList.add("on");
    }
    showToast(`Playing "${audio.trackName}" on loop`);
  };
  $("exportStoryBtn").onclick = () => {
    exportTimelineStoryPng(app.model);
    showToast("Saved 9:16 Instagram Story timeline image!");
  };
  $("fullscreenBtn").onclick = () => {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
    } else {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    }
    $("menuDrawer").hidden = true;
  };
  $("resetDataBtn").onclick = async () => {
    if (!confirm("Clear your imported photos and people from this browser?")) return;
    await clearAllData();
    app.photos = [];
    app.people = [];
    app.chapters = [];
    app.isolatedPerson = "";
    app.activePhotoId = "";
    rebuildModel(false);
    $("menuDrawer").hidden = true;
    $("welcomeOverlay").hidden = false;
    showToast("Cleared local browser data.");
  };

  // Close modals on backdrop click or Escape
  for (const id of ["importModal", "peopleModal", "chaptersModal", "quickNameModal"]) {
    $(id).addEventListener("click", (ev) => {
      if (ev.target === $(id)) {
        $(id).hidden = true;
        if (id === "importModal" && !app.photos.length && !app.isImporting) {
          $("welcomeOverlay").hidden = false;
        }
      }
    });
  }
  window.addEventListener("resize", () => {
    renderYearAxis();
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      $("importModal").hidden = true;
      $("peopleModal").hidden = true;
      $("chaptersModal").hidden = true;
      $("quickNameModal").hidden = true;
      $("menuDrawer").hidden = true;
      if (!app.photos.length && !app.isImporting) $("welcomeOverlay").hidden = false;
    }
  });
}

async function boot() {
  bindEvents();
  const saved = await loadSavedState();
  app.settings = saved.settings || {};

  if (saved.photos && saved.photos.length) {
    app.photos = saved.photos.sort((a, b) => a.timestamp - b.timestamp);
    app.people = saved.people || [];
    app.chapters = saved.chapters || [];
    app.isDemo = false;
    $("welcomeOverlay").hidden = true;
    rebuildModel(false);
    wakeHud();
  } else {
    // No fake demo data — keep ambient floating light particles behind the clean welcome card!
    app.photos = [];
    app.people = [];
    app.chapters = [];
    app.isDemo = false;
    rebuildModel(false);
    $("welcomeOverlay").hidden = false;
  }

  requestAnimationFrame(loop);
}

boot();
