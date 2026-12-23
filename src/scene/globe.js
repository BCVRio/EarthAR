// The data globe: a real-imagery Earth with a live day/night line, satellite data
// layers, story beacons, live event points and the recovered story dioramas.
//
// Scene graph
//   anchor  – world placement; uniform scale = globe radius in metres
//     spin  – user rotation (unit sphere space: the Earth has radius 1 here)
//       earth sphere, atmosphere, beacons, event points, probe pin
//       stage – recovered EarthXR model, re-centred and scaled to the unit sphere
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STORIES } from '../content/stories.js';
import { eventStyle, subsolar } from '../data/live.js';
import { PROFILE } from '../profile.js';
import { attachFx } from './fx.js';

const DEG = Math.PI / 180;
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _labelBase = new THREE.Vector3(0.31, 0.31 * 96 / 512, 1); // half-size label sprite
// The recovered model's continents are rotated relative to a standard sphere
// mapping; this aligns real imagery with the diorama / marker positions.
const LON_SHIFT = 60 * DEG;
const EARTH_KM = 12742;

/** Unit direction (spin space) for a latitude / longitude in degrees. */
export function dirFromLatLon(lat, lon, out = new THREE.Vector3()) {
  const p = lat * DEG, l = lon * DEG + LON_SHIFT;
  return out.set(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l));
}
export function latLonFromDir(d) {
  const n = d.clone().normalize();
  const lat = Math.asin(n.y) / DEG;
  let lon = (Math.atan2(-n.z, n.x) - LON_SHIFT) / DEG;
  lon = ((lon + 540) % 360) - 180;
  return { lat, lon };
}

const EARTH_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vObjN; varying vec3 vViewN; varying vec3 vViewPos; varying vec3 vObjV;
  void main() {
    vUv = uv; vObjN = normalize(position);
    // direction to the viewer in the globe's own space, where the sun is known
    vObjV = (cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz) * mat3(modelMatrix);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mv.xyz; vViewN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
  }`;
const EARTH_FRAG = /* glsl */ `
  uniform sampler2D uDay, uNight, uData, uPatch;
  uniform vec4 uPatchBox;
  uniform vec3 uSun; uniform float uDataMix, uTime, uReveal, uGrid, uSunMix, uPatchMix, uPatchBase;
  varying vec2 vUv; varying vec3 vObjN; varying vec3 vViewN; varying vec3 vViewPos; varying vec3 vObjV;
  float line(float v, float w) { float f = abs(fract(v - 0.5) - 0.5) / fwidth(v); return 1.0 - min(f / w, 1.0); }
  void main() {
    float y01 = vObjN.y * 0.5 + 0.5;
    if (y01 > uReveal) discard;
    vec3 day = texture2D(uDay, vUv).rgb;
    // high-resolution regional patch, fetched for the area in view when zoomed in
    vec2 puv = (vUv - uPatchBox.xy) / (uPatchBox.zw - uPatchBox.xy);
    vec2 pe = min(puv, 1.0 - puv);
    float pm = smoothstep(0.0, 0.03, min(pe.x, pe.y)) * uPatchMix;
    vec4 pt = texture2D(uPatch, clamp(puv, 0.0, 1.0));
    day = mix(day, pt.rgb, pm * uPatchBase);
    vec3 night = texture2D(uNight, vUv).rgb;
    float sunDot = dot(normalize(vObjN), uSun);
    float dayAmt = mix(1.0, smoothstep(-0.10, 0.22, sunDot), uSunMix);
    float lum = dot(day, vec3(0.299, 0.587, 0.114));
    vec3 dayC = mix(vec3(lum), day, 0.92) * vec3(0.94, 1.0, 1.08) * mix(1.0, 0.72 + 0.5 * max(sunDot, 0.0), uSunMix);
    float lights = clamp((night.r - night.b) * 7.0 + (dot(night, vec3(0.333)) - 0.32) * 2.5, 0.0, 1.0);
    vec3 nightC = (day * vec3(0.20, 0.27, 0.42) + vec3(0.004, 0.010, 0.022)) + vec3(1.0, 0.76, 0.42) * lights * 1.9;
    vec3 col = mix(nightC, dayC, dayAmt);
    // sunlight glancing off open water: a broad sheen with a tight bright heart (none on land, ice or the night side)
    vec3 on = normalize(vObjN), ov = normalize(vObjV);
    float sea = smoothstep(0.02, 0.10, day.b - max(day.r, day.g * 0.82)) * (1.0 - smoothstep(0.30, 0.55, lum));
    float rs = max(dot(reflect(-uSun, on), ov), 0.0);
    col += vec3(1.0, 0.93, 0.80) * sea * dayAmt * uSunMix * (0.20 * pow(rs, 10.0) + 0.42 * pow(rs, 70.0)) * (1.0 - uDataMix);
    // twilight band
    col += vec3(1.0, 0.45, 0.18) * 0.07 * uSunMix * (1.0 - abs(smoothstep(-0.12, 0.2, sunDot) * 2.0 - 1.0));
    // live data layer
    vec4 d = texture2D(uData, vUv);
    d = mix(d, pt, pm * (1.0 - uPatchBase));
    col = mix(col, col * 0.45, uDataMix * (1.0 - d.a) * 0.8);
    col = mix(col, d.rgb, d.a * uDataMix * 0.94);
    // graticule every 15 degrees
    float g = max(line(vUv.x * 24.0, 0.9), line(vUv.y * 12.0, 0.9));
    col += vec3(0.25, 0.85, 1.0) * g * 0.075 * uGrid;
    // rim light
    vec3 vn = normalize(vViewN); vec3 vd = normalize(-vViewPos);
    // air seen edge-on: blue in sunlight, warm where the sun is setting, faint on the night side
    float ndv = clamp(dot(vn, vd), 0.0, 1.0);
    float lit = mix(1.0, smoothstep(-0.28, 0.30, sunDot), uSunMix);
    float off = (sunDot - 0.02) / 0.13; float dusk = uSunMix * exp(-off * off);
    vec3 air = mix(vec3(0.22, 0.58, 1.0), vec3(1.0, 0.52, 0.26), dusk * 0.7);
    col = mix(col, air * (0.10 + 0.95 * lit), pow(1.0 - ndv, 2.6) * (0.25 + 0.55 * lit));
    float edge = smoothstep(0.035, 0.0, uReveal - y01) * step(uReveal, 0.999);
    col += vec3(0.5, 1.0, 1.0) * edge * 1.5;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;
const ATMO_FRAG = /* glsl */ `
  uniform vec3 uSun; uniform float uSunMix;
  varying vec3 vObjN; varying vec3 vObjV; varying vec3 vViewN; varying vec3 vViewPos;
  void main() {
    float c = clamp(-dot(normalize(vViewN), normalize(-vViewPos)), 0.0, 1.0);
    float h = clamp(c / 0.52, 0.0, 1.0);                       // 0 at the outer edge of the air, 1 at the ground
    float sunDot = dot(normalize(vObjN), uSun);
    float lit = mix(1.0, smoothstep(-0.34, 0.34, sunDot), uSunMix);
    float off = (sunDot + 0.02) / 0.16; float dusk = uSunMix * exp(-off * off);
    vec3 col = mix(vec3(0.16, 0.46, 1.0), vec3(0.55, 0.84, 1.0), pow(h, 5.0));  // paler and denser towards the ground
    col = mix(col, vec3(1.0, 0.50, 0.24), dusk * pow(h, 2.0) * 0.75);
    float i = (0.62 * pow(h, 2.6) + 0.5 * pow(h, 9.0)) * (0.16 + 0.84 * lit);
    gl_FragColor = vec4(col * i, i);
    #include <colorspace_fragment>
  }`;

let ringTex;
function ringTexture() {
  if (ringTex) return ringTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.stroke();
  ringTex = new THREE.CanvasTexture(c); return ringTex;
}
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.16, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.2)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function beamTexture() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 128, 0, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}
/** Points shrink with distance; this stops them vanishing altogether when the globe is small or far away. */
function minPointSize(mat, px) {
  mat.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <fog_vertex>', `gl_PointSize = max(gl_PointSize, ${px.toFixed(1)});\n#include <fog_vertex>`); };
}
export function labelSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.font = '600 40px "Chakra Petch", system-ui, sans-serif';
  const w = Math.min(g.measureText(text.toUpperCase()).width + 56, 512);
  const x0 = (512 - w) / 2;
  g.fillStyle = 'rgba(3,14,24,0.78)';
  g.beginPath(); g.roundRect(x0, 14, w, 68, 10); g.fill();
  g.strokeStyle = color; g.lineWidth = 2.5; g.stroke();
  g.fillStyle = color; g.fillRect(x0 + 12, 30, 5, 36);
  g.fillStyle = '#eafcff'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.fillText(text.toUpperCase(), 256 + 6, 50, 440);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(0.62, 0.62 * 96 / 512, 1);
  s.userData.fill = w / 512; // how much of the sprite's width the text plate covers
  return s;
}

/**
 * A soft sun shadow for a diorama, drawn once when it loads and laid on the ground beneath it. The model is
 * flattened along the light's direction as seen from above, then blurred: no per-frame cost.
 */
function groundShadow(renderer, model) {
  const SIZE = 512, SPAN = 1.7;
  const rt = () => new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false });
  const a = rt(), b = rt(); const scene = new THREE.Scene(); const cam = new THREE.OrthographicCamera(-SPAN / 2, SPAN / 2, SPAN / 2, -SPAN / 2, -10, 10);
  const flat = new THREE.ShaderMaterial({
    uniforms: { uSpan: { value: SPAN } }, side: THREE.DoubleSide, depthTest: false,
    vertexShader: `uniform float uSpan; varying float vY; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; vec2 g = w.xz - vec2(0.36, 0.48) * max(w.y, 0.0); gl_Position = vec4(g.x * 2.0 / uSpan, -g.y * 2.0 / uSpan, 0.0, 1.0); }`,
    fragmentShader: `varying float vY; void main() { if (vY < 0.004) discard; gl_FragColor = vec4(1.0); }`,
  });
  const blur = new THREE.ShaderMaterial({
    uniforms: { uT: { value: null }, uD: { value: new THREE.Vector2() } }, depthTest: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uT; uniform vec2 uD; varying vec2 vUv; void main() { float s = 0.0, t = 0.0; for (int i = -8; i <= 8; i++) { float w = exp(-float(i * i) / 26.0); s += texture2D(uT, vUv + uD * float(i)).r * w; t += w; } gl_FragColor = vec4(vec3(s / t), 1.0); }`,
  });
  const parent = model.parent; const xr = renderer.xr.enabled; const prev = renderer.getRenderTarget(); const alpha = renderer.getClearAlpha(); const auto = renderer.autoClear;
  renderer.xr.enabled = false; renderer.autoClear = true; renderer.setClearColor(0x000000, 1);
  scene.add(model); scene.overrideMaterial = flat; scene.updateMatrixWorld(true);
  const culled = []; model.traverse((o) => { if (o.isMesh) { culled.push([o, o.frustumCulled]); o.frustumCulled = false; } });
  renderer.setRenderTarget(a); renderer.render(scene, cam);
  for (const [o, was] of culled) o.frustumCulled = was;
  scene.overrideMaterial = null; parent.add(model);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur); quad.frustumCulled = false; scene.add(quad);
  for (const [src, dst, x, y] of [[a, b, 1, 0], [b, a, 0, 1], [a, b, 0.6, 0.6], [b, a, 0.6, -0.6]]) {
    blur.uniforms.uT.value = src.texture; blur.uniforms.uD.value.set(x / SIZE, y / SIZE);
    renderer.setRenderTarget(dst); renderer.render(scene, cam);
  }
  renderer.setRenderTarget(prev); renderer.setClearColor(0x000000, alpha); renderer.xr.enabled = xr; renderer.autoClear = auto;
  b.dispose(); blur.dispose(); flat.dispose(); quad.geometry.dispose();
  const m = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, SPAN).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uT: { value: a.texture } }, transparent: true, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D uT; varying vec2 vUv; void main() { vec2 e = min(vUv, 1.0 - vUv); float k = texture2D(uT, vUv).r * smoothstep(0.0, 0.08, min(e.x, e.y)); gl_FragColor = vec4(0.01, 0.02, 0.04, k * 0.5); }`,
  }));
  m.position.y = 0.002; m.renderOrder = -1;
  return m;
}

export class Globe {
  constructor(model, textures) {
    this.model = model;
    this.anchor = new THREE.Group();
    this.spin = new THREE.Group();
    this.anchor.add(this.spin);
    this.radius = 0.25; // metres
    this.anchor.scale.setScalar(this.radius);
    this.time = 0;
    this.stories = new Map();
    this.activeStory = null;
    this.pickables = [];
    this._q0 = new THREE.Quaternion(); this._q1 = new THREE.Quaternion(); this._qt = 1;
    this.autoRotate = true;
    this.spinVel = new THREE.Vector2();

    this._buildEarth(textures);
    // a story sits at the real place it flies to; planet-scale ones (ozone) carry a fixed direction
    this.markerDirs = Object.fromEntries(STORIES.map((s) => [s.id, s.fly ? dirFromLatLon(s.fly.lat, s.fly.lon) : new THREE.Vector3(...s.dir).normalize()]));
    this._mountStoriesOnly();
    if (model) this.attachOriginal(model);
    this._buildBeacons();
    this._buildEvents();
    this._buildProbe();
    this._buildIss();
    this._buildSats();
    this.updateSun();
  }

  // ---------------------------------------------------------------- build
  _buildEarth({ day, night }) {
    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); blank.needsUpdate = true;
    this.blank = blank;
    this.uniforms = {
      uDay: { value: day }, uNight: { value: night }, uData: { value: blank },
      uSun: { value: new THREE.Vector3(1, 0, 0) }, uDataMix: { value: 0 }, uTime: { value: 0 },
      uReveal: { value: 0 }, uGrid: { value: 1 }, uSunMix: { value: 1 },
      uPatch: { value: blank }, uPatchBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uPatchMix: { value: 0 }, uPatchBase: { value: 1 },
    };
    this.earth = new THREE.Mesh(
      new THREE.SphereGeometry(1, ...PROFILE.sphere),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: EARTH_VERT, fragmentShader: EARTH_FRAG }),
    );
    this.earth.rotation.y = LON_SHIFT;
    this.earth.name = 'EarthSphere';
    this.spin.add(this.earth);

    this.halo = new THREE.Mesh(
      new THREE.SphereGeometry(1.17, 96, 48),
      new THREE.ShaderMaterial({
        uniforms: { uSun: this.uniforms.uSun, uSunMix: this.uniforms.uSunMix }, // shared with the surface, so air and ground agree on where the sun is
        vertexShader: EARTH_VERT, fragmentShader: ATMO_FRAG, side: THREE.BackSide, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    this.halo.rotation.y = LON_SHIFT;
    this.spin.add(this.halo);

    // orbit rings – a quiet "instrument" motif
    this.rings = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: '#59e6ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const [r, tilt, roll] of [[1.34, 0.42, 0.2], [1.52, -0.3, 1.1]]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0022, 6, 220), ringMat);
      ring.rotation.set(Math.PI / 2 + tilt, roll, 0);
      const sat = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), new THREE.MeshBasicMaterial({ color: '#c8f8ff' }));
      sat.position.set(r, 0, 0);
      const pivot = new THREE.Group(); pivot.add(sat); ring.add(pivot); ring.userData.pivot = pivot;
      this.rings.add(ring);
    }
    this.rings.visible = PROFILE.rings;
    this.anchor.add(this.rings); // rings do not follow user spin
  }

  /**
   * Attach the recovered original scene. It is only needed for the ozone story (an
   * animated shell around the pole), so it is loaded on demand rather than at start.
   */
  attachOriginal(model) {
    if (this.model) return;
    this.model = model;
    model.mixer.addEventListener('finished', (e) => this._onClipFinished(e));
    const { root } = this.model;
    // Measure the original low-poly Earth, then hide it: the stage is re-centred
    // and scaled so that its surface matches the unit sphere.
    const src = root.getObjectByName('Earth__mesh');
    src.updateWorldMatrix(true, false);
    const pos = (src.isMesh ? src : src.children[0]).geometry.attributes.position;
    const box = new THREE.Box3().setFromBufferAttribute(pos);
    const c = box.getCenter(new THREE.Vector3());
    let sum = 0; const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) sum += v.fromBufferAttribute(pos, i).distanceTo(c);
    const r = sum / Math.ceil(pos.count / 3);
    src.visible = false;
    root.getObjectByName('Earth')?.traverse((o) => { if (o.isMesh) o.visible = false; });
    const markers = root.getObjectByName('Markers');
    if (markers) markers.visible = false;
    this.stage = new THREE.Group();
    this.stage.scale.setScalar(0.985 / r);
    this.stage.position.copy(c).multiplyScalar(-0.985 / r);
    this.stage.add(root);
    this.spin.add(this.stage);

    for (const s of STORIES) {
      if (!s.landmark) continue; // newer stories have no counterpart in the recovered scene
      const node = root.getObjectByName(s.landmark);
      const actions = {};
      for (const [k, name] of Object.entries(s.clips)) {
        const clip = this.model.clips.get(name);
        if (!clip) { console.warn('missing clip', name); continue; }
        const a = this.model.mixer.clipAction(clip);
        a.clampWhenFinished = true;
        a.setLoop(k === 'loop' ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
        actions[k] = a;
      }
      const st = this.stories.get(s.id);
      Object.assign(st, { node, actions });
      this._setAction(st, 'off');
      if (node) node.visible = false;
    }
    this.model.mixer.update(0);
  }

  /** Lite profile: no recovered scene, so stories exist only as beacons + upgraded dioramas. */
  _mountStoriesOnly() {
    for (const s of STORIES) this.stories.set(s.id, { story: s, node: null, actions: {}, state: 'off', current: null });
  }

  _buildBeacons() {
    this.beacons = new THREE.Group();
    this.spin.add(this.beacons);
    const beamTex = beamTexture();
    const up = new THREE.Vector3(0, 1, 0);
    for (const s of STORIES) {
      const dir = this.markerDirs[s.id];
      const g = new THREE.Group();
      g.position.copy(dir).multiplyScalar(1.005);
      g.quaternion.setFromUnitVectors(up, dir);
      const color = new THREE.Color(s.color);
      const add = (geo, opts) => {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, ...opts }));
        g.add(m); return m;
      };
      const ringGeo = new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2);
      const base = add(ringGeo, { opacity: 0.7 }); base.scale.setScalar(0.05);
      const pulse = add(ringGeo, { opacity: 0.4 });
      // beacons that stand close together get taller masts in turn, so their labels do not sit on top of each other
      const near = STORIES.slice(0, STORIES.indexOf(s)).filter((o) => this.markerDirs[o.id].angleTo(dir) < 0.34).length;
      const lift = near * 0.17;
      const beam = add(new THREE.CylinderGeometry(0.0025, 0.006, 0.3 + lift, 10, 1, true).translate(0, 0.15 + lift / 2, 0), { map: beamTex, opacity: 0.6 });
      const gem = add(new THREE.OctahedronGeometry(0.03, 0), { opacity: 0.95, blending: THREE.NormalBlending });
      gem.position.y = 0.33 + lift;
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.046, 0)), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 }));
      wire.position.y = 0.33 + lift; g.add(wire);
      const label = labelSprite(s.short, s.color); label.position.y = 0.47 + lift; label.scale.multiplyScalar(0.8); g.add(label);
      const hit = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 10), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 0.22 + lift / 2; hit.userData.pick = { type: 'story', id: s.id }; g.add(hit);
      this.pickables.push(hit);
      g.userData = { pulse, gem, wire, beam, label, lift, fill: label.userData.fill, phase: Math.random() };
      g.scale.setScalar(0.0001);
      this.beacons.add(g);
      this.stories.get(s.id).beacon = g;
    }
    this.beaconsShown = 0; this.beaconsTarget = 0;
    this.earth.userData.pick = { type: 'earth' };
  }

  _buildEvents() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute([], 3));
    this.eventMat = new THREE.PointsMaterial({ size: 0.06, map: glowTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.eventPoints = new THREE.Points(geo, this.eventMat);
    this.eventPoints.frustumCulled = false;
    this.eventPoints.visible = false;
    this.spin.add(this.eventPoints);
    this.eventList = [];
  }

  _buildProbe() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2), mat); ring.scale.setScalar(0.035);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 40).rotateX(-Math.PI / 2), mat.clone());
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.14, 6).translate(0, 0.07, 0), mat);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' })); dot.position.y = 0.14;
    g.add(ring, ring2, stem, dot); g.userData.pulse = ring2; g.visible = false;
    this.probePin = g; this.spin.add(g);
  }

  _buildIss() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.03), mat);
    const panels = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.002, 0.022), new THREE.MeshBasicMaterial({ color: '#59e6ff' }));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#bff3ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.setScalar(0.09);
    const label = labelSprite('ISS', '#ffffff'); label.position.y = 0.075; label.scale.multiplyScalar(0.55);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.pick = { type: 'iss' };
    g.add(body, panels, glow, label, hit); g.visible = false;
    if (!PROFILE.lite) {
      // swap the placeholder boxes for the detailed station once it has downloaded
      new GLTFLoader().loadAsync('assets/actors/iss.glb').then((gltf) => {
        const m = gltf.scene; const box = new THREE.Box3().setFromObject(m);
        const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
        const k = 0.11 / Math.max(size.x, size.y, size.z);
        m.scale.setScalar(k); m.position.set(-c.x * k, -c.y * k, -c.z * k);
        m.traverse((o) => { if (o.isMesh) { o.material = new THREE.MeshBasicMaterial({ map: o.material.map }); } }); // self-lit: it is a marker, not part of the scene lighting
        const holder = new THREE.Group(); holder.add(m); holder.rotation.x = -Math.PI / 2; // lay it flat against its orbit
        g.add(holder); body.visible = panels.visible = false;
      }).catch(() => { /* keep the placeholder */ });
    }
    this.iss = g; this.issHit = hit; this.spin.add(g);
    this._issFrom = new THREE.Vector3(); this._issTo = new THREE.Vector3(); this._issT = 1;
  }
  /** Move the station marker toward a new fix; it glides there over the polling interval. */
  setIss(fix, seconds = 5) {
    if (!fix) { this.iss.visible = false; return; }
    const r = 1 + fix.altitude / 6371;
    const to = dirFromLatLon(fix.lat, fix.lon).multiplyScalar(r);
    if (!this.iss.visible) { this.iss.position.copy(to); this._issTo.copy(to); this._issFrom.copy(to); this.iss.visible = true; }
    else { this._issFrom.copy(this.iss.position); this._issTo.copy(to); this._issT = 0; this._issDur = seconds; }
  }

  /**
   * How far from the globe's centre (in globe radii) a satellite is drawn. True to scale up to 2,000 km;
   * higher orbits are drawn progressively closer, otherwise a geostationary satellite would sit
   * 6.6 radii out: metres away from a table-sized globe, somewhere across the room.
   */
  static drawR(altitude) { const h = altitude / 6371; return h <= 0.32 ? 1 + h : 1.32 + 0.3 * Math.log(h / 0.32); }

  _buildSats() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute([], 3));
    this.satMat = new THREE.PointsMaterial({ size: 0.022, map: glowTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    minPointSize(this.satMat, 6);
    this.satPoints = new THREE.Points(geo, this.satMat);
    this.satPoints.frustumCulled = false; this.satPoints.visible = false;
    this.satPoints.userData.pick = { type: 'sat' };
    this.satLabels = new THREE.Group(); this.satLabels.visible = false;
    this.satTrack = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 }));
    this.satTrack.frustumCulled = false; this.satTrack.visible = false;
    this.spin.add(this.satPoints, this.satLabels, this.satTrack);
    this.satLabelFor = new Map();
  }
  /** fixes: [{ lat, lon, altitude, color, label? }] in fleet order (null entries are skipped but keep their index). */
  setSats(fixes) {
    const n = fixes.length; const pos = new Float32Array(n * 3); const col = new Float32Array(n * 3);
    const c = new THREE.Color(); const v = new THREE.Vector3();
    fixes.forEach((f, i) => {
      if (!f) { pos[i * 3 + 1] = 1e6; return; } // parked far away: never drawn or picked
      dirFromLatLon(f.lat, f.lon, v).multiplyScalar(Globe.drawR(f.altitude));
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      c.set(f.label ? '#ffffff' : f.color); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      if (f.label) {
        let l = this.satLabelFor.get(i);
        if (!l) { l = labelSprite(f.label, f.color); l.scale.multiplyScalar(0.5); l.center.set(0.5, -0.4); this.satLabelFor.set(i, l); this.satLabels.add(l); }
        l.position.copy(v);
      }
    });
    const g = this.satPoints.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  /**
   * A large constellation drawn as one cloud of small points. Each update gives where every satellite will be
   * at a moment a little in the future (lat, lon, km); the points glide there, so thousands move smoothly
   * while their orbits are only recomputed every few tens of seconds.
   */
  setSwarm(fixes, seconds) {
    const n = fixes.length / 3;
    if (!this.swarm) {
      this.swarmMat = new THREE.PointsMaterial({ size: 0.016, map: glowTexture(), color: '#dfe9ff', transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
      minPointSize(this.swarmMat, 3);
      this.swarm = new THREE.Points(new THREE.BufferGeometry(), this.swarmMat); this.swarm.frustumCulled = false; this.swarm.visible = false; this.spin.add(this.swarm);
    }
    const to = new Float32Array(n * 3); const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      if (fixes[i * 3 + 2] < 0) { to[i * 3 + 1] = 1e6; continue; }
      dirFromLatLon(fixes[i * 3], fixes[i * 3 + 1], v).multiplyScalar(1 + fixes[i * 3 + 2] / 6371);
      to[i * 3] = v.x; to[i * 3 + 1] = v.y; to[i * 3 + 2] = v.z;
    }
    const first = !this._swarmTo || this._swarmTo.length !== to.length;
    const cur = first ? to.slice() : this.swarm.geometry.attributes.position.array.slice();
    this._swarmFrom = cur; this._swarmTo = to; this._swarmT = first ? 1 : 0; this._swarmDur = Math.max(0.5, seconds);
    if (first) this.swarm.geometry.setAttribute('position', new THREE.BufferAttribute(to.slice(), 3));
  }
  showSwarm(on) { if (this.swarm) this.swarm.visible = on; this._swarmOn = on; if (!on) this.markSwarm(-1); }
  /** Ring one member of the swarm (or -1 for none) so it can be followed among the thousands. */
  markSwarm(i) {
    if (!this.swarmMark) {
      this.swarmMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: '#7fe8ff', transparent: true, depthWrite: false, depthTest: false }));
      this.swarmMark.scale.setScalar(0.07); this.swarmMark.renderOrder = 6; this.swarmMark.visible = false; this.spin.add(this.swarmMark);
    }
    this._swarmPick = i; this.swarmMark.visible = i >= 0 && !!this.swarm?.visible;
    if (this.swarmMark.visible) this.swarmMark.position.fromBufferAttribute(this.swarm.geometry.attributes.position, i);
  }
  _moveSwarm(dt) {
    if (!this.swarm?.visible || !this._swarmTo) return;
    this._swarmT = Math.min(1.3, this._swarmT + dt / this._swarmDur); // runs on a little past the target if the next fix is late
    const a = this._swarmFrom, b = this._swarmTo, p = this.swarm.geometry.attributes.position, o = p.array, k = this._swarmT;
    for (let i = 0; i < o.length; i += 3) {
      if (b[i + 1] > 1e5 || a[i + 1] > 1e5) { o[i] = b[i]; o[i + 1] = b[i + 1]; o[i + 2] = b[i + 2]; continue; }
      const x = a[i] + (b[i] - a[i]) * k, y = a[i + 1] + (b[i + 1] - a[i + 1]) * k, z = a[i + 2] + (b[i + 2] - a[i + 2]) * k;
      // keep it on its orbit's height rather than cutting the corner
      const s = (Math.hypot(a[i], a[i + 1], a[i + 2]) * (1 - Math.min(k, 1)) + Math.hypot(b[i], b[i + 1], b[i + 2]) * Math.min(k, 1)) / Math.hypot(x, y, z);
      o[i] = x * s; o[i + 1] = y * s; o[i + 2] = z * s;
    }
    p.needsUpdate = true;
    if (this.swarmMark?.visible) this.swarmMark.position.fromBufferAttribute(p, this._swarmPick);
  }
  showSats(on) { this.satPoints.visible = this.satLabels.visible = on; if (!on) this.satTrack.visible = false; }
  /** Draw where a satellite will fly during its next orbit (or clear it with null). */
  setSatTrack(points, color = '#ffffff') {
    if (!points?.length) { this.satTrack.visible = false; return; }
    const v = new THREE.Vector3();
    this.satTrack.geometry.dispose();
    this.satTrack.geometry = new THREE.BufferGeometry().setFromPoints(points.map((p) => dirFromLatLon(p.lat, p.lon, v).multiplyScalar(Globe.drawR(p.altitude)).clone()));
    this.satTrack.material.color.set(color); this.satTrack.visible = this.satPoints.visible || !!this.swarm?.visible;
  }

  // ---------------------------------------------------------------- state
  setRadius(m) {
    this.radius = m;
    this.anchor.scale.setScalar(m);
  }
  get scaleLabel() {
    const d = this.radius * 2;
    const ratio = Math.round((EARTH_KM * 1000) / d);
    return { diameter: d, ratio };
  }
  updateSun(date = new Date()) {
    const s = subsolar(date); this.sun = s;
    // the shader works in the sphere's object space (before LON_SHIFT)
    const p = s.lat * DEG, l = s.lon * DEG;
    this.uniforms.uSun.value.set(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l));
  }
  setLayerTexture(tex, { sunMix = 0.25 } = {}) {
    const old = this.uniforms.uData.value;
    this.uniforms.uData.value = tex || this.blank;
    this._dataTarget = tex ? 1 : 0;
    this._sunTarget = tex ? sunMix : 1;
    if (old && old !== this.blank && old !== tex) old.dispose();
  }
  /** box = { lon0, lat0, lon1, lat1 } in degrees; base = patch is a base map rather than a data layer. */
  setPatch(tex, box, base) {
    const u = this.uniforms; const old = u.uPatch.value;
    if (!tex) { this._patchTarget = 0; return; }
    u.uPatch.value = tex;
    u.uPatchBox.value.set((box.lon0 + 180) / 360, (box.lat0 + 90) / 180, (box.lon1 + 180) / 360, (box.lat1 + 90) / 180);
    u.uPatchBase.value = base ? 1 : 0;
    u.uPatchMix.value = 0; this._patchTarget = 1;
    if (old && old !== this.blank && old !== tex) old.dispose();
  }
  /** Point on the globe at the centre of the view, and how close the viewer is (altitude / radius). */
  viewFocus(camera) {
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    const centre = this.anchor.getWorldPosition(new THREE.Vector3());
    const altitude = (camPos.distanceTo(centre) - this.radius) / this.radius;
    const ray = new THREE.Raycaster(camPos, camera.getWorldDirection(new THREE.Vector3()));
    const hit = ray.intersectObject(this.earth, false)[0];
    const world = hit ? hit.point : camPos; // looking past the limb: use the point directly below the viewer
    const dir = this.spin.worldToLocal(world.clone()).normalize();
    return { altitude, ...latLonFromDir(dir) };
  }
  showBeacons(on) { this.beaconsTarget = on ? 1 : 0; }
  reveal() { this._revealing = true; this.uniforms.uReveal.value = 0; }

  setEvents(list) {
    this.eventList = list;
    const pos = [], col = []; const c = new THREE.Color(); const v = new THREE.Vector3();
    for (const e of list) {
      dirFromLatLon(e.lat, e.lon, v).multiplyScalar(1.012);
      pos.push(v.x, v.y, v.z); c.set(eventStyle(e.cat).color); col.push(c.r, c.g, c.b);
    }
    const g = this.eventPoints.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeBoundingSphere();
  }
  showEvents(on) { this.eventPoints.visible = on; }

  setProbe(dir) {
    if (!dir) { this.probePin.visible = false; return; }
    this.probePin.visible = true;
    this.probePin.position.copy(dir).multiplyScalar(1.004);
    this.probePin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  }

  // ---------------------------------------------------------------- dioramas
  /**
   * Load a story's diorama as a free-standing object for the surface view:
   * normalised to a footprint of 1 unit with the ground at y = 0, its base slab sunk
   * out of sight, and its effects attached. Resolves to { holder, fx } (cached).
   */
  loadDiorama(story) {
    const cfg = story.upgrade; const st = this.stories.get(story.id);
    if (!cfg || !st) return Promise.resolve(null);
    st.diorama ??= new GLTFLoader().loadAsync(PROFILE.lite && cfg.lite ? cfg.lite : cfg.url).then((gltf) => {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
      const k = 1 / Math.max(size.x, size.z);
      model.scale.setScalar(k);
      model.position.set(-c.x * k, -box.min.y * k - (cfg.sink ?? 0), -c.z * k);
      model.userData.baseY = model.position.y;
      // the model and its effects turn together to line up with the real place (degrees anticlockwise from above)
      const inner = new THREE.Group(); inner.rotation.y = ((story.fly?.turn ?? 0) * Math.PI) / 180; inner.add(model);
      if (this.renderer) inner.add(groundShadow(this.renderer, model));
      const holder = new THREE.Group(); holder.add(inner);
      return { holder, fx: attachFx(story.id, inner, model) };
    }).catch((e) => { console.warn('diorama failed to load', story.id, e); st.diorama = null; return null; });
    return st.diorama;
  }
  setVisible(v) { this.spin.visible = v; this.rings.visible = v && PROFILE.rings; }

  // ---------------------------------------------------------------- stories
  _setAction(st, key) {
    const next = st.actions[key];
    if (st.current && st.current !== next) st.current.stop();
    if (next) { next.reset().play(); }
    st.current = next; st.state = key;
  }
  _onClipFinished(e) {
    for (const st of this.stories.values()) {
      if (e.action !== st.current) continue;
      if (st.state === 'start') this._setAction(st, 'loop');
      else if (st.state === 'end') { this._setAction(st, 'off'); if (st.node) st.node.visible = false; }
    }
  }
  enterStory(id) {
    if (this.activeStory && this.activeStory !== id) this.exitStory();
    const st = this.stories.get(id); if (!st) return;
    this.activeStory = id;
    if (st.node) st.node.visible = true;
    this._setAction(st, 'start');
    this.autoRotate = false;
  }
  exitStory() {
    const st = this.stories.get(this.activeStory); if (!st) return;
    this.activeStory = null;
    if (st.state !== 'off') this._setAction(st, 'end');
  }

  /** Rotate the globe so a direction (spin space) faces the viewer, tilted toward up. */
  focus(dir, camera, upBias = 0.55) {
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    const centre = this.anchor.getWorldPosition(new THREE.Vector3());
    const toCam = camPos.sub(centre); toCam.y = 0;
    if (toCam.lengthSq() < 1e-6) toCam.set(0, 0, 1);
    toCam.normalize();
    const target = toCam.multiplyScalar(1 - upBias).add(new THREE.Vector3(0, upBias, 0)).normalize();
    // Keep north as upright as possible: map the local (dir, east, north) frame onto
    // the same frame built around the target direction. Falls back to the shortest
    // arc at the poles, where "east" is undefined.
    const Y = new THREE.Vector3(0, 1, 0);
    const frame = (d) => {
      const e = new THREE.Vector3().crossVectors(Y, d);
      if (e.lengthSq() < 1e-4) return null;
      e.normalize();
      return new THREE.Matrix4().makeBasis(e, new THREE.Vector3().crossVectors(d, e), d);
    };
    const ml = frame(dir), mw = frame(target);
    this._q0.copy(this.spin.quaternion);
    if (ml && mw) {
      this._q1.setFromRotationMatrix(mw.multiply(ml.transpose()));
    } else {
      const cur = dir.clone().applyQuaternion(this.spin.quaternion);
      this._q1.copy(new THREE.Quaternion().setFromUnitVectors(cur, target).multiply(this.spin.quaternion));
    }
    this._qt = 0;
    this.spinVel.set(0, 0);
  }
  focusStory(id, camera) { this.focus(this.markerDirs[id], camera, id === 'ozone' ? 0.15 : 0.55); }

  /** Drag rotation: yaw about world up, pitch about the camera's right axis. */
  rotateBy(dx, dy, camera) {
    this._qt = 1; this.autoRotate = false;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(right, dy));
    this.spin.quaternion.premultiply(q);
    this.spinVel.set(dx, dy);
  }

  /** @returns {{type:'story',id}|{type:'earth',lat,lon,dir}|null} */
  pick(raycaster, { beacons = true, earth = true } = {}) {
    const targets = [];
    if (beacons && this.beaconsShown > 0.5) targets.push(...this.pickables);
    if (beacons && this.iss.visible) targets.push(this.issHit);
    if (beacons && this.satPoints.visible) { raycaster.params.Points.threshold = 0.03 * this.radius; targets.push(this.satPoints); }
    if (beacons && this.swarm?.visible) { raycaster.params.Points.threshold = Math.max(raycaster.params.Points.threshold ?? 0, 0.02 * this.radius); targets.push(this.swarm); }
    if (earth) targets.push(this.earth);
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    const earthHit = hits.find((h) => h.object === this.earth);
    const satHit = hits.find((h) => h.object === this.satPoints);
    const swarmHit = hits.filter((h) => h.object === this.swarm).sort((x, y) => x.distanceToRay - y.distanceToRay)[0];
    const beaconHit = hits.find((h) => h.object !== this.earth && h.object !== this.satPoints && h.object !== this.swarm);
    if (beaconHit && (!earthHit || beaconHit.distance < earthHit.distance + 0.06 * this.radius * (this.markerScale ?? 1))) return beaconHit.object.userData.pick;
    if (satHit && (!earthHit || satHit.distance < earthHit.distance)) return { type: 'sat', index: satHit.index };
    if (swarmHit && (!earthHit || swarmHit.distance < earthHit.distance)) return { type: 'starlink', index: swarmHit.index };
    if (earthHit) {
      const dir = this.spin.worldToLocal(earthHit.point.clone()).normalize();
      return { type: 'earth', dir, ...latLonFromDir(dir) };
    }
    return null;
  }

  /** Turn the sunlit side towards the viewer, a little off-centre so that dusk or dawn shows at one edge. */
  faceDaylight(camera) {
    const s = this.sun ?? subsolar(new Date());
    const dir = dirFromLatLon(s.lat * 0.4, s.lon + 38);
    this.focus(dir, camera, 0.06); this._qt = 1; this.spin.quaternion.copy(this._q1);
  }

  /**
   * Keep the story names readable. Those on the far side of the globe fade away, and where two would overlap on
   * screen only the one nearer the viewer is shown. Checked a few times a second, with the change eased in.
   */
  _declutter(dt, camera) {
    this._tidy = (this._tidy ?? 0) - dt;
    if (camera && this._tidy <= 0) {
      this._tidy = 0.2;
      const cam = camera.getWorldPosition(new THREE.Vector3()), centre = this.anchor.getWorldPosition(new THREE.Vector3());
      const view = cam.clone().sub(centre); const far = view.length() / this.radius; view.normalize();
      const p = new THREE.Vector3(), up = new THREE.Vector3(); const list = [];
      for (const st of this.stories.values()) {
        const d = st.beacon.userData;
        d.label.getWorldPosition(p); up.copy(p).sub(centre).normalize();
        const facing = up.dot(view);
        const behind = facing < 1 / Math.max(1.05, far) - 0.42; // below the horizon, allowing for how far the mast sticks out
        d.dim = behind ? 0.22 : 1; d.labelTarget = 0;
        if (behind) continue;
        const depth = p.distanceTo(cam); const w = d.label.getWorldScale(new THREE.Vector3()).x;
        p.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
        const k = camera.projectionMatrix.elements; // half-size of the name on screen, in the same units as p
        list.push({ d, x: p.x, y: p.y, hw: (w * 0.5 * d.fill * k[0]) / depth, hh: (w * 0.075 * k[5]) / depth, rank: facing + (d.labelShown > 0.5 ? 0.12 : 0) });
      }
      list.sort((a, b) => b.rank - a.rank);
      const kept = [];
      for (const a of list) {
        if (kept.some((b) => Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh)) continue;
        kept.push(a); a.d.labelTarget = 1;
      }
    }
    const k = Math.min(1, dt * 7);
    for (const st of this.stories.values()) {
      const d = st.beacon.userData;
      d.labelShown = (d.labelShown ?? 0) + ((d.labelTarget ?? 1) - (d.labelShown ?? 0)) * k;
      d.dimmed = (d.dimmed ?? 1) + ((d.dim ?? 1) - (d.dimmed ?? 1)) * k;
      d.label.material.opacity = d.labelShown; d.label.visible = d.labelShown > 0.02;
      d.gem.material.opacity = 0.95 * d.dimmed; d.wire.material.opacity = 0.7 * d.dimmed; d.beam.material.opacity = 0.6 * d.dimmed;
    }
  }

  // ---------------------------------------------------------------- frame
  update(dt, camera) {
    this.time += dt;
    const u = this.uniforms;
    u.uTime.value = this.time;
    if (this._revealing) { u.uReveal.value = Math.min(1, u.uReveal.value + dt / 1.6); if (u.uReveal.value >= 1) this._revealing = false; }
    const ease = (cur, target, rate) => cur + (target - cur) * Math.min(1, dt * rate);
    u.uDataMix.value = ease(u.uDataMix.value, this._dataTarget ?? 0, 3);
    u.uSunMix.value = ease(u.uSunMix.value, this._sunTarget ?? 1, 3);
    u.uPatchMix.value = ease(u.uPatchMix.value, this._patchTarget ?? 0, 4);

    if (this._qt < 1) {
      this._qt = Math.min(1, this._qt + dt / 1.1);
      const k = this._qt * this._qt * (3 - 2 * this._qt);
      this.spin.quaternion.slerpQuaternions(this._q0, this._q1, k);
    } else if (this.autoRotate) {
      this.spin.rotateY(dt * 0.05);
    }

    this.model?.mixer.update(dt);

    // Markers are sized for the whole-globe view. As the viewer zooms or walks in,
    // shrink them in proportion to altitude so they stay the same size on screen
    // instead of swamping the detail underneath.
    let near = 1;
    if (camera) {
      const alt = (camera.getWorldPosition(_v1).distanceTo(this.anchor.getWorldPosition(_v2)) - this.radius) / this.radius;
      near = THREE.MathUtils.clamp(alt / 2.6, 0.035, 1);
    }
    this.markerScale = ease(this.markerScale ?? 1, near, 8);
    const ms = this.markerScale;

    this.beaconsShown = ease(this.beaconsShown, this.beaconsTarget, 4);
    for (const st of this.stories.values()) {
      const b = st.beacon; const d = b.userData;
      const active = this.activeStory === st.story.id;
      const show = this.beaconsShown * (this.activeStory && !active ? 0.55 : 1) * (active ? 0.0001 : 1);
      d.shown = ease(d.shown ?? 0, show, 6);
      b.scale.setScalar(Math.max(0.0001, d.shown * ms));
      const t = (this.time * 0.45 + d.phase) % 1;
      d.pulse.scale.setScalar(0.05 + t * 0.1); d.pulse.material.opacity = 0.4 * (1 - t);
      d.gem.rotation.y = d.wire.rotation.y = this.time * 1.2 + d.phase * 6;
      d.gem.position.y = d.wire.position.y = 0.33 + d.lift + Math.sin(this.time * 1.6 + d.phase * 6) * 0.012;
    }
    this._declutter(dt, camera);
    this.eventMat.size = (0.042 + 0.012 * Math.sin(this.time * 3)) * Math.max(ms, 0.06);
    this.probePin.scale.setScalar(ms);
    if (this.probePin.visible) {
      const t = (this.time * 0.8) % 1; const p = this.probePin.userData.pulse;
      p.scale.setScalar(0.035 + t * 0.11); p.material.opacity = 0.8 * (1 - t);
    }
    this._moveSwarm(dt);
    // spacecraft keep their true size on the globe, so you can walk right up to them
    this.satMat.size = 0.022;
    for (const l of this.satLabels.children) l.scale.setScalar(1).multiply(_labelBase).multiplyScalar(Math.max(ms, 0.45));
    if (this.iss.visible) {
      if (this._issT < 1) { this._issT = Math.min(1, this._issT + dt / this._issDur); this.iss.position.lerpVectors(this._issFrom, this._issTo, this._issT).setLength(this._issTo.length()); }
      this.iss.lookAt(this.spin.localToWorld(new THREE.Vector3())); // keep it level with the surface below
      this.iss.scale.setScalar(1);
    }
    for (const ring of this.rings.children) ring.userData.pivot.rotation.z += dt * 0.25;
    this.rings.rotation.y += dt * 0.03;
  }
}
