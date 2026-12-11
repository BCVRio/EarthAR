// Real-time environmental data. Every source here is free, needs no API key and
// sends CORS headers, so the experience stays a static site with no backend.
//   Open-Meteo  – weather, air quality (CAMS) and marine models  https://open-meteo.com
//   NASA EONET  – open natural events (wildfires, storms, volcanoes, ice)
//   USGS        – earthquakes, past 24 h
const cache = new Map();

// Responses are cached in memory and mirrored to localStorage, so a feed that is
// briefly down or rate-limited falls back to the last good reading (with its own
// timestamp) instead of an empty panel.
const store = {
  get(url) { try { return JSON.parse(localStorage.getItem(`earthar:${url}`)); } catch { return null; } },
  set(url, e) { try { localStorage.setItem(`earthar:${url}`, JSON.stringify(e)); } catch { /* storage full or blocked */ } },
};

async function getJSON(url, ttlMs = 10 * 60e3, timeoutMs = 15000) {
  const hit = cache.get(url) ?? store.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
    const v = await res.json();
    const entry = { t: Date.now(), v };
    cache.set(url, entry);
    if (JSON.stringify(v).length < 200000) store.set(url, entry);
    return v;
  } catch (e) {
    if (hit && Date.now() - hit.t < 24 * 3600e3) return hit.v; // stale but real
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const q = (o) => new URLSearchParams(o).toString();
const r = (n, d = 1) => (n === null || n === undefined || Number.isNaN(n) ? null : Number(n).toFixed(d));

export async function weather(lat, lon) {
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q({
    latitude: lat, longitude: lon,
    current: 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m,soil_moisture_0_to_1cm,is_day,shortwave_radiation,cloud_cover',
    daily: 'precipitation_sum,uv_index_max,temperature_2m_max', past_days: 30, forecast_days: 1, timezone: 'UTC',
  })}`);
  const rain = j.daily?.precipitation_sum ?? [];
  const sum = (a) => a.reduce((s, x) => s + (x ?? 0), 0);
  return {
    time: j.current.time, ...j.current,
    rain7: sum(rain.slice(-8, -1)), rain30: sum(rain.slice(0, -1)),
    uvMax: j.daily?.uv_index_max?.at(-1) ?? null, elevation: j.elevation,
  };
}

export async function air(lat, lon) {
  const j = await getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?${q({
    latitude: lat, longitude: lon, current: 'us_aqi,pm2_5,pm10,dust,uv_index,ozone,nitrogen_dioxide,aerosol_optical_depth,methane', timezone: 'UTC',
  })}`);
  return { time: j.current.time, ...j.current };
}

export async function marine(lat, lon) {
  const j = await getJSON(`https://marine-api.open-meteo.com/v1/marine?${q({
    latitude: lat, longitude: lon, current: 'sea_surface_temperature,ocean_current_velocity,ocean_current_direction,wave_height', timezone: 'UTC',
  })}`);
  return { time: j.current.time, ...j.current };
}

const EVENT_STYLE = {
  wildfires: { label: 'Wildfires', color: '#ff7a2f' },
  severeStorms: { label: 'Severe storms', color: '#9fd8ff' },
  volcanoes: { label: 'Volcanoes', color: '#ff3d5a' },
  seaLakeIce: { label: 'Icebergs', color: '#c9f6ff' },
  earthquakes: { label: 'Earthquakes', color: '#ffe45c' },
};
export const eventStyle = (cat) => EVENT_STYLE[cat] || { label: cat, color: '#ffffff' };

/** Open natural events worldwide: [{ id, title, cat, lat, lon, time, mag }] */
export async function events() {
  const out = [];
  const [eonet, usgs] = await Promise.allSettled([
    getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&limit=500', 15 * 60e3, 25000),
    getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson', 5 * 60e3),
  ]);
  if (eonet.status === 'fulfilled') {
    for (const e of eonet.value.events ?? []) {
      const g = e.geometry?.at(-1);
      if (!g || g.type !== 'Point') continue;
      out.push({ id: e.id, title: e.title, cat: e.categories?.[0]?.id ?? 'other', lon: g.coordinates[0], lat: g.coordinates[1], time: g.date, mag: g.magnitudeValue ?? null, unit: g.magnitudeUnit ?? '' });
    }
  }
  if (usgs.status === 'fulfilled') {
    for (const f of usgs.value.features ?? []) {
      out.push({ id: f.id, title: f.properties.title, cat: 'earthquakes', lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], time: new Date(f.properties.time).toISOString(), mag: f.properties.mag, unit: 'M' });
    }
  }
  out.failed = [eonet, usgs].filter((x) => x.status === 'rejected').length;
  out.eonetOk = eonet.status === 'fulfilled';
  return out;
}

export function countEvents(list) {
  const c = {};
  for (const e of list) c[e.cat] = (c[e.cat] || 0) + 1;
  return c;
}

const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const aqiWord = (a) => (a == null ? '' : a <= 50 ? 'good' : a <= 100 ? 'moderate' : a <= 150 ? 'unhealthy for some' : a <= 200 ? 'unhealthy' : a <= 300 ? 'very unhealthy' : 'hazardous');
const uvWord = (u) => (u == null ? '' : u < 3 ? 'low' : u < 6 ? 'moderate' : u < 8 ? 'high' : u < 11 ? 'very high' : 'extreme');
const tile = (label, value, unit, note, tone) => ({ label, value: value ?? '—', unit: value == null ? '' : unit, note, tone });

/** Live conditions at any point on Earth (used by the tap-to-probe tool). */
export async function probe(lat, lon) {
  const [w, a, m] = await Promise.allSettled([weather(lat, lon), air(lat, lon), marine(lat, lon)]);
  const tiles = [];
  let time = null;
  if (w.status === 'fulfilled') {
    const v = w.value; time = v.time;
    tiles.push(tile('Air temperature', r(v.temperature_2m), '°C', `${v.is_day ? 'daytime' : 'night'} · humidity ${r(v.relative_humidity_2m, 0)} %`));
    tiles.push(tile('Wind', r(v.wind_speed_10m, 0), 'km/h', `from the ${compass(v.wind_direction_10m)}`));
    tiles.push(tile('Rain, last 7 days', r(v.rain7), 'mm', `${r(v.rain30, 0)} mm in 30 days`));
  }
  if (a.status === 'fulfilled') {
    const v = a.value; time ??= v.time;
    tiles.push(tile('Air quality', r(v.us_aqi, 0), 'US AQI', `${aqiWord(v.us_aqi)} · PM2.5 ${r(v.pm2_5)} µg/m³`, v.us_aqi > 100 ? 'warn' : undefined));
    tiles.push(tile('UV index', r(v.uv_index), '', uvWord(v.uv_index), v.uv_index >= 8 ? 'warn' : undefined));
  }
  if (m.status === 'fulfilled' && m.value.sea_surface_temperature != null) {
    const v = m.value;
    tiles.push(tile('Sea surface', r(v.sea_surface_temperature), '°C', `waves ${r(v.wave_height)} m`));
  } else if (story.id === 'mangroves') {
    const [m, w] = await Promise.all([grab(marine, 21.6, 89.6), grab(weather, lat, lon)]);
    if (m) tiles.push(tile('Bay of Bengal', r(m.sea_surface_temperature), '°C', `waves ${r(m.wave_height)} m at the forest’s edge`));
    if (w) {
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`, w.wind_speed_10m > 60 ? 'warn' : undefined));
      tiles.push(tile('Rain, last 7 days', r(w.rain7, 0), 'mm', place));
    }
    footnote = 'Today’s conditions at the seaward edge of the Sundarbans. Cyclones here are most likely in May and in October and November.';
  } else if (story.id === 'whales') {
    const [m, w] = await Promise.all([grab(marine, -54.2, -36.35), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Sea surface', r(m.sea_surface_temperature), '°C', 'the cold water krill depend on'));
      tiles.push(tile('Wave height', r(m.wave_height), 'm', 'off Cumberland Bay'));
    }
    if (w) tiles.push(tile('Air at Grytviken', r(w.temperature_2m), '°C', `wind ${r(w.wind_speed_10m, 0)} km/h from the ${compass(w.wind_direction_10m)}`));
    footnote = 'Whales cannot be counted live; these are today’s conditions on their feeding grounds.';
  } else if (story.id === 'kelp') {
    const [m, w] = await Promise.all([grab(marine, 36.65, -121.95), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Water today', r(m.sea_surface_temperature), '°C', m.sea_surface_temperature > 17 ? 'warmer than giant kelp likes' : 'cool, as giant kelp likes', m.sea_surface_temperature > 17 ? 'warn' : undefined));
      tiles.push(tile('Swell on the kelp', r(m.wave_height), 'm', 'big winter swells tear kelp loose'));
    }
    if (w) tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', `wind ${r(w.wind_speed_10m, 0)} km/h`));
    footnote = 'Sea temperature comes from a coarse ocean model, not a buoy in the bay.';
  } else if (story.id === 'methane') {
    const [a, w] = await Promise.all([grab(air, lat, lon), grab(weather, lat, lon)]);
    // micrograms per cubic metre to parts per billion (methane, 16.04 g/mol, at 25 °C and sea-level pressure)
    if (a) tiles.push(tile('Methane, modelled', a.methane == null ? null : r(a.methane * 24.45 / 16.04, 0), 'ppb', 'regional model value, not a leak reading'));
    if (w) tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `a plume would drift to the ${compass((w.wind_direction_10m + 180) % 360)}`));
    if (a) tiles.push(tile('Nitrogen dioxide', r(a.nitrogen_dioxide, 0), 'µg/m³', 'from engines and flares'));
    footnote = 'The methane figure is a forecast-model value on a grid about 45 km wide. It cannot show single leaks; satellites do that.';
  }
  return { tiles, time, source: 'Open-Meteo (ECMWF / CAMS models)', failed: tiles.length === 0 };
}

/** Live tiles for one of the six stories. */
export async function storyMetrics(story, eventList = []) {
  const { lat, lon, place } = story.geo;
  const tiles = [];
  let time = null;
  let footnote = '';
  const grab = async (fn, ...args) => { try { const v = await fn(...args); time ??= v.time; return v; } catch { return null; } };

  if (story.id === 'iceberg') {
    const [pole, sval] = await Promise.all([grab(weather, 88, 0), grab(weather, 78.22, 15.65)]);
    if (pole) tiles.push(tile('Near the North Pole', r(pole.temperature_2m), '°C', `wind ${r(pole.wind_speed_10m, 0)} km/h`, pole.temperature_2m > 0 ? 'warn' : undefined));
    if (sval) tiles.push(tile('Svalbard (78° N)', r(sval.temperature_2m), '°C', sval.temperature_2m > 0 ? 'above freezing' : 'below freezing', sval.temperature_2m > 0 ? 'warn' : undefined));
    const bergs = eventList.filter((e) => e.cat === 'seaLakeIce').length;
    tiles.push(tile('Tracked icebergs', eventList.eonetOk ? String(bergs) : null, '', eventList.eonetOk ? 'drifting now · NASA EONET' : 'NASA event feed is offline'));
    footnote = 'Globe layer: sea-ice concentration from the latest daily satellite analysis.';
  } else if (story.id === 'coral') {
    const [m, a] = await Promise.all([grab(marine, lat, lon), grab(air, lat, lon)]);
    if (m) {
      const threshold = 29.5; // ≈ local max monthly mean (28.5 °C) + 1 °C, the NOAA Coral Reef Watch bleaching threshold
      const d = m.sea_surface_temperature - threshold;
      tiles.push(tile('Sea surface, reef', r(m.sea_surface_temperature), '°C', place));
      tiles.push(tile('Bleaching threshold', `${d >= 0 ? '+' : '−'}${r(Math.abs(d))}`, '°C', d >= 0 ? 'over the ~29.5 °C stress line' : 'under the ~29.5 °C stress line', d >= 0 ? 'warn' : undefined));
    }
    if (a) tiles.push(tile('UV index', r(a.uv_index), '', uvWord(a.uv_index), a.uv_index >= 8 ? 'warn' : undefined));
    footnote = 'Stress line ≈ warmest-month average + 1 °C (NOAA Coral Reef Watch method, approximate for the central reef).';
  } else if (story.id === 'jungle') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', `${place} · humidity ${r(w.relative_humidity_2m, 0)} %`));
      tiles.push(tile('Rain, last 30 days', r(w.rain30, 0), 'mm', `${r(w.rain7, 0)} mm in the last 7`));
      tiles.push(tile('Topsoil moisture', r(w.soil_moisture_0_to_1cm * 100, 0), '%', 'volumetric, 0–1 cm'));
    }
    const fires = eventList.filter((e) => e.cat === 'wildfires');
    tiles.push(tile('Wildfires burning', eventList.eonetOk ? String(fires.length) : null, '', eventList.eonetOk ? 'tracked worldwide · NASA EONET' : 'NASA event feed is offline', fires.length ? 'warn' : undefined));
    footnote = 'Globe layer: vegetation greenness (NDVI). Orange points are fires being tracked right now.';
  } else if (story.id === 'desert') {
    const [w, a] = await Promise.all([grab(weather, lat, lon), grab(air, lat, lon)]);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Rain, last 30 days', r(w.rain30), 'mm', `topsoil moisture ${r(w.soil_moisture_0_to_1cm * 100, 0)} %`, w.rain30 < 5 ? 'warn' : undefined));
    }
    if (a) tiles.push(tile('Airborne dust', r(a.dust, 0), 'µg/m³', `US AQI ${r(a.us_aqi, 0)} · ${aqiWord(a.us_aqi)}`, a.dust > 150 ? 'warn' : undefined));
    footnote = 'Globe layer: dust and haze in the air (aerosol optical depth) from today’s satellite passes.';
  } else if (story.id === 'ozone') {
    const [a, w] = await Promise.all([grab(air, lat, lon), grab(weather, lat, lon)]);
    if (a) tiles.push(tile('UV index now', r(a.uv_index), '', `${place} · ${uvWord(a.uv_index)}`, a.uv_index >= 8 ? 'warn' : undefined));
    if (w) tiles.push(tile('UV peak today', r(w.uvMax), '', uvWord(w.uvMax), w.uvMax >= 8 ? 'warn' : undefined));
    const yrs = (Date.now() - Date.UTC(1987, 8, 16)) / (365.2425 * 864e5);
    tiles.push(tile('Montreal Protocol', r(yrs, 1), 'years', 'of global action, signed 16 Sep 1987'));
    footnote = 'Globe layer: total ozone column measured by NASA’s Aura satellite. The hole opens over Antarctica each southern spring.';
  } else if (story.id === 'trash') {
    const m = await grab(marine, lat, lon);
    if (m) {
      tiles.push(tile('Gyre current', r(m.ocean_current_velocity), 'km/h', `flowing ${compass(m.ocean_current_direction)} · ${place}`));
      tiles.push(tile('Wave height', r(m.wave_height), 'm', 'mixes plastic below the surface'));
      tiles.push(tile('Sea surface', r(m.sea_surface_temperature), '°C', 'at the patch'));
    }
    footnote = 'No live sensor network tracks the plastic itself — these are the currents that gather it, right now.';
  }
  if (story.id === 'wildfire') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Humidity', r(w.relative_humidity_2m, 0), '%', w.relative_humidity_2m < 25 ? 'very dry air: fire spreads easily' : 'moisture in the air slows fire', w.relative_humidity_2m < 25 ? 'warn' : undefined));
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`, w.wind_speed_10m > 40 ? 'warn' : undefined));
    }
    const fires = eventList.filter((e) => e.cat === 'wildfires');
    tiles.push(tile('Wildfires burning', eventList.eonetOk ? String(fires.length) : null, '', eventList.eonetOk ? 'tracked worldwide · NASA EONET' : 'NASA event feed is offline', fires.length ? 'warn' : undefined));
    footnote = 'Heat, dry air and wind are what turn a spark into a firestorm. These are the conditions in Paradise right now.';
  } else if (story.id === 'sealevel') {
    const [m, w] = await Promise.all([grab(marine, lat, lon), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Sea surface', r(m.sea_surface_temperature), '°C', 'warm water takes up more room'));
      tiles.push(tile('Wave height', r(m.wave_height), 'm', `around ${place}`));
    }
    if (w) tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', `rain, last 7 days: ${r(w.rain7, 0)} mm`));
    footnote = 'Sea level itself changes too slowly to watch live; these are today’s conditions on the water around Malé.';
  } else if (story.id === 'air') {
    const a = await grab(air, lat, lon);
    if (a) {
      tiles.push(tile('Air quality', r(a.us_aqi, 0), 'US AQI', aqiWord(a.us_aqi), a.us_aqi > 100 ? 'warn' : undefined));
      tiles.push(tile('Fine particles', r(a.pm2_5, 0), 'µg/m³', `PM2.5 · WHO daily guideline is 15`, a.pm2_5 > 15 ? 'warn' : undefined));
      tiles.push(tile('Nitrogen dioxide', r(a.nitrogen_dioxide, 0), 'µg/m³', 'mostly from traffic and power plants', a.nitrogen_dioxide > 25 ? 'warn' : undefined));
    }
    footnote = 'Modelled air quality over central Delhi right now (Copernicus CAMS).';
  } else if (story.id === 'energy') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Sunlight on the panels', r(w.shortwave_radiation, 0), 'W/m²', w.is_day ? 'solar energy arriving right now' : 'night at the solar park'));
      tiles.push(tile('Cloud cover', r(w.cloud_cover, 0), '%', `air temperature ${r(w.temperature_2m)} °C`));
    }
    try { const v = await vitals(); if (v.co2) tiles.push(tile('CO₂ in the air', v.co2.ppm.toFixed(1), 'ppm', `Mauna Loa, ${v.co2.date}`)); } catch { /* optional */ }
    footnote = 'Full midday sun delivers about 1,000 W to every square metre of panel.';
  }
  if (story.id === 'glacier') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('On the glacier', r(w.temperature_2m), '°C', w.temperature_2m > 0 ? 'above freezing: the surface is melting' : 'below freezing', w.temperature_2m > 0 ? 'warn' : undefined));
      tiles.push(tile('Snow or rain, 30 days', r(w.rain30, 0), 'mm', 'snowfall is what feeds a glacier'));
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`));
    }
    footnote = 'Conditions right now on the Great Aletsch, about 2,400 m up.';
  } else if (story.id === 'aral') {
    const [w, a] = await Promise.all([grab(weather, lat, lon), grab(air, lat, lon)]);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Rain, last 30 days', r(w.rain30), 'mm', 'this is now a desert', w.rain30 < 5 ? 'warn' : undefined));
    }
    if (a) tiles.push(tile('Dust in the air', r(a.dust, 0), 'µg/m³', `US AQI ${r(a.us_aqi, 0)} · ${aqiWord(a.us_aqi)}`, a.dust > 100 ? 'warn' : undefined));
    footnote = 'Today’s conditions at Moynaq, the former port, where the shore is now tens of kilometres away.';
  } else if (story.id === 'permafrost') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', w.temperature_2m > 0 ? 'above freezing: the ground is thawing' : 'frozen for now', w.temperature_2m > 0 ? 'warn' : undefined));
      tiles.push(tile('Topsoil moisture', r(w.soil_moisture_0_to_1cm * 100, 0), '%', 'meltwater in the upper soil'));
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`));
    }
    footnote = 'Conditions right now at the Batagaika crater in north-east Siberia.';
  } else if (story.id === 'fish') {
    const [m, w] = await Promise.all([grab(marine, 46.5, -50.5), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Sea surface, Grand Banks', r(m.sea_surface_temperature), '°C', 'cod need cold water'));
      tiles.push(tile('Wave height', r(m.wave_height), 'm', 'on the fishing grounds'));
    }
    if (w) tiles.push(tile('Wind at St. John’s', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)} · ${r(w.temperature_2m)} °C`));
    footnote = 'Fish stocks cannot be watched live; these are today’s conditions on the Grand Banks.';
  } else if (story.id === 'storms') {
    const [m, w] = await Promise.all([grab(marine, 27.5, -89.5), grab(weather, lat, lon)]);
    if (m) tiles.push(tile('Gulf of Mexico', r(m.sea_surface_temperature), '°C', m.sea_surface_temperature >= 26.5 ? 'warm enough to fuel a hurricane' : 'below the 26.5 °C hurricanes need', m.sea_surface_temperature >= 26.5 ? 'warn' : undefined));
    if (w) tiles.push(tile('Wind in New Orleans', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`));
    const st = eventList.filter((e) => e.cat === 'severeStorms');
    tiles.push(tile('Severe storms now', eventList.eonetOk ? String(st.length) : null, '', eventList.eonetOk ? 'tracked worldwide · NASA EONET' : 'NASA event feed is offline', st.length ? 'warn' : undefined));
    footnote = 'Hurricanes need sea-surface water of about 26.5 °C or warmer to form and grow.';
  } else if (story.id === 'rivers') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Rain, last 30 days', r(w.rain30), 'mm', `${r(w.rain7)} mm in the last 7`, w.rain30 < 5 ? 'warn' : undefined));
      tiles.push(tile('Sunlight', r(w.shortwave_radiation, 0), 'W/m²', 'heat that evaporates the lake'));
    }
    footnote = 'Lake level is not in a live feed here; these are today’s conditions at the dam.';
  } else if (story.id === 'fashion') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Rain, last 30 days', r(w.rain30), 'mm', 'almost nothing rots here', w.rain30 < 1 ? 'warn' : undefined));
      tiles.push(tile('Humidity', r(w.relative_humidity_2m, 0), '%', `wind ${r(w.wind_speed_10m, 0)} km/h`));
    }
    footnote = 'The Atacama is so dry that discarded clothes can lie for decades without breaking down.';
  } else if (story.id === 'greenwall') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Rain, last 30 days', r(w.rain30, 0), 'mm', `${r(w.rain7, 0)} mm in the last 7`));
      tiles.push(tile('Topsoil moisture', r(w.soil_moisture_0_to_1cm * 100, 0), '%', 'what young trees live on'));
    }
    footnote = 'Almost all the year’s rain here falls between July and September.';
  } else if (story.id === 'wolves') {
    const w = await grab(weather, lat, lon);
    if (w) {
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', place));
      tiles.push(tile('Snow or rain, 7 days', r(w.rain7, 0), 'mm', 'as water'));
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`));
    }
    footnote = 'Conditions right now in the Lamar Valley, where the first wolves were released.';
  } else if (story.id === 'bees') {
    const [w, a] = await Promise.all([grab(weather, lat, lon), grab(air, lat, lon)]);
    if (w) {
      const flying = w.is_day && w.temperature_2m >= 13 && w.wind_speed_10m < 25 && w.precipitation < 0.2;
      tiles.push(tile('Bee weather', flying ? 'Flying' : 'Grounded', '', flying ? 'warm, calm and dry enough to forage' : 'too cold, dark, wet or windy to forage', flying ? undefined : 'warn'));
      tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', `wind ${r(w.wind_speed_10m, 0)} km/h`));
    }
    if (a) tiles.push(tile('Air quality', r(a.us_aqi, 0), 'US AQI', aqiWord(a.us_aqi), a.us_aqi > 100 ? 'warn' : undefined));
    footnote = 'Honeybees forage in daylight above about 13 °C, in light wind and without rain.';
  } else if (story.id === 'mangroves') {
    const [m, w] = await Promise.all([grab(marine, 21.6, 89.6), grab(weather, lat, lon)]);
    if (m) tiles.push(tile('Bay of Bengal', r(m.sea_surface_temperature), '°C', `waves ${r(m.wave_height)} m at the forest’s edge`));
    if (w) {
      tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `from the ${compass(w.wind_direction_10m)}`, w.wind_speed_10m > 60 ? 'warn' : undefined));
      tiles.push(tile('Rain, last 7 days', r(w.rain7, 0), 'mm', place));
    }
    footnote = 'Today’s conditions at the seaward edge of the Sundarbans. Cyclones here are most likely in May and in October and November.';
  } else if (story.id === 'whales') {
    const [m, w] = await Promise.all([grab(marine, -54.2, -36.35), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Sea surface', r(m.sea_surface_temperature), '°C', 'the cold water krill depend on'));
      tiles.push(tile('Wave height', r(m.wave_height), 'm', 'off Cumberland Bay'));
    }
    if (w) tiles.push(tile('Air at Grytviken', r(w.temperature_2m), '°C', `wind ${r(w.wind_speed_10m, 0)} km/h from the ${compass(w.wind_direction_10m)}`));
    footnote = 'Whales cannot be counted live; these are today’s conditions on their feeding grounds.';
  } else if (story.id === 'kelp') {
    const [m, w] = await Promise.all([grab(marine, 36.65, -121.95), grab(weather, lat, lon)]);
    if (m) {
      tiles.push(tile('Water today', r(m.sea_surface_temperature), '°C', m.sea_surface_temperature > 17 ? 'warmer than giant kelp likes' : 'cool, as giant kelp likes', m.sea_surface_temperature > 17 ? 'warn' : undefined));
      tiles.push(tile('Swell on the kelp', r(m.wave_height), 'm', 'big winter swells tear kelp loose'));
    }
    if (w) tiles.push(tile('Air temperature', r(w.temperature_2m), '°C', `wind ${r(w.wind_speed_10m, 0)} km/h`));
    footnote = 'Sea temperature comes from a coarse ocean model, not a buoy in the bay.';
  } else if (story.id === 'methane') {
    const [a, w] = await Promise.all([grab(air, lat, lon), grab(weather, lat, lon)]);
    // micrograms per cubic metre to parts per billion (methane, 16.04 g/mol, at 25 °C and sea-level pressure)
    if (a) tiles.push(tile('Methane, modelled', a.methane == null ? null : r(a.methane * 24.45 / 16.04, 0), 'ppb', 'regional model value, not a leak reading'));
    if (w) tiles.push(tile('Wind', r(w.wind_speed_10m, 0), 'km/h', `a plume would drift to the ${compass((w.wind_direction_10m + 180) % 360)}`));
    if (a) tiles.push(tile('Nitrogen dioxide', r(a.nitrogen_dioxide, 0), 'µg/m³', 'from engines and flares'));
    footnote = 'The methane figure is a forecast-model value on a grid about 45 km wide. It cannot show single leaks; satellites do that.';
  }
  return { tiles, time, source: 'Open-Meteo (ECMWF / CAMS models)', footnote, failed: tiles.every((t) => t.value === '—') };
}

/** Sub-solar point for the live day/night line (accurate to ~1°). */
export function subsolar(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date.getTime() - start) / 864e5;
  const g = (2 * Math.PI / 365.25) * (day - 81);
  const decl = 23.44 * Math.sin(g);
  const eot = 9.87 * Math.sin(2 * g) - 7.53 * Math.cos(g) - 1.5 * Math.sin(g); // minutes
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let lon = -15 * (hours - 12 + eot / 60);
  lon = ((lon + 540) % 360) - 180;
  return { lat: decl, lon };
}

/** Where the International Space Station is right now. */
export async function iss() {
  const j = await getJSON('https://api.wheretheiss.at/v1/satellites/25544', 4000, 8000);
  return { lat: j.latitude, lon: j.longitude, altitude: j.altitude, velocity: j.velocity, daylight: j.visibility === 'daylight', time: new Date(j.timestamp * 1000).toISOString() };
}

/** Headline climate numbers: latest CO2 at Mauna Loa and the latest global temperature anomaly. */
export async function vitals() {
  const out = {};
  const [co2, temp] = await Promise.allSettled([
    getJSON('https://global-warming.org/api/co2-api', 6 * 3600e3, 25000),
    getJSON('https://global-warming.org/api/temperature-api', 24 * 3600e3, 25000),
  ]);
  if (co2.status === 'fulfilled') {
    const d = co2.value.co2?.at(-1);
    if (d) out.co2 = { ppm: Number(d.trend), date: `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` };
  }
  if (temp.status === 'fulfilled') {
    const d = temp.value.result?.at(-1);
    if (d) out.temp = { anomaly: Number(d.land), year: Math.floor(Number(d.time)) };
  }
  return out;
}
