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
