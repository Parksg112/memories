// ============================================================================
// ARCHIVAL V3 — WebGL2 3D Luminance-Depth Particle Photo Engine
// Ported from ARCHIVAL V2's sharpened depth-sand shader (zero bubble distortion!)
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
    this.TEX_W = this.isMobile ? 224 : 300;
    this.TEX_H = this.isMobile ? 224 : 300;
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
    this.maxCache = 22;

    this.slotA = null;
    this.slotB = null;
    this.currentKey = "";
    this.morphStart = 0;
    this.morphDur = 1.45;
    this.morphSeed = 17;

    this.relief = 0.72;
    this.expanded = false;
    this.offsetYCurr = 0.30;
    this.scaleCurr = 0.88;
    this.pointerX = 0;
    this.pointerY = 0;
    this.orbitX = 0;
    this.orbitY = 0;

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
      }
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

      float delay = clamp(0.5 - PA.z, 0.0, 1.0) * 0.45 + r1 * 0.55;
      float e = ease5(clamp(uMorph * 1.65 - delay * 0.65, 0.0, 1.0));
      float air = sin(3.14159265 * e);

      vec3 rv = vec3(r1, r2, r3) * 2.0 - 1.0;
      vec3 arc = (rv * 0.14 + flow(PA.xyz * 1.6 + rv * 0.3, uTime * 0.9) * 0.11) * air * (0.28 + length(PB.xyz - PA.xyz) * 0.38);

      vec3 p = mix(PA.xyz, PB.xyz, e) + arc;
      float fray = mix(PA.w, PB.w, e);
      vec3 col = mix(colA, colB, e);

      float breath = sin(uTime * 0.72) * 0.5 + 0.5;
      p.xy *= (1.0 + 0.011 * breath) * uScale;
      p.z = p.z * uDepth * uScale * (1.0 + 0.09 * breath) + 0.012 * breath;

      float edgeHalo = fray * fray * 0.48;
      vec2 radialXY = length(p.xy) > 0.01 ? normalize(p.xy) : vec2(0.0, 1.0);
      p.xy += radialXY * edgeHalo * (0.020 + 0.085 * r1) * uScale;
      p += flow(p * 2.0 + r2 * 3.0, uTime * 0.24) * (0.002 + 0.032 * edgeHalo) * uScale;
      p.z += (r4 - 0.5) * edgeHalo * 0.10 * uScale;
      p.y += uOffsetY;

      vec4 cp = uVP * vec4(p, 1.0);
      float near = clamp(p.z + 0.5, 0.0, 1.0);
      float edgeFade = 1.0 - 0.62 * clamp(fray * 0.85, 0.0, 1.0);
      float sz = uPointBase * (0.60 + 0.88 * r4) * (uDist / max(cp.w, 0.25)) * (1.0 + 0.18 * air);
      float fade = min(1.0, sz / 1.0);

      gl_PointSize = max(sz, 1.0);
      gl_Position = cp;
      float base = uGain * fade * fade * edgeFade * mix(0.58, 1.18, near) * (1.0 - 0.25 * air);
      vCol = col * base;
    }`;

    const FS = `#version 300 es
    precision highp float;
    in vec3 vCol;
    out vec4 outCol;
    void main() {
      float a = smoothstep(1.0, 0.28, length(gl_PointCoord * 2.0 - 1.0));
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
    return { posTex: this._makePosTex(pos), colTex: this._makeColTex(col), permanent: true };
  }

  _sampleImageToGPU(img, seed) {
    const n = this.GRID_RES, shift = this.GRID_SHIFT;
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
    const rgba = ctx.getImageData(0, 0, n, n).data;

    const lumBuf = new Float32Array(n * n);
    const near = new Float32Array(n * n);
    let dMin = Infinity, dMax = -Infinity;
    for (let y = oy; y < oy + ih; y++) {
      for (let x = ox; x < ox + iw; x++) {
        const idx = y * n + x;
        const lum = (0.2126 * rgba[4 * idx] + 0.7152 * rgba[4 * idx + 1] + 0.0722 * rgba[4 * idx + 2]) / 255;
        lumBuf[idx] = lum;
        const cx = ((x - ox) / Math.max(1, iw - 1)) * 2 - 1;
        const cy = ((y - oy) / Math.max(1, ih - 1)) * 2 - 1;
        const centerPrior = Math.max(0, 1 - Math.hypot(cx * 0.88, cy * 0.85)) * 0.42;
        const d = lum * 0.65 + centerPrior;
        near[idx] = d;
        if (d < dMin) dMin = d;
        if (d > dMax) dMax = d;
      }
    }
    const span = Math.max(1e-5, dMax - dMin);
    for (let i = 0; i < n * n; i++) near[i] = clamp((near[i] - dMin) / span, 0, 1);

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
        const grad = Math.min(1, 3.5 * Math.hypot(dx, dy));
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
        const w = (0.12 + 0.62 * Math.pow(tone, 0.85) + 0.68 * grad * (0.28 + tone)) * (0.48 + 0.52 * near[idx]) * edgeMask;
        weightBuf[idx] = w;
        totalW += w;
      }
    }

    const pos = new Float32Array(this.PARTICLE_N * 4);
    const col = new Uint8Array(this.PARTICLE_N * 4);
    if (!(totalW > 0)) return { posTex: this._makePosTex(pos), colTex: this._makeColTex(col) };

    const rng = mulberry32(seed || 1337);
    const step = totalW / this.PARTICLE_N;
    let cursor = rng() * step, accum = 0, count = 0, lastValid = oy * n + ox;

    const emit = (idx) => {
      const x = idx & (n - 1), y = idx >> shift;
      const base = count * 4;
      const l = lumBuf[idx];
      let gx = ((x + rng()) / n) * 2 - 1;
      let gy = 1 - ((y + rng()) / n) * 2;
      let gz = near[idx] - 0.5 + 0.004 * (rng() - 0.5);

      const ux = ((x + 0.5 - ox) * invIw) * 2 - 1;
      const uy = ((y + 0.5 - oy) * invIh) * 2 - 1;
      const rx = Math.max(0, Math.abs(ux) - 0.76) / 0.24;
      const ry = Math.max(0, Math.abs(uy) - 0.76) / 0.24;
      const fray = clamp(Math.hypot(rx, ry), 0, 1);
      if (fray > 0.05) {
        const scatter = fray * fray * 0.022;
        gx += (rng() - 0.5 + ux * 0.35) * scatter;
        gy += (rng() - 0.5 - uy * 0.35) * scatter;
        gz += (rng() - 0.5) * scatter * 1.1;
      }

      pos[base] = gx; pos[base + 1] = gy; pos[base + 2] = gz; pos[base + 3] = fray;
      const r = rgba[4 * idx] / 255, g = rgba[4 * idx + 1] / 255, b = rgba[4 * idx + 2] / 255;
      const mx = Math.max(r, g, b, 1 / 255);
      const boost = 1 + 0.36 * (Math.min(1 / (0.14 + 0.86 * l), 1 / mx) - 1);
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
    return { posTex: this._makePosTex(pos), colTex: this._makeColTex(col) };
  }

  async showPhoto(photo) {
    if (!this.ok || !photo) return;
    const key = photo.id;
    if (key === this.currentKey) return;
    this.currentKey = key;

    let entry = this.cache.get(key);
    if (!entry) {
      const blob = photo.previewBlob || photo.thumbBlob;
      const src = blob ? URL.createObjectURL(blob) : photo.imageUrl;
      if (!src) return;
      try {
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.crossOrigin = "anonymous";
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = src;
        });
        if (blob) URL.revokeObjectURL(src);
        if (this.currentKey !== key) return; // user scrubbed past
        entry = this._sampleImageToGPU(img, Math.abs(photo.timestamp % 100000) || 17);
        this.cache.set(key, entry);
        if (this.cache.size > this.maxCache) {
          const oldestKey = this.cache.keys().next().value;
          const old = this.cache.get(oldestKey);
          if (old && !old.permanent && old !== this.slotA && old !== this.slotB) {
            this.gl.deleteTexture(old.posTex);
            this.gl.deleteTexture(old.colTex);
            this.cache.delete(oldestKey);
          }
        }
      } catch {
        if (blob) URL.revokeObjectURL(src);
        return;
      }
    }

    this.slotA = this.slotB || entry;
    this.slotB = entry;
    this.morphStart = performance.now() / 1000;
    this.morphSeed = ((this.morphSeed * 37 + 19) % 997) + 1;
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
    const targetOffsetY = this.expanded ? (portrait ? 0.44 : 0.36) : (portrait ? 0.30 : 0.24);
    const targetScale = this.expanded ? (portrait ? 0.72 : 0.76) : (portrait ? 0.84 : 0.90);
    this.offsetYCurr = lerp(this.offsetYCurr, targetOffsetY, 0.09);
    this.scaleCurr = lerp(this.scaleCurr, targetScale, 0.09);

    this.orbitX = lerp(this.orbitX, this.pointerX * 0.26, 0.07);
    this.orbitY = lerp(this.orbitY, this.pointerY * 0.14, 0.07);

    const swayX = Math.sin(nowSec * 0.34) * 0.14 + this.orbitX;
    const swayY = Math.cos(nowSec * 0.27) * 0.06 - this.orbitY;
    const dist = portrait ? 3.55 : 2.95;

    const proj = mat4Persp((34 * Math.PI) / 180, W / Math.max(1, H), 0.1, 20.0);
    const view = mat4LookAt(swayX, swayY, dist, 0, 0, 0);
    const vp = mat4Mul(proj, view);

    const morph = clamp((nowSec - this.morphStart) / this.morphDur, 0, 1);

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
    gl.uniform1f(this.U.uPointBase, (portrait ? 2.1 : 2.25) * dpr);
    gl.uniform1f(this.U.uGain, 0.78);
    gl.uniform1f(this.U.uDepth, lerp(0.08, 0.72, this.relief));
    gl.uniform1f(this.U.uDist, dist);
    gl.uniform1f(this.U.uScale, this.scaleCurr);
    gl.uniform1f(this.U.uOffsetY, this.offsetYCurr);
    gl.uniformMatrix4fv(this.U.uVP, false, vp);

    gl.drawArrays(gl.POINTS, 0, this.PARTICLE_N);
  }
}
