// Procedural life for the story dioramas. The generated models are single static
// meshes with no rig, so motion comes from effects layered on top: weather particles,
// floating / rocking, wind sway and a bleaching wave done in the material, and
// circling birds. Everything is driven from elapsed time, with no per-particle state.
//
// Dioramas are normalised before they get here: footprint 1 unit across, ground at y = 0.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PROFILE } from '../profile.js';

const P_VERT = /* glsl */ `
  attribute vec4 seed;
  uniform float uTime, uSpeed, uTop, uArea, uSway, uSize, uView;
  uniform int uMode;       // 0 fall, 1 rise, 2 drift
  uniform vec3 uOrigin;
  varying float vA;
  void main() {
    float t = fract(seed.w + uTime * uSpeed * (0.6 + 0.8 * seed.z));
    vec3 p;
    if (uMode == 0) {
      p = vec3((seed.x - 0.5) * uArea + sin(t * 9.0 + seed.y * 20.0) * uSway, uTop * (1.0 - t), (seed.y - 0.5) * uArea + cos(t * 7.0 + seed.x * 20.0) * uSway);
    } else if (uMode == 1) {
      p = vec3((seed.x - 0.5) * uArea * (0.35 + t), uTop * t, (seed.y - 0.5) * uArea * (0.35 + t));
      p.x += sin(t * 8.0 + seed.z * 30.0) * uSway;
    } else {
      p = vec3((t - 0.5) * uArea * 1.5, seed.y * seed.y * uTop + sin(t * 12.0 + seed.x * 30.0) * uSway, (seed.x - 0.5) * uArea);
    }
    vA = sin(3.14159 * t);
    vec4 mv = modelViewMatrix * vec4(p + uOrigin, 1.0);
    float worldScale = length(modelViewMatrix[0].xyz);
    gl_PointSize = max(1.0, uSize * (0.6 + 0.8 * seed.z) * worldScale * projectionMatrix[1][1] * uView * 0.5 / max(0.0001, -mv.z));
    gl_Position = projectionMatrix * mv;
  }`;
const P_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uOpacity;
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.15, d) * vA * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`;

function particles({ count, mode, color, size, speed, top, area, sway = 0.01, opacity = 0.9, origin = [0, 0, 0], additive = false }) {
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 4));
  const uniforms = {
    uTime: { value: 0 }, uSpeed: { value: speed }, uTop: { value: top }, uArea: { value: area }, uSway: { value: sway },
    uSize: { value: size }, uView: { value: 800 }, uMode: { value: mode }, uOrigin: { value: new THREE.Vector3(...origin) },
    uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity },
  };
  const pts = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: P_VERT, fragmentShader: P_FRAG, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
  pts.frustumCulled = false;
  return pts;
}

/** A wind turbine with a spinning rotor, built from simple shapes (height in diorama units). */
function turbine(h = 0.55) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f4f6f8', roughness: 0.5 });
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(h * 0.012, h * 0.03, h, 10).translate(0, h / 2, 0), white);
  const nacelle = new THREE.Mesh(new THREE.BoxGeometry(h * 0.05, h * 0.05, h * 0.13).translate(0, h, h * 0.02), white);
  const rotor = new THREE.Group(); rotor.position.set(0, h, h * 0.095);
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(h * 0.035, h * 0.42, h * 0.008).translate(0, h * 0.21, 0), white);
    blade.rotation.z = (i * Math.PI * 2) / 3; rotor.add(blade);
  }
  rotor.add(new THREE.Mesh(new THREE.SphereGeometry(h * 0.03, 10, 8), white));
  g.add(tower, nacelle, rotor); g.userData.rotor = rotor;
  return g;
}

function bird(color, span = 0.09) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  const wing = () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.18, 0, 0, 0.22, 1, 0, 0.05, 0, 0, -0.18, 1, 0, 0.05, 0.85, 0, -0.2], 3));
    return new THREE.Mesh(geo, mat);
  };
  const l = wing(), r = wing(); r.scale.x = -1;
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.6, 5).rotateX(Math.PI / 2), mat);
  g.add(l, r, body); g.scale.setScalar(span);
  g.userData = { l, r };
  return g;
}

// Animal models (generated, unrigged): loaded once, cloned per instance, and moved
// procedurally. Each is normalised to 1 unit along its longest side, facing +Z.
const actorCache = new Map();
function loadActor(name) {
  if (!actorCache.has(name)) {
    actorCache.set(name, new GLTFLoader().loadAsync(`assets/actors/${name}.glb`).then((gltf) => {
      const m = gltf.scene; const box = new THREE.Box3().setFromObject(m);
      const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
      const k = 1 / Math.max(size.x, size.y, size.z);
      m.scale.setScalar(k); m.position.set(-c.x * k, -c.y * k, -c.z * k);
      const g = new THREE.Group(); g.add(m); return g;
    }).catch((e) => { console.warn('actor failed to load', name, e); return null; }));
  }
  return actorCache.get(name);
}
/** A group that fills itself with a clone of the actor once loaded; `fallback` shows until then. */
function actor(name, size, fallback) {
  const g = new THREE.Group();
  if (fallback) g.add(fallback);
  if (!PROFILE.lite) loadActor(name).then((src) => { if (!src) return; const c = src.clone(true); c.scale.multiplyScalar(size); if (fallback) fallback.visible = false; g.add(c); });
  return g;
}

/** Patch a model's materials with small shader hooks. Returns the shared uniforms. */
function hookMaterials(model, { sway = 0, bleach = false }) {
  const box = new THREE.Box3().setFromObject(model);
  const shared = { uFxTime: { value: 0 }, uBleach: { value: 0 }, uSwayAmp: { value: sway }, uMinY: { value: 0 }, uHeight: { value: 1 } };
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.computeBoundingBox();
    shared.uMinY.value = o.geometry.boundingBox.min.y; shared.uHeight.value = Math.max(1e-6, o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y);
    const m = o.material = o.material.clone();
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      if (sway) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uFxTime, uSwayAmp, uMinY, uHeight;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float fxH = smoothstep(0.35, 1.0, (position.y - uMinY) / uHeight);
            transformed.x += sin(uFxTime * 1.3 + position.z * 9.0 / uHeight) * uSwayAmp * uHeight * fxH;
            transformed.z += cos(uFxTime * 1.1 + position.x * 9.0 / uHeight) * uSwayAmp * uHeight * fxH * 0.7;`);
      }
      if (bleach) {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uBleach;')
          .replace('#include <map_fragment>', `#include <map_fragment>
            float fxL = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(fxL * 0.45 + 0.6), uBleach);`);
      }
    };
    m.needsUpdate = true;
  });
  void box;
  return shared;
}

/**
 * @param {string} id      story id
 * @param {THREE.Group} holder  group the effects are added to (same space as the model)
 * @param {THREE.Object3D} model the normalised diorama
 * @returns {{ update(dt:number, viewportHeight:number): void }}
 */
export function attachFx(id, holder, model) {
  const parts = []; const birds = []; const swimmers = []; const spinners = []; let time = Math.random() * 10; let shared = null;
  const add = (p) => { holder.add(p); parts.push(p); return p; };
  let motion = () => {};

  if (id === 'iceberg') {
    add(particles({ count: 220, mode: 0, color: '#ffffff', size: 0.012, speed: 0.11, top: 0.9, area: 1.3, sway: 0.03 }));
    motion = (t) => { model.position.y = model.userData.baseY + Math.sin(t * 0.9) * 0.008; model.rotation.z = Math.sin(t * 0.6) * 0.012; model.rotation.x = Math.cos(t * 0.5) * 0.01; };
  } else if (id === 'coral') {
    add(particles({ count: 110, mode: 1, color: '#bfefff', size: 0.012, speed: 0.16, top: 1.0, area: 0.8, sway: 0.012, opacity: 0.7, additive: true }));
    shared = hookMaterials(model, { sway: 0.006, bleach: true });
    ['clownfish', 'bluetang', 'yellowtang', 'clownfish', 'yellowtang', 'bluetang'].forEach((name, i) => {
      swimmers.push({ m: add(actor(name, 0.085 + (i % 3) * 0.012)), r: 0.36 + (i % 3) * 0.07, h: 0.16 + i * 0.075, w: (i % 2 ? -1 : 1) * (0.42 + i * 0.05), ph: i * 1.7 });
    });
    // a slow bleaching wave: colour drains to bone white, holds, then recovers
    motion = (t) => { const c = (t % 24) / 24; shared.uBleach.value = THREE.MathUtils.smoothstep(c, 0.35, 0.6) * (1 - THREE.MathUtils.smoothstep(c, 0.7, 0.92)) * 0.78; };
  } else if (id === 'jungle') {
    add(particles({ count: 70, mode: 0, color: '#9ccf3a', size: 0.014, speed: 0.07, top: 0.75, area: 0.9, sway: 0.05 }));
    add(particles({ count: 80, mode: 1, color: '#9a9a96', size: 0.05, speed: 0.07, top: 0.9, area: 0.22, sway: 0.03, opacity: 0.42, origin: [0.22, 0.03, 0.28] }));
    add(particles({ count: 26, mode: 1, color: '#ff9a3a', size: 0.012, speed: 0.3, top: 0.22, area: 0.12, sway: 0.02, additive: true, origin: [0.22, 0.03, 0.28] }));
    shared = hookMaterials(model, { sway: 0.012 });
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('macaw', 0.14, bird('#c8322b', 0.05))), r: 0.42 + i * 0.07, h: 0.8 + i * 0.06, w: 0.55 - i * 0.07, ph: i * 2.1 });
  } else if (id === 'desert') {
    add(particles({ count: 200, mode: 2, color: '#e3c690', size: 0.012, speed: 0.1, top: 0.35, area: 1.4, sway: 0.02, opacity: 0.6 }));
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('vulture', 0.2, bird('#2b2420', 0.075))), r: 0.34 + i * 0.1, h: 0.95 + i * 0.07, w: 0.32 - i * 0.05, ph: i * 2.3 });
  } else if (id === 'trash') {
    add(particles({ count: 60, mode: 2, color: '#e9f4f4', size: 0.014, speed: 0.04, top: 0.02, area: 1.5, sway: 0.004, opacity: 0.8 }));
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('gull', 0.16, bird('#f4f4f0', 0.07))), r: 0.4 + i * 0.09, h: 0.7 + i * 0.08, w: 0.6 - i * 0.08, ph: i * 1.9 });
    motion = (t) => { model.position.y = model.userData.baseY + Math.sin(t * 1.3) * 0.01; model.rotation.z = Math.sin(t * 0.9) * 0.03; model.rotation.x = Math.cos(t * 0.7) * 0.025; };
  }

  if (id === 'wildfire') {
    add(particles({ count: 150, mode: 1, color: '#6f6a66', size: 0.07, speed: 0.06, top: 1.2, area: 0.5, sway: 0.05, opacity: 0.38 }));
    add(particles({ count: 90, mode: 1, color: '#ff8a2a', size: 0.012, speed: 0.28, top: 0.5, area: 0.6, sway: 0.04, additive: true }));
    add(particles({ count: 60, mode: 0, color: '#d8d4cf', size: 0.008, speed: 0.05, top: 0.8, area: 1.2, sway: 0.04, opacity: 0.6 })); // drifting ash
  } else if (id === 'sealevel') {
    add(particles({ count: 70, mode: 2, color: '#ffffff', size: 0.012, speed: 0.05, top: 0.015, area: 1.5, sway: 0.004, opacity: 0.75 })); // foam on the swell
    for (let i = 0; i < 2; i++) birds.push({ m: add(actor('gull', 0.13, bird('#f4f4f0', 0.06))), r: 0.42 + i * 0.1, h: 0.6 + i * 0.08, w: 0.5 - i * 0.1, ph: i * 2.4 });
    motion = (t) => { model.position.y = model.userData.baseY + Math.sin(t * 0.8) * 0.004; };
  } else if (id === 'air') {
    // three chimney stacks at the back of the block, plus pale steam from the cooling tower
    for (const [x, z] of [[-0.14, -0.27], [-0.02, -0.3], [0.1, -0.31]]) add(particles({ count: 70, mode: 1, color: '#6b5a4a', size: 0.07, speed: 0.07, top: 0.9, area: 0.12, sway: 0.04, opacity: 0.45, origin: [x, 0.7, z] }));
    add(particles({ count: 60, mode: 1, color: '#e6e6e6', size: 0.09, speed: 0.05, top: 0.7, area: 0.2, sway: 0.04, opacity: 0.35, origin: [0.33, 0.55, -0.2] }));
    add(particles({ count: 160, mode: 2, color: '#b79c7c', size: 0.03, speed: 0.03, top: 0.5, area: 1.5, sway: 0.02, opacity: 0.22 })); // hanging haze
  } else if (id === 'energy') {
    for (const [x, z, ph] of [[-0.42, -0.36, 0], [0.4, -0.42, 1.3], [0.05, -0.5, 2.2]]) { const t = add(turbine(0.6)); t.position.set(x, 0, z); t.userData.ph = ph; spinners.push(t); }
    add(particles({ count: 40, mode: 1, color: '#fff3b0', size: 0.01, speed: 0.12, top: 0.5, area: 0.8, sway: 0.01, opacity: 0.6, additive: true })); // glints of light
  }

  return {
    update(dt, viewH) {
      for (const sp of spinners) sp.userData.rotor.rotation.z = -(time * 1.6 + sp.userData.ph);
      time += dt;
      for (const p of parts) if (p.isPoints) { p.material.uniforms.uTime.value = time; p.material.uniforms.uView.value = viewH; }
      if (shared) shared.uFxTime.value = time;
      motion(time);
      for (const b of birds) {
        const a = time * b.w + b.ph;
        b.m.position.set(Math.cos(a) * b.r, b.h + Math.sin(a * 0.7) * 0.03, Math.sin(a) * b.r);
        b.m.rotation.set(0, -a, 0);                 // models face +Z: point along the direction of travel
        b.m.rotateZ(-0.3);                          // bank into the turn
        b.m.rotateX(Math.sin(time * 0.9 + b.ph) * 0.06);
        const proc = b.m.children[0];
        if (proc?.userData.l && proc.visible) { const flap = Math.sin(time * 5 + b.ph) * 0.55; proc.userData.l.rotation.z = flap; proc.userData.r.rotation.z = flap; proc.rotation.y = Math.PI; }
      }
      for (const f of swimmers) {
        const a = time * f.w + f.ph; const dir = Math.sign(f.w);
        f.m.position.set(Math.cos(a) * f.r, f.h + Math.sin(a * 1.3 + f.ph) * 0.05, Math.sin(a) * f.r);
        // heading along the circle, plus a quick tail-wag yaw and a little roll
        f.m.rotation.set(0, -a + (dir < 0 ? Math.PI : 0) + Math.sin(time * 9 + f.ph) * 0.2, Math.sin(time * 4.5 + f.ph) * 0.08);
      }
    },
  };
}
