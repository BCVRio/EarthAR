// Rendering stage with three presentation modes behind one interface:
//   'webxr'  – true world-tracked AR/MR (Android Chrome, Quest, other WebXR devices)
//   'slam'   – world-tracked AR where there is no WebXR (iPhone / iPad Safari), via the 8th Wall engine
//   'camera' – camera passthrough + device orientation (iOS Safari and anything without WebXR AR)
//   'viewer' – plain 3D with a floor grid and a human-scale reference
// Nothing in here depends on a vendor SDK.
import * as THREE from 'three';
import { Hands } from './hands.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { preloadSlam, startSlam } from './slam.js';
import { PROFILE } from '../profile.js';

export async function detectModes() {
  let webxr = false;
  try { webxr = !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar'))); } catch { /* not available */ }
  const camera = !!navigator.mediaDevices?.getUserMedia && matchMedia('(pointer: coarse)').matches;
  const forceSlam = new URLSearchParams(location.search).has('slam'); // desktop testing
  const slam = (!webxr && camera) || forceSlam;
  if (slam) preloadSlam().catch(() => { /* falls back to the camera mode at start */ });
  return { webxr, slam, camera, forceSlam, best: webxr ? 'webxr' : slam ? 'slam' : camera ? 'camera' : 'viewer' };
}

export class Stage {
  constructor(canvas, video, overlayRoot, feedCanvas) {
    this.canvas = canvas; this.video = video; this.overlayRoot = overlayRoot; this.feedCanvas = feedCanvas;
    this.mode = 'viewer';
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: PROFILE.antialias, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, PROFILE.pixelRatio));
    this.renderer.xr.setFramebufferScaleFactor(PROFILE.xrScale);
    if (PROFILE.lite) this.renderer.xr.setFoveation(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.xr.enabled = true;
    this.scene = new THREE.Scene();
    // soft studio reflections so PBR diorama materials (ice, water, metal) read properly
    if (PROFILE.environment) {
      this.scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.45;
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 0.95;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.02, 2000);
    this.camera.position.set(0, 1.5, 0);
    this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xdff6ff, 0x24384a, PROFILE.environment ? 1.5 : 2.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 6, 4); this.scene.add(key);

    // placement reticle (WebXR hit-test)
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.125, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x59e6ff, transparent: true, opacity: 0.95 }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.012, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.reticle = new THREE.Group(); this.reticle.add(ring, dot); this.reticle.visible = false; this.reticle.matrixAutoUpdate = false;
    this.scene.add(this.reticle);
    this.hasHit = false;

    // viewer-mode set dressing: floor grid + 1.7 m human reference
    this.viewerSet = new THREE.Group();
    const grid = new THREE.GridHelper(400, 400, 0x1d6f8a, 0x103446);
    grid.material.transparent = true; grid.material.opacity = 0.55;
    this.viewerSet.add(grid);
    this.human = makeHuman();
    this.viewerSet.add(this.human);
    this.viewerSet.visible = false;
    this.scene.add(this.viewerSet);

    this.raycaster = new THREE.Raycaster();
    this.placement = null;
    this.frameCbs = [];
    this.clock = new THREE.Clock();
    this.gyro = { enabled: false, alpha: 0, beta: 90, gamma: 0, orient: 0, has: false };
    this.viewOrbit = { yaw: 0, pitch: 0.12 };
    this.zoom = 0; // 0 = whole globe in view, 1 = skimming the surface (viewer and camera modes)
    this.controllers = [];
    this.handlers = {};
    addEventListener('resize', () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop((t, frame) => this._frame(frame));
  }

  on(name, fn) { this.handlers[name] = fn; }
  onFrame(fn) { this.frameCbs.push(fn); }

  resize() {
    if (this.renderer.xr.isPresenting) return;
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    if (this.mode === 'slam') return; // the tracking engine supplies the projection from the real lens
    this.camera.aspect = w / h;
    this.camera.fov = this.mode === 'camera' ? (h > w ? 62 : 42) : (h > w ? 58 : 42);
    this.camera.updateProjectionMatrix();
  }

  /** The camera that is actually rendering (the XR view camera when presenting). */
  get viewCamera() {
    if (this.renderer.xr.isPresenting) {
      const c = this.renderer.xr.getCamera();
      return c.cameras?.[0] ?? c;
    }
    return this.camera;
  }

  rayFromScreen(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.viewCamera);
    return this.raycaster;
  }

  // ------------------------------------------------------------ modes
  async start(mode) {
    this.mode = mode;
    document.body.dataset.mode = mode;
    if (mode === 'webxr') await this._startXR();
    else if (mode === 'slam') await this._startSlam();
    else if (mode === 'camera') await this._startCamera();
    this.viewerSet.visible = mode === 'viewer';
    this.resize();
  }

  async _startSlam() {
    this.camera.position.set(0, 1.5, 0); this.camera.quaternion.identity();
    this.feedCanvas.hidden = false;
    this.renderer.setAnimationLoop(null); // the engine's frame callback drives rendering from here on
    // Tracking quality depends on frame rate, so give the tracker headroom on phones.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setSize(innerWidth, innerHeight, false);
    // Two experimental variants, switchable by URL while tracking is being tuned:
    //   ?sync=1            draw the camera image and the 3D scene into one canvas, so they
    //                      can never be shown a frame apart (which reads as swimming)
    //   ?scale=absolute    let the tracker solve true metric scale (needs a few seconds of movement)
    const q = new URLSearchParams(location.search);
    this.slamShared = q.get('sync') === '1';
    if (this.slamShared) { this.feedCanvas.hidden = true; this.renderer.autoClear = false; }
    try {
      this.slam = await startSlam({ feedCanvas: this.slamShared ? this.canvas : this.feedCanvas, ownsCanvas: !this.slamShared, camera: this.camera, onFrame: () => this._frame(null), allowDesktop: q.has('slam'), absoluteScale: q.get('scale') === 'absolute' });
    } catch (e) {
      this.feedCanvas.hidden = true; this.renderer.autoClear = true; this.slamShared = false;
      this.renderer.setAnimationLoop((t, frame) => this._frame(frame));
      throw e;
    }
  }

  async _startXR() {
    const session = await navigator.xr.requestSession('immersive-ar', {
      // Surface detection is optional: headsets without a depth sensor (Quest 2) may not
      // offer it, and placement falls back to a point on the floor ahead of the viewer.
      optionalFeatures: ['hit-test', 'dom-overlay', 'local-floor', 'anchors', 'hand-tracking'],
      domOverlay: { root: this.overlayRoot },
    });
    this.renderer.xr.setReferenceSpaceType('local');
    this._setupControllers(); // before the session starts, so hands or controllers that connect straight away are not missed
    await this.renderer.xr.setSession(session);
    this.session = session;
    // Phones give us a DOM overlay (the 2D HUD keeps working). Headsets and
    // glasses do not: there the in-world panel and controller / hand rays take over.
    this.hasDomOverlay = !!session.domOverlayState;
    document.body.dataset.overlay = this.hasDomOverlay ? 'dom' : 'spatial';
    const viewer = await session.requestReferenceSpace('viewer');
    try { this.hitSource = await session.requestHitTestSource({ space: viewer }); } catch { this.hitSource = null; }
    session.addEventListener('end', () => { this.hitSource = null; this.session = null; this.handlers.sessionend?.(); });
  }

  _setupControllers() {
    if (this._ctlReady) return; this._ctlReady = true; // once: a second AR session reuses the same controllers, hands and grab bar
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
    for (let i = 0; i < 2; i++) {
      const c = this.renderer.xr.getController(i);
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x59e6ff, transparent: true, opacity: 0.7 }));
      line.scale.z = 3; line.visible = false; c.add(line);
      c.userData = { line, squeezing: false, last: new THREE.Vector3() };
      c.addEventListener('connected', (e) => { c.userData.source = e.data; line.visible = e.data.targetRayMode === 'tracked-pointer'; });
      c.addEventListener('disconnected', () => { line.visible = false; c.userData.source = null; c.userData.squeezing = false; });
      c.addEventListener('select', () => {
        if (this.hasDomOverlay && c.userData.source?.targetRayMode === 'screen') return; // phone taps arrive as pointer events
        if (c.userData.source?.hand && this.hands?.dragged(i)) return; // that pinch was a drag, not a tap
        if (this._barGrab || performance.now() - (this._barUsed ?? 0) < 300) return; // that was the grab bar
        const m = new THREE.Matrix4().extractRotation(c.matrixWorld);
        this.raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld);
        this.raycaster.ray.direction.set(0, 0, -1).applyMatrix4(m);
        this.handlers.xrselect?.(this.raycaster);
      });
      c.addEventListener('squeezestart', () => { c.userData.squeezing = true; c.userData.last.setFromMatrixPosition(c.matrixWorld); this._grabDist = null; });
      c.addEventListener('squeezeend', () => { c.userData.squeezing = false; this._grabDist = null; });
      this.scene.add(c);
      this.controllers.push(c);
    }
    // bare hands (no controllers): outlined hands, pinch-drag to turn, two-hand pinch to resize
    this.hands = new Hands(this.renderer, this.scene, {
      rotate: (dx, dy) => this.handlers.grabrotate?.(dx, dy),
      scale: (f) => this.handlers.grabscale?.(f),
      move: (d) => this.handlers.grabmove?.(d),
      sphere: () => this.handlers.touchsphere?.(),
      spin: (q) => this.handlers.touchspin?.(q),
      poke: (p, commit) => this.handlers.poke?.(p, commit),
      blocked: (i) => this._barHit(i) || !!this.uiHit?.(this.rayOf(i)),
    });
    // a grab bar under the globe: take hold of it (pinch or trigger) and carry the globe somewhere else
    this.bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.2, 6, 12).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.85, depthTest: false }));
    this.bar.renderOrder = 12; this.bar.visible = false; this.scene.add(this.bar);
    this.barPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.08), new THREE.MeshBasicMaterial({ visible: false })); this.bar.add(this.barPad); // generous target
    for (const [i, c] of this.controllers.entries()) {
      c.addEventListener('selectstart', () => { if (this._barHit(i)) { this._barGrab = { i, dist: this.rayOf(i).ray.origin.distanceTo(this.bar.position) }; this.bar.material.color.set(0x59e6ff); this.handlers.sfx?.('grab'); } });
      c.addEventListener('selectend', () => { if (this._barGrab?.i === i) { this._barGrab = null; this._barUsed = performance.now(); this.bar.material.color.set(0xdff6ff); this.handlers.sfx?.('drop'); } });
    }
  }
  _barHit(i) { if (!this.bar?.visible) return false; this.bar.updateMatrixWorld(true); return this.rayOf(i).intersectObject(this.bar, true).length > 0; }
  /** Keep the grab bar under the front of the globe, and carry the globe while the bar is held. */
  _updateBar() {
    const g = this._anchored; const show = !!g && g.anchor.visible && this.headset && !this.freeze;
    this.bar.visible = show; if (!show) { this._barGrab = null; return; }
    const cam = this.viewCamera.getWorldPosition(new THREE.Vector3());
    const c = g.anchor.position, r = g.radius;
    const toUser = cam.clone().sub(c); toUser.y = 0; if (toUser.lengthSq() < 1e-6) toUser.set(0, 0, 1); toUser.normalize();
    const floor = this.placement?.p?.y ?? cam.y - 1.4;
    const want = c.clone().addScaledVector(toUser, r * 0.62); want.y = Math.max(floor + 0.05, c.y - r * 0.86 - 0.07);
    if (this._barGrab) {
      const ray = this.rayOf(this._barGrab.i).ray;
      const target = ray.origin.clone().addScaledVector(ray.direction, this._barGrab.dist);
      this.nudge(g, target.sub(this.bar.position));
      c.copy(g.anchor.position); want.copy(c).addScaledVector(toUser, r * 0.62); want.y = Math.max(floor + 0.05, c.y - r * 0.86 - 0.07);
    }
    this.bar.position.copy(want); this.bar.lookAt(cam.x, want.y, cam.z);
  }
  /** Shift the placed globe by a world-space amount (carried by hand). */
  nudge(globe, delta) {
    if (!this.placement) return;
    (this.placement.offset ??= new THREE.Vector3()).add(delta);
    const floor = this.placement.p.y;
    this.place(globe, { fresh: false });
    // never through the floor
    const low = floor + globe.radius + 0.03 - globe.anchor.position.y;
    if (low > 0) { this.placement.offset.y += low; globe.anchor.position.y += low; }
  }
  /** Slide the whole picture sideways by `shiftView` (a fraction of the screen width), without changing its perspective. */
  _slide(dt) {
    if (this.mode !== 'viewer') { this._shift = 0; if (this.camera.view?.enabled) this.camera.clearViewOffset(); return; } // never in AR: the picture has to line up with the room
    const to = this.shiftView ?? 0; const was = this._shift ?? to;
    this._shift = Math.abs(to - was) < 0.0005 ? to : was + (to - was) * Math.min(1, dt * 3);
    const w = innerWidth, h = innerHeight; const v = this.camera.view;
    if (this._shift) { if (!v?.enabled || v.offsetX !== -this._shift * w || v.fullWidth !== w || v.fullHeight !== h) this.camera.setViewOffset(w, h, -this._shift * w, 0, w, h); }
    else if (v?.enabled) this.camera.clearViewOffset();
  }
  /** True on headsets and glasses: no touch screen, so the in-world menu and hands are the interface. */
  get headset() { return this.mode === 'webxr' && !this.hasDomOverlay; }
  /** The pointing ray of controller / hand i, as a raycaster. */
  rayOf(i) {
    const c = this.controllers[i];
    this.raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld);
    this.raycaster.ray.direction.set(0, 0, -1).applyMatrix4(new THREE.Matrix4().extractRotation(c.matrixWorld));
    return this.raycaster;
  }

  _updateGrab() {
    const held = this.controllers.filter((c) => c.userData.squeezing);
    if (!held.length) return;
    const p = held.map((c) => new THREE.Vector3().setFromMatrixPosition(c.matrixWorld));
    if (held.length === 2) {
      const d = p[0].distanceTo(p[1]);
      if (this._grabDist) this.handlers.grabscale?.(d / this._grabDist);
      this._grabDist = d;
    } else {
      const c = held[0]; const delta = p[0].clone().sub(c.userData.last);
      const cam = this.viewCamera;
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      this.handlers.grabrotate?.(delta.dot(right) * 3.2, -delta.y * 3.2);
    }
    held.forEach((c, i) => c.userData.last.copy(p[i]));
  }

  async _startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      this.video.srcObject = stream;
      await this.video.play();
      this.video.hidden = false;
    } catch (e) {
      console.warn('camera unavailable, continuing in 3D', e);
      this.mode = 'viewer'; document.body.dataset.mode = 'viewer';
      return;
    }
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') throw new Error('motion permission denied');
      }
      addEventListener('deviceorientation', (e) => {
        if (e.alpha === null) return;
        Object.assign(this.gyro, { alpha: e.alpha, beta: e.beta, gamma: e.gamma, has: true });
      });
      this.gyro.enabled = true;
    } catch (e) { console.warn('device orientation unavailable', e); }
  }

  async end() { if (this.session) await this.session.end(); }

  // ------------------------------------------------------------ placement
  /** Where a globe of radius r should sit right now. Returns false if no surface found yet (WebXR). */
  place(globe, { fresh = true } = {}) {
    const r = globe.radius;
    if (this.tracked) {
      if (fresh || !this.placement) {
        const cam = this.viewCamera.getWorldPosition(new THREE.Vector3());
        let p;
        if (this.hasHit) p = new THREE.Vector3().setFromMatrixPosition(this.reticle.matrix);
        else {
          // no surface detected (common on headsets in open rooms): fall back to 1.2 m ahead on the floor plane
          const f = this.viewCamera.getWorldDirection(new THREE.Vector3()); f.y = 0; f.normalize();
          p = cam.clone().addScaledVector(f, 1.2); p.y = cam.y - 1.2;
        }
        const f = p.clone().sub(cam); f.y = 0; if (f.lengthSq() < 1e-6) f.set(0, 0, -1); f.normalize();
        this.placement = { p, f, eye: this.mode === 'slam' && this._floating ? cam.y : null, dist: Math.hypot(p.x - cam.x, p.z - cam.z), drop: cam.y - p.y, cam0: cam.clone(), offset: new THREE.Vector3() };
        this._lockTo(globe);
      }
      const { p, f, eye, cam0, offset } = this.placement;
      if (this.headset && cam0) {
        // headsets: the globe floats in front of where you stood, its top about level with your eyes, clear of the floor
        // (an easy arm's reach away, and you look slightly down onto it)
        globe.anchor.position.copy(cam0).addScaledVector(f, 0.5 + r);
        globe.anchor.position.y = Math.max(p.y + r + 0.05, cam0.y - 0.12 - r);
      } else {
        globe.anchor.position.copy(p).addScaledVector(f, Math.max(0, r - 0.3)).add(new THREE.Vector3(0, r + 0.14, 0));
        if (eye != null) globe.anchor.position.y = Math.max(globe.anchor.position.y, eye - 0.35); // floating placement: centre a little below eye level
      }
      if (offset) globe.anchor.position.add(offset);
    } else if (this.mode === 'camera') {
      if (fresh || !this.placement) {
        const f = this.camera.getWorldDirection(new THREE.Vector3()); f.y = 0; if (f.lengthSq() < 1e-6) f.set(0, 0, -1); f.normalize();
        this.placement = { f };
      }
      const d = r + (Math.max(1.0, r * 2.7) - r) * this.zoomFactor;
      globe.anchor.position.copy(this.camera.position).addScaledVector(this.placement.f, d);
      globe.anchor.position.y = this.camera.position.y + (-0.12 + Math.max(0, r - 0.6) * 0.5) * this.zoomFactor;
    } else {
      globe.anchor.position.set(0, Math.max(1.25, r + 0.3), 0);
      this.human.position.set(-(r * 1.1 + 0.5), 0, -r * 0.3);
      this.human.visible = r >= 0.6; // only a useful reference once the globe is person-sized or bigger
      this._viewerTarget = { c: globe.anchor.position.clone(), d: r + (Math.max(1.5, r * 3.8) - r) * this.zoomFactor, r };
    }
    return true;
  }

  /**
   * Re-pin. Phone tracking slowly slides the room's map, and the globe slides with it.
   * This puts the globe straight back in front of the viewer, at the distance and height
   * it was first placed at, facing them the same way, without leaving what they were doing.
   * Returns the turn (radians about the vertical) between the old placement and the new one.
   */
  repin(globe) {
    if (!this.tracked || !this.placement) return null;
    const cam = this.viewCamera.getWorldPosition(new THREE.Vector3());
    const f = this.viewCamera.getWorldDirection(new THREE.Vector3()); f.y = 0;
    if (f.lengthSq() < 1e-4) return null; // looking straight up or down: no usable heading
    f.normalize();
    const old = this.placement;
    const turn = Math.atan2(f.x, f.z) - Math.atan2(old.f.x, old.f.z);
    const dist = Math.max(0.5, old.dist ?? 1.2);
    const p = cam.clone().addScaledVector(f, dist); p.y = cam.y - (old.drop ?? 1.2);
    this.placement = { ...old, p, f, eye: old.eye != null ? cam.y : null, cam0: cam.clone(), offset: new THREE.Vector3() };
    this.anchor?.delete?.(); this.anchor = null; // the old spatial anchor would pull the globe back to where it drifted
    this.place(globe, { fresh: false });
    return turn;
  }

  /**
   * World lock. The globe lives in the session's tracked reference space, so it
   * already stays put as the user walks. Where the device supports WebXR anchors
   * we also pin the placement point to a spatial anchor: the system then keeps
   * correcting that point as its map of the room improves, which stops slow drift
   * on long sessions and large globes.
   */
  _lockTo(globe) {
    this._anchored = globe;
    this.anchor?.delete?.();
    this.anchor = null;
    const hit = this.lastHit;
    if (!hit?.createAnchor) return;
    hit.createAnchor().then((a) => { this.anchor = a; }).catch(() => { /* anchors unsupported: reference-space lock only */ });
  }
  _followAnchor(frame, ref) {
    if (!this.anchor || !this.placement || !this._anchored?.anchor.visible) return;
    const pose = frame.getPose(this.anchor.anchorSpace, ref);
    if (!pose) return;
    const t = pose.transform.position;
    if (Math.abs(t.x - this.placement.p.x) + Math.abs(t.y - this.placement.p.y) + Math.abs(t.z - this.placement.p.z) < 0.002) return;
    this.placement.p.set(t.x, t.y, t.z);
    this.place(this._anchored, { fresh: false });
  }
  /** True when the device tracks its own position, so content can stay fixed in the room. */
  get tracked() { return this.mode === 'webxr' || this.mode === 'slam'; }
  get worldLocked() { return this.tracked; }
  /** False while the phone tracker is still building its first map of the room. */
  get trackingReady() { return this.mode !== 'slam' || this.slam?.tracking === 'NORMAL'; }

  /** Fraction of the default viewing altitude that remains at the current zoom. */
  get zoomFactor() { return Math.pow(0.035, this.zoom); }
  /** In the non-tracked modes pinch / wheel moves the viewer in; in tracked AR you walk in instead. */
  get canZoom() { return !this.tracked; }
  setZoom(z, globe) {
    this.zoom = THREE.MathUtils.clamp(z, 0, 1);
    if (globe && (globe.anchor.visible || this.mode === 'viewer')) this.place(globe, { fresh: false });
  }

  orbitViewer(dx, dy) {
    this.viewOrbit.yaw -= dx; this.viewOrbit.pitch = THREE.MathUtils.clamp(this.viewOrbit.pitch + dy, -0.35, 1.2);
  }

  // ------------------------------------------------------------ frame
  _frame(frame) {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    if (frame && this.session) {
      const hits = this.hitSource ? frame.getHitTestResults(this.hitSource) : [];
      const ref = this.renderer.xr.getReferenceSpace();
      const pose = hits.length ? hits[0].getPose(ref) : null;
      this.hasHit = !!pose;
      this.lastHit = pose ? hits[0] : null;
      this._followAnchor(frame, ref);
      if (pose) this.reticle.matrix.fromArray(pose.transform.matrix);
      this.reticle.visible = !!pose && this.showReticle;
      this._updateGrab();
      this.hands?.update(this.viewCamera, dt);
      this._updateBar();
    } else if (this.mode === 'slam' && this.slam) {
      // Placement point: a real surface if the engine has one under the screen centre,
      // otherwise where the view ray meets the floor plane (y = 0 at session start).
      const p = this.slam.hitTest(0.5, 0.5);
      const pos = new THREE.Vector3();
      if (p) pos.set(p.x, p.y, p.z);
      else {
        const o = this.camera.position; const d = this.camera.getWorldDirection(new THREE.Vector3());
        const t = d.y < -0.08 ? Math.min(-o.y / d.y, 6) : 1.6;
        pos.copy(o).addScaledVector(d, t); pos.y = d.y < -0.08 ? Math.max(0, pos.y) : 0;
        this._floating = d.y >= -0.08;
      }
      if (p) this._floating = false;
      this.hasHit = true;
      this.reticle.matrix.makeTranslation(pos.x, pos.y, pos.z);
      this.reticle.visible = !!this.showReticle;
    } else {
      this.reticle.visible = false;
    }
    if (this.mode === 'camera' && this.gyro.enabled && this.gyro.has) {
      const o = (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180;
      setDeviceQuaternion(this.camera.quaternion, this.gyro.alpha * Math.PI / 180, this.gyro.beta * Math.PI / 180, this.gyro.gamma * Math.PI / 180, o);
    }
    if (this.mode === 'viewer' && this._viewerTarget && !this.freeze) {
      const { c, d, r } = this._viewerTarget; const { yaw, pitch } = this.viewOrbit;
      const near = Math.max(0.0015, Math.min(0.02, (d - r) * 0.25));
      if (Math.abs(this.camera.near - near) > 1e-4) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
      const want = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(d).add(c);
      want.y = Math.max(0.25, want.y);
      // when a bottom sheet is open on a narrow screen, frame the globe in the space above it
      this._lift = (this._lift ?? 0) + ((this.liftView && this.zoom < 0.25 ? 1 : 0) - (this._lift ?? 0)) * Math.min(1, dt * 4);
      const look = c.clone(); look.y -= d * 0.27 * this._lift;
      want.sub(c).multiplyScalar(1 + 0.3 * this._lift).add(c); want.y -= d * 0.27 * this._lift;
      this.camera.position.lerp(want, Math.min(1, dt * 5));
      this.camera.lookAt(look);
    }
    this._slide(dt);
    for (const fn of this.frameCbs) fn(dt, frame);
    if (this.slamShared) { this.renderer.resetState(); this.renderer.clearDepth(); } // the tracker has just drawn the camera image into this canvas
    this.renderer.render(this.scene, this.camera);
  }
}

const _zee = new THREE.Vector3(0, 0, 1), _euler = new THREE.Euler(), _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
function setDeviceQuaternion(q, alpha, beta, gamma, orient) {
  _euler.set(beta, alpha, -gamma, 'YXZ');
  q.setFromEuler(_euler).multiply(_q1).multiply(_q0.setFromAxisAngle(_zee, -orient));
}

function makeHuman() {
  // flat 1.7 m pictogram: a quiet size reference for the 3D viewer
  const c = document.createElement('canvas'); c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(120,225,255,0.9)';
  g.beginPath(); g.arc(64, 44, 34, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.roundRect(22, 92, 84, 210, 36); g.fill();
  g.beginPath(); g.roundRect(30, 270, 30, 236, 14); g.fill();
  g.beginPath(); g.roundRect(68, 270, 30, 236, 14); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, opacity: 0.22, depthWrite: false }));
  s.scale.set(0.425, 1.7, 1); s.center.set(0.5, 0);
  return s;
}
