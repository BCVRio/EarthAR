# Earth XR Live

A live, real-time data globe in augmented reality. It is a ground-up web remake of
the original **earthXR** experience (Unity + Zappar), rebuilt with no vendor AR SDK,
and extended from a fixed set of stories into a live planetary data tool.

- **Live data on the globe** – NASA satellite layers (yesterday's true-colour Earth,
  sea-surface temperature, sea ice, ozone, vegetation, dust and haze), the real
  day/night line, and open natural events (wildfires, storms, volcanoes, icebergs,
  earthquakes) plotted as they are reported.
- **Tap anywhere to probe** – live temperature, wind, rain, air quality, UV and sea
  conditions for any point on Earth.
- **Ten stories** – the six originals (polar ice, coral bleaching, deforestation,
  desertification, ozone, the Great Pacific Garbage Patch) and four new ones
  (wildfires, sea level rise, air pollution, clean energy), each with narration, an
  animated diorama at a real place, and live readings from that place.
- **Any size** – from a 25 cm desk globe to a 40 m one you walk around.
- **Fly down to the surface** – tap a story and the view flies from the globe down to
  the real place; or keep zooming anywhere to drop into a surface view on aerial imagery,
  down to about 100 m across. See "Surface view".
- **Close-up detail** – zoom (or walk) in and the current layer is re-requested from NASA
  at high resolution for just the area in view, down to under a kilometre per pixel.
- **Any device** – one codebase, three presentation modes (see below).

## Run it

```bash
npm install
npm run dev -- --host     # https (self-signed) so phones on your network can use camera / WebXR
npm run build             # static site in dist/
```

`NO_SSL=1 npm run dev` serves plain http for desktop-only work.

Deployment is a static upload of `dist/`. `.github/workflows/deploy.yml` publishes to
GitHub Pages; `public/CNAME` sets the custom domain (`earthxrlive.bcvr.io`).
AR requires HTTPS.

## Presentation modes

| Mode | Devices | What you get |
| --- | --- | --- |
| `webxr` | Android Chrome, Meta Quest browser, other WebXR AR devices | World-tracked placement with hit-testing. Phones keep the 2D HUD through the DOM overlay; headsets and glasses get the in-world panel and controller / hand rays. |
| `slam` | iPhone / iPad Safari, any phone browser without WebXR | World-tracked placement using the 8th Wall engine (see below). |
| `camera` | Fallback when world tracking cannot start | Camera passthrough with device-orientation tracking. The globe floats in front of you rather than locking to the floor. |
| `viewer` | Desktop | Plain 3D with a floor grid and a 1.7 m human silhouette for scale. |

`src/ar/stage.js` picks the best mode and exposes one interface to the rest of the app.

### iPhone world tracking (8th Wall)

Safari has no WebXR, so on iPhone the tracked camera pose comes from the
[8th Wall engine binary](https://www.npmjs.com/package/@8thwall/engine-binary)
(`src/ar/slam.js`). `scripts/copy-xr.mjs` copies the engine, unmodified, into
`public/external/xr/` before `dev` and `build`, so it is served from our own origin.

The engine is closed-source, © Niantic Spatial, Inc., and used under the
[XR Engine License Agreement](https://github.com/8thwall/engine/blob/main/LICENSE).
Two terms matter in practice: it may not be used in a product that is offered for a fee
**and** whose value derives substantially from the engine, and uses must credit Niantic
Spatial and link the licence (the intro screen does this on devices that use it). Check
the licence and the [attribution guidelines](https://8thwall.org/docs/open-source) before
any commercial deployment. This is the non-open-source binary; the MIT-licensed 8th Wall
framework does not include world tracking.

#### Tuning tracking

The phone tracker accumulates small errors as you walk, which shows as slow drift. Tapping the ⌖ button re-pins the globe straight in front of you, at its original distance and height, without leaving the story you are in; holding it starts a full re-placement.
Two variants can be tried from the address bar while this is tuned:

- `?sync=1` draws the camera image and the 3D scene into one canvas so they cannot be
  shown a frame apart.
- `?scale=absolute` lets the tracker solve true metric scale (it needs a few seconds
  of movement first).

They can be combined (`?sync=1&scale=absolute`). Neither is the default until it has
been compared on a phone.

**Not yet verified on hardware:** everything here was developed and tested in a
desktop browser (headless Chromium). The WebXR, 8th Wall and camera paths, and the headset
panel in `src/ui/spatialPanel.js`, follow the specs but have not been run on a
phone or headset yet — expect a round of on-device tuning.

## Lite profile (AR glasses)

Low-power glasses such as Snap Specs get a lighter build of the same app
(`src/profile.js`): no recovered original scene (saves 14 MB and about 280 meshes),
10k-triangle dioramas (`*-lite.glb`, made from the full ones with
`tools/blender/make_lite.py`, which bakes the colours onto a fresh atlas), 2K base maps,
1x rendering without antialiasing, a reduced XR framebuffer with foveation, and smaller
NASA requests. It switches on automatically for devices that identify as Spectacles or
report very little memory; force it with `?lite=1` (remembered on that device) and
turn it off with `?lite=0`. In lite mode the ozone story has no model, only its data layer.

**Not yet run on Specs.** The user-agent check is a guess at how the Specs browser
identifies itself; if lite does not switch on by itself there, open the site once with
`?lite=1`.

## Controls

- Drag to turn the globe, tap a beacon for a story, tap the surface to probe.
- Pinch / scroll: zooms in for detail in the camera and 3D modes; in world-tracked AR
  it resizes the globe instead, because there you get closer by walking. Size is always
  available from the size button.
- World-tracked AR pins the globe to a spatial anchor, so it stays put as you walk
  around it.
- Swipe the story panel's header down (or tap its handle) to shrink it to a title bar
  and keep watching the globe; swipe up or tap to bring it back.
- Headsets: trigger or pinch to select, grip to turn, grip with both hands and pull
  apart to resize.

## Data sources

All free, key-less and CORS-enabled, so the site needs no backend.

| Source | Used for |
| --- | --- |
| [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api) (WMS) | Satellite layers and the Blue Marble / Black Marble base maps |
| [Open-Meteo](https://open-meteo.com) | Weather, air quality (CAMS) and marine conditions for stories and the probe |
| [NASA EONET](https://eonet.gsfc.nasa.gov) | Open natural events |
| [USGS](https://earthquake.usgs.gov/earthquakes/feed/) | Earthquakes M4.5+, past 24 h |
| [Where the ISS at?](https://wheretheiss.at/w/developer) | Live position of the International Space Station |
| [global-warming.org](https://global-warming.org/) | Latest CO₂ (Mauna Loa) and global temperature anomaly (NASA GISTEMP) |
| [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) | Aerial imagery for the surface view (see licence note above) |

Readings are cached for ten minutes and mirrored to `localStorage`, so a feed that is
briefly down falls back to its last good value (shown with its own timestamp). Open-Meteo
is free for non-commercial use up to 10,000 calls a day per visitor IP; a commercial
deployment should use their paid tier.

To add a layer, append an entry to `src/data/layers.js` with a GIBS layer name. To add
a story metric, edit `storyMetrics()` in `src/data/live.js`.

## Surface view

Below a certain height the globe hands over to a local ground view
(`src/scene/place.js`): real aerial imagery of one place, from about 1,000 km across
down to about 100 m. The hand-over is continuous: the ground fades in over the globe
exactly where the viewer is looking, at the same scale, then tilts and descends. There
is no cut and no frame around it. In the camera-framed views the ground runs off into
haze at a horizon; in tracked AR it settles as a soft-edged map at table height in
front of the viewer.

Images are requested as four nested boxes, each 8x wider than the last, so a descent
runs continuously through the scales; if the provider has nothing that fine for a
place, the same ground is requested at lower resolution. Drag pans, pinch / scroll /
the zoom buttons change height, and a tap reads live conditions at that spot.

Each story has a `fly` destination in `src/content/stories.js` (for example the
deforestation story lands on cleared farmland in Rondônia, the plastic story on Kamilo
Beach in Hawaiʻi). The ozone story is planet-scale and stays on the globe.

**Imagery licence:** the surface view uses Esri World Imagery through its public export
endpoint. It is keyless, but must be credited on screen (the app shows "Imagery © Esri,
Maxar, Earthstar Geographics") and commercial deployments need an ArcGIS account under
Esri's terms. To use another provider, change `imageUrl` in `place.js`.

## Upgraded dioramas

Five of the six story dioramas (all but ozone, which is a data layer rather than a
model) have been regenerated at higher fidelity. For each one a concept image was
made with Higgsfield (GPT Image), converted to a textured PBR mesh with Meshy 7
(40–50k triangles), then shrunk with `tools/optimize_glb.py`, which re-encodes the
embedded textures. They live in `public/assets/dioramas/`, are downloaded only when their story is
opened, and are switched on per story by the `upgrade` field in `src/content/stories.js`; remove that field to fall
back to the recovered original.

The dioramas are single static objects, brought to life in `src/scene/fx.js`: weather
particles (snow, bubbles, falling leaves, smoke and embers, blowing dust), floating and
rocking, wind sway and a slow coral-bleaching wave done in the material, and rigged
animals from `public/assets/actors/` (see "Animals and props made with Blender").
Each one casts a sun shadow on the ground, drawn once when it loads.

`sink` in the story config is how far the model's base slab goes below the ground, as a
fraction of its width. Keep it smaller than the slab is thick: several models are only a
few thousandths deep, and too large a value buries their ground and leaves just the
tallest parts showing.
The recovered original scene (`earth.glb`) is now only loaded for the ozone story.

## Animals and props made with Blender

Blender runs as a Python module, so no installation or window is needed (`pip install bpy`):

- `python tools/blender/rig_actors.py` takes the static animals in `tools/blender/source/`, gives
  each a skeleton, skin weights and looping clips (`flap` and `glide` for birds, `swim`, `run`,
  and `float` and `crack` for the otter) and writes them to `public/assets/actors/`.
- `python tools/blender/make_lite.py` rebuilds the Lite dioramas from the full ones (`pip install fast-simplification` too).
- `python tools/blender/make_props.py` models the acacia, willow, mangrove, wind turbine,
  butterfly and songbird from scratch. They are vertex-coloured and 9 to 54 KB each.

## Writing a new story

Add an entry to `STORIES` in `src/content/stories.js`: title, colour, two pages of text,
two narration files, a `fly` destination (latitude, longitude, how many metres wide the
diorama stands, place name) and an `upgrade` diorama model. Its beacon appears at the
`fly` location automatically. Give it live tiles in `storyMetrics()` (`src/data/live.js`)
and effects in `attachFx()` (`src/scene/fx.js`). Add a 368 x 230 picture of it as
`public/assets/thumbs/<id>.webp` for the story card. The four newest stories were written
for this remake and are marked for editorial review; their facts should be checked
before launch.

## Project layout

```
src/
  main.js              app flow: intro → place → begin → explore ⇄ story / probe
  ar/stage.js          renderer, the three modes, placement, XR controllers
  scene/globe.js       Earth shader, atmosphere, beacons, event points, story animation
  scene/place.js       surface view: nested aerial imagery, panning, items standing on the ground
  scene/fx.js          diorama effects and animated animals
  scene/earthModel.js  loads the recovered scene and rebuilds its Unity animation clips
  data/live.js         live readings, events, sub-solar point
  data/layers.js       satellite layer catalogue
  content/stories.js   story text, audio, geography
  ui/hud.js            2D interface      ui/spatialPanel.js   in-world interface for headsets
public/assets/         earth.glb, upgraded dioramas, base maps, audio
recovered/ui/          original UI art, kept for reference
tools/blender/         rigs the animals and models the props
tools/recover/         scripts used to extract the original build
```

## How the original was recovered

The Unity project was lost, so the content was extracted from the published WebGL
build (Unity 2022 LTS, IL2CPP, Zappar Universal AR):

1. `tools/recover/decomp.py` – Brotli-decompress the `.unityweb` files.
2. `tools/recover/unpack.py` – unpack the `UnityWebData1.0` archive to get `data.unity3d`.
3. `tools/recover/export_glb.py` – walk the scene with [UnityPy](https://github.com/K0lb3/UnityPy)
   and write one GLB: 284 meshes, 106 skins, materials and textures, plus all 28
   animation clips decoded from Unity's streamed / constant curve format. Tracks that
   glTF cannot express (object visibility, blend shapes) are stored in the scene
   `extras` and re-attached at load time.

Sound effects were already AAC and are used as-is. The original voice-over is kept in
`recovered/audio/`; the app now uses re-recorded narration (Seed Audio 1.5, a female and
a male voice alternating by page) in `public/assets/audio/vo/`, plus a short musical
sting (ElevenLabs Music) played on entry. The story text was
transcribed from the baked reading-card images. The original C# (`Globe`,
`AudioManager`, `AnimationEvents`, …) is compiled to WebAssembly and was not
recovered; behaviour was rebuilt from the scene structure and animator states.

What changed from the original: the low-poly cartoon Earth is replaced by real NASA
imagery, the baked-image UI is rebuilt in HTML, and the red map pins are replaced by
beacons. Five of the six dioramas are regenerated at higher fidelity (see above).

## More space: Starlink and the planets

- **Starlink** (Space tab under the globe, or the Live data tab in a headset): fetched from CelesTrak the first time it is
  switched on, in the compact two-line format, and thinned to at most 4,000 evenly spread satellites (1,500 on the
  lite profile). Orbits are recomputed every 20 seconds in small slices and the points glide between fixes
  (`loadStarlink` / `locateMany` in `src/data/satellites.js`, `setSwarm` in `src/scene/globe.js`). There is no stored
  fallback: if the feed is unreachable the chip says so.
- **Touching a Starlink** (tap, ray or fingertip) opens the same panel as any satellite: live altitude, speed and
  position, orbit tilt, launch year (read from its international designator) and catalogue number. A ring follows
  the chosen one through the swarm and a line shows its next orbit (`openStarlink` in `src/main.js`,
  `markSwarm` in `src/scene/globe.js`).
- **Close-up models**: `modelFor` in `src/data/satellites.js` picks one of eight models by satellite name and
  orbit (imaging, radar, ocean height, polar weather, geostationary, spinning drum, small satellite, Starlink).
  They show the family of spacecraft, not the exact one, and the panel says so.
- **Very high orbits are drawn closer than true scale** (`Globe.drawR`): up to 2,000 km altitude is to scale;
  above that the drawn height grows logarithmically, so a geostationary satellite sits about 2.2 globe radii out
  instead of 6.6 (which, around a 1.2 m globe, is four metres away across the room). The panel still gives the
  true altitude.
- **Planets** (`src/scene/space.js`): the Moon and the seven other planets circle the globe slowly, far enough out to
  pass around you. They are scenery, not to scale, with drawn textures; tap one for a short note. Hidden in stories.

## Headsets and glasses: hands and the in-world menu

Where there is no touch screen (Quest, Specs) the app shows its own menu panel beside you and tracks your hands
(`src/ar/hands.js`, `src/ui/spatialPanel.js`). Hands are drawn as smooth see-through blue hands, like the headset's own (the standard WebXR hand mesh in `public/assets/hands`); a simple outline stands in until the mesh loads.

- Point at the menu and pinch thumb and finger (or pull the trigger) to select. A dot shows where you are pointing.
- Pinch and drag in the air to turn the globe; in a story the same gesture looks around the scene.
- Hands never resize the globe: its size is changed only with the Smaller / Bigger buttons on the menu (Globe tab, or while placing). In a story, pinching with both hands still zooms the map. Pinch with both hands and swing them round to turn the globe.
- Controllers work too: grip to turn, grip with both to resize.
- Run a hand across the globe to spin it (it coasts when you let go). Touch a story marker with a fingertip to open it.
- One hand or both on the globe turn it like a ball; the blue hands stop at its surface rather than passing inside. Pinch with both hands to carry it. The small bar under the globe is a handle: pinch or
  trigger it and drag to move the globe anywhere.
- The globe starts 1.2 m across, within arm's reach and just below eye level. Once it is placed the menu stays put to
  your right (it no longer follows your head) and is kept clear of the globe.
- Setup and lock: in a headset the globe appears straight away with a setup page on the menu (size buttons, two-hand
  pinch to resize, "Bring in front of me", "Lock globe here"). Once locked it cannot be resized; the floating
  "Re-place globe" button on your left (or the Globe tab) unlocks it again.
- Menu buttons can be pressed by pushing an index fingertip through them, as well as by pointing and pinching.
- Satellites and the station keep their size as you approach (story markers still shrink). Touch one with a fingertip,
  or point and pinch, to open its close-up: a turning model beside the globe (`src/scene/showcase.js`) plus its panel.
  The three satellite models (`public/assets/actors/sat-*.glb`) are representative of a type, not exact replicas.
- In a story the map sits below eye level and only turns; it cannot be tipped over or flipped in a headset.

## Story animation, sounds and newer stories

- **Animation.** Animals have real skeletons and clips made in Blender; `pose()` in `src/scene/fx.js` plays them by clip time, so flapping, gliding and swimming follow the path they are on. Scripted moments (trees falling in the jungle, whales surfacing, a satellite pass revealing a methane plume) run on each story's loop clock.
- **Sounds.** Every story has an ambience loop in `public/assets/audio/fx/<id>.mp3`, and some moments trigger a one-shot through `fxEvents.play` (chainsaw, tree fall, thunder, calving, howl, whale blow, otter cracking a shell).
- **Stories added later:** `mangroves` (Sundarbans), `whales` (Grytviken, South Georgia), `kelp` (Monterey Bay) and `methane` (Permian Basin). Positions of the effects on these four dioramas are the constants `MANGROVE`, `WHALES`, `KELP` and `METHANE` in `src/scene/fx.js`.
- **Standing on the ground, floating on the water.** In `src/scene/fx.js`, `groundAt(x, z)` gives the height of the model's surface and `pathHeights` follows it along a route, so trees, wolves and trucks stand on it. `actor(name, size, fallback, FEET)` puts an animal's feet or a truck's wheels at its origin; `TRAWLER_WATERLINE` does the same for the boat's painted waterline. Water levels are named constants (`FISH`, `REEF`, `RESERVOIR`). A coastal story's `fly` position and `turn` in `src/content/stories.js` are chosen so that its sea lies over the sea on the satellite map.
- **Planets.** Venus, Mars, Jupiter, Saturn and Neptune use NASA maps in `public/assets/planets/`; the rest are drawn in code.

## How accurate the satellites are

- Positions are computed in the browser with SGP4 (`satellite.js`) from CelesTrak orbital elements. Checked against an independent service for the ISS using the same elements, latitude, longitude, altitude and speed agreed to the last printed digit, so the time and frame handling are right.
- Accuracy therefore depends on how fresh the elements are. Live elements are typically good to a few kilometres. If CelesTrak cannot be reached the app falls back to the stored snapshot in `public/assets/data/`, which ages; the satellite panel says so when that happens.
- The Starlink swarm is recomputed about every 20 seconds and glided between fixes; the error from that is well under a kilometre.
- Height is deliberately not to scale above about 2,000 km (`Globe.drawR`), so that geostationary satellites stay within reach.

## Hands that are not hands

A controller left beside you can be reported by the headset as a "hand" (a fist gripping it), which used to hang in the air as a blue lump. `src/ar/hands.js` now draws a hand only when its input profile is a real tracked hand, and hides any hand that has been perfectly still for four seconds until it moves again.
