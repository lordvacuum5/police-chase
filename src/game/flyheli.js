// A helicopter you fly.
//
// Not the one in helicopter.js -- that is the AI's, an autopilot that orbits
// whatever it is told to watch. This is the one a police player gets instead
// of a car, and everything about it is built round one decision: the pilot's
// own eyes are the sensor. There is no searchlight and nothing is detected
// automatically. Seeing the car on your screen does nothing at all; you press
// a key to call it in, and that drops one fix on the ground units' maps which
// then ages exactly like any other last-known position.
//
// That is what keeps it from being a flying wallhack. Height buys you the road
// network and nothing else -- from 300 m you cannot tell which of the traffic
// is the one you want, so a fix means coming down to where the flying is hard
// and the rooftops are in the way.
//
// The flight model is the honest kind rather than the accurate kind. A real
// helicopter is a coupled mess of collective, cyclic, pedals and torque, and
// on a keyboard that is unflyable. Here: the rotor makes a thrust along the
// aircraft's own up, so leaning the aircraft is how you go anywhere, which is
// the one thing about helicopters that really is true and really is intuitive.
// Everything else -- the auto-levelling, the drag, the yaw damping -- exists
// so that the thing can be flown with four keys and a mouse.

import * as THREE from 'three';
import { clamp, clamp01, lerp, damp, angleDelta } from '../util/math.js';
import {
  hasLineOfSight, raycast, sweepBox, addStaticBox, groups, GROUP, EDGE_FACE,
} from '../physics/world.js';

/** Gravity, which the rotor has to beat to go up. */
const G = 9.81;

/**
 * Thrust at full collective, as a multiple of gravity. At 1.0 the aircraft
 * exactly hovers; the margin above that is climb rate and the ability to
 * carry a lean -- a 46 degree bank needs 1.44 times hover thrust just to hold
 * height, which is what sets this rather than the climb does.
 *
 * It started at 1.9 and that was an aircraft with 22 m/s of climb in it, about
 four times the real thing and completely twitchy to fly. The climb is now
 * capped by vertical drag instead, which is the right place for it: see
 * DRAG_UP, which is where the vertical envelope is actually set and where the
 * measurements for both directions are written down.
 *
 * Nudged from 1.75 to 1.80 along with that, so the climb keeps up with the
 * descent rather than being left behind by it. Small on purpose: this is also
 * what holds a banked turn up, so it is not a free number to raise.
 */
const THRUST = 1.90;
/**
 * What the collective settles to with nothing held.
 *
 * Below a hover, which needs 0.57 of it, so a hand off the throttle is a
 * descent. It used to centre exactly on a hover, which meant an aircraft
 * nobody was flying held its height for ever -- push the nose over and cross
 * the whole town without touching the throttle. "Without pressing W it should
 * just start losing power and go into the ground."
 *
 * Not zero, though. At zero there is no thrust at all, and since thrust is
 * the only thing that pushes a helicopter anywhere, releasing the throttle
 * turned it into a brick -- it fell eighty-seven metres and travelled nine.
 * Idling under a hover gives a sink the pilot can still fly, which is what
 * losing power should feel like. A hover is now something held rather than
 * something given, which is the only reason the throttle is interesting.
 */
const IDLE = 0.45;
/** What it takes to hold height, for reference: thrust exactly cancels g. */
const HOVER = 1 / THRUST;

/**
 * How fast the collective follows the keys. Rotors have inertia.
 *
 * 2.4 was most of why coming down felt like nothing was happening: the lever
 * took well over a second to travel, so the first second of asking to descend
 * was spent waiting for the rotor rather than falling. 3.2 still winds rather
 * than snaps, and the dead moment is gone.
 */
const SPOOL = 3.2;

/** Cyclic: how far it will lean, and how fast it gets there. */
/**
 * How far it will lean. No limit worth the name -- an aircraft on its back
 * makes its lift downwards, which is the pilot's problem rather than something
 * the model forbids.
 *
 * It was once 172 degrees of roll reached at 2.2 rad/s, which meant a flick of
 * the wrist put the thing inverted before anyone could react: "it shouldn't be
 * that easy to quickly swipe the mouse and instantly go upside down." What
 * fixed that was the rate, not the limit, and the rate is still less than half
 * what it was -- so the stops can go all the way over without the twitch
 * coming back.
 */
/**
 * Both now go all the way over: "if you tilt really far forwards, there should
 * be no limit how far you can tilt forwards... you should be able to go down
 * pretty fast, like in real life", and the same for rolling it right round.
 *
 * Pi is nose vertically down and then past it, and fully inverted in roll.
 * Tilting that far is still a decision rather than a twitch, because
 * CYCLIC_RATE below is what governs how long it takes to get there -- about
 * three and a half seconds of holding the stick at the stop, which is the
 * number that stopped a flick of the wrist putting it on its back.
 *
 * Going past 90 degrees of pitch couples yaw and roll, because the attitude
 * is Euler YXZ and that is what Euler angles do at the pole. The quaternion
 * itself stays well defined and the aircraft flies through it; what you get is
 * the heading and the roll meaning the same thing for a moment at the top. A
 * genuine continuous loop -- round and round rather than over and back --
 * wants the attitude integrated as a quaternion from rates instead of
 * commanded as angles, which is a different flight model and not this one.
 */
const MAX_PITCH = Math.PI;
const MAX_ROLL = Math.PI;
/**
 * How fast the aircraft moves toward the attitude being asked for. This is
 * the number that decides whether it feels like a helicopter or a mouse
 * pointer: a real one has several tonnes of rotational inertia and does not
 * change attitude in a tenth of a second however hard the stick is moved.
 */
const CYCLIC_RATE = 0.95;        // radians a second toward the demanded lean

/**
 * Rotational inertia: how quickly that rate itself can build and die away.
 *
 * "It's almost too easy to move around ... it should be heavier." The rate
 * limit above was the whole of the attitude model, and a rate limit has no
 * mass in it: the airframe went from still to 0.95 rad/s the frame the stick
 * moved and stopped dead the frame it arrived. That is the mouse-pointer feel
 * the limit was meant to remove, just slower. Now the stick asks for a rate in
 * proportion to how far off the lean is (CYCLIC_GAIN, capped at CYCLIC_RATE)
 * and the airframe is only allowed to change its rate by CYCLIC_ACCEL a
 * second, so a lean winds in, and a release winds back out, with something
 * heavy behind it. Letting go returns at LEVEL_RATE times the lean rate, so
 * that putting it down is still quicker than picking it up.
 */
//
// Measured stepping the stick, to 90% of the lean asked for:
//
//   lean    massless (before)   this
//   10 deg      0.2 s          0.85 s
//   30 deg      0.5 s          1.0 s
//   90 deg      1.6 s          1.75 s
//
// with no overshoot at any of them. The small corrections are where it changed
// most, and they are what a pilot is doing most of the time. 1.5 and 1.8 were
// tried first and took 1.5 s to 30 degrees, which is a barge.
const CYCLIC_ACCEL = 2.2;        // radians a second, per second
const CYCLIC_GAIN = 3;           // rate asked for per radian still to go
const LEVEL_RATE = 1.3;
/** Its push along the ground counts this many times; and with S down, never less than this share of a hover's. */
const FWD_GAIN = 1.6;
const SINK_KEEP = 0.8;
/** Past this lean, rad, it starts to drop, up to this many g more at 90 degrees. */
const STEEP_FROM = 0.85;
const STEEP_SINK = 0.7;

/**
 * How hard it returns to level with no input. This is the training-wheels
 * number: at 0 it is a free aircraft that will happily sit inverted, and the
 * pilot is flying all four axes constantly. High and it flies itself.
 */
const LEVEL = 1.1;

/**
 * Pedals: yaw rate at full deflection, and how fast it builds. The ease was 3.2,
 * 0.75 s to 90% of full rate and as quick to stop; 2.0 makes that about 1.15 s,
 * with the cyclic inertia above, for the same "it should be heavier".
 */
const YAW_RATE = 0.85;
const YAW_EASE = 2.0;

/**
 * Air resistance, and the thing that actually sets the performance envelope.
 * Horizontal drag caps the cruise at about 250 km/h -- faster than the fastest
 * car, which it has to be, and not so much faster that the chase stops being
 * one; vertical drag caps the
 * climb, which is a far better way to limit it than giving
 * the rotor less thrust, because thrust is also what holds a banked turn up.
 *
 * DRAG_UP is the whole vertical envelope, and it was set too high: "you don't
 * seem to be able to go down very fast ... make it faster to drop in height
 * and go up, but not really really fast, just a bit faster."
 *
 * Descent is the half that had no other lever. At full down the collective is
 * closed and there is no thrust at all, so nothing governs the fall but this
 * -- raising THRUST would not have touched it. Measured at 0.55, holding full
 * input from a hover for eight seconds: 13.1 m/s of climb and 17.4 m/s of
 * descent. At 0.43 with the thrust nudged to 1.80 it is 18.4 and 22.4, which
 * is a third to a half quicker each way and still a helicopter rather than a
 * lift.
 */
const DRAG = 0.13;
const DRAG_UP = 0.36;

/**
 * Horizontal drag that grows with the square of the speed, as air does.
 *
 * The flat 0.13 above did not cap anything: drag in proportion to speed has
 * a terminal velocity of thrust over drag, and the thrust kept going up. With
 * the nose sixty-three degrees down and the lever on the stop it held its
 * height at 505 km/h -- twice the 250 the note above promises, and twice the
 * fastest car. Which is a lot of why "it's almost too easy to move around".
 *
 * So the linear part is cut to DRAG_LIN, which leaves it carrying a little more
 * of its speed when the stick comes back (heavier, not floatier, at chase
 * speeds), and DRAG_Q does the capping: at the steepest lean that still holds
 * height on full collective, about 61 degrees, the two balance at 250 km/h.
 */
const DRAG_LIN = 0.06;
const DRAG_Q = 0.00281;

/** Translational lift: a helicopter is more efficient with airspeed. */
const LIFT_SPEED = 26;
const LIFT_GAIN = 0.10;

/**
 * Never fly the map's roof or dig a hole. And CEILING_OVER m over the highest ground there is: "the helicopter can't seem to get any
 * higher than the peak of the mountain." Saltmouth's Black Carn is over 500 m, the roof was 420 everywhere.
 */
const CEILING = 420, CEILING_OVER = 350;

/**
 * Minutes in the air on a full tank, and how long refuelling takes once it is
 * on the ground at the garage.
 */
/**
 * Minutes in the air, and how long refuelling takes on the pad.
 *
 * Four and a half minutes. Ninety seconds was tried first and was simply not
 * long enough to fly anywhere and do anything -- the pad has to be the thing
 * the sortie is planned around, not the thing it consists of. A six-minute
 * tank was the other way: the gauge never once mattered.
 */
export const ENDURANCE = 270;
export const REFUEL_TIME = 10;

/**
 * How far the aircraft's origin sits above the ground when it is parked.
 *
 * Nearly nothing, because the model's origin *is* the bottom of its skids --
 * that is what the brief asked for, so that the game could stand it on the
 * ground without being told. Holding it a metre up meant it hovered over its
 * own pad looking like it had forgotten to land.
 */
export const SKID = 0.04;

/**
 * What the aircraft collides with buildings as.
 *
 * Not the rotor disc, which is the tempting answer -- a real helicopter hits
 * things with its blades long before its body, and 6.2 m is what the disc
 * measures. Tried that first and it is unflyable: a twelve-metre plate in a
 * city of towers is inside something most of the time, and a shape that
 * starts a sweep already touching reports nowhere to go in any direction, so
 * the aircraft wedged in mid-air and could not climb off or back out.
 *
 * So: a bit more than the fuselage. It stops you at the face of a building,
 * which is the thing that was wrong, and it lets you fly down a street.
 */
const HULL_R = 2.2;
/** The rotor disc's radius -- what strikes things the hull fits past. */
const ROTOR_R = 6.2;
/** How far the disc sits above the aircraft's origin, from the model. */
const MAST_H = 3.5;

/**
 * What the aircraft sweeps against: buildings and props, and deliberately not
 * the terrain.
 *
 * Props because "you can go through buildings and trees" -- RAY_SOLID is
 * terrain and buildings, which is right for a car deciding what to brake for
 * and wrong for an aircraft, since a tree is twenty metres of solid timber.
 *
 * Not the terrain, because the ground is already handled, properly, by the
 * floor below -- and sweeping it as well broke landing entirely. The swept
 * box is a metre tall, so it touches the ground half a metre before the
 * aircraft's own origin gets there; the machine then hung 47 cm up, never
 * satisfied the floor test, never counted as landed, and so never shut down,
 * refuelled or recovered from a crash.
 */
const AIR_SOLID = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP);
/** And where the map has raised roads (Ashfield City): their decks, which it flew straight through. */
const AIR_SOLID_DECKS = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP | GROUP.RAMP);
const DECK_RAYS = groups(0xFFFF, GROUP.RAMP);
/**
 * A roof is ground to land on: "when I land the helicopter on the police station ... it doesn't properly land". The swept hull held it
 * 0.11 m over the roof's collider, short of the floor test, so it never counted as down: no shut-down, no refuel. Looked for this far, m.
 */
const ROOF_RAYS = groups(0xFFFF, GROUP.BUILDING);
const ROOF_LOOK = 30;
const _from = new THREE.Vector3();
const _deckO = { x: 0, y: 0, z: 0 };
const _deckD = { x: 0, y: -1, z: 0 };
/**
 * Into something this fast and the rotor is gone. 14 m/s is about 50 km/h --
 * survivable in a car, and not something a helicopter walks away from.
 */
const CRASH_SPEED = 14;
/**
 * Meeting the ground. "I can like smash into the ground at like 300 miles an hour, almost
 * at a nosedive, and I'll be fine." Only the speed downward was asked about, and a shallow
 * dive has little of that: then it stopped dead, level, on its skids. So: flat to within
 * LAND_TILT, or only at a crawl (LAND_CRAWL m/s, any way) or it is down. Flat and over
 * SLIDE_MAX across the ground, it is down. Flat and over SLIDE_FROM, "I want it almost to
 * slide along the ground", slowing at SLIDE_DRAG m/s^2, and anything it meets ends it.
 */
// 32 degrees and 4.5 m/s, from 25 and 3: "in general for the helicopter. It needs to be a little bit stronger when I'm touching down."
// 40 and 6.5, and a slide only from 6 m/s: "I feel like the helicopter still breaks too easily when you're coming down, especially on
// the phone." With the landing assist below (ASSIST_H, CUSHION_H).
const LAND_TILT = Math.cos(40 * Math.PI / 180);
const LAND_CRAWL = 6.5;
const SLIDE_MAX = 33;
const SLIDE_FROM = 6;
/**
 * The landing assist: under ASSIST_H m and coming down, the lean asked for is scaled down to ASSIST_KEEP of it at the skids, and what
 * lean it has is taken off at up to ASSIST_LEVEL a second; and it may come down no faster than slows to CUSHION_DOWN m/s at the
 * ground at CUSHION_A m/s^2 (a flare). window.__noLandAssist turns it all off.
 */
const ASSIST_MAX = 40, ASSIST_LEAN = 1.9, ASSIST_H = 6, ASSIST_KEEP = 0.25, ASSIST_LEVEL = 5, ASSIST_SLOW = 1.6, CUSHION_DOWN = 4.5, CUSHION_A = 22;
const SLIDE_DRAG = 8;
const SLIDE_HOLD = 2;
/** A wreck on the ground: how fast it scrapes to a stop, m/s^2 and more per m/s; how far it sits below where its skids stood, m; how far over it lies, radians. */
const WRECK_DRAG = 6;
const WRECK_DRAG_SPEED = 0.25;
const WRECK_SINK = 0.62;
const WRECK_ROLL = 0.42;
const WRECK_PITCH = 0.14;
/** What comes off (_shed): how much of the speed they keep, and they stop bouncing under this, m/s. */
const PART_KEEP = 0.7;
const PART_REST = 2.2;
/** Seconds of holding W before a shut-down rotor has lift in it. */
/**
 * How much of the stick's unmet demand the rotor disc leads the body by, and
 * the most it may ever lead by in radians.
 *
 * The cap is the important half and it was missing. The lead is taken off the
 * gap between what the stick is asking for and what the airframe has got
 * round to, and roll is allowed 2.3 radians of demand -- so a hard input
 * opened a gap most of that wide and 0.55 of it tilted the disc seventy
 * degrees off the mast. On screen the rotor looked detached: "when I said to
 * turn the rotor blades, it shouldn't look that obviously visible... it looks
 * really weird."
 *
 * Seven degrees is about what a real disc does relative to its mast, and it
 * still reads -- the point of the lead is that the disc goes into the turn
 * before the fuselage does, not that it goes far. Cosmetic either way:
 * nothing flies on these two numbers, and the controls are untouched.
 */
const DISC_LEAD = 0.18;
const DISC_MAX = 0.12;

const START_TIME = 1.8;
/**
 * Seconds on the ground before a wrecked or dried-out aircraft is back on
 * the pad. Was 10; asked for 30, "so it's more of a punishment".
 */
const RECOVER_TIME = 30;

/** How far short of a surface to stop, so the next sweep is not already touching. */
const CONTACT_GAP = 0.15;
const AXES = ['x', 'y', 'z'];
const EDGE_AXES = ['x', 'z'];

/**
 * How close the aircraft has to be to have the car, how far off the nose it
 * may be, and how long a fix lasts after sight is lost.
 *
 * This started as a key you pressed to call the car in, on the theory that a
 * pilot deciding they had identified it was more interesting than a radius.
 * In the hand it was not: there was no way to tell whether a press would do
 * anything, the thing it reported was gone a second later, and the whole role
 * came down to guessing. "Might forget the spotting thing -- just have it
 * that if I'm relatively close for a helicopter, it just sees them
 * constantly."
 *
 * So it is a radius, and it is the aircraft's job to be inside it. Within
 * 180 m, in front, and with the roof not in the way, the force knows exactly
 * where the car is for as long as the pilot can hold it there.
 *
 * 180 and not 450: at 450 the aircraft could sit a quarter of a mile off and
 * still have the car, which is not spotting, it is surveillance -- "the
 * helicopter was able to spot the escapee from a long way away". At 180 the
 * pilot has to be more or less over the chase and stay there, which is both
 * the job and the thing that makes it possible to shake one off.
 */
export const MARK_RANGE = 180;
/** The airframe's box: what a landed one collides as, here and on everybody else's screen. */
export const AIR_DIMS = { l: 12.4, w: 2.5, h: 3.5 };
const MARK_CONE = 0.95;          // radians off the nose, a generous windscreen
/** Landed, or no higher than the car: how far the crew can make it out, m -- about a patrol car's sight at three stars. See canSee. */
const GROUND_SIGHT = 100;
const _spin = new THREE.Quaternion();
const _flat = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;

/**
 * The imported body's skids, as pieces of their own. They are not named, but they are
 * separate islands of the mesh: the two rails and the two cross tubes under the cabin,
 * nothing else that low and that wide. Returns { hull, pieces: [{ geo, mid }] } sharing the
 * body's vertices, or null if there is nothing that shape. Worked out once for a geometry.
 */
const _splits = new WeakMap();
function splitSkids(geo) {
  if (_splits.has(geo)) return _splits.get(geo);
  let out = null;
  const p = geo.attributes.position, n = p.count;
  const idx = geo.index ? geo.index.array : null, tc = idx ? idx.length : n;
  // Vertices at the same place are the same point: a mesh's edges are often split.
  const id = new Map(), par = [], canon = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!id.has(k)) { id.set(k, par.length); par.push(par.length); }
    canon[i] = id.get(k);
  }
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < tc; t += 3) {
    const a = canon[idx ? idx[t] : t], b = canon[idx ? idx[t + 1] : t + 1], c = canon[idx ? idx[t + 2] : t + 2];
    par[find(a)] = find(b);
    par[find(c)] = find(b);
  }
  const boxes = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(canon[i]);
    let b = boxes.get(r);
    if (!b) boxes.set(r, b = new THREE.Box3());
    b.expandByPoint(_splitV.fromBufferAttribute(p, i));
  }
  const skid = new Set();
  for (const [r, b] of boxes) {
    const w = b.max.x - b.min.x, l = b.max.z - b.min.z;
    const rail = b.min.y < 0.1 && b.max.y < 0.6 && l > 3 && w < 0.4;
    const tube = b.min.y < 0.2 && b.max.y < 1 && w > 2 && l < 0.4;
    if (rail || tube) skid.add(r);
  }
  if (skid.size) {
    const hull = [], lists = new Map();
    for (let t = 0; t < tc; t += 3) {
      const ia = idx ? idx[t] : t, ib = idx ? idx[t + 1] : t + 1, ic = idx ? idx[t + 2] : t + 2;
      const r = find(canon[ia]);
      if (skid.has(r)) {
        if (!lists.has(r)) lists.set(r, []);
        lists.get(r).push(ia, ib, ic);
      } else {
        hull.push(ia, ib, ic);
      }
    }
    const make = (list) => {
      const g = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) g.setAttribute(name, geo.attributes[name]);
      g.setIndex(list);
      return g;
    };
    const pieces = [];
    for (const [r, list] of lists) {
      const mid = new THREE.Vector3();
      boxes.get(r).getCenter(mid);
      pieces.push({ geo: make(list), mid });
    }
    out = { hull: make(hull), pieces };
  }
  _splits.set(geo, out);
  return out;
}
const _splitV = new THREE.Vector3();

/** How often the fix is sent to the machine that owns the chase. */
const REPORT_EVERY = 0.25;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _hub = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export class FlyingHelicopter {
  constructor(game, opts = {}) {
    this.game = game;
    this.isPolice = true;
    this.isAircraft = true;
    this.specKey = 'helicopter';
    /**
     * What the radio calls it. Air support is India 99 everywhere in British
     * policing and already is in this game's own chatter, and the commentary
     * reads a callsign off whichever unit witnessed something -- so without
     * one, a chase the aircraft started would be announced by "undefined".
     */
    this.callsign = 'India 99';

    this.position = new THREE.Vector3(0, 60, 0);
    this.linvel = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    // The renderer draws between the last two steps, the same as a car does.
    this.prevPos = new THREE.Vector3(0, 60, 0);
    this.prevQuat = new THREE.Quaternion();

    /** Attitude. Yaw is heading; pitch and roll are the cyclic. */
    this.yaw = opts.heading || 0;
    this.pitch = 0;
    this.roll = 0;
    /** How fast pitch and roll are changing -- the airframe's momentum. */
    this.pitchRate = 0;
    this.rollRate = 0;

    this.collective = HOVER;
    this.yawRate = 0;
    this.rotor = 0;
    /** The disc's own tilt relative to the body, for the renderer. */
    this.discPitch = 0;
    this.discRoll = 0;
    this._askPitch = 0;
    this._askRoll = 0;
    this.spin = 1;               // rotors at speed, 0 when shut down

    this.fuel = ENDURANCE;
    this.refuelling = 0;
    this.onGround = true;

    /** Seconds until another mark may be sent, and how the last one went. */
    /** Counts down to the next position report -- see dueToReport. */
    this._reportIn = 0;

    /** Shut down on the ground. W starts it -- see _touchDown and _startUp. */
    this.engineOff = true;
    this.starting = 0;
    this.startFrac = 0;
    /** Where it came to rest, so a parked aircraft cannot creep. */
    this._restAt = null;

    /**
     * Which way each axis is up against something, as a sign. See _moveAndHit:
     * it is what tells "cannot push further into this wall" apart from
     * "cannot move along this axis at all".
     */
    this._blocked = { x: 0, y: 0, z: 0 };
    /** The static box that exists only while it is on the ground. */
    this._parked = null;

    /** Set while the aircraft has touched something hard. */
    this.damage = 0;
    this.disabled = false;

    // Duck-typing for the parts of the game that expect a vehicle: the HUD,
    // the camera and the net packer all read these.
    this.forward = new THREE.Vector3(0, 0, 1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.left = new THREE.Vector3(1, 0, 0);
    this.speed = 0;
    this.forwardSpeed = 0;
    this.steerAngle = 0;
    this.wheels = [];
    this.angvel = new THREE.Vector3();
    // Enough of a car's spec that generic code reading dimensions off the
    // thing it is looking at does not fall over. Nothing uses it to decide
    // anything -- the aircraft has no collider and is not in `vehicles` --
    // but plenty of code reads spec.dims without asking what it is holding.
    this.spec = {
      dims: AIR_DIMS,
      mass: 2800,
      dragArea: 2.0,
      // The sound comes out of the car engine note, which needs a redline and
      // a firing order to work from. A four-bladed rotor at 400 rpm beats at
      // about 27 Hz, which is the thump you hear a helicopter by -- so the
      // same code that makes a V8 makes a rotor if it is handed rotor
      // numbers. Without these it did not make a quiet aircraft, it threw
      // every frame: "when I first load in, it says this error."
      engine: { redline: 460, order: 4 },
    };
    /** What the audio and anything else expecting a driven car reads. */
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutchKick: false };
    this.grounded = true;
    this.maxSlip = 0;
    this.shiftTimer = 0;
    // The rest of what the game reads off whatever it is holding as "the
    // player". Checked against the real list rather than guessed at: a
    // missing one of these is not a quiet degradation, it is an exception
    // inside the frame loop, every frame.
    this.gear = 1;
    this.flippedFor = 0;
    this.lampPhase = 0;
    this.lastImpact = 0;
    this.lastImpactAt = 0;

    this._applyAttitude();
  }

  get kmh() { return this.speed * 3.6; }
  /**
   * Rotor speed, in the units an engine note wants. It idles rather than
   * stopping dead so a shut-down aircraft winds down instead of cutting out,
   * and it is what the thump is pitched from.
   */
  get rpm() { return 90 + this.spin * 330; }
  /**
   * The dial's inner ring, which on a car is the rev counter. A rotor turns
   * at one speed whatever else is happening, so what is worth showing there
   * is how much of it is being asked for.
   */
  get rpmFraction() { return clamp01(this.collective); }
  /** Metres above the ground directly below, which is what a pilot flies on. */
  get radarAlt() { return this.position.y - this.groundY; }

  get groundY() {
    const h = this.game.sim && this.game.sim.heightAt;
    const ground = (h ? h(this.position.x, this.position.z) : 0) || 0;
    // The workshop roof at the garage is a landing surface, not scenery. The
    // aircraft is not a rigid body -- it lands by asking how high the ground
    // is beneath it -- so a pad is simply a disc where the answer is higher.
    // And the quarry's rock: its ledges and jumps are ground to
    // land on, not air above a floor forty metres down.
    const map = this.game.world && this.game.world.__map;
    const rock = map && map.solidTopAt ? map.solidTopAt(this.position.x, this.position.z) : null;
    const pad = this.onPad();
    let g = rock !== null && rock !== undefined ? Math.max(ground, rock) : ground;
    // A raised road's deck under it is ground to land on; one over it is not.
    if (this.game.sim.decks && this.game.world) {
      _deckO.x = this.position.x; _deckO.y = this.position.y + 0.8; _deckO.z = this.position.z;
      const hit = raycast(this.game.world, _deckO, _deckD, 60, DECK_RAYS);
      if (hit) g = Math.max(g, hit.point.y);
    }
    const roof = this._roofUnder();
    if (roof !== null) g = Math.max(g, roof);
    return pad ? Math.max(g, pad.y) : g;
  }

  /** The top of a building straight under it, or null. Not one it is inside (a ray from within hits at once). */
  _roofUnder() {
    if (!this.game.world || window.__oldRoof) return null;
    _deckO.x = this.position.x; _deckO.y = this.position.y + 0.3; _deckO.z = this.position.z;
    const hit = raycast(this.game.world, _deckO, _deckD, ROOF_LOOK, ROOF_RAYS, this._parked || null);
    return hit && hit.toi > 0.02 ? hit.point.y : null;
  }

  /** The landing pad, if the aircraft is over it. */
  onPad() {
    const g = this.game.garage;
    // Any garage's pad, on a map with two (Garages.padAt).
    if (g && g.padAt) return g.padAt(this.position.x, this.position.z);
    const pad = g && g.helipad;
    if (!pad) return null;
    const dx = this.position.x - pad.x, dz = this.position.z - pad.z;
    return dx * dx + dz * dz <= pad.r * pad.r ? pad : null;
  }

  /**
   * One step of flight.
   *
   * `c` is the control set: collective -1..1, pitch -1..1 (positive is nose
   * down, which is how a cyclic works -- push to go), roll -1..1, yaw -1..1.
   */
  update(dt, c) {
    this.prevPos.copy(this.position);
    this.prevQuat.copy(this.quaternion);
    const flying = this.fuel > 0 && !this.disabled;
    // The rotor follows the engine rather than the throttle: it winds down
    // when the aircraft shuts down on the ground, and up again on a start.
    this.spin = damp(this.spin, flying && !this.engineOff ? 1 : 0, 0.8, dt);

    // ---- collective ----
    // Hands off is IDLE, under a hover, so it sinks: see IDLE for why.
    // The lever runs from nothing to everything with idle in the middle: W
    // takes it up from idle to full, S takes it down from idle to nothing.
    // Clamping to idle instead meant S did nothing at all and the aircraft
    // could not be made to come down in a hurry.
    const ask = clamp(c.collective || 0, -1, 1);
    this._startUp(dt, ask);
    const wantColl = ask >= 0 ? IDLE + ask * (1 - IDLE) : IDLE * (1 + ask);
    const live = flying && !this.engineOff;
    this.collective = damp(this.collective, live ? wantColl : 0, SPOOL, dt);

    // ---- cyclic ----
    // The stick asks for a lean and the aircraft moves toward it; letting go
    // asks for level. Both go through the same rate limit, so the recovery is
    // as quick as the input and nothing snaps.
    // On the ground is on the ground: the stick does nothing at all until the
    // skids are off it.
    //
    // This was gated on the engine being off, which left the gap the player
    // actually sat in -- start the rotor, and you could pitch and roll a
    // helicopter that was still standing on its skids. Levelling against the
    // cyclic was no good either; the two settle against each other at about
    // fifteen degrees. Nothing but ignoring the stick looks like a parked
    // aircraft, and there is nothing to steer on the ground anyway: W lifts
    // it straight up and control arrives with the air under it.
    const cold = this.onGround;
    const dead = this.disabled && this.partsOff;
    // Coming down near the ground, the lean asked for fades toward level, all of it gone by the skids: "the helicopter still breaks
    // too easily when you're coming down, especially on the phone" -- a thumb on the stick is all or nothing, and it met the ground
    // leaning. Not climbing away, and not for a dead aircraft.
    const alt = this.radarAlt, sinking = this.linvel.y < -0.5;
    // Not for a dive: "I can like smash into the ground at like 300 miles an hour, almost at a nosedive, and I'll be fine" was the
    // complaint the other way. Under ASSIST_MAX m/s and ASSIST_LEAN of lean only.
    const helped = !window.__noLandAssist && this.linvel.length() < ASSIST_MAX && Math.hypot(this.pitch, this.roll) < ASSIST_LEAN;
    this._landHelp = helped;
    const settle = !cold && sinking && alt < ASSIST_H && helped ? clamp01((alt - SKID) / (ASSIST_H - SKID)) : 1;
    const ease = settle < 1 ? lerp(ASSIST_KEEP, 1, settle) : 1;
    const wantPitch = cold ? 0 : clamp(c.pitch || 0, -1, 1) * MAX_PITCH * ease;
    const wantRoll = cold ? 0 : clamp(c.roll || 0, -1, 1) * MAX_ROLL * ease;
    // Kept for the disc, which leads the airframe -- see discPitch below.
    this._askPitch = wantPitch;
    this._askRoll = wantRoll;
    if (window.__heliLight) {
      // The old, massless attitude, kept so a rig can put it back.
      const rate = CYCLIC_RATE * dt;
      this.pitch += clamp(wantPitch - this.pitch, -rate, rate);
      this.roll += clamp(wantRoll - this.roll, -rate, rate);
      if (cold || !c.pitch) this.pitch = damp(this.pitch, 0, cold ? 8 : LEVEL, dt);
      if (cold || !c.roll) this.roll = damp(this.roll, 0, cold ? 8 : LEVEL, dt);
      this.pitchRate = 0;
      this.rollRate = 0;
    } else if (dead) {
      // No rotor and nobody flying it: over on one side, and it stays there.
      this.pitchRate = 0;
      this.rollRate = 0;
      this.pitch = damp(this.pitch, WRECK_PITCH, cold ? 3 : 1.2, dt);
      this.roll = damp(this.roll, this.wreckRoll, cold ? 3 : 1.2, dt);
    } else if (cold) {
      this.pitchRate = 0;
      this.rollRate = 0;
      this.pitch = damp(this.pitch, 0, 8, dt);
      this.roll = damp(this.roll, 0, 8, dt);
    } else {
      // With weight -- see CYCLIC_ACCEL. A released stick asks for level, a
      // little quicker than it asked for the lean.
      const step = CYCLIC_ACCEL * dt;
      const pCap = c.pitch ? CYCLIC_RATE : CYCLIC_RATE * LEVEL_RATE;
      const rCap = c.roll ? CYCLIC_RATE : CYCLIC_RATE * LEVEL_RATE;
      const pRate = clamp((wantPitch - this.pitch) * CYCLIC_GAIN, -pCap, pCap);
      const rRate = clamp((wantRoll - this.roll) * CYCLIC_GAIN, -rCap, rCap);
      this.pitchRate = (this.pitchRate || 0) + clamp(pRate - (this.pitchRate || 0), -step, step);
      this.rollRate = (this.rollRate || 0) + clamp(rRate - (this.rollRate || 0), -step, step);
      this.pitch += this.pitchRate * dt;
      this.roll += this.rollRate * dt;
    }

    // The last few metres: what lean it has, taken off (see ASSIST_H).
    if (settle < 1 && !dead) {
      const k = Math.min(1, (1 - settle) * ASSIST_LEVEL * dt);
      this.pitch -= this.pitch * k;
      this.roll -= this.roll * k;
      this.pitchRate *= 1 - k;
      this.rollRate *= 1 - k;
    }

    // ---- pedals ----
    // With the rotor gone, nothing holds the nose: it turns on the way down.
    this.yawRate = damp(this.yawRate, cold ? 0 : dead ? this.wreckRoll * 3 : clamp(c.yaw || 0, -1, 1) * YAW_RATE,
      window.__heliLight ? 3.2 : YAW_EASE, dt);
    // A swings the nose left. The model's nose is +Z and its left is +X, so
    // left is a rising yaw -- it was falling, and the pedals were handed.
    this.yaw += this.yawRate * dt;

    this._applyAttitude();

    // ---- forces ----
    // Thrust along the aircraft's own up. Leaning is therefore the only way to
    // go anywhere, which is the whole feel of flying one of these.
    let thrust = this.collective * THRUST * G;
    // Translational lift: cheaper to fly fast than to hover, as in the real
    // thing. Small, but it makes a dash across town feel different from a
    // hover over a junction.
    const flat = Math.hypot(this.linvel.x, this.linvel.z);
    thrust *= 1 + LIFT_GAIN * clamp01(flat / LIFT_SPEED);

    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    if (window.__heliOld) {
      this.linvel.addScaledVector(_up, thrust * dt);
    } else {
      // Fast without standing it on its nose, and dropping out of the sky when it is. "You shouldn't have
      // to tilt ... 90 degrees ... to actually go fast. You should be able to tilt it quite a lot to go
      // really fast ... and you should start to fall out the sky much quicker if you're going at that
      // angle." The rotor's push along the ground counts FWD_GAIN times. And the collective down is for
      // coming down, not for stopping: "pressing S to go down, and you're still going forwards, I still
      // want it to propel you forwards ... just not quite as fast." Along the ground, the push is never
      // less than SINK_KEEP of a hover's.
      const along = Math.max(this.collective, ask < 0 && live ? HOVER * SINK_KEEP : 0) * THRUST * G * (1 + LIFT_GAIN * clamp01(flat / LIFT_SPEED));
      this.linvel.x += _up.x * along * FWD_GAIN * dt;
      this.linvel.z += _up.z * along * FWD_GAIN * dt;
      this.linvel.y += _up.y * thrust * dt;
      // Past STEEP_FROM of lean, the rotor holds less and less of it up.
      const tilt = Math.acos(clamp(_up.y, -1, 1));
      if (tilt > STEEP_FROM) this.linvel.y -= STEEP_SINK * G * Math.min(1, (tilt - STEEP_FROM) / (Math.PI / 2 - STEEP_FROM)) * dt;
    }
    this.linvel.y -= G * dt;
    // A cushion under it: within CUSHION_H of the ground, a drop faster than CUSHION_DOWN is eased toward it, as the rotor's own
    // downwash would. Not for a wreck.
    // A flare: the fastest it may be coming down at this height is what still slows to CUSHION_DOWN by the skids at CUSHION_A. Full down
    // collective came straight down at 15 m/s and more, and met the ground level and still wrecked (CRASH_SPEED, _struck).
    // And the speed along the ground eased off in the last few metres down, as a flare's nose-up does: it met the ground at 80 km/h
    // and more with the stick forward, slid, and the first thing in the way ended it.
    if (live && !this.disabled && this._landHelp && this.linvel.y < -0.5 && this.radarAlt < ASSIST_H) {
      const k = Math.min(1, clamp01(1 - (this.radarAlt - SKID) / (ASSIST_H - SKID)) * ASSIST_SLOW * dt);
      this.linvel.x -= this.linvel.x * k;
      this.linvel.z -= this.linvel.z * k;
    }
    if (live && !this.disabled && this._landHelp && this.linvel.y < -CUSHION_DOWN) {
      const most = Math.sqrt(CUSHION_DOWN * CUSHION_DOWN + 2 * CUSHION_A * Math.max(0, this.radarAlt - SKID));
      if (-this.linvel.y > most) this.linvel.y = -most;
    }

    // Drag, lighter on the vertical so a deliberate descent still feels like
    // falling rather than sinking through treacle.
    const hDrag = window.__heliLight ? DRAG
      : DRAG_LIN + DRAG_Q * Math.hypot(this.linvel.x, this.linvel.z);
    this.linvel.x *= 1 - hDrag * dt;
    this.linvel.z *= 1 - hDrag * dt;
    this.linvel.y *= 1 - DRAG_UP * dt;

    this._moveAndHit(dt);

    // ---- the ground, and the sky ----
    const floor = this.groundY + SKID - (this.partsOff ? WRECK_SINK : 0);
    // A slide stays on the ground over a crest, unless the pilot is pulling up: at idle it
    // weighs almost nothing, and skipped along the fields for eighty metres.
    if (this.sliding && ask <= 0 && this.position.y < floor + SLIDE_HOLD) this.position.y = floor;
    if (this.position.y <= floor) {
      this.position.y = floor;
      if (!this.onGround && !this.disabled) this._meetGround();
      this._struck(-this.linvel.y);
      this.linvel.y = Math.max(0, this.linvel.y);

      // Skids are not wheels, and a shut-down helicopter is not going
      // anywhere at all. It stays exactly where it is until the rotor is
      // turning hard enough to pick it up; leaning the stick used to taxi it
      // across the forecourt like a hovercraft.
      const lifting = this.collective * THRUST * Math.cos(this.pitch) * Math.cos(this.roll);
      const across = Math.hypot(this.linvel.x, this.linvel.z);
      if (this.disabled && this.partsOff) {
        // A wreck scrapes to a stop where it fell, whichever way it was going.
        const left = Math.max(0, across - (WRECK_DRAG + across * WRECK_DRAG_SPEED) * dt);
        const k = across > 1e-3 ? left / across : 0;
        this.linvel.x *= k;
        this.linvel.z *= k;
        this._restAt = null;
      } else if (this.sliding) {
        const left = Math.max(0, across - SLIDE_DRAG * dt);
        const k = across > 1e-3 ? left / across : 0;
        this.linvel.x *= k;
        this.linvel.z *= k;
        this._restAt = null;
        if (left < 1) { this.sliding = false; this._touchDown(); }
      } else if (this.engineOff || lifting <= 1.0) {
        // Pinned, not merely slowed.
        //
        // Zeroing the velocity here was not enough, and the reason is the
        // order: the move happens earlier in the frame, so the aircraft had
        // already travelled one frame's worth of whatever the tilted rotor
        // had pushed into it before anything stopped it. That is only a
        // millimetre and a half a frame, which a rounded test reads as zero
        // and a player watching for a minute reads as sliding across the
        // forecourt in every direction. So the resting place is remembered
        // and put back, which cannot drift by construction.
        this.linvel.set(0, Math.min(this.linvel.y, 0), 0);
        if (this._restAt) {
          this.position.x = this._restAt.x;
          this.position.z = this._restAt.z;
        } else {
          this._restAt = { x: this.position.x, z: this.position.z };
        }
        // Shut down, it is furniture: level on its skids and not going
        // anywhere, whatever the stick is doing. The stick is still live on
        // the ground with the rotor turning, which is where leaning into a
        // take-off belongs -- but a cold aircraft that rocks when you push
        // the mouse does not look like it is sitting there, and that is the
        // whole of the complaint.
        this.pitch = damp(this.pitch, 0, 8, dt);
        this.roll = damp(this.roll, 0, 8, dt);
        this._applyAttitude();
      } else {
        this._restAt = null;
        this.linvel.x *= 0.82;
        this.linvel.z *= 0.82;
      }
      // The stick still works on the ground -- "you should be able to roll
      // and pitch when you're on the ground" -- so the attitude is left
      // alone. It is the height that is held, not the angle: the body cannot
      // go below the skids however far it is tipped, and the rotor is welcome
      // to swing through the ground, which is what it would really do.
      if (!this.onGround && !this.sliding && !(this.disabled && this.partsOff)) this._touchDown();
      this.onGround = true;
    } else {
      this.onGround = false;
      this.sliding = false;
      this._restAt = null;
    }
    this._updateParts(dt);
    this._parkedCollider();
    const roof = window.__oldCeiling ? CEILING : Math.max(CEILING, (this.game.sim.relief || 0) + CEILING_OVER);
    if (this.position.y > roof) {
      this.position.y = roof;
      this.linvel.y = Math.min(0, this.linvel.y);
    }

    // ---- fuel ----
    // Burn is mostly the collective: a hover is expensive, a descent is nearly
    // free. Which gives a pilot a reason to use height as a resource.
    if (flying && !this.onGround) {
      // Burn is mostly the collective, so a descent is nearly free and a
      // climb is dear -- which gives height a price and makes the gauge
      // something a pilot flies against.
      this.fuel = Math.max(0, this.fuel - dt * (0.55 + this.collective * 0.9));
    }
    this._refuel(dt);
    this._outOfFuel();
    this._recover(dt);

    // ---- published state ----
    this.speed = this.linvel.length();
    _fwd.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.forward.copy(_fwd);
    this.up.copy(_up);
    this.left.set(1, 0, 0).applyQuaternion(this.quaternion);
    this.forwardSpeed = this.linvel.dot(_fwd);
    this.angvel.set(0, this.yawRate, 0);
    // What the renderer tilts the rotor disc by, in the body's own frame.
    //
    // On a real helicopter the cyclic tilts the *disc* and the fuselage
    // follows it round; the body swinging as one rigid lump is the giveaway
    // that it is a model aeroplane. This is the lead: the disc runs ahead of
    // the airframe into the turn, and settles back level with it in the
    // cruise. Cosmetic -- nothing flies on it -- but it is most of what makes
    // the thing read as a helicopter.
    this.discPitch = damp(this.discPitch,
      clamp((this._askPitch - this.pitch) * DISC_LEAD, -DISC_MAX, DISC_MAX), 6, dt);
    this.discRoll = damp(this.discRoll,
      clamp((this._askRoll - this.roll) * DISC_LEAD, -DISC_MAX, DISC_MAX), 6, dt);
    this.rotor += dt * 34 * this.spin;
    // Published for the audio, which reads a car's controls and wheels.
    this.controls.throttle = this.collective;
    this.grounded = this.onGround;

  }

  /**
   * Can this aircraft identify that car from here, right now?
   *
   * Three questions, all of them about the pilot rather than about the game:
   * is it close enough to tell what it is, is it in front of me, and can I
   * actually see it. Nothing here knows whether it is the right car -- that
   * is the pilot's problem, and getting it wrong is how a pilot wastes
   * everybody's time.
   */
  canSee(target) {
    if (!target) return false;
    const map = this.game.world && this.game.world.__map;
    if (map && map.earthBetween && map.earthBetween(this.position, target.position)) return false;
    const dx = target.position.x - this.position.x;
    const dz = target.position.z - this.position.z;
    const down = this.position.y - target.position.y;
    const flat = Math.hypot(dx, dz);
    // Down on the ground, or no higher than the car, the crew see what a
    // patrol car's crew would: no cone (they have side windows and each
    // other), out to GROUND_SIGHT, if nothing is in the way. This used to be
    // a flat no -- "a helicopter looking up at a car is not a situation that
    // needs supporting" -- until it was one: "I can land right next to my
    // friend when the police are searching for him, and the helicopter still
    // can't see."
    if (down < 2) {
      if (flat > GROUND_SIGHT) return false;
      const world = this.game.world;
      if (!world) return true;
      _v.copy(this.position); _v.y += 1.2;
      _v2.copy(target.position); _v2.y += 0.8;
      return hasLineOfSight(world, _v, _v2, 0.6);
    }
    if (Math.hypot(flat, down) > MARK_RANGE) return false;

    // The cone is a bearing, not a direction in space.
    //
    // Measured off the nose in three dimensions, a helicopter hovering
    // directly over the car could not see it -- straight down is ninety
    // degrees off the nose -- which is exactly backwards, since looking down
    // is the entire job. A crew looks out and down through a bubble canopy,
    // so what matters is which way the car is from here on the map, and
    // anything steeply below is in view whichever way the nose happens to
    // point.
    // Steeper than about forty degrees below the horizon is out of the chin
    // and side glass and counts whichever way the nose points; shallower than
    // that is out of the windscreen, and the pilot has to be pointing at it.
    if (flat > down * 1.2) {
      const bearing = Math.atan2(dx, dz);
      if (Math.abs(angleDelta(this.yaw, bearing)) > MARK_CONE) return false;
    }

    const world = this.game.world;
    if (!world) return true;
    _v.copy(this.position);
    return hasLineOfSight(world, _v, target.position, 0.6);
  }

  /**
   * Is it due to tell the chase where the car is?
   *
   * Sight is continuous, but saying so thirty times a second is thirty times
   * the traffic for no more information, so the report goes out four times a
   * second and the fix in between is the last one, ageing exactly as any
   * last-known position does.
   */
  dueToReport(dt) {
    this._reportIn = (this._reportIn || 0) - dt;
    if (this._reportIn > 0) return false;
    this._reportIn = REPORT_EVERY;
    return true;
  }

  /**
   * Move, and do not go through buildings.
   *
   * "You can fly through buildings." You could: the aircraft is not a rigid
   * body, so nothing in the physics world was ever going to stop it, and the
   * only solid thing it knew about was the ground under it.
   *
   * It is not given a collider even now -- a dynamic body with a rotor is a
   * different and much worse problem -- but it does sweep its own rotor disc
   * along the step it is about to take. Hitting something stops the part of
   * the motion going into it and keeps the part going along it, so a clumsy
   * approach scrapes down a wall rather than stopping dead, and costs a
   * little damage rather than ending the sortie.
   *
   * The disc, not the fuselage: the rotor is the widest part of a helicopter
   * by a factor of five and is the thing that actually hits the building.
   */
  _moveAndHit(dt) {
    const world = this.game.world;
    if (!world) { this.position.addScaledVector(this.linvel, dt); return; }

    // One axis at a time, which is what lets a pilot get out again.
    //
    // The first version swept along the direction of travel and, on contact,
    // took the whole velocity along that direction away -- which is not a
    // slide, it is a full stop, and since the direction of travel is by
    // definition the direction of the velocity it removed all of it. Every
    // frame. An aircraft that so much as brushed a wall was pinned against it
    // for good: it could not climb off, could not back away, and did not say
    // why. Separating the axes means a wall takes away the component going
    // into it and leaves the two that are not, so the aircraft slides along
    // the face and can always fly back out the way it came.
    // A deck as well, but not the one it is down on or a metre over: the swept box is a metre tall, and touches it.
    const solid = this.game.sim.decks && this.radarAlt > 1.6 ? AIR_SOLID_DECKS : AIR_SOLID;
    // The end of the map stops the aircraft and costs it nothing: "I hit into it with a helicopter and I just went down. It
    // shouldn't affect the helicopter. Even if I ram straight into it, it should just be an invisible wall that doesn't do any
    // damage." Held a disc and a bit short of the wall, so neither the hull nor the rotor ever reaches it -- and on the maps whose
    // wall is 8 m tall, not flown out over the edge of the world above it either. `window.__oldHeliEdge`: the wall wrecks it.
    if (!window.__oldHeliEdge) {
      const lim = EDGE_FACE - ROTOR_R - 2;
      for (const axis of EDGE_AXES) {
        const next = this.position[axis] + this.linvel[axis] * dt;
        if (Math.abs(next) <= lim) continue;
        const sign = next < 0 ? -1 : 1;
        if (Math.sign(this.linvel[axis]) === sign) this.linvel[axis] = 0;
        if (Math.abs(this.position[axis]) > lim) this.position[axis] = sign * lim;
      }
    }
    for (const axis of AXES) {
      const move = this.linvel[axis] * dt;
      const dist = Math.abs(move);
      if (dist < 1e-6) continue;
      const sign = move < 0 ? -1 : 1;

      // Down on to a roof: the floor test stops it there, on the roof itself (groundY).
      if (axis === 'y' && sign < 0 && this._roofUnder() !== null) {
        this.position[axis] += move;
        this._blocked[axis] = 0;
        continue;
      }

      // Backing off whatever stopped us is always allowed, and is the whole
      // reason the blocked direction is remembered: refuse everything while
      // touching and the aircraft is welded to the wall for the rest of the
      // game, which is worse than flying through it.
      if (this._blocked[axis] && this._blocked[axis] !== sign) {
        this.position[axis] += move;
        this._blocked[axis] = 0;
        continue;
      }

      _v.set(0, 0, 0);
      _v[axis] = sign;
      // Excluding its own parked collider, or the box that lets cars hit a
      // landed helicopter would also stop that helicopter taking off.
      // Sat on a roof, the swept plate is in it, and every way read as blocked: it could not take off again. Swept from just over it.
      const under = this._roofUnder(), from = under === null ? this.position
        : _from.set(this.position.x, Math.max(this.position.y, under + 0.5 + CONTACT_GAP + 0.01), this.position.z);
      const toi = sweepBox(
        world, from, _v, dist + CONTACT_GAP, solid, this._parked, HULL_R,
      );
      // Room to move, keeping the gap. Swept a little further than the step
      // so that resting against something is seen as no room rather than as
      // a clear step: at a hundredth of a metre a frame, every step fits
      // inside the gap, and an aircraft stopped dead against a wall crept
      // through it two millimetres at a time while reporting itself clear.
      const room = Math.max(0, toi - CONTACT_GAP);
      // The epsilon is not decoration. With a clear way ahead the sweep
      // returns exactly the distance it was given, so room works out as dist
      // minus a rounding error -- and an aircraft that is blocked by its own
      // floating point stops dead in open air five metres from where it set
      // off, with every axis pinned.
      if (room >= dist - 1e-6) {
        this.position[axis] += move;
        this._blocked[axis] = 0;
        continue;
      }

      this.position[axis] += sign * room;
      this._blocked[axis] = sign;
      this._struck(Math.abs(this.linvel[axis]));
      this.linvel[axis] = 0;
    }

    this._rotorStrike(dt);
  }

  /**
   * The rotor hits things the fuselage fits past.
   *
   * The body is what stops the aircraft -- a 2.2 m hull, because colliding as
   * the whole 6.2 m disc is unflyable in a city. But a disc that silently
   * passes through a house wall or a tree canopy is the thing that reads as
   * broken: "I cannot hit the rotor against houses and cannot hit the
   * branches of the tree."
   *
   * So the disc is swept too, and it does not block -- it damages. Clip a
   * branch and you lose a bit of rotor; put it into a wall at any speed and
   * it is over, because that is what happens. It cannot wedge the aircraft,
   * because it never stops it moving.
   */
  _rotorStrike(dt) {
    const world = this.game.world;
    if (!world || this.disabled || this.engineOff || this.spin < 0.5) return;
    this._strikeIn = (this._strikeIn || 0) - dt;
    if (this._strikeIn > 0) return;
    this._strikeIn = 0.1;                  // ten times a second is plenty

    // Straight out along the disc, in the aircraft's own frame, so a tilted
    // rotor sweeps where a tilted rotor would be.
    // From the rotor, not from the skids.
    //
    // The disc is three and a half metres above the aircraft's origin and
    // sweeping from the origin put it at knee height, where it hit things the
    // real rotor passes safely over. On the helipad that is fatal and
    // repeating: the workshop walls either side of the pad stand to 5.74 m
    // and the pad is at 6.14, so a disc swept from the skids clipped a wall
    // top 5.35 m out, wrecked the aircraft the instant the rotor came up to
    // speed, recovered it onto the same pad and did it again. "Whenever I
    // turn on motors it almost tilts into the ground on the roof, instantly
    // respawns, and then it does it again."
    _hub.copy(this.position).addScaledVector(this.up, MAST_H);
    for (const side of [1, -1]) {
      _v.set(side, 0, 0).applyQuaternion(this.quaternion);
      const toi = sweepBox(world, _hub, _v, ROTOR_R, AIR_SOLID, this._parked, 0.35);
      if (toi >= ROTOR_R) continue;
      // How much disc is actually in it, and how fast the tip is going.
      const bite = (ROTOR_R - toi) / ROTOR_R;
      this.damage = clamp01(this.damage + bite * 0.55);
      this.hitAt = performance.now();
      if (this.damage >= 1 || bite > 0.25) this.wreck();
      return;
    }
  }

  /**
   * Down. The rotor winds off, and that is the end of the sortie until the
   * pilot starts it again.
   *
   * Landing used to be a soft thing that happened to you: the aircraft sank
   * onto its skids and stayed live, so there was no moment of having arrived
   * and no act of leaving. Shutting down on touchdown gives both -- "you
   * almost hit the ground and then your rotors just turn off, and you press
   * W to start them".
   */
  _touchDown() {
    this.engineOff = true;
    this.collective = 0;
    this.linvel.set(0, 0, 0);
    this._restAt = { x: this.position.x, z: this.position.z };
    this._levelOff();
  }

  /**
   * Put the aircraft and the stick back to level.
   *
   * On the ground the cyclic is ignored and the body damps to level, so a
   * parked helicopter always *looked* right -- but the stick itself was never
   * touched, and the mouse one holds its position by design (see
   * Input.centreCyclic). So the demand survived the crash: the aircraft came
   * back on the pad sitting level, and the instant the skids left the ground
   * the ignore stopped applying, the full lean that caused the crash was still
   * being asked for, and it rolled straight back into the roof.
   *
   * Reported exactly that way -- "the second I leave the ground it remembers
   * the last tilt position, so it instantly just crashes" -- and it needed
   * fixing in both places, because zeroing the body alone does nothing while
   * something is still asking for the lean.
   */
  _levelOff() {
    this.pitch = 0;
    this.roll = 0;
    this._askPitch = 0;
    this._askRoll = 0;
    this.discPitch = 0;
    this.discRoll = 0;
    this.yawRate = 0;
    // And the attitude's own momentum, or a respawned aircraft carries on
    // rolling the way the wreck was going.
    this.pitchRate = 0;
    this.rollRate = 0;
    this._applyAttitude();
    const input = this.game && this.game.input;
    if (input && input.centreCyclic) input.centreCyclic();
  }

  /**
   * Spinning up. W starts it, and the rotor takes a few seconds to come up to
   * speed before there is lift in it, which is what makes a take-off a
   * take-off rather than a jump.
   */
  _startUp(dt, asked) {
    if (!this.engineOff) { this.startFrac = 1; return; }
    if (asked <= 0) { this.starting = 0; this.startFrac = 0; return; }
    this.starting = (this.starting || 0) + dt;
    this.startFrac = clamp01(this.starting / START_TIME);
    if (this.starting >= START_TIME) {
      this.engineOff = false;
      this.starting = 0;
      this.startFrac = 1;
    }
  }

  /**
   * What the HUD should be telling the pilot to do, if anything.
   *
   * There is no W on a phone, and telling somebody to hold one is worse than
   * saying nothing: the control they want is right there under their left
   * thumb. See core/touch.js for the layout this names.
   */
  get startPrompt() {
    // Down, crashed or dry: how long until it is back on the pad. The wait
    // counts from coming to rest; before that it is still falling.
    if (this.disabled) {
      const left = Math.ceil(Math.min(RECOVER_TIME - (this.downFor || 0), RECOVER_TIME * 3 - (this.wreckFor || 0)));
      return `RESPAWNING IN ${Math.max(0, left)}`;
    }
    if (!this.engineOff) return null;
    if (this.starting > 0) return `STARTING — ${Math.round(this.startFrac * 100)}%`;
    const touch = this.game.input && this.game.input.touch;
    if (touch && touch.enabled) return 'SLIDE LEFT STICK UP TO START';
    return 'HOLD W TO START';
  }

  /**
   * A parked helicopter is something you can run into.
   *
   * In the air it has no collider at all -- it is not a rigid body, and cars
   * are not going to meet it up there. On the ground it is a large object
   * sitting in the world, and driving through it was wrong: "police cars
   * can't hit it when it's on the ground". So while it is down, and only
   * while it is down, there is a static box where it is.
   *
   * Static rather than dynamic on purpose. A two-tonne airframe on its skids
   * does not get shunted across the forecourt by a patrol car, and a dynamic
   * body would also need the aircraft to be driven by the solver rather than
   * by its own flight model.
   */
  _parkedCollider() {
    const world = this.game.world;
    if (!world) return;
    const want = this.onGround;
    if (want === !!this._parked) {
      // Still down in the same place: nothing to do. It cannot taxi.
      return;
    }
    if (!want) {
      if (this._parked) { world.removeRigidBody(this._parked); this._parked = null; }
      return;
    }
    const d = this.spec.dims;
    this._parked = addStaticBox(
      world, this.position.x, this.position.y + d.h * 0.45, this.position.z,
      d.w * 0.5, d.h * 0.45, d.l * 0.5, GROUP.BUILDING, this.yaw,
    );
  }

  /**
   * Hitting something, and what it costs.
   *
   * Brushing a wall at walking pace is a scrape and nothing more. Flying into
   * one is not: a helicopter that puts its rotor into a building stops being
   * an aircraft, and "you just hit a building and nothing happens" was fair.
   * Past CRASH_SPEED the rotor is gone -- no thrust, no control, and the
   * ground arrives on its own.
   *
   * Which is survivable in the sense that matters: the pilot is out of the
   * chase, not out of the game. It picks itself up on the pad.
   */
  _struck(into) {
    if (into < 5) return;
    this.hitAt = performance.now();
    // The camera shake and the impact sound read these, the same as a car's.
    this.lastImpact = into;
    this.lastImpactAt = performance.now();
    this.damage = clamp01(this.damage + (into - 5) / 55);
    // Sliding along the ground, whatever it meets is the end of it.
    if (into >= CRASH_SPEED || this.damage >= 1 || this.sliding) this.wreck();
  }

  /**
   * Rotor off, controls dead, and down. Everything else keeps working -- the
   * aircraft still falls, still collides, still hits the ground -- because a
   * wreck that freezes in mid-air is worse than no wreck at all.
   */
  wreck() {
    if (this.disabled) return;
    this.disabled = true;
    this.wreckFor = 0;
    this.downFor = 0;
    this.damage = 1;
    this.wreckedAt = performance.now();
    this.sliding = false;
    this._shed();
    // A dead rotor still turns, slowing, on the way down.
    this.spin = Math.max(this.spin, 0.9);
    if (this.game.hud) this.game.hud.toast('AIRCRAFT DOWN');
  }

  /** First touch of the ground, from the air: is this a landing? See LAND_TILT. */
  _meetGround() {
    const across = Math.hypot(this.linvel.x, this.linvel.z), down = -this.linvel.y;
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    if (_up.y < LAND_TILT) {
      if (across > LAND_CRAWL || down > LAND_CRAWL) this.wreck();
    } else if (across > SLIDE_MAX) {
      this.wreck();
    } else if (across > SLIDE_FROM) {
      this.sliding = true;
      this.hitAt = performance.now();
      this.lastImpact = 6;
      this.lastImpactAt = performance.now();
    }
  }

  /**
   * It comes apart. "When it's aircraft down, it kind of just flips upright ... maybe the
   * two rail landers and the main rotor blade almost fall off and be on the ground, lying
   * flat, with a nice animation." The rotor goes up and away, still turning; the skids and
   * their cross tubes drop off and tumble. All of them carry on with most of the speed it
   * had, bounce, and come to rest lying flat. The hull goes down without them and lies over
   * on one side. Put back by _restoreParts.
   */
  _shed() {
    this.wreckRoll = (this.roll >= 0 ? 1 : -1) * WRECK_ROLL;
    if (this.partsOff) return;
    this.partsOff = true;
    this.parts = [];
    const view = this.view, scene = this.game.scene;
    if (!view || !scene) return;
    view.position.copy(this.position);
    view.quaternion.copy(this.quaternion);
    view.updateMatrixWorld(true);
    const ud = view.userData;
    const fly = (obj, up, side, spinAxis, spin, flatYaw) => {
      this.parts.push({
        obj,
        vel: new THREE.Vector3(this.linvel.x * PART_KEEP + side.x, Math.max(this.linvel.y * 0.4, 0) + up, this.linvel.z * PART_KEEP + side.z),
        axis: spinAxis, spin, flatYaw, bounces: 0, rest: false,
      });
    };
    const lx = this.left.x, lz = this.left.z;
    const r = () => Math.random() * 2 - 1;
    // The main rotor, whole, up and away.
    if (ud.main) {
      this._rotorHome = { parent: ud.main.parent, pos: ud.main.position.clone(), quat: ud.main.quaternion.clone(), order: ud.main.rotation.order };
      scene.attach(ud.main);
      // Thrown well clear: it is twelve metres across and would land through the hull.
      const away = Math.random() * TAU, flung = 5 + Math.random() * 3;
      fly(ud.main, 7 + Math.random() * 3, { x: Math.sin(away) * flung, z: Math.cos(away) * flung }, new THREE.Vector3(0, 1, 0), 22, Math.random() * TAU);
      this.parts[this.parts.length - 1].isRotor = true;
    }
    // The skids and cross tubes, if this body has them as separate pieces.
    const body = view.getObjectByName('body');
    const split = body && splitSkids(body.geometry);
    if (split) {
      this._bodyGeo = body.geometry;
      body.geometry = split.hull;
      body.updateMatrixWorld(true);
      for (const piece of split.pieces) {
        const pivot = new THREE.Object3D();
        const mesh = new THREE.Mesh(piece.geo, body.material);
        mesh.castShadow = true;
        mesh.position.copy(piece.mid).negate();
        pivot.add(mesh);
        pivot.position.copy(piece.mid).applyMatrix4(body.matrixWorld);
        body.getWorldQuaternion(pivot.quaternion);
        body.getWorldScale(pivot.scale);
        scene.add(pivot);
        const out = piece.mid.x >= 0 ? 1 : -1;
        fly(pivot, 1 + Math.random() * 2, { x: lx * out * (2 + Math.random() * 2) + r(), z: lz * out * (2 + Math.random() * 2) + r() },
          new THREE.Vector3(r(), r() * 0.3, r()).normalize(), 3 + Math.random() * 5, this.yaw + (Math.random() - 0.5) * 1.6);
        this.parts[this.parts.length - 1].made = true;
      }
    }
  }

  _updateParts(dt) {
    if (!this.parts || !this.parts.length) return;
    const heightAt = this.game.sim && this.game.sim.heightAt;
    for (const p of this.parts) {
      const o = p.obj;
      p.vel.y -= G * dt;
      o.position.addScaledVector(p.vel, dt);
      const ground = (heightAt ? heightAt(o.position.x, o.position.z) : 0) + 0.06;
      if (o.position.y <= ground) {
        o.position.y = ground;
        if (-p.vel.y > PART_REST && p.bounces < 4) {
          p.vel.y *= -0.34;
          p.vel.x *= 0.7;
          p.vel.z *= 0.7;
          p.spin *= 0.55;
          p.bounces++;
        } else {
          p.rest = true;
          p.vel.y = 0;
          p.vel.x *= Math.exp(-3.5 * dt);
          p.vel.z *= Math.exp(-3.5 * dt);
          p.spin *= Math.exp(-4 * dt);
        }
      } else {
        p.rest = false;
      }
      if (Math.abs(p.spin) > 0.01) {
        _spin.setFromAxisAngle(p.axis, p.spin * dt);
        if (p.isRotor) o.quaternion.multiply(_spin);
        else o.quaternion.premultiply(_spin);
      }
      // A rotor's spin dies away of its own accord, in the air too.
      if (p.isRotor) p.spin *= Math.exp(-0.5 * dt);
      // Lying flat on the ground.
      if (p.rest) {
        _flat.setFromAxisAngle(_yAxis, p.flatYaw);
        o.quaternion.slerp(_flat, 1 - Math.exp(-7 * dt));
      }
    }
  }

  /** Everything back where it came off, for a fresh aircraft. */
  _restoreParts() {
    this.partsOff = false;
    this.sliding = false;
    if (!this.parts) return;
    const view = this.view, ud = view && view.userData;
    for (const p of this.parts) {
      if (p.isRotor && this._rotorHome) {
        const h = this._rotorHome;
        h.parent.add(ud.main);
        ud.main.position.copy(h.pos);
        ud.main.quaternion.copy(h.quat);
        ud.main.rotation.order = h.order;
      } else if (p.made) {
        p.obj.parent && p.obj.parent.remove(p.obj);
      }
    }
    this.parts = [];
    if (this._bodyGeo && view) {
      const body = view.getObjectByName('body');
      if (body) body.geometry = this._bodyGeo;
      this._bodyGeo = null;
    }
  }

  /**
   * Dry and down somewhere other than the pad: the sortie is over, the same
   * as a crash. "When the helicopter goes down, or runs out of fuel ... have
   * a message appear saying respawning in, and then a countdown of 30
   * seconds. So it's more of a punishment that they didn't return to base."
   * It used to sit wherever it came down with an empty tank.
   */
  _outOfFuel() {
    if (this.disabled || this.fuel > 0) return;
    if (!(this.onGround || this.speed < 1.5) || this.onPad()) return;
    this.disabled = true;
    this.wreckFor = 0;
    this.downFor = 0;
    if (this.game.hud) this.game.hud.toast('OUT OF FUEL');
  }

  /**
   * Back on the pad, flyable again, after a wait. Being wrecked should cost
   * the sortie and not the evening.
   */
  _recover(dt) {
    if (!this.disabled) return;
    this.wreckFor = (this.wreckFor || 0) + dt;

    // Come to rest, rather than specifically be on the ground.
    //
    // This waited on `onGround`, which is only true over the terrain or the
    // pad -- so a wreck that came down on a rooftop was held up by the hull
    // collision instead, never satisfied it, and sat there for the rest of
    // the game. Which is exactly the shape of "sometimes it doesn't respawn":
    // it depended on what you crashed into and where the pieces landed.
    const settled = this.onGround || this.speed < 1.5;
    if (settled) this.downFor = (this.downFor || 0) + dt;
    else this.downFor = 0;

    // And a backstop, because "settled" is still a judgement about the world
    // and this must not be able to hang. Wrecked for long enough is enough.
    if (this.downFor < RECOVER_TIME && this.wreckFor < RECOVER_TIME * 3) return;

    this.downFor = 0;
    this.wreckFor = 0;
    this.disabled = false;
    this.damage = 0;
    this._restoreParts();
    // A full tank: it is a fresh aircraft off the pad, not the one that was
    // just written off.
    this.fuel = ENDURANCE;
    this.engineOff = true;
    this.starting = 0;
    this.linvel.set(0, 0, 0);
    // Levelling is teleport's job now, and a wreck always goes to the pad --
    // but not every map has one, so do it here too rather than leaving the
    // one case that skips the teleport flying a stick that is still over.
    this._levelOff();
    const pad = this.game.garage && this.game.garage.helipad;
    if (pad) this.teleport({ x: pad.x, y: pad.y + SKID, z: pad.z }, this.yaw);
    if (this.game.hud) this.game.hud.toast('AIR SUPPORT BACK UP');
  }

  /**
   * Sitting on the pad fills the tank. It is on the workshop roof at the
   * garage -- the same place the cars get mended, because a second map
   * feature for one role is a second thing to find, and the garage is already
   * somewhere you have to go and be still.
   */
  _refuel(dt) {
    const near = this.onGround && this.onPad();
    if (!near || this.speed > 2) { this.refuelling = 0; return; }
    this.refuelling += dt;
    this.fuel = Math.min(ENDURANCE, this.fuel + dt * (ENDURANCE / REFUEL_TIME));
    this.damage = Math.max(0, this.damage - dt * 0.2);
  }

  _applyAttitude() {
    _e.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.quaternion.setFromEuler(_e);
  }

  /**
   * The driving controls arrive here when something generic hands them over;
   * the aircraft wants the flying set instead, so this is where they are
   * kept until the next step. See Game._update.
   */
  setControls(c) { this.stick = c; }

  /**
   * The rest of what the game calls on whatever it is holding as "the player".
   *
   * An aircraft is not a car, but it is handed to the same code that places a
   * police player, recovers one that has fallen out of the world and patches
   * one up, and a missing method there is not a graceful degradation -- it is
   * an exception inside the frame loop, every frame. Which is exactly what it
   * was: joining a game as the pilot threw out of _netPlaceNearSuspect on the
   * pilot's own machine and nowhere else, so the helicopter flew perfectly on
   * every screen except the one flying it.
   */
  repair() {
    this._restoreParts();
    this.damage = 0;
    this.disabled = false;
    this.fuel = Math.max(this.fuel, ENDURANCE * 0.5);
  }

  setVelocity(v) {
    this.linvel.set(v.x || 0, v.y || 0, v.z || 0);
  }

  /** Nothing to read: this aircraft is its own state, not a rigid body's. */
  _readState() {}

  /**
   * Done with: take its parked box out of the world.
   *
   * A landed aircraft owns a static collider, and an aircraft that is thrown
   * away without saying so leaves it behind for ever. One of those sitting in
   * a test's line of sight is enough to make an unrelated check fail, and in
   * a long game a recovered wreck would leave one on the pad.
   */
  dispose() {
    if (this._parked && this.game.world) {
      this.game.world.removeRigidBody(this._parked);
    }
    this._parked = null;
  }

  /** Put it somewhere, stopped and level. */
  teleport(at, heading = 0) {
    this._restAt = null;
    if (this._parked && this.game.world) {
      this.game.world.removeRigidBody(this._parked);
      this._parked = null;
    }
    this._restoreParts();
    this.position.set(at.x, at.y, at.z);
    this.prevPos.copy(this.position);
    this.linvel.set(0, 0, 0);
    this.yaw = heading;
    this.collective = HOVER;
    // Levels the stick as well as the airframe. Zeroing pitch and roll here
    // was never enough on its own -- something was still asking for the lean,
    // and it got it back the moment the skids left the ground. See _levelOff.
    this._levelOff();
  }
}
