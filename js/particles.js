// ============================================================================
// ARCHIVAL V3 — WebGL2 3D Gaussian-Splat Depth Particle Photo Engine
// Real on-device Depth Anything V2 AI 3D depth + guided edge-preserving filter,
// volumetric Gaussian-splat shader, interactive 3D drag-orbit & instant scrub.
// ============================================================================

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function mulberry32(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vNoise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (ix, iy) => {
    const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  };
  return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
}

function fbm2(x, y, oct = 3) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let o = 0; o < oct; o++) {
    sum += amp * vNoise2(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = Float32Array.from(arr).sort();
  return s[clamp(Math.floor(p * (s.length - 1)), 0, s.length - 1)];
}

function boxBlur2D(src, w, h, radius) {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const r = Math.max(1, radius | 0);

  for (let y = 0; y < h; y++) {
    let sum = 0, cnt = 0;
    const row = y * w;
    for (let x = 0; x <= Math.min(w - 1, r); x++) { sum += src[row + x]; cnt++; }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / cnt;
      const addIdx = x + r + 1;
      const subIdx = x - r;
      if (addIdx < w) { sum += src[row + addIdx]; cnt++; }
      if (subIdx >= 0) { sum -= src[row + subIdx]; cnt--; }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0, cnt = 0;
    for (let y = 0; y <= Math.min(h - 1, r); y++) { sum += tmp[y * w + x]; cnt++; }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / cnt;
      const addIdx = y + r + 1;
      const subIdx = y - r;
      if (addIdx < h) { sum += tmp[addIdx * w + x]; cnt++; }
      if (subIdx >= 0) { sum -= tmp[subIdx * w + x]; cnt--; }
    }
  }
  return dst;
}

function resizeFloatMap(src, sw, sh, dw, dh) {
  const dst = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = clamp(((y + 0.5) * sh) / dh - 0.5, 0, sh - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dw; x++) {
      const sx = clamp(((x + 0.5) * sw) / dw - 0.5, 0, sw - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;
      dst[y * dw + x] =
        (src[y0 * sw + x0] * (1 - fx) + src[y0 * sw + x1] * fx) * (1 - fy) +
        (src[y1 * sw + x0] * (1 - fx) + src[y1 * sw + x1] * fx) * fy;
    }
  }
  return dst;
}

function normalizeDepthArray(arr) {
  const sub = arr.length > 32000 ? arr.filter((_, i) => i % 5 === 0) : arr;
  const lo = percentile(sub, 0.015);
  const hi = percentile(sub, 0.985);
  const inv = 1 / Math.max(1e-6, hi - lo);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = clamp((arr[i] - lo) * inv, 0, 1);
  }
  return arr;
}

function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function mat4Persp(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5), nf = 1 / (near - far);
  const o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f; o[10] = (far + near) * nf; o[11] = -1; o[14] = 2 * far * near * nf;
  return o;
}

function mat4LookAt(ex, ey, ez, tx, ty, tz) {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz;
  const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = zz, xy = 0, xz = -zx;
  const xl = Math.hypot(xx, xy, xz) || 1; xx /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const o = new Float32Array(16);
  o[0] = xx; o[1] = yx; o[2] = zx;
  o[4] = xy; o[5] = yy; o[6] = zy;
  o[8] = xz; o[9] = yz; o[10] = zz;
  o[12] = -(xx * ex + xy * ey + xz * ez);
  o[13] = -(yx * ex + yy * ey + yz * ez);
  o[14] = -(zx * ex + zy * ey + zz * ez);
  o[15] = 1;
  return o;
}

export class ParticleEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.isMobile = window.innerWidth < 760;
    this.TEX_W = this.isMobile ? 256 : 360;
    this.TEX_H = this.isMobile ? 256 : 360;
    this.PARTICLE_N = this.TEX_W * this.TEX_H;
    this.GRID_RES = 256;
    this.GRID_SHIFT = 8;

    this.gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance"
    });
    this.ok = false;
    this.U = {};
    this.cache = new Map();
    this.maxCache = 26;

    this.slotA = null;
    this.slotB = null;
    this.currentKey = "";
    this.activeEntry = null;
    this.morphStart = 0;
    this.morphDur = 1.35;
    this.morphSeed = 17;

    // Non-dropping scrubbing photo loader queue
    this._loading = false;
    this._pendingPhoto = null;

    // 3D depth & interactive orbital camera state
    this.relief = 0.84;
    this.expanded = false;
    this.scrubbing = false;
    this.offsetYCurr = 0.22;
    this.scaleCurr = 0.48;
    this.pointerX = 0;
    this.pointerY = 0;
    this.pointerSmoothX = 0;
    this.pointerSmoothY = 0;
    this.userOrbiting = false;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.targetYaw = 0;
    this.targetPitch = 0;

    // On-device Depth Anything V2 worker state
    this.depthWorker = null;
    this.depthState = "idle"; // idle | loading | ready | off
    this.depthSpec = null;
    this.depthSeq = 0;
    this.depthWaiting = new Map();
    this.depthSettleTimer = null;

    this.sampleCan = document.createElement("canvas");
    this.sampleCan.width = this.GRID_RES;
    this.sampleCan.height = this.GRID_RES;
    this.sampleCtx = this.sampleCan.getContext("2d", { willReadFrequently: true });
    this.hilbertLut = this._buildHilbert(this.GRID_RES);

    if (this.gl) {
      this.ok = this._initGL();
      if (this.ok) {
        const dust = this._buildAmbientDust();
        this.slotA = dust;
        this.slotB = dust;
        this._initDepthWorker();
      }
    }
  }

  _initDepthWorker() {
    if (this.depthState !== "idle" || typeof Worker === "undefined") return;
    this.depthState = "loading";
    try {
      const workerUrl = new URL("./depth_worker.js", import.meta.url);
      const w = new Worker(workerUrl);
      this.depthWorker = w;
      w.onmessage = (ev) => {
        const msg = ev.data || {};
        if (msg.type === "ready") {
          this.depthState = "ready";
          this.depthSpec = msg.spec;
          if (this.activeEntry && !this.activeEntry.aiDepth && !this.scrubbing) {
            this._runAiDepthOnEntry(this.activeEntry);
          }
        } else if (msg.type === "fail") {
          this.depthState = "off";
          try { w.terminate(); } catch {}
          this.depthWorker = null;
        } else if (msg.type === "depth" || msg.type === "runfail") {
          const cb = this.depthWaiting.get(msg.id);
          this.depthWaiting.delete(msg.id);
          if (cb) cb(msg);
        }
      };
      w.onerror = () => {
        this.depthState = "off";
        try { w.terminate(); } catch {}
        this.depthWorker = null;
      };
      w.postMessage({ type: "init", isMobile: this.isMobile });
    } catch {
      this.depthState = "off";
    }
  }

  _buildHilbert(n) {
    const lut = new Uint32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      let d = i, x = 0, y = 0;
      for (let s = 1; s < n; s <<= 1) {
        const rx = 1 & (d >> 1);
        const ry = 1 & (d ^ rx);
        if (ry === 0) {
          if (rx === 1) { x = s - 1 - x; y = s - 1 - y; }
          const tmp = x; x = y; y = tmp;
        }
        x += s * rx; y += s * ry; d >>= 2;
      }
      lut[i] = y * n + x;
    }
    return lut;
  }

  _initGL() {
    const gl = this.gl;
    const VS = `#version 300 es
    precision highp float;
    precision highp int;
    precision highp sampler2D;
    uniform sampler2D uPosA, uColA, uPosB, uColB;
    uniform float uMorph, uTime, uSeed, uPointBase, uGain, uDepth, uDist, uScale, uOffsetY;
    uniform mat4 uVP;
    out vec3 vCol;

    uint hashU(uint x) {
      x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x;
    }
    float h01(uint x) { return float(hashU(x) & 0x00ffffffu) / 16777216.0; }
    float ease5(float s) { return s * s * s * (s * (s * 6.0 - 15.0) + 10.0); }
    vec3 flow(vec3 q, float t) {
      return 0.5 * vec3(
        sin(q.y * 2.3 + t) + sin(q.z * 3.0 - t * 0.7 + q.x),
        sin(q.x * 2.6 - t * 0.8) + sin(q.z * 2.8 + t * 0.6 + q.y),
        sin(q.x * 3.1 + t * 0.5) + sin(q.y * 3.4 - t)
      );
    }

    void main() {
      uint i = uint(gl_VertexID);
      uint sd = uint(uSeed);
      uint idxB = (i * 31991u + 17u) % ${this.PARTICLE_N}u;
      uint idxA = (i * 27647u + sd * 131u + 53u) % ${this.PARTICLE_N}u;
      ivec2 tcA = ivec2(int(idxA % ${this.TEX_W}u), int(idxA / ${this.TEX_W}u));
      ivec2 tcB = ivec2(int(idxB % ${this.TEX_W}u), int(idxB / ${this.TEX_W}u));

      vec4 PA = texelFetch(uPosA, tcA, 0);
      vec4 PB = texelFetch(uPosB, tcB, 0);
      vec3 colA = texelFetch(uColA, tcA, 0).rgb;
      vec3 colB = texelFetch(uColB, tcB, 0).rgb;

      float r1 = h01(i * 3u + 17u + sd);
      float r2 = h01(i * 7u + 29u + sd * 3u);
      float r3 = h01(i * 13u + 71u + sd * 5u);
      float r4 = h01(i * 19u + 113u);

      float delay = clamp(0.5 - PA.z, 0.0, 1.0) * 0.42 + r1 * 0.58;
      float e = ease5(clamp(uMorph * 1.62 - delay * 0.62, 0.0, 1.0));
      float air = sin(3.14159265 * e);

      vec3 rv = vec3(r1, r2, r3) * 2.0 - 1.0;
      vec3 arc = (rv * 0.15 + flow(PA.xyz * 1.6 + rv * 0.3, uTime * 0.9) * 0.11) * air * (0.28 + length(PB.xyz - PA.xyz) * 0.40);

      vec3 p = mix(PA.xyz, PB.xyz, e) + arc;
      float nearRaw = clamp(p.z + 0.5, 0.0, 1.0);
      float fray = mix(PA.w, PB.w, e);
      vec3 col = mix(colA, colB, e);

      float breath = sin(uTime * 0.72) * 0.5 + 0.5;
      p.xy *= (1.0 + 0.011 * breath) * uScale;
      p.z = p.z * uDepth * uScale * (1.0 + 0.09 * breath) + 0.014 * breath;

      float edgeHalo = fray * fray * 0.52;
      vec2 radialXY = length(p.xy) > 0.01 ? normalize(p.xy) : vec2(0.0, 1.0);
      p.xy += radialXY * edgeHalo * (0.024 + 0.10 * r1) * uScale;
      p += flow(p * 2.0 + r2 * 3.0, uTime * 0.24) * (0.002 + 0.036 * edgeHalo) * uScale;
      p.z += (r4 - 0.5) * edgeHalo * 0.14 * uScale;
      p.y += uOffsetY;

      vec4 cp = uVP * vec4(p, 1.0);
      float persp = uDist / max(cp.w, 0.25);
      float edgeFade = 1.0 - 0.64 * clamp(fray * 0.85, 0.0, 1.0);
      float sz = uPointBase * (0.64 + 0.94 * r4) * persp * mix(0.84, 1.22, nearRaw) * (1.0 + 0.22 * air);
      float fade = min(1.0, sz / 1.05);

      gl_PointSize = clamp(sz, 1.15, 15.0);
      gl_Position = cp;
      float base = uGain * fade * fade * edgeFade * mix(0.66, 1.08, nearRaw) * (1.0 - 0.20 * air);
      vCol = col * base;
    }`;

    const FS = `#version 300 es
    precision highp float;
    in vec3 vCol;
    out vec4 outCol;
    void main() {
      vec2 uv = gl_PointCoord * 2.0 - 1.0;
      float r2 = dot(uv, uv);
      if (r2 > 1.0) discard;
      float a = exp(-r2 * 2.65) * (1.0 - r2);
      outCol = vec4(vCol * a, a);
    }`;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("Shader error:", gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VS);
    const fs = compile(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) return false;
    this.prog = gl.createProgram();
    gl.attachShader(this.prog, vs);
    gl.attachShader(this.prog, fs);
    gl.linkProgram(this.prog);
    if (!gl.getProgramParameter(this.prog, gl.LINK_STATUS)) return false;

    for (const nm of ["uPosA", "uColA", "uPosB", "uColB", "uMorph", "uTime", "uSeed", "uPointBase", "uGain", "uDepth", "uDist", "uScale", "uOffsetY", "uVP"]) {
      this.U[nm] = gl.getUniformLocation(this.prog, nm);
    }
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    return true;
  }

  _makePosTex(data) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, this.TEX_W, this.TEX_H, 0, gl.RGBA, gl.FLOAT, data);
    return tex;
  }

  _makeColTex(data) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.TEX_W, this.TEX_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return tex;
  }

  _buildAmbientDust() {
    const pos = new Float32Array(this.PARTICLE_N * 4);
    const col = new Uint8Array(this.PARTICLE_N * 4);
    const rng = mulberry32(42);
    for (let i = 0; i < this.PARTICLE_N; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.pow(rng(), 0.55) * 1.1;
      pos[4 * i] = Math.cos(a) * r;
      pos[4 * i + 1] = Math.sin(a) * r * 0.72;
      pos[4 * i + 2] = (rng() - 0.5) * 0.6;
      pos[4 * i + 3] = 0.75;
      col[4 * i] = 245; col[4 * i + 1] = 224; col[4 * i + 2] = 192; col[4 * i + 3] = 255;
    }
    return { posTex: this._makePosTex(pos), colTex: this._makeColTex(col), permanent: true, aiDepth: true };
  }

  // Fast 2-pass smoothed foreground/warm-subject depth (instant, 0ms latency while scrubbing)
  _computeFastDepth(rgba, lumBuf, ox, oy, iw, ih) {
    const n = this.GRID_RES;
    const raw = new Float32Array(iw * ih);
    for (let y = 0; y < ih; y++) {
      for (let x = 0; x < iw; x++) {
        const idx = (y + oy) * n + (x + ox);
        const r = rgba[4 * idx] / 255;
        const g = rgba[4 * idx + 1] / 255;
        const b = rgba[4 * idx + 2] / 255;
        const lum = lumBuf[idx];
        const warmth = clamp((r - b) * 0.55 + (r - g * 0.5) * 0.25, 0, 1);
        const cx = (x / Math.max(1, iw - 1)) * 2 - 1;
        const cy = (y / Math.max(1, ih - 1)) * 2 - 1;
        const subjectPrior = Math.exp(-(cx * cx * 1.25 + (cy + 0.04) * (cy + 0.04) * 1.05));
        const groundBias = clamp((cy + 0.25) * 0.16, 0, 0.22);
        raw[y * iw + x] = lum * 0.44 + subjectPrior * 0.40 + warmth * 0.14 + groundBias;
      }
    }
    const rad = Math.max(3, Math.round(Math.max(iw, ih) / 28));
    const sm = boxBlur2D(boxBlur2D(raw, iw, ih, rad), iw, ih, rad);
    for (let i = 0; i < raw.length; i++) sm[i] = 0.72 * sm[i] + 0.28 * raw[i];
    normalizeDepthArray(sm);
    // Gentle sculptural S-curve so subject cleanly separates from background
    for (let i = 0; i < sm.length; i++) {
      const u = sm[i];
      sm[i] = clamp(lerp(u, u * u * (3 - 2 * u), 0.55), 0, 1);
    }
    const near = new Float32Array(n * n);
    for (let y = 0; y < ih; y++) {
      near.set(sm.subarray(y * iw, (y + 1) * iw), (y + oy) * n + ox);
    }
    return near;
  }

  // Exact V2 edge-preserving guided filter on Depth Anything V2 output!
  _applyGuidedDepth(meta, rawDepth, dw, dh) {
    const n = this.GRID_RES;
    const { ox, oy, iw, ih, lumBuf } = meta;
    const guideFull = new Float32Array(iw * ih);
    for (let y = 0; y < ih; y++) {
      for (let x = 0; x < iw; x++) {
        guideFull[y * iw + x] = lumBuf[(y + oy) * n + (x + ox)];
      }
    }
    const gw = Math.max(8, Math.round(iw / 4));
    const gh = Math.max(8, Math.round(ih / 4));
    const rad = Math.max(2, Math.round(Math.max(gw, gh) / 36));
    const I = resizeFloatMap(guideFull, iw, ih, gw, gh);
    const p = normalizeDepthArray(resizeFloatMap(rawDepth, dw, dh, gw, gh));
    const N = gw * gh;
    const II = new Float32Array(N);
    const Ip = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      II[i] = I[i] * I[i];
      Ip[i] = I[i] * p[i];
    }
    const meanI = boxBlur2D(I, gw, gh, rad);
    const meanP = boxBlur2D(p, gw, gh, rad);
    const corrI = boxBlur2D(II, gw, gh, rad);
    const corrIp = boxBlur2D(Ip, gw, gh, rad);
    const a = new Float32Array(N);
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      a[i] = (corrIp[i] - meanI[i] * meanP[i]) / (corrI[i] - meanI[i] * meanI[i] + 0.0015);
      b[i] = meanP[i] - a[i] * meanI[i];
    }
    const meanA = resizeFloatMap(boxBlur2D(a, gw, gh, rad), gw, gh, iw, ih);
    const meanB = resizeFloatMap(boxBlur2D(b, gw, gh, rad), gw, gh, iw, ih);
    const q = new Float32Array(iw * ih);
    for (let i = 0; i < q.length; i++) {
      q[i] = meanA[i] * guideFull[i] + meanB[i];
    }
    normalizeDepthArray(q);
    const near = new Float32Array(n * n);
    for (let y = 0; y < ih; y++) {
      near.set(q.subarray(y * iw, (y + 1) * iw), (y + oy) * n + ox);
    }
    return near;
  }

  _buildSplatBuffers(meta, near) {
    const n = this.GRID_RES, shift = this.GRID_SHIFT;
    const { rgba, lumBuf, ox, oy, iw, ih, seed } = meta;

    const weightBuf = new Float32Array(n * n);
    const invIw = 1 / Math.max(1, iw), invIh = 1 / Math.max(1, ih);
    const seedX = ((seed || 17) % 97) * 0.17;
    const seedY = (((seed || 17) * 7) % 89) * 0.23;
    let totalW = 0;

    for (let y = oy; y < oy + ih; y++) {
      for (let x = ox; x < ox + iw; x++) {
        const idx = y * n + x;
        if (rgba[4 * idx + 3] < 8) continue;
        const dx = lumBuf[Math.min(n * n - 1, idx + 1)] - lumBuf[Math.max(0, idx - 1)];
        const dy = lumBuf[Math.min(n * n - 1, idx + n)] - lumBuf[Math.max(0, idx - n)];
        const grad = Math.min(1, 3.6 * Math.hypot(dx, dy));
        const tone = lumBuf[idx];

        let edgeMask = 1;
        const ux = ((x + 0.5 - ox) * invIw) * 2 - 1;
        const uy = ((y + 0.5 - oy) * invIh) * 2 - 1;
        const rx = Math.max(0, Math.abs(ux) - 0.78) / 0.22;
        const ry = Math.max(0, Math.abs(uy) - 0.78) / 0.22;
        const edgeDist = Math.hypot(rx, ry);
        if (edgeDist > 0.04) {
          const nVal = fbm2((ux + 1) * 2.8 + seedX, (uy + 1) * 2.8 + seedY, 3) - 0.5;
          edgeMask = 1 - smoothstep(0.16, 1.05, clamp(edgeDist + nVal * 0.28, 0, 1.4));
        }
        const w = (0.12 + 0.62 * Math.pow(tone, 0.85) + 0.68 * grad * (0.28 + tone)) * (0.44 + 0.56 * near[idx]) * edgeMask;
        weightBuf[idx] = w;
        totalW += w;
      }
    }

    const pos = new Float32Array(this.PARTICLE_N * 4);
    const col = new Uint8Array(this.PARTICLE_N * 4);
    if (!(totalW > 0)) return { pos, col };

    const rng = mulberry32(seed || 1337);
    const step = totalW / this.PARTICLE_N;
    let cursor = rng() * step, accum = 0, count = 0, lastValid = oy * n + ox;

    const emit = (idx) => {
      const x = idx & (n - 1), y = idx >> shift;
      const base = count * 4;
      const l = lumBuf[idx];
      let gx = ((x + rng()) / n) * 2 - 1;
      let gy = 1 - ((y + rng()) / n) * 2;
      // Volumetric Gaussian depth jitter: foreground stays crisp, distant background breathes gently in Z
      const zScatter = 0.010 + (1 - near[idx]) * 0.045;
      let gz = (near[idx] - 0.5) + zScatter * (rng() - 0.5);

      const ux = ((x + 0.5 - ox) * invIw) * 2 - 1;
      const uy = ((y + 0.5 - oy) * invIh) * 2 - 1;
      const rx = Math.max(0, Math.abs(ux) - 0.76) / 0.24;
      const ry = Math.max(0, Math.abs(uy) - 0.76) / 0.24;
      const fray = clamp(Math.hypot(rx, ry), 0, 1);
      if (fray > 0.05) {
        const scatter = fray * fray * 0.025;
        gx += (rng() - 0.5 + ux * 0.35) * scatter;
        gy += (rng() - 0.5 - uy * 0.35) * scatter;
        gz += (rng() - 0.5) * scatter * 1.25;
      }

      pos[base] = gx; pos[base + 1] = gy; pos[base + 2] = gz; pos[base + 3] = fray;
      const r = rgba[4 * idx] / 255, g = rgba[4 * idx + 1] / 255, b = rgba[4 * idx + 2] / 255;
      const mx = Math.max(r, g, b, 1 / 255);
      // Balanced midtone & shadow lift: clear, vivid faces without clipping bright highlights to white
      const boost = 1 + 0.24 * (Math.min(1 / (0.20 + 0.80 * l), 1 / mx) - 1);
      col[base] = Math.min(255, Math.round(255 * r * boost));
      col[base + 1] = Math.min(255, Math.round(255 * g * boost));
      col[base + 2] = Math.min(255, Math.round(255 * b * boost));
      col[base + 3] = 255;
      count++;
    };

    const lut = this.hilbertLut;
    for (let hi = 0; hi < n * n && count < this.PARTICLE_N; hi++) {
      const idx = lut[hi];
      const w = weightBuf[idx];
      if (w <= 0) continue;
      lastValid = idx;
      accum += w;
      while (accum >= cursor && count < this.PARTICLE_N) {
        emit(idx);
        cursor += step;
      }
    }
    while (count < this.PARTICLE_N) emit(lastValid);
    return { pos, col };
  }

  _sampleImageToGPU(img, seed, key) {
    const n = this.GRID_RES;
    const ctx = this.sampleCtx;
    ctx.clearRect(0, 0, n, n);
    const nw = Math.max(1, img.naturalWidth || img.width);
    const nh = Math.max(1, img.naturalHeight || img.height);
    const aspect = nw / nh;
    let iw = n, ih = n;
    if (aspect >= 1) ih = Math.max(48, Math.round(n / aspect));
    else iw = Math.max(48, Math.round(n * aspect));
    const ox = Math.floor((n - iw) * 0.5);
    const oy = Math.floor((n - ih) * 0.5);
    ctx.drawImage(img, ox, oy, iw, ih);
    const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, n, n).data);

    const lumBuf = new Float32Array(n * n);
    for (let y = oy; y < oy + ih; y++) {
      for (let x = ox; x < ox + iw; x++) {
        const idx = y * n + x;
        lumBuf[idx] = (0.2126 * rgba[4 * idx] + 0.7152 * rgba[4 * idx + 1] + 0.0722 * rgba[4 * idx + 2]) / 255;
      }
    }

    const meta = { key, rgba, lumBuf, ox, oy, iw, ih, seed };
    const near = this._computeFastDepth(rgba, lumBuf, ox, oy, iw, ih);
    const { pos, col } = this._buildSplatBuffers(meta, near);

    return {
      key,
      posTex: this._makePosTex(pos),
      colTex: this._makeColTex(col),
      meta,
      aiDepth: false,
      aiRunning: false
    };
  }

  _runAiDepthOnEntry(entry) {
    if (!entry || entry.aiDepth || entry.aiRunning || this.depthState !== "ready" || !this.depthWorker || !entry.meta) return;
    const spec = this.depthSpec;
    const { ox, oy, iw, ih, rgba } = entry.meta;
    const n = this.GRID_RES;

    const scale = spec.long / Math.max(iw, ih);
    const mult = spec.multiple || 14;
    const w = Math.max(4 * mult, Math.round((iw * scale) / mult) * mult);
    const h = Math.max(4 * mult, Math.round((ih * scale) / mult) * mult);

    // Draw crop onto a clean canvas at exact Depth Anything multiple-of-14 resolution
    const srcCan = document.createElement("canvas");
    srcCan.width = iw;
    srcCan.height = ih;
    const sctx = srcCan.getContext("2d");
    const imgData = sctx.createImageData(iw, ih);
    for (let y = 0; y < ih; y++) {
      const srcRow = ((y + oy) * n + ox) * 4;
      imgData.data.set(rgba.subarray(srcRow, srcRow + iw * 4), y * iw * 4);
    }
    sctx.putImageData(imgData, 0, 0);

    const dstCan = document.createElement("canvas");
    dstCan.width = w;
    dstCan.height = h;
    const dctx = dstCan.getContext("2d", { willReadFrequently: true });
    dctx.drawImage(srcCan, 0, 0, w, h);
    const scaledRgba = dctx.getImageData(0, 0, w, h).data;

    entry.aiRunning = true;
    const reqId = ++this.depthSeq;
    this.depthWaiting.set(reqId, (res) => {
      entry.aiRunning = false;
      if (!this.cache.has(entry.key) || res.type !== "depth") return;
      const guidedNear = this._applyGuidedDepth(entry.meta, res.near, res.w, res.h);
      const { pos, col } = this._buildSplatBuffers(entry.meta, guidedNear);

      const newPosTex = this._makePosTex(pos);
      const newColTex = this._makeColTex(col);
      const oldPosTex = entry.posTex;
      const oldColTex = entry.colTex;
      const upgraded = {
        key: entry.key,
        posTex: newPosTex,
        colTex: newColTex,
        meta: null, // free CPU memory once AI depth is baked!
        aiDepth: true,
        aiRunning: false
      };
      this.cache.set(entry.key, upgraded);

      if (this.currentKey === entry.key && !this.scrubbing) {
        // Smoothly sculpt from fast-depth to true AI 3D depth right in front of the user!
        const prevSlot = { posTex: oldPosTex, colTex: oldColTex, ephemeral: true };
        if (this.slotA && this.slotA.ephemeral) {
          this.gl.deleteTexture(this.slotA.posTex);
          this.gl.deleteTexture(this.slotA.colTex);
        }
        this.slotA = prevSlot;
        this.slotB = upgraded;
        this.activeEntry = upgraded;
        this.morphDur = 0.72;
        this.morphStart = performance.now() / 1000;
      } else {
        if (this.slotA !== entry && this.slotB !== entry) {
          this.gl.deleteTexture(oldPosTex);
          this.gl.deleteTexture(oldColTex);
        }
      }
    });

    this.depthWorker.postMessage({ type: "run", id: reqId, w, h, rgba: scaledRgba.buffer }, [scaledRgba.buffer]);
  }

  _scheduleAiDepth(entry) {
    clearTimeout(this.depthSettleTimer);
    if (!entry || entry.aiDepth || this.depthState !== "ready") return;
    this.depthSettleTimer = setTimeout(() => {
      if (!this.scrubbing && this.activeEntry === entry && !entry.aiDepth) {
        this._runAiDepthOnEntry(entry);
      }
    }, 180);
  }

  showPhoto(photo) {
    if (!this.ok || !photo) return;
    if (photo.id === this.currentKey && !this._pendingPhoto) return;
    this._pendingPhoto = photo;
    if (!this._loading) this._drainPhotoQueue();
  }

  async _drainPhotoQueue() {
    if (this._loading) return;
    this._loading = true;
    try {
      while (this._pendingPhoto) {
        const photo = this._pendingPhoto;
        this._pendingPhoto = null;
        if (!photo || photo.id === this.currentKey) continue;

        const key = photo.id;
        let entry = this.cache.get(key);
        if (!entry) {
          const blob = photo.previewBlob || photo.thumbBlob;
          const src = blob ? URL.createObjectURL(blob) : photo.imageUrl;
          if (!src) continue;
          try {
            const img = await new Promise((res, rej) => {
              const im = new Image();
              im.crossOrigin = "anonymous";
              im.onload = () => res(im);
              im.onerror = rej;
              im.src = src;
            });
            if (blob) URL.revokeObjectURL(src);
            entry = this._sampleImageToGPU(img, Math.abs(photo.timestamp % 100000) || 17, key);
            this.cache.set(key, entry);
            this._evictCache();
          } catch {
            if (blob) URL.revokeObjectURL(src);
            continue;
          }
        }

        if (this.slotA && this.slotA.ephemeral && this.slotA !== this.slotB) {
          this.gl.deleteTexture(this.slotA.posTex);
          this.gl.deleteTexture(this.slotA.colTex);
        }
        this.currentKey = key;
        this.activeEntry = entry;
        this.slotA = this.slotB || entry;
        this.slotB = entry;
        this.morphDur = this.scrubbing ? 0.28 : 1.85;
        this.morphStart = performance.now() / 1000;
        this.morphSeed = ((this.morphSeed * 37 + 19) % 997) + 1;
        this._scheduleAiDepth(entry);
      }
    } finally {
      this._loading = false;
    }
  }

  _evictCache() {
    while (this.cache.size > this.maxCache) {
      let evicted = false;
      for (const [oldKey, old] of this.cache.entries()) {
        if (old && !old.permanent && !old.aiRunning && old !== this.slotA && old !== this.slotB) {
          this.gl.deleteTexture(old.posTex);
          this.gl.deleteTexture(old.colTex);
          this.cache.delete(oldKey);
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
  }

  setScrubbing(active) {
    this.scrubbing = !!active;
    if (!this.scrubbing && this.activeEntry && !this.activeEntry.aiDepth) {
      this._scheduleAiDepth(this.activeEntry);
    }
  }

  setUserOrbiting(active) {
    this.userOrbiting = !!active;
  }

  nudgeOrbit(dYaw, dPitch) {
    this.targetYaw = clamp(this.targetYaw + dYaw, -1.15, 1.15);
    this.targetPitch = clamp(this.targetPitch + dPitch, -0.58, 0.58);
  }

  resetOrbit() {
    this.targetYaw = 0;
    this.targetPitch = 0;
  }

  setPointer(nx, ny) {
    this.pointerX = clamp(nx, -1, 1);
    this.pointerY = clamp(ny, -1, 1);
  }

  setExpanded(exp) {
    this.expanded = !!exp;
  }

  setRelief(v) {
    this.relief = clamp(v, 0.1, 1.0);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(nowSec) {
    if (!this.ok || !this.slotA || !this.slotB) return;
    this.resize();
    const gl = this.gl;
    const W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0.0196, 0.0196, 0.0235, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const portrait = H > W;
    const aspect = W / Math.max(1, H);
    const fovRad = (34 * Math.PI) / 180;
    const dist = portrait ? 4.35 : 3.25;
    const halfH = dist * Math.tan(fovRad * 0.5);
    const halfW = halfH * aspect;

    // Keep the 3D photo floating crisply in the middle-upper canvas with generous dark framing
    const targetOffsetY = portrait
      ? halfH * 0.16
      : halfH * (this.expanded ? 0.30 : 0.20);
    const targetScale = portrait
      ? Math.min(halfW * 0.58, halfH * 0.38)
      : Math.min(halfW * 0.38, halfH * (this.expanded ? 0.44 : 0.52));
    this.offsetYCurr = lerp(this.offsetYCurr, targetOffsetY, 0.11);
    this.scaleCurr = lerp(this.scaleCurr, targetScale, 0.11);

    this.pointerSmoothX = lerp(this.pointerSmoothX, this.pointerX, 0.06);
    this.pointerSmoothY = lerp(this.pointerSmoothY, this.pointerY, 0.06);

    // Gentle spring-back when user finishes spinning the 3D photo
    if (!this.userOrbiting) {
      this.targetYaw *= 0.988;
      this.targetPitch *= 0.988;
    }
    this.orbitYaw = lerp(this.orbitYaw, this.targetYaw, this.userOrbiting ? 0.22 : 0.08);
    this.orbitPitch = lerp(this.orbitPitch, this.targetPitch, this.userOrbiting ? 0.22 : 0.08);

    // Real spherical 3D orbital camera sweep (±21° living parallax + ±66° touch/mouse spin!)
    const autoYaw = Math.sin(nowSec * 0.42) * 0.36;
    const autoPitch = Math.cos(nowSec * 0.29) * 0.085;
    const totalYaw = autoYaw + this.orbitYaw + this.pointerSmoothX * 0.22;
    const totalPitch = clamp(autoPitch + this.orbitPitch - this.pointerSmoothY * 0.12, -0.62, 0.62);

    const cp = Math.cos(totalPitch);
    const ex = Math.sin(totalYaw) * cp * dist;
    const ey = Math.sin(totalPitch) * dist;
    const ez = Math.cos(totalYaw) * cp * dist;

    const proj = mat4Persp(fovRad, aspect, 0.1, 20.0);
    const view = mat4LookAt(ex, ey, ez, 0, this.offsetYCurr * 0.25, 0);
    const vp = mat4Mul(proj, view);

    const morph = clamp((nowSec - this.morphStart) / Math.max(0.05, this.morphDur), 0, 1);

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.slotA.posTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.slotA.colTex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.slotB.posTex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.slotB.colTex);

    gl.uniform1i(this.U.uPosA, 0);
    gl.uniform1i(this.U.uColA, 1);
    gl.uniform1i(this.U.uPosB, 2);
    gl.uniform1i(this.U.uColB, 3);
    gl.uniform1f(this.U.uMorph, morph);
    gl.uniform1f(this.U.uTime, nowSec);
    gl.uniform1f(this.U.uSeed, this.morphSeed);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ptBase = (portrait ? 1.62 : 1.85) * dpr;
    // Goldilocks exposure: vivid & clearly readable without blowing highlights to white
    const photoPxSpan = (this.scaleCurr / Math.max(0.2, halfH)) * H;
    const areaPx = Math.max(12000, photoPxSpan * photoPxSpan * 0.62);
    const cov = (this.PARTICLE_N * (0.34 * ptBase * ptBase)) / areaPx;
    const balancedGain = clamp(1.32 / (cov + 0.62), 0.64, 0.80);
    gl.uniform1f(this.U.uPointBase, ptBase);
    gl.uniform1f(this.U.uGain, balancedGain);
    gl.uniform1f(this.U.uDepth, lerp(0.18, 1.55, this.relief));
    gl.uniform1f(this.U.uDist, dist);
    gl.uniform1f(this.U.uScale, this.scaleCurr);
    gl.uniform1f(this.U.uOffsetY, this.offsetYCurr);
    gl.uniformMatrix4fv(this.U.uVP, false, vp);

    gl.drawArrays(gl.POINTS, 0, this.PARTICLE_N);
  }
}
