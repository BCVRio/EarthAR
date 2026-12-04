// Hand tracking for headsets and glasses: a see-through, outlined rendering of each hand,
// plus pinch gestures. One pinch dragged through the air turns the globe; a pinch with each
// hand, pulled apart or together, resizes it, and swinging them round turns it.
// A quick pinch without moving is left alone: that is the system's "select".
import * as THREE from 'three';

const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const CHAIN = (f) => (f === 'thumb'
  ? ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip']
  : ['wrist', `${f}-metacarpal`, `${f}-phalanx-proximal`, `${f}-phalanx-intermediate`, `${f}-phalanx-distal`, `${f}-tip`]);
const BONES = [];
for (const f of FINGERS) { const c = CHAIN(f); for (let i = 0; i < c.length - 1; i++) BONES.push([c[i], c[i + 1]]); }
// across the knuckles, so the palm reads as a shape rather than five loose rays
for (let i = 1; i < 4; i++) BONES.push([`${FINGERS[i]}-phalanx-proximal`, `${FINGERS[i + 1]}-phalanx-proximal`]);
BONES.push(['thumb-phalanx-proximal', 'index-finger-phalanx-proximal']);
const JOINTS = [...new Set(BONES.flat())];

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

const PINCH_ON = 0.018, PINCH_OFF = 0.034, DRAG_START = 0.022;

export class Hands {
  /** @param {THREE.WebGLRenderer} renderer  @param {THREE.Scene} scene  @param {object} on  { rotate(dx,dy), scale(f), blocked(i) } */
  constructor(renderer, scene, on) {
    this.on = on; this.hands = [];
    const bone = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0); // unit bone, base at the origin, pointing up
    const ball = new THREE.SphereGeometry(1, 12, 8);
    for (let i = 0; i < 2; i++) {
      const hand = renderer.xr.getHand(i); scene.add(hand);
      const mat = new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color('#59e6ff') }, uGlow: { value: 0 } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const bones = new THREE.InstancedMesh(bone, mat, BONES.length); const balls = new THREE.InstancedMesh(ball, mat, JOINTS.length);
      for (const m of [bones, balls]) { m.frustumCulled = false; m.visible = false; m.renderOrder = 20; scene.add(m); }
      this.hands.push({ hand, mat, bones, balls, pinching: false, dragging: false, start: new THREE.Vector3(), last: new THREE.Vector3(), at: new THREE.Vector3(), tracked: false });
    }
    this._twoDist = null; this._twoYaw = null;
  }
  /** True if hand i's current pinch has turned into a drag (so its "select" should be ignored). */
  dragged(i) { return !!this.hands[i]?.wasDrag; }

  update(camera) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), s = new THREE.Vector3(), m = new THREE.Matrix4();
    for (const [i, h] of this.hands.entries()) {
      const J = h.hand.joints; const wrist = J?.wrist;
      h.tracked = !!wrist && wrist.visible !== false && Object.keys(J).length > 20;
      h.bones.visible = h.balls.visible = h.tracked;
      if (!h.tracked) { if (h.pinching) { h.pinching = h.dragging = false; } continue; }
      BONES.forEach(([ja, jb], k) => {
        const A = J[ja], B = J[jb]; if (!A || !B) return;
        A.getWorldPosition(a); B.getWorldPosition(b);
        const len = a.distanceTo(b); const r = Math.max(0.004, (B.jointRadius ?? 0.008) * 0.95);
        q.setFromUnitVectors(up, b.clone().sub(a).normalize()); s.set(r, len, r);
        h.bones.setMatrixAt(k, m.compose(a, q, s));
      });
      JOINTS.forEach((name, k) => {
        const A = J[name]; if (!A) return;
        A.getWorldPosition(a); const r = Math.max(0.004, (A.jointRadius ?? 0.008) * 0.98);
        h.balls.setMatrixAt(k, m.compose(a, q.identity(), s.set(r, r, r)));
      });
      h.bones.instanceMatrix.needsUpdate = h.balls.instanceMatrix.needsUpdate = true;

      // pinch: thumb tip against index tip
      const t = J['thumb-tip'], ix = J['index-finger-tip'];
      if (!t || !ix) continue;
      t.getWorldPosition(a); ix.getWorldPosition(b);
      const d = a.distanceTo(b); h.at.copy(a).add(b).multiplyScalar(0.5);
      if (!h.pinching && d < PINCH_ON) {
        h.pinching = true; h.dragging = false; h.wasDrag = false; h.start.copy(h.at); h.last.copy(h.at);
        // a pinch that begins while pointing at the menu belongs to the menu
        h.blocked = !!this.on.blocked?.(i);
      } else if (h.pinching && d > PINCH_OFF) { h.pinching = false; h.dragging = false; }
      h.mat.uniforms.uGlow.value += ((h.pinching ? 0.9 : 0) - h.mat.uniforms.uGlow.value) * 0.3;
      if (h.pinching && !h.blocked && !h.dragging && h.at.distanceTo(h.start) > DRAG_START) { h.dragging = true; h.wasDrag = true; h.last.copy(h.at); }
    }

    const drag = this.hands.filter((h) => h.tracked && h.pinching && !h.blocked);
    if (drag.length === 2) {
      // both hands: pull apart / together to resize, swing round to turn
      for (const h of drag) { h.dragging = true; h.wasDrag = true; }
      const v = drag[1].at.clone().sub(drag[0].at); const dist = v.length(); const yaw = Math.atan2(v.x, v.z);
      if (this._twoDist) {
        this.on.scale?.(THREE.MathUtils.clamp(dist / this._twoDist, 0.9, 1.1));
        let dy = yaw - this._twoYaw; if (dy > Math.PI) dy -= 2 * Math.PI; else if (dy < -Math.PI) dy += 2 * Math.PI;
        if (Math.abs(dy) < 0.3) this.on.rotate?.(dy, 0);
      }
      this._twoDist = dist; this._twoYaw = yaw;
    } else {
      this._twoDist = null; this._twoYaw = null;
      const h = drag[0];
      if (h?.dragging) {
        const delta = h.at.clone().sub(h.last);
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        this.on.rotate?.(delta.dot(right) * 4.5, -delta.y * 4.5);
      }
    }
    for (const h of this.hands) h.last.copy(h.at);
  }
}
