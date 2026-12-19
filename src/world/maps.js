// The playable maps.
//
// Each entry only has to return { graph, surfaceAt, meshes }; everything after
// that -- physics, AI, spawning, HUD -- is map-agnostic.

import { buildCity } from './citygen.js';
import { buildWexbury } from './wexbury.js';
import { buildCountry } from './countrygen.js';
import { buildSeaside } from './seaside.js';
import { LOTS as SEASIDE_LOTS } from './seasideplan.js';

export const MAPS = [
  {
    id: 'city',
    name: 'Ashfield City',
    tag: 'Big city · Motorway · River',
    blurb: 'The biggest map: towers downtown, a river through the middle crossed by '
         + 'bridges, the hilly streets of Ashfield Heights, suburbs of cul-de-sacs, '
         + 'docks with a container ship and boats to take, a raised motorway with slip '
         + 'roads, and a three-lane ring round it all. Stay in the river too long and the engine floods.',
    // 3 km across: Wexbury and Haldon Vale are 2 km (world/common.js setWorldSize).
    half: 1500,
    // Two garages, at opposite ends: "it's pretty hard to repair such a big map" (game/garage.js Garages).
    garages: 2,
    // The river: boats at the port's landing stage, and the fire crew's fire boat (game/boats.js, world/cityport.js).
    boats: true,
    // On the old car park's block (world/citygen.js planCarPark): "I think you can just get rid of it."
    // Set, not searched for: downtown's roads are 65-85 m between junctions, too short for the search's straight frontage.
    // Fronting the street along its south side (z -180), 3 m back from the kerb.
    hospitalAt: { x: -547.5, z: -149.5, ax: 1, az: 0 },
    build: buildCity,
  },
  {
    id: 'wexbury',
    name: 'Wexbury',
    tag: 'Market town · River · Railway',
    blurb: 'An English market town on hills: crooked streets and back alleys round '
         + 'a market square, a river with stone bridges, a lake out in the fields, a '
         + 'railway with level crossings, mini roundabouts and the Magic Roundabout, a '
         + 'bypass, a ford, and a road up the Beacon. Stay in the river too long and the engine floods.',
    // As big as Ashfield City: "You can make it as big as the American map if you want."
    half: 1500,
    garages: 2,
    build: buildWexbury,
  },
  {
    id: 'haldon',
    name: 'Haldon Vale',
    tag: 'Open country · Hills',
    blurb: 'Rolling farmland under big hills: single-track lanes sunk between '
         + 'hedges, three villages round their greens, farms whose barns you can '
         + 'drive straight through, woods to lose them in, and humpback crests '
         + 'to leave the ground over. A ring lane loops the whole vale.',
    build: buildCountry,
  },
  {
    id: 'seaside',
    name: 'Saltmouth',
    tag: 'Seaside · Mountain · Industry',
    blurb: 'Two sides of a mountain. A seaside town on its bay, a harbour and a pier, steep lanes and passages; '
         + 'the Carn Road climbing the Black Carn in hairpins to a dark tunnel, or the Gap Road, a dirt track along a ledge over a long drop. '
         + 'Through it, Kilnworth: a reservoir and its dam, a power station, a steelworks, red-brick terraces and a railway.',
    half: 1500,
    garages: 2,
    // On Moor Road above the town, their lots levelled (world/seasideplan.js LOTS).
    ...SEASIDE_LOTS,
    // Not in the daily challenges' rotation: a new map there moves every day's map.
    noDaily: true,
    // A harbour: boats to take, and the fire crew's fire boat (game/boats.js, core/menu.js).
    boats: true,
    build: buildSeaside,
  },
];

/** The maps the menu offers: the hidden ones only when unlocked for this tab. */
export function mapsOnMenu() {
  let open = false;
  try {
    if (new URLSearchParams(location.search).get('haldon') === '1') sessionStorage.setItem('pc.unhide', '1');
    open = sessionStorage.getItem('pc.unhide') === '1';
  } catch (e) { /* storage blocked */ }
  return MAPS.filter((m) => !m.hidden || open);
}

export function mapById(id) {
  return MAPS.find((m) => m.id === id) || MAPS[0];
}
