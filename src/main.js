// Entry point: builds the world, owns the loop, wires everything together.

import * as THREE from 'three';
import { initPhysics, createWorld, hasLineOfSight, addStaticBox, GROUP, groups, keepUp } from './physics/world.js';
import { Vehicle, setQuarry } from './physics/vehicle.js';
import {
  SPECS, LIVERIES, buildCarGeometry, buildWheelGeometry, LAMP_OFFSETS,
  carMaterials, drivablePoliceSpec, getawaySpec,
} from './game/vehicles.js';
import { WORLD_HALF, setWorldSize } from './world/common.js';
import { MAPS, mapById } from './world/maps.js';
import { buildCutGraph, CUTS_ON } from './world/cutgraph.js';
import { addJumps } from './world/jumps.js';
import { showMenu, hideMenu, chosenCar, chosenPoliceCar, soloRole, CARS, POLICE_CARS } from './core/menu.js';
import { takeCarCards } from './game/cards.js';
import { DRIVE_SIDE } from './world/roadgraph.js';
import { Dispatcher, SEARCH_SECONDS } from './ai/dispatcher.js';
import {
  Officer, ROLE, releaseCallsign, reserveCallsigns, HUMAN_CALLSIGNS,
} from './ai/officer.js';
import { Driver, SKILL } from './ai/driver.js';
import { Traffic, trafficPaint } from './game/traffic.js';
import { RunningLights } from './game/runninglights.js';
import { FarCars, FADE0 as FAR_FADE0, FADE1 as FAR_FADE1 } from './game/farcars.js';
import { stillScene, cullBlocks } from './game/still.js';
import { Suspects, suspectSight, SUSPECT_TRACK } from './game/suspects.js';
import { Runner, pickRunnerCar } from './ai/runner.js';
import { warmLocalPlanner, pumpPlanner, boxesNear } from './ai/localplan.js';
import { planFast } from './ai/fastplan.js';
import { Heat } from './game/heat.js';
import { RoadblockManager } from './game/roadblock.js';
import { Helicopter, buildHelicopterMesh } from './game/helicopter.js';
import { loadHelicopterModel, buildImportedHelicopter } from './game/helimodel.js';
import {
  FlyingHelicopter, MARK_RANGE as AIR_MARK_RANGE, SKID as AIR_SKID, AIR_DIMS,
} from './game/flyheli.js';

/**
 * `?air=1`: fly the helicopter on your own, with no chase and nobody to report
 * to. How the flying gets tested without two machines and a friend, and the
 * only way to fly it in single player -- in an ordinary game you are the one
 * being chased. Read once, here, because the player is built before anything
 * on the game object exists.
 */
// Scratch for a mark arriving over the wire.
const _markAt = new THREE.Vector3();
const _markVel = new THREE.Vector3();
const _qN = new THREE.Quaternion();

/** The daily challenge's "in view" (Game.inView): this many degrees either side of the car's nose. */
const DAILY_VIEW_DEG = 55;

/** A guest's water on a cell of the host's fire holds it from catching again this long, s (Game._netDouse): a little over their send. */
const NET_DOUSE_HOLD = 0.4;
/** An ambulance's crash scene told to everybody else this often, s (Game._netScene): inside the 5 s a car is kept unheard of. */
const NET_SCENE_EVERY = 0.5;
/** Where a player's water is landing told to the others this often, s (Game._netJet). */
const NET_JET_EVERY = 0.15;
/** With a fire crew among the guests and none here: the first fire, then the next after one is out, and up to this much more, s (as ServiceMode). */
const NET_CREW_FIRE = [20, 75, 45];
/** The boats' kinds on the wire (net/session.js KINDS), made by game/boats.js on the other side. */
const BOAT_KINDS = new Set(['speedboat', 'launch', 'policeboat', 'fireboat']);
/** What a player's job is called in the radio log (net/session.js DEPTS). */
const NET_DEPT_NAME = { runner: 'the getaway driver', police: 'police', fire: 'the fire crew', ems: 'the ambulance' };
const SOLO_AIR = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('air') === '1';

/**
 * Where the getaway car starts, relative to the player: a distance band and
 * how far round from straight ahead it may be (the cosine, so 0.55 is about
 * 57 degrees either side). Close enough to see, far enough to be a chase.
 */
const RUNNER_AHEAD_MIN = 70;
const RUNNER_AHEAD_MAX = 190;
const RUNNER_CONE = 0.55;
import { TrafficLights, SIGNAL } from './game/trafficlights.js';
import { StreetProps } from './game/streetprops.js';
import { Garages } from './game/garage.js';
import { Landmarks } from './game/landmarks.js';
import { StationCars } from './game/stationcars.js';
import { Boats } from './game/boats.js';
import { Cornered } from './game/cornered.js';
import { EdgeWarn } from './game/edgewarn.js';
import { Emergency, addCannon } from './game/emergency.js';
import { WheelPool, wheelStyleOf } from './game/wheels.js';
import { Honks } from './game/honks.js';
import { KnownCar, colourOf } from './game/known.js';
import { TrafficBlock } from './game/blocking.js';
import { Crashes } from './game/crashes.js';
import { Steal } from './game/steal.js';
import { Lockdown } from './game/lockdown.js';
import { Jobs } from './game/jobs.js';
import { addCoins, escapeCoins, inApp } from './game/coins.js';
import { dressCar, looksVersion, looksMask, canDress, ITEMS, fitted, fit as fitLooks } from './game/cosmetics.js';
import { IdleCam } from './game/idlecam.js';
import { addParkedCars } from './game/parked.js';
import { addVerges } from './game/verges.js';
import { SPRAY_COLOURS } from './game/garage.js';
import { Score } from './game/score.js';
import { loadCarModels } from './game/carmodel.js';
import { Weather } from './game/weather.js';
import { ChaseCamera } from './game/camera.js';
import { Replay } from './game/replay.js';
import { Dents } from './game/dents.js';
import { Ambience, soundCheck } from './game/ambience.js';
import { DailyChallenge, dailyActive, dailyPlan, holdStill } from './game/daily.js';
import { Hud } from './game/hud.js';
import { PauseMenu, savedVolume, slowMoOn } from './game/pausemenu.js';
import { Input } from './core/input.js';
import { TouchControls } from './core/touch.js';
import { SkidMarks, LightBars, HazardLights } from './game/effects.js';
import { session, packCar, AI_ID, SCENE_ID, FLAG } from './net/session.js';
import { GameAudio } from './game/audio.js';
import { CarSmoke } from './game/carsmoke.js';
import { Burnout } from './game/burnout.js';
import { CarFire } from './game/carfire.js';
import { ServiceMode } from './game/servicemode.js';
import { PoliceJobs } from './game/policejobs.js';
import { PlaneCrash } from './game/planecrash.js';
import { Derail } from './game/derail.js';
import { Commentary } from './game/commentary.js';
import { Phrasebook } from './game/phrases.js';
import { vertexColorMaterial, shinyVertexMaterial } from './util/meshbuild.js';
import { makeRng, clamp, clamp01, dist2, lerp } from './util/math.js';

const FIXED = 1 / 120;         // physics substep
const MAX_SUBSTEPS = 5;
/**
 * Every car in the world at once, the player included.
 *
 * The pursuit is allowed to grow to twenty-five cars (Dispatcher.PACK_CAP; thirty before traffic) and is
 * trimmed from the back beyond that, so this has to cover those plus the
 * player plus whatever is standing on a roadblock at the time -- otherwise the
 * roadblock is the thing that cannot be built.
 *
 * Hence forty rather than thirty-four. The dispatcher's own ceiling is
 * `vehicleLimit - 6`, so the pack could only reach thirty if this was at least
 * 36; the rest is the four slots spawnPoliceNear holds back for a roadblock,
 * and room for a couple of other players' cars in multiplayer.
 */
const MAX_VEHICLES = 40;
/** This many wrecked police cars do not count against the board (Game.carCount). */
const WRECKS_FREE = 8;
/**
 * The board cut to hold the frame rate (Game._trackPerformance) put back BOARD_STEP at a time after BOARD_AFTER s at BOARD_FPS or more; each
 * time it is cut again, twice as long. One slow moment took the police down for the rest of the day: nothing ever put it back.
 */
const BOARD_FPS = 45, BOARD_AFTER = 20, BOARD_STEP = 6;
/**
 * Level six (game/lockdown.js): the board's limit in a lockdown, and the police it sends, by machine. "Just try and basically fit as
 * many police cars as possible, really, without it lagging ... adjust the amount of police cars for phone or PC." The frame-rate
 * ladder (Game._checkFps) still takes the limit down if the machine cannot hold it.
 */
const LOCK_LIMIT_PC = 56, LOCK_LIMIT_PHONE = 34;
const LOCK_UNITS_PC = 42, LOCK_UNITS_PHONE = 24;
/** The lockdown's board, when frames are late: down LOCK_SHED at a time, never below LOCK_FLOOR (Game._trackPerformance). */
const LOCK_SHED = 6;
const LOCK_FLOOR = 26;
const PHONE = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
/** A traffic car farther off than this casts no shadow, m: past the shadow map's reach. */
const SHADOW_TRAFFIC = 120;
/** Past this far from any person's car and the camera, m, a car's wheels are worked out at half the rate (_pickHalf). */
const HALF_FROM = 45;
/** The picture's resolutions, as shares of the window's; a step down below the first of these frames a second, up at the second. */
const RESOLUTIONS = [1, 0.86, 0.74];
const RES_DOWN = 50, RES_UP = 57;
/** Game.spawnCutOff: the junction this far up the road at the nearest, m, and at the furthest; the car this far down the side road, m. */
const CUT_NEAR = 55, CUT_FAR = 170, CUT_BACKS = [22, 34, 48];
/** Kerbs further off than this are not drawn, m. */
const KERB_FAR = 300;
const _ball = new THREE.Sphere();
/** Game._checkWater: this much of a car under before its engine floods; how much of it a second just past that and right under; drying out, a second; a wreck shown, s. */
const FLOOD_FROM = 0.6;
const FLOOD_SLOW = 0.054;
const FLOOD_FAST = 0.315;
const FLOOD_DRY = 0.12;
const SUNK_SHOWN = 4;
/**
 * Wading (Wexbury's ford, the shallows of any water): the water holds a car back, by this share of its speed a second, scaled by how
 * much of it is under. Through the ford at 60 km/h a car comes out at about 40.
 */
// "The water shouldn't slow you down so much. Like when you're a fire engine or a car ... That's too much friction when you go
// into the water." 2.0 took 86% of a car's speed a second in deep enough water; `window.__wadeDrag` to try others.
const WADE_DRAG = 0.7;
/** The view from behind under a bridge, afloat: this far under its deck, m, looked for this far round the camera, and let up 1 m for each
 * ROOF_EASE m from its edge (camera3.roofAt). */
const ROOF_CLEAR = 0.45, ROOF_RINGS = [0, 2.5, 5, 8, 12], ROOF_EASE = 5;
/** The most a car that has come down hard is drawn up, m (Game._landedLift). */
const LANDED_MAX = 1.2;
const _wheelQ = new THREE.Quaternion(), _wheelUp = new THREE.Vector3();
const _wheelPose = { position: null, quaternion: _wheelQ, up: _wheelUp };
const _wheelPose3 = (position, quaternion) => { _wheelPose.position = position; _wheelPose.quaternion = quaternion; _wheelUp.set(0, 1, 0).applyQuaternion(quaternion); return _wheelPose; };
/** Tipped further than this (its up vector's height) a car is drawn clear of the ground, at most this far, m. See _tippedLift. */
const TIPPED_FROM = 0.8;
const TIPPED_MAX = 0.8;

/**
 * How far up the target's road a rolling block may be put, metres. See
 * Game._siteUpRoad.
 */
const BLOCK_MIN = 110;
const BLOCK_MAX = 220;

/**
 * Following somebody else's car (see Game._netDriveRemote): how far out of
 * place it may drift before it is simply put where it belongs, and how much
 * speed and spin the correction is allowed to use to get it back there. The
 * caps are what stop a car being leaned on from becoming a battering ram.
 */
/** The sun's shadow map, pixels a side, and half the width of ground it covers round the car, m. */
const SHADOW_MAP = 2048;
const SHADOW_HALF = 100;
const NET_SNAP = 5;      // m
const NET_PULL = 10;     // m/s
const NET_SPIN = 6;      // rad/s
/** Game._slowMoCheck: how much slower, for how long and how often, s; how fast closing, m/s, and how soon a hit, s; the camera out from the two, m. */
const SLOW_SCALE = 0.25;
const SLOW_FOR = 2.6;
/** The most it runs, s, however many cars are about to meet yours; how long it takes to go in and out, s; how many ways of looking. */
const SLOW_MOST = 6;
const SLOW_EASE = 0.3;
const SLOW_SHOTS = 4;
const SLOW_EVERY = 12;
const SLOW_CLOSING = 12;
/** Your own speed must be over this, m/s (50 mph): "only appear when I'm going over ~50 mph. Otherwise, don't do it." */
const SLOW_SPEED = 22.35;
const SLOW_AHEAD = 0.45;
/** How far apart, m, past their half widths, two cars may pass and still count as about to hit (Game._aboutToHit). */
const SLOW_MISS = 0.4;
const SLOW_OUT = 7;
/** Game._netTrain: further out than this, s, the train jumps to the host's; nearer, it closes the gap at this rate, 1/s. */
const TRAIN_SNAP = 2;
const TRAIN_EASE = 1.5;
/** How near a human a car has to be for the host to bother sending it. */
const NET_RANGE = 400;   // m
/** Within this of your own car, a followed car is treated as in contact. */
const NET_CONTACT = 6;   // m
/** A remote car you have just hit, or are pushing, is left to this machine's physics this long, ms, before its own line takes it back. */
const NET_SHOVED = 900;
/** The clear space kept round a police car's outline when it is made, m. See createVehicle. */
const SPAWN_MARGIN = 0.6;
/** How far another player can be taken to see a clear spot, m. See nearHuman. */
const HUMAN_SIGHT = 600;
/** A patrol's beat (Game.spawnPatrol): this far from you at least, and in the air; within a drive of you; anywhere; from another's; m. */
const PATROL_MIN = 380, PATROL_MIN_AIR = 720, PATROL_DRIVE = 850, PATROL_MAX = 1500, PATROL_APART = 450;
/**
 * What hides a spawn: buildings, trees and the hills themselves. A car
 * appearing behind the brow of a hill has appeared out of sight.
 *
 * Not hedges. A hedge is six metres tall to every ray in the game (see
 * HEDGE_SOLID in world/countrygen.js), so the police cannot see you behind
 * one -- but the player's camera is up behind the car and sees straight over
 * a two-metre hedge: "you keep on spawning cars almost right in front of me,
 * but I can just see over the hedge".
 */
const SPAWN_SIGHT = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP | GROUP.HILL);
/** How long another player's helicopter sits still before it is solid. See _netAirParked. */
const AIR_PARK_AFTER = 0.6;   // s

/** Seconds between any two routine radio lines -- commentary, units en route. */
const ROUTINE_GAP = 12;
/** A chase this long, s, is news, at any level (three stars or more always is): Game._news. */
const NEWS_AFTER = 90;
/** A traffic driver this near who can see it witnesses a red light, m; dangerous driving, nearer (Game._civilianSaw). */
const WITNESS_RANGE = 70;
const WITNESS_DANGER = 35;
/**
 * Driving like nobody else does, for the police (Game.wild): the whole car up on the pavement this long at walking pace or more, s, or
 * a lamp post or a bin knocked over in the last PROP_HIT_RECENT s. "Then you go onto the pavement, or then you like properly drive it
 * on the pavement, like the entire car is driving on the pavement, and kind of is knocking over any lampposts, and they're searching for
 * you. And in that scenario, then yeah, like make them resume pursuit."
 */
/** A red light run at no stars is called in this share of the time, whoever saw it (Game._checkRedLight). */
const RED_CALL = 0.3;
/**
 * Speeding or sliding past a driver, no police about: "am I right that even if I just like speed in front of a civilian car, they
 * will call the police? ... that's like too much." It was every time (45 calls tried in 30 fast passes). Now each driver who sees
 * it makes up their mind once, and DANGER_CALL of them ring.
 */
const DANGER_CALL = 0.06;
/** A police car closing this many m/s faster on you than you on it drove into you (Game._theyHitYou). */
/** How much of a fire engine's or an ambulance's push a police car takes (Vehicle.shoveScale). */
const SERVICE_SHOVE = 0.5;
const RAM_THEIRS = 1.5;
const SHOVED_FOR = 3;
const PAVE_FOR = 0.8;
/** Phoned in only for these held this long, s: sliding; every wheel off the road at pace (Game._recklessApartFromSpeed). */
const SLIDE_FOR = 0.7;
const LOOSE_FOR = 1.2;
/**
 * A gentle touch on a police car (Game._checkTouch): you moving at it at this, m/s, just before; or leaning on it, moving at it at LEAN_AT
 * with your foot down for LEAN_FOR s. How near one has to be to be looked at, m.
 */
const TOUCH_AT = 0.25;
const LEAN_AT = 0.4;
const LEAN_FOR = 0.3;
const TOUCH_NEAR = 9;
const PAVE_PACE = 3;
const PROP_HIT_RECENT = 2.5;
/** Seen doing it at no stars, by a unit this near, m: a chase. */
const WILD_SEEN = 90;

/**
 * Seconds of warning a spawning police car owes the player, turned into metres
 * by how fast they are going. See Game.spawnPoliceNear.
 */
const SPAWN_WARN = 7;

/**
 * Below this, a car is not in the world any more -- see Game._catchFallen.
 *
 * The ground plate's underside is at y = -4, so anything past this has gone
 * through it or round the edge of it rather than down a dip.
 */
const FALL_FLOOR = -14;

/** At five stars (not the lockdown), the share of cars that are the new interceptor; the rest the cruiser and the SUV. */
const FIVE_NEW = 0.38;

/**
 * Which kind of car answers a call, by wanted level.
 *
 * Patrol cars at the low end, with SUVs joining from two stars and
 * interceptors from three. At four and five the patrol car is gone: "when it
 * gets to wanted level four and five, can you make it so patrol cars stop
 * spawning... just interceptor cars and SUVs." The armoured van still comes
 * out at five, rarely and only one at a time -- it is slow, and a pursuit made
 * of vans is a traffic jam.
 */
function policeKindFor(tier, roll, vehicles, lockdown = false) {
  // The fleet by stars: "wanted level 1, normal patrol cars ... Wanted level 2, still normal patrol cars. Wanted level 3, the old
  // interceptor comes in ... once level 4, no more patrol cars ... that's when the SUV comes in ... SUVs and ... the old interceptor
  // chasing, and then at wanted level 5 ... the insanely fast new interceptor ... helicopter, police vans, ramming you". The vans ram
  // (Officer's RHINO role); two out at most.
  if (tier >= 5) {
    const vans = vehicles.filter((v) => v.specKey === 'van' && !v.removed).length;
    if (vans < 2 && roll < 0.18) return 'van';
    // Five stars: the old interceptor (the cruiser) and the SUV, the new one only now and then. "Even at ... level 5, we should
    // still have the old interceptors ... it seems very unrealistic to have like so many like supercars because they're so
    // expensive. Obviously, on ... level 6, maybe it's more plausible." It was 85 in 100 the new one.
    if (lockdown) return roll < 0.85 ? 'interceptor' : 'suv';
    return roll < FIVE_NEW ? 'interceptor' : roll < 0.68 ? 'cruiser' : 'suv';
  }
  if (tier === 4) return roll < 0.5 ? 'cruiser' : 'suv';
  if (tier === 3) return roll < 0.5 ? 'cruiser' : 'patrol';
  return 'patrol';
}

/** The car for a roadblock or an intercept, by stars: as the pursuit's, without the van. */
function blockKindFor(tier, roll, lockdown = false) {
  if (tier >= 5) return lockdown || roll < FIVE_NEW ? 'interceptor' : roll < 0.65 ? 'cruiser' : 'suv';
  if (tier === 4) return roll < 0.5 ? 'cruiser' : 'suv';
  if (tier === 3) return 'cruiser';
  return 'patrol';
}

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _scale = new THREE.Vector3(1, 1, 1);
const _frustum = new THREE.Frustum();
const _viewMat = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _eyeV = new THREE.Vector3();
const _up = new THREE.Vector3();
/**
 * The pose a car is drawn in this frame, as something that can stand in for
 * the car itself: everything bolted to the body -- wheels, lamps -- is placed
 * against this rather than against where the solver last left it.
 */
const _drawn = { position: null, quaternion: null, up: _up };

/**
 * The drawn-only drift of a police car -- see Game._driftLook. The most the
 * body is turned, radians; the share of the tyre in use where it starts and
 * where it is full; the speed below which there is none; how fast it eases;
 * and how much of it the front wheels show as opposite lock.
 */
// 0.32 at first; "when they kind of do the slide at 90 degrees, they need to
// like actually slide a bit more ... almost sideways ... like a real car."
const DRIFT_LOOK_MAX = 0.6;
/** Game._leanLook: radians per m/s^2 across the car and along it, the most of either, and how quickly, 1/s. */
const LEAN_ROLL = 0.004;
const LEAN_PITCH = 0.003;
const LEAN_MAX = 0.06;
const LEAN_EASE = 7;
const AXIS_Z_LEAN = new THREE.Vector3(0, 0, 1);
const AXIS_X_LEAN = new THREE.Vector3(1, 0, 0);
const DRIFT_LOOK_START = 0.6;
const DRIFT_LOOK_FULL = 0.95;
const DRIFT_LOOK_FROM = 9;
const DRIFT_LOOK_EASE = 5;
const DRIFT_LOOK_LOCK = 0.8;
/** Turning radii, metres: none of the look on a turn wider, all of it tighter. */
const DRIFT_LOOK_WIDE = 22;
const DRIFT_LOOK_TIGHT = 12;
const _atV = new THREE.Vector3();

const boot = {
  bar: document.getElementById('bootfill'),
  text: document.getElementById('boottext'),
  root: document.getElementById('boot'),
  show() { if (this.root) this.root.classList.add('on'); },
  set(p, msg) {
    if (this.bar) this.bar.style.width = (p * 100).toFixed(0) + '%';
    if (this.text && msg) this.text.textContent = msg;
  },
  hide() { if (this.root) this.root.classList.remove('on'); },
};

/**
 * A police car this client does not drive: an AI car belonging to the
 * escapee's machine, or another player's.
 *
 * It stands in for an Officer in the dispatcher's list, which is what the rest
 * of the game reads when it asks "where are the police". That is how the
 * siren, the radar blips and the arrest clock keep working in a multiplayer
 * game without any of them knowing there is a network: the arrest, in
 * particular, is just heat.js measuring the gap to the nearest unit, and a
 * human in an interceptor is a unit like any other. It drives nothing -- its
 * update is deliberately empty -- and `human` keeps the dispatcher from
 * handing it orders it cannot carry out.
 */
class RemoteUnit {
  constructor(vehicle, id) {
    this.vehicle = vehicle;
    this.netId = id;
    this.human = true;
    this.role = ROLE.PURSUE;
    this.orders = {};
  }

  /**
   * What the radio calls it: a police player by the number they were given
   * when they joined, an AI car by its own callsign. Looked up each time
   * rather than kept, because the roster can arrive after the car does.
   */
  get callsign() {
    const id = String(this.netId);
    const police = session.players.filter((p) => p.role === 'police');
    const i = police.findIndex((p) => p.id === id);
    // A police player is a unit like any other and is given a number in the
    // order they joined, the first of them U1. Typing a name was tried and
    // taken out again: the radio reads a callsign as "Unit one", and a name
    // is one more thing to fill in before a game that is meant to be a name
    // and a button. HUMAN_CALLSIGNS keeps these numbers off the AI's pool, so
    // there is never a second U1 on the net.
    if (i >= 0) return `U${i + 1}`;
    // An AI car's id is its callsign number behind the AI marker, and the
    // number is what the officer on the other machine answers to: U5 there
    // should be U5 here, not "5".
    return id.startsWith(AI_ID) ? `U${id.slice(AI_ID.length + 1)}` : `U${id.slice(0, 2)}`;
  }

  get position() { return this.vehicle.position; }
  distanceTo(p) { return dist2(this.vehicle.position.x, this.vehicle.position.z, p.x, p.z); }
  update() { /* its owner drives it */ }
  setRole() { /* not ours to give */ }
}

/** How much faster the player's car slows off every pedal, m/s/s (Vehicle._liftOff). */
/** After an arrest, s, the units stand down and go back on their beats (Game.onBusted). */
const BUSTED_STAND = 2.5;
const LIFT_DRAG = 2.5;

/** The radio lines heard in the fire engine or the ambulance (Game.radio), by their phrasebook key. */
const SERVICE_RADIO = /^(ems|fire|train|plane|crashService|crashInjured|crashAttend|crashScene|crashFound|crashHitRun)/;
/** And those not heard as the police: a crash, a fire, an ambulance call that is not yours. */
const POLICE_SKIP = /^(ems|fire|train|crash)/;

class Game {
  constructor() {
    this.rng = makeRng(0xC0FFEE);
    this.vehicles = [];
    this.paused = false;
    this.debug = false;
    this.accumulator = 0;
    // For anything drawn from its own clock rather than a body: see Railway.update.
    this.fixedStep = FIXED;
    this.frames = 0;
    this.fps = 60;
    this.fpsAccum = 0;
    this.fpsTimer = 0;
    this.quality = 2;          // 2 = shadows on, 1 = no shadows, 0 = reduced resolution
    this.geometryCache = new Map();
    this.outcome = null;
    this._standDownAt = undefined;
    // Published for the dispatcher, which thins the roster harder as the board
    // fills up (see _manageRoster).
    this.vehicleLimit = MAX_VEHICLES;
    this.clock = 0;            // game seconds, for anything timed on the radio
    this.phrases = new Phrasebook();
    /**
     * Playing the police against a getaway car the computer drives, on your
     * own. Set in init() rather than here: the Game is constructed when the
     * module loads, which is before the menu has been looked at, so asking
     * this early always answered with whatever the last sitting left behind.
     */
    this.soloPolice = false;
    /**
     * Yours the fire engine or the ambulance ('fireengine', 'ambulance'), on your own only: "make the fire engine and ambulance playable
     * ... in their own special mode, a bit like Be the Police". Played as the open world is (nobody is wanted); game/servicemode.js.
     */
    this.serviceMode = null;
    /**
     * The police side on your own, with no getaway car: "if I'm the police car,
     * right, in single player, can you make it so it removes the runner, so
     * you almost just act like a patrol car ... it's more open world, less set
     * challenges." You drive about; the pursuits are the traffic that offends
     * in front of you (game/suspects.js). Nobody is wanted, and nothing ends.
     */
    this.openWorld = false;
    /** The getaway driver, when there is one. See ai/runner.js. */
    this.runner = null;
  }

  // =================================================================== setup

  async init() {
    // Which side of the game this is. Read here because init() runs on START,
    // by which point the menu has recorded the choice -- see menu.soloRole.
    // In a multiplayer game, each player's own job (net/session.js DEPTS): "I want it all interchangeable ... if one person is the fire
    // crew or ambulance, the other person can't be a runner." With a getaway driver in it (who hosts: the chase runs on their machine),
    // the game as it always was, the rest the police. Without one, an open world for everybody, as on your own: the police patrolling,
    // the fire crew and the ambulance on their calls; the host's machine runs the world (the traffic, the fires) as ever.
    // A guest from before jobs were sent: the host is the getaway driver and they are the police.
    const net = session.active;
    const dept = net ? (session.dept || (session.isHost ? 'runner' : 'police')) : soloRole();
    const runnerGame = net ? (session.isHost ? dept === 'runner' : (session.hostDept || 'runner') === 'runner') : dept === 'runner';
    /** A multiplayer game with nobody to chase. */
    this.netOpen = net && !runnerGame;
    /** A police player in somebody's chase (the guest's side as it always was). */
    this.netChaser = net && !session.isHost && runnerGame;
    const mine = !net || this.netOpen;
    this.soloPolice = !SOLO_AIR && mine && dept === 'police';
    this.openWorld = this.soloPolice;
    this.serviceMode = !SOLO_AIR && mine && (dept === 'fire' || dept === 'ems') ? (dept === 'fire' ? 'fireengine' : 'ambulance') : null;
    if (this.serviceMode) this.openWorld = true;
    // The daily challenge (game/daily.js): on your own, in the getaway car, on the day's map.
    this.dailyDay = !session.active && !SOLO_AIR ? dailyActive() : null;
    // Lone Unit and Eyes in the Sky put you in the police, chasing the computer's getaway car, with no open world.
    if (this.dailyDay) {
      // (Not Air Rescue: the helicopter, and nobody to chase.)
      const type = dailyPlan(this.dailyDay).type;
      this.soloPolice = !['escape', 'rescue', 'fire', 'ambulance'].includes(type);
      this.openWorld = false;
      // Fire Crew and Paramedic: your own fire engine or ambulance (game/servicemode.js).
      this.serviceMode = type === 'fire' ? 'fireengine' : type === 'ambulance' ? 'ambulance' : null;
    }
    boot.set(0.05, 'starting physics…');
    await initPhysics();

    boot.set(0.18, 'creating world…');
    this.world = createWorld();
    this.sim = { world: this.world, surfaceAt: () => 1, heightAt: null };

    this._initRenderer();

    boot.set(0.32, `laying out ${this.mapDef.name}…`);
    // Yield so the loading bar actually paints before the long build.
    await frame();
    // The world's size first: everything the map builds is sized from it (world/common.js).
    setWorldSize(this.mapDef.half || 1000);
    const tBuild = performance.now();
    const built = this.mapDef.build(this.sim, this.scene, this.mapDef.seed || 20260822);
    // How long the load took, by part, for the rigs: "the American map is much worse".
    this.loadTimes = { build: Math.round(performance.now() - tBuild), marks: built.marks, deckT: built.deckT };
    this.graph = built.graph;
    this.sim.surfaceAt = built.surfaceAt;
    // Raised decks' colliders (Ashfield City): a wheel on one is on road (Vehicle).
    this.sim.decks = built.decks || null;
    this.sim.heightAt = built.heightAt;
    // At a height, where a map has roads over others with nothing solid under them (Wexbury's bridges).
    this.sim.heightAtY = built.heightAtY || null;
    // Hills (world/terrain.js): the ground under the kerbs, and how high it
    // gets, for the suspension rays. Flat maps have neither.
    this.sim.terrainAt = built.terrainAt || null;
    this.sim.relief = built.relief || 0;
    this.world.__map = built;
    // The building footprints the trees were kept out of: not needed now,
    // and a helicopter landing later should not add to them.
    // Kept aside for the verges, which are planted after the car models load (game/verges.js).
    this._mapBlocks = this.world.__blocks;
    this.world.__blocks = null;
    // The local planner's list of every building and tree box, made now rather
    // than the first time a unit needs it, which is in the middle of a chase.
    { const t = performance.now(); warmLocalPlanner(this); this.loadTimes.planner = Math.round(performance.now() - t); }
    // The same for the long-range planner: its first plan cost 33 ms against 2.4 ms
    // after, a dropped frame on whichever moment first had a unit off the road.
    {
      const n = this.graph && this.graph.nodes.find((x) => x.edges.length);
      if (n) {
        const from = { position: { x: n.x, z: n.z }, forward: { x: 0, z: 1 }, speed: 30 };
        try {
          for (let i = 0; i < 6; i++) planFast(this, from, { x: n.x + 80 + i * 10, z: n.z + 90 - i * 15 });
        } catch (e) { /* a warm-up that fails costs nothing but the warm-up */ }
      }
    }

    // The ways through between the buildings, which the road network does not
    // describe. Has to happen here rather than in the generator: the buildings
    // only exist as colliders once the generator has finished, and this is built
    // from the colliders so that it knows what actually got put there. See
    // world/cutgraph.js for why the police needed it.
    // The ways through between the buildings. Switched off -- see CUTS_ON, which
    // explains at length why a correct map of the gaps does not help -- so this
    // costs nothing unless somebody turns it back on.
    if (CUTS_ON) {
      boot.set(0.68, 'finding the ways through…');
      await frame();
      // One step first, because Rapier only fills its query pipeline when the
      // world is stepped and cutgraph measures gap widths by casting across them.
      // Without this every ray misses, every gap measures as wide open, and the
      // search returns nothing at all -- which is exactly what it did. Nothing
      // moves: at this point the world is static geometry and no vehicle exists.
      this.world.step();
      this.cuts = buildCutGraph(this.graph, this.world, built.bounds || 1000);
    }

    // And off the edge of the raised motorway (world/jumps.js), by the colliders too.
    if (built.jumps && built.jumps.length) {
      this.world.step();
      this.jumpEdges = addJumps(this, built.jumps);
    }

    boot.set(0.72, 'building vehicles…');
    await frame();
    this._initEffects();
    // Any imported bodies, before the first car is built. Missing files are
    // the normal case and cost one HEAD request each.
    this.carModels = await loadCarModels(this);
    // What stands in for them far off, and what casts their shadows: before the first car is made, which asks.
    this.farCars = new FarCars(this.scene, this.carModels, SPECS, this.wheelLite.geometry, ['hatchback', 'estate', 'civsuv']);
    // Cars on the drives, now there are models to draw them with (game/parked.js).
    this.parkedCars = addParkedCars(this, this.world.__map && this.world.__map.parked);
    for (const [kind, m] of Object.entries(this.carModels)) {
      // Not the radio: the HUD does not exist yet at this point in the boot.
      console.info(`[carmodel] ${kind} body from ${m.url} (fitted x${m.scale.toFixed(3)})`);
    }
    this._initPlayer();

    boot.set(0.88, 'briefing units…');
    // Low callsigns belong to the police players in a multiplayer game, so an
    // AI car cannot turn up as a second U1. On your own, the AI starts at U1
    // as it always has.
    reserveCallsigns(session.active ? HUMAN_CALLSIGNS : 0);
    this.heat = new Heat(this);
    this.dispatcher = new Dispatcher(this);
    this.roadblocks = new RoadblockManager(this);
    // A police car stands up to a fire engine or an ambulance better than the masses alone say: "The patrol cars seem very light when
    // I'm in the fire engine ... a bit too light." SERVICE_SHOVE of the push kept, the rest as if it weighed more. Another player's car
    // is theirs to move. (`window.__lightPatrol`: as before; `window.__serviceShove` to try another share.)
    Vehicle.shoveScale = (v) => {
      if (window.__lightPatrol || !v.isPolice || v.remote || v === this.player) return 1;
      for (const o of this.vehicles) {
        if (!o.isService || o === v || o.removed) continue;
        const reach = (v.spec.dims.l + o.spec.dims.l) * 0.5 + 1;
        const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
        if (dx * dx + dz * dz < reach * reach) return window.__serviceShove ?? SERVICE_SHOVE;
      }
      return 1;
    };
    this.traffic = new Traffic(this);
    this.runningLights = new RunningLights(this.scene);
    // Traffic that gets itself chased: game/suspects.js.
    this.suspects = new Suspects(this);
    this.score = new Score(this);
    this.helicopter = new Helicopter(this);
    /** Set while the wanted level was typed in rather than earned. */
    this.heliGrounded = false;
    // The car being chased, when it is not the player. After the dispatcher,
    // because the runner asks it who is after him on its very first tick.
    if (this.soloPolice && !this.openWorld) this._initRunner();
    // The garage before the props, so nothing is stood across its entrance.
    // Two on a map that asks (Ashfield City, 3 km across), at opposite ends.
    this.garage = new Garages(this, this.mapDef.garages || 1);
    // The hospital and the fire station (game/landmarks.js): after the garages, which keep their places, and before the
    // verges and props, which keep off them.
    this.landmarks = new Landmarks(this);
    // The ambulance and the fire engine parked outside them, and what calls them out (game/emergency.js).
    this.emergency = new Emergency(this);
    // Patrol cars parked outside the police station: ram one and they have your description (game/stationcars.js).
    this.stationCars = new StationCars(this);
    // A police player starts in a bay outside the police station: "if you're a police car, you should always spawn in a parking space".
    this._policeBay();
    // The pad on the police station's roof now, not the garage's (game/garage.js Garages.helipad hides the garage's).
    void this.garage.helipad;
    this.carSmoke = new CarSmoke(this);
    // Cars alight and blowing up, and their wrecks (game/burnout.js).
    this.burnout = new Burnout(this);
    this.carFire = new CarFire(this.scene);
    // The fire engine or the ambulance as yours (game/servicemode.js): after the emergency services, whose station and hospital it uses.
    this.service = this.serviceMode ? new ServiceMode(this, this.serviceMode) : null;
    this.honks = new Honks(this);
    // Be the Police: a crash or a fire as your job now and then (game/policejobs.js).
    this.policeJobs = this.soloPolice && !this.serviceMode ? new PoliceJobs(this) : null;
    // Now and then, very rarely, a plane coming down (game/planecrash.js).
    this.planeCrash = new PlaneCrash(this);
    // The train coming off its rails in view (game/derail.js).
    this.derail = new Derail(this);
    // Long grass and flowers along the verges (game/verges.js): after the garage, whose forecourt they keep off.
    this.verges = addVerges(this, this._mapBlocks);
    this._gatherFogCull();
    this._warmGpu();
    stillScene(this.scene);
    this._mapBlocks = null;
    // The car the police know, and what they do when they see it again (game/known.js).
    this.known = new KnownCar(this);
    // Holding the traffic up, not wanted: reported, a unit sent, an arrest (game/blocking.js).
    this.blocking = new TrafficBlock(this);
    // Crashes with the public: details exchanged, or a ticket, or failing to stop (game/crashes.js).
    this.crashes = new Crashes(this);
    this.steal = new Steal(this);
    // Boats on a map with a sea, after the steal (F takes one as a car you left): game/boats.js.
    this.boats = new Boats(this);
    // Out of reach up a hillside: air support and a foot team (game/cornered.js).
    this.cornered = new Cornered(this);
    // The end of the map, shown as you near it (game/edgewarn.js).
    this.edgeWarn = new EdgeWarn(this);
    this.jobs = new Jobs(this);
    this.lockdown = new Lockdown(this);
    // The pad only exists once the garage does, and the player is built
    // before it -- so an aircraft is put on the roof now rather than left
    // standing in the road where _initPlayer had to leave it.
    // Not in the daily challenge's Eyes in the Sky, which starts where the day says.
    if (this.aircraft && !this.daily) this._landOnPad();
    // Props first: the signals hand their posts to it to be knocked over.
    this.props = new StreetProps(this);
    this.signals = new TrafficLights(this);
    // Night and rain, as chosen on the menu -- or, in a multiplayer game, as
    // the host chose them, because the weather belongs to the game and not to
    // the player: rain changes grip, so two people in different weather are
    // not driving on the same roads. After the props, whose lamp posts it lights.
    // The daily challenge is always in clear daylight: one run for everyone.
    this.weather = new Weather(this, session.conditions || (this.daily ? { night: false, rain: false } : undefined));
    // Night on the map itself: Haldon Vale's windows and the train's.
    if (this.world.__map && this.world.__map.setNight) this.world.__map.setNight(this.weather.night);
    this.weather.lightStreets(this.props);
    // The police talking about what is going on. Reads everything above; decides nothing.
    this.commentary = new Commentary(this);
    this.hud = new Hud(this);
    this.input = new Input();
    this.touch = new TouchControls(this);
    this.camera3 = new ChaseCamera(this.camera);
    // A minute of nothing and the camera goes for a wander (game/idlecam.js).
    this.idleCam = new IdleCam(this);
    this.replay = new Replay(this);
    this.dents = new Dents(this);
    this.ambience = new Ambience(this);
    soundCheck(this.ambience);
    // When it has run out: the arrest's screen back, or the game carrying on.
    // Watched on its own after an arrest, it goes back under the BUSTED screen when it ends.
    this.replay.onEnd = () => {
      // Not round again behind it any more (Game.onBusted): the world, carrying on.
      if (this.outcome) this.hud.overlay.classList.add('show');
    };
    // The right button is for looking round (Input.sampleLook), not for the browser's menu.
    if (typeof window !== 'undefined') window.addEventListener('contextmenu', (e) => { if (e.target && e.target.tagName === 'CANVAS') e.preventDefault(); });
    const replayBtn = typeof document !== 'undefined' && document.getElementById('replaybtn');
    if (replayBtn) replayBtn.addEventListener('click', () => this.toggleReplay());
    // In a boat, or a car in the river, the bridge overhead is not the ground: the view from behind was thrown up on top of it
    // (world/citygen.js `bedAt`). And kept under it: lower as it comes up to the deck, 1 m for every ROOF_EASE m, not all at once.
    const afloat = () => { const p = this.player; return !!(p && p.spec && (p.spec.boat || p.wet)) && !window.__oldUnderBridge; };
    this.camera3.groundAt = (x, z) => {
      const map = this.world && this.world.__map;
      if (map && map.bedAt && afloat()) return Math.max(map.bedAt(x, z), map.waterAt(x, z) ?? -Infinity);
      return this.sim.heightAt ? this.sim.heightAt(x, z, this.player && this.player.position.y) : this.groundAt(x, z);
    };
    this.camera3.holdIn = (p) => {
      const map = this.world && this.world.__map;
      return !!(map && map.mineHold && this.player && map.mineHold(p, this.player.position));
    };
    this.camera3.roofAt = (x, z) => {
      const map = this.world && this.world.__map;
      if (!map || !map.deckAt || !afloat()) return null;
      let low = Infinity;
      for (const r of ROOF_RINGS) {
        for (let k = 0; k < (r ? 8 : 1); k++) {
          const a = (k / 8) * Math.PI * 2, y = map.deckAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
          // The quay and the landing stage are decks too, but stand in the water: nothing goes under them.
          if (y > -Infinity && map.bedAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < y - 1) low = Math.min(low, y - map.deckUnder - ROOF_CLEAR + r / ROOF_EASE);
        }
      }
      return low < Infinity ? low : null;
    };
    this.camera3.snapTo(this.player);
    this.pauseMenu = new PauseMenu(this);

    // Audio cannot start until the user has interacted with the page, so the
    // context is only built and resumed on the first key press or click.
    // A finger going down does not count as that interaction in the spec --
    // only lifting it does -- so phones need pointerup and touchend too.
    this.audio = new GameAudio();
    this.audio.loadRadio(this.mapDef && this.mapDef.id);
    this.audio.setVolume(savedVolume());
    this.audio.rainLevel = this.weather.rain ? 1 : 0;
    const wake = () => this.audio.resume();
    window.addEventListener('keydown', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('pointerup', wake);
    window.addEventListener('touchend', wake);

    this._initDebug();
    window.addEventListener('resize', () => this._resize());

    // Photographs of the cars for the menu's cards, taken once and kept, while
    // the boot screen is still up and nothing is happening. See game/cards.js.
    takeCarCards(this);
    // Not the map's photograph for its card (game/mapshots.js): taking it drew the whole map at once, every building and road out past
    // the fog uploaded to the graphics card in one go, and on a machine short of graphics memory that can take the screen away. The
    // menu has the ones that come with the game (resources/maps); from the console, (await import('/src/game/mapshots.js')).takeMapShot(__game).
    if (this.daily) this.daily.begin();

    boot.set(1, 'ready');
    await frame();
    boot.hide();
    // Page opened to playable, and when the build began, for the rigs (tests/loadprofile.js).
    this.loadTimes.ready = Math.round(performance.now());
    this.loadTimes.buildStart = Math.round(tBuild);

    this.say('routine', [
      'Control, all units, routine patrol.',
      'Control, all quiet. Routine patrol.',
      'Control, nothing outstanding.',
    ]);
    this.last = performance.now();
    requestAnimationFrame(this._loop);
  }

  _initRenderer() {
    const canvas = document.getElementById('view');
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, powerPreference: 'high-performance', stencil: false,
      // Keeps the frame readable after compositing, so the canvas can be
      // captured with toDataURL: without it the multisampled buffer is
      // resolved and discarded, and the picture comes back empty.
      //
      // Nothing in the game captures the canvas -- the car cards photograph
      // themselves with their own renderer -- and it was on for everybody so
      // that two developer rigs (tests/pose.js, tests/roadshots.js) could take
      // pictures. It is not free: the driver has to keep the framebuffer
      // between frames instead of discarding it, which on the tile-based GPU
      // in a phone means writing the whole frame back to memory every time.
      // So the rigs ask for it with ?shots=1 and a player never pays for it.
      preserveDrawingBuffer: new URLSearchParams(location.search).get('shots') === '1',
    });
    // Multisampling rather than supersampling: the whole world is flat-shaded
    // faceted geometry, so nearly all the aliasing is on polygon edges, which
    // is exactly what MSAA fixes -- and it costs far less than rendering at a
    // higher pixel ratio would. The device ratio stays capped at 1 for the
    // same reason.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    // The browser taking the graphics away (out of memory on the card, a driver reset): "I load on, and it's just a white screen.
    // But ... I can still see cars moving, and I can still move around." Nothing was listening, so the game ran on and drew nothing.
    // Said, and the page loaded again -- once a minute at most, so a machine that loses it every time is not stuck reloading.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      let last = 0;
      try { last = +(sessionStorage.getItem('pc.glLost') || 0); } catch (err) { /* blocked */ }
      const again = Date.now() - last > 60000;
      try { sessionStorage.setItem('pc.glLost', String(Date.now())); } catch (err) { /* blocked */ }
      if (this.hud) this.hud.toast(again ? 'GRAPHICS RESET -- RELOADING' : 'GRAPHICS LOST -- PLEASE RELOAD');
      if (again) setTimeout(() => location.reload(), 1200);
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    const sky = new THREE.Color(0x8ea6bf);
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, 200, 880);

    this.camera = new THREE.PerspectiveCamera(
      62, window.innerWidth / window.innerHeight, 0.4, 1400,
    );

    this.scene.add(new THREE.HemisphereLight(0xcfe0f2, 0x4a5240, 1.25));

    const sun = new THREE.DirectionalLight(0xfff4e2, 1.75);
    sun.position.set(120, 190, 90);
    sun.castShadow = true;
    // 2048 over 200 m, from 1024 over 170: a texel 10 cm across, not 17, and shadows 15 m further out.
    // Measured paused with the camera held: medians 6.5 ms (old) against 6.2-6.6 for the bigger maps --
    // within the noise -- though one unpaused reading put 2048 over 220 m 2 ms dearer. See README.
    sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    const c = sun.shadow.camera;
    c.left = -SHADOW_HALF; c.right = SHADOW_HALF; c.top = SHADOW_HALF; c.bottom = -SHADOW_HALF;
    c.near = 20; c.far = 460;
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
  }

  /** Where you start: where the map says (Saltmouth's harbour, world/seaside.js), else the middle-south of it as always. */
  _startNode() {
    const sa = (this.world && this.world.__map && this.world.__map.startAt) || { x: 0, z: -240 };
    return this.graph.nearestNode(sa.x, sa.z);
  }

  _initEffects() {
    this.skids = new SkidMarks(this.scene, 2600);
    this.lights = new LightBars(this.scene, LOCK_LIMIT_PC + 8);
    this.hazards = new HazardLights(this.scene);
    this._wheelPool(MAX_VEHICLES);
  }

  /**
   * The one instanced mesh every car's wheels are drawn from, room for `cars`.
   *
   * It was a fixed forty cars' worth, and MAX_VEHICLES only caps the police:
   * traffic (17), suspects and other players come on top. At four and five
   * stars that is over forty, and a draw asking for more instances than the
   * buffer holds is refused whole by WebGL -- so every wheel in the world went
   * at once, the player's too. "When it goes on to level 1 to 5 and there's
   * loads of police, the wheels of the police car and sometimes my wheels
   * don't exist anymore." Now Game._render grows it before that can happen.
   */
  _wheelPool(cars) {
    this.wheelCap = cars * 4;
    // A mesh a style of wheel (game/wheels.js): the Interceptor's, the ambulance's, the fire engine's, everybody else's.
    if (!this.wheelPool) this.wheelPool = new WheelPool(this.scene, this.wheelCap);
    else this.wheelPool.grow(this.wheelCap);
    // Everybody else's, for the garage.
    this.wheelMesh = this.wheelPool.main;
    // And the wheel as it was (game/vehicles.js buildWheelGeometry, a fifth of the triangles), for the parked cars and the far-off ones,
    // dozens of cars at once and never seen close.
    if (!this.wheelLite) this.wheelLite = { geometry: buildWheelGeometry(0.34, 0.26), material: vertexColorMaterial() };
  }

  _initPlayer() {
    // The day's car, at the start of the day's route. If the route cannot be found (it always has been),
    // an ordinary run instead.
    if (this.dailyDay) {
      const d = new DailyChallenge(this, this.dailyDay);
      if (this.mapDef && this.mapDef.id === d.plan.mapId && d.build()) {
        this.daily = d;
        const car = d.plan.car;
        if (d.type === 'air' || d.type === 'rescue') {
          this._spawnAircraft(d.route.start);
          return;
        }
        if (d.type === 'stop') {
          this.player = this.createVehicle(car, car, d.route.start.position, d.route.start.heading,
            { police: true, spec: drivablePoliceSpec(car) });
          this.player.humanDriven = true;
          this.player.lampPhase = 0.1;
        } else {
          this.player = this.createVehicle(car, car, d.route.start.position, d.route.start.heading, {});
          if (d.svc) this.player.isService = car;
        }
        this.startPlace = d.route.start;
        // The repair station where it is on the map any other day, which is placed from the ordinary start, not the
        // route's: "why is the repair station in a different place on the daily challenge? ... It just is more open for
        // bugs, and then people get confused." (Garage._siteSearch.)
        this.garageFrom = this._placeOnRoad(this._startNode());
        return;
      }
      d.dispose();
      this.dailyDay = null;
    }
    let place = null;
    for (let i = 0; i < 40 && !place; i++) {
      const node = i === 0
        ? this._startNode()
        : this.graph.randomNode(this.rng, 'street');
      place = this._placeOnRoad(node);
    }
    // A human police player drives a pursuit car whatever the wanted level is:
    // they are not an ambient patrol car that happened to be nearby, they are
    // a unit that has been sent. Which of the three they turn up in is the one
    // thing the join screen asks; an interceptor if it was never asked.
    // `?air=1` puts you in the helicopter on your own, with no chase and
    // nobody to report to. It is how the flying gets tested without two
    // machines and a friend, and it is the only way to fly it in single
    // player -- in an ordinary game you are the one being chased.
    if (SOLO_AIR) { this._spawnAircraft(place); return; }
    // A guest in a game with nobody to chase: somewhere else in the town than the host, who starts where you would on your own.
    // "Make sure there's no issues with spawning." (The crews start at their station or hospital: ServiceMode, a place each.)
    if (this.netOpen && !session.isHost && !this.serviceMode) {
      for (let i = 0; i < 20; i++) {
        const other = this._placeOnRoad(this.graph.randomNode(Math.random, 'street'));
        if (other && dist2(other.position.x, other.position.z, place.position.x, place.position.z) > 120) { place = other; break; }
      }
    }

    // The fire engine or the ambulance: made here, moved to the station or the hospital once those exist (ServiceMode).
    if (this.serviceMode) {
      const kind = this.serviceMode;
      this.player = this.createVehicle(kind, kind, place.position, place.heading, {});
      this.player.isService = kind;
      this.startPlace = place;
      return;
    }

    // Being the police on your own takes the same seat as being the police in
    // somebody else's game -- the difference is only who is in the car being
    // chased, and that is settled in _initRunner.
    if (this.soloPolice || this.netChaser) {
      // Driveable by a person rather than by the speed planner, and heavy
      // enough to shove with: see drivablePoliceSpec. Only this car, and only
      // on this machine.
      // A marked car, always: a police player is a unit that has been sent,
      // and the unmarked pursuit car stays the AI's to drive.
      // Air support is one of the things on the join screen, and it is not a
      // car: no collider, no wheels, no spec. See flyheli.js.
      if (chosenPoliceCar() === 'helicopter') {
        this._spawnAircraft(place);
        return;
      }
      const kind = SPECS[chosenPoliceCar()] ? chosenPoliceCar() : 'interceptor';
      this.player = this.createVehicle(kind, kind, place.position, place.heading,
        { police: true, spec: drivablePoliceSpec(kind) });
      this.player.humanDriven = true;
      this.player.lampPhase = this.rng();
      this.startPlace = place;
      return;
    }
    // Whichever car was picked on the menu. Remembered in localStorage, so a
    // refresh or a trip back through M keeps it.
    const car = SPECS[chosenCar()] ? chosenCar() : 'runner';
    this.player = this.createVehicle(car, car, place.position, place.heading, {});
    this.startPlace = place;
  }

  /**
   * Put the player in a helicopter instead of a car.
   *
   * It starts on the ground at the garage, rotors turning, because the one
   * place on the map with fuel is the obvious place to begin and because
   * lifting off is a nicer first second than being dropped in at altitude.
   */
  _spawnAircraft(place) {
    // On the pad on the workshop roof, which is where it refuels and the one
    // place on the map that is meant for it. Starting it on the street put it
    // down among the traffic -- and, on a map where the garage is near the
    // start, on top of somebody.
    const pad = this.garage && this.garage.helipad;
    const at = pad
      ? { x: pad.x, y: pad.y + AIR_SKID, z: pad.z }
      : {
        x: place.position.x,
        z: place.position.z,
        y: (this.sim.heightAt ? this.sim.heightAt(place.position.x, place.position.z) || 0 : 0) + AIR_SKID,
      };
    const heli = new FlyingHelicopter(this, { heading: place.heading });
    heli.teleport(at, place.heading);
    this.player = heli;
    this.aircraft = heli;
    this._wireAirPointer();
    this.startPlace = place;

    // Its body is the same model the AI flies, and the same fallback when
    // there is no model to load.
    loadHelicopterModel().then((m) => {
      heli.view = buildImportedHelicopter(m) || buildHelicopterMesh();
      this.scene.add(heli.view);
    });
  }

  /**
   * What the pilot can see, and telling everybody about it.
   *
   * The whole role, and it is automatic now. A helicopter within 450 m of the
   * car, pointed roughly at it and with the roof out of the way, simply has
   * it -- and while it does, the force knows exactly where the car is. No key
   * to press: "just have it that if I'm relatively close for a helicopter, it
   * just sees them constantly."
   *
   * Which also fixes three things that looked like separate bugs. A police
   * player's screen takes its pursuit status, its suspect marker and its
   * minimap blip from whether the *force* can see the car -- and a pilot
   * staring straight down at it did not count, because nothing the pilot saw
   * was ever fed back in. So the stars never lit, the marker never appeared,
   * and the map looked broken.
   */
  _airSpotting(dt) {
    const air = this.aircraft;
    if (!air) { this.spotting = null; return; }

    // Shut down, the only thing worth saying is how to start it. There was
    // nothing on screen about this at all -- "how do I start the engines,
    // it's not very clear" -- and a helicopter that ignores every control
    // until a key is held for two seconds is indistinguishable from a broken
    // one if nothing says so.
    const prompt = air.startPrompt;
    if (prompt) {
      this.spotting = { state: air.starting > 0 ? 'wait' : 'none', text: prompt };
      return;
    }

    const target = this.netSuspect || this._soloQuarry() || this._airSuspect();
    if (!target) { this.spotting = { state: 'none', text: 'NO TARGET' }; return; }

    const range = Math.round(air.position.distanceTo(target.position));
    const seen = air.canSee(target);
    this.airSees = seen;
    if (!seen) {
      this.spotting = {
        state: 'no', range,
        text: range > AIR_MARK_RANGE ? `TOO FAR — ${range} m` : `NO VISUAL — ${range} m`,
      };
      return;
    }
    this.spotting = { state: 'ready', text: `EYES ON — ${range} m`, range };
    // The open world's suspect: the pilot's eyes count as a unit's, so it
    // stays found, and its own units are told where it is.
    if (this._airTarget && this._airTarget.v === target) this._airTarget.airSeenAt = this.clock;

    // Tell whoever owns the chase, a few times a second. On the escapee's own
    // machine that is here; a police player sends it and it comes back in the
    // ordinary world update.
    //
    // Only for a real quarry: on `?air=1` the thing being pointed at is
    // whichever patrol car happens to be nearest, and reporting that would
    // start a chase against a police car and put its position on the map as
    // the suspect.
    if (!this.netSuspect) return;
    if (!air.dueToReport(dt)) return;
    if (session.active && !session.isHost) {
      session.sendEvent('mark', {
        x: Math.round(target.position.x * 10) / 10,
        z: Math.round(target.position.z * 10) / 10,
        vx: Math.round(target.linvel.x * 10) / 10,
        vz: Math.round(target.linvel.z * 10) / 10,
      });
    } else {
      this.applyMark(target.position, target.linvel);
    }
  }

  /**
   * Put a called-in fix into what the force knows. Shared by the pilot's own
   * machine and by a mark arriving over the wire.
   */
  applyMark(position, velocity) {
    // Seeing somebody is not a reason to chase them.
    //
    // This used to start a pursuit outright if none was running, which made
    // air support the one unit in the game that could put a car on the wanted
    // list for driving along a road lawfully: "the trigger of initial pursuit
    // with the helicopter doesn't require the escapee to have broken any
    // laws." Everything else in here needs an offence *and* a witness --
    // speeding down an empty lane is free -- and the aircraft is now held to
    // the same rule. It is a witness like any other (see _checkRedLight), so
    // it can start a chase over something that actually happened, and it
    // feeds a chase that is already running. It cannot open one by looking.
    const k = this.dispatcher.knowledge;
    k.position.copy(position);
    if (velocity) k.velocity.copy(velocity);
    k.timeSinceSeen = 0;
    k.confidence = 1;
    this.dispatcher.markedAt = this.clock;
  }

  /**
   * Something to practise on with `?air=1`, where there is no chase at all:
   * the nearest ordinary car on the ground. It is not a suspect and marking
   * it achieves nothing, but it is a thing to find, point at and identify,
   * which is the skill the role is made of.
   */
  _soloQuarry() {
    if (!SOLO_AIR) return null;
    let best = null, bestD = Infinity;
    for (const v of this.vehicles) {
      if (v === this.player) continue;
      // Anything on wheels will do. On your own there is no chase and nothing
      // civilian about either, so the patrol cars pottering around their beat
      // are the only thing to point at.
      const d = dist2(v.position.x, v.position.z, this.player.position.x, this.player.position.z);
      if (d < bestD) { bestD = d; best = v; }
    }
    return best;
  }

  /**
   * In the police side's open world, the suspect being chased nearest the
   * aircraft. "I'm a helicopter and like they're in pursuit, but it says no
   * target." Remembered in `_airTarget` so the sighting can be credited.
   */
  _airSuspect() {
    this._airTarget = null;
    if (!this.openWorld) return null;
    const air = this.aircraft;
    let best = null, bd = Infinity;
    for (const s of this.suspects.list) {
      if (s.state !== 'run' || s.v.removed) continue;
      const d = dist2(s.v.position.x, s.v.position.z, air.position.x, air.position.z);
      if (d < bd) { bd = d; best = s; }
    }
    this._airTarget = best;
    return best ? best.v : null;
  }

  /**
   * Click anywhere to take the controls, escape to let go.
   *
   * Only while flying: capturing the pointer in a car would take the mouse
   * away from somebody who has no use for it.
   */
  _wireAirPointer() {
    if (this._airPointerWired) return;
    this._airPointerWired = true;
    this.renderer.domElement.addEventListener('pointerdown', () => {
      if (this.aircraft && !this.paused && !this.outcome) {
        this.input.grabPointer(this.renderer.domElement);
      }
    });
  }

  /** Put the aircraft on the helipad, if there is one. */
  _landOnPad() {
    const pad = this.garage && this.garage.helipad;
    if (!pad || !this.aircraft) return false;
    // On the pad, not hovering a metre over it: the aircraft's origin is the
    // bottom of its skids, so the pad's own height is where it belongs.
    this.aircraft.teleport({ x: pad.x, y: pad.y + AIR_SKID, z: pad.z }, this.aircraft.yaw || 0);
    return true;
  }

  _initDebug() {
    const d = document.createElement('div');
    d.style.cssText = `position:fixed;top:220px;left:14px;font:11px ui-monospace,Consolas,monospace;
      color:#9fb4c8;background:rgba(8,11,16,.75);padding:8px 10px;border-radius:5px;
      white-space:pre;display:none;pointer-events:none;line-height:1.5;z-index:20;`;
    document.body.appendChild(d);
    this.debugEl = d;
  }

  // ================================================================ vehicles

  _geometryFor(specKey, liveryKey, police, unmarked) {
    const key = `${specKey}|${liveryKey}|${police ? 1 : 0}|${unmarked ? 1 : 0}`;
    let g = this.geometryCache.get(key);
    if (!g) {
      g = buildCarGeometry(SPECS[specKey], LIVERIES[liveryKey], { police, unmarked });
      this.geometryCache.set(key, g);
    }
    return g;
  }

  /**
   * The ground under a point, for anything placed by height: zero on the flat
   * maps, the hills on Haldon Vale (world/terrain.js). Everything that puts a
   * car down at "0.95 above the road" adds this.
   */
  groundAt(x, z) {
    return this.sim && this.sim.terrainAt ? this.sim.terrainAt(x, z) : 0;
  }

  /** The height of road `e` at (x, z): its deck, where it is a raised one; else the ground. */
  roadY(x, z, e) {
    return e && e.deck ? this.graph.levelOn(e, x, z) : this.groundAt(x, z);
  }

  /**
   * Is there water on the straight line between two points -- the river, and not where a bridge carries a road over
   * it? The force drove straight at a car on the far bank, 82-93 km/h, and in (tests/riverchase.js).
   */
  waterBetween(a, b) {
    const map = this.world.__map;
    if (!map || !map.inWater || !this.sim.terrainAt) return false;
    const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.min(160, Math.ceil(d / 5));
    for (let k = 0; k <= n; k++) {
      const x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n;
      if (map.inWater(x, z, this.sim.terrainAt(x, z))) return true;
    }
    return false;
  }

  /** The height a car put at `pos` stands on: where `pos` is up on a deck, the deck (it knows its height). */
  _standAt(pos) {
    const g = this.groundAt(pos.x, pos.z);
    return this.sim && this.sim.decks && pos.y !== undefined ? Math.max(g, pos.y - 0.95) : g;
  }

  /**
   * Cars that count against `vehicleLimit`: everything but traffic, which has
   * its own small number (game/traffic.js) and must never be why a roadblock
   * or a pursuit car is refused.
   */
  /** The board's normal limit, and a lockdown's (see LOCK_LIMIT_PC). */
  get maxVehicles() { return MAX_VEHICLES; }
  get lockLimit() { return window.__lockLimit || (PHONE ? LOCK_LIMIT_PHONE : LOCK_LIMIT_PC); }
  /** How many police a lockdown sends: as many as this machine was given, inside the board's limit as it stands. */
  get lockUnits() {
    const n = window.__lockUnits || (PHONE ? LOCK_UNITS_PHONE : LOCK_UNITS_PC);
    return Math.max(8, Math.min(n, this.vehicleLimit - 6));
  }

  carCount() {
    // Nor the ambulance and the fire engines parked at their stations (game/emergency.js): four of the board's places, and on a
    // slow machine whose limit had come down to 14 that left a five-star chase about six cars. "To level 5 ... there were 6 police
    // cars on him for the entire duration."
    const service = this.emergency ? this.emergency.count() : 0;
    const n = this.vehicles.length - (this.traffic ? this.traffic.cars.length : 0) - service;
    // Nor the boats at their moorings (game/boats.js), nor the police cars you have wrecked: "wanted level 5, I was driving around on a
    // new map ... only like 5 police cars with me, and I managed to wreck every single one of them ... there were no more police cars
    // spawning." Going round and round the garage, the wrecks never got the 200 m from you that clears one away, every one of them kept
    // its place on the board, and Saltmouth's six boats had six more of them. (As many as WRECKS_FREE wrecks; Dispatcher clears away
    // the rest. `window.__oldBoard`: as before. tests/levelfive.js.)
    if (window.__oldBoard) return n;
    // Nor what is parked with nobody in it: the police station's cars, a car you got out of, one whose driver was arrested or gave up.
    // On a machine cut to 14 places, where the police may have ten, they had five, and five stars was 4.6 cars, 2 at the least.
    let boats = 0, wrecks = 0;
    const left = this.steal && this.steal.left;
    for (const v of this.vehicles) {
      if (v.removed || v === this.player) continue;
      if (v.isBoat || v.stationCar || v.parkedForGood || (left && left.includes(v))) boats++;
      else if (v.isPolice && v.disabled && !v.isTraffic) wrecks++;
    }
    return n - boats - Math.min(wrecks, WRECKS_FREE);
  }

  /** Is there room for a car of `spec` at this position and heading? See createVehicle. */
  _footprintFree(spec, pos, heading) {
    const hx = spec.dims.w * 0.5 + SPAWN_MARGIN, hz = spec.dims.l * 0.5 + SPAWN_MARGIN;
    const ax = Math.sin(heading), az = Math.cos(heading);
    for (const v of this.vehicles) {
      if (v.removed) continue;
      const d = v.spec.dims;
      const dx = v.position.x - pos.x, dz = v.position.z - pos.z;
      const reach = Math.hypot(hx, hz) + Math.hypot(d.w * 0.5, d.l * 0.5);
      if (dx * dx + dz * dz > reach * reach) continue;
      // Separating axes: the two cars' own along and across, in the ground plane.
      const fl = Math.hypot(v.forward.x, v.forward.z) || 1;
      const bx = v.forward.x / fl, bz = v.forward.z / fl;
      const axes = [[ax, az], [-az, ax], [bx, bz], [-bz, bx]];
      let apart = false;
      for (const [ux, uz] of axes) {
        const ra = hz * Math.abs(ux * ax + uz * az) + hx * Math.abs(ux * -az + uz * ax);
        const rb = d.l * 0.5 * Math.abs(ux * bx + uz * bz) + d.w * 0.5 * Math.abs(ux * -bz + uz * bx);
        if (Math.abs(dx * ux + dz * uz) > ra + rb) { apart = true; break; }
      }
      if (!apart) return false;
    }
    return true;
  }

  createVehicle(specKey, liveryKey, position, heading, opts = {}) {
    if (!this._paints) this._paints = new Map();
    // `opts.spec` is a car of this kind with something changed -- the police
    // car a person drives. It has to be given here rather than assigned to
    // the vehicle afterwards, because mass and inertia are built into the
    // rigid body once and never read again: setting them later looks like it
    // works and does nothing at all. The kind still decides the bodywork and
    // the imported model.
    const spec = opts.spec || SPECS[specKey];
    // Never a police car on top of another car. "Sometimes they spawn on top
    // of cop cars or each other, when you're playing multiplayer or just in
    // single player." Every way a unit is made checked the gap between car
    // centres against a number of its own -- 4.2, 4.5, 7, 8 or 9 m, and the
    // rolling block's first site nothing at all -- and a car is five metres
    // long. This tests the new car's actual outline, plus SPAWN_MARGIN, against
    // the outline of every car there is: the player, other players' cars, the
    // force. Only for the game's own spawns (`opts.spawn`) -- never the
    // player's car or another player's -- and a refused spot returns null,
    // which every one of those callers handles.
    if (opts.spawn && !this._footprintFree(spec, position, heading)) return null;
    // A car somebody else owns is an ordinary dynamic body, not a kinematic
    // one: it has to be able to take a share of a collision rather than
    // handing all of it to whoever touched it. See _netDriveRemote.
    const v = new Vehicle(this.sim, spec, {
      position, heading, id: this.vehicles.length + 1,
    });
    v.remote = !!opts.remote;
    if (v.remote) {
      // Nothing simulates its suspension, so sit the wheels where a laden car
      // carries them instead of leaving them hanging at full droop.
      for (const w of v.wheels) w.compression = spec.suspension.rest * 0.6;
    }
    v.specKey = specKey;
    v.isPolice = !!opts.police;
    v.unmarked = !!opts.unmarked;

    // An imported body for this kind, if one was found at boot; otherwise the
    // generated one. Clone shares geometry and materials with the original, so
    // eighteen of them cost one upload of the mesh.
    const model = this.carModels && this.carModels[specKey];
    let mesh;
    // A body made for it (game/boats.js).
    if (opts.mesh) {
      mesh = opts.mesh;
    } else if (model) {
      mesh = model.scene.clone(true);
      mesh.userData.lamps = model.lamps;
      // A colour of its own, on a model that has a "paint" material (the
      // traffic models do). One material per model and colour, shared by
      // every car that ends up that colour.
      if (opts.paint !== undefined) {
        mesh.traverse((o) => {
          if (!o.isMesh || !o.material || o.material.name !== 'paint') return;
          const key = `${o.material.uuid}|${opts.paint}`;
          let m = this._paints.get(key);
          if (!m) {
            m = o.material.clone();
            m.color.setHex(opts.paint);
            this._paints.set(key, m);
          }
          o.material = m;
        });
      }
    } else {
      const geo = this._geometryFor(specKey, liveryKey, opts.police, opts.unmarked);
      mesh = new THREE.Mesh(geo, carMaterials(geo, shinyVertexMaterial()));
      mesh.castShadow = true;
    }
    mesh.frustumCulled = false;
    // Its shadow from fewer triangles (game/farcars.js).
    if (model && this.farCars && this.farCars.casts(specKey)) mesh.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    this.scene.add(mesh);
    v.view = mesh;

    for (const w of v.wheels) {
      w.lastSkid = new THREE.Vector3();
      w.skidding = false;
    }

    this.vehicles.push(v);
    return v;
  }

  /**
   * The police player's car into one of the police station's plain bays (game/landmarks.js marks nine; the first two have the parked
   * patrol cars, game/stationcars.js), nose out to the road, and that is where a restart puts it too (startPlace). Which bay by this
   * machine's id, so two police players are not given the same one. `window.__oldPoliceStart` for the road start.
   */
  _policeBay() {
    const p = this.player, st = this.landmarks && this.landmarks.police;
    if (!p || !p.isPolice || !p.humanDriven || p.isAircraft || !st || !st.site || this.daily || window.__oldPoliceStart) return;
    const bays = [-5.5, -2.5, 0.5, 3.5, 6.5];
    let h = 0;
    for (const ch of String((session.active && session.id) || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    // The next bay along if another player is sat in that one.
    let k = h % bays.length;
    for (let i = 0; i < bays.length; i++) {
      const q = st.toWorld(bays[(h + i) % bays.length], -st.D * 0.5 + 3.6);
      if (!this.humanPositions().some((o) => dist2(o.x, o.z, q.x, q.z) < 3)) { k = (h + i) % bays.length; break; }
    }
    const s = st.site, w = st.toWorld(bays[k], -st.D * 0.5 + 3.6);
    const y = (this.groundAt ? this.groundAt(w.x, w.z) : 0) + 0.95;
    const heading = Math.atan2(-s.nx, -s.nz);
    this.startPlace = { position: { x: w.x, y, z: w.z }, heading };
    p.teleport(this.startPlace.position, heading);
    p.setVelocity({ x: 0, y: 0, z: 0 });
    if (this.camera3 && this.camera3.snapTo) this.camera3.snapTo(p);
  }

  /**
   * A respray: `idx` into SPRAY_COLOURS, 0 for the car's own colour. "Spray paint your car ... purple, red,
   * green, blue, pink ... a bunch of different colours." The Runner has a material of its own for the
   * bodywork ("paint"); the Stiletto and the Badger are coloured from a strip of swatches, the first square
   * of which is the bodywork, so that square is painted over in a copy. One material per model and colour.
   */
  paintCar(v, idx) {
    // The three getaway cars only: a police car's or the helicopter's own strip is not bodywork-first.
    // And a traffic car you took (game/steal.js), whose bodywork is its "paint" material.
    if (!v || !v.view || !(['runner', 'supercar', 'offroad'].includes(v.specKey) || (v.spec && v.spec.stolen))) return;
    v.paint = idx || 0;
    const hex = v.paint ? SPRAY_COLOURS[v.paint].hex : null;
    if (!this._paints) this._paints = new Map();
    v.view.traverse((o) => {
      if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
      const base = o.userData.factoryMaterial || (o.userData.factoryMaterial = o.material);
      if (hex === null) { o.material = base; return; }
      const key = `${base.uuid}|spray${v.paint}`;
      let m = this._paints.get(key);
      if (!m) {
        if (base.name === 'paint') {
          m = base.clone();
          m.color.setHex(hex);
        } else if (base.map && base.map.image && /atlas|body/.test(base.name)) {
          const im = base.map.image;
          const c = document.createElement('canvas');
          c.width = im.width; c.height = im.height;
          const x = c.getContext('2d');
          x.drawImage(im, 0, 0);
          x.fillStyle = `#${hex.toString(16).padStart(6, '0')}`;
          x.fillRect(0, 0, im.height, im.height);
          m = base.clone();
          m.map = base.map.clone();
          m.map.image = c;
          m.map.needsUpdate = true;
        } else {
          m = base;
        }
        this._paints.set(key, m);
      }
      o.material = m;
    });
  }

  /**
   * Can you change your looks now? Where you can respray, and only there: "you should only be able to either spray paint your car
   * ... or change parts at the garage. For some reason ... you can change the cosmetics wherever you are." (It was anywhere,
   * stopped with no stars.)
   */
  get canRestyle() { return this.canRespray; }

  /**
   * Can you respray now? Only stopped in a garage's bay -- but at any stars: "I shouldn't be able to respray paint my car anywhere.
   * It should be, I have to be in the garage, but I can be in any like stage of a pursuit." The looks too (canRestyle).
   */
  get canRespray() {
    const p = this.player;
    // Not a fire engine or an ambulance: "it says you can respray paint your car when you're a fire engine".
    if (!p || p.isPolice || p.isService || p.isAircraft || p.isBoat || this.daily || this.outcome || this.runner) return false;
    return p.speed < 0.6 && !!(this.garage && this.garage.inBay(p));
  }

  /**
   * The cars you can change into where you are, or null. "At the repair station ... if the police don't know your identity, if you're
   * not in a pursuit, you can change your vehicle to any of the free vehicles. The fast car, the normal sort of car, and the Land
   * Rover. And then same with the police station. If you're a police officer, this is in any mode. Obviously not daily challenge."
   * The fugitive: stopped in a garage's bay with no stars. The officer: stopped in the police station's forecourt. `window.__noCarChange`.
   */
  get carChoices() {
    const p = this.player;
    if (window.__noCarChange || !p || p.isService || p.isAircraft || p.humanDrivenAir || (p.spec && (p.spec.boat || p.spec.stolen)) || this.daily || this.outcome) return null;
    if (p.speed >= 0.6) return null;
    if (p.isPolice) {
      const st = this.landmarks && this.landmarks.police, s = st && st.site;
      if (!p.humanDriven || !s || Math.hypot(p.position.x - s.cx, p.position.z - s.cz) > 26) return null;
      return POLICE_CARS;
    }
    if (this.runner || !(this.garage && this.garage.inBay(p)) || this.heat.value > 0) return null;
    return CARS;
  }

  /** Into another car, where you stand: the same looks, the police no longer know the car. */
  swapCar(id) {
    const ch = this.carChoices, p = this.player;
    if (!ch || !ch.some((c) => c.id === id) || !SPECS[id] || p.specKey === id) return;
    const police = !!p.isPolice, heading = Math.atan2(p.forward.x, p.forward.z);
    const at = { x: p.position.x, y: p.position.y + 0.3, z: p.position.z };
    const v = police ? this.createVehicle(id, id, at, heading, { police: true, spec: drivablePoliceSpec(id) }) : this.createVehicle(id, id, at, heading, {});
    if (police) v.humanDriven = true;
    v.lampPhase = p.lampPhase ?? this.rng();
    if (this.steal && this.steal.own === p) this.steal.own = v;
    // As worn as the one you left: "if I have 100% damage ... and then I just go and instant change car ... then you just have 100%
    // health." The bay mends it, not the change. (`window.__oldSwapMend`.)
    if (!window.__oldSwapMend) v.wearFrom(p);
    this.player = v;
    this.removeVehicle(p);
    if (!police) {
      if (p.paint) this.paintCar(v, p.paint);
      if (canDress(v)) dressCar(v);
    }
    if (this.known && this.known.resprayed) this.known.resprayed();
    this.camera3.snapTo(v);
    this.hud.toast(`CHANGED TO ${(ch.find((c) => c.id === id) || {}).name || id}`.toUpperCase());
    if (this.audio && this.audio.spray) this.audio.spray();
  }

  /** Respray your car: a new colour, and the police no longer know it (game/known.js). */
  respray(idx) {
    if (!this.canRespray) return;
    if ((this.player.paint || 0) === idx) return;
    this._restyled(() => this.paintCar(this.player, idx), `RESPRAYED ${SPRAY_COLOURS[idx].name}`);
    if (this.audio && this.audio.spray) this.audio.spray();
  }

  /** Fit `id` in `slot`, or take it off (null): one you own, on your own car. Underglow they would not notice (cosmetics.js visibleKey). */
  restyle(slot, id) {
    if (!this.canRestyle || !canDress(this.player)) return;
    const item = id ? ITEMS.find((t) => t.id === id) : ITEMS.find((t) => t.id === fitted(slot));
    this._restyled(() => { fitLooks(slot, id); dressCar(this.player); this._dressedV = looksVersion(); },
      `${id ? 'FITTED' : 'TOOK OFF'} ${item ? item.name : ''}`.trim());
  }

  /**
   * A change to how your car looks: if what the police would see is different, they no longer know it -- unless the car come to look
   * at you watched: "you can drive into the garage and respray right in front of it, and it instantly forgets you. Make a respray it
   * watches not count?" -- yes. Then the new look goes on file beside the old, at its level, and the look goes on.
   */
  _restyled(change, label) {
    const k = this.known, st = k.stop, before = k.file, was = colourOf(this.player);
    const watched = !!(st && st.unit && st.unit.vehicle && before && this.dispatcher._visibleTo(st.unit, this.player));
    // In a chase, done in front of them (as a swap, game/steal.js): they know the new look, and you are not disguised.
    const d = this.dispatcher, heli = this.helicopter;
    const chaseWatched = this.heat.value > 0 && !!(d.knowledge.seen || d.lookBy || (heli && heli.canSee && heli.canSee(this.player)));
    change();
    if (colourOf(this.player) === was) { this.hud.toast(label); return; }
    if (chaseWatched) {
      k.resprayed();
      k.seenAs();
      this.hud.toast(`${label} · they watched you do it`, 'warn');
      return;
    }
    if (watched) {
      k.file = { kind: before.kind, colour: colourOf(this.player), tier: before.tier, reason: before.reason };
      this.hud.toast(`${label} · they watched you do it`, 'warn');
      return;
    }
    k.resprayed();
    this.hud.toast(label);
  }

  removeVehicle(v) {
    const i = this.vehicles.indexOf(v);
    if (i >= 0) this.vehicles.splice(i, 1);
    this.scene.remove(v.view);
    v.destroy();
  }

  /**
   * A spawn pose on the road leaving a junction.
   *
   * Walks the edge's actual polyline rather than the straight line between its
   * endpoints -- on a curved country road the chord leaves the tarmac -- then
   * verifies the result is on a road surface and clear of other cars. Returns
   * null if no edge at this node works, so the caller can try elsewhere.
   */
  /**
   * Put a getaway car on the road ahead of the player and set the computer
   * driving it.
   *
   * Ahead, and that is the whole of the requirement: "the criminal car should
   * start in front of me... it spawns in a bad place." It used to take any
   * road node in a distance band, which on a city map is as likely to be
   * behind you, round a corner, or across a dual carriageway as in front --
   * so the pursuit began with half a minute of driving about looking for it.
   *
   * Three tests, all of them cheap: within a sensible distance, inside a cone
   * off the nose, and pointing away rather than at you. The last one matters
   * as much as the first: a car facing you has to turn round before it can
   * run, which looks like a bug and hands you the first ten seconds.
   */
  _initRunner() {
    const me = this.player;
    const fx = me.forward.x, fz = me.forward.z;
    let place = null, bestAhead = -Infinity;
    for (const node of this.graph.nodes) {
      const dx = node.x - me.position.x, dz = node.z - me.position.z;
      const d = Math.hypot(dx, dz);
      if (d < RUNNER_AHEAD_MIN || d > RUNNER_AHEAD_MAX) continue;
      // Inside the cone: how far round from straight ahead the node is.
      const along = (dx * fx + dz * fz) / (d || 1);
      if (along < RUNNER_CONE) continue;
      const p = this._placeOnRoad(node);
      if (!p) continue;
      // Facing away from the player, so its first move is to drive off.
      const hx = Math.sin(p.heading), hz = Math.cos(p.heading);
      if (hx * fx + hz * fz < 0.1) continue;
      // Of the ones that qualify, the one most directly up the road.
      if (along > bestAhead) { bestAhead = along; place = p; }
    }
    // Nothing ahead that works -- a dead end, or facing the edge of the map.
    // Anywhere at all beats no chase, so the cone comes off and then the
    // distance band does.
    for (let i = 0; i < 60 && !place; i++) {
      const node = this.graph.randomNode(this.rng, 'street');
      if (!node) continue;
      const d = dist2(node.x, node.z, me.position.x, me.position.z);
      if (d < RUNNER_AHEAD_MIN || d > RUNNER_AHEAD_MAX) continue;
      place = this._placeOnRoad(node);
    }
    for (let i = 0; i < 40 && !place; i++) {
      place = this._placeOnRoad(this.graph.randomNode(this.rng, 'street'));
    }
    if (!place) return;

    const kind = pickRunnerCar(this.rng);
    // Quicker and grippier than anything the force has, and only this car:
    // see getawaySpec.
    const v = this.createVehicle(kind, kind, place.position, place.heading,
      { spec: getawaySpec(kind), spawn: true });
    if (!v) return;
    this.runner = new Runner(this, v);
    // No heat at all, and nothing told about it. The car pulls away like
    // anything else on the road and drives normally for somewhere between ten
    // seconds and a minute (Runner.BREAK_MIN); when it goes, a unit that can
    // see it doing ninety calls it in through _checkProvocation, exactly as
    // it would for a player. Forcing a wanted level here was starting the
    // chase before anybody had done anything, and it read as a bug: "it
    // started at wanted level two for some reason."
  }

  /**
   * The car the force is chasing.
   *
   * Everything downstream of this -- the dispatcher, the roadblocks, the
   * helicopter, the heat -- used to be handed `this.player` directly, because
   * for the whole life of the game the player *was* the quarry. One getter is
   * the whole of what it took to let that stop being true.
   */
  get quarry() {
    return this.runner && !this.runner.vehicle.removed ? this.runner.vehicle : this.player;
  }

  /**
   * The player's own eyes, added to the force's.
   *
   * Nearly all of this is already done: pass the getaway car to
   * Dispatcher.update as the target and its own perception pass runs on it --
   * range by wanted level, line of sight through buildings, the helicopter
   * looking down. That is the real model and it should be the one in use, not
   * a second one written beside it.
   *
   * What it cannot do is see out of the player's windscreen, because a police
   * player is not in `dispatcher.units` -- it is the one car in the chase the
   * roster does not know about. On the multiplayer side of this the escapee's
   * machine answers that over the wire (`session.seen`); here it is a range
   * and a raycast, the same two tests the dispatcher applies to everyone else.
   * Without it you could sit behind the car with it filling the windscreen and
   * the force would call it lost.
   */
  _runnerSight(dt) {
    const r = this.runner;
    if (!r) return;
    const car = r.vehicle;
    const k = this.dispatcher.knowledge;
    const me = this.player;

    if (!k.seen && me && !me.isAircraft && !me.disabled) {
      const range = this.dispatcher.sightRange || 150;
      if (dist2(me.position.x, me.position.z, car.position.x, car.position.z) <= range) {
        _eyeV.set(me.position.x, me.position.y + 1.1, me.position.z);
        _atV.set(car.position.x, car.position.y + 0.8, car.position.z);
        if (hasLineOfSight(this.world, _eyeV, _atV, 1.5)) {
          k.seen = true;
          k.spotter = k.spotter || null;
          k.position.copy(car.position);
          k.velocity.copy(car.linvel);
          k.timeSinceSeen = 0;
          k.confidence = 1;
          this.dispatcher.inContact = true;
        }
      }
    }

    r.hunted = k.seen;

    // The marker, on the same terms the police side of a multiplayer game
    // gets it: where they are while anyone can see them, where they were last
    // seen while the search window runs, and nothing at all once it expires
    // or once there is no chase on.
    if (k.seen) {
      if (!this.netLastSeen) this.netLastSeen = new THREE.Vector3();
      this.netLastSeen.copy(car.position);
      this.netLostFor = 0;
    } else {
      this.netLostFor = (this.netLostFor || 0) + dt;
    }
    const chaseOn = this.heat.value > 0;
    this.hud.suspect = !chaseOn ? null
      : (k.seen ? car.position
        : ((this.netLostFor || 0) < SEARCH_SECONDS ? this.netLastSeen : null));
    this.hud.suspectStale = !k.seen;
  }

  /**
   * The open world's marker on the map: the nearest suspect being chased,
   * where the minimap draws a getaway car -- live while a police car can see
   * it, its last place for SEARCH_SECONDS after, then nothing.
   */
  _openWorldMarker() {
    // Not in the fire engine or the ambulance: "when the police get in pursuit of a civilian vehicle when I'm a fire engine ... a red
    // ring appears around me ... There should honestly be no wanted level indicator in any way." (`window.__oldSvcHud`.)
    if (this.serviceMode && !window.__oldSvcHud) {
      this.hud.suspect = null; this.hud.suspectRange = 0; this.hud.moreSuspects = [];
      return;
    }
    const me = this.player;
    let best = null, bd = Infinity;
    for (const s of this.suspects.list) {
      if (s.state !== 'run' || s.v.removed) continue;
      const d = dist2(me.position.x, me.position.z, s.v.position.x, s.v.position.z);
      if (d < bd) { bd = d; best = s; }
    }
    // On the map while seen and while tracking; off it when that runs out and nobody has it
    // back. "When the tracking thing ends ... then it vanishes from the minimap."
    const at = (s) => (s.seen || s.unseenFor < SUSPECT_TRACK ? s.v.position : null);
    this.hud.suspect = best ? at(best) : null;
    this.hud.suspectStale = false;
    // The red ring, round the car while it is seen: how far the police on it
    // can see it.
    this.hud.suspectRange = best && best.seen ? suspectSight(best.heat) : 0;
    // Any other car being chased at the same time is on the map too: "I want
    // just two dots ... on the map." With its own ring while seen: "every single civilian car needs to
    // have a red circle around it."
    this.hud.moreSuspects = [];
    for (const s of this.suspects.list) {
      if (s === best || s.state !== 'run' || s.v.removed) continue;
      const p = at(s);
      if (p) this.hud.moreSuspects.push({ p, stale: false, range: s.seen ? suspectSight(s.heat) : 0 });
    }
    // And any that got away, still counting down to being traffic again (Suspects._free): flashing, as a
    // car the force has lost. "You can see it."
    for (const s of this.suspects.escaped()) this.hud.moreSuspects.push({ p: s.v.position, stale: true });
    // The busted meter, for whichever arrest is nearest done -- yours or a
    // unit's. The player's own heat is pinned at 0 here, so its meter is free.
    const b = this.suspects.bust();
    this.heat.bustTimer = b.timer;
    this.heat.bustPinned = b.pinned;
  }

  /**
   * The train, where the host has it. "It sometimes is out of sync on different machines ... sometimes
   * it looks like my friend is going through the train." Each machine ran the timetable from its own
   * clock (Date.now()), which no two machines agree on, and from frames that each one drops differently.
   * The host sends its train clock with the world; here it is eased toward that, snapped when it is far
   * out. Latency is not allowed for, so this one is a fraction of a second behind.
   */
  _netTrain(dt) {
    const r = this.world.__map && this.world.__map.railway;
    if (!r || session.trainClock === undefined) return;
    const target = session.trainClock + (performance.now() - session.trainAt) / 1000;
    let diff = target - r.clock;
    // The timetable goes round: the short way.
    if (r.period) diff -= Math.round(diff / r.period) * r.period;
    if (Math.abs(diff) > TRAIN_SNAP) r.clock += diff;
    else r.clock += diff * Math.min(1, dt * TRAIN_EASE);
  }

  /**
   * A civilian on the run, on a police player's map in a game with other people in it. "When you're
   * pursuing them ... in multiplayer ... no red circles around them ... and on my screen showing no
   * active pursuit." Only the police side's game alone (_openWorldMarker) drew them. The host has its
   * own Suspects; anybody else has the cars the host sends flagged as fleeing. With the player's own
   * chase on, that one has the marker and the ring, and these are dots beside it.
   */
  _netCivilians() {
    this.netStatus = null;
    this.netWanted = null;
    if (!this.player || !this.player.isPolice) return;
    const me = this.player.position;
    const cars = [];
    if (session.isHost) {
      for (const s of this.suspects.list) if (s.state === 'run' && !s.v.removed) cars.push(s.v);
    } else if (this.netCars) {
      for (const v of this.netCars.values()) if (v.fleeing && !v.disabled && !v.removed) cars.push(v);
    }
    if (!cars.length) {
      // Its marker goes with it, unless the player's own chase has the marker now.
      if (this._netCivShown && !(this.heat.value > 0)) { this.hud.suspect = null; this.hud.suspectRange = 0; this.hud.moreSuspects = []; }
      this._netCivShown = false;
      return;
    }
    this._netCivShown = true;
    const marks = new Map(cars.map((v) => [v, this._civMark(v)])), known = cars.filter((v) => v.suspectKnown !== false);
    cars.sort((a, b) => dist2(me.x, me.z, a.position.x, a.position.z) - dist2(me.x, me.z, b.position.x, b.position.z));
    const chaseOn = this.heat.value > 0;
    this.hud.moreSuspects = [];
    for (let i = 0; i < cars.length; i++) {
      if (i === 0 && !chaseOn) {
        const m = marks.get(cars[0]);
        this.hud.suspect = m ? m.p : null;
        this.hud.suspectStale = !!m && m.stale;
        this.hud.suspectRange = m && !m.stale ? m.range : 0;
      } else {
        const m = marks.get(cars[i]);
        if (m) this.hud.moreSuspects.push(m);
      }
    }
    if (!chaseOn) {
      const n = known.length;
      // And its stars, as on your own: "it had red but had no stars".
      const tier = Math.max(...cars.map((v) => Math.min(5, Math.floor(v.suspectLevel || 1))));
      this.netWanted = { tier, progress: 0 };
      this.netStatus = !n ? { text: 'SEARCHING FOR THE VEHICLE', cls: 'searching' } : { text: n > 1 ? `PURSUIT — ${n} VEHICLES FLEEING` : 'PURSUIT — VEHICLE FLEEING', cls: 'spotted' };
    }
  }

  /**
   * A fleeing civilian on a police player's map: where it is while the force knows, where it was last known while it does not,
   * flashing. "I could see them on the map, even though there were no police cars near ... a live feed."
   */
  _civMark(v) {
    if (v.suspectKnown !== false) {
      (v.civLast = v.civLast || new THREE.Vector3()).copy(v.position);
      return { p: v.position, stale: false, range: suspectSight(v.suspectLevel) };
    }
    return v.civLast ? { p: v.civLast, stale: true, range: 0 } : null;
  }

  /**
   * How far to draw a tipped car up so nothing of it is under the ground,
   * eased in as it tips so it does not jump. See Game._render.
   */
  _tippedLift(v, up) {
    const p = v.view.position, q = v.view.quaternion, s = v.spec, d = s.dims;
    const ground = this.sim.heightAt(p.x, p.z, p.y);
    let low = Infinity;
    const cy = s.colliderY === undefined ? 0.1 : s.colliderY, cz = s.colliderZ || 0;
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? d.w * 0.5 : -d.w * 0.5, cy + (i & 2 ? d.h * 0.5 : -d.h * 0.5), cz + (i & 4 ? d.l * 0.5 : -d.l * 0.5))
        .applyQuaternion(q);
      low = Math.min(low, p.y + _v.y);
    }
    // A wheel's lowest point: its rim square to the axle, its face along it.
    const axleY = _v.set(1, 0, 0).applyQuaternion(q).y;
    for (const w of v.wheels) {
      const r = s.wheelRadius, hw = (s.wheelWidth || 0.26) * 0.5;
      const y = p.y + _v.copy(w.pos).applyQuaternion(q).y;
      low = Math.min(low, y - r * Math.sqrt(Math.max(0, 1 - axleY * axleY)) - hw * Math.abs(axleY));
    }
    return Math.min(TIPPED_MAX, Math.max(0, ground - low)) * clamp01((TIPPED_FROM - up.y) / 0.3);
  }

  /**
   * How far to draw a car up so that no part of it is under the ground it stands on. The bodies' own collider on the hills
   * is HILL_SINK under what is drawn and the suspension stops short of holding a car up off a ten metre drop, and one that
   * came off the motorway was half a metre into the grass for a third of a second: "apart from obviously if they do a
   * massive jump ... the suspension should go down, but it still shouldn't look like the actual car body is in the
   * ground or the wheels" (tests/jumpoff.js).
   */
  _landedLift(v, wheels = v.view.quaternion) {
    const at = this.sim.heightAt, p = v.view.position, q = v.view.quaternion, s = v.spec, d = s.dims;
    const H = at && ((x, z) => at(x, z, p.y));
    if (!H || p.y - H(p.x, p.z) > 1.6) return 0;
    let lift = 0;
    const cy = (s.colliderY === undefined ? 0.1 : s.colliderY) - d.h * 0.5, cz = s.colliderZ || 0;
    for (let i = 0; i < 4; i++) {
      _v.set(i & 1 ? d.w * 0.44 : -d.w * 0.44, cy, cz + (i & 2 ? d.l * 0.44 : -d.l * 0.44)).applyQuaternion(q);
      lift = Math.max(lift, H(p.x + _v.x, p.z + _v.z) - (p.y + _v.y));
      v.wheelCentre(i, _v, _wheelPose3(p, wheels));
      lift = Math.max(lift, H(_v.x, _v.z) - (_v.y - s.wheelRadius));
    }
    // Not under a bridge or over a deck by mistake, and nothing for the millimetres it always is out.
    return lift > 0.015 && lift < LANDED_MAX ? lift : 0;
  }

  /** A place on a road out of `node`; `ok(edge)`, if given, says which roads will do. */
  _placeOnRoad(node, ok = null) {
    const g = this.graph;
    for (const eid of node.edges) {
      const e = g.edges[eid];
      // Not down an alley. A cut is a way through, not a place to put a car.
      if (e.cut || (ok && !ok(e))) continue;
      const pts = e.a === node.id ? e.points : e.points.slice().reverse();

      let remaining = Math.min(14, e.length * 0.45);
      let px = pts[0].x, pz = pts[0].z, dx = 0, dz = 1;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const seg = Math.hypot(b.x - a.x, b.z - a.z);
        if (seg < 1e-4) continue;
        dx = (b.x - a.x) / seg; dz = (b.z - a.z) / seg;
        if (remaining <= seg) { px = a.x + dx * remaining; pz = a.z + dz * remaining; break; }
        remaining -= seg; px = b.x; pz = b.z;
      }

      const lane = Math.min(3.0, e.width * 0.25);
      const x = px + -dz * lane * DRIVE_SIDE;
      const z = pz + dx * lane * DRIVE_SIDE;

      if (!e.elevated && this.sim.surfaceAt(x, z) !== 1) continue;
      let blocked = false;
      for (const v of this.vehicles) {
        if (dist2(v.position.x, v.position.z, x, z) < 7) { blocked = true; break; }
      }
      if (blocked) continue;

      // On a raised road, on its deck, not the ground under it.
      const deckY = e.deck ? g.levelOn(e, x, z) : null;
      return { position: { x, y: 0.95 + (deckY !== null ? deckY : this.groundAt(x, z)), z }, heading: Math.atan2(dx, dz) };
    }
    return null;
  }

  // ---------------------------------------------------------------- police

  /**
   * Could the player see something appear at this spot right now?
   *
   * Used by every path that creates a police car, because nothing used to
   * check: a rolling block went in about 150 m up the road, a roadblock at
   * about 155 m, and on a straight street both are in plain view -- the fog
   * does not even start until 200 m. Measured over two minutes of a chase,
   * seven of twenty police cars appeared on screen.
   *
   * "Seen" means inside the camera's view, not hidden behind a building, and
   * within 700 m (past that the fog has it). The view test is deliberately
   * generous at the edges -- a car sliding into shot as you turn is still a
   * car you watched appear -- by testing a sphere that grows with distance.
   */
  /**
   * Where the other people are.
   *
   * Everything that decides whether a car may appear or be taken away asks
   * whether it would be seen, and "seen" used to mean seen by this machine's
   * camera -- which in a multiplayer game is one person out of however many
   * are playing. A police player four streets away from the escapee watched
   * cars blink in and out in front of them, because as far as the spawner was
   * concerned nobody was there.
   *
   * Their cameras cannot be tested from here; their cars can. So anywhere
   * near another player counts as in view, generously, and in a single player
   * game this list is empty and nothing below it changes at all.
   */
  humanPositions() {
    const out = [];
    if (!this.netCars) return out;
    for (const [id, v] of this.netCars) {
      if (!String(id).startsWith(AI_ID)) out.push(v.position);
    }
    return out;
  }

  /**
   * True if another player's car is close enough to see what happens here --
   * or, with `sight`, can see it from further off, with nothing in between.
   *
   * "I keep on seeing that these guys spawn right in front of me. A lot of
   * the time when I'm in the police ... only spawn them when they're out of
   * everyone's line of sight, so they're in the distance only." Another
   * player's camera cannot be asked, but their car can: a flat 170 m was
   * enough to stop a car appearing beside them, and nothing like enough down
   * a straight lane or across open country. So past `radius`, out to
   * HUMAN_SIGHT, a spot they have a clear line to counts as seen too.
   */
  nearHuman(pos, radius = 170, sight = true) {
    for (const p of this.humanPositions()) {
      const d = dist2(p.x, p.z, pos.x, pos.z);
      if (d < radius) return true;
      if (sight && d < HUMAN_SIGHT && this._sees(p, pos)) return true;
    }
    return false;
  }

  /**
   * Could anybody playing see a car appear here? On this machine's screen,
   * near another player, or in clear sight of any player's car -- this one's
   * included, because what is behind you now is in front of you after the
   * next corner, and the mirror shows it before that.
   */
  seenByAnyone(pos) {
    if (this.inView(pos) || this.nearHuman(pos)) return true;
    const me = this.player && this.player.position;
    return !!me && dist2(me.x, me.z, pos.x, pos.z) < HUMAN_SIGHT && this._sees(me, pos);
  }

  /** A clear line from a car's driving seat to a point a car's height off the ground. */
  _sees(from, pos) {
    _eyeV.set(from.x, (from.y || this.groundAt(from.x, from.z)) + 1.3, from.z);
    _atV.set(pos.x, this._standAt(pos) + 1.2, pos.z);
    return hasLineOfSight(this.world, _eyeV, _atV, 0.3, SPAWN_SIGHT);
  }

  /** How far this is from the nearest person playing, whoever that is. */
  watcherDistance(pos) {
    let best = dist2(pos.x, pos.z, this.player.position.x, this.player.position.z);
    for (const p of this.humanPositions()) {
      best = Math.min(best, dist2(p.x, p.z, pos.x, pos.z));
    }
    return best;
  }

  inView(pos) {
    // In the daily challenge, in view of the car rather than of the camera: what counts as hidden decides
    // where a car may be put, and the camera -- swung round, zoomed, just reset by R -- made two identical
    // drives meet different police. "Make the traffic and police spawns ... exactly the same every single
    // time you run." Ahead of the car within DAILY_VIEW_DEG either side, out to 700 m, with a clear line from
    // the driving seat.
    if (this.daily && this.player) {
      const p = this.player;
      const dx = pos.x - p.position.x, dz = pos.z - p.position.z, d = Math.hypot(dx, dz);
      if (d > 700) return false;
      if (d > 8) {
        const h = Math.atan2(p.forward.x, p.forward.z);
        let a = Math.atan2(dx, dz) - h;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        if (Math.abs(a) > DAILY_VIEW_DEG * Math.PI / 180) return false;
      }
      return this._sees(p.position, pos);
    }
    const cam = this.camera;
    if (!cam) return false;
    cam.updateMatrixWorld(true);
    // At the ground, not at sea level. On Haldon Vale's hills a point 1.2 m
    // above zero is inside the hill: it fell outside the camera's view and
    // the spot counted as hidden when it was in plain sight, which is most of
    // "they spawn right in front of me" on the new map.
    _atV.set(pos.x, this._standAt(pos) + 1.2, pos.z);
    const d = cam.position.distanceTo(_atV);
    if (d > 700) return false;
    _viewMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_viewMat);
    _sphere.center.copy(_atV);
    _sphere.radius = 4 + d * 0.2;
    if (!_frustum.intersectsSphere(_sphere)) return false;
    _eyeV.copy(cam.position);
    return hasLineOfSight(this.world, _eyeV, _atV, 0.3, SPAWN_SIGHT);
  }

  /** A police unit of `kind` at a place, for the daily challenge's preset ones; null if there is no room. */
  spawnUnitAt(position, heading, kind) {
    if (this.carCount() >= this.vehicleLimit) return null;
    const v = this.createVehicle(kind, kind, position, heading, { police: true, spawn: true });
    if (!v) return null;
    v.lampPhase = 0.37;
    return new Officer(this, v, { skill: SKILL.advanced, kind });
  }

  /**
   * Your own police car as a unit on the force's board, for the daily challenge's Lone Unit: the arrest is
   * Heat._checkBust measuring the gap to the nearest unit, and with nobody else out your car has to be one.
   * The same stand-in as a police player in somebody else's game (RemoteUnit), so nothing gives it orders.
   */
  selfUnit() {
    if (!this._selfUnit || this._selfUnit.vehicle !== this.player) {
      this._selfUnit = new RemoteUnit(this.player, 'you');
      Object.defineProperty(this._selfUnit, 'callsign', { value: 'U1' });
    }
    return this._selfUnit;
  }

  /**
   * A police car near `point` -- where a search is -- rather than near you: on a road 40-300 m from it, out of everyone's sight, and
   * no nearer you than spawnPoliceNear would put one. Null if there is nowhere. (Dispatcher._manageRoster, searching.)
   * Was a second `spawnPoliceAt`, and the exact-spot one further down (roadblocks) replaced it: a search's new car was put down on
   * the search point itself, turned to the tier as if it were a heading.
   */
  spawnPoliceNearPoint(point, tier, reach = 300) {
    if (this.daily || this.carCount() >= this.vehicleLimit - 4) return null;
    const g = this.graph;
    const minYou = (tier === 0 ? 130 : 210) + (this.player ? this.player.speed * SPAWN_WARN * 0.5 : 0);
    const near = [];
    for (const n of g.nodes) {
      if (!n || !n.edges || n.edges.filter((id) => !g.edges[id].cut).length < 2) continue;
      const d = dist2(n.x, n.z, point.x, point.z);
      if (d >= 40 && d <= reach && this.watcherDistance(n) >= minYou) near.push(n);
    }
    // (Further afield, the nearest dozen: a mouth of the old mine has no junction within 300 m, ai/minerun.js.)
    if (reach > 300) { near.sort((a, b) => dist2(a.x, a.z, point.x, point.z) - dist2(b.x, b.z, point.x, point.z)); near.length = Math.min(near.length, 12); }
    let place = null;
    for (let i = 0; !place && near.length && i < 24; i++) {
      const n = near.splice(Math.floor(this.rng() * near.length), 1)[0];
      place = this._placeOnRoad(n);
      if (place && this.seenByAnyone(place.position)) place = null;
    }
    if (!place) return null;
    const kind = policeKindFor(tier, this.rng(), this.vehicles, !!(this.heat && this.heat.lockdown));
    const skill = kind === 'unmarked' ? SKILL.pursuit
      : kind === 'interceptor' || kind === 'suv' || kind === 'cruiser' ? (this.rng() < 0.35 ? SKILL.pursuit : SKILL.advanced)
        : kind === 'van' ? SKILL.advanced
          : (this.rng() < 0.15 ? SKILL.rookie : SKILL.regular);
    const v = this.createVehicle(kind, kind, place.position, place.heading, { police: true, unmarked: kind === 'unmarked', spawn: true });
    if (!v) return null;
    v.lampPhase = this.rng();
    return new Officer(this, v, { skill, kind });
  }

  /**
   * A police car on its beat with nobody wanted: at a place of its own, on a road worth patrolling (RoadGraph.beatNode), well away from
   * everybody playing and out of their sight, and from the other beats (`units`). The first within a drive of you, so there is police
   * about; the rest wherever. "So obvious that it's basically for you": they were spawnPoliceNear's, 130-360 m off on any road at all, and
   * from a helicopter over the mountain you watched three arrive on the dirt track. `window.__oldPatrolSpawn` for that.
   */
  spawnPatrol(units = []) {
    if (this.daily || this.carCount() >= this.vehicleLimit - 4) return null;
    const g = this.graph, p = this.player;
    // From the air you see further than any wall hides.
    const min = p && p.isAircraft ? PATROL_MIN_AIR : PATROL_MIN;
    const beats = units.map((u) => u.beatAt || u.vehicle.position), near = beats.some((b) => this.watcherDistance(b) < PATROL_DRIVE);
    let place = null, node = null;
    for (let i = 0; !place && i < 120; i++) {
      const n = g.randomNode(this.rng);
      if (!g.beatNode(n) || n.edges.filter((id) => !g.edges[id].cut).length < 2) continue;
      const d = this.watcherDistance(n);
      if (d < min || d > (near || i > 60 ? PATROL_MAX : PATROL_DRIVE)) continue;
      if (i < 90 && beats.some((b) => dist2(b.x, b.z, n.x, n.z) < PATROL_APART)) continue;
      place = this._placeOnRoad(n, (e) => g.beatRoad(e) && (i > 80 || !g.tightLane(e)));
      if (place && (dist2(place.position.x, place.position.z, p.position.x, p.position.z) < min || this.seenByAnyone(place.position))) place = null;
      node = n;
    }
    if (!place) return null;
    const kind = policeKindFor(0, this.rng(), this.vehicles, false);
    const v = this.createVehicle(kind, kind, place.position, place.heading, { police: true, unmarked: kind === 'unmarked', spawn: true });
    if (!v) return null;
    v.lampPhase = this.rng();
    const u = new Officer(this, v, { skill: kind === 'unmarked' ? SKILL.pursuit : this.rng() < 0.15 ? SKILL.rookie : SKILL.regular, kind });
    u.beatAt = { x: node.x, z: node.z };
    return u;
  }

  spawnPoliceNear(target, tier) {
    if (this.daily) return null;
    // Four slots held back for a roadblock. The pursuit will happily fill the
    // board on its own -- every block the player beats hands it three more
    // cars -- and when it does, `createVehicle` starts refusing, which shows
    // up as roadblocks that are called on the radio and then are not there.
    if (this.carCount() >= this.vehicleLimit - 4) return null;
    const g = this.graph;
    // How far away is far enough, in seconds rather than in metres.
    //
    // It was a flat 210 m, which at a crawl is half the map and at 200 km/h is
    // under four seconds -- and less than that if the spawn is in front of
    // you, because then you are closing on it. That is what "they pop into
    // existence with no time to react" is: a car that was never hidden for
    // long, only hidden until you arrived at it. Out of view is not the same
    // as out of the way.
    //
    // So the floor grows with how fast the player is actually going, and grows
    // faster for a spawn ahead of them than one behind, because only one of
    // those is being driven at. The ceiling has to move with it or there is no
    // band left to spawn in at speed.
    const p = this.player;
    const sp = p ? p.speed : 0;
    const warn = sp * SPAWN_WARN;
    const minBehind = tier === 0 ? 130 : 210;
    const maxD = (tier === 0 ? 360 : 520) + warn;

    // Somewhere up the road they are actually on, first.
    //
    // A cone in front of the car is not the same thing as the road in front of
    // the car. Picked from anywhere in the cone, a unit lands on the street
    // one block over, or out in a field, "just because I was kind of facing
    // that direction a minute ago" -- and then there is a building between it
    // and the chase, which it drives into. Following the carriageway forward
    // instead carries straight on through intersections, which is what the
    // player does, so the car is on the same stretch of road they are.
    const onRoute = this._roadAhead(target, maxD);
    let place = null;
    for (const n of onRoute) {
      const d = dist2(n.x, n.z, target.x, target.z);
      // Less of the warning margin than a spawn off to the side needs. The
      // margin buys time to see something coming, and a car on your own road
      // beyond a bend is seen the moment you round it, at whatever distance
      // that leaves -- it cannot be in front of you one frame and beside you
      // the next, which is what the margin is for.
      if (d < minBehind + warn * 0.4 || d > maxD) continue;
      place = this._placeOnRoad(n);
      if (place && this.seenByAnyone(place.position)) place = null;
      if (place) break;
    }

    // Otherwise anywhere in the band, which is still right for the cars coming
    // from behind and from the sides -- they are not being driven at.
    for (let i = 0; !place && i < 80; i++) {
      const n = g.randomNode(this.rng);
      const d = dist2(n.x, n.z, target.x, target.z);
      // In front of the player, as a fraction: 1 is dead ahead, -1 behind.
      const ahead = p && d > 1
        ? ((n.x - target.x) * p.forward.x + (n.z - target.z) * p.forward.z) / d
        : 0;
      // Nothing in front any more unless it came off the road walk above: a
      // spawn ahead that is not on their road is the one that goes wrong.
      if (ahead > 0.35) continue;
      const minD = minBehind + warn * clamp01((ahead + 0.2) / 1.2);
      if (d < minD || d > maxD) continue;
      // Prefer somewhere with room to get moving.
      if (n.edges.filter((id) => !g.edges[id].cut).length < 2 && i < 50) continue;
      // (A patrol, not set down in one of the old town's alleys: RoadGraph.tightLane.)
      place = this._placeOnRoad(n, tier === 0 && i < 60 && !window.__oldBeat ? (e) => !g.tightLane(e) : null);
      // Never where you are looking: a car that has to drive in from out of
      // sight is a car arriving, not one appearing.
      if (place && this.seenByAnyone(place.position)) place = null;
      if (place) break;
    }
    if (!place) return null;

    const kind = policeKindFor(tier, this.rng(), this.vehicles, !!(this.heat && this.heat.lockdown));

    const skill = kind === 'unmarked' ? SKILL.pursuit
      : kind === 'interceptor' || kind === 'suv' || kind === 'cruiser' ? (this.rng() < 0.35 ? SKILL.pursuit : SKILL.advanced)
        : kind === 'van' ? SKILL.advanced
          : (this.rng() < 0.15 ? SKILL.rookie : SKILL.regular);

    const v = this.createVehicle(kind, kind, place.position, place.heading, {
      police: true, unmarked: kind === 'unmarked', spawn: true,
    });
    if (!v) return null;
    v.lampPhase = this.rng();

    return new Officer(this, v, { skill, kind });
  }

  /**
   * The junctions up the road the target is on, in the order they are reached.
   *
   * Walks the carriageway forward from wherever the car is, taking the
   * straightest way on at each junction -- which is what somebody driving
   * takes unless they decide otherwise, so it stays on the same stretch of
   * road through an intersection rather than turning off at the first one.
   * Stops at `reach` metres, or when the road runs out.
   */
  _roadAhead(from, reach) {
    const g = this.graph;
    const p = this.player;
    const snap = g.nearestEdgeTo(from, 60);
    if (!snap || !p) return [];

    let dx = p.forward.x, dz = p.forward.z;
    // Which end of this edge is in front of us.
    const ends = [g.nodes[snap.edge.a], g.nodes[snap.edge.b]];
    let node = null, bestDot = -2;
    for (const e of ends) {
      if (!e) continue;
      const ex = e.x - from.x, ez = e.z - from.z;
      const len = Math.hypot(ex, ez) || 1;
      const dot = (ex * dx + ez * dz) / len;
      if (dot > bestDot) { bestDot = dot; node = e; }
    }
    if (!node || bestDot < 0) return [];

    const out = [];
    let prev = null, acc = dist2(from.x, from.z, node.x, node.z);
    for (let hop = 0; hop < 24 && acc < reach; hop++) {
      out.push(node);
      // Carry straight on: of the ways out of this junction, the one closest
      // to the heading we arrived on.
      let next = null, straightest = -2;
      for (const id of node.edges) {
        const e = g.edges[id];
        // "The same stretch of road" cannot continue down a gap between two
        // houses, and a car must never be spawned ahead on one.
        if (e.cut) continue;
        const other = g.nodes[e.a === node.id ? e.b : e.a];
        if (!other || (prev && other.id === prev.id)) continue;
        const ox = other.x - node.x, oz = other.z - node.z;
        const len = Math.hypot(ox, oz) || 1;
        const dot = (ox * dx + oz * dz) / len;
        if (dot > straightest) { straightest = dot; next = { other, ux: ox / len, uz: oz / len }; }
      }
      // A right-angle turn is not carrying on, it is a different road.
      if (!next || straightest < 0.35) break;
      acc += dist2(node.x, node.z, next.other.x, next.other.z);
      prev = node;
      node = next.other;
      dx = next.ux; dz = next.uz;
    }
    return out;
  }

  /**
   * Put a unit at an exact position and heading, for callers that have already
   * chosen the spot -- roadblocks, which need cars in a specific arrangement
   * across a specific carriageway rather than anywhere convenient.
   */
  spawnPoliceAt(position, heading, tier) {
    if (this.carCount() >= this.vehicleLimit) return null;
    // Room for it is createVehicle's question now (spawn: true), asked of the
    // car's outline rather than a 4.2 m gap between centres.
    const r = this.rng();
    // SUVs make a good wall: the widest, heaviest thing the fleet has short of
    // the van. No patrol cars on a block at four stars and up, same as the
    // pursuit.
    const kind = tier >= 5 ? (this.heat && this.heat.lockdown ? (r < 0.45 ? 'interceptor' : 'suv') : r < 0.25 ? 'interceptor' : r < 0.6 ? 'cruiser' : 'suv') : tier >= 4 ? (r < 0.45 ? 'cruiser' : 'suv')
      : tier >= 3 && r < 0.4 ? 'cruiser' : 'patrol';
    const v = this.createVehicle(kind, kind, position, heading, { police: true, spawn: true });
    if (!v) return null;
    v.lampPhase = this.rng();
    // Parked, not arriving: no roll-on velocity, and the lights are already
    // going before you come round the corner.
    v.setVelocity({ x: 0, y: 0, z: 0 });
    return new Officer(this, v, { skill: SKILL.advanced, kind });
  }

  /**
   * Put a unit on the road *in front of* the target, pointing the same way.
   *
   * Spawned rather than reassigned: getting a car that is already behind you
   * round to the front takes longer than a chase lasts, and the point of a
   * rolling block is that it is there when you arrive.
   */
  /**
   * A car out of a side road just ahead of the target, into its way. "Cutting me off ... a car comes out of a side road just ahead of you
   * and blocks your lane." A junction CUT_NEAR to CUT_FAR up the road it is on, a side road off it (not the one it is likely to take),
   * and the car CUT_BACKS down that, facing the junction, out of everybody's sight. Returned with the junction, for the role that drives
   * it there (ROLE.INTERCEPT: to the junction, then stood facing them) and the radio.
   */
  spawnCutOff(target, tier) {
    if (this.carCount() >= this.vehicleLimit || this.daily) return null;
    const g = this.graph;
    let dx = target.linvel.x, dz = target.linvel.z;
    if (Math.hypot(dx, dz) < 4) { dx = target.forward.x; dz = target.forward.z; }
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const reach = g.reachable(target.position.x, target.position.z, dx, dz, 12, 0.9, target.position.y);
    // Far enough to get there, at the speed it is going: about three seconds' worth, never nearer than CUT_NEAR.
    const near = Math.max(CUT_NEAR, target.speed * 2.6), far = Math.max(CUT_FAR, near + 60);
    const sites = [];
    for (const [id, rec] of reach) {
      const n = g.nodes[id];
      if (n.edges.length < 3) continue;
      const d = dist2(n.x, n.z, target.position.x, target.position.z);
      if (d < near || d > far || ((n.x - target.position.x) * dx + (n.z - target.position.z) * dz) < d * 0.8) continue;
      if (this.roadblocks.blocks.some((b) => dist2(n.x, n.z, b.x, b.z) < 80)) continue;
      sites.push({ n, via: rec.viaNode, d });
    }
    sites.sort((a, b) => a.d - b.d);
    const why = this._cutWhy || (this._cutWhy = {});
    why.tries = (why.tries || 0) + 1;
    if (!sites.length) why.noJunction = (why.noJunction || 0) + 1;
    for (const { n, via } of sites.slice(0, 8)) {
      const inId = via >= 0 ? g.edgeBetween(via, n.id) : null;
      // Its way out of the junction, as near straight on as there is: the side roads are the others.
      const ways = n.edges.map((eid) => g.edges[eid]).filter((e) => !e.cut && e !== inId && e.length > CUT_BACKS[0] + 8 && !e.deck);
      const out = (e) => { const p = g.pointAt(e, e.a === n.id ? 8 : e.length - 8); return ((p.x - n.x) * dx + (p.z - n.z) * dz) / Math.max(1, Math.hypot(p.x - n.x, p.z - n.z)); };
      ways.sort((a, b) => out(b) - out(a));
      for (const e of ways.slice(1)) {
        if (Math.abs(out(e)) > 0.8) { why.straight = (why.straight || 0) + 1; continue; }
        // Down the side road out of sight: as near as will do, further if it must.
        for (const back of CUT_BACKS) {
        if (back > e.length - 8) break;
        const fromN = e.a === n.id, p = g.pointAt(e, fromN ? back : e.length - back);
        // Facing the junction, on its own side of the side road.
        const sgn = fromN ? -1 : 1, heading = Math.atan2(p.tx * sgn, p.tz * sgn), lane = Math.min(2.5, e.width * 0.25);
        const pos = { x: p.x - p.tz * sgn * lane * DRIVE_SIDE, y: 0.95, z: p.z + p.tx * sgn * lane * DRIVE_SIDE };
        pos.y += this.roadY(pos.x, pos.z, e);
        if (this.sim.surfaceAt(pos.x, pos.z) !== 1) { why.offRoad = (why.offRoad || 0) + 1; continue; }
        if (this.seenByAnyone(pos)) { why.seen = (why.seen || 0) + 1; continue; }
        if (this.vehicles.some((v) => dist2(v.position.x, v.position.z, pos.x, pos.z) < 8)) continue;
        const kind = blockKindFor(tier, this.rng(), !!(this.heat && this.heat.lockdown));
        const v = this.createVehicle(kind, kind, pos, heading, { police: true, spawn: true });
        if (!v) continue;
        v.lampPhase = this.rng();
        v.setVelocity({ x: Math.sin(heading) * 8, y: 0, z: Math.cos(heading) * 8 });
        return { unit: new Officer(this, v, { skill: SKILL.advanced, kind }), node: n };
        }
      }
    }
    return null;
  }

  spawnPoliceAhead(target, tier, opts = {}) {
    if (this.carCount() >= this.vehicleLimit) return null;
    // The daily challenge's police are all preset (DailyChallenge, the spawn plan): none of the force's own.
    if (this.daily) return null;
    const g = this.graph;

    let dx = target.linvel.x, dz = target.linvel.z;
    if (Math.hypot(dx, dz) < 4) { dx = target.forward.x; dz = target.forward.z; }
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;

    // Up the road the car is actually on, first. See _siteUpRoad.
    if (!(typeof window !== 'undefined' && window.__oldBlockSite)) {
      const site = this._siteUpRoad(target, dx, dz);
      if (site) {
        const kind = blockKindFor(tier, this.rng(), !!(this.heat && this.heat.lockdown));
        const v = this.createVehicle(kind, kind, site.pos, site.heading, { police: true, spawn: true });
        if (v) {
          v.lampPhase = this.rng();
          v.setVelocity({ x: Math.sin(site.heading) * 18, y: 0, z: Math.cos(site.heading) * 18 });
          return new Officer(this, v, { skill: SKILL.advanced, kind });
        }
      }
    }

    // Somewhere the target is heading. Around 150 m is the sweet spot: beyond
    // the far clip of a city street, so the car is never seen to appear, but
    // close enough that they run up on it within a few seconds rather than
    // spending half the chase reeling it in.
    const reach = g.reachable(target.position.x, target.position.z, dx, dz, 26, 0.9, target.position.y);
    const candidates = [];
    for (const [id, rec] of reach) {
      const n = g.nodes[id];
      const d = dist2(n.x, n.z, target.position.x, target.position.z);
      // Out to 420 m, not 240: the nearest sites ahead are usually in plain
      // view down the street, and the hidden ones -- round a corner, behind a
      // block -- are further on.
      //
      // The near edge was a flat 90 m, which at 180 km/h is under two seconds
      // and is why these were "appearing right in front of me" while the van,
      // which has always insisted on 190, was fine. It is seconds of closing
      // now: four of them at whatever the target is actually doing, and never
      // nearer than the old figure however slowly they are going.
      if (d < Math.max(90, target.speed * 3.6) || d > 420) continue;
      // Reachable-going-forwards is not the same as in front: a loop back
      // round the block reaches nodes behind the target quite legitimately,
      // and a car put down there is not a block, it is a tail. Insist the site
      // is genuinely up the road, within about a 50 degree cone.
      if (((n.x - target.position.x) * dx + (n.z - target.position.z) * dz) < d * 0.64) continue;
      // Not on top of a roadblock. Both this and the roadblock siting draw
      // from the same forward expansion and both want the soonest road ahead,
      // so left alone they pick the same stretch and you meet a rolling block
      // and a roadblock together, which reads as one overlong obstacle rather
      // than two separate problems.
      let nearBlock = false;
      for (const b of this.roadblocks.blocks) {
        if (dist2(n.x, n.z, b.x, b.z) < 140) { nearBlock = true; break; }
      }
      if (nearBlock) continue;
      candidates.push({ node: n, via: rec.viaNode, d, score: Math.abs(d - 150) });
    }
    if (!candidates.length) return null;
    // Best-fitting site first, but keep going down the list: a site can fail
    // late (verge, occupied, no usable edge) and one bad node should not cost
    // us the block.
    candidates.sort((a, b) => a.score - b.score);

    for (const best of candidates.slice(0, 12)) {
      // Face the way the target will be travelling when they reach us.
      let edge = best.via >= 0 ? g.edgeBetween(best.via, best.node.id) : null;
      if (!edge) {
        const eid = best.node.edges.find((id) => !g.edges[id].cut);
        edge = eid === undefined ? null : g.edges[eid];
      }
      if (!edge) continue;

      const towardNode = edge.a === best.node.id;
      const along = towardNode ? 22 : Math.max(0, edge.length - 22);
      const p = g.pointAt(edge, along);
      const sign = towardNode ? -1 : 1;
      const heading = Math.atan2(p.tx * sign, p.tz * sign);

      const lane = Math.min(3.0, edge.width * 0.25);
      const pos = {
        x: p.x + -p.tz * sign * lane * DRIVE_SIDE,
        y: 0.95,
        z: p.z + p.tx * sign * lane * DRIVE_SIDE,
      };
      pos.y += this.roadY(pos.x, pos.z, edge);
      if (this.sim.surfaceAt(pos.x, pos.z) !== 1) continue;
      // In view means no block this time. A car materialising a hundred and
      // fifty metres up the road is worse than no rolling block; the
      // dispatcher tries again after its cooldown, by which time the road
      // ahead has usually turned a corner.
      // `seenPast`: in view, but no nearer than this, m, is allowed. Five stars' and the lockdown's cars put back in up the road
      // (Dispatcher._manageRoster): out on open lanes every spot up the road is in view, and none was ever found (0 of 7 tries).
      if (this.seenByAnyone(pos) && !(opts.seenPast && best.d > opts.seenPast && !this.nearHuman(pos))) continue;
      let occupied = false;
      for (const v of this.vehicles) {
        if (dist2(v.position.x, v.position.z, pos.x, pos.z) < 8) { occupied = true; break; }
      }
      if (occupied) continue;

      const kind = blockKindFor(tier, this.rng(), !!(this.heat && this.heat.lockdown));
      const v = this.createVehicle(kind, kind, pos, heading, { police: true, spawn: true });
      if (!v) continue;
      v.lampPhase = this.rng();
      // Already rolling, so it does not have to accelerate from a standstill in
      // front of a car doing 120.
      v.setVelocity({ x: Math.sin(heading) * 18, y: 0, z: Math.cos(heading) * 18 });

      return new Officer(this, v, { skill: SKILL.advanced, kind });
    }
    return null;
  }

  /**
   * Where to put a rolling block: up the road the target is on.
   *
   * "Its positioning just seems to ... it keeps on putting it in awful places,
   * and then they instantly break up because it's in the wrong place." The old
   * siting took junctions from a forward expansion of the graph within a 50
   * degree cone -- any road the car *could* take -- and only accepted one the
   * camera could not see. On a straight road the one place you are going is in
   * plain view, so it was nearly always round a corner or up a side street you
   * were not taking.
   *
   * This walks the road the car is on, straight on through each junction (the
   * continuation nearest straight ahead, and none if every way off turns more
   * than 50 degrees), and samples it every 10 m between BLOCK_MIN and
   * BLOCK_MAX ahead. The nearest point out of the camera's view wins; if all
   * of it is in view -- a long straight -- the furthest point is used anyway,
   * because cars in the distance on the road ahead read as traffic, not as a
   * spawn. Returns { pos, heading } or null.
   */
  _siteUpRoad(target, dx, dz) {
    const g = this.graph;
    const snap = g.nearestEdgeTo(target.position);
    if (!snap || snap.edge.cut) return null;
    let e = snap.edge;
    const t0 = g.pointAt(e, snap.along);
    let fwd = t0.tx * dx + t0.tz * dz >= 0;     // travelling a -> b
    let s = snap.along, run = 0;
    const samples = [];
    for (let guard = 0; guard < 40 && run < BLOCK_MAX; guard++) {
      const end = fwd ? e.length : 0;
      const step = 10;
      while (run < BLOCK_MAX && (fwd ? s < end : s > 0)) {
        s = fwd ? Math.min(end, s + step) : Math.max(0, s - step);
        run += step;
        if (run >= BLOCK_MIN) {
          const p = g.pointAt(e, s);
          const sg = fwd ? 1 : -1;
          samples.push({ x: p.x, z: p.z, tx: p.tx * sg, tz: p.tz * sg, edge: e });
        }
      }
      if (run >= BLOCK_MAX) break;
      // Straight on through the junction at the end of this edge.
      const nodeId = fwd ? e.b : e.a;
      const node = g.nodes[nodeId];
      const inT = g.pointAt(e, fwd ? e.length : 0);
      const ix = inT.tx * (fwd ? 1 : -1), iz = inT.tz * (fwd ? 1 : -1);
      let best = null, bestDot = Math.cos(0.87);
      for (const id of node.edges) {
        const ne = g.edges[id];
        if (ne === e || ne.cut) continue;
        const out = ne.a === nodeId;
        const p = g.pointAt(ne, out ? Math.min(8, ne.length) : Math.max(0, ne.length - 8));
        let ox = p.x - node.x, oz = p.z - node.z;
        const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
        const d = ox * ix + oz * iz;
        if (d > bestDot) { bestDot = d; best = { ne, out }; }
      }
      if (!best) break;
      e = best.ne;
      fwd = best.out;
      s = fwd ? 0 : e.length;
    }
    if (!samples.length) return null;

    const usable = (q) => {
      const lane = Math.min(3.0, q.edge.width * 0.25);
      const pos = { x: q.x - q.tz * lane * DRIVE_SIDE, y: 0.95, z: q.z + q.tx * lane * DRIVE_SIDE };
      pos.y += this.roadY(pos.x, pos.z, q.edge);
      if (this.sim.surfaceAt(pos.x, pos.z) !== 1) return null;
      if (this.nearHuman(pos)) return null;
      for (const v of this.vehicles) {
        if (dist2(v.position.x, v.position.z, pos.x, pos.z) < 8) return null;
      }
      for (const b of this.roadblocks.blocks) {
        if (dist2(pos.x, pos.z, b.x, b.z) < 140) return null;
      }
      return { pos, heading: Math.atan2(q.tx, q.tz) };
    };
    // Out of view or not at all. There was a fallback here to the furthest
    // point when the whole stretch was in view, on the theory that a car 220 m
    // up a straight reads as traffic. It does not: "they seem to spawn right in
    // front of me, like, I can see them." With nothing hidden, return null and
    // spawnPoliceAhead tries its own siting, which has never accepted a spot in
    // view; failing that the dispatcher tries again after its cooldown.
    // Nearer than BLOCK_MIN is skipped too at speed: four seconds of closing,
    // the same rule spawnPoliceAhead uses.
    const near = Math.max(BLOCK_MIN, target.speed * 4);
    for (const q of samples) {
      if (dist2(q.x, q.z, target.position.x, target.position.z) < near) continue;
      const u = usable(q);
      if (u && !this.inView(u.pos)) return u;
    }
    return null;
  }

  /**
   * More cars for a rolling block, abreast of the one already placed, so that
   * between them they span the carriageway: "rolling roadblocks" -- several
   * cars across the road, slowing together -- rather than one car you can
   * simply drive round.
   *
   * Two on a road over 7 m wide, three on one over 11 m, none on anything
   * narrower, where one car already fills it. A slot is a place across the
   * road as a fraction of its width, -0.5 at one kerb and +0.5 at the other,
   * and the leader takes whichever is nearest where it already is. A slot that is off the tarmac or already has a car in it is skipped
   * rather than forced. Returns { leaderSlot, mates: [{ officer, slot }] }, or
   * null when this road is too narrow for more than one.
   */
  spawnBlockMates(leader, tier) {
    const g = this.graph;
    const lv = leader.vehicle;
    const snap = g.nearestEdgeTo(lv.position);
    if (!snap || snap.edge.cut) return null;
    const W = snap.edge.width;
    const count = W >= 11 ? 3 : W >= 7 ? 2 : 1;
    if (count < 2) return null;
    // Evenly across the whole width: each car in the middle of its own share of
    // the road, as a fraction of the width. Bunched toward the middle, as the
    // first version was, the cars left 4-5 m at the kerbs and the car being
    // blocked simply drove through there.
    const slots = count === 3 ? [-1 / 3, 0, 1 / 3] : [-0.25, 0.25];

    const p = g.pointAt(snap.edge, snap.along);
    let tx = p.tx, tz = p.tz;
    if (tx * lv.forward.x + tz * lv.forward.z < 0) { tx = -tx; tz = -tz; }
    // Across the road, the same convention as Officer._block: +lat is (tz, -tx),
    // and a slot is a fraction of the road's width.
    const leaderLat = ((lv.position.x - snap.x) * tz - (lv.position.z - snap.z) * tx) / Math.max(0.1, W);
    let li = 0;
    for (let i = 1; i < slots.length; i++) {
      if (Math.abs(slots[i] - leaderLat) < Math.abs(slots[li] - leaderLat)) li = i;
    }
    const heading = Math.atan2(lv.forward.x, lv.forward.z);
    const speed = Math.max(12, lv.speed);
    const mates = [];
    for (let i = 0; i < slots.length; i++) {
      if (i === li) continue;
      if (this.carCount() >= this.vehicleLimit) break;
      const s = slots[i];
      const pos = { x: snap.x + tz * s * W, y: 0.95, z: snap.z - tx * s * W };
      pos.y += this.roadY(pos.x, pos.z, snap.edge);
      if (this.sim.surfaceAt(pos.x, pos.z) !== 1) continue;
      // Never appearing in front of anyone, the same as the leader.
      if (this.seenByAnyone(pos)) continue;
      let occupied = false;
      for (const v of this.vehicles) {
        if (v !== lv && dist2(v.position.x, v.position.z, pos.x, pos.z) < 4.5) { occupied = true; break; }
      }
      if (occupied) continue;
      const kind = blockKindFor(tier, this.rng(), !!(this.heat && this.heat.lockdown));
      const v = this.createVehicle(kind, kind, pos, heading, { police: true, spawn: true });
      if (!v) continue;
      v.lampPhase = this.rng();
      v.setVelocity({ x: Math.sin(heading) * speed, y: 0, z: Math.cos(heading) * speed });
      mates.push({ officer: new Officer(this, v, { skill: SKILL.advanced, kind }), slot: s });
    }
    return mates.length ? { leaderSlot: slots[li], mates } : null;
  }

  /**
   * An armoured van put on the road well ahead of the target and pointed back
   * down it, to be driven straight at them (Officer._rhino).
   *
   * Sited further out than the rolling block, and by a different rule: a block
   * wants to be round the next corner, unseen, while this wants a long clear
   * run at the car with the road between them straight enough that it does not
   * have to steer for it. Out of sight if there is anywhere out of sight; if
   * there is not -- a straight road is exactly the case where there will not
   * be -- then far enough away that it reads as a van in the distance rather
   * than a van appearing.
   */
  spawnRhino(target, tier, kind = 'van') {
    if (this.carCount() >= this.vehicleLimit) return null;
    if (this.daily) return null;
    const g = this.graph;

    let dx = target.linvel.x, dz = target.linvel.z;
    if (Math.hypot(dx, dz) < 4) { dx = target.forward.x; dz = target.forward.z; }
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;

    const reach = g.reachable(target.position.x, target.position.z, dx, dz, 30, 0.9, target.position.y);
    const candidates = [];
    for (const [id, rec] of reach) {
      const n = g.nodes[id];
      const d = dist2(n.x, n.z, target.position.x, target.position.z);
      // Far enough to build up speed and to be seen coming; near enough that
      // the meeting happens while this stretch of road is still the one the
      // car is on. About seven seconds of closing at chase speeds.
      if (d < 190 || d > 400) continue;
      // Straight up the road, not round a loop: a tighter cone than the
      // rolling block's, because this one has to arrive nose to nose.
      if (((n.x - target.position.x) * dx + (n.z - target.position.z) * dz) < d * 0.85) continue;
      candidates.push({ node: n, via: rec.viaNode, score: Math.abs(d - 260) });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.score - b.score);

    for (const best of candidates.slice(0, 12)) {
      let edge = best.via >= 0 ? g.edgeBetween(best.via, best.node.id) : null;
      if (!edge) {
        const eid = best.node.edges.find((id) => !g.edges[id].cut);
        edge = eid === undefined ? null : g.edges[eid];
      }
      if (!edge) continue;
      // Wide enough for a van to come the other way and still leave room.
      if (edge.width < 9) continue;

      const towardNode = edge.a === best.node.id;
      const along = towardNode ? 18 : Math.max(0, edge.length - 18);
      const p = g.pointAt(edge, along);
      // Facing *back* down the road: the opposite of the rolling block.
      const sign = towardNode ? 1 : -1;
      const heading = Math.atan2(p.tx * sign, p.tz * sign);
      // And genuinely nose to nose. A site on a road crossing the target's
      // leaves the van pointing across their path rather than down it, which
      // is a parked van, not a head-on.
      if (Math.sin(heading) * dx + Math.cos(heading) * dz > -0.75) continue;
      // Nose to nose means the target's side of the road, not its own.
      const lane = Math.min(3.0, edge.width * 0.25);
      const pos = {
        x: p.x + -p.tz * sign * lane * -DRIVE_SIDE,
        y: 0.95,
        z: p.z + p.tx * sign * lane * -DRIVE_SIDE,
      };
      pos.y += this.roadY(pos.x, pos.z, edge);
      if (this.sim.surfaceAt(pos.x, pos.z) !== 1) continue;
      // Appearing in plain view is only acceptable a long way off.
      if ((this.inView(pos) && dist2(pos.x, pos.z, target.position.x, target.position.z) < 260)
        || this.nearHuman(pos)) continue;
      let occupied = false;
      for (const v of this.vehicles) {
        if (dist2(v.position.x, v.position.z, pos.x, pos.z) < 9) { occupied = true; break; }
      }
      if (occupied) continue;

      const v = this.createVehicle(kind, kind, pos, heading, { police: true, spawn: true });
      if (!v) continue;
      v.lampPhase = this.rng();
      // Already up to a fair speed at them, so the whole run is spent
      // accelerating rather than pulling away from a standstill: three and a
      // half tonnes takes its time, and the meeting is only seconds off.
      v.setVelocity({ x: Math.sin(heading) * 24, y: 0, z: Math.cos(heading) * 24 });
      return new Officer(this, v, { skill: SKILL.advanced, kind });
    }
    return null;
  }

  despawnPolice(officer) {
    // The number goes back in the pool for the next car on.
    releaseCallsign(officer.callsignId);
    this.removeVehicle(officer.vehicle);
  }

  coneMaterial() {
    if (!this._coneMat) {
      this._coneMat = new THREE.MeshLambertMaterial({ color: 0xe2561d });
    }
    return this._coneMat;
  }

  // =================================================================== events

  radio(text, hot = false, opts = {}) {
    // Once the run has ended in an arrest the chase is over, but the units are
    // still thinking -- and without this they kept announcing intercepts after
    // Control had stood everybody down. Only the lines that close the run out
    // get through.
    if (this.outcome && !opts.final) return;
    // Only what matters to you. In the fire engine or the ambulance, the fires, the crashes and those hurt, and the police at them:
    // "them saying they're on patrol ... we have a subject running, that's not important if you're the fire engine or an ambulance ...
    // it's important about the fire, about officers doing to support the fire." As the police, not the crashes and fires that are
    // not yours: "it doesn't matter if there's a car crash unless you have to respond to the car crash." (`window.__allRadio`.)
    if (!text.startsWith('[') && !opts.fromNet && this._notMine(opts.key || '', opts)) return;
    // Word for word the same line again within 45 seconds of game time is
    // dropped. The phrasebook stops a *kind* of line repeating; this stops the
    // exact sentence, which a callsign and a road name can still produce.
    if (!text.startsWith('[') && !opts.final) {
      const now = this.clock || 0;
      if (!this.recentLines) this.recentLines = new Map();
      const last = this.recentLines.get(text);
      if (last !== undefined && now - last < 45) return;
      this.recentLines.set(text, now);
      if (this.recentLines.size > 80) {
        for (const [t, at] of this.recentLines) if (now - at > 45) this.recentLines.delete(t);
      }
    }
    if (this.hud) this.hud.addMessage(text, hot);
    // Every line that reaches the HUD is also heard on the net. One choke
    // point for both, so the two can never drift apart. `opts.low` marks
    // running commentary, which the audio side may skip when the net is busy.
    if (this.audio) this.audio.radio(text, hot, opts);

    // And in a multiplayer game it is one radio net, not one each. The chase
    // is run on the escapee's machine, so every line was said there and
    // nowhere else: a police player heard their own siren and silence, which
    // is most of the radio missing. The text goes out with it; a police
    // player's machine says the same words at the same moment, and never
    // sends one on, so a line cannot echo round the room.
    if (session.active && session.isHost && !opts.fromNet) {
      session.sendEvent('radio', { text, hot: hot ? 1 : 0, low: opts.low ? 1 : 0 });
    }
  }

  /**
   * A line from a set of wordings, avoiding the ones used lately for the same
   * key. See game/phrases.js. Returns the text that went out.
   */
  /**
   * A line not for you in this mode (Game.radio). Running from them: everything while nobody is after you, and only the police once
   * they are. "Especially if you're in a pursuit, it doesn't really matter about a fire ... But if you're like not in a pursuit, then all
   * the chatter."
   */
  _notMine(k, opts = {}) {
    if (opts.yours || window.__allRadio) return false;
    if (this.serviceMode) return !SERVICE_RADIO.test(k);
    if (this.soloPolice) return POLICE_SKIP.test(k);
    return !!(this.heat && this.heat.tier > 0 && POLICE_SKIP.test(k));
  }

  say(key, variants, vars = {}, hot = false, opts = {}) {
    // Not heard at all, so it neither uses a wording nor holds back the same kind of line meant for you (PoliceJobs).
    if (this._notMine(key, opts)) return null;
    // `every`: at most one line of this kind that often, whoever says it. Five
    // cars coming on duty in a minute is one "on duty" worth hearing.
    if (!this.lastSaid) this.lastSaid = {};
    if (opts.every && this.clock - (this.lastSaid[key] ?? -1e9) < opts.every) return null;
    // A routine line with no room for it is not picked at all, so it neither
    // uses up a wording nor blocks the same sentence for later. Routine lines
    // also share one gap between them, whoever says them: four units each
    // announcing their own intercept ten seconds apart was, to the player, the
    // net never shutting up.
    if (opts.low) {
      if (this.audio && !this.audio.roomForRoutine) return null;
      if (this.clock - (this.lastRoutineAt ?? -1e9) < ROUTINE_GAP) return null;
      this.lastRoutineAt = this.clock;
    }
    const text = this.phrases.pick(key, variants, vars);
    this.lastSaid[key] = this.clock;
    // The wording that was actually chosen, for callers that only learn
    // whether a line went out and not which one (Commentary._say).
    this.lastLine = text;
    this.radio(text, hot, { key, ...opts });
    return text;
  }

  /**
   * Police cars off the force's board on a job of their own: the one checking a known car (game/known.js), the one sent to a
   * car holding the traffic up (game/blocking.js), those at crashes (game/crashes.js). On the map and heard like the rest.
   */
  sideUnits() {
    const out = [];
    if (this.known && this.known.stop && this.known.stop.unit) out.push(this.known.stop.unit);
    if (this.blocking && this.blocking.unit) out.push(this.blocking.unit);
    if (this.crashes) out.push(...this.crashes.units());
    if (this.lockdown) out.push(...this.lockdown.units());
    return out;
  }

  /** Every police car a ram counts on that is not on the board: sideUnits, and the cars at a fire's cordon, which have no officer. */
  _offBoard() {
    const out = this.sideUnits();
    for (const k of (this.emergency && this.emergency.cordons) || []) {
      const v = k.v;
      if (v && !v.removed) out.push({ vehicle: v, callsign: 'unit', distanceTo: (at) => v.position.distanceTo(at) });
    }
    return out;
  }

  roadName(pos) {
    const snap = this.graph.nearestEdgeTo(pos);
    return snap && snap.edge.name ? 'on ' + snap.edge.name : 'in the city';
  }

  /**
   * The same name without its article, for the plate on the HUD: "on the M1
   * ring" is how it is said, "M1 RING" is how it is signed. Nothing within
   * 40 m means there is no road to name -- a field, or the far side of one.
   */
  roadSign(pos) {
    const snap = this.graph.nearestEdgeTo(pos, 40);
    const name = snap && snap.dist - snap.edge.width * 0.5 < 40 && snap.edge.name;
    return name ? name.replace(/^the\s+/i, '') : '';
  }

  nodeName(id) {
    const n = this.graph.nodes[id];
    return n && n.name ? n.name : 'the junction';
  }

  onBoxClosed() {
    if (this.outcome) return;
    // Fires every frame the box holds, so only announce it once per box.
    const now = performance.now();
    if (this._lastBoxCall && now - this._lastBoxCall < 12000) return;
    this._lastBoxCall = now;
    this.say('boxed', [
      'Control, they\'re boxed. Move in.',
      'Control, target boxed, close in.',
      'Control, contained, move in now.',
    ], {}, true);
  }

  /**
   * About to hit a police car hard: the moment slowed down and seen side on. "The slow-motion thing would
   * actually be insane. Like, when you are maybe about to hit a police car, it kind of goes into cinematic
   * camera, close up, side view sort of." Your car, closing on a police car at SLOW_CLOSING or more, under
   * SLOW_AHEAD seconds from touching: SLOW_FOR seconds at SLOW_SCALE speed, then once every SLOW_EVERY at
   * most. Not with other people in the game: their cars would carry on at full speed.
   * Returns the frame's time, slowed or not.
   */
  _slowMoCheck(dt) {
    const p = this.player;
    this._slowCool = Math.max(0, (this._slowCool || 0) - dt);
    if (this.slowMo) {
      const s = this.slowMo;
      s.left -= dt;
      s.age += dt;
      if (s.left <= 0 || this.outcome || this.paused) { this.slowMo = null; return dt; }
      // Another car about to meet yours, or the one it is on: it goes on, up to SLOW_MOST in all. "Especially
      // if I'm about to hit more vehicles."
      const next = this._aboutToHit(p);
      if (next && s.age + SLOW_FOR * 0.5 < SLOW_MOST) {
        if (next !== s.b) { s.b = next; s.hits++; }
        s.left = Math.max(s.left, SLOW_FOR * 0.6);
      }
      // In and out of it, not a switch.
      const t = s.age / SLOW_EASE, u = s.left / SLOW_EASE;
      const ease = Math.min(1, t, u);
      return dt * (1 - (1 - SLOW_SCALE) * ease);
    }
    if (window.__noSlowMo || !slowMoOn() || this._slowCool > 0 || !p || p.isAircraft || p.isPolice || this.outcome
      || this.paused || session.active || this.replay.playing || this.daily) return dt;
    const v = Math.hypot(p.linvel.x, p.linvel.z) > SLOW_SPEED ? this._aboutToHit(p) : null;
    if (v) {
      // A different way of looking at it each time: "it doesn't always have to be from the same angle."
      this._slowShot = ((this._slowShot || 0) + 1 + Math.floor(Math.random() * 2)) % SLOW_SHOTS;
      this.slowMo = { a: p, b: v, left: SLOW_FOR, age: 0, hits: 1, shot: this._slowShot, side: Math.random() < 0.5 ? 1 : -1 };
      this._slowCool = SLOW_EVERY;
    }
    return dt;
  }

  /** A police or civilian car your car is about to hit hard, or null. */
  _aboutToHit(p) {
    let best = null, soonest = SLOW_AHEAD;
    for (const v of this.vehicles) {
      // Civilian cars too: "make the crash camera also appear for civilian cars". (`window.__oldSlowCars`: police only.)
      if (v === p || !(v.isPolice || (v.isTraffic && !window.__oldSlowCars)) || v.removed || v.disabled || v.dormant) continue;
      // Not one on another level: "the crash camera keeps on activating when a police car is underneath" --
      // on Ashfield's motorway, a unit on the street 10 m below read as head-on across the ground.
      if (Math.abs(v.position.y - p.position.y) > 3) continue;
      const dx = v.position.x - p.position.x, dz = v.position.z - p.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 30 || d < 0.5) continue;
      const wx = p.linvel.x - v.linvel.x, wz = p.linvel.z - v.linvel.z;
      const closing = (wx * dx + wz * dz) / d;
      if (closing < SLOW_CLOSING) continue;
      const when = (d - (p.spec.dims.l + v.spec.dims.l) * 0.35) / closing;
      if (when >= soonest) continue;
      // And on course to meet, not to pass: "it keeps on activating quite a lot when I'm not gonna hit a police car." Closing fast
      // was all it asked, and a car going by a couple of metres off closes fast too. Where the two are nearest, going as they
      // are, they must be within their half widths and SLOW_MISS of each other -- and that within SLOW_AHEAD.
      const w2 = wx * wx + wz * wz, tc = w2 > 1e-6 ? Math.max(0, (dx * wx + dz * wz) / w2) : 0;
      if (Math.hypot(dx - wx * tc, dz - wz * tc) > (p.spec.dims.w + v.spec.dims.w) * 0.5 + SLOW_MISS) continue;
      soonest = when; best = v;
    }
    return best;
  }

  /**
   * The camera for it, one of SLOW_SHOTS: low and side on; down at the bumpers from ahead of your car;
   * high above the two of them; or swinging slowly round them.
   */
  _slowMoAim() {
    const s = this.slowMo;
    const { a, b, side } = s;
    const ax = a.view.position, bx = b.view.position;
    const mx = (ax.x + bx.x) / 2, my = (ax.y + bx.y) / 2, mz = (ax.z + bx.z) / 2;
    let dx = bx.x - ax.x, dz = bx.z - ax.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const cam = this.camera;
    if (s.shot === 1) {
      // Out ahead of your car and off to one side, low: the other car coming at the lens.
      cam.position.set(ax.x + dx * 4 - dz * side * 3.2, my + 0.7, ax.z + dz * 4 + dx * side * 3.2);
      cam.lookAt(ax.x, ax.y + 0.6, ax.z);
    } else if (s.shot === 2) {
      // From above, a little off the line.
      cam.position.set(mx - dz * side * 4, my + 11, mz + dx * side * 4);
      cam.lookAt(mx, my, mz);
    } else if (s.shot === 3) {
      // Going round them as it happens.
      const a0 = Math.atan2(-dz * side, dx * side) + s.age * 0.9;
      cam.position.set(mx + Math.cos(a0) * SLOW_OUT, my + 2.2, mz + Math.sin(a0) * SLOW_OUT);
      cam.lookAt(mx, my + 0.5, mz);
    } else {
      // Low and side on.
      cam.position.set(mx - dz * side * SLOW_OUT, my + 1.4, mz + dx * side * SLOW_OUT);
      cam.lookAt(mx, my + 0.5, mz);
    }
    const h = this.sim && this.sim.heightAt;
    if (h) {
      const floor = h(cam.position.x, cam.position.z, my) + 0.6;
      if (cam.position.y < floor) { cam.position.y = floor; cam.lookAt(mx, my + 0.5, mz); }
    }
    cam.up.set(0, 1, 0);
  }

  /** Start the replay, or stop the one running. */
  toggleReplay() {
    // Behind the BUSTED screen: brought to the front, from the start.
    if (this.replay.playing && !this.replay.behind) { this.replay.stop(); return; }
    if (this.replay.play()) this.hud.overlay.classList.remove('show');
  }

  /** The end of the run: arrested, or `drowned` (_checkWater). */
  onBusted(drowned = false) {
    if (this.outcome) return;
    this.outcome = 'busted';
    this.drowned = drowned;
    // The same event read from the other side of the windscreen. Chasing the
    // computer, an arrest is the thing you were trying to make happen, and
    // calling it BUSTED over a score for how long you survived would be
    // telling the winner they lost.
    if (this.runner) {
      const held = (performance.now() - this.heat.chaseStarted) / 1000;
      this.hud.showOverlay('SUSPECT DETAINED', [
        `Pursuit lasted <b>${held.toFixed(1)}s</b>`,
        `Peak heat <b>${this.heat.peak.toFixed(1)}</b>`,
        `Their damage <b>${(this.runner.vehicle.damage * 100).toFixed(0)}%</b>`,
        `Yours <b>${(this.player.damage * 100).toFixed(0)}%</b>`,
      ].join(' &nbsp;·&nbsp; '));
      this.radio('Control, one detained. All units, stand down.', true, { final: true });
      return;
    }
    this.jobs.fail();
    const run = this.score.finish();
    this.hud.showOverlay(drowned === 'sunk' ? 'YOUR BOAT SANK' : drowned ? 'ENGINE FLOODED' : 'BUSTED', [
      ...(drowned === 'sunk' ? ['The police fished you out'] : drowned ? ['You drowned'] : []),
      `Score <b>${run.score.toLocaleString()}</b>${run.newBest ? ' &nbsp;<b class="best">NEW BEST</b>' : ` &nbsp;(best ${run.best.toLocaleString()})`}`,
      `Survived <b>${this.heat.elapsed.toFixed(1)}s</b>`,
      `Peak heat <b>${this.heat.peak.toFixed(1)}</b>`,
      `Damage <b>${(this.player.damage * 100).toFixed(0)}%</b>`,
    ].join(' &nbsp;·&nbsp; '));
    if (!drowned) this.commentary.onBusted();
    this._news('busted');
    // No replay going round behind the screen: "I want it not to keep on showing the replay. I want all the police cars to be
    // busted to go back to their normal duties." The street as it is, and after BUSTED_STAND s they stand down (Game._update)
    // and drive off on their beats. V still plays it.
    if (window.__oldBustReplay) this.replay.play(true);
    else this._standDownAt = this.clock + BUSTED_STAND;
    if (!drowned) this.radio('Control, received. All units, stand down.', true, { final: true });
    else if (this.heat.value > 0) this.radio('Control, vehicle has gone to ground. All units, stand down.', true, { final: true });
    if (session.active && session.isHost) session.sendEvent('busted', drowned ? { drowned: 1 } : undefined);
  }

  /** The chase so far, for the news (Game._news): its top speed, m/s, and the police cars put out of it. */
  _chaseStats() {
    const h = this.heat, p = this.player;
    if (!(h.value > 0) || !p || p.isPolice) return;
    if (!this.chase || this.chase.started !== h.chaseStarted) this.chase = { started: h.chaseStarted, top: 0, wrecked: new Set() };
    this.chase.top = Math.max(this.chase.top, Math.abs(p.forwardSpeed));
    for (const u of this.dispatcher.units) if (u.vehicle && u.vehicle.disabled) this.chase.wrecked.add(u);
  }

  /**
   * The news after a big chase: "News report after a big chase: a short headline about the chase, with your top speed and how
   * many cars you wrecked." Three stars or more, or NEWS_AFTER s long; escaped, busted or given up. Your own chase, not the daily.
   */
  _news(how) {
    const h = this.heat, c = this.chase, p = this.player;
    if (!c || c.started !== h.chaseStarted || this.daily || this.runner || !p || p.isPolice) return;
    const secs = (performance.now() - h.chaseStarted) / 1000;
    if (h.peak < 3 && secs < NEWS_AFTER) return;
    const mins = Math.round(secs / 60);
    const long = secs >= 90 ? `${mins}-minute` : `${Math.max(10, Math.round(secs / 10) * 10)}-second`;
    const id = this.mapDef && this.mapDef.id;
    const where = id === 'wexbury' ? 'across Wexbury' : id === 'haldon' ? 'around Haldon Vale' : id === 'seaside' ? 'around Saltmouth' : 'through Ashfield';
    const lock = h.lockdown ? ' during a lockdown' : '';
    const head = how === 'busted' ? `Driver arrested after ${long} police chase ${where}${lock}`
        : `Driver escapes police after ${long} chase ${where}${lock}`;
    const n = c.wrecked.size;
    const parts = [`Top speed ${Math.round(c.top * 2.2369363)} mph`,
      n ? `${n} police car${n === 1 ? '' : 's'} wrecked` : 'no police cars wrecked',
      `${h.lockdown ? 6 : Math.floor(h.peak)} stars`];
    this.hud.news(head, parts.join(' · '));
    this.chase = null;
  }

  /**
   * You are in a car you took (game/steal.js); `old` is yours, left where it stood. Seen at it, the police know the new car at once
   * ("if the police see you switch, then like they should then know the colour and the type of your car again"), and with no stars
   * it is a car theft in front of them. Not seen, they are looking for the old one.
   */
  onCarTaken(old, v, seen) {
    const h = this.heat;
    if (seen) {
      this.known.seenAs();
      if (h.value <= 0) h.bump(1, 'stealing a car');
      else {
        this.say('swapSeen', [
          (x) => 'Control, all units, suspect has switched vehicles. Units have eyes on the new car.',
          (x) => 'Control, all units be advised, suspect has changed vehicles. Stay with them.',
        ], {}, true, { force: true });
      }
      this.hud.toast('Car taken · the police saw you', 'warn');
    } else {
      this.hud.toast(h.value > 0 ? 'Car taken · the police do not know this one' : 'Car taken · the owner will report it', 'good');
    }
  }

  /** A unit has had a good look at the car you took, or seen it driven like the getaway car (Dispatcher, RECOGNISE_*). */
  onSwapRecognised(u) {
    this.say('swapKnown', [
      (x) => `Control, ${x.cs}. That's our suspect. They've switched vehicles. All units.`,
      (x) => `Control, ${x.cs}. Eyes on the suspect, they're in a different car now.`,
    ], { cs: u.callsign || 'unit' }, true, { force: true });
    this.hud.toast('Spotted · they know this car now', 'warn');
  }

  /**
   * You got away. Which is not the end of anything.
   *
   * This used to drop the same full-screen curtain as being arrested, with
   * "press R to run again" on it -- so the reward for a good escape was having
   * the game taken away from you. Getting away means the heat is clear and you
   * are still sitting in a car in the middle of a town: the run carries on,
   * the banner says so for a few seconds, and the force goes back to what it
   * was doing before you turned up. Being arrested is still an ending, because
   * that one genuinely is.
   */
  onEscaped() {
    if (this.outcome) return;
    // heat.elapsed reads zero the moment the value hits zero, which is exactly
    // when this is called, so take the time from the start of the chase.
    const held = (performance.now() - this.heat.chaseStarted) / 1000;
    // Coins for getting away (game/coins.js): not for stars you typed, the daily, or chasing the computer.
    const p = this.player;
    const coins = !this.runner && !this.daily && !this.openWorld && p && !p.isPolice && !this.score.frozen
      ? escapeCoins(Math.max(this.heat.peak, this.score.chasePeak || 0), !!this.heat.lockdown) : 0;
    const app = inApp();
    if (coins && app) addCoins(coins);
    this.hud.flash(this.runner ? 'SUSPECT LOST' : 'ESCAPED', [
      this.runner ? `Pursued for <b>${held.toFixed(1)}s</b>` : `Evaded for <b>${held.toFixed(1)}s</b>`,
      ...(coins ? [app ? `+<b>${coins}</b> coins` : `${coins} coins in the app`] : []),
      `Peak heat <b>${this.heat.peak.toFixed(1)}</b>`,
      this.runner ? 'They got away' : 'They have lost you',
      'V to watch it again',
    ].join(' &nbsp;·&nbsp; '));
    this.say('escaped', [
      'Control, no further contact. Resume patrol.',
      'Control, we\'ve lost them. Units stand down.',
      'Control, nothing further. Back to patrol.',
    ], {}, true);
    this.score.onEscaped(this.heat.peak);
    this._news('escaped');
    if (session.active && session.isHost) session.sendEvent('escaped');
    this.dispatcher.standDown();
    this.heat.reset();
  }

  /**
   * Skip to the wanted level you want to look at.
   *
   * Five stars is ten minutes of clean driving away, which is a long time to
   * wait every time you want to see what five stars does. **Type FIVE** and
   * you are there.
   *
   * Typed, not pressed, because a key that hands out the whole force is not
   * something to leave one thumb away from a real run -- and those four
   * letters are the only number word whose letters are all unbound. F, I, V, E
   * drive nothing; O is fine but N mutes, R rights the car, H is the help.
   *
   * The number keys 0 to 5 set that level outright, top row or keypad. They
   * used to need the debug telemetry up (F3) first; "if I type in any number up
   * to 5 on the keyboard, make it then that wanted level." Nothing else is on
   * the digits, and like FIVE it stops the run scoring, so it is a way to look
   * at a level and not a way to a high score.
   *
   * In a multiplayer game this is the escapee's to do: the chase runs on their
   * machine and a police player's copy of the heat is told to it, so setting
   * it here would be overwritten on the next packet anyway.
   */
  _wantedShortcut(i) {
    let want = null;
    for (let n = 1; n <= 5; n++) {
      if (i.tapped(`Digit${n}`) || i.tapped(`Numpad${n}`)) want = n;
    }
    // And the rest as words, the way `five` is: "when I type in the 1 to
    // level, I want like 4, 1, 2, doesn't work." Only five was ever a word.
    const WORDS = ['one', 'two', 'three', 'four', 'five'];
    for (let n = 0; n < WORDS.length; n++) {
      if (i.typed(WORDS[n])) want = n + 1;
    }
    // Six only as a word: "Add a way to skip to level 6 for testing ... make it so I have to type in 6, but on the actual
    // keyboard instead of just the number key." Straight to the lockdown, with the helicopter, as five does.
    if (i.typed('six')) want = 6;
    if (want === null) return;
    // Being the police on your own: the stars are the suspect's (Suspects.wanted), so that is what goes up (Suspects.raise).
    if (this.openWorld && this.player && this.player.isPolice && (!session.active || (this.netOpen && session.isHost))) {
      if (this.score) this.score.freeze();
      const n = Math.min(want, 5);
      this.hud.toast(this.suspects.raise(n) ? `SUSPECT: ${'★'.repeat(n)} · NO SCORE` : 'NO PURSUIT TO RAISE');
      return;
    }
    // Nobody to be wanted: the stars went on the host, whatever they were driving, and the police came for their fire engine.
    if (this.netOpen) { this.hud.toast('NOBODY IS WANTED IN THIS GAME'); return; }
    if (want === 6) {
      if (this.heat.lockdown || session.lockdown) return;
      // In multiplayer, asked of the machine that runs the chase, like the other levels; it comes back with the world update.
      this._askWanted(6, true);
      return;
    }
    // Up, never down: no 0, and no level below the one you are at. "My friend turned it down ... to 0,
    // because he was about to die ... we just started spamming the buttons ... I don't want to be able to
    // change the wanted level down in any way. So I can go up 1, 2, 3, but I can't go back to 2."
    const now = Math.floor(session.active && !session.isHost ? (session.heat || 0) : this.heat.value);
    if (want <= now && !(want === 5 && this.heliGrounded)) return;

    // A police player's copy of the heat is told to it by the escapee, so
    // setting it here would last until the next packet. Send it instead and
    // let the machine that owns the chase do it -- the answer comes back the
    // ordinary way, in the world update, and everybody sees the same stars.
    // Five with the helicopter: "when I press the number 5, make it so it summons the helicopter as well, like a proper number 5".
    this._askWanted(want, want === 5);
  }

  /**
   * Type `st`: save what the police near you have been doing.
   *
   * "Add a key I can press when I see police stuck, so it records what they
   * were doing and you can see it." Every rig built to catch a unit stuck
   * between houses came back clean, so this takes it from a real game: each
   * unit keeps the last twelve seconds of what it did and why (Officer._record),
   * and this writes those out for every unit within 250 m of you -- and any
   * that has been nearly still for three seconds anywhere -- with the buildings
   * and trees round each one and the plan it was following, as a .json file
   * the browser saves. Nothing is sent anywhere.
   *
   * Only where the force is run: a police player in someone else's game has no
   * officers on their machine to ask.
   */
  /** A plane coming down now, in front of you: as PlaneCrash would pick, whatever the odds. */
  _planeNow() {
    const em = this.emergency, pc = this.planeCrash;
    if (session.active) { this.hud.toast('NO PLANE CRASH IN A SHARED GAME'); return; }
    if (this.daily) { this.hud.toast('NO PLANE CRASH IN THE DAILY'); return; }
    if (!em || !pc || pc.flight) return;
    // Whatever is burning put out first, and the last wreck taken away.
    if (em.fire) { for (const c of em.fire.cells.values()) { c.burning = false; c.heat = 0; } em._fireUpdate(0); }
    em._clearWreck();
    window.__planeNow = true;
    pc.wait = 0;
    this.hud.toast('PLANE');
  }

  _trainCrashNow() {
    const em = this.emergency;
    if (session.active && !session.isHost) { this.hud.toast('TRAIN CRASH: ONLY ON THE HOST'); return; }
    if (this.daily) { this.hud.toast('NO TRAIN CRASH IN THE DAILY'); return; }
    if (!em || !(this.world.__map && this.world.__map.railway)) { this.hud.toast('NO RAILWAY ON THIS MAP'); return; }
    // Whatever is burning put out first, and the last wreck taken away.
    if (em.fire) { for (const c of em.fire.cells.values()) { c.burning = false; c.heat = 0; } em._fireUpdate(0); }
    em._clearWreck();
    // Off the rails at a crossing in view (game/derail.js); with none in view, the old one out of sight.
    if (this.derail && this.derail.now()) { this.hud.toast('TRAIN CRASH'); return; }
    if (!em.startTrainCrash(true)) { this.hud.toast('NO CROSSING NEAR'); return; }
    em.fire.reportAt = 0.5;
    this.hud.toast('TRAIN CRASH');
  }

  /**
   * Put a wanted level where it has been asked for, from whichever machine
   * asked. Shared by the typed shortcut and by the H that follows it.
   */
  _askWanted(want, air) {
    if (session.active && !session.isHost) {
      session.sendEvent('heat', { want, air });
      this.hud.toast(want >= 6 ? 'REQUESTED: LOCKDOWN' : want > 0 ? `REQUESTED: ${'★'.repeat(want)}` : 'REQUESTED: CLEAR');
      return;
    }
    this._setWanted(want, air);
  }

  /**
   * Put the wanted level where it has been asked for, and stop the run
   * scoring. Shared by the shortcut and by a police player's request.
   */
  _setWanted(want, air = false) {
    const six = want >= 6;
    want = clamp(want, 0, 5);
    // Setting your own wanted level is worth about sixty points a second at
    // five stars, so the run stops scoring the moment it is used -- including
    // when a police player asked for it, since it is the same free stars.
    // Anything earned up to here stands.
    if (this.score) this.score.freeze();
    // Asked-for stars ground the helicopter for the rest of the run -- see
    // Helicopter.wanted. The shortcut exists to test the chase, and the chase
    // being tested is usually the one on the roads.
    //
    // Unless it is all five, which bring it.
    this.heliGrounded = want > 0 && !air;

    if (want <= 0) {
      this.heat.reset();
      this.dispatcher.standDown();
      this.hud.toast('WANTED: CLEAR · NO SCORE');
      return;
    }
    // Through bump() for the first star, so the chase starts properly -- the
    // dispatcher is told where you are, the radio calls it in -- and then
    // straight to the number asked for.
    if (this.heat.value <= 0) this.heat.bump(1, 'a request from the control room');
    this.heat.value = want;
    this.heat.peak = Math.max(this.heat.peak, want);
    if (six) {
      // Straight into the lockdown (Lockdown.start), where it may happen: not in the daily, a runner or open world.
      if (!this.lockdown._allowed(true)) { this.hud.toast('NO LOCKDOWN HERE · ★★★★★ · NO SCORE'); return; }
      this.lockdown.start();
      return;
    }
    this.hud.toast(`WANTED: ${'★'.repeat(want)} · NO SCORE${air ? '' : ' · NO AIR'}`);
  }

  /**
   * Whether this machine may start the run again. There is one chase, and it
   * is the escapee's: a police player's copy restarting on its own would only
   * walk away from everybody else's. Read by the overlay and by the phone's
   * RUN AGAIN button, so neither offers something that would do nothing.
   */
  get canRestart() { return !(session.active && !session.isHost); }

  restart() {
    if (session.active && session.isHost) session.sendEvent('restart');
    this.outcome = null;
    this._standDownAt = undefined;
    this.drowned = false;
    this.score.reset();
    this.hud.hideOverlay();
    this.heat.reset();
    this.dispatcher.reset();
    this.roadblocks.reset();
    this.traffic.clear();
    this.suspects.reset();
    this.known.reset();
    this.blocking.reset();
    this.crashes.reset();
    this.crashes.clearRecord();
    // The pavement clock too: carried over, a new game began with a pavement chase from the last one's driving.
    this._paveFor = 0;
    // In a boat (game/boats.js): back in the car you left to take it, as you started. It was a new car of the menu's kind, a Runner's
    // for the fire crew, or the police boat itself put on the road. `window.__oldBoatRestart` for that.
    const own = this.steal.own;
    if (this.player.spec && this.player.spec.boat && own && !own.removed && !own.destroyed && !window.__oldBoatRestart) {
      this.steal.left = this.steal.left.filter((v) => v !== own);
      this.player = own;
    }
    this.steal.reset();
    this.jobs.reset();
    // In a car you took (game/steal.js): your own back, as you started.
    if (this.player.spec && this.player.spec.stolen) {
      const was = this.player, car = SPECS[chosenCar()] ? chosenCar() : 'runner';
      this.player = this.createVehicle(car, car, this.startPlace.position, this.startPlace.heading, {});
      this.player.lampPhase = was.lampPhase;
      this.removeVehicle(was);
    }
    // The boats back on their moorings (game/boats.js).
    if (this.boats) this.boats.reset();
    if (this.cornered) this.cornered.reset();
    this.lockdown.reset();
    // The fire and whoever was trapped gone, everybody home: a run lost to the TRAPPED or PATIENT gauge (game/servicemode.js) starts clean.
    if (this.emergency && this.emergency.reset && !this.emergency.mirror) this.emergency.reset();
    if (this.burnout) this.burnout.reset();
    if (this.service) this.service.reset();
    if (this.vehicleLimit > MAX_VEHICLES) this.vehicleLimit = MAX_VEHICLES;
    this.helicopter.reset();
    this.heliGrounded = false;
    this.props.reset();
    if (this.parkedCars) this.parkedCars.reset();
    this.signals.reset();
    this.commentary.reset();
    this.replay.reset();
    this.player.repair();
    this.player.teleport(this.startPlace.position, this.startPlace.heading);
    this.skids.clear();
    this.hud.clearMessages();
    this.camera3.snapTo(this.player);
    this.say('routine', [
      'Control, all units, routine patrol.',
      'Control, all quiet. Routine patrol.',
      'Control, nothing outstanding.',
    ]);
    // R in the daily challenge: the same run from the top.
    if (this.daily) this.daily.begin();
  }

  // =================================================================== loop

  _loop = (now) => {
    requestAnimationFrame(this._loop);
    // The window's size, every frame, not only when it says it changed: opened as an app, it goes full screen after the page has
    // started, and the resize it reports can carry the old size -- "when I first load into the app for a bit, it's all like
    // squashed and elongated ... and then it kind of fixes itself." Two numbers compared: nothing, unless they differ.
    if (window.innerWidth !== this._sizedW || window.innerHeight !== this._sizedH) this._resize();

    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.25) dt = 0.25;      // after a tab switch, do not simulate the gap
    // And never backwards. Frame timestamps are meant to be monotonic, so
    // this should not happen -- but a negative dt does not just stall the
    // game, it runs it in reverse: everything that counts down counts up
    // instead, and the first sign of it is a fuel tank with eighteen billion
    // seconds in it.
    if (!(dt > 0)) dt = 0;
    // Looking round, from the right stick or the right mouse button: see Input.sampleLook.
    if (this.player && !this.paused) {
      const look = this.input.sampleLook(dt, !!this.player.isAircraft);
      if (look.reset) this.camera3.resetSwing();
      else if (look.yaw || look.pitch) this.camera3.swing(-look.yaw, look.pitch);
    }
    // A big hit about to happen, slowed down and seen from the side: see _slowMoCheck.
    dt = this._slowMoCheck(dt);

    this._trackPerformance(dt);
    this._handleKeys();
    this.touch.frame();
    // A paused game runs no frames, so the engine note would otherwise hang on
    // whatever chord it was left holding: see Audio.setHeld.
    if (this.audio) this.audio.setHeld(this.paused);
    if (this.pauseMenu) this.pauseMenu.frame();

    // The picture is drawn even if the simulation fell over.
    //
    // _render used to sit after a bare _update, so anything that threw inside
    // the frame took the drawing with it -- and because the loop reschedules
    // at the top, it threw again on the next frame and every frame after.
    // What that looks like is not a crash: it is a game that keeps running,
    // keeps taking input and never redraws. "I have to press pause and then
    // unpause and it would update its position, but then still be frozen on
    // frame" -- pausing skips the update, so the one thing that still worked
    // got a turn.
    //
    // It was a police player joining in the helicopter, on their own machine
    // only, and it took a report to find because nothing anywhere said a word.
    // So now it says so: the frame still draws, and the error is surfaced
    // rather than swallowed.
    // Watching the replay, the game holds still: nothing is simulated to play it (game/replay.js).
    const replaying = this.replay.playing && this.replay.advance(dt);
    // Never held in a shared game: the others are still playing, and a car that sends nothing is taken off their screens after
    // five seconds (Session.prune). "When you're on multiplayer, you go into the customization menu. It makes your car vanish."
    if ((!this.paused || (session.active && !window.__oldNetPause)) && !replaying) {
      try {
        this._update(dt);
      } catch (e) {
        this._updateBroke(e);
      }
      if (!this.outcome) this.replay.record(dt);
      this.dents.update(session.active, dt);
    }

    this._render(dt);
    this.input.endFrame();
  };

  /**
   * Something threw inside the simulation. Say so, once, and carry on drawing.
   *
   * Deliberately not silent and deliberately not a hundred toasts: the first
   * one goes on screen and to the console, and after that it counts them, so
   * a repeating fault is visible in the debug readout without burying the
   * console it needs to be diagnosed from.
   */
  _updateBroke(e) {
    this.updateErrors = (this.updateErrors || 0) + 1;
    if (this.updateErrors === 1) {
      this.updateError = String((e && e.message) || e);
      // eslint-disable-next-line no-console
      console.error('[update]', e);
      if (this.hud) this.hud.toast('SIMULATION ERROR');
    } else if (this.updateErrors % 300 === 0) {
      // eslint-disable-next-line no-console
      console.error(`[update] still failing (${this.updateErrors})`, e);
    }
  }

  /**
   * Which cars' springs and tyres are worked out every other substep: the computer's, nowhere near a person's car or the
   * camera. At five stars two dozen cars' were 8 of the 24 ms a frame (tests/simcost.js), and nobody can tell one sixtieth of a
   * second from a hundred-and-twentieth at HALF_FROM. Not one that has just been hit, or is off its wheels.
   */
  _pickHalf() {
    const c = this.camera.position, off = window.__noHalf;
    const people = this.vehicles.filter((v) => v === this.player || v.remote || v.humanDriven);
    for (const v of this.vehicles) {
      const p = v.position;
      v._half = !off && v !== this.player && !v.remote && !v.humanDriven && !v.dormant && v.grounded === 4 && !(v._knocked > 0)
        && Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) > HALF_FROM
        && people.every((o) => Math.hypot(p.x - o.position.x, p.z - o.position.z) > HALF_FROM);
    }
  }

  /**
   * Run the simulation without waiting on the render loop. Used by the
   * handling tests; `controls` is applied to the player for the whole run.
   */
  stepHeadless(seconds, controls = null, dt = 1 / 60) {
    const prev = this.forceControls;
    if (controls) this.forceControls = controls;
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this._update(dt);
    this.forceControls = prev;
    return this.telemetry();
  }

  telemetry() {
    const p = this.player;
    return {
      kmh: +(p.speed * 3.6).toFixed(1),
      fwd: +p.forwardSpeed.toFixed(2),
      y: +p.position.y.toFixed(3),
      grounded: p.grounded,
      gear: p.gear,
      rpm: Math.round(p.rpm),
      bodySlipDeg: +(p.slipAngleBody * 57.2958).toFixed(1),
      yawRate: +p.yawRate.toFixed(3),
      loads: p.wheels.map((w) => Math.round(w.load)),
      slip: p.wheels.map((w) => +w.slip.toFixed(2)),
      damage: +p.damage.toFixed(3),
      heat: +this.heat.value.toFixed(2),
      units: this.dispatcher.units.length,
    };
  }

  _handleKeys() {
    const i = this.input;
    // A pad button that acts like a key press becomes one here, before any of
    // them are read.
    i.pollPad();
    if (i.tapped('KeyM')) {
      // Back to map select. Rebuilding a whole world in place means tearing
      // down the physics world, the scene and every cached geometry; a reload
      // does the same job and cannot leak.
      sessionStorage.removeItem('pc.map');
      window.location.reload();
      return;
    }
    if (i.tapped('KeyP')) this.paused = !this.paused;
    // E in the garage bay: the next colour (Garage.canSpray, Game.respray).
    if (i.tapped('KeyE') && this.canRespray) this.respray(((this.player.paint || 0) + 1) % SPRAY_COLOURS.length);
    if (i.tapped('KeyH')) this.hud.toggleHelp();
    // In a replay, C goes round the replay's own views as well: see Replay.cycleView.
    if (i.tapped('KeyC')) {
      if (this.replay.playing && !this.replay.behind) this.replay.cycleView();
      else this.camera3.cycle();
    }
    // The last ten seconds again: V to watch, V again to stop. See game/replay.js.
    if (i.tapped('KeyV')) this.toggleReplay();
    // Lights and siren on your own police car. "Can we add on the phone like
    // a tiny button at the side named sirens, and it can turn off and on the
    // sirens ... and on keyboard ... Is Q a good key?" Q is bound to nothing,
    // sits by WASD, and no typed shortcut (five, train, yiyi) has one in it.
    // The phone's SIRENS button presses it (core/touch.js).
    const me = this.player;
    // F, not in a police car: take the car you are stopped beside (game/steal.js). "Yeah, swap cars to lose them."
    // A getaway job's pickup first (game/jobs.js), when you are stopped at it.
    if (me && i.tapped('KeyF') && !this.jobs.press()) this.steal.press();
    // Giving up with your hazards (Q, at one or two stars) is gone: "Remove being able to give up and like turn on your hazards."
    if (me && (me.isService || me.isBoat === 'fire') && !me.isPolice && i.tapped('KeyQ') && !this.outcome) {
      me.sirenOn = !me.sirenOn;
      this.hud.toast(me.sirenOn ? 'SIRENS ON' : 'SIRENS OFF');
    }
    if (me && me.isPolice && !me.isAircraft) {
      // Switched on for you when somebody becomes wanted, as the lights always
      // were in a multiplayer chase; from then on Q has the last word.
      const hot = this.heat.tier > 0;
      if (hot && !this._sirenWasHot) me.sirenOn = true;
      this._sirenWasHot = hot;
      if (i.tapped('KeyQ') && !this.outcome) {
        me.sirenOn = !me.sirenOn;
        this.hud.toast(me.sirenOn ? 'SIRENS ON' : 'SIRENS OFF');
      }
    }
    // N, not M: M is the menu, and was checked first, so muting could never happen.
    // Not the N of `train` (_trainCrashNow).
    // (tapped() uses the tap up: asked once.)
    const nKey = i.tapped('KeyN'), ofTrain = nKey && i.word.endsWith('train');
    if ((nKey || i.tapped('Mute')) && this.audio && !ofTrain) {
      // Said out loud on screen, not just written to the radio log -- the log
      // is hidden now, so muting was a key press with no visible answer at
      // all, and a mute you cannot see is indistinguishable from one that did
      // not work: "I have to turn the sound off on the keyboard, and it
      // doesn't seem to work."
      const muted = this.audio.toggleMute();
      this.radio(muted ? '[sound] muted' : '[sound] on');
      this.hud.toast(muted ? 'SOUND OFF' : 'SOUND ON');
    }
    if (i.tapped('F3')) {
      this.debug = !this.debug;
      this.debugEl.style.display = this.debug ? 'block' : 'none';
    }
    // Up only, and not in the daily challenge: see _wantedShortcut.
    if (!this.daily) this._wantedShortcut(i);
    // `st` (the police report) and `log` (the driving log) are gone: "Remember the log and st? Remove them because you don't need to do
    // them anymore."
    // The plane (game/planecrash.js): `yiyi`. It was `plane`, "pretty hard, and it pops up pause menu and stuff" (the P); Y and I do
    // nothing else: "Y doesn't do anything, does it? So maybe YI. Do that twice."
    if (i.typed('yiyi')) this._planeNow();
    // "When I type train, can you make it so it just instant spawns the train crash?" (Not the R of it: that would hop the car.)
    if (i.typed('train')) this._trainCrashNow();
    if (i.tapped('KeyR') && !i.word.endsWith('tr')) {
      // Starting again is the escapee's call: there is one chase, and a police
      // player restarting their own copy of it would only desynchronise them.
      // Righting an upside-down car is still theirs to do.
      const guest = session.active && !session.isHost;
      // The host's R resets everybody else's car too, game over or not (_netResetMine).
      if (!this.outcome && session.active && session.isHost) session.sendEvent('reset');
      if (this.outcome) { if (!guest) this.restart(); }
      // Aground in a boat, the way back offered (game/boats.js): "a thing pops up saying respawn".
      else if (this.boats && this.boats.offer && this.boats.respawn()) { /* back at its mooring */ }
      else if ((this.player.flippedFor > 0.3 || this.player.speed < 2)
        // Not in mid-air: "make it so you can't reset your car in midair".
        // At the top of a jump, or tumbling off the quarry, it was a way to
        // stop dead and drop straight down upright.
        && (!this.player.resting || this.player.resting())) {
        // Flip upright in place rather than teleporting across the map.
        _v.copy(this.player.position); _v.y += 1.4;
        this.player.teleport(_v, Math.atan2(this.player.forward.x, this.player.forward.z));
      }
    }
  }

  // ============================================================ multiplayer

  /**
   * One frame of network play: move everyone else's cars, act on what the
   * host has announced, and send this client's own.
   */
  _netUpdate(dt) {
    this._netRoster();
    this._netApplyCars(dt);
    this._netReportHit();
    this._netHandleEvents();
    if (session.dueToSend()) this._netSend();
    // Say so while it is trying to get back, rather than freezing silently
    // and then announcing the game is over.
    if (session.reconnecting !== this._netWas) {
      this._netWas = session.reconnecting;
      if (session.reconnecting) this.hud.toast('CONNECTION LOST — RECONNECTING');
      else if (this._netWas === false && this._netEverLost) this.hud.toast('RECONNECTED');
      if (session.reconnecting) this._netEverLost = true;
    }
    if (session.closed && !this.netOver) {
      this.netOver = true;
      this.hud.showOverlay('GAME OVER', session.error || 'The game ended.', { canRestart: false });
    }
  }

  /**
   * Draw another player's helicopter.
   *
   * Interpolated toward the packet rather than snapped to it, the same as the
   * cars are, because at thirty packets a second and a hundred and fifty
   * km/h the raw positions are three metres apart.
   */
  _netRemoteAir(car, dt) {
    if (!this.netAir) this.netAir = new Map();
    let a = this.netAir.get(car.id);
    if (!a) {
      a = { view: null, pos: new THREE.Vector3(car.x, car.y, car.z), quat: new THREE.Quaternion(), rotor: 0 };
      this.netAir.set(car.id, a);
      loadHelicopterModel().then((m) => {
        a.view = buildImportedHelicopter(m) || buildHelicopterMesh();
        this.scene.add(a.view);
      });
    }
    _markAt.set(car.x, car.y, car.z);
    a.pos.lerp(_markAt, 1 - Math.exp(-11 * dt));
    _qN.set(car.qx, car.qy, car.qz, car.qw);
    a.quat.slerp(_qN, 1 - Math.exp(-11 * dt));
    a.rotor += dt * 34;
    this._netAirParked(a, car, dt);
    if (a.view) {
      a.view.position.copy(a.pos);
      a.view.quaternion.copy(a.quat);
      this._netAirWreck(a, car, dt);
      const ud = a.view.userData;
      if (ud.main && !a.wreck) ud.main.rotation[ud.mainAxis || 'z'] = a.rotor;
      if (ud.tail && !a.wreck) ud.tail.rotation[ud.tailAxis || 'y'] = a.rotor * 1.7;
    }
  }

  /**
   * Somebody else's helicopter in pieces, here as well. "When the helicopter crashes and breaks into
   * pieces, I want it to show the same on their screen. It doesn't have to show the same position of
   * pieces, but I need to show it's broken." The pilot's own break-up (FlyingHelicopter._shed and
   * _updateParts) run on a stand-in with what the packets say, so the rotor goes up and away and the
   * skids drop off, landing wherever they land here; put back when it is flying again.
   */
  _netAirWreck(a, car, dt) {
    const broken = (car.flags & FLAG.WRECK) !== 0;
    if (broken && !a.wreck) {
      const q = a.quat;
      a.wreck = {
        view: a.view, game: this, position: a.pos, quaternion: q, roll: 0,
        yaw: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)),
        linvel: new THREE.Vector3(car.vx || 0, car.vy || 0, car.vz || 0),
        left: new THREE.Vector3(1, 0, 0).applyQuaternion(q),
      };
      FlyingHelicopter.prototype._shed.call(a.wreck);
    } else if (!broken && a.wreck) {
      FlyingHelicopter.prototype._restoreParts.call(a.wreck);
      a.wreck = null;
    }
    if (a.wreck) FlyingHelicopter.prototype._updateParts.call(a.wreck, dt);
  }

  /**
   * Somebody else's helicopter, landed, is something you can drive into.
   *
   * "Make sure that in multiplayer people can crash into the helicopter like
   * when it's landed." The pilot's own game gives a landed aircraft a static
   * box (FlyingHelicopter._parkedCollider), but everybody else only ever drew
   * it: on their screens a parked helicopter was a picture a car went
   * straight through. So here too, once it has sat still for AIR_PARK_AFTER
   * seconds -- the packets do not say "landed", but an aircraft that is not
   * moving is either on something or about to be -- there is the same box
   * where it is, gone again the moment it moves.
   */
  _netAirParked(a, car, dt) {
    const at = { x: car.x, y: car.y, z: car.z };
    const moved = a.lastAt ? Math.hypot(at.x - a.lastAt.x, at.y - a.lastAt.y, at.z - a.lastAt.z) : 0;
    a.lastAt = at;
    const still = dt > 0 && moved / dt < 0.6;
    a.stillFor = still ? (a.stillFor || 0) + dt : 0;
    if (a.parked && (!still || Math.hypot(at.x - a.parkedAt.x, at.y - a.parkedAt.y, at.z - a.parkedAt.z) > 0.5)) {
      this.world.removeRigidBody(a.parked);
      a.parked = null;
    }
    if (!a.parked && a.stillFor > AIR_PARK_AFTER) {
      const yaw = 2 * Math.atan2(car.qy, car.qw);
      const d = AIR_DIMS;
      a.parked = addStaticBox(this.world, at.x, at.y + d.h * 0.45, at.z,
        d.w * 0.5, d.h * 0.45, d.l * 0.5, GROUP.BUILDING, yaw);
      a.parkedAt = at;
    }
  }

  /** Take a departed player's helicopter out of the sky. */
  _netDropAir(id) {
    const a = this.netAir && this.netAir.get(id);
    if (!a) return;
    if (a.parked) { this.world.removeRigidBody(a.parked); a.parked = null; }
    // Its pieces are loose in the scene: back on it, and gone with it.
    if (a.wreck) { FlyingHelicopter.prototype._restoreParts.call(a.wreck); a.wreck = null; }
    if (a.view) this.scene.remove(a.view);
    this.netAir.delete(id);
  }

  /**
   * Who has come and gone.
   *
   * The player list arrives with every join and every goodbye and was only
   * ever read to place cars, so the game filled up and emptied out in
   * silence: somebody joined your chase and the only sign was another car
   * appearing somewhere behind you.
   *
   * The names come off the wire, so they are cut short and stripped of
   * anything that would be read as markup before they go anywhere near the
   * radio log.
   */
  _netRoster() {
    const now = (session.players || []).map((p) => ({ id: p.id, name: p.name, role: p.role }));
    const before = this._netRosterWas;
    this._netRosterWas = now;
    if (!before) return;                      // first sight of the list

    const nameOf = (p) => String(p.name || 'Unit').replace(/[<>&]/g, '').slice(0, 16) || 'Unit';
    for (const p of now) {
      if (before.some((q) => q.id === p.id)) continue;
      if (p.id === session.id) continue;      // ourselves, on the way in
      this.hud.addMessage(`[net] ${nameOf(p)} joined${session.depts[p.id] ? ` as ${NET_DEPT_NAME[session.depts[p.id]]}` : ''}`);
      this.hud.toast(`${nameOf(p).toUpperCase()} JOINED`);
    }
    for (const p of before) {
      if (now.some((q) => q.id === p.id)) continue;
      this.hud.addMessage(`[net] ${nameOf(p)} left`);
      this.hud.toast(`${nameOf(p).toUpperCase()} LEFT`);
    }
  }

  /**
   * Create, move and retire the cars this client does not own.
   *
   * They are followed along the line the packets describe (see
   * _netDriveRemote), slightly behind the newest one so that line can be
   * interpolated rather than guessed at. Police cars among them are
   * also registered with
   * the dispatcher, which is what makes the siren, the radar blips and -- on
   * the escapee's machine -- the arrest work without knowing about any of this.
   */
  _netApplyCars(dt) {
    if (!this.netCars) { this.netCars = new Map(); this.netUnits = new Map(); }
    const seen = new Set();
    // Sampled around this machine's own car: the cars near it are the ones
    // worth guessing about. See Session.sample.
    for (const car of session.sample(this.player.position)) {
      if (car.id === session.id) continue;                 // our own, echoed
      seen.add(car.id);
      // Somebody else's helicopter. Not a vehicle: no collider, no wheels and
      // nothing for the dispatcher to send anywhere, so it is drawn and
      // nothing more.
      if (car.kind === 'helicopter') { this._netRemoteAir(car, dt); continue; }
      let v = this.netCars.get(car.id);
      // And should an id ever come back as a different car, the old one goes rather than wearing the
      // new one's position.
      // A car taken from the traffic for one of the same kind in another colour, too (game/steal.js colourKey).
      if (v && (v.specKey !== car.kind || v.isPolice !== ((car.flags & FLAG.POLICE) !== 0) || String(car.colour ?? 0) !== String(v.colourKey ?? 0))) {
        this.netCars.delete(car.id);
        const old = this.netUnits.get(car.id);
        if (old) {
          const i = this.dispatcher.units.indexOf(old);
          if (i >= 0) this.dispatcher.units.splice(i, 1);
          this.netUnits.delete(car.id);
        }
        if (this.netSuspect === v) this.netSuspect = null;
        this.removeVehicle(v);
        v = null;
      }
      // Somebody afloat (game/boats.js): a boat, the one moored here that they took put away.
      if (!v && BOAT_KINDS.has(car.kind)) {
        v = this.boats ? this.boats.remoteBoat(car, (car.flags & FLAG.POLICE) !== 0) : null;
        // No boats here (an older page): not drawn. It is no car either, and making one of it stopped the game.
        if (!v) continue;
        v.netId = car.id;
        v.colourKey = car.colour ?? 0;
        this.netCars.set(car.id, v);
        if (v.isPolice && !String(car.id).startsWith(SCENE_ID)) {
          const unit = new RemoteUnit(v, car.id);
          this.netUnits.set(car.id, unit);
          this.dispatcher.units.push(unit);
        }
      }
      if (!v) {
        const police = (car.flags & FLAG.POLICE) !== 0;
        v = this.createVehicle(car.kind, car.kind, { x: car.x, y: car.y, z: car.z }, 0, {
          police, unmarked: (car.flags & FLAG.UNMARKED) !== 0, remote: true,
          // Traffic: its colour from its id, as on the machine that made it; a car taken from the traffic, from the id it had.
          paint: SPECS[car.kind] && SPECS[car.kind].traffic
            ? trafficPaint(car.colour ? String(car.colour) : String(car.id).slice(AI_ID.length + 1)) : undefined,
        });
        v.lampPhase = this.rng();
        v.netId = car.id;
        v.colourKey = car.colour ?? 0;
        // The host's ambulance and fire engines (game/emergency.js mirrorUpdate): their lamps, and an engine's roof cannon.
        if (car.kind === 'ambulance' || car.kind === 'fireengine') {
          v.isService = car.kind;
          if (car.kind === 'fireengine') v.cannon = addCannon(v);
        }
        this.netCars.set(car.id, v);
        // (Not the police at an ambulance's crash scene: parked there, no unit of anybody's.)
        if (police && !String(car.id).startsWith(SCENE_ID)) {
          const unit = new RemoteUnit(v, car.id);
          this.netUnits.set(car.id, unit);
          this.dispatcher.units.push(unit);
        }
      }
      this._netDriveRemote(v, car, dt);
      // Another player's respray, on their car here too; and on a car they got out of (game/steal.js), '#l'.
      const theirs = !String(car.id).startsWith(AI_ID) || String(car.id).startsWith(AI_ID + 'l') || String(car.id).startsWith(SCENE_ID);
      if ((car.paint || 0) !== (v.paint || 0) && theirs) this.paintCar(v, car.paint);
      // And what they have fitted from the shop (game/cosmetics.js).
      if ((car.looks || 0) !== (v.looksShown || 0) && theirs) { v.looksShown = car.looks || 0; dressCar(v, v.looksShown); }
      // A fleeing civilian's wanted level, for the size of its ring (Game._netCivilians).
      v.suspectLevel = Math.abs(car.level || 0);
      v.suspectKnown = (car.level || 0) >= 0;
      if (!v.netVel) v.netVel = new THREE.Vector3();
      v.netVel.set(car.vx, car.vy, car.vz);
      v.damage = car.damage;
      v.disabled = (car.flags & FLAG.DISABLED) !== 0;
      v.blipFor = (car.flags & FLAG.BLIP) !== 0 ? 0.2 : 0;
      v.sirenOn = (car.flags & FLAG.SIREN) !== 0;
      v.fleeing = (car.flags & FLAG.SUSPECT) !== 0;
      v.hazards = (car.flags & FLAG.HAZARD) !== 0;
      if (v.isService) v.serviceLit = v.sirenOn;
      // Wheels are cosmetic on a car nobody here is driving: point the front
      // pair where the packet says and roll all four at road speed.
      const radius = v.spec.wheelRadius || 0.34;
      for (let i = 0; i < v.wheels.length; i++) {
        const w = v.wheels[i];
        w.steer = w.front ? car.steer : 0;
        w.spin = (w.spin || 0) + (car.speed / radius) * dt;
      }
      // The getaway driver's car, when there is one (a game of the fire crew and the police has none: the host's fire engine was it).
      if (car.id === session.runnerId) this.netSuspect = v;
    }

    // Gone: a despawned AI car, or a player who left.
    for (const id of session.prune()) seen.delete(id);
    if (this.netAir) {
      for (const id of [...this.netAir.keys()]) if (!seen.has(id)) this._netDropAir(id);
    }
    for (const [id, v] of [...this.netCars]) {
      if (seen.has(id) || session.tracks.has(id)) continue;
      this.netCars.delete(id);
      const unit = this.netUnits.get(id);
      if (unit) {
        const i = this.dispatcher.units.indexOf(unit);
        if (i >= 0) this.dispatcher.units.splice(i, 1);
        this.netUnits.delete(id);
      }
      if (this.netSuspect === v) this.netSuspect = null;
      this.removeVehicle(v);
    }

    // A police player joins wherever the world put them; once the suspect's
    // position is known, start them a couple of streets away from it instead.
    if (this.netChaser && this.netSuspect && !this.netPlaced) {
      this.netPlaced = true;
      this.netPlacedAt = this.clock;
      this._netPlaceNearSuspect();
    }
    // Not for an aircraft: it cannot overlap anybody, being two hundred feet
    // above all of them.
    if (this.netChaser && this.netPlaced && !this.player.isAircraft) {
      this._netKeepClear();
    }

    // What the rest of the game asks the dispatcher for. On a police player's
    // machine nothing has updated it, so the suspect's own car is the answer.
    //
    // Only while the pursuit can actually see them, though. The car is on this
    // machine the whole time -- it has to be, to be driven past and crashed
    // into -- but knowing where it is is something the force has to earn:
    // "if the other person escapes the sight of the police officers, I can
    // still see them on the map... I should have to get closer to see them
    // again." Once sight is lost the marker stops where they were last seen
    // and flashes, and after the search window it goes out altogether.
    if (this.netChaser && this.netSuspect) {
      const k = this.dispatcher.knowledge;
      if (session.seen) {
        k.position.copy(this.netSuspect.position);
        k.velocity.copy(this.netSuspect.linvel);
        k.timeSinceSeen = 0;
        this.netLostFor = 0;
        if (!this.netLastSeen) this.netLastSeen = new THREE.Vector3();
        this.netLastSeen.copy(this.netSuspect.position);
      } else {
        k.timeSinceSeen += dt;
        this.netLostFor = (this.netLostFor || 0) + dt;
      }
      // A pilot who can see the car counts as the force seeing it. Without
      // this the aircraft was the only unit whose own eyes were worth
      // nothing: the stars stayed dark, the suspect never appeared on the
      // map and the status line said NO ACTIVE PURSUIT while the car filled
      // the windscreen.
      const mine = !!this.airSees;
      const seen = session.seen || mine;
      if (mine) {
        k.position.copy(this.netSuspect.position);
        k.velocity.copy(this.netSuspect.linvel);
        k.timeSinceSeen = 0;
        this.netLostFor = 0;
        if (!this.netLastSeen) this.netLastSeen = new THREE.Vector3();
        this.netLastSeen.copy(this.netSuspect.position);
      }
      k.seen = seen;
      k.confidence = seen ? 1 : clamp01(1 - (this.netLostFor || 0) / SEARCH_SECONDS);
      this.dispatcher.inContact = seen;
      // Only while there is a chase on. With nobody wanted, the pair of you
      // are two cars driving around a city and the force has no business
      // knowing where the other one is: the marker used to appear the moment
      // they came into view of anything, which gave away a car that had done
      // nothing and was not being looked for.
      const chaseOn = this.heat.value > 0;
      this.hud.suspect = !chaseOn ? null
        : (seen ? this.netSuspect.position
          : ((this.netLostFor || 0) < SEARCH_SECONDS ? this.netLastSeen : null));
      this.hud.suspectStale = !seen;
      // The red ring. "In multiplayer mode, there's no like red circle round my
      // friend." Its size was dispatcher.sightRange, and the dispatcher does not run
      // on this machine: nothing, so no ring. It comes over with the world now.
      this.hud.suspectRange = chaseOn && seen ? (session.sightRange || 150) : 0;
    }
    // Civilians on the run, the host's, on a police player's map and meter.
    if ((this.netChaser || (this.netOpen && this.soloPolice)) && this.netCars) {
      const more = [];
      for (const v of this.netCars.values()) if (v.fleeing) { const m = this._civMark(v); if (m) more.push(m); }
      this.hud.moreSuspects = more;
      this.heat.bustTimer = Math.max(this.heat.bustTimer, session.suspectBust || 0);
    }
  }

  /**
   * Move somebody else's car to where their packets say it is.
   *
   * These used to be kinematic bodies, which cannot be pushed -- infinite
   * mass, as far as the solver is concerned. That is tidy until one touches
   * you: all of the energy goes into your car and none into theirs. Measured,
   * an AI car clipping a stationary player at 54 km/h threw them to 119 km/h
   * and did 42% damage, where the same hit from an ordinary car gives 29 km/h
   * and 7%. "Another police car went past me and it hit me and I went flying
   * like much too fast... it doesn't seem very proportionate."
   *
   * So they are ordinary cars now, with no engine or suspension of their own,
   * steered along the line of the packets by setting their velocity: they
   * carry their real mass into a collision and take a share of it. Being
   * shoved off that line is allowed -- the correction below is capped, so a
   * car that is leaned on gives way and then comes back, rather than being an
   * immovable object that launches whatever touches it.
   */
  _netDriveRemote(v, car, dt) {
    const step = Math.max(dt, 1 / 120);
    const body = v.body;
    const dx = car.x - v.position.x, dy = car.y - v.position.y, dz = car.z - v.position.z;

    // Too far out to be worth chasing: a teleport, a respawn, or packets that
    // stopped arriving for a while. Put it there outright.
    if (dx * dx + dy * dy + dz * dz > NET_SNAP * NET_SNAP) {
      body.setTranslation({ x: car.x, y: car.y, z: car.z }, true);
      body.setRotation({ x: car.qx, y: car.qy, z: car.qz, w: car.qw }, true);
      body.setLinvel({ x: car.vx, y: car.vy, z: car.vz }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    // Hit by you, or being pushed: left to go. Held to its packets every frame, a police car rammed by a fire engine on another
    // player's screen stood like a post: "it felt like it was stuck to the ground. It hardly moved." (`window.__oldNetShove`.)
    if (!window.__oldNetShove) {
      const p = this.player, now = performance.now();
      const rx = v.position.x - p.position.x, rz = v.position.z - p.position.z, d = Math.hypot(rx, rz) || 1;
      if (d - (v.spec.dims.l + p.spec.dims.l) * 0.5 < 0.5 && (p.linvel.x * rx + p.linvel.z * rz) / d > 0.8) v._shovedUntil = now + NET_SHOVED;
      if (now < (v._shovedUntil || 0)) return;
    }

    // Close enough to be touching, the pull gives way. Holding a car on its
    // line while somebody leans on it is what made a hit feel wrong: the car
    // you hit carried on as though nothing had happened and pushed you along
    // with it. Let it be shoved for the moment of the contact and catch up
    // afterwards, which is what a car does.
    const contact = dist2(v.position.x, v.position.z,
      this.player.position.x, this.player.position.z) < NET_CONTACT;
    const pull = contact ? NET_PULL * 0.3 : NET_PULL;
    const gain = 0.5 / step;
    body.setLinvel({
      x: car.vx + clamp(dx * gain, -pull, pull),
      y: car.vy + clamp(dy * gain, -pull, pull),
      z: car.vz + clamp(dz * gain, -pull, pull),
    }, true);

    // The same for the facing: the shortest arc from where it is to where it
    // should be, as a rate.
    _qA.set(car.qx, car.qy, car.qz, car.qw);
    _qB.copy(v.quaternion).invert();
    _qC.copy(_qA).multiply(_qB);
    if (_qC.w < 0) { _qC.x = -_qC.x; _qC.y = -_qC.y; _qC.z = -_qC.z; _qC.w = -_qC.w; }
    const sin = Math.sqrt(Math.max(0, 1 - _qC.w * _qC.w));
    if (sin > 1e-4) {
      const angle = 2 * Math.atan2(sin, _qC.w);
      const rate = clamp((angle * 0.5) / step, -NET_SPIN, NET_SPIN) / sin;
      body.setAngvel({ x: _qC.x * rate, y: _qC.y * rate, z: _qC.z * rate }, true);
    } else {
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  /**
   * Two units, one parking space.
   *
   * Each machine places its own car, so two police players joining within a
   * moment of each other both pick a spot knowing only the cars they have
   * heard about -- and neither of them has heard about the other yet. They
   * landed on top of one another. For the first few seconds after joining,
   * whoever has the higher id gives way and goes somewhere else; the id is
   * the same string on both machines, so exactly one of them moves.
   */
  _netKeepClear() {
    if (this.clock - (this.netPlacedAt || 0) > 6) return;
    if (!this.netCars) return;
    for (const [id, v] of this.netCars) {
      if (String(id).startsWith(AI_ID)) continue;            // an AI car, not a person
      if (dist2(v.position.x, v.position.z,
        this.player.position.x, this.player.position.z) > 9) continue;
      if (String(session.id) < String(id)) continue;         // they moved first
      this.netPlacedAt = this.clock;
      this._netPlaceNearSuspect();
      return;
    }
  }

  /**
   * Anything that has fallen out of the world, put back into it.
   *
   * The edge wall (world/common.js) is what stops a car driving off the plate,
   * and with it there this should never fire. It is here because a car under
   * the map is not a thing the rest of the game can cope with at all: the
   * player falls at terminal velocity forever with R doing nothing, because R
   * rights a car that is stopped or upside down and a falling one is neither;
   * a police car falls out of sight while the roster, which measures distance
   * across the ground, goes on counting it as one of the cars chasing you.
   * Both were silent -- the game carried on as though nothing had happened --
   * which is the worst way for a bug to behave. A cheap check every frame
   * turns either into a moment's recovery.
   */
  _catchFallen() {
    // Under the ground where it is, not under zero: Haldon Vale's quarry floor
    // is itself below zero.
    const below = (v) => v.position.y < FALL_FLOOR + (this.sim.terrainAt ? Math.min(0, this.sim.terrainAt(v.position.x, v.position.z)) : 0);
    if (below(this.player)) this._recoverPlayer();
    for (const v of this.vehicles.slice()) {
      if (v === this.player || v.remote) continue;
      if (!below(v)) continue;
      // Somebody else's problem to replace: the roster sends another car.
      this._takeOut(v);
    }
  }

  /**
   * A car gone (fallen out of the world, in the river), each by its own owner: traffic's list kept a car removed
   * behind its back, and the next time it tidied up it disabled a body that was gone -- the physics engine's
   * "unreachable", and the game stopped. Fixed for the river first; a traffic car falling out of the world was
   * still removed the old way.
   */
  _takeOut(v, suspects = true) {
    // The car you came in, left while you are in a boat or a car you took: never gone, or starting again put you back in a car that was
    // not there any more, and the game stopped. On the road nearest to where it went in.
    if (this.steal && v === this.steal.own && this._backOnRoad(v)) return;
    const unit = this.dispatcher.units.find((u) => u.vehicle === v);
    const car = this.traffic && this.traffic.cars.find((c) => c.v === v);
    if (unit) this.dispatcher.retire(unit);
    else if (car) this.traffic._remove(car);
    else if (suspects || !this.suspects || !this.suspects.list.some((s) => s.v === v)) this.removeVehicle(v);
  }

  /**
   * Ashfield's river (world/citygen.js, `waterAt`). "When you go in the water, you just start taking huge amounts of damage.
   * But only ... when like most of your car is submerged. It obviously depends on the car." How much of its own body is
   * under: a low car floods where a van is still wading. Past FLOOD_FROM its engine floods, faster the deeper, and dries out
   * again when it is not. It was damage, and *"say you already have 100% damage, you instant die"*: now a bar of its own,
   * shown only in the water (Hud). Full, you have drowned, a police player's car is fished out and mended, and anyone
   * else's is taken out, out of sight or after a few seconds.
   */
  _checkWater(dt) {
    const map = this.world.__map, at = map && map.waterAt;
    if (!at) return;
    for (const v of this.vehicles.slice()) {
      // A boat floats (game/boats.js).
      if (v.remote || v.isAircraft || v.dormant || v.spec.boat) continue;
      const level = at(v.position.x, v.position.z);
      const under = level === null || v.position.y > level + 2.5 ? 0 : this.submerged(v, level);
      v.flooded = under;
      // Any of it in the water at all, wheels and all.
      v.wet = level !== null && v.position.y - v.spec.dims.h * 0.5 < level;
      // A police car the force drives goes through water as if it were not there: "make it so they can't sink ... and there's no
      // more friction in the water". Wexbury's river was the way out of five stars: "you just jump over ... wait for the
      // helicopter to land, and yeah, it's pretty easy." Not slowed, and its engine never floods. Yours (and a police player's) as
      // before.
      // Except after you on a boat: into the sea after you, a police car floods as yours would (game/boats.js).
      if (v.isPolice && v !== this.player && !(this.player && this.player.spec.boat && !window.__oldBoatFlood)) {
        if (v.flood > 0) v.flood = 0;
        continue;
      }
      // Held back as it wades: "a ford ... It slows you down and splashes".
      if (v.wet && !v.disabled) {
        const drag = window.__wadeDrag === undefined ? WADE_DRAG : window.__wadeDrag;
        const depth = Math.min(1, (level - (v.position.y - v.spec.dims.h * 0.5)) / 0.6), k = 1 - Math.exp(-drag * depth * dt);
        // As a push back on the body, not by setting its speed: that set the wheels turning at it too, and a car wading in slowly
        // could never get the grip to climb out (tests: 37 km/h in, stopped at the bottom).
        const m = v.body.mass();
        v.body.applyImpulse({ x: -v.linvel.x * k * m, y: 0, z: -v.linvel.z * k * m }, true);
      }
      if (under < FLOOD_FROM) {
        if (v._wetFor) v._wetFor = 0;
        if (v.flood > 0 && !v.disabled) v.drown(-FLOOD_DRY * dt);
        continue;
      }
      const mine = v === this.player;
      if (mine && this.outcome) continue;
      v._wetFor = (v._wetFor || 0) + dt;
      v.drown(lerp(FLOOD_SLOW, FLOOD_FAST, (under - FLOOD_FROM) / (1 - FLOOD_FROM)) * dt);
      if (v.flood < 1) continue;
      if (mine && v.isService && this.service && this.service.home) {
        // "When you go into the river, your engine just gets flooded. And you should just respawn back at the fire station." (It was
        // the getaway's ending: caught.) The fire engine at the station, the ambulance at the hospital, mended and dry.
        const h = this.service.home, y = this.groundAt ? this.groundAt(h.x, h.z) : v.position.y;
        v.teleport({ x: h.x, y: y + 1.2, z: h.z }, h.heading);
        v.setVelocity({ x: 0, y: 0, z: 0 });
        v.repair();
        v.flood = 0;
        if (this.hud) this.hud.toast(v.isService === 'ambulance' ? 'FISHED OUT -- BACK AT THE HOSPITAL' : 'FISHED OUT -- BACK AT THE STATION');
      } else if (mine && !v.isPolice) {
        this.onBusted(true);
      } else if (mine) {
        // "When my police car goes in the water, I want it to respawn at the repair station, not just like by the water. So
        // there's actually more of a punishment." The flood bar full: on the road at the nearest repair station.
        if (!this._recoverAtGarage()) this._recoverPlayer();
        v.repair();
        if (this.hud) this.hud.toast('FISHED OUT -- AT THE REPAIR STATION');
      } else {
        v._sunkFor = (v._sunkFor || 0) + dt;
        if (v._sunkFor > SUNK_SHOWN || !this.seenByAnyone(v.position)) this._takeOut(v, false);
      }
    }
  }

  /** A car put on the nearest road there is room on, mended and dry; false if there is none. */
  _backOnRoad(v) {
    const near = this.graph.nodes.filter((n) => !n.elevated)
      .map((n) => ({ n, d: dist2(n.x, n.z, v.position.x, v.position.z) })).sort((a, b) => a.d - b.d).slice(0, 12);
    for (const { n } of near) {
      const at = this._placeOnRoad(n);
      if (!at) continue;
      v.teleport(at.position, at.heading);
      v.setVelocity({ x: 0, y: 0, z: 0 });
      v.repair();
      v.flood = 0;
      v._wetFor = v._sunkFor = 0;
      return true;
    }
    return false;
  }

  /** How much of a car's body is under water at `level`, 0 to 1: its own size, as it lies. */
  submerged(v, level) {
    const d = v.spec.dims, cy = v.spec.colliderY === undefined ? 0.1 : v.spec.colliderY, cz = v.spec.colliderZ || 0;
    let n = 0, wet = 0;
    for (const x of [-0.35, 0.35]) for (const y of [-0.4, -0.2, 0, 0.2, 0.4]) for (const z of [-0.4, 0, 0.4]) {
      _v.set(x * d.w, cy + y * d.h, cz + z * d.l).applyQuaternion(v.quaternion);
      n++;
      if (v.position.y + _v.y < level) wet++;
    }
    return wet / n;
  }

  /**
   * Past the fog, not drawn. "The map seems to lag": on Ashfield City everything out to the camera's far plane
   * (1,400 m) was drawn, and the fog has hidden all of it by 880 m -- cells of houses, towers, kerbs, pavements,
   * trees and grass a kilometre off, every frame, invisible. The map's static meshes that nothing else shows or
   * hides (not a level of detail's levels, not the night's windows) are gathered once with their bounds, and four
   * times a second each is hidden while all of it is beyond the fog. Maps that ask for it (`fogCull`).
   */
  _gatherFogCull() {
    this._fogMeshes = [];
    const map = this.world.__map;
    if (!map || !map.fogCull || window.__noFogCull) return;
    const skip = new Set(['sky', 'river', 'terrain', 'terrain-edge']);
    let near = 0;
    const walk = (o) => {
      if (skip.has(o.name) || o.isLOD || (o.userData && o.userData.setNight) || o.isPoints || o.isSprite) return;
      if (o.isMesh && o.geometry) {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        o.updateWorldMatrix(true, false);
        const s = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld);
        if (s.radius < 900) this._fogMeshes.push({ o, x: s.center.x, z: s.center.z, r: s.radius, far: near });
        return;
      }
      for (const c of o.children) walk(c);
    };
    for (const name of map.fogCull) {
      // A kerb 12 cm high is a quarter of a pixel at this distance; from 120 m up over Ashfield they were 210,000 triangles.
      near = name === 'kerbs' ? KERB_FAR : 0;
      for (const o of this.scene.children) if (o.name === name) walk(o);
    }
    this._fogTick = 0;
  }

  /**
   * Everything the map is made of handed to the graphics card early. three.js uploads a mesh's buffers (and
   * compiles its shader) the first frame it is drawn, so each part of the map stuttered the first time it came
   * into view -- each new block, each tree cell's nearer level, each cell back out of the fog (_fogCull): "it
   * would kind of stop for a second" in "loads of different parts of the map".
   *
   * All of it drawn in one go at load took 9.5 s on this machine (3.7 s of it the drawing alone, done again with
   * everything already uploaded). So: the shaders compiled now with everything shown (0.2 s), and the buffers
   * fed in a few dozen pieces a frame from the start (_warmStep): each piece drawn once with nothing culling it,
   * a level of detail with all its levels shown, then put back as it was.
   */
  _warmGpu() {
    const R = this.renderer;
    this._warmQueue = [];
    if (!R || !this.scene || !this.camera || window.__noWarm) return;
    const undo = [];
    // And every kind of car, which is not on the map until one is made: the first police cars of a daily drew a frame
    // of 1.1-1.3 s each, the graphics card meeting their model for the first time ("on the daily challenge today,
    // there was a lot of lag"; tests/firstsight.js). One of each, out of sight under the map, gone once warmed.
    this._warmCars = new THREE.Group();
    this._warmCars.position.set(0, -400, 0);
    for (const key of Object.keys(SPECS)) {
      const model = this.carModels && this.carModels[key];
      if (model) this._warmCars.add(model.scene.clone(true));
      else {
        try { const geo = this._geometryFor(key, key, true, false); this._warmCars.add(new THREE.Mesh(geo, carMaterials(geo, shinyVertexMaterial()))); } catch (e) { /* drawn when first made */ }
      }
    }
    this.scene.add(this._warmCars);
    this.scene.traverse((o) => {
      if (o.isLOD) {
        this._warmQueue.push(o);
        for (const l of o.levels) { const ob = l.object, v = ob.visible; undo.push(() => { ob.visible = v; }); ob.visible = true; }
      } else if ((o.isMesh || o.isPoints) && !(o.parent && o.parent.isLOD)) {
        this._warmQueue.push(o);
        const v = o.visible;
        undo.push(() => { o.visible = v; });
        o.visible = true;
      }
    });
    const t0 = performance.now();
    try { R.compile(this.scene, this.camera); } catch (e) { /* compiled on first use instead */ }
    for (let k = undo.length - 1; k >= 0; k--) undo[k]();
    this._warmMs = Math.round(performance.now() - t0);
  }

  /** Before a frame: the next few unwarmed pieces shown, unculled, for this frame only. Returns the undo. */
  _warmStep() {
    const q = this._warmQueue;
    if (!q || !q.length) {
      if (this._warmCars) { this.scene.remove(this._warmCars); this._warmCars = null; }
      return null;
    }
    const undo = [];
    // Faster while the daily waits to start (DailyChallenge._ready): nobody is driving yet, and it is what it is waiting for. Not
    // all at once -- every piece drawn in one frame took the graphics away on Wexbury.
    const batch = this.daily && this.daily.state === 'ready' ? 120 : 40;
    for (let n = 0; n < batch && q.length; n++) {
      const o = q.pop();
      if (o.isLOD) {
        undo.push(() => { o.autoUpdate = true; });
        o.autoUpdate = false;
        for (const l of o.levels) {
          const ob = l.object, v = ob.visible;
          undo.push(() => { ob.visible = v; });
          ob.visible = true;
          const up = o.parent;
          if (up && up.name === 'block' && !up.visible) { undo.push(() => { up.visible = false; }); up.visible = true; }
          ob.traverse((c) => { if (c.isMesh) { const fc = c.frustumCulled; undo.push(() => { c.frustumCulled = fc; }); c.frustumCulled = false; } });
        }
      } else {
        const fc = o.frustumCulled, v = o.visible;
        undo.push(() => { o.frustumCulled = fc; o.visible = v; });
        o.frustumCulled = false;
        o.visible = true;
      }
    }
    return () => { for (let k = undo.length - 1; k >= 0; k--) undo[k](); };
  }

  _fogCull() {
    this._vergeTick = (this._vergeTick || 0) + 1;
    if (this.verges && this._vergeTick % 8 === 1) cullBlocks(this.verges, this.camera.position);
    if (!this._fogMeshes || !this._fogMeshes.length || !this.scene.fog) return;
    if ((this._fogTick = (this._fogTick || 0) + 1) % 15) return;
    const c = this.camera.position, far = this.scene.fog.far + 30;
    for (const m of this._fogMeshes) m.o.visible = Math.hypot(m.x - c.x, m.z - c.z) - m.r < (m.far ? Math.min(m.far, far) : far);
  }

  /** Towed back to the nearest road, facing along it, stopped. */
  /** The player on the road by the nearest repair station (Garages); false if there is none. */
  _recoverAtGarage() {
    const p = this.player, gs = this.garage && this.garage.markers;
    if (!gs || !gs.length) return false;
    let best = null, bd = Infinity;
    for (const m of gs) { const d = dist2(m.x, m.z, p.position.x, p.position.z); if (d < bd) { bd = d; best = m; } }
    const node = this.graph.nearestNode(best.x, best.z);
    const place = node && this._placeOnRoad(node);
    if (!place) return false;
    p.teleport(place.position, place.heading);
    p._readState();
    p.setVelocity({ x: 0, y: 0, z: 0 });
    p._readState();
    p.flood = 0;
    return true;
  }

  _recoverPlayer() {
    const p = this.player;
    const node = this.graph.nearestNode(p.position.x, p.position.z, this.sim.decks ? p.position.y : null);
    const place = (node && this._placeOnRoad(node)) || this.startPlace;
    if (!place) return;
    p.teleport(place.position, place.heading);
    p._readState();
    p.setVelocity({ x: 0, y: 0, z: 0 });
    p._readState();
    this.hud.toast('RECOVERED');
  }

  /** Put this police car on a road a few hundred metres from the suspect. */
  _netPlaceNearSuspect() {
    const s = this.netSuspect;
    if (!s) return;
    // Air support starts on its pad, on the ground, and lifts off -- not
    // dropped in at altitude a quarter of a mile from the chase. Starting a
    // sortie is part of flying one, and the pad is where the fuel is.
    if (this.player.isAircraft) { this._landOnPad(); return; }
    // At the police station, always: "every time he should load in, he should always be at the police station". (`window.__oldPoliceStart`.)
    const st = this.landmarks && this.landmarks.police;
    if (st && st.site && this.player.isPolice && this.player.humanDriven && !window.__oldPoliceStart) {
      this.player.repair();
      this._policeBay();
      this.player._readState();
      return;
    }
    let best = null;
    for (let i = 0; i < 60; i++) {
      const node = this.graph.randomNode(this.rng, 'street');
      const d = dist2(node.x, node.z, s.position.x, s.position.z);
      if (d < 90 || d > 260) continue;
      // Not where another person is sitting: _placeOnRoad keeps cars 7 m
      // apart, which is enough not to overlap and not enough to be a
      // different place to start.
      if (this.nearHuman({ x: node.x, z: node.z }, 40, false)) continue;
      const place = this._placeOnRoad(node);
      if (place) { best = place; break; }
    }
    if (!best) return;
    this.player.repair();
    this.player.teleport(best.position, best.heading);
    this.player._readState();
    this.player.setVelocity({ x: 0, y: 0, z: 0 });
    this.player._readState();
    this.startPlace = best;
  }

  /**
   * Tell the owner of a car when this machine has just hit it.
   *
   * Each client simulates its own car and follows everyone else's, so a
   * collision is seen properly by exactly one side: the one that did the
   * hitting. On the other screen that car is a tenth of a second behind and
   * a little to one side, and often nothing touches at all -- "on my screen I
   * hit the subject, but on their screen it didn't do any damage, and
   * obviously it did damage to me."
   *
   * So the hitter reports it. What it sends is the other car's share, not its
   * own: the lighter car takes the bigger change in speed, which is why the
   * same shunt can end a Runner's run and barely mark an interceptor.
   */
  _netReportHit() {
    const p = this.player;
    if (!p.lastImpactAt || p.lastImpactAt === this._netHitAt) return;
    this._netHitAt = p.lastImpactAt;
    if (performance.now() - p.lastImpactAt > 120) return;      // stale, not this frame
    if (!this.netCars) return;

    let hit = null, closest = Infinity;
    for (const [id, v] of this.netCars) {
      const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z)
        - (v.spec.dims.l + p.spec.dims.l) * 0.5;
      if (gap < 1.4 && gap < closest) { closest = gap; hit = id; }
    }
    if (hit === null) return;                                   // hit the scenery

    const other = this.netCars.get(hit);
    const theirs = p.lastImpact * ((p.spec.mass || 1500) / (other.spec.mass || 1500));
    // Which way the shove went, so the owner can put it through its own car
    // rather than only writing down the damage. Centre to centre, flattened:
    // a contact between two cars on a road is a horizontal business.
    let nx = other.position.x - p.position.x, nz = other.position.z - p.position.z;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    // Here too, at once: it is on this screen that you felt it not move.
    if (!window.__oldNetShove) {
      other._shovedUntil = performance.now() + NET_SHOVED;
      const dv = Math.min(theirs, 14), m = other.spec.mass || 1500;
      if (other.body && dv > 0) other.body.applyImpulse({ x: nx * dv * m, y: 0, z: nz * dv * m }, true);
    }
    session.sendEvent('hit', {
      target: hit,
      dv: Math.round(theirs * 100) / 100,
      nx: Math.round(nx * 1000) / 1000,
      nz: Math.round(nz * 1000) / 1000,
    });
  }

  /** A hit somebody else's machine saw, on a car this one owns. */
  _netApplyHit(msg) {
    const id = String(msg.target || '');
    let v = null;
    if (id === session.id) {
      v = this.player;
    } else if (id.startsWith(AI_ID) && session.isHost) {
      const kind = id.charAt(AI_ID.length), key = id.slice(AI_ID.length + 1);
      const unit = kind === 'p' && this.dispatcher.units.concat(this.suspects.units()).find((u) => !u.human && u.vehicle
        && String(u.callsignId || u.vehicle.id) === key);
      const car = kind === 't' && this.traffic.cars.find((c) => String(c.id) === key);
      const out = kind === 't' && !car && this.suspects.list.find((s) => String(s.v.trafficId) === key);
      // The emergency services and a car the escapee left (_netSend).
      const em = this.emergency;
      const service = em && (kind === 'a' ? em.ambulances[+key] && em.ambulances[+key].v : kind === 'e' ? em.engines[+key] && em.engines[+key].v
        : kind === 'k' ? (em.cordons.find((k) => String(k.id) === key) || {}).v : null);
      const left = kind === 'l' && this.steal && this.steal.left.find((x) => String(x.id) === key);
      v = (unit && unit.vehicle) || (car && car.v) || (out && out.v) || service || left || null;
    }
    if (!v) return;
    // Where the car that reported it is now, if this machine knows. A hit that
    // turns up when the two of them are nowhere near each other went missing
    // somewhere -- a stall, a burst of latency -- and putting a shove through
    // a car from twenty metres away looks worse on this screen than never
    // having heard about it. Generous on purpose: at a closing speed of
    // 30 m/s, 14 m is still less than half a second of staleness, and the
    // complaint this is next to is hits that did not register at all.
    const from = this.netCars && this.netCars.get(String(msg.from || ''));
    if (from && dist2(from.position.x, from.position.z, v.position.x, v.position.z) > 14) return;
    // Our own physics may have seen the same contact, in which case it has
    // already been paid for; this is only for the times it saw nothing.
    if (v.lastImpactAt && performance.now() - v.lastImpactAt < 400) return;
    v.takeImpact(msg.dv);
    // And it moves. The damage was being applied and the car was not: hitting
    // an AI patrol car as a police player went through as a dent on the host's
    // machine while the car itself carried on down the road, so on the screen
    // that did the hitting it was a car that would not budge. The velocity
    // change the hitter measured is put through the body here, in the
    // direction the hit went, which is the same shove the host's own physics
    // would have given it had the two cars met on this machine.
    if (v.body && typeof msg.nx === 'number' && typeof msg.nz === 'number' && msg.dv > 0) {
      const m = v.spec.mass || 1500;
      // Capped: a packet claiming a hundred metres a second is either a bad
      // frame or somebody having a go, and either way it is not a car crash.
      const dv = Math.min(msg.dv, 14);
      v.body.applyImpulse({ x: msg.nx * dv * m, y: 0, z: msg.nz * dv * m }, true);
    }
  }

  /**
   * A guest's water (game/servicemode.js _douse), on this machine's fire: each cell named in it cooled by as much, and kept from catching
   * again for NET_DOUSE_HOLD s (_netDoused), as the host's own hose keeps it each frame it is on it. It went on the guest's own copy of
   * the fire, which the host's next update put back as it was: from a guest's engine nothing went out.
   */
  _netDouse(list) {
    const f = this.emergency && this.emergency.fire;
    if (!f || !Array.isArray(list)) return;
    for (const [i, j, amt] of list) {
      // By its numbers, not its key: a building's windows and a wreck's parts are kept under other names here than on the guest.
      let c = null;
      for (const q of f.cells.values()) if (q.i === i && q.j === j) { c = q; break; }
      if (!c || !c.burning) continue;
      c.heat -= Math.max(0, Math.min(1, (amt || 0) / 1000));
      c.doused = true;
      c.netDousedUntil = this.clock + NET_DOUSE_HOLD;
    }
  }

  /**
   * What this machine has standing about that nobody else is told of, for everybody else: the crash its ambulance is at
   * (ServiceMode.netScene), and the car or the boat a guest got out of (game/steal.js; the host's go with the world, below). They stand
   * still, so now and then will do.
   */
  _netScene() {
    if (this.clock - (this._netSceneAt ?? -1) < NET_SCENE_EVERY) return;
    this._netSceneAt = this.clock;
    const list = this.service ? this.service.netScene() : [];
    if (!session.isHost && this.steal) {
      for (const v of this.steal.left) if (!v.removed && v !== this.player && !(v.isBoat && !v._boarded)) list.push(v);
    }
    for (const v of list) session.sendCar(packCar(`${SCENE_ID}${session.id}.${v.id}`, v));
  }

  /** The water from this player's hose (Emergency.playerJet), for everybody else to see: where it lands, and once when it stops. */
  _netJet() {
    const j = this.emergency && this.emergency.playerJet, on = !!(j && j.spraying && j.target);
    if (!on && !this._netJetOn) return;
    if (on && this.clock - (this._netJetAt ?? -1) < NET_JET_EVERY) return;
    this._netJetAt = this.clock;
    this._netJetOn = on;
    const r1 = (n) => Math.round(n * 10) / 10;
    session.sendEvent('jet', on ? { s: 1, x: r1(j.target.x), y: r1(j.target.y), z: r1(j.target.z) } : { s: 0 });
  }

  /**
   * A fire crew among the guests and none on this machine: fires as often as that crew would have them on their own (ServiceMode). The
   * host's own, with nobody to put them out, are ten minutes apart.
   */
  _netCrews() {
    const em = this.emergency;
    if (!em || this.serviceMode === 'fireengine' || !session.otherDepts().includes('fire')) { this._crewWait = null; return; }
    if (em.fire) { this._crewWait = NET_CREW_FIRE[1]; return; }
    if (this._crewWait === 0) return;
    const [first, every, more] = NET_CREW_FIRE;
    em.nextFire = Math.min(em.nextFire, this._crewWait === null || this._crewWait === undefined ? first : every + Math.random() * more);
    this._crewWait = 0;
  }

  /** Before the fire's own update: the cells a guest is on, held as doused. */
  _netDoused() {
    const f = this.emergency && this.emergency.fire;
    if (!f) return;
    for (const c of f.cells.values()) if (c.netDousedUntil > this.clock) c.doused = true;
  }

  /** Busted, got away, or started again -- announced by the escapee's machine. */
  _netHandleEvents() {
    for (const msg of session.takeEvents()) {
      // A hit is the one thing that travels both ways: the escapee's machine
      // has to hear about a police player hitting it just as much as the
      // other way round.
      if (msg.e === 'hit') { this._netApplyHit(msg); continue; }
      if (msg.e === 'notice') { if (!session.isHost && (this.netChaser || this.soloPolice)) this.hud.notice(msg.title, msg.text); continue; }
      // A police player asking for a wanted level. The heat is the escapee's
      // -- it is computed on their machine and sent out with the world -- so a
      // guest typing FIVE cannot just set it locally; the next packet would
      // overrule them a twentieth of a second later. They ask, and the machine
      // that owns the number does it.
      // Up only, from anyone in the game (see _wantedShortcut).
      if (msg.e === 'heat' && this.netOpen) continue;
      if (msg.e === 'heat' && session.isHost) {
        const want = Math.min(6, msg.want | 0);
        if (want === 6 ? !this.heat.lockdown : want > Math.floor(this.heat.value)) this._setWanted(want, !!msg.air);
        continue;
      }
      // A guest fire crew's water on the host's fire (ServiceMode._douse): the fire is the host's, so what puts it out is done here.
      if (msg.e === 'douse' && session.isHost) { this._netDouse(msg.k); continue; }
      // Another player's hose: drawn here from their engine or boat (Emergency.otherJets).
      if (msg.e === 'boom') { if (!session.isHost && this.burnout) this.burnout.netBoom(msg); continue; }
      if (msg.e === 'jet') { if (this.emergency) this.emergency.applyJet(msg.from, msg); continue; }
      // Air support calling a car in. Only the escapee's machine runs the
      // chase, so a pilot's fix is applied here and reaches everybody else
      // the ordinary way, in the world update.
      if (msg.e === 'mark' && session.isHost) {
        _markAt.set(msg.x || 0, 0, msg.z || 0);
        _markVel.set(msg.vx || 0, 0, msg.vz || 0);
        this.applyMark(_markAt, _markVel);
        continue;
      }
      if (session.isHost) continue;                        // the rest is its own doing
      if (msg.e === 'fire') { if (this.emergency) this.emergency.applyNet(msg); continue; }
      if (msg.e === 'radio') {
        // Said on the escapee's machine; heard on this one too, in the same
        // voice it would have used, and marked so it is not sent back.
        this.radio(msg.text, !!msg.hot, { low: !!msg.low, fromNet: true });
      } else if (msg.e === 'busted') {
        // An arrest ends the game for everybody in it. A police player used to
        // keep their car behind the overlay and drive off round the city while
        // the screen said the suspect had been arrested, which is not an
        // ending, it is a screensaver. `outcome` pins the controls shut here
        // exactly as it does on the escapee's machine, and the 'restart' event
        // below lets them go again when the escapee runs again. Starting the
        // chase over is still the escapee's call, not theirs.
        this.outcome = 'busted';
        this.hud.showOverlay(msg.drowned ? 'SUSPECT DROWNED' : 'SUSPECT ARRESTED', 'Waiting for the escapee to run again…', { canRestart: false });
      } else if (msg.e === 'escaped') {
        // Getting away is not an ending for anybody. The escapee's banner says
        // so for a few seconds and they drive on; this is the same banner from
        // the other side, and used to be a full-screen "play again" that could
        // not be acted on -- "the police car has this big thing comes up... but
        // it doesn't work because the host is free roaming".
        this.hud.hideOverlay();
        this.hud.flash('SUSPECT LOST', 'They have shaken the pursuit &nbsp;·&nbsp; resume patrol');
      } else if (msg.e === 'restart' || msg.e === 'reset') {
        this.outcome = null;
        this.hud.hideOverlay();
        // Out in the police boat: back in their own car, as the getaway driver is (restart), or the boat was put on a road near them.
        const own = this.steal && this.steal.own;
        if (this.player.spec && this.player.spec.boat && own && !own.removed && !own.destroyed) {
          this.steal.left = this.steal.left.filter((v) => v !== own);
          const boat = this.player;
          this.player = own;
          this.removeVehicle(boat);
          this.steal.reset();
          if (this.boats) this.boats.reset();
        }
        this._netResetMine();
      }
    }
  }

  /**
   * A guest's own car put back as it started, mended and stopped: on the host's restart or R. "If the person hosting the game presses R
   * or restarts the game, the other person's car should always reset and go back to where they started ... His damage didn't reset. He
   * was still in the same place." It only asked to be placed again, which waited for a suspect to place it by, and there is none in an
   * open game.
   */
  _netResetMine() {
    const p = this.player;
    if (!p) return;
    this.netPlaced = true;
    this.netPlacedAt = this.clock;
    this.drowned = false;
    p.repair();
    if (this.service) { this.service.reset(); p.repair(); }
    else if (p.isAircraft) this._landOnPad();
    else if (p.isPolice && this.landmarks && this.landmarks.police && this.landmarks.police.site) this._policeBay();
    else if (this.startPlace) p.teleport(this.startPlace.position, this.startPlace.heading);
    if (p.setVelocity) p.setVelocity({ x: 0, y: 0, z: 0 });
    if (p._readState) p._readState();
    if (this.skids) this.skids.clear();
    if (this.camera3 && this.camera3.snapTo) this.camera3.snapTo(p);
  }

  /** This client's own cars, twenty times a second. */
  _netSend() {
    // The fire, twice a second (Emergency.netState).
    if (session.isHost && this.emergency && this.clock - (this._netFireAt ?? -1) >= 0.5) {
      this._netFireAt = this.clock;
      const st = this.emergency.netState();
      if (st) session.sendEvent('fire', st);
    }
    this._netScene();
    this._netJet();
    if (!session.isHost) {
      session.sendCar(packCar(session.id, this.player));
      return;
    }

    // Everyone who is actually looking at this world: the escapee, and every
    // police player, wherever their car has got to.
    const watchers = [this.player.position];
    if (this.netCars) {
      for (const [id, v] of this.netCars) {
        if (!String(id).startsWith(AI_ID)) watchers.push(v.position);
      }
    }
    const inSight = (v) => watchers.some(
      (w) => dist2(v.position.x, v.position.z, w.x, w.z) < NET_RANGE);

    // Police and traffic numbered apart, 'p' and 't' after AI_ID. They were one series: a unit's
    // callsign number and a traffic car's could be the same, and on the other machine the one id
    // was both, a police car drawn wherever the civilian was. "I saw a civilian car ... running
    // away on its own, and there were no police near it, but I could still see it on the map as a
    // police car."
    // An AI car four hundred metres from every human is a dot nobody can see,
    // and sending it costs the same as one they are looking at. Half the pack
    // is usually out there. It comes back the moment somebody drives near it.
    const cars = [packCar(session.id, this.player)];
    for (const u of this.dispatcher.units) {
      if (u.human || !u.vehicle || u.vehicle.remote) continue;
      if (!inSight(u.vehicle)) continue;
      cars.push(packCar(AI_ID + 'p' + (u.callsignId || u.vehicle.id), u.vehicle));
    }
    // Traffic, the same way. Its id carries its colour (trafficPaint).
    for (const c of this.traffic.cars) {
      if (inSight(c.v)) cars.push(packCar(AI_ID + 't' + c.id, c.v));
    }
    // Traffic that has been let out of it, under the same id so it does not pop:
    // one fleeing, wherever it is, for the police players' maps; one pulled over,
    // and the units on either, only near somebody. "Can we make it so civilian
    // cars can still flee in multiplayer?" They did, here, and on everyone else's
    // screen were simply gone.
    for (const s of this.suspects.list) {
      if (s.v.removed || s.v.trafficId === undefined) continue;
      if (s.state === 'run' || inSight(s.v)) cars.push(packCar(AI_ID + 't' + s.v.trafficId, s.v));
      for (const u of s.units) {
        if (u.vehicle && !u.vehicle.removed && inSight(u.vehicle)) {
          cars.push(packCar(AI_ID + 'p' + (u.callsignId || u.vehicle.id), u.vehicle));
        }
      }
    }
    // The ambulance and the fire engines ('#a', '#e' and which), and the police closing the road at a fire ('#k' and the cordon), for
    // a guest's game to draw where the host's are (Emergency.mirrorUpdate). They were never sent: on the other screen the engines sat
    // at the station through every fire, and there was no fire.
    const em = this.emergency;
    if (em) {
      em.ambulances.forEach((a, i) => { if (a.v && !a.v.removed && inSight(a.v)) cars.push(packCar(AI_ID + 'a' + i, a.v)); });
      em.engines.forEach((e, i) => { if (e.v && !e.v.removed && inSight(e.v)) cars.push(packCar(AI_ID + 'e' + i, e.v)); });
      for (const k of em.cordons) if (k.v && !k.v.removed && inSight(k.v)) cars.push(packCar(AI_ID + 'k' + k.id, k.v));
    }
    // A car the escapee got out of (game/steal.js), where they left it: it vanished from everybody else's screen.
    // Not a boat still at its mooring that nobody has been in: every machine has its own there (game/boats.js).
    for (const v of this.steal ? this.steal.left : []) {
      if (v.isBoat && !v._boarded) continue;
      if (!v.removed && v !== this.player && inSight(v)) cars.push(packCar(AI_ID + 'l' + v.id, v));
    }
    // The police boats after a getaway driver afloat (Boats._launch).
    const pbs = (this.boats && this.boats.force) || [];
    pbs.forEach((f) => { if (f.v && !f.v.removed && inSight(f.v)) cars.push(packCar(`${AI_ID}b${f.v.id}`, f.v)); });
    session.sendWorld(cars, this.heat.value, this.dispatcher.inContact, this.heat.bustTimer,
      this.dispatcher.sightRange, this.suspects.bust().timer, this.world.__map && this.world.__map.railway ? this.world.__map.railway.clock : undefined,
      !!this.heat.lockdown);
  }

  _update(dt) {
    setQuarry(this.player ? this.quarry : null);
    this.clock += dt;
    const player = this.player;
    // Whatever you bought for your car (game/cosmetics.js), on whichever of your own cars you are in: however it was made.
    if (player && (player !== this._dressed || looksVersion() !== this._dressedV)) {
      this._dressed = player; this._dressedV = looksVersion(); dressCar(player);
      // And for the other players (net/session.js packCar): on your own cars only, as dressCar.
      player.looksMask = player.view && player.view.userData.looks ? looksMask() : 0;
    }

    // ---- player input ----
    // Coasting stops sooner in the car you drive, and only that one (Vehicle._liftOff).
    if (this._liftCar !== player) { if (this._liftCar) { this._liftCar.liftDrag = 0; this._liftCar.zoned = false; this._liftCar.keepGoing = false; } this._liftCar = player; }
    // And its damage by where it is (Vehicle.zoneDamage): the steering, the top speed, the splutter.
    player.zoned = true;
    // A police car somebody is driving is never "wrecked": lights out, no arrest, a cross on the map. Only the driving says so.
    // "When I wreck my friend's car at 100% damage, he can't bust me ... You shouldn't be able to tell any different that he's at
    // 100% damage. He should still be able to bust me, and it shouldn't show anything on the map."
    if (player.isPolice && !player.isAircraft) {
      player.keepGoing = true;
      if (player.disabled && !(player.flood >= 1)) player.disabled = false;
    }
    player.liftDrag = window.__liftDrag ?? LIFT_DRAG;
    // An aircraft takes a different set of controls and is stepped here
    // rather than by the physics world -- it has no collider and nothing to
    // solve against. See flyheli.js.
    if (player.isAircraft) {
      const stick = this.outcome
        ? { collective: -1, pitch: 0, roll: 0, yaw: 0 }
        : this.input.sampleAir(dt);
      player.update(dt, stick);
    } else if (this.outcome) {
      player.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      if (this.outcome === 'busted' && this._standDownAt !== undefined && this.clock >= this._standDownAt) {
        this._standDownAt = undefined;
        this.dispatcher.standDown();
        this.heat.reset();
      }
    } else if (this.forceControls) {
      // Scripted input, used for tuning and automated handling tests.
      player.setControls(this.forceControls);
    } else {
      player.setControls(this.input.sample(dt));
    }

    // ---- AI, then heat ----
    // In a multiplayer game only the escapee's machine runs any of this: the
    // chase, the heat and every AI car belong to one client, and the others
    // are told what it decided (see net/session.js).
    const guest = session.active && !session.isHost;
    if (!guest) {
      if (session.active) { this._netDoused(); this._netCrews(); }
      // Whoever is being chased, which is the player in every mode but one.
      // See Game.quarry and ai/runner.js.
      const hunted = this.quarry;
      // The getaway driver before the force, so the force is reacting to
      // where the car went this frame rather than to where it was last one.
      if (this.runner) this.runner.update(dt);
      this.graph.queryY = null;
      // A daily challenge that is over leaves the force where it stopped (DailyChallenge._halt).
      if (!(this.daily && this.daily.frozen)) this.dispatcher.update(dt, hunted);
      this.graph.queryY = null;
      // A few milliseconds of route planning for whichever units have asked --
      // see the queue in ai/localplan.js, which is why a plan no longer lands
      // on one frame as a hitch.
      pumpPlanner();
      if (this.runner) this._runnerSight(dt);
      this.roadblocks.update(dt, hunted);
      // Held, with everything else, until GO: "the loading thing, really good, right? But traffic and everything
      // still moves. The getaway car basically got stuck in traffic." Waiting longer to tap moved it on further.
      if (this.daily && this.daily.waiting) {
        for (const c of this.traffic.cars) if (c.v && !c.v.removed && !c.v.dormant) holdStill(c.v);
      } else this.traffic.update(dt);
      this.graph.queryY = null;
      this.suspects.update(dt);
      this.graph.queryY = null;
      this.helicopter.update(dt, hunted);
      this.props.update(dt);
      if (this.parkedCars) this.parkedCars.update(dt);
      this.garage.update(dt);
      // The score is points for staying wanted, which is nothing a police
      // officer earns. Chasing the computer it used to tick up all through
      // the pursuit and read as if you were being credited for the suspect's
      // work -- so on that side of the game it does not run, and the HUD
      // leaves the line out entirely.
      if (!this.runner && !this.openWorld) this.score.update(dt);
      this.signals.update(dt);
      // With no getaway car the quarry falls back to the player, who is a
      // police car: nothing they do makes them wanted. The suspects keep
      // their own levels.
      if (this.openWorld) {
        this.heat.value = 0;
        this._openWorldMarker();
        // As police too: the ambulance and the fire engines, and the horns.
        if (this.emergency) this.emergency.update(dt);
        if (this.burnout) this.burnout.update(dt);
        if (this.carFire) this.carFire.flush(this.clock);
        // Yours the fire engine or the ambulance: the calls, the hose (game/servicemode.js).
        if (this.service) this.service.update(dt);
        if (this.policeJobs) this.policeJobs.update(dt);
        if (this.honks) this.honks.update(dt);
        if (this.planeCrash) this.planeCrash.update(dt);
        if (this.derail) this.derail.update(dt);
        // The boats as the police or a crew too (game/boats.js): the police boat, the fire boat, F to get in and out (game/steal.js).
        if (this.boats) this.boats.update(dt);
        this.steal.update(dt);
        // And the end of the map shown, as on the other side (game/edgewarn.js).
        if (this.edgeWarn) this.edgeWarn.update();
      } else {
        this.heat.update(dt, hunted, this.dispatcher);
        this._checkProvocation(dt);
        this._checkRedLight();
        this._checkWild(dt);
        // In a multiplayer game too: this branch is the escapee's machine, where the heat and the police are -- "the little car
        // symbol needs to appear ... and that all needs to work in multiplayer".
        this.known.update(dt);
        this.blocking.update(dt);
        this.crashes.update(dt);
        if (this.stationCars) this.stationCars.update(dt);
        if (this.boats) this.boats.update(dt);
        if (this.cornered) this.cornered.update(dt);
        if (this.edgeWarn) this.edgeWarn.update();
        if (this.emergency) this.emergency.update(dt);
        if (this.burnout) this.burnout.update(dt);
        if (this.carFire) this.carFire.flush(this.clock);
        // The daily challenge's Fire Crew and Paramedic: yours, here (no open world in a daily).
        if (this.service) this.service.update(dt);
        if (this.honks) this.honks.update(dt);
        if (this.planeCrash) this.planeCrash.update(dt);
        if (this.derail) this.derail.update(dt);
        if (!this.service) this.steal.update(dt);
        this.jobs.update(dt);
        this.lockdown.update(dt);
      }
      this.commentary.update(dt);
      this._chaseStats();
      // After the heat, so an arrest is seen the frame it happens and the stars are put back to five.
      if (this.daily) this.daily.update(dt);
    } else {
      this.props.update(dt);
      if (this.parkedCars) this.parkedCars.update(dt);
      this.signals.update(dt);
      // The garage mends whoever is sitting in it, and a police player's car
      // is theirs alone -- nobody else simulates its damage -- so the bay has
      // to run here too. It used to live only in the host's branch above,
      // which is why a police car could sit in the bay forever and never mend.
      this.garage.update(dt);
      this.heat.value = session.heat;
      // The lockdown is the host's too: its sixth star, red edge and banner here as well.
      if (!!session.lockdown !== !!this.heat.lockdown) {
        this.heat.lockdown = !!session.lockdown;
        document.body.classList.toggle('lockdown', this.heat.lockdown);
        if (this.heat.lockdown && this.hud.flash) this.hud.flash('LOCKDOWN', 'There is no way out', 4);
      }
      // The arrest is measured on the escapee's machine -- it is their car and
      // their clock -- so a police player watching it happen had no meter, not
      // even the one their own car was filling. It comes over with the rest of
      // the world now, so everybody watches the same five seconds run down,
      // whoever is doing the arresting.
      this.heat.bustTimer = session.bust || 0;
      this.heat.bustPinned = (session.bust || 0) > 0;
      // The host's fire, engines and cordons, drawn here (Emergency.mirrorUpdate).
      if (this.emergency) this.emergency.mirrorUpdate(dt);
      // Their own job, in a game with nobody to chase: the fire crew's and the ambulance's calls and the hose (game/servicemode.js), the
      // police's (game/policejobs.js). The boats too, and F to get into one (game/steal.js), and the end of the map.
      if (this.service) this.service.update(dt);
      if (this.policeJobs) this.policeJobs.update(dt);
      if (this.boats) this.boats.update(dt);
      this.steal.update(dt);
      if (this.edgeWarn) this.edgeWarn.update();
    }
    if (session.active) this._netUpdate(dt);
    if (session.active) this._netCivilians();
    if (session.active && !session.isHost) this._netTrain(dt);

    // ---- physics ----
    this._pickHalf();
    this.accumulator += dt;
    let steps = 0;
    this.world.timestep = FIXED;
    this.world.integrationParameters.dt = FIXED;
    while (this.accumulator >= FIXED && steps < MAX_SUBSTEPS) {
      // Where everything was before this substep, so the frame can be drawn
      // between the two: see the interpolation in _render.
      for (const v of this.vehicles) {
        v.prevPos.copy(v.position);
        v.prevQuat.copy(v.quaternion);
      }
      // Not a dormant car (far-off traffic, game/traffic.js): its body is out
      // of the simulation and the traffic moves it along its route itself.
      this._stepNo = (this._stepNo || 0) + 1;
      for (const v of this.vehicles) {
        if (v.remote) v.remoteHill();
        else if (v.dormant) continue;
        else if (!v._half) v.prepare(FIXED);
        // Far off: its wheels every other substep, for two, the forces held between.
        else if ((this._stepNo + v.id) & 1) v.prepare(FIXED * 2);
      }
      // Anything the map moves itself: Haldon Vale's train (world/countryextras.js).
      if (this.world.__map && this.world.__map.step) this.world.__map.step(FIXED);
      this.world.step();
      keepUp(this.world, this.sim && this.sim.heightAt ? (x, z) => this.sim.heightAt(x, z) : null);
      for (const v of this.vehicles) {
        // A car somebody else owns has no engine, tyres or damage of its own
        // here; it only needs its pose read back for drawing and for the AI
        // to see it.
        if (v.remote) {
          v._readState();
          // What its owner says it is doing, rather than what the follower
          // above is doing this frame: half the game asks cars how fast they
          // are going -- closing speed for avoidance, the tails on the radar,
          // whether a car counts as moving -- and a correction, or a moment of
          // contact, is not the car's own speed.
          if (v.netVel) {
            v.linvel.copy(v.netVel);
            v.speed = v.linvel.length();
            v.forwardSpeed = v.linvel.dot(v.forward);
            v.lateralSpeed = v.linvel.dot(v.left);
          }
        } else if (!v.dormant) {
          v.postStep(FIXED);
        }
      }
      this.accumulator -= FIXED;
      steps++;
    }
    if (steps === MAX_SUBSTEPS) this.accumulator = 0;   // give up on the backlog

    this._catchFallen();
    this._checkWater(dt);
    this._updateSkids(dt);
    // The same part-way-through-a-substep pose the frame will be drawn in.
    // An aircraft is stepped once a frame, not on the physics clock, so the fraction
    // of a physics substep left over means nothing for it: see the same in _render.
    this.camera3.update(dt, player, player.isAircraft ? 1 : clamp01(this.accumulator / FIXED));
    this.idleCam.update(dt);
    this.weather.update(dt);

    // Camera shake and a thud on a real hit.
    if (player.lastImpactAt && performance.now() - player.lastImpactAt < 40) {
      const strength = clamp01((player.lastImpact - 1.4) * 0.16);
      this.camera3.impulse(strength);
      if (this.audio && player.lastImpactAt !== this._lastAudioImpact) {
        this._lastAudioImpact = player.lastImpactAt;
        if (player.hedgeThumpAt === player.lastImpactAt) { if (this.audio.rustle) this.audio.rustle(); }
        else this.audio.impact(strength);
      }
    }

    this._airSpotting(dt);
    if (this.audio) this.audio.update(dt, player, this.dispatcher, this.heat);
    if (this.audio) this.ambience.update(dt);
    this.hud.update(dt, player, this.heat, this.dispatcher);
  }

  /**
   * What actually starts a chase: being seen driving badly, or hitting a
   * police car. Both need a witness -- speeding down an empty lane is free.
   */
  /**
   * Running a red light.
   *
   * Detected here rather than in the commentary because it is not only
   * something to talk about: running one in front of a patrol car is a reason
   * to be pulled over, and so it can start a chase on its own. The car counts
   * as having run it when it is within nine metres of a signalised junction,
   * still doing more than 30 km/h, with its own approach showing red.
   */
  _checkRedLight() {
    const p = this.quarry;
    if (!this.signals || !this.commentary || this.outcome) return;
    if (Math.abs(p.forwardSpeed) < 8.3) return;
    const ahead = this.commentary.junctionAhead(p);
    if (!ahead || ahead.dist > 9) return;
    // One call per junction per pass.
    if (this._lastRed && this._lastRed.id === ahead.node.id && this.clock - this._lastRed.at < 8) return;
    const state = this.signals.stateFor(ahead.edge, ahead.node);
    if (state !== SIGNAL.RED && state !== SIGNAL.RED_AMBER) return;
    this._lastRed = { id: ahead.node.id, at: this.clock };

    // Who saw it: the nearest working police car within 120 m that has an
    // actual line of sight to the car. Not the dispatcher's shared knowledge,
    // which at zero heat only reaches about 70 m -- a patrol car sitting at a
    // junction can see a red light across the whole of it.
    let witness = null, best = 120;
    for (const u of this.dispatcher.units) {
      if (u.vehicle.disabled) continue;
      const d = u.distanceTo(p.position);
      if (d >= best) continue;
      _v.copy(u.vehicle.position); _v.y += 1.1;
      _v2.copy(p.position); _v2.y += 0.8;
      if (!hasLineOfSight(this.world, _v, _v2, 1.5)) continue;
      witness = u; best = d;
    }
    // A helicopter overhead is a witness too, and the best-placed one there
    // is -- it is the only unit that can watch a junction without sitting at
    // it. This is how air support is allowed to start a chase: by seeing
    // something happen, the same as everybody else.
    if (!witness && this.airSees) witness = this.aircraft;

    if (this.heat.value <= 0) {
      // Called in only some of the time, by a patrol or a driver: "if you run a red light, I think they need to only call like 30%
      // of the time." Speeding past them, a hit, a theft are still called every time.
      if (this.rng() >= RED_CALL) return;
      // No police to see it: a driver who did may phone it in (game/crashes.js witnessed).
      if (!witness) { if (this._civilianSaw(p)) this.crashes.witnessed('redlight', p.position); return; }
      if (this.known.stop || (p === this.player && this.known.suspect(witness))) return;
      this.commentary.onRanRed(ahead.name, witness, true);
      this.heat.bump(1, 'running a red light');
    } else {
      this.commentary.onRanRed(ahead.name, witness, false);
    }
  }

  /**
   * A traffic driver who could see `p` within `range` m: a witness. "A crime only counts if someone sees it or a phone call reports
   * it" -- with no police about, a red light or dangerous driving went unseen, whoever was there.
   */
  _civilianSaw(p, range = WITNESS_RANGE, decide = null) {
    if (!this.traffic || !this.crashes) return false;
    _v2.copy(p.position); _v2.y += 0.8;
    for (const c of this.traffic.cars) {
      const v = c.v;
      if (!v || v.dormant || v.removed || v.isSuspect || v === p) continue;
      if (dist2(v.position.x, v.position.z, p.position.x, p.position.z) > range) continue;
      _v.copy(v.position); _v.y += 1.1;
      if (hasLineOfSight(this.world, _v, _v2, 1.5) && (!decide || decide(v))) return true;
    }
    return false;
  }

  /**
   * How much like the getaway car you are driving now, 0 to 1: speed past 30 mph up to 60, the grass, sliding, a knock, the pavement,
   * street furniture. Read by the Dispatcher (a car they do not know) and known.js (a resprayed one).
   */
  wild(v = this.player) {
    if (!v) return 0;
    const fwd = Math.abs(v.forwardSpeed || v.speed || 0);
    let s = clamp01((fwd - 30 * 0.44704) / (30 * 0.44704));
    if (v._onLoose && v._onLoose() && fwd > 3) s = Math.max(s, 0.6);
    if (v.isDrifting) s = Math.max(s, 0.8);
    if (v === this.player && (this._paveFor || 0) >= PAVE_FOR) s = Math.max(s, 0.9);
    if (v.propHitAt !== undefined && this.clock - v.propHitAt < PROP_HIT_RECENT) s = 1;
    if (v.lastImpactAt && performance.now() - v.lastImpactAt < 2000 && (v.lastImpact || 0) > 2) s = 1;
    return s;
  }

  /** The pavement clock, and at no stars, a unit seeing you on the pavement or knocking things over is a chase. */
  _checkWild(dt) {
    const p = this.player;
    if (!p || p.isPolice || p.isAircraft) return;
    // Down again at twice the rate rather than to nothing, so a wheel off the ground for a frame over a drive does not start it over.
    this._slideFor = p.isDrifting ? (this._slideFor || 0) + dt : 0;
    const down = p.wheels ? p.wheels.filter((w) => w.grounded) : [];
    this._looseFor = down.length >= 3 && Math.abs(p.forwardSpeed || 0) > 8 && down.every((w) => w.surface === 0) ? (this._looseFor || 0) + dt : 0;
    this._paveFor = p.onPavement && p.speed > PAVE_PACE ? (this._paveFor || 0) + dt : Math.max(0, (this._paveFor || 0) - dt * 2);
    if (this.heat.value > 0 || this.daily || this.runner) return;
    const k = this.dispatcher.knowledge;
    if (!k.seen || !k.spotter || k.spotter.distanceTo(p.position) > WILD_SEEN) return;
    const props = p.propHitAt !== undefined && this.clock - p.propHitAt < PROP_HIT_RECENT;
    if (this.known.stop) return;   // a unit already having its look at you (game/known.js)
    // The pavement on its own is nothing to a unit not looking for you: "I was literally just driving along, following the police
    // that were chasing another vehicle, and they went into pursuit with me because I went on the pavement ... only if they're
    // actually actively searching for me ... Not if I just go on the pavement, or even if they have a criminal profile on me."
    // That one case is the search after a chase in a car they half know: there it is driving like the getaway car (Game.wild),
    // which the Dispatcher's look and known.js's partial look already take. Knocking down street furniture in front of them still counts.
    if (props && !this._shoved()) {
      // In a car like the one on file, it comes for a look instead (KnownCar.suspect).
      if (!this.known.suspect(k.spotter)) this.heat.bump(1, 'driving dangerously');
    }
  }

  /** Driving badly in some way that is not just fast: sliding, the pavement, loose ground at pace, a knock, street furniture. */
  _recklessApartFromSpeed(p) {
    const fwd = Math.abs(p.forwardSpeed || 0);
    if ((this._paveFor || 0) >= PAVE_FOR) return true;
    if (p.propHitAt !== undefined && this.clock - p.propHitAt < PROP_HIT_RECENT) return true;
    // "I'm sure I don't run a red light ... I think I speed ... and it just said that you're being called for dangerous driving." One wheel
    // on the verge counted, and the tail stepping out for a frame, and coming down off a crest on Saltmouth's hills as a knock. Now all
    // of the car off the road, a slide held, and a knock against something, not the ground. (`window.__oldDanger`.)
    if (!window.__oldDanger) {
      if ((this._slideFor || 0) >= SLIDE_FOR || (this._looseFor || 0) >= LOOSE_FOR) return true;
      const h = p.lastHit;
      return !!(h && !h.ground && !h.edge && performance.now() - h.at < 2000);
    }
    if (p.isDrifting) return true;
    if (p._onLoose && p._onLoose() && fwd > 8) return true;
    return !!(p.lastImpactAt && performance.now() - p.lastImpactAt < 2000 && (p.lastImpact || 0) > 2);
  }

  _checkProvocation(dt) {
    const k = this.dispatcher.knowledge;
    // Whoever the force is watching, which on the police side of a solo
    // pursuit is the getaway car and not your own patrol car. This is what
    // actually starts that chase: the car drives like anything else for its
    // first half-minute, then floors it, and a unit close enough to see it
    // do so calls it in -- "if a police car sees them like normal, then it
    // will start pursuit". Nothing special was needed for that; the rule has
    // always been here, it was just only ever asked about the player.
    const p = this.quarry;

    if (this.heat.value <= 0 && k.seen) {
      // Being seen is already gated on range and line of sight; all that is
      // left is whether you were doing anything worth stopping you for.
      //
      // Whoever is doing the seeing, which is not always a unit on the
      // roster. `k.spotter` is set by the dispatcher's own perception pass
      // and a police player is not in `dispatcher.units`, so with the force
      // out of range the car could break cover and tear past your windscreen
      // at ninety and nothing happened -- the one witness who counted was
      // the one the rule could not ask. See _runnerSight.
      let d = k.spotter ? k.spotter.distanceTo(p.position) : Infinity;
      const me = this.player;
      if (this.runner && me && me.isPolice && !me.isAircraft) {
        d = Math.min(d, dist2(me.position.x, me.position.z, p.position.x, p.position.z));
      }
      if (d < 120 && (Math.abs(p.forwardSpeed) > 25 || p.isDrifting) && !this._shoved()) {
        this.heat.bump(1, 'driving dangerously');
      }
    }
    // And with no police to see it, a driver near you may phone it in (game/crashes.js witnessed): looked for once a second.
    // Not for speed alone: "I don't even run red lights and just civilians call the police. I don't like that ... with just speeding,
    // like nah, it's not enough." Sliding, the pavement or the grass, a knock or street furniture, and then it can be fast as well.
    // (`window.__oldSpeedCalls`: any speed over 25 m/s.)
    if (this.heat.value <= 0 && p === this.player && !p.isPolice && (window.__oldSpeedCalls ? (Math.abs(p.forwardSpeed) > 25 || p.isDrifting) : this._recklessApartFromSpeed(p))
        && this.clock - (this._witnessLook ?? -1e9) > 1) {
      this._witnessLook = this.clock;
      // Each driver once (DANGER_CALL): one who let it go does not change their mind a second later.
      const asked = this._dangerAsked || (this._dangerAsked = new WeakMap());
      const rings = (v) => { if (!asked.has(v)) asked.set(v, this.rng() < DANGER_CALL); return asked.get(v); };
      if (this._civilianSaw(p, WITNESS_DANGER, rings)) this.crashes.witnessed('dangerous', p.position);
    }

    // Contact with a police car is always worth a look -- once. The impact
    // stays inside the 60 ms window for several frames (and for hundreds of
    // headless steps, where performance.now() barely moves), so remember which
    // one was handled rather than counting it again on every frame.
    //
    // Touching one while a chase is already running does not move the wanted
    // level any more. It used to be worth a quarter of a tier a time, which is
    // four hits to a whole star -- and a hit is not something only the driver
    // being chased does. A police car that rams you put your own wanted level
    // up, and with a person driving it, leaning on you is the entire game:
    // "it's a bit of a nightmare". Contact still brings the response -- they
    // close in, and a PIT comes round sooner -- it just is not evidence of
    // anything any more.
    if (p.lastImpactAt && p.lastImpactAt !== this._lastRamImpact
        && performance.now() - p.lastImpactAt < 60) {
      this._lastRamImpact = p.lastImpactAt;
      // Whatever it was doing: one chasing a civilian is on the suspect's list.
      // The one that was in the hit, not the first in the list within reach: with another parked or following close by, a unit that
      // drove into you was judged by the one beside it, which had not moved, so it counted as you ramming. Nearest, and one that felt
      // the same knock first. (`window.__oldRamPick`.)
      // And one on a job of its own, off the board: "I hit a normal car, then they were called and I rammed them and they blew up, but
      // there was no wanted level or anything." (`window.__oldCallRam`.)
      let near = this.dispatcher.units.concat(this.suspects.units(), window.__oldCallRam ? [] : this._offBoard()).filter((u) => u.distanceTo(p.position) < 6.5);
      if (!window.__oldRamPick) {
        const felt = (u) => !!(u.vehicle && u.vehicle.hitBefore && p.hitBeforeAt && Math.abs(u.vehicle.hitBeforeAt - p.hitBeforeAt) <= 200);
        near = near.sort((a, b) => (felt(b) - felt(a)) || (a.distanceTo(p.position) - b.distanceTo(p.position)));
      }
      for (const u of near) {
        {
          // It drove into you: "the police car is in a pursuit with another vehicle, and they just like ram me, and then it counts as
          // me ramming them ... They should just detect that they initiated the ram, or they intentionally swerved into my path ...
          // and they just carry on ... And don't say anything." Not chasing you (no stars, or after someone else) and closing on you
          // faster than you on it, just before the hit: nothing at all.
          // Knocked sideways by it is not your driving either: SHOVED_FOR s of sliding, speed and knocked props let go.
          if ((this.heat.value <= 0 || this.suspects.units().includes(u)) && this._theyHitYou(u, p)) { this._shovedAt = this.clock; break; }
          // One after a fleeing civilian drops it and turns on you; in a car they did not know (game/steal.js), that is you.
          // "If I've stolen a car, if I just hit a police car, it doesn't care ... it was chasing another vehicle ... I was ramming it."
          this._policeCarHit(u);
          break;
        }
      }
    }
    this._checkTouch(dt);
  }

  /** You (or whoever is being chased) have hit police unit `u`: a chase. */
  _policeCarHit(u) {
    const p = this.quarry;
    if (p === this.player && this.suspects.free) this.suspects.free(u);
    if (p === this.player) this.dispatcher.recognise(u);
    if (this.heat.value <= 0) this.heat.bump(1, 'ramming a patrol car');
    this.dispatcher.onRammed(u);
  }

  /**
   * A gentle touch on a police car is a chase too. "I then very gently came into contact with it and pushed it along, and they didn't
   * start pursuit. But then if I rammed it, it started pursuit. It needs to be much more sensitive. If I sideswipe a police car, even very
   * gently ... instant start pursuit." The rule above only hears a knock (Vehicle's 2.6 m/s); this is any touch at all, when it was you
   * moving at it and not it at you: judged by the two speeds along the line between them the moment before, or by your leaning on it
   * with your foot down. The station's parked cars are game/stationcars.js's. (`window.__oldTouch`.)
   */
  _checkTouch(dt) {
    const p = this.player;
    if (window.__oldTouch || this.heat.value > 0 || p !== this.quarry || !p || p.isPolice || p.isAircraft || !p.collider || this.serviceMode || this.daily || this.outcome) {
      this._touch = null;
      return;
    }
    const was = this._touch || (this._touch = new Map()), now = new Map();
    for (const u of this.dispatcher.units.concat(this.suspects.units(), this._offBoard())) {
      const v = u.vehicle;
      if (!v || v === p || v.removed || v.stationCar || !v.collider || now.has(v) || dist2(v.position.x, v.position.z, p.position.x, p.position.z) > TOUCH_NEAR) continue;
      let touching = false;
      this.world.contactPair(p.collider, v.collider, (m) => { if (m.numContacts() > 0) touching = true; });
      let dx = v.position.x - p.position.x, dz = v.position.z - p.position.z;
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      const vel = v.remote && v.netVel ? v.netVel : v.linvel;
      const yours = p.linvel.x * dx + p.linvel.z * dz, theirs = -(vel.x * dx + vel.z * dz);
      const o = was.get(v);
      if (!touching) { now.set(v, { yours, theirs, lean: 0 }); continue; }
      const c = p.controls || {}, foot = Math.max(c.throttle || 0, c.brake || 0) > 0.1;
      const lean = !this._shoved() && yours > LEAN_AT && foot && theirs < yours - 0.1 && !(v.controls && v.controls.throttle > 0.1 && theirs > 0) ? (o ? o.lean : 0) + dt : 0;
      const before = o || { yours: 0, theirs: 0 };
      now.set(v, { yours: before.yours, theirs: before.theirs, lean, told: true });
      // The first moment of it, by how it came about; after that only leaning.
      if ((o && !o.told && o.yours > TOUCH_AT && o.yours >= o.theirs) || lean >= LEAN_FOR) {
        this._touch = null;
        this._policeCarHit(u);
        return;
      }
    }
    this._touch = now;
  }

  /** Just knocked about by a police car that drove into you (Game._theyHitYou). */
  _shoved() { return this.clock - (this._shovedAt ?? -1e9) < SHOVED_FOR; }

  /** Was `u`'s car the one doing the hitting: closing on `p` by RAM_THEIRS m/s more than `p` on it, the moment before? */
  _theyHitYou(u, p) {
    const uv = u.vehicle;
    if (!uv || !p.hitBefore) return false;
    // Another player's car (multiplayer) is never simulated here, so it never takes a knock and never had a speed "just before": every
    // time a friend drove into you, it counted as you ramming them. "My friend hits me, and obviously I blatantly did not start the
    // pursuit because I was like going the opposite direction ... he came up behind me and ran me, and then it starts pursuit." Its
    // owner's word for its speed (netVel) instead, which a moment of contact here does not change. (`window.__oldRemoteRam`.)
    let before = uv.hitBefore && Math.abs(uv.hitBeforeAt - p.hitBeforeAt) <= 200 ? uv.hitBefore : null;
    if (!before && uv.remote && uv.netVel && !window.__oldRemoteRam) before = uv.netVel;
    if (!before) return false;
    let dx = p.position.x - uv.position.x, dz = p.position.z - uv.position.z;
    const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    const theirs = before.x * dx + before.z * dz;
    const yours = -(p.hitBefore.x * dx + p.hitBefore.z * dz);
    return theirs > yours + RAM_THEIRS;
  }

  _updateSkids(dt) {
    const px = this.player.position.x, pz = this.player.position.z;
    for (const v of this.vehicles) {
      // Only lay marks for cars close enough to be seen.
      if (v !== this.player && dist2(v.position.x, v.position.z, px, pz) > 130) continue;
      for (const w of v.wheels) {
        const sliding = w.grounded && w.slip > 0.42 && v.speed > 4;
        if (sliding) {
          if (w.skidding) this.skids.add(w.lastSkid, w.contact, 0.26, (w.slip - 0.42) * 2.2);
          w.lastSkid.copy(w.contact);
          w.skidding = true;
        } else {
          w.skidding = false;
        }
      }
    }
    this.skids.update(dt);
  }

  // ================================================================= render

  /**
   * The drift, faked: a police car in a hard corner is drawn with its tail out.
   *
   * "Can they like drift? ... I don't slow down for corners ... they seem to
   * go slower." A real drift was built twice and measured slower both times
   * (see BAND_DRIFT in ai/officer.js): sideways is not faster on these tyres,
   * and the AI fighting the slide tripled the spins. So the car itself stays
   * gripped -- the spin guard holds it -- and only the picture swings: the body
   * yawed into the corner by up to DRIFT_LOOK_MAX, pivoting on the front axle so
   * the tail is what moves, the front wheels on opposite lock, eased in and out.
   * It scales with how much of the tyre the corner is using and how tight the
   * turn is, so a bend shows nothing and a junction taken hard shows it. Drawing only:
   * nothing in the simulation, the camera or the collisions sees it.
   * `window.__driftLook = false` turns it off.
   */
  _driftLook(v, dt) {
    let want = 0;
    if (v.grounded >= 3 && v.speed > DRIFT_LOOK_FROM && v.forwardSpeed > 0) {
      const mu = Math.max(0.3, v.surfaceMu || 1);
      const use = Math.abs(v.yawRate * v.speed) / (mu * 9.81);
      // And only in a tight turn. "It keeps on like drifting, it looks really
      // weird just on any turn ... it should only drift when ... almost a 90
      // degree corner." Hard on the tyres is not enough on its own: a quick
      // sweeping bend uses the tyre just as hard and nobody drifts it. The
      // radius being driven is speed over yaw rate.
      const R = v.speed / Math.max(1e-3, Math.abs(v.yawRate));
      want = Math.sign(v.yawRate) * DRIFT_LOOK_MAX
        * clamp01((use - DRIFT_LOOK_START) / (DRIFT_LOOK_FULL - DRIFT_LOOK_START))
        * clamp01((DRIFT_LOOK_WIDE - R) / (DRIFT_LOOK_WIDE - DRIFT_LOOK_TIGHT))
        * clamp01((v.speed - DRIFT_LOOK_FROM) / 6);
    }
    const k = 1 - Math.exp(-DRIFT_LOOK_EASE * Math.min(dt || 0, 0.1));
    v.lookYaw = (v.lookYaw || 0) + (want - (v.lookYaw || 0)) * k;
    const yaw = v.lookYaw;
    if (Math.abs(yaw) < 1e-3) return;
    // About the front axle: move the centre by what turning the body about a
    // point ahead of it would do, then turn it.
    _v.set(0, 0, 1).applyQuaternion(v.view.quaternion);
    const L = (v.spec.wheelbase || 2.7) * 0.5;
    _qA.setFromAxisAngle(AXIS_Y, yaw);
    _v2.copy(_v).applyQuaternion(_qA);
    v.view.position.addScaledVector(_v, L).addScaledVector(_v2, -L);
    v.view.quaternion.premultiply(_qA);
  }

  /**
   * The lean and dive the computer's police cars no longer have, drawn only. Their tyre forces act
   * high up so the grip does not lift their wheels (AI_POLICE_ROLL_CENTRE), which left them cornering
   * and braking as flat as a tray. A few degrees, eased, for the weight of the thing. Nothing in the
   * simulation, the camera or the collisions sees it.
   */
  _leanLook(v, dt) {
    const d = Math.min(dt || 0, 0.1);
    if (d <= 0) {
      if (!v.leanRoll && !v.leanPitch) return;
    } else {
      const grounded = v.grounded >= 3 && !v.disabled;
      const lat = grounded ? v.yawRate * v.speed : 0;
      const acc = grounded ? (v.forwardSpeed - (v._leanSpeed ?? v.forwardSpeed)) / d : 0;
      v._leanSpeed = v.forwardSpeed;
      const k = 1 - Math.exp(-LEAN_EASE * d);
      v.leanRoll = (v.leanRoll || 0) + (clamp(lat * LEAN_ROLL, -LEAN_MAX, LEAN_MAX) - (v.leanRoll || 0)) * k;
      v.leanPitch = (v.leanPitch || 0) + (clamp(-acc * LEAN_PITCH, -LEAN_MAX, LEAN_MAX) - (v.leanPitch || 0)) * k;
    }
    // Out of the turn, and nose down under braking. In the car's frame +x is its left and +z its nose:
    // a positive turn about +z lifts the left side, which is what a left turn (positive yaw) does, and
    // a positive turn about +x drops the nose.
    _qA.setFromAxisAngle(AXIS_Z_LEAN, v.leanRoll || 0);
    v.view.quaternion.multiply(_qA);
    _qA.setFromAxisAngle(AXIS_X_LEAN, v.leanPitch || 0);
    v.view.quaternion.multiply(_qA);
  }

  _render(dt) {
    // Cones are dynamic bodies, so their meshes have to follow them.
    this.roadblocks.syncVisuals();
    // And anything loose the map put down: the bales on Haldon Vale.
    if (this.world.__map && this.world.__map.update) this.world.__map.update(this);
    // Smoke off the two worst-hurt cars about (game/carsmoke.js).
    if (this.carSmoke && !this.paused) this.carSmoke.update(dt);

    // ---- car transforms ----
    //
    // Drawn between the last two physics substeps rather than at whichever one
    // the solver happened to stop on.
    //
    // Physics runs at a fixed 1/120 and the frame does not divide into it:
    // with half a millisecond of jitter on a 60 fps frame, about one frame in
    // twenty-six gets one substep and another one in twenty-six gets three,
    // while the rest get two. Drawn raw, that is the world advancing 0.46 m,
    // 0.93 m and 1.39 m on successive frames at 200 km/h -- a metre of pop
    // several times a second, which is worst at speed and worst of all in the
    // chase views, where the camera glides smoothly behind a car that is
    // stepping. "When you're outside any vehicle it seems to judder... at high
    // speed." Interpolating by how much of a substep is left over costs two
    // vector copies per car per substep and removes all of it.
    const alpha = clamp01(this.accumulator / FIXED);
    let wi = 0;
    this.wheelPool.begin();
    this.lights.begin(dt);
    this.hazards.begin(dt);
    this._fogCull();

    // The player's aircraft, if they are flying one. Not in `vehicles` -- it
    // has no collider and no wheels -- so it is drawn here, the same way and
    // between the same two steps.
    const air = this.aircraft;
    if (air && air.view) {
      // Where it is. It steps once a frame, so `alpha`, which is a fraction of a physics
      // substep, landed it at an arbitrary point along that frame's travel, the camera
      // with it: with half a millisecond of wobble in the frame time the view moved
      // 0.05 m one frame at 200 km/h where it should move 0.93. "Try to stop it juddering
      // so much." tests/helijudder.js.
      air.view.position.copy(air.position);
      air.view.quaternion.copy(air.quaternion);
      const ud = air.view.userData;
      if (ud.main && !air.partsOff) {
        // Spin about the mast, and tilt the whole disc with the cyclic -- the
        // disc leads the airframe into a turn on a real one, and a rotor
        // bolted rigidly to the body is what makes a model look like a model.
        ud.main.rotation.order = 'ZXY';
        ud.main.rotation[ud.mainAxis || 'z'] = air.rotor;
        if ((ud.mainAxis || 'z') === 'y') {
          ud.main.rotation.x = air.discPitch;
          ud.main.rotation.z = air.discRoll;
        }
      }
      if (ud.tail) ud.tail.rotation[ud.tailAxis || 'y'] = air.rotor * 1.7;
    }

    // Off now. "It was almost the back of the police cars ... it still looks so weird." On tyres that
    // no longer slide, a tail swung out by up to 34 degrees for the picture alone was the oddest thing
    // on screen. `window.__driftLook = true` brings it back for a comparison.
    const lookOn = typeof window !== 'undefined' && window.__driftLook === true;
    // Room for every car's wheels, with some to spare so it is not rebuilt
    // for each car that turns up. See _wheelPool.
    if (this.vehicles.length * 4 > this.wheelCap) this._wheelPool(this.vehicles.length + 16);
    const replaying = this.replay.playing;
    if (!replaying) this._cullTraffic();
    for (const v of this.vehicles) {
      if (replaying) {
        if (!this.replay.pose(v)) continue;
      } else {
        v.view.position.lerpVectors(v.prevPos, v.position, alpha);
        v.view.quaternion.copy(v.prevQuat).slerp(v.quaternion, alpha);
        if (lookOn && v.isPolice && v !== this.player) this._driftLook(v, dt);
        // The wheels stay on the road: the lean is the body's. Leant with it, the outside ones went into the ground.
        _wheelQ.copy(v.view.quaternion);
        if (v.isPolice && v !== this.player && !v.remote) this._leanLook(v, dt);
      }
      if (replaying) _wheelQ.copy(v.view.quaternion);
      // The wheels, the lamps and the camera all have to agree with the body
      // they are attached to, so everything below works off the drawn pose.
      _drawn.position = v.view.position;
      _drawn.quaternion = v.view.quaternion;
      _drawn.up = _up.copy(AXIS_Y).applyQuaternion(v.view.quaternion);
      // Tipped over, it is the bodywork that rests, and on the hills on a
      // collider sunk HILL_SINK under what is drawn; nor does the box reach out
      // over the wheels. "Sometimes when I go on my side, my wheels fade through
      // the floor." Drawn up by however far its lowest wheel or corner is under.
      const drawnY = v.view.position.y;
      if (_up.y < TIPPED_FROM) v.view.position.y += this._tippedLift(v, _up);
      else if (!v.dormant && !v.spec.boat && (v.view.visible || v._far || !v.isTraffic)) v.view.position.y += this._landedLift(v, _wheelQ);
      // The bonnet view up with it: the body came up round it on a landing. "When you go up a hill fast or you hit ground, the camera
      // goes through the body almost." `window.__oldHoodLift`.
      if (v === this.player && !replaying && !this.slowMo && this.camera3.onHood && !window.__oldHoodLift) this.camera.position.y = this.camera3.pos.y + v.view.position.y - drawnY;

      // Every wheel is one instance of the same 0.34 m by 0.26 m tyre, scaled
      // to whatever this car actually runs on -- wider still at the rear if
      // the spec asks for it, which is purely visual.
      const s = v.spec;
      const rs = s.wheelRadius / 0.34;
      _wheelUp.copy(AXIS_Y).applyQuaternion(_wheelQ);
      for (let i = 0; i < 4 && !s.boat && (v.view.visible || !v.isTraffic); i++) {
        const w = v.wheels[i];
        _wheelPose.position = v.view.position;
        _wheelPose.quaternion = _wheelQ;
        _wheelPose.up = _wheelUp;
        v.wheelCentre(i, _v, _wheelPose);
        // Front wheels pointing where the car is going, not where the body
        // is: the opposite lock of the drift look below.
        _qA.setFromAxisAngle(AXIS_Y, w.front ? w.steer - (v.lookYaw || 0) * DRIFT_LOOK_LOCK : w.steer);
        _qB.setFromAxisAngle(AXIS_X, -w.spin);
        _qC.copy(_wheelQ).multiply(_qA).multiply(_qB);
        // How wide it is drawn: the spec's look if it has one (a fire engine's twin rear tyres), else the tyre the physics runs on.
        const width = w.front ? (s.wheelLookWidth || s.wheelWidth)
          : (s.wheelLookWidthRear || s.wheelWidthRear || s.wheelLookWidth || s.wheelWidth);
        _scale.set(width / 0.26, rs, rs);
        _m.compose(_v, _qC, _scale);
        // Yours as fitted in the customization menu (game/cosmetics.js dressCar), else the car's own.
        this.wheelPool.add(v.wheelLook || wheelStyleOf(s, w.front), _m);
        wi++;
      }

      // Lit in a chase, or for the second of a "move along" blip from a patrol
      // car you are sitting in front of (Officer._warnIfBlocked).
      // Or on a suspect's tail, whatever the player's wanted level.
      // Your own car is lit when you say so (Q / SIRENS), and nothing else.
      // Never a wreck's: "when you wreck them, I want the police lights to turn off."
      const lit = !v.disabled && (v === this.player ? v.sirenOn
        : this.heat.tier > 0 || v.blipFor > 0 || v.onCall || v.sirenOn);
      if (v.isPolice && !v.unmarked && lit) {
        // Each body puts its bar somewhere different; the body says where. An
        // imported one carries the offsets on the object (it is a whole scene,
        // not one geometry), a generated one on its geometry.
        const lamps = v.view.userData.lamps
          || (v.view.geometry && v.view.geometry.userData.lamps)
          || LAMP_OFFSETS;
        this.lights.place(v, lamps, v.lampPhase || 0, _drawn, !!v.inspecting);
      }
      // An ambulance or a fire engine on a call (game/emergency.js): red and white, from the lamps the model is fitted with.
      if (v.isService && v.serviceLit && !v.disabled) {
        const lamps = v.view.userData.lamps || (v.view.geometry && v.view.geometry.userData.lamps) || LAMP_OFFSETS;
        this.lights.place(v, lamps, v.lampPhase || 0, _drawn, 'ems');
      }
      // The fire boat's blue lamps, with the fire crew's siren on (game/boats.js).
      if (v.isBoat === 'fire' && v.sirenOn && !v.disabled && v.view.userData.lamps) this.lights.place(v, v.view.userData.lamps, v.lampPhase || 0, _drawn, false);
      if (v.hazards) this.hazards.place(v, _drawn);
    }

    this.wheelPool.end();
    if (replaying) this.replay.aim(this.camera, dt);
    else if (this.slowMo) this._slowMoAim();
    if (this.parkedCars) this.parkedCars.lights(this.hazards);
    this.lights.end();
    this.hazards.end();
    const night = !!(this.weather && this.weather.night);
    this._drawFarCars(replaying, night);
    // Lights in the dark only: "the lights are good in the dark, but not good in the day".
    this.runningLights.update(replaying || !night ? [] : this.traffic.cars, this.camera);

    // ---- keep the shadow frustum on the player ----
    const p = this.player.position;
    this.sun.target.position.copy(p);
    this.sun.position.set(p.x + 110, p.y + 175, p.z + 80);
    if (this.weather && this.weather.sky) {
      this.weather.sky.reflect(this.renderer, this.scene);
      this.weather.sky.update(this.camera, dt);
    }

    const warmed = this._warmStep();
    this.renderer.render(this.scene, this.camera);
    if (warmed) warmed();

    if (this.debug) this._drawDebug();
  }

  /**
   * Traffic out of the picture is not drawn. Car bodies have three's own culling off, so every traffic car was drawn every
   * frame wherever it was, and again for its shadow: 5,600 triangles twice over, behind you and past the fog
   * (tests/busyroads.js).
   */
  _cullTraffic() {
    const c = this.camera, fog = this.scene.fog;
    c.updateMatrixWorld();
    _m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_m);
    const far = fog ? fog.far : Infinity;
    for (const car of this.traffic.cars) {
      const v = car.v, d = v.position.distanceTo(c.position);
      _ball.center.copy(v.position);
      _ball.radius = 8;
      const show = d < 45 || (d < far && _frustum.intersectsSphere(_ball)), stand = this.farCars.has(v.specKey);
      // Far off, its stand-in, faded in over it (game/farcars.js).
      v._far = show && stand && d > FAR_FADE0;
      v.view.visible = show && !(stand && d > FAR_FADE1);
      if (!this.farCars.casts(v.specKey)) {
        const shadow = this.renderer.shadowMap.enabled && d < SHADOW_TRAFFIC;
        if (v._shadowOn !== shadow) {
          v._shadowOn = shadow;
          v.view.traverse((o) => { if (o.isMesh) o.castShadow = shadow; });
        }
      }
    }
  }

  /** The stand-ins of cars far off, the parked cars, and the cars' shadows (game/farcars.js, game/parked.js). */
  _drawFarCars(replaying, night) {
    const f = this.farCars, c = this.camera;
    f.begin(c, night, this.renderer.shadowMap.enabled ? this.player.position : null);
    if (!replaying) {
      for (const { v, paint } of this.traffic.cars) if (v._far) f.add(v.specKey, v.view.position, v.view.quaternion, paint, v.view.position.distanceTo(c.position));
    }
    for (const v of this.vehicles) if (v.view && v.view.parent && (v.view.visible || v.isTraffic)) f.cast(v.specKey, v.view.position, v.view.quaternion);
    if (this.parkedCars) {
      c.updateMatrixWorld();
      _m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_m);
      this.parkedCars.draw(f, c, _frustum);
    }
    f.end();
  }

  _resize() {
    this._sizedW = window.innerWidth;
    this._sizedH = window.innerHeight;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  /** The board back up, a few places at a time, once the machine has been keeping up (BOARD_FPS). Every half second, _trackPerformance. */
  _trackBoard() {
    if (window.__oldBoard || this.vehicleLimit >= MAX_VEHICLES || (this.heat && this.heat.lockdown)) { this._boardGood = 0; return; }
    this._boardGood = this.fps >= BOARD_FPS ? (this._boardGood || 0) + 0.5 : 0;
    if (this._boardGood < (this._boardWait || BOARD_AFTER)) return;
    this._boardGood = 0;
    this.vehicleLimit = Math.min(MAX_VEHICLES, this.vehicleLimit + BOARD_STEP);
  }

  /** Drop quality automatically rather than letting the frame rate collapse. */
  _trackPerformance(dt) {
    this.fpsAccum += dt;
    this.frames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.frames / this.fpsAccum;
      this.frames = 0;
      this.fpsAccum = 0;
      this.fpsTimer += 0.5;
      this._trackResolution();
      this._trackBoard();

      if (this.fpsTimer > 3) {
        if (this.fps < 40 && this.quality === 2) {
          this.quality = 1;
          this.renderer.shadowMap.enabled = false;
          this.scene.traverse((o) => { if (o.isMesh) o.castShadow = false; });
          this.radio('[graphics] shadows off to hold frame rate');
          this.fpsTimer = 0;
        } else if (this.fps < 28 && this.quality === 1) {
          this.quality = 0;
          this._setResolution(RESOLUTIONS.length - 1);
          this.radio('[graphics] reduced resolution to hold frame rate');
          this.fpsTimer = 0;
        } else if (this.fps < 26 && this.quality === 0 && !this.trafficCut) {
          // Before any police: less traffic. In a two-player game on Wexbury, "constant lag ... with the traffic" and "hardly
          // any police cars ... one to level 5", two patrol cars: the rungs below took the police away while every traffic car
          // stayed. Half the traffic first (game/traffic.js).
          this.trafficCut = true;
          this.radio('[graphics] less traffic to hold frame rate');
          this.fpsTimer = 0;
        } else if (this.fps < 26 && this.quality === 0 && this.heat && this.heat.lockdown && this.vehicleLimit > LOCK_FLOOR) {
          // In the lockdown, a few at a time: "there were only like 15 police on me. Why aren't there loads and loads more?"
          // The two rungs below took a laptop from its lockdown board straight to 22, twelve police.
          this.vehicleLimit = Math.max(LOCK_FLOOR, this.vehicleLimit - LOCK_SHED);
          this.radio('[graphics] fewer units to hold frame rate');
          this.fpsTimer = 0;
        } else if (this.fps < 26 && this.quality === 0 && !(this.heat && this.heat.lockdown) && this.vehicleLimit > 22) {
          // Last resort, and the only one that touches the game rather than
          // the picture: a smaller pursuit. Eighteen cars cost about twice the
          // simulation time of nine, which a phone does not always have, and
          // the board now starts at forty.
          //
          // Two rungs, because of that. Forty straight down to fourteen is a
          // chase visibly falling apart on a machine that only needed a bit of
          // help; 22 is roughly where the board sat before the cap was raised,
          // and a machine that cannot hold even that drops to fourteen on the
          // next check.
          this.vehicleLimit = 22;
          this._boardWait = (this._boardWait || BOARD_AFTER / 2) * 2;
          this.radio('[graphics] fewer units to hold frame rate');
          this.fpsTimer = 0;
        } else if (this.fps < 26 && this.quality === 0 && !(this.heat && this.heat.lockdown) && this.vehicleLimit > 14) {
          this.vehicleLimit = 14;
          this._boardWait = (this._boardWait || BOARD_AFTER / 2) * 2;
          this.radio('[graphics] fewer units again to hold frame rate');
          this.fpsTimer = 0;
        }
      }
    }
  }

  /**
   * The picture's resolution, a step down when frames are late and back up when they are not. Only kept down if that is what
   * made them late: a step that does not buy a twenty-fifth more frames is put back, and not tried again for two minutes
   * (the graphics chip was waiting on the rest of the game, and a softer picture buys nothing).
   */
  _trackResolution() {
    const r = this._res || (this._res = { step: 0, for: 0, trial: 0, hold: 8, up: 20, good: 0 });
    r.for += 0.5;
    r.hold -= 0.5;
    if (r.trial) {
      // The first second is the buffers being made again.
      if (r.for < 4) return;
      if (this.fps < r.trial * 1.04 && this.fps < RES_UP) { this._setResolution(r.step - 1); r.hold = 120; }
      r.trial = 0;
      r.for = 0;
      return;
    }
    r.good = this.fps >= RES_UP ? r.good + 0.5 : 0;
    if (this.fps < RES_DOWN && r.hold <= 0 && r.for >= 2 && r.step < RESOLUTIONS.length - 1) {
      r.trial = this.fps;
      if (r.raised) { r.up = Math.min(300, r.up * 2); r.raised = false; }
      this._setResolution(r.step + 1);
    } else if (r.step > 0 && r.good > r.up) {
      r.raised = true;
      this._setResolution(r.step - 1);
    }
  }

  _setResolution(step) {
    const r = this._res || (this._res = { step: 0, for: 0, trial: 0, hold: 8, up: 20, good: 0 });
    r.step = Math.max(0, Math.min(RESOLUTIONS.length - 1, step));
    r.for = r.good = 0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1) * RESOLUTIONS[r.step]);
    this._resize();
  }

  _drawDebug() {
    const p = this.player;
    const d = this.dispatcher;
    const w = p.wheels;
    const roles = {};
    for (const u of d.units) roles[u.role] = (roles[u.role] || 0) + 1;

    this.debugEl.textContent = [
      `fps ${this.fps.toFixed(0)}   cars ${this.vehicles.length}   quality ${this.quality}`,
      `speed ${(p.speed * 3.6).toFixed(0)} km/h   rpm ${p.rpm.toFixed(0)}   gear ${p.gear}`,
      `body slip ${(p.slipAngleBody * 57.3).toFixed(1)}°   yaw ${p.yawRate.toFixed(2)} rad/s`,
      `grounded ${p.grounded}/4   damage ${(p.damage * 100).toFixed(0)}%`,
      `loads  FL ${w[0].load.toFixed(0)}  FR ${w[1].load.toFixed(0)}`,
      `       RL ${w[2].load.toFixed(0)}  RR ${w[3].load.toFixed(0)}`,
      `slip   FL ${w[0].slip.toFixed(2)}  FR ${w[1].slip.toFixed(2)}`,
      `       RL ${w[2].slip.toFixed(2)}  RR ${w[3].slip.toFixed(2)}`,
      `heat ${this.heat.value.toFixed(2)} (tier ${this.heat.tier})  seen ${d.knowledge.seen}`,
      `roles ${JSON.stringify(roles)}`,
      `pit ${d.activePit ? d.activePit.callsign : '-'}  box ${d.boxAssignment ? d.boxAssignment.size : 0}`,
    ].join('\n');
  }
}

/**
 * Yield to the browser so the loading bar repaints between build phases.
 * Deliberately not requestAnimationFrame: a tab that is not compositing never
 * fires one, and the whole boot would hang.
 */
function frame() {
  return new Promise((r) => setTimeout(r, 16));
}

const game = new Game();
window.__game = game;

/**
 * Start at the menu unless a map was already chosen this session -- so pressing
 * M reloads back to the menu, but an accidental refresh drops you straight back
 * into the map you were playing.
 */
function launch(mapDef) {
  // Remembering the map is what makes a refresh drop you back into the game
  // instead of the menu -- but a multiplayer game cannot be rejoined that way,
  // because the connection went with the page. Send those back to the menu.
  if (session.active) sessionStorage.removeItem('pc.map');
  else sessionStorage.setItem('pc.map', mapDef.id);
  game.mapDef = mapDef;
  // The menu is in the page from the start and only hid itself when a map card
  // was clicked, so a refresh straight back into a map left its headings drawn
  // over the game.
  hideMenu();
  boot.show();
  game.init().catch((e) => {
    const el = document.getElementById('booterr');
    if (el) el.textContent += 'INIT FAILED: ' + (e.stack || e) + '\n';
    throw e;
  });
}

const chosen = sessionStorage.getItem('pc.map');
if (chosen && MAPS.some((m) => m.id === chosen)) launch(mapById(chosen));
else showMenu(launch);
// Exposed so the behaviour tests can drive the player with the same controller
// the police use, and inspect roles by name.
window.__modules = { Driver, SKILL, Officer, ROLE, SPECS, THREE, GameAudio };
