// ============================================================================
// ARCHIVAL V3 — Original Felt-Piano & Warm Ambient Loop (HTML <audio> WAV)
// Synthesizes a lush, warm stereo loop in pure JS and plays via <audio> so it
// works reliably on iPhone Safari (even with the hardware ringer muted!).
// ============================================================================

function buildAmbientPianoWavBlob() {
  const sampleRate = 22050;
  const beatSec = 0.85; // ~70.5 BPM calm breathing pulse
  const barSec = beatSec * 6; // 5.10s per bar
  const numBars = 4;
  const totalSec = barSec * numBars; // 20.4s seamless loop
  const totalSamples = Math.floor(sampleRate * totalSec);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Restful nostalgic progression in D major / B minor (Dmaj9 -> Bm7 -> Gmaj7 -> Asus2)
  const bars = [
    { bass: 146.83, pad: [220.00, 293.66, 369.99], arp: [293.66, 369.99, 440.00, 554.37, 440.00, 369.99] },
    { bass: 123.47, pad: [185.00, 246.94, 369.99], arp: [293.66, 369.99, 440.00, 493.88, 440.00, 369.99] },
    { bass: 98.00,  pad: [196.00, 246.94, 369.99], arp: [246.94, 293.66, 369.99, 440.00, 369.99, 293.66] },
    { bass: 110.00, pad: [220.00, 293.66, 329.63], arp: [220.00, 293.66, 329.63, 440.00, 369.99, 329.63] }
  ];

  // Add a warm felt-piano note wrapped around the seamless loop boundary
  const addPianoNote = (freq, startSec, durSec, amp, pan) => {
    const startIdx = Math.floor(startSec * sampleRate);
    const len = Math.floor(durSec * sampleRate);
    const gL = amp * Math.cos((pan * 0.5 + 0.5) * (Math.PI * 0.5));
    const gR = amp * Math.sin((pan * 0.5 + 0.5) * (Math.PI * 0.5));
    const w1 = (2 * Math.PI * freq) / sampleRate;
    const w2 = (2 * Math.PI * freq * 2.001) / sampleRate;
    const w3 = (2 * Math.PI * freq * 3.002) / sampleRate;
    const attack = Math.max(1, Math.floor(0.032 * sampleRate));

    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env = (i < attack ? i / attack : 1) * Math.exp(-t * 1.15);
      // Warm felt hammer tone: rich fundamental + gently decaying 2nd & 3rd partials
      const h2 = 0.24 * Math.exp(-t * 2.4);
      const h3 = 0.06 * Math.exp(-t * 4.5);
      const s = (Math.sin(w1 * i) + h2 * Math.sin(w2 * i) + h3 * Math.sin(w3 * i)) * env;
      const idx = (startIdx + i) % totalSamples;
      left[idx] += s * gL;
      right[idx] += s * gR;
    }
  };

  // Add a warm breathing cello/pad swell wrapped seamlessly
  const addPadNote = (freq, startSec, durSec, amp, detune = 0.0025) => {
    const startIdx = Math.floor(startSec * sampleRate);
    const len = Math.floor(durSec * sampleRate);
    const wL = (2 * Math.PI * freq * (1 - detune)) / sampleRate;
    const wR = (2 * Math.PI * freq * (1 + detune)) / sampleRate;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const env = Math.sin(Math.PI * u) * Math.sin(Math.PI * u); // ultra-smooth fade in & out
      const idx = (startIdx + i) % totalSamples;
      left[idx] += Math.sin(wL * i) * env * amp;
      right[idx] += Math.sin(wR * i) * env * amp;
    }
  };

  bars.forEach((bar, bIdx) => {
    const tBar = bIdx * barSec;
    // Deep warm bass note
    addPianoNote(bar.bass, tBar, barSec * 1.25, 0.28, -0.15);
    // Swelling ambient strings pad
    bar.pad.forEach((pf, pIdx) => {
      addPadNote(pf, tBar, barSec * 1.35, 0.085, 0.002 + pIdx * 0.0006);
    });
    // Gentle felt-piano arpeggio melody
    bar.arp.forEach((nf, nIdx) => {
      const pan = -0.35 + (nIdx / 5) * 0.70;
      const vel = nIdx === 3 ? 0.24 : nIdx === 0 ? 0.21 : 0.17;
      addPianoNote(nf, tBar + nIdx * beatSec, beatSec * 4.4, vel, pan);
    });
  });

  // Lush stereo feedback delay reverb (wrapped modulo totalSamples for a 100% click-free loop!)
  const taps = [
    { dL: Math.floor(0.29 * sampleRate), dR: Math.floor(0.37 * sampleRate), g: 0.34 },
    { dL: Math.floor(0.61 * sampleRate), dR: Math.floor(0.73 * sampleRate), g: 0.22 },
    { dL: Math.floor(1.13 * sampleRate), dR: Math.floor(1.27 * sampleRate), g: 0.13 }
  ];
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  for (const tap of taps) {
    for (let i = 0; i < totalSamples; i++) {
      const srcL = (i - tap.dL + totalSamples) % totalSamples;
      const srcR = (i - tap.dR + totalSamples) % totalSamples;
      outL[i] += right[srcL] * tap.g;
      outR[i] += left[srcR] * tap.g;
    }
  }

  // Soft-clip & normalize cleanly to ~-3 dB so it's warm, rich, and clearly audible on phone speakers
  let peak = 0.001;
  for (let i = 0; i < totalSamples; i++) {
    const a = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
    if (a > peak) peak = a;
  }
  const scale = 0.78 / peak;

  // Encode 16-bit stereo PCM WAV
  const dataBytes = totalSamples * 4;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) v.setUint8(off + i, str.charCodeAt(i)); };

  writeStr(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 2, true); // stereo
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  writeStr(36, "data");
  v.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < totalSamples; i++) {
    const l = Math.max(-1, Math.min(1, outL[i] * scale));
    const r = Math.max(-1, Math.min(1, outR[i] * scale));
    v.setInt16(pos, Math.round(l * 32767), true);
    v.setInt16(pos + 2, Math.round(r * 32767), true);
    pos += 4;
  }

  return new Blob([buf], { type: "audio/wav" });
}

export class AmbientAudio {
  constructor() {
    this.playing = false;
    this.audioEl = null;
    this.wavUrl = "";

    // Pre-build the WAV loop shortly after load so tapping ON plays synchronously on iOS Safari!
    setTimeout(() => { this._ensureAudio(); }, 500);
  }

  _ensureAudio() {
    if (this.audioEl) return this.audioEl;
    const blob = buildAmbientPianoWavBlob();
    this.wavUrl = URL.createObjectURL(blob);
    const el = new Audio();
    el.src = this.wavUrl;
    el.loop = true;
    el.preload = "auto";
    el.playsInline = true;
    el.setAttribute("playsinline", "");
    el.volume = 0.72;
    this.audioEl = el;
    return el;
  }

  toggle() {
    if (this.playing) this.stop();
    else this.start();
    return this.playing;
  }

  start() {
    const el = this._ensureAudio();
    this.playing = true;
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        this.playing = false;
      });
    }
  }

  stop() {
    this.playing = false;
    if (this.audioEl) {
      try { this.audioEl.pause(); } catch {}
    }
  }
}
