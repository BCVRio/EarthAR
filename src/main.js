import './style.css';
import * as THREE from 'three';
import { loadEarthModel } from './scene/earthModel.js';
import { Globe, dirFromLatLon } from './scene/globe.js';
import { Stage, detectModes } from './ar/stage.js';
import { Showcase } from './scene/showcase.js';
import { Planets } from './scene/space.js';
import { labelSprite } from './scene/globe.js';
import { fxEvents } from './scene/fx.js';
import { PROFILE as QUALITY } from './profile.js';
import { Hud, clampDiameter } from './ui/hud.js';
import { SpatialPanel } from './ui/spatialPanel.js';
import { bindPointer } from './input.js';
import { AudioManager } from './audio.js';
import { STORIES, UI_SFX } from './content/stories.js';
import { LAYERS, layerById, layerUrl, layerDate, regionUrl, detailBox, BASE_DETAIL } from './data/layers.js';
import * as live from './data/live.js';
import { PROFILE } from './profile.js';
import * as sats from './data/satellites.js';
import { Place, E_MAX, E_MIN } from './scene/place.js';

const stage = new Stage(document.querySelector('#gl'), document.querySelector('#cam'), document.querySelector('#hud'), document.querySelector('#feed'));
const audio = new AudioManager();
const app = { state: 'boot', layer: 'sun', story: null, page: 0, events: [], view: null, metricsToken: 0, layerToken: 0 };
let globe, modes, spatial, surface;
const showcase = new Showcase();
let planets = null;
const HEADSET_DIAMETER = 1.2; // in a headset the globe is a thing you stand at and handle, not a wall
const homeDiameter = () => (stage?.headset ? HEADSET_DIAMETER : HOME_DIAMETER);
const HOME_DIAMETER = 2.4; // metres: the comfortable size the globe starts at and returns to after a story
const tweens = [];
/** Run fn(k) with k eased 0→1 over `dur` seconds; resolves when done. */
const tween = (dur, fn) => new Promise((done) => tweens.push({ t: 0, dur, fn, done }));
const easeInOut = (k) => k * k * (3 - 2 * k);
// Flights run one after another: a tap during a flight queues behind it instead of fighting it.
let travel = Promise.resolve();
const queueTravel = (op) => (travel = travel.then(op).catch((e) => { console.warn(e); app.flying = false; }));

const hud = new Hud({
  start: (kind) => start(kind),
  place: () => place(),
  begin: () => begin(),
  reset: () => reset(),
  repin: () => repin(),
  exit: () => stage.end(),
  sound: (on) => audio.setMuted(!on),
  scale: (d, snap) => setDiameter(d, snap),
  layer: (id) => setLayer(id),
  zoom: (dir) => zoomBy(dir > 0 ? 1.9 : 1 / 1.9),
  globe: () => { if (app.state === 'story') closePanel(); else leaveSurface(); },
  sats: () => setSats(!app.satsOn),
  starlink: () => setStarlink(!app.starlinkOn),
  planets: () => setPlanets(!app.planetsOn),
  minimised: () => setState(app.state),
  story: (id) => openStory(id),
  panel: (act) => panelAction(act),
});

/** Upright phones and small tablets: text comes up from the bottom. Wider or sideways screens have it at the side. */
const bottomSheet = () => innerWidth < 900 && !(innerWidth >= 640 && innerHeight <= 500);

function setState(s) {
  app.state = s; hud.setState(s); spatial?.setState(s);
  framePicture();
}
/** Keep the picture clear of the panel, which sits below it or beside it depending on the shape of the screen. */
function framePicture() {
  const s = app.state;
  // text down one side of a wide screen: move the picture into the space beside it
  const beside = Math.min(420, innerWidth * 0.44) / innerWidth / 2;
  stage.shiftView = bottomSheet() ? 0 : s === 'intro' ? 0.18 : s === 'story' && !hud.minimised ? -beside : 0;
  stage.liftView = (s === 'story' || s === 'probe') && bottomSheet() && !hud.minimised;
}
addEventListener('resize', framePicture);
const fmtTime = (t) => (t ? `${String(t).replace('T', ' ').slice(0, 16)} UTC` : 'just now');

// ------------------------------------------------------------------ boot
async function boot() {
  const tl = new THREE.TextureLoader();
  const tex = async (url) => { const t = await tl.loadAsync(url); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = PROFILE.anisotropy; t.wrapS = THREE.RepeatWrapping; return t; };
  hud.setBoot(0.05, 'Assembling planet');
  const [model, day, night, m] = await Promise.all([
    null, // the recovered original scene is fetched on demand (ozone story only)
    tex(`assets/earth/day${PROFILE.baseSuffix}.jpg`), tex(`assets/earth/night${PROFILE.baseSuffix}.jpg`), detectModes(),
    document.fonts?.load('600 40px "Chakra Petch"').catch(() => {}),
  ]);
  modes = m;
  globe = new Globe(model, { day, night });
  globe.renderer = stage.renderer; // used once per diorama, to draw its shadow
  globe.anchor.visible = false;
  stage.scene.add(globe.anchor);
  surface = new Place({ imageSize: PROFILE.lite ? 512 : 1024 });
  stage.scene.add(surface.root);
  surface.onError = () => hud.setDetail('Aerial imagery unavailable — retrying');
  stage.scene.add(showcase.group);
  planets = new Planets(labelSprite, { lite: QUALITY.lite }); stage.scene.add(planets.group);
  spatial = new SpatialPanel(stage, globe, {
    story: openStory, layer: setLayer, panel: panelAction, begin, place, scale: (f) => setDiameter(globe.radius * 2 * f),
    home: () => setDiameter(homeDiameter()), front, repin, reset, sats: () => setSats(!app.satsOn), starlink: () => setStarlink(!app.starlinkOn), planets: () => setPlanets(!app.planetsOn), zoom: (dir) => zoomBy(dir > 0 ? 1.9 : 1 / 1.9),
    muted: () => audio.muted, sound: (on) => audio.setMuted(!on), exit: () => stage.end(),
  });
  stage.onFrame((dt) => {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i]; tw.t = Math.min(tw.dur, tw.t + dt); tw.fn(tw.t / tw.dur);
      if (tw.t >= tw.dur) { tweens.splice(i, 1); tw.done(); }
    }
    globe.update(dt, stage.viewCamera); spatial.update(dt); if (showcase.target && !(app.state === 'probe' && (app.probe?.sat || app.probe?.iss))) { showcase.hide(); globe.setSatTrack(null); globe.markSwarm?.(-1); } // the close-up only lives while its own panel is open
    showcase.update(dt, showcasePose()); updateSpace(dt); updateDetail(dt); updateSurface(dt);
  });
  setDiameter(HOME_DIAMETER, true);

  if (modes.webxr) hud.setModeNote('World-tracked AR is available on this device. Works with phones, headsets and glasses that support WebXR.', 'Enter AR');
  else if (modes.slam) hud.setModeNote('World-tracked AR: place the globe, then walk around it. Tracking on this device is powered by the <a href="https://8thwall.org" target="_blank" rel="noopener">8th Wall</a> engine, © Niantic Spatial, Inc., used under its <a href="external/xr/LICENSE" target="_blank" rel="noopener">XR Engine License</a>.', 'Enter AR');
  else if (modes.camera) hud.setModeNote('This browser has no WebXR, so AR uses your camera and motion sensors: the globe floats in front of you rather than locking to the floor.', 'Enter AR');
  else { hud.hideArButton(); hud.setModeNote('AR needs a phone, tablet or headset. On this device you can explore the same live globe in 3D.'); }
  if (PROFILE.lite) hud.setProfileNote('Lite mode for glasses is on. <a href="?lite=0">Switch to full quality</a>');
  hud.setBoot(1);
  stage.viewerSet.visible = true; stage.place(globe, { fresh: true }); globe.anchor.visible = true; globe.uniforms.uReveal.value = 1; globe._sunTarget = 1;
  stage.renderer.render(stage.scene, stage.camera); globe.faceDaylight(stage.viewCamera);
  setState('intro');
  if (new URLSearchParams(location.search).has('autostart')) start('viewer');

  bindPointer(document.querySelector('#touch'), {
    rotate: (dx, dy) => {
      if (!globe.anchor.visible) return;
      if (app.surface) { if (app.story) orbitSurface(dx * 0.006, dy * 0.005); else panSurface(dx, dy); return; } // in a story one finger looks around the scene
      const k = 0.006 * (stage.canZoom ? Math.max(0.03, stage.zoomFactor) : 1); // finer control when close
      if (stage.mode === 'viewer' && app.state !== 'story' && stage.zoom < 0.2) { globe.rotateBy(dx * k, 0, stage.viewCamera); stage.orbitViewer(0, dy * 0.004); }
      else globe.rotateBy(dx * k, dy * k, stage.viewCamera);
    },
    // pinch / wheel: zoom where there is something to zoom (the surface view, or the untracked globe views);
    // on the globe in tracked AR it resizes the globe, because there you get closer by walking
    scale: (f) => (app.surface || stage.canZoom ? zoomBy(f) : setDiameter(globe.radius * 2 * f)),
    tap: (x, y) => handlePick(stage.rayFromScreen(x, y)),
    // two fingers: twisting rolls the globe (with the drag, that reaches every orientation) or turns the ground;
    // dragging them together turns the globe, slides the ground in a story, or tilts it elsewhere
    twist: (a) => {
      if (!globe.anchor.visible || app.flying) return;
      if (app.surface) { orbitSurface(-a, 0); return; }
      globe._qt = 1; globe.autoRotate = false; globe.spinVel.set(0, 0);
      globe.spin.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(stage.viewCamera.getWorldDirection(new THREE.Vector3()), a));
    },
    drag2: (dx, dy) => {
      if (!globe.anchor.visible || app.flying) return;
      if (app.surface) { if (app.story) panSurface(dx, dy); else orbitSurface(0, dy * 0.005); return; }
      globe.rotateBy(dx * 0.004, dy * 0.004, stage.viewCamera);
    },
  });
  stage.on('xrselect', (ray) => { if (!spatial.handleSelect(ray)) handlePick(ray); });
  // grip (controllers) or pinch (hands): turn and resize the globe; down at a place, look around it and zoom
  stage.on('grabrotate', (dx, dy) => { if (app.flying) return; if (app.surface) orbitSurface(dx, stage.headset ? 0 : dy * 0.8); // in a headset the map only turns: it can never tip over or flip
    else globe.rotateBy(dx, dy, stage.viewCamera); });
  stage.on('grabscale', (f) => { if (app.flying) return; if (stage.headset && !app.surface) return; // in a headset, hands never resize the globe: its size is only changed from the menu
    if (app.surface) zoomBy(f); else setDiameter(globe.radius * 2 * f); });
  stage.uiHit = (ray) => spatial.hits(ray);
  stage.on('sfx', (kind) => audio.tone(kind));
  fxEvents.play = (name, volume) => { if (app.state === 'story') audio.play(`fx/${name}.mp3`, volume); }; // sounds tied to moments in a story's animation
  // every on-screen button answers with a sound; the few with a recorded sound of their own keep just that
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button'); if (!b || b.disabled) return;
    if (b.matches('#btn-begin, #btn-reset, #btn-ar, #btn-3d, [data-story]')) return;
    if (b.id === 'btn-sound') { setTimeout(() => audio.tone('on'), 0); return; }
    if (b.hasAttribute('aria-pressed') && !b.dataset.layer) { setTimeout(() => audio.tone(b.getAttribute('aria-pressed') === 'true' ? 'on' : 'off'), 0); return; }
    audio.tone(b.id.startsWith('zoom') ? 'zoom' : b.matches('[data-layer], [role="tab"], [data-d]') ? 'tab' : b.dataset.act === 'close' ? 'close' : b.id === 'btn-place' ? 'lock' : 'tap');
  });
  // bare hands on the globe
  const handsOn = () => !app.surface && !app.flying && globe.anchor.visible && (stage.headset || app.state !== 'placing');
  stage.on('grabmove', (d) => { if (handsOn()) { stage.nudge(globe, d); spatial.markDirty(); } });
  stage.on('touchsphere', () => (handsOn() ? { c: globe.anchor.getWorldPosition(new THREE.Vector3()), r: globe.radius } : null));
  stage.on('touchspin', (q) => {
    const qa = globe.anchor.getWorldQuaternion(new THREE.Quaternion());
    globe.spin.quaternion.premultiply(qa.clone().invert().multiply(q).multiply(qa)); globe.autoRotate = false;
  });
  stage.on('poke', (tip, commit) => {
    if (!handsOn() || (app.state !== 'explore' && app.state !== 'probe') || globe.beaconsShown < 0.5) return false;
    // the nearest thing under the fingertip wins: a story marker, the station or a satellite (generous targets: fingers are blunt)
    let best = null, bestD = Infinity; const take = (d, limit, fn) => { if (d < limit && d < bestD) { bestD = d; best = fn; } };
    const c = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const o of globe.pickables) {
      if (o.userData.pick?.type !== 'story') continue;
      o.getWorldPosition(c); o.getWorldScale(sc);
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      // anywhere along the marker counts, from its base on the surface up to the gem
      const base = o.parent.getWorldPosition(new THREE.Vector3()); const top = c.clone().add(c.clone().sub(base));
      const near = new THREE.Line3(base, top).closestPointToPoint(tip, true, new THREE.Vector3());
      take(tip.distanceTo(near), Math.max(0.032, o.geometry.boundingSphere.radius * sc.x * 0.6), () => openStory(o.userData.pick.id));
    }
    if (globe.iss.visible) take(tip.distanceTo(globe.iss.getWorldPosition(c)), Math.max(0.04, 0.07 * globe.radius), openIss);
    if (globe.satPoints.visible) {
      const local = globe.spin.worldToLocal(tip.clone()); const pos = globe.satPoints.geometry.attributes.position; const lim = 0.03 / globe.radius;
      for (let i = 0; i < pos.count; i++) { const d = Math.hypot(pos.getX(i) - local.x, pos.getY(i) - local.y, pos.getZ(i) - local.z); if (d < lim) take(d * globe.radius, 0.03, () => openSat(i)); }
    }
    if (globe.swarm?.visible) {
      const local = globe.spin.worldToLocal(tip.clone()); const a = globe.swarm.geometry.attributes.position.array; const lim = 0.025 / globe.radius;
      for (let i = 0, k = 0; k < a.length; i++, k += 3) { const dx = a[k] - local.x; if (dx > lim || dx < -lim) continue; const d = Math.hypot(dx, a[k + 1] - local.y, a[k + 2] - local.z); if (d < lim) take(d * globe.radius + 0.004, 0.03, () => openStarlink(i)); }
    }
    if (best && commit) best();
    return !!best;
  });
  stage.on('sessionend', () => { audio.stopAll(); location.reload(); });

  refreshEvents();
  setInterval(refreshEvents, 10 * 60e3);
  live.vitals().then((v) => { app.vitals = v; updateVitals(); }).catch(() => {});
  const pollIss = () => { if (document.hidden) return; live.iss().then((f) => { app.iss = f; globe.setIss(f, 5); if (app.state === 'probe' && app.probe?.iss) showIss(); }).catch(() => {}); };
  pollIss(); setInterval(pollIss, 5000);
  // live satellites: one download of orbital elements, then positions are computed locally
  sats.loadFleet().then((fleet) => {
    app.fleet = fleet;
    hud.setSatCount(fleet.length);
    const tick = () => {
      if (document.hidden || !app.satsOn || !globe.anchor.visible || app.surface) return;
      const now = new Date();
      globe.setSats(fleet.map((s) => { const p = sats.locate(s, now); return p && { ...p, color: s.group.color, label: s.note ? s.name.replace(/ \(.*/, '') : null }; }));
      if (app.state === 'probe' && app.probe?.sat) showSat();
    };
    tick(); setInterval(tick, 500);
  }).catch(() => hud.setSatCount(0));
  setInterval(() => { globe.updateSun(); updateVitals(); }, 60e3);
}

// ------------------------------------------------------------------ flow
async function start(kind) {
  audio.unlock();
  audio.play(UI_SFX.sting, 0.8);
  const mode = kind === 'viewer' ? 'viewer' : modes.best;
  try { await stage.start(mode); } catch (e) {
    console.warn(e);
    // world tracking unavailable: drop to the camera + gyro view, then to plain 3D
    const next = mode === 'slam' && modes.camera ? 'camera' : 'viewer';
    hud.toast(next === 'camera' ? 'World tracking could not start — the globe will float in front of you instead.' : 'AR could not start here — showing the 3D view instead.');
    try { await stage.start(next); } catch { await stage.start('viewer'); }
  }
  spatial.setEnabled(stage.mode === 'webxr' && !stage.hasDomOverlay);
  if (stage.headset) {
    // headsets: the globe appears straight away, within reach, and stays adjustable (size, position) until you lock it
    setDiameter(HEADSET_DIAMETER, true); stage.place(globe, { fresh: true }); globe.anchor.visible = true; globe.reveal(); globe._sunTarget = 1;
    stage.showReticle = false; setState('placing'); return;
  }
  if (stage.tracked) {
    stage.showReticle = !stage.headset;
    setState('placing');
    coachPlacement();
  } else {
    place();
  }
}

/**
 * Phone tracking is much steadier if the tracker has seen the room from a few angles
 * before anything is pinned to it, so ask for a short scan first (with a time limit,
 * so a featureless room never blocks placement).
 */
function coachPlacement() {
  const t0 = performance.now();
  clearInterval(app.coach);
  const tick = () => {
    if (app.state !== 'placing') { clearInterval(app.coach); return; }
    const ready = stage.trackingReady || performance.now() - t0 > 7000;
    hud.setPlaceReady(ready);
    hud.setPrompt(ready ? 'Point at the floor or a table' : 'Move your phone slowly from side to side to scan the space');
  };
  tick(); app.coach = setInterval(tick, 300);
}

function place() {
  if (!stage.headset) stage.place(globe, { fresh: true }); // a headset globe is already where you put it
  stage.showReticle = false;
  globe.anchor.visible = true;
  globe.reveal();
  globe.autoRotate = !stage.worldLocked;
  globe._sunTarget = 1;
  if (!app.welcomed) { app.welcomed = true; setTimeout(() => audio.voice(UI_SFX.welcome), 1400); } // said once per visit, not on every re-placement
  hud.setPrompt('');
  if (app.resume) { app.resume = false; setState('explore'); } else setState('placed'); // re-placing mid-session goes straight back to exploring
}

function begin() {
  audio.play(UI_SFX.begin);
  globe.showBeacons(true);
  globe.showEvents(true);
  let satsPref = '1'; try { satsPref = localStorage.getItem('earthxr:sats') ?? '1'; } catch { /* blocked */ }
  setLayer(app.layer);
  setState('explore');
  let planetsPref = '1'; try { planetsPref = localStorage.getItem('earthxr:planets') ?? '1'; } catch { /* blocked */ }
  setPlanets(planetsPref === '1');
  setSats(satsPref === '1'); // after the state change: satellites are held back until exploring starts
  // when the phone tracker loses the room and finds it again, the globe has usually moved: offer the fix
  clearInterval(app.driftWatch); let lost = false;
  app.driftWatch = setInterval(() => {
    if (stage.mode !== 'slam' || !globe.anchor.visible) { lost = false; return; }
    if (!stage.trackingReady) lost = true;
    else if (lost) { lost = false; hud.toast('Tracking recovered. Tap ⌖ to re-pin the globe in front of you.'); }
  }, 1000);
}

function reset() {
  audio.play(UI_SFX.reset, 0.6);
  if (app.state === 'story' || app.state === 'probe') closePanel(true);
  leaveSurface();
  if (stage.headset) { const was = app.state; setState('placing'); app.resume = was === 'explore' || was === 'story' || was === 'probe'; return; } // unlock: move and resize it, then lock again
  if (stage.tracked) {
    globe.anchor.visible = false; stage.showReticle = !stage.headset;
    const was = app.state; setState('placing'); app.resume = was === 'explore';
    coachPlacement();
  } else {
    stage.place(globe, { fresh: true }); globe.reveal();
  }
}

/** Quick fix for drift: snap the globe back in front of the viewer and carry on (hold the button for a full re-placement). */
function repin() {
  if (!stage.tracked || !globe.anchor.visible || app.flying || app.state === 'placing') { reset(); return; }
  const turn = stage.repin(globe);
  if (turn == null) { hud.toast('Look ahead, then tap again to re-pin the globe.'); return; }
  if (!app.surface) globe.spin.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn)); // keep the same side facing the viewer
  audio.play(UI_SFX.reset, 0.4);
  spatial?.markDirty();
  hud.toast('Globe re-pinned in front of you. Hold the button to place it somewhere new.');
}

/** Headsets: after a short pause (time to look away from the menu) put the globe in front of wherever you are looking. */
function front() {
  if (app.frontTimer) return;
  spatial.note = 'Look where you want the globe…'; spatial.markDirty();
  app.frontTimer = setTimeout(() => { app.frontTimer = null; spatial.note = ''; stage.place(globe, { fresh: true }); audio.play(UI_SFX.reset, 0.4); spatial.markDirty(); }, 2500);
}

/** Where the spacecraft close-up floats: to the left of the globe in a headset, top-left of the view on a screen. */
function showcasePose() {
  const cam = stage.viewCamera; const camPos = cam.getWorldPosition(new THREE.Vector3());
  const pl = stage.placement;
  if (stage.headset && pl?.cam0) {
    const left = new THREE.Vector3(pl.f.z, 0, -pl.f.x); const r = globe.radius;
    const pos = globe.anchor.position.clone().addScaledVector(left, r + 0.42).addScaledVector(pl.f, -r * 0.5); pos.y = pl.cam0.y - 0.15;
    const m = new THREE.Matrix4().lookAt(camPos, pos, new THREE.Vector3(0, 1, 0)); // upright, facing the viewer
    return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(m), size: 0.55 };
  }
  const fwd = cam.getWorldDirection(new THREE.Vector3());
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize(); const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
  const half = Math.tan(((cam.fov ?? 50) * Math.PI) / 360); const aspect = cam.aspect ?? 1; const wide = aspect > 1;
  const size = half * (wide ? 0.78 : 0.56 * aspect);
  const pos = camPos.clone().add(fwd).addScaledVector(right, -half * aspect * (wide ? 0.6 : 0.42)).addScaledVector(up, half * (wide ? 0.05 : 0.42));
  return { pos, quat: cam.getWorldQuaternion(new THREE.Quaternion()), size };
}

function setDiameter(d, snap) {
  if (!globe) return;
  d = clampDiameter(d);
  globe.setRadius(d / 2);
  if (globe.anchor.visible || stage.mode === 'viewer') stage.place(globe, { fresh: false });
  const { ratio } = globe.scaleLabel;
  hud.setScale(d, ratio);
  spatial?.markDirty();
  if (snap) stage.viewOrbit.pitch = 0.12;
}

// ------------------------------------------------------------------ zoom + close-up detail
function zoomBy(f) {
  if (!globe?.anchor.visible || app.flying) return;
  if (app.surface) {
    const min = app.story?.fly ? Math.max(E_MIN, app.story.fly.size * 0.6) : E_MIN;
    surface.zoomBy(f, min);
    if (surface.E > E_MAX * 1.1 && !app.story) leaveSurface();
    return;
  }
  // at the closest globe zoom (or on any zoom-in where the device is tracked), drop into the surface view
  if (f > 1 && (!stage.canZoom || stage.zoom >= 0.999) && ['explore', 'probe'].includes(app.state)) {
    const v = globe.viewFocus(stage.viewCamera);
    enterSurface(v.lat, v.lon, E_MAX * 0.35);
    return;
  }
  if (!stage.canZoom) return;
  stage.setZoom(stage.zoom + Math.log(f) * 0.3, globe);
  hud.setZoom(stage.zoom, true);
}

// ------------------------------------------------------------------ surface view (flying down to a place)
const EARTH_M = 6371000;
/** World pose of the patch of globe surface at a lat / lon: x east, y outward, z south. */
function tangentPose(lat, lon) {
  const d = dirFromLatLon(lat, lon);
  const east = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), d);
  if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
  east.normalize();
  const south = new THREE.Vector3().crossVectors(east, d);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, d, south));
  return { pos: globe.spin.localToWorld(d.clone().multiplyScalar(1.003)), quat: globe.spin.getWorldQuaternion(new THREE.Quaternion()).multiply(q) };
}
/** Where the ground should come to rest once we have arrived. */
function restPose() {
  const cam = stage.viewCamera;
  const camPos = cam.getWorldPosition(new THREE.Vector3());
  const fwd = cam.getWorldDirection(new THREE.Vector3());
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
  if (stage.tracked) {
    // a soft-edged map at table height in front of the viewer, north pointing away from them
    const f = fwd.clone(); f.y = 0; if (f.lengthSq() < 1e-6) f.set(0, 0, -1); f.normalize();
    const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    const pos = camPos.clone().addScaledVector(f, 1.05);
    const floor = stage.placement?.p?.y ?? camPos.y - 1.4;
    pos.y = stage.headset ? Math.max(floor + 0.5, camPos.y - 0.78) : Math.max(floor + 0.7, camPos.y - 0.6); // headsets: well below eye level, to look down on
    const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, new THREE.Vector3(0, 1, 0), f.clone().negate()));
    return { pos, quat, scale: 0.72 };
  }
  // camera-framed views: ground tilted away to a horizon, the place itself a metre ahead
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
  const tilt = 52 * Math.PI / 180;
  const normal = fwd.clone().negate().multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)).normalize();
  const south = new THREE.Vector3().crossVectors(right, normal).normalize();
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, normal, south));
  const narrow = bottomSheet();
  const pos = camPos.clone().addScaledVector(fwd, 1.0).addScaledVector(up, narrow ? (innerHeight > innerWidth * 1.3 ? 0.17 : 0.08) : -0.1);
  const half = Math.tan(((cam.fov ?? 50) * Math.PI) / 360);
  return { pos, quat, scale: half * Math.min(1, cam.aspect ?? 1) * 1.05 };
}
/** Bring the ground in over the globe exactly where we are looking, so there is no cut. */
async function handOver(lat, lon) {
  const t = tangentPose(lat, lon);
  // at true globe scale in the camera-framed views; a visible patch on the globe in a room
  const scale = stage.tracked ? globe.radius * 0.28 : (E_MAX * globe.radius) / EARTH_M;
  surface.setStyle(stage.tracked ? 'table' : 'horizon');
  surface.setPose(t.pos, t.quat, scale); app.lookTilt = 0;
  surface.open(lat, lon, E_MAX);
  app.surface = true; document.body.dataset.surface = '1';
  await tween(0.55, () => {});
  stage.freeze = true;
  globe.setVisible(false);
  return { pos: t.pos.clone(), quat: t.quat.clone(), scale };
}
/** Ease the ground from one pose to another while `fn` runs alongside. */
function settle(from, to, dur, fn) {
  const p = new THREE.Vector3(), q = new THREE.Quaternion();
  return tween(dur, (k) => {
    const e = easeInOut(k);
    p.lerpVectors(from.pos, to.pos, e); q.slerpQuaternions(from.quat, to.quat, e);
    surface.setPose(p, q, Math.exp(Math.log(from.scale) + (Math.log(to.scale) - Math.log(from.scale)) * e));
    fn?.(e);
  });
}
const lerpLog = (a, b, k) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * k);

function enterSurface(lat, lon, E) { return queueTravel(() => (app.surface ? null : _flyTo(lat, lon, E, 1.6))); }
function leaveSurface() { return queueTravel(() => (app.surface && !app.story?.fly ? _leaveSurface() : null)); }
async function _leaveSurface() {
  app.flying = true;
  // the globe comes back underneath as the ground fades away
  globe.setVisible(true);
  stage.freeze = false;
  stage.setZoom(0, globe);
  stage.viewOrbit.pitch = 0.12;
  surface.close();
  app.surface = false; document.body.dataset.surface = '';
  hud.setDetail(''); detailKey = null; hud.setZoom(0, true);
  await tween(0.6, () => {});
  app.flying = false;
}
/** Fly from wherever we are down to a place, ending with the view `E` metres per ground unit. */
function flyTo(lat, lon, E, still) { return queueTravel(() => (still() ? _flyTo(lat, lon, E) : null)); }
const CRUISE_M = 600000;  // a story begins this far south of its place, so the approach is a flight over the land
const CRUISE_E = 105000;  // metres per ground unit while cruising: low orbit, the ground visibly streaming past
const ramp01 = (k, a, b) => Math.min(1, Math.max(0, (k - a) / (b - a)));
/**
 * Fly to a place. With `cruise` (stories) the view drops into the globe some way short of the
 * place, skims north over the surface towards it for a few seconds, then dives down onto it;
 * without it (zooming in by hand) the ground simply comes up where you were looking.
 */
async function _flyTo(lat, lon, E, dur = 3.4, cruise = dur > 2) {
  app.flying = true;
  const lat0 = cruise ? THREE.MathUtils.clamp(lat - CRUISE_M / 111320, -84, 84) : lat;
  const via = cruise ? { lat: (lat + lat0) / 2, lon } : null;
  // one move: sink to cruising height while already under way, cross the land, then descend onto the place
  const glide = (from, T) => tween(T, (k) => {
    surface.lat = lat0 + (lat - lat0) * easeInOut(ramp01(k, 0.06, 0.8)); surface.lon = lon;
    surface.E = k < 0.36 ? lerpLog(from, CRUISE_E, easeInOut(k / 0.36)) : lerpLog(CRUISE_E, E, easeInOut(ramp01(k, 0.58, 1)));
  });
  if (app.surface) {
    // already down: climb, slide to the new place, descend again
    const from = surface.E; const here = { lat: surface.lat, lon: surface.lon };
    surface.prepare(lat, lon, E, via); surface.lat = here.lat; surface.lon = here.lon; // start fetching the route while we climb
    await tween(0.9, (k) => { surface.E = lerpLog(from, E_MAX * 0.7, easeInOut(k)); });
    if (cruise) { surface.lat = lat0; surface.lon = lon; await glide(surface.E, 5.6); }
    else { const up = surface.E; await tween(dur * 0.8, (k) => { surface.E = lerpLog(up, E, easeInOut(k)); }); }
  } else {
    surface.prepare(lat, lon, E, via); // start fetching the route and the place while the globe turns
    if (!(stage.worldLocked && globe.radius > 0.75)) globe.focus(dirFromLatLon(lat0, lon), stage.viewCamera, 0.02);
    if (stage.canZoom) { const z0 = stage.zoom; await tween(1.5, (k) => stage.setZoom(z0 + (0.93 - z0) * k * k, globe)); }
    else await tween(1.15, () => {}); // let the globe finish turning to face the viewer
    if (cruise) { const t0 = performance.now(); while (!surface.backdropReady && performance.now() - t0 < 2500) await tween(0.1, () => {}); } // hold on the globe until there is land to fly over
    const from = await handOver(lat0, lon);
    if (cruise) { surface.lat = lat0; surface.lon = lon; await Promise.all([settle(from, restPose(), 2.4), glide(E_MAX, 6.4)]); }
    else await settle(from, restPose(), dur, (e) => { surface.E = lerpLog(E_MAX, E, e); });
  }
  surface.unlock();
  app.flying = false;
}
/** Turn the ground about its own centre (yaw) and tip it towards or away from the viewer (tilt), to look around a scene. */
function orbitSurface(yaw, tilt) {
  if (app.flying || !app.surface) return;
  const root = surface.root; const cam = stage.viewCamera;
  if (yaw) {
    const normal = new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 1).normalize();
    root.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(normal, yaw));
  }
  if (tilt) {
    const t0 = app.lookTilt ?? 0; const t1 = THREE.MathUtils.clamp(t0 + tilt, -0.85, 0.6); app.lookTilt = t1;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    if (t1 !== t0) root.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(right, t1 - t0));
  }
  root.updateMatrixWorld(true);
}
function panSurface(dx, dy) {
  if (app.flying) return;
  const cam = stage.viewCamera; const root = surface.root;
  const east = new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 0).normalize();
  const normal = new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 1).normalize();
  const south = new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 2).normalize();
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
  const down = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).negate();
  down.addScaledVector(normal, -down.dot(normal)); // "down the screen", laid onto the ground
  if (down.lengthSq() < 1e-6) return;
  down.normalize();
  const dist = cam.getWorldPosition(new THREE.Vector3()).distanceTo(root.position);
  const worldPerPx = (2 * dist * Math.tan(((cam.fov ?? 50) * Math.PI) / 360)) / innerHeight;
  const mpp = (worldPerPx / root.scale.x) * surface.E; // metres of ground per pixel of drag
  // the ground follows the finger, so the view centre moves the other way
  const e = (right.dot(east) * dx + down.dot(east) * dy) * mpp;
  const sth = (right.dot(south) * dx + down.dot(south) * dy) * mpp;
  surface.panBy(-e, sth);
}
const fmtDist = (m) => (m >= 10000 ? `${Math.round(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
function updateSurface(dt) {
  if (!surface) return;
  surface.update(dt);
  const st = app.story && globe.stories.get(app.story.id);
  if (st?.fxLive) st.fxLive.update(dt, stage.renderer.domElement.height);
  if (!app.surface) return;
  app._surfT = (app._surfT ?? 0) - dt;
  if (app._surfT > 0) return;
  app._surfT = 0.25;
  hud.setDetail(`Surface view · ${fmtDist(surface.E * 2)} across · about ${fmtDist(surface.altitude)} up · Imagery © Esri, Maxar, Earthstar Geographics`);
  hud.setZoom(1 - Math.log(surface.E / E_MIN) / Math.log(E_MAX / E_MIN), true);
}

let detailKey = null, detailTimer = 0, detailToken = 0;
/** When the viewer is close, fetch the current layer at high resolution for just the area in view. */
function updateDetail(dt) {
  detailTimer -= dt;
  if (detailTimer > 0 || app.surface || !globe?.anchor.visible || !['explore', 'story', 'probe'].includes(app.state)) return;
  detailTimer = 0.6;
  const f = globe.viewFocus(stage.viewCamera);
  const box = detailBox(f.lat, f.lon, f.altitude, stage.viewCamera.fov ?? 60);
  const layer = layerById(app.layer).gibs ? layerById(app.layer) : BASE_DETAIL;
  const key = box ? `${layer.id}:${box.lat0}:${box.lon0}:${box.half}` : null;
  if (key === detailKey) return;
  detailKey = key;
  const token = ++detailToken;
  if (!box) { globe.setPatch(null); hud.setDetail(''); return; }
  hud.setDetail('Loading close-up…');
  loadImage(regionUrl(layer, box, PROFILE.patchSize)).then((img) => {
    if (token !== detailToken) return;
    const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true;
    globe.setPatch(t, box, layer === BASE_DETAIL);
    const kmPerPx = ((box.half * 2) / PROFILE.patchSize) * 111;
    hud.setDetail(`Close-up · about ${kmPerPx < 1 ? Math.round(kmPerPx * 1000) + ' m' : kmPerPx.toFixed(1) + ' km'} per pixel`);
  }).catch(() => { if (token === detailToken) { hud.setDetail('Close-up imagery unavailable'); detailKey = null; detailTimer = 5; } });
}

// ------------------------------------------------------------------ layers
async function setLayer(id) {
  const layer = layerById(id);
  app.layer = layer.id;
  const token = ++app.layerToken;
  detailKey = null; detailToken++; globe.setPatch(null); // the close-up belongs to the previous layer
  spatial?.markDirty();
  if (!layer.gibs) { hud.setLayer(layer.id, false); globe.setLayerTexture(null); return; }
  hud.setLayer(layer.id, true);
  try {
    const img = await loadImage(layerUrl(layer, PROFILE.lite ? PROFILE.layerWidth : globe.radius > 2 ? 4096 : 2048));
    if (token !== app.layerToken) return;
    const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
    globe.setLayerTexture(t, { sunMix: layer.id === 'truecolor' ? 0.0 : 0.25 });
    hud.setLayer(layer.id, false);
  } catch (e) {
    if (token !== app.layerToken) return;
    console.warn('layer failed', e);
    hud.toast(`Couldn’t reach NASA for “${layer.name}”. Showing day / night instead.`);
    app.layer = 'sun'; hud.setLayer('sun', false); globe.setLayerTexture(null);
  }
}
function loadImage(url) {
  return new Promise((res, rej) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => rej(new Error('timeout')), 45000);
    img.onload = () => { clearTimeout(timer); res(img); };
    img.onerror = () => { clearTimeout(timer); rej(new Error('image error')); };
    img.src = url;
  });
}

// ------------------------------------------------------------------ live events
async function refreshEvents() {
  try {
    app.events = await live.events();
    globe?.setEvents(app.events);
    if (app.events.failed === 2) hud.toast('Live event feeds are unreachable right now.');
    else if (!app.events.eonetOk) hud.toast('NASA’s natural-event feed is offline right now — earthquakes only.');
  } catch (e) { console.warn(e); }
  updateVitals();
}
function updateVitals() { if (globe) { hud.setVitals(live.countEvents(app.events), globe.sun, app.vitals); spatial?.markDirty(); } }

// ------------------------------------------------------------------ stories + probe
function handlePick(ray) {
  if (!globe?.anchor.visible || app.flying) return;
  if (!app.surface && app.state !== 'story') { const body = planets?.pick(ray); if (body && !globe.pick(ray, { beacons: true, earth: true })) { openPlanet(body); return; } }
  if (app.surface) {
    // tap the ground to read live conditions at that exact spot
    if (app.state === 'story') return;
    const hit = ray.intersectObject(surface.disc, false)[0];
    if (!hit) return;
    const p = surface.root.worldToLocal(hit.point.clone());
    openProbe(surface.locate(p.x, p.z));
    return;
  }
  if (app.state === 'explore' || app.state === 'probe' || app.state === 'story') {
    const hit = globe.pick(ray, { beacons: true, earth: app.state !== 'story' });
    if (!hit) return;
    if (hit.type === 'story') openStory(hit.id);
    else if (hit.type === 'iss') openIss();
    else if (hit.type === 'sat') openSat(hit.index);
    else if (hit.type === 'starlink') openStarlink(hit.index);
    else if (hit.type === 'earth') openProbe(hit);
  }
}

function openStory(id) {
  const s = STORIES.find((x) => x.id === id); if (!s) return;
  if (app.state !== 'explore' && app.state !== 'story' && app.state !== 'probe') return;
  if (app.story && app.story.id !== id) audio.play(app.story.sfx.end, 0.5);
  if (app.state === 'explore') app.prevLayer = app.layer;
  else if (app.story && app.story.id !== id) { // straight on from another story: put away what that one left on the globe
    globe.exitStory();
    if (app.prevLayer && app.prevLayer !== app.layer) setLayer(app.prevLayer);
  }
  globe.setProbe(null);
  app.story = s; app.page = 0;
  audio.play(UI_SFX.select, 0.7);
  audio.play(s.sfx.start, 0.6);
  audio.ambience(s.sfx.loop);
  if (app.dioramaItem) { const old = app.dioramaItem; app.dioramaItem = null; queueTravel(() => surface.removeItem(old)); }
  if (s.fly) {
    // fly down to the real place and stand the diorama on it
    const token = (app.flyToken = (app.flyToken ?? 0) + 1);
    globe.loadDiorama(s).then((d) => {
      if (!d || app.flyToken !== token || app.story !== s) return;
      app.dioramaItem = surface.addItem(d.holder, s.fly.lat, s.fly.lon, s.fly.size);
      globe.stories.get(s.id).fxLive = d.fx;
    });
    flyTo(s.fly.lat, s.fly.lon, s.fly.size * 1.08, () => app.story === s); // leave real ground visible around the diorama
  } else {
    // a planet-scale story (ozone): stays on the globe, using the recovered animated shell
    queueTravel(() => (app.surface ? _leaveSurface() : null));
    if (PROFILE.originalScene && !globe.model) {
      loadEarthModel('assets/earth.glb').then((m) => { globe.attachOriginal(m); if (app.story === s) globe.enterStory(id); }).catch((e) => console.warn(e));
    } else globe.enterStory(id);
    if (!(stage.worldLocked && globe.radius > 0.75)) globe.focusStory(id, stage.viewCamera);
    if (s.layer && s.layer !== app.layer) setLayer(s.layer);
  }
  hud.setMinimised(false);
  setState('story');
  app.metrics = null;
  showStory();
  // the whole story is read in one go; the headset panel, which cannot scroll, turns its page as the voice moves on
  audio.voice(s.vo, (i) => { if (app.story === s && app.page !== i) { app.page = i; showStory(); } });
  loadMetrics(() => live.storyMetrics(s, app.events));
}

function showStory(metrics) {
  const s = app.story; if (!s) return;
  if (metrics !== undefined) app.metrics = metrics;
  const m = app.metrics;
  app.view = {
    kicker: `Story · ${s.fly?.place ?? s.geo.place}`, title: s.title, color: s.color,
    loading: !m, tiles: m?.tiles,
    meta: m ? (m.failed ? 'Live feed unavailable right now.' : `<b>LIVE</b> · ${fmtTime(m.time)} · ${m.source}${m.footnote ? `<br>${m.footnote}` : ''}`) : '',
    text: s.pages.join('\n\n'), pageText: s.pages[app.page], links: s.links,
    nav: { at: STORIES.indexOf(s) + 1, of: STORIES.length, prev: neighbour(s, -1).title, next: neighbour(s, 1).title },
  };
  hud.renderPanel(app.view); spatial?.markDirty();
}

async function loadMetrics(fn) {
  const token = ++app.metricsToken;
  app.metrics = null;
  let m;
  try { m = await fn(); } catch { m = { tiles: [], failed: true }; }
  if (token !== app.metricsToken) return;
  if (m.failed) { m.tiles = [{ label: 'Live data', value: '—', unit: '', note: 'Feed unreachable — check your connection and reopen.' }]; m.source = 'Open-Meteo'; }
  if (app.state === 'story') showStory(m);
  else if (app.state === 'probe') showProbe(m);
}

function panelAction(act) {
  if (app.state === 'probe') return closePanel();
  if (app.state !== 'story') return;
  if (act === 'close') closePanel();
  if (act === 'next' || act === 'prev') openStory(neighbour(app.story, act === 'next' ? 1 : -1).id);
}
/** The story before or after this one, going round at the ends. */
function neighbour(s, step) { return STORIES[(STORIES.indexOf(s) + step + STORIES.length) % STORIES.length]; }

function closePanel(silent) {
  app.metricsToken++;
  if (app.state === 'story') {
    const s = app.story;
    if (!silent) audio.play(UI_SFX.exit, 0.7);
    audio.play(s.sfx.end, 0.5);
    audio.voice(null); audio.ambience(null);
    globe.exitStory();
    app.story = null; app.flyToken = (app.flyToken ?? 0) + 1;
    if (app.surface) {
      // climb back out to the globe, then clear the diorama away
      const item = app.dioramaItem; app.dioramaItem = null;
      queueTravel(async () => {
        if (app.story?.fly) { if (item) surface.removeItem(item); return; } // another story is already next: fly straight on
        app.flying = true;
        const from = surface.E;
        await tween(0.9, (k) => { surface.E = lerpLog(from, E_MAX, easeInOut(k)); });
        await _leaveSurface();
        if (item) surface.removeItem(item);
        setDiameter(homeDiameter(), true);
      });
    } else {
      setDiameter(homeDiameter(), true);
    }
    if (app.prevLayer && app.prevLayer !== app.layer) setLayer(app.prevLayer);
  }
  globe.setProbe(null); globe.setSatTrack(null); globe.markSwarm?.(-1); showcase.hide();
  app.view = null;
  setState('explore');
}

function openProbe(hit) {
  if (app.state === 'story') return;
  showcase.hide();
  audio.play(UI_SFX.next, 0.4);
  app.probe = hit;
  globe.setProbe(hit.dir ?? null);
  hud.setMinimised(false);
  setState('probe');
  app.metrics = null;
  showProbe();
  loadMetrics(() => live.probe(hit.lat, hit.lon));
}
/** Starlink: fetched the first time it is switched on, then its thousands of points are re-aimed every 20 seconds. */
function setStarlink(on) {
  app.starlinkOn = on; app.starlinkNote = '';
  const show = () => { globe.showSwarm(app.starlinkOn); hud.setStarlink(app.starlinkOn, app.starlinkOn && app.starlink ? app.starlink.total.toLocaleString('en-US') : app.starlinkNote); spatial?.markDirty(); };
  show();
  if (!on || app.starlink || app.starlinkLoading) return;
  app.starlinkLoading = true; app.starlinkNote = 'loading…'; show();
  sats.loadStarlink(QUALITY.lite ? 1500 : 4000).then((sl) => {
    app.starlink = sl; app.starlinkNote = ''; const n = sl.recs.length; const fixes = new Float32Array(n * 3);
    const AHEAD = 20; let at = 0, target = null, first = true;
    // a slice of the fleet each tick, so the orbit maths never holds up a frame
    setInterval(() => {
      if (document.hidden || !app.starlinkOn || !globe.anchor.visible || app.surface) return;
      if (at === 0) target = new Date(Date.now() + (first ? 0 : AHEAD * 1000));
      const to = Math.min(n, at + (first ? n : 250)); sats.locateMany(sl.recs, target, fixes, at, to); at = to;
      if (at >= n) { globe.setSwarm(fixes, Math.max(1, (target.getTime() - Date.now()) / 1000)); globe.showSwarm(app.starlinkOn); at = 0; first = false; }
    }, 60);
    show();
  }).catch(() => { app.starlinkOn = false; app.starlinkNote = 'unavailable'; hud.toast('Starlink positions could not be loaded just now. Try again in a minute.'); show(); })
    .finally(() => { app.starlinkLoading = false; });
}
function setPlanets(on) {
  app.planetsOn = on; hud.setPlanets(on); spatial?.markDirty();
  try { localStorage.setItem('earthxr:planets', on ? '1' : '0'); } catch { /* blocked */ }
}
/** The planets circle the globe, far enough out that their paths pass around you rather than through you. */
function updateSpace(dt) {
  if (!planets) return;
  const exploring = app.state === 'explore' || app.state === 'probe' || app.state === 'placed';
  planets.show(!!app.planetsOn && exploring && globe.anchor.visible && !app.surface && !app.flying);
  const k = stage.tracked ? 1 : Math.max(1, globe.radius / 0.8);
  const centre = globe.anchor.position.clone(); if (stage.tracked) centre.y += 0.45;
  planets.update(dt, centre, Math.max(2.6, globe.radius * 2.3), k);
}
function openPlanet(b) {
  if (app.state === 'story') return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = { planet: b }; globe.setProbe(null); globe.setSatTrack(null);
  hud.setMinimised(false); setState('probe'); app.metricsToken++;
  app.view = { kicker: b.id === 'moon' ? 'Our neighbour' : 'Solar system', color: '#cfe9ff', title: b.name, text: b.text, meta: 'Shown for scenery: sizes, distances and speeds are not to scale.' };
  hud.renderPanel(app.view); spatial?.markDirty();
}
function setSats(on) {
  app.satsOn = on;
  globe.showSats(on && app.state !== 'placed');
  hud.setSats(on);
  try { localStorage.setItem('earthxr:sats', on ? '1' : '0'); } catch { /* blocked */ }
}
function openSat(index) {
  const s = app.fleet?.[index];
  if (!s || app.state === 'story') return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = { sat: s }; globe.setProbe(null);
  globe.setSatTrack(sats.track(s), s.group.color);
  globe.markSwarm?.(-1);
  const fix = sats.locate(s);
  s.model ??= sats.modelFor(s, fix?.altitude ?? 0);
  showcase.show(s.model.kind, s.group.color);
  hud.setMinimised(false); setState('probe'); app.metricsToken++;
  showSat();
}
/** One member of the Starlink swarm: same panel as any satellite, with its own facts, and a ring to follow it by. */
function openStarlink(i) {
  const s = app.starlink?.items[i];
  if (!s || app.state === 'story') return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = { sat: s }; globe.setProbe(null);
  globe.setSatTrack(sats.track(s), '#7fe8ff'); globe.markSwarm(i);
  s.model ??= sats.modelFor(s);
  showcase.show(s.model.kind, '#7fe8ff');
  hud.setMinimised(false); setState('probe'); app.metricsToken++;
  showSat();
}
function starlinkText(s) {
  const n = app.starlink?.total; const l = s.starlink;
  const ord = (k) => `${k}${['th', 'st', 'nd', 'rd'][k % 100 > 10 && k % 100 < 14 ? 0 : Math.min(k % 10, 4) % 4]}`;
  return `One of ${n ? `the ${n.toLocaleString('en-US')}` : 'thousands of'} Starlink satellites now in orbit, which relay internet between dishes on the ground. `
    + (l.year ? `It was launched in ${l.year}, on the ${ord(l.launch)} orbital launch of that year. ` : '')
    + `Each one circles the Earth about every ${Math.round(s.periodMin)} minutes and is steered back down to burn up at the end of its life. Catalogue number ${s.id}.`;
}
function showSat() {
  const s = app.probe.sat; const f = sats.locate(s);
  if (!f) return;
  const high = f.altitude > 20000;
  app.view = {
    kicker: `${s.group.label} · live position`, color: s.group.color, title: s.name,
    tiles: [
      { label: 'Altitude', value: Math.round(f.altitude).toLocaleString('en-US'), unit: 'km', note: high ? 'geostationary: it stays over one spot' : `one orbit every ${Math.round(s.periodMin)} minutes` },
      { label: 'Speed', value: Math.round(f.speed).toLocaleString('en-US'), unit: 'km/h', note: 'relative to the centre of the Earth' },
      { label: 'Over', value: `${Math.abs(f.lat).toFixed(1)}°${f.lat >= 0 ? 'N' : 'S'}`, unit: `${Math.abs(f.lon).toFixed(1)}°${f.lon >= 0 ? 'E' : 'W'}`, note: 'the line shows its next orbit' },
    ],
    meta: sats.usingSnapshot() ? 'Position computed from stored orbital elements (the live feed is unreachable), so it is approximate.' : '<b>LIVE</b> · computed from CelesTrak orbital elements',
    text: s.note ?? (s.starlink ? starlinkText(s) : s.group.id === 'weather' ? 'One of the satellites that watch the atmosphere for weather forecasts and climate records.' : 'One of the satellites that image and measure the land, oceans and ice from orbit.'),
  };
  if (high) app.view.tiles[0].note += ' · drawn closer to the globe than it really is';
  if (s.starlink) app.view.tiles[2].note = `orbit tilted ${s.inclination.toFixed(0)}° to the equator`;
  if (s.model) app.view.meta += `<br>The 3D model shows the type of spacecraft, not this exact one: ${s.model.what}.`;
  hud.renderPanel(app.view); spatial?.markDirty();
}
function openIss() {
  if (app.state === 'story' || !app.iss) return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = { iss: true }; globe.setProbe(null); globe.setSatTrack(null); showcase.show('iss', '#ffffff');
  hud.setMinimised(false); setState('probe'); app.metricsToken++;
  showIss();
}
function showIss() {
  const f = app.iss;
  app.view = {
    kicker: 'In orbit right now', color: '#ffffff', title: 'International Space Station',
    tiles: [
      { label: 'Altitude', value: f.altitude.toFixed(0), unit: 'km', note: 'above the surface' },
      { label: 'Speed', value: Math.round(f.velocity).toLocaleString('en-US'), unit: 'km/h', note: 'one orbit every ~92 minutes' },
      { label: 'Flying over', value: `${Math.abs(f.lat).toFixed(1)}°${f.lat >= 0 ? 'N' : 'S'}`, unit: `${Math.abs(f.lon).toFixed(1)}°${f.lon >= 0 ? 'E' : 'W'}`, note: f.daylight ? 'in sunlight' : 'in Earth’s shadow' },
    ],
    meta: `<b>LIVE</b> · ${fmtTime(f.time)} · wheretheiss.at`,
    text: 'People have lived aboard the station continuously since November 2000. Much of what we know about the changing planet below comes from instruments like the ones it carries.',
  };
  hud.renderPanel(app.view); spatial?.markDirty();
}
function showProbe(metrics) {
  if (app.probe?.iss || app.probe?.sat || app.probe?.planet) return;
  if (metrics !== undefined) app.metrics = metrics;
  const { lat, lon } = app.probe; const m = app.metrics;
  const near = app.events.filter((e) => Math.abs(e.lat - lat) < 6 && Math.abs(e.lon - lon) < 6).slice(0, 2);
  app.view = {
    kicker: 'Probe · conditions right now', color: '#ffffff',
    title: `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`,
    loading: !m, tiles: m?.tiles,
    meta: m ? (m.failed ? 'Live feed unavailable right now.' : '') + `<b>${m.failed ? '' : 'LIVE'}</b>${m.failed ? '' : ` · ${fmtTime(m.time)} · ${m.source}`}${near.length ? `<br>Nearby: ${near.map((e) => e.title.replace(/[<>&]/g, '')).join(' · ')}` : ''}` : '',
    text: '',
  };
  hud.renderPanel(app.view); spatial?.markDirty();
}

// debugging / automation hooks
window.earthar = { app, stage, audio, openStarlink, sats, get planets() { return planets; }, setStarlink, openIss, showcase, get spatial() { return spatial; }, openSat, get globe() { return globe; }, get surface() { return surface; }, enterSurface, leaveSurface, zoomBy, openStory, setLayer, setDiameter, begin, place, closePanel, dirFromLatLon, LAYERS, layerDate };

boot().catch((e) => { console.error(e); hud.setBoot(1, 'Could not load the planet — please reload'); });
