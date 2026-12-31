// ============================================================================
// ARCHIVAL V3 — On-Device Neural Face Detection & Clustering ("Who is this?")
// Loads lightweight models dynamically in the browser — photos NEVER leave device!
// ============================================================================

let faceApiModule = null;
let modelsLoaded = false;

async function ensureFaceApi(onProgress) {
  if (faceApiModule && modelsLoaded) return faceApiModule;
  const cdn = window.ARCHIVAL_CONFIG?.FACE_API_CDN;
  const modelBase = window.ARCHIVAL_CONFIG?.FACE_MODEL_CDN;
  if (!cdn || !modelBase) {
    throw new Error("Face model CDN is not configured.");
  }

  if (onProgress) onProgress(6, "Loading on-device face AI library…");
  faceApiModule = await import(/* @vite-ignore */ cdn);

  if (onProgress) onProgress(14, "Downloading lightweight face models (~6 MB, cached locally)…");
  await Promise.all([
    faceApiModule.nets.tinyFaceDetector.loadFromUri(modelBase),
    faceApiModule.nets.faceLandmark68TinyNet.loadFromUri(modelBase),
    faceApiModule.nets.faceRecognitionNet.loadFromUri(modelBase)
  ]);
  modelsLoaded = true;
  return faceApiModule;
}

function euclideanDist(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

function cropFaceAvatar(img, box) {
  const padX = box.width * 0.28;
  const padY = box.height * 0.34;
  const sx = Math.max(0, box.x - padX);
  const sy = Math.max(0, box.y - padY);
  const sw = Math.min(img.width - sx, box.width + padX * 2);
  const sh = Math.min(img.height - sy, box.height + padY * 2);
  const size = 128;
  const can = document.createElement("canvas");
  can.width = size;
  can.height = size;
  const ctx = can.getContext("2d");
  ctx.drawImage(img, sx, sy, Math.max(16, sw), Math.max(16, sh), 0, 0, size, size);
  return can.toDataURL("image/jpeg", 0.82);
}

export async function scanAndClusterFaces(photos, options = {}) {
  const { onProgress = null, signal = null, maxPhotosToScan = 360 } = options;

  const scannable = photos.filter((p) => p.previewBlob || p.thumbBlob || p.imageUrl);
  if (!scannable.length) {
    throw new Error("Import photos first before running on-device face scanning.");
  }

  const faceapi = await ensureFaceApi(onProgress);

  // Sample evenly across chronological years if library is huge so scanning stays snappy!
  let targets = scannable;
  if (scannable.length > maxPhotosToScan) {
    targets = [];
    const step = scannable.length / maxPhotosToScan;
    for (let k = 0; k < maxPhotosToScan; k++) {
      targets.push(scannable[Math.min(scannable.length - 1, Math.floor(k * step))]);
    }
  }

  const isMobile = window.innerWidth < 760;
  const detectorOpts = new faceapi.TinyFaceDetectorOptions({
    inputSize: isMobile ? 256 : 320,
    scoreThreshold: 0.44
  });
  const clusters = []; // { centroid: Float32Array, count: number, photoIds: Set<string>, avatar: string, bestScore: number }
  const CLUSTER_THRESHOLD = 0.54;

  for (let i = 0; i < targets.length; i++) {
    if (signal && signal.aborted) break;
    const p = targets[i];
    const blob = p.previewBlob || p.thumbBlob;
    let url = "";
    try {
      url = blob ? URL.createObjectURL(blob) : p.imageUrl;
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.crossOrigin = "anonymous";
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = url;
      });

      const dets = await faceapi
        .detectAllFaces(img, detectorOpts)
        .withFaceLandmarks(true)
        .withFaceDescriptors();

      for (const d of dets) {
        if (!d.descriptor || d.detection.box.width < 28) continue;
        let bestIdx = -1;
        let bestDist = CLUSTER_THRESHOLD;
        for (let c = 0; c < clusters.length; c++) {
          const dist = euclideanDist(d.descriptor, clusters[c].centroid);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = c;
          }
        }
        const score = d.detection.score * Math.min(1, d.detection.box.width / 120);
        if (bestIdx >= 0) {
          const cl = clusters[bestIdx];
          cl.photoIds.add(p.id);
          const n = cl.count;
          for (let k = 0; k < cl.centroid.length; k++) {
            cl.centroid[k] = (cl.centroid[k] * n + d.descriptor[k]) / (n + 1);
          }
          cl.count += 1;
          if (score > cl.bestScore) {
            cl.bestScore = score;
            cl.avatar = cropFaceAvatar(img, d.detection.box);
          }
        } else {
          clusters.push({
            centroid: Float32Array.from(d.descriptor),
            count: 1,
            photoIds: new Set([p.id]),
            avatar: cropFaceAvatar(img, d.detection.box),
            bestScore: score
          });
        }
      }
    } catch {
      // Skip unreadable frame gracefully
    } finally {
      if (blob && url) URL.revokeObjectURL(url);
    }

    if (onProgress) {
      const recurring = clusters.filter((c) => c.photoIds.size >= 2).length;
      const pct = 20 + Math.round(((i + 1) / targets.length) * 78);
      onProgress(pct, `Scanning faces (${i + 1}/${targets.length}) · ${recurring} recurring people found…`);
    }
  }

  const minPhotos = targets.length < 18 ? 1 : 2;
  const result = clusters
    .filter((c) => c.photoIds.size >= minPhotos)
    .sort((a, b) => b.photoIds.size - a.photoIds.size)
    .slice(0, 18)
    .map((c, idx) => ({
      tempName: `PERSON ${idx + 1}`,
      photoIds: Array.from(c.photoIds),
      avatar: c.avatar
    }));

  if (onProgress) onProgress(100, `Found ${result.length} recurring people on-device!`);
  return result;
}
