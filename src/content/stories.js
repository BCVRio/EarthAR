// Story content recovered from the original EarthXR build (text transcribed from
// the baked reading-card art, SFX extracted as-is), plus the
// geographic anchor and live-data configuration that are new in this remake.

export const STORIES = [
  {
    id: 'iceberg',
    dir: [-0.0521, 0.9986, -0.003], // where the story sits on the globe (unit vector, globe space)
    title: 'Polar Ice Recession',
    short: 'Polar Ice',
    color: '#8fe9ff',
    landmark: 'Iceberg',
    marker: 'IcebergMarker',
    clips: { off: 'Iceberg/IcebergOff', start: 'Iceberg/StartIceberg', loop: 'Iceberg/LoopIceberg', end: 'Iceberg/EndIceberg' },
    sfx: { start: 'exr-polar-start', loop: 'exr-polar-loop', end: 'exr-polar-loop-finish' },
    vo: ['vo/iceberg-1.mp3', 'vo/iceberg-2.mp3'],
    geo: { lat: 86, lon: 0, place: 'Central Arctic Ocean' },
    // higher-fidelity replacement for the recovered diorama (see README, "Upgraded dioramas")
    upgrade: { url: 'assets/dioramas/iceberg.glb', lite: 'assets/dioramas/iceberg-lite.glb', sink: 0.035 },
    // where tapping the story flies you to, and how wide (metres) the diorama stands there
    fly: { lat: 69.2, lon: -49.9, size: 900, place: 'Jakobshavn Glacier, Greenland' },
    layer: 'ice',
    pages: [
      'With global temperatures continuing to rise, ice sheets and sea ice in the Arctic and Antarctic are now melting at an unprecedented rate. The loss of this ice threatens the survival of the many species that depend on it – including iconic creatures like polar bears – most of which will become extinct if the situation cannot be reversed. According to the latest predictions, the current rate of melting is likely to cause a global sea level of rise of around 17 centimeters by 2100, resulting in the displacement of huge numbers of people living in coastal or low-lying areas.',
      'Roughly 90 percent of the world’s ice is stored in the Antarctic ice sheets, and while these colossal frozen expanses remained relatively stable for many years, they have been shrinking rapidly since 2016. The Arctic, meanwhile, is thought to be heating up between two and four times faster than the rest of the planet, and could be completely free of sea ice during the summer months before the end of this century. This worrying trend is directly linked to anthropogenic climate change, and scientists say we may still have a chance of avoiding catastrophe at both poles if we limit our emissions.',
    ],
  },
  {
    id: 'coral',
    dir: [-0.6983, -0.4563, 0.5516], // where the story sits on the globe (unit vector, globe space)
    title: 'Coral Bleaching',
    short: 'Coral',
    color: '#ff8fb1',
    landmark: 'Coral',
    marker: 'CoralMarker',
    clips: { off: 'Coral/CoralOff', start: 'Coral/CoralStart', loop: 'Coral/CoralLoop', end: 'Coral/CoralEnd' },
    sfx: { start: 'exr-barrierreef-start-finish', loop: 'exr-barrierreef-loop', end: 'exr-barrierreef-start-finish' },
    vo: ['vo/coral-1.mp3', 'vo/coral-2.mp3'],
    geo: { lat: -18.29, lon: 147.7, place: 'Great Barrier Reef' },
    upgrade: { url: 'assets/dioramas/coral.glb', lite: 'assets/dioramas/coral-lite.glb', sink: 0.0 },
    // where tapping the story flies you to, and how wide (metres) the diorama stands there
    fly: { lat: -23.4423, lon: 151.9148, size: 420, place: 'Heron Reef, Great Barrier Reef' },
    layer: 'sst',
    pages: [
      'The world’s oceans are far more vulnerable to the effects of climate change than terrestrial habitats. This is because the vast majority of the sun’s rays are absorbed by the seas, and as greenhouse gasses trap more of that heat each year, marine temperatures are ticking forever upwards. The ocean also captures huge amounts of carbon dioxide, which is then converted to carbonic acid, resulting in oceanic acidification.\n\nSharp changes in temperature or pH are hugely stressful for corals. When faced with such hostile alterations to their environment, corals expel the microalgae that give them their vibrant colors, leading to a phenomenon called coral bleaching.',
      'The problem with this is that corals can’t survive without these algae, which provide them with vital amino acids, sugars and other nutrients. Fortunately, corals can reunite with these algae and recover if conditions quickly return to normal, but will die if this does not happen.\n\nThe Great Barrier Reef has seen six mass bleaching events in the past 25 years, with the worst occurring in 2016, when around 30 percent of corals died. Our ability to protect these charismatic aquatic organisms depends on our commitment to preventing further ocean temperature increases and acidification, which means curbing emissions on a global scale.',
    ],
  },
  {
    id: 'jungle',
    dir: [0.9379, -0.0902, -0.3349], // where the story sits on the globe (unit vector, globe space)
    title: 'Deforestation',
    short: 'Forests',
    color: '#7dffa0',
    landmark: 'Jungle',
    marker: 'JungleMarker',
    clips: { off: 'exr_deforestation_v003/JungleOff', start: 'exr_deforestation_v003/JungleStart', loop: 'exr_deforestation_v003/JungleLoop', end: 'exr_deforestation_v003/JungleOut' },
    sfx: { start: 'exr-deforest-start', loop: 'exr-deforest-loop', end: 'exr-deforest-finish' },
    vo: ['vo/jungle-1.mp3', 'vo/jungle-2.mp3'],
    geo: { lat: -3.47, lon: -62.2, place: 'Central Amazon' },
    upgrade: { url: 'assets/dioramas/jungle.glb', lite: 'assets/dioramas/jungle-lite.glb', sink: 0.04 },
    // where tapping the story flies you to, and how wide (metres) the diorama stands there
    fly: { lat: -10.33, lon: -63.03, size: 420, place: 'Rondônia, Brazilian Amazon' },
    layer: 'vegetation',
    pages: [
      'Deforestation is the deliberate clearing of forests to make way for urban settlements or agricultural land. In recent decades, the rate of deforestation in key regions such as the Amazon, the Congo and Southeast Asia has increased sharply. Much of this destruction is driven by global demand for agricultural products like beef, soya and palm oil, although illegal logging and mining are also largely to blame.',
      'Forests help to make our planet habitable as trees remove carbon dioxide from the air and emit the oxygen which we breath. However, research suggests that parts of the Amazon have now flipped from being a carbon “sink” to a carbon emitter, as the remaining trees are insufficient to remove the carbon dioxide released into the atmosphere by forest fires.\n\nDeforestation also spells catastrophe for Earth’s rich biodiversity, as well as the indigenous communities that rely on forests for survival.',
    ],
  },
  {
    id: 'desert',
    dir: [-0.0593, 0.2422, -0.9684], // where the story sits on the globe (unit vector, globe space)
    title: 'Desertification',
    short: 'Drylands',
    color: '#ffc76b',
    landmark: 'Desert',
    marker: 'DesertMarker',
    clips: { off: 'Desert/DesertOff', start: 'Desert/DesertStart', loop: 'Desert/DesertLoop', end: 'Desert/DesertEnd' },
    sfx: { start: 'exr-desertification-finish', loop: 'exr-desertification-loop', end: 'exr-desertification-finish' },
    vo: ['vo/desert-1.mp3', 'vo/desert-2.mp3'],
    geo: { lat: 15.0, lon: 8.0, place: 'Sahel, Niger' },
    upgrade: { url: 'assets/dioramas/desert.glb', lite: 'assets/dioramas/desert-lite.glb', sink: 0.055 },
    // where tapping the story flies you to, and how wide (metres) the diorama stands there
    fly: { lat: 16.96, lon: 8.02, size: 420, place: 'Agadez, edge of the Sahara' },
    layer: 'aerosol',
    pages: [
      'Desertification refers to the degradation of the world’s so-called drylands, which include arid, semi-arid and other sub-humid areas. At present, around 40 percent of the Earth’s land surface is considered dryland, with 45 percent of the world’s agricultural terrain falling in these regions. As global drylands undergo desertification, the soil becomes less fertile, with potentially disastrous consequences for humans and the many other species that rely on the productivity of the land.',
      'The main factors contributing to desertification fall into two main categories. The first of these is land mismanagement, which includes deforestation, over-grazing of livestock, unsustainable farming practices and excessive water consumption.\n\nThe second is climate change, which has led to rising temperatures, increased drought and other natural disasters that result in the degradation of soils. Given that humans are largely responsible for both of these, the solution to desertification is very much in our hands. Practices like reforestation and improved soil and water management – combined with a global reduction in greenhouse gas emissions – may enable us to combat desertification in the future.',
    ],
  },
  {
    id: 'ozone',
    dir: [0.0007, -0.9999, -0.0138], // where the story sits on the globe (unit vector, globe space)
    title: 'Ozone Depletion',
    short: 'Ozone',
    color: '#b79bff',
    landmark: 'Ozone',
    marker: 'OzoneMarker',
    clips: { off: 'Ozone/EndOzone', start: 'Ozone/OzoneStart', loop: 'Ozone/OzoneLoop', end: 'Ozone/OzoneEnd' },
    sfx: {},
    vo: ['vo/ozone-1.mp3', 'vo/ozone-2.mp3'],
    geo: { lat: -64.24, lon: -56.63, place: 'Antarctic Peninsula' },
    layer: 'ozone',
    pages: [
      'The hole in the ozone layer was originally confirmed in 1985, and within two years every nation on Earth had come together to sign the historic Montreal Protocol, which prohibited the use of certain ozone-depleting chemicals. Arguably the greatest ever show of human solidarity and cooperation, the treaty has enabled the ozone layer to recover significantly, with the latest forecasts estimating that the hole will close completely by 2070.',
      'The ozone layer is a region of the stratosphere that absorbs much of the sun’s ultraviolet radiation, thereby protecting us Earthlings from these harmful rays. However, chemicals called chlorofluorocarbons (CFCs) – which were once widely used in aerosols, refrigerators and solvents – cause ozone molecules to break apart. Their use therefore poses a major threat to human health, which is why they have been phased out over the past few decades.',
    ],
  },
  {
    id: 'trash',
    dir: [-0.0647, 0.2643, 0.9623], // where the story sits on the globe (unit vector, globe space)
    title: 'The Great Pacific Garbage Patch',
    short: 'Plastic',
    color: '#6fd0ff',
    landmark: 'Trash',
    marker: 'TrashMarker',
    clips: { off: 'Trash/TrashOff', start: 'Trash/Start', loop: 'Trash/Loop', end: 'Trash/End' },
    sfx: { start: 'exr-g-patch-start', loop: 'exr-g-patch-loop', end: 'exr-g-patch-finish' },
    vo: ['vo/trash-1.mp3', 'vo/trash-2.mp3'],
    geo: { lat: 32.0, lon: -142.0, place: 'North Pacific Gyre' },
    upgrade: { url: 'assets/dioramas/trash.glb', lite: 'assets/dioramas/trash-lite.glb', sink: 0.05 },
    // where tapping the story flies you to, and how wide (metres) the diorama stands there
    fly: { lat: 18.971, lon: -155.598, size: 300, place: 'Kamilo Beach, Hawaiʻi' },
    layer: 'sst',
    pages: [
      'A monument to the global scourge of plastic pollution, the Great Pacific Garbage Patch is an enormous mass of floating trash located between California and Hawaii. Consisting of more than 88,000 tons of discarded fishing nets, plastic bottles and other non-biodegradable items, the patch formed thanks to a current called the North Pacific Subtropical Gyre, which funnels discarded waste into the ever-growing pile. While larger plastic items can trap and suffocate marine wildlife, the majority of the patch is made of microplastics which can enter animals’ blood or respiratory passages.',
      'First discovered in the 1980s, the Great Pacific Garbage Patch is growing at an exponential rate and is already more than twice the size of Texas. With no easy fix, organizations like The Ocean Cleanup and The Ocean Voyages Institute are working on solutions to manually remove the accumulating trash little by little. In June 2020, Ocean Voyages removed a record 103 tons of waste from the patch, although efforts like this are unlikely to succeed without drastic reductions in plastic pollution worldwide.',
    ],
    links: [
      { label: 'theoceancleanup.com', href: 'https://theoceancleanup.com' },
      { label: 'oceanvoyagesinstitute.org', href: 'https://www.oceanvoyagesinstitute.org' },
    ],
  },
];

export const UI_SFX = {
  sting: 'sting.mp3',
  welcome: 'vo/welcome.mp3',
  begin: 'begin-button',
  select: 'pin-story-select',
  exit: 'exit-story-sfx',
  next: 'arrow-button-right',
  prev: 'arrow-button-left',
  reset: 'reset-position-button',
};
