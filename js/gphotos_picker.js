// ============================================================================
// ARCHIVAL V3 — 100% Client-Side Google Photos Picker API Integration
// Uses Google Identity Services (GIS) OAuth Token Flow — zero server needed!
// Mobile-safe: preloads GIS script & provides clickable Picker link fallback.
// ============================================================================

import { buildImageBlobs, formatDateLabel, isLikelyScreenshot } from "./importer.js";

const PICKER_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
let gisLoadPromise = null;
let accessToken = "";
let tokenExpiresAt = 0;

export function preloadGisScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  gisLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoadPromise = null;
      reject(new Error("Could not load Google Sign-In script (check internet connection)."));
    };
    document.head.appendChild(s);
  });
  return gisLoadPromise;
}

export function getConfiguredClientId(savedSettings) {
  return (
    (savedSettings && savedSettings.googleClientId) ||
    (window.ARCHIVAL_CONFIG && window.ARCHIVAL_CONFIG.GOOGLE_CLIENT_ID) ||
    ""
  ).trim();
}

export function hasActiveGoogleToken() {
  return !!accessToken;
}

export function clearGoogleToken() {
  if (accessToken && window.google?.accounts?.oauth2) {
    try { window.google.accounts.oauth2.revoke(accessToken); } catch {}
  }
  accessToken = "";
  tokenExpiresAt = 0;
}

async function requestAccessToken(clientId) {
  if (accessToken && Date.now() < tokenExpiresAt - 60000) {
    return accessToken;
  }
  await preloadGisScript();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: PICKER_SCOPE,
      callback: (resp) => {
        if (resp && resp.access_token) {
          accessToken = resp.access_token;
          tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000;
          resolve(accessToken);
        } else {
          reject(new Error(resp?.error_description || resp?.error || "Google sign-in was cancelled."));
        }
      },
      error_callback: (err) => {
        reject(new Error(err?.message || "Google sign-in popup was closed or blocked."));
      }
    });
    client.requestAccessToken({ prompt: "consent" });
  });
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Google Photos API (${res.status}): ${txt.slice(0, 140)}`);
  }
  return res.json();
}

export async function runGooglePhotosPickerFlow(
  clientId,
  options = {},
  { onStatus = null, onPickerReady = null, onProgress = null, signal = null } = {}
) {
  const { filterScreenshots = true } = options;
  if (!clientId) {
    throw new Error("Google Photos is not configured yet.");
  }

  if (onStatus) onStatus("Sign in with your Google account…");
  await requestAccessToken(clientId);
  if (signal?.aborted) throw new Error("Cancelled.");

  if (onStatus) onStatus("Creating your private Google Photos session…");
  let session;
  try {
    session = await apiJson("https://photospicker.googleapis.com/v1/sessions", {
      method: "POST",
      body: JSON.stringify({})
    });
  } catch (err) {
    // If cached token expired (401), re-authenticate cleanly once
    if (String(err.message || "").includes("(401)")) {
      accessToken = "";
      await requestAccessToken(clientId);
      session = await apiJson("https://photospicker.googleapis.com/v1/sessions", {
        method: "POST",
        body: JSON.stringify({})
      });
    } else {
      throw err;
    }
  }

  const sessionId = session.id;
  // Always use Google's exact returned pickerUri untouched
  const pickerUri = session.pickerUri;
  if (!sessionId || !pickerUri) {
    throw new Error("Google Photos Picker did not return a valid session.");
  }

  // On mobile (iOS Safari/Chrome), async window.open() opens a blank `about:blank` tab!
  // Instead, present a real clickable <a href> button so the user opens Google Photos via a direct tap.
  const isTouchMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "") || window.innerWidth < 760;
  let popup = null;
  if (!isTouchMobile) {
    popup = window.open(pickerUri, "_blank");
  }

  if (onPickerReady) {
    onPickerReady(pickerUri, !!popup);
  }
  if (onStatus) {
    onStatus(
      popup
        ? "Select your photos in the Google Photos tab and tap Done — this page updates automatically."
        : "Tap 'Open Google Photos Picker' below, select your photos, tap Done, then return to this tab."
    );
  }

  // Poll until user finishes selecting photos in Google's Picker (also re-check immediately on tab return!)
  let ready = false;
  const pollDelayMs = 2000;
  let wakeResolve = null;
  const wakePoll = () => {
    if (!document.hidden && wakeResolve) {
      const fn = wakeResolve;
      wakeResolve = null;
      fn();
    }
  };
  document.addEventListener("visibilitychange", wakePoll);
  window.addEventListener("focus", wakePoll);

  try {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (signal?.aborted) break;
      await new Promise((r) => {
        const tm = setTimeout(() => { wakeResolve = null; r(); }, pollDelayMs);
        wakeResolve = () => { clearTimeout(tm); r(); };
      });
      if (signal?.aborted) break;
      const st = await apiJson(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`);
      if (st.mediaItemsSet) {
        ready = true;
        break;
      }
      if (popup && popup.closed && attempt > 2) {
        const finalSt = await apiJson(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`);
        if (finalSt.mediaItemsSet) ready = true;
        break;
      }
    }
  } finally {
    document.removeEventListener("visibilitychange", wakePoll);
    window.removeEventListener("focus", wakePoll);
  }

  if (popup && !popup.closed) {
    try { popup.close(); } catch {}
  }
  if (signal?.aborted) {
    throw new Error("Google Photos import cancelled.");
  }
  if (!ready) {
    throw new Error("No photos were selected in Google Photos.");
  }

  if (onPickerReady) onPickerReady("", false);
  if (onProgress) onProgress(6, "Fetching selected photo list…");

  const items = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ sessionId, pageSize: "100" });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await apiJson(`https://photospicker.googleapis.com/v1/mediaItems?${q.toString()}`);
    if (Array.isArray(page.mediaItems)) items.push(...page.mediaItems);
    pageToken = page.nextPageToken || "";
  } while (pageToken);

  const photoItems = items.filter((it) => !it.type || it.type === "PHOTO");
  const isMobile = window.innerWidth < 760;
  const maxPreviews = isMobile ? 450 : ((window.ARCHIVAL_CONFIG && window.ARCHIVAL_CONFIG.MAX_STORED_PREVIEWS) || 1400);

  // Evenly space preview downloads if user selected more than device cap
  const previewSet = new Set();
  if (photoItems.length <= maxPreviews) {
    for (let i = 0; i < photoItems.length; i++) previewSet.add(i);
  } else {
    const stride = photoItems.length / maxPreviews;
    for (let k = 0; k < maxPreviews; k++) previewSet.add(Math.min(photoItems.length - 1, Math.floor(k * stride)));
  }

  const photos = [];
  let skippedScreenshots = 0;
  let processed = 0;

  // Download in parallel batches of 4 for 4x speed while keeping phone RAM calm
  const BATCH = 4;
  for (let start = 0; start < photoItems.length; start += BATCH) {
    if (signal?.aborted) break;
    const chunk = photoItems.slice(start, start + BATCH);
    const results = await Promise.all(
      chunk.map(async (it, offset) => {
        const idx = start + offset;
        const mf = it.mediaFile || {};
        const filename = mf.filename || `google_photo_${idx + 1}.jpg`;
        if (filterScreenshots && isLikelyScreenshot(filename)) {
          skippedScreenshots++;
          return null;
        }
        const baseUrl = mf.baseUrl;
        if (!baseUrl) return null;

        const d = it.createTime ? new Date(it.createTime) : new Date();
        const year = isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
        const month = isNaN(d.getTime()) ? 6 : d.getMonth() + 1;
        const day = isNaN(d.getTime()) ? 15 : d.getDate();
        const quarter = Math.floor((month - 1) / 3) + 1;

        let previewBlob = null;
        let thumbBlob = null;
        if (previewSet.has(idx)) {
          try {
            const imgRes = await fetch(`${baseUrl}=w1024-h1024`, {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (imgRes.ok) {
              const rawBlob = await imgRes.blob();
              const blobs = await buildImageBlobs(rawBlob);
              if (blobs) {
                if (filterScreenshots && isLikelyScreenshot(filename, blobs.width, blobs.height)) {
                  skippedScreenshots++;
                  return null;
                }
                previewBlob = blobs.previewBlob;
                thumbBlob = blobs.thumbBlob;
              }
            }
          } catch {
            // keep date metadata even if one preview fetch fails
          }
        }

        return {
          id: `gp_${it.id || idx}_${year}`,
          name: filename,
          year,
          month,
          day,
          quarter,
          timestamp: isNaN(d.getTime()) ? Date.now() : d.getTime(),
          dateLabel: formatDateLabel(year, month, day),
          lat: null,
          lon: null,
          album: "GOOGLE PHOTOS",
          people: [],
          source: "gphotos",
          previewBlob,
          thumbBlob
        };
      })
    );

    for (const r of results) if (r) photos.push(r);
    processed += chunk.length;
    if (onProgress) {
      const pct = 10 + Math.round((processed / Math.max(1, photoItems.length)) * 80);
      onProgress(pct, `Importing from Google Photos (${processed} of ${photoItems.length})…`);
    }
  }

  // Clean up picker session politely
  fetch(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  }).catch(() => {});

  if (onProgress) onProgress(90, `Saving ${photos.length} photos to your device…`);
  return { photos, skippedScreenshots };
}
