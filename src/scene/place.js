// Surface view: what you arrive at when you fly down out of the globe view.
//
// The globe is far too coarse a shape (and NASA's global layers too coarse an image)
// to stand a few tens of metres above the ground, so close in we switch to a local
// "table" of real terrain: a disc showing aerial imagery of one place, from about
// 500 km across down to about 100 m across. Imagery is requested as nested boxes
// (each 4x wider than the last) so there is always something to show while finer
// levels load, and so a descent can run continuously through the scales.
//
// Imagery: Esri World Imagery (export endpoint, keyless, CORS-enabled). It must be
// credited on screen ("Esri, Maxar, Earthstar Geographics"); commercial deployments
// need an ArcGIS account. Swap `imageUrl` below to use another provider.
import * as THREE from 'three';

const M_PER_DEG = 111320;
const LEVELS = 6;
const RATIO = 4; // each level is 4x wider than the last: a gentle step in sharpness, so the joins between them do not show
export const E_MAX = 480000; // metres per ground unit when fully zoomed out (matches the closest globe view)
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
  uniform float uE, uTime, uFade, uHazeAmt;
  uniform vec2 uEdge, uHazeR;     // where the ground fades out / hazes over, in ground units from the centre
  uniform vec3 uHaze;
  varying vec2 vP;
  vec4 level(sampler2D t, vec3 box, float has, vec2 m) {
    vec2 uv = (m - box.xy) / (2.0 * box.z) + 0.5;
    vec2 e = min(uv, 1.0 - uv);
    float inside = smoothstep(0.0, 0.22, min(e.x, e.y)) * has;  // a very wide, soft feather: neighbouring levels differ in tone and sharpness
    return vec4(texture2D(t, clamp(uv, 0.0, 1.0)).rgb, inside);
  }
  void main() {
    float r = length(vP);
    vec2 m = vec2(vP.x, -vP.y) * uE;            // +x east, -z north
    vec3 col = uHaze;
    vec4 c;
    // coarsest first, finer levels painted over wherever they have data
    c = level(uTex[5], uBox[5], uHas[5], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[4], uBox[4], uHas[4], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[3], uBox[3], uHas[3], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[2], uBox[2], uHas[2], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[1], uBox[1], uHas[1], m); col = mix(col, c.rgb, c.a);
    c = level(uTex[0], uBox[0], uHas[0], m); col = mix(col, c.rgb, c.a);
    // distance haze toward the horizon, then a soft fade: no hard edge anywhere
    col = mix(col, uHaze, smoothstep(uHazeR.x, uHazeR.y, r) * uHazeAmt);
    float a = uFade * (1.0 - smoothstep(uEdge.x, uEdge.y, r));
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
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
      uE: { value: this.E }, uTime: { value: 0 }, uFade: { value: 0 }, uHazeAmt: { value: 1 },
      uEdge: { value: new THREE.Vector2(30, 58) }, uHazeR: { value: new THREE.Vector2(4, 34) }, uHaze: { value: new THREE.Color('#0b2536') },
    };
    this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(60, 96).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true }),
    );
    this.disc.renderOrder = -2; // under everything else that is see-through: shadows first, then water, smoke and foam
    this.disc.userData.pick = { type: 'ground' };
    this.root.add(this.disc);
    // things standing on the ground (the story diorama) live in metres, scaled per frame
    this.stageGroup = new THREE.Group(); this.root.add(this.stageGroup);
    this.items = []; // { object, lat, lon, footprint }
  }

  get active() { return this.root.visible; }
  /** World pose of the ground: 1 ground unit = `scale` metres in the room and `E` metres on Earth. */
  setPose(pos, quat, scale) { this.root.position.copy(pos); this.root.quaternion.copy(quat); this.root.scale.setScalar(scale); }
  /**
   * 'horizon': the ground runs off into haze, for views where the camera frames it.
   * 'table': a soft-edged patch about 2 units across, for standing around in a room.
   */
  setStyle(style) {
    const u = this.uniforms;
    if (style === 'table') { u.uEdge.value.set(0.8, 1.45); u.uHazeAmt.value = 0; }
    else { u.uEdge.value.set(30, 58); u.uHazeR.value.set(4, 34); u.uHazeAmt.value = 1; }
  }
  /** Rough equivalent camera height for the current view, for display. */
  get altitude() { return this.E * 0.9; }

  open(lat, lon, E) {
    this.lat = lat; this.lon = lon; this.E = E;
    this.root.visible = true; this.fadeTarget = 1;
    for (const l of this.levels) { l.failedKey = null; }
    this._refresh(true);
  }
  close() { this.fadeTarget = 0; }

  /** Fix the image levels around a destination so a descent does not refetch on the way down. */
  prepare(lat, lon, Etarget, via) {
    this.lat = lat; this.lon = lon; this.locked = true;
    this._setWants(Etarget);
    if (via) {
      // approaching from a distance: widen the coarsest level and centre it on the route, so there is land under the whole flight
      const half = 786432;
      this.levels[LEVELS - 1].want = { key: `via:${half}:${via.lat.toFixed(3)}:${via.lon.toFixed(3)}`, lat: via.lat, lon: via.lon, half };
    }
    this._refresh(true);
  }
  unlock() { this.locked = false; }
  /** True once the widest image (the backdrop for an approach) has arrived. */
  get backdropReady() { const l = this.levels[LEVELS - 1]; return !!l.want && l.key === l.want.key; }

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
      if (w.half > 8.5e6) continue; // wider than the map itself
      if (!force && this.pending >= 4) continue;
      l.loading = w.key; this.pending++;
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.pending--;
        if (l.loading !== w.key) return;
        const tex = new THREE.Texture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true;
        if (l.has) l.tex.dispose();
        Object.assign(l, { key: w.key, lat: w.lat, lon: w.lon, half: w.half, tex, has: 1, loading: null });
        this.uniforms.uTex.value[k] = tex; this.uniforms.uHas.value[k] = 1;
        this.onLoad?.();
      };
      // The provider refuses requests finer than the imagery it holds for a place, so on
      // failure ask again for the same ground at half the pixel size before giving up.
      let size = l.sizeFor === w.key ? l.size : (w.size ?? (k === 0 ? Math.min(2048, this.imageSize * 2) : this.imageSize)); // the level under your nose is fetched at double resolution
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
    this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 4);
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
      const inView = Math.hypot(x, z) < 6;
      it.object.visible = inView && s > 0.015 && this.fade > 0.2;
      it.object.position.set(x, 0.002, z);
      it.object.scale.setScalar(Math.min(s, 3.5) * this.fade);
      it.shown = it.object.visible;
    }
  }
}
