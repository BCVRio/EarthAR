// Live satellite layers draped over the globe. All imagery comes from NASA GIBS
// (Global Imagery Browse Services) as a single equirectangular WMS image — free,
// key-less and CORS-enabled. Omitting TIME returns the most recent product.
const WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';

export const LAYERS = [
  {
    id: 'sun',
    name: 'Day / Night',
    blurb: 'Where the sun is right now. Daylight side shows NASA Blue Marble, the night side shows city lights.',
    source: 'Computed from UTC · NASA Blue Marble / Black Marble',
  },
  {
    id: 'truecolor',
    name: 'Earth today',
    gibs: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
    format: 'image/jpeg',
    daysAgo: 1,
    blurb: 'The planet as the NOAA-20 satellite actually saw it yesterday — real clouds, smoke and storms.',
    source: 'NASA GIBS · VIIRS NOAA-20',
  },
  {
    id: 'sst',
    name: 'Sea temperature',
    gibs: 'GHRSST_L4_MUR_Sea_Surface_Temperature',
    blurb: 'Sea-surface temperature, latest daily analysis.',
    ramp: ['#5b1a8a', '#2447d6', '#19c8e6', '#3ddc6a', '#f6e63a', '#f08a1d', '#c81e1e'],
    range: ['0 °C', '32 °C'],
    source: 'NASA GIBS · GHRSST MUR',
  },
  {
    id: 'ice',
    name: 'Sea ice',
    gibs: 'GHRSST_L4_MUR_Sea_Ice_Concentration',
    blurb: 'Sea-ice concentration around both poles, latest daily analysis.',
    ramp: ['#0b2a6b', '#2f6fd0', '#8fc7f2', '#ffffff'],
    range: ['open water', 'solid ice'],
    source: 'NASA GIBS · GHRSST MUR',
  },
  {
    id: 'ozone',
    name: 'Ozone',
    gibs: 'OMI_Ozone_DOAS_Total_Column',
    blurb: 'Total ozone column measured by the Aura satellite. Gaps are orbits not yet flown.',
    ramp: ['#3b1c8c', '#2a7fd4', '#5fd0a0', '#f3e36b', '#f08a4b'],
    range: ['thin', 'thick'],
    source: 'NASA GIBS · Aura OMI',
  },
  {
    id: 'vegetation',
    name: 'Vegetation',
    gibs: 'MODIS_Terra_NDVI_8Day',
    blurb: 'How green the land is (NDVI), rolling 8-day composite.',
    ramp: ['#d8c9a3', '#a9c56b', '#4f9e3a', '#0f5a1f'],
    range: ['bare', 'dense'],
    source: 'NASA GIBS · Terra MODIS',
  },
  {
    id: 'aerosol',
    name: 'Dust & haze',
    gibs: 'MODIS_Terra_Aerosol_Optical_Depth_3km',
    blurb: 'Airborne dust, smoke and haze (aerosol optical depth) from today’s passes.',
    ramp: ['#fff7c2', '#f7c04a', '#e2702a', '#8f1d14'],
    range: ['clear', 'thick'],
    source: 'NASA GIBS · Terra MODIS',
  },
  {
    id: 'rain',
    name: 'Rain now',
    gibs: 'IMERG_Precipitation_Rate',
    blurb: 'Where it is raining and snowing, from the international GPM satellite constellation.',
    ramp: ['#1f7a1f', '#7fd13b', '#f5e94a', '#f08a1d', '#c81e1e'],
    range: ['light', 'heavy'],
    source: 'NASA GIBS · GPM IMERG',
  },
  {
    id: 'fires',
    name: 'Fires',
    gibs: 'MODIS_Terra_Thermal_Anomalies_All',
    blurb: 'Every fire and hot spot the Terra satellite detected on its latest passes.',
    ramp: ['#ff9a3a', '#ff5a1f'],
    range: ['each dot', 'a detection'],
    source: 'NASA GIBS · Terra MODIS',
  },
  {
    id: 'co',
    name: 'Carbon monoxide',
    gibs: 'AIRS_L3_Carbon_Monoxide_500hPa_Volume_Mixing_Ratio_Daily_Day',
    blurb: 'Carbon monoxide in the mid-atmosphere: the drifting plumes of fires and industry.',
    ramp: ['#fff7c2', '#f7c04a', '#e2702a', '#8f1d14'],
    range: ['low', 'high'],
    source: 'NASA GIBS · Aqua AIRS',
  },
  {
    id: 'chlorophyll',
    name: 'Ocean life',
    gibs: 'MODIS_Aqua_L2_Chlorophyll_A',
    blurb: 'Chlorophyll in surface water: blooms of the plankton that feed the oceans and make much of our oxygen.',
    ramp: ['#3b1c8c', '#2a7fd4', '#3ddc6a', '#f6e63a', '#c81e1e'],
    range: ['sparse', 'blooming'],
    source: 'NASA GIBS · Aqua MODIS',
  },
];

export function layerById(id) {
  return LAYERS.find((l) => l.id === id) || LAYERS[0];
}

export function layerDate(layer) {
  if (layer.daysAgo === undefined) return null;
  const d = new Date(Date.now() - layer.daysAgo * 864e5);
  return d.toISOString().slice(0, 10);
}

export function layerUrl(layer, width = 2048) {
  if (!layer.gibs) return null;
  const p = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.3.0', LAYERS: layer.gibs, STYLES: '',
    FORMAT: layer.format || 'image/png', TRANSPARENT: 'true', CRS: 'EPSG:4326',
    BBOX: '-90,-180,90,180', WIDTH: String(width), HEIGHT: String(width / 2),
  });
  const t = layerDate(layer);
  if (t) p.set('TIME', t);
  return `${WMS}?${p}`;
}

/** Base map used for close-up detail when no data layer is selected. */
export const BASE_DETAIL = { id: 'base', gibs: 'BlueMarble_ShadedRelief_Bathymetry', format: 'image/jpeg' };

/** Same layer, but only for a lat/lon box, so the pixels go where the viewer is looking. */
export function regionUrl(layer, box, size = 1536) {
  const p = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.3.0', LAYERS: layer.gibs, STYLES: '',
    FORMAT: layer.format || 'image/png', TRANSPARENT: 'true', CRS: 'EPSG:4326',
    BBOX: `${box.lat0},${box.lon0},${box.lat1},${box.lon1}`,
    WIDTH: String(size), HEIGHT: String(Math.round(size * (box.lat1 - box.lat0) / (box.lon1 - box.lon0))),
  });
  const t = layerDate(layer);
  if (t) p.set('TIME', t);
  return `${WMS}?${p}`;
}

/**
 * Pick a snapped box around a view centre. Snapping keeps requests cacheable and
 * stops a refetch on every small movement. Returns null when the view is too wide
 * for a regional patch to add anything over the global image.
 */
export function detailBox(lat, lon, altitude, fovDeg) {
  if (altitude > 1.1) return null;
  const visible = Math.atan(Math.tan((fovDeg * Math.PI) / 360) * altitude) * (180 / Math.PI); // half-angle on the surface
  const half = [3, 6, 12, 24, 45].find((h) => h >= visible * 1.5) ?? 45;
  const step = half / 2;
  const cLat = Math.max(-90 + half, Math.min(90 - half, Math.round(lat / step) * step));
  const cLon = Math.max(-180 + half, Math.min(180 - half, Math.round(lon / step) * step));
  return { lat0: cLat - half, lat1: cLat + half, lon0: cLon - half, lon1: cLon + half, half };
}
