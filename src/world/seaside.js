// Saltmouth: a British seaside town and the mountain behind it. The plan (where everything goes) is world/seasideplan.js, the
// towns and what is in them world/seasidetown.js; this builds the ground, the sea, the roads, the tunnels and the railway, on the
// same machinery as Wexbury (world/wexbury.js), whose pieces it borrows.
//
// Two sides to it since it was remade: Saltmouth west of the Black Carn, Kilnworth's works east of it (world/seasideworks.js).
//
// "I want it to be quite cramped, if you know what I mean. Because all our other maps are pretty big ... they're kind of based on
// American stuff, they're all very big, but I want to have like tight little alleyways." And: "I want the map to be like probably as
// big as the US map ... Just lots of cool little stuff ... I want to focus on the like kind of the naturalness of it all."

import { planMine, mineWays } from './mine.js';
import * as THREE from 'three';
import { chunkMesh } from './chunks.js';
import { groundDetail } from './groundtex.js';
import { tunnelTexture } from './buildtex.js';
import { RoadGraph } from './roadgraph.js';
import { approachesAt, addNodeWedges } from './junctions.js';
import { GROUP, addStaticBox, RAPIER, groups, setEdgeFace, raycast } from '../physics/world.js';

const _eye = { x: 0, y: 0, z: 0 }, _to = { x: 0, y: 0, z: 0 };
import { makeRng, clamp, lerp, TAU, smoothstep } from '../util/math.js';
import {
  WORLD_HALF, KERB_H, SURF_ROAD, SURF_PAVED, PALETTE, paintDisc, rasteriseRoads, makeSurfaceAt, makeHeightAt, DRAW_ORDER,
  buildGround, buildRoadMeshes, MeshBuilder, vertexColorMaterial, LIFT, ROAD_OVER, PAVE_OVER, trueDepth,
} from './common.js';
import { buildHeightGrid, addHeightfield, buildTerrainMesh, liftMesh, HILL_SINK } from './terrain.js';
import { makeClearMask, markLine, buildRailTrack, Railway } from './countryextras.js';
import { rippleNormals } from './citygen.js';
import { placeStation, stationFlatten, stationSurfaces, buildStation, stationStop } from './station.js';
import { Line, Placed } from './wexbury.js';
import {
  SEA, baseHeight, coastZ, seaward, seaEdgeX, beachAt, planRoads, planRail, railProfile, nearestK, STATIONS, inKilnworth, TUNNEL, TUNNEL_Y, SHELF, EAST_PAD, vnoise,
  DAM, LAKE, lakeR, damGap, ridgeU, FELLS, GAP, SLAG, LOTS,
} from './seasideplan.js';
import { planWorks, buildWorks } from './seasideworks.js';
import {
  planHarbour, planMoorings, planSlipway, levelEnginePad, planPassages, buildTown, buildHarbour, buildSeafront, buildLandmarks, buildRocks, buildEggs, buildTrees,
} from './seasidetown.js';

/** The Carn Tunnel: its walls' distance out from the middle, its roof's height over the road, the slot cut for it, m. */
const TUN_WALL = 5.4, TUN_ROOF = 6.8, TUN_SLOT = 9;
/** The railway's tunnels, the same. */
const RAIL_WALL = 3.6, RAIL_ROOF = 6.4, RAIL_SLOT = 7;
/** The one through the mountain: "super tight, only big enough for the train", which is 2.8 m wide and 4.2 high off the bed. */
const TIGHT_WALL = 1.85, TIGHT_ROOF = 4.75;
/** How far out past the tunnel's end its gates stand, m: just in front of the portal's face. */
const GATE_OUT = 7.95;
/** The railway's bed, m. */
const RAIL_W = 6;
/** Off the map's edge the ground is drawn this far, from the plan, so the hills and the sea go on. */
const BEYOND = 2600;
/** How far each ground tile's skirt hangs, m: past the worst a 12 m tile's straight edge misses a 4 m tile's crag by (25.7 m, measured). */
const SKIRT = 40;

export function buildSeaside(sim, scene, seed = 61724) {
  const T0 = performance.now(), TM = {};
  const rng = makeRng(seed);
  const graph = new RoadGraph(48);
  const H = WORLD_HALF;
  const N = Math.ceil(H * 2);
  const surface = new Uint8Array(N * N);
  const ctx = { sim, scene, rng, graph, surface, lrng: makeRng(seed + 777), xrng: makeRng(seed + 7919), props: [] };
  const base = baseHeight;
  ctx.base = base;

  // ---------------------------------------------------------------- roads
  TM.roads = performance.now();
  // Streets a few metres wide between houses: a patrol on its route holds its lane, whatever stands beside it (Driver.steerToward).
  graph.holdLane = true;
  const plan = planRoads(makeRng(seed + 5));
  const nodeAt = new Map();
  const node = (p) => {
    const k = `${Math.round(p.x)},${Math.round(p.z)}`;
    let n = nodeAt.get(k);
    if (!n) { n = graph.addNode(p.x, p.z); nodeAt.set(k, n); }
    return n;
  };
  for (const r of plan) {
    const pts = [];
    for (const p of r.pts) if (!pts.length || Math.hypot(p.x - pts[pts.length - 1].x, p.z - pts[pts.length - 1].z) > 0.8) pts.push(p);
    if (pts.length < 2) continue;
    const a = node(pts[0]), b = node(pts[pts.length - 1]);
    if (a === b) continue;
    const e = graph.addEdge(a, b, r.kind, pts.slice(1, -1), { width: r.width });
    e.name = r.name;
    e.tag = r.tag;
    if (r.maxGrade) e.maxGrade = r.maxGrade;
    if (r.oneWay) e.oneWay = r.oneWay;
    // Streets up a hill, with houses either side, not a mountain road (RoadGraph.steepRoad); and its lanes and cobbled alleys no way to
    // go on purpose for a patrol or a fire engine (RoadGraph.tightLane).
    if (r.tag === 'town' || r.tag === 'fore') e.inTown = true;
    // Nor the alleys for the traffic, 4.6 m wide, where two cars cannot pass; and its lanes only to get to the streets past them
    // (game/traffic.js rampDear). `window.__oldLaneTraffic`, before the map is made.
    if (e.inTown && e.kind === 'alley' && !window.__oldLaneTraffic) e.noTraffic = true;
    // "Ideally there wouldn't be really any civilian cars going up there" (game/traffic.js keeps off them). Steeper than the
    // other maps' roads, as a mountain road is: 15%, up the face itself -- "it should be ultra steep".
    if (r.tag === 'carn') { e.noTraffic = true; e.maxGrade = 0.15; }
    // Level through the mountain.
    if (r.tag === 'tunnel') { e.noTraffic = true; e.tunnel = true; e.maxGrade = 0.002; }
    // The Gap Road: a dirt track up the ledge and down the hairpins, steeper still, nobody on it but whoever dares. The ledge is
    // laid on what the plan cut for it, and claims nothing a few metres past its edge: faded out over the usual 16 m, its drop
    // was a grass bank.
    if (r.tag === 'ledge' || r.tag === 'pass') { e.noTraffic = true; e.maxGrade = r.tag === 'ledge' ? 0.145 : 0.15; }
    if (r.tag === 'ledge') e.fade = 3;
    // Over the dam: level at its top, and nothing claimed past its parapets.
    if (r.tag === 'dam') { e.maxGrade = 0.01; e.fade = 2; }
    if (r.tag === 'res' || r.tag === 'damroad') e.maxGrade = 0.12;
    // Flat well past the kerb out of town (terrain.js): on a 4 m grid a 3 m shoulder left the outside of a hairpin 3 m lower than
    // its inside.
    e.shoulder = r.tag === 'town' || r.tag === 'fore' || r.tag === 'esplanade' || r.tag === 'kiln' ? 4.5 : r.tag === 'ledge' ? 3.7
      : r.tag === 'dam' ? 1.5 : 6.5;
  }
  // The railway's line, before the station is looked for along it: its level worked out from the ground (seasideplan.js).
  const railPts = planRail();
  const rprof = railProfile(railPts);
  ctx.rail = new Line(railPts, 'rail');
  // "Have a station at either side of the mountain" (seasideplan.js STATIONS).
  ctx.stations = STATIONS.map((st) => placeStation(ctx, st, rprof.ys[nearestK(railPts, st)]));
  graph.trimStubs = 30;
  graph.finalise();
  // A point every 6 m along every road (as Wexbury), so each lies on the hills.
  for (const e of graph.edges) {
    e.coarse = e.segs.map((g) => ({ a: g.a, b: g.b, len: g.len, start: g.start }));
    const out = [e.points[0]];
    for (let k = 0; k < e.points.length - 1; k++) {
      const p = e.points[k], q = e.points[k + 1], n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 6);
      for (let m = 1; m < n; m++) out.push({ x: lerp(p.x, q.x, m / n), z: lerp(p.z, q.z, m / n) });
      out.push(q);
    }
    if (out.length !== e.points.length) graph.setEdgePoints(e, out);
  }
  graph._buildIndex();
  for (const e of graph.edges) if (e.tag === 'station') e.station = true;
  for (const e of graph.edges) if (!e.dead && !e.name) e.name = 'Back Lane';
  // The tunnel's two mouths at its level, whatever the mountain round them is (terrain.js buildHeightGrid reads `level`).
  for (const e of graph.edges) if (!e.dead && e.tunnel) { graph.nodes[e.a].level = TUNNEL_Y; graph.nodes[e.b].level = TUNNEL_Y; }
  // And the dam's two ends at its top.
  for (const e of graph.edges) if (!e.dead && e.tag === 'dam') { graph.nodes[e.a].level = DAM.top; graph.nodes[e.b].level = DAM.top; }
  ctx.works = planWorks(ctx);
  ctx.roadsMs = Math.round(performance.now() - TM.roads);

  // ---------------------------------------------------------------- the tunnels
  // The Carn Tunnel, from where the mountain over it is high enough each end.
  const z0 = TUNNEL.a.z;
  const high = (x) => Math.min(base(x, z0 - 11), base(x, z0), base(x, z0 + 11)) > TUNNEL_Y + TUN_ROOF + 7;
  let pa = TUNNEL.a.x, pb = TUNNEL.b.x;
  while (pa < pb - 40 && !high(pa)) pa += 4;
  while (pb > pa + 40 && !high(pb)) pb -= 4;
  const roadPts = [];
  for (let x = pa; x <= pb + 0.01; x += 4) roadPts.push({ x, z: z0 });
  const bores = [new Bore(roadPts, roadPts.map(() => TUNNEL_Y), { half: TUN_WALL, roof: TUN_ROOF, slot: TUN_SLOT, kind: 'road', name: 'CARN TUNNEL' })];
  const roadBore = bores[0];
  // The railway's, where seasideplan.js put them; those at the line's ends go out through the map's edge, open only inward.
  for (const [k0, k1] of rprof.tunnels) {
    const pts = railPts.slice(k0, k1 + 1), ys = Array.from(rprof.ys.slice(k0, k1 + 1));
    const open = [k0 > 0, k1 < railPts.length - 1], tight = open[0] && open[1];
    bores.push(new Bore(pts, ys, { half: tight ? TIGHT_WALL : RAIL_WALL, roof: tight ? TIGHT_ROOF : RAIL_ROOF, slot: RAIL_SLOT, kind: 'rail', open, tight }));
  }
  // The old mine under the Carn (world/mine.js): dug with them. `window.__noMine` for none.
  const mine = typeof window !== 'undefined' && window.__noMine ? [] : planMine();
  bores.push(...mine);
  ctx.bores = bores;
  const railBores = bores.filter((b) => b.kind === 'rail');
  const inRailBore = (x, z) => railBores.some((b) => b.contains(x, z, b.slot));
  ctx.inRailBore = inRailBore;

  // ---------------------------------------------------------------- the railway's crossings: none planned, but measured
  const L = ctx.rail;
  const cross = [];
  for (const e of graph.edges) {
    if (e.dead || e.cut) continue;
    for (const sg of e.segs) {
      for (const c of L.crossings([sg.a, sg.b])) {
        if (inRailBore(c.x, c.z)) continue;
        const sx = sg.b.x - sg.a.x, sz = sg.b.z - sg.a.z, sl = Math.hypot(sx, sz) || 1;
        const r = L.at(c.s);
        if (cross.some((o) => Math.abs(o.s - c.s) < 3)) continue;
        cross.push({ s: c.s, edge: e.id, along: sg.start + c.t * sg.len, x: c.x, z: c.z, rdx: sx / sl, rdz: sz / sl, qx: r.dx, qz: r.dz, width: e.width, sin: Math.sqrt(Math.max(0.05, 1 - c.cos * c.cos)) });
      }
    }
  }
  cross.sort((a, b) => a.s - b.s);
  const rail = { points: L.points, sAt: L.sAt, cross, line: L };
  rail.stops = ctx.stations.map(stationStop);
  const railLine = { points: L.points, width: RAIL_W, grade: 0.05, cross, fixedProf: Float32Array.from(rprof.ys) };

  // ---------------------------------------------------------------- the ground
  TM.grid = performance.now();
  const flatten = [
    { x: SHELF.x, z: SHELF.z, r: SHELF.r, fade: 40, h: TUNNEL_Y },
    { x: EAST_PAD.x, z: EAST_PAD.z, r: EAST_PAD.r, fade: 30, h: TUNNEL_Y },
    { x: -650, z: coastZ(-650) - 20, r: 40, fade: 40, h: SEA + 1.9 },
    // The works' yards, level.
    ...ctx.works.pads,
  ];
  for (const st of ctx.stations) flatten.push(...stationFlatten(st));
  // A road claims nothing inside a tunnel (the slot is cut level after), nor the railway inside its.
  const skipClaim = (e, x, z) => e.tunnel && roadBore.contains(x, z, TUN_SLOT + 2);
  const skipLine = (x, z) => inRailBore(x, z);
  // The cliffs, the Black Carn and the dam's face: left as steep as they are, not graded into banks. The Carn graded to BANK_GRADE
  // lost 90 m off its top and was a hill you could drive over anywhere: "you have to go up this really steep mountain".
  const keep = (x, z) => (Math.abs(seaward(x, z)) < 18 && beachAt(x) < 0.45) || ridgeU(x, z) < 0.97
    || (damGap(x) > 0.5 && z > DAM.z - 9 && z < DAM.z + 34);
  // The old town's junctions evened out so no lane is steeper than 1 in 5 (it was 36% up Old Bakehouse Steps): the hill is
  // steeper than that, so the lanes cut into it and the rows stand on banks, as a town on a hill does.
  const relax = (e) => (e.tag === 'town' || e.tag === 'fore' || e.tag === 'kiln' ? 0.14 : 0);
  const hgrid = buildHeightGrid(base, { half: H, graph, flatten, lines: [railLine], skipClaim, skipLine, keep, relax });
  ctx.grid = hgrid;
  TM.carve = performance.now();
  const mark = new Uint8Array(hgrid.n * hgrid.n);
  for (const b of bores) b.carve(hgrid, mark);
  carveLake(hgrid);
  levelLots(hgrid);
  if (!window.__oldPromenade) levelPromenade(hgrid, graph);
  if (!(typeof window !== 'undefined' && window.__oldStationPark)) levelStationParks(hgrid, ctx.stations);
  const padY = levelEnginePad(hgrid, coastZ(-575) - 4.4);
  // What is drawn: the mountain over the tunnels, where the ground the cars are on is the slot cut through it.
  const V = Float32Array.from(hgrid.H);
  for (const b of bores) for (const [k, v] of b.keep) V[k] = v;
  const visual = { n: hgrid.n, half: hgrid.half, step: hgrid.step, H: V, at: (x, z) => gridAt(hgrid.n, hgrid.half, hgrid.step, V, x, z) };
  addHeightfield(sim.world, hgrid);
  // And a net over each tunnel, as the heightfield is under everything else: a car on the mountain over one is held up by it.
  for (const b of bores) addLid(sim.world, b, visual, mark);
  // The mine runs deep under the Gap Road and the mountain's face. The collider above is cut for it; everyone who asks how high
  // the ground is gets the mountain again (the road's tarmac sagged 140 m down into it), and only something down there the floor.
  const floorH = mine.length ? Float32Array.from(hgrid.H) : null;
  for (const b of mine) for (const k of b.keep.keys()) hgrid.H[k] = V[k];
  // By where the mine's runs are, not by the ground over them: between a mouth's open cutting and the first roofed cell that stood
  // somewhere in between, and the wheels climbed it going in ("it seemed to like kind of go up a bit").
  const under = (x, z, y) => {
    if (!floorH || y === undefined) return null;
    for (const m of mine) {
      const B = m.box, r = m.half + 1.5;
      if (x < B.x0 - r || x > B.x1 + r || z < B.z0 - r || z > B.z1 + r) continue;
      const q = m.near(x, z);
      if (q.d > r || y > q.y + m.roof + 1) continue;
      return gridAt(hgrid.n, hgrid.half, hgrid.step, floorH, x, z);
    }
    return null;
  };

  // ---------------------------------------------------------------- the harbour's arms and the pier: ground over the sea
  const harbour = planHarbour(ctx, hgrid);
  ctx.harbour = harbour;
  ctx.moorings = window.__oldMoorings ? null : planMoorings(harbour, hgrid);
  ctx.slipway = planSlipway(hgrid);
  ctx.slipway.pad.y = padY;
  const deckAt = harbour.deckAt;
  const at = (x, z) => Math.max(hgrid.at(x, z), deckAt(x, z));
  ctx.at = at;
  ctx.deckAt = deckAt;
  // The water: the sea, and the reservoir only where it is drawn. The tarn this map had on the shelf took in a square round it,
  // the slope below the shelf too: "I drowned even though I wasn't even in it." The reservoir's is its own outline, a few metres
  // inside the water drawn (buildWater), and only where the ground is under its level.
  const LAKE_IN = 1 + 3 / LAKE.rx0;
  const waterAt = (x, z) => {
    if (z < DAM.z - 5 && z > LAKE.z - LAKE.rz - 40 && Math.abs(x - LAKE.x) < LAKE.rx1 + 40 && lakeR(x, z) < LAKE_IN
      && hgrid.at(x, z) < LAKE.level) return LAKE.level;
    if (seaward(x, z) > -70 && hgrid.at(x, z) < SEA) return SEA;
    return null;
  };
  ctx.waterAt = waterAt;
  ctx.water = { levelAt: waterAt, fordAt: () => false };
  ctx.lakeLevel = LAKE.level;

  // ---------------------------------------------------------------- surfaces
  TM.surfaces = performance.now();
  makeClearMask(ctx);
  markLine(ctx, rail.points, 15, 1);
  // And the engine's place by the boat station: grass came up through its tarmac (game/verges.js).
  { const P = ctx.slipway.pad, z = (P.z0 + P.z1) / 2; markLine(ctx, [{ x: P.x0 + 6, z }, { x: P.x1 - 6, z }], 9, 1); }
  ctx.passages = planPassages(ctx);
  paintSurfaces(ctx);
  rasteriseRoads(graph, surface);
  for (const st of ctx.stations) stationSurfaces(ctx, st, markLine, 1);
  // The harbour's quay and the shelf's car park, paved; the works' yards.
  paintDisc(surface, -650, coastZ(-650) - 22, 24, SURF_PAVED);
  paintDisc(surface, SHELF.x + 20, SHELF.z + 30, 18, SURF_ROAD);
  for (const y of ctx.works.yards) paintDisc(surface, y.x, y.z, y.r, SURF_PAVED);
  ctx.surfAt = makeSurfaceAt(surface);
  const kerbAt = makeHeightAt(surface, PAVE_OVER, ROAD_OVER);
  const heightAt = (x, z, y) => under(x, z, y) ?? at(x, z) + kerbAt(x, z);
  // For something at height `y`: on the mountain over a tunnel, the mountain, not the road in the tunnel under it; well under the
  // pier or a harbour arm, the sea floor.
  const heightAtY = (x, z, y) => {
    const low = under(x, z, y);
    if (low !== null) return low;
    const dk = deckAt(x, z), g = hgrid.at(x, z);
    if (dk > -Infinity && y < dk - 1.4) return g;
    const v = visual.at(x, z);
    if (v > g + 2 && y > (v + g) * 0.5) return v;
    return at(x, z) + kerbAt(x, z);
  };

  // ---------------------------------------------------------------- what is drawn
  buildGround(ctx);
  // A wall at the heightfield's edge, high enough for the hills: the plate's own is 8 m, and the ground here is higher at the edges.
  for (const [cx, cz, hx, hz] of [[0, H + 2, H + 4, 2], [0, -H - 2, H + 4, 2], [H + 2, 0, 2, H + 4], [-H - 2, 0, 2, H + 4]]) {
    addStaticBox(sim.world, cx, 300, cz, hx, 320, hz, GROUP.BUILDING);
  }
  // That wall is the end of the map: hitting it is free, as the plate's is (Vehicle.takeImpact). `window.__oldSeaEdge`: charged.
  if (!window.__oldSeaEdge) setEdgeFace(H);
  const meshes = [];
  TM.terrain = performance.now();
  meshes.push(...buildTerrain(ctx, visual, mark));
  TM.roadMeshes = performance.now();
  const [tarmac, markings, kerbs, wear] = buildRoadMeshes(ctx);
  const lifted = liftRoads(ctx, [tarmac, markings, kerbs]);
  meshes.push(trueDepth(chunkMesh(lifted[0], 300), DRAW_ORDER.tarmac), chunkMesh(lifted[1], 300), trueDepth(chunkMesh(lifted[2], 300), DRAW_ORDER.tarmac + 0.3));
  if (wear) {
    liftMesh(wear, ctx.at, LIFT);
    wear.material.polygonOffsetFactor = -1;
    wear.material.polygonOffsetUnits = -2;
    meshes.push(wear.geometry.index ? wear : chunkMesh(wear, 300));
  }
  meshes.push(buildPavements(ctx));
  ctx.placed = new Placed();
  TM.tunnels = performance.now();
  for (const b of bores) meshes.push(...b.build(sim.world, visual, mine));
  TM.town = performance.now();
  meshes.push(...buildHarbour(ctx));
  meshes.push(...buildSeafront(ctx));
  meshes.push(...buildLandmarks(ctx));
  meshes.push(...buildTown(ctx));
  const works = buildWorks(ctx);
  meshes.push(...works.meshes);
  for (const st of ctx.stations) meshes.push(...buildStation(ctx, st));
  TM.rocks = performance.now();
  meshes.push(...buildRocks(ctx));
  const eggs = buildEggs(ctx);
  meshes.push(...eggs.meshes);
  const water = buildWater(ctx);
  meshes.push(water);
  TM.trees = performance.now();
  meshes.push(...buildTrees(ctx));
  meshes.push(buildRailTrack(ctx, rail));
  for (const m of meshes) if (m) scene.add(m);
  const railway = new Railway(ctx, rail, scene);
  // The tight one's mouths shut but for the train, "those barriers on the UK map", and whatever is in it when the train comes goes out
  // the other end in front of it (countryextras.js Railway.addGates, addTube).
  for (const b of railBores) {
    if (!b.tight) continue;
    const a = b.pts[0], z = b.pts[b.pts.length - 1], l = Math.hypot(z.x - a.x, z.z - a.z), dx = (z.x - a.x) / l, dz = (z.z - a.z) / l;
    railway.addGates([{ x: (a.x + z.x) / 2, z: (a.z + z.z) / 2, dx, dz, La: l / 2 + GATE_OUT, Lb: l / 2 + GATE_OUT, hw: b.half + 0.1, high: 3.4 }]);
    railway.addTube(L.near(a.x, a.z).s - 7, L.near(z.x, z.z).s + 7, b.half);
  }
  ctx.buildMs = Math.round(performance.now() - T0);
  const dark = new TunnelDark(bores.filter((b) => b.kind === 'road' || b.kind === 'mine' || b.tight));

  // The minimap's water: the bay's shore and the foot of the cliffs south from it, and the reservoir.
  const seaPoly = [];
  let cx = -1560;
  for (; cx < seaEdgeX(coastZ(cx)); cx += 20) seaPoly.push({ x: cx, z: coastZ(cx) + 2 });
  for (let z = coastZ(cx - 20); z <= 1600; z += 20) seaPoly.push({ x: seaEdgeX(z) - 2, z });
  seaPoly.push({ x: -1560, z: 1600 });
  const lakePoly = lakeOutline(0.99).filter((p, k) => k % 2 === 0);
  const fells = FELLS.map((f) => ({ name: f.name, x: f.x, z: f.z, r: f.r * 0.7 }));
  // The long roads in lengths, for whoever finds their way by junctions (roadgraph.js splitLong). Last: nothing above is built on them.
  if (!window.__oldLongRoads) graph.splitLong(240, (e) => !e.tunnel && !cross.some((c) => c.edge === e.id));
  // Kilnworth's terraces, the main road where it runs between them, and the sea front: a patrol slows down there (Officer._beatPace).
  const kiln = new Set();
  for (const e of graph.edges) if (!e.dead && e.tag === 'kiln') { kiln.add(e.a); kiln.add(e.b); }
  for (const e of graph.edges) if (!e.dead && (e.tag === 'kiln' || e.tag === 'esplanade' || (kiln.has(e.a) && kiln.has(e.b)))) e.calm = true;
  return {
    graph,
    surface,
    surfaceAt: makeSurfaceAt(surface),
    heightAt,
    heightAtY,
    terrainAt: at,
    relief: hgrid.max - Math.min(0, hgrid.min) + 4,
    meshes,
    bounds: H,
    hills: [{ name: 'the Black Carn', x: 100, z: -260, r: 460, h: 420 }, ...fells],
    // Where you start, and the repair station is found from: by Saltmouth's harbour, not up the mountain (main.js).
    startAt: { x: -640, z: 300 },
    // The hospital, the fire station and the police station measured from the town, not from the mountain (game/landmarks.js).
    landmarkCentre: { x: -620, z: 380 },
    areas: [
      { name: 'Saltmouth harbour', x: -650, z: 360, r: 110 },
      { name: 'the pier', x: harbour.pier.x, z: harbour.pier.z0 + 80, r: 90 },
      { name: 'the old town', x: -580, z: 180, r: 170 },
      { name: 'Saltmouth', x: -700, z: 200, r: 460 },
      ...ctx.stations.map((st) => ({ name: `${st.name} station`, x: st.cx, z: st.cz, r: 80 })),
      { name: 'the Carn Tunnel', x: (pa + pb) / 2, z: z0, r: 230 },
      { name: 'the Gap', x: GAP.x - 20, z: GAP.z + 10, r: 110 },
      { name: 'the Gap Road', x: -120, z: -560, r: 260 },
      { name: 'the Gap Road', x: 240, z: -1140, r: 200 },
      { name: 'the Carn Road', x: -260, z: -80, r: 170 },
      { name: 'the Carn Road', x: 520, z: -150, r: 160 },
      { name: 'Saltmouth Head', x: -1360, z: 700, r: 220 },
      { name: 'Kilnworth Dam', x: (DAM.x0 + DAM.x1) / 2, z: DAM.z + 20, r: 130 },
      { name: 'the power station', x: ctx.works.power.x, z: ctx.works.power.z, r: 190 },
      { name: 'Kilnworth Reservoir', x: LAKE.x, z: LAKE.z, r: 270 },
      { name: 'the steelworks', x: ctx.works.steel.x, z: ctx.works.steel.z, r: 210 },
      { name: 'the slag heaps', x: (SLAG[0].x + SLAG[1].x) / 2, z: (SLAG[0].z + SLAG[1].z) / 2, r: 150 },
      { name: 'Kilnworth', x: 918, z: 1062, r: 385 },
      { name: 'the Black Carn', x: 100, z: -260, r: 460 },
      ...fells,
      { name: 'Kilnworth Vale', x: 1000, z: 0, r: 900 },
    ],
    outskirts: { r: 99999, name: 'the moor' },
    parked: ctx.parked || [],
    driveStrips: ctx.driveStrips || [],
    rail,
    railway,
    spans: [],
    clearAt: ctx.clearAt,
    /** Up on the Black Carn itself, over its foot: the only hillside officers climb after you (game/cornered.js). */
    mountainAt: (x, z) => ridgeU(x, z) < 0.93 && hgrid.at(x, z) > 40,
    minimapWater: { rivers: [], lakes: [seaPoly, lakePoly] },
    props: ctx.props,
    inWater: (x, z, y) => { const lv = waterAt(x, z); return lv !== null && y < lv + 0.4; },
    waterAt,
    // Where the boats lie (game/boats.js): just off the beach, where it is deep enough, so a car on the sand at the water's edge is beside
    // one. Two launches in front of the harbour's beach, the fire boat off the lifeboat station's slipway. Facing out to sea.
    // Now alongside the harbour's arms (seasidetown.js planMoorings); `window.__oldMoorings` for the beach's two launches.
    boatSpots: ctx.moorings || [[-668, 'launch'], [-632, 'launch'], [-575, 'fire']].map(([x, kind]) => {
      let z = coastZ(x);
      while (z < coastZ(x) + 140 && hgrid.at(x, z) > SEA - 1.4) z += 1;
      return { x, z: z + 2, heading: 0, kind, station: kind === 'fire' };
    }),
    /** Boats lying there for looks (game/boats.js). */
    stillBoats: ctx.stillBoats || [],
    harbourMouth: { x: -650, z: coastZ(-650) + 150 },
    // Where the fire crew who chose the fire boat leave their engine (game/boats.js): beside the lifeboat station, facing up the beach.
    fireBoatPark: ctx.moorings ? { x: -559.6, z: ctx.slipway.pad.z1 - 5.6, heading: Math.PI } : null,
    // The station's own fire engine beside it, for fires this side of the mountain (game/emergency.js), and the slip (game/slipway.js).
    coastEngine: { x: -566, z: ctx.slipway.pad.z1 - 5.6, heading: Math.PI, east: 130 },
    slipway: ctx.slipway,
    // Under a roof the air cannot see through: in a tunnel, below its roof (game/helicopter.js canSee).
    roofedAt: (x, z, y) => bores.some((b) => {
      if (!b.contains(x, z, b.half + 1)) return false;
      return y < b.near(x, z).y + b.roof;
    }),
    /** Down the old mine (world/mine.js): nobody climbs after you there, and it is not being wedged in. */
    inMine: (x, z, y) => mine.some((b) => b.contains(x, z, b.half + 1) && y < b.near(x, z).y + b.roof + 1),
    mineFloor: (x, z) => (floorH ? gridAt(hgrid.n, hgrid.half, hgrid.step, floorH, x, z) : hgrid.at(x, z)),
    /**
     * The hill between two points, either of them down the mine: sight stops at walls, trees and decks, not at the ground, so a car on
     * the Gap Road saw you 170 m under it. In or out by a mouth is open.
     */
    earthBetween: (a, b) => {
      const isIn = (x, z, y) => mine.some((m) => m.contains(x, z, m.half + 1) && y < m.near(x, z).y + m.roof + 1);
      if (!isIn(a.x, a.z, a.y) && !isIn(b.x, b.z, b.y)) return false;
      const n = Math.min(120, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 3));
      for (let i = 1; i < n; i++) {
        const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n, z = a.z + (b.z - a.z) * i / n;
        if (y < hgrid.at(x, z) - 0.5 && !isIn(x, z, y)) return true;
      }
      return false;
    },
    /** Its ways, for the police (ai/minerun.js). */
    mineWays: mine.length ? mineWays() : null,
    /** How far outside every run's walls, m: 0 or less is inside one. */
    mineOut: (x, z) => Math.min(Infinity, ...mine.map((m) => m.near(x, z).d - m.half)),
    /** The camera kept in with a car down there: under the roof, between the walls (game/camera.js). */
    mineHold: (p, car) => {
      const f = under(car.x, car.z, car.y);
      if (f === null) return false;
      let roof = 4.2;
      for (const m of mine) if (m.near(car.x, car.z).d <= m.half) roof = Math.max(roof, m.roof);
      p.y = clamp(p.y, f + 1, f + roof - 0.6);
      // In from the car until there is no rock between: round bends and into the joins, as far back as there is room for.
      _eye.x = car.x; _eye.y = Math.min(car.y + 1.3, f + roof - 0.6); _eye.z = car.z;
      const dx = p.x - _eye.x, dy = p.y - _eye.y, dz = p.z - _eye.z, d = Math.hypot(dx, dy, dz);
      if (d < 0.2) return true;
      _to.x = dx / d; _to.y = dy / d; _to.z = dz / d;
      const hit = raycast(sim.world, _eye, _to, d + 0.35, groups(0xFFFF, GROUP.BUILDING));
      if (hit && hit.toi - 0.35 < d) {
        const k = Math.max(1.2, hit.toi - 0.35);
        p.x = _eye.x + _to.x * k; p.y = _eye.y + _to.y * k; p.z = _eye.z + _to.z * k;
      }
      return true;
    },
    // For the rigs (tests/seaside.js, tests/boats.js).
    arms: harbour.arms.map((a) => a.pts.map((q, k) => ({ x: q.x, z: q.z, y: a.top[k] }))),
    bores: bores.map((b) => ({ kind: b.kind, a: [Math.round(b.pts[0].x), Math.round(b.pts[0].z)], b: [Math.round(b.pts[b.pts.length - 1].x), Math.round(b.pts[b.pts.length - 1].z)], len: Math.round(b.len), y: [Math.round(b.ys[0]), Math.round(b.ys[b.ys.length - 1])] })),
    stats: {
      buildMs: ctx.buildMs, marks: Object.fromEntries(Object.entries(TM).map(([k, v]) => [k, Math.round(v - T0)])), roadsMs: ctx.roadsMs,
      buildings: ctx.buildingCount, railCrossings: cross.length, stations: ctx.stations.map((st) => ({ x: Math.round(st.cx), z: Math.round(st.cz), y: Math.round(st.level) })),
      edges: graph.edges.filter((e) => !e.dead).length, passages: ctx.passages.length, top: Math.round(hgrid.max), eggs: [...eggs.names, ...works.names],
    },
    trafficCount: 30,
    fogCull: ['roads', 'markings', 'kerbs', 'pavements', 'town', 'trees', 'road-wear', 'driveways', 'parked', 'furniture', 'extras', 'railway', 'rocks'],
    update: (game) => { water.userData.update(1 / 60); railway.update(game); dark.update(game); eggs.update(game); works.update(game); },
    step: (dt) => railway.step(dt),
    setNight: (on) => { railway.setNight(on); eggs.setNight(on); works.setNight(on); },
    stopDistanceAt: (x, z, dx, dz, v) => railway.stopDistanceAt(x, z, dx, dz, v),
  };
}

// =====================================================================
//  The ground
// =====================================================================

/** A grid's height at (x, z), on the two triangles its cells are drawn as (terrain.js buildHeightGrid's `at`). */
function gridAt(n, half, step, G, x, z) {
  const fi = clamp((x + half) / step, 0, n - 1.001), fj = clamp((z + half) / step, 0, n - 1.001);
  const i = Math.floor(fi), j = Math.floor(fj), tx = fi - i, tz = fj - j;
  const a = G[j * n + i], b = G[j * n + i + 1], c = G[(j + 1) * n + i], d = G[(j + 1) * n + i + 1];
  return tx + tz <= 1 ? a + (b - a) * tx + (c - a) * tz : d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
}

/** Kilnworth Reservoir, dug out of the valley behind the dam: deepest in the middle, its shore a bank a few metres high. */
function carveLake(hgrid) {
  const { n, half, step, H } = hgrid;
  const lv = LAKE.level, out = 12 / LAKE.rx0;
  for (let j = 0; j < n; j++) {
    const z = j * step - half;
    if (z > DAM.z - 6 || z < LAKE.z - LAKE.rz - 30) continue;
    for (let i = 0; i < n; i++) {
      const x = i * step - half;
      if (Math.abs(x - LAKE.x) > LAKE.rx1 + 40) continue;
      const r = lakeR(x, z);
      if (r > 1 + out) continue;
      const k = j * n + i;
      const floor = r < 1 ? lv - 0.6 - LAKE.depth * (1 - r * r) : lerp(lv - 0.6, H[k], smoothstep(1, 1 + out, r));
      H[k] = Math.min(H[k], floor);
    }
  }
}

/**
 * The hospital's, the police station's and the fire station's lots (seasideplan.js LOTS) level with the road in front of them, the
 * ground round them eased in over 20 m. Flattened to the ground's own height at their middles, the hospital's fell 8 m to Moor Road.
 */
function levelLots(hgrid) {
  const { n, half, step, H } = hgrid, FADE = 20;
  for (const f of Object.values(LOTS)) {
    const nx = -f.az, nz = f.ax, off = f.D / 2 + 3 + 3.5;
    const y = hgrid.at(f.x - nx * off, f.z - nz * off);
    const i0 = Math.max(0, Math.floor((f.x - f.L - FADE + half) / step)), i1 = Math.min(n - 1, Math.ceil((f.x + f.L + FADE + half) / step));
    const j0 = Math.max(0, Math.floor((f.z - f.L - FADE + half) / step)), j1 = Math.min(n - 1, Math.ceil((f.z + f.L + FADE + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = i * step - half - f.x, dz = j * step - half - f.z;
        const u = Math.abs(dx * f.ax + dz * f.az) - f.L / 2 - 4, v = Math.abs(dx * nx + dz * nz) - f.D / 2 - 4;
        const d = Math.max(0, u, v);
        if (d >= FADE) continue;
        const k = j * n + i;
        H[k] = lerp(y, H[k], smoothstep(0, FADE, d));
      }
    }
  }
}

/**
 * The promenade level with its road out to PROM_FLAT m from the road's middle, and a cliff under it where the shore cuts in close. Flat
 * only to the footway's edge, the sea wall, the lamps and half the footway hung down the gullies in the cliff: "you can kind of see
 * streetlights and bits of concrete messed up on the bank." Only where the ground falls away; on the beach it is as it was.
 */
const PROM_FLAT = 14.5;
function levelPromenade(hgrid, graph) {
  const { n, half, step, H } = hgrid, OUT = 34;
  const orig = Float32Array.from(H), was = (x, z) => gridAt(n, half, step, orig, x, z);
  const pts = [];
  for (const e of graph.edges) {
    if (e.dead || e.tag !== 'esplanade') continue;
    const P = e.points;
    for (let k = 0; k < P.length; k++) {
      const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      let nx = -(b.z - a.z) / l, nz = (b.x - a.x) / l;
      if (seaward(P[k].x + nx * 10, P[k].z + nz * 10) < seaward(P[k].x, P[k].z)) { nx = -nx; nz = -nz; }
      const y = was(P[k].x, P[k].z);
      let lo = Infinity;
      for (let o = 8; o <= 20; o += 3) lo = Math.min(lo, was(P[k].x + nx * o, P[k].z + nz * o));
      pts.push({ x: P[k].x, z: P[k].z, y, nx, nz, w: smoothstep(1.5, 5, y - lo) });
    }
  }
  // Eased in and out along the road, not from one point to the next.
  const w = pts.map((p) => { let m = 0; for (const q of pts) m = Math.max(m, q.w * (1 - smoothstep(10, 40, Math.hypot(p.x - q.x, p.z - q.z)))); return m; });
  pts.forEach((p, k) => { p.w = w[k]; });
  const mine = new Map();
  for (const p of pts) {
    if (p.w <= 0) continue;
    const i0 = Math.max(0, Math.floor((p.x - OUT + half) / step)), i1 = Math.min(n - 1, Math.ceil((p.x + OUT + half) / step));
    const j0 = Math.max(0, Math.floor((p.z - OUT + half) / step)), j1 = Math.min(n - 1, Math.ceil((p.z + OUT + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = i * step - half - p.x, dz = j * step - half - p.z, d = Math.hypot(dx, dz), side = dx * p.nx + dz * p.nz;
        if (d > OUT) continue;
        const k = j * n + i, q = mine.get(k);
        if (!q || d < q.d) mine.set(k, { d, side, p });
      }
    }
  }
  for (const [k, { d, side, p }] of mine) {
    if (side < 0 || d < 5) continue;
    // The cliff: a steep face, a ledge part way, then broken rock down to the water. Never lower than the rock already there.
    const drop = p.y - (SEA - 2), rough = vnoise((k % n) * step, Math.floor(k / n) * step, 17, 5) * 5;
    const t = d - PROM_FLAT - rough * 0.6;
    const face = t < 0 ? 0 : t < 7 ? (t / 7) * 0.62 : t < 10 ? 0.62 + (t - 7) * 0.02 : 0.68 + (t - 10) / 9 * 0.32;
    const cliff = p.y - drop * Math.min(1, face);
    const want = d <= PROM_FLAT ? p.y : Math.max(Math.min(orig[k], p.y), cliff);
    H[k] = lerp(orig[k], want, p.w);
  }
}

/**
 * A station's car park level right to its mouth: Station Road, graded down from it, pulled the mouth of Saltmouth's 0.9 m into a dip
 * ("the car park at the train station, the small city side ... has a bit of a dip in it"). The car park (world/station.js: 44 m each
 * way along the line, 24 to 62 m out from it), 2 m over its mouth, eased out over 14 m.
 */
function levelStationParks(hgrid, stations) {
  const { n, half, step, H } = hgrid, FADE = 14, R = 100;
  for (const st of stations) {
    const i0 = Math.max(0, Math.floor((st.cx - R + half) / step)), i1 = Math.min(n - 1, Math.ceil((st.cx + R + half) / step));
    const j0 = Math.max(0, Math.floor((st.cz - R + half) / step)), j1 = Math.min(n - 1, Math.ceil((st.cz + R + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const { u, v } = st.local(i * step - half, j * step - half);
        const d = Math.hypot(Math.max(0, Math.abs(u) - 46), Math.max(0, 24 - v, v - 64));
        // Not back towards the line: the platforms are as they were.
        if (d >= FADE || v < 20) continue;
        const k = j * n + i;
        H[k] = lerp(st.level, H[k], smoothstep(0, FADE, d));
      }
    }
  }
}

/** The reservoir's shore, as a ring of points `r` out (lakeR), from its middle; cut off along the dam's face. */
function lakeOutline(r) {
  const pts = [];
  for (let k = 0; k < 96; k++) {
    const a = (k / 96) * TAU, dx = Math.cos(a), dz = Math.sin(a);
    let lo = 0, hi = LAKE.rx1 + LAKE.rz;
    for (let it = 0; it < 24; it++) {
      const m = (lo + hi) / 2, z = LAKE.z + dz * m;
      if (z > DAM.z - 5.5 || lakeR(LAKE.x + dx * m, z) > r) hi = m; else lo = m;
    }
    pts.push({ x: LAKE.x + dx * lo, z: LAKE.z + dz * lo });
  }
  return pts;
}

/** Footways only where a seaside town has them: along the promenade (wide, on its sea side too), Fore Street, Quay Street. */
function paintSurfaces(ctx) {
  const { graph, surface } = ctx;
  for (const e of graph.edges) {
    if (e.dead) continue;
    // Kilnworth's roads have a footway down both sides, and its high street through them a wide one.
    const mid = e.points[e.points.length >> 1], inKiln = inKilnworth(mid.x, mid.z);
    const pave = e.tag === 'esplanade' ? 4.5 : e.tag === 'fore' ? 1.6 : e.tag === 'kiln' && e.name !== 'Station Road' ? 2.6 : e.tag === 'valley' && inKiln ? 4.5 : 0;
    if (!pave) continue;
    for (const s of e.segs) {
      const steps = Math.max(1, Math.ceil(s.len / 1.5));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        paintDisc(surface, lerp(s.a.x, s.b.x, t), lerp(s.a.z, s.b.z, t), e.width * 0.5 + pave, SURF_PAVED);
      }
    }
    e.pave = pave;
  }
}

function slopeAt(at, x, z) {
  const d = 4;
  return Math.hypot(at(x + d, z) - at(x - d, z), at(x, z + d) - at(x, z - d)) / (2 * d);
}

const NEAR_ROAD_OFF = [0, 0, 5, 0, -5, 0, 0, 5, 0, -5, 4, 4, -4, 4, 4, -4, -4, -4];

/** The colour of the ground: sand on the beaches, rock on the crags and cliffs, heather and bracken high up, grass below. */
function groundColour(at, x, z, y, c) {
  const sd = seaward(x, z);
  if (y < SEA + 0.25 && sd > -90) { c.setHSL(0.11, 0.30, Math.max(0.16, 0.40 - (SEA - y) * 0.04)); return; }
  const sl = slopeAt(at, x, z);
  const n1 = vnoise(x, z, 60, 7), n2 = vnoise(x, z, 23, 9);
  if (sd > -46 && beachAt(x) > 0.35 && y < SEA + 4.2) { c.setHSL(0.12, 0.42, 0.60 + n2 * 0.07); return; }
  if (sl > 0.75 || (sd > -22 && beachAt(x) < 0.4 && sl > 0.42)) { c.setHSL(0.08, 0.05 + n1 * 0.05, 0.34 + n2 * 0.13); return; }
  if (y > 250) { c.setHSL(0.07 + n1 * 0.04, 0.10 + n2 * 0.08, 0.34 + n1 * 0.1); if (sl > 0.5) c.offsetHSL(0, -0.05, 0.06); return; }
  // The Black Carn bracken and rock right down to its foot, not grass: with the Carn Road's hairpins on its face, their flat
  // terraces grassed over read as a green hill of their own in front of the mountain -- "almost an artificial hill".
  const carn = ridgeU(x, z) < 0.97;
  if (y > 125 || carn) {
    const t = Math.max(smoothstep(125, 220, y), carn ? 0.6 : 0);
    // Heather and bracken, browner the higher.
    c.setHSL(lerp(0.2, 0.07, t) + n1 * 0.03, lerp(0.32, 0.24, t) + n2 * 0.06, lerp(0.26, 0.25, t) + n2 * 0.05);
    if (sl > 0.5) c.offsetHSL(-0.04, -0.12, 0.06);
    return;
  }
  c.setHSL(0.22 + n1 * 0.06, 0.34 + n2 * 0.08, 0.26 + vnoise(x, z, 45, 3) * 0.06);
  if (sl > 0.5) c.offsetHSL(-0.06, -0.12, 0.05);
}

function buildTerrain(ctx, visual, mark) {
  const sf = ctx.surfAt, n = visual.n, half = visual.half, step = visual.step;
  const nearRoad = (x, z) => {
    for (let k = 0; k < NEAR_ROAD_OFF.length; k += 2) {
      const v = sf(x + NEAR_ROAD_OFF[k], z + NEAR_ROAD_OFF[k + 1]);
      if (v === SURF_ROAD || v === SURF_PAVED) return 0.45;
    }
    return 0;
  };
  // Not under the tunnels' portals: the mountain over the tunnel meets the cutting there, and between them it stood across the
  // mouth. The portal is built over the gap.
  const cell = (x, z) => mark[Math.round((z + half) / step) * n + Math.round((x + half) / step)];
  const skip = (x0, z0, x1, z1) => {
    const a = cell(x0, z0), b = cell(x1, z0), c = cell(x0, z1), d = cell(x1, z1);
    return (a === 1 || b === 1 || c === 1 || d === 1) && (a === 2 || b === 2 || c === 2 || d === 2);
  };
  const colour = (x, z, y, c) => groundColour(visual.at, x, z, y, c);
  const TILE = 300, TILE_FAR = 450, TILE_MID = 560, TILE_FAR2 = 1150, H = WORLD_HALF;
  const terrain = new THREE.Group();
  terrain.name = 'terrain';
  for (let x0 = -H; x0 < H; x0 += TILE) {
    for (let z0 = -H; z0 < H; z0 += TILE) {
      const patch = { x0, z0, size: TILE }, cx = x0 + TILE / 2, cz = z0 + TILE / 2;
      const lod = new THREE.LOD();
      lod.position.set(cx, 0, cz);
      // A level between the near and the far, and the near further out: from 4 m straight to 12 m the Carn's ridges and crags changed
      // shape as you watched -- "the ridges also render in ... you can very clearly see it. Need to make it a bit much better visually
      // when they ... get more detailed. You go closer." `window.__oldTerrainLod` for the two levels.
      const levels = window.__oldTerrainLod ? [[4, 0], [12, TILE_FAR]] : [[4, 0], [8, TILE_MID], [12, TILE_FAR2]];
      for (const [st, dist] of levels) {
        // Skirted (terrain.js addSkirt), so a fine tile beside a coarse one leaves no slit of sky between. `window.__oldSkirt`: none.
        const m = buildTerrainMesh(visual, colour, st, st > 4 ? (x, z) => nearRoad(x, z) * 1.8 : nearRoad, 0, patch, st === 4 ? skip : null,
          window.__oldSkirt ? 0 : SKIRT);
        m.renderOrder = DRAW_ORDER.ground;
        m.position.set(-cx, 0, -cz);
        lod.addLevel(m, dist);
      }
      terrain.add(lod);
    }
  }
  // Beyond the edge: the same ground from the plan, the hills going on, and the sea floor under the sea; from the map's own edge,
  // easing into the plan's over 240 m. Straight from the plan, Kilnworth's east side stood higher than the map's graded edge, and
  // between them a crack of sky ran the length of the valley.
  const edgeAt = (x, z) => {
    const d = Math.max(Math.abs(x), Math.abs(z)) - H;
    if (d <= 0) return visual.at(x, z);
    return lerp(visual.at(clamp(x, -H, H), clamp(z, -H, H)), baseHeight(x, z), smoothstep(0, 240, d));
  };
  const beyond = { half: BEYOND, at: edgeAt };
  const ring = buildTerrainMesh(beyond, (x, z, y, c) => groundColour(edgeAt, x, z, y, c), 20, null, H);
  ring.name = 'terrain-edge';
  ring.renderOrder = DRAW_ORDER.ground;
  return [terrain, ring];
}

function liftRoads(ctx, meshes) {
  const pull = { roads: [-3, -6], kerbs: [-5, -10], markings: [-7, -14] };
  for (const m of meshes) {
    liftMesh(m, ctx.at, LIFT);
    m.material = m.material.clone();
    m.material.depthFunc = THREE.LessEqualDepth;
    m.material.polygonOffset = true;
    const [f, u] = pull[m.name] || [-3, -6];
    m.material.polygonOffsetFactor = f;
    m.material.polygonOffsetUnits = u;
  }
  return meshes;
}

function buildPavements(ctx) {
  const { graph } = ctx;
  const b = new MeshBuilder();
  for (const e of graph.edges) if (e.pave && !e.dead) b.addRibbon(e.points, e.width + e.pave * 2, KERB_H, e.tag === 'esplanade' ? 0x8f877a : PALETTE.pavement);
  for (const n of graph.nodes) {
    const app = approachesAt(graph, n).filter((a) => a.edge && a.edge.pave);
    if (app.length) addNodeWedges(b, n, app, (e) => e.width * 0.5 + e.pave, KERB_H - 0.001, PALETTE.pavement);
  }
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial({ depthWrite: false }));
  mesh.renderOrder = DRAW_ORDER.pavement;
  liftMesh(mesh, ctx.at, 0.05);
  mesh.name = 'pavements';
  groundDetail(mesh, 'tarmac');
  mesh.receiveShadow = true;
  return chunkMesh(mesh, 250);
}

// =====================================================================
//  The sea and the reservoir
// =====================================================================

function buildWater(ctx) {
  const pos = [], uv = [], idx = [];
  // The sea: one sheet from the shore out past the edge of the world, under the land wherever the land is higher.
  let zMin = Infinity;
  for (let x = -BEYOND; x <= BEYOND; x += 10) zMin = Math.min(zMin, coastZ(x));
  const quad = (x0, z0, x1, z1, y) => {
    const b = pos.length / 3;
    pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    uv.push(x0 / 30, z0 / 30, x1 / 30, z0 / 30, x1 / 30, z1 / 30, x0 / 30, z1 / 30);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  // Only west of the cliffs: Kilnworth's side is all inland, and the sheet under it showed wherever its ground dipped.
  for (let x = -BEYOND; x < -60; x += 400) for (let z = zMin - 20; z < BEYOND; z += 400) quad(x, z, Math.min(-60, x + 400), Math.min(BEYOND, z + 400), SEA);
  // The reservoir, out past where the water check stops (waterAt), under the bank where the ground is higher.
  const ring = lakeOutline(1 + 7 / LAKE.rx0), b0 = pos.length / 3, NT = ring.length;
  pos.push(LAKE.x, LAKE.level, LAKE.z); uv.push(LAKE.x / 30, LAKE.z / 30);
  for (const p of ring) { pos.push(p.x, LAKE.level, p.z); uv.push(p.x / 30, p.z / 30); }
  for (let k = 0; k < NT; k++) idx.push(b0, b0 + 1 + ((k + 1) % NT), b0 + 1 + k);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const normalMap = rippleNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d4a5e, roughness: 0.1, metalness: 0.15, transparent: true, opacity: 0.9,
    normalMap, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.1, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'sea';
  mesh.receiveShadow = true;
  mesh.userData.update = (dt) => { normalMap.offset.y -= dt * 0.01; normalMap.offset.x += dt * 0.004; };
  return mesh;
}

// =====================================================================
//  Tunnels
// =====================================================================

/**
 * A tunnel along a line of points, each with the level of the road or railway at it: a slot cut through the ground at that level
 * (the heightfield the cars and the wheels ride), the mountain kept over it for what is drawn and for a net over the slot, a lined
 * tube with lamps in it, and a stone portal at each open end.
 *
 * "You have to like then drive through the mountain almost in a dark tunnel with lights in it."
 */
class Bore {
  constructor(pts, ys, { half, roof, slot, kind, name = null, open = [true, true], tight = false }) {
    this.tight = tight;
    this.pts = pts; this.ys = ys; this.half = half; this.roof = roof; this.slot = slot; this.kind = kind; this.name = name; this.open = open;
    this.S = [0];
    for (let k = 1; k < pts.length; k++) this.S.push(this.S[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    this.len = this.S[this.S.length - 1];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    this.box = { x0, x1, z0, z1 };
    this.keep = new Map();
  }

  /** The nearest point of the line: { d, y, s, end } -- `end` if it is off either end of it. */
  near(x, z) {
    const P = this.pts;
    let bd = Infinity, by = 0, bs = 0, bend = false;
    for (let k = 0; k < P.length - 1; k++) {
      const a = P[k], b = P[k + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
      let t = L2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / L2 : 0;
      const off = (k === 0 && t < 0) || (k === P.length - 2 && t > 1);
      t = clamp(t, 0, 1);
      const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
      if (d < bd) { bd = d; by = lerp(this.ys[k], this.ys[k + 1], t); bs = lerp(this.S[k], this.S[k + 1], t); bend = off; }
    }
    return { d: bd, y: by, s: bs, end: bend };
  }

  /** Inside it, within `r` of its line. */
  contains(x, z, r) {
    const B = this.box;
    if (x < B.x0 - r || x > B.x1 + r || z < B.z0 - r || z > B.z1 + r) return false;
    const q = this.near(x, z);
    return !q.end && q.d <= r;
  }

  /** Cut the slot, keeping what was there; mark the cells: 1 in the slot, 2 in front of a portal. */
  carve(hgrid, mark) {
    const { n, half, step, H } = hgrid, m = this.slot, B = this.box, pad = m + 12;
    const i0 = Math.max(0, Math.floor((B.x0 - pad + half) / step)), i1 = Math.min(n - 1, Math.ceil((B.x1 + pad + half) / step));
    const j0 = Math.max(0, Math.floor((B.z0 - pad + half) / step)), j1 = Math.min(n - 1, Math.ceil((B.z1 + pad + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i * step - half, z = j * step - half, q = this.near(x, z);
        if (q.d > m) continue;
        const k = j * n + i;
        if (q.end) {
          // In front of a portal, within a few metres of it.
          const P = this.pts, e = q.s <= 0 ? P[0] : P[P.length - 1];
          if (Math.hypot(x - e.x, z - e.z) < m + 6 && !mark[k]) mark[k] = 2;
          continue;
        }
        this.keep.set(k, Math.max(H[k], q.y + this.roof + 1.5));
        H[k] = q.y;
        mark[k] = 1;
      }
    }
  }

  /** The tube, the lamps and the portals; their walls solid. */
  build(world, visual) {
    const P = this.pts, n = P.length, half = this.half, roof = this.roof;
    const pos = [], col = [], uvs = [];
    const c = new THREE.Color();
    // The line, each end out to the portal's outer face where it is open.
    const dir = (k) => {
      const a = P[Math.max(0, k - 1)], b = P[Math.min(n - 1, k + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
    };
    const line = P.map((p, k) => ({ x: p.x, z: p.z, y: this.ys[k], s: this.S[k], d: dir(k) }));
    const OUT = 7;
    if (this.open[0]) { const d = line[0].d; line.unshift({ x: P[0].x - d.x * OUT, z: P[0].z - d.z * OUT, y: this.ys[0], s: -OUT, d }); }
    if (this.open[1]) { const d = line[line.length - 1].d; line.push({ x: P[n - 1].x + d.x * OUT, z: P[n - 1].z + d.z * OUT, y: this.ys[n - 1], s: this.len + OUT, d }); }
    // The section: a walkway each side, the lined walls, and an arched roof: [offset across, height].
    const wallTop = roof * 0.6;
    const SEC = this.tight ? [
      // No walkways: the train's shape and a hand's breadth.
      [-half + 0.06, 0.03], [-half + 0.06, 0.12], [-half, 0.12], [-half, roof - 1.15], [-half * 0.9, roof - 0.6], [-half * 0.5, roof - 0.1], [0, roof],
      [half * 0.5, roof - 0.1], [half * 0.9, roof - 0.6], [half, roof - 1.15], [half, 0.12], [half - 0.06, 0.12], [half - 0.06, 0.03],
    ] : [
      [-half + 1.2, 0.03], [-half + 1.2, 0.3], [-half, 0.3], [-half, wallTop], [-half * 0.78, roof - 0.9], [-half * 0.42, roof - 0.2], [0, roof],
      [half * 0.42, roof - 0.2], [half * 0.78, roof - 0.9], [half, wallTop], [half, 0.3], [half - 1.2, 0.3], [half - 1.2, 0.03],
    ];
    // Which bit of the section each span is: walkway edge, walkway, tiles, roof.
    // Round the section, m from its first point: the texture's u; along the line its v. TILE m to a repeat of the lining's tiles.
    const secAt = [0];
    for (let j = 1; j < SEC.length; j++) secAt.push(secAt[j - 1] + Math.hypot(SEC[j][0] - SEC[j - 1][0], SEC[j][1] - SEC[j - 1][1]));
    const TILE = 2.4;
    const tone = (j) => (j === 0 || j === 11 ? 0x4a4845 : j === 1 || j === 10 ? 0x5a5650 : j === 2 || j === 9 ? 0xb9b4a6 : 0x55524d);
    // Lamps every LAMP_GAP m, the light pooled round them, dark between: baked into the colours, which nothing else lights.
    const LAMP_GAP = this.kind === 'road' ? 16 : 30;
    const light = (s) => {
      const f = ((s % LAMP_GAP) + LAMP_GAP) % LAMP_GAP, d = Math.min(f, LAMP_GAP - f);
      return 0.16 + 0.84 * Math.exp(-((d / 6.5) ** 2));
    };
    const ptAt = (q, o, h) => [q.x - q.d.z * o, q.y + h, q.z + q.d.x * o];
    for (let k = 0; k < line.length - 1; k++) {
      const q0 = line[k], q1 = line[k + 1];
      // In 4 m pieces, so the light can pool.
      const pieces = Math.max(1, Math.round((q1.s - q0.s) / 4));
      for (let m = 0; m < pieces; m++) {
        const t0 = m / pieces, t1 = (m + 1) / pieces;
        const A = { x: lerp(q0.x, q1.x, t0), z: lerp(q0.z, q1.z, t0), y: lerp(q0.y, q1.y, t0), d: q0.d };
        const B = { x: lerp(q0.x, q1.x, t1), z: lerp(q0.z, q1.z, t1), y: lerp(q0.y, q1.y, t1), d: q1.d };
        const s = lerp(q0.s, q1.s, (t0 + t1) / 2);
        // Out past the mountain's face, daylight on it.
        const day = s < 0 || s > this.len;
        const lit = day ? 0.9 : light(s);
        for (let j = 0; j < SEC.length - 1; j++) {
          const [o0, h0] = SEC[j], [o1, h1] = SEC[j + 1];
          c.setHex(tone(j)).multiplyScalar(lit);
          const a0 = ptAt(A, o0, h0), a1 = ptAt(A, o1, h1), b0 = ptAt(B, o0, h0), b1 = ptAt(B, o1, h1);
          pos.push(...a0, ...b0, ...a1, ...a1, ...b0, ...b1);
          for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
          const u0 = secAt[j] / TILE, u1 = secAt[j + 1] / TILE, v0 = lerp(q0.s, q1.s, t0) / TILE, v1 = lerp(q0.s, q1.s, t1) / TILE;
          uvs.push(u0, v0, u0, v1, u1, v0, u1, v0, u0, v1, u1, v1);
        }
      }
    }
    // The lamps, on alternate walls.
    const box = (x, y, z, w, h, d, rot, hex) => {
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      g.rotateY(rot); g.translate(x, y, z);
      const p = g.attributes.position.array;
      c.setHex(hex);
      for (let v = 0; v < p.length; v += 3) { pos.push(p[v], p[v + 1], p[v + 2]); col.push(c.r, c.g, c.b); uvs.push(0.5, 0.5); }
    };
    let side = 1;
    for (let s = LAMP_GAP / 2; s < this.len; s += LAMP_GAP) {
      const q = line.find((p) => p.s >= s) || line[line.length - 1];
      const o = (half - 0.12) * side, rot = Math.atan2(q.d.x, q.d.z);
      if (this.tight) box(q.x, q.y + roof - 0.06, q.z, 0.35, 0.08, 1.2, rot, 0xffd27a);
      else box(q.x - q.d.z * o, q.y + wallTop + 0.35, q.z + q.d.x * o, 0.18, 0.35, 1.4, rot, 0xffd27a);
      side = -side;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.computeBoundingSphere();
    // Tiled: "make the inside of the tunnel textured". The lamps' boxes sample one plain tile.
    const tube = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map: window.__flatTunnel ? null : tunnelTexture() }));
    tube.name = 'tunnel';
    tube.castShadow = true;
    // The walls, solid: long boxes along the straight stretches.
    let k0 = 0;
    for (let k = 1; k < line.length; k++) {
      const a = line[k0], b = line[k], turn = Math.abs(Math.atan2(a.d.x * b.d.z - a.d.z * b.d.x, a.d.x * b.d.x + a.d.z * b.d.z));
      // A straight run is one wall, not a box every 60 m: the car caught the seam between two ("I hit this random edge that just froze me",
      // the railway's tunnel: 17 m/s to 4 and 0.4 damage at the join). `window.__oldBoreWalls` for the 60 m boxes.
      if (k < line.length - 1 && turn < 0.03 && b.s - a.s < (window.__oldBoreWalls ? 60 : 2000)) continue;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, len = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / (len || 1), dz = (b.z - a.z) / (len || 1), rot = Math.atan2(dx, dz);
      const y0 = Math.min(a.y, b.y) - 1, y1 = Math.max(a.y, b.y) + roof;
      for (const sd of [-1, 1]) {
        const o = (half + 0.35) * sd;
        addStaticBox(world, mx - dz * o, (y0 + y1) / 2, mz + dx * o, 0.35, (y1 - y0) / 2, len * 0.5 + 0.4, GROUP.BUILDING, rot);
      }
      k0 = k;
    }
    const out = [tube];
    if (this.open[0]) out.push(this._portal(world, visual, 0));
    if (this.open[1]) out.push(this._portal(world, visual, 1));
    return out;
  }

  /** A stone portal over the mouth: its face out past where the mountain's drawn ground stops, its piers and its arch solid. */
  _portal(world, visual, end) {
    const P = this.pts, n = P.length;
    const e = end ? P[n - 1] : P[0], f = end ? P[n - 2] : P[1];
    const l = Math.hypot(e.x - f.x, e.z - f.z) || 1, ox = (e.x - f.x) / l, oz = (e.z - f.z) / l;     // outward
    const y = end ? this.ys[n - 1] : this.ys[0];
    const W = this.slot + 6, D = 9, cx = e.x + ox * 2.5, cz = e.z + oz * 2.5, rot = Math.atan2(ox, oz);
    // As high as the mountain over the block, and a little over.
    let top = y + this.roof + 2;
    for (let a = -W; a <= W; a += 2) for (let b = -D / 2; b <= D / 2; b += 2) top = Math.max(top, visual.at(cx + ox * b - oz * a, cz + oz * b + ox * a) + 0.6);
    top = Math.min(top, y + this.roof + 14);
    const b = new MeshBuilder();
    const stone = 0x7f786c, dark = 0x55504a;
    const H0 = y - 3, hh = top - H0, half = this.half;
    // The piers' inner faces a little out from the tube's walls, not in the same plane: "a bit of flickering textures at the start
    // of the tunnel" -- the tube runs OUT m through the portal, and its walls at `half` fought the piers' faces for the same pixels.
    const GAP = 0.18, pierW = W - half - GAP;
    const c2 = Math.cos(rot), s2 = Math.sin(rot);
    // In the portal's own frame (x across, z out), then turned.
    const put = (w, h, d, lx, ly, lz, hex) => {
      const px = cx + lx * c2 + lz * s2, pz = cz - lx * s2 + lz * c2;
      b.addBox(w, h, d, px, ly, pz, hex, rot);
      return [px, pz];
    };
    for (const side of [-1, 1]) {
      const [px, pz] = put(pierW, hh, D, side * (half + GAP + pierW / 2), H0 + hh / 2, 0, stone);
      addStaticBox(world, px, H0 + hh / 2, pz, pierW / 2, hh / 2, D / 2, GROUP.BUILDING, rot);
    }
    const lintel = top - (y + this.roof);
    const [lx, lz] = put(half * 2 + GAP * 2, lintel - GAP, D, 0, y + this.roof + GAP + (lintel - GAP) / 2, 0, stone);
    addStaticBox(world, lx, y + this.roof + lintel / 2, lz, half, lintel / 2, D / 2, GROUP.BUILDING, rot);
    // The arch ring round the opening, on the face, and a coping along the top.
    put(half * 2 + 1.6, 0.9, 0.5, 0, y + this.roof + 0.45, D / 2 + 0.2, dark);
    for (const side of [-1, 1]) put(0.8, this.roof, 0.5, side * (half + 0.4), y + this.roof / 2, D / 2 + 0.2, dark);
    put(W * 2, 0.6, D + 0.6, 0, top + 0.3, 0, dark);
    // The tight one's corners, over the shoulders of its arch: open, you saw past the tube into nothing.
    if (this.tight) {
      const R = this.roof, A = [[0, R], [half * 0.5, R - 0.1], [half * 0.9, R - 0.6], [half, R - 1.15], [half + GAP, R - 1.15]], up = R + GAP, lz = D / 2 + 0.05;
      const at = (x, h) => ({ x: cx + x * c2 + lz * s2, y: y + h, z: cz - x * s2 + lz * c2 });
      for (let k = 0; k < A.length - 1; k++) {
        const [x0, h0] = A[k], [x1, h1] = A[k + 1];
        b.addFace([at(x0, h0), at(x1, h1), at(x1, up), at(x0, up)], stone);
        b.addFace([at(-x1, h1), at(-x0, h0), at(-x0, up), at(-x1, up)], stone);
      }
    }
    const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
    mesh.name = 'tunnel';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const group = new THREE.Group();
    group.name = 'tunnel';
    group.add(mesh);
    // Its name over the road tunnel's mouths.
    if (this.name && typeof document !== 'undefined') {
      const cv = document.createElement('canvas');
      cv.width = 512; cv.height = 96;
      const g2 = cv.getContext('2d');
      g2.fillStyle = '#e8e2d2'; g2.fillRect(0, 0, 512, 96);
      g2.fillStyle = '#1c1c1c'; g2.font = 'bold 64px Arial, sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle';
      g2.fillText(this.name, 256, 52);
      const tex = new THREE.CanvasTexture(cv);
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.3), new THREE.MeshLambertMaterial({ map: tex }));
      const lz2 = D / 2 + 0.47;
      plate.position.set(cx + lz2 * s2, y + this.roof + 1.6, cz + lz2 * c2);
      plate.rotation.y = rot;
      group.add(plate);
    }
    return group;
  }
}

/** The net over a tunnel's slot: the mountain drawn over it, as a collider, sunk as the heightfield is. */
function addLid(world, bore, visual, mark) {
  const { n, half, step, H } = visual;
  const B = bore.box, pad = bore.slot + 8;
  const i0 = Math.max(0, Math.floor((B.x0 - pad + half) / step)), i1 = Math.min(n - 2, Math.ceil((B.x1 + pad + half) / step));
  const j0 = Math.max(0, Math.floor((B.z0 - pad + half) / step)), j1 = Math.min(n - 2, Math.ceil((B.z1 + pad + half) / step));
  const verts = [], index = [], id = new Map();
  const vtx = (i, j) => {
    const k = j * n + i;
    let v = id.get(k);
    if (v === undefined) { v = verts.length / 3; id.set(k, v); verts.push(i * step - half, H[k] - HILL_SINK, j * step - half); }
    return v;
  };
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const ks = [j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1];
      if (!ks.some((k) => bore.keep.has(k)) || ks.some((k) => mark[k] === 2)) continue;
      const a = vtx(i, j), b = vtx(i + 1, j), c = vtx(i, j + 1), d = vtx(i + 1, j + 1);
      index.push(a, c, b, b, c, d);
    }
  }
  if (!index.length) return;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(index)).setFriction(0.9)
    .setCollisionGroups(groups(GROUP.TERRAIN, 0xFFFF)), body);
}

/**
 * Dark in the tunnel: the daylight on everything turned down while the camera is in one, back up as it comes out. The tube's own
 * light is in its colours, which nothing else lights.
 */
class TunnelDark {
  constructor(bores) { this.bores = bores; this.k = 1; this.sun = null; this.hemi = null; this.hemiLight = null; }
  update(game) {
    if (!game || !game.camera || !game.sun) return;
    const p = game.camera.position;
    let inside = 0;
    for (const b of this.bores) {
      const B = b.box;
      if (p.x < B.x0 - 10 || p.x > B.x1 + 10 || p.z < B.z0 - 10 || p.z > B.z1 + 10) continue;
      const q = b.near(p.x, p.z);
      // (A mine's runs are rounded at their ends, where they meet.)
      if ((q.end && b.kind !== 'mine') || q.d > b.half + 1 || p.y > q.y + b.roof + 1) continue;
      inside = Math.max(inside, b.depth ? b.depth(q) : clamp(Math.min(q.s, b.len - q.s) / 25, 0, 1));
    }
    const hemi = this.hemiLight || (this.hemiLight = game.scene.children.find((o) => o.isHemisphereLight));
    if (this.k >= 0.999 && inside === 0) {
      // Outside: what the weather set, kept for coming back out to.
      this.k = 1;
      this.sun = game.sun.intensity;
      this.hemi = hemi ? hemi.intensity : null;
      return;
    }
    const want = 1 - 0.82 * inside;
    this.k += (want - this.k) * 0.12;
    if (this.k > 0.998 && inside === 0) this.k = 1;
    if (this.sun !== null) game.sun.intensity = this.sun * this.k;
    if (hemi && this.hemi !== null) hemi.intensity = this.hemi * this.k;
  }
}
