// Sat in the road holding the traffic up.
//
// "If you are there blocking traffic in free roam ... and if you're the criminal ... obviously not in pursuit. Then if you're blocking
// traffic for ... 40 seconds, then maybe you get have the police on radio. All units receiving reports of a vehicle blocking traffic,
// and then say where it is, and then a unit voice comes over ... we're going to have a look. And then when they see you, they'll flash
// their lights, honk the horn a bit. And then if you just still don't move, then they will arrest you."
//
// Not wanted, your own car, stopped, with HELD_UP traffic cars queued behind it (Traffic records what each car is waiting on, `inWay`): REPORT_AFTER
// seconds of it and Control puts it out; the nearest patrol car (or a new one) says it will look, is taken off the force's board and
// driven to you, as the car that comes to look at a known car is (game/known.js). In sight and close, it blips its lights and siren
// every BLIP_EVERY s; still there after PURSUE_AFTER s of that, a one-star pursuit (it was an arrest: "that seems awful"). Moving off lets it go back to its beat.

import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';

/**
 * Seconds of holding the traffic up before it is reported, and how many cars it takes: "it should actually just be if you're
 * blocking like 3 or more traffic cars for 20 seconds". Was 40 s of any one.
 */
const REPORT_AFTER = 20;
const HELD_UP = 3;
/** A car waiting this near, m, counts; this many cars down a queue are followed back to you. */
const QUEUE_NEAR = 60;
const QUEUE_DEPTH = 8;
/** Not holding anybody up for this long, s, and the count starts again; moving this fast, m/s, for this long, s, likewise. */
const CLEAR_FOR = 8;
const MOVED_SPEED = 4, MOVED_FOR = 3;
/** The unit: on scene within this gap and in sight, m; blips this often, s, this long; a pursuit after this long on scene, s. */
const ON_SCENE = 22;
const BLIP_EVERY = 1.6, BLIP_FOR = 0.7;
const PURSUE_AFTER = 10;
/** It gives up after this long without getting there, s; a new one is called no sooner than this, s. */
const GIVE_UP = 90;
/**
 * A patrol car this near is sent, m; further, a new one from out of sight nearby. And one that has got no nearer by STUCK_GAIN m in
 * STUCK_FOR s is swapped for a new one: Wexbury, a car sent from far off sat behind the very queue it was coming about for 90 s.
 */
const PICK_NEAR = 300;
const STUCK_FOR = 15;
const STUCK_GAIN = 10;
const AGAIN = 30;

export class TrafficBlock {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    if (this.unit) this._release();
    this.blockedFor = 0;
    this.clearFor = 0;
    this.movedFor = 0;
    this.reported = false;
    this.unit = null;
    this.again = 0;
  }

  /** How many traffic cars are waiting, directly or down a queue, on your car. */
  _heldUp() {
    const g = this.game, p = g.player, cars = g.traffic && g.traffic.cars;
    if (!cars || !cars.length) return 0;
    let n = 0;
    const byV = new Map();
    for (const c of cars) byV.set(c.v, c);
    for (const c of cars) {
      if (!c.inWay || c.v.speed > 1 || dist2(c.v.position.x, c.v.position.z, p.position.x, p.position.z) > QUEUE_NEAR) continue;
      let o = c.inWay;
      for (let k = 0; k < QUEUE_DEPTH && o; k++) {
        if (o === p) { n++; break; }
        const oc = byV.get(o);
        o = oc && oc.v.speed < 1 ? oc.inWay : null;
      }
    }
    return n;
  }

  update(dt) {
    const g = this.game, p = g.player, d = g.dispatcher;
    if (!p || g.outcome || g.daily || g.runner || g.openWorld || p.isPolice || p.isAircraft || !d || g.heat.value > 0
      || (g.known && g.known.stop)) {
      if (this.unit || this.blockedFor) this.reset();
      return;
    }
    this.again = Math.max(0, this.again - dt);
    const still = p.speed < 1;
    this.movedFor = p.speed > MOVED_SPEED ? this.movedFor + dt : 0;
    const holding = still && this._heldUp() >= HELD_UP;
    this.clearFor = holding ? 0 : this.clearFor + dt;
    if (holding) this.blockedFor += dt;
    // Once a unit is on its way only driving off ends it: the queue can melt away round you (traffic finds a way past).
    if (this.movedFor > MOVED_FOR || (!this.unit && this.clearFor > CLEAR_FOR)) {
      if (this.unit) {
        g.say('blockMoved', [
          (x) => `${x.cs}, vehicle's moved on. Back on patrol.`,
          (x) => `${x.cs}, they've moved. Resuming patrol.`,
          (x) => `${x.cs}, road's clear, carrying on.`,
        ], { cs: this.unit.callsign }, false, { every: 20 });
        this._release();
        this.again = AGAIN;
      }
      this.blockedFor = 0;
      this.reported = false;
      return;
    }
    if (this.unit) { this._attend(dt); return; }
    if (this.blockedFor < REPORT_AFTER || this.again > 0) return;
    if (!this.reported) {
      this.reported = true;
      g.say('blockReport', [
        (x) => `Control, all units, reports of a vehicle blocking traffic ${x.road}.`,
        (x) => `Control, all units, receiving reports of a vehicle blocking traffic ${x.road}.`,
        (x) => `Control, any units, a vehicle stopped in the road ${x.road}, holding up traffic.`,
      ], { road: g.roadName(p.position) }, false, { every: 30 });
      this.callIn = 2.5;
      return;
    }
    this.callIn -= dt;
    if (this.callIn > 0) return;
    const u = this._pick();
    if (!u) { this.again = 10; this.reported = false; return; }
    const i = d.units.indexOf(u);
    if (i >= 0) d.units.splice(i, 1);
    u.setRole(ROLE.PURSUE);
    this.unit = u;
    this.t = 0;
    this.bestGap = undefined;
    this.onScene = 0;
    this.blipIn = 0;
    this.warned = false;
    g.say('blockAttend', [
      (x) => `${x.cs}, we're going to have a look.`,
      (x) => `${x.cs}, we'll go and take a look.`,
      (x) => `${x.cs}, show me attending. On my way.`,
    ], { cs: u.callsign }, false, { every: 20 });
  }

  /** The nearest patrol car on the board, or a new one sent from out of sight. */
  _pick() {
    const g = this.game, p = g.player;
    let best = null, bd = Infinity;
    for (const u of g.dispatcher.units) {
      if (u.human || !u.vehicle || u.vehicle.disabled || u.vehicle.removed || u.vehicle.unmarked) continue;
      const dd = u.distanceTo(p.position);
      if (dd < bd) { bd = dd; best = u; }
    }
    if (best && bd < PICK_NEAR) return best;
    const made = g.spawnPoliceNear(p.position, 1);
    return made || best;
  }

  /** On its way, then on scene: the blips, and the pursuit. */
  _attend(dt) {
    const g = this.game, u = this.unit, p = g.player, d = g.dispatcher;
    if (!u.vehicle || u.vehicle.removed || u.vehicle.disabled) { this._release(); this.again = AGAIN; return; }
    this.t += dt;
    u.update(dt, p);
    const v = u.vehicle;
    // Not getting any nearer: a fresh one from nearby, once a while.
    const far = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
    if (this.bestGap === undefined || far < this.bestGap - STUCK_GAIN) { this.bestGap = far; this.gainAt = this.t; }
    if (far > ON_SCENE && this.t - this.gainAt > STUCK_FOR) {
      const fresh = g.spawnPoliceNear(p.position, 1);
      if (fresh) {
        this._release();
        fresh.setRole(ROLE.PURSUE);
        this.unit = fresh;
        this.bestGap = undefined;
        this.t = 0;
        return;
      }
      this.gainAt = this.t;
    }
    const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
    // On scene: pulls up rather than shoving you.
    if (gap < ON_SCENE * 0.5) v.setControls({ throttle: 0, brake: v.forwardSpeed > 0.5 ? 1 : 0, steer: 0, handbrake: v.forwardSpeed > 0.5 ? 0 : 1 });
    if (gap < ON_SCENE && d._visibleTo(u, p)) {
      this.onScene += dt;
      this.blipIn -= dt;
      if (this.blipIn <= 0) { this.blipIn = BLIP_EVERY; v.blipFor = BLIP_FOR; }
      if (!this.warned) {
        this.warned = true;
        g.say('blockOnScene', [
          (x) => `${x.cs}, on scene. Vehicle's sat in the road. Moving them on.`,
          (x) => `${x.cs}, with the vehicle now. Giving them a blip.`,
          (x) => `${x.cs}, I've got it. Lights on, letting them know.`,
        ], { cs: u.callsign }, false, { every: 20 });
      }
      if (this.onScene > PURSUE_AFTER && p.speed < 1) {
        // A pursuit at one star, not an arrest out of nowhere: "then I want them to start wanting level 1 pursuit, not just instant
        // bust me without any warning. That seems awful." The unit is already there, so the chase is on top of you.
        g.say('blockPursuit', [
          (x) => `${x.cs}, driver won't move. Stopping them.`,
          (x) => `${x.cs}, they wouldn't shift. Lights on, we're stopping them.`,
        ], { cs: u.callsign }, true);
        this._release();
        const h = g.heat;
        if (h.value <= 0) h.bump(1, 'obstructing traffic');
        if (h.value < 1) h.value = 1;
        h.peak = Math.max(h.peak, h.value);
      }
      return;
    }
    if (this.t > GIVE_UP) { this._release(); this.again = AGAIN; }
  }

  /** The unit back on the force's board, on its beat. */
  _release() {
    const u = this.unit;
    this.unit = null;
    if (!u || !u.vehicle || u.vehicle.removed) return;
    u.vehicle.blipFor = 0;
    u.setRole(ROLE.PATROL);
    this.game.dispatcher.adopt(u);
  }
}
