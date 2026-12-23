// Raycast vehicle simulation.
//
// The chassis is a single Rapier rigid body. Each wheel is a downward ray from
// a suspension mount; the spring/damper it finds supplies the vertical load,
// and that load feeds the tyre model in tyre.js. Nothing about the car's
// behaviour is scripted -- body roll comes from four springs at four corners,
// weight transfer comes from the resulting load changes, and understeer or
// oversteer comes from load-sensitive grip on the front or rear axle.
//
// Every car in the game, player and police alike, runs this exact code. The
// police have no grip advantage: when an officer botches a PIT manoeuvre they
// spin out for the same reasons you would.

import * as THREE from 'three';
import { RAPIER, GROUP, groups, raycast, RAY_GROUNDS, RAY_WHEELS, EDGE_FACE } from './world.js';

/** Through a hedge: this share of the speed, lost over this many seconds. */
const HEDGE_LOSS = 0.40;
/**
 * Damage by where it is, for the car you drive (Vehicle.zoneDamage). A crushed front: the top speed held to FRONT_TOP of top gear's
 * redline speed, and the engine cutting out SPLUTTER_RATE times a second at worst, for SPLUTTER_FOR s. A damaged side: the steering pulled
 * SIDE_PULL rad towards it and wobbling SIDE_WOBBLE rad, each at full damage.
 */
const FRONT_TOP = [0.75, 0.45];
const SPLUTTER_RATE = 0.25;
const SPLUTTER_FOR = [0.25, 0.6];
const SIDE_PULL = 0.012;
const SIDE_WOBBLE = 0.02;
/**
 * Badly hurt all over, the car you drive: from WRECK_FROM of its damage (the red on the bar) to all of it, the top speed comes down to
 * WRECK_TOP of top gear's, the engine cuts out up to WRECK_SPLUTTER times a second, and the steering wanders WRECK_WOBBLE rad. "When
 * you're 100% damage, or when you start getting into the red zone ... it needs to be a bit harder to drive, because my dad, and he's
 * really bad at driving, got to level 6 ... he just kept going, even over spike strips."
 */
const WRECK_FROM = 0.7;
const WRECK_TOP = 0.5;
const WRECK_SPLUTTER = 0.7;
const WRECK_WOBBLE = 0.05;
/**
 * Bent, the car you drive (Vehicle.bend, pullSide): "it kind of just swerves, not very realistic ... it should kind of lean one way
 * ... it rapidly decreases your turning on one either left or right. It can't turn anywhere near as far. Also ... much worse, the
 * 100% damage when it gets into the red zone." The wobble that was here is gone (`window.__oldPull` has it back). Instead, from
 * BEND_FROM of its damage to BEND_FULL (sooner with a side stoved in: BEND_SIDE times that side's share), the steering is pulled
 * BEND_PULL rad towards one side at speed (BEND_SLOW to BEND_FAST m/s), BEND_PULL_WRECK at the end of the red; and lock the other way
 * is cut by BEND_LOCK of itself, up to BEND_LOCK_WRECK. In the red: top speed WRECK_TOP_BENT of top gear's, the engine cutting out
 * WRECK_SPLUTTER_BENT times a second.
 */
const BEND_FROM = 0.12, BEND_FULL = 0.9, BEND_SIDE = 1.6, BEND_SIDE_CLEAR = 0.03;
const BEND_SLOW = 3, BEND_FAST = 14;
const BEND_PULL = 0.03, BEND_PULL_WRECK = 0.045;
const BEND_LOCK = 0.55, BEND_LOCK_WRECK = 0.7;
const WRECK_PLAY = 0.008;
const WRECK_TOP_BENT = 0.33;
/**
 * And not before the bar goes orange: "your car starts to lean when you have like no orange damage. It should start to steer slightly
 * weird when you have orange damage ... at 100% damage ... it's a good leaning at the moment ... but it should go even slower at 100%
 * damage, and also be a slightly less fast acceleration." Bent from BEND_ORANGE (the HUD's orange, hud.js) only, a side counting
 * from there too; at the end of the red, top speed WRECK_TOP_LAST of top gear's and WRECK_TORQUE of the engine's pull.
 * `window.__oldBend` for before.
 */
const BULL_SAVE = 0.7;
/**
 * Nor anything taken off the engine before the orange: "With the damage, it shouldn't slow you down or give any effect until it ... says
 * into its orange ... and then it shouldn't be quite as fast." A crushed front held the top speed to FRONT_TOP, and cut out, from 3% of
 * damage. Now from ORANGE (where the bar turns, hud.js), whatever is crushed, the top speed is held to ORANGE_TOP of top gear's and the
 * engine pulls ORANGE_PULL of what it did: the first of each as it turns, the second (or what a crushed front is worth, if that is less)
 * by the red (WRECK_FROM). No splutter before it either. `window.__oldDent` for before.
 */
const ORANGE = 0.355, ORANGE_TOP = [0.68, 0.5], ORANGE_PULL = [0.95, 0.85];
/** Vehicle._boatPass: how deep the hull sits, m; its bob's damping; push, m/s^2 at full throttle; drag along and sideways; rudder. */
/** A corner of the hull this near the ground under it, m, is on it (Vehicle.groundAt, set by game/boats.js). */
const BOAT_TOUCH = 0.15;
const BOAT_SINK = window.__oldBoatSit ? 0.35 : 0.6, BOAT_DAMP = 3.2, BOAT_THRUST = 6.5, BOAT_DRAG = 0.012, BOAT_KEEL = 1.6, BOAT_TURN = 1.1, BOAT_YAW_DAMP = 1.4;
/** What the rudder hard over costs in way, as a share of BOAT_DRAG's own kind. At none a boat flat out could not be turned round in
 *  Ashfield's river: it needed 48 m, and the river is 48 m. (tests/river.js turning) */
const BOAT_HELM = 0.028;
const BEND_ORANGE = 0.35, WRECK_TOP_LAST = 0.24, WRECK_TORQUE = 0.6;
const WRECK_SPLUTTER_BENT = 1.4;
/** Coasting off every pedal: none of the player's lift-off drag (Vehicle._liftOff) on a downhill this steep (sine). */
const LIFT_FREE_GRADE = 0.06;
const HEDGE_DRAG = 0.8;
/** How hard going into one feels to the camera and the sound, as an impact in m/s. */
const HEDGE_THUMP = 5;
/** Landing from a jump (_landingSettle): off the ground at least this long, s; for this long after, s; how hard, per s. */
const LAND_AIR = 0.5;
const LAND_SETTLE = 0.7;
const LAND_DAMP = 7;
const HEDGE_QUERY = groups(0xFFFF, GROUP.HEDGE);
/** _guardFlip: the tilt it starts at, radians (about 23 degrees), and how hard it rights the car. */
const FLIP_FROM = 0.4;
const FLIP_RIGHT = 3.0;
/** Vehicle._onSteepHill: ground rising more than this, m a metre, is a steep hill. */
const STEEP_HILL = 0.25;
/** Steadying in the air (_airLevel): after this long, this far up, m, its tumble taken out this quickly. */
const AIR_AFTER = 0.3;
/** A slipping clutch pulling away in first: held at this share of the way from idle to the redline. */
const CLUTCH_SLIP = 0.35;
const AIR_CLEAR = 1.6;
const AIR_GRIP = 5;
/** How much of a landing's vertical stop counts as an impact. See postStep. */
const LANDING_SHARE = 0.35;
/** What a hit costs when all the car touched was the ground. See _onlyGround. */
const GROUND_SHARE = 0.35;
/** The knock below which takeImpact charges nothing; _onlyGround is only asked above it. */
const IMPACT_FROM = 2.6;
/** Half the height of the keel under a car on a hilly map, m. See _hillContact. */
const KEEL_H = 0.08;
/** The share of its speed along the ground a car keeps when the keel meets the hill. See _rideUpHill. */
const HILL_KEEP = 0.985;
/** Easing the steering (spec.steering.ease, seconds): nothing below this speed, all of it above, m/s; not past this slip, rad. */
/**
 * After touching another car (spec.bumpGrip): how long the grip takes to come back, s. "If they're in
 * contact with another vehicle, that gives them normal levels of grip ... so they can slide around
 * the ground if you hit them hard ... then they come out of contact, they become 100% grip again."
 */
const BUMP_BACK = 1.0;
/** A knock harder than this, m/s, is kept as lastHit, with its direction, for anything that wants to show it. */
const HIT_KEEP = 4;
/** Vehicle._keelKick: the most upward speed the ground alone may add in one physics step, m/s; not below this speed, m/s. */
const KICK_STEP = 1.2;
const KICK_SPEED = 12;
/** Vehicle._tyrePass: ground steeper than this (its normal's y; 0.83 is about 34 degrees) starts to push along its normal, all of it by FACE_ALL (about 55). */
const FACE_FROM = window.__faceFrom || 0.83, FACE_ALL = 0.57;
/** Below this, m/s, every car's keel kick is held to KICK_STEP a step (Vehicle._keelKick), not only the police's. */
const HOP_SPEED = window.__hopSpeed || 22;
/** Vehicle._airLevel: this much more of g, down, on a car in the air below HOP_SPEED. */
const AIR_PULL = window.__airPull === undefined ? 0.8 : window.__airPull;
/** The same after a landing somebody can see (spec.landGrip), s. */
const LAND_LOOSE_BACK = 1.2;
const EASE_FROM = 16;
const EASE_FULL = 28;
const EASE_SLIP = 0.12;
import {
  tyreForces, slipRatioOf, slipAngleOf, slipIntensity, loadedMu,
  TYRE_ROAD, TYRE_GRASS, TYRE_PAVED,
} from './tyre.js';
import { clamp, clamp01, lerp, damp, sign, moveTowards, smoothstep, TAU } from '../util/math.js';

/**
 * How the rubber band's extra grip is split front to rear -- see _assistGrip.
 * They average one, so the total help is unchanged and only the balance moves.
 */
/**
 * The rotation assist: the speed below which a car is manoeuvring rather than
 * cornering, and how hard the help pushes. See the assist in the force update.
 */
const ROTATE_FROM = 9;
const ROTATE_FORCE = 7;

/**
 * The drift assist. Not the same thing as the rotation assist above: that one
 * makes up a yaw-rate shortfall, this one holds a chosen slip angle through a
 * corner. Below this speed a slide is a spin, not a drift.
 */
const DRIFT_FROM = 12;
const DRIFT_FORCE = 9;

/**
 * The spin guard: below this speed a car is parking, not spinning. See
 * Vehicle._guardSpin.
 */
const GUARD_FROM = 5;

const ASSIST_GRIP_FRONT = 0.65;
const ASSIST_GRIP_REAR = 1.35;


/** Indices match the surface grid built in world/citygen.js. */
const SURFACE_TYRES = [TYRE_GRASS, TYRE_ROAD, TYRE_PAVED];

/**
 * What a shunt from another police car costs, as a fraction of the same shunt
 * from anybody else. See takeImpact.
 */
const FRIENDLY = 0.35;

/**
 * Police cars hit by the car being chased (you, or a civilian they are after): "I just think it should almost be easier to wreck the
 * police cars ... if you hit them, I want them to have less health. ... Maybe not hitting civilian cars less so, unless obviously
 * they're in pursuit of the civilian car, and hitting buildings, keep them like at the current strongness." A knock counts from
 * QUARRY_FREE m/s instead of 2.6, and costs QUARRY_HIT times as much. See tests/policewreck.js.
 */
const QUARRY_FREE = 1.6, QUARRY_HIT = 1.6;
/**
 * And the fast ones on a police car (spec.fastHit: not the van or the SUV) cost more again: "if we're going really fast and I hit
 * them, then I want them to die. A bit easier." From FAST_FROM m/s of change (60 km/h into one standing is about 7.8, unchanged)
 * up to 1 + FAST_HIT times at FAST_FULL (110 km/h is about 14.5: one ram, was two).
 */
const FAST_FROM = 9, FAST_FULL = 14, FAST_HIT = 0.8;
let QUARRY = null;
/**
 * Wrecked by a hard one: "If you like smash into one at high speed, you wreck it. I'd like it almost kind of like it kind of slides
 * to the side, and it might flip. It might like spin and flip a few times. But make it look pretty realistic." From TUMBLE_FROM m/s
 * of change in the hit that finished it, up to full at TUMBLE_FULL: a spin of TUMBLE_YAW rad/s, a roll away from the hit of
 * TUMBLE_ROLL (times a chance between TUMBLE_LUCK), and the near wheels lifted by TUMBLE_LIFT m/s.
 */
const TUMBLE_FROM = 6, TUMBLE_FULL = 16;
const TUMBLE_YAW = [1.5, 4], TUMBLE_ROLL = [1.5, 8], TUMBLE_LUCK = [0.6, 1.35], TUMBLE_LIFT = [0.6, 3.2];
/** The car being chased this frame (Game.quarry), for takeImpact. */
export function setQuarry(v) { QUARRY = v; }

/**
 * How far the ground may stand above the flat collision plate.
 *
 * Ground height comes from `sim.heightAt` rather than from geometry: the world
 * has one flat plate under it, and the field says how high the surface really
 * is at a given point. That is what puts the kerbs in -- and it is deliberately
 * the same mechanism terrain would use. Give `heightAt` a hill and cars drive
 * over it, pitching and rolling on its gradient, without another line changing
 * here, because the suspension already lifts the contact and tilts the normal
 * by whatever the field says.
 *
 * The one thing that has to keep up is this number: the suspension ray must
 * still reach the plate from a wheel standing on top of whatever the field
 * returns, so it has to cover the field's full relief. A metre is ample for
 * kerbs; hills would set it to however much they rise. (The visible ground
 * plane would have to follow the field as well, which it does not yet -- it is
 * flat, and at kerb scale nobody can tell.)
 */
const GROUND_RELIEF = 1.0;

/**
 * How far along a ray from `o` in direction `d` it first meets the ground
 * `H`, up to `far`; Infinity if it does not get there. 0 if `o` is already
 * under it.
 *
 * It was three steps of "how far down is the ground under where I would be",
 * which converges only while the slope times the ray's lean is under one. A car
 * leaning 50 degrees on the bank beside the quarry track is well past that:
 * the steps flew apart, came back with the ground a metre *above* the wheel's
 * mount, and the suspension, fully compressed on nothing, threw the car ten
 * metres up onto its roof -- with its skid marks drawn up there in the air.
 * "The car was like flying in midair doing weird stuff because I went up that
 * mound. Tyre tracks still appear. Like above me." Now bracketed and closed in
 * on (regula falsi, Illinois), which cannot leave the bracket.
 */
function groundAlong(H, o, d, far) {
  const f = (t) => o.y + d.y * t - H(o.x + d.x * t, o.z + d.z * t);
  let a = 0, fa = f(0);
  if (fa <= 0) return 0;
  let b = far, fb = f(far);
  if (fb > 0) {
    // Over a crest the ray can dip into the ground and out again.
    b = far * 0.5; fb = f(b);
    if (fb > 0) return Infinity;
  }
  let side = 0;
  for (let it = 0; it < 6; it++) {
    const t = (a * fb - b * fa) / (fb - fa), ft = f(t);
    if (ft > 0) { a = t; fa = ft; if (side === -1) fb *= 0.5; side = -1; }
    else { b = t; fb = ft; if (side === 1) fa *= 0.5; side = 1; }
    if (Math.abs(ft) < 1e-3) return t;
  }
  return (a * fb - b * fa) / (fb - fa);
}

/** What a punctured tyre is left with: a third of its grip. */
const FLAT = 0.34;

// Scratch vectors. Allocating inside the substep loop would thrash the GC at
// 120 Hz across twenty cars, which shows up immediately as frame stutter.
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _wf = new THREE.Vector3();
const _wl = new THREE.Vector3();
const _qs = new THREE.Quaternion();

const AXIS_F = new THREE.Vector3(0, 0, 1);
const AXIS_U = new THREE.Vector3(0, 1, 0);
const AXIS_L = new THREE.Vector3(1, 0, 0);

/** Linear interpolation over a [rpm, torque] table. */
function torqueAt(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1];
  const last = curve[curve.length - 1];
  if (rpm >= last[0]) return last[1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1];
      return lerp(t0, t1, (rpm - r0) / (r1 - r0));
    }
  }
  return last[1];
}

/**
 * Ackermann steering geometry: on a turn the inner wheel must trace a tighter
 * arc than the outer one, or it scrubs. Returns [leftAngle, rightAngle].
 * Positive `delta` is a left turn.
 */
function ackermann(delta, wheelbase, track) {
  const a = Math.abs(delta);
  if (a < 1e-4) return [delta, delta];
  const R = wheelbase / Math.tan(a);
  const inner = Math.atan(wheelbase / Math.max(0.6, R - track * 0.5));
  const outer = Math.atan(wheelbase / (R + track * 0.5));
  return delta > 0 ? [inner, outer] : [-outer, -inner];
}

export class Vehicle {
  /**
   * @param sim  { world, surfaceAt(x,z) }
   * @param spec vehicle definition from game/vehicles.js
   */
  constructor(sim, spec, { position = { x: 0, y: 1, z: 0 }, heading = 0, id = 0 } = {}) {
    this.sim = sim;
    this.world = sim.world;
    this.spec = spec;
    this.id = id;

    // ---- control inputs, 0..1 except steer which is -1..1 ----
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutchKick: false };

    // ---- drivetrain state ----
    this.gear = 1;            // -1 reverse, 0 neutral, 1..n forward
    this.rpm = spec.engine.idleRpm;
    this.clutch = 1;          // 0 disengaged .. 1 fully engaged
    this.shiftTimer = 0;
    this.shiftLock = 0;
    this.kickTimer = 0;
    this.reverseHold = 0;
    this.forwardHold = 0;
    this.steerAngle = 0;      // current road-wheel angle, radians, + = left
    this.steerLimit = spec.steering.maxAngle;

    // Rubber-band assistance, driven from outside. Police units run with this
    // while they are closing from a distance and lose it entirely once they
    // are on top of the target, so the decisive part of a chase is fought on
    // equal terms.
    //   boost     multiplies engine torque and divides drag -> higher top speed
    //   grip      multiplies tyre grip
    //   steer     multiplies the grip-limited steering lock
    //   stability 0..1, how hard the car resists getting out of shape
    //   rotate    0..1, how hard it is helped *into* a corner it is running wide of
    //   shielded  true while a unit is still on its way -- a crash en route
    //             should cost it time, not put it out of the chase entirely
    this.assist = {
      boost: 1, grip: 1, stability: 0, steer: 1, rotate: 0, drift: 0, shielded: false,
      // The most a car may be sideways, in radians; 0 is no guard. See
      // _guardSpin.
      noSpin: 0,
    };
    this._knocked = 0;

    // ---- condition ----
    this.damage = 0;          // 0 pristine .. 1 wrecked
    this.disabled = false;
    this.flippedFor = 0;

    // ---- telemetry read by the camera, HUD, AI and effects ----
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    // Where the car was at the start of the current physics substep. The
    // frame is drawn somewhere between this and where it is now -- see
    // Game._render. Nothing in the simulation reads them.
    this.prevPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    // Multiplies what a hit costs this particular car. Everything drives the
    // same way and takes the same knocks; this is the one dial on top, and
    // only one thing turns it. See core/platform.js.
    this.linvel = new THREE.Vector3();
    this.angvel = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, 1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.left = new THREE.Vector3(1, 0, 0);
    this.speed = 0;           // m/s, magnitude
    this.forwardSpeed = 0;    // m/s along the nose, signed
    this.lateralSpeed = 0;
    this.slipAngleBody = 0;   // chassis slip angle -- how sideways the car is
    this.yawRate = 0;
    this.grounded = 0;        // number of wheels touching
    this.airborne = false;
    this.maxSlip = 0;         // worst wheel, drives smoke and skid marks
    this._driftHold = false;  // tyres saturate instead of falling off; see _driftHold

    this._prevVel = new THREE.Vector3();
    this._prevYaw = 0;
    // Turns a change in spin into the change in speed that carries the same
    // energy: the body's radius of gyration about its middle, treating it as
    // a uniform box. So a spin stopped by a wall costs what a straight hit
    // with as much energy behind it would, no more.
    this._lever = Math.hypot(spec.dims.l, spec.dims.w) / Math.sqrt(12);

    this._buildBody(position, heading);
    this._buildWheels();

    // Populate the transform immediately. Otherwise everything reads (0,0,0)
    // until the first physics step, and an officer spawned this frame plans
    // its first route from the middle of the map.
    this._readState();
    this._prevVel.copy(this.linvel);
  }

  /** What the bodywork collides with, from here on. */
  meets(filter) {
    this._meets = filter;
    if (!this.collider) return;
    this.collider.setCollisionGroups(groups(
      GROUP.VEHICLE | (this._isTraffic ? 0 : GROUP.FORCE),
      this._ghost ? filter & ~GROUP.VEHICLE : filter,
    ));
  }

  /** Civilian traffic: the one kind of car a ghost goes through. */
  get isTraffic() { return !!this._isTraffic; }
  set isTraffic(on) { if (on !== this._isTraffic) { this._isTraffic = on; this.meets(this._meets); } }

  /** Going through the traffic (Officer._ghosting). */
  get ghost() { return !!this._ghost; }
  set ghost(on) { if (on !== !!this._ghost) { this._ghost = on; this.meets(this._meets); } }

  /**
   * Set the body velocity without it being mistaken for a collision.
   * postStep infers impacts from sudden velocity changes, so anything that
   * moves the car by fiat has to keep the reference in step.
   */
  setVelocity(v) {
    this.body.setLinvel(v, true);
    this._prevVel.set(v.x, v.y, v.z);
    this.linvel.copy(this._prevVel);
    // Spin the wheels up to match. Leaving them stopped under a car doing
    // 80 km/h is a full-lock braking event as far as the tyre model is
    // concerned, and the car sheds speed the instant it appears.
    const along = this._prevVel.dot(this.forward);
    for (const w of this.wheels) w.omega = along / w.radius;
  }

  // ------------------------------------------------------------------ setup

  _buildBody(position, heading) {
    const s = this.spec;
    const { w, h, l } = s.dims;

    const half = heading * 0.5;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
      .setLinearDamping(0.02)
      .setAngularDamping(0.15)
      .setCanSleep(false);

    // The body origin IS the centre of mass, so wheel offsets are measured
    // from it directly and the static axle loads come out right by construction.
    const m = s.mass;
    const inertia = {
      x: (m / 12) * (h * h + l * l) * ((s.inertiaScale && s.inertiaScale.pitch) || 1),
      y: (m / 12) * (w * w + l * l) * ((s.inertiaScale && s.inertiaScale.yaw) || 1),
      z: (m / 12) * (w * w + h * h) * ((s.inertiaScale && s.inertiaScale.roll) || 1),
    };
    desc.setAdditionalMassProperties(
      m,
      { x: 0, y: 0, z: 0 },
      inertia,
      { x: 0, y: 0, z: 0, w: 1 },
    );

    this.body = this.world.createRigidBody(desc);

    const colDesc = RAPIER.ColliderDesc
      .cuboid(w * 0.5, h * 0.5, l * 0.5)
      // colliderZ is for a body that is not centred on its centre of mass --
      // a mid-engined car carries more of its length ahead of the CoM.
      .setTranslation(0, s.colliderY === undefined ? 0.1 : s.colliderY, s.colliderZ || 0)
      .setDensity(0)                 // mass comes from setAdditionalMassProperties
      // Bodywork on bodywork slides. "When ... a police car ... has its front
      // against your side ... sometimes you can't actually go forwards. It's
      // like there's too much friction ... there needs to be friction, but
      // there needs to be slightly less." 0.35 to 0.2: pushed on the door by a
      // patrol car, the Runner gets 2.9 m in two seconds from a standstill
      // instead of 2.4, against 3.6 with nobody there (tests/pinfree.js).
      .setFriction(0.2)
      .setRestitution(0.12)
      .setCollisionGroups(groups(GROUP.VEHICLE | GROUP.FORCE, 0xFFFF));

    this.collider = this.world.createCollider(colDesc, this.body);
    this.collider.__vehicle = this;
    this._meets = 0xFFFF;

    // On a hilly map, a keel: a low box under the middle of the car that meets
    // the hill and nothing else, while the bodywork itself does not. See
    // _hillContact.
    // Traffic stays on the roads, where the wheels carry it, and is many:
    // testing its bodywork against the hill every step was a large share of
    // what each traffic car cost. It does without -- no keel, and the body
    // never meets the hill (game/traffic.js removes one that comes to grief).
    if (this.sim.terrainAt && s.traffic) {
      this.meets(0xFFFF & ~GROUP.HILL);
    } else if (this.sim.terrainAt && window.__keel !== false) {
      const keelY = (s.colliderY === undefined ? 0.1 : s.colliderY) - h * 0.5 + KEEL_H;
      this.keel = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w * 0.3, KEEL_H, l * 0.3)
          .setTranslation(0, keelY, s.colliderZ || 0)
          .setDensity(0)
          // Sliding, not gripping: when it touches, it turns the car up the
          // slope rather than holding it where it is.
          .setFriction(0)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setRestitution(0)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(groups(GROUP.VEHICLE, GROUP.HILL)),
        this.body,
      );
      this.keel.__vehicle = this;
      this._hillFree = false;
    }
  }

  /**
   * Turned up the slope, not stopped by it.
   *
   * A car bottoming out where a slope steepens has the ground turn its path
   * upward, and the stop that goes with that took far more speed than turning
   * should: the nose meets the slope, the solver stops it, "I just hit an
   * invisible wall". Upright, touching nothing but the hill on the keel, and
   * not coming down out of the air, the car keeps HILL_KEEP of the speed it
   * had along the ground; the solver still decides which way it is now going.
   * The same kind of cheat as _guardSpin and _guardFlip.
   */
  _rideUpHill() {
    if (!this.keel || !this._hillFree || window.__rideUp === false) return;
    const pv = this._prevVel;
    if (pv.y < -3) return;                      // a landing, not a slope
    const before = Math.hypot(pv.x, pv.z);
    if (before < 8) return;
    const lv = this.body.linvel();
    const now = Math.hypot(lv.x, lv.z);
    const want = before * HILL_KEEP;
    if (now >= want) return;
    let hill = false, other = false;
    this.world.contactPairsWith(this.keel, (o) => {
      let t = false;
      this.world.contactPair(this.keel, o, (m) => { if (m.numContacts() > 0) t = true; });
      if (t) hill = true;
    });
    if (!hill) return;
    this.world.contactPairsWith(this.collider, (o) => {
      // The flat plate under the map is the ground as well. Counted as something in the way, it
      // switched this off on exactly the slopes it is for: tests/hillcharge.js. "One almost hit an
      // invisible wall when it was going up a hill and just bounced back."
      if (((o.collisionGroups() >>> 16) & 0xFFFF) & GROUP.TERRAIN) return;
      let t = false;
      this.world.contactPair(this.collider, o, (m) => { if (m.numContacts() > 0) t = true; });
      if (t) other = true;
    });
    if (other) return;
    // Stopped dead -- 57 km/h to under 1 in one step, the car on its keel with the springs through --
    // was left alone, for want of a direction to put the speed back along: the commonest case of the
    // very thing this is for. "When you go up a really steep hill really fast ... hitting that
    // invisible wall." The way it was going, then.
    const dead = now < 0.5;
    let nx, nz;
    if (window.__oldRideUp) {
      const bx = dead ? pv.x : lv.x, bz = dead ? pv.z : lv.z, bl = dead ? before : now, k = want / bl;
      nx = bx * k; nz = bz * k;
    } else {
      // Put back along the way it was going, and only that. Scaled up whole, the speed went back along whatever
      // way the solver had turned the car -- a keel caught on the hill at 158 km/h was left going 12 m/s sideways
      // and 4 on, and came out of this 41 m/s sideways: "hit invisible barrier and then fly sideways and go flying"
      // (tests/hillfling.js). The sideways part the step left is kept as it is, never made bigger.
      const ux = pv.x / before, uz = pv.z / before;
      const on = dead ? 0 : Math.max(0, lv.x * ux + lv.z * uz);
      const sx = dead ? 0 : lv.x - on * ux, sz = dead ? 0 : lv.z - on * uz;
      const back = Math.sqrt(Math.max(0, want * want - sx * sx - sz * sz));
      if (back <= on) return;
      nx = sx + ux * back; nz = sz + uz * back;
    }
    const bl = Math.hypot(nx, nz) || 1;
    // What it keeps along the ground it does not also get upward: the solver's bounce on top of the
    // speed threw a car 30 m/s into the air and on to its roof. No more than the slope asks.
    // Holding it to at least what the slope asks as well was tried, for a car stopped dead with the
    // springs through (63 km/h to 6 on a 39% slope): it threw cars, and rolled 3 police cars in 120
    // runs of tests/hillcharge.js against none.
    let vy = lv.y;
    if (vy > 0 && this.sim.heightAt) {
      const ux = nx / bl, uz = nz / bl, px = this.position.x, pz = this.position.z;
      const grade = Math.max(0, (this.sim.heightAt(px + ux * 3, pz + uz * 3) - this.sim.heightAt(px, pz)) / 3);
      vy = Math.min(vy, want * grade + 1);
    }
    this.body.setLinvel({ x: nx, y: vy, z: nz }, true);
  }

  /**
   * The bodywork does not hit the hill while the car is the right way up.
   *
   * "I was running really fast and tried to go up this really steep hill ...
   * it almost pushed me into the ground ... I just hit an invisible wall."
   * The body's box reaches past the front wheels, and at speed into a steep
   * slope the nose met the heightfield before the front wheels had climbed
   * it: the solver stopped the car dead -- 40 m/s gone in one frame at
   * 200 km/h. The wheels already ride the slope (their rays follow the
   * drawn ground), so upright the body is left out of it and only the keel,
   * under the middle, stops it sinking in when the springs are through.
   * On its side or its roof the whole body meets the hill again, or a car
   * that rolled would fall into it.
   */
  _hillContact() {
    if (!this.keel) return;
    const free = this.up.y > 0.5;
    if (free === this._hillFree) return;
    this._hillFree = free;
    this.meets(free ? 0xFFFF & ~GROUP.HILL : 0xFFFF);
  }

  /**
   * A car another machine owns, on a hilly map: what it collides with here. It is never stepped like a car
   * of our own (Game._netDriveRemote pulls it after what its owner says), so _hillContact never ran for it
   * and its bodywork met the hill: up a steep slope at speed the nose hit the heightfield and it stopped dead
   * for a frame before the pull dragged it on. "Hitting an invisible wall on the ground. Happened a lot in
   * multiplayer today ... I saw police cars do it quite a lot." Where it is is its owner's to say: here it
   * meets the hill with neither body nor keel, and the pull holds it to the height it is sent.
   * `window.__remoteHill`: 'old' as before, 'body' only the bodywork kept off (as _hillContact).
   */
  remoteHill() {
    if (!this.keel) return;
    const mode = window.__remoteHill || 'none';
    const want = mode === 'old' ? 'old' : mode === 'body' ? (this.up.y > 0.5 ? 'body' : 'old') : 'none';
    if (want === this._remoteHill) return;
    this._remoteHill = want;
    this.meets(want === 'old' ? 0xFFFF : 0xFFFF & ~GROUP.HILL);
    this.keel.setCollisionGroups(groups(GROUP.VEHICLE, want === 'none' ? 0 : GROUP.HILL));
  }

  _buildWheels() {
    const s = this.spec;
    // Distance from the centre of mass to each axle, derived from the front
    // weight distribution so the static loads match the spec.
    const a = s.wheelbase * (1 - s.frontWeight);   // CoM -> front axle
    const b = s.wheelbase * s.frontWeight;         // CoM -> rear axle
    const tf = s.trackFront * 0.5;
    const tr = s.trackRear * 0.5;
    const my = s.suspension.mountY;

    // +X is the car's left, +Z is forward.
    const layout = [
      { name: 'FL', pos: new THREE.Vector3(+tf, my, +a), front: true,  side: +1 },
      { name: 'FR', pos: new THREE.Vector3(-tf, my, +a), front: true,  side: -1 },
      { name: 'RL', pos: new THREE.Vector3(+tr, my, -b), front: false, side: +1 },
      { name: 'RR', pos: new THREE.Vector3(-tr, my, -b), front: false, side: -1 },
    ];

    this.wheels = layout.map((cfg) => Object.assign({}, cfg, {
      radius: s.wheelRadius,
      omega: 0,               // spin rate, rad/s
      spin: 0,                // accumulated angle, for rendering
      steer: 0,
      compression: s.suspension.rest * 0.25,
      prevCompression: s.suspension.rest * 0.25,
      grounded: false,
      load: 0,
      slipRatio: 0,
      slipAngle: 0,
      slip: 0,
      condition: 1,           // 1 healthy, 0 shredded (spike strips reduce this)
      surface: 1,
      arb: 0,
      absTrim: 1,             // anti-lock torque trim, integrated on slip error
      contact: new THREE.Vector3(),
      normal: new THREE.Vector3(0, 1, 0),
      worldPos: new THREE.Vector3(),
      Fx: 0,
      Fy: 0,
    }));

    this.drivenWheels = s.drive === 'fwd' ? [0, 1] : s.drive === 'awd' ? [0, 1, 2, 3] : [2, 3];
  }

  // ------------------------------------------------------------------ input

  /**
   * The pedal that makes the car go, whichever direction it is pointing.
   * In reverse the two swap, so holding the brake reverses and tapping the
   * throttle brings you back to a stop and then to first.
   */
  get accelInput() { return this.gear === -1 ? this.controls.brake : this.controls.throttle; }
  get brakeInput() { return this.gear === -1 ? this.controls.throttle : this.controls.brake; }

  setControls(c) {
    const t = this.controls;
    t.throttle = clamp01(c.throttle || 0);
    t.brake = clamp01(c.brake || 0);
    t.steer = clamp(c.steer || 0, -1, 1);
    t.handbrake = clamp01(c.handbrake || 0);
    t.clutchKick = !!c.clutchKick;
  }

  // -------------------------------------------------------------- main step

  /** Called once per physics substep, before world.step(). */
  prepare(dt) {
    if (this.spec.boat) { this._readState(); this.body.resetForces(false); this.body.resetTorques(false); this._boatPass(dt); return; }
    this._readState();
    if (this.assist.noSpin > 0) this._guardSpin(dt);
    // The same on a steep hill for anybody's car, with a wheel down and under HOP_SPEED: "it's just pretty weird physics when you're
    // going up these big hills". One wheel meeting a bank at 8 mph rolled it over (9 of 35 rough climbs in tests/hop.js; 0 with this).
    // Not in the air (cliffs tumble as they did), not on the flat, not at speed. `window.__oldHillFlip` for before.
    if (this.assist.noFlip || this._onSteepHill()) this._guardFlip();
    this._airLevel(dt);
    this._hillContact();
    this._updateSteering(dt);

    const driveTorque = this._updateDrivetrain(dt);

    this.body.resetForces(false);
    this.body.resetTorques(false);

    this._bumpPass(dt);
    this._suspensionPass(dt);
    this._antiRollPass();
    this._tyrePass(dt, driveTorque);
    this._aeroPass();
  }

  /**
   * A boat (game/vehicles.js boatSpec): held up at BOAT_POINTS round the hull by springs to the water's level (Vehicle.waterAt, the
   * map's), damped; pushed along by the throttle and back by the brake while its stern is in the water; dragged hard sideways (the
   * keel) and less along; turned by the wheel at speed (the rudder). Aground, it sits on its collider and is dragged to a stop.
   */
  _boatPass(dt) {
    const at = Vehicle.waterAt, b = this.body, m = b.mass(), c = this.controls || {};
    // On the slipway's cradle (game/slipway.js): moved by that, its weight on it.
    if (this.onSlip) { this.boatWet = 4; this.boatAground = 0; b.addForce({ x: 0, y: m * 9.81, z: 0 }, true); return; }
    const t = b.translation(), lv = b.linvel(), av = b.angvel();
    const f = this.forward, l = this.left, u = this.up;
    const hw = this.spec.dims.w * 0.4, hl = this.spec.dims.l * 0.4, low = this.spec.dims.h * 0.5;
    const k = m * 9.81 / (4 * BOAT_SINK);
    // A slow swell under it, so it rides and rolls rather than sitting dead level on the water: "the positioning of the police boat
    // isn't right" -- it sat on top of the sea like a raft, every one at exactly the same height and never tipping. And deeper in
    // the water (BOAT_SINK 0.35 -> 0.6). `window.__oldBoatSit` for before.
    this._swellT = (this._swellT || 0) + dt;
    const st = this._swellT, swell = window.__oldBoatSit ? () => 0
      : (x, z) => 0.10 * Math.sin(st * 1.1 + x * 0.09 + z * 0.05) + 0.06 * Math.sin(st * 1.7 - z * 0.13 + x * 0.04);
    let wet = 0, sternWet = 0, onGround = 0;
    const ground = window.__oldBoatGround ? null : Vehicle.groundAt;
    for (const [a, s] of [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw]]) {
      const px = t.x + f.x * a + l.x * s - u.x * low, py = t.y + f.y * a + l.y * s - u.y * low, pz = t.z + f.z * a + l.z * s - u.z * low;
      if (ground && ground(px, pz) > py - BOAT_TOUCH) onGround++;
      const sea = at ? at(px, pz) : null;
      if (sea === null) continue;
      // Taking on water (game/boats.js Boats._leak): lower in it, till it is under.
      const level = sea + swell(px, pz) - (this.sinkBy || 0);
      const depth = level - py;
      if (depth <= 0) continue;
      wet++;
      if (a < 0) sternWet++;
      // The point's own upward speed: the body's plus the spin's.
      const rx = px - t.x, ry = py - t.y, rz = pz - t.z;
      const vy = lv.y + (av.z * rx - av.x * rz);
      const up = k * Math.min(depth, BOAT_SINK * 4) - BOAT_DAMP * m * 0.25 * vy;
      b.addForceAtPoint({ x: 0, y: Math.max(0, up), z: 0 }, { x: px, y: py, z: pz }, true);
      void ry;
    }
    const along = lv.x * f.x + lv.z * f.z, side = lv.x * l.x + lv.z * l.z;
    this.boatWet = wet;
    this.boatAground = onGround;
    if (wet) {
      // The propeller is at the stern: with the stern up out of the water there is no push. It pushed from any corner in the water, so a
      // boat run up a beach went on up it on its last wet corner: "the boat can move on land ... just make sure there just aren't any
      // bugs like that". And its own push (game/vehicles.js boatSpec boatPush). `window.__oldBoatGround` for before.
      const prop = ground ? sternWet / 2 : 1;
      // Held: brake and handbrake together, no throttle, the way the game holds a car still when it is over (Game._update, on an
      // outcome). In a boat the brake is astern, so busted or out of time afloat it went off backwards at 10 m/s. Now it stops there.
      // `window.__oldBoatPark` for before.
      const held = (c.handbrake || 0) >= 0.5 && (c.brake || 0) >= 0.5 && !((c.throttle || 0) > 0) && !window.__oldBoatPark;
      const push = held ? 0 : ((c.throttle || 0) * BOAT_THRUST - (c.brake || 0) * BOAT_THRUST * (along > 1 ? 0.9 : 0.45)) * (this.spec.boatPush || 1) * (this.leakPush ?? 1) * prop;
      if (held) b.addForce({ x: -lv.x * m * 1.5, y: 0, z: -lv.z * m * 1.5 }, true);
      const helm = (window.__boatHelm ?? BOAT_HELM) * (c.steer || 0) * (c.steer || 0);
      const dragF = (BOAT_DRAG + helm) * along * Math.abs(along), dragS = BOAT_KEEL * side;
      const fx = f.x * (push - dragF) - l.x * dragS, fz = f.z * (push - dragF) - l.z * dragS;
      b.addForce({ x: fx * m, y: 0, z: fz * m }, true);
      // The rudder: more with way on, reversed going astern. And the yaw it has, damped, and the roll and pitch.
      const way = Math.max(-1, Math.min(1, along / 5));
      const turn = (c.steer || 0) * BOAT_TURN * way - av.y * BOAT_YAW_DAMP;
      b.addTorque({ x: -av.x * m * 2, y: turn * m * 3, z: -av.z * m * 2 }, true);
      // Part of it on the ground: dragged by that part, as aground.
      if (onGround) b.addForce({ x: -lv.x * m * 2.5 * onGround / 4, y: 0, z: -lv.z * m * 2.5 * onGround / 4 }, true);
    } else {
      // Aground, or out of the water altogether: dragged to a stop on its keel.
      b.addForce({ x: -lv.x * m * 2.5, y: 0, z: -lv.z * m * 2.5 }, true);
    }
  }

  /**
   * A cheat, on purpose: the car may not spin.
   *
   * "Just make sure they never spin out. You just like to break the laws of
   * physics to make sure they never spin out. It's fine. As long as it looks
   * realistic to the player." Every force-based assist above leans on the car
   * and can be out-leant; this does not ask. Past `assist.noSpin` radians of
   * slip the direction of travel is swung round toward the nose, speed kept,
   * so the car can be a little sideways -- which is what a hard corner looks
   * like -- and never more. And the yaw rate is held to what the tyres could
   * actually be turning the car at, with some room, so the nose cannot whip
   * round on its own with the travel following it, which is a spin by another
   * route.
   *
   * On the ground only: a car in the air or upside down is past saving and
   * pretending otherwise would look wrong.
   */
  _bumpPass(dt) {
    if (!this.spec.bumpGrip) return;
    let on = !!this.bumpSoon;
    if (!on) {
      this.world.contactPairsWith(this.collider, (o) => {
        const c = o.__vehicle;
        if (on || !c || c === this) return;
        this.world.contactPair(this.collider, o, (m) => { if (m.numContacts() > 0) on = true; });
      });
    }
    if (on) this._bumpLand = false;
    this._bump = on ? 1 : Math.max(0, (this._bump || 0) - dt / (this._bumpLand ? LAND_LOOSE_BACK : BUMP_BACK));
  }

  _guardSpin(dt) {
    // Not straight after a knock. A car shunted sideways that shrugs it off and
    // carries on pointing the way it was going reads as a cheat in a way that
    // a car that does not spin on its own does not -- and PIT and ramming are
    // the player's to win.
    if (this._knocked > 0) { this._knocked -= dt; return; }
    if (this.grounded < 3 || this.up.y < 0.7 || this.speed < GUARD_FROM) return;
    const lim = this.assist.noSpin;
    const slip = this.slipAngleBody;
    let changed = false;
    const lv = this.body.linvel();
    let vx = lv.x, vz = lv.z;
    if (Math.abs(slip) > lim && this.forwardSpeed > 0) {
      // Rebuild the horizontal velocity from the nose and its left, at the
      // reduced slip and the same speed.
      const excess = Math.abs(slip) - lim;
      const to = slip - sign(slip) * Math.min(excess, 4 * dt + excess * 0.5);
      const hs = Math.hypot(vx, vz);
      let fx = this.forward.x, fz = this.forward.z;
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      let lx = this.left.x, lz = this.left.z;
      const ll = Math.hypot(lx, lz) || 1; lx /= ll; lz /= ll;
      const nx = hs * (Math.cos(to) * fx + Math.sin(to) * lx);
      const nz = hs * (Math.cos(to) * fz + Math.sin(to) * lz);
      vx = nx; vz = nz;
      changed = true;
    }
    if (changed) this.body.setLinvel({ x: vx, y: lv.y, z: vz }, true);
    // The yaw rate the tyres could hold at this speed, with half again for a
    // car being thrown at a corner, and a floor for slow turns.
    const maxYaw = Math.max(1.2, (1.5 * 1.1 * 9.81) / Math.max(1, this.speed));
    const av = this.body.angvel();
    if (Math.abs(av.y) > maxYaw) {
      this.body.setAngvel({ x: av.x, y: sign(av.y) * maxYaw, z: av.z }, true);
      changed = true;
    }
    if (changed) this._readState();
  }

  /**
   * Another cheat on purpose, and the same deal as _guardSpin: a police car
   * does not roll over. "Make it so the police find it much harder to flip
   * themselves ... quite unlikely for the police to like flip themselves."
   *
   * Past FLIP_FROM of tilt, on the ground or in the air, the car may not
   * rotate any further over, and is turned back toward upright at a rate that
   * grows with the tilt. Under it -- banking on a slope, pitching over a crest,
   * leaning in a corner -- nothing is touched, so it still looks like a car.
   * Only the tipping part of the spin is changed; the yaw and any rotation
   * that does not change the tilt are left alone.
   */
  _onSteepHill() {
    if (!this.sim.terrainAt || this.spec.traffic || !(this.grounded > 0) || this.speed > HOP_SPEED || window.__oldHillFlip) return false;
    // Only asked for a car already well over.
    if (this.up.y > Math.cos(FLIP_FROM)) return false;
    const HY = this.sim.heightAtY, p = this.position, H = HY ? (x, z) => HY(x, z, p.y) : this.sim.heightAt, R = 3;
    return Math.hypot(H(p.x + R, p.z) - H(p.x - R, p.z), H(p.x, p.z + R) - H(p.x, p.z - R)) / (2 * R) > STEEP_HILL;
  }

  _guardFlip() {
    const u = this.up;
    const tilt = Math.acos(clamp(u.y, -1, 1));
    if (tilt < FLIP_FROM) return;
    // The axis that turns `up` toward the sky: up x worldUp.
    let nx = -u.z, nz = u.x;
    const nl = Math.hypot(nx, nz);
    if (nl < 1e-4) { nx = this.forward.x; nz = this.forward.z; } else { nx /= nl; nz /= nl; }
    const av = this.body.angvel();
    const toward = av.x * nx + av.z * nz;
    const want = Math.max(toward, FLIP_RIGHT * (tilt - FLIP_FROM));
    if (want === toward) return;
    this.body.setAngvel({ x: av.x + (want - toward) * nx, y: av.y, z: av.z + (want - toward) * nz }, true);
  }

  /**
   * Steady in the air: a car off the ground for a while stops tumbling. It
   * used to turn back toward upright, as in arcade driving games. "Just a big drop off
   * somewhere where you can like have a massive fall down quarry" -- off the
   * quarry's cliff a car falls for two seconds and more, and whatever pitch it
   * left the edge with turned it over: every run off the top in tests/quarry.js
   * landed on its roof. Only well clear of the ground (AIR_CLEAR) and only
   * after AIR_AFTER in the air, so a car lying on its roof is not stood back
   * up, and a crest's hop is untouched. The yaw is left alone.
   */
  _airLevel(dt) {
    if (this.grounded > 0) { this._airFor = 0; return; }
    this._airFor = (this._airFor || 0) + dt;
    // Heavier off a crest at low speed: "the bounciness of the car, like how light it is ... going like 20 miles an hour, and I kind of
    // bounced and just flew, almost." Below HOP_SPEED, upright, AIR_PULL more of g down while every wheel is off and it is still going up (tests/hop.js). Not
    // the jumps, which are taken faster. `window.__oldHop` for before.
    if (!window.__oldHop && !this.spec.boat && this.up.y > 0.5) {
      const lv = this.body.linvel();
      // Rising only: it hops less high, and comes down no harder than it would have (a drop off a cliff lands as before).
      if (lv.y > 0 && Math.hypot(lv.x, lv.z) < HOP_SPEED) this.body.applyImpulse({ x: 0, y: -AIR_PULL * 9.81 * this.body.mass() * dt, z: 0 }, true);
    }
    if (this._airFor < AIR_AFTER || window.__airLevel === false) return;
    const H = this.sim.heightAt;
    if (H && this.position.y - H(this.position.x, this.position.z) < AIR_CLEAR) return;
    // Only steadied now, not stood up: the tumble it left the edge with dies
    // away and it holds whatever angle it had. "When you jump off a large
    // cliff? I don't want it to self-right in midair. That just looks weird."
    // Turned toward upright (2.5 rad/s a radian), every run off the top landed upright;
    // left alone entirely, the 90 km/h one landed on its roof (tests/quarry.js).
    const av = this.body.angvel();
    const k = 1 - Math.exp(-AIR_GRIP * dt);
    this.body.setAngvel({ x: av.x * (1 - k), y: av.y, z: av.z * (1 - k) }, true);
  }

  /** Called once per physics substep, after world.step(). */
  /**
   * Book a collision of this severity: the damage, and the marks the camera
   * and the sound read.
   *
   * Separate from postStep because in a multiplayer game a hit can be
   * something another machine saw. Each client only simulates its own car
   * properly, so two cars meeting are two half-measurements -- and the side
   * that was hit often missed it entirely, because on its screen the other
   * car is a tenth of a second behind and a little to one side.
   */
  /**
   * Is another police car touching this one right now?
   *
   * The impact itself is inferred from a velocity change, which says how hard
   * but not who by, so the contact is looked up at the moment it is charged
   * for. Colliders carry their vehicle, so the pair is enough.
   */
  _touchingPolice() {
    let friend = false;
    try {
      this.world.contactPairsWith(this.collider, (other) => {
        const v = other && other.__vehicle;
        if (v && v !== this && v.isPolice) friend = true;
      });
    } catch (e) {
      // An older Rapier without the query: charge full price, as before.
    }
    return friend;
  }

  /**
   * On something: a wheel on the ground, or the body resting against
   * anything at all (on its roof, on its side, wedged on a wall).
   */
  resting() {
    if (this.grounded > 0) return true;
    let t = false;
    for (const c of [this.collider, this.keel]) {
      if (!c || t) continue;
      this.world.contactPairsWith(c, (o) => {
        this.world.contactPair(c, o, (m) => { if (m.numContacts() > 0) t = true; });
      });
    }
    return t;
  }

  takeImpact(dv) {
    // The train has it (world/countryextras.js Railway._pushOut), and has charged it already.
    if (this.carried) return;
    // Nor on the winch, whose pulls are no blow, nor bumping the slip's walls as it backs up to it (game/slipway.js).
    if (this.onSlip || this.slipNear) return;
    // How it was moving just before: who drove into whom (Game._checkProvocation, a police car that rammed you).
    if (dv > 2) { (this.hitBefore || (this.hitBefore = new THREE.Vector3())).copy(this._prevVel); this.hitBeforeAt = performance.now(); }
    // Below this a knock is just a knock: kerbs, cones, a scrape along a wall
    // and the ordinary bumping of a pack of cars all sit under it. Raised
    // along with `durability` so bodywork survives a chase that involves
    // contact, which this one always does.
    if (!(dv > (this.spec.quarryHit && QUARRY ? QUARRY_FREE : 2.6))) return;
    // The wall round the edge of the map costs nothing. It is not scenery you
    // drove into, it is the end of the world with something invisible in front
    // of it, and being charged sixty per cent of your bodywork for finding it
    // is a punishment for exploring. It still thuds and shakes the camera --
    // you did hit something -- and every car gets this, not only the police.
    // The nearest thing to it that is worth charging for is 190 m away.
    if (Math.abs(this.position.x) > EDGE_FACE - 6 || Math.abs(this.position.z) > EDGE_FACE - 6) {
      this.lastImpact = dv;
      this.lastImpactAt = performance.now();
      return;
    }
    // Police cars are built to be shunted; `durability` divides the damage
    // so a patrol car survives several hits that would end the player's run.
    // A shielded unit -- one still making its way to the chase -- records the
    // impact for sound and camera but takes none of the damage.
    if (!this.assist.shielded) {
      // One of your own costs less. Two police cars meeting is a paint swap
      // and a bad afternoon for somebody's paperwork, not the end of either
      // car -- and as a police player you catch a lot of them, because the
      // pack is driving at the escapee and you are in the way: "when I'm a
      // police officer, the other police cars seem to do loads of damage".
      // Both ways round, so the pack does not wreck itself on you either.
      const friendly = this.isPolice && this._touchingPolice() ? FRIENDLY : 1;
      // Less health so a person can wreck them, not so they wreck themselves. A wall or a tree, with
      // no other car in it, costs a car with spec.sceneryShare only that share.
      let share = 1, quarry = false, hitter = null;
      if (this.spec.sceneryShare || this.spec.quarryHit) {
        let car = false;
        this.world.contactPairsWith(this.collider, (o) => {
          const v = o.__vehicle;
          if (!v || v === this) return;
          car = true;
          if (this.spec.quarryHit && (v === QUARRY || v.isSuspect)) { quarry = true; hitter = v; }
        });
        if (!car && this.spec.sceneryShare) share = this.spec.sceneryShare;
      }
      if (!quarry && !(dv > 2.6)) { this.lastImpact = dv; this.lastImpactAt = performance.now(); return; }
      const before = this.damage;
      // A bull bar takes a blow on the nose: "if there are bull bars ... it increases ramming power, so you can like ram a police
      // car ... it doesn't do much damage to you". BULL_SAVE of a square-on hit to the front kept off, less the more from the side.
      if (this.bullBar && this._hitDir && !window.__noBullBar) {
        const h = this._hitDir, f = -(h.x * this.forward.x + h.z * this.forward.z), l = -(h.x * this.left.x + h.z * this.left.z);
        const nose = Math.max(0, f) / (Math.abs(f) + Math.abs(l) || 1);
        share *= 1 - BULL_SAVE * nose;
      }
      this.damage = clamp01(
        this.damage
          + ((dv - (quarry ? QUARRY_FREE : 2.6)) * 0.042 * friendly * share
            * (quarry ? QUARRY_HIT * (this.spec.fastHit ? 1 + FAST_HIT * Math.min(1, Math.max(0, (dv - FAST_FROM) / (FAST_FULL - FAST_FROM))) : 1) : 1))
            / (this.spec.durability || 1),
      );
      if (this.spec.maxBlow) this.damage = Math.min(this.damage, before + this.spec.maxBlow);
      if (hitter && !this._tumbled && this.damage >= (this.spec.wreckAt ?? 0.92) && dv > TUMBLE_FROM) this._tumble(dv, hitter);
      this._zoneHit(this.damage - before);
    }
    this.lastImpact = dv;
    this.lastImpactAt = performance.now();
    if (dv > 4) this._knocked = 0.8;
  }

  /**
   * Coming down from a real jump, the rebound and the tumble are taken out of it.
   *
   * "When I go over large jumps with the police SUV, it just seems to flip a little bit too
   * much. It's just because it's so bouncy when it hits the ground." Springs that suit a
   * road, handed the whole of a big fall at once, throw the car back up: off the quarry's
   * table at 120 km/h it was in the air for 6.1 s and ended on its roof. After LAND_AIR s off
   * the ground, for LAND_SETTLE s from touching: upward speed and pitch and roll rates go
   * quickly. Yaw and speed along the ground are left alone, so it can still be driven out.
   */
  _landingSettle(dt) {
    if (window.__noLandingSettle) return;
    const down = this.wheels.some((w) => w.grounded);
    if (down) {
      if ((this._airFor || 0) > LAND_AIR) {
        this._settleFor = LAND_SETTLE;
        // Touched down where somebody can see it: it slides, rather than stopping sideways and driving
        // off. "If it lands next to me, sideways, it just basically stops where it is ... give it
        // slightly less grip when it has just touched down ... especially if I can see it. Otherwise
        // keep it the same." Officer._canBeSeen says who can.
        if (this.spec.landGrip && this.landSeen && !(this._bump > 0)) {
          this._bump = 1;
          this._bumpLand = true;
          this._knocked = Math.max(this._knocked || 0, LAND_LOOSE_BACK);
        }
      }
      this._airFor = 0;
    } else {
      this._airFor = (this._airFor || 0) + dt;
    }
    if (!(this._settleFor > 0)) return;
    this._settleFor -= dt;
    const lv = this.body.linvel(), av = this.body.angvel();
    const k = Math.exp(-LAND_DAMP * dt);
    if (lv.y > 0) {
      this.body.setLinvel({ x: lv.x, y: lv.y * k, z: lv.z }, true);
      this._prevVel.y = lv.y * k;
    }
    this.body.setAngvel({ x: av.x * k, y: av.y, z: av.z * k }, true);
  }

  /**
   * A landing does not take the speed. "It did a massive jump ... it hit the ground and because it
   * has so much grip, it stops." Dropped from 7 m at 142 km/h, 28 km/h went in a tenth of a second
   * on the throttle and 40 on the brake, with the load on these tyres at many times its weight.
   * For the cars with a brake limit (spec.brakes.maxDecel), the ground may take no more than the
   * brake could, while settling. A tree or another car takes what it takes.
   */
  _keepLanding(dt) {
    const most = this.spec.brakes.maxDecel;
    if (!most) return;
    const pv = this._prevVel, before = Math.hypot(pv.x, pv.z);
    if (before < 8) return;
    const lv = this.body.linvel(), now = Math.hypot(lv.x, lv.z);
    const want = before - most * dt;
    if (now >= want || now < 0.5) return;
    // Or a short hop coming down on the slope, which is the keel on the hill however long it was up.
    if (!((this._airFor || 0) > LAND_AIR || this._settleFor > 0)) {
      let keel = false;
      if (this.keel) {
        this.world.contactPairsWith(this.keel, (o) => {
          this.world.contactPair(this.keel, o, (man) => { if (man.numContacts() > 0) keel = true; });
        });
      }
      if (!keel) return;
    }
    for (const c of this.keel ? [this.collider, this.keel] : [this.collider]) {
      let other = false;
      this.world.contactPairsWith(c, (o) => {
        if (o === this.collider || o === this.keel) return;
        if (((o.collisionGroups() >>> 16) & 0xFFFF) & (GROUP.HILL | GROUP.TERRAIN)) return;
        this.world.contactPair(c, o, (man) => { if (man.numContacts() > 0) other = true; });
      });
      if (other) return;
    }
    const k = want / now;
    this.body.setLinvel({ x: lv.x * k, y: lv.y, z: lv.z * k }, true);
  }

  /**
   * Lifted by the hill, not thrown by it. "Police cars going really, really fast ... go up a hill and they
   * just hit something invisible, and they just go flying." tests/launch.js, watching every police car in
   * 16 chases at 150-180 km/h on Haldon Vale: 59 times a car was kicked upward 10-17 m/s in a single
   * physics step (a 120th of a second), touching nothing but the hill with its keel, the springs often
   * through. The solver pushes the keel out of the slope all at once, and at that speed all at once is a
   * launch. Touching only the ground, upright, the upward speed gained in one step is held to KICK_STEP:
   * the car still rises out of the slope, over a few steps instead of one, while its wheels carry it.
   * The computer's police only (spec.keelKick): on the player's car, 40 steep slopes at 130 km/h, it
   * stopped the car dead twice and rolled it twice, against none.
   */
  _keelKick() {
    if (!this.keel || !this._hillFree || window.__noKeelKick) return;
    const lv = this.body.linvel(), pv = this._prevVel;
    const most = pv.y + KICK_STEP;
    if (lv.y <= most) return;
    const flat = Math.hypot(lv.x, lv.z);
    // Every car below HOP_SPEED too, yours included: "I was going like 20 miles an hour, and I kind of bounced and just flew, almost."
    // (tests/hop.js.) The police at any speed over KICK_SPEED, as before; `window.__oldHop` for the police only.
    const slow = !window.__oldHop && flat < HOP_SPEED;
    if (!slow && (!this.spec.keelKick || flat < KICK_SPEED)) return;
    let ground = false, other = false;
    for (const c of [this.keel, this.collider]) {
      this.world.contactPairsWith(c, (o) => {
        if (o === this.collider || o === this.keel) return;
        let t = false;
        this.world.contactPair(c, o, (m) => { if (m.numContacts() > 0) t = true; });
        if (!t) return;
        if (((o.collisionGroups() >>> 16) & 0xFFFF) & (GROUP.HILL | GROUP.TERRAIN)) ground = true;
        else other = true;
      });
    }
    if (!ground || other) return;
    this.body.setLinvel({ x: lv.x, y: most, z: lv.z }, true);
  }

  postStep(dt) {
    if (!this.spec.boat) {
      this._rideUpHill();
      this._keelKick();
      this._keepLanding(dt);
    }
    const lv = this.body.linvel();
    _v1.set(lv.x, lv.y, lv.z);
    // A large velocity change in a single substep can only be a collision.
    //
    // The spin counts as well as the speed. A car that has spun out is barely
    // moving at its middle but its ends are still swinging round, and when one
    // of them meets a wall it is the spin that stops dead -- so measuring only
    // the middle charged nothing: "if you spin out ... and then you hit a
    // building, sometimes you don't actually take more damage". A spin of
    // 10 rad/s stopped by a wall used to cost 0%; the end of the car was doing
    // over 80 km/h. Yaw only: a kerb or a landing rocks the car in pitch and
    // roll without anything having been hit.
    let av = this.body.angvel();
    let yaw = av.x * this.up.x + av.y * this.up.y + av.z * this.up.z;
    // Knocked by something its game says it should stand up to better (Vehicle.shoveScale): only that share of the push and of the
    // spin it was given this step is kept. A police car hit by a fire engine or an ambulance: "The patrol cars seem very light when
    // I'm in the fire engine ... a bit too light."
    if (Vehicle.shoveScale && Math.hypot(_v1.x - this._prevVel.x, _v1.z - this._prevVel.z) > 1.2) {
      const k = Vehicle.shoveScale(this);
      if (k < 1) {
        _v1.x = this._prevVel.x + (_v1.x - this._prevVel.x) * k;
        _v1.z = this._prevVel.z + (_v1.z - this._prevVel.z) * k;
        this.body.setLinvel({ x: _v1.x, y: _v1.y, z: _v1.z }, true);
        const dyaw = (yaw - this._prevYaw) * (k - 1);
        this.body.setAngvel({ x: av.x + this.up.x * dyaw, y: av.y + this.up.y * dyaw, z: av.z + this.up.z * dyaw }, true);
        av = this.body.angvel();
        yaw = av.x * this.up.x + av.y * this.up.y + av.z * this.up.z;
      }
    }
    const spinStop = Math.abs(yaw - this._prevYaw) * this._lever;
    this._prevYaw = yaw;
    // A landing is charged at LANDING_SHARE of its vertical stop. "Make sure
    // police cars and players take less damage from like big jumps and stuff":
    // the suspension is there to take a landing, and a car coming down off a
    // crest is not a car that hit a wall. Sideways and along still count in
    // full, so landing into something is still a crash.
    const dx = _v1.x - this._prevVel.x, dz = _v1.z - this._prevVel.z;
    let dy = _v1.y - this._prevVel.y;
    // A fall's stop, whole: the landing's share below is for damage, not for what blows a car up (game/burnout.js).
    const fall = dy > 0 && this._prevVel.y < 0 ? dy : 0;
    if (dy > 0 && this._prevVel.y < 0) dy *= window.__landingShare === undefined ? LANDING_SHARE : window.__landingShare;
    const dv = Math.hypot(dx, dy, dz) + spinStop;
    // A hard one, kept with the way it pushed the car, for the dents (game/dents.js).
    // `edge`: the wall round the map, which costs nothing (takeImpact) and leaves no dent either: "I get visible damage from hitting
    // the edge of the map barrier ... make sure you don't get any damage from it, like visible damage".
    // The hardest since game/burnout.js last looked. Not what the train carries, nor the map's edge.
    if ((dv > HIT_KEEP || fall > 8) && !this.carried && Math.abs(this.position.x) <= EDGE_FACE - 6 && Math.abs(this.position.z) <= EDGE_FACE - 6) {
      const b = this.bigHit || (this.bigHit = { dv: 0, fall: 0 });
      // (The ground's own knocks count for no more than they do as damage, but for a fall.)
      b.dv = Math.max(b.dv, this._onlyGround() ? dv * GROUND_SHARE : dv);
      b.fall = Math.max(b.fall, fall);
    }
    if (dv > HIT_KEEP) {
      const edge = Math.abs(this.position.x) > EDGE_FACE - 6 || Math.abs(this.position.z) > EDGE_FACE - 6;
      this.lastHit = { x: dx, y: dy, z: dz, dv, ground: this._onlyGround(), edge, at: performance.now() };
    }
    // Below this a knock is just a knock: kerbs, cones, a scrape along a wall
    // and the ordinary bumping of a pack of cars all sit under it. Raised
    // along with `durability` so bodywork survives a chase that involves
    // contact, which this one always does.
    // Which way it pushed the car, for where the damage goes (zoneDamage, _zoneHit).
    this._hitDir = dv > 2.6 ? { x: dx, z: dz } : null;
    this.takeImpact(dv > IMPACT_FROM && this._onlyGround() ? dv * GROUND_SHARE : dv);
    this._hitDir = null;
    this._prevVel.copy(_v1);
    // After the impact is read, and telling it, so its own slowing is not charged as a hit.
    this._landingSettle(dt);

    this._hedgeDrag(dt);
    this._liftOff(dt);
    this._splutter(dt);

    if (this.up.y < 0.25) this.flippedFor += dt;
    else this.flippedFor = 0;

    // A tyre that has been through a stinger goes down over a couple of
    // seconds rather than at once: most of its grip, and none of its ability
    // to hold a line at speed, but not all the way to nothing.
    for (const w of this.wheels) {
      if (w.punctured && w.condition > FLAT) w.condition = Math.max(FLAT, w.condition - dt * 0.33);
    }

    if (this.damage >= (this.spec.wreckAt ?? 0.92) && !this.spec.neverDisabled && !this.keepGoing) this.disabled = true;
  }

  /**
   * Through a hedge, at a cost. "Make it so you can go through hedges, but it
   * reduces the player's speed slightly. Like, just for a bit, just for a
   * second." A hedge does not collide with cars (world/countrygen.js), so
   * nothing stops the car; being in one starts HEDGE_DRAG seconds of drag
   * that take HEDGE_LOSS off the speed, topped up while the car is still in
   * it. Not the computer's police: "do police cars get slowed down by hedges?
   * And if so, make sure they don't." A police car a person is driving
   * (humanDriven, Game._initPlayer) still pays.
   */
  _hedgeDrag(dt) {
    // Nor traffic, which keeps to the road, and asked every substep for nothing.
    if ((this.isPolice && !this.humanDriven) || this.isTraffic) return;
    const hedges = this.sim.hedges;
    if (!hedges || !hedges.size) return;
    let inHedge = false;
    this.world.intersectionsWithShape(
      this.collider.translation(), this.collider.rotation(), this.collider.shape,
      (other) => {
        // Through it, not over it. The collider stands HEDGE_SOLID high for
        // the AI's sight lines, so a car that jumped clear of the hedge was
        // still inside it: "if I even jump over the hedge, not even touching
        // it, it still slows me down." Only once the underside is below the
        // top of what is drawn.
        const top = hedges.get(other.handle);
        if (top !== undefined && this.collider.translation().y - this.spec.dims.h * 0.5 < top) {
          inHedge = true;
          this.hedgeAt = performance.now();   // birds out of it: game/ambience.js
          return false;
        }
        return true;
      },
      undefined, HEDGE_QUERY, this.collider,
    );
    // "It doesn't slow down enough ... it should be more of a punishment.
    // Like, really, I can't notice it." 12% over 0.6 s was not something you
    // felt; 40% over 0.8 s is, and going in thumps like a knock -- the camera
    // shakes and the impact sounds -- without costing any bodywork.
    if (inHedge && !(this._hedgeFor > 0)) {
      this.lastImpact = HEDGE_THUMP;
      this.lastImpactAt = performance.now();
      // Heard as leaves, not a crash (Game: audio.rustle): "when I hit a hedge, it makes that sound. I don't think it should almost
      // make any sound."
      this.hedgeThumpAt = this.lastImpactAt;
    }
    if (inHedge) this._hedgeFor = HEDGE_DRAG;
    if (!(this._hedgeFor > 0)) return;
    this._hedgeFor -= dt;
    const lv = this.body.linvel();
    const s = Math.hypot(lv.x, lv.z);
    this.applySpeedLoss(s * (1 - Math.exp((Math.log(1 - HEDGE_LOSS) / HEDGE_DRAG) * dt)));
  }

  /**
   * Is everything this car is touching the ground itself?
   *
   * "Sometimes when I go up a hill -- and my friend also experiences this --
   * you suddenly take a ton of damage." On a hilly map the bodywork rests on
   * a heightfield sunk under the drawn ground (world/terrain.js), and where a
   * slope steepens, or a car comes down on its nose, the body meets it. That
   * stop was charged like a wall: up to 12% at a time with nothing in the way.
   * The ground is what the suspension is for, so a hit where all the car is
   * touching is ground costs GROUND_SHARE of it, the same as a landing. A hill
   * with a tree on it, or another car, is charged in full.
   */
  _onlyGround() {
    if (!this.sim.terrainAt) return false;
    let ground = false, other = false;
    for (const c of this.keel ? [this.collider, this.keel] : [this.collider]) {
      this.world.contactPairsWith(c, (o) => {
        if (o === this.collider || o === this.keel) return;
        const m = (o.collisionGroups() >>> 16) & 0xFFFF;
        let touching = false;
        this.world.contactPair(c, o, (man) => { if (man.numContacts() > 0) touching = true; });
        if (!touching) return;
        if (m & (GROUP.HILL | GROUP.TERRAIN)) ground = true;
        else other = true;
      });
    }
    return ground && !other;
  }

  /**
   * A crushed front: the engine cuts out for SPLUTTER_FOR s now and then, more often the worse it is (zoneDamage). "Occasionally it
   * like splutters a bit."
   */
  _splutter(dt) {
    if (this._splutterFor > 0) { this._splutterFor -= dt; return; }
    if (!this.zoned || window.__oldDamage) return;
    const front = this.zoneDamage('front'), wreck = this.wreckage;
    if (this.damage < ORANGE && !window.__oldDent) return;
    if ((front < 0.08 && wreck <= 0) || this.controls.throttle < 0.3) return;
    const amber = window.__oldDent ? 1 : lerp(0.25, 1, smoothstep(ORANGE, WRECK_FROM, this.damage));
    if (Math.random() < dt * Math.max(SPLUTTER_RATE * amber * smoothstep(0.08, 0.6, front), (window.__oldPull ? WRECK_SPLUTTER : WRECK_SPLUTTER_BENT) * wreck)) {
      this._splutterFor = SPLUTTER_FOR[0] + Math.random() * (SPLUTTER_FOR[1] - SPLUTTER_FOR[0]);
      this.splutterAt = performance.now();
    }
  }

  /**
   * Off every pedal, the player's car slows by `liftDrag` m/s/s more than the engine and the tyres alone slow it: "when I let go and
   * don't touch anything, I think the car rolls for too long ... If it goes downhill, then it should, but it rolls for so long." So
   * none of it going down a slope of LIFT_FREE_GRADE or more. Only the car you drive (Game sets it), so the AI's tuning is untouched.
   */
  _liftOff(dt) {
    if (!(this.liftDrag > 0)) return;
    const c = this.controls;
    if (c.throttle > 0.05 || c.brake > 0.05 || c.handbrake > 0.05) return;
    if (!this.wheels.some((w) => w.grounded)) return;
    const lv = this.body.linvel();
    const s = Math.hypot(lv.x, lv.y, lv.z);
    if (s < 0.05) return;
    const down = Math.max(0, -lv.y / s);
    this.applySpeedLoss(this.liftDrag * dt * Math.max(0, 1 - down / LIFT_FREE_GRADE));
  }

  /**
   * Take a straight-line speed hit, as from clipping something the solver is
   * not going to model properly on its own -- street furniture, mostly. Only
   * the horizontal component is touched, so the car is slowed rather than
   * planted into the road.
   */
  applySpeedLoss(dv) {
    if (!(dv > 0)) return;
    const lv = this.body.linvel();
    const s = Math.hypot(lv.x, lv.z);
    if (s < 1e-3) return;
    const k = Math.max(0, s - dv) / s;
    this.body.setLinvel({ x: lv.x * k, y: lv.y, z: lv.z * k }, true);
    // Keep the collision detector's reference in step, as setVelocity does.
    // Otherwise the next substep reads the loss as a crash and charges damage
    // for it a second time -- more than the hit itself, once it is a big one.
    this._prevVel.x *= k;
    this._prevVel.z *= k;
  }

  /** Finished by a hard hit from `by`: spun, rolled away from it and lifted, more the harder it was (TUMBLE_*). Once. */
  _tumble(dv, by) {
    this._tumbled = true;
    const s = Math.min(1, (dv - TUMBLE_FROM) / (TUMBLE_FULL - TUMBLE_FROM));
    const mix = ([a, b]) => a + (b - a) * s;
    // Which way it was shoved: the hitter's speed relative to it, along the ground.
    let dx = by.linvel.x - this.linvel.x, dz = by.linvel.z - this.linvel.z;
    const n = Math.hypot(dx, dz) || 1;
    dx /= n; dz /= n;
    // Rolled away: about up x d, so the roof goes the way it was pushed. Most of a nose-on shunt goes into the spin instead.
    const side = Math.abs(dx * this.forward.z - dz * this.forward.x);     // 0 hit end-on, 1 broadside
    const luck = TUMBLE_LUCK[0] + Math.random() * (TUMBLE_LUCK[1] - TUMBLE_LUCK[0]);
    const roll = mix(TUMBLE_ROLL) * luck * (0.35 + 0.65 * side);
    // Spun the way the blow would turn it: which side of its middle the hitter is on.
    const ox = this.position.x - by.position.x, oz = this.position.z - by.position.z;
    const turn = Math.sign(ox * dz - oz * dx) || (Math.random() < 0.5 ? -1 : 1);
    const yaw = mix(TUMBLE_YAW) * (0.6 + 0.4 * Math.random()) * turn;
    const w = this.body.angvel(), v = this.body.linvel();
    this.body.setAngvel({ x: w.x + dz * roll, y: w.y + yaw, z: w.z - dx * roll }, true);
    this.body.setLinvel({ x: v.x, y: Math.max(v.y, 0) + mix(TUMBLE_LIFT) * (0.4 + 0.6 * side), z: v.z }, true);
  }

  /**
   * Where the damage is. "If you have damage to one of the sides of your car, then the steering is a bit off ... a bit wobbly ... if
   * you head on, and the front of your car is kind of crushed, then ... the engine should be sort of a bit more spluttery ... slowed
   * down top speed ... occasionally it splutters a bit. Because I still want it to be punishment for the damage." Each hit's share
   * of damage goes to the front, the back or a side, by which way it pushed the car; what each zone is worth is its share of all
   * of it times `damage`, so the garage mending `damage` mends them all alike.
   */
  _zoneHit(added) {
    const h = this._hitDir;
    if (!(added > 0) || !h) return;
    const z = this.zones || (this.zones = { front: 0, rear: 0, left: 0, right: 0 });
    // The car was pushed along -h's opposite: a hit on the nose pushes it back, so the blow came from where -dv points.
    const f = -(h.x * this.forward.x + h.z * this.forward.z), l = -(h.x * this.left.x + h.z * this.left.z);
    const sum = Math.abs(f) + Math.abs(l) || 1;
    z[f >= 0 ? 'front' : 'rear'] += added * Math.abs(f) / sum;
    z[l >= 0 ? 'left' : 'right'] += added * Math.abs(l) / sum;
  }

  /** How damaged a zone is, 0..1 of the car: its share of all the damage, times the damage. */
  zoneDamage(name) {
    const z = this.zones;
    if (!z || !(this.damage > 0)) return 0;
    const sum = z.front + z.rear + z.left + z.right;
    return sum > 0 ? this.damage * (z[name] || 0) / sum : 0;
  }

  /** How far into the red the car you drive is, 0 to 1 (WRECK_FROM to all of it). `window.__noWreck` turns it off. */
  get wreckage() {
    return this.zoned && !window.__noWreck ? smoothstep(WRECK_FROM, 1, this.damage) : 0;
  }

  /** The damaged sides, signed: + the left is worse, - the right. For the pull (steering). */
  get sideDamage() { return this.zoneDamage('left') - this.zoneDamage('right'); }

  /**
   * How bent the car you drive is, 0 to 1: all its damage (BEND_FROM to BEND_FULL), more for a damaged side (BEND_SIDE). See the
   * steering: the pull, and the lock lost the other way.
   */
  get bend() {
    if (!this.zoned || !(this.damage > 0)) return 0;
    if (window.__oldBend) return clamp01(smoothstep(BEND_FROM, BEND_FULL, this.damage) + Math.abs(this.sideDamage) * BEND_SIDE);
    if (this.damage < BEND_ORANGE) return 0;
    return clamp01(0.12 + smoothstep(BEND_ORANGE, BEND_FULL + 0.05, this.damage) * 0.88 + Math.abs(this.sideDamage) * BEND_SIDE);
  }

  /**
   * Which way it pulls: + left, - right. The worse side once one is clearly worse; until then a side picked once a car, so a car hit
   * square on still has a way it goes. "It should kind of lean one way ... your tyre should always be kind of a bit ... a very big
   * preference towards like the left or right."
   */
  get pullSide() {
    const sd = this.sideDamage;
    if (Math.abs(sd) > BEND_SIDE_CLEAR) this._pullSide = sd > 0 ? 1 : -1;
    if (!this._pullSide) this._pullSide = Math.random() < 0.5 ? 1 : -1;
    return this._pullSide;
  }

  /** Add damage directly, through the same durability and shield rules. */
  applyDamage(amount) {
    if (!(amount > 0) || this.assist.shielded) return;
    this.damage = clamp01(this.damage + amount / (this.spec.durability || 1));
    if (this.damage >= (this.spec.wreckAt ?? 0.92) && !this.spec.neverDisabled && !this.keepGoing) this.disabled = true;
  }

  /** Water in the engine, 0 to 1, or out of it again (`amount` under nought): full, the car is done. Nothing to do with its damage. */
  drown(amount) {
    this.flood = clamp01((this.flood || 0) + amount);
    if (this.flood >= 1) this.disabled = true;
  }

  _readState() {
    const t = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();
    const av = this.body.angvel();

    this.position.set(t.x, t.y, t.z);
    this.quaternion.set(r.x, r.y, r.z, r.w);
    this.linvel.set(lv.x, lv.y, lv.z);
    this.angvel.set(av.x, av.y, av.z);

    this.forward.copy(AXIS_F).applyQuaternion(this.quaternion);
    this.up.copy(AXIS_U).applyQuaternion(this.quaternion);
    this.left.copy(AXIS_L).applyQuaternion(this.quaternion);

    this.speed = this.linvel.length();
    this.forwardSpeed = this.linvel.dot(this.forward);
    this.lateralSpeed = this.linvel.dot(this.left);
    this.yawRate = this.angvel.y;

    // How sideways the whole car is travelling. Above ~0.25 rad it is drifting.
    this.slipAngleBody = this.speed > 1.5
      ? Math.atan2(this.lateralSpeed, Math.abs(this.forwardSpeed))
      : 0;
  }

  _updateSteering(dt) {
    const st = this.spec.steering;

    // Available lock is set by what the tyres could actually use at this speed:
    // the Ackermann angle for the target lateral acceleration, with a little
    // headroom so the car can still be provoked past the limit.
    // The geometric (Ackermann) angle for the target lateral acceleration, plus
    // an allowance for front tyre slip. Real steady-state cornering needs
    // delta = L/R + (alpha_front - alpha_rear); leaving that term out makes the
    // limit far too tight and the car simply will not turn into a corner.
    // ...and by what is under the tyres. `latLimit` is a tarmac number -- the
    // lateral acceleration the lock is sized for -- and on grass the surface
    // can give about two thirds of it. Left unscaled, the limiter handed the
    // driver enough lock to ask for half as much grip again as the ground had,
    // which is a car that turns in, loses the back and goes round: the hard
    // impacts in a wood are cars that had already spun before they met a trunk
    // (tests/woods.js). Scaled, the car cannot ask the grass for more than the
    // grass has, and tarmac is untouched because there the ratio is one.
    const surface = clamp(this.surfaceMu / TYRE_ROAD.mu, 0.45, 1);
    // Off the road, a car with fleet tyres may size its lock for more than it
    // will really pull.
    //
    // The limiter is an honest model of steady-state cornering and it is too
    // careful for a wood. Threading trunks at 50 km/h it was handing out about
    // fifteen degrees of a thirty-one degree wheel, so a unit that wanted to go
    // round a tree could not turn tightly enough to and braked instead --
    // measured over five approaches through the thickest copse on the map, one
    // frame in six had the driver asking for full lock against the limit, the
    // cars were on the brakes a quarter of the time and averaged 41 km/h.
    // Understeering past a trunk with the wheel further over is worse
    // cornering and better driving: you scrub, but you miss it.
    //
    // Sized by sweeping it rather than by theory: 16.5 did not show, 18.5 was
    // the best of them, and past about 21 it went the way more off-road grip
    // went -- spent on speed and then binned, six hits instead of three.
    // Fifteen approaches at three target speeds, run twice: 13 then 12 hits
    // without it, 10 then 10 with, for the same mean speed. An improvement,
    // not a transformation.
    //
    // Only where the fleet already has the grip for it (see offRoadGrip), and
    // only on the loose: on tarmac this branch cannot be reached, so nothing
    // about how these cars drive on a road changes by a single digit --
    // tests/policeturn.js comes back byte for byte identical with it on and
    // off.
    const loose = this.spec.offRoadLatLimit && this._onLoose();
    const latLimit = loose ? this.spec.offRoadLatLimit : st.latLimit;
    const v2 = Math.max(this.speed * this.speed, 1);
    const gripLimit = Math.atan((this.spec.wheelbase * latLimit * surface) / v2) * st.overshoot
      + st.slipAllowance;

    // ...but never less than enough lock to point the front wheels along the
    // direction of travel. Without this floor you could not catch a slide at
    // speed, because the limiter would have taken away the opposite lock you
    // need to catch it with.
    // Deliberately not added to the floor below -- stacking the two lets a
    // degree or two of slip quietly hand back lock at motorway speed, which
    // feeds straight back into more slip.
    const counter = Math.abs(this.slipAngleBody) * 1.1;
    // `assist.steer` is the rubber band's share of this: more lock than the grip
    // limit allows, for a police car closing from a distance. Still clamped to the
    // rack's own maximum, so it can never ask for a wheel angle the car does not
    // have. See Officer._updateAssist.
    const limit = clamp(Math.max(gripLimit * (this.assist.steer || 1), counter, st.minAngle),
      st.minAngle, st.maxAngle);
    // Published so the AI can scale its commands to the lock actually on offer
    // rather than to the absolute maximum.
    this.steerLimit = limit;

    let target = this.controls.steer * limit;
    // Bent: pulls hard one way, and the lock the other way is cut short (BEND_*). The car you drive only.
    if (this.zoned && !window.__oldDamage && !window.__oldPull) {
      const bend = this.bend;
      if (bend > 0) {
        const side = this.pullSide, wreck = this.wreckage;
        const at = smoothstep(BEND_SLOW, BEND_FAST, this.speed);
        // Turning against the pull: less of it the worse it is.
        if (this.controls.steer * side < 0) target *= 1 - bend * (BEND_LOCK + (BEND_LOCK_WRECK - BEND_LOCK) * wreck);
        target += side * at * bend * (BEND_PULL + (BEND_PULL_WRECK - BEND_PULL) * wreck);
        // And a little play in the red, not a swerve.
        if (wreck > 0) {
          const t = this._wobbleT = (this._wobbleT || 0) + dt;
          target += at * wreck * WRECK_PLAY * Math.sin(t * 2.1 + 1.3 * Math.sin(t * 0.7));
        }
      }
    } else if (this.zoned && !window.__oldDamage && this.zones) {
      const side = this.sideDamage, both = this.zoneDamage('left') + this.zoneDamage('right'), wreck = this.wreckage;
      if (both > 0.01 || wreck > 0) {
        const t = this._wobbleT = (this._wobbleT || 0) + dt;
        const at = smoothstep(4, 20, this.speed);
        target += at * (side * SIDE_PULL + (both * SIDE_WOBBLE + wreck * WRECK_WOBBLE) * Math.sin(t * 5.3 + 1.7 * Math.sin(t * 1.9)));
      }
    }
    // A computer's command steps: half of lock or more in one frame, where hands would take
    // their time. On these tyres the car answers at once, and it shows. "It almost just looks
    // like they almost just jolt ... it's just like a couple of degrees." Eased at speed; not
    // while catching a slide, and not at a crawl, where it has junctions to get round.
    const ease = st.ease ? st.ease * smoothstep(EASE_FROM, EASE_FULL, this.speed) : 0;
    if (ease > 0 && Math.abs(this.slipAngleBody) < EASE_SLIP) {
      this._steerEased = damp(this._steerEased ?? this.steerAngle, target, 1 / ease, dt);
      target = this._steerEased;
    } else {
      this._steerEased = target;
    }

    // The rack takes real time to move. Slamming to full lock inside a couple
    // of frames drives the front slip angle far past its peak and scrubs the
    // tyres, which reads as the car skating rather than turning.
    //
    // Unwinding is a different motion, though: coming back toward centre, or
    // swapping to opposite lock to catch a slide, is fast and deliberate. Rate
    // limiting that as hard as winding lock on would make slides uncatchable.
    const winding = st.rate * lerp(1, 0.6, smoothstep(0, 40, this.speed));
    const unwinding = target * this.steerAngle <= 0
      || Math.abs(target) < Math.abs(this.steerAngle);
    this.steerAngle = moveTowards(
      this.steerAngle, target, (unwinding ? st.returnRate : winding) * dt,
    );

    const pair = ackermann(this.steerAngle, this.spec.wheelbase, this.spec.trackFront);
    this.wheels[0].steer = pair[0];
    this.wheels[1].steer = pair[1];
  }

  _updateDrivetrain(dt) {
    const s = this.spec;
    const eng = s.engine;
    const c = this.controls;

    // --- clutch kick: dump the clutch to spike rear slip and start a drift ---
    if (c.clutchKick) {
      this.clutch = 0;
      this.kickTimer = 0.22;
    } else if (this.kickTimer > 0) {
      this.kickTimer -= dt;
      this.clutch = Math.min(1, this.clutch + dt * 9);
    }

    // --- gear selection ---
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      this.clutch = 0;
      if (this.shiftTimer <= 0) this.clutch = 0.15;
    } else if (this.kickTimer <= 0) {
      this.clutch = Math.min(1, this.clutch + dt * 6);
    }

    // Two pedals have to cover three jobs, so the brake doubles as reverse once
    // the car has actually stopped. The hold timers stop a car that merely
    // braked to a standstill from immediately setting off backwards.
    const topGear = s.gears.length - 1;
    if (this.gear >= 0) {
      if (c.brake > 0.5 && this.forwardSpeed < 0.6) this.reverseHold += dt;
      else this.reverseHold = 0;
      if (this.reverseHold > 0.35) { this.gear = -1; this.reverseHold = 0; }
    } else {
      if (c.throttle > 0.5 && this.forwardSpeed > -0.6) this.forwardHold += dt;
      else this.forwardHold = 0;
      if (this.forwardHold > 0.25) { this.gear = 1; this.forwardHold = 0; }
    }

    this.shiftLock -= dt;

    if (this.gear > 0 && this.shiftTimer <= 0 && this.shiftLock <= 0) {
      let wheelOmega = 0;
      for (const i of this.drivenWheels) wheelOmega += this.wheels[i].omega;
      wheelOmega = Math.abs(wheelOmega / this.drivenWheels.length);

      const shift = (to, time) => {
        this.gear = to;
        this.shiftTimer = time;
        // A dwell after every change. Without it the box hunts at the point
        // where two ratios are equally good and the clutch never re-engages.
        this.shiftLock = 0.4;
      };

      if (c.throttle > 0.55) {
        // Kickdown. Ask which ratio actually puts the most torque at the wheel
        // for the speed we are doing and take it in one step -- this is what
        // recovers the car after a crash in sixth, rather than crawling back
        // down one ratio at a time.
        //
        // Downshifts are judged against a lower rev ceiling than upshifts. The
        // gap between the two is the hysteresis: a gear is only worth dropping
        // to if it leaves real room to rev, so the box cannot oscillate across
        // the boundary where two ratios score the same.
        const wantDown = this._bestGear(wheelOmega, 0.86);
        const wantUp = this._bestGear(wheelOmega, 0.98);
        if (wantDown < this.gear) shift(wantDown, s.shiftTime * 0.55);
        else if (wantUp > this.gear) shift(Math.min(topGear, this.gear + 1), s.shiftTime);
      } else if (this.rpm > s.shiftUpRpm && this.gear < topGear && c.throttle > 0.15) {
        shift(this.gear + 1, s.shiftTime);
      } else if (this.rpm < s.shiftDownRpm && this.gear > 1) {
        shift(this.gear - 1, s.shiftTime * 0.6);
      }
    }

    // --- engine speed ---
    const ratio = this._gearRatio();
    let targetRpm;
    if (this.gear !== 0 && this.clutch > 0.08 && ratio !== 0) {
      let wheelOmega = 0;
      for (const i of this.drivenWheels) wheelOmega += this.wheels[i].omega;
      wheelOmega /= this.drivenWheels.length;
      targetRpm = Math.abs(wheelOmega * ratio) * (60 / TAU);
      // Launch control, for a car that has it: pulling away in first on a
      // big throttle, the clutch slips and holds the engine up at its launch
      // speed instead of dragging it down to the wheels'. Without it the
      // engine is locked to a stationary car at idle and makes idle torque for
      // the first second of every standing start -- measured, the Stiletto
      // spent its first 9 km/h at 1 000 rpm and 0.6 g, on tyres that had
      // twice that to give.
      //
      // And every car's clutch slips as a real one does, not only the
      // launch-control car's: elsewhere the engine was locked to the wheels
      // from a standstill and made idle torque until they caught it up. On the
      // flat that cost a second; up a grass bank it was all there was --
      // "stuck" beside the quarry track at full throttle, the Badger at 850
      // rpm, 1.6 km/h. Held at CLUTCH_SLIP of the way to the redline in first.
      if (this.gear === 1 && this.accelInput > 0.5) {
        const slip = eng.launchRpm || lerp(eng.idleRpm, eng.redline, CLUTCH_SLIP);
        targetRpm = Math.max(targetRpm, slip * this.accelInput);
      }
    } else {
      // Free revving: the engine answers the throttle directly.
      targetRpm = lerp(eng.idleRpm, eng.redline * 0.97, c.throttle);
    }
    this.rpm = damp(this.rpm, clamp(targetRpm, eng.idleRpm, eng.redline * 1.02), 22, dt);

    // --- torque ---
    if (this.gear === 0 || this.clutch <= 0.08 || ratio === 0) return 0;

    // In reverse the pedals swap roles: the brake pedal is what drives you
    // backwards, and the throttle is what stops you and selects forward again.
    const accel = this.accelInput;

    let engineTorque = torqueAt(eng.torqueCurve, this.rpm) * accel;

    // Engine braking on a closed throttle -- part of why lifting mid-corner
    // shifts load forward and can rotate the car. Suppressed near standstill,
    // where a real clutch or torque converter would be slipping: without this
    // the car reverses itself away from a stop line.
    const crawling = Math.abs(this.forwardSpeed) < 1.5;
    if (!crawling) {
      engineTorque -= (1 - accel) * eng.brakeTorque * (0.25 + 0.75 * this.rpm / eng.redline);
    }
    // No idle creep. An automatic really does pull away on its own, but in a
    // game where you spend a lot of time stationary -- lining up, waiting,
    // watching the map -- a car that will not stay put is just a nuisance. The
    // holding brake in _tyrePass keeps it still instead.

    if (this.rpm > eng.redline) engineTorque = Math.min(engineTorque, -eng.brakeTorque * 0.5);
    // A wrecked engine makes less power -- and once it is hurt, it is *badly*
    // hurt. Damage is much harder to pick up now, so when you do have it the
    // car should be genuinely crippled rather than mildly down on power: a
    // wreck at full damage keeps a tenth of its torque, not a third.
    // The car you drive (Game sets `zoned`): no power lost overall; a crushed front holds the top speed down and cuts
    // out now and then (_splutter). Everyone else as before.
    if (this.zoned && !window.__oldDamage) {
      // The top speed: a share of what top gear makes at the redline, FRONT_TOP[0] of it barely crushed to FRONT_TOP[1] at
      // worst. Not a lowered limiter: the gearbox never reached it to change up, and the car stayed in a low gear. Not more
      // drag: doubled, it took 2 km/h off; the cars here never reach the top that drag sets.
      const front = this.zoneDamage('front'), wreck = this.wreckage;
      const dent = !!window.__oldDent;
      if (dent ? front > 0.03 || wreck > 0 : this.damage >= ORANGE) {
        const sp = this.spec, vTop = eng.redline * TAU / 60 / (sp.gears[sp.gears.length - 1] * sp.finalDrive) * sp.wheelRadius;
        const ft = window.__frontTop || FRONT_TOP;
        const last = window.__oldPull ? WRECK_TOP : window.__oldBend ? WRECK_TOP_BENT : WRECK_TOP_LAST;
        const crushed = front > 0.03 ? lerp(ft[0], ft[1], smoothstep(0.03, 0.6, front)) : 1;
        const amber = smoothstep(ORANGE, WRECK_FROM, this.damage);
        const share = Math.min(dent ? crushed : lerp(ORANGE_TOP[0], Math.min(ORANGE_TOP[1], crushed), amber), lerp(1, last, wreck));
        if (this.speed > vTop * share) engineTorque = Math.min(engineTorque, 0);
        if (!dent && engineTorque > 0) engineTorque *= lerp(ORANGE_PULL[0], ORANGE_PULL[1], amber) * lerp(1, WRECK_TORQUE / ORANGE_PULL[1], wreck);
        else if (wreck > 0 && engineTorque > 0 && !window.__oldBend) engineTorque *= lerp(1, WRECK_TORQUE, wreck);
      }
      if (this._splutterFor > 0 && engineTorque > 0) engineTorque = 0;
    } else engineTorque *= lerp(1, this.spec.wreckPower ?? 0.10, smoothstep(0.28, 1.0, this.damage));
    // The clutch kick releases a torque spike as it re-engages.
    if (this.kickTimer > 0 && this.clutch > 0.3) engineTorque *= 1.55;
    if (this.rpm > eng.redline * 1.01) engineTorque = Math.min(engineTorque, 0);
    if (engineTorque > 0) engineTorque *= this._tractionFactor(c) * this.assist.boost;

    return engineTorque * ratio * this.clutch * 0.92;
  }

  /**
   * The gear that produces the most tractive force at the current wheel speed.
   *
   * Walks every ratio, works out where it would put the engine, discards
   * anything that would hit the limiter, and scores the rest by torque at the
   * wheel (engine torque x total ratio). Choosing by force rather than by an
   * rpm threshold is what keeps the car in the power band at any speed.
   */
  /**
   * Traction control: back the engine off when the driven wheels start to spin.
   *
   * First gear multiplies engine torque by about sixteen, so at low speed a
   * keyboard's all-or-nothing throttle lights up the rears instantly -- and
   * because the tyre model resolves force along the combined slip direction, a
   * spinning rear wheel has very little cornering grip left. Deliberate slides
   * are preserved: the handbrake and the clutch kick both switch this off.
   */
  _tractionFactor(c) {
    const s = this.spec;
    if (!s.tractionControl || c.handbrake > 0.1 || c.clutchKick || this.kickTimer > 0) return 1;

    let worst = 0;
    for (const i of this.drivenWheels) {
      const w = this.wheels[i];
      if (w.grounded && w.slipRatio > worst) worst = w.slipRatio;
    }
    const over = worst - s.tcSlipThreshold;
    if (over <= 0) return 1;
    return lerp(1, 1 / (1 + over * 8), s.tractionControl);
  }

  _bestGear(wheelOmega, ceiling) {
    const s = this.spec;
    const eng = s.engine;
    const top = s.gears.length - 1;
    let best = -1;
    let bestForce = -Infinity;
    for (let gi = 1; gi <= top; gi++) {
      const ratio = s.gears[gi] * s.finalDrive;
      const rpm = wheelOmega * ratio * (60 / TAU);
      if (rpm > eng.redline * ceiling) continue;
      const force = torqueAt(eng.torqueCurve, Math.max(rpm, eng.idleRpm)) * ratio;
      if (force > bestForce) { bestForce = force; best = gi; }
    }
    // Nothing qualified means we are travelling too fast for any ratio to stay
    // under the limiter, so the answer is the tallest gear -- emphatically not
    // the shortest, which would drop the car into first at motorway speed.
    return best === -1 ? top : best;
  }

  _gearRatio() {
    const s = this.spec;
    if (this.gear === -1) return -s.reverseGear * s.finalDrive;
    if (this.gear === 0) return 0;
    return s.gears[this.gear] * s.finalDrive;
  }

  // ------------------------------------------------------------- force pass

  _suspensionPass(dt) {
    const s = this.spec;
    const sus = s.suspension;
    const maxToi = sus.rest + s.wheelRadius;
    this.grounded = 0;

    for (const w of this.wheels) {
      w.prevCompression = w.compression;

      // Suspension mount, in world space.
      w.worldPos.copy(w.pos).applyQuaternion(this.quaternion).add(this.position);
      _v1.copy(this.up).multiplyScalar(-1);

      // Cast past the suspension's own reach by the relief of the height
      // field. The ray is against flat collision geometry and the height field
      // lifts the answer afterwards, so the ray still has to *reach* the plate
      // even when the ground under the wheel stands well above it. A kerb
      // needs 140 mm of slack; terrain would need its full relief, and this is
      // the one number that has to grow for hills.
      const hit = raycast(
        this.world, w.worldPos, _v1, maxToi + (this.sim.relief || GROUND_RELIEF), RAY_WHEELS, this.body,
      );

      if (hit) {
        let px = hit.point.x, pz = hit.point.z;
        let toi = hit.toi, py = hit.point.y;
        let nx = hit.normal.x, ny = hit.normal.y, nz = hit.normal.z;

        // The world's colliders are one flat plate; the kerbs live in a height
        // field on top of it. Lifting the contact here rather than building
        // geometry for every footway in the town means the whole thing costs
        // four lookups a wheel -- and, because it comes back through the
        // suspension ray, a wheel that climbs one gets the bump, the weight
        // transfer and the tyre's answer to both for free.
        // At this car's height where the map can say (Wexbury's bridges: under a deck is the ground under it).
        const HY = this.sim.heightAtY, cy = this.position.y;
        const H = HY ? (x, z) => HY(x, z, cy) : this.sim.heightAt;
        let onPlate = !hit.collider || ((hit.collider.collisionGroups() >>> 16) & GROUP.TERRAIN);
        // On the hills, a hit on something standing on the ground -- a jump,
        // the top of the quarry's rock face, a straw stack -- is where it
        // is, not lifted by the hill under it as a kerb on the plate is:
        // lifted, the quarry's jumps read eight metres high to the wheels and
        // threw a car at 40 km/h seven metres into the air, nose up. Unless the
        // ground itself is nearer along the ray, which then wins.
        if (H && this.sim.terrainAt && !onPlate && _v1.y < -0.2) {
          if (groundAlong(H, w.worldPos, _v1, toi) < toi) onPlate = true;
        }
        const standing = H && this.sim.terrainAt && !onPlate && _v1.y < -0.2;
        if (standing) {
          // The hit as the ray found it.
        } else if (H && this.sim.terrainAt && onPlate && _v1.y < -0.2) {
          // Hills (world/terrain.js): where the ray actually meets the ground.
          // Lifting the plate hit by the height at that point, as below, is
          // right for a kerb a metre under the wheel and wrong for a hill ten
          // metres over the plate: the ray runs along the car's own down, so a
          // car leaning a few degrees lands it metres to one side, and the
          // height read there is somebody else's. Cars on Haldon Vale's slopes
          // sat on two wheels, full throttle, going nowhere. Solved along the
          // ray instead (groundAlong) and tilted by the slope there.
          const o = w.worldPos, d = _v1;
          const t = groundAlong(H, o, d, maxToi);
          if (t === Infinity) {
            w.grounded = false;
            w.compression = 0;
            w.normal.set(0, 1, 0);
            w.arb = 0;
            continue;
          }
          toi = t;
          px = o.x + d.x * t; pz = o.z + d.z * t; py = o.y + d.y * t;
          const e = 0.55;
          const gx = (H(px + e, pz) - H(px - e, pz)) / (2 * e);
          const gz = (H(px, pz + e) - H(px, pz - e)) / (2 * e);
          const l = Math.hypot(gx, 1, gz);
          nx = -gx / l; ny = 1 / l; nz = -gz / l;
        } else if (H) {
          const h = H(px, pz);
          toi -= h;
          py += h;
          // Tilt the contact by the slope of the kerb. Without this a wheel
          // riding up one is pushed straight up and nothing else happens;
          // with it, the climb costs grip and shoves the car sideways, which
          // is what clipping a kerb actually does to a car.
          const e = 0.55;
          const gx = (H(px + e, pz) - H(px - e, pz)) / (2 * e);
          const gz = (H(px, pz + e) - H(px, pz - e)) / (2 * e);
          if (gx !== 0 || gz !== 0) {
            const l = Math.hypot(gx, 1, gz);
            nx = -gx / l; ny = 1 / l; nz = -gz / l;
          }
        }

        if (toi > maxToi) {
          w.grounded = false;
          w.compression = 0;
          w.normal.set(0, 1, 0);
          w.arb = 0;
          continue;
        }
        w.grounded = true;
        this.grounded++;
        w.compression = clamp(maxToi - toi, 0, sus.travel);
        w.contact.set(px, py, pz);
        w.normal.set(nx, ny, nz);
        if (w.normal.y < 0) w.normal.multiplyScalar(-1);
        // On a raised deck (Ashfield's motorway, its car park): road, whatever the grip grid says of the
        // ground under it.
        const decks = this.sim.decks;
        w.surface = standing && decks && hit.collider && decks.has(hit.collider.handle) ? 1
          : this.sim.surfaceAt ? this.sim.surfaceAt(px, pz) : 1;
      } else {
        w.grounded = false;
        w.compression = 0;
        w.normal.set(0, 1, 0);
      }
      w.arb = 0;
    }

    this.airborne = this.grounded === 0;
  }

  /**
   * Anti-roll bars tie the two wheels on an axle together, trading roll
   * stiffness for grip. The front/rear balance here is one of the strongest
   * handling knobs available: a stiff rear bar makes the car oversteer.
   *
   * Sign matters enormously. The bar must push *up* harder on the wheel that
   * is compressing and ease off the one that is extending, which resists the
   * roll and moves lateral load onto the outside of that axle. Reverse it and
   * you get a positive feedback loop that rolls the car onto its door handles.
   */
  _antiRollPass() {
    const sus = this.spec.suspension;
    const L0 = this.wheels[0], R0 = this.wheels[1];
    const L1 = this.wheels[2], R1 = this.wheels[3];
    const fF = (L0.compression - R0.compression) * sus.arbFront;
    L0.arb = +fF; R0.arb = -fF;
    const fR = (L1.compression - R1.compression) * sus.arbRear;
    L1.arb = +fR; R1.arb = -fR;
  }

  _tyrePass(dt, axleTorque) {
    const s = this.spec;
    const sus = this.spec.suspension;
    const c = this.controls;

    // --- brake torques ---
    const bMax = s.brakes.maxTorque;
    let braking = this.brakeInput;

    // Holding brake. With no pedal at all and the car essentially stopped, hold
    // it stopped: without this the car drifts off on any camber, and a car that
    // will not stay where you left it is a constant low-level irritation.
    // Scaled in as it slows so it never feels like the brakes grabbing.
    const idle = this.accelInput < 0.02 && braking < 0.02 && this.controls.handbrake < 0.02;
    if (idle && Math.abs(this.forwardSpeed) < 1.3) {
      braking = Math.max(braking, 0.16 * (1 - Math.abs(this.forwardSpeed) / 1.3));
    }

    const frontBrake = braking * bMax * s.brakes.frontBias * 2;
    const rearBrake = braking * bMax * (1 - s.brakes.frontBias) * 2;
    const handbrake = c.handbrake * s.brakes.handbrakeTorque;

    // --- split drive torque across the driven wheels ---
    const perWheelTorque = axleTorque / this.drivenWheels.length;
    const isDriven = [false, false, false, false];
    for (const i of this.drivenWheels) isDriven[i] = true;

    const ratio = this._gearRatio();
    // Driveline inertia reflected at the wheel. This is why first gear spins
    // the wheels up instantly and sixth barely does anything.
    const reflected = s.engine.inertia * ratio * ratio;

    this.maxSlip = 0;
    // While a drift is commanded and the car is actually at an angle, the tyres
    // saturate rather than falling off past their peak -- see tyreForces. This is
    // what keeps the staged drift from costing the corner it is decorating.
    this._driftHold = this.assist.drift !== 0 && Math.abs(this.slipAngleBody) > 0.10;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const drive = isDriven[i] ? perWheelTorque : 0;

      // --- anti-lock ---
      //
      // Without this, brake torque past the grip limit simply stops the wheel,
      // and a locked tyre slides at the sliding-friction fraction of peak --
      // about 84% -- so the last part of the pedal makes the stop *longer*.
      //
      // Modelled as a torque limit rather than as a cut-and-restore cycle: the
      // brake is never allowed to ask the wheel for more than the tyre can
      // currently put down. A bang-bang version that waits for lock-up and then
      // backs off was tried first and stopped nothing -- by the time last
      // step's slip ratio says the wheel is locked, it is locked, and the
      // measured result was wheels locked for most of the stop and a heavy
      // patrol car braking *worse* than the runner.
      let service = w.front ? frontBrake : rearBrake;
      const abs = s.brakes.abs || 0;
      if (abs > 0 && braking > 0.02 && w.grounded && Math.abs(this.forwardSpeed) > 2) {
        const grip = SURFACE_TYRES[w.surface] || TYRE_ROAD;
        const bias = s.gripBias ? (w.front ? s.gripBias.front : s.gripBias.rear) : 1;
        const peak = loadedMu(grip, w.load, w.condition) * (this.sim.wetGrip || 1)
          * w.load * s.gripScale * bias * this._assistGrip(w);

        // Closed loop on slip ratio, not a fixed cap on torque. A fixed cap
        // does not work: set at the tyre's peak it sits *above* the force a
        // locked tyre still generates, so once a wheel has stopped nothing can
        // spin it back up and it stays locked for the whole stop -- measured,
        // with the fronts pinned at slip 1.0 and the car braking worse than
        // with no ABS at all. The trim has to be able to go below the tyre's
        // current output, which means integrating the error.
        const err = grip.peakSlipRatio - Math.abs(w.slipRatio);
        w.absTrim = clamp(w.absTrim + err * 6 * dt, 0.30, 1.15);
        service = lerp(service, Math.min(service, peak * w.radius * w.absTrim), abs);
      } else if (braking <= 0.02) {
        w.absTrim = 1;
      }
      // The handbrake is deliberately outside it -- locking the rears is the
      // entire point of pulling it.
      const brakeTorque = service + (w.front ? 0 : handbrake);
      const I = Math.max(0.4, w.radius * w.radius * s.wheelMass + (isDriven[i] ? reflected : 0));

      if (!w.grounded) {
        // In the air the wheel is free: drive torque just spins it up.
        w.omega += (drive / I) * dt;
        w.omega -= sign(w.omega) * Math.min(Math.abs(w.omega), (brakeTorque / I) * dt);
        w.omega *= 1 - 0.4 * dt;
        w.load = 0; w.Fx = 0; w.Fy = 0; w.slip = 0;
        w.spin += w.omega * dt;
        continue;
      }

      // ---- suspension force ----
      const rate = (w.compression - w.prevCompression) / dt;
      const damping = rate > 0 ? sus.dampCompress : sus.dampRebound;
      let Fs = sus.stiffness * w.compression + damping * rate + w.arb;
      // Bottoming out: a hard stop once the travel is used up.
      if (w.compression >= sus.travel - 1e-4 && rate > 0) Fs += sus.bumpStop * rate;
      Fs = clamp(Fs, 0, sus.maxForce);
      // On a slope only the component along the suspension axis counts.
      Fs *= clamp(w.normal.dot(this.up), 0.25, 1);

      // A face too steep to climb -- a bank, a crag's step -- pushes back the way the face looks, as a wall does, not straight up the
      // car: driven into one at 32 km/h the front springs went through on to the bump stops and threw the car up and over ("I was going
      // like 20 miles an hour, and I kind of bounced and just flew, almost"; tests/hop.js). Steeper than FACE_FROM, the push turns
      // from the car's up to the ground's normal, wholly by FACE_ALL. `window.__oldFace` for before.
      const ny = w.normal.y;
      if (ny < FACE_FROM && !window.__oldFace) {
        const k = clamp01((FACE_FROM - ny) / (FACE_FROM - FACE_ALL));
        _v1.copy(this.up).multiplyScalar(1 - k).addScaledVector(w.normal, k).normalize().multiplyScalar(Fs);
      } else _v1.copy(this.up).multiplyScalar(Fs);
      this.body.addForceAtPoint(_v1, w.contact, true);

      // ---- wheel frame, projected onto the contact plane ----
      _qs.setFromAxisAngle(this.up, w.steer);
      _wf.copy(this.forward).applyQuaternion(_qs);
      _wl.copy(this.left).applyQuaternion(_qs);
      _wf.addScaledVector(w.normal, -_wf.dot(w.normal));
      _wl.addScaledVector(w.normal, -_wl.dot(w.normal));
      if (_wf.lengthSq() < 1e-6 || _wl.lengthSq() < 1e-6) continue;
      _wf.normalize();
      _wl.normalize();

      // ---- velocity of the contact patch ----
      _v2.copy(w.contact).sub(this.position);
      _v3.copy(this.angvel).cross(_v2).add(this.linvel);
      const vLong = _v3.dot(_wf);
      const vLat = _v3.dot(_wl);

      // ---- slip ----
      w.slipRatio = slipRatioOf(w.omega * w.radius, vLong);
      w.slipAngle = slipAngleOf(vLat, vLong);

      const tyre = SURFACE_TYRES[w.surface] || TYRE_ROAD;
      // Per-axle grip trim: a little extra at the rear buys traction and
      // stability without making the whole car feel glued down.
      const bias = s.gripBias ? (w.front ? s.gripBias.front : s.gripBias.rear) : 1;
      // Off-road tyres. Only applies on the loose stuff, so a car with them is
      // no better on tarmac -- it is simply less helpless the moment it leaves
      // it. Pursuit units are allowed to cut corners and take lines across open
      // ground, and being allowed to do it is not much use on a surface that
      // gives up less than half the grip of the road.
      // offRoadRear: more of it behind, for a car that would otherwise turn in and swap ends.
      const loose = w.surface === 0 ? (s.offRoadGrip || 1) * (w.front ? 1 : s.offRoadRear || 1) : 1;
      // High-speed tyre behaviour, for the cars that ask for it. The road tyre
      // only reaches peak cornering force at 8.6 degrees of slip, so any car
      // cornering hard at speed sits nine or ten degrees sideways -- which on a
      // motorway reads as sliding, not gripping. Past `from` m/s it ramps to a
      // stiffer lateral curve (the limit arrives at a smaller slip angle, so
      // the car points where it is going) and a little more grip. Hard surfaces
      // only: grass stays grass.
      let latStiff = 1, hsGrip = 1;
      const hs = s.highSpeedTyre;
      if (hs && w.surface !== 0) {
        const u = clamp01((this.speed - hs.from) / (hs.to - hs.from));
        // Per axle, where a car needs it. Stiffening the fronts as much as the
        // rears on a car with 58% of its weight at the back makes the nose bite
        // harder than the tail can follow, and it spins.
        const axle = (x) => (typeof x === 'number' ? x : (w.front ? x.front : x.rear));
        latStiff = 1 + (axle(hs.stiffness) - 1) * u;
        hsGrip = 1 + (axle(hs.grip) - 1) * u;
      }
      // In a bump: ordinary tyres for the moment. See _bumpPass.
      const bump = this._bump || 0;
      const bumped = bump > 0 ? 1 - (1 - (this._bumpLand ? s.landGrip : s.bumpGrip)) * bump : 1;
      if (bump > 0) latStiff = 1 + (latStiff - 1) * (1 - bump);
      const f = tyreForces(tyre, Fs, w.slipRatio, w.slipAngle, w.condition,
        s.gripScale * bias * this._assistGrip(w) * loose * hsGrip * bumped * (this.sim.wetGrip || 1),
        latStiff, this._driftHold);
      // Fleet braking rubber. Applied to the longitudinal force only, and only
      // while the pedal is down and the force is opposing motion, so it buys
      // stopping distance and nothing else -- a police car does not corner or
      // accelerate any better for having it. Anti-lock alone only brings the
      // heavier patrol car level with the runner, because in this tyre model a
      // locked tyre still keeps 84% of peak and locking therefore costs almost
      // nothing; this is what actually makes the fleet out-brake you.
      //
      // Modifies f.Fx, not w.Fx: the latter is the telemetry copy, and the
      // force that reaches the body is read from f a few lines below.
      const bb = s.brakes.gripBonus;
      if (bb && bb !== 1 && braking > 0.02 && f.Fx * vLong < 0) f.Fx *= bb;

      w.Fx = f.Fx;
      w.Fy = f.Fy;
      w.load = Fs;
      w.slip = slipIntensity(f.saturation);
      if (w.slip > this.maxSlip) this.maxSlip = w.slip;

      // Rolling resistance, much higher once you are off any hard surface.
      const rr = -sign(vLong) * Fs * (w.surface === 0 ? 0.045 : 0.016);

      // The cornering force goes into the body at the roll centre, not at the
      // road. On a real car the suspension links carry it there, and it is the
      // height between that point and the centre of mass that tries to roll
      // the car -- not the full height from the tarmac. Pushing sideways at
      // the contact patch put a 0.5 m lever under every car, which the saloons
      // never had the grip to use but the Stiletto did: past about 1.7 g the
      // inside wheels came up and it went over, from 100 km/h on full lock.
      // Longitudinal force stays at the contact, where dive and squat come from.
      const rc = sus.rollCentre || 0;
      if (rc > 0) {
        _v4.copy(_wf).multiplyScalar(f.Fx + rr);
        // On tyres that brake at 3 g the same lever stands the car on its nose: the rear wheels
        // leave the ground, and it turns on the front two until they land. spec.suspension.pitchCentre.
        if (sus.pitchCentre) {
          _v5.copy(w.contact).addScaledVector(this.up, sus.pitchCentre);
          this.body.addForceAtPoint(_v4, _v5, true);
        } else {
          this.body.addForceAtPoint(_v4, w.contact, true);
        }
        _v4.copy(_wl).multiplyScalar(f.Fy);
        _v5.copy(w.contact).addScaledVector(this.up, rc);
        this.body.addForceAtPoint(_v4, _v5, true);
      } else {
        _v4.copy(_wf).multiplyScalar(f.Fx + rr).addScaledVector(_wl, f.Fy);
        this.body.addForceAtPoint(_v4, w.contact, true);
      }

      // ---- wheel spin dynamics ----
      //
      // Semi-implicit. The tyre's longitudinal stiffness is on the order of
      // 10^5 N per unit slip ratio, which against a ~2.5 kg m^2 wheel is far
      // too stiff to integrate explicitly at 120 Hz -- the wheel overshoots
      // the no-slip speed every step and buzzes. Linearising the tyre force
      // about the current slip and solving for the new speed damps exactly
      // that overshoot without changing where the wheel settles.
      //
      // `f.stiffness` is the slope at the *origin* of the force curve, which is
      // only the local slope while the tyre is near its linear range. Past the
      // peak the curve is flat, and out at full lock it is completely flat --
      // so using the origin slope there invents an enormous damping term that
      // holds a stopped wheel stopped however little brake torque is left on
      // it. That is why locked wheels stayed locked, and why an anti-lock
      // system that had correctly cut the torque to a third still could not
      // get a wheel turning again. Fall the estimate off with slip so it is
      // the real local slope, which leaves the low-slip behaviour it was added
      // for exactly as it was.
      const slipRel = Math.abs(w.slipRatio) / tyre.peakSlipRatio;
      const localSlope = 1 / (1 + slipRel * slipRel);
      const denom = Math.max(Math.abs(vLong), 2.0);
      const dFdOmega = (f.stiffness * localSlope * w.radius) / denom;
      const implicitGain = 1 + (dt * w.radius * dFdOmega) / I;

      let omega = w.omega + (((drive - f.Fx * w.radius) / I) * dt) / implicitGain;

      // Brakes clamp to a stop rather than reversing the wheel; going past zero
      // is what would make locked wheels judder unphysically.
      const dOmega = (brakeTorque / I) * dt;
      if (Math.abs(omega) <= dOmega) omega = 0;
      else omega -= sign(omega) * dOmega;

      w.omega = omega;
      w.spin += w.omega * dt;
    }
  }

  _aeroPass() {
    const s = this.spec;
    const v = this.speed;
    if (v > 0.5) {
      // Drag opposes the velocity vector, growing with the square of speed.
      // Boost divides it, so torque x boost and drag / boost together raise
      // top speed by the boost factor rather than by its cube root.
      const drag = (0.5 * 1.225 * s.aero.dragArea * v) / this.assist.boost;
      _v1.copy(this.linvel).multiplyScalar(-drag);
      this.body.addForce(_v1, true);
    }

    // Stability assist: only intervenes once the car is genuinely out of
    // shape, so ordinary cornering is untouched but the back never steps out.
    // Rotation assist: the stability assist's opposite, for the opposite problem.
    //
    // A unit that carries speed into a corner understeers -- the wheels are turned
    // and the car is not coming round -- and runs wide out of the far side. "They
    // do overshoot turn-ins a lot. They keep going off route." The bicycle model
    // says what the steering is asking for, speed times tan of the road-wheel angle
    // over the wheelbase; if the car is yawing slower than that, this makes up some
    // of the difference.
    //
    // Which also happens to look like a drift, and that was the request: "it
    // doesn't have to be proper drifting, it can just look like drifting." The back
    // steps out, the car rotates toward the apex, the tyre smoke the renderer
    // already keys off slip does the rest. Police only, through the band, so it
    // fades out by 30 m like everything else -- the part of the chase you can see is
    // still fought on the same physics you are.
    if (this.assist.rotate > 0 && this.speed > ROTATE_FROM) {
      const demand = (this.speed * Math.tan(this.steerAngle)) / this.spec.wheelbase;
      // Only when it is genuinely not turning enough, and only in a real corner.
      const shortfall = demand - this.angvel.y;
      if (Math.abs(demand) > 0.1 && shortfall * sign(demand) > 0) {
        const yaw = clamp(shortfall, -1, 1) * this.assist.rotate * s.mass * ROTATE_FORCE;
        _v1.set(0, yaw, 0);
        this.body.addTorque(_v1, true);
      }
    }

    // Drift assist. assist.drift is a signed *target* slip angle: hold the car
    // this far sideways while it is going round. Where the rotation assist above
    // chases a yaw rate, this chases an attitude, which is what reads as a drift
    // from outside the car -- the nose pointing at the apex while the car travels
    // past it. "It doesn't have to be proper drifting, it can just look like
    // drifting": this is the staged version, and it is staged in the honest place.
    // The path and the speed are still whatever the cornering limit allows, so the
    // car gains nothing from being sideways; it only looks like it does.
    //
    // slipAngleBody is positive when the car is travelling to its own left, and a
    // positive yaw torque rotates the nose that way, so building slip in a
    // direction needs torque *against* its sign -- hence the negation.
    const want = this.assist.drift;
    if (want !== 0 && this.speed > DRIFT_FROM) {
      const err = want - this.slipAngleBody;
      if (err * sign(want) > 0) {
        const yaw = -clamp(err, -0.5, 0.5) * s.mass * DRIFT_FORCE;
        _v1.set(0, yaw, 0);
        this.body.addTorque(_v1, true);
      }
    }

    // Not in a bump: straightening a car that has just been hit is the sticking to the ground.
    if (this.assist.stability > 0 && this.speed > 4 && !(this._bump > 0)) {
      // The stability assist straightens a car that is sideways, so while a drift
      // is wanted it has to stop being a straightener and become a limiter: it
      // only acts on slip past the target. Without this the two assists fight,
      // one pushing the car round and the other pulling it back, and the car ends
      // up neither sideways nor on line.
      const band = Math.max(0.09, Math.abs(want) * 1.15);
      const excess = Math.abs(this.slipAngleBody) - band;
      if (excess > 0) {
        const yaw = sign(this.slipAngleBody) * Math.min(excess, 0.5)
          * this.assist.stability * s.mass * 7.5;
        _v1.set(0, yaw - this.angvel.y * s.mass * 0.35 * this.assist.stability, 0);
        this.body.addTorque(_v1, true);
      }
    }
    if (s.aero.downforce > 0 && v > 8) {
      const df = 0.5 * 1.225 * s.aero.downforce * v * v;
      _v1.copy(this.up).multiplyScalar(-df);
      this.body.addForce(_v1, true);
    }
    if (this.airborne) {
      // Damp the tumble slightly so a jump does not turn into a helicopter.
      _v1.copy(this.angvel).multiplyScalar(-s.mass * 0.20);
      this.body.addTorque(_v1, true);
    }
  }

  // ---------------------------------------------------------------- helpers

  get kmh() { return Math.abs(this.forwardSpeed) * 3.6; }
  get rpmFraction() { return clamp01(this.rpm / this.spec.engine.redline); }
  /**
   * The rubber-band grip bonus as this wheel actually gets it: more at the back
   * than the front.
   *
   * Handing both axles the same multiplier is what made police cars slide out
   * once the band started stretching grip with distance -- "they slide out more
   * now and lose control", and on the roads at 150 km/h they lost the back end
   * seven times in four routes against two. The reason is written three lines
   * into the high-speed grip code above: on a car with 58% of its weight at the
   * back, stiffening the fronts as much as the rears makes the nose bite harder
   * than the tail can follow, and it spins. A uniform bonus is a front bonus in
   * everything but name.
   *
   * So the same average help, pushed rearward, which turns the extra grip into
   * understeer instead of oversteer. Nothing else about the car changes, and a
   * unit with no band assistance gets exactly 1 either way.
   */
  _assistGrip(w) {
    const extra = this.assist.grip - 1;
    if (extra === 0) return 1;
    return 1 + extra * (w.front ? ASSIST_GRIP_FRONT : ASSIST_GRIP_REAR);
  }

  get isDrifting() { return Math.abs(this.slipAngleBody) > 0.22 && this.speed > 8; }

  /** The whole car up on the pavement (world/common.js SURF_PAVED): at least three wheels down, every one of them on it. */
  get onPavement() {
    let n = 0;
    for (const w of this.wheels) {
      if (!w.grounded) continue;
      if (w.surface !== 2) return false;
      n++;
    }
    return n >= 3;
  }

  /**
   * Peak friction actually available under the car right now, averaged over
   * the grounded wheels.
   *
   * The AI needs this. Planning a corner against the road figure while two
   * wheels are on a verge asks for grip that is not there, and the answer to
   * a car that has slid onto grass cannot be to keep demanding road-surface
   * cornering from it.
   */
  /**
   * Is any wheel that is carrying the car on the loose stuff?
   *
   * Asked rather than read off surfaceMu, which rain also pulls down: a wet
   * road is still a road, and the off-road steering allowance has no business
   * appearing on one.
   */
  _onLoose() {
    for (const w of this.wheels) if (w.grounded && w.surface === 0) return true;
    return false;
  }

  get surfaceMu() {
    let sum = 0, n = 0;
    for (const w of this.wheels) {
      if (!w.grounded) continue;
      const loose = w.surface === 0 ? (this.spec.offRoadGrip || 1) : 1;
      sum += (SURFACE_TYRES[w.surface] || TYRE_ROAD).mu * loose * (this.sim.wetGrip || 1);
      n++;
    }
    return n ? sum / n : TYRE_ROAD.mu;
  }

  /** Wheel centre in world space, accounting for suspension travel. */
  /**
   * Wheel centre in world space, accounting for suspension travel.
   *
   * `basis` lets the caller ask for the wheel against a pose the car is not
   * actually in -- the drawn pose, part way between two physics substeps, so
   * the wheels travel with the body rather than being pinned to where the
   * solver last left them.
   */
  wheelCentre(i, out, basis = null) {
    const w = this.wheels[i];
    const sus = this.spec.suspension;
    const drop = sus.rest - w.compression;
    const pos = basis ? basis.position : this.position;
    const quat = basis ? basis.quaternion : this.quaternion;
    const up = basis ? basis.up : this.up;
    return out.copy(w.pos)
      .applyQuaternion(quat)
      .add(pos)
      .addScaledVector(up, -drop);
  }

  teleport(position, heading) {
    const half = heading * 0.5;
    this.body.setTranslation(position, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this._prevVel.set(0, 0, 0);
    this._prevYaw = 0;
    // Nothing to interpolate from: a car that has been picked up and put down
    // somewhere else did not travel between the two, and drawing it part way
    // would smear it across the map for a frame.
    this.prevPos.copy(position);
    this.prevQuat.set(0, Math.sin(half), 0, Math.cos(half));
    for (const w of this.wheels) { w.omega = 0; w.compression = 0; }
    this.gear = 1;
    this.rpm = this.spec.engine.idleRpm;
    this.flippedFor = 0;
  }

  repair() {
    this.damage = 0;
    this.zones = null;
    this._pullSide = 0;
    this.flood = 0;
    this.repairs = (this.repairs || 0) + 1;     // game/dents.js knocks the dents out on this
    this.disabled = false;
    for (const w of this.wheels) { w.condition = 1; w.punctured = false; }
  }

  /** The damage, where it is, and the tyres of `o`, another car: you have changed from it into this one (Game.swapCar). */
  wearFrom(o) {
    this.damage = o.damage;
    this.zones = o.zones ? { ...o.zones } : null;
    this._pullSide = o._pullSide;
    this.flood = o.flood;
    this.disabled = o.disabled;
    this.wheels.forEach((w, i) => { const b = o.wheels[i]; if (b) { w.condition = b.condition; w.punctured = b.punctured; } });
  }

  /**
   * Give the body back to the physics world.
   *
   * Idempotent on purpose. Rapier's `removeRigidBody` on a handle it has
   * already freed does not throw a JavaScript error -- it traps inside the
   * WASM module, which takes the whole frame down with an "unreachable" and no
   * usable stack. There are several paths that retire a car (the roster, the
   * roadblock manager, a wreck being cleared, a map change) and they are not
   * all aware of each other, so the guard belongs here rather than in each of
   * them.
   */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.world.removeRigidBody(this.body);
  }
}
