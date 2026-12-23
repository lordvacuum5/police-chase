// Boats, on a map with a sea (Saltmouth) or a river with room for them (Ashfield): "let's chuck in the boats ... fire boats, police
// boats", and "on the American map, there's a river ... make it so you can drive a boat underneath [the bridges]". Ashfield's are at the
// port's landing stage (world/cityport.js), all six; a bridge over the river is not the ground there (`bedAt`, world/citygen.js).
//
// Moored alongside the harbour's arms (world/seasidetown.js planMoorings): "there should always be 3 or 4 boats ... on the not the pier
// but the other bit, the jetty. If you make sure you can drive your car onto the jetty ... you should be able to get in those boats, like
// getting in another car almost." Stopped on the arm beside one, F takes it (game/steal.js: BOARD_FOR s the first time, as a car you
// left after that; BOARD_REACH, a boat lies further out than a car parks); your car stays on the arm, and F by it gets you back.
//
// Whose boat (boardRefusal): "make sure you can't get in police or fire ... boats ... but if you are the fire crew, then yeah, you can."
// The getaway driver takes the launches and the speedboats; the police their boat, moored on the east arm; the fire crew the fire boat,
// off the lifeboat station; the ambulance none. The fire crew can start afloat (wantsFireBoat), their engine parked by the lifeboat
// station (Ashfield: the boats' office on the quay), and afloat their fires are by the water (_fireCalls).
//
// Afloat with the police after you, police boats come in from the edge of the map (POLICE_*, EDGE_*): they see as the cars do, lose you as
// the cars do, and alongside you with you stopped you are being caught, on the same clock. Police cars that drive into the sea after you flood
// (Game._checkWater), as yours would.
//
// Aground (_aground): "I imagine people will beach their boats ... if you're a criminal boat, then you just basically have to sit there
// until the police get to you, and you'll get busted ... if you're like police boat or fireboat and you are literally just on the land
// and you're stuck there for like 20 seconds, then a thing pops up saying respawn, and you respawn at the fireboat or police boat
// station." Not wanted, the getaway driver's boat goes back to the jetty the same way.
//
// In a multiplayer game too, each boat known by its mooring (`b0`.. in its colour, net/session.js). Not in the daily.

import * as THREE from 'three';
import { boatSpec } from './vehicles.js';
import { Vehicle } from '../physics/vehicle.js';
import { EDGE_FACE, raycast, groups, GROUP, addStaticBox } from '../physics/world.js';
import { session, AI_ID } from '../net/session.js';
import { clamp, dist2 } from '../util/math.js';
import { addCannon } from './emergency.js';
import { Slipway } from './slipway.js';
import { policeBoatModel, fireBoatModel, launchModel, speedboatModel } from './boatmodels.js';

/** The police boats: come out when you have been afloat this long with stars, s; their top pace, m/s. */
const POLICE_AFTER = 4;
const POLICE_PACE = 34;
/**
 * Where from: "I need multiple police boats to spawn sort of at the edge of the map. I'm not looking in their direction and haven't looked
 * at their direction for a while." Spots of open water along the map's edge (a river's two ends), EDGE_IN m in, EDGE_STEP m apart; one
 * the camera has not been turned to for EDGE_UNSEEN s, at least EDGE_FROM m off; if there is none, after EDGE_WAIT s the one longest
 * unlooked at that is not in the picture now.
 */
const EDGE_IN = 75, EDGE_STEP = 60, EDGE_UNSEEN = 8, EDGE_FROM = 250, EDGE_WAIT = 12;
/** On its way from there it is this much quicker, further off than FAR_OFF m; and until it first has you in sight, or COMING_FOR s, the
 * force has not lost you (Dispatcher._updateKnowledge, Heat.update): you had got away before they came. */
const FAR_PUSH = 2.4, FAR_OFF = 220, COMING_FOR = 60;
/** Lost you: they look about within this of where you were last seen, m. */
const LOOK_ROUND = 260, LOOK_PACE = 18;
const _dir = new THREE.Vector3();
const STILL = { x: 0, y: 0, z: 0 }, NOBODY = [];
/**
 * Wanted, in a car by the water: "if you're near the ocean, I think a police boat should kind of try and stay parallel with you, if you're
 * a car even." Water within SHADOW_SHORE m of you for SHADOW_AFTER s and one comes, from the edge as the others do, and keeps level with
 * you SHADOW_OFF m further out than the nearest water it can lie in. It is not a pair of eyes: it goes where the others see you.
 */
const SHADOW_SHORE = 170, SHADOW_AFTER = 5, SHADOW_OFF = 18, SHADOW_LEAD = 2.5;
/** How many after you, by stars (index), and this long between one and the next, s; one wrecked is replaced after POLICE_AGAIN s. */
const POLICE_MANY = [2, 2, 2, 3, 3, 4, 4];
const POLICE_NEXT = 1.5;
const POLICE_AGAIN = 20;
/** They ram from RAM_STARS stars, you going faster than RAM_OVER m/s; after a hit, this long before the next, s. */
const RAM_STARS = 1;
const RAM_OVER = 4;
/** They look this far ahead for other boats to go round, m. */
const BOAT_ROUND = 45;
const RAM_REST = 1.2, RAM_REST_ONE = 3.5;   // at one star
/** A holed boat (_leak): from this damage; this long afloat, s; the share of its push lost by the end, and how far down it goes, m. */
const LEAK_AT = 0.985;
const LEAK_FOR = 30;
const LEAK_SLOW = 0.55;
const LEAK_DOWN = 1.3;
/** Alongside (this near, m) with you under BUST_SLOW m/s: being caught, on the same clock and bar as by a car (Heat._checkBust). */
const BUST_NEAR = 12;
/** Nearer than this, m, it coasts: alongside, not pushing you on. */
const COAST_IN = 9;
const BUST_SLOW = 2;
/** How far ahead it looks for land, m, and how much it swings off for it. */
const LOOK = 26;
/**
 * The fire boat's monitor: "make the fireboats put out the fire". Space (or the mouse held, or the pad's X) and it plays on the nearest
 * thing burning within FIREBOAT_REACH m -- further than the engine's hose (game/servicemode.js HOSE_MAX 46), it is a boat's monitor and
 * the fire is ashore. Puts each square out as the hose does (HOSE_DOUSE 0.8 a second, a building's 0.2) over FIREBOAT_SPLASH m.
 */
const FIREBOAT_REACH = 80;
const FIREBOAT_SPLASH = 5;
const FIREBOAT_DOUSE = 0.8;
const FIREBOAT_DOUSE_BUILDING = 0.14;
const SHORE_ROAD = 45, SHORE_ROAD_NEAR = 80;
/** Stuck against something: astern this long, s. */
const BACK_FOR = 2.5;
/** Aground -- not all four corners of the hull in the water, and no more than STUCK_NEAR m got in all that time -- this long, s: the way
 * back offered. */
const STUCK_FOR = 20;
const STUCK_NEAR = 3;
const AGROUND_SLOW = 1.5;
/** The fire crew afloat: fires by the water, within this of somewhere the boat can lie, m. The water near enough the land, m; the grid
 * it is looked for on, m; how deep for the boat, m. */
const SHORE_FIRE = 55;
const SHORE_NEAR = 24;
const SHORE_STEP = 20;
const SHORE_DEEP = 1.0;
/** In front of a building's burning side (_facing): the cosine off straight out from it. */
const SHORE_FACING = 0.6;
/** shoreFor: how many of those it tries, nearest first; the monitor's nozzle over the water, m (the fire boat's, measured: 2.1). */
const BOAT_SPOT_TRIES = 10, NOZZLE_UP = 2.1;
/**
 * Afloat, only fires this much of whose windows the monitor can reach from the water, and none of them higher over it than this, m: "I
 * found it really hard to put out a fire because it was so high up ... too far away, too high up on a building. I couldn't actually reach it."
 */
const BOAT_REACHES = 0.8, BOAT_HIGH = 16;
/** The computer's fire boat (_aiFireBoat): its pace, m/s; lain this near its spot, m, it sprays; no nearer you than this does the station's set off, m. */
const AI_PACE = 14, AI_THERE = 9, AI_NOT_BY_YOU = 40;
const AI_SOLID = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP);
/** Two boats at one mooring lie this far apart, m (Boats._berth). Every REMOOR s, a mooring whose boat has gone with its player gets another. */
const BERTH = 11, REMOOR = 4;
/** A multiplayer guest's fire engine, left by the lifeboat station for the fire boat, this much further up for each crew before them, m. */
const PARK_APART = 9.5;
/**
 * Boats about on the water, as traffic is on the roads: "they should also be driving sometimes, just kind of around us like traffic, but
 * traffic in the sea". This many at once; made from SEA_FROM to SEA_TO m off you, out of sight, gone past SEA_GONE; each goes from one
 * open spot to the next in a clear line, SEA_LEG m, a launch at SEA_PACE[0] m/s and a speedboat at SEA_PACE[1]. On your own only.
 */
const SEA_MANY = 4;
const SEA_FROM = 120, SEA_TO = 520, SEA_GONE = 700;
const SEA_LEG = [120, 380];
const SEA_PACE = { launch: 6, speedboat: 12 };
/** How much water round it a boat about keeps to, m, and how near another boat ahead slows it. */
const SEA_ROOM = 14, SEA_CLEAR = 22;
/** A boat there for looks: its model this much over the water, m (what one afloat settles at). */
const STILL_UP = 0.15;
/** The launches' and the speedboats' colours, in turn. */
const CIVIL_PAINT = [0xf1efe8, 0xd8342a, 0x2a6f9e, 0xf2c21b, 0x2e6b3a];
/** The fire crew's choice, in the menu: their engine, or the fire boat (core/menu.js). */
export const FIRE_VEHICLE_KEY = 'pc.fireVehicle';

/** Which side you are on, for the boats: 'runner', 'police', 'fire' or 'ems'. */
export function boatSide(g) {
  if (g.serviceMode === 'fireengine') return 'fire';
  if (g.serviceMode === 'ambulance') return 'ems';
  return g.soloPolice || g.netChaser ? 'police' : 'runner';
}

/**
 * May the runner take a boat? Yes, since they can be stopped in one (2026-12-23: _leak, the police boats' ramming, cars along the shore). It was off: "if I get into a boat on 1 to level 6, they basically just can't bust me. I can just basically
 * drive around forever. So just make it so when you're the fugitive, you can't get into boats at the moment. Make it easy to change back."
 * `window.__runnerBoats = false` for that. (The police and the fire crew have theirs either way. `window.__runnerBoats` is the same, for the rigs.)
 */
const RUNNER_BOATS = true;

/** Why you may not take this boat, or null if you may. */
export function boardRefusal(g, v) {
  const side = boatSide(g), k = v && v.isBoat;
  if (!k) return null;
  if (k === 'police') return side === 'police' ? null : 'That is the police boat';
  if (k === 'fire') return side === 'fire' ? null : 'That is the fire boat';
  if (side === 'runner') return (window.__runnerBoats ?? RUNNER_BOATS) ? null : 'The boats are locked up for now';
  return side === 'police' ? 'Yours is the police boat' : side === 'fire' ? 'Yours is the fire boat' : 'No boat for the ambulance';
}

/** The fire crew chose the fire boat (and the map has one). */
export function wantsFireBoat() {
  try { return sessionStorage.getItem(FIRE_VEHICLE_KEY) === 'boat'; } catch (e) { return false; }
}


/** A police boat after you, and its crew: a lookout like any unit (Dispatcher._updateKnowledge), a dot on the map (Hud). */
class Crew {
  constructor(v, from = null) { this.v = v; this.from = from; this.role = 'pursue'; this.coming = from ? COMING_FOR : 0; }
  get vehicle() { return this.v; }
  get disabled() { return this.v.disabled; }
  distanceTo(at) { return this.v.position.distanceTo(at); }
}

export class Boats {
  constructor(game) {
    this.game = game;
    this.boats = [];
    this.force = [];          // the police boats after you: { v, and what each is at }
    this._afloat = 0;
    this._stuck = 0;
    this.offer = null;
    this.sea = [];
    const map = game.world && game.world.__map;
    this._still(map);
    const spots = map && map.boatSpots;
    if (!spots || !map.waterAt || game.daily || game.runner || window.__noBoats) return;
    Vehicle.waterAt = map.waterAt;
    // On the fire boat's stern: it said SALTMOUTH on Ashfield's river.
    this.port = game.mapDef ? game.mapDef.name.replace(' City', '') : undefined;
    // Which corners of a hull are on the ground (physics/vehicle.js _boatPass).
    // The bed under them, where the map tells it from the bridges over them.
    this.ground = map.bedAt && !window.__oldUnderBridge ? map.bedAt : game.sim.heightAt;
    Vehicle.groundAt = this.ground;
    this.map = map;
    this.mouth = map.harbourMouth || null;
    this.spots = spots;
    this._moor();
    this.slip = window.__noSlip ? null : new Slipway(game, map);
    const fire = game.service && game.service.kind === 'fireengine';
    // (The host's, with others in the game: one of them may be the crew of the fire boat. A guest's fires are the host's.)
    if (game.emergency && !game.emergency.mirror && (fire || session.active)) this._fireCalls();
    if (fire && game.emergency) {
      // Found now, at the start, not at the first call (60 ms).
      this._shore = this._findShore();
    }
    this._boatStart = fire && wantsFireBoat();
  }

  /** The harbour's boats that are only there to look at: the new models, one draw a material for all of a kind and colour. */
  _still(map) {
    const at = map && map.stillBoats;
    if (!at || !at.length || !map.waterAt) return;
    const g = this.game, kinds = new Map();
    at.forEach((s, i) => {
      const kind = i % 3 === 2 ? 'speedboat' : 'launch', paint = CIVIL_PAINT[(i * 2 + 1) % 4], key = `${kind}:${paint}`;
      if (!kinds.has(key)) kinds.set(key, { kind, paint, at: [] });
      kinds.get(key).at.push(s);
      const lv = map.waterAt(s.x, s.z) ?? 0;
      addStaticBox(g.world, s.x, lv + 0.6, s.z, 1.2, 1.4, 3.4, GROUP.BUILDING, s.heading);
    });
    const at4 = new THREE.Matrix4(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const k of kinds.values()) {
      const model = boatModel(k.kind, k.paint, this.port);
      model.position.set(0, 0, 0); model.quaternion.identity();
      model.updateMatrixWorld(true);
      model.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        const im = new THREE.InstancedMesh(o.geometry, o.material, k.at.length);
        im.name = 'still-boats';
        k.at.forEach((s, i) => {
          at4.compose(new THREE.Vector3(s.x, (map.waterAt(s.x, s.z) ?? 0) + STILL_UP, s.z), q.setFromAxisAngle(up, s.heading), one);
          im.setMatrixAt(i, m.multiplyMatrices(at4, o.matrixWorld));
        });
        im.computeBoundingSphere();
        g.scene.add(im);
      });
    }
  }

  /** A spot of open water, clear of the land and of anything standing in it, or null. */
  _seaSpot(x, z) {
    const lv = this.map.waterAt(x, z);
    return lv !== null && Math.abs(x) < EDGE_FACE - 60 && Math.abs(z) < EDGE_FACE - 60 && this._open(x, z, SEA_ROOM) && !this._solidAt(x, z, lv);
  }

  /** The next spot for a boat about: a leg off in open water, a clear way to it, ahead of it rather than behind. */
  _seaNext(from, fx, fz) {
    for (let i = 0; i < 6; i++) {
      const L = SEA_LEG[0] + Math.random() * (SEA_LEG[1] - SEA_LEG[0]);
      let q;
      if (this.map.waterWay) {
        // Up or down the river by its middle, a little to one side.
        const line = this.map.waterLine || [], sg = i < 3 ? Math.sign(fz || 1) : -Math.sign(fz || 1);
        const near = line.filter((p) => (p.z - from.z) * sg > 60 && Math.abs(p.z - from.z) < SEA_LEG[1]);
        const p = near[Math.floor(Math.random() * near.length)];
        q = p && this._seaSpot(p.x + sg * 6, p.z) ? { x: p.x + sg * 6, z: p.z } : null;
        if (q) return q;
        continue;
      }
      const a = Math.atan2(fx, fz) + (Math.random() - 0.5) * (i < 3 ? 1.8 : 6.2);
      q = { x: from.x + Math.sin(a) * L, z: from.z + Math.cos(a) * L };
      if (this._seaSpot(q.x, q.z) && this._lineOpen(from, q)) return q;
    }
    return null;
  }

  /** Boats about on the water (SEA_MANY). */
  _seaTraffic(dt) {
    const g = this.game, p = g.player;
    if (session.active || window.__noSeaTraffic || !p) return;
    this._seaT = (this._seaT || 0) - dt;
    if (this._seaT <= 0 && this.sea.length < SEA_MANY) {
      this._seaT = 1;
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * Math.PI * 2, r = SEA_FROM + Math.random() * (SEA_TO - SEA_FROM);
        let x = p.position.x + Math.cos(a) * r, z = p.position.z + Math.sin(a) * r;
        // On a river, somewhere along it: a ring round you is nearly all dry land.
        const line = this.map.waterLine;
        if (line && line.length) {
          const on = line.filter((q) => { const d = dist2(q.x, q.z, p.position.x, p.position.z); return d > SEA_FROM && d < SEA_TO; });
          if (!on.length) break;
          ({ x, z } = on[Math.floor(Math.random() * on.length)]);
        }
        if (!this._seaSpot(x, z) || g.vehicles.some((v) => !v.removed && dist2(v.position.x, v.position.z, x, z) < 40)) continue;
        if (g.seenByAnyone && g.seenByAnyone({ x, y: this.map.waterAt(x, z), z })) continue;
        const h = Math.random() * Math.PI * 2, to = this._seaNext({ x, z }, Math.sin(h), Math.cos(h));
        if (!to) continue;
        const kind = Math.random() < 0.55 ? 'launch' : 'speedboat';
        const v = this._make(kind, x, z, Math.atan2(to.x - x, to.z - z), false, CIVIL_PAINT[Math.floor(Math.random() * CIVIL_PAINT.length)]);
        if (!v) break;
        v.aiDriven = true;
        v.seaTraffic = true;
        this.sea.push({ v, to, still: 0, pace: SEA_PACE[kind] * (0.85 + Math.random() * 0.3) });
        break;
      }
    }
    for (const s of this.sea.slice()) {
      const v = s.v, drop = () => { this.sea.splice(this.sea.indexOf(s), 1); };
      if (v.removed || v === p) { v.aiDriven = false; drop(); continue; }
      const off = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
      if ((off > SEA_GONE || s.still > 12) && !(g.seenByAnyone && g.seenByAnyone(v.position))) { v.removed = true; g.removeVehicle(v); drop(); continue; }
      if (v.disabled) { v.setControls({ steer: 0, throttle: 0, brake: 1, handbrake: 1 }); s.still += dt; continue; }
      if (!s.to || dist2(v.position.x, v.position.z, s.to.x, s.to.z) < 25) {
        s.to = this._seaNext(v.position, v.forward.x, v.forward.z);
        if (!s.to) { s.still += dt; v.setControls({ steer: 0, throttle: 0, brake: 0, handbrake: 0 }); continue; }
      }
      const way = this.map.waterWay ? this.map.waterWay(v.position.x, v.position.z, s.to.x, s.to.z) : s.to;
      let err = Math.atan2(way.x - v.position.x, way.z - v.position.z) - Math.atan2(v.forward.x, v.forward.z);
      // Another boat ahead: round it, to the right, and slower.
      let pace = s.pace;
      for (const o of g.vehicles) {
        if (o === v || o.removed || !o.isBoat) continue;
        const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z, d = Math.hypot(dx, dz);
        if (d > SEA_CLEAR || dx * v.forward.x + dz * v.forward.z < d * 0.5) continue;
        err -= 0.9;
        pace *= 0.6;
        break;
      }
      err = Math.atan2(Math.sin(err), Math.cos(err));
      if (Math.abs(err) > 1) pace *= 0.5;
      const along = v.linvel.x * v.forward.x + v.linvel.z * v.forward.z;
      v.setControls({ steer: clamp(err * 1.4, -1, 1), throttle: along < pace ? clamp((pace - along) / 4, 0.15, 1) : 0, brake: along > pace + 2 ? 0.5 : 0, handbrake: 0 });
      // Against something: somewhere else.
      s.still = v.speed < 0.8 ? s.still + dt : 0;
      if (s.still > 4 && s.still < 4 + dt * 1.5) s.to = this._seaNext(v.position, -v.forward.x, -v.forward.z);
    }
  }

  /** The first police boat out, for the rigs. */
  get police() { return this.force.length ? this.force[0].v : null; }

  set police(v) { this.force = v ? [new Crew(v)] : []; }

  /** The crews with eyes for you: only with you afloat. */
  get lookouts() { return this._afloat > 0 && !window.__oldBoatEyes ? this.force : NOBODY; }

  /** One still on its way to you, told where you are. */
  get coming() { return this._afloat > 0 && !window.__oldBoatEyes && this.force.some((f) => f.coming > 0 && !f.v.disabled); }

  /** One alongside you, stopped: you are being caught. Not once you are off it and running for a car (game/steal.js). */
  get alongside() {
    const p = this.game.player;
    if (!(this._afloat > 0) || (p.speed || 0) >= BUST_SLOW || (this.game.steal && this.game.steal.job && this.game.steal.job.ashore)) return false;
    return this.force.some((f) => !f.v.disabled && dist2(f.v.position.x, f.v.position.z, p.position.x, p.position.z) < BUST_NEAR);
  }

  /** Every boat on its mooring. */
  _moor() {
    const g = this.game;
    this.boats = [];
    this.fireBoat = null;
    for (let i = 0; i < this.spots.length; i++) if (!this._elsewhere(i)) this._moorOne(i);
  }

  /** The boat of mooring `i`, on it. Which it is goes with it (packCar: colourKey), so on everybody's screen the same one has gone. */
  _moorOne(i) {
    const g = this.game, s = this.spots[i];
    const v = this._make(s.kind, s.x, s.z, s.heading, false, CIVIL_PAINT[i % CIVIL_PAINT.length]);
    if (!v) return;
    v.home = s;
    v.colourKey = `b${i}`;
    this.boats.push(v);
    if (s.kind === 'fire') this.fireBoat = v;
    if (g.steal && !g.steal.left.includes(v)) g.steal.left.push(v);
  }

  /** Is the boat of mooring `i` somebody else's just now, in a multiplayer game? */
  _elsewhere(i) {
    for (const v of (this.game.netCars || new Map()).values()) if (v.isBoat && v.colourKey === `b${i}` && !v.removed) return true;
    return false;
  }

  /** In a multiplayer game: a boat whose player has left the game, or started again, back on its mooring, when nobody is looking. */
  _remoor() {
    const g = this.game;
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i];
      if (this.boats.some((v) => v.colourKey === `b${i}` && !v.removed) || this._elsewhere(i)) continue;
      if (g.vehicles.some((v) => !v.removed && dist2(v.position.x, v.position.z, s.x, s.z) < BERTH)) continue;
      if (g.seenByAnyone && g.seenByAnyone({ x: s.x, y: this.map.waterAt(s.x, s.z) || 0, z: s.z })) continue;
      this.boats = this.boats.filter((v) => v.colourKey !== `b${i}`);
      this._moorOne(i);
    }
  }

  /**
   * A place at mooring `h` for `me`: the mooring itself, or with another boat on it, open water beside it. `nth`, the nth such place (a
   * multiplayer guest who starts afloat has not heard of the others yet: each takes the place of their number).
   */
  _berth(h, me, nth = 0) {
    const g = this.game;
    const free = (x, z) => !g.vehicles.some((v) => v !== me && !v.removed && dist2(v.position.x, v.position.z, x, z) < BERTH - 1);
    const out = [];
    if (nth || free(h.x, h.z)) out.push({ x: h.x, z: h.z });
    for (const r of [BERTH + 1, BERTH * 2, BERTH * 3]) {
      for (let k = 0; k < 16 && out.length <= nth; k++) {
        const a = (k / 16) * Math.PI * 2, x = h.x + Math.cos(a) * r, z = h.z + Math.sin(a) * r;
        if (out.some((o) => dist2(o.x, o.z, x, z) < BERTH) || !this._open(x, z, 5) || !free(x, z)) continue;
        out.push({ x, z });
      }
    }
    return { ...(out[nth] || out[out.length - 1] || h), heading: h.heading };
  }

  /** A new game: every boat back where it was moored, the police boat gone; the fire crew afloat again if that is how they started. */
  reset() {
    if (!this.map) return;
    const g = this.game;
    for (const s of this.sea) if (s.v === g.player) s.v.aiDriven = false;
    for (const v of [...this.boats, ...this.force.map((f) => f.v), ...this.sea.map((s) => s.v)]) if (v && !v.removed && !v.destroyed && v !== g.player) { v.removed = true; g.removeVehicle(v); }
    this.force = [];
    this.sea = [];
    this._afloat = 0;
    this._stuck = 0;
    if (this.slip) this.slip.reset();
    this._offer(null);
    this._moor();
    // After Game.restart has put your engine back at the station (the next update).
    this._boatStart = !!(g.service && g.service.kind === 'fireengine' && wantsFireBoat());
  }

  _make(kind, x, z, heading, police = false, paint = undefined) {
    const g = this.game, level = this.map.waterAt(x, z);
    if (level === null) return null;
    const mesh = boatModel(kind, paint, this.port);
    const v = g.createVehicle('offroad', 'offroad', { x, y: level + 0.4, z }, heading, { spec: boatSpec(kind), police, mesh });
    if (!v) return null;
    v.specKey = kind === 'police' ? 'policeboat' : kind === 'fire' ? 'fireboat' : kind;
    v.isBoat = kind;
    if (kind === 'fire') v.cannon = mountCannon(v, mesh);
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    return v;
  }

  /**
   * Somebody else's boat, in a multiplayer game (Game._netApplyCars): made as ours are, followed as any car of theirs is. The one of ours
   * on its mooring goes, or there were two. (The computer's police boat is off no mooring.)
   */
  remoteBoat(car, police) {
    const kind = { speedboat: 'speedboat', launch: 'launch', policeboat: 'police', fireboat: 'fire' }[car.kind];
    if (!kind || !this.map) return null;
    const which = /^b(\d+)$/.exec(String(car.colour || ''));
    const took = which && this.boats.find((v) => v.colourKey === car.colour && !v.removed && !v._boarded && v !== this.game.player);
    const paint = CIVIL_PAINT[(which ? Number(which[1]) : 0) % CIVIL_PAINT.length];
    if (took) {
      took.removed = true;
      this.game.removeVehicle(took);
      const st = this.game.steal;
      if (st) st.left = st.left.filter((x) => x !== took);
      this.boats = this.boats.filter((x) => x !== took);
      if (this.fireBoat === took) this.fireBoat = null;
    }
    const g = this.game;
    const v = g.createVehicle('offroad', 'offroad', { x: car.x, y: car.y, z: car.z }, 0, { spec: boatSpec(kind), police, mesh: boatModel(kind, paint, this.port), remote: true });
    if (!v) return null;
    v.specKey = car.kind;
    v.isBoat = kind;
    if (kind === 'fire') v.cannon = mountCannon(v, v.view);
    return v;
  }

  update(dt) {
    if (!this.map) return;
    const g = this.game;
    if (this._boatStart) {
      this._boatStart = false;
      this._intoFireBoat();
      // Worked out now, not at the first call: up to 0.4 s of it, on a river.
      if (this.map.waterLine && g.emergency && !g.emergency.mirror) this._waterside();
    }
    const p = g.player;
    // Boats nobody is in lie still, their lamps off. The police boat is a police car with the police in it, and only then.
    for (const v of this.boats) {
      if (v.removed) continue;
      // Held (both brakes, Vehicle._boatPass), as a boat on its ropes: one nudged off its mooring went 100 m down the river.
      if (v !== p && !(this.ai && this.ai.v === v)) { v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 }); v.sirenOn = false; }
      if (v.isBoat === 'police') v.isPolice = v === p;
    }
    this._monitor(dt);
    this._aiFireBoat(dt);
    this._seaTraffic(dt);
    if (this.slip) this.slip.update(dt);
    this._leak(dt);
    this._aground(dt);
    this._fireNav();
    if (session.active && g.clock - (this._remoorAt ?? 0) > REMOOR) { this._remoorAt = g.clock; this._remoor(); }
    // The computer's police boat: after the getaway driver, so on the machine that has one (in somebody's game, theirs: it comes as a car).
    if (session.active && (!session.isHost || g.netOpen)) return;
    const afloat = !!(p && p.spec && p.spec.boat && !g.outcome);
    this._afloat = afloat && g.heat && g.heat.value > 0 ? this._afloat + dt : 0;
    this._nextIn = Math.max(0, (this._nextIn || 0) - dt);
    this.force = this.force.filter((f) => f.v && !f.v.removed);
    const about = this.force.filter((f) => !f.v.disabled).length;
    const many = window.__oldPoliceBoat ? 1 : POLICE_MANY[Math.min(6, g.heat ? g.heat.tier : 1)];
    if (afloat && !this._floatAll) this._readWater();
    if (this._afloat > 0) this._lookedAt(dt);
    // Not while they have lost you, or do not know it is you.
    const kn = g.dispatcher && g.dispatcher.knowledge, hidden = !!(g.known && g.known.disguised);
    const told = !hidden && (!this.force.length || this.coming || (kn && kn.timeSinceSeen < g.dispatcher.trackSeconds));
    const ashore = !afloat && !window.__noShadow && p && g.heat && g.heat.value > 0 && !g.outcome && !p.isAircraft && !p.isPolice && !p.isService && boatSide(g) === 'runner';
    if (ashore) this._byWater(dt, p, !!(kn && kn.timeSinceSeen < g.dispatcher.trackSeconds)); else { this._beside = null; this._besideFor = 0; }
    if (ashore && this._besideFor > 0) { if (!this._floatAll) this._readWater(); this._lookedAt(dt); }
    const wants = told && (this._afloat > POLICE_AFTER ? about < many && this.force.length < many + 2 : ashore && this._besideFor > SHADOW_AFTER && !about && this.force.length < 2);
    this._wanting = wants ? (this._wanting || 0) + dt : 0;
    if (wants && this._nextIn <= 0) { this._nextIn = POLICE_NEXT; this._launch(afloat ? p.position : this._beside); }
    this.force.forEach((f, i) => this._chase(f, i, dt, afloat));
    // Gone back ashore and the chase over: the police boat goes, once out of sight.
    // One wrecked, once it is out of sight and another could be along.
    for (const f of this.force) {
      if (f.v.disabled) { if (f.out === undefined) { f.out = g.clock; this._nextIn = Math.max(this._nextIn, POLICE_AGAIN); } }
      if (!(g.heat.value <= 0 || (f.v.disabled && g.clock - f.out > 15)) || (g.seenByAnyone && g.seenByAnyone(f.v.position))) continue;
      f.v.removed = true;
      g.removeVehicle(f.v);
    }
  }

  /** You in the fire boat: its monitor on the nearest fire within reach while Space (or the mouse) is held. (The fire crew's is their
   * hose, game/servicemode.js, aimed as from the engine.) */
  _monitor(dt) {
    const g = this.game, p = g.player, em = g.emergency;
    const mine = !!(p && p.isBoat === 'fire' && em && !window.__noFireBoat && !(g.service && g.service.kind === 'fireengine'));
    if (!this._mouseWired && mine) this._wireMouse();
    if (!mine) {
      if (this.jet && em && em.playerJet === this.jet) { this.jet.spraying = false; em.playerJet = null; }
      return;
    }
    // The fire crew's own jet stays theirs (game/servicemode.js); otherwise this one is drawn as theirs is (Emergency._drawFx).
    if (!this.jet || this.jet.v !== p) this.jet = { v: p, cannon: p.cannon, spraying: false, target: { x: 0, y: 0, z: 0 } };
    if (!em.playerJet || (em.playerJet.v && em.playerJet.v.removed) || em.playerJet.v === p) em.playerJet = this.jet;
    const f = em.fire, c = f && em.nearestBurning(p.position.x, p.position.z, FIREBOAT_REACH);
    const held = !!((p.controls && p.controls.handbrake > 0.5) || this._mouseDown);
    const j = this.jet;
    j.spraying = !!(c && held && !p.disabled && !g.outcome);
    if (c && !this._hinted && g.hud) { this._hinted = true; g.hud.toast('Fire in reach · hold Space for the monitor'); }
    if (!j.spraying) return;
    j.target.x = c.x; j.target.y = c.y || (g.groundAt ? g.groundAt(c.x, c.z) : 0); j.target.z = c.z;
    this._playOn(f, c, dt);
  }

  /**
   * The computer's fire boat: "there are no other fireboats that kind of move. That actually like go to take calls." A building fire
   * called in that the water can reach (as _canReach), and it goes: the station's off its mooring, or a second if you have that one;
   * by the water round the land (_waterPath), lies off the burning side and plays its monitor on it, and home again. On your own
   * only, not in a shared game. (`window.__noAiBoat`.)
   */
  _aiFireBoat(dt) {
    const g = this.game, em = g.emergency, p = g.player;
    if (!em || session.active || window.__noAiBoat) return;
    const A = this.ai, f = em.fire;
    if (!A) {
      if (!f || !f.called || f.kind !== 'building' || !f.face || f._boatAsked || g.outcome) return;
      f._boatAsked = true;
      const s = this.shoreFor(f);
      if (!s || Math.hypot(s.x - f.x, s.z - f.z) > FIREBOAT_REACH) return;
      const level = this.map.waterAt(s.x, s.z) ?? 0;
      if (!f.slots || f.slots.some((t) => t.y - level > BOAT_HIGH)) return;
      const fb = this.fireBoat;
      let v = fb && !fb.removed && !fb._boarded && fb !== p && p && Math.hypot(p.position.x - fb.position.x, p.position.z - fb.position.z) > AI_NOT_BY_YOU ? fb : null;
      const extra = !v;
      if (!v) {
        const home = (fb && fb.home) || (this.spots || []).find((q) => q.kind === 'fire');
        if (!home) return;
        const b = this._berth(home, fb, 1);
        v = this._make('fire', b.x, b.z, b.heading, false, CIVIL_PAINT[0]);
        if (!v) return;
        v.home = b;
      }
      const path = this._waterPath(v.position, s);
      if (!path) { if (extra) { v.removed = true; g.removeVehicle(v); } return; }
      this.ai = { v, f, s, path, i: 0, extra, back: false, still: 0, jet: { v, cannon: v.cannon, spraying: false, target: { x: 0, y: 0, z: 0 } } };
      em.boatJet = this.ai.jet;
      v.aiDriven = true;
      if (g.service && g.service.kind === 'fireengine' && g.hud) g.hud.toast('The fire boat is on its way too');
      return;
    }
    const v = A.v;
    // Taken by you, or gone: no longer the computer's.
    if (v.removed || v === p) { v.aiDriven = false; em.boatJet = null; this.ai = null; return; }
    const out = !f || f !== A.f || f.out;
    if (out && !A.back) {
      A.back = true;
      A.path = this._waterPath(v.position, v.home) || [v.home];
      A.i = 0;
      A.jet.spraying = false;
    }
    v.sirenOn = !A.back;
    const end = A.path[A.path.length - 1];
    while (A.i < A.path.length - 1 && Math.hypot(A.path[A.i].x - v.position.x, A.path[A.i].z - v.position.z) < 14) A.i++;
    // On a river, round its bends by its middle, as the police boat goes: a grid's way hugged the banks and hung up on them.
    const to = this.map.waterWay ? this.map.waterWay(v.position.x, v.position.z, end.x, end.z) : A.path[A.i];
    const left = Math.hypot(end.x - v.position.x, end.z - v.position.z);
    if (left < AI_THERE) {
      v.setControls({ steer: 0, throttle: 0, brake: 1, handbrake: 1 });
      if (A.back) {
        if (A.extra) { v.removed = true; g.removeVehicle(v); }
        else { v.teleport({ x: v.home.x, y: (this.map.waterAt(v.home.x, v.home.z) ?? 0) + 0.4, z: v.home.z }, v.home.heading); v.setVelocity({ x: 0, y: 0, z: 0 }); }
        v.aiDriven = false;
        em.boatJet = null;
        this.ai = null;
        return;
      }
      const c = em.nearestBurning(v.position.x, v.position.z, FIREBOAT_REACH), j = A.jet;
      j.spraying = !!c;
      if (c) {
        j.target.x = c.x; j.target.y = c.y || (g.groundAt ? g.groundAt(c.x, c.z) : 0); j.target.z = c.z;
        this._playOn(f, c, dt);
      }
      return;
    }
    A.jet.spraying = false;
    let err = Math.atan2(to.x - v.position.x, to.z - v.position.z) - Math.atan2(v.forward.x, v.forward.z);
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const pace = Math.min(AI_PACE, 2.5 + left * 0.25) * (Math.abs(err) > 1.2 ? 0.35 : 1);
    const along = v.linvel.x * v.forward.x + v.linvel.z * v.forward.z;
    v.setControls({ steer: clamp(err * 1.8, -1, 1), throttle: along < pace ? clamp((pace - along) / 4, 0.2, 1) : 0, brake: along > pace + 2 ? 0.6 : 0, handbrake: 0 });
    // Hung up on something: put on to the next of its way, out of anybody's sight.
    A.still = v.speed < 0.8 ? A.still + dt : 0;
    if (A.still > 6 && !(g.seenByAnyone && g.seenByAnyone(v.position))) {
      A.still = 0;
      v.teleport({ x: to.x, y: (this.map.waterAt(to.x, to.z) ?? 0) + 0.4, z: to.z }, Math.atan2(end.x - to.x, end.z - to.z));
      v.setVelocity({ x: 0, y: 0, z: 0 });
    }
  }

  /** A fire boat's water on burning square `c` of fire `f` and those by it, for `dt`. */
  _playOn(f, c, dt) {
    const douse = f.kind === 'building' ? FIREBOAT_DOUSE_BUILDING : FIREBOAT_DOUSE;
    for (const q of f.cells.values()) {
      if (!q.burning) continue;
      const d = dist2(q.x, q.z, c.x, c.z);
      if (d > FIREBOAT_SPLASH || ((q.wall || q.roof) && Math.abs((q.y || 0) - (c.y || 0)) > 3.3)) continue;
      q.heat -= douse * (1 - 0.4 * d / FIREBOAT_SPLASH) * dt;
      q.doused = true;
    }
  }

  /** The way by water from `a` to `b`: the shortest over a SHORE_STEP grid of water deep enough, or null. */
  _waterPath(a, b) {
    const step = SHORE_STEP, half = EDGE_FACE - 30, n = this._cells();
    const floats = (i, j) => this._floats(i, j);
    const cell = (q) => {
      const ci = Math.round((q.x + half) / step), cj = Math.round((q.z + half) / step);
      let best = null, bd = Infinity;
      for (let i = ci - 3; i <= ci + 3; i++) for (let j = cj - 3; j <= cj + 3; j++) {
        const d = dist2(i * step - half, j * step - half, q.x, q.z);
        if (d < bd && i >= 0 && j >= 0 && i < n && j < n && floats(i, j)) { bd = d; best = i * n + j; }
      }
      return best;
    };
    const from = cell(a), goal = cell(b);
    if (from === null || goal === null) return null;
    const came = new Int32Array(n * n).fill(-1), q = [from];
    came[from] = from;
    for (let h = 0; h < q.length && came[goal] < 0; h++) {
      const i = Math.floor(q[h] / n), j = q[h] % n;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= n || y >= n || came[x * n + y] >= 0 || !floats(x, y)) continue;
        if (di && dj && !(floats(x, j) && floats(i, y))) continue;
        came[x * n + y] = q[h];
        q.push(x * n + y);
      }
    }
    if (came[goal] < 0) return null;
    const pts = [{ x: b.x, z: b.z }];
    for (let c = goal; c !== from; c = came[c]) pts.push({ x: Math.floor(c / n) * step - half, z: (c % n) * step - half });
    return pts.reverse();
  }

  _wireMouse() {
    this._mouseWired = true;
    const el = this.game.renderer && this.game.renderer.domElement;
    if (el) el.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.button === 0) this._mouseDown = true; });
    window.addEventListener('pointerup', (e) => { if (e.button === 0) this._mouseDown = false; });
    window.addEventListener('blur', () => { this._mouseDown = false; });
  }

  /**
   * Aground: not all in the water and getting nowhere, STUCK_FOR s. It was one corner in the water at most, and slow: nose up on the
   * bank of Ashfield's river the stern's two stay in, and rocking it back and forth, as anybody would, started the count again. A launch
   * sat there 36 s, half a metre from where it stuck, with nothing offered (`window.__oldAground`). The police's or the fire crew's boat: the
   * way back to its station offered (a button, and R). The getaway driver's, wanted: nothing, the police are coming. Not wanted: back
   * to the jetty, the same way.
   */
  _aground(dt) {
    const g = this.game, p = g.player;
    const boat = p && p.isBoat && this.boats.includes(p) && !g.outcome ? p : null;
    if (!boat) { this._stuck = 0; this._offer(null); return; }
    const wet = p.boatWet || 0, speed = p.speed || 0;
    if (window.__oldAground) {
      if (wet <= 1 && speed < AGROUND_SLOW) this._stuck += dt;
      else if (wet >= 3 || speed > AGROUND_SLOW * 2) { this._stuck = 0; this._toldAground = false; }
    } else {
      const s = this._stuckAt;
      if (!s || wet >= 4 || Math.hypot(p.position.x - s.x, p.position.z - s.z) > STUCK_NEAR) {
        this._stuckAt = { x: p.position.x, z: p.position.z };
        this._stuck = 0;
        this._toldAground = false;
      } else this._stuck += dt;
    }
    if (this._stuck < (window.__stuckFor || STUCK_FOR)) { this._offer(null); return; }
    const station = p.isBoat === 'police' || p.isBoat === 'fire';
    if (!station && g.heat && g.heat.value > 0) {
      this._offer(null);
      if (!this._toldAground && g.hud) { this._toldAground = true; g.hud.toast('Aground · nowhere to go', 'warn'); }
      return;
    }
    this._offer(station ? 'RESPAWN AT THE BOAT STATION' : 'BACK TO THE JETTY');
  }

  /** The way back, on screen: a big button (and R, Game._input), or gone (null). */
  _offer(label) {
    if ((this.offer || null) === (label || null)) return;
    this.offer = label || null;
    if (!this._btn) {
      if (!label) return;
      const b = this._btn = document.createElement('button');
      b.id = 'boat-respawn';
      Object.assign(b.style, {
        position: 'fixed', left: '50%', bottom: '24%', transform: 'translateX(-50%)', zIndex: 60, padding: '16px 28px',
        font: '700 20px/1.2 system-ui, sans-serif', letterSpacing: '0.04em', color: '#fff', background: 'rgba(12,18,28,0.86)',
        border: '2px solid #4da3ff', borderRadius: '12px', cursor: 'pointer', pointerEvents: 'auto',
      });
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); this.respawn(); });
      document.body.appendChild(b);
    }
    this._btn.style.display = label ? '' : 'none';
    const touch = this.game.touch && this.game.touch.enabled;
    if (label) this._btn.textContent = touch ? label : `${label} · R`;
  }

  /** Back to its mooring, mended, the way back taken off the screen. */
  respawn() {
    const g = this.game, p = g.player;
    if (!this.offer || !p || !p.home || !this.boats.includes(p)) return false;
    const h = session.active ? this._berth(p.home, p) : p.home, level = this.map.waterAt(h.x, h.z);
    p.teleport({ x: h.x, y: (level === null ? 0 : level) + 0.4, z: h.z }, h.heading);
    p._readState();
    p.setVelocity({ x: 0, y: 0, z: 0 });
    p._readState();
    p.repair();
    this._stuck = 0;
    this._offer(null);
    if (g.camera3 && g.camera3.snapTo) g.camera3.snapTo(p);
    if (g.hud) g.hud.toast(p.isBoat === 'police' || p.isBoat === 'fire' ? 'BACK AT THE BOAT STATION' : 'BACK AT THE JETTY');
    return true;
  }

  /**
   * The fire crew afloat: their fires by the water, a building within SHORE_FIRE m of water the fire boat can get to. Emergency's own
   * startFire as this one instance's (emergency.js untouched), when it picks a place itself: for that one call its list of buildings is
   * only those (Emergency._buildingList; it picks from the list at random, so a ring round one place on the shore almost never found
   * one), and no woods. Not found, or given a place, as ever. `window.__oldBoatCalls` for anywhere.
   */
  _fireCalls() {
    const g = this.game, em = g.emergency;
    if (window.__oldBoatCalls || em._boatCalls) return;
    em._boatCalls = true;
    const startFire = em.startFire.bind(em);
    em.startFire = (at = null, big = undefined, kind = null, range = null) => {
      const p = g.player;
      const afloat = (p && p.isBoat === 'fire') || [...(g.netCars || [])].some(([id, v]) => !String(id).startsWith(AI_ID) && v.isBoat === 'fire' && !v.removed);
      const near = !at && afloat && em._buildingList ? this._waterside() : null;
      if (near && near.length) {
        em._buildingList = () => near;
        em._forestSite = () => null;
        // On the side to the water, where that is not the side to the road, and everybody putting it out is afloat.
        const roadside = em._frontOf;
        if (this._allAfloat()) em._frontOf = (b) => this._waterFace(b) || roadside.call(em, b);
        let ok = false;
        try { ok = startFire(null, big, 'building', [60, Infinity]); } finally { delete em._buildingList; delete em._forestSite; delete em._frontOf; }
        if (ok) return true;
      }
      return startFire(at, big, kind, range);
    };
  }

  /**
   * The buildings whose burning side faces water the fire boat can get to, within SHORE_FIRE m of it. A building's fire is on its side
   * to the road (Emergency._frontOf); one only near the water burnt on the side away from it, and from the water 1 of its 4 windows
   * could be reached (tests/boats.js). On the seafront the road is between the houses and the sea.
   */
  _waterside() {
    // A river's banks are lined with the backs of houses, their fronts on the next street: on Ashfield's, one building in all of it burnt
    // on the side to the water. There, with every crew afloat, the side to the water burns.
    if (this.map.waterLine && this._allAfloat()) {
      // And with nothing between: of 24 calls, 2 were behind a house or a raised road, none of their windows in reach, and 2 partly so.
      if (!this._wback) {
        const em = this.game.emergency;
        this._wback = em._buildingList().filter((b) => this._canReach(b, this._waterFace(b)));
      }
      return this._wback;
    }
    if (this._wside) return this._wside;
    const em = this.game.emergency, shore = this._shore || (this._shore = this._findShore());
    const all = em._buildingList();
    this._wside = all.filter((b) => {
      const r = SHORE_FIRE + Math.max(b.hx, b.hz);
      if (!shore.some((s) => Math.abs(s.x - b.x) < r && Math.abs(s.z - b.z) < r)) return false;
      const face = em._frontOf ? em._frontOf(b) : null;
      return !!(face && this._facing(face)) && (!!window.__oldBoatHigh || this._canReach(b, face));
    });
    return this._wside;
  }

  /** Can a fire on side `face` of building `b` be put out from the water: near enough, low enough, nothing in the way? */
  _canReach(b, face) {
    if (!face) return false;
    const f = { ...this.game.emergency._buildingPlan(b, face), face }, s = this.shoreFor(f);
    if (f._boatReach !== undefined && f._boatReach < f.slots.length * BOAT_REACHES) return false;
    if (window.__oldBoatHigh || !s) return true;
    const w = this.map.waterAt(s.x, s.z) ?? 0;
    return f.slots.every((t) => t.y - w <= BOAT_HIGH);
  }

  /** Is every fire crew in the game in a fire boat? */
  _allAfloat() {
    const g = this.game, p = g.player;
    if (g.service && g.service.kind === 'fireengine' && p && p.isBoat !== 'fire') return false;
    return ![...(g.netCars || [])].some(([id, v]) => !String(id).startsWith(AI_ID) && !v.removed && v.isService === 'fireengine');
  }

  /** The side of building `b` with water in front of it the fire boat can get to, nearest to it; its road the nearest. Null if none. */
  _waterFace(b) {
    const em = this.game.emergency, shore = this._shore || (this._shore = this._findShore());
    if (b.ship) return em._shipFace(b, -1);
    const r = SHORE_FIRE + Math.max(b.hx, b.hz);
    if (!shore.some((s) => Math.abs(s.x - b.x) < r && Math.abs(s.z - b.z) < r)) return null;
    const road = em._frontOfRoad(b), c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    if (!road) return null;
    let best = null, bd = Infinity;
    for (const [a, bb] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = a * c + bb * s, nz = -a * s + bb * c, off = a ? b.hx : b.hz, half = a ? b.hz : b.hx;
      const f = { nx, nz, tx: -nz, tz: nx, fx: b.x + nx * off, fz: b.z + nz * off, half, road: road.road };
      const q = this._facing(f), d = q ? dist2(q.x, q.z, f.fx, f.fz) : Infinity;
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /** The water in front of a building's side (within SHORE_FACING of straight out from it, SHORE_FIRE m), nearest first. */
  _facingAll(face) {
    const shore = this._shore || (this._shore = this._findShore());
    const fx = face.fx ?? face.x, fz = face.fz ?? face.z, out = [];
    for (const s of shore) {
      const dx = s.x - fx, dz = s.z - fz, d = Math.hypot(dx, dz);
      if (d <= SHORE_FIRE && dx * face.nx + dz * face.nz >= SHORE_FACING * d) out.push({ s, d });
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.s);
  }

  _facing(face) { return this._facingAll(face)[0] || null; }

  /**
   * Where the fire boat goes for fire `f`: of the water in front of its burning side, where the monitor's water reaches the most of its
   * windows (ServiceMode._landing, the arc as drawn, from a nozzle there); then the nearest. From the nearest, the sea wall or the
   * houses beside took 5 and 6 windows of 8 on 2 fires of 6 (tests/boats.js). Else the nearest water.
   */
  shoreFor(f) {
    if (f._boatSpot) return f._boatSpot;
    const list = f.face && f.face.nx !== undefined ? this._facingAll(f.face) : [];
    const sv = this.game.service, at = this.map.waterAt;
    let best = list[0] || null;
    if (list.length && sv && sv._landing && f.slots && f.slots.length && !window.__oldBoatSpot) {
      const o = new THREE.Vector3();
      let bestN = -1;
      try {
        for (const s of list.slice(0, BOAT_SPOT_TRIES)) {
          o.set(s.x, (at(s.x, s.z) ?? 0) + NOZZLE_UP, s.z);
          sv._nozzle = () => o;
          let n = 0;
          for (const t of f.slots) {
            const a = t.roof ? { x: t.x, y: t.y, z: t.z } : { x: t.x, y: t.y, z: t.z, wall: { nx: f.face.nx, nz: f.face.nz } };
            const L = sv._landing(a);
            if (Math.hypot(L.x - t.x, L.y - t.y, L.z - t.z) < 2) n++;
          }
          if (n > bestN) { bestN = n; best = s; }
          if (n === f.slots.length) break;
        }
        f._boatReach = bestN;
      } finally { delete sv._nozzle; }
    }
    f._boatSpot = best || this.shoreNear(f.x, f.z);
    return f._boatSpot;
  }

  /** Somewhere the fire boat can lie near the land, at random; null if there is nowhere. */
  shoreSpot() {
    if (!this._shore) this._shore = this._findShore();
    const s = this._shore;
    return s.length ? s[Math.floor(Math.random() * s.length)] : null;
  }

  /** The nearest such place to (x, z). */
  shoreNear(x, z) {
    if (!this._shore) this._shore = this._findShore();
    let best = null, bd = Infinity;
    for (const s of this._shore) { const d = dist2(s.x, s.z, x, z); if (d < bd) { bd = d; best = s; } }
    return best;
  }

  /**
   * Water deep enough for the boat (SHORE_DEEP), on a SHORE_STEP m grid, that the fire boat can get to from its mooring (a flood over
   * the grid: not the reservoir up the mountain), with land within SHORE_NEAR m.
   */
  _findShore() {
    const at = this.map.waterAt, H = this.ground, step = SHORE_STEP, half = EDGE_FACE - 30, n = this._cells();
    const floats = (x, z) => { const lv = at(x, z); return lv !== null && H(x, z) < lv - SHORE_DEEP; };
    const home = (this.fireBoat && this.fireBoat.home) || (this.spots && this.spots[0]);
    if (!home) return [];
    const seen = new Uint8Array(n * n), out = [];
    let x0 = Math.round((home.x + half) / step), z0 = Math.round((home.z + half) / step);
    // The mooring's own cell may be shallow, or the quay: the nearest one that floats, out to sea first.
    for (let r = 0; r < 4 && !floats(x0 * step - half, z0 * step - half); r++) z0++;
    if (!floats(x0 * step - half, z0 * step - half)) {
      let bd = Infinity, bi = x0, bj = z0;
      const ci = Math.round((home.x + half) / step), cj = Math.round((home.z + half) / step);
      for (let i = ci - 3; i <= ci + 3; i++) for (let j = cj - 3; j <= cj + 3; j++) {
        const d = dist2(i * step - half, j * step - half, home.x, home.z);
        if (d < bd && floats(i * step - half, j * step - half)) { bd = d; bi = i; bj = j; }
      }
      x0 = bi; z0 = bj;
    }
    const q = [[x0, z0]];
    seen[x0 * n + z0] = 1;
    while (q.length) {
      const [i, j] = q.pop(), x = i * step - half, z = j * step - half;
      if (!floats(x, z)) continue;
      let land = false;
      for (let k = 0; k < 8 && !land; k++) {
        const a = (k / 8) * Math.PI * 2, px = x + Math.cos(a) * SHORE_NEAR, pz = z + Math.sin(a) * SHORE_NEAR, lv = at(px, pz);
        if (lv === null || H(px, pz) > lv + 0.3) land = true;
      }
      if (land) out.push({ x, z });
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n || seen[a * n + b]) continue;
        seen[a * n + b] = 1;
        q.push([a, b]);
      }
    }
    return out;
  }

  /** In the fire boat with a fire called: the way to the water by it, not to the road by it (game/hud.js draws it straight, afloat). */
  _fireNav() {
    const g = this.game, p = g.player, em = g.emergency, f = em && em.fire;
    if (!p || p.isBoat !== 'fire' || !f || !f.called || !g.hud || !g.hud.nav || window.__oldBoatCalls) {
      // Back in the engine on the way: the road by the fire again.
      if (this._navFor && this._navFor === f && f.called && g.hud && g.hud.nav && g.hud.nav.boat && em._sprayRoad) {
        const r = em._sprayRoad(f.x, f.z);
        if (r) g.hud.setNav(r.x, r.z);
      }
      this._navFor = null;
      return;
    }
    if (this._navFor === f && g.hud.nav.boat) return;
    const s = this.shoreFor(f);
    if (!s) return;
    this._navFor = f;
    g.hud.setNav(s.x, s.z);
    g.hud.nav.boat = true;
  }

  /** The fire crew who chose the fire boat: their engine parked by the lifeboat station, and them aboard. */
  _intoFireBoat() {
    const g = this.game, eng = g.player, fb = this.fireBoat, st = g.steal, park = this.map.fireBoatPark;
    if (!fb || fb.removed || !eng || eng.isBoat || !st) return;
    // Another crew's engine and boat are there already, perhaps, in a multiplayer game: the next place along (as ServiceMode).
    const slot = session.active && !session.isHost ? Math.max(1, session.players.findIndex((o) => o.id === session.id)) : 0;
    if (park) {
      const back = slot * PARK_APART, x = park.x + Math.sin(park.heading) * back, z = park.z + Math.cos(park.heading) * back;
      const y = g.groundAt ? g.groundAt(x, z) : eng.position.y;
      eng.teleport({ x, y: y + 1.2, z }, park.heading);
      eng.setVelocity({ x: 0, y: 0, z: 0 });
    }
    if (slot && fb.home) {
      const b = this._berth(fb.home, fb, slot), level = this.map.waterAt(b.x, b.z);
      fb.teleport({ x: b.x, y: (level === null ? 0 : level) + 0.4, z: b.z }, b.heading);
      fb.setVelocity({ x: 0, y: 0, z: 0 });
    }
    st._leave(eng);
    st.left = st.left.filter((v) => v !== fb);
    fb._boarded = true;
    g.player = fb;
    if (g.camera3 && g.camera3.snapTo) g.camera3.snapTo(fb);
  }

  /** Open water along the edge of the map. */
  _edge() {
    if (this._edges) return this._edges;
    const out = [], L = EDGE_FACE - EDGE_IN, line = this.map.waterLine;
    const add = (x, z) => out.push({ x, z, looked: -1e9 });
    if (line && line.length) {
      // A river: the two ends of it, the last few places at each a boat can lie.
      const ok = line.filter((q) => this._open(q.x, q.z, 6));
      for (const q of ok.slice(0, 5).concat(ok.slice(-5))) add(q.x, q.z);
    } else {
      for (let t = -L; t <= L; t += EDGE_STEP) for (const [x, z] of [[t, -L], [t, L], [-L, t], [L, t]]) if (this._seaSpot(x, z)) add(x, z);
    }
    return (this._edges = out);
  }

  /** When the camera was last turned to each of them, whatever was in the way and however far off. */
  _lookedAt(dt) {
    this._lookT = (this._lookT || 0) - dt;
    if (this._lookT > 0) return;
    this._lookT = 0.25;
    const g = this.game, c = g.camera;
    if (!c) return;
    const f = c.getWorldDirection(_dir), n = Math.hypot(f.x, f.z) || 1;
    const half = Math.atan(Math.tan(((c.fov || 60) * Math.PI) / 360) * (c.aspect || 1.8)) + 0.12, cos = Math.cos(half);
    for (const q of this._edge()) {
      const dx = q.x - c.position.x, dz = q.z - c.position.z, d = Math.hypot(dx, dz) || 1;
      if ((dx * f.x + dz * f.z) / (d * n) > cos) q.looked = g.clock;
    }
  }

  /** Where a boat floats, for _waterPath, read a little a frame while you are afloat: all at once, at the first call, it was a hitch. */
  _readWater() {
    const n = this._cells(), t = performance.now();
    let k = this._floatAt || 0;
    for (; k < n * n; k++) { this._floats(Math.floor(k / n), k % n); if (!(k & 15) && performance.now() - t > 0.8) break; }
    this._floatAt = k + 1;
    if (k >= n * n) this._floatAll = true;
  }

  _cells() { return Math.floor(((EDGE_FACE - 30) * 2) / SHORE_STEP) + 1; }

  /** Deep enough, and nothing standing there: the pier's deck is over deep water, and it ran into it at full throttle. */
  _floats(i, j) {
    const clear = this._clear || (this._clear = new Map()), k = i * this._cells() + j;
    let ok = clear.get(k);
    if (ok === undefined) {
      const half = EDGE_FACE - 30, x = i * SHORE_STEP - half, z = j * SHORE_STEP - half, lv = this.map.waterAt(x, z);
      ok = lv !== null && this.ground(x, z) < lv - SHORE_DEEP;
      for (const [ox, oz] of ok ? [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]] : NOBODY) if (this._solidAt(x + ox, z + oz, lv)) { ok = false; break; }
      clear.set(k, ok);
    }
    return ok;
  }

  /** One more police boat, from the edge of the map. */
  _launch(to) {
    const g = this.game, p = g.player, spots = this._edge();
    const free = spots.filter((q) => !q.cut && dist2(q.x, q.z, p.position.x, p.position.z) > EDGE_FROM
      && !g.vehicles.some((o) => !o.removed && o.isBoat && dist2(o.position.x, o.position.z, q.x, q.z) < 25));
    const near = (a, b) => dist2(a.x, a.z, p.position.x, p.position.z) - dist2(b.x, b.z, p.position.x, p.position.z);
    let pick = free.filter((q) => g.clock - q.looked > EDGE_UNSEEN).sort(near);
    if (!pick.length && this._wanting > EDGE_WAIT) pick = free.filter((q) => g.clock - q.looked > 0.5).sort((a, b) => a.looked - b.looked);
    let best = null;
    for (const q of pick.slice(0, 4)) {
      if (this.map.waterWay || this._waterPath(q, to)) { best = q; break; }
      q.cut = true;     // water, and no way from it to you: a pond, or the far side of a bar
    }
    if (!best) return;
    const v = this._make('police', best.x, best.z, Math.atan2(p.position.x - best.x, p.position.z - best.z), true);
    if (!v) return;
    this.force.push(new Crew(v, { x: best.x, z: best.z }));
    v.isPolice = true;
    v.lightsOn = true;
    if (to !== p.position) return;
    g.say('policeBoat', [
      'Control, marine unit launching. Suspect is on the water.',
      'Control, police boat is out. Suspect has taken to the water.',
    ], {}, true, { every: 20 });
  }

  /** Deep enough water all round (x, z) within r. */
  _open(x, z, r) {
    const at = this.map.waterAt, ground = this.ground;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, lv = at(px, pz);
      if (lv === null || ground(px, pz) > lv - 1.2) return false;
    }
    return true;
  }

  /** Something standing in the water at (x, z): a pier's deck or leg, a hull on its mooring; not a bridge overhead. */
  _solidAt(x, z, lv) {
    return !!raycast(this.game.world, { x, y: lv + 3.5, z }, { x: 0, y: -1, z: 0 }, 4, AI_SOLID, null);
  }

  /** Places on the roads by the water, every SHORE_ROAD m or so of road, within SHORE_ROAD_NEAR m of it: the police cars' (Dispatcher._shoreWatch). */
  shoreRoads() {
    if (this._shoreRoads) return this._shoreRoads;
    const gr = this.game.graph, out = this._shoreRoads = [], at = this.map.waterAt;
    for (const e of gr.edges) {
      if (e.dead || e.cut || e.tunnel || e.elevated || e.kind === 'track' || e.kind === 'alley' || e.length < 12) continue;
      const n = Math.max(1, Math.round(e.length / SHORE_ROAD));
      for (let k = 0; k < n; k++) {
        const q = gr.pointAt(e, e.length * (k + 0.5) / n);
        let wet = at(q.x, q.z) !== null && this.ground(q.x, q.z) < at(q.x, q.z);
        for (let a = 0; a < 8 && !wet; a++) {
          for (let r = 20; r <= SHORE_ROAD_NEAR && !wet; r += 20) {
            const x = q.x + Math.cos(a * Math.PI / 4) * r, z = q.z + Math.sin(a * Math.PI / 4) * r, lv = at(x, z);
            wet = lv !== null && this.ground(x, z) < lv;
          }
        }
        if (wet) out.push({ x: q.x, z: q.z });
      }
    }
    return out;
  }

  /** Open water the whole straight way from a to b, but for the last few metres (the one there is in it). */
  _lineOpen(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    for (let s = 8; s < d - 12; s += 8) {
      const x = a.x + (dx / d) * s, z = a.z + (dz / d) * s, lv = this.map.waterAt(x, z);
      if (lv === null || this.ground(x, z) > lv - 0.9 || this._solidAt(x, z, lv)) return false;
    }
    return true;
  }

  /**
   * Where the police boat steers for: "the police boats, because their routing system is kind of bad". It drove straight at you, and
   * swung off a little for land within 26 m: round a headland, a pier or the harbour wall it had no way. With open water between, you,
   * led a little; else the way round (_waterPath), looked for again every 2 s, making for the furthest point of it in a clear line.
   */
  _policeWay(P, p, dt) {
    const v = P.v;
    P.wayT = (P.wayT || 0) - dt;
    if (P.wayT <= 0 || !P.way) {
      P.wayT = 0.5;
      const lead = Math.min(2, dist2(v.position.x, v.position.z, p.position.x, p.position.z) / 40);
      const led = { x: p.position.x + p.linvel.x * lead, z: p.position.z + p.linvel.z * lead };
      if (this._lineOpen(v.position, led)) { P.way = led; P.route = null; }
      else if (this._lineOpen(v.position, p.position)) { P.way = { x: p.position.x, z: p.position.z }; P.route = null; }
      else {
        if (!P.route || (P.routeAge = (P.routeAge || 0) + 0.5) > 2) { P.route = this._waterPath(v.position, p.position); P.routeAge = 0; }
        const r = P.route;
        if (!r) P.way = p.position;
        else {
          let near = 0, nd = Infinity;
          for (let i = 0; i < r.length; i++) { const q = dist2(r[i].x, r[i].z, v.position.x, v.position.z); if (q < nd) { nd = q; near = i; } }
          let at = Math.min(r.length - 1, near + 1);
          while (at + 1 < r.length && at < near + 14 && this._lineOpen(v.position, r[at + 1])) at++;
          P.way = r[at];
        }
      }
    }
    return P.way;
  }

  /**
   * Where it goes with you out of its sight: "I don't know if the escaping works". It did not: they steered at you wherever you were, and
   * within 260 m saw you through a headland. Now as the cars have it: where you were last seen, and then about the water round it.
   * The chase over, back out to the edge it came from.
   */
  _lostWay(P) {
    const v = P.v, k = this.game.dispatcher.knowledge;
    if (this.game.heat.value <= 0) return P.from || v.position;
    if (P.lookFor !== k.position.x + k.position.z) { P.lookFor = k.position.x + k.position.z; P.look = { x: k.position.x, z: k.position.z }; }
    if (dist2(P.look.x, P.look.z, v.position.x, v.position.z) < 40 || (P.lookT = (P.lookT || 0) + 1) > 900) {
      P.lookT = 0;
      for (let n = 0; n < 6; n++) {
        const q = this._seaNext(v.position, n < 3 ? v.forward.x : Math.random() - 0.5, n < 3 ? v.forward.z : Math.random() - 0.5);
        if (q && dist2(q.x, q.z, k.position.x, k.position.z) < LOOK_ROUND) { P.look = q; break; }
      }
    }
    return P.look;
  }

  /** You in a car: the water nearest you a boat can lie in, and a little further out; for how long there has been some. */
  _byWater(dt, p, known) {
    this._besideT = (this._besideT || 0) - dt;
    if (this._besideT <= 0 && known) {
      this._besideT = 0.4;
      let best = null;
      for (let r = 20; r <= SHADOW_SHORE && !best; r += 15) {
        for (let k = 0; k < 16 && !best; k++) {
          const c = Math.cos(k * Math.PI / 8), s = Math.sin(k * Math.PI / 8), x = p.position.x + c * r, z = p.position.z + s * r;
          if (!this._open(x, z, 7)) continue;
          const o = r + SHADOW_OFF, fx = p.position.x + c * o, fz = p.position.z + s * o;
          best = this._open(fx, fz, 7) ? { x: fx, z: fz } : { x, z };
        }
      }
      // Away from the water again: it waits where it was.
      if (best) this._beside = best;
      this._besideNow = !!best;
    }
    this._besideFor = this._besideNow ? (this._besideFor || 0) + dt : Math.max(0, (this._besideFor || 0) - dt * 0.5);
  }

  _chase(P, i, dt, afloat) {
    const g = this.game, v = P.v, tier = g.heat.tier || 1, kn = g.dispatcher.knowledge;
    P.coming = Math.max(0, (P.coming || 0) - dt);
    if (v.disabled) { v.leakPush = 1; v.setControls({ steer: 0, throttle: 0, brake: 1, handbrake: 1 }); return; }
    v.sirenOn = g.heat.value > 0;
    const me = g.player, off = dist2(me.position.x, me.position.z, v.position.x, v.position.z);
    // There: it has you in sight, or is as near as makes no odds.
    if (P.coming > 0 && ((kn.seen && kn.spotter === P) || off < 60)) P.coming = 0;
    const has = window.__oldBoatEyes || (g.heat.value > 0 && (P.coming > 0 || kn.timeSinceSeen < g.dispatcher.trackSeconds));
    // You in a car: level with you, off the shore, the second and third of them astern of the first.
    const beside = !afloat && this._beside && g.heat.value > 0;
    if (beside) {
      const n = Math.max(1, me.speed), lead = Math.min(SHADOW_LEAD, me.speed / 4) - (i * 22) / n * (me.speed > 2 ? 1 : 0), run = this._besideNow ? 1 : 0;
      P.at = { position: { x: this._beside.x + me.linvel.x * lead * run, y: 0, z: this._beside.z + me.linvel.z * lead * run }, linvel: run ? me.linvel : STILL, speed: run ? me.speed : 0 };
      // A river: up and down the middle of it. Straight across a bend for a place by the bank it sat against the piling.
      if (this.map.waterLine && this.map.waterLine.length) {
        const a = P.at.position;
        let bd = Infinity, bq = null;
        for (const q of this.map.waterLine) { const e = dist2(q.x, q.z, a.x, a.z); if (e < bd) { bd = e; bq = q; } }
        a.x = bq.x; a.z = bq.z;
      }
      afloat = true;
    }
    const p = beside ? P.at : has ? me : { position: this._lostWay(P), linvel: STILL, speed: 0 };
    v.leakPush = (has || beside) && off > FAR_OFF ? FAR_PUSH : 1;
    if (!has && g.heat.value <= 0) afloat = true;
    const dx = p.position.x - v.position.x, dz = p.position.z - v.position.z, d = Math.hypot(dx, dz), yours = p.speed || 0;
    // A ram: straight at where you will be, flat out, then off for RAM_REST s and at you again. Slow in the water, it comes alongside.
    const ram = has && !beside && !window.__oldPoliceBoat && afloat && yours > RAM_OVER && tier >= RAM_STARS;
    P.rest = Math.max(0, (P.rest || 0) - dt);
    if (v.lastImpactAt !== P.hitAt) { if (ram && P.hitAt !== undefined && d < 11) P.rest = tier > 1 ? RAM_REST : RAM_REST_ONE; P.hitAt = v.lastImpactAt || 0; }
    // Steer at you, and off the land: of three lines ahead, the one with water furthest along it nearest your way.
    // Round a river's bends by the river (world/citygen.js waterWay); else by the way round, where the straight line is not open water.
    let way = this.map.waterWay ? this.map.waterWay(v.position.x, v.position.z, p.position.x, p.position.z)
      : window.__oldBoatRoute ? p.position : this._policeWay(P, p, dt);
    if (ram && d < 90) {
      // The second and third go for further ahead of you, to cut you off.
      const t = Math.min(2.5, d / Math.max(8, v.speed || 0)) + (d > 25 ? i * 1.2 : 0), led = { x: p.position.x + p.linvel.x * t, z: p.position.z + p.linvel.z * t };
      if (this._lineOpen(v.position, led)) way = led;
    }
    const want = Math.atan2(way.x - v.position.x, way.z - v.position.z), now = Math.atan2(v.forward.x, v.forward.z);
    let aim = want, bestClear = -1;
    for (const off of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
      const a = want + off;
      let clear = 0;
      for (let s = 6; s <= LOOK; s += 5) {
        const x = v.position.x + Math.sin(a) * s, z = v.position.z + Math.cos(a) * s, lv = this.map.waterAt(x, z);
        if (lv === null || this.ground(x, z) > lv - 0.9 || (!window.__oldBoatRoute && d > 20 && this._solidAt(x, z, lv))) break;
        clear = s;
      }
      if (clear > bestClear + 4) { bestClear = clear; aim = a; }
    }
    let err = aim - now;
    // Not through another boat, theirs or anybody's: to one side of it, the more the nearer and the more dead ahead. (It ran into one
    // going about on the river and pushed it up the bank.) Not when you are nearer than it is.
    for (const o of g.vehicles) {
      if (o === v || o === p || o.removed || !o.isBoat) continue;
      const ox = o.position.x - v.position.x, oz = o.position.z - v.position.z, od = Math.hypot(ox, oz);
      if (od > BOAT_ROUND || od > d) continue;
      const fwd = ox * v.forward.x + oz * v.forward.z, side = ox * v.forward.z - oz * v.forward.x;
      if (fwd > 0 && Math.abs(side) < 7) err += (side > 0 ? -1 : 1) * 0.8 * (1 - od / BOAT_ROUND) * (1 - Math.abs(side) / 7);
    }
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    // Close, no faster than you: alongside, not shoving you on across the bay (which kept you too quick to be caught). Not while it rams.
    const close = has && !beside && d < 16 && !(ram && P.rest <= 0);
    const pace = beside ? Math.min(d > 14 ? 1e3 : p.speed, off > FAR_OFF ? POLICE_PACE * 1.4 : POLICE_PACE, p.speed + Math.max(0, d - 10) * 0.35) : close ? (d < COAST_IN ? (ram ? yours * 0.85 : 0) : yours + 0.6 + (d - COAST_IN) * 0.5) : window.__oldPoliceBoat ? 25 : has ? (off > FAR_OFF ? POLICE_PACE * 1.4 : POLICE_PACE) : LOOK_PACE;
    const along = v.linvel.x * v.forward.x + v.linvel.z * v.forward.z;
    // Up against something it cannot see from the water's depth alone (the pier's legs, a moored hull): astern, the wheel the other
    // way, for BACK_FOR s.
    P.held = afloat && !close && !(beside && d < 25) && v.speed < 5 ? (P.held || 0) + dt : 0;
    if (P.held > 2.5) { P.held = 0; P.back = BACK_FOR; P.backSteer = -Math.sign(err || 1); }
    if (P.back > 0) {
      P.back -= dt;
      v.setControls({ steer: P.backSteer, throttle: 0, brake: 1, handbrake: 0 });
      return;
    }
    v.setControls({
      steer: clamp(err * 1.8, -1, 1),
      throttle: !afloat ? 0 : along < pace ? clamp((pace - along) / 4, close ? 0.05 : 0.25, 1) * (Math.abs(err) > 1.4 ? 0.4 : 1) : 0,
      brake: afloat && along > pace + (close ? 0.5 : 3) ? 0.6 : 0,
      handbrake: 0,
    });
  }

  /**
   * Your boat holed: at full damage it takes on water, slower and lower in it, and in LEAK_FOR s it is under, and you are caught. "Once it
   * gets to 100% damage, and then ... water starts to leak, and you need to get to the shore quickly and get to a car." On the bottom at the
   * shore it goes no further: off it and into a car (game/steal.js _ashore). The getaway driver's only.
   */
  _leak(dt) {
    const g = this.game, p = g.player;
    if (!p || !p.isBoat || p.isBoat === 'police' || p.isBoat === 'fire' || boatSide(g) !== 'runner' || g.outcome || window.__noLeak) return;
    if (!((p.damage || 0) >= LEAK_AT)) { if (p.leakT) { p.leakT = 0; p.sinkBy = 0; p.leakPush = 1; } return; }
    if (!p.leakT) {
      p.leakT = 1e-3;
      if (g.hud) g.hud.notice('TAKING ON WATER', `Your boat is sinking. Get to the shore and into a car: ${LEAK_FOR} seconds.`, 6);
      g.say('boatHoled', [
        'Control, suspect\'s boat is taking on water. They will have to come ashore.',
        'Control, suspect\'s boat is going down. Units to the shore.',
      ], {}, true, { every: 20 });
    }
    const beached = p.onSlip || p.boatAground >= 2 || (p.boatWet || 0) < 3;
    if (!beached && !(g.steal && g.steal.job)) p.leakT += dt;
    const k = Math.min(1, p.leakT / LEAK_FOR);
    p.leakPush = 1 - LEAK_SLOW * k;
    p.sinkBy = LEAK_DOWN * k * k;
    if (g.crashes && !(g.steal && g.steal.job)) g.crashes._bar(1 - k, LEAK_FOR - p.leakT, p.onSlip ? 'ON THE SLIPWAY' : beached ? 'AGROUND · FIND A CAR' : 'SINKING');
    if (p.leakT >= LEAK_FOR) g.onBusted('sunk');
  }
}

/**
 * A boat's model (game/boatmodels.js), made once for each kind and colour and copied after that: the models are drawn in sixty-odd
 * pieces each, 30-50 ms to make, so the police boat put out in a chase made a hitch. Merged into one piece for each material (bake),
 * which took a boat from 42-77 draws (twice that with its shadow) to 11-16. `window.__rawBoats` for the models as they come.
 */
const MODELS = new Map();
function boatModel(kind, paint, port) {
  const key = kind === 'police' || kind === 'fire' ? kind : `${kind}:${paint}`;
  let m = MODELS.get(key);
  if (!m) {
    const raw = kind === 'police' ? policeBoatModel() : kind === 'fire' ? fireBoatModel(port)
      : kind === 'speedboat' ? speedboatModel(paint) : launchModel(paint);
    m = window.__rawBoats ? raw : bake(raw);
    m.userData.lamps = beaconLamps(m);
    MODELS.set(key, m);
  }
  const c = m.clone(true);
  c.userData.lamps = m.userData.lamps;
  return c;
}

/** One mesh for each material of a model, in the model's own frame; its beacons and its monitor mount kept as they are. */
function bake(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert(), rel = new THREE.Matrix4();
  const byMat = new Map(), keep = [], marks = [];
  group.traverse((o) => {
    if (o === group) return;
    if (o.isMesh) {
      if (o.name === 'beacon-blue' || Array.isArray(o.material) || !o.geometry.attributes.normal) keep.push(o);
      else { if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(o); }
    } else if (o.name && !o.children.length) marks.push(o);
  });
  const out = new THREE.Group();
  out.name = group.name;
  for (const [mat, list] of byMat) {
    const geos = list.map((o) => {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld));
      return g;
    });
    let n = 0;
    for (const g of geos) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    let at = 0;
    for (const g of geos) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array.subarray(0, c * 3), at * 3);
      nor.set(g.attributes.normal.array.subarray(0, c * 3), at * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, c * 2), at * 2);
      at += c;
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    out.add(m);
  }
  for (const o of [...keep, ...marks]) {
    const c = o.isMesh ? new THREE.Mesh(o.geometry, o.material) : new THREE.Object3D();
    c.name = o.name;
    rel.multiplyMatrices(inv, o.matrixWorld).decompose(c.position, c.quaternion, c.scale);
    if (o.isMesh) { c.castShadow = o.castShadow; c.receiveShadow = o.receiveShadow; }
    out.add(c);
  }
  return out;
}

/**
 * A model's 'beacon-blue' lamps (game/boatmodels.js) as the light bars' lamps (game/effects.js LightBars), blue both sides in turn,
 * each the size of the lamp it covers; the lamp itself dimmed, so it is lit only when they are.
 */
function beaconLamps(mesh) {
  const out = [], box = new THREE.Box3(), size = new THREE.Vector3();
  mesh.updateMatrixWorld(true);
  mesh.traverse((o) => {
    if (!o.isMesh || o.name !== 'beacon-blue') return;
    const at = o.getWorldPosition(new THREE.Vector3());
    box.setFromObject(o).getSize(size);
    at.col = 'blue';
    at.side = out.length % 2;
    at.size = [size.x + 0.04, size.y + 0.04, size.z + 0.04];
    out.push(at);
    if (o.material && o.material.color) o.material.color.setHex(0x14285a);
  });
  return out.length ? out : null;
}

/** The fire boat's water monitor (emergency.js addCannon), stood on the model's 'monitorMount' when it has one. */
function mountCannon(v, mesh) {
  const c = addCannon(v), mount = mesh.getObjectByName('monitorMount');
  if (c && mount) {
    mesh.updateMatrixWorld(true);
    c.root.position.copy(mesh.worldToLocal(mount.getWorldPosition(new THREE.Vector3())));
    c.root.rotation.set(0, 0, 0);
  }
  return c;
}
