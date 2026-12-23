// In-world control panel for devices without a DOM overlay (MR headsets, glasses).
// It renders the same view model as the 2D HUD to a canvas texture, floats beside
// the user with a lazy follow, and is operated with controller / hand rays.
import * as THREE from 'three';
import { STORIES } from '../content/stories.js';
import { LAYERS } from '../data/layers.js';
import { storyThumb } from './hud.js';

const W = 1280, H = 960, PAD = 44;
const TABS = [['stories', 'Stories'], ['data', 'Live data'], ['globe', 'Globe']];
const MONO = '"IBM Plex Mono", monospace', DISPLAY = '"Chakra Petch", sans-serif';

export class SpatialPanel {
  constructor(stage, globe, actions) {
    this.stage = stage; this.globe = globe; this.a = actions;
    this.canvas = document.createElement('canvas'); this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.75), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    this.mesh.renderOrder = 10; this.mesh.visible = false;
    stage.scene.add(this.mesh);
    // a dot where each controller / hand ray meets the panel
    this.cursors = [0, 1].map(() => {
      const c = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.011, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }));
      c.renderOrder = 11; c.visible = false; stage.scene.add(c); return c;
    });
    // a floating button on the other side of you: unlock the globe to move and resize it
    const sc = document.createElement('canvas'); sc.width = 640; sc.height = 160; const sg = sc.getContext('2d');
    sg.beginPath(); sg.roundRect(4, 4, 632, 152, 76); sg.fillStyle = 'rgba(5,15,24,0.92)'; sg.fill(); sg.strokeStyle = 'rgba(120,220,255,0.7)'; sg.lineWidth = 4; sg.stroke();
    sg.fillStyle = '#e9f8ff'; sg.font = `600 44px ${DISPLAY}`; sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillText('⌖  RE-PLACE GLOBE', 320, 82);
    const st = new THREE.CanvasTexture(sc); st.colorSpace = THREE.SRGBColorSpace;
    this.side = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.09), new THREE.MeshBasicMaterial({ map: st, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    this.side.renderOrder = 10; this.side.visible = false; stage.scene.add(this.side);
    this.note = '';
    this.buttons = []; this.state = 'boot'; this.enabled = false; this.dirty = true; this.placed = false;
    this.tab = 'stories'; this.hover = -1;
  }
  /** The story pictures, fetched only once this panel is really in use. */
  _loadThumbs() {
    this.thumbs = new Map(STORIES.map((s) => {
      const img = new Image(); img.onload = () => { this.dirty = true; }; img.src = storyThumb(s.id); return [s.id, img];
    }));
  }
  setEnabled(on) { if (on && !this.thumbs) this._loadThumbs(); this.enabled = on; this.mesh.visible = on; if (!on) this.side.visible = false; this.dirty = true; if (!on) for (const c of this.cursors) c.visible = false; }
  setState(s) { this.state = s; this.dirty = true; }
  markDirty() { this.dirty = true; }

  update(dt) {
    if (!this.enabled) return;
    const cam = this.stage.viewCamera;
    const pos = cam.getWorldPosition(new THREE.Vector3());
    const f = cam.getWorldDirection(new THREE.Vector3()); f.y = 0; if (f.lengthSq() < 1e-6) return; f.normalize();
    const right = new THREE.Vector3(-f.z, 0, f.x);
    const pl = this.stage.placement;
    if (pl?.cam0) {
      // once the globe is placed the menu has a fixed home: to the right of where you stood, turned to face you.
      // It does not follow your head, and it is kept clear of the globe however big the globe is.
      const pr = new THREE.Vector3(-pl.f.z, 0, pl.f.x);
      const want = pl.cam0.clone().addScaledVector(pr, 1.15).addScaledVector(pl.f, 0.3); want.y = pl.cam0.y - 0.12;
      const gc = this.globe.anchor.position; const clear = this.globe.radius + 0.7;
      const out = want.clone().sub(gc); out.y = 0; const d = out.length();
      if (this.globe.anchor.visible && d < clear) { if (d < 1e-4) out.copy(pr); want.addScaledVector(out.normalize(), clear - d); }
      this.mesh.position.lerp(want, this.fixed ? Math.min(1, dt * 4) : 1); this.fixed = true;
      this.mesh.lookAt(pl.cam0.x, this.mesh.position.y, pl.cam0.z);
    } else {
      // before that it waits straight ahead of you
      this.fixed = false;
      const want = pos.clone().addScaledVector(f, 1.1); want.y = pos.y - 0.1;
      if (!this.placed || this.mesh.position.distanceTo(want) > 0.6) { this.target = want; this.placed = true; }
      if (this.target) this.mesh.position.lerp(this.target, Math.min(1, dt * 3));
      this.mesh.lookAt(pos.x, this.mesh.position.y, pos.z);
    }
    this._side(pl);
    this._point();
    this._press(dt);
    if (this._hv !== this.hover) { this.hover = this._hv; this.dirty = true; if (this.hover >= 0) window.earthar?.audio?.tone('hover'); } // one comparison, so a hovering finger does not redraw the menu every frame
    if (this.dirty) { this.draw(); this.dirty = false; }
  }

  /** Where rays land on the panel: move the dots, and light up the button under one of them. */
  _point() {
    let hover = -1;
    this.cursors.forEach((cur, i) => {
      const c = this.stage.controllers?.[i];
      const live = c && c.userData.source && c.userData.source.targetRayMode === 'tracked-pointer';
      const hit = live ? this.stage.rayOf(i).intersectObject(this.mesh, false)[0] : null;
      cur.visible = !!hit;
      if (c?.userData.line) c.userData.line.scale.z = hit ? hit.distance : 3; // the beam stops at the panel
      if (!hit) return;
      cur.position.copy(hit.point); cur.quaternion.copy(this.mesh.quaternion);
      const k = this._buttonAt(hit.uv);
      if (k >= 0) hover = k;
    });
    this._hv = hover;
  }
  /** Fingertips work too: push an index finger through a button to press it. */
  _press(dt) {
    this.pressWait = Math.max(0, (this.pressWait ?? 0) - dt);
    const hs = this.stage.hands?.hands ?? []; const l = new THREE.Vector3();
    hs.forEach((h, i) => {
      const z = (this._z ??= [])[i];
      if (!h.tracked || h.pinching) { this._z[i] = null; return; } // a pinch is a ray select, not a press
      this.mesh.worldToLocal(l.copy(h.tip)); this._z[i] = null;
      if (Math.abs(l.x) < 0.5 && Math.abs(l.y) < 0.375 && l.z > -0.08 && l.z < 0.12) {
        const k = this._buttonAt({ x: l.x + 0.5, y: l.y / 0.75 + 0.5 });
        if (k >= 0) this._hv = k;
        if (z != null && z > 0.01 && l.z <= 0.01 && this.pressWait === 0 && k >= 0) { this._fire(k); this.pressWait = 0.6; this.dirty = true; }
        this._z[i] = l.z; return;
      }
      if (!this.side.visible) return;
      this.side.worldToLocal(l.copy(h.tip));
      if (Math.abs(l.x) < 0.18 && Math.abs(l.y) < 0.045 && l.z > -0.08 && l.z < 0.12) {
        if (z != null && z > 0.01 && l.z <= 0.01 && this.pressWait === 0) { this.a.reset(); this.pressWait = 0.6; }
        this._z[i] = l.z;
      }
    });
  }
  _fire(k) { const b = this.buttons[k]; if (b.sfx) window.earthar?.audio?.tone(b.sfx); b.fn(); }
  _buttonAt(uv) {
    const x = uv.x * W, y = (1 - uv.y) * H;
    return this.buttons.findIndex((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
  }
  /** The floating re-place button: on your left once the globe is locked, clear of the globe. */
  _side(pl) {
    const show = !!pl?.cam0 && (this.state === 'explore' || this.state === 'placed') && this.globe.anchor.visible && !window.earthar?.app?.surface;
    this.side.visible = show; if (!show) return;
    const pr = new THREE.Vector3(-pl.f.z, 0, pl.f.x);
    const want = pl.cam0.clone().addScaledVector(pr, -1.0).addScaledVector(pl.f, 0.15); want.y = pl.cam0.y - 0.5; // well out of the way of a hand reaching for the globe
    const gc = this.globe.anchor.position; const clear = this.globe.radius + 0.45;
    const out = want.clone().sub(gc); out.y = 0; const d = out.length();
    if (d < clear) want.addScaledVector(d < 1e-4 ? pr.clone().negate() : out.normalize(), clear - d);
    this.side.position.copy(want); this.side.lookAt(pl.cam0.x, want.y + 0.25, pl.cam0.z);
    const hot = [0, 1].some((i) => this.stage.controllers?.[i]?.userData.source && this.stage.rayOf(i).intersectObject(this.side, false).length);
    this.side.scale.setScalar(hot ? 1.12 : 1);
  }
  /** True when the ray lands on the panel (or the floating button) at all. */
  hits(raycaster) { return this.enabled && (raycaster.intersectObject(this.mesh, false).length > 0 || (this.side.visible && raycaster.intersectObject(this.side, false).length > 0)); }

  /** @returns true when the ray hit the panel (even between buttons). */
  handleSelect(raycaster) {
    if (!this.enabled) return false;
    if (this.side.visible && raycaster.intersectObject(this.side, false).length) { window.earthar?.audio?.tone('open'); this.a.reset(); return true; }
    const hit = raycaster.intersectObject(this.mesh, false)[0];
    if (!hit?.uv) return false;
    const k = this._buttonAt(hit.uv);
    if (k >= 0) { this._fire(k); this.dirty = true; }
    return true;
  }

  // ------------------------------------------------------------ drawing
  /** opts: on (filled), color, dot (colour chip + left-aligned label), img (picture on the left, in front of the label), small */
  btn(x, y, w, h, label, fn, { on = false, color = '#59e6ff', dot = null, img = null, small = false, sfx = 'tap' } = {}) {
    const g = this.g; const hot = this.buttons.length === this.hover;
    g.beginPath(); g.roundRect(x, y, w, h, 16);
    g.fillStyle = on ? color : hot ? 'rgba(40,96,124,0.95)' : 'rgba(14,38,54,0.92)'; g.fill();
    g.strokeStyle = on ? color : hot ? '#9ff0ff' : 'rgba(120,220,255,0.38)'; g.lineWidth = hot ? 4 : 2; g.stroke();
    g.fillStyle = on ? '#021018' : '#e9f8ff'; g.font = `600 ${small ? 24 : 28}px ${DISPLAY}`; g.textBaseline = 'middle';
    if (img?.naturalWidth) {
      const iw = h * 1.18, crop = img.naturalHeight * 1.18; // a near-square cut from the middle of the picture
      g.save(); g.beginPath(); g.roundRect(x + 3, y + 3, iw - 3, h - 6, [13, 0, 0, 13]); g.clip();
      g.drawImage(img, (img.naturalWidth - crop) / 2, 0, crop, img.naturalHeight, x, y, iw, h); g.restore();
      g.fillStyle = dot; g.fillRect(x + iw, y + 3, 4, h - 6);
      g.fillStyle = on ? '#021018' : '#e9f8ff'; g.textAlign = 'left'; g.fillText(label.toUpperCase(), x + iw + 16, y + h / 2 + 1, w - iw - 28);
    } else if (dot) {
      g.fillStyle = dot; g.beginPath(); g.roundRect(x + 16, y + h / 2 - 16, 10, 32, 5); g.fill();
      g.fillStyle = on ? '#021018' : '#e9f8ff'; g.textAlign = 'left'; g.fillText(label.toUpperCase(), x + 42, y + h / 2 + 1, w - 56);
    } else { g.textAlign = 'center'; g.fillText(label.toUpperCase(), x + w / 2, y + h / 2 + 1, w - 24); }
    this.buttons.push({ x, y, w, h, fn, sfx });
  }
  label(text, x, y) { const g = this.g; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = `500 22px ${MONO}`; g.fillStyle = '#8eb2c4'; g.fillText(text.toUpperCase(), x, y); }
  grid(items, cols, y, h, gap, each) {
    const w = (W - PAD * 2 - (cols - 1) * gap) / cols;
    items.forEach((it, i) => each(it, PAD + (i % cols) * (w + gap), y + Math.floor(i / cols) * (h + gap), w, h));
    return y + Math.ceil(items.length / cols) * (h + gap);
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
    g.beginPath(); g.roundRect(4, 4, W - 8, H - 8, 34); g.fillStyle = 'rgba(5,15,24,0.92)'; g.fill();
    g.strokeStyle = 'rgba(120,220,255,0.5)'; g.lineWidth = 3; g.stroke();
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const v = this.viewOf(); const app = window.earthar?.app;
    g.fillStyle = v.color || '#6dffc0'; g.font = `500 22px ${MONO}`; g.fillText((v.kicker || '').toUpperCase(), PAD, 66, W - PAD * 2);
    g.fillStyle = '#e9f8ff'; g.font = `600 46px ${DISPLAY}`; g.fillText(v.title, PAD, 122, W - PAD * 2);
    const body = (text) => { g.font = '30px system-ui'; g.fillStyle = '#c6dfea'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; this.wrap(text, PAD, 210, W - PAD * 2, 42, 6); };
    if (this.state === 'placing') {
      body(this.note || 'Set up your globe. Drag the bar underneath it to move it, and use the buttons below to make it bigger or smaller. Lock it when you are happy.');
      const d = this.globe.radius * 2; const bw = (W - PAD * 2 - 2 * 14) / 3;
      this.label(`Globe size · ${d < 10 ? d.toFixed(1) : Math.round(d)} m across`, PAD, 470);
      this.btn(PAD, 488, bw, 100, 'Smaller', () => this.a.scale(1 / 1.25));
      this.btn(PAD + bw + 14, 488, bw, 100, 'Bigger', () => this.a.scale(1.25));
      this.btn(PAD + 2 * (bw + 14), 488, bw, 100, 'Bring in front of me', () => this.a.front(), { small: true });
      this.btn(PAD, 640, 520, 110, 'Lock globe here', () => this.a.place(), { on: true, sfx: 'lock' });
    } else if (this.state === 'placed') {
      body('Run your hand across the globe to spin it, or pinch and drag in the air. Touch a marker with a fingertip to open its story. Point and pinch to choose things on this menu.');
      this.btn(PAD, 470, 520, 110, 'Begin', () => this.a.begin(), { on: true, sfx: null });
    } else if (this.state === 'explore') {
      // tabs: one clear grid at a time
      const tw = (W - PAD * 2 - 2 * 14) / 3;
      TABS.forEach(([id, name], i) => this.btn(PAD + i * (tw + 14), 156, tw, 72, name, () => { this.tab = id; }, { on: this.tab === id, small: true, sfx: 'tab' }));
      const top = 262;
      if (this.tab === 'stories') {
        this.grid(STORIES, 4, top, 92, 12, (s, x, y, w, h) => this.btn(x, y, w, h, s.short, () => this.a.story(s.id), { dot: s.color, img: this.thumbs?.get(s.id), small: true, sfx: null }));
      } else if (this.tab === 'data') {
        const end = this.grid(LAYERS, 3, top, 100, 14, (l, x, y, w, h) => this.btn(x, y, w, h, l.name, () => this.a.layer(l.id), { on: app?.layer === l.id, small: true, sfx: 'tab' }));
        const sw = (W - PAD * 2 - 2 * 14) / 3;
        this.btn(PAD, end + 16, sw, 90, `Satellites: ${app?.satsOn ? 'on' : 'off'}`, () => this.a.sats(), { on: !!app?.satsOn, color: '#6dffc0', small: true, sfx: app?.satsOn ? 'off' : 'on' });
        this.btn(PAD + sw + 14, end + 16, sw, 90, `Starlink: ${app?.starlinkNote || (app?.starlinkOn ? 'on' : 'off')}`, () => this.a.starlink(), { on: !!app?.starlinkOn, color: '#dfe9ff', small: true, sfx: app?.starlinkOn ? 'off' : 'on' });
        this.btn(PAD + 2 * (sw + 14), end + 16, sw, 90, `Planets: ${app?.planetsOn ? 'on' : 'off'}`, () => this.a.planets(), { on: !!app?.planetsOn, color: '#ffd27a', small: true, sfx: app?.planetsOn ? 'off' : 'on' });
      } else {
        const d = this.globe.radius * 2; const bw = (W - PAD * 2 - 2 * 14) / 3;
        this.label(`Globe · ${d < 10 ? d.toFixed(1) : Math.round(d)} m across`, PAD, top + 22);
        this.btn(PAD, top + 40, bw, 100, 'Smaller', () => this.a.scale(1 / 1.25), { sfx: 'zoom' });
        this.btn(PAD + bw + 14, top + 40, bw, 100, 'Bigger', () => this.a.scale(1.25), { sfx: 'zoom' });
        this.btn(PAD + 2 * (bw + 14), top + 40, bw, 100, 'Move globe', () => this.a.reset(), { small: true });
        this.label('Session', PAD, top + 378);
        this.btn(PAD, top + 396, bw, 100, `Sound: ${this.a.muted() ? 'off' : 'on'}`, () => this.a.sound(this.a.muted()), { small: true });
        this.btn(PAD + bw + 14, top + 396, bw, 100, 'Exit', () => this.a.exit(), { small: true });
      }
      g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = '24px system-ui'; g.fillStyle = '#8eb2c4';
      g.fillText('Run a hand over the globe to spin it · touch a marker to open it · point and pinch to select', PAD, H - 40, W - PAD * 2);
    } else {
      let y = 156;
      const tiles = v.loading ? [{ label: 'Live reading', value: '···', unit: '', note: 'contacting sensors' }] : (v.tiles || []).slice(0, 4);
      const tw = (W - PAD * 2 - (tiles.length - 1) * 14) / Math.max(tiles.length, 1);
      tiles.forEach((t, i) => {
        const x = PAD + i * (tw + 14);
        g.beginPath(); g.roundRect(x, y, tw, 150, 16); g.fillStyle = 'rgba(14,38,54,0.9)'; g.fill();
        g.strokeStyle = t.tone === 'warn' ? 'rgba(255,179,71,0.7)' : 'rgba(120,220,255,0.25)'; g.lineWidth = 2; g.stroke();
        g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#8eb2c4'; g.font = '21px system-ui'; g.fillText(t.label, x + 16, y + 36, tw - 32);
        g.fillStyle = t.tone === 'warn' ? '#ffb347' : '#e9f8ff'; g.font = `500 46px ${MONO}`; g.fillText(`${t.value}`, x + 16, y + 90, tw - 32);
        g.fillStyle = '#8eb2c4'; g.font = '20px system-ui'; g.fillText(`${t.unit || ''} ${t.note || ''}`.trim(), x + 16, y + 126, tw - 32);
      });
      y += 196;
      const text = v.pageText ?? v.text;
      if (text) { g.fillStyle = '#d6ebf3'; g.font = '28px system-ui'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; this.wrap(text, PAD, y, W - PAD * 2, 39, 12); }
      const by = H - 132;
      this.btn(PAD, by, 170, 88, 'Zoom −', () => this.a.zoom(-1), { small: true });
      this.btn(PAD + 184, by, 170, 88, 'Zoom +', () => this.a.zoom(1), { small: true });
      if (v.nav) {
        this.btn(PAD + 392, by, 200, 88, '‹ Previous', () => this.a.panel('prev'), { small: true, sfx: null });
        this.btn(PAD + 606, by, 200, 88, 'Next ›', () => this.a.panel('next'), { small: true, sfx: null });
      }
      this.btn(W - PAD - 300, by, 300, 88, 'Back to globe', () => this.a.panel('close'), { on: true, small: true });
    }
    this.tex.needsUpdate = true;
  }

  viewOf() {
    const app = window.earthar?.app;
    if ((this.state === 'story' || this.state === 'probe') && app?.view) return app.view;
    if (this.state === 'placing') return { kicker: 'Live planetary data', title: 'EARTH XR LIVE' };
    if (this.state === 'placed') return { kicker: 'Globe placed', title: 'Ready when you are' };
    return { kicker: 'Live planetary data', title: 'EARTH XR LIVE' };
  }
}
