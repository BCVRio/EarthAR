// Small audio manager for the recovered voice-over and SFX (AAC .m4a, as shipped
// in the original build). Channels: one voice-over, one ambience loop, one-shots.
const BASE = 'assets/audio/';
// recovered clips are AAC (.m4a); newer ones name their own extension
const src = (name) => `${BASE}${name}${name.includes('.') ? '' : '.m4a'}`;

export class AudioManager {
  constructor() {
    this.muted = false;
    this.vo = new Audio();
    this.loop = new Audio();
    this.loop.loop = true;
    this.loop.volume = 0.35;
    this.shots = new Set();
  }

  /** Call from a user gesture so mobile browsers allow later playback. */
  unlock() {
    for (const a of [this.vo, this.loop]) {
      a.muted = true;
      a.play().catch(() => {});
      a.pause();
      a.muted = this.muted;
    }
  }

  setMuted(m) {
    this.muted = m;
    for (const a of [this.vo, this.loop, ...this.shots]) a.muted = m;
  }

  /**
   * Interface sounds, made on the spot (no files): short, soft, glassy tones in one family.
   * kind: tap | on | off | tab | zoom | hover | lock | open | close | grab | drop | error
   */
  tone(kind = 'tap') {
    if (this.muted) return;
    try {
      const C = (this.ctx ??= new (window.AudioContext || window.webkitAudioContext)());
      if (C.state === 'suspended') C.resume();
      const now = C.currentTime; if (kind === 'hover' && now - (this._hoverAt ?? -1) < 0.08) return; if (kind === 'hover') this._hoverAt = now;
      // each note: [start s, from Hz, to Hz, length s, level, wave]
      const N = {
        tap: [[0, 880, 1320, 0.07, 0.16, 'sine']],
        tab: [[0, 1180, 1180, 0.045, 0.12, 'triangle']],
        zoom: [[0, 720, 960, 0.06, 0.12, 'sine']],
        hover: [[0, 1900, 1900, 0.022, 0.035, 'sine']],
        on: [[0, 660, 660, 0.07, 0.15, 'sine'], [0.07, 990, 990, 0.11, 0.15, 'sine']],
        off: [[0, 880, 880, 0.07, 0.13, 'sine'], [0.07, 587, 587, 0.11, 0.13, 'sine']],
        open: [[0, 523, 784, 0.12, 0.13, 'sine'], [0.08, 1047, 1568, 0.16, 0.09, 'sine']],
        close: [[0, 784, 440, 0.13, 0.13, 'sine']],
        lock: [[0, 196, 98, 0.16, 0.22, 'sine'], [0.03, 1320, 1320, 0.2, 0.09, 'sine']],
        grab: [[0, 330, 495, 0.08, 0.14, 'triangle']],
        drop: [[0, 495, 262, 0.1, 0.14, 'triangle']],
        error: [[0, 220, 196, 0.16, 0.14, 'sawtooth']],
      }[kind] ?? [];
      for (const [t, f0, f1, len, level, wave] of N) {
        const o = C.createOscillator(), g = C.createGain();
        o.type = wave; o.frequency.setValueAtTime(f0, now + t); o.frequency.exponentialRampToValueAtTime(f1, now + t + len);
        g.gain.setValueAtTime(0.0001, now + t); g.gain.exponentialRampToValueAtTime(level, now + t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, now + t + len + 0.09);
        o.connect(g).connect(C.destination); o.start(now + t); o.stop(now + t + len + 0.12);
      }
    } catch { /* no audio available: stay silent */ }
  }

  play(name, volume = 0.8) {
    if (!name) return;
    const a = new Audio(src(name));
    a.volume = volume;
    a.muted = this.muted;
    this.shots.add(a);
    a.addEventListener('ended', () => this.shots.delete(a));
    a.play().catch(() => this.shots.delete(a));
  }

  /** Play one narration clip, or a list of clips back to back as one continuous read. `onStep(i)` fires as each begins. */
  voice(name, onStep) {
    this.vo.pause();
    this.vo.onended = null;
    if (!name || !name.length) return;
    const list = Array.isArray(name) ? name : [name];
    const run = (i) => {
      this.vo.src = src(list[i]);
      this.vo.currentTime = 0;
      this.vo.onended = i + 1 < list.length ? () => run(i + 1) : null; // the same element carries on, so no new tap is needed on phones
      onStep?.(i);
      this.vo.play().catch(() => {});
    };
    run(0);
  }

  ambience(name) {
    this.loop.pause();
    if (!name) return;
    this.loop.src = src(name);
    this.loop.play().catch(() => {});
  }

  stopAll() {
    this.vo.pause();
    this.loop.pause();
  }
}
