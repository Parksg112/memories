// ============================================================================
// ARCHIVAL V3 — Cinematic Built-In Felt-Piano Ambient Score + Custom Audio Loader
// 100% original procedural Web Audio (zero copyrighted files bundled!).
// ============================================================================

export class AmbientAudio {
  constructor() {
    this.playing = false;
    this.mode = "synth"; // "synth" | "file"
    this.trackName = "PIANO";
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.loopTimer = null;
    this.stepIdx = 0;
    this.audioEl = null;
    this.fileUrl = "";
  }

  loadFile(file) {
    if (!file) return;
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl);
    this.fileUrl = URL.createObjectURL(file);
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.loop = true;
      this.audioEl.volume = 0.55;
    }
    this.audioEl.src = this.fileUrl;
    this.mode = "file";
    this.trackName = file.name.replace(/\.[^.]+$/, "").toUpperCase().slice(0, 14);
    if (this.playing) {
      this._stopSynth();
      this.audioEl.play().catch(() => {});
    }
  }

  toggle() {
    if (this.playing) this.stop();
    else this.start();
    return this.playing;
  }

  start() {
    this.playing = true;
    if (this.mode === "file" && this.audioEl) {
      this._stopSynth();
      this.audioEl.play().catch(() => {});
      return;
    }
    this._startSynth();
  }

  stop() {
    this.playing = false;
    if (this.audioEl) this.audioEl.pause();
    this._stopSynth();
  }

  _buildReverbImpulse(ctx, seconds = 3.2, decay = 2.6) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.5;
      }
    }
    return buf;
  }

  _playFeltNote(freq, startTime, dur, vel = 0.14) {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const ctx = this.ctx;

    // Warm felt-piano voice: fundamental sine + soft octave-harmonic triangle through warm low-pass
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, startTime);

    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.11, startTime);

    lpf.type = "lowpass";
    lpf.frequency.setValueAtTime(Math.min(1800, freq * 3.6), startTime);
    lpf.frequency.exponentialRampToValueAtTime(Math.max(280, freq * 1.3), startTime + dur);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(vel, startTime + 0.045);
    env.gain.exponentialRampToValueAtTime(vel * 0.42, startTime + dur * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc1.connect(lpf);
    osc2.connect(osc2Gain);
    osc2Gain.connect(lpf);
    lpf.connect(env);
    env.connect(this.dryBus);
    env.connect(this.wetBus);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.1);
    osc2.stop(startTime + dur + 0.1);
  }

  _playWarmPad(freqs, startTime, dur) {
    if (!this.ctx || !this.wetBus) return;
    const ctx = this.ctx;
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, startTime);
      g.gain.setValueAtTime(0.0001, startTime);
      g.gain.linearRampToValueAtTime(0.042, startTime + 2.4);
      g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
      osc.connect(g);
      g.connect(this.wetBus);
      osc.start(startTime);
      osc.stop(startTime + dur + 0.15);
    }
  }

  _startSynth() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ctx.destination);

        this.dryBus = this.ctx.createGain();
        this.dryBus.gain.value = 0.58;
        this.dryBus.connect(this.master);

        this.wetBus = this.ctx.createGain();
        this.wetBus.gain.value = 0.72;
        this.reverb = this.ctx.createConvolver();
        this.reverb.buffer = this._buildReverbImpulse(this.ctx, 3.6, 2.4);
        this.wetBus.connect(this.reverb);
        this.reverb.connect(this.master);
      }
      if (this.ctx.state === "suspended") this.ctx.resume();

      // Restful cinematic progression in D major / B minor (warm, nostalgic, unhurried)
      const bars = [
        { bass: 146.83, pad: [146.83, 220.00, 293.66], arp: [293.66, 369.99, 440.00, 554.37, 440.00, 369.99] }, // Dmaj9
        { bass: 123.47, pad: [123.47, 185.00, 293.66], arp: [293.66, 369.99, 440.00, 493.88, 440.00, 369.99] }, // Bm7
        { bass: 98.00,  pad: [98.00,  196.00, 293.66], arp: [246.94, 293.66, 369.99, 440.00, 369.99, 293.66] }, // Gmaj7
        { bass: 110.00, pad: [110.00, 220.00, 329.63], arp: [220.00, 293.66, 329.63, 440.00, 369.99, 329.63] }  // Asus4 -> A
      ];

      const scheduleBar = () => {
        if (!this.playing || !this.ctx) return;
        const bar = bars[this.stepIdx % bars.length];
        this.stepIdx++;
        const t0 = this.ctx.currentTime + 0.04;
        const beat = 0.88; // ~68 BPM slow breathing pulse

        this._playWarmPad(bar.pad, t0, beat * 6.4);
        this._playFeltNote(bar.bass, t0, beat * 5.2, 0.13);

        bar.arp.forEach((freq, idx) => {
          const jitter = idx === 0 ? 0 : 0.018 * (idx % 2);
          this._playFeltNote(freq, t0 + idx * beat + jitter, beat * 3.4, idx === 3 ? 0.12 : 0.09);
        });
      };

      scheduleBar();
      clearInterval(this.loopTimer);
      this.loopTimer = setInterval(scheduleBar, 5280);
    } catch {
      // ignore audio context block
    }
  }

  _stopSynth() {
    clearInterval(this.loopTimer);
    this.loopTimer = null;
  }
}
