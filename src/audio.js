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
