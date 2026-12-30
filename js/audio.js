// ============================================================================
// ARCHIVAL V3 — Optional Ambient Web Audio Synth + Custom Local Music Player
// Zero copyrighted files bundled — 100% safe for public open-source sharing!
// ============================================================================

export class AmbientAudio {
  constructor() {
    this.playing = false;
    this.mode = "synth"; // "synth" | "file"
    this.trackName = "SYNTH";
    this.ctx = null;
    this.master = null;
    this.chordTimer = null;
    this.chordIdx = 0;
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

  _startSynth() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.14;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 920;
        filter.connect(this.master);
        this.master.connect(this.ctx.destination);
        this.filter = filter;
      }
      if (this.ctx.state === "suspended") this.ctx.resume();

      const chords = [
        [261.63, 329.63, 392.00, 493.88], // Cmaj7
        [174.61, 261.63, 329.63, 440.00], // Fmaj7
        [220.00, 261.63, 329.63, 392.00], // Am7
        [196.00, 293.66, 329.63, 440.00]  // G6sus
      ];

      const playPad = () => {
        if (!this.playing || !this.ctx) return;
        const now = this.ctx.currentTime;
        const notes = chords[this.chordIdx % chords.length];
        this.chordIdx++;
        for (const freq of notes) {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq * 0.5, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.16, now + 2.2);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 6.4);
          osc.connect(g);
          g.connect(this.filter);
          osc.start(now);
          osc.stop(now + 6.6);
        }
      };

      playPad();
      clearInterval(this.chordTimer);
      this.chordTimer = setInterval(playPad, 5200);
    } catch {
      // ignore audio context block
    }
  }

  _stopSynth() {
    clearInterval(this.chordTimer);
    this.chordTimer = null;
  }
}
