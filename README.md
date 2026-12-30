# ARCHIVAL V3 — Your Life in People & Memories

Turn your Google Photos into a private, interactive 3D particle timeline of the people and pets in your life.

- **100% Private & Client-Side:** Everything runs locally in your browser (IndexedDB + WebGL2 + on-device AI). Your photos never touch a server.
- **Zero Build Step:** Pure HTML, CSS, and ES Modules — deploy straight to **GitHub Pages**, **Vercel**, or **Netlify** in under 60 seconds.

## Features
1. **Google Takeout & Photo Folder Drop:** Drag and drop your unzipped `Google Photos` Takeout folder (or any folder / iPhone photo selection). Automatically parses EXIF dates, GPS coordinates, Google Takeout `.json` / `.supplemental-metadata.json` sidecars, album/person folder names, and skips screenshots.
2. **Official Google Photos Picker API:** Connect directly to your Google Photos account right in the browser (client-side Google Identity Services OAuth — no backend required).
3. **On-Device Face Grouping ("Who is this?"):** Runs lightweight neural face detection & clustering locally in your browser so you can name recurring faces in one click and immediately watch their colored wave appear across the years.
4. **Hard Drop-Off Waves & Custom Life Chapters:** Toggle a clean vertical stop on any person or pet wave, customize your own life chapters (`Childhood`, `High School`, `College`, etc.), and export a crisp **9:16 Instagram Story PNG** of your timeline in one click.

---

## Run Locally

```bash
cd ARCHIVAL_V3
python3 -m http.server 8083
```
Then open `http://localhost:8083/`.

---

## Deploy Free (Vercel / GitHub Pages / Netlify)

- **Vercel:** Drag `ARCHIVAL_V3/` into [vercel.com/new](https://vercel.com/new) (or connect your GitHub repo with root directory `ARCHIVAL_V3`). Zero build command needed.
- **GitHub Pages:** Push `ARCHIVAL_V3/` to a GitHub repo → **Settings → Pages → Deploy from branch (`main` / root)**.

### Optional: Enable 1-Click "Connect Google Photos" for All Visitors
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Under **APIs & Services → Library**, enable **Google Photos Picker API**.
3. Under **APIs & Services → OAuth consent screen**, configure your app name (External) and add scope `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`.
4. Under **APIs & Services → Credentials**, create an **OAuth client ID → Web application** and add your live URL (e.g. `https://your-site.vercel.app`) + `http://localhost:8083` under **Authorized JavaScript origins**.
5. Paste the public Client ID into `config.js` (`GOOGLE_CLIENT_ID`). *(No client secret is needed — and Google Takeout / Folder Drop works even without configuring a Client ID!)*
