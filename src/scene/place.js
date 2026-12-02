// Surface view: what you arrive at when you fly down out of the globe view.
//
// The globe is far too coarse a shape (and NASA's global layers too coarse an image)
// to stand a few tens of metres above the ground, so close in we switch to a local
// "table" of real terrain: a disc showing aerial imagery of one place, from about
// 500 km across down to about 100 m across. Imagery is requested as nested boxes
// (each 8x wider than the last) so there is always something to show while finer
// levels load, and so a descent can run continuously through the scales.
//
// Imagery: Esri World Imagery (export endpoint, keyless, CORS-enabled). It must be
// credited on screen ("Esri, Maxar, Earthstar Geographics"); commercial deployments
// need an ArcGIS account. Swap `imageUrl` below to use another provider.
import * as THREE from 'three';

const M_PER_DEG = 111320;
const LEVELS = 4;
const RATIO = 8;
export const E_MAX = 260000; // metres, half-width of the view when fully zoomed out
export const E_MIN = 55;     // about 110 m across: a camera roughly 50-100 m up

const imageUrl = (lat, lon, half, size) => {
  const dLat = half / M_PER_DEG, dLon = half / (M_PER_DEG * Math.max(0.05, Math.cos(lat * Math.PI / 180)));
  const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((x) => x.toFixed(6)).join(',');
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=${size},${size}&format=jpg&f=image`;
};

const VERT = /* glsl */ `
  varying vec2 vP;
  void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */ `
  uniform sampler2D uTex[${LEVELS}];
  uniform vec3 uBox[${LEVELS}];   // xy = level centre relative to view centre (metres east, north), z = half-width (metres)
  uniform float uHas[${LEVELS}];
  uniform float uE, uTime, uFade;
  varying vec2 vP;
  vec4 level(sampler2D t, vec3 box, float has, vec2 m) {
    vec2 uv = (m - box.xy) / (2.0 * box.z) + 0.5;
    vec2 e = min(uv, 1.0 - uv);
    float inside = smoothstep(0.0, 0.02, min(e.x, e.y)) * has;
    return vec4(texture2D(t, clamp(uv, 0.0, 1.0)).rgb, inside);
  }
  void main() {
    float r = length(vP);
    if (r > 1.0) discard;
    vec2 m = vec2(vP.x, -vP.y) * uE;            // +x east, -z north
    vec3 col = vec3(0.02, 0.06, 0.10);
    vec4 c;
    // coarsest first, finer levels painted over wherever they have data
    c = level(uTex[3], uBox[3], uHas[3], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[2], uBox[2], uHas[2], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[1], uBox[1], uHas[1], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[0], uBox[0], uHas[0], m); col = mix(col, c.rgb, c.a);
    // instrument rim + soft edge
    float rim = smoothstep(0.965, 0.985, r) * (1.0 - smoothstep(0.985, 1.0, r));
    col += vec3(0.25, 0.9, 1.0) * rim * 0.9;
    col *= 1.0 - 0.35 * smoothstep(0.75, 1.0, r);
    float sweep = smoothstep(0.012, 0.0, abs(r - fract(uTime * 0.12))) * 0.10;
    col += vec3(0.3, 0.9, 1.0) * sweep;
    gl_FragColor = vec4(col, uFade * (1.0 - smoothstep(0.992, 1.0, r)));
    #include <colorspace_fragment>
  }`;

const pow2 = (x) => Math.pow(2, Math.ceil(Math.log2(x)));

export class Place {
  constructor({ imageSize = 1024 } = {}) {
    this.imageSize = imageSize;
    this.root = new THREE.Group(); this.root.visible = false;
    this.lat = 0; this.lon = 0; this.E = E_MAX; this.fade = 0; this.fadeTarget = 0;
    this.locked = false; this.time = 0; this.pending = 0;
    const blank = new THREE.DataTexture(new Uint8Array([8, 20, 30, 255]), 1, 1); blank.needsUpdate = true;
    this.levels = Array.from({ length: LEVELS }, () => ({ key: null, want: null, lat: 0, lon: 0, half: 1, tex: blank, has: 0 }));
    this.uniforms = {
      uTex: { value: this.levels.map((l) => l.tex) },
      uBox: { value: this.levels.map(() => new THREE.Vector3(0, 0, 1)) },
      uHas: { value: this.levels.map(() => 0) },
      uE: { value: this.E }, uTime: { value: 0 }, uFade: { value: 0 },
    };
    this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(1, 128).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true }),
    );
    this.disc.userData.pick = { type: 'ground' };
    this.root.add(this.disc);
    // things standing on the ground (the story diorama) live in metres, scaled per frame
    this.stageGroup = new THREE.Group(); this.root.add(this.stageGroup);
    this.items = []; // { object, lat, lon, footprint }
  }

  get active() { return this.root.visible; }
  /** Rough equivalent camera height for the current view, for display. */
  get altitude() { return this.E * 0.9; }

  open(lat, lon, E) {
    this.lat = lat; this.lon = lon; this.E = E;
    this.root.visible = true; this.fadeTarget = 1;
    this._refresh(true);
  }
  close() { this.fadeTarget = 0; }

  /** Fix the image levels around a destination so a descent does not refetch on the way down. */
  prepare(lat, lon, Etarget) {
    this.lat = lat; this.lon = lon; this.locked = true;
    this._setWants(Etarget);
  }
  unlock() { this.locked = false; }

  addItem(object, lat, lon, footprint) {
    const item = { object, lat, lon, footprint };
    this.items.push(item); this.stageGroup.add(object); return item;
  }
  removeItem(item) {
    const i = this.items.indexOf(item);
    if (i >= 0) { this.items.splice(i, 1); this.stageGroup.remove(item.object); }
  }

  panBy(eastMetres, northMetres) {
    this.lat = THREE.MathUtils.clamp(this.lat + northMetres / M_PER_DEG, -85, 85);
    this.lon = ((this.lon + eastMetres / (M_PER_DEG * Math.cos(this.lat * Math.PI / 180)) + 540) % 360) - 180;
  }
  zoomBy(f, min = E_MIN) { this.E = THREE.MathUtils.clamp(this.E / f, min, E_MAX * 1.2); }

  /** lat / lon under a point on the disc (root-local x, z in disc units). */
  locate(x, z) {
    const north = -z * this.E, east = x * this.E;
    return { lat: this.lat + north / M_PER_DEG, lon: this.lon + east / (M_PER_DEG * Math.cos(this.lat * Math.PI / 180)) };
  }

  _setWants(E) {
    const h0 = pow2(E * 1.35);
    for (let k = 0; k < LEVELS; k++) {
      const half = h0 * Math.pow(RATIO, k);
      const step = half / 2 / M_PER_DEG; // snap centres so small pans reuse the same image
      const lat = THREE.MathUtils.clamp(Math.round(this.lat / step) * step, -89, 89);
      const stepLon = step / Math.max(0.05, Math.cos(lat * Math.PI / 180));
      const lon = Math.round(this.lon / stepLon) * stepLon;
      this.levels[k].want = { key: `${half}:${lat.toFixed(5)}:${lon.toFixed(5)}`, lat, lon, half };
    }
  }

  _refresh(force) {
    if (!this.locked) this._setWants(this.E);
    for (const [k, l] of this.levels.entries()) {
      const w = l.want;
      if (!w || w.key === l.key || w.key === l.loading) continue;
      if (!force && this.pending >= 3) continue;
      l.loading = w.key; this.pending++;
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.pending--;
        if (l.loading !== w.key) return;
        const tex = new THREE.Texture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true;
        if (l.has) l.tex.dispose();
        Object.assign(l, { key: w.key, lat: w.lat, lon: w.lon, half: w.half, tex, has: 1, loading: null });
        this.uniforms.uTex.value[k] = tex; this.uniforms.uHas.value[k] = 1;
        this.onLoad?.();
      };
      // The provider refuses requests finer than the imagery it holds for a place, so on
      // failure ask again for the same ground at half the pixel size before giving up.
      let size = l.sizeFor === w.key ? l.size : this.imageSize;
      img.onerror = () => {
        if (l.loading === w.key && size > 128) { size = Math.round(size / 2); img.src = imageUrl(w.lat, w.lon, w.half, size); return; }
        this.pending--; l.loading = null; l.failedAt = this.time; l.failedKey = w.key; this.onError?.();
      };
      if (l.failedKey === w.key && this.time - l.failedAt < 30) { this.pending--; l.loading = null; continue; }
      img.src = imageUrl(w.lat, w.lon, w.half, size);
    }
  }

  update(dt) {
    this.time += dt;
    this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 5);
    if (this.fadeTarget === 0 && this.fade < 0.01 && this.root.visible) { this.root.visible = false; this.fade = 0; }
    if (!this.root.visible) return;
    this._tick = (this._tick ?? 0) - dt;
    if (this._tick <= 0) { this._tick = 0.3; this._refresh(false); }
    const u = this.uniforms;
    u.uE.value = this.E; u.uTime.value = this.time; u.uFade.value = this.fade;
    const cos = Math.cos(this.lat * Math.PI / 180);
    for (const [k, l] of this.levels.entries()) {
      u.uBox.value[k].set((l.lon - this.lon) * M_PER_DEG * cos, (l.lat - this.lat) * M_PER_DEG, l.half);
    }
    for (const it of this.items) {
      const east = (it.lon - this.lon) * M_PER_DEG * cos, north = (it.lat - this.lat) * M_PER_DEG;
      const s = it.footprint / this.E;                // footprint in disc units
      const x = east / this.E, z = -north / this.E;
      const inView = Math.hypot(x, z) < 1.0 - Math.min(0.5, s * 0.5) + 0.3;
      it.object.visible = inView && s > 0.015 && this.fade > 0.2;
      it.object.position.set(x, 0.002, z);
      it.object.scale.setScalar(Math.min(s, 3.5) * this.fade);
      it.shown = it.object.visible;
    }
  }
}
