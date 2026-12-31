// ============================================================================
// ARCHIVAL V3 — Pure-Browser Photo Metadata, EXIF & Google Takeout Importer
// ============================================================================

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const IMAGE_RE = /\.(jpe?g|png|webp|avif|gif|heic|heif)$/i;
const HEIC_RE = /\.(heic|heif)$/i;
const GENERIC_FOLDERS = new Set([
  "google photos", "takeout", "photos", "pictures", "camera", "dcim", "100apple",
  "archive", "trash", "bin", "print", "downloads", "desktop", "untitled", "all photos"
]);

export function formatDateLabel(year, month, day) {
  if (!year || year < 1970 || year > 2100) return "";
  if (month >= 1 && month <= 12) {
    if (day >= 1 && day <= 31) return `${MONTHS[month - 1]} ${day}, ${year}`;
    return `${MONTHS[month - 1]} ${year}`;
  }
  return String(year);
}

export function isLikelyScreenshot(filename, width = 0, height = 0) {
  const low = (filename || "").toLowerCase();
  if (/screenshot|screen[\s_-]?shot|screen[\s_-]?recording|capture|snip|cleanshot|monosnap/i.test(low)) {
    return true;
  }
  if (/^(rp_replay|trimmed_screen)/i.test(low)) return true;
  // iOS PNG screenshots often have exact phone screen aspect ratios (~19.5:9) and PNG extension
  if (low.endsWith(".png") && width > 0 && height > 0) {
    const r = Math.max(width, height) / Math.min(width, height);
    if (r > 1.95 && r < 2.25 && Math.min(width, height) >= 750) return true;
  }
  return false;
}

// Pure-JS binary EXIF DateTimeOriginal & GPS parser (supports BOTH JPEG and iPhone HEIC/HEIF!)
export async function parseExifFromFile(file) {
  try {
    const slice = file.slice(0, 262144);
    const buf = await slice.arrayBuffer();
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    const len = view.byteLength;
    if (len < 16) {
      return { date: null, lat: null, lon: null };
    }

    // Locate TIFF header after "Exif" (handles both JPEG APP1 and Apple HEIC ISOBMFF Exif box!)
    let tiffStart = -1;
    for (let i = 0; i < len - 16 && tiffStart < 0; i++) {
      if (
        bytes[i] === 0x45 && bytes[i + 1] === 0x78 &&
        bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66
      ) {
        for (let off = 4; off <= 12; off++) {
          const cand = i + off;
          if (cand + 4 < len) {
            const b0 = bytes[cand], b1 = bytes[cand + 1];
            if ((b0 === 0x49 && b1 === 0x49 && view.getUint16(cand + 2, true) === 0x002a) ||
                (b0 === 0x4d && b1 === 0x4d && view.getUint16(cand + 2, false) === 0x002a)) {
              tiffStart = cand;
              break;
            }
          }
        }
      }
    }

    if (tiffStart < 0 || tiffStart + 8 > len) {
      return { date: null, lat: null, lon: null };
    }

    const little = view.getUint16(tiffStart, false) === 0x4949;
    const u16 = (o) => (o + 2 <= len ? view.getUint16(o, little) : 0);
    const u32 = (o) => (o + 4 <= len ? view.getUint32(o, little) : 0);

    const readAscii = (start, count) => {
      let s = "";
      const end = Math.min(len, start + count);
      for (let i = start; i < end; i++) {
        const c = view.getUint8(i);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s.trim();
    };

    const readRational = (o) => {
      if (o + 8 > len) return 0;
      const num = u32(o);
      const den = u32(o + 4);
      return den ? num / den : 0;
    };

    const parseIfd = (rel) => {
      const base = tiffStart + rel;
      if (base + 2 > len) return [];
      const count = Math.min(256, u16(base));
      const out = [];
      for (let i = 0; i < count; i++) {
        const e = base + 2 + i * 12;
        if (e + 12 > len) break;
        out.push({ tag: u16(e), typ: u16(e + 2), cnt: u32(e + 4), valOff: e + 8 });
      }
      return out;
    };

    let dateStr = "";
    let exifIfd = 0;
    let gpsIfd = 0;
    const ifd0 = u32(tiffStart + 4);
    for (const e of parseIfd(ifd0)) {
      if (e.tag === 0x0132 && e.typ === 2 && e.cnt >= 10) {
        const p = e.cnt > 4 ? tiffStart + u32(e.valOff) : e.valOff;
        dateStr = readAscii(p, e.cnt);
      } else if (e.tag === 0x8769) {
        exifIfd = u32(e.valOff);
      } else if (e.tag === 0x8825) {
        gpsIfd = u32(e.valOff);
      }
    }

    if (exifIfd) {
      for (const e of parseIfd(exifIfd)) {
        if ((e.tag === 0x9003 || (e.tag === 0x9004 && !dateStr)) && e.typ === 2 && e.cnt >= 10) {
          const p = e.cnt > 4 ? tiffStart + u32(e.valOff) : e.valOff;
          const s = readAscii(p, e.cnt);
          if (s) dateStr = s;
        }
      }
    }

    let lat = null;
    let lon = null;
    if (gpsIfd) {
      let latRef = "N", lonRef = "E", latVal = null, lonVal = null;
      for (const e of parseIfd(gpsIfd)) {
        if (e.tag === 1 && e.typ === 2) latRef = readAscii(e.valOff, e.cnt) || "N";
        else if (e.tag === 3 && e.typ === 2) lonRef = readAscii(e.valOff, e.cnt) || "E";
        else if (e.tag === 2 && e.cnt === 3) {
          const p = tiffStart + u32(e.valOff);
          latVal = readRational(p) + readRational(p + 8) / 60 + readRational(p + 16) / 3600;
        } else if (e.tag === 4 && e.cnt === 3) {
          const p = tiffStart + u32(e.valOff);
          lonVal = readRational(p) + readRational(p + 8) / 60 + readRational(p + 16) / 3600;
        }
      }
      if (latVal !== null && lonVal !== null && (Math.abs(latVal) > 0.001 || Math.abs(lonVal) > 0.001)) {
        lat = latRef === "S" ? -latVal : latVal;
        lon = lonRef === "W" ? -lonVal : lonVal;
      }
    }

    let date = null;
    const m = /^(\d{4}):(\d{2}):(\d{2})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/.exec(dateStr);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        date = new Date(y, mo - 1, d, +(m[4] || 12), +(m[5] || 0), +(m[6] || 0));
      }
    }
    return { date, lat, lon };
  } catch {
    return { date: null, lat: null, lon: null };
  }
}

export function parseDateFromFilename(name) {
  if (!name) return null;
  const patterns = [
    /(?:IMG|PXL|VID|MVIMG|WA|Screenshot)[_-]?(\d{4})(\d{2})(\d{2})/i,
    /\b(19\d{2}|20\d{2})[-_.](\d{2})[-_.](\d{2})\b/,
    /\b(19\d{2}|20\d{2})(\d{2})(\d{2})[_-]\d{6}\b/
  ];
  for (const re of patterns) {
    const m = re.exec(name);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (y >= 1975 && y <= 2035 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return new Date(y, mo - 1, d, 12, 0, 0);
      }
    }
  }
  return null;
}

// Recursively read dropped folders from DataTransferItemList
export async function collectFilesFromDrop(dataTransfer) {
  const out = [];
  const items = Array.from(dataTransfer.items || []);

  async function walkEntry(entry, prefix = "") {
    if (!entry) return;
    if (entry.isFile) {
      const file = await new Promise((res) => entry.file(res, () => res(null)));
      if (file) {
        out.push({ file, relPath: prefix ? `${prefix}/${file.name}` : file.name });
      }
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const entries = await new Promise((res) => reader.readEntries(res, () => res([])));
        if (!entries || !entries.length) break;
        for (const child of entries) await walkEntry(child, nextPrefix);
      }
    }
  }

  const entries = items.map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) {
    for (const entry of entries) await walkEntry(entry, "");
    return out;
  }

  for (const f of Array.from(dataTransfer.files || [])) {
    out.push({ file: f, relPath: f.webkitRelativePath || f.name });
  }
  return out;
}

export function normalizeFileList(fileList) {
  return Array.from(fileList || []).map((file) => ({
    file,
    relPath: file.webkitRelativePath || file.name
  }));
}

function extractFolderTag(relPath) {
  const parts = (relPath || "").split("/").filter(Boolean);
  if (parts.length < 2) return "";
  const parent = parts[parts.length - 2].trim();
  const low = parent.toLowerCase();
  if (!parent || GENERIC_FOLDERS.has(low)) return "";
  if (/^photos from \d{4}$/i.test(parent)) return "";
  if (/^(19|20)\d{2}([-_]\d{2})?$/.test(parent)) return "";
  return parent.toUpperCase().slice(0, 24);
}

// Lazy on-demand HEIC converter for Chrome/Windows (Safari decodes HEIC natively!)
let heicLibPromise = null;
function loadHeic2Any() {
  if (window.heic2any) return Promise.resolve(window.heic2any);
  if (heicLibPromise) return heicLibPromise;
  heicLibPromise = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
    s.async = true;
    s.onload = () => resolve(window.heic2any || null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return heicLibPromise;
}

// Create lightweight crisp preview & thumbnail blobs with proper EXIF orientation (including iPhone HEIC!)
export async function buildImageBlobs(blobOrFile, maxPreview = 680, maxThumb = 160) {
  let workingBlob = blobOrFile;
  let bmp = null;

  const tryDecode = async (blob) => {
    try {
      return await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      try {
        const url = URL.createObjectURL(blob);
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = url;
        });
        URL.revokeObjectURL(url);
        return img;
      } catch {
        return null;
      }
    }
  };

  bmp = await tryDecode(workingBlob);

  // If Chrome/Firefox cannot natively decode an iPhone HEIC file, convert on-device via heic2any!
  if (!bmp && ((blobOrFile.name && HEIC_RE.test(blobOrFile.name)) || /heic|heif/i.test(blobOrFile.type || ""))) {
    const heic2any = await loadHeic2Any();
    if (heic2any) {
      try {
        const converted = await heic2any({ blob: blobOrFile, toType: "image/jpeg", quality: 0.82 });
        workingBlob = Array.isArray(converted) ? converted[0] : converted;
        bmp = await tryDecode(workingBlob);
      } catch {
        bmp = null;
      }
    }
  }

  if (!bmp) return null;

  const nw = bmp.width || bmp.naturalWidth || 0;
  const nh = bmp.height || bmp.naturalHeight || 0;
  if (nw < 80 || nh < 80) {
    if (bmp.close) bmp.close();
    return null;
  }

  const renderResized = async (maxDim, quality) => {
    const scale = Math.min(1, maxDim / Math.max(nw, nh));
    const w = Math.max(32, Math.round(nw * scale));
    const h = Math.max(32, Math.round(nh * scale));
    const can = document.createElement("canvas");
    can.width = w;
    can.height = h;
    const ctx = can.getContext("2d");
    ctx.drawImage(bmp, 0, 0, w, h);
    return new Promise((res) => can.toBlob((b) => res(b), "image/jpeg", quality));
  };

  const [previewBlob, thumbBlob] = await Promise.all([
    renderResized(maxPreview, 0.84),
    renderResized(maxThumb, 0.76)
  ]);
  if (bmp.close) bmp.close();
  return { width: nw, height: nh, previewBlob, thumbBlob };
}

// Build sidecar lookup map for Google Takeout JSON files
async function buildTakeoutSidecarMap(jsonItems, onProgress) {
  const map = new Map();
  for (let i = 0; i < jsonItems.length; i++) {
    const { file, relPath } = jsonItems[i];
    if (file.size > 200000) continue; // skip giant non-sidecar JSONs
    try {
      const txt = await file.text();
      const j = JSON.parse(txt);
      if (!j || typeof j !== "object") continue;
      const tsRaw = j.photoTakenTime?.timestamp || j.creationTime?.timestamp;
      const title = (j.title || "").trim();
      const lat = j.geoDataExif?.latitude || j.geoData?.latitude || null;
      const lon = j.geoDataExif?.longitude || j.geoData?.longitude || null;
      const people = Array.isArray(j.people)
        ? j.people.map((p) => (p?.name || "").trim().toUpperCase()).filter(Boolean)
        : [];
      const meta = {
        timestamp: tsRaw ? Number(tsRaw) * 1000 : null,
        lat: lat && Math.abs(lat) > 0.001 ? Number(lat) : null,
        lon: lon && Math.abs(lon) > 0.001 ? Number(lon) : null,
        people,
        description: (j.description || "").trim()
      };

      const folder = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
      if (title) {
        map.set(`${folder}/${title}`.toLowerCase(), meta);
        map.set(title.toLowerCase(), meta);
      }
      // Also index stripped sidecar base name (handles .supplemental-metadata.json & truncated filenames)
      const base = file.name
        .replace(/\.supplemental-metadata\.json$/i, "")
        .replace(/\.suppl[^.]*\.json$/i, "")
        .replace(/\.json$/i, "");
      map.set(`${folder}/${base}`.toLowerCase(), meta);
      map.set(base.toLowerCase(), meta);
    } catch {
      // ignore invalid JSON
    }
    if (onProgress && i % 40 === 0) {
      onProgress(Math.round((i / Math.max(1, jsonItems.length)) * 18), `Reading Takeout metadata (${i}/${jsonItems.length})…`);
    }
  }
  return map;
}

export async function importLocalFileEntries(entries, options = {}, onProgress = null) {
  const {
    filterScreenshots = true,
    useFolderNames = true,
    maxStoredPreviews = window.innerWidth < 760
      ? 450
      : ((window.ARCHIVAL_CONFIG && window.ARCHIVAL_CONFIG.MAX_STORED_PREVIEWS) || 1400)
  } = options;

  const cleanEntries = entries.filter(({ file }) => file && !file.name.startsWith(".") && !file.name.startsWith("._"));
  const jsonItems = cleanEntries.filter(({ file }) => /\.json$/i.test(file.name));
  const imageItems = cleanEntries.filter(({ file }) => IMAGE_RE.test(file.name) || /^image\//i.test(file.type || ""));
  const heicSkipped = 0;

  const sidecarMap = jsonItems.length ? await buildTakeoutSidecarMap(jsonItems, onProgress) : new Map();

  // Pass 1: Fast metadata extraction on ALL images (even 15,000+ Takeout libraries!)
  const parsed = [];
  let skippedScreenshots = 0;

  for (let i = 0; i < imageItems.length; i++) {
    const { file, relPath } = imageItems[i];
    if (filterScreenshots && isLikelyScreenshot(file.name)) {
      skippedScreenshots++;
      continue;
    }

    const folder = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
    const sc =
      sidecarMap.get(`${folder}/${file.name}`.toLowerCase()) ||
      sidecarMap.get(file.name.toLowerCase()) ||
      null;

    let dateObj = sc && sc.timestamp ? new Date(sc.timestamp) : null;
    let lat = sc ? sc.lat : null;
    let lon = sc ? sc.lon : null;

    if (!dateObj || lat === null) {
      const exif = await parseExifFromFile(file);
      if (!dateObj && exif.date) dateObj = exif.date;
      if (lat === null && exif.lat !== null) {
        lat = exif.lat;
        lon = exif.lon;
      }
    }
    if (!dateObj) dateObj = parseDateFromFilename(file.name);
    if (!dateObj && file.lastModified) dateObj = new Date(file.lastModified);
    if (!dateObj || isNaN(dateObj.getTime())) dateObj = new Date();

    const year = dateObj.getFullYear();
    const month = dateObj.getMonth() + 1;
    const day = dateObj.getDate();
    const quarter = Math.floor((month - 1) / 3) + 1;

    const people = new Set(sc && sc.people ? sc.people : []);
    const folderTag = useFolderNames ? extractFolderTag(relPath) : "";
    if (folderTag) people.add(folderTag);

    parsed.push({
      id: `loc_${year}_${i}_${file.name.replace(/[^a-z0-9]/gi, "").slice(0, 14)}_${file.size}`,
      name: file.name,
      file,
      year,
      month,
      day,
      quarter,
      timestamp: dateObj.getTime(),
      dateLabel: formatDateLabel(year, month, day),
      lat,
      lon,
      album: folderTag,
      people: Array.from(people),
      source: "local",
      previewBlob: null,
      thumbBlob: null
    });

    if (onProgress && (i % 5 === 0 || i === imageItems.length - 1)) {
      const pct = 12 + Math.round(((i + 1) / Math.max(1, imageItems.length)) * 28);
      onProgress(pct, `Reading photo dates (${i + 1} of ${imageItems.length})…`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Sort chronologically
  parsed.sort((a, b) => a.timestamp - b.timestamp);

  // Pass 2: Choose evenly spaced subset across every year/quarter if library exceeds browser preview cap
  const total = parsed.length;
  const previewIndices = new Set();
  if (total <= maxStoredPreviews) {
    for (let i = 0; i < total; i++) previewIndices.add(i);
  } else {
    const stride = total / maxStoredPreviews;
    for (let k = 0; k < maxStoredPreviews; k++) {
      previewIndices.add(Math.min(total - 1, Math.floor(k * stride)));
    }
  }

  const finalPhotos = [];
  let builtCount = 0;
  const targetBuild = previewIndices.size;

  for (let i = 0; i < total; i++) {
    const rec = parsed[i];
    if (previewIndices.has(i)) {
      if (onProgress) {
        const pct = 40 + Math.round((builtCount / Math.max(1, targetBuild)) * 48);
        onProgress(pct, `Preparing 3D memories (${builtCount + 1} of ${targetBuild})…`);
      }
      const blobs = await buildImageBlobs(rec.file);
      builtCount++;
      if (blobs) {
        if (filterScreenshots && isLikelyScreenshot(rec.name, blobs.width, blobs.height)) {
          skippedScreenshots++;
          continue;
        }
        rec.previewBlob = blobs.previewBlob;
        rec.thumbBlob = blobs.thumbBlob;
      }
      if (onProgress) {
        const pct = 40 + Math.round((builtCount / Math.max(1, targetBuild)) * 48);
        onProgress(pct, `Preparing 3D memories (${builtCount} of ${targetBuild})…`);
      }
    }
    const { file: _drop, ...cleanRec } = rec;
    finalPhotos.push(cleanRec);
  }

  if (onProgress) onProgress(90, `Saving ${finalPhotos.length} photos to your device…`);
  return { photos: finalPhotos, skippedScreenshots, heicSkipped };
}
