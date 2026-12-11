// Hand tracking for headsets and glasses: smooth see-through blue hands (an outline until the mesh loads),
// plus pinch gestures. One pinch dragged through the air turns the globe; a pinch with each
// hand carries it, and swinging them round turns it. Hands never resize it: that is the menu's job.
// A quick pinch without moving is left alone: that is the system's "select".
import * as THREE from 'three';
import { XRHandMeshModel } from 'three/addons/webxr/XRHandMeshModel.js';

// The smooth hand: the standard WebXR hand mesh, skinned to the tracked joints and drawn the way the
// headset's own system hands are (a soft translucent fill with a lighter edge), in blue.
const SKIN_VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vN, vV;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vN = normalize(transformedNormal); vV = normalize(-mvPosition.xyz);
  }`;
const SKIN_FRAG = /* glsl */ `
  uniform vec3 uFill, uRim; uniform float uGlow;
  varying vec3 vN, vV;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
    vec3 col = mix(uFill, uRim, rim) * (1.0 + uGlow * 0.9);
    gl_FragColor = vec4(col, 0.3 + rim * 0.62 + uGlow * 0.12);
    #include <colorspace_fragment>
  }`;

const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const CHAIN = (f) => (f === 'thumb'
  ? ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip']
  : ['wrist', `${f}-metacarpal`, `${f}-phalanx-proximal`, `${f}-phalanx-intermediate`, `${f}-phalanx-distal`, `${f}-tip`]);
const BONES = [];
for (const f of FINGERS) { const c = CHAIN(f); for (let i = 0; i < c.length - 1; i++) BONES.push([c[i], c[i + 1]]); }
// across the knuckles, so the palm reads as a shape rather than five loose rays
for (let i = 1; i < 4; i++) BONES.push([`${FINGERS[i]}-phalanx-proximal`, `${FINGERS[i + 1]}-phalanx-proximal`]);
BONES.push(['thumb-phalanx-proximal', 'index-finger-phalanx-proximal']);
const TIPS = FINGERS.map((f) => `${f}-tip`).concat('middle-finger-metacarpal'); // the parts of a hand that can touch the globe

const VERT = /* glsl */ `
  varying vec3 vN, vV;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec4 wp = m * vec4(position, 1.0);
    vN = normalize(mat3(m) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uGlow;
  varying vec3 vN, vV;
  void main() {
    // bright at the silhouette, almost clear face-on: a glass outline of the hand
    float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
    float a = 0.025 + rim * 0.7;
    gl_FragColor = vec4(uColor * (0.35 + rim * 0.9 + uGlow), a);
    #include <colorspace_fragment>
  }`;

const PINCH_ON = 0.014, PINCH_OFF = 0.034, DRAG_START = 0.04;

export class Hands {
  /** @param {THREE.WebGLRenderer} renderer  @param {THREE.Scene} scene  @param {object} on  { rotate(dx,dy), scale(f), blocked(i) } */
  constructor(renderer, scene, on) {
    this.on = on; this.hands = [];
    const cap = new THREE.SphereGeometry(1, 12, 8);
    const bone = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0); // unit bone, base at the origin, pointing up
    for (let i = 0; i < 2; i++) {
      const hand = renderer.xr.getHand(i); scene.add(hand);
      const mat = new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color('#59e6ff') }, uGlow: { value: 0 } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const bones = new THREE.InstancedMesh(bone, mat, BONES.length);
      bones.frustumCulled = false; bones.visible = false; bones.renderOrder = 20; scene.add(bones);
      const caps = new THREE.InstancedMesh(cap, mat, FINGERS.length); // a rounded end on each fingertip, nothing on the knuckles
      caps.frustumCulled = false; caps.visible = false; caps.renderOrder = 20; scene.add(caps);
      // the smooth mesh arrives once the hand connects (its handedness is only known then); the outline is the stand-in until it loads
      const skin = new THREE.ShaderMaterial({ uniforms: { uFill: { value: new THREE.Color('#1560ff') }, uRim: { value: new THREE.Color('#9fd8ff') }, uGlow: { value: 0 } }, vertexShader: SKIN_VERT, fragmentShader: SKIN_FRAG, transparent: true, depthWrite: false });
      // A controller lying beside you can also report a "hand": the headset invents a gripping fist around it, which then hangs
      // in the air as a blue lump. Only a hand the cameras are really tracking counts (its profile names say "hand").
      hand.addEventListener('disconnected', () => { this.hands[i].fake = false; });
      hand.addEventListener('connected', (e) => {
        const h = this.hands[i]; if (!e.data?.hand) return;
        const names = e.data.profiles ?? [];
        h.fake = names.length > 0 && !names.some((n) => n.includes('hand'));
        h.still = 0; h.rest = null;
        if (h.model) return;
        const holder = new THREE.Group(); hand.add(holder);
        h.model = new XRHandMeshModel(holder, hand, 'assets/hands/', e.data.handedness === 'left' ? 'left' : 'right', null, (object) => {
          const mesh = object.getObjectByProperty('type', 'SkinnedMesh'); if (!mesh) return;
          mesh.castShadow = mesh.receiveShadow = false; mesh.renderOrder = 20;
          // drawn twice: depth only, then colour, so fingers behind other fingers do not show through the hand
          const n = mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count;
          mesh.geometry.clearGroups(); mesh.geometry.addGroup(0, n, 0); mesh.geometry.addGroup(0, n, 1);
          mesh.material = [new THREE.MeshBasicMaterial({ colorWrite: false }), skin];
          h.mesh = mesh; h.holder = holder;
        });
      });
      this.hands.push({ hand, mat, skin, bones, caps, touchDir: null, tip: new THREE.Vector3(), pinching: false, dragging: false, start: new THREE.Vector3(), last: new THREE.Vector3(), at: new THREE.Vector3(), tracked: false });
    }
    this._twoDist = null; this._twoYaw = null; this._twoMid = null;
    this.fling = { axis: new THREE.Vector3(0, 1, 0), rate: 0 }; // spin left over after a hand sweeps off the globe
    this.pokeAt = 0;
  }
  /** True if hand i's current pinch has turned into a drag (so its "select" should be ignored). */
  dragged(i) { const h = this.hands[i]; return !!h?.wasDrag && (h.pinching || performance.now() - (h.dragEnd ?? 0) < 400); }

  update(camera, dt = 1 / 72) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), s = new THREE.Vector3(), m = new THREE.Matrix4();
    for (const [i, h] of this.hands.entries()) {
      const J = h.hand.joints; const wrist = J?.wrist;
      h.tracked = !h.fake && h.hand.visible !== false && !!wrist && wrist.visible !== false && Object.keys(J).length > 20;
      // a real hand is never perfectly still; one that has not moved a hair for a few seconds is a resting controller or a stale pose
      if (h.tracked) {
        wrist.getWorldPosition(a); const tipJ = J['index-finger-tip']; if (tipJ) a.add(tipJ.getWorldPosition(b));
        if (h.rest && a.distanceToSquared(h.rest) < 2.5e-7) h.still = (h.still ?? 0) + dt; else { h.still = 0; (h.rest ??= new THREE.Vector3()).copy(a); }
        if (h.still > 4) h.tracked = false;
      }
      h.bones.visible = h.caps.visible = h.tracked && !h.mesh; // the outline only until the smooth hand has loaded
      if (h.holder) h.holder.visible = h.tracked;
      if (h.tracked && h.mesh) h.model.updateMesh();
      if (!h.tracked) { h.pinching = h.dragging = h.wasDrag = false; h.touchDir = null; h.touchFrames = h.pokeFrames = 0; continue; }
      BONES.forEach(([ja, jb], k) => {
        const A = J[ja], B = J[jb]; if (!A || !B) return;
        A.getWorldPosition(a); B.getWorldPosition(b);
        const len = a.distanceTo(b); const r = Math.max(0.004, (B.jointRadius ?? 0.008) * 0.95);
        const dir = b.clone().sub(a).normalize();
        // each piece runs a little past its joints, so the outline stays unbroken where a finger bends
        q.setFromUnitVectors(up, dir); s.set(r, len + r * 0.9, r);
        h.bones.setMatrixAt(k, m.compose(a.addScaledVector(dir, -r * 0.45), q, s));
      });
      FINGERS.forEach((f, k) => {
        const T = J[`${f}-tip`]; if (!T) return;
        T.getWorldPosition(a); const r = Math.max(0.0035, (T.jointRadius ?? 0.008) * 0.78);
        h.caps.setMatrixAt(k, m.compose(a, q.identity(), s.set(r, r, r)));
      });
      h.bones.instanceMatrix.needsUpdate = h.caps.instanceMatrix.needsUpdate = true;

      // pinch: thumb tip against index tip
      const t = J['thumb-tip'], ix = J['index-finger-tip'];
      if (!t || !ix) continue;
      ix.getWorldPosition(h.tip);
      t.getWorldPosition(a); ix.getWorldPosition(b);
      const d = a.distanceTo(b); h.at.copy(a).add(b).multiplyScalar(0.5);
      if (!h.pinching && d < PINCH_ON) {
        h.pinching = true; h.dragging = false; h.wasDrag = false; h.start.copy(h.at); h.last.copy(h.at);
        // a pinch that begins while pointing at the menu belongs to the menu
        h.blocked = !!this.on.blocked?.(i);
      } else if (h.pinching && d > PINCH_OFF) { h.pinching = false; h.dragging = false; h.dragEnd = performance.now(); }
      h.mat.uniforms.uGlow.value += ((h.pinching ? 0.9 : 0) - h.mat.uniforms.uGlow.value) * 0.3;
      h.skin.uniforms.uGlow.value = h.mat.uniforms.uGlow.value;
      if (h.pinching && !h.blocked && !h.dragging && h.at.distanceTo(h.start) > DRAG_START) { h.dragging = true; h.wasDrag = true; h.last.copy(h.at); }
    }

    const drag = this.hands.filter((h) => h.tracked && h.pinching && !h.blocked);
    if (drag.length === 2) {
      // both hands pinching: carry it, and swing round to turn
      for (const h of drag) { h.dragging = true; h.wasDrag = true; }
      const v = drag[1].at.clone().sub(drag[0].at); const dist = v.length(); const yaw = Math.atan2(v.x, v.z);
      const mid = drag[0].at.clone().add(drag[1].at).multiplyScalar(0.5);
      if (this._twoDist) {
        const step = mid.clone().sub(this._twoMid); if (step.length() < 0.1) this.on.move?.(step); // carried along with the hands (a tracking glitch never throws it)
        // (no resizing by hand: the globe's size is only changed from the menu)
        let dy = yaw - this._twoYaw; if (dy > Math.PI) dy -= 2 * Math.PI; else if (dy < -Math.PI) dy += 2 * Math.PI;
        if (Math.abs(dy) < 0.3) this.on.rotate?.(dy, 0);
      }
      this._twoDist = dist; this._twoYaw = yaw; this._twoMid = mid;
    } else {
      this._twoDist = null; this._twoYaw = null; this._twoMid = null;
      const h = drag[0];
      if (h?.dragging) {
        const delta = h.at.clone().sub(h.last); if (delta.length() > 0.08) delta.set(0, 0, 0);
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        this.on.rotate?.(delta.dot(right) * 2.4, -delta.y * 2.4);
      }
    }
    for (const h of this.hands) h.last.copy(h.at);
    this._touch(dt, drag.length > 0);
  }

  /** Bare-hand contact with the globe: a hand (or both) run across it spins it, a fingertip on a marker opens it, and the drawn hands stop at its surface. */
  _touch(dt, pinchBusy) {
    const sphere = this.on.sphere?.(); const g = pinchBusy ? null : sphere; // a pinch-drag pauses touch-spin, but never the other hand's fingertip
    const a = new THREE.Vector3(); const touching = [];
    for (const h of this.hands) {
      let dir = null, best = Infinity, joint = null;
      if (g && h.tracked && !h.pinching) {
        for (const name of TIPS) {
          const j = h.hand.joints[name]; if (!j) continue;
          j.getWorldPosition(a); const d = a.distanceTo(g.c) - g.r;
          if (d < best) { best = d; joint = name; if (d < 0.004 && d > -Math.max(0.12, g.r * 0.35)) dir = a.clone().sub(g.c).normalize(); } // has to actually press in, not just brush past
        }
      }
      h.touchFrames = dir ? (h.touchFrames ?? 0) + dt : 0;
      if (h.touchFrames < 0.06) dir = null; // a moment of steady contact before it counts
      if (joint !== h.touchJoint) { h.touchJoint = joint; h.touchDir = null; } // contact moved to another finger: start again rather than jump
      h.newDir = dir; if (dir) touching.push(h);
    }
    // one hand or both: every hand on the globe turns it, like a ball held in the hands. (Moving it is the grab bar's job.)
    let turned = false;
    for (const h of touching) {
      if (!h.touchDir) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(h.touchDir, h.newDir);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
      if (ang > 1e-5 && ang < 0.6) {
        q.slerp(new THREE.Quaternion(), 1 - 0.7 / touching.length); // a little heavier than the hand, so it feels like a weighty object; two hands share the work
        this.on.spin?.(q); turned = true;
        this.fling.axis.set(q.x, q.y, q.z).normalize(); if (q.w < 0) this.fling.axis.negate();
        this.fling.rate = Math.min(1.4, this.fling.rate * 0.7 + (ang / dt) * 0.15 / touching.length);
      }
    }
    if (!touching.length && this.fling.rate > 0.02) {
      // let go: it keeps turning and eases to rest
      this.on.spin?.(new THREE.Quaternion().setFromAxisAngle(this.fling.axis, this.fling.rate * dt));
      this.fling.rate *= Math.exp(-dt * 3);
    } else if (touching.length && !turned) this.fling.rate *= Math.exp(-dt * 12); // a still hand holds it
    for (const x of this.hands) x.touchDir = x.newDir;
    // the globe is solid to the drawn hands: where a real hand reaches inside, its blue hand stays on the surface
    for (const h of this.hands) {
      if (!h.holder) continue;
      let deep = 0; const out = new THREE.Vector3();
      if (sphere && h.tracked) for (const name in h.hand.joints) {
        h.hand.joints[name].getWorldPosition(a); const d = sphere.r - a.distanceTo(sphere.c);
        if (d > deep) { deep = d; out.copy(a).sub(sphere.c).normalize(); }
      }
      h.push = (h.push ?? new THREE.Vector3()).lerp(out.multiplyScalar(deep), Math.min(1, dt * 30));
      h.holder.position.copy(h.push);
    }
    // a fingertip pressed onto a story marker
    this.pokeAt -= dt;
    if (sphere && this.pokeAt <= 0) for (const h of this.hands) {
      // held on the marker for a beat, so brushing past one does not open it
      h.pokeFrames = h.tracked && !h.pinching && this.on.poke?.(h.tip, false) ? (h.pokeFrames ?? 0) + dt : 0;
      if (h.pokeFrames) this.fling.rate = 0; // a finger on a marker stops the globe coasting out from under it
      if (h.pokeFrames >= 0.2 && this.on.poke?.(h.tip, true)) { h.pokeFrames = 0; this.pokeAt = 1.5; break; }
    }
  }
}
