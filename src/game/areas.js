// The named parts of a map, for the radio: "Unit 4, they're entering the docks." "Area names, not just streets, like heading into
// the docks or heading out of town" -- "1, 2, 3. Yeah, do that."
//
// Each map lists its areas (world/citygen.js, wexbury.js, countrygen.js: `areas`, circles with a name, smallest or most particular
// first) and may have `outskirts`: past that far from the middle, and in none of them, is that.

/** The name of the area at (x, z) on `map` (world.__map), or null. */
export function areaAt(map, x, z) {
  if (!map) return null;
  for (const a of map.areas || []) {
    if (Math.hypot(x - a.x, z - a.z) < a.r) return a.name;
  }
  const o = map.outskirts;
  if (o && Math.hypot(x, z) > o.r) return o.name;
  return null;
}
