// Live satellite positions. Orbital elements come from CelesTrak (public, keyless,
// CORS-enabled) and are propagated in the browser with SGP4, so after one small
// download every satellite's position is computed locally for the current instant.
//
// CelesTrak asks clients not to re-fetch a group more than once every two hours;
// elements are cached in localStorage for six.
import * as sat from 'satellite.js';

const GROUPS = [
  { id: 'resource', label: 'Earth-observation satellite', color: '#7fe8ff' },
  { id: 'weather', label: 'Weather satellite', color: '#ffd27a' },
];
const TTL = 6 * 3600e3;

// The spacecraft behind this globe's own layers, plus a few landmark missions.
const NOTABLE = [
  [/^AQUA$/, 'NASA’s Aqua. The sea temperature, ocean life and carbon monoxide layers on this globe come from its instruments.'],
  [/^AURA$/, 'NASA’s Aura. Its OMI instrument measures the ozone layer shown on this globe.'],
  [/^TERRA$/, 'NASA’s Terra. The fires, vegetation and dust layers on this globe come from its MODIS instrument.'],
  [/^NOAA 20/, 'NOAA-20. The “Earth today” picture of the planet on this globe is stitched from its passes.'],
  [/^SUOMI NPP/, 'Suomi NPP. A weather and climate satellite that images the whole Earth twice a day, including city lights at night.'],
  [/^GPM-CORE/, 'The GPM Core Observatory. It anchors the constellation behind the “Rain now” layer.'],
  [/^LANDSAT 9/, 'Landsat 9. The latest in a line of satellites that have recorded changes to Earth’s land since 1972.'],
  [/^SENTINEL-2C/, 'Sentinel-2C. One of Europe’s Copernicus satellites, photographing all land in colour every few days.'],
  [/^SENTINEL-6A/, 'Sentinel-6 Michael Freilich. It measures the height of the global ocean to within a few centimetres.'],
  [/^ICESAT-2/, 'ICESat-2. It fires a laser at the ice sheets to measure how fast they are thinning.'],
  [/^SWOT$/, 'SWOT. It surveys the water in nearly all of Earth’s rivers, lakes and oceans.'],
  [/^SENTINEL-5P/, 'Sentinel-5P. It maps air pollution, including nitrogen dioxide and methane, around the world every day.'],
];

let fleet = null;
let snapshotUsed = false;
/** True when the live feed was unreachable and stored orbits are being used. */
export const usingSnapshot = () => snapshotUsed;

async function loadGroup(g) {
  const key = `earthxr:sats:${g.id}`;
  try {
    const hit = JSON.parse(localStorage.getItem(key));
    if (hit && Date.now() - hit.t < TTL) return hit.v;
  } catch { /* no cache */ }
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g.id}&FORMAT=json`, { signal: ctl.signal });
    if (!res.ok) throw new Error(String(res.status));
    const v = await res.json();
    try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch { /* full */ }
    return v;
  } catch (e) {
    try { const stale = JSON.parse(localStorage.getItem(key)); if (stale) return stale.v; } catch { /* none */ }
    // Last resort: a snapshot of the orbits shipped with the app. Orbits change slowly,
    // so positions from it are approximate rather than wrong, and it is labelled as such.
    const res = await fetch(`assets/data/sats-${g.id}.json`);
    if (!res.ok) throw e;
    snapshotUsed = true;
    return res.json();
  } finally { clearTimeout(timer); }
}

/**
 * The Starlink constellation: thousands of satellites, so it is only fetched when asked for,
 * in the compact two-line format, and thinned to at most `max` evenly spread satellites.
 * Resolves to { recs, total } (total = how many are in orbit); rejects if the feed is unreachable.
 */
let starlink = null;
/** '19074A' (international designator) -> { year: 2019, launch: 74 } */
function launchOf(intl) {
  const m = /^(\d\d)(\d{3})/.exec(intl ?? ''); if (!m) return {};
  const yy = +m[1]; return { year: yy < 57 ? 2000 + yy : 1900 + yy, launch: +m[2] };
}

/**
 * Which close-up model suits a satellite. The models show the family of spacecraft (its general shape),
 * not the exact one. Returns { kind, what } where `what` names the family in plain words.
 */
export function modelFor(s, altitude = 0) {
  const n = s.name.toUpperCase();
  if (s.starlink) return { kind: 'starlink', what: 'a Starlink satellite: a flat body with one tall solar panel' };
  if (/^METEOSAT[- ]?(8|9|10|11)\b|^FENGYUN 2|^SCD \d/.test(n)) return { kind: 'drum', what: 'a spinning drum-shaped satellite, covered in solar cells' };
  if (altitude > 20000) return { kind: 'geo', what: 'a geostationary satellite, parked high above one spot on the equator' };
  if (/SENTINEL-1|RADARSAT|TERRASAR|TANDEM-X|COSMO-SKYMED|^CSG-|ALOS|KOMPSAT-5|GAOFEN-3\b|GAOFEN-12|BIOMASS|NISAR|SAOCOM|RISAT|ICEYE|CAPELLA|UMBRA|PAZ\b|SMAP/.test(n)) return { kind: 'radar', what: 'a radar satellite: its long flat antenna sees through cloud and darkness' };
  if (/SENTINEL-6|JASON|SWOT|SARAL|HAIYANG-2|CRYOSAT/.test(n)) return { kind: 'altimeter', what: 'an ocean-height satellite: it bounces radar off the sea to measure its level' };
  if (/FLOCK|DOVE|LEMUR|CUBESAT|NEMO-HD|SRMSAT|TECHSAT|TUBSAT|KENT RIDGE|CARBONITE|SPIRE/.test(n)) return { kind: 'cubesat', what: 'a small satellite, from shoebox to suitcase size' };
  if (s.group.id === 'weather') return { kind: 'weather', what: 'a polar-orbiting weather satellite' };
  return { kind: 'eo', what: 'an Earth-imaging satellite: a telescope pointed at the ground' };
}
export async function loadStarlink(max = 4000) {
  if (starlink) return starlink;
  const key = 'earthxr:starlink'; let text = null;
  try { const hit = JSON.parse(localStorage.getItem(key)); if (hit && Date.now() - hit.t < TTL) text = hit.v; } catch { /* no cache */ }
  if (!text) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 25000);
    try {
      const res = await fetch('https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle', { signal: ctl.signal });
      if (!res.ok) throw new Error(String(res.status));
      text = await res.text();
      try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: text })); } catch { /* too big for this browser's storage: fetched again next visit */ }
    } finally { clearTimeout(timer); }
  }
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean); const all = [];
  const group = { id: 'starlink', label: 'Starlink internet satellite', color: '#dfe9ff' };
  for (let i = 0; i + 2 < lines.length + 1; i += 3) {
    if (!lines[i + 1]?.startsWith('1 ') || !lines[i + 2]?.startsWith('2 ')) continue;
    try { const rec = sat.twoline2satrec(lines[i + 1], lines[i + 2]); if (!rec.error) all.push({ rec, name: lines[i].trim(), intl: lines[i + 1].slice(9, 17).trim() }); } catch { /* skip a bad entry */ }
  }
  if (!all.length) throw new Error('empty');
  const step = Math.max(1, all.length / max); const recs = [];
  const items = [];
  for (let i = 0; i < all.length && recs.length < max; i += step) { const a = all[Math.floor(i)]; recs.push(a.rec); items.push({ name: a.name, id: a.rec.satnum, rec: a.rec, group, note: null, periodMin: (2 * Math.PI) / a.rec.no, starlink: launchOf(a.intl), inclination: (a.rec.inclo * 180) / Math.PI }); }
  starlink = { recs, items, total: all.length };
  return starlink;
}
/** Fill out[3i..] with lat, lon, altitude (km) for recs[from..to) at a time. */
export function locateMany(recs, date, out, from = 0, to = recs.length) {
  const gmst = sat.gstime(date);
  for (let i = from; i < to; i++) {
    const pv = sat.propagate(recs[i], date);
    if (!pv?.position || Number.isNaN(pv.position.x)) { out[i * 3 + 2] = -1; continue; }
    const g = sat.eciToGeodetic(pv.position, gmst);
    out[i * 3] = (g.latitude * 180) / Math.PI; out[i * 3 + 1] = (g.longitude * 180) / Math.PI; out[i * 3 + 2] = g.height;
  }
}

/** Load the fleet once. Resolves to an array of satellites (possibly empty if the feed is down). */
export async function loadFleet() {
  if (fleet) return fleet;
  const out = []; const seen = new Set();
  const results = await Promise.allSettled(GROUPS.map(loadGroup));
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    for (const omm of r.value) {
      if (seen.has(omm.NORAD_CAT_ID)) continue;
      seen.add(omm.NORAD_CAT_ID);
      let rec; try { rec = sat.json2satrec(omm); } catch { continue; }
      const note = NOTABLE.find(([re]) => re.test(omm.OBJECT_NAME));
      out.push({ name: omm.OBJECT_NAME, id: omm.NORAD_CAT_ID, rec, group: GROUPS[i], note: note?.[1] ?? null, periodMin: (2 * Math.PI) / rec.no });
    }
  });
  fleet = out;
  return out;
}

/** Position of one satellite at a time: { lat, lon, altitude (km), speed (km/h) } or null if it cannot be computed. */
export function locate(s, date = new Date()) {
  const pv = sat.propagate(s.rec, date);
  if (!pv?.position || Number.isNaN(pv.position.x)) return null;
  const g = sat.eciToGeodetic(pv.position, sat.gstime(date));
  const v = pv.velocity;
  return { lat: (g.latitude * 180) / Math.PI, lon: (g.longitude * 180) / Math.PI, altitude: g.height, speed: Math.hypot(v.x, v.y, v.z) * 3600 };
}

/** Where a satellite will pass over during its next orbit, as [{ lat, lon, altitude }]. */
export function track(s, date = new Date(), points = 120) {
  const out = [];
  const span = Math.min(s.periodMin, 1500) * 60e3;
  for (let i = 0; i <= points; i++) {
    const p = locate(s, new Date(date.getTime() + (span * i) / points));
    if (p) out.push(p);
  }
  return out;
}
