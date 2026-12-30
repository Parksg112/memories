// ============================================================================
// ARCHIVAL V3 — 100% Client-Side Google Photos Picker API Integration
// Uses Google Identity Services (GIS) OAuth Token Flow — zero server needed!
// ============================================================================

import { buildImageBlobs, formatDateLabel, isLikelyScreenshot } from "./importer.js";

const PICKER_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
let gisLoadPromise = null;
let accessToken = "";

function loadGisScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  gisLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load Google Sign-In script (check internet connection)."));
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
}

async function requestAccessToken(clientId) {
  await loadGisScript();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: PICKER_SCOPE,
      callback: (resp) => {
        if (resp && resp.access_token) {
          accessToken = resp.access_token;
          resolve(accessToken);
        } else {
          reject(new Error(resp?.error_description || resp?.error || "Google sign-in was cancelled."));
        }
      }
    });
    client.requestAccessToken({ prompt: accessToken ? "" : "consent" });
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

export async function runGooglePhotosPickerFlow(clientId, options = {}, onStatus = null, onProgress = null) {
  const { filterScreenshots = true } = options;
  if (!clientId) {
    throw new Error("Please enter a Google Cloud Web OAuth Client ID first (or use Takeout / Folder Drop).");
  }

  if (onStatus) onStatus("Signing in with Google…");
  await requestAccessToken(clientId);

  if (onStatus) onStatus("Opening Google Photos Picker…");
  const session = await apiJson("https://photospicker.googleapis.com/v1/sessions", {
    method: "POST",
    body: JSON.stringify({})
  });

  const sessionId = session.id;
  const pickerUri = session.pickerUri;
  if (!sessionId || !pickerUri) {
    throw new Error("Google Photos Picker did not return a valid session.");
  }

  const popup = window.open(pickerUri, "archival_gphotos_picker", "width=980,height=760");
  if (!popup) {
    if (onStatus) onStatus(`Popup blocked — open Google Photos Picker manually: ${pickerUri}`);
  } else {
    if (onStatus) onStatus("Select your photos/albums in the Google Photos window, then click Done…");
  }

  // Poll until user finishes selecting photos in Google's Picker
  let ready = false;
  const pollDelayMs = 2500;
  for (let attempt = 0; attempt < 240; attempt++) {
    await new Promise((r) => setTimeout(r, pollDelayMs));
    const st = await apiJson(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`);
    if (st.mediaItemsSet) {
      ready = true;
      break;
    }
    if (popup && popup.closed && attempt > 2) {
      // Check one final time in case user closed right after clicking Done
      const finalSt = await apiJson(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`);
      if (finalSt.mediaItemsSet) ready = true;
      break;
    }
  }

  if (popup && !popup.closed) {
    try { popup.close(); } catch {}
  }
  if (!ready) {
    throw new Error("No photos were selected in Google Photos Picker.");
  }

  if (onStatus) onStatus("Fetching selected photo metadata…");
  const items = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ sessionId, pageSize: "100" });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await apiJson(`https://photospicker.googleapis.com/v1/mediaItems?${q.toString()}`);
    if (Array.isArray(page.mediaItems)) items.push(...page.mediaItems);
    pageToken = page.nextPageToken || "";
  } while (pageToken);

  const photos = [];
  let skippedScreenshots = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const mf = it.mediaFile || {};
    if (it.type && it.type !== "PHOTO") continue;
    const filename = mf.filename || `google_photo_${i + 1}.jpg`;
    if (filterScreenshots && isLikelyScreenshot(filename)) {
      skippedScreenshots++;
      continue;
    }

    const baseUrl = mf.baseUrl;
    if (!baseUrl) continue;

    if (onProgress) {
      onProgress(
        Math.round(((i + 1) / Math.max(1, items.length)) * 96),
        `Importing from Google Photos (${i + 1}/${items.length})…`
      );
    }

    try {
      const imgRes = await fetch(`${baseUrl}=w1024-h1024`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!imgRes.ok) continue;
      const rawBlob = await imgRes.blob();
      const blobs = await buildImageBlobs(rawBlob);
      if (!blobs) continue;
      if (filterScreenshots && isLikelyScreenshot(filename, blobs.width, blobs.height)) {
        skippedScreenshots++;
        continue;
      }

      const d = it.createTime ? new Date(it.createTime) : new Date();
      const year = isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
      const month = isNaN(d.getTime()) ? 6 : d.getMonth() + 1;
      const day = isNaN(d.getTime()) ? 15 : d.getDate();
      const quarter = Math.floor((month - 1) / 3) + 1;

      photos.push({
        id: `gp_${it.id || i}_${year}`,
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
        previewBlob: blobs.previewBlob,
        thumbBlob: blobs.thumbBlob
      });
    } catch {
      // Skip individual failed downloads gracefully
    }
  }

  // Clean up picker session politely
  fetch(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  }).catch(() => {});

  if (onProgress) onProgress(100, `Imported ${photos.length} photos from Google Photos!`);
  return { photos, skippedScreenshots };
}
