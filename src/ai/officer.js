// One police unit.
//
// The officer owns a vehicle and a Driver, and translates whatever role the
// dispatcher has given it into a point to aim at and a speed to hold. It does
// not decide strategy -- that is the dispatcher's job -- but it does decide
// how to execute, which is where an individual unit's skill shows up.

import * as THREE from 'three';
import { cornerSpeedLimit } from '../physics/tyre.js';
import { Motorway } from './motorway.js';
import { Driver, SKILL } from './driver.js';
import { pitUpdate, swipeUpdate, relativeTo, boxAim, boxSpeed } from './tactics.js';
import { planFast } from './fastplan.js';
import { hasLineOfSight, sweepBox, raycast, groups, GROUP, RAY_SOLID, RAY_WALL, RAY_GROUNDS } from '../physics/world.js';
import { WORLD_HALF } from '../world/common.js';
import { clamp, clamp01, lerp, dist2, sign, damp, closestOnSegment } from '../util/math.js';
import { requestPlan, planLocal } from './localplan.js';
import { freeLine } from './freeline.js';
import { MineRun } from './minerun.js';
// A cycle (traffic.js takes ROLE from here), safe because neither side uses the
// other's exports until the game is running.
import { spurNodes } from '../game/traffic.js';
/** Out of the way of a siren (Officer._makeWay): coming within this, m; and stopped this long after, s. */
const MAKE_WAY_RANGE = 70, MAKE_WAY_HOLD = 4;

/**
 * How far back a turn starts, in metres: the tangent length of the fillet the
 * route is rounded with. See RoadGraph.pathToPoints.
 */
const LANE_CORNER = 9;
/** Where it is going further than this, m, from any junction: routed to the place on its road (Officer._goTo). */
const LONG_ROAD = 60;
/** On a mountain road, this near them, m, it may leave it to get at them. */
const STEEP_CLOSE = 25;
/**
 * A unit boxed in among buildings that has given up on the direct line keeps
 * to the road route until it has covered this far, or for this long. See the
 * road fallback in _driveDirect.
 */
const FALLBACK_GO = 25;
const FALLBACK_MAX = 20;
/**
 * A local plan is remade once fewer than LP_TAIL of its points (0.4 m each)
 * are left and it is at least LP_REPLAN seconds old, and in any case after
 * LP_MAXAGE.
 */
const LP_REPLAN = 1.5;
const LP_TAIL = 20;
const LP_MAXAGE = 6;
/** Inside this, metres from the target, the chase is for contact, not planning. */
const LP_NEAR = 25;
/** How far round the middle of its beat a patrol goes, m. */
const BEAT_R = 600;
/** The railway (_railFollow): how near the line the target must be, and this unit, m. */
const RAIL_ON = 5;
const RAIL_NEAR = 12;
/** ...and how close behind it hands over to the ordinary chase, m. */
const RAIL_CONTACT = 12;
/** ...and how far either side of a level crossing it leaves to the roads, m. */
const RAIL_CROSSING = 15;

/**
 * The open-ground racing line (ai/freeline.js): whether a unit in a hurry
 * routes along it, and the speed below which it does not bother.
 */
const FREE_LINE = () => !(typeof window !== 'undefined' && window.__freeLine === false);
const FREE_FROM = 6;

/**
 * Straight across to a point instead of round by road -- see
 * Officer._crossCountry: the furthest it will try, and how much longer the
 * road has to be (as a multiple of the straight line) to bother.
 */
const PROPS_ONLY = groups(0xFFFF, GROUP.PROP);
const CROSS_MAX = 250;
const CROSS_SAVING = 1.35;
/** How far either side of a line off the road must be free of trees, m. */
const CROSS_TREES = 3;
/**
 * The held aim point in a wood (_holdWoodsAim): how long since a trunk was last in
 * the strip it still counts, s; nearer than this it goes for the car itself, m;
 * how far ahead of the target, s and at most m; and what uses a point up: age, s,
 * the car within this of it, m, the target this far from it, m.
 */
const WOOD_SEEN = 3;
const WOOD_NEAR = 18;
const WOOD_LEAD = 1.4;
const WOOD_MAX = 40;
const WOOD_HOLD = 3;
const WOOD_REACHED = 10;
const WOOD_DRIFT = 45;
/**
 * The long-range line (_fastLine): nearer than this it goes for the car itself, m;
 * under this speed it is the local planner's, m/s; how often it is planned again,
 * s; how far off it or how little of it left means now, m.
 */
const FAST_FROM = 35;
const FAST_SPEED = 8;
const FAST_EVERY = 0.8;
/** The least time between any two plans, across the force, s. */
const FAST_GAP = 1 / 30;
const FAST_OFF = 8;
const FAST_SHORT = 25;
/** A wreck on the brakes this hard down to this speed, m/s, then locked. */
const WRECK_BRAKE = 0.5;
const WRECK_ROLL = 4;
/** About to hit another car: within this far, m, and this long at the speed they are closing, s. */
const BUMP_LOOK = 30;
const BUMP_SOON = 0.2;
/** Officer._canBeSeen: nearer than this to the camera counts whichever way it faces; in the picture out to this; a person's car this near, m; margin round the picture, rad. */
const SEEN_NEAR = 25;
const SEEN_FAR = 400;
const SEEN_OTHER = 200;
const SEEN_MARGIN = 0.1;
const _seen = new THREE.Vector3();
/** Leaving a road for a line: the target at least this far, m; the road this many times as long; asked this often, s. */
const SHORT_FROM = 70;
const SHORT_SAVING = 1.25;
const SHORT_EVERY = 1;

/** The parked tractor as the planner's boxes are, wherever it has been shoved to. */
function parkedBox(rig) {
  const { body, span } = rig.userData;
  const p = body.translation(), r = body.rotation();
  const yaw = 2 * Math.atan2(r.y, r.w), mid = (span.z0 + span.z1) * 0.5, hz = (span.z1 - span.z0) * 0.5;
  return {
    x: p.x + Math.sin(yaw) * mid, z: p.z + Math.cos(yaw) * mid, hx: span.hx, hz,
    c: Math.cos(yaw), s: Math.sin(yaw), rad: Math.hypot(span.hx, hz),
  };
}
/** Keeping to the lane rather than aiming between trees: how far off the target must be, m; room a trunk must leave beyond the car, m; how long it holds, s. */
const TREE_LINE_FROM = 30;
const TREE_LINE_ROOM = 1;
const TREE_LINE_HOLD = 1.5;
/** Grass a direct chase may cross to a target on the road, in hedged country -- see _pursue. */
const CROSS_GRASS = 20;
/** Open ground: further off than this, m, with nothing within OPEN_CLEAR ahead, a unit may close at up to OPEN_CLOSE m/s above the target's speed. See _pursue. */
const OPEN_FROM = 90;
const OPEN_CLEAR = 30;
const OPEN_CLOSE = 45;
/** The share of its grip a patrol car plans a corner on. See the role switch in update. */
const PATROL_CORNER = 0.6;
/** Seconds a patrol waits behind traffic that is not moving before it turns round. See update. */
const PATROL_GIVE_UP = 20;
/**
 * Whether the hedged-country rules above apply: keep to the lanes when the
 * target is on one, and count a straight line across the fields as closed.
 * They were made for hedges a car could not get through. `window.__fieldRules`
 * sets it for rigs.
 */
function fieldRules(game) {
  if (!game.sim.terrainAt) return false;
  return window.__fieldRules === undefined ? FIELD_RULES : window.__fieldRules;
}
const FIELD_RULES = false;
const _ccDir = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
const _ccFrom = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };

/**
 * The flight recorder: how many seconds each unit keeps, and how often it
 * writes a line. See Officer._record and Game._policeReport.
 */
const TRACE_SECS = 12;
const TRACE_EVERY = 0.1;

/**
 * A rolling roadblock's squeeze -- see Officer._block. It starts once the
 * target is within SQUEEZE_RANGE metres behind the line, and over SQUEEZE_TIME
 * seconds of being there the line slows from 0.88 of the target's speed to
 * SQUEEZE_FLOOR of it.
 */
const SQUEEZE_RANGE = 30;
const SQUEEZE_TIME = 8;
const SQUEEZE_FLOOR = 0.5;
/**
 * The fillet a unit in a hurry's route takes a junction with -- see _routeTo
 * and RoadGraph.roundCorners. 16 until the arc limit could read a route's
 * curve properly (Driver ROUTE_ARC_SPAN), after which 30 is quicker round
 * tests/turnin.js (exit 4.78 -> 4.33 s, slowest 38 -> 43 km/h, no grass or
 * contact). `window.__cutCorner` sets it for rigs.
 */
const CUT_CORNER = 30;
/** The tightest turn a unit in a hurry plans for. See Driver.arcFloor. */
/**
 * The tightest turn a pursuit unit's speed limiter will believe in, in metres --
 * 13 of them is 38 km/h. Raising it is the most direct possible answer to "they
 * need to go round corners extremely fast", and it does not work. Grid map,
 * eight routes at 90 kph:
 *
 * | floor | mean | with it | behind | hits | lost it |
 * |---|---|---|---|---|---|
 * | 13 m | 70 kph | 35% | 117 m | 29 | 0x  |
 * | 19 m | 63 kph | 34% | 156 m | 21 | 2x  |
 * | 26 m | 66 kph | 35% | 138 m | 46 | 10x |
 *
 * At 19 they are five metres further off the road and 39 m further back; at 26
 * the contacts half again and ten of them spin. They believe the corner is
 * wider than it is, arrive at a speed the corner will not take, and run out of
 * road -- which is the same finding as the grip sweep, the lookahead sweep, the
 * wall-clamp margins and WALL_TURN.
 */
/**
 * The close-chase racing line: how far inside the target's own arc to aim, in
 * metres at a full bite, and the widest corner worth cutting. See _cutInside.
 *
 * Swept on tests/keepup.js, eight town routes against a 90 km/h ghost:
 *
 * | metres | mean | with it | behind | hits | wrecked |
 * |---|---|---|---|---|---|
 * |  0 | 53 kph | 65% | 72 m | 51 | 1 |
 * |  7 | 56 kph | 67% | 61 m | 44 | 0 |
 * | 12 | 57 kph | 64% | 75 m | 47 | 1 |
 *
 * Seven. Twelve is quicker in a straight line and gives the distance back --
 * cut that hard and the chord leaves the road the target is on.
 */
/** Turning after a car that has turned off: within this of it, m; closing at no more than this, m/s; the road's room, m. */
/** Further off than this the motorway is worth asking about, m; what it makes along the streets, and straight at you, m/s (tests/jumpoff.js chases). */
const BY_ROAD = 320;
const STREET_PACE = 19;
const DIRECT_PACE = 28;
/** Officer._steepTo: a grade over any STEEP_EVERY m, or end to end; nearer than STEEP_NEAR or further than STEEP_FAR m not asked. */
/** Officer._shoveClear. */
const JAM_FOR = 4, JAM_NEAR = 8, JAM_PUSH = 3;
const STEEP_STEP = 0.6, STEEP_ALL = 0.35, STEEP_EVERY = 5, STEEP_NEAR = 12, STEEP_FAR = 400;
const TURN_NEAR = 70;
const TURN_CLOSE = 4;
const TURN_ROOM = 8;
const CUT_INSIDE = 7;
const CUT_INSIDE_MAXR = 70;

const CUT_ARC = 13;
/**
 * How far behind a unit has to be for the rubber band to be at full stretch.
 * `bandReach` and `bandScale` on an officer scale this and the band itself,
 * for the sweep in tests/keepup.js.
 */
/**
 * How much more than its own width a unit wants before it will be *routed* down a
 * gap. Wider than Driver.squeezeWidth allows for on the way through, because
 * committing a whole route to a gap is a bigger decision than deciding to take
 * one that is in front of you: a scrape is a knock, and a route that does not fit
 * is a unit stuck in an alley.
 */
const CUT_CLEARANCE = 1.2;

/** How far behind a unit has to be before a gap between buildings is worth it. */
const CUT_FROM = 140;

/** The most of a turn a lead point will follow round, in radians. */
const ARC_LEAD_MAX = 1.2;

/** How much of the target's turn the lead point follows -- see Officer._leadAim. */
const ARC_LEAD_SHARE = 0.6;

/** Whether to follow it at all. Off: measured, see Officer._leadAim. */
const ARC_LEAD = false;

const BAND_REACH = 130;
/** Five stars and the lockdown, on top of the band: engine (and less drag) at range, grip, and stability (Officer._updateAssist). */
const FIVE_BOOST = 1.6;
const FIVE_GRIP = 2.0;
const FIVE_STABILITY = 1.4;
const FIVE_BELIEF = 1;
const FIVE_BOLD = 1.5;
/** How hard a chasing unit presses, as a share of its car, at one to five stars (Officer.pace); and the road limit it may exceed by. */
const TIER_PACE = [0.8, 0.8, 0.86, 0.94, 0.98, 1.0];
const TIER_LIMIT = [1.7, 1.7, 2.2, 3.0, 3.0, 3.0];
/**
 * After a person, the same: "you need to make them quite a lot slower ... just make them more tame ... once you get to wanted level 3,
 * then kind of start ramming". Their top speed was the only thing turned down and they are seldom at it; so these bring the corners
 * (PERSON_GRIP, of the grip they reckon on) down too. What each wants to hit you, at each star (Officer.ramAggression).
 */
const PERSON_PACE = [0.58, 0.58, 0.7, 0.9, 0.98, 1.0];
const PERSON_LIMIT = [1.2, 1.2, 1.5, 2.6, 3.0, 3.0];
// "Can you make the police cars a little bit better at cornering? Just like at ... level 1": with the 70 and 90 mph tops (PERSON_TOP)
// holding them down on the straights, the corners need not as well.
const PERSON_GRIP = [0.85, 0.85, 0.9, 0.95, 1, 1];
const PERSON_RAM = [0, 0, 0, 0.12, 0.5, 0.9];
/** The fastest they go at one and two stars, m/s: 70 and 90 mph. */
const PERSON_TOP = [Infinity, 31.3, 40.2];
/** Below this wanted level nobody means to touch you. */
const CONTACT_FROM = 3;
/** Below this speed of the car being chased, m/s, no dropping back for a run-up after a hit (Officer._pursue). */
const RESET_MIN = 9;
/** A unit gone by the roads for want of a line of sight keeps to them this long after, s (Officer._pursue). */
const ROAD_DWELL = 2.5;

/** TIER_PACE / TIER_LIMIT at a wanted level that need not be whole. */
function tierAt(table, h) {
  const x = clamp(h, 1, 5);
  const i = Math.floor(x), u = x - i;
  return i >= 5 ? table[5] : lerp(table[i], table[i + 1], u);
}
function paceAt(h, person) { return tierAt(person ? PERSON_PACE : TIER_PACE, h); }

/**
 * How much extra grip a unit at full stretch of the rubber band gets, on top of
 * the 0.35 every engaged unit has. Cornering speed goes as the square root of
 * grip, so this is about a fifth more speed through a corner for a car that is a
 * long way back -- and nothing at all for one on your bumper.
 *
 * Swept again after the three fixes in _updateAssist, on the chance that a
 * balanced, eased, partly-believed bonus could be turned up where the raw one
 * could not. It cannot. Four routes behind a 150 km/h ghost, alternating the two
 * settings so the noise is visible:
 *
 *   | extra grip | with it | contacts | sliding | lost the back end |
 *   |------------|---------|----------|---------|-------------------|
 *   | 0.35       |   29%   |    16    |    4%   |        3x         |
 *   | 1.05       |   27%   |    29    |    7%   |        7x         |
 *   | 0.35       |   29%   |    10    |    4%   |        3x         |
 *   | 1.05       |   26%   |    22    |    7%   |        9x         |
 *
 * The sliding and the spins repeat exactly; the contacts roughly double; and
 * nothing comes back for it -- time spent with the car is flat to slightly worse
 * and the finishing distance is noise. In the gaps more of it does help, 124 m
 * behind at 1.05 against 137 at 0.35, but on sixteen contacts against ten.
 *
 * The reason is that tyre force stopped being the constraint once there was
 * enough of it to hold the line the driver asks for. Beyond that, more grip only
 * raises the speed the driver commits to -- Driver._mu() reads it -- and that
 * speed is spent arriving at the *next* corner too fast. Partial belief bounds
 * the overcommitment; raising the grip raises the believed figure in proportion
 * and hands it straight back.
 *
 * See Officer._updateAssist.
 */
const BAND_GRIP = 0.35;

/**
 * Over how many metres the band's help fades in above 30 m, how much extra
 * stability assist a unit at full stretch gets, and how fast grip and stability
 * are allowed to move. See Officer._updateAssist: the fade used to be 20 m and
 * the two were applied instantly, which is how a unit closing on the target lost
 * its grip in the middle of a corner.
 */
const BAND_FADE = 38;

/**
 * How sideways a police car is ever allowed to get, radians -- about 17
 * degrees, a hard corner, not a slide. See Vehicle._guardSpin.
 * `window.__noSpin = 0` turns the guard off for rigs.
 */
const NO_SPIN = 0.3;
const BAND_STABILITY = 0.6;
const BAND_EASE = 1.5;

/**
 * Extra steering lock at full stretch of the band, above what the grip limit
 * allows. Zero, and the measurement is the point.
 *
 * "Give them a better turning circle at high speed." It can be given -- the limit is
 * atan(wheelbase * latLimit / v^2), and `assist.steer` scales it, police only, still
 * clamped to the rack's own maximum -- and it does make them turn harder. It does
 * not make them better. Four routes behind a 150 km/h ghost:
 *
 *   | extra lock | mean | with it | behind | hits | wrecked | tyre used |
 *   |------------|------|---------|--------|------|---------|-----------|
 *   | none       |  69  |   27%   | 167 m  |  15  |    0    |    59%    |
 *   | +25%       |  62  |   24%   | 248 m  |  27  |    1    |    73%    |
 *   | +50%       |  68  |   23%   | 170 m  |  15  |    0    |    70%    |
 *
 * The tyre usage goes up by ten points and more, so the lock is being used; the time
 * spent with the car goes down. They were never short of lock. What decides a corner
 * here is the speed they arrive at it, and that is the pure-pursuit arc clamp, which
 * has now turned away six separate attempts: the plan's radius, a grip-limited
 * planner fan, a longer lookahead, more believed grip, a cornering lead, and this.
 */
const BAND_STEER = 0;

/**
 * The share of the driver's asked-for slip angle that is actually given -- off,
 * because a *physical* drift costs them the corner it decorates. Measured three
 * ways on `tests/keepup.js`, 8 routes at 90 kph, each pair inside one page session:
 *
 * | | with it | behind | hits | lost it | sideways |
 * |---|---|---|---|---|---|
 * | rotate 1, no drift | 67% | 67 m | 43 | 11x | 2% |
 * | rotate 1, drift    | 63% | 93 m | 53 | 17x | 3% |
 * | rotate 2, no drift | 61% | 86 m | 42 | 10x | 4% |
 * | rotate 2, drift    | 59% | 113 m | 49 | 11x | 2% |
 *
 * and then again with the tyre held at its peak past the slip peak, so that being
 * sideways gives nothing away (Vehicle._driftHold, tyreForces' `holdPeak`):
 *
 * | | with it | behind | hits | lost it | sideways |
 * |---|---|---|---|---|---|
 * | no drift | 63% | 98 m | 37 | 5x | 2% |
 * | drift    | 62% | 111 m | 46 | 15x | 3% |
 *
 * Worse every time, and barely sideways for it: 2% of the chase at an angle
 * becomes 3%. The reason is the rest of the car. The driver counter-steers against
 * slip (Driver._wantDrift's own steering unwinds as the angle builds), the
 * stability assist limits it, and the tyre direction still opposes the slip
 * vector -- so the yaw torque spends itself fighting three things, the car hovers
 * near straight, and when it does let go it lets go properly: spins triple.
 *
 * The request was "it can just look like drifting, it's kind of fake", and the
 * honest reading of these numbers is that the fake has to be faker than this:
 * a rendered attitude, not a real one. That is the next thing to build; the
 * machinery below stays, measured and off, because it is what says why.
 *
 * DRIFT_EASE is slow on purpose: a yaw torque that arrives in one frame is a
 * flick, and a drift that ends in one frame is a snap. See _updateAssist.
 */
/**
 * How much of the rotation assist a corner on its own can call up, rather than
 * distance behind. Worth trying because the rotation assist is the one thing that
 * has helped and the band switches it off inside 30 m, which is where the tight
 * corners are. Grid map, eight routes at 90 kph:
 *
 * | | mean | with it | behind | hits | lost it |
 * |---|---|---|---|---|---|
 * | 0   | 70 kph | 35% | 117 m | 29 | 0x |
 * | 0.5 | 68 kph | 36% | 123 m | 24 | 2x |
 * | 1.0 | 70 kph | 35% | 133 m | 45 | 7x |
 *
 * 0.5 buys five fewer contacts and nothing else; 1.0 rotates them into things.
 * Off, because a knob that changes nothing is worse than no knob.
 */
const ROTATE_CORNER = 0;

const BAND_DRIFT = 0;
const DRIFT_EASE = 2.5;

/** How hard a unit at full stretch is helped round a corner -- see _updateAssist. */
/**
 * The rotation assist's share -- see Vehicle, where the torque is applied.
 * Swept on `tests/keepup.js` at 90 kph. Four routes said 0.5 was worth 7 points
 * of with-it and 1.0 another 6; eight routes said most of that was which bit of
 * town, and the real effect is smaller and elsewhere:
 *
 * | | mean | with it | behind | hits | lost it |
 * |---|---|---|---|---|---|
 * | 0   | 55 kph | 62% | 80 m | 55 | 13x |
 * | 0.5 | 56 kph | 62% | 73 m | 48 | 11x |
 * | 1.0 | 58 kph | 68% | 47 m | 49 | 7x  |
 * | 2.0 | 56 kph | 61% | 86 m | 42 | 10x |
 *
 * 1.0, and the thing it really buys is fewer spins: a car that is rotated into
 * the corner does not understeer to the limit and then snap. Above that it
 * rotates more than the corner asked for and gives the ground back.
 */
const BAND_ROTATE = 1;

const _aim = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _aim2 = new THREE.Vector3();
// Scratch for _cutInside.
const _cut = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _dirTmp = new THREE.Vector3();
const _origin2 = new THREE.Vector3();

/** Longest a searching unit keeps trying to reach one spot, seconds. */
const SPOT_PATIENCE = 28;
/**
 * Top speed on the road between search spots, m/s: about 110 km/h, "maybe not at full speed, but relatively fast". It was 22 (80 km/h),
 * SEARCH_PACE_WAS, which window.__slowSearch brings back with the rest of the old search (Dispatcher.searchReach).
 */
const SEARCH_PACE = 30;
const SEARCH_PACE_WAS = 22;
/** Level six's searching pace, m/s (game/lockdown.js). */
const LOCK_SEARCH_PACE = 48;
/** Top speed off it, m/s: about 36 km/h. A garden is not a place to be quick. */
const SEARCH_OFF_ROAD = 10;
/**
 * A patrol car stuck behind the player's car sitting in the road (see
 * _warnIfBlocked): seconds before the first blip of lights and siren, seconds
 * between blips, how long each lasts, how many warnings it gives, and seconds
 * after the last one before it starts a chase.
 */
const BLOCK_WARN_AFTER = 5;
const BLOCK_WARN_EVERY = 10;
const BLIP_SECONDS = 1.0;
const BLOCK_WARNINGS = 2;
const BLOCK_PURSUE_AFTER = 3;
/** What a search spot has to be clear of, tested straight down at its middle and a car's length round it. */
/** Officer._ghosting: how fast the car being chased goes, m/s; how often it is looked at again, s; this near another person, m, or in clear sight of one, never; as far from a civilian car, m, to be solid again. */
/** Officer._rampFoot: how long the ramp a car went up is the way after it, s. */
const RAMP_FOOT_FOR = 25;
const GHOST_SPEED = 15, GHOST_LOOK = 0.1, GHOST_HUMAN = 60, GHOST_CLEAR = 5.4;
const SPOT_SOLID = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP);
const SPOT_PROBES = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]];
const DOWN = { x: 0, y: -1, z: 0 };

export const ROLE = {
  PATROL: 'patrol',
  RESPOND: 'respond',
  PURSUE: 'pursue',
  INTERCEPT: 'intercept',
  PIT: 'pit',
  BOX: 'box',
  BLOCK: 'block',
  RHINO: 'rhino',
  HOLD: 'hold',
  SEARCH: 'search',
  DISABLED: 'disabled',
};

/**
 * Callsigns are a pool, not a counter.
 *
 * A force of nine cars that has been running for ten minutes had got to U50 and
 * beyond, because every car that came on and went off again took its number
 * with it: "it will start saying, unit fifty-one, going for a PIT". Numbers now
 * come back when a car is retired, so the board reads U5 to U16 all night and a
 * callsign means "one of the cars out there" rather than "how many have ever
 * been out there".
 */
const takenCallsigns = new Set();

/**
 * Numbers kept back for police players, who are given U1 upward in the order
 * they joined (see RemoteUnit in main.js), so there are never two units
 * answering to U1. None are held back in a single-player game, where the AI
 * should still start at U1 as it always has.
 */
export const HUMAN_CALLSIGNS = 4;
let reserved = 0;
export function reserveCallsigns(n) { reserved = Math.max(0, Math.floor(n) || 0); }

function claimCallsign() {
  for (let i = reserved + 1; i < 200; i++) {
    if (takenCallsigns.has(i)) continue;
    takenCallsigns.add(i);
    return { id: i, text: 'U' + i };
  }
  return { id: 0, text: 'U0' };
}

export function releaseCallsign(id) {
  if (id) takenCallsigns.delete(id);
}

export class Officer {
  constructor(game, vehicle, opts = {}) {
    this.game = game;
    this.vehicle = vehicle;
    this.skill = opts.skill || SKILL.regular;
    this.driver = new Driver(vehicle, this.skill);
    if (game.graph && game.graph.levelGround) this.driver.motorway = new Motorway(vehicle, game.graph);
    this.kind = opts.kind || 'patrol';
    if (opts.callsign) {
      this.callsign = opts.callsign;
    } else {
      const cs = claimCallsign();
      this.callsign = cs.text;
      this.callsignId = cs.id;
    }

    this.role = ROLE.PATROL;
    this.orders = {};
    this.goalNode = null;
    this.repathTimer = this.game.rng() * 0.6;   // the game's numbers, not Math.random: see DailyChallenge.begin
    this.pitState = {};
    this.recoverTimer = 0;
    this.lastRole = null;
    this.stuckOnPath = 0;
    // Whether the lead point follows the target's turn -- see _leadAim, where the
    // measurement that keeps it off is written down. From a global so a rig can
    // switch it for units that do not exist yet.
    this.arcLead = typeof window !== 'undefined'
      ? window.__arcLead === true
      : ARC_LEAD;
    // Set by the rigs to put the old bearing-based cornering clamp back -- see the
    // arc clause in Driver.safeSpeed. From a global, so it reaches units that are
    // spawned later in a run.
    this.noCourseClamp = typeof window !== 'undefined' && window.__noCourseClamp === true;
  }

  get position() { return this.vehicle.position; }
  get disabled() { return this.vehicle.disabled; }

  /**
   * How willing this unit is to make contact rather than merely follow.
   * Nothing at one star, everything at five. Drives the close-quarters aim,
   * the closing speed and the rubber-band boost.
   */
  get aggression() {
    return clamp01((this.chaseTier - 1) / 4);
  }

  /**
   * The wanted level this unit is chasing at: the player's, or the level of the civilian it
   * is on (Suspects sets `suspectTier`). They all read the player's, which on the police
   * side's open world is always nothing: a unit after a five-star civilian drove at 84% of its
   * pace, closing at the least it ever does, with no catch-up at all. "The police were really
   * lagging behind ... I had to actually step in, otherwise they would have lost it."
   */
  get chaseTier() {
    return this.suspectTier === undefined ? this.game.heat.tier : this.suspectTier;
  }

  /** Distance to a world point, on the ground plane. */
  distanceTo(p) { return dist2(this.vehicle.position.x, this.vehicle.position.z, p.x, p.z); }

  /**
   * One line of the flight recorder, every TRACE_EVERY seconds, the last
   * TRACE_SECS of them kept.
   *
   * "Add a key I can press when I see police stuck, so it records what they
   * were doing and you can see it." Every rig built to find a unit stuck
   * between houses came back clean, so the evidence has to come from a real
   * game: what the car was doing, what it was asked, and which limit was
   * holding it, for the seconds before the player noticed. Written at the top
   * of update, so a line holds what the previous frame decided -- the
   * controls, the caps, the plan -- alongside where that left the car.
   * Game._policeReport writes them out.
   */
  _record(dt, target) {
    this._traceT = (this._traceT || 0) + dt;
    if (this._traceT < TRACE_EVERY) return;
    this._traceT = 0;
    if (!this.trace) this.trace = [];
    const v = this.vehicle, d = this.driver, c = d.caps || {}, ctl = v.controls || {};
    const r1 = (x) => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
    const kph = (x) => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 3.6));
    const lp = this._lp;
    let onRoad = 0;
    for (const w of v.wheels || []) if (w.surface === 1) onRoad++;
    this.trace.push({
      t: r1(this.game.clock),
      x: r1(v.position.x), z: r1(v.position.z),
      head: Math.round(Math.atan2(v.forward.x, v.forward.z) * 57.3),
      kph: kph(v.speed), fwd: r1(v.forwardSpeed), slip: r1(v.slipAngleBody),
      role: this.role, mode: this._mode || null,
      path: d.hasPath ? (d.path || []).length : 0, pi: d.pathIndex || 0,
      lp: lp ? `${lp.i || 0}/${lp.pts.length} ${lp.pts[lp.i || 0] && lp.pts[lp.i || 0].dir < 0 ? 'rev' : 'fwd'}`
        + `${lp.blocked ? ' blocked' : ''}${lp.lost ? ' lost' : ''}${lp.done ? ' done' : ''}` : null,
      ask: this._lpTicket ? 1 : 0,
      caps: {
        asked: kph(c.asked), safe: kph(c.safe), wall: kph(c.wall), way: kph(c.way),
        clear: kph(c.sClear), travel: kph(c.sTravel), runout: kph(c.sRunout), arc: kph(c.sArc),
        back: kph(c.sBack), slide: kph(c.slide),
      },
      wallNear: r1(d.wallNear), gap: r1(d.gapClear), tree: r1(d.treeNear),
      rev: r1(d.reverseTimer), stuck: r1(this.stuckTimer !== undefined ? this.stuckTimer : d.stuckTimer),
      th: r1(ctl.throttle), br: r1(ctl.brake), st: r1(ctl.steer), hb: r1(ctl.handbrake),
      road: onRoad, dmg: r1(v.damage), hit: v.lastImpact > 4 ? r1(v.lastImpact) : 0,
      tgt: target ? Math.round(this.distanceTo(target.position)) : null,
    });
    if (this.trace.length > TRACE_SECS / TRACE_EVERY) this.trace.shift();
  }

  /**
   * Route to a node, starting from where this car actually is rather than from
   * the junction behind it. Returns false if no route exists.
   */
  _routeTo(goalId, laneOffset = 2.4, to = null, onward = false, about = false) {
    const v = this.vehicle, way = about ? -1 : 1;     // `about`: back the way it came
    // A unit in a hurry takes the road, not its lane. Routed down the middle,
    // a right-angle junction is a wider turn and nothing runs out onto the
    // grass on the far side of it: on tests/turnin.js, fourteen junctions,
    // the lane gave 52 frames on the grass and the middle none, and got round
    // 0.13 s quicker. A patrol car keeps to its side.
    if ((this.driver.allowOffRoad || (this.driver.onSteep && this.role !== ROLE.PATROL)) && laneOffset > 0 && !window.__laneRoute) laneOffset = 0;
    // `to`: on to a point part way along a road, not only to the junction (_goTo).
    const gr = this.game.graph;
    const pts = gr[to ? 'pathToPoint' : 'pathFromPosition'](
      v.position.x, v.position.z, v.forward.x * way, v.forward.z * way, to || goalId, laneOffset,
      Infinity, v.speed,
      // How the corner is taken. A unit in a hurry is allowed the width of the
      // road (see Driver.allowOffRoad), and takes the turn as a driver in a
      // hurry does -- starting it earlier, running wider, carrying the speed
      // through -- instead of following its lane round the kerb and braking to
      // a walk for every junction: "they slow down loads and then they turn".
      this.driver.allowOffRoad ? (window.__cutCorner || CUT_CORNER) : LANE_CORNER,
      // The ways through between buildings, but only for a unit that is allowed
      // off the carriageway in the first place -- a patrol car threading
      // somebody's garden looks like a bug whatever it saves -- and only ones
      // this car actually fits down. See world/cutgraph.js.
      {
        cuts: this.driver.allowOffRoad && this._wantsShortcut(),
        jumps: this.driver.allowOffRoad && !window.__noJumps,
        head: { x: v.forward.x * way, z: v.forward.z * way },
        noUTurn: onward,
        minWidth: v.spec.dims.w
          + (this.game.graph.cutRoom === undefined ? CUT_CLEARANCE : this.game.graph.cutRoom),
        // On its beat, by the streets: up the old town's lanes (RoadGraph.tightLane) it was on the wrong side, over the kerb or backing up.
        // Nor over the mountain, by its dirt track or its hairpins ("what were they doing there?"), unless there is no other way.
        weight: this.role === ROLE.PATROL && gr.holdLane && !window.__oldBeat
          ? (e) => (gr.tightLane(e) ? (e.maxGrade >= 0.1 ? 8 : 2.5) : !window.__oldPatrolSpawn && !gr.beatRoad(e) ? 12 : 1) : null,
      },
    );
    if (pts.length < 2) return false;
    // Through the open ground rather than down the road: see ai/freeline.js.
    const freed = this.driver.allowOffRoad && v.speed > FREE_FROM && FREE_LINE() && !pts.some((q) => q.edge && q.edge.jump);
    this.driver.setPath(freed
      ? freeLine(this.game, pts, v, { halfWidth: this.driver.halfWidth, grass: window.__freeGrass === true })
      : pts);
    // The line already is the racing line; the offset one on top would only
    // push it back toward the middle.
    this.driver.freeLined = freed;
    this.goalNode = goalId;
    return true;
  }

  /**
   * Where the target will be in `lead` seconds, on the arc it is actually on.
   *
   * This used to be position plus velocity times time, which is where the car
   * would be if it carried straight on. Mid-corner it is not: a straight-line lead
   * points at the *outside* of the bend, which is where the wall is, so a unit aims
   * wide, has to correct, and sometimes does not correct in time. "Maybe they need
   * to predict where I'm going. If I'm turning this much I have no option except to
   * crash or go between these two buildings."
   *
   * So integrate the turn: the car has a heading and a yaw rate, which is a
   * constant-radius arc over the second or so this ever asks for.
   *
   * Measured, and off. It is a smaller correction than it sounds -- over a one-second
   * lead at road speed the aim point moves about two and a half metres -- and the
   * rigs say it costs more than it returns. Four routes at each of two ghost speeds,
   * with the share of the turn followed swept:
   *
   *   | share | 90: with it | behind | damage | 150: with it | behind | hard | spun |
   *   |-------|-------------|--------|--------|--------------|--------|------|------|
   *   | 0     |     59%     |  58 m  |  0.26  |     29%      | 137 m  |   1  |   2  |
   *   | 0.6   |     46%     |  76 m  |  0.32  |     23%      | 231 m  |   0  |   2  |
   *   | 1.0   |     58%     |  54 m  |  0.41  |     25%      | 185 m  |   3  |   7  |
   *
   * The straight line wins or ties nearly everywhere, and following the whole arc is
   * worst of the three at speed -- three hard impacts and seven spins. Aiming at the
   * true inside of the target's line is aiming at the kerb, and the wall clamp then
   * fires on the inside of every bend.
   *
   * An earlier reading had it reducing spins, and that was an artefact of the rig:
   * the ghost is teleported along a polyline, so its yaw rate had to be synthesised,
   * and the raw frame-to-frame heading change spikes to several radians a second
   * where two segments meet. Smoothing it to something a car could actually do
   * reversed the result. The rigs keep the yaw rate, because a ghost that never
   * appears to turn is no use to anything that predicts a line, and this is left
   * behind `arcLead` for the next attempt.
   */
  _leadAim(target, lead, out) {
    const sp = target.speed;
    const om = target.yawRate || 0;
    if (!this.arcLead || sp < 3 || Math.abs(om) < 0.05) {
      return out.copy(target.position).addScaledVector(target.linvel, lead);
    }
    const h = Math.atan2(target.linvel.x, target.linvel.z);
    // Capped, so a car that is spinning rather than cornering does not produce an
    // aim point somewhere behind itself.
    // Part of the way round, not all of it. Following the whole arc aims at the
    // true inside of the target's line, which is where the kerb is: it cut the spins
    // but put the pack 20% further back, because the wall clamp started firing on
    // the inside of every bend. See ARC_LEAD_SHARE.
    const share = this.arcLeadShare === undefined ? ARC_LEAD_SHARE : this.arcLeadShare;
    const turn = clamp(om * lead * share, -ARC_LEAD_MAX, ARC_LEAD_MAX);
    const r = sp / om;
    out.set(
      target.position.x + r * (Math.cos(h) - Math.cos(h + turn)),
      target.position.y,
      target.position.z + r * (Math.sin(h + turn) - Math.sin(h)),
    );
    return out;
  }

  /**
   * Is this unit far enough behind to be worth sending down an alley?
   *
   * A shortcut is for making up ground that has already been lost. A unit sixty
   * metres back in an ordinary pursuit does not need one, and taking one costs it
   * the contact: measured on the roads behind a 90 km/h ghost, letting every unit
   * route through gaps dropped the time spent within 60 m from 51% to 43%, twice
   * over, while the finishing distance did not move. The router thinks a gap is
   * quick because it costs it by time; what it cannot know is that leaving the
   * road at all is what loses the car.
   */
  _wantsShortcut() {
    const k = this.game.dispatcher ? this.game.dispatcher.knowledge : null;
    if (!k) return false;
    return this.distanceTo(k.position) > CUT_FROM;
  }

  setRole(role, orders = {}) {
    if (role !== this.role) {
      this.role = role;
      this.goalNode = null;
      // Off a long-range line, whatever it is told to do next.
      if (this._fast) {
        this.driver.trustRoute = this._fastTrust; this.driver.freeLined = false; this.driver.planned = false;
        this._fast = null;
      }
      this.driver.setPath([]);
      this.repathTimer = 0;
      this.pitState = role === ROLE.PIT && orders && orders.kind ? { kind: orders.kind } : {};
      this._ramBack = 0;
      this._searchSpot = null;
      this._wayIn = null;
      this._wentIn = false;
    }
    this.orders = orders;
  }

  // ------------------------------------------------------------------ update

  update(dt, target) {
    const v = this.vehicle;
    // Asked as this car, at its height (RoadGraph.levelOn).
    if (this.game.graph) this.game.graph.queryY = v.position.y - 0.9;
    this._record(dt, target);
    v.bumpSoon = this._aboutToHit();
    // Only asked in the air, which is the only time it is needed.
    if (v.spec.landGrip && v.grounded === 0) v.landSeen = this._canBeSeen();
    // A "move along" blip of lights and siren runs down whatever else happens
    // (see _warnIfBlocked).
    if (v.blipFor > 0) v.blipFor = Math.max(0, v.blipFor - dt);
    this._shoveClear(dt);

    // A unit running a manoeuvre has right of way over the rest of the pack.
    // The flag lives on the vehicle because that is all the Driver can see of
    // the other cars, and giving way is the Driver's job. Set before the
    // recovery check below, so a car that ends up on its roof mid-PIT stops
    // having everyone else defer to it.
    v.priority = !v.disabled
      && (this.role === ROLE.PIT || this.role === ROLE.BOX || this.role === ROLE.BLOCK
        || this.role === ROLE.RHINO);

    // A car on its roof, or wrecked, is out of the pursuit until it recovers.
    if (v.disabled || v.flippedFor > 2.2) {
      this.recoverTimer += dt;
      // Wrecked: rolls to a stop where it is and stays there. "Just stop where they are and
      // turn off their lights." Locking everything at 150 km/h spun it, in the way of a car
      // that had just won the fight.
      if (v.disabled && v.speed > WRECK_ROLL) v.setControls({ throttle: 0, brake: WRECK_BRAKE, steer: 0, handbrake: 0 });
      else v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      if (!v.disabled && v.flippedFor > 2.2 && this.recoverTimer > 3.0) {
        // Right the car where it lies rather than despawning it; a wreck in
        // the road is a hazard the pursuit has to deal with.
        _tmp.copy(v.position); _tmp.y += 1.2;
        v.teleport(_tmp, Math.atan2(v.forward.x, v.forward.z));
        this.recoverTimer = 0;
      }
      return;
    }
    this.recoverTimer = 0;

    // It is over: everybody stops. The screen says you have been arrested, and
    // behind it the chase used to carry on -- cars still driving at a car that
    // is not going anywhere, boxes still forming, the radio still working.
    if (this.game.outcome === 'busted') {
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      return;
    }

    // Making the arrest: stay put. A unit that has the suspect stopped against
    // it used to carry on doing whatever its role said -- reversing out of the
    // contact, going round for another push -- which opened the gap and
    // cancelled the arrest it had just started. Anyone this close to a stopped
    // suspect, or to one the arrest clock is already running on, sits on the
    // brakes until the suspect moves off.
    if (this._holdingArrest(target)) {
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      return;
    }

    // A unit driving at the player does not steer round the player: that is
    // the car it is trying to reach, or to hit.
    this._person = !!target && !this.game.daily && this.suspectTier === undefined && !this.game.runner
      && (target === this.game.player || !!target.remote || !!target.humanDriven);
    const atTarget = (this.role === ROLE.PURSUE || this.role === ROLE.RHINO) && !this.tame;
    this._ghosting(dt, target);
    this.driver.avoid(this.game.vehicles, dt, atTarget && target ? target : null);
    // A car on its beat waits behind the player's car if it is in the way,
    // rather than driving into it -- and after a while, tells them to move.
    // Only on patrol: a unit that is after you has no reason to wait politely.
    const patrolling = this.role === ROLE.PATROL;
    // And behind traffic, which it does not tell off for being there.
    let obstacle = patrolling ? this.game.player : null;
    if (patrolling && this.game.traffic && this.game.traffic.cars.length) {
      const ahead = this.driver.carInWay(this.game.vehicles, 45, this.game.world.__map && this.game.world.__map.movers);
      if (ahead && ahead !== this.game.player && ahead.isTraffic) obstacle = ahead;
    }
    // And behind a fire engine or an ambulance, lit or not: "when police cars on patrol, they need to give way to fire engines ...
    // they just kind of ram into the fire engine". (`window.__oldGiveWay`.)
    if (patrolling && obstacle !== this.game.player && !window.__oldGiveWay) {
      const ahead = this.driver.carInWay(this.game.vehicles, 45, null);
      if (ahead && ahead.isService && !ahead.isPolice) obstacle = ahead;
    }
    this._heldByPlayer = obstacle === this.game.player;
    // What it is waiting behind, for the suspects' obstruction rule.
    this._obstacle = obstacle;
    this.driver.holdBehind(obstacle, dt);
    // Behind traffic that never moves: turn round and go another way. "When it
    // was just trying to patrol, literally one is just stuck against the wall
    // and it just cannot move." Left running beside the quarry, a patrol sat
    // at the end of a dead-end farm track for the rest of the run behind a
    // traffic car frozen at the turning place, waiting for it to go. Not
    // moving by where it is, not by its speed: that car was asleep
    // (traffic.js _sleep), with no route on, and still read its cruising
    // speed, 10.5 m/s, so the patrol was "following" it at a standstill.
    const held = patrolling && obstacle && obstacle.isTraffic && v.speed < 0.5;
    const o = held ? obstacle.position : null;
    const since = this._behindAt;
    if (!o || !since || since.car !== obstacle || Math.hypot(o.x - since.x, o.z - since.z) > 2) {
      this._behindAt = o ? { car: obstacle, x: o.x, z: o.z, t: 0 } : null;
    } else {
      since.t += dt;
      if (since.t > PATROL_GIVE_UP && this._turnAway()) this._behindAt = null;
    }
    this._warnIfBlocked(dt, patrolling);
    this.repathTimer -= dt;
    this._updateAssist(target, dt);

    // A unit that has just backed out of something needs a new line, or it
    // drives straight back into whatever it reversed away from.
    if (this.driver.needsRepath) {
      this.driver.needsRepath = false;
      this.driver.setPath([]);
      this.repathTimer = 0;
      this.goalNode = null;
    }

    // A patrol car obeys the limit; a unit responding to a shout does not.
    // Without this the pursuit can never close a gap on a speeding target,
    // because every unit politely sticks to the posted speed.
    // And by how much, with the wanted level: three times it from three stars, less below. See TIER_LIMIT.
    this.driver.limitScale = this.role === ROLE.PATROL ? 1.0
      : this.role === ROLE.SEARCH ? (this.game.heat.lockdown ? 3.0 : 1.5)
        : typeof window !== 'undefined' && window.__oldPace ? 3.0
        : tierAt(this.afterPerson ? PERSON_LIMIT : TIER_LIMIT, this.suspectTier === undefined ? this.game.heat.value : this.suspectTier);
    this.driver.easyGrip = this.afterPerson && this.role !== ROLE.PATROL ? tierAt(PERSON_GRIP, this.game.heat.value) : 1;
    // And a top speed: "the max speed they should be able to go is like 70 at wanted level one, and then ... at wanted level two, 90."
    this.driver.topCap = this.afterPerson && this.role !== ROLE.PATROL && this.game.heat.tier >= 1 && this.game.heat.tier <= 2 ? PERSON_TOP[this.game.heat.tier] : Infinity;

    // Anything that is not pottering about on its beat may cut a corner, put
    // two wheels on the verge, or take a line straight across open ground. A
    // patrol car keeps to the carriageway, and that difference in how they
    // move is part of how you tell one from the other before the lights come
    // on.
    //
    // A searching unit is not in a hurry either. It leaves the road on purpose,
    // to check somewhere (see _search), and otherwise keeps to it: cutting
    // corners on the way between spots was most of what it hit, at speed,
    // through back gardens.
    const searchingRoad = this.role === ROLE.SEARCH && !this._wentIn
      && !(this._searchSpot && this._searchSpot.direct);
    // Nor up a mountain (Driver.markRoad), until it is right on them: what is off the Carn Road's line is the drop to the leg below.
    this.driver.markRoad(this.game.graph, dt);
    const steep = this.driver.nearSteep && this._keepToHill(dt, target);
    this.driver.allowOffRoad = this.role !== ROLE.PATROL && !searchingRoad && !steep;
    // (Saltmouth only, with the rest of what a patrol does differently there: the city's, already good at 58 km/h, came out at 42.)
    this.driver.holdRoute = this.role === ROLE.PATROL && !!this.game.graph.holdLane;
    // A unit that may use the width of the road turns like one: see
    // Driver.arcFloor. A patrol car on its beat keeps the tight one and takes
    // its junctions properly.
    this.driver.arcFloor = this.driver.allowOffRoad
      ? (this.cutArc || (typeof window !== 'undefined' && window.__cutArc) || CUT_ARC) : 6;

    // Off the hard surface: getting back onto it is the only job.
    //
    // Nothing used to say this, and following a road you are not on is not the
    // same as rejoining it -- a unit that ended up on a verge kept aiming at
    // its lookahead point on the carriageway and ground along the grass beside
    // it at walking pace, sometimes for the rest of the chase. On the town map
    // that was a fifth of the pursuit's time. Aim at the road itself, not at
    // where the road was taking us.
    // Down the old mine after you, or out of it (ai/minerun.js).
    const map = this.game.world && this.game.world.__map;
    if (map && map.mineWays && this.suspectTier === undefined && (this.role !== ROLE.PATROL || map.inMine(v.position.x, v.position.z, v.position.y))) {
      const run = (this.game.mineRun || (this.game.mineRun = new MineRun(this.game, map))).run(this, dt, target);
      if (run) { v.setControls(run); return; }
    }

    const regain = this._regainRoad(dt);
    if (regain) { v.setControls(regain); return; }

    let controls;
    // On patrol, corners at a share of the grip: "patrol cars weave about and
    // don't hold their lane". Planned on all of it, as a pursuit car is, a
    // patrol car came into every junction too fast for the line, ran three
    // metres wide on the way out and swung back across. See PATROL_CORNER.
    // Not on Haldon Vale, where it measured slightly worse: its junctions are
    // hedged lanes meeting at an angle, not town corners.
    // (On Saltmouth it did help: its town corners are tight ones.)
    this.driver.cornerShare = this.role === ROLE.PATROL && (!this.game.sim.terrainAt || (this.game.mapDef.id === 'seaside' && !window.__oldBeat))
      ? (window.__patrolCorner === undefined ? PATROL_CORNER : window.__patrolCorner) : 1;
    switch (this.role) {
      case ROLE.PURSUE:    controls = this._pursue(dt, target); break;
      case ROLE.INTERCEPT: controls = this._intercept(dt, target); break;
      case ROLE.PIT:       controls = this._pit(dt, target); break;
      case ROLE.BOX:       controls = this._box(dt, target); break;
      case ROLE.BLOCK:     controls = this._block(dt, target); break;
      case ROLE.RHINO:     controls = this._rhino(dt, target); break;
      case ROLE.HOLD:      controls = this._hold(dt, target); break;
      case ROLE.RESPOND:
        // At its place round a train crash (Dispatcher._assignRoles): stopped there, lights on, not circling the block.
        // Once there, it stays, even run on past it at speed (it went round again at 25 m/s from 22 m past).
        // And at its place on the shore, with you on the water (Dispatcher._shoreWatch).
        if ((this._toMajor || this.orders.shore) && this.orders.point && this.distanceTo(this.orders.point) < (this._atMajor ? 50 : 20)) {
          this._atMajor = true;
          const sp = this.vehicle.forwardSpeed;
          controls = { throttle: 0, brake: sp > 0.8 ? 1 : 0, steer: 0, handbrake: Math.abs(sp) < 1 ? 1 : 0 };
        } else controls = this._goTo(dt, this.orders.point, 1.0);
        break;
      case ROLE.SEARCH:    controls = this._search(dt); break;
      default:             controls = this._patrol(dt); break;
    }

    // Stood on a mountain road with no route while somebody is wanted, it is in everybody's way: after them. Five cars stood so on
    // Saltmouth's hairpins in one chase of fifteen (tests/carnchase.js).
    const P = this.game.player;
    const idle = !window.__oldIdle && P && this.game.heat.value > 0 && this.driver.onSteep && !this.driver.hasPath && v.speed < 1
      && (this.role === ROLE.PATROL || this.role === ROLE.SEARCH) && this.distanceTo(P.position) > 60;
    this._idleSteep = idle || (this._idleSteep > 4 && this.game.heat.value > 0 && this.distanceTo(P.position) > 60)
      ? (this._idleSteep || 0) + dt : 0;
    if (this._idleSteep > 4 && this._idleSteep < 30) controls = this._goTo(dt, P.position, 1.0);

    v.setControls(controls);
  }

  /**
   * Is this unit one of the cars pinning a stopped suspect? Measured between
   * the cars rather than their centres, the way the arrest rule measures it
   * (see Heat._checkBust), with a little more reach once the clock is running
   * so a car that has rocked back half a metre does not drive off.
   */
  _holdingArrest(target) {
    const heat = this.game.heat;
    if (!target || heat.value <= 0 || this.game.outcome) return false;
    const gap = this.distanceTo(target.position)
      - target.spec.dims.l * 0.5 - this.vehicle.spec.dims.l * 0.5;
    const clockRunning = heat.bustTimer > 0.05;
    if (clockRunning) return gap <= 5 && target.speed < 3;
    return gap <= 3.2 && target.speed < 1.2;
  }

  // ------------------------------------------------------------------ roles

  /**
   * A route on from here that starts the way the car is not pointing, for a
   * patrol stuck behind something: the router would otherwise go on past the
   * very car it is stuck behind. The driver turns it round (Driver._turnRound).
   */
  _turnAway() {
    const g = this.game.graph, v = this.vehicle;
    const spur = spurNodes(g);
    for (let i = 0; i < 8; i++) {
      const n = g.randomNode(this.game.rng);
      if (spur.has(n.id)) continue;
      const pts = g.pathFromPosition(
        v.position.x, v.position.z, -v.forward.x, -v.forward.z, n.id, 3.0, Infinity, 0, LANE_CORNER,
      );
      if (pts.length < 2) continue;
      this.driver.setPath(pts);
      this.driver.freeLined = false;
      this.goalNode = n.id;
      return true;
    }
    return false;
  }

  /**
   * On its beat, out of the way of a fire engine or an ambulance coming with its siren on, as the traffic is (traffic.js _sirenNear,
   * _pullOver): "the police officers of cars don't seem to respond to my siren ... And also with the ambulance, they don't seem to
   * respond to the ambulance siren." In to the near verge at a crawl and stopped there, MAKE_WAY_HOLD s after the last one passes.
   * Controls while it is, else null (`window.__oldMakeWay`: it drove on).
   */
  _makeWay(dt) {
    if (window.__oldMakeWay) return null;
    const G = this.game, v = this.vehicle, me = G.player;
    const coming = (o) => {
      if (!o || o === v || o.removed || o.disabled) return false;
      const dx = v.position.x - o.position.x, dz = v.position.z - o.position.z, l = Math.hypot(dx, dz);
      if (l > MAKE_WAY_RANGE || o.speed < 5) return false;
      const theirs = (o.linvel.x * dx + o.linvel.z * dz) / (l || 1), mine = (v.linvel.x * dx + v.linvel.z * dz) / (l || 1);
      return theirs - mine > 2;
    };
    let near = !!(me && me.isService && me.sirenOn && coming(me));
    if (!near && G.emergency && G.emergency.sounding) for (const o of G.emergency.sounding()) if (coming(o)) { near = true; break; }
    const was = (this._wayFor || 0) > 0;
    this._wayFor = near ? MAKE_WAY_HOLD : Math.max(0, (this._wayFor || 0) - dt);
    if (this._wayFor <= 0) {
      // Back on its beat: a new route from where it pulled in.
      if (was) { this.driver.setPath([]); this.goalNode = null; }
      return null;
    }
    const g = G.graph, here = g.nearestEdge(v.position.x, v.position.z, 30);
    const deck = here && (here.edge.elevated || here.edge.bridge);
    const onVerge = !here || here.dist > here.edge.width * 0.5 + (deck ? -1.9 : 0.3);
    if (onVerge || v.forwardSpeed < -0.5) return { throttle: 0, brake: v.forwardSpeed > 2.5 ? 0.5 : 0, steer: 0, handbrake: v.forwardSpeed > 2.5 ? 0 : 1 };
    const snap = g.nearestEdge(v.position.x + v.forward.x * 8, v.position.z + v.forward.z * 8, 30);
    if (!snap) return { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    const t = g.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    const sg = t.x * v.forward.x + t.z * v.forward.z >= 0 ? 1 : -1, tx = t.x * sg, tz = t.z * sg;
    const off = snap.edge.width * 0.5 + (deck ? -1.5 : 0.9);
    const out = this.driver.driveTo({ x: snap.x - tz * off, z: snap.z + tx * off }, 3, dt, {});
    if (v.forwardSpeed > 4.5) { out.throttle = 0; out.brake = 0.4; }
    return out;
  }

  _patrol(dt) {
    const way = this._makeWay(dt);
    if (way) return way;
    const g = this.game.graph;
    if (!this.driver.hasPath || this.driver.remaining(40) < 40) {
      // Patrol the player's part of town rather than the whole map. Three cars
      // wandering four square kilometres at random means you can drive for a
      // minute and a half without meeting one, and the game never starts.
      //
      // "The spawning of the police cars when they're patrolling is almost kind of so obvious that it's basically for you." They were put
      // down 130-360 m from you and every one drove about within 650 m of you, wherever you went: up the mountain track, three of them.
      // Now a beat is a place (Game.spawnPatrol), BEAT_R round it, and stays there. One whose chase is over, or whose
      // shout took it far from its own, has its beat where it is: not back over the mountain to the old one.
      const own = !window.__oldPatrolSpawn && !(this.game.daily);
      if (own && (!this.beatAt || this.distanceTo(this.beatAt) > BEAT_R * 2)) {
        let near = null, nd = Infinity;
        for (const n of g.nodes) if (n.edges.length && g.beatNode(n)) { const d = this.distanceTo(n); if (d < nd) { nd = d; near = n; } }
        this.beatAt = near ? { x: near.x, z: near.z } : { x: this.position.x, z: this.position.z };
      }
      const anchor = own ? this.beatAt : this.game.player ? this.game.player.position : this.position;
      const reach = own ? BEAT_R : 650;
      let to = null;
      // Its route lost on the way (knocked off it, backed out of something): the same place again, not another.
      const was = !this.driver.hasPath && g.holdLane && !window.__oldSteepRoad && this._beatGoal !== undefined ? g.nodes[this._beatGoal] : null;
      if (was && this.distanceTo(was) > 60 && dist2(was.x, was.z, anchor.x, anchor.z) < reach + 250 && (this._beatTries = (this._beatTries || 0) + 1) < 5) {
        if (this._beatTo(was.id) || this._routeTo(was.id, 3.0)) return this.driver.followPath(dt, Math.min(this._beatPace(), this._signalCap()));
      }
      this._beatTries = 0;
      // Not up a lane that only goes to a farm, to turn round in the yard
      // (traffic.js spurNodes), as traffic is not.
      const spur = spurNodes(g);
      let asked = 0;
      for (let i = 0; i < (g.holdLane ? 24 : 14); i++) {
        const n = g.randomNode(this.game.rng);
        if (spur.has(n.id)) continue;
        if (g.holdLane && !window.__oldBeat && i < 12 && n.edges.every((id) => g.tightLane(g.edges[id]))) continue;
        if (dist2(n.x, n.z, anchor.x, anchor.z) >= reach) continue;
        if (own && !g.beatNode(n)) continue;
        to = n;
        if (!g.holdLane || window.__oldBeat || asked++ >= 6) break;
        if (this._beatTo(n.id)) {
          this._beatGoal = n.id;
          return this.driver.followPath(dt, Math.min(this._beatPace(), this._signalCap()));
        }
      }
      // None in so many goes, where junctions are few (Kilnworth's valley): one of its beat's own, spurs too, or any at all within twice
      // its reach. Anywhere on the map, it went over the mountain.
      for (let wide = 1; !to && own && wide <= 2; wide++) {
        const near = g.nodes.filter((n) => n.edges.length && g.beatNode(n) && dist2(n.x, n.z, anchor.x, anchor.z) < reach * wide && dist2(n.x, n.z, this.position.x, this.position.z) > 60);
        if (near.length) to = near[Math.floor(this.game.rng() * near.length)];
      }
      if (!to) to = g.randomNode(this.game.rng);
      this._beatGoal = to.id;
      this._routeTo(to.id, 3.0);
      if (own && this._byHill()) this._routeTo(to.id, 3.0, null, false, true);
    }
    // Patrols obey the limit; that difference in pace is how you spot them.
    // They obey the signals too, and only they do: a unit running to a shout
    // or already in a pursuit has blue lights on and goes through.
    return this.driver.followPath(dt, Math.min(this._beatPace(), this._signalCap()));
  }

  /**
   * On its beat on Saltmouth, somewhere it can get to by carrying on, not by turning round where it is. Half of all its trouble in the old
   * town was turning round in the road: 15 m of swing in a street of 5.6 with a house either side, over the kerb and back three times.
   * True if it has a route that gets there.
   */
  _beatTo(goalId) {
    const g = this.game.graph, n = g.nodes[goalId];
    if (!g.holdLane || window.__oldBeat) return false;
    if (!this._routeTo(goalId, 3.0, null, true)) return false;
    const path = this.driver.path, q = path[path.length - 1];
    if (dist2(q.x, q.z, n.x, n.z) >= 20) return false;
    // Nor by way of the mountain, to save turning round: one on its beat by the dam went over the Carn Road and back, a third of its time.
    return window.__oldPatrolSpawn || !this._byHill();
  }

  /** Does its route leave the roads it has business on for the mountain's (_overHill)? */
  _byHill() {
    if (this._overHill(this.position.x, this.position.z)) return false;
    return this.driver.path.some((q, k) => k % 6 === 0 && this._overHill(q.x, q.z));
  }

  /** Is the road here one out of town that a patrol has no business on (RoadGraph.beatRoad)? */
  _overHill(x, z) {
    const e = this.game.graph.nearestEdge(x, z, 30);
    return !!e && !e.edge.inTown && !this.game.graph.beatRoad(e.edge);
  }

  /**
   * How fast a patrol goes where it is, m/s: slower among the houses of Saltmouth's old town, where at 60 km/h two of them met head on,
   * and in Kilnworth's terraces and along the front (`calm`).
   */
  _beatPace() {
    const d = this.driver, here = d.path[Math.min(d.path.length - 1, d.pathIndex + 1)], e = here && here.edge;
    if (!e || window.__oldBeat) return 22;
    return !e.inTown ? (e.calm ? 12 : 22) : this.game.graph.tightLane(e) ? 7 : 10;
  }

  /**
   * Sitting behind the player's car, stopped in the road in front of it: after
   * a few seconds, a blip of the lights and the siren -- "move along" -- and a
   * word on the radio. "After, say, five seconds... they flash their lights
   * for a second and turn on their sirens for a second." Ten seconds later a
   * second, last warning; still there three seconds after that, it is
   * obstruction, and this car starts a one-star chase.
   *
   * `vehicle.blipFor` is the seconds of blip left; the lamps (Game._render)
   * and the siren (Audio) both read it, without anybody being wanted.
   */
  _warnIfBlocked(dt, patrolling) {
    const v = this.vehicle, p = this.game.player;
    if (!p) return;

    const held = patrolling && this._heldByPlayer && this.driver.heldBy && !this._queueingAtLights(p);
    if (held) {
      this._blockedFor = (this._blockedFor || 0) + dt;
      this._unblockedFor = 0;
    } else {
      // Not the moment it creeps forward a metre: properly moving again.
      this._unblockedFor = (this._unblockedFor || 0) + dt;
      if (this._unblockedFor > 2 && this._blockedFor) {
        if (this._warnings && p.speed > 3 && this.distanceTo(p.position) < 60) {
          this.game.say('unblocked', [
            (x) => `${x.cs}, they've moved. Resuming patrol.`,
            (x) => `${x.cs}, vehicle's moved on. Back on patrol.`,
            (x) => `${x.cs}, road's clear, carrying on.`,
            (x) => `${x.cs}, that's got them moving.`,
          ], { cs: this.callsign }, false, { low: true, every: 20 });
        }
        this._blockedFor = 0;
        this._warnings = 0;
      }
      return;
    }

    const vars = { cs: this.callsign, road: this.game.roadName(p.position) };
    // `road` reads "on Cold Harbour" or "in the city", so nothing may end with
    // a preposition of its own before it.

    // Warned twice and still sitting there: that is obstruction, and three
    // seconds after the second warning the car that gave them starts a chase
    // over it -- "after the police say two things... wait three seconds...
    // then just begin a one star pursuit." It says why first, the way the
    // unit that sees you run a red does; the heat's own "all units" call
    // follows.
    const warnings = this._warnings || 0;
    if (warnings >= BLOCK_WARNINGS) {
      const last = BLOCK_WARN_AFTER + (BLOCK_WARNINGS - 1) * BLOCK_WARN_EVERY;
      if (this._blockedFor < last + BLOCK_PURSUE_AFTER || this.game.heat.value > 0) return;
      this.game.say('blocked-chase', [
        (x) => `${x.cs}, two warnings and they still won't move. Lights on, I'm stopping them.`,
        (x) => `${x.cs}, driver's refusing to move ${x.road}. Initiating a stop.`,
        (x) => `${x.cs}, they've been told twice. Pulling them over ${x.road}.`,
        (x) => `${x.cs}, vehicle still obstructing after two warnings. Going for a stop.`,
      ], vars, true);
      this.game.heat.bump(1, 'obstructing a police officer');
      this._blockedFor = 0;
      this._warnings = 0;
      return;
    }

    const due = BLOCK_WARN_AFTER + warnings * BLOCK_WARN_EVERY;
    if (this._blockedFor < due) return;
    this._warnings = warnings + 1;
    v.blipFor = BLIP_SECONDS;

    if (this._warnings === 1) {
      this.game.say('blocked', [
        (x) => `${x.cs}, vehicle stopped in the road ${x.road}, blocking me. Giving them a blip.`,
        (x) => `${x.cs}, got a motorist sat in the carriageway ${x.road}. Letting them know I'm here.`,
        (x) => `${x.cs}, obstruction ${x.road}. Stationary vehicle, won't shift. Quick blast on the twos.`,
        (x) => `${x.cs}, road user parked across my lane ${x.road}. Just a warning for now.`,
        (x) => `${x.cs}, car stopped dead in front of me ${x.road}. Moving them on.`,
      ], vars, false, { every: 8 });
    } else {
      // The last warning: a chase follows three seconds after it.
      this.game.say('blocked-again', [
        (x) => `${x.cs}, they're still not moving. If they don't shift, I'll have to pull them over.`,
        (x) => `${x.cs}, driver's ignoring me ${x.road}. Last warning.`,
        (x) => `${x.cs}, still blocking the road. Last chance, then I'm stopping them.`,
        (x) => `${x.cs}, vehicle still obstructing ${x.road}. Control, may need to pull this one over.`,
        (x) => `${x.cs}, not budging. Final warning.`,
      ], vars, false, { every: 12 });
    }
  }

  /**
   * Waiting behind the player at a red light is not being blocked by them: the
   * signal ahead is against this car, and its stop line is just past theirs.
   */
  _queueingAtLights(p) {
    const lights = this.game.signals;
    if (!lights) return false;
    const v = this.vehicle;
    const d = lights.stopDistanceAt(v.position.x, v.position.z, v.forward.x, v.forward.z, v.speed);
    return isFinite(d) && d < this.distanceTo(p.position) + 12;
  }

  /**
   * Speed cap that brings the car to a stand at the stop line if the signal
   * ahead is against it, and does nothing at all otherwise.
   */
  _signalCap() {
    const lights = this.game.signals;
    if (!lights) return Infinity;
    const v = this.vehicle;
    const d = lights.stopDistanceAt(
      v.position.x, v.position.z, v.forward.x, v.forward.z, v.speed,
    );
    if (!isFinite(d)) return Infinity;
    // v = sqrt(2 a s), at a gentle 3.4 m/s^2 -- a patrol car easing to a halt,
    // not one standing on the brakes.
    return Math.sqrt(2 * 3.4 * Math.max(0, d - 1.0));
  }

  /**
   * Hunt for a car the force has lost.
   *
   * This used to be a wander between road junctions round the last place you
   * were seen, so every search stayed on the tarmac. A car parked in a field,
   * a car park or behind an estate sixty metres from the road was simply never
   * looked for: a stopped car is only picked out from about sixty metres, and
   * measured with `tests/search.js` the searching units spent 0-6% of their
   * time off the road. "Make sure the police search off-road."
   *
   * Now each unit picks a spot to check -- most of them off the road, spread
   * out from the other searchers, widening the longer you have been gone and
   * leaning the way you were heading -- goes along the road to a straight,
   * clear lane that reaches it, down the lane, and back out the way it came.
   */
  _search(dt) {
    const centre = this.orders.point || this.position;
    let spot = this._searchSpot;
    if (spot) {
      spot.age += dt;
      const d = this.distanceTo(spot);
      if (d < spot.best - 4) { spot.best = d; spot.progressAt = spot.age; }
      // Looked at is as good as driven onto, once driving on stops working:
      // a car tucked behind a fence is seen from thirty metres off, not after
      // ten seconds nosing at the fence. While the unit is still getting
      // closer it carries on in -- driving into the field is the search.
      let arrived = d < (spot.offRoad ? 9 : 16);
      if (!arrived && (d < 16 || (d < 30 && spot.age - spot.progressAt > 2.5))) {
        this._spotLookTimer = (this._spotLookTimer || 0) - dt;
        if (this._spotLookTimer <= 0) {
          this._spotLookTimer = 0.3;
          const v = this.vehicle;
          _eye.set(v.position.x, v.position.y + 1.1, v.position.z);
          _aim2.set(spot.x, v.position.y + 0.8, spot.z);
          arrived = hasLineOfSight(this.game.world, _eye, _aim2, 1.5);
        }
      }
      // Not getting any closer: a yard with no way in, a hedge all the way
      // round a field. Remembered, so the next pick is somewhere else.
      const stalled = !arrived && (spot.age - spot.progressAt > 7 || spot.age > SPOT_PATIENCE);
      if (stalled) {
        const failed = this._failedSpots || (this._failedSpots = []);
        failed.push({ x: spot.x, z: spot.z });
        if (failed.length > 8) failed.shift();
      }
      if (arrived || stalled || spot.forX !== centre.x || spot.forZ !== centre.z) spot = null;
    }
    if (!spot) spot = this._searchSpot = this._pickSearchSpot(centre);

    if (!spot) {
      // Nowhere suitable at all: the old wander round the roads.
      const g = this.game.graph;
      if (!this.driver.hasPath || this.driver.remaining(30) < 30) {
        const a = this.game.rng() * Math.PI * 2;
        const r = 60 + this.game.rng() * 180;
        const to = g.nearestNode(centre.x + Math.cos(a) * r, centre.z + Math.sin(a) * r);
        this._routeTo(to.id, 2.0);
      }
      return this.driver.followPath(dt, 30);
    }

    const v = this.vehicle;
    const road = this.game.graph.nearestEdge(v.position.x, v.position.z);
    const out = road ? road.dist - road.edge.width * 0.5 : 0;
    // In at the top of the lane -- or anywhere nearer with a straight, clear
    // run to it from right here, which also covers a unit already out on
    // open ground heading for the next spot across the same field. Committed
    // once started, so a unit that has left the road does not turn back for it
    // the moment a hedge gets in the way.
    if (spot.offRoad && !spot.direct) {
      if (this.distanceTo(spot.entry) < 15) spot.direct = true;
      else if (this.distanceTo(spot) < 90) {
        this._runTimer = (this._runTimer || 0) - dt;
        if (this._runTimer <= 0) {
          this._runTimer = 0.3;
          if (this._runClear(v.position.x, v.position.z, spot.x, spot.z)) spot.direct = true;
        }
      }
    }
    // Only for a unit that went in on purpose. One that ran wide on a corner on
    // its way somewhere is cutting the corner, and the road route has it.
    if (spot.direct) this._wentIn = true;
    const leaving = !spot.direct && out > 6 && this._wentIn;
    this._recordWayIn(road, out, leaving);
    this._mode = spot.direct ? 'field' : leaving ? 'leaving' : 'road';
    if (spot.direct) return this._driveDirect(dt, spot, SEARCH_OFF_ROAD);

    // Leaving a field for somewhere further off: out the way it came in. The
    // nearest bit of road is very often on the far side of a house -- on
    // Wexbury, behind a row of back gardens -- and heading straight for it had
    // units scraping along house walls; the router's own way out is a straight
    // line through whatever is in the field, which is a tree. The way in was
    // clear, because the car just drove it.
    if (leaving) {
      // Whatever route it had is gone once it is driving this; plan afresh
      // back on the road.
      this.goalNode = null;
      const way = this._wayIn;
      if (way && way.length >= 2) {
        const pts = this._wayOutPts || (this._wayOutPts = []);
        pts.length = 0;
        for (let i = way.length - 1; i >= 0; i--) pts.push(way[i]);
        this.driver.setPath(pts);
        return this.driver.followPath(dt, SEARCH_OFF_ROAD * 0.9, { lane: false });
      }
      // Retraced as far as it goes: the last stretch is to where it left the
      // road, not to whichever road happens to be nearest.
      return this._driveDirect(dt, way ? way[0] : road, SEARCH_OFF_ROAD * 0.8);
    }

    // Along the road to it at a searching pace, on a route that runs past it
    // (to the far end of its stretch of road) so there is no last straight
    // dash at a point: that dash is how units at 80 km/h ran wide off a bend.
    // Slowing for the turn off as well: the road planner brakes for bends,
    // not for a gateway half way along a straight.
    const toTurn = this.distanceTo(spot.entry);
    // Level six: "at full speed just zoom around the map, just searching for you as fast as possible."
    const top = this.game.heat.lockdown ? LOCK_SEARCH_PACE : window.__slowSearch ? SEARCH_PACE_WAS : SEARCH_PACE;
    const pace = spot.offRoad ? clamp(12 + (toTurn - 20) * 0.25, 12, top) : top;
    // Already on that stretch: straight on to its far end.
    if (!spot.along && road && road.edge === spot.edge) spot.along = true;
    const goal = spot.along ? spot.far : spot.near;
    if (!this.driver.hasPath || this.goalNode !== goal) {
      if (!this._routeTo(goal, 2.4)) return this._goTo(dt, spot.entry, 0.5);
    }
    if (this.driver.remaining(8) < 8) {
      if (!spot.along) {
        // At the near end: now along it.
        spot.along = true;
        this.driver.setPath([]);
      } else {
        // The far end, without passing close enough: it was on the wrong side
        // of something. Somewhere else.
        this._searchSpot = null;
        this.driver.setPath([]);
      }
    }
    return this.driver.followPath(dt, pace);
  }

  /**
   * Keep `_wayIn`: the line this car has driven since it last left the road,
   * starting from the road. Grows while the unit is heading into open ground,
   * shrinks behind it as it drives back out, and loops are cut out as they
   * close so the way back is never longer than it needs to be.
   */
  _recordWayIn(road, out, leaving) {
    const v = this.vehicle;
    if (out < 3 || !road) { this._wayIn = null; this._wentIn = false; return; }
    let way = this._wayIn;
    if (!way) way = this._wayIn = [{ x: road.x, z: road.z }];
    const px = v.position.x, pz = v.position.z;
    if (leaving) {
      while (way.length > 1) {
        const last = way[way.length - 1];
        if (dist2(last.x, last.z, px, pz) > 5) break;
        way.pop();
      }
      return;
    }
    const last = way[way.length - 1];
    if (dist2(last.x, last.z, px, pz) < 3) return;
    for (let i = 0; i < way.length - 2; i++) {
      if (dist2(way[i].x, way[i].z, px, pz) < 4) { way.length = i + 1; return; }
    }
    // A very long way in is rare, and the gap-picking drive is fine for it.
    if (way.length < 240) way.push({ x: px, z: pz });
    else this._wayIn = null;
  }

  /**
   * Choose somewhere to look. Returns null only when nothing nearby will do.
   */
  _pickSearchSpot(centre) {
    const game = this.game, graph = game.graph, rng = game.rng, v = this.vehicle;
    const k = game.dispatcher.knowledge;
    // Near where you vanished at first, then further out as the minutes go by:
    // you have had time to drive somewhere.
    const d = game.dispatcher;
    const reach = d.searchReach !== undefined ? d.searchReach : clamp(80 + (k.timeSinceSeen || 0) * 4, 90, 320);
    const apart = d.searchSpacing || 70;
    const hs = Math.hypot(k.velocity.x, k.velocity.z);
    const hx = hs > 4 ? k.velocity.x / hs : 0, hz = hs > 4 ? k.velocity.z / hs : 0;
    const wantOff = rng() < 0.75;

    for (const offWanted of [wantOff, !wantOff]) {
      const picks = [];
      for (let i = 0; i < 28; i++) {
        const a = rng() * Math.PI * 2;
        const r = Math.max(20, reach * Math.sqrt(rng()));
        const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
        if (Math.abs(x) > WORLD_HALF - 50 || Math.abs(z) > WORLD_HALF - 50) continue;
        const e = graph.nearestEdge(x, z);
        if (!e) continue;
        const out = e.dist - e.edge.width * 0.5;
        const offRoad = out > 8 && (!game.sim || game.sim.surfaceAt(x, z) !== 1);
        if (offRoad !== offWanted) continue;
        if (offRoad && (out > 150 || this._spotBlocked(x, z))) continue;
        if ((this._failedSpots || []).some((f) => dist2(f.x, f.z, x, z) < 30)) continue;

        const px = offRoad ? x : e.x, pz = offRoad ? z : e.z;
        let score = 0;
        // The way you were going when they lost you.
        if (hs > 4) score += 45 * ((px - centre.x) * hx + (pz - centre.z) * hz) / (dist2(px, pz, centre.x, centre.z) || 1);
        // The further from a road, the less likely anyone has looked there.
        if (offRoad) score += Math.min(out, 70) * 0.5;
        // Somewhere another searcher is not already going.
        for (const u of game.dispatcher.units) {
          const o = u._searchSpot;
          if (u !== this && o && u.role === ROLE.SEARCH && dist2(o.x, o.z, px, pz) < apart) score -= 80;
          // Nor where another searcher already is.
          else if (u !== this && u.role === ROLE.SEARCH && dist2(u.vehicle.position.x, u.vehicle.position.z, px, pz) < apart * 0.7) score -= 40;
        }
        // And not the far side of the search from this car.
        // Gentler the wider the search, or every car looks only beside itself.
        score -= dist2(px, pz, v.position.x, v.position.z) * 0.25 * Math.min(1, 320 / reach);
        picks.push({ x: px, z: pz, offRoad, entry: { x: e.x, z: e.z }, edge: e.edge, score });
      }
      picks.sort((a, b) => b.score - a.score);
      // Off the road, only somewhere with a straight way in. The best few are
      // tried; each costs a handful of sweeps.
      let best = null;
      for (let i = 0; i < picks.length && i < 6 && !best; i++) {
        const p = picks[i];
        if (!p.offRoad) { best = p; break; }
        const lane = this._laneTo(p.x, p.z);
        if (lane) {
          const at = graph.nearestEdge(lane.x, lane.z);
          if (at) { p.entry = lane; p.edge = at.edge; best = p; }
        }
      }
      if (best) {
        // The way there: to the nearer end of that stretch of road, then along
        // it to the other, which runs past the spot.
        const na = graph.nodes[best.edge.a], nb = graph.nodes[best.edge.b];
        const aFirst = dist2(na.x, na.z, v.position.x, v.position.z) < dist2(nb.x, nb.z, v.position.x, v.position.z);
        best.near = aFirst ? na.id : nb.id;
        best.far = aFirst ? nb.id : na.id;
        best.along = false;
        return Object.assign(best, {
          forX: centre.x, forZ: centre.z, age: 0, progressAt: 0,
          best: this.distanceTo(best), direct: false,
        });
      }
    }
    return null;
  }

  /**
   * A straight, clear run from a road to an off-road spot, wide enough for
   * this car: the road end of the shortest one, or null if there is none.
   *
   * Without it a unit reached a spot however the gap-picking drive could
   * manage, and on Wexbury -- houses with back gardens behind them -- that was
   * scraping along the side of a house at 20 km/h on the way in, and again on
   * the way out. A spot with a lane to it is driven in along the lane and
   * out the same way. One without is left alone, and still gets looked at by
   * whoever checks the spots either side of it.
   */
  _laneTo(x, z) {
    const sim = this.game.sim;
    if (!sim || !sim.surfaceAt) return null;
    let best = null, bestLen = Infinity;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dx = Math.sin(a), dz = Math.cos(a);
      // How far this way the road is, if it is within reach at all.
      let len = 0;
      for (let s = 6; s <= 120 && s < bestLen; s += 3) {
        if (sim.surfaceAt(x + dx * s, z + dz * s) === 1) { len = s; break; }
      }
      if (!len) continue;
      if (!this._runClear(x, z, x + dx * len, z + dz * len)) continue;
      best = { x: x + dx * (len + 2), z: z + dz * (len + 2) };
      bestLen = len;
    }
    return best;
  }

  /**
   * Is the straight run between two ground points clear for this car? Three
   * thin sweeps a car's width apart: the sweep box is not turned to face its
   * direction, so one wide box is only wide going one way.
   */
  _runClear(x0, z0, x1, z1) {
    const len = dist2(x0, z0, x1, z1);
    if (len < 1) return true;
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    const side = this.driver.halfWidth + 0.5;
    const sim = this.game.sim;
    const y = (sim && sim.heightAt ? sim.heightAt(x0, z0) || 0 : 0) + 0.7;
    _dirTmp.set(dx, 0, dz);
    for (const off of [-side, 0, side]) {
      _origin2.set(x0 - dz * off, y, z0 + dx * off);
      if (sweepBox(this.game.world, _origin2, _dirTmp, len, SPOT_SOLID, this.vehicle.body, 0.4) < len - 0.5) return false;
    }
    return true;
  }

  /** Is there a building or a tree where a car would have to stand? */
  _spotBlocked(x, z) {
    for (const [ox, oz] of SPOT_PROBES) {
      _eye.set(x + ox, 40, z + oz);
      if (raycast(this.game.world, _eye, DOWN, 39.5, SPOT_SOLID)) return true;
    }
    return false;
  }

  /** Head for a fixed world point by road, flat out. */
  /**
   * Where to route to so the route runs down the target's own lane: the
   * junction at the far end of the road it is on, the way it is heading.
   *
   * Routed to the junction nearest the target instead, a unit already at that
   * junction got a route of nothing, and with under 22 m of route left _goTo
   * drives straight at the point -- which on Haldon Vale was a car two hundred
   * metres down the lane, across the fields and through the hedges. Measured
   * on keepup.js that was most of the 58% of the chase spent on grass.
   */
  _laneAhead(target) {
    const g = this.game.graph;
    const p = target.position;
    const on = window.__laneAhead === false ? null : g.nearestEdge(p.x, p.z, 40);
    if (!on) return p;
    const e = on.edge, A = g.nodes[e.a], B = g.nodes[e.b];
    let toB;
    if (target.speed > 3) {
      // The edge's own direction where the target is on it.
      const s = e.segs.find((q) => on.along <= q.start + q.len) || e.segs[e.segs.length - 1];
      toB = (s.b.x - s.a.x) * target.forward.x + (s.b.z - s.a.z) * target.forward.z > 0;
    } else {
      const v = this.vehicle.position;
      toB = dist2(v.x, v.z, B.x, B.z) > dist2(v.x, v.z, A.x, A.z);
    }
    return toB ? B : A;
  }

  _goTo(dt, point, speedFactor = 1) {
    if (!point) return this._patrol(dt);
    const g = this.game.graph;
    const goal = g.nearestNode(point.x, point.z, point.y !== undefined ? point.y : null);

    // The point is usually the last place the target was seen, which moves --
    // so the nearest junction to it changes every few seconds, and a unit that
    // re-plans on every one of those changes is a unit that keeps changing its
    // mind: it turns at a junction, abandons the road it was on, and drives
    // into the kerb doing it. Watched from a distance that is most of what the
    // pack looks like it is doing.
    //
    // So a route is kept unless the goal has genuinely moved somewhere else,
    // and the periodic re-plan slows right down with distance. A car three
    // hundred metres away has nothing to gain from re-solving the same road
    // twice a second; it needs to get going.
    const far = this.distanceTo(point) > 150;
    // A long way from any junction -- half way up the Carn Road, out on the Forest Road -- to the place on its road, not to the
    // junction: they went to the top of the hairpins, or the bottom, and round again. (Saltmouth. On Haldon it made no difference.)
    let at_ = goal;
    if (g.holdLane && !window.__oldGoTo && dist2(goal.x, goal.z, point.x, point.z) > LONG_ROAD) {
      const on = point.y !== undefined ? g.nearestEdgeTo(point, 30) : g.nearestEdge(point.x, point.z, 30);
      if (on && on.dist < on.edge.width * 0.5 + 12) at_ = { x: on.x, z: on.z, edge: on.edge, along: on.along };
    }
    const shifted = at_ !== goal ? !this._goalAt || dist2(this._goalAt.x, this._goalAt.z, at_.x, at_.z) > (far ? 70 : 35) : this.goalNode !== goal.id
      && (!this._goalAt || dist2(this._goalAt.x, this._goalAt.z, goal.x, goal.z) > (far ? 70 : 35));
    // Not while it is going off the edge of the motorway (world/jumps.js): there is no road under it to plan from.
    const at = this.driver.hasPath ? this.driver.path[Math.min(this.driver.pathIndex + 1, this.driver.path.length - 1)] : null;
    const going = !!(at && at.edge && at.edge.jump) && Math.abs(this.driver.crossTrack || 0) < 14;
    if (!going && (this.repathTimer <= 0 || !this.driver.hasPath || shifted)) {
      this._routeTo(goal.id, 2.4, at_ !== goal ? at_ : null);
      this._goalAt = { x: at_.x, z: at_.z };
      this.repathTimer = far ? 4.5 : 1.4;
    }

    // The end of the road, and the river between: stop there.
    if (this.driver.remaining(22) < 22 && this._waterTo(dt, point)) {
      return this.driver.remaining(4) > 4 ? this.driver.followPath(dt, 9)
        : this.driver.driveTo(point, 0, dt, { holdStill: true });
    }
    // Not up at it from under it, nor down at it from over it: the road it is on goes there.
    if (this.driver.remaining(22) < 22 && !(point.y !== undefined && this._otherLevel(point)) && !(this._mode === 'steep' && this._steep)) {
      // Close enough to drive at it directly -- no faster than the caller
      // asked for the rest of the way.
      return this.driver.driveTo(point, this._chaseSpeed() * Math.min(0.8, speedFactor), dt);
    }
    // Straight across, when it is open all the way and the road is the long
    // way round. "There was this like break in buildings, quite a big gap,
    // and then it could literally have just gone across the grass to the last
    // known location ... but instead it just went all the way around."
    const otherLevel = point.y !== undefined && this._otherLevel(point);
    if (!otherLevel && !(this._mode === 'steep' && this._steep) && this._crossCountry(dt, point)) {
      this._mode = 'across';
      return this.driver.driveTo(point, this._chaseSpeed() * speedFactor, dt);
    }
    return this.driver.followPath(dt, this._chaseSpeed() * speedFactor);
  }

  /**
   * Is the straight line to `point` open ground all the way, and the road way
   * round much longer? Asked a few times a second, not every frame, and only
   * of a unit allowed off the carriageway. The sweep is the car's own width
   * plus a margin against buildings, trees and terrain; grass is fine, as the
   * player drives it.
   */
  _crossCountry(dt, point) {
    if (!this.driver.allowOffRoad || window.__crossCountry === false) return false;
    this._ccFor = (this._ccFor || 0) - dt;
    if (this._ccFor > 0) return this._ccOpen;
    this._ccFor = 0.4;
    const v = this.vehicle;
    const dx = point.x - v.position.x, dz = point.z - v.position.z;
    const d = Math.hypot(dx, dz);
    const road = this.driver.remaining();
    this._ccOpen = false;
    if (d < 25 || d > CROSS_MAX || road < d * CROSS_SAVING + 25) return false;
    if (this.game.waterBetween(v.position, point)) return false;
    _ccDir.set(dx / d, 0, dz / d);
    _ccFrom.set(v.position.x, v.position.y + 0.5, v.position.z);
    const toi = sweepBox(v.world, _ccFrom, _ccDir, d, RAY_GROUNDS, v.body, this.driver.halfWidth + 0.6);
    this._ccOpen = toi >= d - 2;
    // Nor between two trees, when it is on a road to begin with: "either side
    // of the road there's trees ... one of the police cars decides to try and
    // go in between two of the trees ... it goes insanely slowly. It's like,
    // what's the point? Or ... hits the tree." The sweep above fits a car
    // through; a trunk this near the line then holds it to a crawl
    // (Driver.treeNear), so the short cut was never a short cut.
    if (this._ccOpen && !window.__ccTrees && this.driver._onCarriageway()
      && sweepBox(v.world, _ccFrom, _ccDir, d, PROPS_ONLY, v.body, this.driver.halfWidth + CROSS_TREES) < d - 2) {
      this._ccOpen = false;
    }
    // In hedged country, not across fields to a point on a road: the way in
    // is a gateway and the way out the next one, and the lane is quicker. See
    // the same rule in _pursue.
    if (this._ccOpen && fieldRules(this.game) && this.game.sim.surfaceAt(point.x, point.z) !== 0) {
      let grass = 0;
      for (let t = 2; t < d; t += 4) {
        if (this.game.sim.surfaceAt(v.position.x + _ccDir.x * t, v.position.z + _ccDir.z * t) === 0) grass += 4;
      }
      if (grass > CROSS_GRASS) this._ccOpen = false;
    }
    return this._ccOpen;
  }

  /**
   * Direct pursuit. Close in, then aim at where the target will be rather than
   * where it is -- tailing the exact position is what produces the classic
   * conga line of police cars.
   */
  /**
   * If this car is off the carriageway, controls that drive it back on.
   * Returns null when it is where it should be.
   *
   * The aim point is deliberately a little way *along* the road rather than
   * the closest point on it: aiming at the nearest point means driving at the
   * kerb square on, which is how a car ends up sitting against it with the
   * wheels turned.
   */
  _regainRoad(dt) {
    const v = this.vehicle;
    const sim = this.game.sim;
    if (this.role === ROLE.HOLD) return null;
    if (!sim || !sim.surfaceAt || sim.surfaceAt(v.position.x, v.position.z) !== 0) {
      this.offRoadFor = 0;
      this._backing = false;
      this._bogged = false;
      this._bogFrom = null;
      return null;
    }

    this.offRoadFor = (this.offRoadFor || 0) + dt;

    // A unit that is allowed off the carriageway is not lost, it is taking a
    // line -- so this stops being "get back on the road" and becomes purely a
    // rescue for one that has genuinely bogged down. Without the distinction
    // the corner cutting would be dragged straight back onto the tarmac the
    // moment it began.
    if (this.driver.allowOffRoad && this.driver.onSteep && this.driver.offEdge > 1.5 && this.driver._drop < 5 && v.speed < 9) {
      // On the verge, going for you, with the drop right in front of it: off it first.
      const back = this._offMountain(dt, true);
      if (back) return back;
    }
    if (this.driver.allowOffRoad) {
      // A unit checking a field is meant to be in the field, going slowly
      // through a gateway or round a hedge. Only one that has actually stopped
      // there needs pulling out.
      const hunting = this.role === ROLE.SEARCH
        && ((this._searchSpot && this._searchSpot.direct) || this._wentIn);
      if (hunting && (v.speed > 1.5 || this.offRoadFor < 4)) return null;
      // Bogged means not getting anywhere, not merely going slowly.
      //
      // This was "under 25 km/h after a second and a half off the tarmac",
      // and `offRoadFor` is the time off the tarmac, not the time slow -- so any
      // unit that had been on the grass for a moment and then eased off to
      // thread something was taken over on the spot. It dropped whatever it was
      // doing and drove straight at the nearest bit of road, which in an estate
      // is through a tree or the corner of a house: traced on tests/estate.js,
      // a unit slowing for a gap 28 m wide was hijacked at 3.7 s, aimed at a
      // trunk, stopped against it, reversed and was hijacked again. "It seemed
      // to just keep on choosing different routes, and it seemed to choose the
      // worst routes possible."
      //
      // So it has to have actually stuck: under four metres moved in three
      // seconds, and not in the middle of backing out of something, which is
      // the driver's own recovery and already working.
      if (!hunting) {
        if (v.speed > 7) { this._bogged = false; this._bogFrom = null; return null; }
        // Nor in the middle of turning round, which by design covers almost no
        // ground and would otherwise look exactly like being stuck: the rescue
        // took over half way through a three-point turn and set off the other way.
        if (this.driver.turnRoundState) { this._bogFrom = null; return null; }
        if (!this._bogged && !window.__eagerRegain) {
          const now = this.offRoadFor;
          if (!this._bogFrom) this._bogFrom = { x: v.position.x, z: v.position.z, at: now };
          if (now - this._bogFrom.at >= 3) {
            const moved = dist2(v.position.x, v.position.z, this._bogFrom.x, this._bogFrom.z);
            this._bogged = moved < 4 && !(this.driver.reverseTimer > 0);
            this._bogFrom = { x: v.position.x, z: v.position.z, at: now };
          }
          if (!this._bogged) return null;
        }
        if (window.__eagerRegain && this.offRoadFor < 1.5) return null;
      }
    } else if (this.offRoadFor < 0.35) {
      // A wheel clipping a verge is not worth abandoning a patrol for.
      return null;
    }

    const g = this.game.graph;
    const hill = !window.__oldSteepRoad && this._offMountain(dt);
    if (hill !== undefined) return hill;
    const snap = g.nearestEdge(v.position.x, v.position.z);
    if (!snap) return null;

    // A searching unit is often deep in somewhere when this fires -- it was
    // chasing across the back of an estate when contact went -- and the
    // straight line to the nearest road from there runs through a house.
    // It finds its way out the way it would find its way in, and slowly.
    if (this.role === ROLE.SEARCH) return this._driveDirect(dt, snap, SEARCH_OFF_ROAD * 0.7);
    // And a unit that really has bogged down among the houses gets the same
    // treatment, for the same reason: the straight line below goes through
    // whatever it is stuck against.
    if (this.driver.allowOffRoad && !window.__eagerRegain) return this._driveDirect(dt, snap, 9);

    const dir = g.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    if (dir.x * v.forward.x + dir.z * v.forward.z < 0) { dir.x = -dir.x; dir.z = -dir.z; }
    _aim.set(snap.x + dir.x * 10, 0, snap.z + dir.z * 10);

    this.driver.setPath([]);
    // Not ignoreSurroundings any more. It was set because the clearance probe
    // reads the kerb and the hedge beside the road as reasons to stop -- but a
    // car crawling back onto the carriageway with every check switched off
    // will happily drive through a house to get there, and did. The
    // last-resort wall clamp inside driveTo now covers the genuinely solid
    // case while leaving the kerb alone.
    return this.driver.driveTo(_aim, 13, dt, { allowHandbrake: false, lane: false });
  }

  /**
   * By a mountain road: keep to it? Yes, but for a target right here, or one that has left the road itself on ground this can cross: then
   * after it, or the hillside is somewhere to sit and be looked at.
   */
  _keepToHill(dt, target) {
    if (!target) return true;
    const t = target.position, d = this.distanceTo(t), dy = Math.abs(t.y - this.vehicle.position.y);
    if (d < STEEP_CLOSE && dy < 5) return false;
    this._hillT = (this._hillT || 0) - dt;
    if (this._hillT <= 0) {
      this._hillT = 0.5;
      const g = this.game.graph, was = g.queryY;
      g.queryY = t.y - 0.9;
      const s = g.nearestEdge(t.x, t.z, 60);
      g.queryY = was;
      this._hillOff = !s || s.dist - s.edge.width * 0.5 > 6;
    }
    return !(this._hillOff && d < 150 && dy < 5 + d * 0.2);
  }

  /**
   * Off the road on a mountain (RoadGraph `maxGrade`): undefined when it is not, null to carry on as it was, else the controls that bring
   * it back. The way back everywhere else -- at 47 km/h for a point ten metres on along the road's line, its route thrown away -- was off
   * the outside of the Carn Road's hairpins: a patrol with two wheels on the verge there went down 60 m of mountain, and from the leg it
   * landed on, down to the next.
   */
  _offMountain(dt, edge = false) {
    const v = this.vehicle, d = this.driver, g = this.game.graph, at = this.game.sim.terrainAt;
    if (!at) return undefined;
    // Coming round on the verge, which is level for 6 m: let it. (Not half way through backing up to it: at 4 m from the edge it backed
    // up to 3.9, turned to go forward, and was at 4 again, back and forth there for good.)
    if (!edge && !this._backing && d.onSteep && d.offEdge < 4 && d.hasPath && v.speed < 7) return null;
    let best = null, bc = Infinity;
    for (const e of g.edgesNear(v.position.x, v.position.z, 70)) {
      if (e.dead || e.cut || e.elevated || !g.steepRoad(e)) continue;
      for (const s of e.segs) {
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, l2 = dx * dx + dz * dz || 1;
        const t = clamp(((v.position.x - s.a.x) * dx + (v.position.z - s.a.z) * dz) / l2, 0, 1), x = s.a.x + dx * t, z = s.a.z + dz * t;
        // Down to a road sooner than up to one.
        const c = dist2(v.position.x, v.position.z, x, z) + 3 * Math.max(0, at(x, z) - v.position.y - 1);
        if (c < bc) { bc = c; best = { e, x, z, along: s.start + t * s.len }; }
      }
    }
    if (!best || bc > 120) return undefined;
    // Over the edge and pointing away from it: back the way it came, straight. Driven round to face it, it was 10 m further down the
    // face by the time it did.
    const ax = best.x - v.position.x, az = best.z - v.position.z, al = Math.hypot(ax, az) || 1;
    const away = (ax * v.forward.x + az * v.forward.z) / al;
    // (Only with a fall ahead of it. On the flat of the shelf there is the room to come round.)
    const falls = edge || this._backing || at(v.position.x + v.forward.x * 14, v.position.z + v.forward.z * 14) < at(v.position.x, v.position.z) - 1.5;
    if (falls && d.offEdge > 1 && al < 22 && v.forwardSpeed < 9 && away < (this._backing ? 0 : edge ? 0.1 : -0.35)) {
      this._backing = true;
      d.reverseTimer = 0;
      // (Brake, from a standstill, is astern: Driver.driveTo's own backing off.)
      const c = d.out;
      c.throttle = 0; c.handbrake = 0;
      c.brake = v.forwardSpeed < -5 ? 0 : 1;
      c.steer = 0;
      return c;
    }
    this._backing = false;
    // The way its route goes, else the way it points; a little on along the road itself, round the bend with it.
    const t = g.pointAt(best.e, best.along), q = d.hasPath ? d.path[Math.min(d.path.length - 1, d.pathIndex + 2)] : null;
    const far = dist2(v.position.x, v.position.z, best.x, best.z);
    const k = (q && dist2(q.x, q.z, best.x, best.z) < 60 ? (q.x - best.x) * t.tx + (q.z - best.z) * t.tz : v.forward.x * t.tx + v.forward.z * t.tz) >= 0 ? 1 : -1;
    const p = g.pointAt(best.e, best.along + k * Math.min(10, 3 + far * 0.5));
    // Picked up from where it is once it is back.
    if (d.hasPath) { if (far > 25) { d.setPath([]); this.repathTimer = 0; } else d.setPath(d.path.slice(d.pathIndex)); }
    return d.driveTo(p, far > 8 ? 6 : 8, dt, { allowHandbrake: false, lane: false });
  }

  /**
   * Is the straight line between two points actually road?
   *
   * A clear line of sight is not the same as a road, and treating the two as
   * equivalent is what put a quarter of the pursuit on the grass. On a grid a
   * clear view of the car ahead usually does mean you are both on the same
   * street; on a town map of curving roads it means the line cuts the bend,
   * straight over whatever is inside it. Nothing then pulled the unit back --
   * it was driving at a point, not following a road -- so it crossed the field
   * and rejoined wherever it happened to arrive.
   */
  _surfaceClear(from, to) {
    const sim = this.game.sim;
    if (!sim || !sim.surfaceAt) return true;
    const dx = to.x - from.x, dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return true;
    const steps = clamp(Math.round(len / 7), 2, 14);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (sim.surfaceAt(from.x + dx * t, from.z + dz * t) === 0) return false;
    }
    return true;
  }

  /**
   * Head for a point with no route: steer for whatever gap actually leads
   * there, and keep re-asking as the geometry opens up.
   *
   * This is what reaches places the road network cannot -- a courtyard, an
   * alley, a patch of grass behind a terrace. The router is kept only as the
   * escape hatch for a car that is genuinely wedged, since a unit pinned in a
   * dead end will otherwise sit there steering hopefully at a wall.
   */
  _driveDirect(dt, point, speed) {
    const v = this.vehicle;
    const d = this.driver;
    // Not straight at somewhere up on the motorway from the street under it, nor down at the street from up there: they stood
    // under the deck at a standstill, the planner looking for a way up a pillar (tests/rampchase.js, side). By the roads.
    if (point.y !== undefined && this._otherLevel(point)) return this._goTo(dt, point, 1.0);

    if (this._roadFallback > 0) {
      this._roadFallback -= dt;
      // Committed until it has got somewhere. Five seconds flat was not long
      // enough to leave a yard by road -- most of it went on turning round to
      // face the route -- so it timed out, went back to heading straight for the
      // target, turned round again to face that, was boxed in again, and turned
      // round for the road again: the ping-pong of "it seemed to just keep on
      // choosing different routes". It now holds the road until it has driven
      // FALLBACK_GO metres of it, up to FALLBACK_MAX seconds.
      const from = this._fallbackFrom;
      if (this._roadFallback <= 0 && from && !window.__shortFallback
        && dist2(v.position.x, v.position.z, from.x, from.z) < FALLBACK_GO
        && from.t < FALLBACK_MAX) {
        this._roadFallback = 0.5;
      }
      if (from) from.t += dt;
      return this._goTo(dt, point, 1.0);
    }

    // Among things and not going fast: one plan, weighing every way out. See
    // ai/localplan.js. Everything below is what was there before it, and it is
    // still what runs at speed in the open, and whenever no plan can be found.
    if (!window.__noLocalPlan) {
      const c = this._localDrive(dt, point, speed);
      if (c) return c;
    }

    // Boxed in: not merely blocked ahead, but no usable gap in any direction
    // *and* not moving. Either alone is normal -- threading a tight gap is
    // slow, and a blocked line is the case this whole method exists for.
    // Not while turning round: that is slow and close to things on purpose, and
    // handing the car to the road router half way through it sent it off on
    // whatever the router said, which was usually the other way.
    if (v.speed < 3.5 && d.gapClear !== undefined && d.gapClear < 9 && !d.turnRoundState) {
      this._boxedIn = (this._boxedIn || 0) + dt;
      if (this._boxedIn > 1.6) {
        this._roadFallback = 5;
        this._boxedIn = 0;
        this._fallbackFrom = { x: v.position.x, z: v.position.z, t: 0 };
      }
    } else {
      this._boxedIn = Math.max(0, (this._boxedIn || 0) - dt * 0.6);
    }

    // Two steps, not one. A greedy fan can only answer "which way is best
    // right now", and that is not enough to get through a doorway: threading a
    // three-metre entrance means first driving to a spot in front of it and
    // only then turning in. So when the direct line is blocked, look for a
    // staging point -- somewhere that *can* see the target and that this car
    // can get to -- and head for that instead. The gap fan then handles the
    // approach, and the last leg is a clear straight run.
    const goal = this._stagingPoint(dt, point) || point;

    const reach = clamp(16 + v.speed * 1.9, 20, 75);
    const aim = d.pickGap(goal.x, goal.z, reach);
    _aim.set(aim.x, 0, aim.z);
    // Slow, with something close in front: drive the turn rather than point at
    // the gap.
    //
    // pickGap sweeps straight lines from the nose and is right about where the
    // gap is, but a car does not go along a straight line at twenty-four
    // degrees from a standstill -- it turns onto it, and the thing in front is
    // in the turn. Aimed at a point thirty-odd metres down the gap, pure pursuit
    // asked for twelve degrees of steering with a trunk two metres off the
    // bumper, rolled into it, and reversed: traced on tests/estate.js, which is
    // the shape of "it could have just turned the wheels and gone forwards". The
    // trajectory planner runs the actual arcs the car can drive (real lock, real
    // wheelbase) and picks one that clears, so up close its aim is used instead.
    if (v.speed < 6 && d.wallNear < 10 && !this.noPlanner && !window.__noCloseArc) {
      const plan = d.planTrajectory(aim.x, aim.z, dt);
      if (plan && plan.clear > 3) _aim.set(plan.x, 0, plan.z);
    }
    d.setPath([]);
    // `gap` says the aim point is the gap search's, so safeSpeed may use the swept
    // measurement that came with it rather than probing the same line again worse.
    // `goal` so the driver can tell when the real destination is behind it and
    // it needs to turn round -- the aim is a gap in front by construction.
    return d.driveTo(_aim, speed, dt, { allowHandbrake: false, gap: true, goal: point });
  }

  /**
   * Drive by the local planner, if this is the place for it. Returns controls,
   * or null to let the older reflexes have it.
   *
   * It is for close quarters: slow, or with something near. In the open at
   * speed the gap fan is right and much cheaper. Plans are held while they are
   * being driven and remade every LP_REPLAN seconds on a forward leg (never in
   * the middle of a reverse, which is how a turn gets abandoned half done), when
   * the target has moved, or when the follower says the plan is finished, lost
   * or blocked. A plan that ends on a road hands the car to the road route, held
   * the same way as the boxed-in fallback so it is not argued with.
   */
  _localDrive(dt, point, speed) {
    const v = this.vehicle;
    const d = this.driver;
    let lp = this._lp;
    this._lpCool = (this._lpCool || 0) - dt;
    // The parked tractor in the way: the driver knows how to go round that
    // (Driver._roundParked), and a plan made while nose-on to it did not.
    if (v.speed > 14 || d._roundParked(point)) {
      this._lp = null;
      if (this._lpTicket) { this._lpTicket.cancelled = true; this._lpTicket = null; }
      return null;
    }
    const close = v.speed < 3 || d.wallNear < 14 || (d.gapClear !== undefined && d.gapClear < 12);
    if (!lp && !this._lpTicket && (v.speed > 9 || !close)) return null;

    // A plan asked for in an earlier frame has come back. Plans are made over a
    // few frames now -- see the queue in ai/localplan.js -- so this is where a
    // new one is picked up, not where it is made.
    const t = this._lpTicket;
    if (t && t.done) {
      this._lpTicket = null;
      const res = t.result;
      if (!res) {
        if (!lp) this._lpCool = 1.0;
      } else if (dist2(point.x, point.z, res.goalX, res.goalZ) <= 10) {
        res.age = 0;
        lp = this._lp = res;
        Officer.localStats.plans++;
        if (res.pts.some((p) => p.dir < 0)) Officer.localStats.withReverse++;
        if (res.toRoad) Officer.localStats.toRoad++;
      }
      // Otherwise the target moved while it was being made: ask again below.
    }

    let wantNew = !lp;
    if (lp) {
      lp.age += dt;
      const moved = dist2(point.x, point.z, lp.goalX, lp.goalZ) > 10;
      const i = lp.i || 0;
      const reversing = lp.pts[i] && lp.pts[i].dir < 0;
      // Held until most of it is used, not remade on a clock. Remaking every
      // second and a half let the choice between two nearly equal ways out flip
      // with every few metres the car moved, and it drove half of one and then
      // half of the other, over and over.
      const nearlyUsed = lp.pts.length - i < LP_TAIL;
      const tooOld = lp.age > LP_REPLAN && nearlyUsed && !reversing;
      if (lp.done || lp.lost || lp.blocked || moved || lp.age > LP_MAXAGE) {
        lp = this._lp = null;
        wantNew = true;
      } else if (tooOld) {
        // Ask for the next one while still driving this one, so there is no
        // gap between them for the older reflexes to fill.
        wantNew = true;
      }
    }
    if (wantNew && !this._lpTicket && this._lpCool <= 0) {
      if (window.__syncPlan) {
        // The old way, for measuring against: the whole plan in this frame,
        // one unit a frame. It is picked up next frame like any other.
        const g = this.game;
        if (g._lpAt !== g.clock) {
          g._lpAt = g.clock;
          this._lpTicket = {
            done: true, result: planLocal(g, v, point, { cuts: d.allowOffRoad, budgetMs: 5 }),
          };
        }
      } else {
        this._lpTicket = requestPlan(this.game, v, point, { cuts: d.allowOffRoad });
      }
    }
    // Waiting for the first plan: a frame or three on the older reflexes.
    if (!lp) return null;
    this._mode = 'local';
    const c = d.followLocal(lp, speed, dt);
    if (c) return c;
    // Finished or failed this frame: plan again next frame rather than now, so
    // one bad answer cannot spin a car round in one place.
    this._lp = null;
    this._lpCool = 0.25;
    return null;
  }

  /**
   * A place to aim for when the target itself cannot be seen from here: a
   * point near it with a clear line to it, ideally one this car can reach.
   * Re-solved a couple of times a second and held in between, so the unit
   * commits to an approach rather than dithering between two doorways.
   */
  _stagingPoint(dt, point) {
    this._stageTimer = (this._stageTimer || 0) - dt;
    if (this._stageTimer > 0 && this._stage) {
      // Drop it once we are there, or once the target has moved on.
      const moved = dist2(this._stage.forX, this._stage.forZ, point.x, point.z);
      if (moved < 25 && this.distanceTo(this._stage) > 6) return this._stage;
    }
    this._stageTimer = 0.5;
    this._stage = null;

    const v = this.vehicle;
    let best = null, bestScore = -Infinity;
    for (const radius of [16, 30]) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const sx = point.x + Math.cos(a) * radius;
        const sz = point.z + Math.sin(a) * radius;

        // It has to be able to see the target, or it is not a way in.
        _eye.set(sx, point.y !== undefined ? point.y + 1.0 : 1.0, sz);
        _aim2.set(point.x, (point.y || 0) + 0.8, point.z);
        if (!hasLineOfSight(this.game.world, _eye, _aim2, 1.0)) continue;

        // Prefer somewhere close to us -- and heavily prefer somewhere we can
        // actually get to. A point that sees the target through a doorway is
        // useless if the wall is between us and it, and picking one of those
        // sends the car off in the wrong direction entirely.
        const toMe = dist2(sx, sz, v.position.x, v.position.z);
        _dirTmp.set(sx - v.position.x, 0, sz - v.position.z);
        const len = _dirTmp.length() || 1;
        _dirTmp.multiplyScalar(1 / len);
        _origin2.copy(v.position); _origin2.y += 0.6;
        const clear = sweepBox(this.game.world, _origin2, _dirTmp, len,
          RAY_SOLID, v.body, this.driver.halfWidth);
        const reachable = clear >= len - 1.5;

        const score = (reachable ? 400 : 0) - toMe;
        if (score > bestScore) { bestScore = score; best = { x: sx, z: sz }; }
      }
      if (best) break;
    }
    if (!best) return null;
    best.forX = point.x; best.forZ = point.z;
    this._stage = best;
    return best;
  }

  /**
   * How badly this unit wants to hit the car it is chasing, 0..1.
   *
   * Separate from `aggression`, which is nothing at one star and drives the
   * rubber band and the tactics. Ramming starts at one star -- a unit on your
   * bumper at one star still gives you a shove -- and rises to everything at
   * five: "they seem reluctant to ram me -- make them ram me more, and
   * increase the closing speed and aggression as the wanted level increases."
   */
  get ramAggression() {
    if (this.afterPerson) return PERSON_RAM[clamp(this.game.heat.tier, 0, 5)];
    return clamp01(0.3 + 0.7 * (this.chaseTier - 1) / 4);
  }

  /** After somebody playing, in an ordinary chase: not a civilian, not the computer's getaway car, not the daily (its tables were set on how it was). */
  get afterPerson() { return !!this._person; }

  /** Not to touch them: below three stars. "I don't want the police to do any ramming ... until wanted level 3." */
  get tame() { return this.afterPerson && this.game.heat.tier < CONTACT_FROM; }

  /**
   * On your tail and off your bumper: one and two stars. A gap that grows with speed, closed gently and held, and never more speed
   * than it could lose again before it got to you. Stopped, it stops short: near enough to arrest you (Heat._checkBust), not touching.
   */
  _follow(dt, target, d) {
    const v = this.vehicle, two = this.game.heat.tier >= 2;
    this._mode = 'follow';
    const dx = (target.position.x - v.position.x) / (d || 1), dz = (target.position.z - v.position.z) / (d || 1);
    // Their speed away from us: coming at us, nothing.
    const away = Math.max(0, target.linvel.x * dx + target.linvel.z * dz);
    const bumpers = (v.spec.dims.l + target.spec.dims.l) * 0.5;
    const gap = bumpers + (away < 3 ? 1.6 : clamp(away * (two ? 0.3 : 0.5), two ? 3 : 5, two ? 12 : 20));
    const room = Math.max(0, d - bumpers - 1.4);
    const want = Math.min(away + clamp((d - gap) * 0.4, -10, two ? 8 : 5), Math.sqrt(away * away + 2 * 4 * room));
    // Beside you, not behind: it drops in behind rather than leaning over.
    const r = relativeTo(target, v);
    if (Math.abs(r.lat) < 4 && r.long > -bumpers && r.long < bumpers && away > 3) _aim.copy(v.position).addScaledVector(target.forward, 20).addScaledVector(target.left, sign(r.lat) * 1.5);
    return this.driver.driveTo(_aim, Math.min(
      Math.max(0, r.long > -bumpers && Math.abs(r.lat) < 4 ? Math.min(want, away - 4) : want), this._chaseSpeed(), this._gapCap(target), this._turnCap(target, d),
    ), dt, { courseRadius: this._courseRadius, goal: target.position });
  }

  /**
   * Keep a gap to the police car in front.
   *
   * A pursuit converging on one car converges on one line, with every unit on
   * it closing on the car ahead as if it were the target: measured, twenty
   * police-on-police shunts a minute, where before there were a handful. So a
   * unit with another police car ahead of it on its line holds a following
   * distance -- seven metres plus about half a second -- and only the one at the
   * front closes for the hit. The target itself is not counted: that is the car
   * this is all for.
   */
  _gapCap(target) {
    const v = this.vehicle;
    let cap = Infinity;
    // Only a car between this one and the target is in the way. One level
    // with the target, or past it -- a unit running a PIT alongside -- is not
    // a reason to hang back.
    const targetAhead = target
      ? (target.position.x - v.position.x) * v.forward.x + (target.position.z - v.position.z) * v.forward.z
      : Infinity;
    for (const o of this.game.vehicles) {
      // A stopped car is something to steer round (Driver.avoid), not to queue
      // behind for the rest of the chase.
      if (o === v || o === target || o.disabled || o.speed < 3 || (v.ghost && o.isTraffic)) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
      const ahead = dx * v.forward.x + dz * v.forward.z;
      if (ahead < 0 || ahead > 45 || ahead > targetAhead - 3) continue;
      const side = Math.abs(dx * v.left.x + dz * v.left.z);
      if (side > (v.spec.dims.w + o.spec.dims.w) * 0.5 + 0.8) continue;
      const want = 7 + v.speed * 0.55;
      if (ahead >= want) continue;
      const theirs = o.linvel.x * v.forward.x + o.linvel.z * v.forward.z;
      cap = Math.min(cap, Math.max(0, theirs + (ahead - want) * 0.9));
    }
    return cap;
  }

  /**
   * Along the railway, when the target is on it and this unit is on it or
   * beside it: aim down the line toward them rather than at where they will
   * be. "They start trying to go inside the trees and crash in. And they also
   * slow down loads ... They should just stay on the train track, because
   * it's the fastest route to me." The line runs through woods, and on a bend
   * the lead aim is out among the trunks, which the planner then threads at a
   * crawl. Null when it does not apply; then the ordinary chase.
   */
  _railFollow(dt, target, d, contact) {
    const map = this.game.world && this.game.world.__map, rw = map && map.railway;
    if (!rw || !rw.nearestOnLine || window.__railFollow === false || d < contact) { this._rail = null; return null; }
    // Not into a tunnel with its gates shut, nor out of one.
    if (rw.tubes && this._rail && rw.tubes.some((t) => (this._rail.me > t.s0 && this._rail.me < t.s1) !== (this._rail.them > t.s0 && this._rail.them < t.s1))) { this._rail = null; return null; }
    const v = this.vehicle;
    this._railFor = (this._railFor || 0) - dt;
    if (this._railFor <= 0 || !this._rail) {
      this._railFor = 0.25;
      const them = rw.nearestOnLine(target.position.x, target.position.z, this._rail ? this._rail.them : null);
      // Not a car going over a level crossing on the road: that is on the
      // line for a moment, and the chase is the road's.
      const crossing = rw.crossings.some((c) => Math.abs(c.s - them.s) < RAIL_CROSSING);
      const me = them.d < RAIL_ON && !crossing ? rw.nearestOnLine(v.position.x, v.position.z, this._rail ? this._rail.me : null) : null;
      this._rail = me && me.d < RAIL_NEAR ? { me: me.s, them: them.s } : null;
    } else {
      this._rail.me = rw.nearestOnLine(v.position.x, v.position.z, this._rail.me).s;
    }
    if (!this._rail) return null;
    const gap = this._rail.them - this._rail.me;
    const ahead = Math.min(Math.abs(gap), clamp(14 + v.speed * 1.2, 20, 60));
    const aim = rw.pointAt(this._rail.me + Math.sign(gap || 1) * ahead);
    _aim.set(aim.x, target.position.y, aim.z);
    this._mode = 'rail';
    return this.driver.driveTo(_aim, this._chaseSpeed(), dt);
  }

  /** Is the target slowing hard with a junction just ahead of it? */
  _brakingToTurn(dt, target) {
    const s = target.speed;
    const a = this._theirSpeed === undefined ? 0 : (s - this._theirSpeed) / Math.max(1e-3, dt);
    this._theirSpeed = s;
    this._theirAccel = lerp(this._theirAccel || 0, clamp(a, -20, 20), 1 - Math.exp(-8 * dt));
    this._turnFor = Math.max(0, (this._turnFor || 0) - dt);
    if (window.__oldTurn || s < 5) return false;
    if (this._theirAccel < -3) {
      this._junctionFor = (this._junctionFor || 0) - dt;
      if (this._junctionFor <= 0) {
        this._junctionFor = 0.15;
        const g = this.game.graph, look = clamp(s * 1.1, 10, 30), p = target.position;
        const x = p.x + target.linvel.x / s * look, z = p.z + target.linvel.z / s * look;
        const n = g && g.nearestNode(x, z, p.y);
        if (n && n.edges.length > 2 && dist2(n.x, n.z, x, z) < 26) this._turnFor = 0.8;
      }
    }
    return this._turnFor > 0;
  }

  /**
   * As fast as still makes the turn the target has made: its line crosses this car's way `t` m ahead, at `turn` radians.
   * "They try to turn, but they almost can't turn far enough."
   */
  _turnCap(target, d) {
    const v = this.vehicle, s = target.speed, sp = Math.hypot(v.linvel.x, v.linvel.z);
    if (window.__oldTurn || s < 5 || sp < 10 || d > TURN_NEAR) return Infinity;
    const ux = v.linvel.x / sp, uz = v.linvel.z / sp, wx = target.linvel.x / s, wz = target.linvel.z / s;
    const cross = ux * wz - uz * wx, turn = Math.atan2(Math.abs(cross), ux * wx + uz * wz);
    if (turn < 0.4 || turn > 2.3) return Infinity;
    const qx = target.position.x - v.position.x, qz = target.position.z - v.position.z;
    const t = Math.max(0, (qx * wz - qz * wx) / cross);
    return cornerSpeedLimit(Math.max(10, t / Math.tan(turn / 2) + TURN_ROOM), this.driver._mu());
  }

  /**
   * The foot of the ramp the target went up, while this unit is down on the ground and nearer that than the target, and it is fresh
   * (RAMP_FOOT_FOR s): null otherwise, and once the unit is at the foot, where the way on up is the ramp anyway.
   */
  _rampFoot(target) {
    const g = this.game.graph, v = this.vehicle.position, at = this.game.sim.terrainAt, now = this.game.clock || 0;
    if (!g || !g.levelGround || !at) return null;
    // Seen on a ramp: which end of it is on the ground.
    this._climbLook = (this._climbLook || 0) - 1;
    if (this._climbLook <= 0) {
      this._climbLook = 15;
      const snap = g.nearestEdgeTo(target.position, 10);
      const e = snap && snap.edge;
      if (e && e.kind === 'ramp') {
        const a = g.nodes[e.a], b = g.nodes[e.b], foot = a.elevated && !b.elevated ? b : !a.elevated && b.elevated ? a : null;
        if (foot) this._climb = { target, when: now, x: foot.x, y: at(foot.x, foot.z) + 0.5, z: foot.z };
      }
    }
    const c = this._climb && this._climb.target === target && now - this._climb.when < RAMP_FOOT_FOR ? this._climb : null;
    if (!c || v.y - at(v.x, v.z) > 3) return null;
    const toFoot = Math.hypot(c.x - v.x, c.z - v.z);
    if (toFoot < 18 || toFoot > this.distanceTo(target.position) + 60 || toFoot > 400) return null;
    return c;
  }

  /** Is `p` up on a raised road and this unit not, or the other way about, or on one above or below this one's? */
  /**
   * Jammed in a lane by traffic: a pursuing unit that has not moved for JAM_FOR s with a traffic car within JAM_NEAR m pushes that car
   * along its lane, away (JAM_PUSH m/s), as a driver with blue lights behind them would edge out of the way. Saltmouth's terraces are
   * one car wide: turning round in one, a unit ended across the lane with its nose on a house and a hatchback behind it, and sat there
   * reversing into the hatchback for the rest of the chase (tests/carnchase.js, tag 'town'). `window.__noShove` for before.
   */
  _shoveClear(dt) {
    const v = this.vehicle;
    if (window.__noShove || this.role === ROLE.PATROL || v.disabled) { this._jam = 0; return; }
    this._jam = v.speed < 0.6 ? (this._jam || 0) + dt : 0;
    if (this._jam < JAM_FOR) return;
    this._jam = JAM_FOR - 1.5;
    for (const o of this.game.vehicles) {
      if (!o.isTraffic || o.removed || o === v) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
      if (dx * dx + dz * dz > JAM_NEAR * JAM_NEAR) continue;
      // Along its own length, the way that takes it further from the unit.
      const s = Math.sign(dx * o.forward.x + dz * o.forward.z) || 1, m = o.body.mass();
      o.body.applyImpulse({ x: o.forward.x * s * JAM_PUSH * m, y: 0, z: o.forward.z * s * JAM_PUSH * m }, true);
    }
  }

  /**
   * Is the ground between here and `p` a slope no car drives: a STEEP_STEP grade over any STEEP_EVERY m of it, or STEEP_ALL from end to
   * end? Asked twice a second. Not within STEEP_NEAR m, where it is contact. `window.__noSteep` for before.
   */
  _steepTo(dt, p, d) {
    if (window.__noSteep || d < STEEP_NEAR || d > STEEP_FAR) { this._steep = false; return false; }
    this._steepFor = (this._steepFor || 0) - dt;
    if (this._steepFor > 0) return this._steep;
    this._steepFor = 0.5;
    const at = this.game.sim.terrainAt || this.game.sim.heightAt, v = this.vehicle.position;
    if (!at) return (this._steep = false);
    const n = Math.max(2, Math.ceil(d / STEEP_EVERY));
    let was = at(v.x, v.z), steep = Math.abs(at(p.x, p.z) - was) > d * STEEP_ALL;
    for (let k = 1; k <= n && !steep; k++) {
      const t = k / n, h = at(v.x + (p.x - v.x) * t, v.z + (p.z - v.z) * t);
      if (Math.abs(h - was) > (d / n) * STEEP_STEP) steep = true;
      was = h;
    }
    return (this._steep = steep);
  }

  _otherLevel(p) {
    const g = this.game.graph, v = this.vehicle.position, at = this.game.sim.terrainAt;
    if (!g || !g.levelGround || !at) return false;
    const me = v.y - at(v.x, v.z) > 3, it = p.y - at(p.x, p.z) > 3;
    // One up and one not, whatever their heights: a street on a hill can be as high as the motorway past it.
    return me !== it ? Math.abs(p.y - v.y) > 1.5 || this.distanceTo(p) > 40 : me && Math.abs(p.y - v.y) > 4;
  }

  /**
   * Is it a good deal quicker to the target by the raised motorway than as the chase would go? "It could get onto the motorway
   * because it knows that's faster, go really fast, and then jump off the edge if an edge is near me."
   */
  _byMotorway(dt, target, d) {
    const g = this.game.graph, v = this.vehicle, p = target.position;
    if (!g || !g.levelGround || window.__noByMotorway) return false;
    this._bmFor = (this._bmFor || 0) - dt;
    if (this._bmFor > 0) return this._bm;
    this._bmFor = this._bm ? 3 : 1.5;
    this._bm = false;
    const a = g.nearestNode(v.position.x, v.position.z, v.position.y), b = g.nearestNode(p.x, p.z, p.y);
    if (!a || !b || a === b) return false;
    const path = g.route(a.id, b.id, Infinity, { jumps: !window.__noJumps, head: { x: v.forward.x, z: v.forward.z } });
    if (!path) return false;
    const raised = v.position.y - this.game.sim.terrainAt(v.position.x, v.position.z) > 3;
    let t = raised ? 0 : dist2(a.x, a.z, v.position.x, v.position.z) / STREET_PACE, up = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const e = g.edgeBetween(path[i], path[i + 1]);
      if (!e) return false;
      if (e.jump) { t += e.length / 30 + 3; up += 60; } else if (e.kind === 'motorway' || (e.elevated && e.kind === 'dual')) { t += e.length / 52; up += e.length; } else t += e.length / (e.kind === 'ramp' ? 22 : STREET_PACE);
    }
    t += dist2(b.x, b.z, p.x, p.z) / STREET_PACE;
    this._bm = up > 150 && t < d / DIRECT_PACE * 0.85;
    return this._bm;
  }

  /**
   * Chasing down the motorway: aimed along the road at the target's lane, as fast as the car goes. "They should just be
   * able to absolutely send it like absolutely full speed." Aimed straight at a car round the bend it was aimed at
   * the barrier, and braked for it. Null when it is not that, or close enough for the ordinary chase.
   */
  _motorwayChase(dt, target, d, close) {
    const dr = this.driver, mw = dr.motorway, v = this.vehicle;
    if (!mw || window.__noMotorway || !mw.on) { if (mw && window.__noMotorway) mw.on = false; return null; }
    if (d < close) return null;
    const t = mw.ahead(target.position);
    if (!t || t.s - mw.s < close * 0.8) return null;
    const look = clamp(v.speed * 0.9, 18, Math.max(20, Math.min(80, t.s - mw.s)));
    const mine = mw.lane(mw.lat), theirs = mw.lane(t.lat);
    mw.at(mw.s + look, lerp(mine, theirs, clamp01(look / (t.s - mw.s) + 0.25)), _aim);
    this._mode = 'motorway';
    this._hasLos = true;
    this.driver.setPath([]);
    const ram = this.ramAggression;
    // All it has, until there is only room left to slow to the target's speed and a bit.
    const gap = t.s - mw.s - close * 0.6;
    const want = Math.sqrt(target.speed * target.speed + 8 * Math.max(0, gap)) + lerp(5.5, 16, ram);
    return dr.driveTo(_aim, Math.min(want, this._chaseSpeed() * lerp(1, 1.15, ram), this._gapCap(target)), dt,
      { courseRadius: Infinity, goal: target.position, allowHandbrake: false });
  }

  /** Is the river between this car and `p`? Asked three times a second. */
  _waterTo(dt, p) {
    this._wtFor = (this._wtFor || 0) - dt;
    if (this._wtFor > 0) return this._wt;
    this._wtFor = 0.33;
    this._wt = this.game.waterBetween(this.vehicle.position, p);
    return this._wt;
  }

  _pursue(dt, target) {
    if (!target) return this._patrol(dt);
    const v = this.vehicle;
    const d = this.distanceTo(target.position);
    const ram = this.ramAggression;

    const ramRange = lerp(10, 26, ram);

    // Down the railway after a target on it, until right behind it. Handed
    // back at the ordinary chase's own close range (ramRange + 14, 24-40 m),
    // a second unit hanging back that far was in the trees on the next bend.
    const rail = this._railFollow(dt, target, d, RAIL_CONTACT);
    if (rail) return rail;

    // On the motorway, and the target further along it: down the road, flat out.
    const mw = this._motorwayChase(dt, target, d, ramRange + 14);
    if (mw) return mw;

    // Up or down a mountainside from it: by the road, not straight at it up the face. On the Carn Road's hairpins a unit a leg below
    // you went for you across the slope, climbed the crags, fell back and bounced: "when police cars ... were kind of on in between
    // kind of flat ground and then kind of the sheer cliffs of the windy road ... it's a bit glitchy and kind of jumped around".
    if (this._steepTo(dt, target.position, d)) {
      this._mode = 'steep';
      this._hasLos = false;
      return this._goTo(dt, target.position, 1.0);
    }

    // A long way off, by the motorway where that is quicker: up a slip road, flat out, and down one or off the edge.
    if (d > BY_ROAD && this._byMotorway(dt, target, d)) {
      this._mode = 'byroad';
      this._hasLos = false;
      return this._goTo(dt, target.position, 1.0);
    }

    // On another level -- the target up on Ashfield's raised motorway and this unit on the street under it, or
    // the other way round: by the roads, up a slip road or down a ramp. "The police routing system doesn't seem
    // to understand how to get onto the actual motorway": straight at the car across the ground, a unit drove
    // about under the deck it was on. `_goTo` asks for the junction at the target's height (nearestNode, y).
    // By how far each is over the ground it is above, not by its height: on Ashfield's hills a unit on a street ten metres
    // below one was "on another level" and drove round by the roads.
    if (this._otherLevel(target.position)) {
      this._mode = 'level';
      this._hasLos = false;
      // Up the ramp they went up, when that is on the way. "I was on a on ramp to the motorway, and they didn't seem to understand
      // about going to. They were underneath me." Sent for the deck nearest the car, a unit beside the ramp went on along the
      // streets for the next one, under the motorway, and with two units put beside a ramp as the car started up it, they were up
      // there in 2 of 5 runs (tests/rampchase.js, side).
      const foot = this._rampFoot(target);
      if (foot) return this._goTo(dt, foot, 1.0);
      return this._goTo(dt, target.position, 1.0);
    }
    // Across the river: by a bridge.
    if (this._waterTo(dt, target.position)) {
      this._mode = 'river';
      this._hasLos = false;
      return this._goTo(dt, target.position, 1.0);
    }

    // Only chase the target's position directly when there is actually a clear
    // line to it. Driving at a car you cannot see means driving at whatever is
    // between you and it, which in a city of eighty-metre blocks is a building.
    // Straight at them, as the crow flies, at any range. Distance is not a
    // reason to take the roads and neither is the surface: grass, verges,
    // playing fields and car parks are all just ground, and a unit crosses
    // them. The only thing that sends a car back to the road network is
    // something solid actually in the way.
    //
    // The check is a corridor, not a ray. A single centre line threading the
    // gap between two buildings reads as clear for something with no width;
    // the car is two metres across and closing at whatever the target is
    // doing, and it takes the corner of the building.
    this._losTimer = (this._losTimer || 0) - dt;
    if (this._losTimer <= 0) {
      this._losTimer = 0.2;
      const dx = target.position.x - v.position.x, dz = target.position.z - v.position.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len;

      // Only the near stretch has to be clear, not the whole line. Requiring a
      // clean corridor all the way to a target three hundred metres off means
      // it is essentially never clear in a town, and the unit takes the roads
      // every time -- which is exactly the "they still use roads when I'm far
      // away" complaint. Steering is continuous: a car only needs to know the
      // next few seconds are open, and it re-asks four times a second.
      const look = Math.min(len, 70);
      const ux = dx / len, uz = dz / len;
      // Corridor the width of *this* car, not a fixed 4.4 m. The old figure
      // demanded more than twice the room a police car actually needs, so any
      // gap between buildings narrower than that was declared blocked and the
      // unit went round by road -- refusing openings it would have driven
      // straight through.
      const hw = this.driver.halfWidth;
      let open = true;
      for (const off of [-hw, 0, hw]) {
        _eye.set(v.position.x + nx * off, v.position.y + 1.0, v.position.z + nz * off);
        _aim2.set(
          v.position.x + nx * off + ux * look,
          target.position.y + 0.8,
          v.position.z + nz * off + uz * look,
        );
        // Walls only. A tree in the corridor is something to steer round --
        // see RAY_WALL -- and counting it as a blocked way through sent units
        // the long way by road through woodland, and flipped the answer every
        // time a trunk drifted across the line.
        if (!hasLineOfSight(this.game.world, _eye, _aim2, 1.5, RAY_WALL)) { open = false; break; }
      }

      // In hedged country, open is not the same as quick. A field gateway
      // passes the wall test above, and the straight line through it is a
      // field of grass with the next hedge on the far side: on Haldon Vale the
      // direct chase took units off the lanes and into the fields most of the
      // time, at walking pace. So there, when the target is on a road or a
      // pavement, the straight line counts as open only if it crosses less
      // than CROSS_GRASS of grass. A target in the fields is still followed
      // into them. Only on a map with hills -- the town keeps its commons.
      if (open && fieldRules(this.game)) {
        const sf = this.game.sim.surfaceAt;
        if (sf(target.position.x, target.position.z) !== 0) {
          let grass = 0;
          for (let t = 2; t < look; t += 4) {
            if (sf(v.position.x + ux * t, v.position.z + uz * t) === 0) grass += 4;
          }
          if (grass > CROSS_GRASS) open = false;
        }
      }

      // Off the road between two trees, with the target on a road as well: not
      // on the map with hills. "Either side of the road there's trees ... one of
      // the police cars decides to try and go in between two of the trees ... it
      // goes insanely slowly. It's like, what's the point? Or ... hits the
      // tree." Trunks do not close this line above, on purpose -- in a wood they
      // are not what stops you -- but from a lane they are, and the lane goes
      // there anyway. Held a moment so it does not flicker past each trunk.
      if (this.game.sim.terrainAt && d > TREE_LINE_FROM && !window.__ccTrees
        && this.driver._onCarriageway()
        && this.game.sim.surfaceAt(target.position.x, target.position.z) !== 0) {
        _ccDir.set(ux, 0, uz);
        _ccFrom.set(v.position.x, v.position.y + 0.5, v.position.z);
        if (sweepBox(v.world, _ccFrom, _ccDir, look, PROPS_ONLY, v.body, this.driver.halfWidth + TREE_LINE_ROOM) < look - 2) {
          this._treeLineFor = TREE_LINE_HOLD;
        }
      }

      // Hysteresis, because this decides how the car drives and a car that
      // changes its mind four times a second drives into things. Blocked is
      // believed at once -- there is a building there -- but a corridor that
      // was blocked has to read clear for half a second before the unit
      // commits to the straight line again.
      if (!open) {
        this._hasLos = false;
        this._losOpenFor = 0;
      } else {
        this._losOpenFor = (this._losOpenFor || 0) + 0.2;
        if (this._losOpenFor >= 0.5 || this._hasLos) this._hasLos = true;
      }
    }

    // In close quarters the local planner has it whether or not the target can
    // be seen: a clear line of sight across a back yard says nothing about
    // whether the car can turn round in it, and with the direct chase and the
    // planner taking turns the car did half of what each one wanted. Not in
    // the last stretch, which is for contact. See _localDrive for "close".
    if (!window.__noLocalPlan && d > LP_NEAR) {
      const c = this._localDrive(dt, target.position, this._chaseSpeed());
      if (c) return c;
    }

    const line = this._fastLine(dt, target, d);
    if (line) return line;

    this._treeLineFor = (this._treeLineFor || 0) - dt;
    if (this._treeLineFor > 0) {
      this._mode = 'lanes';
      return this._goTo(dt, this._laneAhead(target), 1.0);
    }

    if (!this._hasLos) {
      // Something solid in the way -- which is a reason to look for the way
      // through, not a reason to give up and drive round by road. Falling
      // straight back to the network was why a target sitting in a courtyard,
      // or up an alley between two buildings, was effectively unreachable:
      // there is no road to the place, so the router had nothing to offer and
      // units simply stopped short.
      //
      // The road network is still the answer when a unit is genuinely boxed
      // in, and `_driveDirect` keeps that as its own fallback.
      // Except in hedged country with the target on a road. There the way
      // through is the lanes: the gaps _driveDirect finds are field gateways,
      // and on Haldon Vale it had units out in the fields more than half the
      // time, at a crawl, while the target drove off down the lane. A target
      // that is itself in the fields is still followed in.
      if (fieldRules(this.game) && this.game.sim.surfaceAt(target.position.x, target.position.z) !== 0) {
        this._mode = 'lanes';
        return this._goTo(dt, this._laneAhead(target), 1.0);
      }
      // And in town too, with both cars on a road: by the roads. Straight at you through the gardens it spent a third of
      // Wexbury's chase stopped against something ("making good decisions without turning around and stuff"): tests/copturns.js.
      // Not when you are ahead of it anyway: the road the router picks may start behind it, and it turned round for it.
      const rr = relativeTo(v, target);
      const ahead = rr.long > 0 && Math.abs(rr.lat) < rr.long * 0.7;
      if (!window.__noLosRoads && !ahead && this.game.sim.surfaceAt(target.position.x, target.position.z) !== 0 && this.driver._onCarriageway()) {
        this._mode = 'noLosRoad';
        this._roadDwell = ROAD_DWELL;
        return this._goTo(dt, this._laneAhead(target), 1.0);
      }
      this._mode = 'noLos';
      return this._driveDirect(dt, target.position, this._chaseSpeed());
    }

    // Gone by the roads, it keeps to them a little while it has you back in sight, rather than swinging round at once for the
    // straight line: switching between the two was most of the U-turns left (tests/copturns.js).
    this._roadDwell = (this._roadDwell || 0) - dt;
    if (this._roadDwell > 0 && !window.__noLosRoads && this.driver._onCarriageway()) {
      this._mode = 'noLosRoad';
      return this._goTo(dt, this._laneAhead(target), 1.0);
    }

    // Where the target is going, for the cornering clamp -- see safeSpeed. Not the
    // bearing to it, which on a straight road is a lateral offset and not a corner.
    const tsp = target.speed;
    // The radius of the corner the target is on: its speed over its yaw rate.
    // Infinity when it is going straight, which is what lets a follower use the
    // road rather than being held to the chord between them. undefined when it is
    // not to be trusted -- too slow to have a course, or the rig has switched this
    // off -- and then the driver falls back to the chord.
    const tom = target.yawRate || 0;
    this._courseRadius = this.noCourseClamp || tsp < 4 ? undefined
      : (Math.abs(tom) < 0.04 ? Infinity : Math.abs(tsp / tom));

    const r = relativeTo(target, v);
    // Lead the target by roughly the time it takes to cover the gap.
    const closing = Math.max(4, v.speed);
    const lead = clamp(d / closing, 0, 1.15);
    this._leadAim(target, lead, _aim);

    if (this.tame) return this._follow(dt, target, d);

    // Hang slightly off to one side once close, so a following unit is already
    // positioned for a PIT rather than square behind the boot -- but only the
    // calmest ones. From about two stars a unit lines its nose straight up at
    // the car instead.
    if (d < 26 && ram < 0.5) {
      const side = Math.abs(r.lat) > 0.5 ? sign(r.lat) : (this.vehicle.id % 2 ? 1 : -1);
      const off = lerp(2.2, 0.4, clamp01(d / 26)) * lerp(1, 0.2, ram * 2);
      _aim.addScaledVector(target.left, side * off);
    }

    // Aim *through* them, not at them. A driver aiming at a car tends to arrive
    // alongside it; one aiming a couple of metres beyond its middle carries on
    // into it, which is the difference between being followed and being rammed.
    // The aim point used to be *behind* the car's middle -- at its boot -- which
    // is exactly the place a following car stops.
    if (d < ramRange + 8) {
      _aim.addScaledVector(target.forward, lerp(0.6, 2.6, ram) * clamp01(1 - d / (ramRange + 8)));
    }

    this._cutInside(target, d, _aim);
    this._holdWoodsAim(dt, target, d);

    this.driver.setPath([]);

    // ---- a line through whatever is between here and there ----
    //
    // The corridor test above only asks about walls, which is right -- a tree
    // is not a reason to go round by road. But it does leave the car driving
    // straight at the target through woodland at chase speed, with nothing but
    // the avoidance reflex to get it past each trunk as it arrives, and a
    // reflex is too late: at 100 km/h on grass the tightest turn this car can
    // make is eighty metres of radius, so a trunk forty metres ahead cannot be
    // missed however hard it tries. "They still crash into trees, a lot."
    //
    // So when something is in the way, the aim point comes from a two-move
    // plan instead (Driver.planThrough): a gap that leads somewhere rather
    // than the nearest gap. The speed clamp then measures down that line,
    // because it probes toward the aim -- so the plan sets the pace as well as
    // the direction, and a car with a clear forty metres through the trees is
    // allowed to use it.
    //
    // Not in the last few lengths: the point of being there is contact, and a
    // planner that keeps looking for a way round the car it is supposed to be
    // hitting is no use to anybody.
    const onMw = !!(this.driver.motorway && this.driver.motorway.on && this.driver.motorway.ahead(target.position));
    this._planFor = (this._planFor || 0) - dt;
    if (d > ramRange + 14 && !onMw) {
      // The trajectory planner drives its candidates before choosing one, so
      // it keeps its own clock and is asked every frame: see
      // Driver.planTrajectory. The older two-leg search is the fallback for
      // when it has nothing to say.
      const drive = this.noPlanner ? null : this.driver.planTrajectory(_aim.x, _aim.z, dt);
      if (drive) {
        this._planAim = { x: drive.x, z: drive.z };
        this._planCap = drive.cap;
      } else if (this._planFor <= 0) {
        const reach = clamp(18 + v.speed * 2.0, 24, 80);
        const plan = this.driver.planThrough(_aim.x, _aim.z, reach);
        this._planFor = 0.18;
        this._planAim = plan ? { x: plan.x, z: plan.z } : null;
        // The speed the planned turn can be taken at, which is the whole point
        // of planning it: see Driver.planThrough.
        this._planCap = plan ? this.driver.planCap : Infinity;
      }
      if (this._planAim) _aim.set(this._planAim.x, target.position.y, this._planAim.z);
    } else {
      this._planAim = null;
      this._planCap = Infinity;
    }

    // On the motorway the aim stays on it: the lead on a car near the edge was out past the barrier.
    if (onMw) {
      const mw = this.driver.motorway, f = mw.find(_aim);
      if (f) { const y = _aim.y; mw.at(f.s, mw.lane(f.lat), _aim); _aim.y = y; }
    }

    const runUp = lerp(7.5, 17, ram);
    // Not when the car is going slowly, threading between houses: dropping back from a car doing 20 km/h is stopping dead, and in a
    // tight space backing out. "If I'm just going through a few buildings, they ... stop a lot and then have to back out their
    // situation and then go again." tests/gapchase.js, 22 km/h between houses at three stars: a quarter of the time in this.
    if (target.speed > RESET_MIN && this._ramBackOff(dt, target, d, runUp)) {
      // Just hit them: drop back for a run-up before the next one. Braked
      // for firmly, and eased off near the gap it wants so it does not fall
      // twenty metres behind. Aimed at the car itself, not through it, so the
      // unit stays on its tail.
      this._mode = 'reset';
      const drop = clamp((runUp - d) * 1.5, 1.5, lerp(4, 10, ram));
      return this.driver.driveTo(target.position,
        Math.min(Math.max(0, target.forwardSpeed - drop), this._gapCap(target)), dt,
        { courseRadius: this._courseRadius });
    }
    // Closing speed for the hit. It was mostly proportional to the gap -- 35%
    // of it -- so at ten metres a unit was closing at three or four metres a
    // second and every contact was a nudge. Now a floor that rises with the
    // wanted level: about 20 km/h faster than you at one star, 58 at five.
    this._mode = d < ramRange + 8 ? 'ram' : 'direct';
    // And far off with nothing solid ahead, a good deal more. "When there's no
    // obstacles near, can you let the police go faster ... a big open area,
    // where they can just fully open up their speed." Across an open field
    // at a parked car four hundred metres away, an interceptor held 82 km/h:
    // the closing margin above stopped at 58-97 km/h whatever the ground.
    // Past OPEN_FROM, with the way ahead clear for as far as the wall probe
    // looks, it may close at up to OPEN_CLOSE -- the distance still sets it,
    // so it comes down again as the gap shuts.
    const open = d > OPEN_FROM && this.driver.wallNear > OPEN_CLEAR && window.__openClose !== false;
    let closeBy = Math.max(lerp(5.5, 16, ram), Math.min(d * 0.35, open ? OPEN_CLOSE : 16 + 11 * ram));
    // Not while they are braking for a junction: they are about to turn off, and at 60 km/h over their speed a unit is
    // going past the end of the road they take.
    if (this._brakingToTurn(dt, target) && d < TURN_NEAR) closeBy = Math.min(closeBy, TURN_CLOSE);
    const speed = Math.abs(target.forwardSpeed) + closeBy;
    return this.driver.driveTo(_aim, Math.min(
      speed, this._chaseSpeed() * lerp(1, 1.15, ram), this._gapCap(target),
      this._planCap === undefined ? Infinity : this._planCap, this._turnCap(target, d),
    ), dt, { courseRadius: this._courseRadius, goal: target.position });
  }

  /**
   * Off the road with something to go round: a line from the long-range planner
   * (ai/fastplan.js), driven like a road. Null when there is nothing to plan round,
   * or it is the last stretch, or both cars are on a road, which is the router's.
   * One plan every FAST_GAP across the force, so a unit may wait a little for one.
   */
  _fastLine(dt, target, d) {
    const v = this.vehicle, dr = this.driver, g = this.game, t = target.position;
    const drop = () => {
      if (this._fast) { dr.trustRoute = this._fastTrust; dr.freeLined = false; dr.planned = false; }
      this._fast = null;
      return null;
    };
    // Not on Ashfield's grid, where it measured no better: README, "A line planned".
    if (window.__noFastPlan || (g.mapDef && g.mapDef.id === 'city') || d < FAST_FROM || v.speed < FAST_SPEED) return drop();
    // Both on a road, the road, unless going across is a good deal shorter. "I just want them
    // to follow the quickest route ... if they decide to stay on roads because they think it's
    // quicker, that's fine."
    if (dr._onCarriageway() && g.sim.surfaceAt(t.x, t.z) !== 0 && !this._shortcutThere(dt, target, d)) return drop();
    this._fastFor = (this._fastFor || 0) - dt;
    const off = this._fast && dr.hasPath && Math.abs(dr.crossTrack || 0) > FAST_OFF;
    const short = this._fast && dr.remaining(FAST_SHORT) < FAST_SHORT;
    if ((this._fastFor <= 0 || off || short) && !(g.clock - (g._fastAt ?? -1) < FAST_GAP)) {
      g._fastAt = g.clock;
      this._fastFor = FAST_EVERY;
      const sp = target.speed, lead = sp > 1 ? clamp(sp * WOOD_LEAD, 0, WOOD_MAX) / sp : 0;
      const goal = { x: t.x + target.linvel.x * lead, z: t.z + target.linvel.z * lead };
      const rig = g.world.__map && g.world.__map.life && g.world.__map.life.parked;
      const res = planFast(g, v, goal, rig ? [parkedBox(rig)] : null);
      if (res && res.line) {
        if (!this._fast) { this._fastTrust = dr.trustRoute; dr.trustRoute = true; dr.freeLined = true; dr.planned = true; }
        this._fast = res;
        dr.setPath(res.line);
      } else return drop();
    }
    if (!this._fast || !dr.hasPath) return null;
    this._mode = 'fast';
    return dr.followPath(dt, this._chaseSpeed(), { lane: false });
  }

  /**
   * Could anybody see this car land? In the picture on this machine, or near another person's car,
   * whose camera this machine knows nothing about.
   */
  _canBeSeen() {
    const v = this.vehicle, g = this.game;
    const cam = g.camera3 && g.camera3.camera;
    if (cam) {
      const dx = v.position.x - cam.position.x, dy = v.position.y - cam.position.y, dz = v.position.z - cam.position.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < SEEN_NEAR) return true;
      if (d < SEEN_FAR) {
        cam.getWorldDirection(_seen);
        // The width of a landscape picture, and a margin: half the vertical field, widened by the aspect.
        const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (cam.aspect || 1.6)) + SEEN_MARGIN;
        if ((dx * _seen.x + dy * _seen.y + dz * _seen.z) / d > Math.cos(half)) return true;
      }
    }
    const list = g.vehicles;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === v || o.removed || !(o.remote || o.humanDriven || o === g.player)) continue;
      if (Math.hypot(o.position.x - v.position.x, o.position.z - v.position.z) < SEEN_OTHER) return true;
    }
    return false;
  }

  /**
   * Through the traffic, where nobody is looking. "The police cars are really struggling with the high density of traffic, and I
   * love the high density of traffic ... if they're chasing me and I'm going pretty fast and I'm not looking behind me ... the
   * police cars can literally just go straight through civilian cars. Don't let me see." A unit after a person's car going
   * GHOST_SPEED or more, out of everyone's sight, does not meet civilian cars nor steer round them. Solid again as soon as it
   * might be seen or the chase slows, but never inside one: the two would be thrown apart. From one star too: "the ... level one police
   * ... don't seem to be able to go through traffic ... They seem to be getting stuck by traffic quite a lot."
   */
  _ghosting(dt, target) {
    const v = this.vehicle, g = this.game, r = this.role;
    const after = !window.__noGhost && target && (target === g.player || target.remote || target.humanDriven) && !v.disabled
      && r !== ROLE.PATROL && r !== ROLE.HOLD && g.heat.tier >= 1 && target.speed > (v.ghost ? GHOST_SPEED - 4 : GHOST_SPEED);
    this._ghostLook = (this._ghostLook || 0) - dt;
    if (after && this._ghostLook <= 0) {
      this._ghostLook = GHOST_LOOK;
      const p = v.position;
      // Here, and where it will be by the next look: a car coming round the corner into the picture is solid when it gets there.
      _seen.set(p.x + v.linvel.x * GHOST_LOOK * 2, p.y, p.z + v.linvel.z * GHOST_LOOK * 2);
      this._hidden = !g.inView(p) && !g.inView(_seen) && !g.nearHuman(p, GHOST_HUMAN);
    }
    if (after && this._hidden) { v.ghost = true; return; }
    if (!v.ghost) return;
    for (const o of g.vehicles) {
      if (!o.isTraffic || o.dormant) continue;
      if (Math.hypot(o.position.x - v.position.x, o.position.z - v.position.z) < GHOST_CLEAR && Math.abs(o.position.y - v.position.y) < 3) return;
    }
    v.ghost = false;
  }

  /** A split second from another car that is not one of ours? Vehicle._bumpPass eases the tyres for it. */
  _aboutToHit() {
    const v = this.vehicle;
    if (!v.spec.bumpGrip) return false;
    const list = this.game.vehicles;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === v || o.removed || o.dormant || (o.isPolice && !o.humanDriven) || (v.ghost && o.isTraffic)) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > BUMP_LOOK * BUMP_LOOK) continue;
      const d = Math.sqrt(d2) || 1;
      const closing = ((v.linvel.x - o.linvel.x) * dx + (v.linvel.z - o.linvel.z) * dz) / d;
      if (closing < 2) continue;
      const gap = d - (v.spec.dims.l + (o.spec ? o.spec.dims.l : 4)) * 0.5;
      if (gap < closing * BUMP_SOON) return true;
    }
    return false;
  }

  /** Is the road to the target a good deal longer than the way across? Asked about once a second. */
  _shortcutThere(dt, target, d) {
    this._shortFor = (this._shortFor || 0) - dt;
    if (this._shortFor > 0) return this._short;
    this._shortFor = SHORT_EVERY;
    this._short = false;
    if (d < SHORT_FROM) return false;
    const v = this.vehicle, gr = this.game.graph, t = target.position;
    const n = gr.nearestNode(t.x, t.z);
    if (!n) return false;
    const path = gr.pathFromPosition(v.position.x, v.position.z, v.forward.x, v.forward.z, n.id, 0, Infinity, v.speed, CUT_CORNER);
    if (!path || path.length < 2) { this._short = true; return true; }
    let road = 0;
    for (let i = 1; i < path.length; i++) road += dist2(path[i - 1].x, path[i - 1].z, path[i].x, path[i].z);
    this._short = road > d * SHORT_SAVING;
    return this._short;
  }

  _holdWoodsAim(dt, target, d) {
    // In among trees, a point a little ahead of the target, held until it is
    // used up. "Give that police car's routing system ... a route a little way
    // ahead of me in the forest ... because of me constantly turning and for it
    // to reroute ... I might end up turning and end up hitting a tree. If you
    // just set a point a little bit where you think I'm gonna be, and just keep
    // on resetting that point, when I get there or get past there." Aiming at
    // the car itself, its every swerve swings the nose of the car behind, at
    // speed and between trunks.
    const v = this.vehicle, dr = this.driver, t = target.position;
    this._treesFor = dr.treeNear < 69 ? WOOD_SEEN : (this._treesFor || 0) - dt;
    if (!(this._treesFor > 0) || d < WOOD_NEAR || dr._onCarriageway() || window.__noWoodAim
      || this.game.sim.surfaceAt(t.x, t.z) !== 0) {
      this._woodAim = null;
      return;
    }
    const h = this._woodAim;
    const vx = target.linvel.x, vz = target.linvel.z;
    if (h) h.age += dt;
    const used = !h || h.age > WOOD_HOLD
      || dist2(v.position.x, v.position.z, h.x, h.z) < WOOD_REACHED
      || dist2(t.x, t.z, h.x, h.z) > WOOD_DRIFT
      // The target has reached it or gone past it, by the way it is going.
      || (t.x - h.x) * vx + (t.z - h.z) * vz > 0;
    if (used) {
      const sp = Math.hypot(vx, vz);
      const lead = clamp(sp * WOOD_LEAD, 0, WOOD_MAX) / (sp || 1);
      this._woodAim = { x: t.x + vx * lead, z: t.z + vz * lead, age: 0 };
    }
    _aim.set(this._woodAim.x, _aim.y, this._woodAim.z);
  }

  /**
   * The close-chase half of the racing line.
   *
   * Driver._raceLine only works on a route, and in the last stretch of a chase
   * there is no route -- a unit aims at the car, `setPath([])`. Aiming at a car
   * that is cornering is a pursuit curve: the chaser turns in later than the
   * target did, ends up outside its arc, and spends the exit of every corner
   * recovering. "They literally cannot cut corners."
   *
   * The arc the target is on is already known, from its speed and its yaw rate
   * (`_courseRadius`, used by the cornering clamp). The inside of that arc is
   * the target's own left or right, depending which way it is turning, so the
   * line is one step: move the aim point that way. The chaser then drives the
   * chord inside their arc instead of following them round the outside of it.
   *
   * Not a lead: predicting where the car will be was built twice and measured
   * away (ARC_LEAD). This does not guess at the future at all -- it aims at a
   * different place on the corner that is happening now.
   *
   * Bounded by a sweep of the car's own width at the displaced point, because
   * the inside of a corner in a town is where the building on the corner is,
   * and an aim point inside a wall is worse than no line: the speed clamp
   * probes toward the aim, so it would slow them down as well as point them
   * wrong.
   */
  _cutInside(target, d, aim) {
    this._cutBy = 0;
    const R = this._courseRadius;
    const strength = this.cutInside === undefined ? CUT_INSIDE : this.cutInside;
    if (!strength || !R || !Number.isFinite(R)) return;
    // A corner, not a motorway curve and not a spin.
    if (R > CUT_INSIDE_MAXR || R < 9) return;
    const yaw = target.yawRate || 0;
    if (Math.abs(yaw) < 0.08) return;
    // Hard corner, far back: both are reasons to cut more. Close up the aim is
    // already being nudged for a PIT and a contact, and fighting that with a
    // line is how a unit ends up neither following nor hitting.
    const bite = clamp01((CUT_INSIDE_MAXR - R) / CUT_INSIDE_MAXR)
      * clamp01((d - 12) / 26);
    if (bite <= 0.02) return;
    let by = strength * bite * this.aggression;
    if (by < 0.3) return;

    // Inside of the turn: a positive yaw rate turns the car toward its own
    // left, so that is the side the centre of its arc is on.
    const s = sign(yaw);
    _cut.copy(target.left).multiplyScalar(s);
    // Room for it, swept from the car at its own width. Anything in the way and
    // the line gives way to the wall, which is the right order of priority.
    _from.copy(this.vehicle.position);
    _from.y += 0.5;
    _to.copy(aim).addScaledVector(_cut, by).sub(_from);
    const want = _to.length();
    if (want > 0.5) {
      _to.multiplyScalar(1 / want);
      const toi = sweepBox(this.vehicle.world, _from, _to, want, RAY_SOLID,
        this.vehicle.body, this.driver.halfWidth);
      if (toi < want) {
        // Scale the cut back to what fits, and drop it entirely if that is
        // nothing much.
        by *= clamp01((toi - 3) / Math.max(1, want - 3));
        if (by < 0.3) return;
      }
    }
    aim.addScaledVector(_cut, by);
    this._cutBy = by;
  }

  /**
   * Hit, drop back, come again.
   *
   * Measured on its own -- one unit, a target doing 70 km/h -- a pursuer
   * arrived, hit once, and then sat on the bumper for the rest of the run at
   * exactly the target's speed with its foot flat down. That is a push, not a
   * ram: nothing registers as an impact and from the driver's seat it is
   * barely there. So contact, or half a second of leaning on the car, sends
   * the unit back for a run-up, and when it has one it comes again at full
   * closing speed.
   *
   * How hard a ram lands is mostly how much road the unit had to build up
   * speed on -- a car starting four metres back reaches the bumper at five or
   * six metres a second whatever it asks for. So the run-up is what scales
   * with the wanted level: a shove from seven and a half metres at one star,
   * a proper hit from seventeen at five.
   *
   * Only against a car that is moving. One that has stopped is being arrested,
   * and the job then is to stay against it (see _holdingArrest).
   */
  _ramBackOff(dt, target, d, runUp) {
    const v = this.vehicle;
    const dx = target.position.x - v.position.x, dz = target.position.z - v.position.z;
    const ahead = dx * v.forward.x + dz * v.forward.z;
    const side = Math.abs(dx * v.left.x + dz * v.left.z);
    const touching = ahead > 0
      && ahead < (v.spec.dims.l + target.spec.dims.l) * 0.5 + 0.8
      && side < (v.spec.dims.w + target.spec.dims.w) * 0.5 + 0.4;
    const hit = touching && v.lastImpactAt && v.lastImpactAt !== this._ramHitAt;
    this._ramHitAt = v.lastImpactAt;
    this._leanFor = touching ? (this._leanFor || 0) + dt : 0;

    if (target.speed > 5 && (hit || this._leanFor > 0.5)) {
      // A time limit as well as a distance, so a unit that cannot open the gap
      // -- the target braking as hard as it is -- does not sit out the chase.
      this._ramBack = 3;
      this._leanFor = 0;
    }
    if (!(this._ramBack > 0)) return false;
    this._ramBack -= dt;
    // Run-up made -- the knock itself often opens most of it -- or the target
    // has slowed right down, which is the moment to be on them.
    if (d >= runUp || target.speed < 5) this._ramBack = 0;
    return this._ramBack > 0;
  }

  /**
   * Race to a junction the target has not reached yet. The whole point is that
   * the unit ignores the target's current position entirely and drives its own
   * route at maximum pace.
   */
  _intercept(dt, target) {
    const g = this.game.graph;
    const node = this.orders.node;
    if (node === undefined || node === null) return this._pursue(dt, target);

    if (this.repathTimer <= 0 || !this.driver.hasPath || this.goalNode !== node) {
      this._routeTo(node, 2.4);
      // Same as _goTo: the further off the junction is, the less there is to
      // gain from solving the road to it again, and the more a fresh route
      // costs in changed minds.
      this.repathTimer = this.distanceTo(g.nodes[node] || this.position) > 150 ? 4.5 : 1.6;
    }

    const arrived = this.driver.remaining(26) < 26;
    if (arrived && target) {
      // Sitting on the junction now: turn to face the incoming target and hold
      // position so the target arrives into a car, not an empty box.
      const d = this.distanceTo(target.position);
      if (d < 70) return this._pursue(dt, target);
      _aim.copy(target.position);
      return this.driver.driveTo(_aim, 4, dt, { holdStill: true });
    }
    return this.driver.followPath(dt, this._chaseSpeed());
  }

  _pit(dt, target) {
    if (!target) return this._patrol(dt);
    const swipe = this.pitState.kind === 'swipe';
    const res = swipe ? swipeUpdate(this.pitState, this.vehicle, target, dt, { room: this._roomBeside(target), again: this.game.heat.tier >= 4 ? 2 : 1 }) : pitUpdate(this.pitState, this.vehicle, target, dt);
    res.kind = swipe ? 'swipe' : 'pit';
    if (res.done) {
      this.pitState = {};
      this.game.dispatcher.onPitFinished(this, res);
      return this._pursue(dt, target);
    }
    this.driver.setPath([]);
    return this.driver.driveTo(res.aim, res.speed, dt, {
      allowHandbrake: res.allowHandbrake !== false,
      // The strike is the one piece of driving that is *meant* to end in a
      // collision, and the ordinary speed limiter will not allow it.
      //
      // It aims through the target's far rear corner -- a point three or four
      // metres away and forty degrees off the nose -- and the pure-pursuit
      // grip limit reads that as a four-metre-radius corner, so it clamped a
      // 29 m/s strike to about 9 and braked. Measured: the unit arriving at
      // the rear quarter on the money, then shedding half its speed and
      // dropping sixteen metres back, every single time. `commit` is only set
      // for the strike itself, which lasts under two seconds; the last-resort
      // clamp on anything solid straight ahead still applies, and the ray it
      // uses cannot see cars anyway.
      ignoreSurroundings: res.commit === true,
      // Beside a car on the same road: the bend is theirs, not the chord to a point two lengths off.
      ...(swipe ? { courseRadius: Math.abs(target.yawRate || 0) < 0.04 ? Infinity : Math.abs(target.speed / target.yawRate) } : {}),
    });
  }

  /** How much room there is beside a car, m, to its left (positive side) and right: walls and the like, out to 8 m. */
  _roomBeside(target) {
    const st = this.pitState;
    st.roomFor = (st.roomFor || 0) - 1;
    if (st.room && st.roomFor > 0) return st.room;
    st.roomFor = 10;
    const at = { x: target.position.x, y: target.position.y + 0.4, z: target.position.z }, look = (k) => {
      const h = raycast(this.game.world, at, { x: target.left.x * k, y: 0, z: target.left.z * k }, 8, RAY_WALL, target.body);
      return h ? h.toi : 8;
    };
    return (st.room = { left: look(1), right: look(-1) });
  }

  /**
   * Manning a roadblock.
   *
   * These are ordinary police cars, not scenery: they are parked across the
   * carriageway with the handbrake on, and they stay there. What they are
   * waiting for is a reason to stop waiting -- either you get past them, or
   * you give up and go back the way you came. Either way the block has done
   * its job and there is no sense in three cars sitting in a road you are no
   * longer on, so they come off the handbrake and join the chase.
   *
   * `orders.site` is the centre of the block and `orders.approach` is a unit
   * vector pointing back up the road you arrive along, so `s` below is how far
   * short of the block you still are. It starts positive, and goes negative
   * the moment you are through.
   */
  _hold(dt, target) {
    const out = this._parked();
    if (!target) return out;

    const o = this.orders;
    const site = o.site, ap = o.approach;
    if (!site || !ap) return out;

    const rx = target.position.x - site.x, rz = target.position.z - site.z;
    const s = rx * ap.x + rz * ap.z;
    const range = Math.hypot(rx, rz);

    // Through the block. Everyone here goes after them.
    if (s < -14) return this._release('past');

    // Turned back. Not simply "far away" -- a target that has not reached the
    // block yet is far away by definition, and a block that abandoned its post
    // on that basis would never be there when you arrived. This is about a
    // target who was closing and has stopped closing: they got near enough to
    // see it, and are now well beyond that again.
    if (range < (o.sawItFrom || 130)) o.committed = true;
    if (o.committed && s > 0 && range > 150) {
      o.turnedAway = (o.turnedAway || 0) + dt;
      if (o.turnedAway > 2.0) return this._release('turned back');
    } else {
      o.turnedAway = 0;
    }

    return out;
  }

  /** Stationary, brakes on. Used by anyone whose job is to be an obstacle. */
  _parked() {
    const out = this.driver.out;
    out.throttle = 0;
    out.brake = 1;
    out.steer = 0;
    out.handbrake = 1;
    out.clutchKick = false;
    return out;
  }

  /** Leave a roadblock and join the pursuit. */
  _release(why) {
    if (this.game.roadblocks) this.game.roadblocks.onUnitReleased(this, why);
    this.setRole(ROLE.PURSUE);
    return this._parked();
  }

  /**
   * The rolling block: sit on the road in front of the target, travelling the
   * same way but deliberately slower, and slide across to stay in their way.
   *
   * It is not a wall -- you can go round it, and it will try to move with you.
   * What it does is scrub speed off a runner who would otherwise be gone, and
   * hand the units behind a chance to close.
   */
  /**
   * The head-on van.
   *
   * Put on the road a long way in front of the car and pointed back down it,
   * an armoured van has one job: drive at the car, hard, and let three and a
   * half tonnes settle the argument. It does not brake for the target, it does
   * not steer round it, and it does not care what the contact does to the van.
   *
   * It is deliberately a blunt instrument and a rare one -- four stars and up,
   * one at a time, only on a road the driver has committed to (see
   * Dispatcher._trackCourse). Everything about it is meant to be visible
   * coming: headlights, the wrong way up the road, and a radio call.
   *
   * The run ends when the car is past it, or when they touch. Then it is an
   * ordinary pursuit unit again -- a very heavy one, facing the wrong way.
   */
  _rhino(dt, target) {
    if (!target) return this._patrol(dt);
    const v = this.vehicle;
    const d = this.distanceTo(target.position);
    const r = relativeTo(target, v);

    // Contact, or they are past: either way the run is over. `r.long` is how
    // far ahead of us they are along our own nose, so it goes negative the
    // moment they are behind the van.
    const touched = v.lastImpactAt && v.lastImpactAt !== this._rhinoHitAt && d < 9;
    this._rhinoHitAt = v.lastImpactAt;
    this._rhinoFor = (this._rhinoFor || 0) + dt;
    if (touched || r.long < -4 || this._rhinoFor > 22) {
      this._rhinoFor = 0;
      this.game.dispatcher.onRhinoEnded(this, !!touched);
      this.setRole(ROLE.PURSUE);
      return this._pursue(dt, target);
    }

    // Down the road, not across the country. Driving the straight line at a
    // car 250 m away means leaving the carriageway the moment the road bends:
    // measured, the van ran onto a paved forecourt, found a wall, and stopped
    // dead 136 m short of the meeting. So while the car is still a long way
    // off it follows the road toward them -- on their side of it, which is
    // what makes it a head-on rather than a car coming the other way.
    if (d > 70) {
      const g = this.game.graph;
      // Aimed at a junction well beyond the car, not at the car's own: a path
      // that ends where the meeting happens is a path the driver slows down to
      // arrive at, and the van was coasting into the contact at 20 km/h.
      const sp = Math.max(1, target.speed);
      const goal = g.nearestNode(
        target.position.x + (target.linvel.x / sp) * 160,
        target.position.z + (target.linvel.z / sp) * 160,
      );
      if (this.repathTimer <= 0 || !this.driver.hasPath || this.goalNode !== goal.id) {
        this._routeTo(goal.id, -2.4);
        this.repathTimer = 1.0;
      }
      if (this.driver.hasPath) return this.driver.followPath(dt, this._chaseSpeed(), { lane: false });
    }

    // Close enough to aim: straight at where they will be by the time we get
    // there. Both cars are closing, so the lead is over the combined speed.
    const closing = Math.max(14, v.speed + Math.abs(target.forwardSpeed));
    _aim.copy(target.position).addScaledVector(target.linvel, clamp(d / closing, 0, 0.9));
    this.driver.setPath([]);
    return this.driver.driveTo(_aim, this._chaseSpeed(), dt, { lane: false });
  }

  _block(dt, target) {
    if (!target) return this._patrol(dt);
    const v = this.vehicle;
    const g = this.game.graph;
    const r = relativeTo(target, v);

    // A line follows its first car's road. Each following the road nearest to
    // itself, a line came to a junction and split -- one car one way, its
    // partner the other, two hundred metres apart a few seconds later.
    const grp = this.orders && this.orders.group;
    const leadCar = grp && grp.members[0] && grp.members[0] !== this
      && grp.members[0].role === ROLE.BLOCK && !grp.members[0].vehicle.disabled
      ? grp.members[0].vehicle : null;
    const anchor = leadCar || v;
    const snap = g.nearestEdge(anchor.position.x, anchor.position.z);
    if (!snap) return this._pursue(dt, target);

    // Once they are past us the block has failed; fall back into the chase.
    // The sideways test only applies once they are actually on us: a blocker
    // two hundred metres up a curving road is legitimately well off to one
    // side in the target's frame, and giving up on that would end every block
    // on the frame it began.
    //
    // How far sideways counts as "gone round us" depends on the road. A fixed
    // fourteen metres is narrower than a dual carriageway, so on the widest
    // roads the block was giving up on a target that had merely moved into the
    // far lane -- exactly where it should have been following them across.
    const engaged = r.long < 45;
    const group = this.orders && this.orders.group;
    // In a rolling roadblock the cars are spread across the road on purpose, so
    // the target being well to one side of *this* car is not it getting round;
    // only leaving the road altogether is. And one of them being passed is all
    // of them being passed.
    const sidestep = Math.max(14, snap.edge.width * 0.75);
    // Gone round us, for a line: judged by the road, not by a straight-line
    // sideways distance. On a bend a car following straight up the road behind
    // the line reads 15-20 m "off to one side" in a straight frame, and the
    // line gave up at the very moment it was reached. So: the target is on a
    // different road from ours (one not even touching it), or off the road.
    //
    // And only once they are actually at the line. Judged from 45 m back, the
    // first version broke up nearly every line it made: Wexbury's roads are
    // short between junctions, so a car 45 m behind is often two edges back
    // and read as "on a different road". "They instantly break up because it's
    // in the wrong place." Now it asks, within 20 m, whether the target is
    // still on the line's road -- within half its width and a few metres of
    // the line's own stretch of it.
    let gone = false;
    if (group && r.long < 20) {
      const e = snap.edge;
      let near = Infinity;
      for (const sg of e.segs) {
        const c = closestOnSegment(target.position.x, target.position.z, sg.a.x, sg.a.z, sg.b.x, sg.b.z);
        if (c.dist < near) near = c.dist;
      }
      gone = near > e.width * 0.5 + 5;
    }
    if (r.long < -7 || (!group && engaged && Math.abs(r.lat) > sidestep) || gone
      || (group && group.ended)) {
      if (group) group.ended = true;
      // Change role, not just behaviour. Returning pursuit controls while
      // still holding the BLOCK role means we come straight back in here next
      // frame and report the block ended all over again, which holds the
      // dispatcher's cooldown open and stops any further block being called.
      this.game.dispatcher.onBlockEnded(this);
      this.setRole(ROLE.PURSUE);
      return this._pursue(dt, target);
    }

    // Road direction, oriented the way we -- or the line's first car -- are
    // travelling.
    const dir = g.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    if (dir.x * anchor.forward.x + dir.z * anchor.forward.z < 0) { dir.x = -dir.x; dir.z = -dir.z; }

    // Where the target sits across the carriageway, measured from our own
    // point on the centreline. Matching it is what keeps us in front of them
    // rather than politely alongside.
    const rx = target.position.x - snap.x, rz = target.position.z - snap.z;
    // Two metres of margin left the blocker's flank within touching distance
    // of the kerb -- and its contacts are lateral, not frontal: it slides
    // toward the edge to match the target while every forward check reports
    // twenty-odd metres of clear road. Sitting a car's width in from the edge
    // costs almost nothing in coverage and is most of the difference.
    const margin = Math.min(3.4, snap.edge.width * 0.28);
    // A rolling roadblock's cars each keep their own place across the road --
    // that is what closes it -- rather than all crowding over to wherever the
    // target is, which would leave the far lane open.
    const lat = group && this.orders.slot !== undefined
      ? this.orders.slot * snap.edge.width
      : clamp(rx * dir.z - rz * dir.x,
        -(snap.edge.width * 0.5 - margin), snap.edge.width * 0.5 - margin);

    // Follow the carriageway forward rather than extrapolating a straight line
    // down the current tangent. Straight-line lead is fine on a straight and
    // wrong on every bend -- it puts the aim point outside the curve, and on a
    // road that turns even moderately that is inside a building. Every scenery
    // impact left in the pursuit was a blocker doing exactly this, at 58 to
    // 64 km/h with something solid at just about its own lead distance.
    const lead = 16 + v.speed * 0.35;
    // nearestEdge gives a point and a distance along, but no tangent -- take
    // that from pointAt so we know which way along the polyline we are going.
    const here = g.pointAt(snap.edge, snap.along);
    const alongSign = (dir.x * here.tx + dir.z * here.tz) >= 0 ? 1 : -1;
    const at = clamp(snap.along + alongSign * lead, 0, snap.edge.length);
    const p = g.pointAt(snap.edge, at);
    const tx = p.tx * alongSign, tz = p.tz * alongSign;
    _aim.set(p.x + tz * lat, 0, p.z - tx * lat);

    // Slower than them, so they run up on us -- but the margin depends on the
    // gap. From a long way ahead we give away a lot of speed so the gap closes
    // in seconds rather than half a minute; once they are on us we ease back to
    // just under their pace, which holds the block instead of simply being
    // rammed off the road.
    let factor = lerp(0.88, 0.66, clamp01((r.long - 20) / 90));
    if (group) {
      // Let them catch up sooner. At two thirds of their speed a line put down
      // 140 m ahead took fifteen seconds to be reached -- most of a straight --
      // so a line still well ahead gives away half their speed instead.
      factor = lerp(0.88, 0.5, clamp01((r.long - 20) / 60));
      // The squeeze. Once the target is right up behind the line, the line
      // slows together, a little more each second, and takes the target's
      // speed down with it -- the rolling roadblock's whole point. Counted by
      // the first car only, or a line of three squeezes three times as fast.
      if (group.members[0] === this && r.long > 0 && r.long < SQUEEZE_RANGE) {
        group.squeeze += dt;
      }
      if (group.squeeze > 0) {
        factor = Math.min(factor, lerp(0.88, SQUEEZE_FLOOR, clamp01(group.squeeze / SQUEEZE_TIME)));
      }
    }
    let speed = clamp(Math.abs(target.forwardSpeed) * factor, 7, this._chaseSpeed());
    if (group) {
      // Abreast: whoever is ahead of the others' average eases off, whoever
      // is behind closes up, so the line stays a line and not a staircase.
      let sum = 0, n = 0;
      for (const m of group.members) {
        if (m.role !== ROLE.BLOCK || m.vehicle.disabled) continue;
        sum += relativeTo(target, m.vehicle).long;
        n++;
      }
      if (n > 1) speed = Math.max(4, speed - (r.long - sum / n) * 0.6);
    }

    // A blocker is the one unit that deliberately moves sideways across the
    // carriageway at speed, and that is what puts its flank into things. It
    // gets the stricter rule the rest do not: be slow enough to *turn* within
    // whatever is in the way, not merely to stop before it. Applied to every
    // unit this made the city worse -- there is a building thirty metres ahead
    // at every junction and they all became timid -- but the blocker was, and
    // remained, the single largest source of scenery contact on both maps.
    const near = this.driver.wallNear;
    if (near < 45) {
      speed = Math.min(speed, Math.sqrt(1.25 * 9.81 * Math.max(8, near)));
    }

    this.driver.setPath([]);
    return this.driver.driveTo(_aim, speed, dt, { allowHandbrake: false });
  }

  _box(dt, target) {
    if (!target || !this.orders.slot) return this._pursue(dt, target);
    const t = this.orders.tightness || 0;
    const slot = this.orders.slot;
    boxAim(target, slot, t, _aim);
    // While the car is still a long way from its slot, aiming at the slot
    // itself is a point a few metres to one side of a car it is thirty metres
    // behind -- a hard turn away from the only direction that closes the gap.
    // Approach the target, take up the slot at the end.
    const r = relativeTo(target, this.vehicle);
    const gap = Math.hypot(r.lat - slot.x, r.long - slot.z);

    // A long way from the slot, this is not a manoeuvre yet -- it is a chase,
    // and the chase already knows how to get to a car: it checks whether the
    // line is actually open and takes to the roads when it is not. Driving
    // straight at a slot forty metres away is how boxing units ended up
    // crossing gardens to reach a point beside a car they could not see.
    // Not a car going past to put a stinger down ahead (Dispatcher._stingerRun): once past, its slot is up the road and you are
    // behind it, and the chase turned it round to come back at you.
    if (gap > 18 && slot.name !== 'stinger') return this._pursue(dt, target);

    if (gap > 9 && slot.name !== 'stinger') {
      // Closer in, aim between the target and the slot: pure pursuit onto a
      // point a couple of metres off the side of a car twenty metres away is a
      // hard turn away from the direction that closes the gap.
      const blend = clamp01((gap - 9) / 9);
      _aim.lerp(target.position, blend * 0.6);
    }
    const speed = boxSpeed(target, slot, t, this.vehicle);
    this.driver.setPath([]);
    return this.driver.driveTo(_aim, speed, dt, { allowHandbrake: false });
  }

  /**
   * Rubber-banding.
   *
   * A unit closing from a distance gets grip, stability and more speed, scaled
   * by how far behind it is. All of it is gone by 30 m: the part of the chase
   * you can actually see is fought on the same physics you are. The taper
   * between 30 and 50 m exists so a unit does not have the floor pulled out
   * from under it mid-corner and spin on the spot.
   *
   * The band was doubled and shortened after six attempts to fix the pursuit
   * properly all failed (see the README). It is a cheat and it is declared as
   * one: what actually holds a unit back is cornering, and no amount of engine
   * helps with that, so this buys back the straights and nothing else. It used
   * to reach full stretch at 250 m, which is further than any unit still in a
   * chase ever is -- at the hundred-odd metres they actually sit at, it was
   * handing out a third more power when the number on the tin said three
   * quarters. Full stretch at 160 m now, and worth twice what it was there.
   *
   * Measured over four routes against a 120 km/h target, old band against new,
   * run one after the other: 130 m behind becomes 116. That is the whole of
   * it. Average speed does not move -- 59 km/h either way -- and nor does the
   * share of the run spent within 60 m. Contacts go up, 24 to 31, because a
   * car with more power arrives at the same corner faster.
   *
   * So: fourteen metres, for a quarter more crashes. It is worth having
   * because the complaint is that they are too far away and this is the only
   * thing that moved that number at all, but it is a small thing honestly
   * measured, and an earlier reading that showed it buying five km/h as well
   * did not survive running the two settings back to back.
   */
  _updateAssist(target, dt = 1 / 60) {
    const a = this.vehicle.assist;
    if (this.driver.motorway && !window.__noMotorway) this.driver.motorway.update();
    // Never spins, chasing or not, near or far. See Vehicle._guardSpin.
    a.noSpin = window.__noSpin === undefined ? NO_SPIN : window.__noSpin;
    // Nor rolls over. See Vehicle._guardFlip.
    a.noFlip = window.__noFlip !== false;
    // Five stars' driving (below) back to ordinary unless it is earned again this frame.
    if (this._belief0 === undefined) this._belief0 = this.driver.bandBelief;
    this.driver.bandBelief = this._belief0;
    this.driver.bold = 1;
    const chasing = target && this.chaseTier > 0 && this.role !== ROLE.PATROL;
    if (!chasing) {
      a.boost = 1; a.grip = 1; a.stability = 0; a.steer = 1; a.rotate = 0;
      a.drift = 0; a.shielded = false;
      return;
    }

    const d = this.distanceTo(target.position);
    const engaged = clamp01((d - 30) / BAND_FADE);
    const far = clamp01((d - 30) / (BAND_REACH * (this.bandReach || 1)));

    // Power may change as fast as it likes -- nothing spins a car because its
    // engine got weaker.
    a.boost = 1 + (0.25 + 1.25 * this.aggression) * (this.bandScale || 1) * far * engaged;

    // Told to come alongside: it has what it takes to. Level with you at your own top speed, nothing it had would do it: "they can keep
    // up with you, but then they don't actually come really close to you ever. They don't really come alongside".
    if (this.role === ROLE.PIT && this.afterPerson) a.boost = Math.max(a.boost, 1.25 + 0.35 * this.aggression);
    // Coming past to put a stinger down in front (Dispatcher._stingerRun): the same, or it sat at your back corner and never got by.
    if (this.stingerRun) a.boost = Math.max(a.boost, 1.45);
    // And none of the help at one and two stars.
    if (this.tame) a.boost = 1;

    // Grip and stability may not.
    //
    // Both of these used to be read straight off the distance, and the distance
    // changes fast: a unit closing from 50 m to 30 m lost all of its extra grip
    // and all of its stability assist inside a second, and if it was in a corner
    // at the time the floor went out from under it. The band's own note above
    // worried about exactly this and sized the old fade to avoid it; stretching
    // grip with distance made the drop twice as big and brought the problem
    // back. "They slide out more now and lose control." Measured on the roads at
    // 150 km/h: units lost the back end 7 times against 2, and the worst damage
    // went from 0.51 to a written-off 1.00.
    //
    // So they ease. A second or so of lag costs nothing -- a unit that has just
    // closed to 25 m keeping a little extra grip for a moment is not something
    // anyone can see -- and it means the help is never whipped away mid-corner.
    const wantGrip = this.tame ? 1 : 1 + 0.35 * Math.max(engaged, this.role === ROLE.PIT && this.afterPerson ? 0.7 : 0)
      + BAND_GRIP * this.aggression * (this.bandGrip === undefined ? 1 : this.bandGrip)
        * far * engaged;
    // And the stability assist stretches with the band too, because the thing
    // being asked of a unit a long way back is to corner harder than it would
    // otherwise dare, and the assist is what keeps that from ending sideways.
    const wantStability = engaged
      * (1 + BAND_STABILITY * (this.bandStab === undefined ? 1 : this.bandStab)
        * this.aggression * far);

    // More steering lock than the grip limit allows, for a car a long way back.
    // "Give them a better turning circle at high speed."
    a.steer = 1 + BAND_STEER * (this.bandSteer === undefined ? 1 : this.bandSteer)
      * this.aggression * far * engaged;
    // Helped round a corner it is running wide of -- see the rotation assist in
    // Vehicle. Eased like the grip, because a yaw torque that arrives in one frame
    // is a flick, not a drift.
    //
    // Two reasons to want it, and the assist takes the larger. The band's is
    // distance: a unit a long way back is allowed more of everything. The other
    // is the corner itself, which does not care how far back the unit is -- and
    // the band's version is zero inside 30 m, which is where the tight corners
    // are and where you are watching. ROTATE_CORNER is how much of the assist a
    // corner alone can call up. See Driver.aimError.
    const need = clamp01((Math.abs(this.driver.aimError || 0) - 0.25) / 0.5);
    const reason = Math.max(far * engaged,
      (this.rotateCorner === undefined ? ROTATE_CORNER : this.rotateCorner) * need);
    const wantRotate = BAND_ROTATE * (this.bandRotate === undefined ? 1 : this.bandRotate)
      * this.aggression * reason;
    a.rotate = damp(a.rotate, wantRotate, BAND_EASE, dt);
    // The drift the driver has asked for -- see Driver._wantDrift. Deliberately
    // not scaled by the band: being sideways is a driving style, not a catch-up
    // cheat, and the whole point of the request was to watch them do it, which
    // means doing it close up where the band has faded to nothing.
    const wantDrift = (this.driver.driftWish || 0) * BAND_DRIFT
      * (this.bandDrift === undefined ? 1 : this.bandDrift) * this.aggression;
    a.drift = damp(a.drift, wantDrift, DRIFT_EASE, dt);
    // Five stars and the lockdown: past caring how it looks. "On wanted level 6 and 5, like it doesn't matter if they act a little bit
    // odd and just a bit insane ... they have 100% grip ... It's like infinite grip and infinite speed ... You can give them much
    // better acceleration if you want as well." More engine and less drag at any distance outside the close fight, more grip and
    // stability everywhere. tests/edgechase.js; `window.__five = { boost, grip }` to sweep, `{ off: true }` for without.
    const five = typeof window !== 'undefined' && window.__five || {};
    let gripTo = wantGrip, stabTo = wantStability;
    if (this.chaseTier >= 5 && !this.tame && !five.off) {
      const fb = five.boost === undefined ? FIVE_BOOST : five.boost, fg = five.grip === undefined ? FIVE_GRIP : five.grip;
      a.boost = Math.max(a.boost, 1 + (fb - 1) * engaged);
      gripTo = Math.max(wantGrip, 1 + (fg - 1) * Math.max(engaged, 0.5));
      stabTo = Math.max(wantStability, FIVE_STABILITY * Math.max(engaged, 0.5));
      // And they drive on it: every speed limit the driver sets itself (stopping short of a wall or a hedge, a corner) is worked
      // out from the grip it believes in, and with a share of it believed they still drove the lanes at 75 km/h behind you at 160.
      this.driver.bandBelief = five.belief === undefined ? FIVE_BELIEF : five.belief;
      // And brakes later for what is ahead, while far enough back to be shielded (engaged; see the end of this).
      this.driver.bold = 1 + ((five.bold === undefined ? FIVE_BOLD : five.bold) - 1) * engaged;
    }
    a.grip = damp(a.grip, gripTo, BAND_EASE, dt);
    a.stability = damp(a.stability, stabTo, BAND_EASE, dt);
    // Still on the way: a crash costs this unit time, not its whole chase. Only
    // while it is still on the way, though -- inside 30 m a police car takes its
    // knocks like anything else, or the close fight is against something that
    // cannot be hurt. Removing the early return that used to carry this made
    // every chasing unit indestructible and the road rig reported a suspiciously
    // perfect 0.00 worst damage.
    // And on the motorway, all but alongside: "even if they hit the edge on the motorway ... it should be okay for them".
    a.shielded = engaged > 0 || !!(this.driver.motorway && this.driver.motorway.on && d > 10);
  }

  /** Top speed this unit is willing to run at, given its car and its nerve. */
  _chaseSpeed() {
    return this.vehicle.spec.topSpeedHint
      * clamp(lerp(0.86, 1.06, this.skill.aggression - 0.6), 0.8, 1.06)
      * this.pace
      * this.vehicle.assist.boost;
  }

  /**
   * How hard this unit is allowed to press, as a fraction of what its car can
   * do. A single patrol car answering a first-star call should be shakeable by
   * simply driving quickly; at five stars they are flat out and the number is
   * 1, so the top of the range is exactly what it always was.
   */
  get pace() {
    // Floor raised from 0.74: even at one star the police were too easy to
    // leave behind by simply driving quickly. And then too hard: "make the wanted level 1 police a bit slower
    // because they're kind of insane. And like wanted level 2, make it more progressive." 0.96 at one star
    // and the same at two. Now a ramp over the wanted level itself, not its whole stars, so two stars climbs
    // through the level rather than stepping: TIER_PACE at each whole star, in between in between.
    if (typeof window !== 'undefined' && window.__oldPace) return lerp(0.96, 1.0, this.aggression);
    const h = this.suspectTier === undefined ? this.game.heat.value : this.suspectTier;
    return paceAt(h, this.afterPerson);
  }
}

/** Local plans made, how many had a reverse leg, and how many ended on a road. */
Officer.localStats = { plans: 0, withReverse: 0, toRoad: 0 };
