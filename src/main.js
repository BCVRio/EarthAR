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

const stage = new Stage(document.querySelector('#gl'), document.querySelector('#cam'), document.querySelector('#hud'), document.querySelector('#feed'));
const audio = new AudioManager();
const app = { state: 'boot', layer: 'sun', story: null, page: 0, events: [], view: null, metricsToken: 0, layerToken: 0 };
let globe, modes, spatial;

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
    PROFILE.originalScene ? loadEarthModel('assets/earth.glb', (e) => { if (e.total) hud.setBoot(0.05 + 0.8 * (e.loaded / e.total)); }) : null,
    tex(`assets/earth/day${PROFILE.baseSuffix}.jpg`), tex(`assets/earth/night${PROFILE.baseSuffix}.jpg`), detectModes(),
    document.fonts?.load('600 40px "Chakra Petch"').catch(() => {}),
  ]);
  modes = m;
  globe = new Globe(model, { day, night });
  globe.anchor.visible = false;
  stage.scene.add(globe.anchor);
  spatial = new SpatialPanel(stage, globe, { story: openStory, layer: setLayer, panel: panelAction, begin, place, scale: (f) => setDiameter(globe.radius * 2 * f) });
  stage.onFrame((dt) => { globe.update(dt, stage.viewCamera); spatial.update(dt); updateDetail(dt); });
  setDiameter(0.5, true);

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
      const k = 0.006 * (stage.canZoom ? Math.max(0.03, stage.zoomFactor) : 1); // finer control when close
      if (stage.mode === 'viewer' && app.state !== 'story' && stage.zoom < 0.2) { globe.rotateBy(dx * k, 0, stage.viewCamera); stage.orbitViewer(0, dy * 0.004); }
      else globe.rotateBy(dx * k, dy * k, stage.viewCamera);
    },
    // pinch / wheel: move in for detail where the device is not tracked, resize the globe in tracked AR
    scale: (f) => (stage.canZoom ? zoomBy(f) : setDiameter(globe.radius * 2 * f)),
    tap: (x, y) => handlePick(stage.rayFromScreen(x, y)),
  });
  stage.on('xrselect', (ray) => { if (!spatial.handleSelect(ray)) handlePick(ray); });
  stage.on('grabrotate', (dx, dy) => globe.rotateBy(dx, dy, stage.viewCamera));
  stage.on('grabscale', (f) => setDiameter(globe.radius * 2 * f));
  stage.on('sessionend', () => { audio.stopAll(); location.reload(); });

  refreshEvents();
  setInterval(refreshEvents, 10 * 60e3);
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
    hud.setPrompt('Point at the floor or a table');
    setState('placing');
  } else {
    place();
  }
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
  setState('placed');
}

function begin() {
  audio.play(UI_SFX.begin);
  globe.showBeacons(true);
  globe.showEvents(true);
  for (const s of STORIES) if (s.upgrade) globe.loadUpgrade(s);
  setLayer(app.layer);
  setState('explore');
}

function reset() {
  audio.play(UI_SFX.reset, 0.6);
  if (app.state === 'story' || app.state === 'probe') closePanel(true);
  if (stage.tracked) {
    globe.anchor.visible = false; stage.showReticle = true;
    hud.setPrompt('Point at the floor or a table');
    const was = app.state; setState('placing'); app.resume = was === 'explore';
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
  if (!globe?.anchor.visible) return;
  stage.setZoom(stage.zoom + Math.log(f) * 0.3, globe);
  hud.setZoom(stage.zoom);
}

let detailKey = null, detailTimer = 0, detailToken = 0;
/** When the viewer is close, fetch the current layer at high resolution for just the area in view. */
function updateDetail(dt) {
  detailTimer -= dt;
  if (detailTimer > 0 || !globe?.anchor.visible || !['explore', 'story', 'probe'].includes(app.state)) return;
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
function updateVitals() { if (globe) { hud.setVitals(live.countEvents(app.events), globe.sun); spatial?.markDirty(); } }

// ------------------------------------------------------------------ stories + probe
function handlePick(ray) {
  if (!globe?.anchor.visible) return;
  if (app.state === 'explore' || app.state === 'probe' || app.state === 'story') {
    const hit = globe.pick(ray, { beacons: true, earth: app.state !== 'story' });
    if (!hit) return;
    if (hit.type === 'story') openStory(hit.id);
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
  globe.enterStory(id);
  // world-locked and bigger than arm's reach: the viewer walks to the story instead of the globe turning to them
  if (!(stage.worldLocked && globe.radius > 0.75)) globe.focusStory(id, stage.viewCamera);
  if (s.layer && s.layer !== app.layer) setLayer(s.layer);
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
    kicker: `Story · ${s.geo.place}`, title: s.title, color: s.color,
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
    app.story = null;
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
  globe.setProbe(hit.dir);
  hud.setMinimised(false);
  setState('probe');
  app.metrics = null;
  showProbe();
  loadMetrics(() => live.probe(hit.lat, hit.lon));
}
function showProbe(metrics) {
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
window.earthar = { app, stage, get globe() { return globe; }, openStory, setLayer, setDiameter, begin, place, closePanel, dirFromLatLon, LAYERS, layerDate };

boot().catch((e) => { console.error(e); hud.setBoot(1, 'Could not load the planet — please reload'); });
