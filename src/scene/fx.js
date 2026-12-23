// Life for the story dioramas. The diorama models are single static meshes, so their motion
// comes from effects layered on top: weather particles, floating / rocking, wind sway and a
// bleaching wave done in the material. The animals are rigged and animated in Blender
// (tools/blender); this file decides where they go and which clip plays. Everything is driven
// from elapsed time, with no per-particle state.
//
// Dioramas are normalised before they get here: footprint 1 unit across, ground at y = 0.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneRigged } from 'three/addons/utils/SkeletonUtils.js';
import { PROFILE } from '../profile.js';

const P_VERT = /* glsl */ `
  attribute vec4 seed;
  uniform float uTime, uSpeed, uTop, uArea, uSway, uSize, uView;
  uniform int uMode;       // 0 fall, 1 rise, 2 drift, 3 swarm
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
    } else if (uMode == 2) {
      p = vec3((t - 0.5) * uArea * 1.5, seed.y * seed.y * uTop + sin(t * 12.0 + seed.x * 30.0) * uSway, (seed.x - 0.5) * uArea);
    } else {
      // swarm: every particle wanders its own looping path around the origin
      float w = uTime * uSpeed * (0.6 + seed.z);
      float r = uArea * (0.25 + 0.75 * seed.w);
      p = vec3(sin(w * 1.3 + seed.x * 6.283) * r + sin(w * 3.1 + seed.y * 9.0) * uSway,
               uTop * (0.3 + 0.7 * abs(sin(w * 0.9 + seed.y * 6.283))),
               cos(w * 1.1 + seed.z * 6.283) * r + cos(w * 2.7 + seed.x * 9.0) * uSway);
      t = 0.5;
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

/** A wind turbine with a spinning rotor (`h` is the hub height in diorama units). */
function turbine(h = 0.55) {
  return prop('turbine', h, (m, g) => { g.userData.rotor = m.getObjectByName('rotor'); });
}

const W_VERT = /* glsl */ `
  varying vec2 vP; varying vec3 vView;
  void main() {
    vP = position.xz;
    vec4 w = modelMatrix * vec4(position, 1.0);
    // the direction to the viewer in the water's own space, so highlights hold still when the map is turned
    vView = normalize((cameraPosition - w.xyz) * mat3(modelMatrix));
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const W_FRAG = /* glsl */ `
  uniform float uTime, uOpacity; uniform vec3 uColor;
  varying vec2 vP; varying vec3 vView;
  void main() {
    float r = length(vP);
    // wave trains crossing at odd angles, so the surface never settles into a regular pattern; their slopes tilt the surface
    vec2 slope = vec2(0.0); float h = 0.0;
    vec2 d = vec2(21.0, 9.0); float s = 1.5, a = 1.0;
    for (int i = 0; i < 6; i++) {
      float ph = dot(vP, d) + uTime * s + sin(vP.y * 5.0 + float(i)) * 0.8;
      h += sin(ph) * a; slope += normalize(d) * cos(ph) * a;
      d = mat2(-0.62, 0.95, -0.95, -0.62) * d * 1.08; s = -s * 1.12; a *= 0.82;
    }
    vec3 n = normalize(vec3(-slope.x * 0.09, 1.0, -slope.y * 0.09)); vec3 v = normalize(vView);
    float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
    vec3 col = uColor * (0.84 + 0.05 * h);                                     // lit through the crests
    col = mix(col, vec3(0.62, 0.78, 0.88), clamp(fres, 0.0, 0.75));            // sky in the glancing parts
    col += vec3(1.0, 0.96, 0.86) * pow(max(dot(reflect(-v, n), normalize(vec3(0.42, 0.72, 0.5))), 0.0), 90.0) * 0.9; // sun glitter
    float a2 = min(1.0, uOpacity * (1.0 + 0.4 * fres)) * (1.0 - smoothstep(0.86, 1.0, r));
    if (a2 < 0.01) discard;
    gl_FragColor = vec4(col, a2);
    #include <colorspace_fragment>
  }`;
/** A rippling sheet of water whose height the story's timeline can drive (unit radius). */
function water(color, opacity = 0.78, shore = null, size = 1) {
  const shape = shore ? new THREE.ShapeGeometry(new THREE.Shape(shore.map(([x, z]) => new THREE.Vector2(x / size, -z / size)))) : new THREE.CircleGeometry(1, 48);
  const m = new THREE.Mesh(shape.rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: opacity }, uColor: { value: new THREE.Color(color) } },
    vertexShader: W_VERT, fragmentShader: W_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  m.userData.isWater = true;
  return m;
}
/** The sides of a clear body of water, deepest in colour at the bottom; pair it with `water` for the surface. */
function waterBody(color, radius, depth) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 64, 1, true).translate(0, depth / 2, 0), new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying float vH; varying vec3 vN, vV; void main() { vH = uv.y; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: `uniform vec3 uColor; varying float vH; varying vec3 vN, vV;
      void main() { float rim = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(uColor, mix(0.2, 0.08, vH) + 0.22 * rim * rim);
        #include <colorspace_fragment>
      }`,
  }));
  return m;
}
/** A young tree that can be grown by scaling it up from the ground. `kind`: 'acacia', 'willow' or 'mangrove'. */
function sapling(kind, h, turn = 0) {
  const g = prop(kind, h, (m) => { m.rotation.y = turn; });
  g.scale.setScalar(0.0001);
  return g;
}
/** A rotating spiral storm built from soft cloud sprites, with a clear eye. */
function storm(tex) {
  const g = new THREE.Group();
  const mat = new THREE.SpriteMaterial({ map: tex, color: '#e9eef2', transparent: true, opacity: 0.5, depthWrite: false });
  for (let arm = 0; arm < 3; arm++) {
    for (let i = 0; i < 26; i++) {
      const k = i / 26; const a = arm * 2.094 + k * 5.2; const r = 0.07 + k * 0.5;
      const sp = new THREE.Sprite(mat); sp.position.set(Math.cos(a) * r, (Math.random() - 0.5) * 0.03, Math.sin(a) * r);
      sp.scale.setScalar(0.1 + k * 0.16); g.add(sp);
    }
  }
  return g;
}
function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.6, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = grd; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const ramp = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);

const propCache = new Map();
/**
 * A small model from tools/blender/make_props.py: standing at the origin, one unit tall or wide, coloured by vertex.
 * Copies share geometry and material; `ready(model, group)` runs once it has arrived.
 */
function prop(name, size, ready) {
  const g = new THREE.Group();
  if (!propCache.has(name)) propCache.set(name, new GLTFLoader().loadAsync(`assets/actors/${name}.glb`).then((gltf) => gltf.scene).catch((e) => { console.warn('prop failed to load', name, e); return null; }));
  propCache.get(name).then((src) => { if (!src) return; const m = src.clone(true); m.scale.setScalar(size); ready?.(m, g); g.add(m); });
  return g;
}
/** A small tinted bird or butterfly, its wings beaten by the update loop. Faces +Z; `span` is half its width. */
function flyer(kind, color, span) {
  return prop(kind, span * 2, (m, g) => {
    const tint = new Map();
    m.traverse((o) => {
      if (!o.isMesh || (kind === 'butterfly' && !o.name.startsWith('wing'))) return;
      if (!tint.has(o.material)) { const c = o.material.clone(); c.color.set(color); tint.set(o.material, c); }
      o.material = tint.get(o.material);
    });
    g.userData.wings = [m.getObjectByName('wingL'), m.getObjectByName('wingR')];
  });
}
const bird = (color, span) => flyer('songbird', color, span);

// Animal and vehicle models: loaded once and cloned per instance. Each is normalised to 1 unit along its
// longest side, facing +Z. The animals carry a skeleton and looping clips (tools/blender/rig_actors.py).
const actorCache = new Map();
function loadActor(name) {
  if (!actorCache.has(name)) {
    actorCache.set(name, new GLTFLoader().loadAsync(`assets/actors/${name}.glb`).then((gltf) => {
      const m = gltf.scene; const box = new THREE.Box3(); m.updateMatrixWorld(true);
      // measured in the rest pose: a skeleton's current pose must not change the animal's size
      m.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); box.union(o.isSkinnedMesh ? o.geometry.boundingBox : o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
      const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
      const k = 1 / Math.max(size.x, size.y, size.z);
      m.scale.setScalar(k); m.position.set(-c.x * k, -c.y * k, -c.z * k);
      const g = new THREE.Group(); g.add(m); g.userData.clips = gltf.animations; g.userData.height = size.y * k; return g;
    }).catch((e) => { console.warn('actor failed to load', name, e); return null; }));
  }
  return actorCache.get(name);
}
/** Sounds tied to moments in the animation (a tree coming down, thunder). main.js points `play` at the audio manager. */
export const fxEvents = { play: null };
const sound = (name, volume = 0.6) => fxEvents.play?.(name, volume);

/**
 * A group that fills itself with a copy of the actor once loaded; `fallback` shows until then (and stays, in lite).
 * Rigged animals get their clips ready to play; the caller drives them each frame with pose().
 */
function actor(name, size, fallback, pivot = 0.5) {
  const g = new THREE.Group(); g.name = name;
  if (fallback) { g.add(fallback); g.userData.stand = fallback; }
  if (!PROFILE.lite) {
    loadActor(name).then((src) => {
      if (!src) return;
      const clips = src.userData.clips ?? []; const c = clips.length ? cloneRigged(src) : src.clone(true);
      c.scale.multiplyScalar(size); c.position.y += (0.5 - pivot) * src.userData.height * size;
      if (clips.length) {
        c.traverse((o) => { if (o.isSkinnedMesh) o.frustumCulled = false; }); // three measures a skinned mesh once, before it is in place, and would then hide it
        const mixer = new THREE.AnimationMixer(c);
        g.userData.rig = { mixer, clips: Object.fromEntries(clips.map((clip) => { const a = mixer.clipAction(clip); a.play(); a.setEffectiveWeight(0); return [clip.name, a]; })) };
      }
      if (fallback) fallback.visible = false;
      g.add(c);
    });
  }
  return g;
}
/** Put a rigged animal in a pose. `mix` maps clip name to [cycles, weight]: how far round its loop it is, and how much it counts. */
function pose(g, mix) {
  const rig = g.userData.rig; if (!rig) return;
  for (const [name, a] of Object.entries(rig.clips)) {
    const [cycles, weight] = mix[name] ?? [0, 0];
    a.setEffectiveWeight(weight); a.time = (cycles - Math.floor(cycles)) * a.getClip().duration;
  }
  rig.mixer.update(0);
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

// Where things are on the four newest dioramas (x, z across the disc; y up), read off the models.
const MANGROVE = { low: 0.03, high: 0.052, surge: [0.12, 0.055, 0.15], flat: [-0.02, 0.33] };
const WHALES = { sea: 0.02, chimney: [-0.07, 0.12, 0.06], spots: [[-0.1, 0.36, 0.13, 0.3], [0.1, 0.35, 0.11, 0.48], [0.0, 0.4, 0.14, 0.66]] };
const FISH = { sea: 0.055, depth: 0.028 }; // the shoal swims between the map and the surface
// the lake behind the dam: its front edge follows the crest of the wall, the rest runs into the canyon sides (x, z from its own centre)
const RESERVOIR = {
  x: 0.03, z: -0.18, scale: 0.4, low: 0.337, full: 0.357,
  shore: [[-0.17, 0.19], [-0.14, 0.17], [-0.09, 0.145], [0, 0.128], [0.07, 0.14], [0.17, 0.18], [0.21, 0.21], [0.29, 0.08], [0.27, -0.07], [0.12, -0.16], [-0.13, -0.12], [-0.23, -0.02], [-0.25, 0.1]],
};
const REEF = { sea: 0.8, radius: 0.74 };
const KELP = { sea: 0.3, otters: [[-0.15, 0.2], [0.2, 0.28]] };
const METHANE = { leak: [0.25, 0.06, 0.14], flare: [0.31, 0.11, 0.15], road: [[-0.15, 0.42], [-0.08, 0.2], [0.13, 0.2]] };

const FEET = 0; // pivots for actor(): standing on its feet or wheels,
const TRAWLER_WATERLINE = 0.125; // or floating, with this much of its height under water (where the red paint meets the blue)

/**
 * Height of the diorama's ground at a point, for standing things on it. Looks under trees and roofs
 * (the lowest surface that faces up), and never below the map, which is at 0.
 */
function groundFinder(holder, model) {
  const ray = new THREE.Raycaster(); const n = new THREE.Vector3();
  return (x, z) => {
    holder.updateWorldMatrix(true, true);
    ray.ray.origin.set(x, 3, z).applyMatrix4(holder.matrixWorld);
    ray.ray.direction.set(0, -1, 0).transformDirection(holder.matrixWorld);
    let y = 0;
    for (const hit of ray.intersectObject(model, true)) {
      if (n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).dot(ray.ray.direction) < -0.3) y = holder.worldToLocal(hit.point).y;
    }
    return Math.max(0, y);
  };
}
/** Ground heights along a path, looked up once: `at(k)` for k from 0 to 1, smoothed so nothing jolts over a stone. */
function pathHeights(groundAt, point, steps = 40) {
  const h = Array.from({ length: steps + 1 }, (_, i) => groundAt(...point(i / steps)));
  const soft = h.map((_, i) => Math.max(h[i], ((h[i - 1] ?? h[i]) + h[i] + (h[i + 1] ?? h[i])) / 3));
  return (k) => { const f = THREE.MathUtils.clamp(k, 0, 1) * steps; const i = Math.min(steps - 1, Math.floor(f)); return soft[i] + (soft[i + 1] - soft[i]) * (f - i); };
}

/**
 * @param {string} id      story id
 * @param {THREE.Group} holder  group the effects are added to (same space as the model)
 * @param {THREE.Object3D} model the normalised diorama
 * @returns {{ update(dt:number, viewportHeight:number): void }}
 */
export function attachFx(id, holder, model) {
  const parts = []; const birds = []; const swimmers = []; const spinners = []; const tick = []; let time = Math.random() * 10; let shared = null;
  const add = (p) => { holder.add(p); parts.push(p); return p; };
  let motion = () => {};
  const groundAt = groundFinder(holder, model);

  if (id === 'iceberg') {
    add(particles({ count: 220, mode: 0, color: '#ffffff', size: 0.012, speed: 0.11, top: 0.9, area: 1.3, sway: 0.03 }));
    motion = (t) => { model.position.y = model.userData.baseY + Math.sin(t * 0.9) * 0.008; model.rotation.z = Math.sin(t * 0.6) * 0.012; model.rotation.x = Math.cos(t * 0.5) * 0.01; };
  } else if (id === 'coral') {
    add(particles({ count: 110, mode: 1, color: '#bfefff', size: 0.012, speed: 0.16, top: REEF.sea, area: 0.8, sway: 0.012, opacity: 0.7, additive: true }));
    // the reef stands on the sea floor: a clear body of water around it, with the surface above the coral and the fish
    add(waterBody('#2fa6bf', REEF.radius, REEF.sea)); const top = add(water('#59c4d6', 0.16)); top.scale.setScalar(REEF.radius * 1.12); top.position.y = REEF.sea;
    shared = hookMaterials(model, { sway: 0.006, bleach: true });
    ['clownfish', 'bluetang', 'yellowtang', 'clownfish', 'yellowtang', 'bluetang'].forEach((name, i) => {
      swimmers.push({ m: add(actor(name, 0.085 + (i % 3) * 0.012)), r: 0.53 + (i % 3) * 0.05, h: 0.16 + i * 0.075, w: (i % 2 ? -1 : 1) * (0.42 + i * 0.05), ph: i * 1.7 });
    });
    // a slow bleaching wave: colour drains to bone white, holds, then recovers
    motion = (t) => { const c = (t % 24) / 24; shared.uBleach.value = THREE.MathUtils.smoothstep(c, 0.35, 0.6) * (1 - THREE.MathUtils.smoothstep(c, 0.7, 0.92)) * 0.78; };
  } else if (id === 'jungle') {
    add(particles({ count: 70, mode: 0, color: '#9ccf3a', size: 0.014, speed: 0.07, top: 0.75, area: 0.9, sway: 0.05 }));
    add(particles({ count: 80, mode: 1, color: '#9a9a96', size: 0.05, speed: 0.07, top: 0.9, area: 0.22, sway: 0.03, opacity: 0.42, origin: [0.22, 0.03, 0.28] }));
    add(particles({ count: 26, mode: 1, color: '#ff9a3a', size: 0.012, speed: 0.3, top: 0.22, area: 0.12, sway: 0.02, additive: true, origin: [0.22, 0.03, 0.28] }));
    shared = hookMaterials(model, { sway: 0.012 });
    const felled = [[-0.24, 0.0, 0.45], [-0.05, 0.05, -0.15], [0.1, -0.02, 0.2]].map(([x, z, lean], i) => {
      const root = new THREE.Group(); root.position.set(x, groundAt(x, z) - 0.004, z); root.rotation.y = lean; add(root);
      const stump = actor('stump', 0.07, null, FEET); stump.visible = false; root.add(stump);
      const hinge = new THREE.Group(); root.add(hinge);
      const tree = actor('tree', 0.36 + i * 0.03); tree.position.y = (0.36 + i * 0.03) * 0.5; hinge.add(tree);
      return { root, hinge, stump, at: 0.1 + i * 0.25, down: false };
    });
    const puff = add(particles({ count: 70, mode: 1, color: '#b9a182', size: 0.06, speed: 0.12, top: 0.3, area: 0.3, sway: 0.04, opacity: 0 }));
    let scare = 0;
    tick.push((dt) => {
      // one tree after another: the saw bites, the trunk leans, it comes down in a cloud of dust, the birds scatter
      const c = loop(48); const reset = c > 0.94; let dust = 0; scare = Math.max(0, scare - dt / 5);
      for (const f of felled) {
        const k = (c - f.at) / 0.045; // 0 as it starts to go, 1 as it lands
        if (k > -1.6 && k < 0 && !f.sawing) { f.sawing = true; sound('chainsaw', 0.35); }
        if (k >= 0 && !f.down && !reset) { f.down = true; sound('treefall', 0.7); scare = 1; }
        if (reset) { f.down = false; f.sawing = false; }
        const fall = reset ? 0 : THREE.MathUtils.clamp(k, 0, 1); const shiver = k > -1.6 && k < 0 ? Math.sin(time * 40) * 0.012 : 0;
        f.hinge.rotation.x = fall * fall * (Math.PI / 2 - 0.06) + shiver + (k > 1 && k < 1.5 ? Math.sin((k - 1) * Math.PI * 2) * 0.03 * (1.5 - k) : 0);
        const gone = reset ? 0 : ramp(k, 3.5, 5); // hauled away
        f.hinge.scale.setScalar(Math.max(0.0001, (1 - gone) * (reset ? ramp(c, 0.94, 1) : 1)));
        f.stump.visible = fall >= 1 && !reset;
        if (k > 0.85 && k < 2.2) { dust = Math.max(dust, 1 - Math.abs(k - 1.3) / 0.9); puff.material.uniforms.uOrigin.value.set(f.root.position.x + Math.sin(f.root.rotation.y) * 0.25, f.root.position.y, f.root.position.z + Math.cos(f.root.rotation.y) * 0.25); }
      }
      puff.material.uniforms.uOpacity.value = 0.5 * dust;
      for (const b of birds) { b.hurry = 1 + scare * 1.4; b.lift = scare * 0.12; }
    });
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('macaw', 0.14, bird('#c8322b', 0.05))), r: 0.42 + i * 0.07, h: 0.8 + i * 0.06, w: 0.55 - i * 0.07, ph: i * 2.1, beat: 3.2, glide: 0.25 });
  } else if (id === 'desert') {
    add(particles({ count: 200, mode: 2, color: '#e3c690', size: 0.012, speed: 0.1, top: 0.35, area: 1.4, sway: 0.02, opacity: 0.6 }));
    for (let i = 0; i < 3; i++) birds.push({ beat: 1.1, glide: 0.85, m: add(actor('vulture', 0.2, bird('#2b2420', 0.075))), r: 0.34 + i * 0.1, h: 0.95 + i * 0.07, w: 0.32 - i * 0.05, ph: i * 2.3 });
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
  } else if (id === 'air') {
    // three chimney stacks at the back of the block, plus pale steam from the cooling tower
    for (const [x, z] of [[-0.14, -0.27], [-0.02, -0.3], [0.1, -0.31]]) add(particles({ count: 70, mode: 1, color: '#6b5a4a', size: 0.07, speed: 0.07, top: 0.9, area: 0.12, sway: 0.04, opacity: 0.45, origin: [x, 0.7, z] }));
    add(particles({ count: 60, mode: 1, color: '#e6e6e6', size: 0.09, speed: 0.05, top: 0.7, area: 0.2, sway: 0.04, opacity: 0.35, origin: [0.33, 0.55, -0.2] }));
    add(particles({ count: 160, mode: 2, color: '#b79c7c', size: 0.03, speed: 0.03, top: 0.5, area: 1.5, sway: 0.02, opacity: 0.22 })); // hanging haze
  } else if (id === 'energy') {
    for (const [x, z, ph] of [[-0.42, -0.36, 0], [0.4, -0.42, 1.3], [0.05, -0.5, 2.2]]) { const t = add(turbine(0.6)); t.position.set(x, groundAt(x, z) - 0.003, z); t.userData.ph = ph; spinners.push(t); }
    add(particles({ count: 40, mode: 1, color: '#fff3b0', size: 0.01, speed: 0.12, top: 0.5, area: 0.8, sway: 0.01, opacity: 0.6, additive: true })); // glints of light
  }

  // ----- the longer, staged sequences. `c` below is the position in the story's loop, 0 to 1.
  const loop = (T) => (time % T) / T;
  if (id === 'glacier') {
    const lake = add(water('#58c7d6', 0.7)); lake.scale.setScalar(0.14); lake.position.set(0.05, 0, 0.47);
    const melt = add(particles({ count: 140, mode: 2, color: '#d6f4fb', size: 0.012, speed: 0.22, top: 0.03, area: 0.34, sway: 0.006, opacity: 0.85, origin: [0.05, 0.03, 0.2] }));
    const calve = add(particles({ count: 60, mode: 0, color: '#ffffff', size: 0.02, speed: 0.5, top: 0.22, area: 0.22, sway: 0.01, origin: [0.02, 0.02, 0.12] }));
    add(particles({ count: 120, mode: 0, color: '#ffffff', size: 0.009, speed: 0.07, top: 0.95, area: 1.2, sway: 0.03, opacity: 0.8 }));
    const mist = add(particles({ count: 50, mode: 1, color: '#e8f6fa', size: 0.08, speed: 0.04, top: 0.3, area: 0.3, sway: 0.03, opacity: 0.22, origin: [0.05, 0.02, 0.3] }));
    tick.push(() => {
      const c = loop(40);
      // summer builds: meltwater runs harder, ice breaks away, the lake fills; then it freezes back
      const summer = ramp(c, 0.1, 0.5) * (1 - ramp(c, 0.8, 0.98));
      melt.material.uniforms.uOpacity.value = 0.2 + 0.7 * summer;
      calve.material.uniforms.uOpacity.value = ramp(c, 0.35, 0.5) * (1 - ramp(c, 0.7, 0.85));
      if (c > 0.4 && c < 0.45 && time - (calve.userData.at ?? -99) > 20) { calve.userData.at = time; sound('calving', 0.6); }
      mist.material.uniforms.uOpacity.value = 0.08 + 0.2 * summer;
      lake.position.y = 0.004 + 0.012 * summer; lake.scale.setScalar(0.09 + 0.07 * summer);
    });
  } else if (id === 'aral') {
    const sea = add(water('#3f8fb0', 0.82)); sea.scale.setScalar(0.62);
    const dust = add(particles({ count: 260, mode: 2, color: '#e6d3a8', size: 0.022, speed: 0.16, top: 0.4, area: 1.6, sway: 0.03, opacity: 0 }));
    const salt = add(particles({ count: 70, mode: 1, color: '#fbf6e6', size: 0.03, speed: 0.08, top: 0.5, area: 0.9, sway: 0.05, opacity: 0 }));
    for (let i = 0; i < 2; i++) birds.push({ m: add(actor('gull', 0.12, bird('#f4f4f0', 0.06))), r: 0.4 + i * 0.1, h: 0.55 + i * 0.07, w: 0.5 - i * 0.1, ph: i * 2.4, fade: true });
    tick.push(() => {
      const c = loop(38);
      // a living sea; the water drains away; the dust storms come; then, slowly, water returns
      const full = (1 - ramp(c, 0.12, 0.5)) + ramp(c, 0.86, 1.0);
      sea.position.y = -0.03 + 0.085 * full; sea.scale.setScalar(0.2 + 0.45 * full);
      sea.material.uniforms.uOpacity.value = 0.82 * ramp(full, 0.0, 0.15);
      const storms = ramp(c, 0.48, 0.62) * (1 - ramp(c, 0.8, 0.9));
      dust.material.uniforms.uOpacity.value = 0.65 * storms; salt.material.uniforms.uOpacity.value = 0.3 * storms;
      for (const b of birds) b.m.visible = full > 0.6;
    });
  } else if (id === 'permafrost') {
    const pool = add(water('#5b6f6a', 0.7)); pool.scale.setScalar(0.2); pool.position.set(0, 0.012, 0.12);
    const gas = add(particles({ count: 110, mode: 1, color: '#d9f2e4', size: 0.012, speed: 0.2, top: 0.5, area: 0.28, sway: 0.02, opacity: 0.7, additive: true, origin: [0, 0.02, 0.12] }));
    const slump = add(particles({ count: 90, mode: 0, color: '#5a4636', size: 0.018, speed: 0.45, top: 0.3, area: 0.5, sway: 0.01, opacity: 0, origin: [0, 0.04, -0.12] }));
    add(particles({ count: 60, mode: 1, color: '#ffffff', size: 0.06, speed: 0.04, top: 0.35, area: 0.5, sway: 0.03, opacity: 0.16 }));
    tick.push(() => {
      const c = loop(32);
      // warm spells: the cliff slumps, the thaw pool spreads and the ground gives up its gas
      const thaw = ramp(c, 0.15, 0.55) * (1 - ramp(c, 0.85, 1.0));
      slump.material.uniforms.uOpacity.value = 0.9 * ramp(c, 0.3, 0.42) * (1 - ramp(c, 0.6, 0.72));
      gas.material.uniforms.uOpacity.value = 0.15 + 0.7 * thaw;
      pool.scale.setScalar(0.12 + 0.16 * thaw);
      model.position.y = model.userData.baseY - 0.012 * thaw; model.rotation.z = 0.02 * thaw;
    });
  } else if (id === 'fish') {
    const sea = add(water('#1b4a66', 0.38)); sea.scale.setScalar(1.1); sea.position.y = FISH.sea;
    const boat = add(actor('trawler', 0.36, null, TRAWLER_WATERLINE)); const shoal = [];
    for (let i = 0; i < 14; i++) shoal.push({ m: add(actor('cod', 0.06 + (i % 3) * 0.01)), r: 0.58 + (i % 4) * 0.06, h: FISH.depth, w: 0.5 + (i % 5) * 0.06, ph: i * 0.45 });
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('gull', 0.11, bird('#f4f4f0', 0.05))), r: 0.1 + i * 0.03, h: 0.29 + i * 0.04, w: 1.4 - i * 0.2, ph: i * 2.1, around: boat });
    const wake = add(particles({ count: 60, mode: 3, color: '#ffffff', size: 0.012, speed: 0.6, top: 0.01, area: 0.05, sway: 0.01, opacity: 0.7 }));
    tick.push(() => {
      const c = loop(42); const a = time * 0.32;
      boat.position.set(Math.cos(a) * 0.76, FISH.sea + Math.sin(time * 1.4) * 0.003, Math.sin(a) * 0.76);
      boat.rotation.set(Math.sin(time * 1.1) * 0.03, Math.PI / 2 - a, Math.sin(time * 0.9) * 0.04);
      wake.material.uniforms.uOrigin.value.copy(boat.position);
      // the shoal thins out, one fish after another, as the trawler keeps circling; a closed season lets it return
      const left = 1 - ramp(c, 0.08, 0.6) + ramp(c, 0.82, 1.0);
      shoal.forEach((f, i) => {
        const fa = time * f.w * 0.5 + f.ph; const alive = ramp(left * shoal.length, i, i + 1);
        f.m.position.set(Math.cos(fa) * f.r, f.h + Math.sin(fa * 2.0 + i) * 0.006, Math.sin(fa) * f.r);
        f.m.rotation.set(0, -fa, 0); pose(f.m, { swim: [time * 1.5 + i * 0.37, 1] });
        f.m.scale.setScalar(Math.max(0.0001, alive));
      });
    });
  } else if (id === 'storms') {
    const cloud = add(storm(softTexture())); cloud.position.y = 0.85;
    const rain = add(particles({ count: 420, mode: 0, color: '#bcd9ee', size: 0.008, speed: 1.1, top: 0.85, area: 1.2, sway: 0.004, opacity: 0 }));
    const surge = add(water('#4b6f78', 0.8)); surge.scale.setScalar(0.72);
    const debris = add(particles({ count: 80, mode: 2, color: '#8a7a66', size: 0.014, speed: 0.5, top: 0.3, area: 1.4, sway: 0.03, opacity: 0 }));
    const flash = new THREE.PointLight('#cfe6ff', 0, 3); flash.position.set(0, 0.7, 0); add(flash);
    tick.push(() => {
      const c = loop(40);
      // the storm gathers and spins up, makes landfall, the water comes over the walls, then it drains away
      const power = ramp(c, 0.05, 0.4) * (1 - ramp(c, 0.72, 0.95));
      cloud.rotation.y = -time * (0.25 + 0.9 * power); cloud.scale.setScalar(0.35 + 0.75 * power);
      for (const sp of cloud.children) sp.material.opacity = 0.12 + 0.5 * power;
      rain.material.uniforms.uOpacity.value = 0.8 * ramp(power, 0.35, 0.8);
      debris.material.uniforms.uOpacity.value = 0.7 * ramp(power, 0.6, 0.95);
      const flood = ramp(c, 0.42, 0.62) * (1 - ramp(c, 0.8, 0.98));
      surge.position.y = -0.01 + 0.07 * flood; surge.material.uniforms.uOpacity.value = 0.8 * ramp(flood, 0.02, 0.2);
      flash.intensity = power > 0.6 && Math.sin(time * 37) * Math.sin(time * 13.7) > 0.86 ? 6 : 0;
      if (flash.intensity && time - (flash.userData.at ?? -99) > 9) { flash.userData.at = time; sound('thunder', 0.55); }
    });
  } else if (id === 'rivers') {
    const lake = add(water('#2f7f9e', 0.9, RESERVOIR.shore, RESERVOIR.scale)); lake.scale.setScalar(RESERVOIR.scale); lake.position.set(RESERVOIR.x, 0, RESERVOIR.z);
    const flow = add(particles({ count: 90, mode: 2, color: '#e6f6fb', size: 0.012, speed: 0.3, top: 0.02, area: 0.4, sway: 0.006, opacity: 0.8, origin: [0, 0.03, 0.34] }));
    const haze = add(particles({ count: 60, mode: 1, color: '#f1e3c8', size: 0.05, speed: 0.05, top: 0.5, area: 0.9, sway: 0.03, opacity: 0.12 }));
    tick.push(() => {
      const c = loop(40);
      // year after year of drought: the reservoir sinks down its canyon walls, then a wet winter brings some of it back
      const level = 1 - ramp(c, 0.06, 0.6) + ramp(c, 0.84, 1.0);
      lake.position.y = THREE.MathUtils.lerp(RESERVOIR.low, RESERVOIR.full, level);
      flow.material.uniforms.uOpacity.value = 0.15 + 0.7 * level;
      haze.material.uniforms.uOpacity.value = 0.06 + 0.16 * (1 - level);
    });
  } else if (id === 'fashion') {
    for (const [col, ox, oz] of [['#e2475a', -0.15, 0.05], ['#3d7be0', 0.12, -0.1], ['#f2c53d', 0.02, 0.18], ['#45b06b', -0.2, -0.18]]) {
      add(particles({ count: 46, mode: 0, color: col, size: 0.02, speed: 0.22, top: 0.7, area: 0.34, sway: 0.03, origin: [ox, 0.03, oz] }));
    }
    add(particles({ count: 170, mode: 2, color: '#e3c690', size: 0.014, speed: 0.1, top: 0.3, area: 1.5, sway: 0.02, opacity: 0.5 }));
    const truck = add(actor('truck', 0.2, null, FEET));
    const road = pathHeights(groundAt, (k) => { const a = -1.2 + k * 1.9; return [Math.cos(a) * 0.6, Math.sin(a) * 0.6]; });
    tick.push(() => {
      // a truck arrives, tips its load and leaves, again and again
      const c = loop(18); const a = -1.2 + ramp(c, 0.0, 0.4) * 1.9 - ramp(c, 0.62, 1.0) * 1.9;
      truck.position.set(Math.cos(a) * 0.6, road((a + 1.2) / 1.9), Math.sin(a) * 0.6);
      truck.rotation.y = Math.PI / 2 - a + (c > 0.5 ? Math.PI : 0); // cab first, both ways
    });
  } else if (id === 'greenwall') {
    const trees = [];
    for (let i = 0; i < 64; i++) {
      const u = i / 64; const row = i % 4; const a = -1.3 + u * 2.6;
      const t = add(sapling('acacia', 0.11 + (i % 5) * 0.012, i * 2.4));
      t.position.set(Math.sin(a) * (0.36 + row * 0.055), 0, -0.1 + Math.cos(a) * (0.3 + row * 0.05) - 0.2);
      t.position.y = groundAt(t.position.x, t.position.z);
      trees.push({ m: t, at: 0.08 + u * 0.5 + row * 0.02 });
    }
    // new grass under the trees: a patchy, soft-edged crescent
    const green = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.66, 64, 4, -1.6 - Math.PI / 2, 3.2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 } }, transparent: true, depthWrite: false,
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uOpacity; varying vec2 vP;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          float r = length(vP), a = abs(atan(vP.x, vP.y)); float n = noise(vP * 26.0) * 0.6 + noise(vP * 70.0) * 0.4;
          float edge = smoothstep(0.24, 0.34, r) * (1.0 - smoothstep(0.52, 0.65, r)) * (1.0 - smoothstep(1.15, 1.55, a));
          float k = smoothstep(0.25, 0.75, edge * 0.8 + n * 0.45 - 0.12) * edge;
          gl_FragColor = vec4(mix(vec3(0.05, 0.13, 0.03), vec3(0.16, 0.28, 0.07), n), k * uOpacity);
          #include <colorspace_fragment>
        }`,
    }));
    green.position.set(0, 0.012, -0.3); add(green);
    const rain = add(particles({ count: 220, mode: 0, color: '#9ccfee', size: 0.008, speed: 0.9, top: 0.8, area: 1.1, sway: 0.004, opacity: 0 }));
    const dust = add(particles({ count: 150, mode: 2, color: '#e3c690', size: 0.014, speed: 0.12, top: 0.3, area: 1.5, sway: 0.02, opacity: 0.6 }));
    for (let i = 0; i < 4; i++) birds.push({ m: add(bird(i % 2 ? '#2f6fb0' : '#e0b030', 0.035)), r: 0.3 + i * 0.07, h: 0.32 + i * 0.05, w: 0.7 - i * 0.08, ph: i * 1.7, fade: true });
    tick.push(() => {
      const c = loop(46);
      // dry, dusty ground; the rains come; the trees go in one by one along the wall; green spreads and the birds return
      const reset = 1 - ramp(c, 0.93, 1.0);
      rain.material.uniforms.uOpacity.value = 0.75 * ramp(c, 0.04, 0.1) * (1 - ramp(c, 0.2, 0.28));
      for (const t of trees) t.m.scale.setScalar(Math.max(0.0001, ramp(c, t.at, t.at + 0.12) * reset));
      const grown = ramp(c, 0.2, 0.7) * reset;
      green.material.uniforms.uOpacity.value = 0.85 * grown; dust.material.uniforms.uOpacity.value = 0.6 * (1 - 0.85 * grown);
      for (const b of birds) b.m.visible = grown > 0.75;
    });
  } else if (id === 'wolves') {
    const pack = [];
    for (let i = 0; i < 5; i++) pack.push({ m: add(actor('wolf', 0.16 - i * 0.008, null, FEET)), lag: i * 0.22, side: (i % 2 ? 1 : -1) * 0.025 * Math.ceil(i / 2) });
    for (const w of pack) w.trail = pathHeights(groundAt, (k) => [Math.cos(k * Math.PI * 2) * (0.42 + w.side), Math.sin(k * Math.PI * 2) * (0.3 + w.side)], 60);
    const river = add(particles({ count: 150, mode: 2, color: '#d9f1fa', size: 0.012, speed: 0.2, top: 0.012, area: 0.9, sway: 0.008, opacity: 0.8, origin: [0, 0.02, 0.12] }));
    const willows = [];
    for (let i = 0; i < 20; i++) { const x = -0.27 + (i / 19) * 0.52; const t = add(sapling('willow', 0.08 + (i % 4) * 0.012, i * 2.4)); const z = 0.2 + ((i % 3) - 1) * 0.045 + Math.sin(x * 6) * 0.03; t.position.set(x, groundAt(x, z), z); willows.push({ m: t, at: 0.22 + (i % 7) * 0.05 }); }
    for (let i = 0; i < 4; i++) birds.push({ m: add(bird(i % 2 ? '#3a78c0' : '#d98a2a', 0.03)), r: 0.25 + i * 0.07, h: 0.3 + i * 0.05, w: 0.8 - i * 0.1, ph: i * 1.9, fade: true });
    void river;
    tick.push(() => {
      const c = loop(42);
      // the pack runs the valley; with the elk kept moving, the willows come back along the river, and then the birds
      pack.forEach((w) => {
        const a = time * 0.72 - w.lag; const rx = 0.42 + w.side, rz = 0.3 + w.side;
        w.m.position.set(Math.cos(a) * rx, w.trail(THREE.MathUtils.euclideanModulo(a / (Math.PI * 2), 1)), Math.sin(a) * rz);
        w.m.rotation.set(0, Math.atan2(-Math.sin(a) * rx, Math.cos(a) * rz), -0.08); // leaning into the bend
        pose(w.m, { run: [time * 1.45 - w.lag * 2.7, 1] });
      });
      if (c > 0.05 && c < 0.1 && time - (river.userData.at ?? -99) > 20) { river.userData.at = time; sound('howl', 0.45); }
      const reset = 1 - ramp(c, 0.94, 1.0);
      for (const t of willows) t.m.scale.setScalar(Math.max(0.0001, ramp(c, t.at, t.at + 0.16) * reset));
      for (const b of birds) b.m.visible = c > 0.62 && c < 0.94;
    });
  } else if (id === 'bees') {
    const hives = [[-0.3, 0.3], [0.28, 0.32], [0, -0.3]];
    const swarms = hives.map(([x, z]) => add(particles({ count: 150, mode: 3, color: '#ffd23a', size: 0.008, speed: 1.2, top: 0.22, area: 0.3, sway: 0.03, opacity: 1, origin: [x, 0.02, z] })));
    add(particles({ count: 130, mode: 0, color: '#ffd9e6', size: 0.011, speed: 0.07, top: 0.5, area: 1.1, sway: 0.05, opacity: 0.9 }));
    for (let i = 0; i < 5; i++) birds.push({ m: add(flyer('butterfly', ['#f08a1d', '#ffffff', '#f5d442', '#5aa0e0', '#f08a1d'][i], 0.022)), r: 0.18 + i * 0.07, h: 0.14 + i * 0.03, w: 0.9 - i * 0.1, ph: i * 1.3, flutter: true });
    tick.push(() => {
      const c = loop(34);
      // the orchard hums; then the hives fall quiet; then, with flowers and care, the bees build back
      const health = 1 - ramp(c, 0.3, 0.5) * 0.85 + ramp(c, 0.72, 0.95) * 0.85;
      swarms.forEach((sw, i) => { sw.material.uniforms.uOpacity.value = Math.max(0.08, health - (i === 1 ? 0.15 : 0) * (1 - health)); sw.material.uniforms.uSize.value = 0.008; });
    });
  } else if (id === 'mangroves') {
    shared = hookMaterials(model, { sway: 0.004 });
    const tide = add(water('#7a6a4e', 0.55)); tide.scale.set(0.38, 1, 0.48);
    const rain = add(particles({ count: 280, mode: 0, color: '#b9d3e6', size: 0.008, speed: 1.2, top: 0.8, area: 0.9, sway: 0.004, opacity: 0 }));
    const surge = add(particles({ count: 170, mode: 2, color: '#eef5f5', size: 0.018, speed: 0.4, top: 0.015, area: 0.5, sway: 0.006, opacity: 0, origin: MANGROVE.surge }));
    const young = [];
    for (let i = 0; i < 18; i++) { const s = add(sapling('mangrove', 0.034 + (i % 3) * 0.007, i * 2.4)); const [x, z] = MANGROVE.flat; s.position.set(x + ((i % 6) - 2.5) * 0.034, 0, z + (Math.floor(i / 6) - 1) * 0.034); s.position.y = groundAt(s.position.x, s.position.z); young.push({ m: s, at: 0.66 + (i % 6) * 0.03 + Math.floor(i / 6) * 0.02 }); }
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('gull', 0.1, bird('#ffffff', 0.05))), r: 0.3 + i * 0.09, h: 0.32 + i * 0.05, w: 0.45 - i * 0.07, ph: i * 2.2, beat: 2.2, glide: 0.35 });
    tick.push(() => {
      const c = loop(48);
      // the tide breathes in and out among the roots; a cyclone drives rain and waves at the forest; then young trees go in on the bare mud
      const storm = ramp(c, 0.3, 0.38) * (1 - ramp(c, 0.54, 0.62));
      tide.position.y = MANGROVE.low + (MANGROVE.high - MANGROVE.low) * (0.5 - 0.5 * Math.cos(time * 0.5)) + storm * 0.012;
      rain.material.uniforms.uOpacity.value = 0.8 * storm; surge.material.uniforms.uOpacity.value = 0.85 * storm;
      if (shared) shared.uSwayAmp.value = 0.004 + 0.012 * storm;
      const reset = 1 - ramp(c, 0.95, 1.0);
      for (const s of young) s.m.scale.setScalar(Math.max(0.0001, ramp(c, s.at, s.at + 0.1) * reset));
      for (const b of birds) b.m.visible = storm < 0.3;
    });
  } else if (id === 'whales') {
    const smoke = add(particles({ count: 60, mode: 1, color: '#8d8d8a', size: 0.03, speed: 0.08, top: 0.22, area: 0.07, sway: 0.02, opacity: 0, origin: WHALES.chimney }));
    const pod = WHALES.spots.map(([x, z, size, at], i) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); add(g);
      const m = actor('whale', size); g.add(m);
      const blow = add(particles({ count: 40, mode: 1, color: '#ffffff', size: 0.022, speed: 0.9, top: size * 0.55, area: 0.035, sway: 0.006, opacity: 0, origin: [x, WHALES.sea, z] }));
      return { g, m, blow, at, size, ph: i * 2.3, last: -99 };
    });
    for (let i = 0; i < 3; i++) birds.push({ m: add(actor('gull', 0.09, bird('#f4f4f0', 0.045))), r: 0.22 + i * 0.07, h: 0.3 + i * 0.05, w: 0.5 - i * 0.07, ph: i * 2 });
    tick.push(() => {
      const c = loop(54);
      // the station still smokes over an empty bay; the smoke dies away; then, one at a time, the whales come back
      smoke.material.uniforms.uOpacity.value = 0.5 * (1 - ramp(c, 0.1, 0.22)) * ramp(c, 0.0, 0.03);
      pod.forEach((w) => {
        const here = ramp(c, w.at, w.at + 0.05) * (1 - ramp(c, 0.95, 1.0));
        // each whale swims a small circle, arching up through the surface to breathe and sliding back under
        const s = time * 0.42 + w.ph; const rise = Math.sin(s); const a = time * 0.16 + w.ph; const r = w.size * 0.4;
        w.m.position.set(Math.cos(a) * r, WHALES.sea - w.size * 0.2 + rise * w.size * 0.16, Math.sin(a) * r);
        w.m.rotation.set(-Math.cos(s) * 0.22, -a, 0); pose(w.m, { swim: [time * 0.22 + w.ph, 1] });
        w.g.scale.setScalar(Math.max(0.0001, here));
        const up = rise > 0.86 && here > 0.9;
        if (up && time - w.last > 6) { w.last = time; sound('blow', 0.5); }
        w.blow.material.uniforms.uOrigin.value.set(w.g.position.x + w.m.position.x + Math.sin(a) * -w.size * 0.3, WHALES.sea, w.g.position.z + w.m.position.z + Math.cos(a) * w.size * 0.3);
        w.blow.material.uniforms.uOpacity.value = 0.9 * (1 - ramp(time - w.last, 0.2, 1.6)) * here;
      });
    });
  } else if (id === 'kelp') {
    shared = hookMaterials(model, { sway: 0.014 });
    const sea = add(water('#2f8591', 0.2)); sea.scale.set(0.47, 1, 0.24); sea.position.set(0, KELP.sea, 0.24);
    add(particles({ count: 90, mode: 1, color: '#d5f3ff', size: 0.009, speed: 0.12, top: KELP.sea, area: 0.3, sway: 0.01, opacity: 0.6, additive: true, origin: [0, 0, 0.22] }));
    const otters = KELP.otters.map(([x, z], i) => ({ m: add(actor('otter', 0.13 - i * 0.02)), x, z, ph: i * 2.6, last: -99 }));
    const fish = [0, 1, 2, 3, 4].map((i) => ({ m: add(actor('cod', 0.045 + (i % 3) * 0.008)), h: 0.13 + i * 0.03, w: (i % 2 ? -1 : 1) * (0.3 + i * 0.04), ph: i * 1.7 }));
    for (let i = 0; i < 2; i++) birds.push({ m: add(actor('gull', 0.1, bird('#f4f4f0', 0.05))), r: 0.35 + i * 0.1, h: KELP.sea + 0.3 + i * 0.07, w: 0.5 - i * 0.1, ph: i * 2.4 });
    tick.push(() => {
      // the otters float on their backs at the surface, turning slowly; every so often one cracks a shell on its chest
      // rockfish thread between the stalks, keeping to the water in front of the rocks
      for (const f of fish) { const a = time * f.w + f.ph; f.m.position.set(Math.cos(a) * 0.3, f.h + Math.sin(a * 1.3) * 0.02, 0.28 + Math.sin(a) * 0.07); f.m.rotation.set(0, Math.atan2(-Math.sin(a) * 0.3 * Math.sign(f.w), Math.cos(a) * 0.07 * Math.sign(f.w)), 0); pose(f.m, { swim: [time * 1.2 + f.ph, 1] }); }
      otters.forEach((o, i) => {
        o.m.position.set(o.x + Math.sin(time * 0.21 + o.ph) * 0.05, KELP.sea + 0.004 + Math.sin(time * 1.3 + o.ph) * 0.005, o.z + Math.cos(time * 0.17 + o.ph) * 0.05);
        const since = time - o.last; const crack = ramp(since, 0, 0.25) * (1 - ramp(since, 2.0, 2.4)); // cracking a shell on its chest
        pose(o.m, { float: [time / 6 + o.ph, 1 - crack], crack: [since / 0.8, crack] });
        o.m.rotation.set(Math.sin(time * 1.1 + o.ph) * 0.05, time * 0.12 + o.ph, Math.sin(time * 0.9 + o.ph) * 0.07);
        if (i === 0 && time - o.last > 17) { o.last = time; sound('otter', 0.45); }
      });
    });
  } else if (id === 'methane') {
    const [lx, ly, lz] = METHANE.leak;
    const flame = add(particles({ count: 34, mode: 1, color: '#ffa23a', size: 0.02, speed: 1.1, top: 0.06, area: 0.02, sway: 0.006, additive: true, origin: METHANE.flare }));
    add(particles({ count: 90, mode: 2, color: '#e3c690', size: 0.012, speed: 0.1, top: 0.1, area: 0.6, sway: 0.02, opacity: 0.4 }));
    // the leak, drawn the way plume maps colour it: faint purple at the edge, yellow where the gas is thickest
    const outer = add(particles({ count: 150, mode: 1, color: '#9a4dff', size: 0.07, speed: 0.11, top: 0.5, area: 0.32, sway: 0.05, opacity: 0, origin: [lx, ly, lz] }));
    const inner = add(particles({ count: 90, mode: 1, color: '#ffd84a', size: 0.03, speed: 0.13, top: 0.4, area: 0.16, sway: 0.03, opacity: 0, additive: true, origin: [lx, ly, lz] }));
    const craft = add(actor('sat-eo', 0.16));
    const band = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 1.0).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#9fe8ff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    band.position.y = 0.03; add(band);
    const truck = add(actor('truck', 0.06, null, FEET)); void flame;
    const roads = [0, 1].map((leg) => { const [ax, az] = METHANE.road[leg]; const [bx, bz] = METHANE.road[leg + 1]; return pathHeights(groundAt, (k) => [ax + (bx - ax) * k, az + (bz - az) * k], 24); });
    tick.push(() => {
      const c = loop(46);
      // nothing to see at first; a satellite passes over and its sweep shows the plume; a crew drives in and seals it; the next pass finds clean air
      const pass = (a, b) => { const u = (c - a) / (b - a); return u > 0 && u < 1 ? u : -1; };
      const u = Math.max(pass(0.16, 0.34), pass(0.72, 0.9));
      craft.visible = u >= 0; band.material.opacity = u >= 0 ? 0.22 * Math.sin(Math.PI * u) : 0;
      if (u >= 0) { const x = -0.6 + 1.2 * u; craft.position.set(x, 0.7, 0); craft.rotation.set(0, Math.PI / 2, 0); band.position.x = x; }
      const seen = ramp(c, 0.22, 0.3) * (1 - ramp(c, 0.56, 0.68));
      outer.material.uniforms.uOpacity.value = 0.5 * seen; inner.material.uniforms.uOpacity.value = 0.5 * seen;
      const drive = ramp(c, 0.36, 0.52) * (1 - ramp(c, 0.9, 0.99));
      const leg = Math.min(1.999, drive * 2) | 0; const [ax, az] = METHANE.road[leg]; const [bx, bz] = METHANE.road[leg + 1]; const f = Math.min(1, drive * 2 - leg);
      truck.position.set(ax + (bx - ax) * f, roads[leg](f), az + (bz - az) * f);
      truck.rotation.y = Math.atan2(bz - az, ax - bx) + (c > 0.8 ? Math.PI : 0); // cab first, out and home again
       truck.visible = drive > 0.01;
    });
  }

  return {
    seek(t) { time = t; }, // jump the story's clock (used when checking a sequence)
    update(dt, viewH) {
      for (const fn of tick) fn(dt);
      for (const p of parts) if (p.userData?.isWater) p.material.uniforms.uTime.value = time;
      for (const sp of spinners) { if (sp.userData.rotor) sp.userData.rotor.rotation.z = -(time * 1.6 + sp.userData.ph); }
      time += dt;
      for (const p of parts) if (p.isPoints) { p.material.uniforms.uTime.value = time; p.material.uniforms.uView.value = viewH; }
      if (shared) shared.uFxTime.value = time;
      motion(time);
      for (const b of birds) {
        const a = time * b.w + b.ph;
        b.m.position.set(Math.cos(a) * b.r, b.h + Math.sin(a * 0.7) * 0.03, Math.sin(a) * b.r);
        if (b.around) b.m.position.add(b.around.position);  // circling something that is itself moving
        if (b.flutter) b.m.position.y += Math.sin(time * 6 + b.ph) * 0.02;
        if (b.lift) b.m.position.y += b.lift;
        b.m.rotation.set(0, -a, 0);                 // models face +Z: point along the direction of travel
        b.m.rotateZ(-0.3);                          // bank into the turn
        b.m.rotateX(Math.sin(time * 0.9 + b.ph) * 0.06);
        // a few strong beats, then a glide (`glide` is the share of the time spent gliding)
        const beating = 1 - ramp(Math.sin(time * 0.45 + b.ph * 1.7) * 0.5 + 0.5, 1 - (b.glide ?? 0.55) - 0.12, 1 - (b.glide ?? 0.55) + 0.12);
        const beat = Math.max(beating, (b.hurry ?? 1) > 1 ? 1 : 0);
        pose(b.m, { flap: [time * (b.beat ?? 2.2) * (b.hurry ?? 1) + b.ph, beat], glide: [time / 4 + b.ph, 1 - beat] });
        const wings = (b.m.userData.wings ?? b.m.userData.stand?.userData.wings);
        if (wings) { const up = b.flutter ? 0.35 + Math.sin(time * 16 + b.ph) * 0.95 : 0.1 + Math.sin(time * 11 + b.ph) * 0.75 * (0.25 + 0.75 * beating); wings[0].rotation.z = up; wings[1].rotation.z = -up; }
      }
      for (const f of swimmers) {
        const a = time * f.w + f.ph; const dir = Math.sign(f.w);
        f.m.position.set(Math.cos(a) * f.r, f.h + Math.sin(a * 1.3 + f.ph) * 0.05, Math.sin(a) * f.r);
        // heading along the circle, plus a quick tail-wag yaw and a little roll
        f.m.rotation.set(0, -a + (dir < 0 ? Math.PI : 0), Math.sin(time * 1.7 + f.ph) * 0.08); pose(f.m, { swim: [time * 1.25 + f.ph, 1] });
      }
    },
  };
}
