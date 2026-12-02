import './style.css';
import * as THREE from 'three';
import { loadEarthModel } from './scene/earthModel.js';
import { Globe, dirFromLatLon } from './scene/globe.js';
import { Stage, detectModes } from './ar/stage.js';
import { Hud, clampDiameter } from './ui/hud.js';
import { SpatialPanel } from './ui/spatialPanel.js';
import { bindPointer } from './input.js';
import { AudioManager } from './audio.js';
import { STORIES, UI_SFX } from './content/stories.js';
import { LAYERS, layerById, layerUrl, layerDate, regionUrl, detailBox, BASE_DETAIL } from './data/layers.js';
import * as live from './data/live.js';
import { PROFILE } from './profile.js';
import { Place, E_MAX, E_MIN } from './scene/place.js';

const stage = new Stage(document.querySelector('#gl'), document.querySelector('#cam'), document.querySelector('#hud'), document.querySelector('#feed'));
const audio = new AudioManager();
const app = { state: 'boot', layer: 'sun', story: null, page: 0, events: [], view: null, metricsToken: 0, layerToken: 0 };
let globe, modes, spatial, surface;
const HOME_DIAMETER = 0.8; // metres: the comfortable size the globe starts at and returns to after a story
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
  exit: () => stage.end(),
  sound: (on) => audio.setMuted(!on),
  scale: (d, snap) => setDiameter(d, snap),
  layer: (id) => setLayer(id),
  zoom: (dir) => zoomBy(dir > 0 ? 1.9 : 1 / 1.9),
  globe: () => { if (app.state === 'story') closePanel(); else leaveSurface(); },
  minimised: () => setState(app.state),
  story: (id) => openStory(id),
  panel: (act) => panelAction(act),
});

function setState(s) {
  app.state = s; hud.setState(s); spatial?.setState(s);
  stage.liftView = (s === 'story' || s === 'probe') && innerWidth < 900 && !hud.minimised;
}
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
  globe.anchor.visible = false;
  stage.scene.add(globe.anchor);
  surface = new Place({ imageSize: PROFILE.lite ? 512 : 1024 });
  surface.root.position.y = -0.3;
  globe.anchor.add(surface.root);
  surface.onError = () => hud.setDetail('Aerial imagery unavailable — retrying');
  spatial = new SpatialPanel(stage, globe, { story: openStory, layer: setLayer, panel: panelAction, begin, place, scale: (f) => setDiameter(globe.radius * 2 * f) });
  stage.onFrame((dt) => {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i]; tw.t = Math.min(tw.dur, tw.t + dt); tw.fn(tw.t / tw.dur);
      if (tw.t >= tw.dur) { tweens.splice(i, 1); tw.done(); }
    }
    globe.update(dt, stage.viewCamera); spatial.update(dt); updateDetail(dt); updateSurface(dt);
  });
  setDiameter(HOME_DIAMETER, true);

  if (modes.webxr) hud.setModeNote('World-tracked AR is available on this device. Works with phones, headsets and glasses that support WebXR.', 'Enter AR');
  else if (modes.slam) hud.setModeNote('World-tracked AR: place the globe, then walk around it. Tracking on this device is powered by the <a href="https://8thwall.org" target="_blank" rel="noopener">8th Wall</a> engine, © Niantic Spatial, Inc., used under its <a href="external/xr/LICENSE" target="_blank" rel="noopener">XR Engine License</a>.', 'Enter AR');
  else if (modes.camera) hud.setModeNote('This browser has no WebXR, so AR uses your camera and motion sensors: the globe floats in front of you rather than locking to the floor.', 'Enter AR');
  else { hud.hideArButton(); hud.setModeNote('AR needs a phone, tablet or headset. On this device you can explore the same live globe in 3D.'); }
  if (PROFILE.lite) hud.setProfileNote('Lite mode for glasses is on. <a href="?lite=0">Switch to full quality</a>');
  hud.setBoot(1);
  stage.viewerSet.visible = true; stage.place(globe, { fresh: true }); globe.anchor.visible = true; globe.uniforms.uReveal.value = 1; globe._sunTarget = 0.35;
  setState('intro');
  if (new URLSearchParams(location.search).has('autostart')) start('viewer');

  bindPointer(document.querySelector('#touch'), {
    rotate: (dx, dy) => {
      if (!globe.anchor.visible) return;
      if (app.surface) { panSurface(dx, dy); return; }
      const k = 0.006 * (stage.canZoom ? Math.max(0.03, stage.zoomFactor) : 1); // finer control when close
      if (stage.mode === 'viewer' && app.state !== 'story' && stage.zoom < 0.2) { globe.rotateBy(dx * k, 0, stage.viewCamera); stage.orbitViewer(0, dy * 0.004); }
      else globe.rotateBy(dx * k, dy * k, stage.viewCamera);
    },
    // pinch / wheel: zoom where there is something to zoom (the surface view, or the untracked globe views);
    // on the globe in tracked AR it resizes the globe, because there you get closer by walking
    scale: (f) => (app.surface || stage.canZoom ? zoomBy(f) : setDiameter(globe.radius * 2 * f)),
    tap: (x, y) => handlePick(stage.rayFromScreen(x, y)),
  });
  stage.on('xrselect', (ray) => { if (!spatial.handleSelect(ray)) handlePick(ray); });
  stage.on('grabrotate', (dx, dy) => globe.rotateBy(dx, dy, stage.viewCamera));
  stage.on('grabscale', (f) => setDiameter(globe.radius * 2 * f));
  stage.on('sessionend', () => { audio.stopAll(); location.reload(); });

  refreshEvents();
  setInterval(refreshEvents, 10 * 60e3);
  live.vitals().then((v) => { app.vitals = v; updateVitals(); }).catch(() => {});
  const pollIss = () => { if (document.hidden) return; live.iss().then((f) => { app.iss = f; globe.setIss(f, 5); if (app.state === 'probe' && app.probe?.iss) showIss(); }).catch(() => {}); };
  pollIss(); setInterval(pollIss, 5000);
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
  if (stage.tracked) {
    stage.showReticle = true;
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
  stage.place(globe, { fresh: true });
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
  for (const s of STORIES) if (s.upgrade) globe.loadDiorama(s); // warm the cache so a story opens without a wait
  setLayer(app.layer);
  setState('explore');
}

function reset() {
  audio.play(UI_SFX.reset, 0.6);
  if (app.state === 'story' || app.state === 'probe') closePanel(true);
  leaveSurface();
  if (stage.tracked) {
    globe.anchor.visible = false; stage.showReticle = true;
    const was = app.state; setState('placing'); app.resume = was === 'explore';
    coachPlacement();
  } else {
    stage.place(globe, { fresh: true }); globe.reveal();
  }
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
    enterSurface(v.lat, v.lon, E_MAX);
    return;
  }
  if (!stage.canZoom) return;
  stage.setZoom(stage.zoom + Math.log(f) * 0.3, globe);
  hud.setZoom(stage.zoom, true);
}

// ------------------------------------------------------------------ surface view (flying down to a place)
function sizeSurface() {
  // the terrain table takes the globe's place; keep it a usable size however big the globe is
  // (in the untracked views the camera frames it, so it can simply fill the screen)
  surface.root.scale.setScalar(stage.tracked ? Math.min(1.25, 0.9 / globe.radius) : 2.3); // at most ~1.8 m across in the room
  surface.root.position.y = stage.tracked ? -0.3 : -0.62;
}
/** Swap between globe and surface behind a short flash, like breaking through cloud. */
function swap(toSurface, lat, lon, E) {
  return new Promise((resolve) => hud.flash(() => {
    sizeSurface();
    globe.setVisible(!toSurface);
    app.surface = toSurface;
    document.body.dataset.surface = toSurface ? '1' : '';
    stage.setZoom(0, globe);
    stage.viewOrbit.pitch = toSurface ? 0.72 : 0.12;
    if (toSurface) surface.open(lat, lon, E); else { surface.close(); hud.setDetail(''); detailKey = null; }
    hud.setZoom(0, true);
    resolve();
  }));
}
function enterSurface(lat, lon, E) { return queueTravel(() => (app.surface ? null : _enterSurface(lat, lon, E))); }
async function _enterSurface(lat, lon, E) {
  app.flying = true;
  await swap(true, lat, lon, E);
  app.flying = false;
}
function leaveSurface() { return queueTravel(() => (app.surface && !app.story?.fly ? _leaveSurface() : null)); }
async function _leaveSurface() {
  app.flying = true;
  await swap(false);
  app.flying = false;
}
/** Fly from wherever we are down to a place, ending with the view `E` metres half-wide. */
function flyTo(lat, lon, E, still) { return queueTravel(() => (still() ? _flyTo(lat, lon, E) : null)); }
async function _flyTo(lat, lon, E) {
  app.flying = true;
  surface.prepare(lat, lon, E); // start fetching every image level for the descent now
  if (app.surface) {
    const from = surface.E;
    await tween(0.9, (k) => { surface.E = Math.exp(Math.log(from) + (Math.log(E_MAX) - Math.log(from)) * easeInOut(k)); });
    surface.lat = lat; surface.lon = lon;
  } else {
    if (!(stage.worldLocked && globe.radius > 0.75)) globe.focus(dirFromLatLon(lat, lon), stage.viewCamera, 0.02);
    if (stage.canZoom) { const z0 = stage.zoom; await tween(1.5, (k) => stage.setZoom(z0 + (0.93 - z0) * k * k, globe)); }
    else await tween(0.5, () => {});
    await swap(true, lat, lon, E_MAX);
    surface.prepare(lat, lon, E);
  }
  await tween(3.2, (k) => { surface.E = Math.exp(Math.log(E_MAX) + (Math.log(E) - Math.log(E_MAX)) * easeInOut(k)); });
  surface.unlock();
  app.flying = false;
}
function panSurface(dx, dy) {
  if (app.flying) return;
  const cam = stage.viewCamera;
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0); right.y = 0; right.normalize();
  const fwd = cam.getWorldDirection(new THREE.Vector3()); fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize();
  const mpp = (2.3 * surface.E) / Math.min(innerWidth, innerHeight); // metres per pixel, roughly
  // the ground follows the finger, so the view centre moves the other way
  const wx = -(right.x * dx - fwd.x * dy) * mpp, wz = -(right.z * dx - fwd.z * dy) * mpp;
  surface.panBy(wx, -wz);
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
    else if (hit.type === 'earth') openProbe(hit);
  }
}

function openStory(id) {
  const s = STORIES.find((x) => x.id === id); if (!s) return;
  if (app.state !== 'explore' && app.state !== 'story' && app.state !== 'probe') return;
  if (app.story && app.story.id !== id) audio.play(app.story.sfx.end, 0.5);
  if (app.state === 'explore') app.prevLayer = app.layer;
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
    flyTo(s.fly.lat, s.fly.lon, s.fly.size * 1.35, () => app.story === s); // leave real ground visible around the diorama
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
  audio.voice(s.vo[0]);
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
    text: s.pages[app.page], page: app.page, pages: s.pages.length, links: app.page === s.pages.length - 1 ? s.links : null,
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

function setPage(p) {
  const s = app.story;
  app.page = p;
  audio.voice(s.vo[p]);
  showStory();
}

function panelAction(act) {
  if (app.state === 'probe') return closePanel();
  if (app.state !== 'story') return;
  const s = app.story;
  if (act === 'next') { if (app.page + 1 < s.pages.length) { audio.play(UI_SFX.next, 0.6); setPage(app.page + 1); } else closePanel(); }
  else if (act === 'prev') { if (app.page > 0) { audio.play(UI_SFX.prev, 0.6); setPage(app.page - 1); } }
  else if (act === 'close') closePanel();
}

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
        await tween(0.9, (k) => { surface.E = Math.exp(Math.log(from) + (Math.log(E_MAX) - Math.log(from)) * easeInOut(k)); });
        await _leaveSurface();
        if (item) surface.removeItem(item);
        setDiameter(HOME_DIAMETER, true);
      });
    } else {
      setDiameter(HOME_DIAMETER, true);
    }
    if (app.prevLayer && app.prevLayer !== app.layer) setLayer(app.prevLayer);
  }
  globe.setProbe(null);
  app.view = null;
  setState('explore');
}

function openProbe(hit) {
  if (app.state === 'story') return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = hit;
  globe.setProbe(hit.dir ?? null);
  hud.setMinimised(false);
  setState('probe');
  app.metrics = null;
  showProbe();
  loadMetrics(() => live.probe(hit.lat, hit.lon));
}
function openIss() {
  if (app.state === 'story' || !app.iss) return;
  audio.play(UI_SFX.next, 0.4);
  app.probe = { iss: true }; globe.setProbe(null);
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
  if (app.probe?.iss) return;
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
window.earthar = { app, stage, get globe() { return globe; }, get surface() { return surface; }, enterSurface, leaveSurface, zoomBy, openStory, setLayer, setDiameter, begin, place, closePanel, dirFromLatLon, LAYERS, layerDate };

boot().catch((e) => { console.error(e); hud.setBoot(1, 'Could not load the planet — please reload'); });
