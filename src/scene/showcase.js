// A close-up of whatever spacecraft is selected: a model that floats beside the globe and turns slowly,
// while the panel carries the writing. The station has its own model; other satellites use one of eight
// representative models (imaging, radar, ocean height, polar weather, geostationary, spinning drum, small
// satellite, Starlink), chosen by name in data/satellites.js: they show the family of spacecraft, not the exact one.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PROFILE } from '../profile.js';

const foil = () => new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.85, roughness: 0.38, emissive: '#3a2a08', emissiveIntensity: 0.6 });
const white = () => new THREE.MeshStandardMaterial({ color: '#e8eef2', metalness: 0.3, roughness: 0.55, emissive: '#20262a', emissiveIntensity: 0.5 });
const dark = () => new THREE.MeshStandardMaterial({ color: '#1c232b', metalness: 0.6, roughness: 0.5 });

function cellTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#0b1f52'; g.fillRect(0, 0, 256, 128);
  for (let x = 0; x < 16; x++) for (let y = 0; y < 8; y++) { g.fillStyle = `hsl(${222 + ((x * 7 + y * 13) % 9)},70%,${24 + ((x + y) % 3) * 4}%)`; g.fillRect(x * 16 + 1, y * 16 + 1, 14, 14); }
  g.strokeStyle = 'rgba(190,210,255,0.5)'; g.lineWidth = 1; for (let x = 0; x <= 256; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 128); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let cells;
const panelMat = () => new THREE.MeshStandardMaterial({ map: (cells ??= cellTexture()), metalness: 0.5, roughness: 0.3, emissive: '#1a3a9a', emissiveIntensity: 1.1, side: THREE.DoubleSide });

function wing(len, w, side) {
  const g = new THREE.Group();
  const n = Math.max(1, Math.round(len / (w * 1.25)));
  for (let i = 0; i < n; i++) { const p = new THREE.Mesh(new THREE.BoxGeometry(len / n - 0.012, 0.006, w), panelMat()); p.position.x = side * (0.09 + (i + 0.5) * (len / n)); g.add(p); }
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, len + 0.09, 6).rotateZ(Math.PI / 2), dark()); boom.position.x = side * (len + 0.09) / 2; g.add(boom);
  g.rotation.x = 0.7; // panels tilted towards the viewer rather than edge-on
  return g;
}
function dish(r) {
  const g = new THREE.Group();
  const d = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 10, 0, Math.PI * 2, 0, 0.9), white()); d.material.side = THREE.DoubleSide; d.scale.y = 0.45; d.rotation.x = Math.PI; d.position.y = r * 0.42;
  const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, r * 0.8, 6), dark()); feed.position.y = r * 0.35;
  g.add(d, feed); return g;
}
/** kind: 'eo' (Earth observation), 'weather' (polar weather), 'geo' (geostationary weather), plus simpler stand-ins for the other families */
function build(kind) {
  const g = new THREE.Group();
  if (kind === 'starlink') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 0.28), white()); body.position.y = -0.3; g.add(body);
    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.7, 0.006), panelMat()); sail.position.set(0, 0.07, -0.13); g.add(sail);
    return g;
  }
  if (kind === 'drum') {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.4, 32), panelMat()); g.add(drum);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 20), foil()); top.position.y = 0.28; g.add(top);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 6), dark()); ant.position.y = 0.44; g.add(ant);
    return g;
  }
  if (kind === 'cubesat') {
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.38), white()); g.add(bus);
    for (const s of [1, -1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.006, 0.36), panelMat()); w.position.x = s * 0.21; g.add(w); }
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.02, 20).rotateX(Math.PI / 2), dark()); lens.position.z = 0.2; g.add(lens);
    return g;
  }
  if (kind === 'altimeter') {
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.56, 3).rotateZ(Math.PI / 2), panelMat()); roof.scale.set(1, 0.8, 1.1); g.add(roof);
    const d = dish(0.11); d.rotation.z = Math.PI; d.position.y = -0.16; g.add(d);
    return g;
  }
  if (kind === 'radar') {
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.18), foil()); g.add(bus);
    g.add(wing(0.34, 0.15, 1), wing(0.34, 0.15, -1));
    const sar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, 0.95), white()); sar.position.y = -0.13; g.add(sar);
    return g;
  }
  if (kind === 'geo') {
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.2), foil()); g.add(bus);
    g.add(wing(0.62, 0.2, 1));
    const imager = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.14, 20), white()); imager.position.set(0, -0.2, 0.03); g.add(imager);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.045, 20).rotateX(Math.PI / 2), dark()); lens.position.set(0, -0.271, 0.03); g.add(lens);
    const d = dish(0.08); d.position.set(-0.05, 0.13, 0); g.add(d);
    const mag = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.45, 6).rotateZ(Math.PI / 2), dark()); mag.position.set(-0.32, 0.08, 0); g.add(mag);
  } else if (kind === 'weather') {
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.16), foil()); g.add(bus);
    g.add(wing(0.6, 0.18, 1).translateX(0.08));
    const scan = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.12), white()); scan.position.set(-0.08, -0.115, 0); g.add(scan);
    const scan2 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.09, 16), white()); scan2.position.set(0.07, -0.12, 0); g.add(scan2);
    const d = dish(0.06); d.rotation.z = Math.PI; d.position.set(-0.15, -0.09, 0.05); g.add(d);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.3, 6), dark()); ant.position.set(-0.14, 0.2, 0); g.add(ant);
  } else {
    const bus = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 0.18), foil()); g.add(bus);
    g.add(wing(0.42, 0.17, 1), wing(0.42, 0.17, -1));
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.22, 24, 1, true), white()); scope.material.side = THREE.DoubleSide; scope.position.y = -0.25; g.add(scope);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.066, 24).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#0d1a3a', metalness: 0.9, roughness: 0.15, emissive: '#0a2050', emissiveIntensity: 0.6 })); lens.position.y = -0.3; g.add(lens);
    const d = dish(0.05); d.position.set(0.05, 0.15, 0.03); g.add(d);
    const star = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.04), dark()); star.position.set(-0.05, 0.17, -0.04); g.add(star);
  }
  return g;
}

export class Showcase {
  constructor() {
    this.group = new THREE.Group(); this.group.visible = false;
    this.turn = new THREE.Group(); this.turn.rotation.z = 0.32; this.group.add(this.turn); // tipped a little, like a model on a stand
    this.spin = new THREE.Group(); this.turn.add(this.spin);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.47, 0.5, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.y = -0.48; this.ring = ring; this.group.add(ring);
    this.models = {}; this.shown = 0; this.target = 0; this.kind = null;
  }
  _model(kind) {
    if (this.models[kind]) return this.models[kind];
    const holder = new THREE.Group(); this.models[kind] = holder;
    // detailed models; the simple built-in shapes stand in on the lite profile or if a download fails
    const file = kind === 'iss' ? 'iss' : `sat-${kind}`;
    const fallback = () => holder.add(build(kind === 'iss' ? 'eo' : kind));
    if (PROFILE.lite && kind !== 'iss') { fallback(); return holder; }
    new GLTFLoader().loadAsync(`assets/actors/${file}.glb`).then((gltf) => {
      const m = gltf.scene; const box = new THREE.Box3().setFromObject(m); const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
      const k = 0.95 / Math.max(size.x, size.y, size.z); m.scale.setScalar(k); m.position.set(-c.x * k, -c.y * k, -c.z * k);
      m.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ map: o.material.map }); }); // self-lit, like the station
      holder.add(m);
    }).catch(fallback);
    return holder;
  }
  /** kind: 'iss' | 'eo' | 'weather' | 'geo' | 'radar' | 'altimeter' | 'drum' | 'cubesat' | 'starlink' */
  show(kind, color = '#7fe8ff') {
    if (this.kind !== kind) { this.spin.clear(); this.spin.add(this._model(kind)); this.kind = kind; }
    this.ring.material.color.set(color); this.target = 1; this.group.visible = true;
  }
  hide() { this.target = 0; }
  /** pose: { pos, quat, size } in world space; size is the model's width in metres. */
  update(dt, pose) {
    if (!this.group.visible) return;
    this.shown += (this.target - this.shown) * Math.min(1, dt * 6);
    if (this.target === 0 && this.shown < 0.01) { this.group.visible = false; return; }
    this.spin.rotation.y += dt * 0.5;
    this.group.position.copy(pose.pos); this.group.quaternion.copy(pose.quat);
    this.group.scale.setScalar(Math.max(1e-4, pose.size * this.shown));
  }
}
