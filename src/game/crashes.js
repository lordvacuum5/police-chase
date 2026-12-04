// Crashes with the public, when nobody is after you.
//
// "If I hit a civilian car and ... I pull over with a civilian car near them, very near them, and then a little thing will pop up saying
// exchanged insurance information, and then the civilian car will continue on, and you can too. However, if you fail to stop ... or even
// if they hit you, then ... the little car symbol should appear, and one police officer, not in a pursuit ... going slightly faster than
// patrolling ... staying on the road ... and see if I'm still there, and if I am, then ... level 1. But if I'm not, then they kind of stop
// next to the civilian car, who should be still stopped, and then eventually ... both go back to patrolling. But obviously then I have
// that ... criminal ... profile unless I respray my car."
// "If you hit a parked car, you basically need to stop and wait for the police officer to come, and then they'll pull up next to you,
// and then a [bar], a bit like the busting symbol, will appear, but for 10 seconds ... you have to be stopped ... if you drive off midway
// through, you properly drive off, then they will initiate [a level 1] pursuit. If you just move a tiny bit forward, it shouldn't."
//
// One at a time, single player, not wanted, your own car (not the daily, not as the police). A traffic car hit (either way round) is held
// where it stopped (Traffic: `hold`). Stopped within EXCHANGE_NEAR of it for EXCHANGE_FOR: details exchanged, both go. Further than
// LEFT_AT from it, or LEFT_AFTER without stopping: failed to stop -- your car on file at one star (game/known.js), Control puts it out, and
// a patrol car is driven to the car you hit, on the roads, a little over patrol pace. You there and in its sight: one star. Not: it waits
// by the car VISIT_WAIT with its lights going, then both go. A parked car's alarm (game/parked.js) with you beside it: a patrol car is
// sent to you; pulled up, TICKET_FOR of you stopped fills the bar; driven off from it (TICKET_DRIVE m), one star. Gone before it comes:
// failed to stop, as for a car.

import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';

/** A knock this hard, m/s, is a crash. */
const HIT_FROM = 2.5;
/** A parked car whose alarm goes with your car's middle this near its own, m, was hit by you. */
const PARKED_TOUCH = 7;
/** A glancing knock: a traffic car knocked within 300 ms of yours, this near (gap between the cars), m. */
const GLANCE_GAP = 2.5;
/** A scrape: touching a traffic car this fast apart, m/s, or for this long, s. */
const SCRAPE_SPEED = 2;
const SCRAPE_FOR = 0.4;
/** Details: stopped within this of the car you hit, m, for this long, s. */
const EXCHANGE_NEAR = 15;
const EXCHANGE_FOR = 2.5;
/** Failing to stop: this far from it, m, or this long without stopping by it, s. */
const LEFT_AT = 80;
const LEFT_AFTER = 30;
/** The unit: pulled up this far from what it came to, m (gap between cars); at most this pace on the way, m/s. */
const PULL_UP = 7;
const PACE = 27;
/** Gone when it got there: it waits this long, s, by the car you hit, lights going; then both go. */
const VISIT_WAIT = 12;
/** The ticket: this long stopped, s; driven this far from where you stopped, m, or this fast, m/s, is driving off. */
const TICKET_FOR = 10;
const TICKET_DRIVE = 18;
const TICKET_FAST = 7;
/** Somebody this near is sent, m; further, a new car from out of sight. Anything not done in this long, s, is let go. */
const PICK_NEAR = 400;
const GIVE_UP = 150;
const BLIP_EVERY = 1.6, BLIP_FOR = 0.7;

export class Crashes {
  constructor(game) {
    this.game = game;
    this.scene = null;
    this._seenHit = 0;
    this.el = document.getElementById('ticket');
    this.fill = document.getElementById('ticketfill');
    this.secs = document.getElementById('ticketsecs');
    this._hooked = false;
  }

  reset() {
    this._end();
  }

  /** A parked car's alarm: whose doing it was is asked here (game/parked.js calls in). */
  _hookParked() {
    const pc = this.game.parkedCars;
    if (this._hooked || !pc || !pc._alarm) return;
    this._hooked = true;
    const orig = pc._alarm.bind(pc);
    pc._alarm = (car) => { orig(car); this._parkedAlarm(car); };
  }

  _allowed() {
    const g = this.game, p = g.player;
    return p && !g.outcome && !g.daily && !g.runner && !g.openWorld && !p.isPolice && !p.isAircraft && g.dispatcher
      && g.heat.value <= 0 && !(g.known && g.known.stop) && !(g.blocking && g.blocking.unit);
  }

  update(dt) {
    this._hookParked();
    const g = this.game, p = g.player;
    if (!this._allowed()) { if (this.scene) this._end(); return; }
    if (!this.scene) { this._carHit(dt); return; }
    const s = this.scene;
    s.t += dt;
    if (s.t > GIVE_UP) { this._end(); return; }
    if (s.unit && (!s.unit.vehicle || s.unit.vehicle.removed || s.unit.vehicle.disabled)) { this._end(); return; }
    if (s.unit) {
      const v = s.unit.vehicle;
      if (v.blipFor > 0) v.blipFor = Math.max(0, v.blipFor - dt);
    }
    if (s.kind === 'car') this._car(dt, s, p);
    else if (s.kind === 'parked') this._parked(dt, s, p);
    else this._visit(dt, s, p);
  }

  // ---------------------------------------------------------------- a car

  /** A new hard knock with a traffic car in it: either way round. */
  _carHit(dt) {
    const g = this.game, p = g.player, h = p.lastHit;
    // A scrape: touching, softly, never one knock hard enough to count (Ashfield, alongside one: a second of contact, at most
    // 2 m/s change in a frame). Touching at SCRAPE_SPEED apart, or for SCRAPE_FOR, is a crash too.
    let scraped = null;
    const was = this._touching || new Set(), now = new Set();
    g.world.contactPairsWith(p.collider, (o) => {
      const v = o.__vehicle;
      if (scraped || !v || !v.isTraffic || v.isSuspect || v.removed) return;
      let touching = false;
      g.world.contactPair(p.collider, o, (m) => { if (m.numContacts() > 0) touching = true; });
      if (!touching) return;
      const rel = Math.hypot(p.linvel.x - v.linvel.x, p.linvel.z - v.linvel.z);
      now.add(v);
      v._scrapeFor = (v._scrapeFor || 0) + dt;
      if (rel >= SCRAPE_SPEED || v._scrapeFor >= SCRAPE_FOR) scraped = v;
    });
    // Apart again: its count starts over.
    for (const v of was) if (!now.has(v)) v._scrapeFor = 0;
    this._touching = now;
    if (scraped) { scraped._scrapeFor = 0; this._startCar(scraped); return; }
    if (!h || h.at === this._seenHit) return;
    this._seenHit = h.at;
    if (h.dv < HIT_FROM || h.edge) return;
    let hit = null;
    g.world.contactPairsWith(p.collider, (o) => { const v = o.__vehicle; if (!hit && v && v.isTraffic && !v.isSuspect && !v.removed) hit = v; });
    // Or already apart: a glancing knock at speed bounces them clear before this looks. A traffic car knocked at the same moment,
    // its bodywork within GLANCE_GAP of yours.
    if (!hit) {
      let best = Infinity;
      for (const c of g.traffic.cars) {
        const v = c.v;
        if (v.dormant || v.removed || v.isSuspect || !v.lastHit || Math.abs(v.lastHit.at - h.at) > 300) continue;
        const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
        if (gap < GLANCE_GAP && gap < best) { best = gap; hit = v; }
      }
    }
    if (hit) this._startCar(hit);
  }

  _startCar(hit) {
    const g = this.game;
    const c = g.traffic.cars.find((x) => x.v === hit);
    if (!c) return;
    c.hold = true;
    this.scene = { kind: 'car', c, v: hit, t: 0, together: 0 };
    g.hud.toast('YOU HIT A CAR · STOP NEXT TO IT');
  }

  _car(dt, s, p) {
    const g = this.game, v = s.v;
    if (v.removed) { this._end(); return; }
    const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
    s.together = gap < EXCHANGE_NEAR && p.speed < 1 ? s.together + dt : Math.max(0, s.together - dt * 0.5);
    if (s.together >= EXCHANGE_FOR) {
      g.hud.flash('INSURANCE DETAILS EXCHANGED', 'Drive carefully', 3);
      this._end();
      return;
    }
    if (gap > LEFT_AT || s.t > LEFT_AFTER) this._failed({ x: v.position.x, z: v.position.z }, s.c);
  }

  // ------------------------------------------------------------ a parked one

  _parkedAlarm(car) {
    const g = this.game, p = g.player;
    if (!this._allowed() || this.scene || !car.body) return;
    // Whose doing: a parked car is shoved, not hit hard, so there may be no knock to go by. Yours if your car is up against it
    // (within PARKED_TOUCH of its middle) and nothing else is nearer.
    const t = car.body.translation();
    const mine = Math.hypot(t.x - p.position.x, t.z - p.position.z);
    if (mine > PARKED_TOUCH) return;
    for (const o of g.vehicles) {
      if (o !== p && !o.removed && !o.isAircraft && Math.hypot(t.x - o.position.x, t.z - o.position.z) < mine) return;
    }
    const u = this._send();
    if (!u) return;
    this.scene = { kind: 'parked', at: { x: t.x, z: t.z }, t: 0, unit: u, phase: 'coming', got: 0, blip: 0 };
    g.say('crashParked', [
      (x) => `Control, any units, a car alarm going off ${x.road}. Damage to a parked vehicle.`,
      (x) => `Control, report of a parked car hit ${x.road}. Driver still at the scene.`,
    ], { road: g.roadName(p.position) }, false, { every: 20 });
    this._attending(u);
    g.hud.toast('YOU HIT A PARKED CAR · WAIT FOR THE POLICE');
  }

  _parked(dt, s, p) {
    const g = this.game, u = s.unit, v = u.vehicle;
    if (s.phase === 'coming') {
      // Gone before they got there: failing to stop, and the car goes to the scene instead.
      if (dist2(p.position.x, p.position.z, s.at.x, s.at.z) > LEFT_AT) {
        const unit = s.unit;
        s.unit = null;
        this._failed(s.at, null, unit);
        return;
      }
      const there = this._drive(u, p.position, dt, PULL_UP + 1);
      // Pulled up beside you: no need to see round the garden wall to write a ticket (Wexbury, a drive: it sat 12 m off for 2 min).
      if (there && p.speed < 1.5) {
        s.phase = 'ticket';
        s.anchor = { x: p.position.x, z: p.position.z };
        s.got = 0;
        g.say('crashTicket', [
          (x) => `${x.cs}, with the driver now. Issuing a ticket.`,
          (x) => `${x.cs}, on scene with the driver. Writing them a ticket.`,
        ], { cs: u.callsign }, false, { every: 20 });
      }
      return;
    }
    // The ticket: the car stays put, lights going, and you have to be still.
    this._hold(v);
    s.blip -= dt;
    if (s.blip <= 0) { s.blip = BLIP_EVERY; v.blipFor = BLIP_FOR; }
    const moved = dist2(p.position.x, p.position.z, s.anchor.x, s.anchor.z);
    if (moved > TICKET_DRIVE || p.speed > TICKET_FAST) { this._pursue(u, 'failing to stop'); return; }
    if (p.speed < 1.5) s.got += dt;
    this._bar(s.got / TICKET_FOR, Math.max(0, TICKET_FOR - s.got));
    if (s.got >= TICKET_FOR) {
      g.hud.flash('TICKETED', 'No further action', 3);
      g.say('crashTicketed', [
        (x) => `${x.cs}, ticket issued. Back on patrol.`,
        (x) => `${x.cs}, driver's been ticketed. Resuming patrol.`,
      ], { cs: u.callsign }, false, { every: 20 });
      this._end();
    }
  }

  // ------------------------------------------------------- failing to stop

  /** Gone from a crash: your car on file, Control told, and a unit to the scene. `c`: the traffic car, held till it is over. */
  _failed(at, c, unit = null) {
    const g = this.game, p = g.player, k = g.known;
    if (k) {
      const tier = k.file && k.recognisable ? Math.max(1, k.file.tier) : 1;
      k.file = { kind: p.specKey, paint: p.paint || 0, tier };
    }
    const u = unit || this._send();
    if (!u) { this._end(); return; }
    if (c) c.hold = true;
    this.scene = { kind: 'visit', at, c, v: c ? c.v : null, unit: u, t: 0, phase: 'coming', wait: 0, blip: 0 };
    g.say('crashFailed', [
      (x) => `Control, any units, a vehicle failed to stop after a collision ${x.road}.`,
      (x) => `Control, report of a failing to stop collision ${x.road}. Any unit to attend.`,
    ], { road: g.roadName(at) }, false, { every: 20 });
    if (!unit) this._attending(u);
  }

  _visit(dt, s, p) {
    const g = this.game, u = s.unit, v = u.vehicle;
    const to = s.v && !s.v.removed ? s.v.position : s.at;
    if (s.phase === 'coming') {
      if (!this._drive(u, to, dt, PULL_UP + 2)) return;
      // There: are you?
      if (dist2(p.position.x, p.position.z, to.x, to.z) < 45 && g.dispatcher._visibleTo(u, p)) {
        this._pursue(u, 'failing to stop');
        return;
      }
      s.phase = 'waiting';
      g.say('crashScene', [
        (x) => `${x.cs}, at the scene. Driver's gone. Taking details.`,
        (x) => `${x.cs}, on scene. No sign of the other vehicle. Speaking to the driver.`,
      ], { cs: u.callsign }, false, { every: 20 });
    }
    this._hold(v);
    s.blip -= dt;
    if (s.blip <= 0) { s.blip = BLIP_EVERY; v.blipFor = BLIP_FOR; }
    s.wait += dt;
    if (s.wait >= VISIT_WAIT) {
      g.say('crashDone', [
        (x) => `${x.cs}, details taken. Back on patrol.`,
        (x) => `${x.cs}, all done here. Resuming patrol.`,
      ], { cs: u.callsign }, false, { every: 20 });
      this._end();
    }
  }

  // --------------------------------------------------------------- shared

  /** One star, from the unit at hand, which goes back on the board to chase. */
  _pursue(u, why) {
    const g = this.game, h = g.heat;
    g.say('crashPursue', [
      (x) => `${x.cs}, that's the driver. They're not stopping. In pursuit.`,
      (x) => `${x.cs}, driver's making off. Going after them.`,
    ], { cs: u.callsign }, true);
    this._end();
    if (h.value <= 0) h.bump(1, why);
    if (h.value < 1) h.value = 1;
    h.peak = Math.max(h.peak, h.value);
  }

  _attending(u) {
    this.game.say('crashAttend', [
      (x) => `${x.cs}, I'll attend.`,
      (x) => `${x.cs}, show me attending.`,
      (x) => `${x.cs}, on my way to that one.`,
    ], { cs: u.callsign }, false, { every: 20 });
  }

  /** A patrol car for it: the nearest on the board, or a new one from out of sight; off the board till it is done. */
  _send() {
    const g = this.game, p = g.player, d = g.dispatcher;
    let best = null, bd = Infinity;
    for (const u of d.units) {
      if (u.human || !u.vehicle || u.vehicle.disabled || u.vehicle.removed || u.vehicle.unmarked) continue;
      const dd = u.distanceTo(p.position);
      if (dd < bd) { bd = dd; best = u; }
    }
    let u = best && bd < PICK_NEAR ? best : g.spawnPoliceNear(p.position, 1);
    if (!u) u = best;
    if (!u) return null;
    const i = d.units.indexOf(u);
    if (i >= 0) d.units.splice(i, 1);
    u.setRole(ROLE.RESPOND);
    u.driver.setPath([]);
    return u;
  }

  /** Driven to `to` on the roads, a little over patrol pace, and pulled up `stop` m short of it. True once pulled up. */
  _drive(u, to, dt, stop) {
    const g = this.game, v = u.vehicle, d = u.driver;
    const gap = dist2(v.position.x, v.position.z, to.x, to.z) - v.spec.dims.l * 0.5 - 2.3;
    if (gap < stop) { this._hold(v); return true; }
    d.avoid(g.vehicles, dt, null);
    if (d.needsRepath) { d.needsRepath = false; d.setPath([]); }
    if (gap < 40) {
      // The last of it straight at it, slowing to a crawl as it comes up beside.
      v.setControls(d.driveTo({ x: to.x, z: to.z }, Math.max(3, Math.min(12, gap * 0.35)), dt));
      return false;
    }
    u._crashRepath = (u._crashRepath || 0) - dt;
    if (!d.hasPath || u._crashRepath <= 0) {
      u._crashRepath = 3;
      const n = g.graph.nearestNode(to.x, to.z);
      const pts = n && g.graph.pathFromPosition(v.position.x, v.position.z, v.forward.x, v.forward.z, n.id, 3.0, Infinity, v.speed, 9);
      if (pts && pts.length > 1) d.setPath(pts);
    }
    v.setControls(d.hasPath ? d.followPath(dt, PACE) : d.driveTo({ x: to.x, z: to.z }, 12, dt));
    return false;
  }

  /** Stopped where it is, and kept out of reverse (the brake held at a standstill is reverse). */
  _hold(v) {
    const moving = v.forwardSpeed > 0.5;
    v.setControls({ throttle: 0, brake: moving ? 1 : 0, steer: 0, handbrake: moving ? 0 : 1 });
    if (v.gear < 0) v.gear = 1;
    v.reverseHold = 0;
  }

  _bar(f, left) {
    if (!this.el) return;
    if (this.el.hidden) this.el.hidden = false;
    this.el.classList.add('on');
    this.fill.style.width = `${Math.round(Math.min(1, f) * 100)}%`;
    this.secs.textContent = left.toFixed(1);
  }

  /** All of it over: the traffic car and the unit let go, the bar hidden. */
  _end() {
    const s = this.scene;
    this.scene = null;
    if (this.el) this.el.classList.remove('on');
    if (!s) return;
    if (s.c) s.c.hold = false;
    const u = s.unit;
    if (u && u.vehicle && !u.vehicle.removed) {
      u.vehicle.blipFor = 0;
      u.setRole(ROLE.PATROL);
      u.driver.setPath([]);
      if (!this.game.dispatcher.units.includes(u)) this.game.dispatcher.adopt(u);
    }
  }
}
