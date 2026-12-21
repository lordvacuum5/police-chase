// Thin wrapper around Rapier so the rest of the game never touches the raw API.

import RAPIER from 'rapier';

/** Collision group bits. Rapier packs these as (membership << 16) | filter. */
export const GROUP = {
  TERRAIN: 0x0001,   // ground, roads
  BUILDING: 0x0002,  // static blockers
  PROP: 0x0004,      // barriers, lamp posts, trees
  VEHICLE: 0x0008,   // anything that drives
  // Light, knock-aside clutter: traffic cones and the like. Deliberately its
  // own group so the AI's obstacle sweeps ignore it -- a cone is something you
  // drive through, and a police car that brakes for one is worse than useless.
  DEBRIS: 0x0010,
  // Street furniture: lamp posts, bollards, bins, signs, signal poles. Solid
  // enough to shove a car about a bit, but invisible to every ray and sweep --
  // an AI that brakes for a bollard, or a wheel that climbs a lamp post, is
  // worse than furniture you can drive through.
  STREET: 0x0020,
  // Hills: a heightfield for the bodywork to land on (see world/terrain.js).
  // In none of the ray masks below. The wheels already ride the same surface
  // through sim.heightAt, and an AI sweep that met a hillside rising ahead of
  // it would brake for it as a wall.
  HILL: 0x0040,
  // Hedges (world/countrygen.js): something you drive through, slowed, and
  // cannot see through. In the sight mask, so they hide you; whether the AI's
  // driving sweeps see one depends on the map putting BUILDING on it as well.
  HEDGE: 0x0080,
  // The leafy top of a tree (addCanopy). Solid to a car, in no ray or sweep:
  // it starts well above a car on the ground, so the AI never needs it, and a
  // wheel must not land on it.
  CANOPY: 0x0100,
  // A jump (Haldon Vale's quarry, world/countryextras.js). Always with HILL as
  // well, so the bodywork of an upright car passes over it and only the keel
  // meets it, as on a hill; but in the wheels' mask, so they ride up it. In
  // the body's way, a ramp caught the nose and flicked the car onto its tail.
  RAMP: 0x0200,
  // Every car that is not civilian traffic, as well as VEHICLE: what a police car going through the traffic
  // unseen (Officer._ghosting) still meets, when it has stopped meeting VEHICLE.
  FORCE: 0x0400,
};

export const groups = (membership, filter) => ((membership << 16) | filter) >>> 0;

/**
 * The ground plate, and the wall round the edge of it.
 *
 * The plate is wider than the road network on every side -- 200 m of open
 * field -- and past it there is nothing to drive on at all, so `buildGround`
 * stands a wall at EDGE_FACE. It lives here rather than with the map because
 * two other things need to know where it is: the wall itself, and Vehicle,
 * which does not charge for hitting it (see takeImpact).
 */
export let PLATE_HALF = 1200;
export let EDGE_FACE = PLATE_HALF - 4;
/** A map bigger than the usual 2 km (world/common.js setWorldSize): its plate and wall move out with it. */
export function setPlateHalf(half) {
  PLATE_HALF = half;
  EDGE_FACE = half - 4;
}
/**
 * A map with its own wall nearer in than the plate's (Saltmouth's, at the heightfield's edge): where a car touches it, so hitting it
 * costs nothing either. "There is an invisible wall that does damage ... Is that the edge of the map? ... it shouldn't do damage to
 * me if it is the edge of the map." Reset by setPlateHalf, which every map's load calls first.
 */
export function setEdgeFace(face) {
  EDGE_FACE = face;
}

/** What a suspension ray is allowed to see -- deliberately not other vehicles. */
export const RAY_GROUNDS = groups(0xFFFF, GROUP.TERRAIN | GROUP.BUILDING | GROUP.PROP);
/**
 * The same, asked as a car: so it also misses what a car does not collide
 * with. That is a hedge (world/countrygen.js), which is a wall to every sweep
 * and eye in the game and something a car drives through -- and a wheel that
 * found the top of one would climb it.
 */
export const RAY_WHEELS = groups(GROUP.VEHICLE, GROUP.TERRAIN | GROUP.BUILDING | GROUP.PROP | GROUP.RAMP);

/**
 * What is worth *braking* for, as opposed to steering around.
 *
 * A building is a wall: arrive too fast and the chase is over. A tree or a
 * lamp post is a thing to miss, and a driver does not slow to walking pace for
 * one -- they go past it. Feeding props into the braking distance had units
 * crawling through anywhere with trees, which on the town map is most of it.
 */
export const RAY_SOLID = groups(0xFFFF, GROUP.TERRAIN | GROUP.BUILDING);
/** What a line-of-sight ray is allowed to see -- buildings block, vehicles do not. */
// And RAMP: Ashfield's raised decks (and its car park's floors, the quarry's jumps). "The line of sight system
// doesn't understand about the high up motorway": a unit on the street saw a car up on the deck straight through it.
export const RAY_SIGHT = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP | GROUP.HEDGE | GROUP.RAMP);

let initialised = false;

export async function initPhysics() {
  if (!initialised) {
    await RAPIER.init();
    initialised = true;
  }
  return RAPIER;
}

export function createWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // Fewer solver iterations than the default keeps a weak CPU happy; the
  // vehicles get their stability from the tyre model, not from the solver.
  world.integrationParameters.numSolverIterations = 4;
  world.integrationParameters.numAdditionalFrictionIterations = 4;
  world.integrationParameters.numInternalPgsIterations = 1;
  return world;
}

const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

/**
 * Cast a ray and return { toi, point, normal, collider } or null.
 * `origin` and `dir` are anything with x/y/z. `dir` should be normalised.
 */
export function raycast(world, origin, dir, maxToi, filterGroups = undefined, excludeBody = null) {
  _ray.origin.x = origin.x; _ray.origin.y = origin.y; _ray.origin.z = origin.z;
  _ray.dir.x = dir.x; _ray.dir.y = dir.y; _ray.dir.z = dir.z;

  const hit = world.castRayAndGetNormal(
    _ray, maxToi, true,
    undefined,          // filterFlags
    filterGroups,       // interaction groups
    undefined,          // exclude collider
    excludeBody || undefined
  );
  if (!hit) return null;

  const toi = hit.timeOfImpact !== undefined ? hit.timeOfImpact : hit.toi;
  return {
    toi,
    point: {
      x: origin.x + dir.x * toi,
      y: origin.y + dir.y * toi,
      z: origin.z + dir.z * toi,
    },
    normal: hit.normal,
    collider: hit.collider,
  };
}

// Sweep shapes, cached by half-width. Callers pass the size of the car doing
// the looking rather than a shared guess: a fixed probe is either too narrow
// for the widest car (a gap it calls clear is one that car does not fit
// through) or too wide for the rest, which is worse in a different way -- they
// refuse gaps they would sail through. There are only a handful of distinct
// widths, so the cache never grows.
const _sweepShapes = new Map();
const _sweepRot = { x: 0, y: 0, z: 0, w: 1 };
const _sweepPos = { x: 0, y: 0, z: 0 };

function sweepShapeFor(halfWidth) {
  const key = Math.round(halfWidth * 100);
  let s = _sweepShapes.get(key);
  if (!s) {
    // A car-width, car-height plate, thin along the way it is going: the
    // cross-section the car would present if it carried on. Its local +Z is
    // the direction of travel -- see aimSweep.
    s = new RAPIER.Cuboid(halfWidth, 0.5, 0.25);
    _sweepShapes.set(key, s);
  }
  return s;
}

/**
 * Point the swept plate along the direction it is being swept.
 *
 * It used to be left at the world's own rotation, which made every obstacle
 * check depend on which way the car happened to be pointing. Heading north or
 * south the plate was 2.2 m wide and 0.7 m deep -- right. Heading east or west
 * it was the other way about: 0.7 m wide, so it threaded past trunks the car
 * would have hit, and 2.2 m deep, so it reported things in the way from over a
 * metre further back than they were. Both of the complaints about the pack
 * come out of that one line: "they have a bubble around all these objects that
 * is too big" and "they still crash into trees at that high speed", depending
 * on which way the car was facing when it happened.
 */
function aimSweep(dir) {
  const half = Math.atan2(dir.x, dir.z) * 0.5;
  _sweepRot.x = 0;
  _sweepRot.y = Math.sin(half);
  _sweepRot.z = 0;
  _sweepRot.w = Math.cos(half);
}

/**
 * Sweep a car-width box along `dir` and return the distance to the first thing
 * it touches, or `maxToi` if the way is clear.
 *
 * A ray is a line with no width. A fan of them can thread either side of a
 * tree or clip past the corner of a building and report open road, which is
 * exactly how a car two metres wide ends up wrapped round a lamp post that
 * nothing ever saw. Sweeping the actual shape asks the question the car cares
 * about: will *this* fit through there.
 */
export function sweepBox(
  world, origin, dir, maxToi, filterGroups = undefined, excludeBody = null, halfWidth = 1.0,
) {
  _sweepPos.x = origin.x; _sweepPos.y = origin.y; _sweepPos.z = origin.z;
  aimSweep(dir);
  const hit = world.castShape(
    _sweepPos, _sweepRot, dir, sweepShapeFor(halfWidth),
    0, maxToi, true,
    undefined, filterGroups, undefined, excludeBody || undefined,
  );
  if (!hit) return maxToi;
  const toi = hit.time_of_impact !== undefined ? hit.time_of_impact
    : (hit.timeOfImpact !== undefined ? hit.timeOfImpact : hit.toi);
  return toi === undefined ? maxToi : toi;
}

/** True if nothing solid sits between two world points. */
export function hasLineOfSight(world, a, b, pad = 0.0, mask = RAY_SIGHT) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-3) return true;
  const dir = { x: dx / len, y: dy / len, z: dz / len };
  const hit = raycast(world, a, dir, len - pad, mask, null);
  return hit === null;
}

/**
 * What a *driver* counts as being in the way, as opposed to what an eye does.
 *
 * Seeing and driving are different questions. A tree hides a car, so it blocks
 * sight; but a tree is a thing you steer round, not a wall, and treating one
 * as a blocked way through is what made units refuse gaps in woodland and go
 * the long way by road -- "they seem too scared about hitting trees, they
 * don't go in small gaps between trees". Worse, a trunk drifting in and out of
 * a seventy-metre corridor flipped the answer several times a second, and the
 * unit changed its mind with it.
 */
export const RAY_WALL = groups(0xFFFF, GROUP.BUILDING);

/**
 * A traffic cone: a light, tippable dynamic body.
 *
 * Modelled as a cone rather than a box so it rolls and topples the way one
 * does, and given a real (small) mass so hitting it costs the car almost
 * nothing while the cone itself goes flying. It only collides with vehicles
 * and the ground -- not with other cones, and not with anything the AI probes
 * for, so a scattered cone never becomes an obstacle the police brake for.
 */
/**
 * Loose things kept on the ground they are drawn on: knocked lamp posts, bins and signs (game/streetprops.js) and every cone. The
 * colliders under a pavement are 0.35 m below the kerb the cars drive on (Sim.heightAt), so a lamp post knocked over lay 0.2 m under
 * it, gone: "Sometimes like streetlights just kind of vanish into the ground, kind of sink into the ground." And cones, "sometimes like
 * half of them are in the grounds ... I want everything you knocked over and stuff to be still on the ground." Each step (keepUp) one
 * whose lowest corner is up to KEEP_DEEP m under that surface is lifted onto it and stops falling; further down than that it is under
 * a bridge or a deck, not under the road, and left. `window.__oldSink`: as before.
 */
const KEEP = new Map();
const KEEP_DEEP = 1.0;
export function keepOnGround(body, hx, hy, hz) { KEEP.set(body.handle, { hx, hy, hz }); }
const _corner = (r, x, y, z) => {
  const ix = r.w * x + r.y * z - r.z * y, iy = r.w * y + r.z * x - r.x * z, iz = r.w * z + r.x * y - r.y * x, iw = -r.x * x - r.y * y - r.z * z;
  return iy * r.w - iw * r.y - iz * r.x + ix * r.z;
};
export function keepUp(world, heightAt) {
  if (!heightAt || window.__oldSink) return;
  for (const [h, e] of KEEP) {
    const body = world.bodies.get(h);
    if (!body) { KEEP.delete(h); continue; }
    if (body.isSleeping()) continue;
    const t = body.translation(), r = body.rotation();
    let low = Infinity;
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) low = Math.min(low, _corner(r, a * e.hx, b * e.hy, c * e.hz));
    const under = heightAt(t.x, t.z) - (t.y + low);
    if (under <= 0.005 || under > KEEP_DEEP) continue;
    body.setTranslation({ x: t.x, y: t.y + under, z: t.z }, true);
    const v = body.linvel();
    if (v.y < 0) body.setLinvel({ x: v.x * 0.9, y: 0, z: v.z * 0.9 }, true);
  }
}

export function addCone(world, x, y, z, radius = 0.30, height = 0.75) {
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y + height * 0.5, z)
      .setLinearDamping(0.35)
      .setAngularDamping(0.6)
      .setCcdEnabled(true),
  );
  const col = RAPIER.ColliderDesc.cone(height * 0.5, radius)
    .setDensity(38)               // ~2.5 kg for this size: it flies, you do not
    .setFriction(0.55)
    .setRestitution(0.12)
    .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.TERRAIN | GROUP.HILL | GROUP.VEHICLE | GROUP.RAMP));
  world.createCollider(col, body);
  // Its box, a little inside the cone's widest: lying down, the rim is what touches.
  keepOnGround(body, radius * 0.85, height * 0.5, radius * 0.85);
  return body;
}

/** Static box helper -- used for buildings, barriers and bridge decks. */
export function addStaticBox(
  world, cx, cy, cz, hx, hy, hz, group = GROUP.BUILDING, rotY = 0,
  filter = group === GROUP.STREET ? (GROUP.TERRAIN | GROUP.HILL | GROUP.VEHICLE) : 0xFFFF,
) {
  const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz);
  if (rotY !== 0) {
    const h = rotY * 0.5;
    bodyDesc.setRotation({ x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) });
  }
  const body = world.createRigidBody(bodyDesc);
  if ((group & GROUP.BUILDING) && !(group & GROUP.HEDGE)) noteBlock(world, cx, cz, hx, hz, rotY);
  const col = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
    .setFriction(0.9)
    .setRestitution(0.05)
    .setCollisionGroups(groups(group, filter));
  world.createCollider(col, body);
  return body;
}

/**
 * A tree's trunk: a cylinder `r` round, 5.2 m tall, standing on `y`. It was a 1.3 m square box for every tree, round trunks 0.5-1 m
 * across, and its corners reached 0.9 m from the middle: "it didn't look like I was actually hit the tree. Like I could see a gap
 * between me ... and the tree" (world/trees.js trunkRadius).
 */
export function addTrunk(world, x, y, z, r) {
  // Kept by 10 m cell, for treeCover.
  if (!world.__trunks) world.__trunks = new Map();
  const key = Math.floor(x / 10) * 100003 + Math.floor(z / 10);
  let cell = world.__trunks.get(key);
  if (!cell) world.__trunks.set(key, (cell = []));
  cell.push(x, z);
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y + 2.6, z));
  const c = world.createCollider(RAPIER.ColliderDesc.cylinder(2.6, r).setFriction(0.9).setRestitution(0.05)
    .setCollisionGroups(groups(GROUP.PROP, 0xFFFF)), body);
  // Which colliders are trees (game/heat.js _boxedIn).
  (world.__trunkColliders || (world.__trunkColliders = new Set())).add(c.handle);
  return body;
}

/** How many tree trunks stand within `r` m of (x, z). */
export function treeCount(world, x, z, r = 9) {
  const T = world && world.__trunks;
  if (!T) return 0;
  let n = 0;
  for (let i = Math.floor((x - r) / 10); i <= Math.floor((x + r) / 10); i++) {
    for (let j = Math.floor((z - r) / 10); j <= Math.floor((z + r) / 10); j++) {
      const c = T.get(i * 100003 + j);
      if (!c) continue;
      for (let k = 0; k < c.length; k += 2) if ((c[k] - x) ** 2 + (c[k + 1] - z) ** 2 < r * r) n++;
    }
  }
  return n;
}

export { RAPIER };

/**
 * The solid part of a tree's crown, as well as its trunk.
 *
 * "With the trees, when I do a small jump, I seem to be able to go through
 * them if I'm in midair, or some trees almost don't seem solid." Every tree
 * was collided as its trunk alone: a box 1.3 m across and 5.2 m tall, under a
 * crown drawn 5-12 m across starting 2-4 m off the ground. A car on the
 * ground met the trunk; a car in the air went through the leaves, and one
 * clipping the edge of a crown passed through what it could see.
 *
 * The crown is drawn as a box tapering to a fifth of its width at the top;
 * this collides the lower part of it, a little inside what is drawn. `cy`
 * and `ch` are the drawn crown's centre height and height above `ground`,
 * `w` its width at the bottom.
 */
/** The lowest a crown's collider starts above the ground: over the tallest car's roof. */
const CANOPY_CLEAR = 3.0;

export function addCanopy(world, x, z, ground, cy, ch, w) {
  // Never low enough to catch the roof of a car on the ground: nothing in
  // the AI looks for it, and an invisible bough that stops a police car dead
  // would be the worst kind of bug.
  const bottom = Math.max(CANOPY_CLEAR, cy - ch * 0.5);
  const top = cy - ch * 0.5 + ch * 0.6;
  if (top - bottom < 0.5) return;
  const hh = (top - bottom) * 0.5;
  const hw = w * 0.35;
  // Hit by nothing: "tree foliage not solid", the trunk only. Still there for Air Rescue to keep its landings out from under the trees
  // (game/airrescue.js reads what a collider is, not what it hits). `window.__solidCrowns` for the old solid crowns.
  const solid = typeof window !== 'undefined' && window.__solidCrowns;
  addStaticBox(world, x, ground + bottom + hh, z, hw, hh, hw, GROUP.CANOPY, 0, solid ? 0xFFFF : 0);
}

/**
 * Every building's footprint, kept while a map is being built so the trees
 * planted after the buildings can stay out of them.
 *
 * "Mainly on the new map, but on the UK map as well. Sometimes trees are like
 * inside buildings." The trees were only ever kept off the roads: a copse on
 * the edge of a village, or the woods round a farm, planted trunks and crowns
 * through walls and barn roofs. Rapier cannot be asked here -- its scene
 * queries only see colliders after a step -- so the boxes are noted as they
 * are made, in 32 m cells, and the game drops the list (sets it to null) once
 * the map is built.
 */
const BLOCK_CELL = 32;
function noteBlock(world, x, z, hx, hz, rot) {
  if (world.__blocks === null) return;
  if (!world.__blocks) world.__blocks = new Map();
  const r = Math.hypot(hx, hz);
  const b = { x, z, hx, hz, c: Math.cos(rot), s: Math.sin(rot) };
  for (let i = Math.floor((x - r) / BLOCK_CELL); i <= Math.floor((x + r) / BLOCK_CELL); i++) {
    for (let j = Math.floor((z - r) / BLOCK_CELL); j <= Math.floor((z + r) / BLOCK_CELL); j++) {
      const k = i * 4096 + j;
      let list = world.__blocks.get(k);
      if (!list) world.__blocks.set(k, list = []);
      list.push(b);
    }
  }
}

/** Does a circle of radius `r` at (x, z) touch any building noted so far? */
export function nearBuilding(world, x, z, r) {
  const blocks = world.__blocks;
  if (!blocks) return false;
  for (let i = Math.floor((x - r) / BLOCK_CELL); i <= Math.floor((x + r) / BLOCK_CELL); i++) {
    for (let j = Math.floor((z - r) / BLOCK_CELL); j <= Math.floor((z + r) / BLOCK_CELL); j++) {
      const list = blocks.get(i * 4096 + j);
      if (!list) continue;
      for (const b of list) {
        // Into the box's own frame (addStaticBox turns it by rotY about y).
        const dx = x - b.x, dz = z - b.z;
        const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
        const ox = Math.max(0, Math.abs(lx) - b.hx), oz = Math.max(0, Math.abs(lz) - b.hz);
        if (ox * ox + oz * oz < r * r) return true;
      }
    }
  }
  return false;
}
