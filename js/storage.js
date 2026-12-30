// ============================================================================
// ARCHIVAL V3 — Local IndexedDB Storage (100% On-Device, Zero Uploads)
// ============================================================================

const DB_NAME = "archival_v3_db";
const DB_VERSION = 1;

export const PALETTE = [
  "#ff8fa3", // rose
  "#f5b841", // warm gold
  "#5ce1e6", // cyan
  "#b98aff", // lavender
  "#4fe3a5", // mint
  "#ff9e6d", // peach
  "#6ea8ff", // sky blue
  "#fde047", // sun yellow
  "#fb7185", // coral
  "#36d6c3", // teal
  "#b6e86b", // lime
  "#f0a6ca", // blush
  "#ffb84d", // amber
  "#93c5fd", // periwinkle
  "#e879f9", // orchid
  "#86efac"  // sage
];

export function pickColorForIndex(idx) {
  return PALETTE[Math.abs(idx) % PALETTE.length];
}

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "id" });
        if (!db.objectStoreNames.contains("people")) db.createObjectStore("people", { keyPath: "id" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function getAllFrom(storeName) {
  const db = await openDB();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

async function putMany(storeName, items) {
  const db = await openDB();
  if (!db || !items.length) return;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    for (const item of items) store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function clearStore(storeName) {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function loadSavedState() {
  const [photos, people, metaList] = await Promise.all([
    getAllFrom("photos"),
    getAllFrom("people"),
    getAllFrom("meta")
  ]);
  const meta = {};
  for (const m of metaList) meta[m.key] = m.value;
  return {
    photos: photos || [],
    people: people || [],
    chapters: Array.isArray(meta.chapters) ? meta.chapters : null,
    settings: meta.settings || {}
  };
}

export async function savePhotos(photos) {
  await clearStore("photos");
  // Save in chunks to keep transactions responsive
  const CHUNK = 200;
  for (let i = 0; i < photos.length; i += CHUNK) {
    await putMany("photos", photos.slice(i, i + CHUNK));
  }
}

export async function savePeople(people) {
  await clearStore("people");
  await putMany("people", people);
}

export async function saveMeta(key, value) {
  await putMany("meta", [{ key, value }]);
}

export async function clearAllData() {
  await Promise.all([clearStore("photos"), clearStore("people"), clearStore("meta")]);
}
