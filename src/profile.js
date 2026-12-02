// Rendering profile. "lite" is for low-power AR glasses (Snap Specs and similar),
// where the full scene is too heavy: it skips the recovered 284-mesh original scene,
// uses 10k-triangle dioramas and 2K base maps, renders at 1x without antialiasing,
// and asks NASA for smaller images.
//
// Chosen once at load:  ?lite=1 forces it on (and is remembered), ?lite=0 turns it
// off, otherwise it is switched on for devices that identify as Spectacles or as an
// older Quest headset, or that report very little memory.
const q = new URLSearchParams(location.search);
const KEY = 'earthxr:lite';
let stored = null;
try {
  if (q.has('lite')) localStorage.setItem(KEY, q.get('lite') === '0' ? '0' : '1');
  stored = localStorage.getItem(KEY);
} catch { /* storage blocked */ }

const ua = navigator.userAgent || '';
const looksLikeGlasses = /Spectacles|SnapOS|Snap OS/i.test(ua);
const olderHeadset = /Quest 2\b|Quest Pro|Quest\)/i.test(ua) && !/Quest 3/i.test(ua); // previous-generation chips
const lowMemory = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
const lite = q.has('lite') ? q.get('lite') !== '0' : stored !== null ? stored === '1' : looksLikeGlasses || olderHeadset || lowMemory;

export const PROFILE = lite
  ? { lite: true, pixelRatio: 1, antialias: false, environment: false, originalScene: false, sphere: [64, 32], baseSuffix: '-2k', layerWidth: 1024, patchSize: 768, xrScale: 0.8, anisotropy: 2, rings: false }
  : { lite: false, pixelRatio: 2, antialias: true, environment: true, originalScene: true, sphere: [160, 80], baseSuffix: '', layerWidth: 2048, patchSize: 1536, xrScale: 1, anisotropy: 8, rings: true };
