// In-world control panel for devices without a DOM overlay (MR headsets, glasses).
// It renders the same view model as the 2D HUD to a canvas texture, floats beside
// the user with a lazy follow, and is operated with controller / hand rays.
import * as THREE from 'three';
import { STORIES } from '../content/stories.js';
import { LAYERS } from '../data/layers.js';

const W = 1024, H = 768;

export class SpatialPanel {
  constructor(stage, globe, actions) {
    this.stage = stage; this.globe = globe; this.a = actions;
    this.canvas = document.createElement('canvas'); this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.6), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    this.mesh.renderOrder = 10; this.mesh.visible = false;
    stage.scene.add(this.mesh);
    this.buttons = []; this.state = 'boot'; this.enabled = false; this.dirty = true; this.placed = false;
  }
  setEnabled(on) { this.enabled = on; this.mesh.visible = on; this.dirty = true; }
  setState(s) { this.state = s; this.dirty = true; }
  markDirty() { this.dirty = true; }

  update(dt) {
    if (!this.enabled) return;
    const cam = this.stage.viewCamera;
    const pos = cam.getWorldPosition(new THREE.Vector3());
    const f = cam.getWorldDirection(new THREE.Vector3()); f.y = 0; if (f.lengthSq() < 1e-6) return; f.normalize();
    const right = new THREE.Vector3(-f.z, 0, f.x);
    const want = pos.clone().addScaledVector(f, 0.95).addScaledVector(right, 0.5); want.y = pos.y - 0.18;
    if (!this.placed || this.mesh.position.distanceTo(want) > 0.6) { this.target = want; this.placed = true; }
    if (this.target) this.mesh.position.lerp(this.target, Math.min(1, dt * 3));
    this.mesh.lookAt(pos.x, this.mesh.position.y, pos.z);
    if (this.dirty) { this.draw(); this.dirty = false; }
  }

  /** @returns true when the ray hit the panel (even between buttons). */
  handleSelect(raycaster) {
    if (!this.enabled) return false;
    const hit = raycaster.intersectObject(this.mesh, false)[0];
    if (!hit?.uv) return false;
    const x = hit.uv.x * W, y = (1 - hit.uv.y) * H;
    const b = this.buttons.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
    if (b) b.fn();
    return true;
  }

  // ------------------------------------------------------------ drawing
  btn(x, y, w, h, label, fn, { on = false, color = '#59e6ff' } = {}) {
    const g = this.g;
    g.beginPath(); g.roundRect(x, y, w, h, 14);
    g.fillStyle = on ? color : 'rgba(14,38,54,0.9)'; g.fill();
    g.strokeStyle = on ? color : 'rgba(120,220,255,0.45)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = on ? '#021018' : '#e9f8ff'; g.font = '600 24px "Chakra Petch", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label.toUpperCase(), x + w / 2, y + h / 2 + 1, w - 16);
    this.buttons.push({ x, y, w, h, fn });
  }
  wrap(text, x, y, maxW, lh, maxLines) {
    const g = this.g; let line = ''; let n = 0;
    for (const para of text.split('\n')) {
      for (const word of para.split(' ')) {
        const t = line ? `${line} ${word}` : word;
        if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y + n * lh); n++; line = word; if (n >= maxLines) { return n; } } else line = t;
      }
      if (line) { g.fillText(line, x, y + n * lh); n++; line = ''; }
      n += 0.4;
      if (n >= maxLines) return n;
    }
    return n;
  }

  draw() {
    const g = this.g; this.buttons = [];
    g.clearRect(0, 0, W, H);
    g.beginPath(); g.roundRect(4, 4, W - 8, H - 8, 28); g.fillStyle = 'rgba(5,15,24,0.9)'; g.fill();
    g.strokeStyle = 'rgba(120,220,255,0.5)'; g.lineWidth = 3; g.stroke();
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const v = this.viewOf();
    g.fillStyle = v.color || '#6dffc0'; g.font = '500 20px "IBM Plex Mono", monospace'; g.fillText((v.kicker || '').toUpperCase(), 40, 58);
    g.fillStyle = '#e9f8ff'; g.font = '600 40px "Chakra Petch", sans-serif'; g.fillText(v.title, 40, 106, W - 80);
    let y = 136;
    if (this.state === 'placing') {
      g.font = '26px system-ui'; g.fillStyle = '#c6dfea'; this.wrap('Look at the floor or a table until the ring appears, then select Place globe.', 40, y + 30, W - 80, 36, 4);
      this.btn(40, 320, 420, 90, 'Place globe', () => this.a.place(), { on: true });
    } else if (this.state === 'placed') {
      g.font = '26px system-ui'; g.fillStyle = '#c6dfea'; this.wrap('Grip to turn the globe. Grip with both hands and pull apart to make it bigger — up to building size.', 40, y + 30, W - 80, 36, 4);
      this.btn(40, 320, 420, 90, 'Begin', () => this.a.begin(), { on: true });
    } else if (this.state === 'explore') {
      g.font = '500 20px "IBM Plex Mono", monospace'; g.fillStyle = '#8eb2c4'; g.fillText('STORIES', 40, y + 18);
      STORIES.forEach((s, i) => this.btn(40 + (i % 3) * 318, y + 34 + Math.floor(i / 3) * 84, 306, 72, s.short, () => this.a.story(s.id), { color: s.color }));
      y += 34 + 2 * 84 + 30;
      g.textAlign = 'left'; g.font = '500 20px "IBM Plex Mono", monospace'; g.fillStyle = '#8eb2c4'; g.fillText('LIVE DATA LAYER', 40, y + 4);
      LAYERS.forEach((l, i) => this.btn(40 + (i % 4) * 238, y + 20 + Math.floor(i / 4) * 78, 228, 66, l.name, () => this.a.layer(l.id), { on: this.currentLayer?.() === l.id }));
      y += 20 + 2 * 78 + 30;
      const d = this.globe.radius * 2;
      g.textAlign = 'left'; g.font = '500 20px "IBM Plex Mono", monospace'; g.fillStyle = '#8eb2c4'; g.fillText(`GLOBE ⌀ ${d < 10 ? d.toFixed(1) : Math.round(d)} m`, 40, y + 4);
      this.btn(40, y + 20, 228, 66, 'Smaller', () => this.a.scale(1 / 1.5));
      this.btn(278, y + 20, 228, 66, 'Bigger', () => this.a.scale(1.5));
    } else {
      const tiles = v.loading ? [{ label: 'Live reading', value: '···', unit: '', note: 'contacting sensors' }] : (v.tiles || []).slice(0, 4);
      const tw = (W - 80 - (tiles.length - 1) * 12) / Math.max(tiles.length, 1);
      tiles.forEach((t, i) => {
        const x = 40 + i * (tw + 12);
        g.beginPath(); g.roundRect(x, y, tw, 130, 14); g.fillStyle = 'rgba(14,38,54,0.9)'; g.fill();
        g.strokeStyle = t.tone === 'warn' ? 'rgba(255,179,71,0.7)' : 'rgba(120,220,255,0.25)'; g.lineWidth = 2; g.stroke();
        g.textAlign = 'left'; g.fillStyle = '#8eb2c4'; g.font = '18px system-ui'; g.fillText(t.label, x + 14, y + 30, tw - 28);
        g.fillStyle = t.tone === 'warn' ? '#ffb347' : '#e9f8ff'; g.font = '500 40px "IBM Plex Mono", monospace'; g.fillText(`${t.value}`, x + 14, y + 78, tw - 28);
        g.fillStyle = '#8eb2c4'; g.font = '17px system-ui'; g.fillText(`${t.unit || ''} ${t.note || ''}`.trim(), x + 14, y + 110, tw - 28);
      });
      y += 160;
      if (v.text) { g.fillStyle = '#d6ebf3'; g.font = '23px system-ui'; g.textAlign = 'left'; this.wrap(v.text, 40, y + 10, W - 80, 31, 12); }
      const by = H - 100;
      if (v.pages) {
        this.btn(40, by, 200, 70, 'Back', () => this.a.panel('prev'));
        this.btn(252, by, 240, 70, v.page + 1 < v.pages ? 'Next' : 'Done', () => this.a.panel('next'), { on: true });
        g.textAlign = 'left'; g.fillStyle = '#8eb2c4'; g.font = '500 20px "IBM Plex Mono", monospace'; g.fillText(`${v.page + 1} / ${v.pages}`, 512, by + 42);
      }
      this.btn(W - 240, by, 200, 70, 'Close', () => this.a.panel('close'));
    }
    this.tex.needsUpdate = true;
  }

  viewOf() {
    const app = window.earthar?.app;
    this.currentLayer = () => app?.layer;
    if ((this.state === 'story' || this.state === 'probe') && app?.view) return app.view;
    if (this.state === 'placing') return { kicker: 'Live planetary data', title: 'EARTH XR LIVE' };
    if (this.state === 'placed') return { kicker: 'Globe placed', title: 'Ready when you are' };
    return { kicker: 'Live · select with trigger or pinch', title: 'EARTH XR LIVE' };
  }
}
