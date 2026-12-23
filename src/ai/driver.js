// The low-level driving controller.
//
// Officers do not get magic grip or scripted movement -- they get this, which
// produces the same four control inputs a player has: throttle, brake, steer,
// handbrake. Everything downstream (pursuit, intercepts, PIT manoeuvres) is
// expressed as "drive to this point at this speed" and handed to a Driver.
//
// Three things make it feel like a person rather than a waypoint follower:
//   * a pure-pursuit geometry that aims at a lookahead point scaled by speed,
//   * an explicit counter-steer term, so a driver who has stepped the back out
//     catches it -- or, if their skill is low, does not,
//   * a speed planner that brakes for corners it can see coming, using the
//     same friction limit the tyre model actually enforces.

import * as THREE from 'three';
import { clamp, clamp01, lerp, sign, angleDelta, curveRadius, dist2, smoothstep } from '../util/math.js';
import { cornerSpeedLimit, TYRE_GRASS } from '../physics/tyre.js';
import { raycast, sweepBox, groups, GROUP, RAY_GROUNDS, RAY_SOLID } from '../physics/world.js';

const _mwPoint = { x: 0, z: 0 };
const _mwAim = (x, z) => { _mwPoint.x = x; _mwPoint.z = z; return _mwPoint; };
const _p = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _probe = new THREE.Vector3();
const _plan = new THREE.Vector3();
const _run = new THREE.Vector3();
// Walking a path with swept boxes -- see _pathClear.
const _arcAt = new THREE.Vector3();
const _arcDir = new THREE.Vector3();

/**
 * How far ahead the travel-direction checks look, and how finely the surface
 * is sampled. 110 m is a little over the braking distance from motorway speed,
 * so a road that carries on past it imposes no limit at all.
 */
const RUNOUT_PROBE = 110;
const RUNOUT_STEP = 2.5;

/**
 * Nominal radius a unit assumes it may need to turn through once it is off the
 * carriageway. Sets the pace it aims to be down to by the time it gets there.
 */
const OFF_ROAD_ARC = 45;
/**
 * Past this much of a heading change the aim point is behind the car and the
 * pure-pursuit arc stops meaning anything: see the end of safeSpeed.
 */
/**
 * Drift: the slowest speed worth being sideways at, the aim angle that counts as
 * a turn-in rather than a lane change, and the slip angle a committed corner
 * asks for -- about 14 degrees, which looks like a drift and is still inside
 * what the counter-steer floor in Vehicle can catch. See _wantDrift.
 */
/**
 * The handbrake turn. Locking the rears really does rotate the car -- unlike the
 * yaw torque the drift assist tried -- so this is the one rotation trick in here
 * that is not staged at all. These are the window it is allowed in.
 *
 * "They need to be good at tight turn drifting." Widening the window is the
 * obvious way to ask for that, and it was swept on the grid map, eight routes at
 * 90 kph, where right-angle junctions are the whole problem:
 *
 * | alpha / speed / dist | mean | with it | behind | hits | lost it |
 * |---|---|---|---|---|---|
 * | 1.15 / 19 / 26 | 70 kph | 35% | 117 m | 29 | 0x |
 * | 0.80 / 26 / 34 | 69 kph | 38% | 118 m | 26 | 4x |
 * | 0.55 / 34 / 45 | 71 kph | 34% |  91 m | 33 | 7x |
 *
 * Nothing worth having. The flick rotates the car and loses the speed that was
 * carrying it -- at 26 m/s a locked rear axle is a spin recovery, not a corner --
 * so the window stays where it was.
 */
const FLICK_ALPHA = 1.15;        // radians, about 66 degrees off the nose
const FLICK_SPEED = 19;          // m/s, 68 km/h
const FLICK_DIST = 26;           // m to the corner

const DRIFT_SPEED = 14;
const DRIFT_ALPHA = 0.30;
const DRIFT_SLIP = 0.25;

const TURN_BACK = 1.75;          // radians, about 100 degrees
const TURN_BACK_EASE = 0.75;
/**
 * A road climbing this hard is one up a mountain, with a drop beside it (RoadGraph `maxGrade`, the map's own limit for it). On one: no
 * cutting across the verge; a turn round at this, m/s, and only on ground that is there; and the ground itself no wall -- the uphill side
 * of the Carn Road's hairpins read as one, braked for and steered away from, which is towards the drop.
 */
const STEEP_ROAD = 0.1, STEEP_TURN = 4;
/** And bends under STEEP_BEND m of radius taken on this share of its grip: a patrol ran wide of the hairpins at 45 km/h on all of it. */
const STEEP_BEND = 40, STEEP_SHARE = 0.62;
/** How far ahead along one its bends are looked for, m, and the share of its grip any unit takes them on (Driver._bendAhead). */
const BEND_LOOK = 75, BEND_GRIP = 0.8;
/** The mountain line (Driver._raceMountain): a point every this, m; its passes; and how near the road's edge it may put the middle of a car, m. */
const LINE_STEP = 4, LINE_PASSES = 60, LINE_MARGIN = 1.4;
const RAY_BUILT = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP), RAY_WALLS = groups(0xFFFF, GROUP.BUILDING);
/**
 * How much of the rubber band's extra grip the driver counts on when it picks a
 * speed, once it is going quickly. The tyres get all of it; the difference is
 * margin. See _mu().
 */
const BAND_BELIEF = 0.6;

/**
 * How wide a unit thinks it is when looking for a way through, as a fraction of
 * its real width. Below one it will go for gaps it cannot quite clear and take
 * the scrape. See Driver.squeezeWidth.
 */
const SQUEEZE = 0.8;

/** The most of its available lock a unit will ask for once it is moving. */
const STEER_RESERVE = 0.82;

/**
 * How much of the tyre's grip a driver plans against, before its own skill figure
 * and the rubber band are applied.
 *
 * "Do they have like 100% grip? Maybe just give them 100% grip." They effectively
 * have more than that already: a pursuit driver's skill.grip is 1.08, so 1.08 times
 * this is 0.94 of the tyre close up, and the band's extra grip takes the figure a
 * third past 1 at full stretch. cornerSpeedLimit is sqrt(mu g r) with no margin of
 * its own, so this constant is the only margin there is.
 *
 * Raising it makes them slower and crashier, which is worth knowing. Four routes
 * behind a 150 km/h ghost:
 *
 *   | planned against | mean | behind | hits | wrecked | worst | tyre used |
 *   |-----------------|------|--------|------|---------|-------|-----------|
 *   | 0.87            |  68  | 134 m  |  20  |    0    | 0.44  |    62%    |
 *   | 0.95            |  64  | 188 m  |  22  |    1    | 1.00  |    66%    |
 *   | 1.03            |  58  | 258 m  |  15  |    0    | 0.83  |    63%    |
 *
 * The tyre usage barely moves, because they were never grip-limited: what they use
 * in a corner is 62% of what is available and the clamp in force is the
 * pure-pursuit arc, 36-48% of the time. All a bigger number buys is corners entered
 * too fast to hold, and the time lost gathering the car up is more than the time
 * saved. See Driver._mu().
 */
const MU_TRUST = 0.87;

/** Wide enough that the lane terms behave as they always did. */
const WIDE = 20;
/** A turn tighter than this radius, m, is a junction rather than a bend. See planSpeed. */
const TIGHT_TURN = 25;

/**
 * How far the pure-pursuit chord may be relaxed toward the corner the target is
 * genuinely on. See the arc clause in safeSpeed.
 */
const COURSE_LIFT = 3;

/**
 * The braking clamp's margins: metres kept in hand short of whatever is ahead, and
 * the share of the tyre it assumes for the stop. Both are pure margin -- see the
 * wall clause in drive().
 */
/**
 * The abeam sweeps that keep a unit from dodging another car into the scenery:
 * how far out to look, and the clearance a full dodge wants. See _dodgeRoom.
 */
/**
 * The racing line -- see _raceLine. `TIGHT` turns a curvature into a 0-1 demand
 * (1/35 m is a corner worth a line), `APEX` and `ENTRY` are how much of the
 * available room each half of it may use, and `EASE` is how fast the car moves
 * between them.
 */
const RACE_LINE = true;
const RACE_TIGHT = 35;
const RACE_APEX = 1;
/**
 * The entry half, swept on tests/keepup.js over eight Wexbury routes at 90 kph
 * with the apex at full:
 *
 * | | mean | with it | behind | hits | hard | lost it |
 * |---|---|---|---|---|---|---|
 * | no line  | 55 kph | 60% | 97 m | 51 | 2 | 11x |
 * | entry 0   | 54 kph | 67% | 69 m | 47 | 2 |  9x |
 * | entry 0.4 | 56 kph | 66% | 65 m | 43 | 1 |  8x |
 * | entry 0.8 | 53 kph | 65% | 73 m | 35 | 3 |  8x |
 *
 * All three beat no line at all. 0.8 takes the most contacts off but gives
 * ground back and starts hitting things hard; 0.4 is the closest, with nothing
 * written off.
 */
const RACE_ENTRY = 0.4;
/** Metres past the edge of the carriageway the line may use. See _raceLine. */
const RACE_PAVE = 0;
const RACE_EASE = 2.2;
/** Tighter than this and it is a junction, not a bend. See _raceLine. */
const RACE_MIN_R = 15;
/**
 * The widest corner the arc limit will believe from a route's own radius --
 * see the route clause in safeSpeed. Past this the route is as good as straight
 * and the other limits have it.
 */
const ROUTE_ARC_MAX = 60;
/** Metres off the route past which the chord's limit stands. */
const ROUTE_ARC_ON = 3;
/**
 * Spacing of the three points the route's radius is measured over, metres.
 *
 * The route's own spacing (resample, 14 m), not half of it. At 7 m the three
 * points straddled the vertices of the drawn polyline and read its corners
 * rather than its curve: 10-16 m in the middle of a junction fillet whose real
 * radius was 22-26, so the arc limit held every unit to the 13 m floor --
 * 37 km/h -- whatever size of fillet it was given. "They don't cut corners
 * when they're like more than 30 meters away from the subject": close in, a
 * unit drives at the car and the route is not involved. 20 m read the fillet
 * as wider than it is and put cars on the grass (37 frames on turnin.js).
 * `window.__arcSpan` sets it for rigs.
 */
const ROUTE_ARC_SPAN = 14;

/**
 * How far along its own route a unit may get in one frame, beyond what the car
 * actually drove: `PATH_STEP` metres of slack on the nearest-waypoint search,
 * and `PATH_SKIP` metres on the loop that drops waypoints behind the car. Both
 * were unbounded, counted in waypoints rather than metres. See _trackPath.
 *
 * Measured on tests/force.js, whole force, six 40-second chases on the town map,
 * with a wrapper round _trackPath counting frames that moved a unit further
 * along its route than its own speed allows:
 *
 * | | unbounded | bounded |
 * |---|---|---|
 * | worst single-frame jump | 188 m | **17.9 m** |
 * | contacts | 50 | **19** |
 * | of those, hard | 8 | **0** |
 * | of those, trees | 6 | **0** |
 * | nearest unit, mean | 143 m | **121 m** |
 * | longest hold on the car | 17.5 s | **21.8 s** |
 * | someone in front of you | 45% | **61%** |
 *
 * Not the lane-keeping. The player's guess was the slack lane term -- "a thing I
 * asked you to add about them not needing to freak out if they go slightly off
 * the road" -- and that is still there, still slack, and was not the problem. A
 * unit was not drifting off its line and failing to correct; its *idea of where
 * it was on its route* was jumping the best part of two hundred metres, after
 * which the aim point sat past the corner and the car drove at whatever stood
 * between the two halves of its own plan.
 */
const PATH_STEP = 4;
const PATH_SKIP = 18;

const DODGE_LOOK = 12;
/**
 * How far outside its own half-width something seen on the angled sweeps may
 * be before the scenery bias stops treating it as urgent -- see
 * _avoidScenery -- and the sine of those sweeps' angle.
 */
const WALL_CORRIDOR = 4;
const SIN_SIDE = Math.sin(0.42);
const DODGE_ROOM = 3;

const WALL_KEEP = 6;
const WALL_GRIP = 0.75;
/**
 * How much of the stopping demand a turn in progress is credited with. Zero: the
 * fifth attack on this clamp and the most clearly wrong, swept on the grid map
 * over eight routes at 90 kph --
 *
 * | credit | mean | with it | behind | hits |
 * |---|---|---|---|---|
 * | 0   | 70 kph | 37% | 106 m | 32 |
 * | 0.6 | 65 kph | 30% | 134 m | 37 |
 * | 1.2 | 61 kph | 25% | 154 m | 33 |
 *
 * -- monotone worse, and the clamp barely stopped binding for it: 26% of the run
 * to 24%, with the cornering limit picking up what it let go. The argument was
 * sound and the answer is the same as every other time: let a unit carry more
 * speed into a corner and it arrives needing to brake harder than it saved.
 */
const WALL_TURN = 0;

/**
 * Off the road, a trunk anywhere in a strip TREE_STRIP wider than the car either
 * side of its line of travel is one it must be able to stop for. See the tree
 * sweep in _avoidScenery and the tree clamp in drive().
 */
const TREE_STRIP = 1.5;

/**
 * The speed a stopped car may still roll at to turn away from something close,
 * and how much clear road it needs down its line of travel to do it. See the
 * creep at the end of the speed clamps in drive().
 */
const CREEP_SPEED = 2.5;          // m/s, 9 km/h
/** On open country (_openGround): metres kept in hand, share of the tyre the wall and tree clamps assume, and more braking believed in by the look-ahead. */
const OPEN_KEEP = 3;
const OPEN_GRIP = 1.0;
const OPEN_BRAKE = 1.15;
/** How much of spec.brakes.maxDecel a stop is planned on. */
const STOP_PLAN = 0.78;
/** Off a landing somebody can see: the most brake it uses, and how many seconds off something solid has to be to let it. */
const LAND_BRAKE = 0.2;
const LAND_WALL = 1;
/** The parked tractor: how far off a car allows for it, m; the clearance a line past it must have beyond the car's own width, and the corner it steers for. See _roundParked. */
const PARKED_LOOK = 90;
const PARKED_TRIGGER = 1.0;
const PARKED_ROOM = 2.2;
const CREEP_KEEP = 1.5;

/**
 * The turn-round: start when the goal is this far off the nose (about 110
 * degrees) and the forward swing is blocked; done within TR_ALIGNED, or within
 * TR_DONE (about 50) once the rest of the swing forward is clear;
 * each leg stops TR_GAP short of something or after TR_LEG metres; given up
 * after TR_LEGS legs or TR_TIME seconds. See Driver._turnRound.
 */
const TR_START = 1.9;
const TR_DONE = 0.9;
const TR_ALIGNED = 0.35;          // within 20 degrees it is done whatever is ahead
const TR_GAP = 1.2;
const TR_LEG = 7;
const TR_LEGS = 7;
const TR_TIME = 16;
const TR_SPEED = 2.0;             // m/s each way

/** Top speed backing up a local plan's reverse leg, m/s. */
const LP_REVERSE = 3.0;
const TREE_LOOK = 70;
const TREE_KEEP = 4;
const PROPS_ONLY = groups(0xFFFF, GROUP.PROP);

/**
 * The trajectory planner: how often it re-plans, how many steps it drives each
 * candidate for, and the fan of steering fractions it tries. Eleven candidates
 * at six steps is 66 sweeps per plan, four times a second per unit.
 */
const PLAN_EVERY = 0.22;
const PLAN_STEPS = 6;
const PLAN_FAN = [-1, -0.72, -0.48, -0.28, -0.12, 0, 0.12, 0.28, 0.48, 0.72, 1];
const PLAN_GRASS_COST = 2.5;
const PLAN_PAVED_COST = 4.5;
const PLAN_SWING_COST = 9;
const PLAN_BLOCKED_COST = 22;
const PLAN_MIN_CAP = 7;
// Lookahead along the plan -- see the note where it is used.
const PLAN_LOOK = 0.5;
const PLAN_LOOK_MAX = 34;

/**
 * Bumper-to-bumper gap a patrol car stops at behind a car stopped in its way
 * (see holdBehind). Close enough that it is plainly waiting on you.
 */
const HOLD_GAP = 2.0;

/**
 * Headings tried when looking for a way through, as offsets from the straight
 * line to the goal. Straight on first so a clear line always wins ties.
 */
const GAP_FAN = [
  0, -0.20, 0.20, -0.42, 0.42, -0.66, 0.66, -0.92, 0.92, -1.22, 1.22, -1.5, 1.5,
];

/** Skill presets. A rookie overdrives corners and cannot catch a slide. */
export const SKILL = {
  rookie:   { grip: 0.86, counter: 0.50, react: 0.24, aggression: 0.82, throttleControl: 0.55, look: 0.9 },
  regular:  { grip: 0.96, counter: 0.75, react: 0.16, aggression: 0.95, throttleControl: 0.80, look: 1.0 },
  advanced: { grip: 1.03, counter: 0.95, react: 0.10, aggression: 1.06, throttleControl: 0.92, look: 1.1 },
  pursuit:  { grip: 1.08, counter: 1.05, react: 0.07, aggression: 1.15, throttleControl: 0.97, look: 1.15 },
};

/**
 * How long a car will try to drive forward out of a stall before giving up and
 * reversing anyway. See the unstick in planSpeed.
 */
const SHOVE_PATIENCE = 3.0;

/** Scratch: the vector from the car to the point it is steering at. */
const _toAim = new THREE.Vector3();
/** Scratch: that vector swung off to either side, looking for a way through. */
const _fan = new THREE.Vector3();

export class Driver {
  constructor(vehicle, skill = SKILL.regular) {
    this.v = vehicle;
    this.skill = skill;
    this.path = [];
    this.pathIndex = 0;
    this.out = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutchKick: false };

    this.stuckTimer = 0;
    /**
     * How long has been spent driving at a clear road rather than reversing
     * out of a blocked one. See the unstick in planSpeed.
     */
    this.shoveTimer = 0;
    this.reverseTimer = 0;
    this.reactTimer = 0;
    this._clear = 70;
    this._clearTravel = RUNOUT_PROBE;
    this._runout = RUNOUT_PROBE;
    this._clearTimer = 0;
    this.crossTrack = 0;
    this._laneKeep = false;
    // Width of whatever is being driven down -- see followPath.
    this._room = WIDE;
    /** Where on the road the racing line wants to be -- see _raceLine. */
    this.lineOffset = 0;
    /**
     * Slack on how far along the route one frame may move the index, in metres
     * on top of what the car actually travelled. 0 puts the old unbounded
     * nearest-waypoint search back, for the sweep.
     */
    this.pathStep = PATH_STEP;
    /**
     * Route length one frame may skip while dropping waypoints that are behind
     * the car, in metres. 0 puts the old unbounded version back.
     */
    this.pathSkip = PATH_SKIP;
    this.pathAdvance = 0;
    /** On a mountain road (markRoad), and what the sweeps count there. */
    this.onSteep = false;
    this.nearSteep = false;
    this.offEdge = 0;
    this.bendCap = Infinity;
    this._drop = Infinity;
    this._markT = 0;
    this._seesGround = RAY_GROUNDS;
    this._seesSolid = RAY_SOLID;
    /** A route that sets off behind the car is kept until it has turned round to it: a patrol, a fire engine (see _trackPath). */
    this.holdRoute = false;
    /** The motorway it is on (ai/motorway.js), for a police car: set by its Officer. */
    this.motorway = null;
    this._mw = null;
    this.raceLine = RACE_LINE;
    this.raceApex = RACE_APEX;
    this.raceEntry = RACE_ENTRY;
    this.raceMinR = RACE_MIN_R;
    this._courseRadius = null;
    // The braking clamp's margins, settable so the rigs can sweep them.
    this.wallKeep = WALL_KEEP;
    this.wallGrip = WALL_GRIP;
    this.wallTurn = WALL_TURN;
    this.needsRepath = false;
    this.reverseFrom = null;
    this.steerHold = 0;
    /** Signed slip angle this driver would like; see _wantDrift. */
    this.driftWish = 0;
    this.noDrift = typeof window !== 'undefined' && window.__noDrift === true;
    // The handbrake-turn window: how far off the nose the corner has to be, the
    // speed above which locking the rears is a spin rather than a turn, and how
    // close the corner has to be. See the flick in drive(), and FLICK_* above.
    this.flickAlpha = FLICK_ALPHA;
    this.flickSpeed = FLICK_SPEED;
    this.flickDist = FLICK_DIST;
    this.speedTarget = 0;
    this.avoidBias = 0;
    /** Clearance abeam, left and right -- see the sweeps in _avoidScenery. */
    this.roomLeft = DODGE_LOOK;
    this.roomRight = DODGE_LOOK;
    /** How much room a full sideways dodge wants. See _dodgeRoom. */
    this.dodgeRoom = DODGE_ROOM;
    // Steering push away from scenery, and how close the nearest solid thing
    // is along the line of travel.
    this.wallBias = 0;
    this.wallNear = 999;
    // A trunk on the turn the car is in, off the road -- see _avoidScenery.
    this.treeNear = Infinity;
    // Speed ceiling while making way for a unit running a manoeuvre. Infinity
    // when nobody needs to come past.
    this.wayCap = Infinity;

    // How much of the available grip this driver currently believes it can
    // use. Starts optimistic and is knocked down by evidence -- see
    // _updateGrip. This is the difference between a driver who slides once and
    // one who slides all the way to the next junction.
    this.gripEstimate = 1;
    this.slideTimer = 0;
    this.strayTimer = 0;

    // Whether this driver may leave the carriageway to cut a corner or take a
    // line across open ground. Everything in a pursuit may; a patrol car
    // pottering about on its beat may not, and that difference in how they
    // move is part of how you tell them apart.
    this.allowOffRoad = false;

    /**
     * How a corner is taken, and the difference between a unit that flows
     * through a junction and one that stops for it.
     *
     * Pure pursuit aims at a point `look` metres along the path and holds an
     * arc of radius Ld / (2 sin alpha) to reach it; `safeSpeed` then limits the
     * speed to what that arc's grip allows. Both of those shrink as the car
     * slows, so a junction used to run away with itself: the corner limit
     * slowed the car, the shorter lookahead made the arc tighter, the tighter
     * arc lowered the limit again, and units arrived at every junction in the
     * city at 27 km/h -- "they slow down loads, and then they turn".
     *
     * A floor under the arc breaks the loop: `arcFloor` is the tightest turn
     * the speed limiter will believe in. Units allowed to use the width of the
     * road get a wider one, and take the turn the way somebody in a hurry does
     * -- start it early, run a little wide, carry the speed through. Measured
     * over a fixed route across the city (tests/corners.js), every junction on
     * it came out faster and the slowest one by two thirds: 18, 31, 33, 41,
     * 45, 32 km/h before; 30, 41, 41, 41, 47, 40 after.
     *
     * Putting a floor under the *lookahead* as well was tried at the same time
     * and changed nothing measurable, so it is not here.
     */
    this.arcFloor = 6;

    // How far over the posted limit this driver is willing to go. 1 is a
    // patrol car obeying the signs; a unit in pursuit sets this high and is
    // then bounded only by grip and by what its car will do.
    this.limitScale = 1;
    // The most it may go, m/s, whatever else says it may (Officer: one and two stars).
    this.topCap = Infinity;
    // How much of the band's extra grip the driver counts on -- see _mu().
    this.bandBelief = BAND_BELIEF;
    // Set by the rigs to put the aim-probe clamp back -- see safeSpeed.
    // Whether the speed limit follows the route instead of a straight probe -- see
    // _pathClear. Off: it is only a win alongside the gap graph, and alongside the
    // gap graph the pair of them crash. Read from a global at construction so a rig
    // can switch it for units that do not exist yet, because the force rig tops its
    // roster up all the way through a run and a tweak applied once only reaches the
    // cars that were already out.
    this.trustRoute = typeof window !== 'undefined' && window.__trustRoute === true;
    // How much of the tyre the driver plans against, before skill and the band.
    // "Do they have like 100% grip? Maybe just give them 100% grip." Not quite:
    // this is the margin a driver keeps for bumps, camber and the fact that a
    // point mass is not a car. A pursuit driver's own skill.grip is 1.08, so the
    // two together come to 0.94 of the tyre -- see MU_TRUST.
    this.muTrust = MU_TRUST;
    // Set by the rigs to put the tree blindness back -- see _pathClear.
    this.treeBlind = false;
    // Set by the rigs to put the three-ray probe back -- see clearAhead.
    this.rayProbe = false;
    // Whether the last-resort brake clamp counts trees -- see _avoidScenery.
    this.wallSeesTrees = false;
    // How much of its own width a unit believes when looking for a way through
    // -- see squeezeWidth.
    this.squeeze = SQUEEZE;
    // Settable so the rigs can sweep them in one page session -- see the note
    // where they are used.
    this.planLook = PLAN_LOOK;
    this.planLookMax = PLAN_LOOK_MAX;
    // Which speed limit was in force last frame -- see drive(). Reused rather
    // than rebuilt, because this is written every frame for every unit.
    this.caps = {
      asked: 0, safe: 0, wall: 0, way: 0, slide: 0, out: 0,
      sClear: 0, sTravel: 0, sRunout: 0, sArc: 0, sBack: 0,
    };
    // The arc the car assumes it might have to hold if it ends up on the
    // grass, which sets how fast it may arrive at a verge. Per driver so a
    // test can sweep it: see tests/keepup.js.
    this.offRoadArc = OFF_ROAD_ARC;
  }

  setPath(points) {
    this.path = this._raceMountain(points || []);
    this.pathIndex = 0;
    // A route may now start a little behind the car (RoadGraph._pathAhead
    // begins its lead-in 25 m back, so a corner keeps its shape however late
    // the route is drawn). _trackPath only lets the index advance as far as the
    // car could have driven since the last frame, so start it at the car: the
    // nearest point, or the one after if that is behind.
    if (this.v && this.path.length > 2) {
      const v = this.v;
      let best = 0, bestD = Infinity;
      for (let i = 0; i < Math.min(this.path.length, 16); i++) {
        const d = dist2(v.position.x, v.position.z, this.path[i].x, this.path[i].z);
        if (d < bestD) { bestD = d; best = i; }
      }
      const q = this.path[best];
      if (best < this.path.length - 1
        && (q.x - v.position.x) * v.forward.x + (q.z - v.position.z) * v.forward.z < 0) best++;
      this.pathIndex = best;
    }
    // Stale cross-track from a discarded path would otherwise be applied to
    // the next one for a frame.
    this.crossTrack = 0;
  }

  /**
   * A mountain road's line across its whole width, as nearly straight as the road lets it be: wide into a hairpin, tight round the
   * middle of it, wide out. "Find the actual optimal route for them to go up both sides of the windy road." Nothing but the police is
   * ever up there. Points every LINE_STEP m, each pulled toward where its neighbours say the line would bend least, held within the
   * road. `window.__oldLine` for the middle of the road as before.
   */
  _raceMountain(path) {
    const g = this._graph;
    const steep = (p) => p && p.edge && (p.edge.maxGrade || 0) >= STEEP_ROAD && !p.edge.inTown && !p.edge.jump;
    if (!g || path.length < 4 || window.__oldLine || !path.some(steep)) return path;
    const out = [];
    for (let i = 0; i < path.length; i++) {
      const a = path[i], b = path[i + 1];
      out.push(steep(a) ? { ...a } : a);
      if (!b || !steep(a) || !steep(b)) continue;
      const n = Math.floor(dist2(a.x, a.z, b.x, b.z) / LINE_STEP);
      for (let k = 1; k < n; k++) out.push({ ...a, x: lerp(a.x, b.x, k / n), z: lerp(a.z, b.z, k / n) });
    }
    const mid = out.map((p) => {
      if (!steep(p)) return null;
      const s = g.nearestEdge(p.x, p.z, 12);
      return s && s.dist < p.edge.width ? { x: s.x, z: s.z, room: Math.max(0, s.edge.width * 0.5 - (window.__lineMargin ?? LINE_MARGIN)) } : null;
    });
    const hold = (p, c) => {
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
      if (d > c.room) { p.x = c.x + (dx / d) * c.room; p.z = c.z + (dz / d) * c.room; }
    };
    for (let it = 0; it < LINE_PASSES; it++) {
      for (let i = 2; i < out.length - 2; i++) {
        const c = mid[i];
        if (!c) continue;
        const p = out[i], a = out[i - 2], b = out[i - 1], d = out[i + 1], e = out[i + 2];
        p.x += ((4 * (b.x + d.x) - a.x - e.x) / 6 - p.x) * 0.7;
        p.z += ((4 * (b.z + d.z) - a.z - e.z) / 6 - p.z) * 0.7;
        hold(p, c);
      }
    }
    return out;
  }

  /** Four times a second: is it on a mountain road, and how far past the edge of it, m (`offEdge`)? See STEEP_ROAD. */
  markRoad(graph, dt) {
    this._graph = graph;
    this._markT -= dt;
    if (this._markT > 0) return this.onSteep;
    this._markT = 0.25;
    const p = this.v.position, was = graph.queryY;
    graph.queryY = p.y - 0.9;
    const s = graph.nearestEdge(p.x, p.z, 40);
    graph.queryY = was;
    this.offEdge = s ? s.dist - s.edge.width * 0.5 : 40;
    this.onSteep = !!s && graph.steepRoad(s.edge) && this.offEdge < 8 && !window.__oldSteepRoad;
    this.laneHeld = !!graph.holdLane && !window.__oldBeat;
    // Off it but by it, or up on the rock over a tunnel's mouth: still no place to cut across (Officer._keepToHill).
    this.nearSteep = this.onSteep || (!!s && !window.__oldSteepRoad && this.offEdge < 40
      && (graph.steepRoad(s.edge) || (s.edge.tunnel && this.offEdge > 3)));
    const on = !!s && !window.__oldSteepRoad && (s.edge.maxGrade || 0) >= STEEP_ROAD && this.offEdge < 1.5;
    this._seesGround = on ? RAY_BUILT : RAY_GROUNDS;
    this._seesSolid = on ? RAY_WALLS : RAY_SOLID;
    this.bendCap = this.onSteep && this.v.forwardSpeed > 4 ? this._bendAhead(graph, s) : Infinity;
    return this.onSteep;
  }

  /**
   * How fast it may be going now for the bends of the mountain road it is on, the next BEND_LOOK m of it, whatever it is driving at. A
   * route knows its own corners (planSpeed); a unit going for you, or for a spot ahead of you, only saw open air at the end of the
   * straight, and came into a hairpin at 60-80 km/h and off the outside of it.
   */
  _bendAhead(graph, snap) {
    const v = this.v, mu = Math.min(this._mu(), 1.3), aB = this._stopAccel(mu * 9.81 * 0.6);
    let e = snap.edge, s = snap.along, gone = 0, cap = Infinity;
    const t0 = graph.pointAt(e, s);
    let k = t0.tx * v.forward.x + t0.tz * v.forward.z >= 0 ? 1 : -1;
    // Over 15 m at a time: a bend is drawn in straight bits up to 14 m long.
    const h0 = Math.atan2(t0.tx * k, t0.tz * k), was = [h0, h0, h0];
    while (gone < BEND_LOOK) {
      s += k * 5; gone += 5;
      if (s < 0 || s > e.length) {
        // On over a join with one way on; a junction is the route's business.
        const n = graph.nodes[k > 0 ? e.b : e.a], on = n ? n.edges.filter((id) => id !== e.id && !graph.edges[id].cut && !graph.edges[id].dead) : [];
        if (on.length !== 1) break;
        const over = k > 0 ? s - e.length : -s;
        e = graph.edges[on[0]];
        k = e.a === n.id ? 1 : -1;
        s = k > 0 ? over : e.length - over;
      }
      const p = graph.pointAt(e, s), h = Math.atan2(p.tx * k, p.tz * k), turn = Math.abs(angleDelta(was.shift(), h));
      was.push(h);
      if (turn < 0.15) continue;
      const vc = cornerSpeedLimit(Math.min(15, gone) / turn, mu * (window.__bendGrip ?? BEND_GRIP));
      cap = Math.min(cap, Math.sqrt(vc * vc + 2 * aB * Math.max(0, gone - 15)));
    }
    return cap;
  }

  /** On a mountain road: how far the way it is travelling goes on before the ground falls away, m, up to `maxDist`. */
  _dropAhead(maxDist) {
    const v = this.v, at = v.sim && v.sim.terrainAt;
    if (!at || !this.onSteep) return Infinity;
    this._travelDir(_probe);
    const nose = v.spec.dims.l * 0.5;
    let was = at(v.position.x + _probe.x * nose, v.position.z + _probe.z * nose);
    for (let s = 2; s <= maxDist; s += 2) {
      const y = at(v.position.x + _probe.x * (nose + s), v.position.z + _probe.z * (nose + s));
      if (was - y > 0.8) return s - 2;
      was = y;
    }
    return Infinity;
  }

  /**
   * On a mountain road, a line that goes over an edge or up a bank on the way: along the road instead, whichever way comes nearest to
   * where it was going. Straight at a car round the bend, three of nine went off the Gap Road's ledge in one chase, and a dozen
   * dropped 6 m from leg to leg inside one of the Carn Road's hairpins (tests/gaproad.js, carnchase.js).
   */
  _roundLedge(aim) {
    const p = this.v.position, at = this.v.sim && this.v.sim.terrainAt, g = this._graph;
    if (!at || !g || this._levelTo(at, p.x, p.z, aim.x, aim.z)) return aim;
    const was = g.queryY;
    g.queryY = p.y - 0.9;
    const s = g.nearestEdge(p.x, p.z, 20);
    g.queryY = was;
    if (!s || !g.steepRoad(s.edge)) return aim;
    const ya = at(aim.x, aim.z), look = 7 + this.v.speed * 0.4;
    let best = Infinity, out = aim;
    for (const k0 of [1, -1]) {
      let e = s.edge, k = k0, d = s.along, near = Infinity, first = null;
      for (let gone = 3; gone <= 135; gone += 3) {
        d += k * 3;
        if (d < 0 || d > e.length) {
          const n = g.nodes[k > 0 ? e.b : e.a], on = n ? n.edges.filter((id) => id !== e.id && !g.edges[id].cut && !g.edges[id].dead) : [];
          if (on.length !== 1) break;
          const over = k > 0 ? d - e.length : -d;
          e = g.edges[on[0]];
          k = e.a === n.id ? 1 : -1;
          d = k > 0 ? over : e.length - over;
        }
        const q = g.pointAt(e, d);
        // As far along as it can see level ground to.
        if (!first || (gone <= look && this._levelTo(at, p.x, p.z, q.x, q.z))) first = { x: q.x, z: q.z };
        near = Math.min(near, Math.hypot(q.x - aim.x, q.z - aim.z) + 2 * Math.abs(at(q.x, q.z) - ya) + gone * 0.05);
      }
      if (first && near < best) { best = near; out = first; }
    }
    return out;
  }

  /** No step on the way there steeper than a road or its verge, for the first 45 m of it. */
  _levelTo(at, x0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(Math.min(d, 45) / 2.5);
    let was = at(x0, z0);
    for (let i = 1; i <= n; i++) {
      const t = Math.min(1, (i * 2.5) / Math.max(d, 0.1)), h = at(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (Math.abs(h - was) > 0.95) return false;
      was = h;
    }
    return true;
  }

  /** How far from its nose (or its tail, `sgn` -1) the ground goes on, up to `maxDist` m, before it falls away or climbs like a bank. */
  _groundRuns(maxDist, sgn = 1) {
    const v = this.v, at = v.sim && v.sim.terrainAt;
    if (!at || !this.onSteep) return maxDist;
    const l = Math.hypot(v.forward.x, v.forward.z) || 1, fx = v.forward.x / l * sgn, fz = v.forward.z / l * sgn, nose = v.spec.dims.l * 0.5;
    let was = at(v.position.x + fx * nose, v.position.z + fz * nose);
    for (let s = 1; s <= maxDist; s++) {
      const y = at(v.position.x + fx * (nose + s), v.position.z + fz * (nose + s));
      if (Math.abs(y - was) > 0.4) return s - 1;
      was = y;
    }
    return maxDist;
  }

  get hasPath() { return this.path.length > 1; }

  /** Distance remaining along the current path, in metres; no further than past `enough`, where that is all that is asked. */
  remaining(enough = Infinity) {
    let d = 0;
    for (let i = this.pathIndex; i < this.path.length - 1 && d <= enough; i++) {
      d += dist2(this.path[i].x, this.path[i].z, this.path[i + 1].x, this.path[i + 1].z);
    }
    return d;
  }

  /** Advance pathIndex to the closest point that is not behind the car. */
  _trackPath() {
    const v = this.v;
    let best = this.pathIndex;
    let bestD = Infinity;
    // How far along the route the car is allowed to have got since the last
    // frame: what it could actually have driven, and a few metres of slack.
    //
    // This used to be a flat twenty-four waypoints with no bound on distance,
    // and a nearest-point search over that window is wrong wherever a route
    // passes near itself -- a crescent, a dead end, the far side of a
    // roundabout. The nearest waypoint is then one a long way further on, the
    // index jumps the whole loop, and the aim point lands past the corner. The
    // car stops turning and drives at whatever is between the two parts of its
    // own route, which on a market-town map is a building.
    //
    // "They all kind of decided not to turn too hard and just smashed straight
    // into a building. I think because they deviated." That is this, and they do
    // it together because they are all on the same shape of route.
    //
    // Progress cannot be faster than the car, so bounding the search by distance
    // travelled rules the jump out without changing anything in the ordinary
    // case, where the next waypoint is a metre or two ahead.
    let reach = this.pathStep ? v.speed / 60 + this.pathStep : Infinity;
    let acc = 0;
    const scan = Math.min(this.path.length, this.pathIndex + 24);
    for (let i = this.pathIndex; i < scan; i++) {
      if (i > this.pathIndex) {
        acc += dist2(this.path[i - 1].x, this.path[i - 1].z, this.path[i].x, this.path[i].z);
        if (acc > reach) break;
      }
      const d = dist2(v.position.x, v.position.z, this.path[i].x, this.path[i].z);
      if (d < bestD) { bestD = d; best = i; }
    }
    // Published for the rigs: how far along the route this frame moved the car.
    this.pathAdvance = 0;
    for (let i = this.pathIndex; i < best; i++) {
      this.pathAdvance += dist2(this.path[i].x, this.path[i].z, this.path[i + 1].x, this.path[i + 1].z);
    }
    this.pathIndex = best;

    // Signed distance from the path, positive when the car is to the left of
    // it. Pure pursuit corrects this eventually, but only slowly on a long
    // lookahead -- which is why units sit a lane or two wide through curves.
    const i = Math.min(best, this.path.length - 2);
    const a = this.path[i], b = this.path[i + 1];
    let dx = b.x - a.x, dz = b.z - a.z;
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    const rx = v.position.x - a.x, rz = v.position.z - a.z;
    this.crossTrack = rx * dz - rz * dx;

    // Come off the route far enough and following it stops being a plan.
    //
    // Nothing used to notice this. A unit shoved off line by a collision, or
    // one that overshot a junction, went on aiming at a lookahead point on a
    // road it was no longer on -- and drove straight across whatever lay
    // between, which on the town map meant a quarter of the pursuit's time was
    // spent on grass a median of 25 m from its own path. The routes were never
    // the problem: not one planned waypoint was off-road. Ask for a new line
    // from where the car actually is instead.
    // Wider tolerance for a unit that is allowed to cut: leaving the line is
    // what it is for, and repathing every time it did would be constant churn.
    if (Math.abs(this.crossTrack) > (this.allowOffRoad ? 22 : 10)) {
      this.strayTimer += 1 / 60;
      if (this.strayTimer > 0.6) { this.needsRepath = true; this.strayTimer = 0; }
    } else {
      this.strayTimer = 0;
    }

    // Never aim at a waypoint that is behind us or sitting on the bonnet:
    // pure pursuit responds to a target behind the car by turning as hard as
    // it can, which in a city means into the nearest wall.
    // Bounded by route length, not by a count of waypoints. Fourteen of them is
    // a few metres where the route bends and a couple of hundred down a straight,
    // and this is where the 188 m single-frame jump came from: measured in a
    // whole-force chase on the town map, 805 frames in six runs moved a unit
    // further along its own route than the car could possibly have driven, the
    // worst of them most of the way to the next district.
    //
    // The loop still has its job -- a waypoint behind the car has to be dropped,
    // or pure pursuit turns as hard as it can to get back to it -- so it keeps
    // skipping, just not past a corner it has not driven yet.
    //
    // Nor any of a route that sets off the other way, until the car has come round to it. Every point of one is behind the car, so it was
    // all skipped, PATH_SKIP a frame, before the car had begun to turn: a patrol told to turn round had no route left a second later,
    // picked another, and so on, round and round. "They aren't very good."
    const away = this.holdRoute && v.speed < 9 && !window.__oldSteepRoad && dx * v.forward.x + dz * v.forward.z < -0.2;
    const limit = away ? this.pathIndex : Math.min(this.path.length - 1, best + 14);
    let eaten = 0;
    while (this.pathIndex < limit) {
      const q = this.path[this.pathIndex];
      const dx = q.x - v.position.x, dz = q.z - v.position.z;
      const ahead = dx * v.forward.x + dz * v.forward.z;
      if (ahead > 0 && dx * dx + dz * dz > 6) break;
      const n = this.path[this.pathIndex + 1];
      if (this.pathSkip && n) {
        eaten += dist2(q.x, q.z, n.x, n.z);
        if (eaten > this.pathSkip) break;
      }
      this.pathIndex++;
      this.pathAdvance += n ? dist2(q.x, q.z, n.x, n.z) : 0;
    }
    return bestD;
  }

  /** The point `dist` metres further along the path from the current index. */
  _pointAhead(dist) {
    let acc = 0;
    for (let i = this.pathIndex; i < this.path.length - 1; i++) {
      const a = this.path[i], b = this.path[i + 1];
      const seg = dist2(a.x, a.z, b.x, b.z);
      if (acc + seg >= dist) {
        const t = seg > 1e-4 ? (dist - acc) / seg : 0;
        return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), speed: a.speed || 20, index: i };
      }
      acc += seg;
    }
    const last = this.path[this.path.length - 1];
    return last ? { x: last.x, z: last.z, speed: last.speed || 20, index: this.path.length - 1 } : null;
  }

  /**
   * How fast we can be going at the current point and still make everything
   * we can see. Walks forward along the path, converts each curve into a grip
   * limit, and backs that limit up through the braking distance.
   */
  /**
   * Keep track of how much grip this car is really getting.
   *
   * Two separate failures were making units slide indefinitely. They planned
   * every corner against the dry-road figure even with two wheels on a verge,
   * where there is less than half that; and having started to slide they went
   * on asking for exactly the speed that caused it, so the slide simply
   * continued to the next junction.
   *
   * `gripEstimate` falls quickly while the car is actually sliding and comes
   * back slowly once it has hooked up again, so a driver who has just been
   * caught out spends the next few seconds driving within itself.
   */
  _updateGrip(dt) {
    const v = this.v;
    const sliding = v.maxSlip > 0.62 || Math.abs(v.slipAngleBody) > 0.20;
    if (sliding) {
      this.slideTimer = Math.min(this.slideTimer + dt, 3);
      // A better driver reads it earlier and gives away less.
      const give = lerp(1.1, 0.5, this.skill.throttleControl);
      // Floored well short of a crawl. The point is to stop chasing grip that
      // is not there, not to turn every unit that steps out once into a
      // learner -- these still have a pursuit to win.
      this.gripEstimate = Math.max(0.72, this.gripEstimate - give * dt);
    } else {
      this.slideTimer = Math.max(0, this.slideTimer - dt * 1.5);
      this.gripEstimate = Math.min(1, this.gripEstimate + 0.55 * dt);
    }
  }

  /**
   * What fraction of the available friction this car can actually turn into
   * deceleration.
   *
   * A car without anti-lock has to leave a margin: brake past the limit and
   * the wheels lock, and a locked tyre slides at the sliding-friction fraction
   * of peak, so the last part of the pedal makes the stop *longer*. A car with
   * ABS can be planned right up against the limit, because the modulation
   * holds it there. Without this the fleet's better brakes would sit unused --
   * the planner would go on asking for the same speeds it always did.
   */
  /** The hardest it can plan to stop: what the tyres would give, or what the brakes will, if less (spec.brakes.maxDecel). */
  _stopAccel(a) {
    const most = this.v.spec.brakes.maxDecel;
    return most ? Math.min(a, most * STOP_PLAN) : a;
  }

  _brakeFraction(base) {
    const b = this.v.spec.brakes;
    const abs = b.abs || 0;
    // Only four fifths of the braking advantage is planned against. Planning
    // on all of it means arriving at every junction on the limit with nothing
    // in hand, and the measured cost was five times as much car-to-car contact
    // -- a unit stops in the distance it promised itself and the one behind
    // does not.
    const bonus = 1 + ((b.gripBonus || 1) - 1) * 0.8;
    return (base + (1 - base) * 0.92 * abs) * bonus;
  }

  /**
   * The cornering friction this driver should plan against: what is actually
   * under the tyres, trimmed by skill, by the combined-slip budget, and by
   * how much grip recent evidence says it is really getting.
   */
  _mu() {
    const v = this.v;
    const assist = v.assist || { grip: 1, boost: 1 };
    // The car's own tyres count too: surfaceMu is the road, gripScale is the rubber.
    // Leaving it out meant a unit given more grip took every corner at the same
    // speed as before and simply had more in hand.
    // Only part of the band's extra grip counts toward the speed this driver
    // will commit to. The tyres get all of it -- see Vehicle._assistGrip -- so
    // the difference is margin: the car can hold more than the driver is asking
    // of it, which is what lets it gather itself up instead of spinning.
    //
    // Not none of it, which is the opposite mistake and is recorded above: a
    // unit given grip it does not know about takes every corner at the old speed
    // and simply has more in hand. Believing all of it is how the police came to
    // "slide out more now and lose control" -- the driver is a point mass with
    // one number for grip, the car is rear-heavy and at the limit, and the gap
    // between those two models is where the back end goes.
    //
    // Sliding it with speed -- full belief in a slow tight gap where the point
    // mass is nearly right, less of it at road speed where it is not -- is the
    // obvious refinement and measured worse. It recovers a little in the gaps,
    // 141 m behind against 154, and on the roads it puts the write-offs straight
    // back: damage 1.00 again and 17 to 22 contacts against 12. The honest answer
    // for the gaps is to let units take the gaps, which is pickGap's business and
    // not this one.
    const believed = 1 + (assist.grip - 1) * this.bandBelief;
    return v.surfaceMu * (v.spec.gripScale || 1) * this.skill.grip * this.muTrust * (this.easyGrip || 1)
      * believed * this.gripEstimate;
  }

  /** Three wheels or more on the grass: the car is off the road, not leaving it. */
  _offRoadNow() {
    let n = 0;
    for (const w of this.v.wheels) if (w.surface === 0) n++;
    return n >= 3;
  }

  /**
   * Is the car on a carriageway?
   *
   * Not the same question as `_offRoadNow`, which asks about grass because what it
   * is for is grip. This asks whether there is a road under the wheels, because
   * what it is for is whether a tree ahead is scenery beside a street or a thing
   * about to be hit. A courtyard, a car park and a paved yard are all surface 2:
   * not grass, so `_offRoadNow` says the car is on the road, so the brake clamp
   * went on ignoring trees. "I just went through a few tight gaps in almost the
   * green courtyard, and there's just one single tree, and they hit it."
   */
  _onCarriageway() {
    let n = 0;
    for (const w of this.v.wheels) if (w.surface === 1) n++;
    return n >= 3;
  }

  /**
   * Off the road in the country, where these margins are what holds a car back.
   *
   * "They should be really fast on the rolling hills. There's nothing for them
   * to avoid, really." Every stopping clamp keeps metres in hand and assumes part
   * of the tyre, which is right among buildings and did cost contacts to cut there
   * (see the wall clamp), so only on a map with hills and with no road under the
   * wheels. `window.__openLoose = false` puts them back, for rigs.
   */
  _openGround() {
    return !!this.v.sim.terrainAt && window.__openLoose !== false && !this._onCarriageway();
  }

  /**
   * Speed ceiling while the car is sideways.
   *
   * Asking a car that is already sliding for the speed that put it there just
   * prolongs the slide -- which is exactly what these units were doing, all
   * the way across the verge and into whatever was on the other side. This
   * demands a genuine lift: a target below what the car is doing now, scaled
   * by how far gone it is and by whether this driver can hold a slide at all.
   */
  slideLift() {
    const v = this.v;
    const slip = Math.abs(v.slipAngleBody);
    // Lifting sooner and harder on the loose was tried here -- onset at eleven
    // degrees of slip instead of twenty, a deeper cut, and counter-steer
    // scaled up to match -- on the theory that a slide on grass runs away
    // faster. Measured in the copse (tests/woods.js) it was slightly worse, 4
    // hits against 3, so it is not in the game.
    if (slip <= 0.20 || v.speed <= 7) return Infinity;
    // Sliding off a landing is meant to be seen: stamping on the brakes for it is the "just basically
    // stops where it is" that this looser grip is here to end.
    if (v._bumpLand && v._bump > 0) return Infinity;
    const severity = clamp01((slip - 0.20) / 0.45);
    const keep = lerp(0.96, 0.68, severity * lerp(1.15, 0.75, this.skill.throttleControl));
    return v.speed * keep;
  }

  /**
   * The tightest radius of the route from just behind the car to a few points
   * ahead of it, in metres -- Infinity on a straight. See the route clause of
   * the arc limit in safeSpeed.
   */
  _pathRadiusHere() {
    // Over points ROUTE_ARC_SPAN apart along the route, not consecutive ones:
    // where a fillet starts its first point can sit a few centimetres from the
    // last straight one, and three points that close read as a 3 m hairpin --
    // which is what this first returned in one corner in ten.
    const p = this.path;
    const i0 = Math.max(0, this.pathIndex - 4), i1 = Math.min(p.length - 1, this.pathIndex + 10);
    if (i1 - i0 < 2) return Infinity;
    const cum = [0];
    for (let i = i0 + 1; i <= i1; i++) {
      cum.push(cum[cum.length - 1] + dist2(p[i - 1].x, p[i - 1].z, p[i].x, p[i].z));
    }
    const at = (s) => {
      s = clamp(s, 0, cum[cum.length - 1]);
      let k = 1;
      while (k < cum.length - 1 && cum[k] < s) k++;
      const a = p[i0 + k - 1], b = p[i0 + k];
      const t = (s - cum[k - 1]) / Math.max(1e-6, cum[k] - cum[k - 1]);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    };
    const here = cum[Math.min(cum.length - 1, this.pathIndex - i0)];
    let least = Infinity;
    // Where the car is, and where it is about to be.
    const span = window.__arcSpan || ROUTE_ARC_SPAN;
    for (const c of [here, here + span]) {
      const a = at(c - span), b = at(c), d = at(c + span);
      const R = curveRadius(a.x, a.z, b.x, b.z, d.x, d.z);
      if (R && Number.isFinite(R) && R < least) least = R;
    }
    return least;
  }

  /**
   * Signed curvature of the route `dist` metres ahead, in 1/m. Positive turns
   * left, by the same convention as `crossTrack`.
   */
  _curveAt(dist) {
    const p = this.path;
    let acc = 0, i = this.pathIndex;
    for (; i < p.length - 3; i++) {
      const d = dist2(p[i].x, p[i].z, p[i + 1].x, p[i + 1].z);
      if (acc + d >= dist) break;
      acc += d;
    }
    if (i > p.length - 3) return 0;
    const a = p[i], b = p[i + 1], c = p[i + 2];
    const R = curveRadius(a.x, a.z, b.x, b.z, c.x, c.z);
    if (!R || !Number.isFinite(R)) return 0;
    // Which way it turns: the second leg's leftness relative to the first.
    const left = (c.x - b.x) * (b.z - a.z) - (c.z - b.z) * (b.x - a.x);
    return (left >= 0 ? 1 : -1) / R;
  }

  /**
   * The racing line, as an offset from the route in metres -- positive to the
   * left of it. Folded into the lane-keeping term in driveTo, which until now
   * pulled toward the middle of the road and held the car there all the way
   * round every corner.
   *
   * "They just cannot cut corners... they do overshoot turn-ins a lot." Both of
   * those are the same thing, and it is not a speed limit: four sweeps of
   * letting them carry more speed into a corner all came out worse (see
   * CUT_ARC, WALL_TURN, the handbrake window, ROTATE_CORNER), and the tyre is
   * only 71% used in corners while they do it. They are not short of grip or of
   * permission. They are in the wrong place: aimed at a target round the corner,
   * a unit holds the middle of the road, turns in where the corner starts, and
   * runs out of road on the exit.
   *
   * So move where it sits rather than how fast it goes. Out to the outside while
   * the bend is still ahead, across to the inside at the apex, which is a bigger
   * radius through the same corner and therefore a faster one at the same grip.
   * Bounded by the road: half the width of whatever is being driven down, less
   * the car. In a corridor there is no room for a line and this returns nothing,
   * which is correct -- a racing line through a gap between two houses is how
   * you hit a house.
   */
  _raceLine(dt) {
    const v = this.v;
    let want = 0;
    if (this.raceLine && !this.freeLined && this.allowOffRoad && this.hasPath && v.speed > 7) {
      // Past the kerb as well, when nothing is standing there. "I basically
      // drive on the pavement half the time ... Why is the police car staying
      // in the centre of the road?" Half the carriageway was the whole of the
      // allowance; RACE_PAVE more is the footway and verge, and the abeam
      // sweeps below still keep it off anything built or planted on them.
      const pave = window.__raceExtra !== undefined ? window.__raceExtra : RACE_PAVE;
      const room = (this._room || WIDE) * 0.5 + pave - this.halfWidth - 0.4;
      if (room > 0.4) {
        // Where the car is about to be, and where it is about to be after that.
        const kn = this._curveAt(Math.max(5, v.speed * 0.55));
        const kf = this._curveAt(Math.max(13, v.speed * 1.7));
        // A bend, not a junction. Anything tighter than raceMinR is a corner
        // taken at walking pace with a kerb on the inside of it, and apexing
        // that is just cutting across the kerb: on the grid map, where every
        // corner is a right angle and there are no bends at all, the line with
        // no such bound was worth nothing and cost contacts (22 to 29), while on
        // the town map, which is all bends, it was worth six points of keeping
        // up. The band is what tells the two apart.
        const want_ = (k) => (Math.abs(k) * this.raceMinR > 1
          ? 0 : clamp01(Math.abs(k) * RACE_TIGHT));
        const cn = want_(kn);
        const cf = want_(kf);
        // Inside at the apex; outside while the bend is still in front. The
        // entry term is what is left of the far curvature once the near
        // curvature has caught up with it, so it fades out as the corner
        // arrives and the apex term takes over.
        const apex = sign(kn) * cn * this.raceApex;
        const entry = -sign(kf) * clamp01(cf - cn) * this.raceEntry;
        want = room * clamp(apex + entry, -1, 1);
        // Bounded by what is actually out there, not by the width the road
        // claims. The edge width is a number on a graph; the outside of a bend
        // in a market town has a kerb, a wall or a tree on it, and the first
        // version of this line put units into all three -- 57 contacts against
        // 45 with it off. These are the abeam sweeps from _avoidScenery, which
        // are already being paid for.
        const free = (side) => Math.max(0, side - this.halfWidth - 0.6);
        want = clamp(want, -free(this.roomRight), free(this.roomLeft));
      }
    }
    // Eased: the line is a place to be, not a flick of the wheel.
    this.lineOffset = lerp(this.lineOffset, want, 1 - Math.exp(-RACE_EASE * dt));
  }

  planSpeed(roadCap = Infinity) {
    const v = this.v;
    const skill = this.skill;
    // Traction budget. The tyre model resolves force along the combined slip
    // direction, so a car that is also accelerating or braking cannot spend
    // 100% of its grip on cornering. Planning corner speeds against full mu
    // means arriving with nothing left and running wide.
    // Assisted units may plan against their boosted grip, or they would never
    // use the help they have been given.
    const assist = v.assist || { grip: 1, boost: 1 };
    const mu = this._mu();
    const aBrake = this._stopAccel(mu * 9.81 * this._brakeFraction(0.9));

    let limit = roadCap;
    let acc = 0;
    const horizon = clamp(28 + v.speed * 2.6, 45, 190);

    for (let i = this.pathIndex; i < this.path.length - 2 && acc < horizon; i++) {
      const a = this.path[i], b = this.path[i + 1], c = this.path[i + 2];
      acc += dist2(a.x, a.z, b.x, b.z);
      const R = curveRadius(a.x, a.z, b.x, b.z, c.x, c.z);
      // A car not in a hurry (a patrol) takes a tight turn -- a junction, not a
      // bend in the road -- on a share of its grip, not all of it. See
      // Officer's PATROL_CORNER.
      // So is a mountain road's hairpin, whoever it is: wide of it there is a boulder, or nothing.
      const steep = R < STEEP_BEND && b.edge && (b.edge.maxGrade || 0) >= STEEP_ROAD && !b.edge.inTown && !window.__oldSteepRoad;
      let vc = cornerSpeedLimit(R, mu * (R < TIGHT_TURN || steep ? Math.min(this.cornerShare || 1, steep ? (window.__steepShare ?? STEEP_SHARE) : 1) : 1));
      if (b.edge && b.edge.jump) vc = Math.min(vc, b.edge.speed * 1.1);
      else if (b.speed) {
        vc = Math.min(vc, b.speed * this.limitScale * lerp(1.0, 1.35, skill.aggression - 0.7));
      }
      // Highest speed now that still allows braking to vc by the time we arrive.
      const allowed = Math.sqrt(Math.max(0, vc * vc + 2 * aBrake * acc));
      if (allowed < limit) limit = allowed;
    }

    // Never plan past what the car can actually do.
    return Math.min(limit, v.spec.topSpeedHint * assist.boost);
  }

  /**
   * How much clear road is in front of the car, in metres, up to `maxDist`.
   *
   * Three rays rather than one, because a single centre ray misses a building
   * corner the car's shoulder is about to clip. Vehicles are deliberately not
   * included: this is about the scenery, and other cars are handled by avoid().
   */
  /**
   * How far along its own route the car can get before anything solid is in the
   * way.
   *
   * The two straight-line probes -- toward the aim point, and along the direction
   * of travel -- cannot answer this inside a gap between buildings, and swapping
   * one for the other does not help: a corridor that turns at the end has a wall
   * at the end of *any* straight line, so whichever probe is asked reports a short
   * distance and the car brakes for a building it is about to steer round.
   * Measured in tests/gap.js, taking the aim probe out of the on-path case simply
   * moved the binding limit from one to the other and the speed through barely
   * moved, 38 km/h to 39.
   *
   * So follow the route. Sweep the car's own footprint along the path it is
   * actually going to drive, segment by segment, and report where that first
   * touches something. On a straight road this is the same answer the forward
   * probe gives; through a gap it is the honest one.
   */
  _pathClear(maxDist) {
    const v = this.v;
    const hw = this.halfWidth;
    let x = v.position.x + v.forward.x * v.spec.dims.l * 0.45;
    let z = v.position.z + v.forward.z * v.spec.dims.l * 0.45;
    const y = v.position.y + 0.5;
    let acc = 0;
    for (let i = this.pathIndex; i < this.path.length && acc < maxDist; i++) {
      const q = this.path[i];
      let dx = q.x - x, dz = q.z - z;
      const len = Math.hypot(dx, dz);
      // Points the car has effectively reached: stepping to them would sweep a
      // box backwards.
      if (len < 0.8) continue;
      dx /= len; dz /= len;
      const span = Math.min(len, maxDist - acc);
      _arcAt.set(x, y, z);
      _arcDir.set(dx, 0, dz);
      // RAY_GROUNDS, so this sees trees. It was RAY_SOLID, which is buildings and
      // terrain only, and that made every tree on the route invisible to the one
      // clamp that decides how fast to take it: probed at a trunk 29 m away,
      // RAY_SOLID reported the full 60 m clear. "They still seem to crash into
      // trees a lot." The clamp this replaced used RAY_GROUNDS and did see them.
      const toi = sweepBox(v.world, _arcAt, _arcDir, span,
        this.treeBlind ? this._seesSolid : this._seesGround, v.body, hw);
      if (toi < span) return acc + toi;
      acc += span;
      x = q.x; z = q.z;
    }
    return acc;
  }

  clearAhead(dir, maxDist = 70) {
    const v = this.v;
    _origin.copy(v.position)
      .addScaledVector(v.forward, v.spec.dims.l * 0.5);
    _origin.y += 0.6;
    // One swept box, not three rays.
    //
    // Three rays -- centre and either shoulder -- were meant to catch the
    // building corner a single centre ray misses. They do, and they thread
    // straight past a tree: a trunk is narrower than the 1.1 m between them, so
    // probed at one from 30 m, the centre ray found it at 29.1 and both shoulder
    // rays reported nothing at all in 60 m. Slide the trunk a foot off centre and
    // all three miss it. The swept box is the car's own cross-section and catches
    // it at 28.9, which is the question actually being asked -- and it is one
    // shape cast where there were three rays.
    if (this.rayProbe) {
      // The old three rays, kept only so a rig can measure them against the sweep.
      let best = maxDist;
      const hw = this.halfWidth;
      for (const lateral of [-hw, 0, hw]) {
        _probe.copy(_origin).addScaledVector(v.left, lateral);
        const hit = raycast(v.world, _probe, dir, maxDist, this._seesGround, v.body);
        if (hit && hit.toi < best) best = hit.toi;
      }
      return best;
    }
    return sweepBox(v.world, _origin, dir, maxDist, this._seesGround, v.body, this.halfWidth);
  }

  /**
   * The fastest this driver should be going right now, given what it can see
   * and how hard it is being asked to turn.
   *
   * Path following gets this from planSpeed, but driving straight at a target
   * bypasses all of that -- which is how units ended up flat out into a
   * building because the car they were chasing happened to be behind it.
   */
  safeSpeed(alpha, aimDist, aimX, aimZ, onPath = false) {
    const v = this.v;
    const mu = this._mu();
    const aBrake = this._stopAccel(mu * 9.81 * this._brakeFraction(0.85));

    // On the motorway, with the point it is making for on it: the road's own line (ai/motorway.js), not these sweeps.
    const mw = this.motorway && this.motorway.on && this.motorway.ahead(_mwAim(aimX, aimZ)) ? this.motorway : null;
    this._mw = mw;
    this._clearTimer -= 1;
    if (mw) {
      const c = this.caps;
      c.sTravel = c.sRunout = c.sBack = Infinity;
      if (this._clearTimer <= 0 || this._mwClear === undefined) {
        this._clearTimer = 3;
        this._mwClear = mw.clear(clamp(32 + (v.speed * v.speed) / (2 * aBrake), 70, 400), this.halfWidth);
      }
      c.sClear = Math.sqrt(2 * aBrake * Math.max(0, this._mwClear - 7));
      c.sArc = mw.bends(mu, aBrake);
      this._clear = this._clearTravel = Math.min(this._mwClear, 400);
      return Math.min(c.sClear, c.sArc);
    }
    this._mwClear = undefined;
    if (this._clearTimer <= 0) {
      this._clearTimer = 3;

      // How far ahead this car has to be able to see: the distance it would
      // need to stop from the speed it is doing, plus a margin.
      //
      // This used to be a flat 70 m, which is its own speed limit and a low
      // one. A car that can only see 70 m may only go as fast as it can stop
      // in 63 of them, and for a police car that is about 200 km/h -- so on a
      // motorway with nothing in front of them for a kilometre, units sat at
      // 200 while a supercar walked away at 240. "Even on wanted level five, I
      // can just floor it on a straight road, and they will just lag behind."
      // Looking as far as the speed actually requires costs a longer ray and
      // nothing else, and on genuinely open road the rule stops binding at
      // all -- which is the correct answer to "is there anything to slow for".
      const need = clamp(7 + (v.speed * v.speed) / (2 * aBrake) + 25, 70, 220);

      // On a path, both of the probes below have the same and better answer: how
      // far along the route is clear. See _pathClear.
      const trustPath = onPath && this.trustRoute && this.hasPath;
      if (trustPath) this._clear = this._pathClear(need);

      // Probe toward where we are actually going, not along the nose. A nose
      // probe reads the building on the outside of every corner as a wall to
      // brake for, and the unit crawls round the city at 30 km/h.
      _probe.set(aimX - v.position.x, 0, aimZ - v.position.z);
      if (_probe.lengthSq() < 1) _probe.copy(v.forward);
      _probe.normalize();
      // Deliberately not cut short at the aim point any more: the aim point in
      // a pursuit is a moving car, and the road beyond it is the road this
      // car is about to be driving.
      if (!trustPath) {
        this._clear = this.clearAhead(_probe, need);
        // And when the aim point came out of the gap search this frame, take its
        // measurement instead if it is the longer one.
        //
        // pickGap has already swept a box the car's own width along the heading it
        // chose, which is the same question this probe asks and a better-aimed
        // version of it: the probe runs from the nose to the aim point, and in a
        // corridor that line ends on the wall at the far side of the way out. It
        // was the binding limit for 60% of the time a unit spent in a gap while
        // driving straight at something, and the gap search had already decided the
        // way through was clear.
        if (this._aimFromGap && this.gapClear > this._clear) {
          this._clear = this.gapClear;
        }
      }

      // And a second probe along the direction the car is genuinely
      // travelling. The aim probe answers "is the way I want to go clear";
      // this answers "is the way I am going clear", and at speed those are
      // different questions. The second one is the one that ends with a car
      // in a wall: a unit running alongside its target commits to a speed on
      // the strength of a clear line to the target, the target turns, and the
      // unit arrives at the junction far too fast to take it.
      // The travel probe stays, on a path as much as off it. It is the one that
      // catches a car which has run wide and is leaving its route, and taking it
      // out along with the aim probe cost real damage: on the roads behind a
      // 90 km/h ghost the worst damage went from 0.45 to 0.80. Inside a corridor
      // it is no longer the thing holding the car back, because a car that is
      // tracking the line has its line of travel down the middle of the gap.
      this._travelDir(_probe);
      this._clearTravel = this.clearAhead(_probe, Math.max(RUNOUT_PROBE, need));
      this._runout = this.roadRunout(RUNOUT_PROBE);
      this._drop = this.onSteep ? this._dropAhead(Math.min(60, need)) : Infinity;
    }

    // Stopping distance in what it can see. On a path that is `_pathClear`, which
    // follows the route; otherwise the straight probes above.
    // Less held in hand on open country: see _openGround.
    const open = this._openGround();
    const keep = open ? OPEN_KEEP : 7;
    const aStop = open ? this._stopAccel(aBrake * OPEN_BRAKE) : aBrake;
    const usable = Math.max(0, this._clear - keep);
    // `bold`: five stars' and the lockdown's units a way back (Officer._updateAssist), every stopping-distance limit that much
    // higher. They cannot be hurt that far back (assist.shielded), so a misjudged stop costs them time, not the car.
    const bold = this.bold || 1;
    let limit = Math.sqrt(2 * aStop * usable) * bold;
    // Each clause recorded, for the same reason drive() records its own.
    const c = this.caps;
    c.sClear = limit; c.sTravel = Infinity; c.sRunout = Infinity;
    c.sArc = Infinity; c.sBack = Infinity;

    // Stopping distance along the line of travel.
    c.sTravel = Math.sqrt(2 * aStop * Math.max(0, this._clearTravel - keep)) * bold;
    limit = Math.min(limit, c.sTravel);
    // And of a drop, as if it were a wall; and the mountain road's own bends (markRoad).
    c.sDrop = this.onSteep && this._drop < Infinity ? Math.sqrt(2 * aBrake * 0.7 * Math.max(0, this._drop - 3)) : Infinity;
    c.sBend = this.onSteep ? this.bendCap : Infinity;
    limit = Math.min(limit, c.sDrop, c.sBend);

    // How much road is left in front of us, which is the junction question:
    // arriving somewhere the carriageway ends in thirty metres means being
    // slow enough to *turn* within thirty metres, whether or not there is
    // anything solid there to hit. Open ground has no collider at all, so
    // nothing above this notices a bend with a field on the outside of it.
    if (this._runout < RUNOUT_PROBE) {
      if (this.allowOffRoad) {
        // Running out of road is not a wall for these, it is a change of
        // surface: they are allowed to go across it. What is still required is
        // arriving at a speed the verge can actually hold, so this brakes
        // toward a grass-appropriate pace rather than toward a stop. Buildings
        // and trees are somebody else's problem -- they have colliders, and
        // the travel probe above sees them.
        //
        // Arriving, and only arriving. Once the car is out on the grass the
        // road has "run out" at zero metres wherever it goes, and this became
        // a flat ceiling for as long as it stayed there: every unit held at
        // 75 km/h across open fields while the player went across them at
        // 190. "When I go off-road, the police cars suddenly slow down a
        // lot." Out there, what it can see and how hard it is turning -- both
        // already worked out on the grass's own grip -- are the limits.
        // Released once there is no road under the wheels, not once there is grass.
        // A gap between buildings, a courtyard and a car park are all paving, so a
        // unit threading one was still being held to an arriving-at-the-verge pace
        // the whole way through -- it bound a quarter of the time a car spent in a
        // gap. "When there's a tight gap the police seem to slow down loads."
        if (this._onCarriageway()) {
          const off = cornerSpeedLimit(this.offRoadArc,
            TYRE_GRASS.mu * (v.spec.offRoadGrip || 1) * this.muTrust * this.skill.grip);
          c.sRunout = Math.sqrt(off * off + 2 * aBrake * this._runout);
          limit = Math.min(limit, c.sRunout);
        }
      } else {
        c.sRunout = cornerSpeedLimit(Math.max(9, this._runout), mu);
        limit = Math.min(limit, c.sRunout);
      }
    }

    // And no faster than the corner we are turning into. Pure pursuit follows
    // an arc of radius Ld / (2 sin alpha), so that arc sets a grip limit too.
    //
    // From the turn the car has to *hold*, not from the bearing to the aim point.
    // Those are the same thing on the approach to a corner and wildly different
    // behind a car on a straight: a unit 10 m back and 3 m to one side has an alpha
    // of 17 degrees, which is a 17 m arc, which is 47 km/h -- on a straight road. 20
    // m back and 5 m across is 72. That is a lateral offset, and closing it is a
    // flick of steering followed by going straight again, not a circle the car has
    // to sit on. It was crushing their speed for the whole of every pursuit: "they
    // just cannot keep up... they cannot keep on the speed."
    //
    // The sustained turn is the angle between where this car is going and where the
    // target is going. On a straight that is zero however far across the road the
    // target sits; into a bend it is the bend, which is what the clamp is for. The
    // steering is untouched -- it still aims at the point, and the offset still gets
    // closed. Only the speed limit stops pretending the offset is a corner.
    // The corner the *target* is taking, when the caller knows it, because that is
    // the curvature a follower has to hold. The chord to the aim point is not: a
    // unit 10 m back and 3 m to one side has a 17 m chord radius, which is 47 km/h
    // on a dead straight road, and closing a lateral offset is a flick of steering
    // rather than a circle to sit on.
    //
    // Differencing this car's own travel direction against the target's course was
    // tried first and is worse, which is worth recording: a converging car's travel
    // direction already contains the convergence, so the difference reproduces the
    // chord's angle and then some. Arc binding went from 42% of the run to 52% and
    // the pack finished 288 m back instead of 154.
    const sa = Math.abs(Math.sin(alpha));
    if (sa > 0.05) {
      let radius = aimDist / (2 * sa);
      // Lifted toward the corner the target is actually on, and bounded.
      //
      // Taking the target's radius outright is better where it matters and worse
      // where it bites: at a 90 km/h ghost the pack finished 45 m back against 61
      // and the tyre usage went from 63% to 72%, but at 150 it went to 85%, the
      // pack fell to 227 m from 154, and a car was written off. The clamp was doing
      // real work up there. So the chord may be relaxed toward the target's line by
      // this much and no further, which keeps a limit in force at speed while
      // ending the nonsense at close range.
      if (this._courseRadius) {
        // And only while the target is about ahead, where the bearing to it is an offset across the road: with it round
        // a corner, at right angles, this read the 8 m turn needed as 24 and the car at 94 km/h was told 88 -- "they
        // almost can't turn far enough, and they end up crashing" (tests/wideturn.js).
        const lift = window.__oldTurn ? COURSE_LIFT : lerp(COURSE_LIFT, 1, smoothstep(0.35, 0.8, Math.abs(alpha)));
        radius = Math.max(radius, Math.min(this._courseRadius, radius * lift));
      }
      // On a route, the corner is the route's, not the chord's.
      //
      // "Build a racing line that brakes earlier and turns wider at junctions."
      // Through a junction the aim point sits on the fillet a few metres ahead,
      // so the chord to it reads as a 6-10 m circle whatever the fillet's real
      // radius, and the floor (arcFloor, 13 m) was the binding limit in 872 of
      // 1179 frames under 45 km/h on tests/turnin.js -- which is why bigger
      // fillets changed nothing. Lifting the floor everywhere (28 m) made them
      // quick through junctions and doubled the spins in a chase, because it
      // also lifted it where there was no route to say what was coming.
      //
      // Following a route there is: the radius of the path at the car is a fact,
      // and planSpeed has already braked for it from far enough back -- that is
      // the braking earlier. So the chord may be read up to the path's own radius
      // there, and no further than ROUTE_ARC_MAX.
      // Only while the car is actually on the route: one that has run wide and
      // is steering back to it is making the chord's turn, not the route's.
      // Measured from where the racing line wants it, which is up to three
      // metres off the route on purpose.
      //
      // On; `window.__routeArc = false` turns it off. tests/turnin.js: slowest
      // point 29 -> 39 km/h, exit 4.99 -> 4.6 s, no contact. It was first kept
      // off for a write-off at 150 km/h in two keepup.js runs -- both of which
      // turned out to be the rig's ghost driving head-on into the unit, which
      // nothing can stop. With the spin guard it is the best chase measured.
      // See the README.
      if (onPath && this.hasPath && window.__routeArc !== false
        && Math.abs((this.crossTrack || 0) - (this.lineOffset || 0)) < ROUTE_ARC_ON) {
        const pr = this._pathRadiusHere();
        if (pr > radius) radius = Math.min(pr, ROUTE_ARC_MAX);
      }
      c.sArc = cornerSpeedLimit(Math.max(this.arcFloor, radius), mu);
      limit = Math.min(limit, c.sArc);
    }

    // ...except that the sine is the same at 170 degrees as it is at 10, and
    // the arc through a point *behind* the car is a huge circle the car has no
    // room to drive. So the one case that needed slowing most got no limit at
    // all: a unit asked to turn round -- pointing up a side street with the
    // suspect going past the end of it -- charged at the turn flat out and put
    // itself into the building on the far side. Every run of the U-turn case in
    // tests/sidestreet.js hit something, the worst at 14 m/s.
    //
    // Past a right angle there is no arc worth the name. The car has to come
    // round, and it can only do that at a speed its own turning circle fits,
    // so this asks for the tightest turn it believes in and lets the ordinary
    // braking get it there. "Turn slightly the other way first to get a bigger
    // circle" is the other half of the answer and belongs to the steering; this
    // is the half that stops it arriving too fast to turn at all.
    if (!this.noTurnBack && Math.abs(alpha) > TURN_BACK) {
      c.sBack = cornerSpeedLimit(this.arcFloor, mu) * TURN_BACK_EASE;
      // No room to come round in one: all but stopped, for _turnRound to do it in three. At 4 m/s on full lock a patrol car wants 15 m
      // of width, and the Carn Road and its verge are 20 with the car already over to one side.
      if (this.onSteep) {
        this._swingT = (this._swingT || 0) - 1;
        if (this._swingT <= 0) { this._swingT = 12; this._noSwing = this._swingBlocked(alpha > 0 ? 1 : -1, Math.abs(alpha) - TR_DONE); }
        c.sBack = Math.min(c.sBack, this._noSwing ? 1.5 : STEEP_TURN);
      }
      limit = Math.min(limit, c.sBack);
    }
    return limit;
  }

  /**
   * Find a way through, rather than a reason to stop.
   *
   * Sweeps a fan of headings either side of where the car wants to go and
   * picks the one that actually gets somewhere: mostly clear, mostly toward
   * the goal. This is what a driver does when the direct line is blocked --
   * look for the gap and take it -- and it is the difference between arriving
   * and giving up.
   *
   * Returns { x, z } a point to aim at, and sets `gapClear` to how far that
   * heading runs before anything is in the way. A short `gapClear` in every
   * direction is the genuine "boxed in" case and the only one worth abandoning.
   */
  pickGap(wantX, wantZ, reach) {
    const v = this.v;
    const hw = this.squeezeWidth;

    let dx = wantX - v.position.x, dz = wantZ - v.position.z;
    const goalDist = Math.hypot(dx, dz) || 1;
    dx /= goalDist; dz /= goalDist;
    const span = Math.min(reach, goalDist);

    _origin.copy(v.position).addScaledVector(v.forward, v.spec.dims.l * 0.45);
    _origin.y += 0.5;

    let bestScore = -Infinity, bestAng = 0, bestClear = 0;
    // Widest deviation worth taking. Beyond about eighty degrees the car is no
    // longer heading for the target at all, and would be better reversing.
    for (const ang of GAP_FAN) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      _probe.set(dx * ca - dz * sa, 0, dx * sa + dz * ca);
      const clear = sweepBox(v.world, _origin, _probe, span, RAY_GROUNDS, v.body, hw);

      // Score by *progress*, not by openness. How far this heading actually
      // carries the car toward the goal is `clear * cos(deviation)` -- so a
      // long run that points away scores nothing, and a short run straight at
      // the target beats a wide detour. Scoring openness alone made units
      // wander off down whichever direction happened to be emptiest, which is
      // how a courtyard entrance got ignored in favour of open road behind.
      const heading = Math.atan2(v.forward.x, v.forward.z);
      const want = Math.atan2(_probe.x, _probe.z);
      const swing = Math.abs(angleDelta(heading, want));
      const score = clear * Math.cos(ang) - swing * 4;
      if (score > bestScore) {
        bestScore = score; bestAng = ang; bestClear = clear;
      }
    }

    this.gapClear = bestClear;
    this.gapAngle = bestAng;

    const ca = Math.cos(bestAng), sa = Math.sin(bestAng);
    const gx = dx * ca - dz * sa, gz = dx * sa + dz * ca;
    // Aim into the gap rather than at its far end, so the car keeps steering
    // as the geometry opens up.
    const reachTo = Math.min(bestClear * 0.85, span);
    return { x: v.position.x + gx * reachTo, z: v.position.z + gz * reachTo };
  }

  /**
   * A line *through* the clutter, two moves deep.
   *
   * `pickGap` asks one question -- which way is open right now -- and that is
   * enough to get round a building but not enough to cross a wood. A heading
   * that is open for thirty metres and then closes is indistinguishable, at
   * depth one, from one that is open all the way; the car commits to it,
   * arrives at the dead end, and either stops or is already too fast to do
   * anything about the trunk in front of it. That is the difference between a
   * driver threading trees, who is looking three gaps ahead and setting the
   * car up for the third one now, and a reflex.
   *
   * So each candidate heading is followed by a second leg from where it would
   * end, aimed back at the goal, and scored on how much of the way to the goal
   * the pair of them actually covers. A gap that leads somewhere beats a gap
   * that is merely wider.
   *
   * Returns { x, z, clear } -- a point to aim at and how far the plan holds --
   * or null when the straight line is already clear, which is most of the time
   * and costs one sweep to find out.
   */
  /**
   * Pick a way through by driving it first.
   *
   * Everything else in here is reactive: it asks "what should I do this
   * instant" and answers from whatever is nearest. That is why a unit clears
   * one tree and goes straight into the next -- having steered away from the
   * first it is committed to a line with the second in it, and it never looked.
   * `planThrough` is a step up and still not enough, because its legs are
   * straight lines from where the car is standing: it never asks whether the
   * car could actually turn onto one.
   *
   * This drives the candidates instead. For each of a fan of steering choices
   * it runs the car forward on a bicycle model -- real wheelbase, real
   * available lock, so a line it cannot take is never offered -- and sweeps the
   * body along the result. What comes back is the one that survives longest,
   * stays on tarmac and ends up nearest the goal.
   *
   * Three things fall out of the same mechanism. A path through two trees is
   * found because the whole path is tested, not the first gap in it. The
   * footway stops being free, because surface is a cost along the way rather
   * than a yes-or-no about where the wheels are now. And a corner is entered
   * at a speed the chosen line can hold, because the line is known before the
   * speed is chosen rather than after.
   *
   * Returns { x, z, clear, cap } -- a point to aim at, how far the plan runs
   * before anything is in the way, and the speed that plan can be taken at --
   * or null when it has nothing better to offer than the caller's own aim.
   */
  planTrajectory(goalX, goalZ, dt) {
    const v = this.v;
    const sim = v.sim;
    this.planTimer = (this.planTimer || 0) - dt;
    if (this.planTimer > 0 && this._plan) return this._plan;
    this.planTimer = PLAN_EVERY;

    const speed = Math.max(v.speed, 6);
    const horizon = clamp(1.3 + speed * 0.055, 1.5, 2.9);
    const step = horizon / PLAN_STEPS;
    const lock = Math.max(0.04, v.steerLimit || v.spec.steering.maxAngle);
    const hw = this.squeezeWidth;

    let gx = goalX - v.position.x, gz = goalZ - v.position.z;
    const goalDist = Math.hypot(gx, gz) || 1;
    gx /= goalDist; gz /= goalDist;

    const h0 = Math.atan2(v.forward.x, v.forward.z);
    let best = null;

    for (const frac of PLAN_FAN) {
      // The steering this candidate holds, as a fraction of the lock the car
      // actually has at this speed. Anything outside that is a path it cannot
      // drive, and offering it is how a planner talks a car into a wall.
      const delta = frac * lock;
      const yawRate = (speed * Math.tan(delta)) / v.spec.wheelbase;

      let x = v.position.x, z = v.position.z, h = h0;
      let ran = 0, blocked = false, surfaceCost = 0;
      const path = [];
      _origin.set(x, v.position.y + 0.5, z).addScaledVector(v.forward, v.spec.dims.l * 0.45);

      for (let i = 0; i < PLAN_STEPS && !blocked; i++) {
        const nh = h + yawRate * step;
        const nx = x + Math.sin((h + nh) * 0.5) * speed * step;
        const nz = z + Math.cos((h + nh) * 0.5) * speed * step;

        const segX = nx - x, segZ = nz - z;
        const segLen = Math.hypot(segX, segZ) || 1e-3;
        _probe.set(segX / segLen, 0, segZ / segLen);
        _plan.set(x, v.position.y + 0.5, z);
        if (i === 0) _plan.copy(_origin);
        const toi = sweepBox(v.world, _plan, _probe, segLen, RAY_GROUNDS, v.body, hw);
        if (toi < segLen - 0.2) { ran += Math.max(0, toi); blocked = true; break; }
        ran += segLen;

        // What it would be driving on. Grass is slow and loose; the footway is
        // neither, which is exactly why units took to living on it -- so it
        // costs more than the grass does, not less.
        if (sim && sim.surfaceAt) {
          const surf = sim.surfaceAt(nx, nz);
          if (surf === 0) surfaceCost += PLAN_GRASS_COST;
          else if (surf === 2) surfaceCost += PLAN_PAVED_COST;
        }

        x = nx; z = nz; h = nh;
        path.push({ x, z, at: ran });
      }

      // How much nearer the goal this ends up, and how straight it was.
      const endDist = Math.hypot(goalX - x, goalZ - z);
      const gained = goalDist - endDist;
      const swing = Math.abs(frac);
      const score = ran * 1.0
        + gained * 1.6
        - surfaceCost
        - swing * PLAN_SWING_COST
        - (blocked ? PLAN_BLOCKED_COST : 0);

      if (!best || score > best.score) {
        best = { score, x, z, ran, blocked, frac, surfaceCost, path };
      }
    }

    if (!best) { this._plan = null; return null; }

    // Aim at a point that is actually *on* the planned path, at the lookahead.
    //
    // The first version interpolated from the car toward the plan's far end,
    // which is a chord across the arc -- so the car was steered at a line the
    // plan never proposed, cutting the corner of the very thing the plan went
    // round. Measured in the wood that was worse than having no planner at
    // all: seven contacts against five.
    // How far along the plan to aim. Settable, because this is the lever on the
    // pure-pursuit cornering limit, which tests/weave.js shows is the single
    // biggest thing stopping units threading a gap -- the binding speed limit
    // for a quarter to a half of every frame. That limit is the grip needed for
    // an arc of radius Ld / (2 sin alpha), and on a weaving path a near aim
    // point sits right out to one side, so alpha is large, the radius comes out
    // tiny and the limit collapses. Looking further along the same path is the
    // textbook answer: alpha falls, the radius grows, and the limit stops
    // binding without anything being taken away from it.
    const look = clamp(8 + speed * this.planLook, 10, this.planLookMax);
    let aim = best.path.length ? best.path[best.path.length - 1] : { x: best.x, z: best.z };
    for (const pt of best.path) {
      if (pt.at >= look) { aim = pt; break; }
    }
    this._plan = {
      x: aim.x,
      z: aim.z,
      clear: best.ran,
      cap: best.blocked
        ? Math.max(PLAN_MIN_CAP, Math.sqrt(2 * this._stopAccel(this._mu() * 9.81 * 0.85) * Math.max(0, best.ran - 6)))
        : Infinity,
    };
    return this._plan;
  }

  planThrough(goalX, goalZ, reach) {
    const v = this.v;
    const hw = this.squeezeWidth;

    let dx = goalX - v.position.x, dz = goalZ - v.position.z;
    const goalDist = Math.hypot(dx, dz) || 1;
    dx /= goalDist; dz /= goalDist;
    const span = Math.min(reach, goalDist);

    _origin.copy(v.position).addScaledVector(v.forward, v.spec.dims.l * 0.45);
    _origin.y += 0.5;

    // Nothing in the way: no plan needed, and the caller keeps its own aim.
    _probe.set(dx, 0, dz);
    const straight = sweepBox(v.world, _origin, _probe, span, RAY_GROUNDS, v.body, hw);
    if (straight >= span - 0.5) { this.planClear = span; this.planCap = Infinity; return null; }

    const heading = Math.atan2(v.forward.x, v.forward.z);
    let best = null;
    for (const ang of GAP_FAN) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const gx = dx * ca - dz * sa, gz = dx * sa + dz * ca;
      _probe.set(gx, 0, gz);
      const c1 = sweepBox(v.world, _origin, _probe, span, RAY_GROUNDS, v.body, hw);
      // A leg has to be worth taking. Anything shorter than a car length and a
      // bit is a gap the car is already in, not a way through.
      if (c1 < 7) continue;

      const leg1 = Math.min(c1 - 1.5, span);
      const px = _origin.x + gx * leg1, pz = _origin.z + gz * leg1;

      // From there, back toward the goal.
      let qx = goalX - px, qz = goalZ - pz;
      const left = Math.hypot(qx, qz) || 1;
      qx /= left; qz /= left;
      _plan.set(px, _origin.y, pz);
      _probe.set(qx, 0, qz);
      const c2 = sweepBox(v.world, _plan, _probe, Math.min(reach, left), RAY_GROUNDS, v.body, hw);

      // How much of the way to the goal the pair of legs covers, measured
      // along the line to it -- a long run that points away is worth nothing.
      const gain1 = leg1 * (gx * dx + gz * dz);
      const gain2 = Math.min(c2, left) * ((qx * dx + qz * dz));
      // Swing costs, because a car that is always turning never gets going.
      const swing = Math.abs(angleDelta(heading, Math.atan2(gx, gz)));
      const score = gain1 + gain2 * 0.7 - swing * 6;
      if (!best || score > best.score) {
        best = { score, gx, gz, leg1, clear: leg1 + Math.min(c2, left) };
      }
    }

    if (!best) { this.planClear = straight; this.planCap = Infinity; return null; }
    this.planClear = best.clear;
    // And the speed that turn can be taken at.
    //
    // This is the piece that was missing, and it is what "they keep
    // misjudging how much they can turn" is: the car slowed for the obstacle
    // in front of it, not for the *manoeuvre* it was about to have to make.
    // A gap forty metres away that needs twenty-five degrees of swing is an
    // arc of about fifty metres' radius, and there is a speed that arc can be
    // driven at. Below that and the car threads it; above it the car arrives
    // pointing at the trunk beside the gap, which is what you see.
    const swingTo = Math.abs(angleDelta(heading, Math.atan2(best.gx, best.gz)));
    const sinS = Math.abs(Math.sin(swingTo));
    // Floored: a plan is a line to take, never a reason to stop dead. With no
    // wheels on the ground -- which happens in a wood, over a root or coming
    // off a kerb -- the grip term reads zero and this asked for a standstill
    // in the middle of the trees, which is both wrong and a good way to be
    // rear-ended by the car behind. Stopping, when it is called for, is the
    // speed limiter's job and it has better information.
    const cap = sinS > 0.04
      ? cornerSpeedLimit(Math.max(this.arcFloor, best.leg1 / (2 * sinS)), Math.max(0.35, this._mu()))
      : Infinity;
    this.planCap = Math.max(cap, 7);
    // Aimed into the first leg rather than at its end, so the car keeps
    // steering as the geometry opens up -- the same reason pickGap does it.
    const aimAt = Math.max(6, best.leg1 * 0.8);
    return {
      x: v.position.x + best.gx * aimAt,
      z: v.position.z + best.gz * aimAt,
      clear: best.clear,
    };
  }

  /**
   * Half the car's width, plus the margin a driver would want before
   * committing to a gap at speed. Every lateral check goes through this so
   * they are all sized off the actual car -- a probe wider than the car makes
   * it refuse gaps it would sail through, and a probe narrower than the car
   * makes it clip the ones it takes.
   */
  get halfWidth() {
    return this.v.spec.dims.w * 0.5 + 0.10;
  }

  /**
   * How wide this car considers itself when it is deciding whether to go for a
   * gap: narrower than it really is, on purpose.
   *
   * "They don't seem to know they can fit through tiny gaps, even if they hit the
   * sides. I'll shoot between two buildings, but I'll slide slightly, so I end up
   * hitting the side of the building and bouncing off and keep going."
   *
   * Every probe that looks for a way through swept the car's real footprint plus
   * a margin, so a gap a hand's breadth too narrow read as a wall and the unit
   * went round -- while the player goes through it, clips the brickwork and
   * carries on. The scrape is not the disaster the sweep treats it as: units on
   * their way in are shielded precisely so that a knock costs them time rather
   * than their chase.
   *
   * So for *deciding where to go* a unit believes it is this much narrower, and
   * will commit to a gap it cannot quite clear. The real collision still happens,
   * which is the point -- it bounces off and keeps going.
   *
   * Only for deciding where to go. It was first applied to every probe in this
   * file, including the ones that brake for scenery and steer away from it, and
   * that is not being brave about a gap -- it is a car that has stopped believing
   * its own width while deciding whether it is about to hit a building. "They keep
   * on crashing." Measured on the roads behind a 150 km/h ghost, with the car's
   * true width there were ten contacts, none of them hard and nothing written off;
   * at 0.8 across every probe there were 23, two hard, and a unit destroyed.
   *
   * `pickGap`, `planTrajectory` and `planThrough` choose a line and use this.
   * `clearAhead`, `_avoidScenery` and `_pathClear` decide whether to brake or
   * steer, and use the real figure.
   */
  get squeezeWidth() {
    return this.halfWidth * this.squeeze;
  }

  /** Unit vector along the way the car is actually moving. */
  _travelDir(out) {
    const v = this.v;
    if (v.speed > 2.5) {
      out.set(v.linvel.x / v.speed, 0, v.linvel.z / v.speed);
      if (out.lengthSq() > 0.25) return out.normalize();
    }
    return out.copy(v.forward);
  }

  /**
   * How far the car can carry on along its current trajectory before it runs
   * out of road.
   *
   * Walks the surface raster rather than casting rays, because the thing being
   * looked for is the absence of carriageway, not the presence of an obstacle
   * -- and the two are not the same. A bend with a field on the outside of it
   * has nothing solid anywhere near it, so every collider-based check says the
   * way ahead is completely clear right up until the car is in the field.
   *
   * The probe follows an *arc*, not a straight line, curving at whatever rate
   * the car is turning at right now. That distinction is the whole value of
   * it: probed straight, a car correctly following a bend is forever about to
   * leave the road, and on the town map the check fired 84% of the time and
   * simply became a speed limit. Along the arc, a car that is turning enough
   * to make the bend sees clear road, and a car that is not sees the field it
   * is about to arrive in -- which is exactly the difference between making a
   * junction and going straight on at it.
   */
  roadRunout(maxDist) {
    const v = this.v;
    const sim = v.sim;
    if (!sim || !sim.surfaceAt) return maxDist;

    this._travelDir(_run);
    let hx = _run.x, hz = _run.z;
    const nose = v.spec.dims.l * 0.5;
    let x = v.position.x + hx * nose;
    let z = v.position.z + hz * nose;

    // Curvature of the current trajectory, radians per metre, clamped to a
    // radius no tighter than the car could actually hold.
    const k = v.speed > 3
      ? clamp(v.yawRate / v.speed, -1 / 8, 1 / 8)
      : 0;
    const a = k * RUNOUT_STEP;
    const ca = Math.cos(a), sa = Math.sin(a);

    for (let d = 0; d <= maxDist; d += RUNOUT_STEP) {
      if (sim.surfaceAt(x, z) === 0) return d;
      x += hx * RUNOUT_STEP;
      z += hz * RUNOUT_STEP;
      const nx = hx * ca - hz * sa;
      hz = hx * sa + hz * ca;
      hx = nx;
    }
    return maxDist;
  }

  /**
   * A three-point turn, or as many points as it takes.
   *
   * "It could literally have just turned around." With the target behind it in
   * a yard too tight to swing round in, a unit had two things it knew how to do:
   * drive forward on full lock, which meets the wall before the nose comes
   * round, and the stall recovery, which reverses on a timer in whatever
   * direction the steering happens to point and then hands back to the first.
   * Neither is a turn. Traced on tests/estate.js, a car in a back yard with the
   * target behind it wandered for twenty seconds and finished further away.
   *
   * So when the goal is more than TR_START off the nose, the car is all but
   * stopped and the forward U-turn on full lock would hit something, it does
   * what a driver does: forward on full lock toward the goal side until there
   * is TR_GAP left in front, back on the opposite lock until there is TR_GAP
   * left behind, and again, until the rest of the turn can be driven forward
   * without meeting anything -- at which point ordinary driving takes over with
   * a line it can actually take.
   * Each leg is also cut off at TR_LEG metres, and the whole thing at TR_TIME,
   * after which it gives up and leaves the stall recovery to it.
   *
   * `goal` is where the car is really trying to get to. The aim it is steering
   * at may be a gap or a planned arc, which is in front of it by construction
   * and never says "turn round".
   *
   * Returns controls while it is turning, null otherwise.
   */
  _turnRound(goal, dt, opts) {
    const v = this.v;
    const tr = this.turnRoundState;
    if (opts.holdStill || opts.noTurnRound || this.reverseTimer > 0 || window.__noTurnRound) {
      this.turnRoundState = null;
      return null;
    }
    const heading = Math.atan2(v.forward.x, v.forward.z);
    const gx = goal.x - v.position.x, gz = goal.z - v.position.z;
    const alpha = angleDelta(heading, Math.atan2(gx, gz));
    const far = Math.hypot(gx, gz);

    if (!tr) {
      this._trCool = (this._trCool || 0) - dt;
      if (this._trCool > 0 || v.speed > 3 || Math.abs(alpha) < TR_START || far < 10) return null;
      // Four times a second is plenty to notice a car wants to turn round.
      this._trCheck = (this._trCheck || 0) - dt;
      if (this._trCheck > 0) return null;
      this._trCheck = 0.25;
      const side = alpha >= 0 ? 1 : -1;
      if (!this._swingBlocked(side, Math.abs(alpha) - TR_DONE)) return null;
      this.turnRoundState = {
        phase: 'fwd', side, legs: 0, t: 0,
        from: { x: v.position.x, z: v.position.z },
      };
      Driver.turnStats.started++;
      return this._turnRound(goal, 0, opts);
    }

    tr.t += dt;
    this.stuckTimer = 0;
    // Done when it is pointing the right way -- or near enough that the rest of
    // the turn can be driven forwards without meeting anything. Within TR_DONE
    // alone was tried first and left a car fifty degrees off with a wall five
    // metres in front, which it then drove into.
    const a = Math.abs(alpha);
    tr.doneCheck = (tr.doneCheck || 0) - dt;
    let done = a < TR_ALIGNED;
    if (!done && a < TR_DONE && tr.doneCheck <= 0 && Math.abs(v.forwardSpeed) < 2.5) {
      tr.doneCheck = 0.2;
      done = !this._swingBlocked(alpha >= 0 ? 1 : -1, a);
    }
    if (done) {
      this.turnRoundState = null;
      this.shoveTimer = 0;
      Driver.turnStats.done++;
      return null;
    }
    if (tr.t > TR_TIME || tr.legs > TR_LEGS) {
      this.turnRoundState = null;
      this._trCool = 4;
      Driver.turnStats.gaveUp++;
      return null;
    }

    const moved = Math.hypot(v.position.x - tr.from.x, v.position.z - tr.from.z);
    const out = this.out;
    out.handbrake = 0;
    if (tr.phase === 'fwd') {
      // Full lock toward the goal side; creep, because the point is the swing.
      out.steer = tr.side;
      const room = Math.min(this.clearAhead(v.forward, 4), this._groundRuns(4));
      if ((room < TR_GAP || moved > TR_LEG) && tr.t > 0.3) {
        tr.phase = 'back'; tr.legs++; tr.from = { x: v.position.x, z: v.position.z };
      }
      const fwd = v.forwardSpeed;
      out.throttle = fwd < TR_SPEED ? 0.6 : 0;
      out.brake = fwd > TR_SPEED * 1.3 ? 0.4 : 0;
    } else {
      // Backing up swings the nose the other way, so the lock is opposite.
      out.steer = -tr.side;
      const room = Math.min(this._clearBehind(4), this._groundRuns(4, -1));
      if ((room < TR_GAP || moved > TR_LEG) && tr.t > 0.3) {
        tr.phase = 'fwd'; tr.legs++; tr.from = { x: v.position.x, z: v.position.z };
      }
      // The brake is reverse once the car has stopped (see Vehicle's gearbox).
      out.throttle = 0;
      out.brake = -v.forwardSpeed < TR_SPEED ? 0.8 : 0;
    }
    return out;
  }

  /**
   * Would swinging round forward on full lock toward `side`, through `angle`
   * radians, hit anything? The bicycle-model arc the car actually drives at
   * walking pace, swept a metre at a time from the front bumper.
   */
  _swingBlocked(side, angle) {
    const v = this.v;
    const lock = v.spec.steering.maxAngle;
    // (On a mountain road the circle it really drives, lock still coming on and all: 4 m by the sum, nearer 7 on the road.)
    const R = v.spec.wheelbase / Math.tan(lock) * (this.onSteep ? 1.7 : 1);
    const steps = Math.min(30, Math.ceil(R * Math.max(0.2, angle)));
    let h = Math.atan2(v.forward.x, v.forward.z);
    let x = v.position.x, z = v.position.z;
    const nose = v.spec.dims.l * 0.45;
    for (let i = 0; i < steps; i++) {
      const nh = h + side / R;
      const nx = x + Math.sin((h + nh) * 0.5);
      const nz = z + Math.cos((h + nh) * 0.5);
      _plan.set(x + Math.sin(h) * nose, v.position.y + 0.5, z + Math.cos(h) * nose);
      _probe.set(nx - x, 0, nz - z).normalize();
      const toi = sweepBox(v.world, _plan, _probe, 1, this._seesGround, v.body, this.halfWidth);
      if (toi < 0.95) return true;
      // Nor over the edge, on a mountain road.
      if (this.onSteep && v.sim.terrainAt) {
        const ex = nx + Math.sin(nh) * nose, ez = nz + Math.cos(nh) * nose, fall = 0.6 + Math.hypot(ex - v.position.x, ez - v.position.z) * 0.2;
        if (Math.abs(v.sim.terrainAt(ex, ez) - v.sim.terrainAt(v.position.x, v.position.z)) > fall) return true;
      }
      x = nx; z = nz; h = nh;
    }
    return false;
  }

  /**
   * Drive a plan from ai/localplan.js: forward and reverse legs in turn.
   *
   * Forward legs go through driveTo, so every speed clamp and the stall
   * recovery still stand behind them; reverse legs are steered here, by pure
   * pursuit run backwards. Slows into each change of direction. Returns
   * controls, or null when the plan is finished (`lp.done`), the car has
   * strayed off it (`lp.lost`) or something is in the way (`lp.blocked`) --
   * all three mean "plan again".
   */
  followLocal(lp, speed, dt) {
    const v = this.v;
    const pts = lp.pts;
    if (lp.i === undefined) lp.i = 0;
    for (let guard = 0; guard < 4; guard++) {
      const dirNow = pts[lp.i].dir;
      let segEnd = lp.i;
      while (segEnd + 1 < pts.length && pts[segEnd + 1].dir === dirNow) segEnd++;

      // Where on this leg the car is.
      let best = lp.i, bd = Infinity;
      for (let k = lp.i; k <= Math.min(segEnd, lp.i + 20); k++) {
        const d = Math.hypot(pts[k].x - v.position.x, pts[k].z - v.position.z);
        if (d < bd) { bd = d; best = k; }
      }
      lp.i = best;
      if (bd > 3) { lp.lost = true; return null; }

      const end = pts[segEnd];
      const ex = end.x - v.position.x, ez = end.z - v.position.z;
      const toEnd = Math.hypot(ex, ez);
      // Past the end of the leg, measured the way the car is going.
      const ahead = (ex * v.forward.x + ez * v.forward.z) * dirNow;
      if (toEnd < 0.7 || (ahead < 0 && toEnd < 2.5)) {
        if (segEnd >= pts.length - 1) { lp.done = true; return null; }
        lp.i = segEnd + 1;
        continue;
      }

      let remain = 0;
      for (let k = lp.i; k < segEnd; k++) {
        remain += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
      }
      const look = dirNow > 0 ? clamp(2.5 + v.speed * 0.5, 2.5, 7) : 2.5;
      let k = lp.i, acc = 0;
      while (k < segEnd && acc < look) {
        acc += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
        k++;
      }
      const aim = pts[k];
      let sp = speed;
      // Into a change of direction, or the end of the plan, at a stop.
      if (segEnd < pts.length - 1) sp = Math.min(sp, 0.6 + Math.sqrt(2 * 2.5 * Math.max(0, remain - 0.4)));

      if (dirNow > 0) {
        this._pureSteer = true;
        this.localStalled = false;
        const c = this.driveTo(aim, sp, dt, { noTurnRound: true, noUnstick: true, allowHandbrake: false });
        this._pureSteer = false;
        if (this.localStalled) { this.localStalled = false; lp.blocked = true; }
        return c;
      }

      // Reverse: steer the tail at the aim point. Backing up with left lock
      // swings the car's direction of travel right, hence the minus.
      const out = this.out;
      const bx = aim.x - v.position.x, bz = aim.z - v.position.z;
      const dist = Math.hypot(bx, bz) || 1e-3;
      const back = Math.atan2(-v.forward.x, -v.forward.z);
      const err = angleDelta(back, Math.atan2(bx, bz));
      const delta = -Math.atan2(2 * v.spec.wheelbase * Math.sin(err), Math.max(dist, 2));
      const maxA = Math.max(0.03, v.steerLimit || v.spec.steering.maxAngle);
      out.steer = clamp(delta / maxA, -1, 1);
      out.handbrake = 0;
      out.throttle = 0;
      if (this._clearBehind(2.5) < 0.5) {
        lp.blocked = true;
        return null;
      }
      // The brake is reverse once stopped -- see Vehicle's gearbox.
      out.brake = -v.forwardSpeed < Math.min(LP_REVERSE, sp) ? 0.8 : 0;
      this.stuckTimer = 0;
      return out;
    }
    lp.done = true;
    return null;
  }

  /**
   * The corner of Haldon Vale's parked tractor and trailer to go by, when the
   * line to `aim` runs through it; null when it does not.
   *
   * "There's a tractor with a trailer ... and it never moves ... the police
   * cars don't know it's there ... the police cars just hit it." They did see
   * it, at 33 m, and braked; but it is 12 m of wall with the target behind it,
   * so the sweeps said stop and nothing said which way round -- a car stopped
   * against it and stayed, or shoved it along. So it is told the thing's shape,
   * asked of the body each time because a car can still move it, and goes by
   * the corner that makes the shortest way, from as far off as it matters.
   */
  _roundParked(aim) {
    const v = this.v;
    const map = v.world.__map;
    const rig = map && map.life && map.life.parked;
    if (!rig) return null;
    const { body, span } = rig.userData;
    const t = body.translation();
    const cx = v.position.x - t.x, cz = v.position.z - t.z;
    if (cx * cx + cz * cz > PARKED_LOOK * PARKED_LOOK) return null;
    const r = body.rotation();
    const yaw = 2 * Math.atan2(r.y, r.w), ca = Math.cos(yaw), sa = Math.sin(yaw);
    // Into the rig's own frame, its length along z.
    const ax = aim.x - t.x, az = aim.z - t.z;
    const fx = cx * ca - cz * sa, fz = cx * sa + cz * ca;
    const gx = ax * ca - az * sa, gz = ax * sa + az * ca;
    const hit = (m, x0, z0, x1, z1) => segmentHitsBox(x0, z0, x1, z1, span.hx + m, span.z0 - m, span.z1 + m);
    if (!hit(this.halfWidth + PARKED_TRIGGER, fx, fz, gx, gz)) { this._parkedCorner = -1; return null; }
    const wx = span.hx + this.halfWidth + PARKED_ROOM;
    const z0 = span.z0 - this.halfWidth - PARKED_ROOM, z1 = span.z1 + this.halfWidth + PARKED_ROOM;
    let best = -1, bestCost = Infinity, bx = 0, bz = 0;
    for (let i = 0; i < 4; i++) {
      const x = i & 1 ? wx : -wx, z = i & 2 ? z1 : z0;
      // Not one on the far side, through the thing itself.
      if (hit(this.halfWidth + 0.2, fx, fz, x, z)) continue;
      let cost = Math.hypot(x - fx, z - fz) + Math.hypot(gx - x, gz - z);
      if (hit(this.halfWidth + PARKED_TRIGGER, x, z, gx, gz)) cost += PARKED_ROOM + span.z1 - span.z0;
      // Keep to the one chosen unless another is really shorter: with the target
      // dead behind the middle of it, the two ways round come out the same.
      if (i === this._parkedCorner) cost -= 6;
      if (cost < bestCost) { bestCost = cost; best = i; bx = x; bz = z; }
    }
    if (best < 0) return null;
    this._parkedCorner = best;
    return { x: t.x + bx * ca + bz * sa, z: t.z - bx * sa + bz * ca };
  }

  /** Clear road straight behind the rear bumper, as clearAhead is in front. */
  _clearBehind(maxDist) {
    const v = this.v;
    _origin.copy(v.position).addScaledVector(v.forward, -v.spec.dims.l * 0.5);
    _origin.y += 0.6;
    _probe.copy(v.forward).negate();
    return sweepBox(v.world, _origin, _probe, maxDist, this._seesGround, v.body, this.halfWidth);
  }

  /**
   * Drive toward a world point. This is the only steering primitive in the
   * game; pursuit, intercept and PIT all reduce to a point and a speed.
   */
  steerToward(x, z, dt) {
    const v = this.v;
    const skill = this.skill;

    const dx = x - v.position.x;
    const dz = z - v.position.z;
    const distance = Math.hypot(dx, dz) || 1e-3;

    const noseHeading = Math.atan2(v.forward.x, v.forward.z);
    const targetHeading = Math.atan2(dx, dz);
    const alpha = angleDelta(noseHeading, targetHeading);

    // Pure pursuit: the steering angle that puts the car on an arc through the
    // aim point. Lookahead grows with speed or the car saws at motorway pace.
    const Ld = clamp(distance, 5, clamp(5 + v.speed * 0.62 * skill.look, 6, 40));
    let deltaRad = Math.atan2(2 * v.spec.wheelbase * Math.sin(alpha), Ld);

    // Counter-steer. v.slipAngleBody is positive when the car is travelling to
    // its own left, i.e. the rear has stepped out to the left, and the correct
    // response is to steer left -- the same sign.
    deltaRad += v.slipAngleBody * skill.counter * smoothstep(6, 14, v.speed);
    // A little yaw damping stops good drivers from oscillating.
    deltaRad -= v.yawRate * 0.10 * skill.counter;
    // Lane keeping. Pure pursuit alone leaves a standing cross-track error
    // through curves -- the car tracks a chord inside the bend rather than the
    // lane. This pulls it back onto the line, scaled down with speed so it
    // does not become a twitch at motorway pace.
    // A unit allowed off the carriageway keeps far less of it: lane keeping is
    // precisely the term that stops a car cutting a corner, and cutting the
    // corner is the point. Enough is left to stop it wandering.
    if (this._laneKeep) {
      // How hard to pull back onto the line depends on how much room there is to
      // be off it.
      //
      // This used to be a flat 0.14 for anything allowed off the carriageway,
      // which is every pursuing unit, against 0.55 for a patrol car keeping its
      // lane. On a fifteen-metre street that is right -- a unit in a hurry is
      // allowed the whole road and should not be fighting the centreline. In a
      // six-metre gap between two houses it is hopeless: the car tracks loosely,
      // clips the brickwork, and the route it was given is clear only if it is
      // actually driven. Measured in tests/gap.js, a unit sent through twenty
      // verified gaps got out the far side of eight and hit something nine times.
      //
      // So it scales with the width of whatever is being driven down. Wide road,
      // slack as before; corridor, hold the line.
      const pull = this.allowOffRoad
        ? lerp(0.62, 0.14, clamp01((this._room - 7) / 8))
        : 0.55;
      // Not toward the route line, but toward where on it this driver wants to
      // be -- which through a corner is not the middle. See _raceLine.
      deltaRad -= Math.atan2((this.crossTrack - this.lineOffset) * pull, v.speed + 4);
    }

    // Lateral bias injected by collision avoidance, and by scenery the car is
    // about to touch. The scenery term is deliberately the stronger of the
    // two: hitting a building ends a unit's chase, being untidy around another
    // car does not.
    // Not the scenery push while driving a local plan: the plan has already
    // been checked against the scenery with the car's real footprint, and in a
    // tight yard the push only shoves the car off the line it was given.
    // Nor much of it on the motorway: it pushed for the roomier side, which at a slip road is the mouth of it.
    // Nor on its own lane in Saltmouth's old town (RoadGraph.holdLane): the route is clear of every wall, and the house on the inside of
    // a bend shoved a patrol car 20 degrees the other way, over the kerb on the outside. `window.__oldBeat` as it was.
    const onLane = this.laneHeld && this._laneKeep && !this.allowOffRoad && this.hasPath && Math.abs(this.crossTrack) < 3;
    deltaRad += this.avoidBias + (this._pureSteer ? 0 : this.wallBias * (this._mw || onLane ? 0.2 : 1));

    // Scale against the lock currently available, not the absolute maximum.
    // The car limits steering by speed, so normalising by maxAngle would make
    // every command a fraction of what the driver actually asked for, and the
    // unit would quietly run wide out of every corner.
    const maxAngle = Math.max(0.03, v.steerLimit || v.spec.steering.maxAngle);

    // Keep something in hand at speed.
    //
    // `steerLimit` is already the grip-limited lock with the spec's overshoot
    // built into it, so a command of 1 is asking for rather more than the
    // tyres have. At low speed that is wanted -- it is how a car gets round a
    // tight junction -- but at pace it means a unit routinely sits at the very
    // edge with nothing left for a kerb, a verge or another car, and the first
    // disturbance takes the back end away. Measured in pursuit, 13% of frames
    // above 80 km/h were at full lock.
    //
    // "They turn too much, a little bit, and then completely lose control...
    // they don't need to overcorrect. As long as they stay roughly on me."
    // Exactly so: a few degrees off line costs nothing, and the recovery from
    // a spin costs the chase. So the command is capped below full at speed,
    // and the reserve is only what it takes to not be at the limit already.
    const ceiling = this.noReserve ? 1 : lerp(1, STEER_RESERVE, smoothstep(14, 32, v.speed));
    let steer = clamp(deltaRad / maxAngle, -ceiling, ceiling);

    // Reaction lag: the command is held for a short window rather than being
    // recomputed perfectly every frame.
    this.reactTimer -= dt;
    if (this.reactTimer <= 0) {
      this.steerHold = steer;
      this.reactTimer = skill.react;
    }
    steer = lerp(this.steerHold, steer, 0.45);

    return { steer, alpha, distance };
  }

  /**
   * Full update. `aim` is { x, z } and `speed` is the desired speed in m/s.
   * Returns the control object to hand to the vehicle.
   */
  driveTo(aim, speed, dt, opts = {}) {
    if (speed > this.topCap) speed = this.topCap;
    const v = this.v;
    const out = this.out;
    const skill = this.skill;
    // A local plan has already been swept round everything.
    const round = this._pureSteer ? null : this._roundParked(aim);
    this._rounding = !!round;
    if (round) aim = round;
    if (this.onSteep && !this._pureSteer && !window.__oldLedge) aim = this._roundLedge(aim);

    this._updateGrip(dt);
    this._laneKeep = opts.lane === true;
    if (!this._laneKeep) this._room = WIDE;
    // Said by the caller, because only the caller knows whether the aim point it is
    // handing over came out of pickGap this frame -- see safeSpeed.
    this._aimFromGap = opts.gap === true;
    // The direction the thing being chased is actually travelling, when the caller
    // knows it. See the arc clause in safeSpeed.
    // The radius of the corner the target is on, from the caller. Infinity means it
    // is going straight, which is a real answer and not a missing one.
    this._courseRadius = opts.courseRadius === undefined ? null : opts.courseRadius;
    const s = this.steerToward(aim.x, aim.z, dt);
    out.steer = s.steer;

    // Turning round where there is not room to, which overrides everything below.
    const turning = this._turnRound(opts.goal || aim, dt, opts);
    if (turning) return turning;

    // What the caller actually asked for, before the safety clamp. Stuck
    // detection has to use this: a car pinned against a wall is correctly told
    // to target zero speed, and testing the clamped value means it is never
    // considered stuck and never reverses out.
    const requested = speed;

    // Never ask for more speed than the surroundings allow. Callers say where
    // they want to go and how quickly; this is what stops that being a licence
    // to drive into a wall.
    // Each limit is also recorded on `caps`, because which one is actually in
    // force is not guessable from the outside and this file's rigs kept having
    // to guess. An afternoon went on the wall clamp on the strength of a
    // plausible story about it; it was not the one binding. See tests/weave.js,
    // which prints the tally.
    const caps = this.caps;
    caps.asked = requested;
    caps.safe = Infinity; caps.wall = Infinity; caps.way = Infinity; caps.slide = Infinity;
    if (opts.ignoreSurroundings !== true) {
      caps.safe = this.safeSpeed(s.alpha, s.distance, aim.x, aim.z, this._laneKeep);
      speed = Math.min(speed, caps.safe);
    }

    // Something solid is genuinely close along the line of travel. This is not
    // the planned braking distance -- by the time this fires, the plan has
    // already failed -- it is the last-resort clamp that keeps a unit which has
    // run wide from carrying its mistake into a wall. It applies even when the
    // caller asked to ignore the surroundings, because "get back to the road"
    // is not a good enough reason to drive through a house on the way.
    // Deliberately pessimistic, unlike the planners above. Those may assume
    // the car's full straight-line braking; this one fires when the plan has
    // already gone wrong, which usually means the car is also turning and the
    // friction budget is being spent on that instead. Assuming three quarters
    // of the grip and keeping six metres in hand is what stops a marginal stop
    // from being a contact.
    // Kept to close range on purpose. Extending it into a general "be slow
    // enough to turn within whatever you can see" rule was tried and made
    // things worse in the city, where there is a building about thirty metres
    // ahead at every junction: units simply became timid, the nearest one sat
    // 50 m back instead of 28, and the scenery contacts went *up* rather than
    // down as they bunched up behind each other.
    if (this.wallNear < 34 && !this._mw) {
      const mu = this._mu();
      // Be able to stop before whatever is ahead, keeping WALL_KEEP in hand and
      // assuming only WALL_GRIP of the tyre.
      //
      // Once the cornering clamp was fixed this became the next biggest limit, a
      // fifth to a quarter of a run, and "when they're near an obstacle they
      // suddenly slow down so much" is exactly what it feels like -- something
      // twelve metres ahead holds a unit to 34 km/h. Three ways at it, all measured,
      // none kept:
      //
      //   the probe, walking the car's arc instead of its line of travel: twice,
      //     and worse both times. On a bend the arc hugs the inside and finds the
      //     inside kerb sooner than the straight line finds anything -- mean
      //     59 km/h against 68, and 257 m back against 174.
      //   an open flank as a way round, so a car that can steer past need not stop
      //     short: neutral. When this probe sees something inside 34 m the side
      //     probes are usually looking at the same wall, so there is rarely a flank
      //     to exploit -- the clamp bound 22% of the run against 23%, and the mean
      //     fell 64.5 to 59.
      //   cutting the margins, 6 m and 0.75 of the tyre down to 3/0.9 and 1.5/1.0:
      //     worse. At 90 the contacts went 16 to 32 and the spins 4 to 10; at 150
      //     the pack fell from 140 m back to 207, with a car written off at 3/0.9.
      //     The clamp stopped binding and `Clear` and `Travel` took over, so the
      //     margin was never the constraint.
      //
      // The pattern is the one from the grip sweep: close the gap to an obstacle and
      // the car arrives needing to brake harder than it saved, which costs more time
      // than the margin was worth.
      // A fifth attempt, and a different kind: not a smaller margin or a better
      // probe, but noticing that the clamp asks the wrong question. It asks
      // whether the car could *stop* before the thing ahead. Going round a tight
      // corner, nobody stops -- they turn, and the wall straight ahead is the one
      // they are turning away from. So the stopping distance is credited with how
      // far off the nose the car is already aiming: at full lock away from the
      // obstacle the demand relaxes, pointing straight at it it does not move.
      //
      // Which is the one thing the arc probe got right and paid for elsewhere: it
      // looked where the car was going, and then found the inside kerb there.
      // This keeps the straight-ahead probe and only softens what is demanded of
      // it, so there is no new geometry to be wrong about.
      const relief = 1 + this.wallTurn * Math.min(Math.abs(s.alpha), 1.2);
      const open = this._openGround();
      const usable = Math.max(0, this.wallNear - (open ? OPEN_KEEP : this.wallKeep)) * relief;
      caps.wall = Math.sqrt(2 * this._stopAccel(mu * 9.81 * (open ? OPEN_GRIP : this.wallGrip)) * usable) * (this.bold || 1);
      speed = Math.min(speed, caps.wall);
    }

    // The same stop, for a trunk in the strip ahead off the road -- see the tree
    // sweep at the end of _avoidScenery. Folded into caps.wall so the rigs'
    // tallies still add up.
    if (this.treeNear < TREE_LOOK) {
      const mu = this._mu();
      const open = this._openGround();
      const usable = Math.max(0, this.treeNear - (open ? OPEN_KEEP : TREE_KEEP));
      const cap = Math.sqrt(2 * this._stopAccel(mu * 9.81 * (open ? OPEN_GRIP : this.wallGrip)) * usable) * (this.bold || 1);
      caps.wall = Math.min(caps.wall, cap);
      speed = Math.min(speed, cap);
    }

    // Making way for a unit running a manoeuvre -- see avoid(). Moving over is
    // half of it; the other half is not staying in front of them at the same
    // speed all the way to the junction.
    if (this.wayCap < Infinity && opts.holdStill !== true) {
      caps.way = this.wayCap;
      speed = Math.min(speed, caps.way);
    }

    caps.slide = this.slideLift();
    speed = Math.min(speed, caps.slide);

    // Creep. Every clamp above keeps a margin in hand to stop short of what is
    // ahead -- seven metres in safeSpeed, six in the wall clamp -- which is right
    // at speed and absolute nonsense at a standstill: with a trunk or a wall
    // corner five metres off the nose they all work out to exactly zero, and a
    // car that is not rolling cannot steer away from it either. So it sat on
    // full lock with no throttle, the unstick logic saw room and said "drive
    // out" -- to a car whose own planner had just told it 0 km/h -- and then it
    // reversed, came back, and did it again.
    //
    // "It could have just turned the wheels and gone forwards, and then just
    // manoeuvred itself out." So while there is CREEP_KEEP of clear road down
    // the line it is actually travelling, it may roll at a walking pace, which
    // is all a turn on full lock needs and too slow to hurt anything it
    // touches. Traced on tests/estate.js: a unit in a gap with the target
    // straight ahead stopped 4.8 m from a trunk, gap open 28 m at 24 degrees,
    // and sat for four seconds before reversing.
    caps.creep = Infinity;
    if (speed < CREEP_SPEED && requested > 3 && !opts.holdStill
      && !window.__noCreep) {
      const room = Math.min(this.wallNear, this._clearTravel === undefined ? Infinity : this._clearTravel);
      // On a local plan the car's footprint has been swept along the way it is
      // about to turn, so what is off the nose is not the question. Nose to the
      // parked tractor, a car with a plan and no throttle sat there for good:
      // "the police cars don't know it's there ... [they] just hit it." If the
      // plan was wrong it stalls, says so (localStalled) and plans again.
      // (At the top of a drop, no creeping: stopped, and off backwards. A unit coming round by you on a hairpin crept off the edge of it.)
      const creep = this.onSteep && this._drop < 4 ? 0
        : this._pureSteer || this._rounding ? CREEP_SPEED : CREEP_SPEED * clamp01((room - CREEP_KEEP) / 3);
      if (creep > speed) {
        caps.creep = creep;
        speed = creep;
      }
    }
    caps.out = speed;
    this.speedTarget = speed;

    // ---- unstick ----
    // Only counts as stuck if we are actually asking the car to move; a unit
    // deliberately holding a junction is not stuck.
    // Not while backing out: a reverse that could not move (a car queued close behind) counted as stuck again, so another reverse was
    // started before this one ran out, for good. A traffic car at the foot of an off-ramp sat in reverse against the one behind it for
    // five minutes with the whole ramp queued up behind: "near the off ramps ... the amount of normal cars is just unbelievable."
    // (`window.__oldReverseLock`.)
    const backing = this.reverseTimer > 0 && !window.__oldReverseLock;
    if (v.speed < 1.2 && requested > 3 && !opts.holdStill && !backing) this.stuckTimer += dt;
    else this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);

    // Driving a local plan, a stall is the plan's problem: it says so and the
    // officer plans again, reverse legs and all. The blind reverse below fired
    // in the middle of one and backed a car into a wall at 20 km/h.
    if (opts.noUnstick && this.stuckTimer > 1.2) {
      this.stuckTimer = 0;
      this.localStalled = true;
    } else if (this.stuckTimer > 1.2) {
      // Reverse out of something, or drive out of nothing?
      //
      // A unit that overshoots its turn-in and stops is not necessarily
      // wedged. It stopped because the corner it is now pointing at is far
      // tighter than the one it planned for, so the speed planner asked for a
      // crawl -- and a crawl under 1.2 m/s with a plan above 3 is exactly what
      // this test is looking for. It then reversed, having had somewhere to go
      // the whole time: "they stop, and they try to go backwards, even though
      // they could just keep on at that current trajectory... they could just
      // make the turn."
      //
      // So ask. `clearAhead` is the car's own cross-section swept down the
      // road in front of it; if a couple of car lengths of that is empty then
      // nothing is in the way and the answer is throttle and lock, not
      // reverse. The steering is already pointed at the path by the time this
      // runs, so skipping the block below is the whole of "keep turning".
      //
      // Bounded, because a car can also be held by something this probe
      // cannot see -- a kerb under the sills, a wheel dropped off a verge --
      // and a forward attempt that never gives up is a unit stuck for the
      // rest of the chase. SHOVE_PATIENCE of trying, then reverse regardless,
      // which is what used to happen immediately.
      // Toward the aim point, not straight ahead.
      //
      // Straight ahead was the first thing tried and it measured as doing
      // nothing at all -- 31 reverses against 29 over twenty minutes of unit
      // time -- for a reason that is obvious in hindsight: a car that has
      // overshot its turn-in has overshot *into* something, so of course the
      // probe down its nose comes back blocked. The question is never "is the
      // road ahead clear", it is "is the way I would go if I turned clear",
      // and the direction of that is the aim point this frame.
      //
      // The aim also has to actually be ahead. Overshoot far enough and the
      // corner is behind the rear axle, and no amount of lock reaches it
      // going forwards -- that one really does want reverse, which is what
      // the angle gate is. 1.3 rad is about 75 degrees off the nose.
      _toAim.set(aim.x - v.position.x, 0, aim.z - v.position.z);
      const reach = _toAim.length();
      const needed = v.spec.dims.l * 1.6;
      let room = 0;
      if (reach > 1) {
        _toAim.normalize();
        room = this.clearAhead(_toAim, 16);
        // A trunk on the line is not a reason to reverse.
        //
        // The straight line to the aim is the question a tow rope would ask,
        // not the question a driver asks: a driver goes forward and steers
        // round it. Off the road among scattered trees the direct line is
        // blocked most of the time, so this reversed out of places it could
        // have driven out of -- "instead of just going forwards and round a
        // few trees, they seem to go backwards more for some reason."
        //
        // So if the line is blocked, fan out and ask whether there is ANY
        // forward way with room in it. The scenery avoidance already steers
        // round what it finds; all this has to decide is whether going
        // forwards is worth attempting at all. Widest first, so `room` ends up
        // holding the best of them rather than the last.
        if (room <= needed) {
          for (const ang of [-0.44, 0.44, -0.85, 0.85]) {
            const ca = Math.cos(ang), sa = Math.sin(ang);
            _fan.set(_toAim.x * ca - _toAim.z * sa, 0, _toAim.x * sa + _toAim.z * ca);
            room = Math.max(room, this.clearAhead(_fan, 16));
            if (room > needed) break;
          }
        }
      }
      this.shoveTimer += this.stuckTimer;
      // From a global so a rig can put the old behaviour back and measure
      // against it, as with `__arcLead` and `__noCourseClamp`. 0 is exactly
      // the old code: never try forward, always reverse.
      const patience = typeof window !== 'undefined' && window.__shovePatience !== undefined
        ? window.__shovePatience : SHOVE_PATIENCE;
      const reachable = Math.abs(s.alpha) < 1.3;
      // Tallied because the question "how often was reversing the wrong
      // answer" cannot be asked from outside this block -- the aim point and
      // the probe only exist here. Read by the rigs; decides nothing.
      const couldDrive = room > needed && reachable;
      const st = Driver.shoveStats;
      st.stalls++;
      if (couldDrive) st.couldDrive++; else st.blocked++;
      if (couldDrive && this.shoveTimer < patience) {
        this.stuckTimer = 0;
      } else {
        this.reverseTimer = 2.6;
        this.reverseFrom = v.position.clone();
        this.stuckTimer = 0;
        // `shoveTimer` is deliberately NOT cleared here, and that is the whole
        // difference between a recovery and a car rocking against a wall.
        //
        // Clearing it gave every stall a fresh three seconds of trying to
        // drive out, so a car that was genuinely held -- a kerb under the
        // sills, a wheel off a verge, the aim reachable on paper and not in
        // fact -- went forward, failed, reversed, and then got another full
        // three seconds to fail again: "a police car backed up and tried to
        // just go forwards, but it backed up again." Leaving it set means the
        // forward attempt is tried once, and after that the car reverses the
        // way it always did until it is actually moving again.
      }
    } else if (v.speed > 3) {
      // Moving again, so whatever it was is behind it: the next stall is a new
      // problem and gets its own attempt at driving out.
      this.shoveTimer = 0;
    }
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;

      // Holding the brake at a standstill selects reverse and then drives
      // backwards, so this both stops and backs out of whatever we hit.
      // Reversing with lock on swings the nose the opposite way to forwards,
      // so the sign here points the nose back toward where we want to go.
      out.throttle = 0;
      out.brake = 1;
      out.steer = clamp(-s.alpha * 1.2, -0.9, 0.9);
      out.handbrake = 0;

      // Stop early once we have actually made room, and force a fresh route --
      // otherwise the unit drives straight back into whatever it just left.
      if (this.reverseFrom && v.position.distanceTo(this.reverseFrom) > 7) {
        this.reverseTimer = 0;
      }
      // Gone nowhere in a second and a half of trying: blocked behind as well. Forward again, and the next stall is a new one.
      if (backing && this.reverseTimer < 1.1 && this.reverseFrom && v.position.distanceTo(this.reverseFrom) < 0.5) {
        this.reverseTimer = 0;
        this.shoveTimer = 0;
      }
      if (this.reverseTimer <= 0) this.needsRepath = true;
      return out;
    }

    // ---- longitudinal ----
    const err = speed - Math.abs(v.forwardSpeed);
    // Up a mountain road, under the speed wanted: all of it. In proportion to how far under, half the climb was spent on part throttle.
    if (!window.__oldThrottle && this.onSteep && err > 0.4 && v.forward.y > 0.05) {
      out.throttle = 1;
      out.brake = 0;
    } else if (err > 0.4) {
      out.throttle = clamp01(err * 0.42);
      out.brake = 0;
    } else if (err < -1.2) {
      out.brake = clamp01(-err * 0.20);
      out.throttle = 0;
    } else {
      out.throttle = clamp01(err * 0.42);
      out.brake = 0;
    }
    // Still rolling backwards after a reverse. In reverse gear the pedals swap
    // -- the brake is what drives the car backwards -- so the speed error
    // above, which is measured on the size of the speed, read a car backing
    // off faster than its target as "too fast, brake" and sent it off
    // backwards harder: a patrol car finished backing away from a parked car
    // at 26 km/h and was doing 29 and climbing ten metres later. Going
    // backwards is never what this part wants; stop, and select forward.
    if (v.gear < 0 && v.forwardSpeed < -0.3) {
      out.throttle = 1;
      out.brake = 0;
    }

    // Do not stand on the throttle in the middle of a slide unless this driver
    // is good enough to hold it. This is the main difference between a rookie
    // spinning off and a pursuit driver carrying the drift through.
    if (v.maxSlip > 0.55 && Math.abs(v.slipAngleBody) > 0.22) {
      out.throttle *= lerp(0.25, 1.0, skill.throttleControl);
    }
    // Never brake and steer at maximum simultaneously -- the friction ellipse
    // would take the front grip away and the car would plough straight on.
    if (Math.abs(out.steer) > 0.7) out.brake *= 0.55;

    // ---- handbrake turn for genuinely tight corners at moderate speed ----
    out.handbrake = 0;
    if (opts.allowHandbrake !== false
        && Math.abs(s.alpha) > this.flickAlpha && v.speed > 5 && v.speed < this.flickSpeed
        && s.distance < this.flickDist) {
      out.handbrake = 1;
      out.throttle *= 0.3;
    }

    // Sliding off a landing: off the brakes while it does, unless something solid is coming up. It
    // was the driver as much as the tyres that stopped a car dead on touching down, tests/landslide.js:
    // nose off the way it was going reads as a corner far too tight for this speed.
    if (v._bumpLand && v._bump > 0.25 && !(this.wallNear < v.speed * LAND_WALL)) {
      out.brake = Math.min(out.brake, LAND_BRAKE);
      out.handbrake = 0;
    }

    out.clutchKick = false;
    this._wantDrift(s, v, skill);
    return out;
  }

  /**
   * How sideways this driver would like to be, as a signed slip angle. Read by
   * Officer._updateAssist, which is what actually hands it to the car -- so it
   * stays police-only, like every other assist.
   *
   * The trigger is corner geometry, not distance: drifting is a driving style,
   * and the rubber band is for catching up. The player asked to see them drift
   * round corners, and the corners they can see are the near ones.
   */
  _wantDrift(s, v, skill) {
    this.driftWish = 0;
    // Published for the rigs: how far off the nose the car's own aim point is.
    // In a pursuit there is no path to measure a cross-track error against --
    // units aim at the target, not along a route -- so this is what "they
    // overshoot the turn-in" has to be measured with.
    this.aimError = s.alpha;
    if (this.noDrift || v.speed < DRIFT_SPEED) return;
    // A real turn-in, not a lane change: the pure-pursuit aim angle has to be
    // past a few degrees and the car has to be committed to a corner rather than
    // drifting its way down a straight.
    const turn = Math.abs(s.alpha);
    if (turn < DRIFT_ALPHA) return;
    // Scale with how hard the corner is and how good the driver is. A rookie
    // holding 20 degrees of slip is a rookie in a hedge.
    const hard = clamp01((turn - DRIFT_ALPHA) / 0.45);
    this.driftWish = -sign(s.alpha) * DRIFT_SLIP * hard
      * lerp(0.35, 1, skill.throttleControl);
  }

  /** Follow the assigned path at the planned speed. */
  followPath(dt, speedCap = Infinity, opts = {}) {
    if (!this.hasPath) {
      this.out.throttle = 0; this.out.brake = 1; this.out.steer = 0; this.out.handbrake = 0;
      return this.out;
    }
    this._trackPath();

    const here = this.path[this.pathIndex];
    // Off the edge of the motorway (world/jumps.js): at the speed it is meant to be taken, or it does not land where it should.
    const jumping = here && here.edge && here.edge.jump;
    const roadCap = jumping ? here.edge.speed * 1.1 : (here && here.speed ? here.speed : 20)
      * this.limitScale * lerp(1.0, 1.3, this.skill.aggression - 0.7);
    const planned = Math.min(this.planSpeed(roadCap), speedCap, this.holdCap ?? Infinity, this.topCap);

    // Aim from the speed we are *about* to be doing, not the speed we are doing
    // now. Otherwise a car braking hard for a junction still aims 30 m past it
    // and cuts the corner it was slowing down for.
    const ref = Math.min(this.v.speed, planned + 4);
    let look = clamp(4.5 + ref * 0.55 * this.skill.look, 5.5, 26);
    // How wide the thing being driven down is, which sets both how precisely the
    // line is held (see the lane term in driveTo) and how far ahead to aim. A long
    // lookahead cuts corners -- that is what a lookahead is for -- and cutting the
    // corner of a corridor means touching a building, so in a narrow one the car
    // looks only as far ahead as the gap is wide.
    this._room = here && here.edge && here.edge.width ? here.edge.width : WIDE;
    if (this._room < WIDE) look = Math.min(look, Math.max(4, this._room * 0.9));
    const aim = this._pointAhead(look) || this.path[this.path.length - 1];
    // Needs `_room`, which is set just above, and feeds the lane term inside
    // driveTo, so it goes between the two.
    this._raceLine(dt);
    return this.driveTo(aim, planned, dt, Object.assign({ lane: true }, opts));
  }

  /**
   * Wait behind a car in the way rather than drive into it.
   *
   * A patrol car used to meet the player stopped in its lane with a steering
   * nudge that lost to its own lane keeping, and nothing that braked for a car
   * at all: measured, it drove into the back of a stopped car at 43 km/h and
   * shoved it eighteen metres down the road. Going round was tried next and
   * taken out again (see README, "Stuck behind you"); what is left is simpler.
   * If the car is in the way, close up to a couple of metres behind it and
   * stop -- or, if it is moving, follow it at a gap that grows with speed.
   * `heldBy` says it is sitting behind a stopped car because of it, which is
   * what the officer's warning (lights, siren, radio) waits on.
   *
   * Only for the one car it is given, so a patrol queueing at a red light does
   * not treat the car in front of it as an obstruction.
   */
  holdBehind(obstacle, dt = 1 / 60) {
    this.holdCap = Infinity;
    this.heldBy = false;
    const v = this.v, o = obstacle;
    // An aircraft is not traffic. It has no collider, it is two hundred feet
    // up, and queueing behind it would be a car stopping in the road for a
    // helicopter -- which is funny once and then is a bug.
    if (!o || o === v || o.isAircraft) { this._guardRecent = 0; return; }

    // ---- never into them ----
    // Whatever else happens below, if carrying on means touching the car in
    // the next couple of seconds, brake so as to stop short of it. This is the
    // part that holds when the player does something unexpected -- pulls out,
    // swerves across, reverses at it: "they still keep crashing into you,
    // especially if you kind of try to then move."
    //
    // Planned on gentle braking with two metres in hand, so it starts slowing
    // early rather than waiting for the last moment and then asking for more
    // than the car can do: the first version braked hard at half a second out
    // and still touched at walking pace.
    const tc = this._timeToContact(o, 3.0);
    const guard = tc < 3.0 ? Math.sqrt(2 * 3.5 * Math.max(0, v.speed * tc - 2.0)) : Infinity;
    this.holdCap = guard;
    // Held up by that alone -- the player half in the lane, say -- counts as
    // being held up too. At a crawl it flickers (moving, contact is ahead;
    // stopped, it is not), hence the memory.
    this._guardRecent = guard < 1.5 ? 0.6 : Math.max(0, (this._guardRecent || 0) - dt);
    const still = v.speed < 0.8 && o.speed < 1.0;
    if (still && this._guardRecent > 0) this.heldBy = true;

    if (!this.hasPath) return;
    // Where it is along the route, and across it -- measured along the road,
    // not in a straight line. Just round a corner "in front of me" and "in my
    // lane" stop being the same thing: measured straight, a car parked twelve
    // metres past a junction was only recognised as in the way fifteen metres
    // out, with the patrol car still turning at 40 km/h.
    const rel = this._pathRelative(o.position.x, o.position.z, 50);
    if (!rel || rel.along < 0) return;
    // Not in the way: carry on past it in lane.
    if (Math.abs(rel.off) > this.halfWidth + o.spec.dims.w * 0.5 + 0.6) return;
    const gap = rel.along - (v.spec.dims.l + o.spec.dims.l) * 0.5;   // bumper to bumper
    if (gap > 45) return;

    // Brake so as to arrive at their speed a couple of metres behind them
    // (plus a little for each m/s they are doing), on gentle braking.
    // Closer than that, ease off in proportion.
    const theirs = Math.max(0, o.linvel.x * v.forward.x + o.linvel.z * v.forward.z);
    const want = HOLD_GAP + theirs * 0.8;
    const cap = gap >= want
      ? Math.sqrt(theirs * theirs + 2 * 2.5 * (gap - want))
      : Math.max(0, theirs + (gap - want) * 0.8);
    this.holdCap = Math.min(this.holdCap, cap);
    if (still && gap < want + 3) this.heldBy = true;
  }

  /**
   * The nearest of `others` in this car's way along its route, within
   * `maxAhead` metres, or null. For queueing: traffic (game/traffic.js) and a
   * patrol car behind traffic.
   */
  carInWay(others, maxAhead = 45, more = null) {
    const v = this.v;
    let best = null, bestAlong = Infinity;
    // `more`: things on the road that are not cars in the game's list --
    // Haldon Vale's tractors (world/countrylife.js) -- shaped like one where it
    // matters here: position, linvel, speed, forward, spec.dims.
    for (const o of more ? others.concat(more) : others) {
      if (o === v || o.isAircraft) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
      if (dx * dx + dz * dz > (maxAhead + 5) * (maxAhead + 5)) continue;
      const rel = this._pathRelative(o.position.x, o.position.z, maxAhead);
      if (!rel || rel.along <= 0) continue;
      if (Math.abs(rel.off) > this.halfWidth + o.spec.dims.w * 0.5 + 0.6) continue;
      if (rel.along < bestAlong) { bestAlong = rel.along; best = o; }
    }
    return best;
  }

  /**
   * Where a point is relative to the route: how far along it from this car
   * (negative behind), how far to its left, and the route's left normal
   * there. Null if the point is not near the route at all. Follows the route
   * round corners, which a straight line from the car does not.
   */
  _pathRelative(x, z, maxAhead) {
    const v = this.v;
    const start = Math.max(0, this.pathIndex - 4);
    let acc = 0, me = null, meD = Infinity, it = null, itD = Infinity;
    for (let i = start; i < this.path.length - 1 && acc < maxAhead + 40; i++) {
      const a = this.path[i], b = this.path[i + 1];
      const sx = b.x - a.x, sz = b.z - a.z;
      const len = Math.hypot(sx, sz);
      if (len < 1e-4) continue;
      const ux = sx / len, uz = sz / len;
      // This car's own place on the route, to measure from.
      let t = clamp(((v.position.x - a.x) * ux + (v.position.z - a.z) * uz) / len, 0, 1);
      let d = Math.hypot(v.position.x - (a.x + sx * t), v.position.z - (a.z + sz * t));
      if (d < meD) { meD = d; me = acc + t * len; }
      // And the point's.
      t = clamp(((x - a.x) * ux + (z - a.z) * uz) / len, 0, 1);
      d = Math.hypot(x - (a.x + sx * t), z - (a.z + sz * t));
      if (d < itD) {
        itD = d;
        it = { along: acc + t * len, off: (x - a.x) * uz - (z - a.z) * ux, nx: uz, nz: -ux };
      }
      acc += len;
    }
    if (!it || me === null || itD > 8) return null;
    it.along -= me;
    return it;
  }

  /**
   * Seconds until this car touches `o`, both carrying on exactly as they are,
   * looking `horizon` seconds ahead; Infinity if they do not. Each car is three
   * circles down its length -- a box is the right shape, but three circles are
   * close enough and turn every check into a distance.
   */
  _timeToContact(o, horizon) {
    const v = this.v;
    const rA = this.halfWidth + 0.25, rB = o.spec.dims.w * 0.5 + 0.25;
    const la = Math.max(0, v.spec.dims.l * 0.5 - rA), lb = Math.max(0, o.spec.dims.l * 0.5 - rB);
    const reach = (rA + rB) * (rA + rB);
    for (let t = 0; t <= horizon; t += 0.1) {
      const ax = v.position.x + v.linvel.x * t, az = v.position.z + v.linvel.z * t;
      const bx = o.position.x + o.linvel.x * t, bz = o.position.z + o.linvel.z * t;
      for (let i = -1; i <= 1; i++) {
        const px = ax + v.forward.x * la * i, pz = az + v.forward.z * la * i;
        for (let j = -1; j <= 1; j++) {
          const qx = bx + o.forward.x * lb * j, qz = bz + o.forward.z * lb * j;
          const dx = px - qx, dz = pz - qz;
          if (dx * dx + dz * dz < reach) return t;
        }
      }
    }
    return Infinity;
  }

  /**
   * Steer around cars directly ahead. Cheap and local -- it only nudges the
   * steering bias, letting the pursuit logic keep control of where the unit is
   * actually going.
   */
  /**
   * Steer away from scenery, rather than only braking for it.
   *
   * Every clearance check up to now answers "how hard must I brake", and
   * braking is not always the answer -- a car that has run wide is going to
   * touch the wall on its outside whatever it does with the pedal, because the
   * wall is not in front of it. This casts a fan either side of the line of
   * travel and pushes the steering away from whichever side is closer, which
   * is what actually keeps a unit out of a building it is sliding towards.
   *
   * Allowed to run off the carriageway makes this more important, not less:
   * cutting a corner means deliberately pointing at ground the road planner
   * was keeping the car away from.
   */
  _avoidScenery(dt) {
    const v = this.v;
    const reach = clamp(9 + v.speed * 1.5, 12, 60);
    this._travelDir(_run);

    // Clearance either side of the line of travel, and dead ahead. Measuring
    // both flanks and steering toward the roomier one is what handles the case
    // that matters: a wall square in front. Summing per-ray pushes does not --
    // a centre ray has no side to push toward, so a building directly ahead
    // produced a bias of exactly zero and the car drove into it at 60 km/h.
    // The wide rays feed the steering only. They must not feed the braking
    // clamp: on any ordinary street there is a building about seven metres to
    // either side, and braking for those would reduce the whole force to a
    // crawl everywhere. What they are for is the blocker sliding across the
    // carriageway to stay in front of you, which puts its flank into a wall
    // that nothing looking forward ever sees.
    // Swept boxes, not rays. A ray is a line with no width, and a fan of them
    // threads either side of a tree or clips the corner of a building and
    // reports open road -- which is how a car two metres wide ends up wrapped
    // round a lamp post that nothing ever saw. Sweeping the car's own footprint
    // asks the question the car actually cares about: will this fit through
    // there. The three sweeps give both the distance to slow for and a side to
    // steer toward.
    _origin.copy(v.position).addScaledVector(v.forward, v.spec.dims.l * 0.45);
    _origin.y += 0.5;
    const hw = this.halfWidth;
    let leftClear = reach, rightClear = reach, nearest = reach;
    for (const ang of [-0.42, 0, 0.42]) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      _probe.set(_run.x * ca - _run.z * sa, 0, _run.x * sa + _run.z * ca);
      const toi = sweepBox(v.world, _origin, _probe, reach, this._seesGround, v.body, hw);
      // Only the straight-ahead sweep is allowed to set the braking distance.
      //
      // The angled pair point twenty-four degrees off, which on any ordinary
      // street runs them into the buildings along the kerb: on a fifteen-metre
      // road that is a hit at about twenty metres with the way ahead totally
      // clear. Feeding that to the brake clamp had cars hauling down to 50 km/h
      // for a building they were never going to touch. They exist to say which
      // side has more room, and that is all they are for.
      if (ang === 0) {
        nearest = toi;
        leftClear = Math.min(leftClear, toi);
        rightClear = Math.min(rightClear, toi);
      } else if (ang < 0) {
        leftClear = Math.min(leftClear, toi);
      } else {
        rightClear = Math.min(rightClear, toi);
      }
    }
    // Room abeam, which is a different question from room ahead and the one the
    // collision-avoidance bias needs answered.
    //
    // "It had outrun basically all of them and somehow it crashed into a tree.
    // How does it do that? I had 100% grip." Grip was never in it. The sweeps
    // above look along the line of travel and twenty-four degrees either side, so
    // they answer "is the way ahead clear". A unit dodging another car is not
    // going where it is pointing -- it is being pushed sideways by avoidBias,
    // into ground nothing has looked at. A trunk square off the wing is outside
    // every cone until the car has already turned into it.
    //
    // One car on its own never shows this: driven straight at an isolated tree it
    // misses, at 80 and at 150, and eight 400 m cross-country runs touched
    // nothing (tests/lonetree.js). It takes the pack, which is what the player
    // had around them.
    for (const ang of [-1.45, 1.45]) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      _probe.set(_run.x * ca - _run.z * sa, 0, _run.x * sa + _run.z * ca);
      const toi = sweepBox(v.world, _origin, _probe, DODGE_LOOK, this._seesGround, v.body, hw);
      if (ang < 0) this.roomLeft = toi; else this.roomRight = toi;
    }

    // A hit dead ahead lands on both flanks, so the difference is zero and the
    // tie has to be broken by looking further round.
    if (nearest < reach * 0.7 && Math.abs(leftClear - rightClear) < 0.5) {
      for (const ang of [-1.05, 1.05]) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        _probe.set(_run.x * ca - _run.z * sa, 0, _run.x * sa + _run.z * ca);
        const toi = sweepBox(v.world, _origin, _probe, reach, this._seesGround, v.body, hw);
        if (ang < 0) leftClear = toi; else rightClear = toi;
      }
    }

    // Urgency from how close the nearest thing is; direction from which side
    // has more room. Squared so distant scenery is ignored and something about
    // to be hit dominates.
    // Urgency from whichever flank is tightest, not from the forward-only
    // figure, so a wall alongside is reacted to even with open road ahead.
    //
    // Only what is in the car's way counts as urgent. A hit on an angled sweep
    // is that far out along a line 24 degrees off the nose, so it sits
    // toi * sin(24 deg) to the side of where the car is going: a house 25 m
    // out on that sweep is 10 m off the line, and it was steering units off
    // the player's line regardless. From a driving log (type `log`): the
    // player crossed a paved square at 120 km/h, the unit 15 m behind was
    // pushed 10 m off line by the houses beside the road, and stopped dead
    // against a shelter on the square it had been pushed toward. Nearer than
    // WALL_CORRIDOR outside the car's half-width, it counts as before; the
    // side with more room is still the side it steers to.
    // `window.__wideWall = true` puts the old rule back.
    const corridor = hw + WALL_CORRIDOR;
    const inWay = (toi) => (window.__wideWall === true || toi * SIN_SIDE <= corridor ? toi : reach);
    const tightest = Math.min(inWay(leftClear), inWay(rightClear), nearest);
    const urgency = clamp01(1 - tightest / reach);
    const bias = ((leftClear - rightClear) / reach) * urgency * urgency * 2.4;

    this.wallBias = lerp(this.wallBias, clamp(bias, -0.8, 0.8), 1 - Math.exp(-12 * dt));

    // Braking distance comes from a separate sweep that ignores props. A tree
    // is something to miss, not something to stop for, and counting them here
    // had units crawling through anywhere wooded.
    //
    // Straight down the line of travel, and that is not a mistake here even though
    // it was for the cornering clamp. Walking the arc the car's yaw rate describes
    // was tried twice: on a bend the arc hugs the inside, finds the inside kerb
    // sooner than the straight line finds anything, and the car ends up slower --
    // mean 59 km/h against 68 and 257 m back against 174. The straight line brakes
    // for the outside of a corner, the arc brakes for the inside, and neither is
    // the question.
    //
    // Nor is the demand. Letting an open flank relax it is neutral, because when
    // this probe sees something inside 34 m the side probes are usually looking at
    // the same wall; and cutting its margins makes them slower still. The figures
    // are with the clamp in drive(). Three ways at this clamp and it was already
    // about right.
    this._travelDir(_probe);
    // Braking distance ignores trees on a road and counts them off it.
    //
    // The note above is right about a carriageway: there is a tree beside every
    // other street, braking for one is braking for nothing, and it is worse than
    // useless -- measured, counting them everywhere took the road rig from 11
    // contacts to 32 at a 150 km/h ghost and wrecked two cars, because a unit that
    // hauls off the speed mid-corner for a trunk it was never going to touch is a
    // unit that loses the back end.
    //
    // Off it, it is the opposite. A wood is the one place a tree *is* the thing in
    // front of you, and there it costs nothing to admit it: crossings of a
    // thirty-eight-trunk wood went from three tree contacts to one at exactly the
    // same mean speed, 47 km/h either way.
    //
    // "Off it" means no road under the wheels, not grass under them -- see
    // _onCarriageway. Gating this on grass left the clamp blind in a paved
    // courtyard, which is where it was reported from.
    const trees = this.wallSeesTrees || !this._onCarriageway();
    this.wallNear = sweepBox(v.world, _origin, _probe, reach,
      trees ? this._seesGround : this._seesSolid, v.body, hw);

    // A trunk on the line the car is turning onto, off the road.
    //
    // "Police cars occasionally hit a tree in a chase." Every tree contact a
    // whole-force chase through the trees produced (tests/force.js, kind
    // 'trees', with __treeLog) had the dodge bias at zero -- it was not the
    // pack shoving cars sideways, which is what this was long blamed on. The
    // car was off-road at 110-160 km/h, turning after a weaving target, with
    // the straight-ahead sweep reading clear to 60 m; a fifth of a second
    // later the trunk was 5-25 m off the nose, because the car had turned onto
    // it. Too fast to stop and too close to steer round.
    //
    // Looking along the turn the car is in was tried first and did not help:
    // the nose is swinging both ways several times a second chasing a weaving
    // car, and the trunk it hits is wherever the nose happens to be when it
    // comes into range. So it is a strip, not a line -- a box TREE_STRIP wider
    // than the car each side, swept down the line of travel -- and drive()
    // holds the speed to what can stop short of any trunk in it. Props only,
    // and only off the carriageway: a tree beside a road is not a reason to
    // brake (see the note above), and the strip off-road must not pick up the
    // buildings either side of a gap, which have their own clamps.
    this.treeNear = Infinity;
    // Not on a long-range line (ai/fastplan.js), which has already gone round them:
    // the strip was reading trunks outside the curve it was on.
    if (trees && !this.wallSeesTrees && !window.__noTreeStrip && !this.planned) {
      this.treeNear = sweepBox(v.world, _origin, _probe, TREE_LOOK, PROPS_ONLY,
        v.body, hw + TREE_STRIP);
      // Zero is a trunk the strip starts already touching, which is one beside
      // the car rather than in front of it -- and stopping for that would park
      // every unit that brushes past a tree. Anything truly ahead and that close
      // is the narrow sweep's, which reads wallNear.
      if (this.treeNear < 0.05) this.treeNear = Infinity;
    }
    return this.wallBias;
  }

  /**
   * How much of a sideways dodge the room on that side will take: nothing with a
   * trunk against the wing, all of it with a lane spare. `dodgeRoom` is the
   * clearance a full dodge wants, and 0 switches the whole thing off for the
   * sweep.
   */
  _dodgeRoom(room) {
    if (!this.dodgeRoom) return 1;
    const have = (room === undefined ? DODGE_LOOK : room) - this.halfWidth;
    return clamp01(have / this.dodgeRoom);
  }

  avoid(others, dt, ignore = null) {
    const v = this.v;
    this._avoidScenery(dt);
    let bias = 0;
    const range = clamp(9 + v.speed * 0.85, 12, 45);

    // ---- give way to a manoeuvre ----
    //
    // A PIT or a box only works if the car running it can get where it needs
    // to be, and in a pursuit of seven cars the main thing in its way is the
    // pursuit. Nothing used to say this: every unit treated every other unit
    // as scenery to nudge around, so a car authorised to strike had to thread
    // its way through the pack at whatever speed the pack was doing.
    //
    // Anyone not running a manoeuvre themselves moves off the line of one that
    // is coming through, and gives up enough speed to let it past. Deliberately
    // short-range and only for the car behind: a unit two hundred metres back
    // is not being held up by anybody.
    this.wayCap = Infinity;
    if (!v.priority) {
      for (const o of others) {
        if (o === v || !o.priority || o.disabled) continue;
        _p.copy(o.position).sub(v.position);
        const behind = -_p.dot(v.forward);          // + when they are behind us
        if (behind < -4 || behind > 32) continue;
        const side = _p.dot(v.left);
        if (Math.abs(side) > 6) continue;
        // Only for someone actually coming through. A car sitting at the same
        // speed two lengths back is just part of the pack.
        const closing = o.linvel.dot(v.forward) - v.forwardSpeed;
        if (closing < 1.0 && behind > 7) continue;
        const urgency = clamp01(1 - behind / 32);
        // Move off their line. Dead astern there is no side to move to, so
        // take whichever way the scenery leaves room.
        //
        // Most of the giving way is done with the throttle, not the wheel. A
        // firm lateral push was tried first and it does let the manoeuvre car
        // through -- at the cost of putting the rest of the pursuit on the
        // verge: on the town map the units well off the carriageway went from
        // 5% of the chase to 15%. On a street with a house either side there
        // is nowhere to move *to*, and easing off works there as well as it
        // does on a dual carriageway.
        const away = Math.abs(side) > 0.8 ? (side >= 0 ? -1 : 1)
          : (this.wallBias >= 0 ? 1 : -1);
        bias += away * urgency * 0.16;
        this.wayCap = Math.min(this.wayCap, Math.max(8, o.speed - 4));
      }
    }

    for (const o of others) {
      if (o === v || o === ignore || (v.ghost && o.isTraffic)) continue;
      _p.copy(o.position).sub(v.position);
      const ahead = _p.dot(v.forward);
      if (ahead < 1 || ahead > range) continue;
      const side = _p.dot(v.left);
      // Both cars' widths, not a constant: what counts as "in the way" depends
      // on how much room the pair of them actually need.
      const clearance = this.halfWidth + (o.spec ? o.spec.dims.w * 0.5 : 0.97) + 0.3
        + v.speed * 0.02;
      if (Math.abs(side) > clearance) continue;
      // Closing speed matters: a car pulling away is not an obstacle.
      const closing = v.forwardSpeed - o.linvel.dot(v.forward);
      if (closing < 1.5) continue;
      const urgency = (1 - ahead / range) * clamp01(closing / 12);
      bias += (side >= 0 ? -1 : 1) * urgency * 0.22;
      // Squarely in the way, and slow or stopped -- a car pulled over that
      // has not got far enough over, traffic queueing: steering round it is
      // not enough on its own, and a unit coming up a single-track lane at
      // 90 km/h drove into one. It may go no faster than it could still stop
      // short at, while the bias above takes it round.
      const overlap = this.halfWidth + (o.spec ? o.spec.dims.w * 0.5 : 0.97);
      if (o.isTraffic && Math.abs(side) < overlap) {
        const gap = ahead - ((v.spec.dims.l + (o.spec ? o.spec.dims.l : 4.6)) * 0.5) - 2;
        const theirs = Math.max(0, o.linvel.dot(v.forward));
        this.wayCap = Math.min(this.wayCap, theirs + Math.sqrt(2 * 6 * Math.max(0, gap)));
      }
    }
    // Do not dodge a car into a tree. A positive bias steers left, so it is the
    // room on the left that has to be there for it -- see the abeam sweeps in
    // _avoidScenery. Scaled rather than switched, because a veto that snaps on
    // and off is a car that saws at the thing it is trying to miss.
    //
    // Only the dodge is held back, never the scenery term: wallBias has looked
    // where it is sending the car, and this has not.
    if (bias > 0) bias *= this._dodgeRoom(this.roomLeft);
    else if (bias < 0) bias *= this._dodgeRoom(this.roomRight);

    this.avoidBias = lerp(this.avoidBias, clamp(bias, -0.35, 0.35), 1 - Math.exp(-8 * dt));
    return this.avoidBias;
  }
}

/**
 * How the stall decision went, across every car, since it was last reset.
 *
 * `stalls` is every time a car sat still long enough to be called stuck while
 * asking to move; `couldDrive` is how many of those had a clear, reachable way
 * to the point it was steering at -- which is to say, how often reversing out
 * was the wrong answer. Read and zeroed by the rigs.
 */
Driver.shoveStats = { stalls: 0, couldDrive: 0, blocked: 0 };

/** Turn-rounds started, finished facing the right way, and given up on. */
Driver.turnStats = { started: 0, done: 0, gaveUp: 0 };

/** Does a segment cross the box |x| < hx, z0 < z < z1? */
function segmentHitsBox(x0, z0, x1, z1, hx, zMin, zMax) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const [p, q] of [[-dx, x0 + hx], [dx, hx - x0], [-dz, z0 - zMin], [dz, zMax - z0]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const u = q / p;
    if (p < 0) { if (u > t1) return false; if (u > t0) t0 = u; }
    else { if (u < t0) return false; if (u < t1) t1 = u; }
  }
  return true;
}
