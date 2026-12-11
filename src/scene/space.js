// The neighbours: the Moon and the other planets, drifting round you in the distance.
// This is scenery, not a map: sizes, distances and speeds are chosen to look good in a room.
import * as THREE from 'three';

// name, colour pair, diameter (m), bands (0 = rocky), copy shown when one is selected
export const BODIES = [
  { id: 'moon', name: 'The Moon', a: '#cfd2d6', b: '#8d9299', d: 0.09, bands: 0, text: 'Earth’s only natural satellite, about 384,000 km away. Its pull raises the tides, and it is slowly drifting away from us by about 3.8 cm a year.' },
  { id: 'mercury', name: 'Mercury', a: '#a59b90', b: '#6f675f', d: 0.08, bands: 0, text: 'The smallest planet and the closest to the Sun. A year there lasts just 88 Earth days.' },
  { id: 'venus', name: 'Venus', a: '#e8cf9a', b: '#c9a35f', d: 0.13, bands: 3, text: 'Almost the same size as Earth, but wrapped in thick carbon dioxide that traps heat. Its surface is hot enough to melt lead: a runaway greenhouse effect.' },
  { id: 'mars', name: 'Mars', a: '#c8663a', b: '#8a3f22', d: 0.11, bands: 0, text: 'A cold desert world about half the width of Earth. It once had rivers and lakes; most of its air and water were lost to space.' },
  { id: 'jupiter', name: 'Jupiter', a: '#d9b48a', b: '#a8744c', d: 0.34, bands: 9, text: 'The largest planet: more than 1,300 Earths would fit inside. Its Great Red Spot is a storm that has raged for centuries.' },
  { id: 'saturn', name: 'Saturn', a: '#e3cf9c', b: '#bfa06a', d: 0.28, bands: 7, rings: true, text: 'A gas giant circled by rings of ice and rock. The rings stretch 280,000 km across but are mostly only tens of metres thick.' },
  { id: 'uranus', name: 'Uranus', a: '#a9e3e6', b: '#7fc8cf', d: 0.2, bands: 2, text: 'An ice giant that spins on its side, so each pole gets 42 years of sunlight followed by 42 years of darkness.' },
  { id: 'neptune', name: 'Neptune', a: '#4f74e0', b: '#2f4bb0', d: 0.19, bands: 3, text: 'The most distant planet, 30 times farther from the Sun than Earth. Its winds are the fastest in the solar system, over 2,000 km/h.' },
];

const MAPPED = new Set(['venus', 'mars', 'jupiter', 'saturn', 'neptune']); // maps from NASA's 3D Resources collection, in public/assets/planets
function rnd(seed) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
/** Drawn stand-ins: used for bodies with no photographic map (the Moon, Mercury, Uranus) and while a real map loads. */
function texture(b, k) {
  const W = 1024, H = 512, S = 4;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); const r = rnd(97 + k * 131);
  const A = new THREE.Color(b.a), B = new THREE.Color(b.b), t = new THREE.Color();
  if (b.bands) {
    // cloud bands, with a little turbulence along each edge
    for (let y = 0; y < H; y++) {
      const u = y / H; const w = 0.5 + 0.5 * Math.sin(u * Math.PI * b.bands * 2 + Math.sin(u * 23) * 0.6);
      g.fillStyle = `#${t.copy(A).lerp(B, w * 0.85 + r() * 0.06).getHexString()}`; g.fillRect(0, y, W, 1);
    }
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(255,255,255,${0.015 + r() * 0.04})`; g.beginPath(); g.ellipse(r() * W, r() * H, (6 + r() * 22) * S, (1 + r() * 2.5) * S * 0.6, 0, 0, 7); g.fill(); }
    if (b.id === 'jupiter') { g.fillStyle = 'rgba(190,84,52,0.85)'; g.beginPath(); g.ellipse(170 * S, 82 * S, 15 * S, 8 * S, 0, 0, 7); g.fill(); }
  } else {
    g.fillStyle = b.a; g.fillRect(0, 0, W, H);
    // an oval on the map that comes out round on the sphere: wider the nearer it is to a pole
    const oval = (x, y, rad) => { const wide = rad / Math.max(0.2, Math.cos((y / H - 0.5) * Math.PI)); for (const dx of [-W, 0, W]) { g.beginPath(); g.ellipse(x + dx, y, wide, rad, 0, 0, 7); g.fill(); } };
    // broad darker plains (the Moon's seas), then mottling
    for (let i = 0; i < (b.id === 'moon' ? 16 : 8); i++) { g.globalAlpha = 0.16 + r() * 0.2; g.fillStyle = b.b; oval(r() * W, H * (0.2 + r() * 0.6), 30 + r() * 80); }
    for (let i = 0; i < 700; i++) { g.fillStyle = `#${t.copy(A).lerp(B, r()).getHexString()}`; g.globalAlpha = 0.08 + r() * 0.16; oval(r() * W, r() * H, 4 + r() * 26); }
    // craters: a shadowed bowl, a bright rim, and now and then pale rays
    for (let i = 0; i < 520; i++) {
      const x = r() * W, y = H * (0.04 + r() * 0.92), rad = 1.5 + r() * r() * r() * 30;
      g.globalAlpha = 0.5; g.fillStyle = `#${t.copy(A).lerp(B, 0.2).multiplyScalar(1.22).getHexString()}`; oval(x, y, rad * 1.18);
      g.globalAlpha = 0.6; g.fillStyle = `#${t.copy(B).multiplyScalar(0.72).getHexString()}`; oval(x + rad * 0.12, y + rad * 0.12, rad * 0.92);
      g.globalAlpha = 0.45; g.fillStyle = `#${t.copy(A).lerp(B, 0.55).getHexString()}`; oval(x - rad * 0.1, y - rad * 0.1, rad * 0.7);
      if (rad > 14 && r() > 0.6) { g.globalAlpha = 0.1; g.fillStyle = '#ffffff'; oval(x, y, rad * 3.2); }
    }
    g.globalAlpha = 1;
    if (b.id === 'mars') { g.fillStyle = 'rgba(245,240,235,0.9)'; g.fillRect(0, 0, W, 5 * S); g.fillRect(0, H - 4 * S, W, 4 * S); }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; return tex;
}
function ringTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 4; const g = c.getContext('2d'); const r = rnd(5);
  for (let x = 0; x < 256; x++) { const u = x / 256; const gap = Math.abs(u - 0.62) < 0.03 ? 0.15 : 1; g.fillStyle = `rgba(${220 + r() * 25},${200 + r() * 25},${160 + r() * 30},${(0.35 + r() * 0.5) * gap * Math.min(1, u * 8) * Math.min(1, (1 - u) * 8)})`; g.fillRect(x, 0, 1, 4); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}

export class Planets {
  /** @param {(text: string, color: string) => THREE.Sprite} label  makes a name tag */
  constructor(label, { lite = false } = {}) {
    this.group = new THREE.Group(); this.group.visible = false;
    this.shown = 0; this.target = 0; this.time = 40; this.items = [];
    BODIES.forEach((b, k) => {
      const holder = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, lite ? 20 : 64, lite ? 12 : 32), new THREE.MeshStandardMaterial({ map: texture(b, k), roughness: 0.9, metalness: 0, emissive: new THREE.Color(b.b), emissiveIntensity: 0.25 }));
      // a real map where NASA publishes one (public domain); the drawn texture stays if it cannot be fetched
      if (MAPPED.has(b.id) && !lite) new THREE.TextureLoader().load(`assets/planets/${b.id}.jpg`, (tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; mesh.material.map.dispose(); mesh.material.map = tex; mesh.material.emissive.set('#000000'); mesh.material.emissiveMap = null; mesh.material.needsUpdate = true; });
      mesh.userData.body = b; holder.add(mesh);
      if (b.rings) {
        const geo = new THREE.RingGeometry(0.62, 1.15, 72, 1); const uv = geo.attributes.uv, p = geo.attributes.position;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - 0.62) / 0.53, 0.5); // texture runs outward across the rings
        const ring = new THREE.Mesh(geo.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ringTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.z = 0.47; mesh.rotation.z = 0.47; holder.add(ring);
      }
      const tag = label(b.name, '#cfe9ff'); tag.position.y = 0.95; tag.scale.multiplyScalar(4.2 / Math.sqrt(b.d / 0.1)); holder.add(tag);
      this.group.add(holder);
      const r = rnd(11 + k * 7);
      this.items.push({ b, holder, mesh, phase: r() * Math.PI * 2, tilt: (r() - 0.5) * 0.5, node: r() * Math.PI * 2, period: 150 + k * 42, dir: k % 3 === 1 ? -1 : 1 });
    });
  }
  show(on) { this.target = on ? 1 : 0; if (on) this.group.visible = true; }
  /** centre: world point they circle; near: radius of the closest orbit (m); k: overall size factor */
  update(dt, centre, near, k = 1) {
    if (!this.group.visible) return;
    this.shown += (this.target - this.shown) * Math.min(1, dt * 2.5);
    if (this.target === 0 && this.shown < 0.01) { this.group.visible = false; return; }
    this.time += dt;
    this.group.position.copy(centre);
    for (const [i, it] of this.items.entries()) {
      const R = near + i * 0.5 * k; const a = it.phase + it.dir * (this.time / it.period) * Math.PI * 2;
      // a circle tipped a little out of the horizontal, each one turned a different way
      const x = Math.cos(a) * R, z = Math.sin(a) * R; const y = Math.sin(a + it.node) * R * Math.sin(it.tilt);
      it.holder.position.set(x, y, z);
      it.holder.scale.setScalar(Math.max(1e-4, it.b.d * k * this.shown));
      it.mesh.rotation.y += dt * 0.12;
    }
  }
  pick(raycaster) {
    if (!this.group.visible || this.shown < 0.5) return null;
    const hit = raycaster.intersectObjects(this.items.map((it) => it.mesh), false)[0];
    return hit ? hit.object.userData.body : null;
  }
}
