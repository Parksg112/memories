// ============================================================================
// ARCHIVAL V3 — Public Configuration
// ============================================================================
// Deploy this folder directly to GitHub Pages, Vercel, or Netlify (zero backend!).
//
// OPTIONAL: Enable 1-click "Connect Google Photos" (Google Photos Picker API)
// 1. Go to https://console.cloud.google.com/ -> Create a project -> Enable "Google Photos Picker API"
// 2. APIs & Services -> Credentials -> Create Credentials -> OAuth client ID (Web application)
// 3. Add your site URL(s) under "Authorized JavaScript origins"
//    (e.g. https://your-domain.vercel.app and http://localhost:8083)
// 4. Paste your Web Client ID below (safe to publish; no client secret is needed).
//    Even without a Client ID, Google Takeout / Photo Folder Drop works 100% out of the box!

window.ARCHIVAL_CONFIG = {
  APP_NAME: "ARCHIVAL",
  GOOGLE_CLIENT_ID: "858169165264-lrctkag2e6d322tlr8vif085o09cfgf3.apps.googleusercontent.com",
  DEFAULT_FILTER_SCREENSHOTS: true,
  MAX_STORED_PREVIEWS: 1400,
  FACE_API_CDN: "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/dist/face-api.esm.js",
  FACE_MODEL_CDN: "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/model/"
};
