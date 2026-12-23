// Taking another car.
//
// "Yeah, swap cars to lose them." Then: "it shouldn't be instant that they swap over. I think there should be like a 5 or even
// longer swap over time ... and also make a timer. And obviously, if the police see you switch, then like they should then know the
// colour and the type of your car again."
//
// Stopped right next to a traffic car that has stopped too (at the lights, in a queue, pulled over, one you have just hit), F -- or
// the TAKE CAR button on a phone -- starts STEAL_FOR seconds of taking it, with a bar. Its driver sits there; drive off or let it go
// and the job is off. At the end you are in it (game/vehicles.js stolenSpec: its body, the Badger's driving, the Runner's health) and
// your car is left where it stood. A while later its owner reports it stolen (REPORT_*): on the radio, and on file (game/known.js),
// so a patrol that sees it comes for a look. "It should be more like with reports of a stolen vehicle" -- not the police turning up
// to take insurance details for a crash you are no longer there for: taking a car ends those (game/crashes.js).
//
// F by your own car, or one you left, gets you back in, in OWN_FOR seconds; it comes first. "You shouldn't have to press R to get back
// in your own vehicle. It just should be F. And if you're near your vehicle, it takes priority."
//
// What the police make of it is game/known.js: in a chase, a car they did not see you get into is one they do not know, and a unit
// has to have a look to know it is you -- the quicker the stranger you drive (Dispatcher, RECOGNISE_*). Seen at it -- any time in
// those seconds -- and they know the new car at once; at no stars, it is a car theft in front of the police, and a chase.
// Not as the police, in the daily or the runner, in the air, or on a multiplayer guest (the traffic is the host's).
// The boats (game/boats.js) are cars you left, taken in BOARD_FOR s the first time: by the police and the fire crew as well, each only
// their own (boardRefusal).

import { stolenSpec } from './vehicles.js';
import { lookOf } from './known.js';
import { dist2 } from '../util/math.js';
import { session } from '../net/session.js';
import { boardRefusal } from './boats.js';

/** Between the two cars' middles, m: next to it. */
export const STEAL_NEAR = 6.5;
/** Both stopped: no faster than this, m/s. */
export const STEAL_SLOW = 1.5;
/** How long it takes, s; getting back into a car of your own. */
export const STEAL_FOR = 6;
export const OWN_FOR = 1.5;
/** Casting off a boat you have not been in yet, s: "like getting in another car almost". */
export const BOARD_FOR = 3;
/** A boat lies further out from the quay than a car parks: this much further, m (game/boats.js). */
const BOARD_REACH = 13;
/**
 * Ashore from a boat: a car on the road this near, m, stopped or passing -- you run up to it and flag it down, SHORE_RUN m/s of it on top
 * of taking it. The boat aground or its water ending within SHORE_LAND m. "You need to get to the shore quickly and get to a car."
 */
const SHORE_REACH = 130;
const SHORE_RUN = 12;
/** A police car this near the car you are running to, or you on the way to it, m: caught. (The police boats cannot follow you ashore.) */
const SHORE_CAUGHT = 9;
const SHORE_LAND = 14;
const SHORE_DRIFT = 9;
const reach = (a, b) => STEAL_NEAR + ((a && a.spec && a.spec.boat) || (b && b.spec && b.spec.boat) ? BOARD_REACH : 0);
/** You may roll this far, m, in that time; further and you have driven off. */
const STEAL_DRIFT = 2.5;
/** A car you took and left stays while you are this near it, m, or somebody can see it; at most this many. Your own always stays. */
const LEFT_FAR = 300;
const LEFT_MAX = 2;
/** The owner rings it in this long after, s. */
const REPORT_MIN = 15;
const REPORT_MAX = 30;
/**
 * Not every owner rings it in, and the police in the middle of a search for you mostly do not act on it -- they are busy, and take
 * it for somebody else: "I've escaped from them, but the police are searching for me ... And I take a civilian vehicle, it's kind
 * of pointless ... then they just know your description ... the police might not just take the call because they're busy
 * searching ... But you don't need to say that over the radio." With no stars, REPORT_CALLED of them; wanted, REPORT_TAKEN. The
 * rest: nothing, said or on file.
 */
const REPORT_CALLED = 0.6;
const REPORT_TAKEN = 0.25;
/** "F · TAKE THIS CAR", when one is there to take: not oftener than this, s, and only the first few times ever -- in a queue at the
 * lights there is always one. */
const HINT_EVERY = 45;
const HINT_TIMES = 3;
const HINT_KEY = 'pc.stealhints';

export class Steal {
  constructor(game) {
    this.game = game;
    this.job = null;           // { c (traffic) or v (one of yours), t, for, at, seen }
    this.left = [];            // cars you got out of, where you left them
    this.own = null;           // the car you started in, once you have left it
    this.reports = [];         // { look, at, t }: stolen, not rung in yet
    this._hintAt = -1e9;
    this._can = null;
  }

  /** The start of a run: no job, no cars left about. Game.restart puts you back in your own car. */
  reset() {
    if (this.job) this._cancel(null);
    const g = this.game;
    for (const v of this.left) if (v !== g.player) g.removeVehicle(v);
    this.left = [];
    this.own = null;
    this.reports = [];
  }

  get busy() { return !!this.job; }

  /** Is a car there to take or get back into? For the phone's button. */
  get can() { return !!this._can; }

  /**
   * May you get into a boat, or back into what you left, here and now? As the police and the crews too, and in somebody else's game:
   * "add boats to multiplayer" (what you can get into there is your own, and the boats moored on your machine; game/boats.js).
   */
  _canChange() {
    const g = this.game, p = g.player;
    return !!(p && !p.isAircraft && !g.outcome && !g.daily && !g.runner);
  }

  /** May you take a car from the traffic, here and now? */
  _allowed() {
    const g = this.game, p = g.player, s = session;
    return !!(p && !p.isPolice && !p.isAircraft && !g.outcome && !g.daily && !g.runner && !g.openWorld && g.traffic
      && !(s && s.active && !s.isHost));
  }

  /** In a boat you took, and near enough the land to jump off it. */
  _ashore() {
    const g = this.game, p = g.player, map = g.world && g.world.__map;
    if (!p || !p.spec || !p.spec.boat || p.isPolice || p.isBoat === 'fire' || !map || !map.waterAt) return false;
    if (p.boatAground > 0 || (p.boatWet || 0) < 4) return true;
    const ground = g.boats && g.boats.ground;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2, x = p.position.x + Math.cos(a) * SHORE_LAND, z = p.position.z + Math.sin(a) * SHORE_LAND, lv = map.waterAt(x, z);
      if (lv === null || (ground && ground(x, z) > lv)) return true;
    }
    return false;
  }

  /** One of the cars you left, beside you: yours first. */
  _mine() {
    const p = this.game.player, ashore = this._ashore();
    let best = null, bd = Infinity;
    for (const v of this.left) {
      if (v === p || v.removed || v.destroyed || v.disabled || boardRefusal(this.game, v)) continue;
      const d = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v === this.own ? 1 : 0);
      if (d < (ashore && !v.isBoat ? SHORE_REACH : reach(p, v) + 1) && d < bd) { bd = d; best = v; }
    }
    return best;
  }

  /** What F would do now: { v } a car of yours, { c } a traffic car, or null. */
  target() {
    if (!this._canChange()) return null;
    const p = this.game.player;
    if (p.speed > STEAL_SLOW) return null;
    const mine = this._mine();
    if (mine) return { v: mine };
    if (!this._allowed()) return null;
    const ashore = this._ashore();
    if (p.spec && p.spec.boat && !ashore) return null;
    let best = null, bd = ashore ? SHORE_REACH : STEAL_NEAR;
    for (const c of this.game.traffic.cars) {
      const v = c.v;
      if (!v || v.dormant || v.removed || v.disabled || v.isSuspect || v.fleeing || v === p) continue;
      if (!ashore && Math.abs(v.speed || 0) > STEAL_SLOW) continue;
      const d = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best && { c: best };
  }

  /** F: start taking the car beside you (or getting back into yours), or stop. */
  press() {
    const g = this.game;
    if (this.job) { this._cancel('STOPPED'); return; }
    if (!this._canChange()) return;
    const t = this.target();
    if (!t) {
      const no = this._refused();
      if (no) g.hud.toast(no);
      else if (p.spec && p.spec.boat) g.hud.toast(this._ashore() ? 'No car near enough · wait for one, or try along the shore' : 'Get to the shore first');
      else if (this._allowed()) g.hud.toast('Stop right next to a stopped car to take it');
      return;
    }
    const p = g.player;
    if (t.c) t.c.taking = true;
    const off = p.spec && p.spec.boat && !(t.v && t.v.isBoat) ? dist2(p.position.x, p.position.z, (t.v || t.c.v).position.x, (t.v || t.c.v).position.z) : 0;
    const take = off / SHORE_RUN + (t.v ? (t.v.isBoat && !t.v._boarded ? BOARD_FOR : OWN_FOR) : off ? OWN_FOR : STEAL_FOR);
    this.job = { c: t.c || null, v: t.v || null, t: 0, for: take, at: { x: p.position.x, z: p.position.z }, seen: false, ashore: off > 0 };
  }

  /** A boat beside you that is not yours to take: why not. */
  _refused() {
    const g = this.game, p = g.player;
    for (const v of this.left) {
      if (v === p || v.removed || !v.isBoat) continue;
      if (dist2(v.position.x, v.position.z, p.position.x, p.position.z) > reach(p, v) + 1) continue;
      const no = boardRefusal(g, v);
      if (no) return no;
    }
    return null;
  }

  update(dt) {
    const g = this.game, p = g.player;
    this._tidy();
    this._report(dt);
    // Something to take: said the first few times, and the phone's button shows (core/touch.js reads `can`).
    this._can = this.job ? null : this.target();
    if (this._can && this._can.c && g.clock - this._hintAt > HINT_EVERY && hints() < HINT_TIMES) {
      this._hintAt = g.clock;
      hinted();
      g.hud.toast(g.touch && g.touch.enabled ? 'Tap TAKE CAR to take this one' : 'F · take this car');
    }
    const j = this.job;
    if (!j) return;
    const v = j.c ? j.c.v : j.v;
    if (!(j.c ? this._allowed() : this._canChange()) || (j.c && !g.traffic.cars.includes(j.c)) || !v || v.removed) { this._cancel('the car has gone'); return; }
    if (dist2(p.position.x, p.position.z, j.at.x, j.at.z) > (j.ashore ? SHORE_DRIFT : STEAL_DRIFT) || p.speed > STEAL_SLOW * (j.ashore ? 3 : 2)) { this._cancel('you moved off'); return; }
    if (dist2(p.position.x, p.position.z, v.position.x, v.position.z) > (j.ashore ? SHORE_REACH + 25 : reach(p, v) + 2)) { this._cancel('the car has gone'); return; }
    // Watched at any time while you are at it. In a car they have not worked out yet, `seen` never comes (Dispatcher: disguised),
    // so one with you in sight counts: "you take a second car right in front of a police car, it never counts as them seeing it".
    // Air support overhead sees a driver get out and into another car whatever it has made of the car.
    const air = g.helicopter && g.heat && g.heat.value > 0 && g.helicopter.canSee && g.helicopter.canSee(p);
    if (g.dispatcher && (g.dispatcher.knowledge.seen || g.dispatcher.lookBy || air)) j.seen = true;
    j.t += dt;
    if (j.ashore && g.heat && g.heat.value > 0 && this._cutOff(j, v)) {
      this.job = null;
      if (j.c) j.c.taking = false;
      g.hud.toast('A police car got to you first', 'bad');
      g.onBusted();
      return;
    }
    if (g.crashes) g.crashes._bar(j.t / j.for, Math.max(0, j.for - j.t), j.ashore ? 'GETTING ASHORE' : j.c ? 'TAKING THE CAR' : v.isBoat && !v._boarded ? 'CASTING OFF' : 'GETTING BACK IN');
    if (j.t >= j.for) { if (j.c) this._swap(); else this._back(); }
  }

  /** Running from the boat to `v`: has a police car got to you, or to it? */
  _cutOff(j, v) {
    const p = this.game.player, k = Math.min(1, j.t / Math.max(0.1, j.for - OWN_FOR));
    const x = p.position.x + (v.position.x - p.position.x) * k, z = p.position.z + (v.position.z - p.position.z) * k;
    return this.game.vehicles.some((c) => c.isPolice && c !== p && !c.removed && !c.disabled && !c.isBoat && !c.isAircraft
      && dist2(c.position.x, c.position.z, x, z) < SHORE_CAUGHT);
  }

  _cancel(why) {
    const j = this.job;
    this.job = null;
    if (j && j.c) j.c.taking = false;
    if (why) this.game.hud.toast(`Not taken · ${why}`);
  }

  /** You get out: `old` stays where it is, on the handbrake. */
  _leave(old) {
    old.hazards = false;
    old.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    if (!this.own && !(old.spec && old.spec.stolen)) this.own = old;
    if (!this.left.includes(old)) this.left.push(old);
  }

  _swap() {
    const g = this.game, j = this.job, c = j.c, t = c.v, old = g.player;
    this.job = null;
    // A crash you were in goes on without you: you have gone, in another car. "If you hit a car and then take another car straight
    // away, the crash vanishes completely ... Keep the hit-and-run report (of your old car) going even after you swap?" -- yes.
    // Its car may be this one: that one is ended.
    if (g.crashes && g.crashes.scenes.length) g.crashes.leftBehind(c.v);
    const kind = t.specKey, colour = c.paint;
    const at = { x: t.position.x, y: t.position.y, z: t.position.z };
    const heading = Math.atan2(t.forward.x, t.forward.z);
    c.taking = false;
    g.traffic._remove(c);
    const v = g.createVehicle(kind, kind, at, heading, { paint: colour, spec: stolenSpec(kind) });
    v.ownColour = colour;
    v.paint = 0;
    // Its colour by its traffic id, for everybody else's screen (net/session.js packCar).
    v.colourKey = c.id;
    v.lampPhase = old.lampPhase;
    this._leave(old);
    g.player = v;
    if (g.camera3 && g.camera3.snapTo) g.camera3.snapTo(v);
    // Seen taking it, the police know already; otherwise its owner rings it in.
    if (!j.seen) this.reports.push({ look: lookOf(v), at, t: REPORT_MIN + Math.random() * (REPORT_MAX - REPORT_MIN) });
    g.onCarTaken(old, v, j.seen);
  }

  /** Back into a car you left. */
  _back() {
    const g = this.game, j = this.job, v = j.v, old = g.player;
    this.job = null;
    this.left.splice(this.left.indexOf(v), 1);
    this._leave(old);
    v._boarded = true;
    g.player = v;
    if (g.camera3 && g.camera3.snapTo) g.camera3.snapTo(v);
    if (j.seen && g.known) g.known.seenAs();
    g.hud.toast(v.spec && v.spec.boat ? `Into the ${v.spec.name.toLowerCase()}` : v === this.own ? 'Back in your own car' : 'Back in the car');
  }

  /** The owners ringing in. */
  _report(dt) {
    const g = this.game;
    for (const r of this.reports.slice()) {
      r.t -= dt;
      if (r.t > 0) continue;
      this.reports.splice(this.reports.indexOf(r), 1);
      if (g.outcome) continue;
      if (!r.force && Math.random() >= (g.heat && g.heat.value > 0 ? REPORT_TAKEN : REPORT_CALLED)) continue;
      g.say('stolenReport', [
        (x) => `Control, any units, a vehicle has been reported stolen ${x.road}. Look out for it.`,
        (x) => `Control, all units, report of a stolen car ${x.road}. Details circulated.`,
      ], { road: g.roadName(r.at) }, false, { force: true, low: false });
      if (g.known) g.known.onFile(r.look, 'stolen');
    }
  }

  /** The cars you left: held on the handbrake where they are; one you took gone once you are far off and nobody can see it. */
  _tidy() {
    const g = this.game, p = g.player;
    for (const v of this.left.slice()) {
      if (v === p || v.destroyed) { this.left.splice(this.left.indexOf(v), 1); continue; }
      // (The computer's fire boat on a call drives itself: game/boats.js _aiFireBoat.)
      if (v.aiDriven) continue;
      v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      // The boats stay on their moorings, wherever you are (game/boats.js).
      if (v === this.own || v.isBoat) continue;
      const others = this.left.filter((x) => x !== this.own && !x.isBoat);
      const far = dist2(v.position.x, v.position.z, p.position.x, p.position.z) > LEFT_FAR;
      const many = others.length > LEFT_MAX && v === others[0];
      if ((far || many) && !(g.seenByAnyone && g.seenByAnyone(v.position))) {
        this.left.splice(this.left.indexOf(v), 1);
        g.removeVehicle(v);
      }
    }
  }
}

function hints() {
  try { return +(localStorage.getItem(HINT_KEY) || 0); } catch (e) { return HINT_TIMES; }
}

function hinted() {
  try { localStorage.setItem(HINT_KEY, String(hints() + 1)); } catch (e) { /* blocked */ }
}
