// Crashes with the public, when nobody is after you.
//
// A moving car: "if I hit a civilian car that's moving, they pull over [hazards on] ... if I pull over ... very near them ... exchanged
// insurance information, and then the civilian car will continue on, and you can too ... if I don't exchange insurance information, then
// ... that little car symbol should appear ... we have reports of a vehicle doing hit and run, and ... send a police car over to just sit
// and ... have a chat with the civilian car, and then they both pull off after 10 seconds or something. Once the police car gets there."
// A parked one: "the nearest police car, to then kind of put on its sirens. You can see on the map, flashing. And then it goes over, has a
// look, and ... give you a ticket if you're still there. If you're not, then when they get there and they see you're not there, only when
// that happens, then the little car symbol will appear, and [a police car that later] sees you and then actually confirms it's you ...
// level 1." Being ticketed: 10 s stopped; "if you ... properly drive off, then they will initiate [a level 1] pursuit. If you just move a
// tiny bit forward, it shouldn't."
//
// Each crash is a scene of its own, as many as happen ("this should be able to happen infinite times"), while you are not wanted, in your
// own car, single player, not the daily. A traffic car in one (a knock, a scrape, or one bounced clear) pulls onto the verge with its
// hazards on (Traffic: `crash`). Once it has stopped, you stopped within EXCHANGE_GAP of it for EXCHANGE_FOR (the bar): details
// exchanged, it drives on. Further than LEFT_AT,
// or LEFT_AFTER without stopping by it: a hit and run -- your car on file (game/known.js, reason 'hitrun'), Control puts it out, a patrol
// car goes to it, lights and siren on, and sits by it CHAT_FOR; then both go. A parked car's alarm with your car against it: a patrol car
// goes to it, lights and siren on. You within TICKET_NEAR of it or of the scene when it is there: it pulls up beside you and TICKET_FOR of
// you stopped is a ticket; TICKET_DRIVE m from where you stopped, faster than TICKET_FAST, is driving off: one star. Gone: on file (reason
// 'parked'), and it waits by the car CHAT_FOR.

import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';
import { lookOf } from './known.js';

/** A knock this hard, m/s, is a crash. */
const HIT_FROM = 2.5;
/** A parked car whose alarm goes with your car's middle this near its own, m, was hit by you. */
const PARKED_TOUCH = 7;
/** A glancing knock: a traffic car knocked within 300 ms of yours, this near (gap between the cars), m. */
const GLANCE_GAP = 2.5;
/** A scrape: touching a traffic car this fast apart, m/s, or for this long, s. */
const SCRAPE_SPEED = 2;
const SCRAPE_FOR = 0.4;
/**
 * Details: "a bar showing 10 seconds ... it should only work ... once the civilian car has like gone onto the pavement and has stopped,
 * and then you ... stop it really quite close to it." Both stopped, the gap between the cars under EXCHANGE_GAP m, for EXCHANGE_FOR s;
 * no message after ("you don't need to say that"). Was 2.5 s within 15 m of its middle, and a banner.
 */
const EXCHANGE_GAP = 4;
const EXCHANGE_FOR = 10;
/** The car you hit counts as pulled over once it has been stopped this long, s. */
const PARKED_UP = 0.8;
/** A hit and run: this far from it, m, or this long without stopping by it, s. */
const LEFT_AT = 80;
const LEFT_AFTER = 30;
/**
 * A report takes a while to come in: "it's instant that they ... say ... we got a vehicle run away after hitting the parked car ...
 * there should be a delay, random delay ... 5 seconds or 20 seconds, like in between that range." A parked car's alarm, and a hit
 * and run once you have gone, are put out over the radio (and a car sent) REPORT_MIN to REPORT_MAX s later.
 */
const REPORT_MIN = 5;
const REPORT_MAX = 20;
const reportDelay = () => REPORT_MIN + Math.random() * (REPORT_MAX - REPORT_MIN);
/** The unit: pulled up this far from what it came to, m (gap between cars); at most this pace on the way, m/s; sat by the car this long, s. */
const PULL_UP = 7;
const PACE = 30;
const CHAT_FOR = 10;
/** With a hurt driver: stays until the ambulance has been, or this long at most, s. */
const INJURED_WAIT = 150;
/** A hurt driver's car stays where it stopped until then, and is let go only once nobody can see it, s after the crash at most. */
const WRECK_KEEP = 300;
/** The ticket: you within this of the scene or the unit when it gets there, m; this long stopped, s; driven this far, m, faster than this, m/s. */
const TICKET_NEAR = 60;
const TICKET_FOR = 10;
const TICKET_DRIVE = 25;
const TICKET_FAST = 9;
/** Somebody this near is sent, m; further, a new car from out of sight. Anything not done in this long, s, is let go. At most this many at once. */
const PICK_NEAR = 500;
const GIVE_UP = 180;
const MAX_SCENES = 4;
const BLIP_EVERY = 1.6, BLIP_FOR = 0.7;
/** A car on its way that has got no nearer by STUCK_GAIN m in STUCK_FOR s is swapped for a fresh one. */
const STUCK_GAIN = 10;
const STUCK_FOR = 20;
/**
 * Witnesses: a red light run or dangerous driving with no police to see it, seen by a driver near you, is phoned in like a crash
 * (REPORT_MIN..REPORT_MAX s on) and a car sent to have a look -- "a crime only counts if someone sees it or a phone call reports it,
 * with a short wait before the police arrive" (GTA 6: "requires that someone witness the crime"). Not oftener than WITNESS_EVERY s.
 */
const WITNESS_EVERY = 40;
/** Seconds after a crash is over before the same car can start another (Crashes._carHit). */
const AFTER_DONE = 10;
/** A car on a crash job that sees your car on file within this gap, m, for this long, s, knows it. */
const LOOK_NEAR = 25;
const LOOK_FOR = 2.5;
/**
 * Hitting a lot of them puts your car on file at more than one star. "If I've hit like 3 cars, like in the space of say 1 minute,
 * then bump my wanted level up to 2. Obviously, it won't actually enter instant, but I mean that then if they do see me, then it'll
 * be number 2 wanted level. And then kind of if I hit 5 more cars, just at any time frame, then just like bump it up to wanted
 * level 3 ... and then just keep it at that." RECORD_2 cars (traffic or parked) in RECORD_IN s: two stars on file; RECORD_3 more
 * after that, whenever: three. No higher. Counted at no stars, as the crashes are; a new game clears it.
 */
const RECORD_2 = 3, RECORD_IN = 60, RECORD_3 = 5;

export class Crashes {
  constructor(game) {
    this.game = game;
    this.scenes = [];
    this._seenHit = 0;
    this._touching = new Set();
    this.el = document.getElementById('ticket');
    this.fill = document.getElementById('ticketfill');
    this.secs = document.getElementById('ticketsecs');
    this._hooked = false;
    this.clearRecord();
  }

  /** A new game: nothing hit. */
  clearRecord() {
    this.hits = [];          // g.clock of each car hit, the last RECORD_IN s
    this.after2 = 0;         // cars hit since two stars
    this.recordTier = 1;
    this._counted = new WeakSet();
  }

  /** You hit `v` (a traffic car or a parked one's body), once each. */
  _count(v) {
    const g = this.game;
    if (this._counted.has(v)) return;
    this._counted.add(v);
    const now = g.clock;
    this.hits = this.hits.filter((t) => now - t < RECORD_IN);
    this.hits.push(now);
    if (this.recordTier === 2 && ++this.after2 >= RECORD_3) this.recordTier = 3;
    if (this.recordTier === 1 && this.hits.length >= RECORD_2) this.recordTier = 2;
    // Already on file: up with it.
    const k = g.known;
    const f = k && k.recordFor ? k.recordFor(lookOf(g.player)) : null;
    if (f && f.tier < this.recordTier) { f.tier = this.recordTier; f.reason = 'hits'; }
  }

  /** The units out at crashes: on the map and heard (Game.sideUnits). */
  units() {
    return this.scenes.map((s) => s.unit).filter((u) => u && u.vehicle && !u.vehicle.removed);
  }

  reset() {
    for (const s of this.scenes.slice()) this._end(s);
  }

  /**
   * You have got out and gone in another car (game/steal.js): each crash goes on as if you had driven off -- a car you hit reports a
   * hit and run, a parked one or a witness's call finds the driver gone -- with your old car's description. One on the car you took,
   * or one with them already beside you, is over.
   */
  leftBehind(taken) {
    for (const s of this.scenes.slice()) {
      if (s.v === taken || s.phase === 'toyou' || s.phase === 'ticket') { this._end(s); continue; }
      s.gone = true;
      if (s.kind === 'car' && s.phase === 'stopped') { s.phase = 'reporting'; s.delay = reportDelay(); s.bar = false; }
    }
  }

  _hookParked() {
    const pc = this.game.parkedCars;
    if (this._hooked || !pc || !pc._alarm) return;
    this._hooked = true;
    const orig = pc._alarm.bind(pc);
    pc._alarm = (car) => { orig(car); this._parkedAlarm(car); };
  }

  _allowed() {
    const g = this.game, p = g.player;
    return p && !g.outcome && !g.daily && !g.runner && !g.openWorld && !p.isPolice && !p.isAircraft && g.dispatcher && g.heat.value <= 0;
  }

  /** Hurt drivers' cars, stopped where they were: let go once seen to (or WRECK_KEEP on) and nobody is looking. */
  _wrecks() {
    const g = this.game;
    if (!this.wrecks || !this.wrecks.length) return;
    for (const c of this.wrecks.slice()) {
      const v = c.v;
      const done = v.removed || ((v.treated || g.clock - (v._injuredAt || 0) > WRECK_KEEP) && !g.seenByAnyone(v.position));
      if (!done) { if (!v.removed) c.crash = true; continue; }
      this.wrecks.splice(this.wrecks.indexOf(c), 1);
      if (v.removed) continue;
      v.injured = false;
      c.crash = false;
      v.hazards = false;
      if (g.traffic._route) g.traffic._route(c);
    }
  }

  update(dt) {
    this._hookParked();
    this._wrecks();
    const g = this.game, p = g.player;
    if (!this._allowed()) { if (this.scenes.length) this.reset(); return; }
    this._carHit(dt);
    let ticketing = false;
    for (const s of this.scenes.slice()) {
      if (!this.scenes.includes(s)) continue;   // a pursuit ended them all
      s.t += dt;
      if (s.t > GIVE_UP) { this._end(s); continue; }
      const u = s.unit;
      if (u && (!u.vehicle || u.vehicle.removed || u.vehicle.disabled)) { this._end(s); continue; }
      if (u && u.vehicle.blipFor > 0) u.vehicle.blipFor = Math.max(0, u.vehicle.blipFor - dt);
      if (s.kind === 'car') this._car(dt, s, p);
      else this._parked(dt, s, p);   // a parked car, or a witness's report: the same from here
      this._watch(s);
      if (this._knows(dt, s, p)) return;
      if (this.scenes.includes(s) && (s.phase === 'ticket' || (s.kind === 'car' && s.phase === 'stopped' && s.bar))) {
        ticketing = true;
        if (s.kind === 'car') this._bar(s.together / EXCHANGE_FOR, Math.max(0, EXCHANGE_FOR - s.together), 'EXCHANGING DETAILS');
      }
    }
    // Not hidden here: the HUD hides it a moment after the last _bar (Hud.update), whoever drew it. It was hidden only here, and
    // this stops running the moment you are wanted, so a bar up then stayed up: "they stay there too long".
  }

  // ---------------------------------------------------------------- a car

  /** You and a traffic car, just now: a knock, one bounced clear, or a scrape. */
  _carHit(dt) {
    const g = this.game, p = g.player, h = p.lastHit;
    // Or one just done with: "you exchange insurance information, but then instantly it will hit you again because it tries to move
    // off by the millisecond, and it just over and over again repeats." AFTER_DONE s with that car before it can be a crash again.
    const taken = (v) => this.scenes.some((s) => s.v === v) || g.clock - (v._crashDoneAt ?? -1e9) < AFTER_DONE;
    // A scrape: touching, softly, never one knock hard enough to count (Ashfield, alongside one: a second of contact, at most
    // 2 m/s change in a frame). Touching at SCRAPE_SPEED apart, or for SCRAPE_FOR, is a crash too.
    let scraped = null;
    const now = new Set();
    g.world.contactPairsWith(p.collider, (o) => {
      const v = o.__vehicle;
      if (scraped || !v || !v.isTraffic || v.isSuspect || v.removed || taken(v)) return;
      let touching = false;
      g.world.contactPair(p.collider, o, (m) => { if (m.numContacts() > 0) touching = true; });
      if (!touching) return;
      now.add(v);
      v._scrapeFor = (v._scrapeFor || 0) + dt;
      const rel = Math.hypot(p.linvel.x - v.linvel.x, p.linvel.z - v.linvel.z);
      if (rel >= SCRAPE_SPEED || v._scrapeFor >= SCRAPE_FOR) scraped = v;
    });
    for (const v of this._touching) if (!now.has(v)) v._scrapeFor = 0;
    this._touching = now;
    if (scraped) { scraped._scrapeFor = 0; this._startCar(scraped); return; }
    if (!h || h.at === this._seenHit) return;
    this._seenHit = h.at;
    if (h.dv < HIT_FROM || h.edge) return;
    // Already apart: a glancing knock at speed bounces them clear before this looks. A traffic car knocked at the same moment.
    let hit = null, best = Infinity;
    for (const c of g.traffic.cars) {
      const v = c.v;
      if (v.dormant || v.removed || v.isSuspect || taken(v) || !v.lastHit || Math.abs(v.lastHit.at - h.at) > 300) continue;
      const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
      if (gap < GLANCE_GAP && gap < best && !this._otherNearer(v, gap)) { best = gap; hit = v; }
    }
    if (hit) this._startCar(hit);
  }

  /**
   * Another car nearer to `v` than yours (`gap`, between the cars): its doing, not yours. "I think the fire engines might have hit a
   * civilian car and then the police thought it was me."
   */
  _otherNearer(v, gap) {
    for (const o of this.game.vehicles) {
      if (o === v || o === this.game.player || o.removed || o.isAircraft || o.dormant) continue;
      const og = dist2(v.position.x, v.position.z, o.position.x, o.position.z) - (v.spec.dims.l + o.spec.dims.l) * 0.5;
      if (og < gap - 0.3 && og < GLANCE_GAP) return true;
    }
    return false;
  }

  _startCar(hit) {
    const g = this.game;
    this._count(hit);
    if (this.scenes.length >= MAX_SCENES) return;
    const c = g.traffic.cars.find((x) => x.v === hit);
    if (!c) return;
    c.crash = true;                         // Traffic: onto the verge, hazards on, stopped
    hit.hazards = true;
    this.scenes.push({ kind: 'car', c, v: hit, t: 0, together: 0, phase: 'stopped', blip: 0, wait: 0, seen: this._asSeen() });
    // No toast: "if you hit a civilian vehicle, it doesn't need to say that ... It's only stuff that you really need to know".
  }

  _car(dt, s, p) {
    const g = this.game, v = s.v;
    if (v.removed) { this._end(s); return; }
    const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
    if (s.phase === 'stopped') {
      s.still = v.speed < 0.5 ? (s.still || 0) + dt : 0;
      const between = gap - (v.spec.dims.l + p.spec.dims.l) * 0.5;
      const ready = s.still >= PARKED_UP;
      if (ready && between < EXCHANGE_GAP && p.speed < 0.8) {
        s.together += dt;
        s.bar = true;
        if (s.together >= EXCHANGE_FOR) { this._end(s); return; }
      } else {
        // Out of it, it is kept, not lost; it only fills while you are there.
        s.bar = s.together > 0 && between < EXCHANGE_GAP * 3;
      }
      // Gone without: a hit and run. Not while the details are part done and you are still by it.
      if (gap > LEFT_AT || (s.t > LEFT_AFTER && s.together <= 0)) {
        s.phase = 'reporting';
        s.delay = reportDelay();
      }
      return;
    }
    if (s.phase === 'reporting') {
      // A driver who was hurt cannot report you: it waits on whoever does ring it in (Emergency._calls), and comes after that.
      if (v.injured && !v.emsReported) return;
      s.delay -= dt;
      if (s.delay <= 0) {
        // Control told, and a car to the one you hit; your car is on file only once it is there and has the details (below).
        g.say('crashHitRun', [
          (x) => `Control, all units, reports of a hit and run ${x.road}. Any unit to attend.`,
          (x) => `Control, any units, a hit and run ${x.road}. The other driver has made off.`,
        ], { road: g.roadName(v.position) }, false, { every: 15 });
        const u = this._send(v.position);
        if (!u) { this._end(s); return; }
        s.unit = u;
        s.phase = 'coming';
        this._attending(u);
      }
      return;
    }
    const u = s.unit, uv = u.vehicle;
    if (s.phase === 'coming') {
      if (!this._drive(u, v.position, dt, PULL_UP + 2)) return;
      s.phase = 'chat';
      // The details taken, and only now: the car symbol. "They recognize my car instantly ... maybe it needs to be a tiny bit more
      // delayed."
      this._file('hitrun', s.seen);
      if (v.injured && !v.treated) {
        // Hurt: no details to take. It stays with them, lights on so the traffic gives them room, until the ambulance has been. "They
        // shouldn't really say that ... they should kind of just like wait behind their car, basically, and have their sirens on."
        g.say('crashInjured', [
          (x) => `${x.cs}, at the scene. Driver's hurt. Staying with them until the ambulance gets here.`,
          (x) => `${x.cs}, on scene. Driver's injured, other vehicle's gone. Holding here with lights on.`,
        ], { cs: u.callsign }, false, { every: 15 });
      } else {
        uv.onCall = false;
        g.say('crashScene', [
          (x) => `${x.cs}, at the scene. Other driver's gone. Taking details.`,
          (x) => `${x.cs}, on scene. Speaking to the driver now.`,
        ], { cs: u.callsign }, false, { every: 15 });
      }
    }
    this._hold(uv);
    this._blip(s, uv, dt);
    s.wait += dt;
    if (v.injured && s.wait < INJURED_WAIT && !v.treated) return;
    if (v.injured && s.wait >= CHAT_FOR) {
      g.say('crashInjuredDone', [
        (x) => `${x.cs}, ambulance has been. Clearing the scene, back on patrol.`,
        (x) => `${x.cs}, casualty's been seen to. Resuming patrol.`,
      ], { cs: u.callsign }, false, { every: 15 });
      this._end(s);
      return;
    }
    if (s.wait >= CHAT_FOR) {
      g.say('crashDone', [
        (x) => `${x.cs}, details taken. Back on patrol.`,
        (x) => `${x.cs}, all done here. Resuming patrol.`,
      ], { cs: u.callsign }, false, { every: 15 });
      this._end(s);
    }
  }

  // ------------------------------------------------------------ a parked one

  _parkedAlarm(car) {
    const g = this.game, p = g.player;
    if (!this._allowed() || !car.body || this.scenes.some((s) => s.car === car)) return;
    // Whose doing: a parked car is shoved, not hit hard, so there may be no knock to go by. Yours if your car is up against it
    // (within PARKED_TOUCH of its middle) and nothing else is nearer.
    const t = car.body.translation();
    const mine = Math.hypot(t.x - p.position.x, t.z - p.position.z);
    if (mine > PARKED_TOUCH) return;
    for (const o of g.vehicles) {
      if (o !== p && !o.removed && !o.isAircraft && Math.hypot(t.x - o.position.x, t.z - o.position.z) < mine) return;
    }
    this._count(car);
    if (this.scenes.length >= MAX_SCENES) return;
    const at = { x: t.x, y: t.y, z: t.z };
    // Reported, and a car sent, a few seconds on (REPORT_MIN..REPORT_MAX).
    this.scenes.push({ kind: 'parked', car, at, t: 0, unit: null, phase: 'reporting', delay: reportDelay(), got: 0, blip: 0, wait: 0,
      seen: this._asSeen() });
  }

  /**
   * You hit the ambulance or a fire engine (game/emergency.js), parked or out on a call: "if I hit the fire engine, the police should
   * go and have a look because they don't seem to care at the moment." As a parked car: reported, a car sent, a ticket if you are
   * there, on file as a hit and run if you are not.
   */
  serviceHit(v) {
    if (!this._allowed() || this.scenes.some((s) => s.car === v)) return;
    this._count(v);
    if (this.scenes.length >= MAX_SCENES) return;
    const at = { x: v.position.x, y: v.position.y, z: v.position.z };
    this.scenes.push({ kind: 'service', what: v.isService, car: v, at, t: 0, unit: null, phase: 'reporting', delay: reportDelay(), got: 0,
      blip: 0, wait: 0, seen: this._asSeen() });
  }

  /**
   * You rammed a police car parked outside the station (game/stationcars.js). The station saw it: your car goes on file at once, as
   * it is ("they should know your car ... they get a ... description of you"), and a unit is sent as for a parked car you hit, with
   * lines of its own ("just like a car crash. But obviously with different voice lines").
   */
  policeHit(v, station) {
    const g = this.game;
    if (!this._allowed() || this.scenes.some((s) => s.car === v)) return;
    this._count(v);
    const seen = this._asSeen();
    this._file('policecar', seen);
    g.hud.toast('You rammed a police car · they have your description', 'warn');
    if (this.scenes.length >= MAX_SCENES) return;
    const at = { x: v.position.x, y: v.position.y, z: v.position.z };
    // Reported straight away, not after a caller's delay: it is their own car, outside their own door.
    this.scenes.push({ kind: 'service', what: 'police', car: v, at, t: 0, unit: null, phase: 'reporting', delay: 1.5 + Math.random() * 2,
      got: 0, blip: 0, wait: 0, seen, filed: true, road: station && station.site ? station.site.roadName : null });
  }

  /**
   * Somebody saw `what` ('redlight' or 'dangerous') at `at` and is phoning it in. Whether anybody did is the caller's (Game's
   * witnesses). Your car as it is now goes with the report.
   */
  witnessed(what, at) {
    const g = this.game;
    if (!this._allowed() || this.scenes.length >= MAX_SCENES) return false;
    if (g.clock - (this._witnessAt ?? -1e9) < WITNESS_EVERY) return false;
    this._witnessAt = g.clock;
    this.scenes.push({ kind: 'witness', what, at: { x: at.x, y: at.y, z: at.z }, t: 0, unit: null, phase: 'reporting', delay: reportDelay(),
      got: 0, blip: 0, wait: 0, seen: this._asSeen() });
    g.hud.toast(what === 'redlight' ? 'A witness saw you run the red · reporting your car' : 'A witness is calling the police', 'warn');
    return true;
  }

  _report(s) {
    const g = this.game, at = s.at;
    // "When I run a red light, it should just be that the details of my vehicle get passed on to the police. They don't need to go
    // to speak to the driver." No car sent: your car goes on file, and that is all.
    // Nor for dangerous driving: "the police car doesn't need to go over and have a chat to the person, because they can just say the
    // description on the phone. It's only if there's a crash". (`window.__oldDangerSend`.)
    if (s.kind === 'witness' && s.what === 'dangerous' && !window.__oldDangerSend) {
      g.say('witness-dangerous', [
        (x) => `Control, all units, a caller reports a vehicle driving dangerously ${x.road}. Vehicle details on file.`,
        (x) => `Control, member of the public reports dangerous driving ${x.road}. Details passed to all units.`,
      ], { road: g.roadName(at) }, false, { every: 15 });
      this._file('dangerous', s.seen);
      this._end(s);
      return;
    }
    if (s.kind === 'witness' && s.what === 'redlight') {
      g.say('witness-redlight', [
        (x) => `Control, all units, a caller reports a vehicle going through a red light ${x.road}. Vehicle details on file.`,
        (x) => `Control, member of the public reports a car running a red light ${x.road}. Details passed to all units.`,
      ], { road: g.roadName(at) }, false, { every: 15 });
      this._file('redlight', s.seen);
      this._end(s);
      return;
    }
    const u = this._send(at);
    if (!u) { this._end(s); return; }
    s.unit = u;
    s.phase = 'coming';
    if (s.kind === 'witness') {
      g.say(`witness-${s.what}`, [
        (x) => `Control, any units, a caller reports a vehicle driving dangerously ${x.road}. Any unit to attend.`,
        (x) => `Control, member of the public reports dangerous driving ${x.road}. Unit to attend.`,
      ], { road: g.roadName(at) }, false, { every: 15 });
      this._attending(u);
      return;
    }
    if (s.kind === 'service') {
      g.say(`crashService-${s.what}`, s.what === 'police' ? [
        (x) => `Control, all units, a vehicle has just rammed a parked patrol car outside the station. Description on file. Unit to attend.`,
        (x) => `Control, someone's driven into one of our cars outside the station. We've got the vehicle's description. Any unit to attend.`,
      ] : s.what === 'ambulance' ? [
        (x) => `Control, any units, a vehicle has collided with an ambulance ${x.road}. Any unit to attend.`,
        (x) => `Control, report of a car hitting an ambulance ${x.road}. Unit to attend.`,
      ] : [
        (x) => `Control, any units, a vehicle has collided with a fire engine ${x.road}. Any unit to attend.`,
        (x) => `Control, report of a car hitting a fire engine ${x.road}. Unit to attend.`,
      ], { road: g.roadName(at) }, false, { every: 15 });
      this._attending(u);
      return;
    }
    g.say('crashParked', [
      (x) => `Control, any units, a car alarm going off ${x.road}. Damage to a parked vehicle.`,
      (x) => `Control, report of a parked car hit ${x.road}. Any unit to attend.`,
    ], { road: g.roadName(at) }, false, { every: 15 });
    this._attending(u);
  }

  _parked(dt, s, p) {
    if (s.phase === 'reporting') {
      s.delay -= dt;
      if (s.delay <= 0) this._report(s);
      return;
    }
    const g = this.game, u = s.unit, v = u.vehicle;
    if (s.phase === 'coming') {
      // Lights and siren to the scene, wherever you have got to.
      if (!this._drive(u, s.at, dt, PULL_UP + 2)) return;
      v.onCall = false;
      const near = Math.min(dist2(p.position.x, p.position.z, s.at.x, s.at.z), dist2(p.position.x, p.position.z, v.position.x, v.position.z));
      if (near < TICKET_NEAR && !s.gone) {
        s.phase = 'toyou';
        g.say('crashFound', [
          (x) => `${x.cs}, on scene. Driver's still here. Speaking to them.`,
          (x) => `${x.cs}, at the scene, driver present. Issuing a ticket.`,
        ], { cs: u.callsign }, false, { every: 15 });
      } else {
        // Gone, and only now: on file.
        this._file(s.kind === 'witness' ? s.what : s.what === 'police' ? 'policecar' : s.kind === 'service' ? 'hitrun' : 'parked', s.seen);
        s.phase = 'wait';
        g.say('crashGone', [
          (x) => `${x.cs}, on scene. Driver's left. I've got a description of the vehicle.`,
          (x) => `${x.cs}, at the scene. No sign of the driver. Vehicle details circulated.`,
        ], { cs: u.callsign }, false, { every: 15 });
      }
      return;
    }
    if (s.phase === 'wait') {
      this._hold(v);
      this._blip(s, v, dt);
      s.wait += dt;
      if (s.wait >= CHAT_FOR) this._end(s);
      return;
    }
    if (s.phase === 'toyou') {
      // Up beside you, slowly; never into you (it stops short). Gone off before it reaches you: on file, as if gone.
      if (dist2(p.position.x, p.position.z, v.position.x, v.position.z) > TICKET_NEAR * 2) {
        this._file(s.kind === 'witness' ? s.what : s.what === 'police' ? 'policecar' : s.kind === 'service' ? 'hitrun' : 'parked', s.seen);
        this._end(s);
        return;
      }
      if (this._drive(u, p.position, dt, PULL_UP, 10) && p.speed < 1.5) {
        s.phase = 'ticket';
        s.anchor = { x: p.position.x, z: p.position.z };
        s.got = 0;
      }
      return;
    }
    // The ticket: the car stays put, lights going, and you have to be still for it to run.
    this._hold(v);
    this._blip(s, v, dt);
    const moved = dist2(p.position.x, p.position.z, s.anchor.x, s.anchor.z);
    if (moved > TICKET_DRIVE && p.speed > TICKET_FAST) { this._pursue(u); return; }
    if (p.speed < 1.5) s.got += dt;
    this._bar(s.got / TICKET_FOR, Math.max(0, TICKET_FOR - s.got), 'BEING TICKETED');
    if (s.got >= TICKET_FOR) {
      g.hud.flash('TICKETED', 'No further action', 3);
      g.say('crashTicketed', [
        (x) => `${x.cs}, ticket issued. Back on patrol.`,
        (x) => `${x.cs}, driver's been ticketed. Resuming patrol.`,
      ], { cs: u.callsign }, false, { every: 15 });
      this._end(s);
    }
  }

  // --------------------------------------------------------------- shared

  /**
   * A car on a crash job knows your car when it sees it, as one on patrol does (game/known.js): "I went like right next to one ...
   * they know my car at the top, but they're not like engaged in pursuit." Off the force's board, nothing was asking it. Your car on
   * file and recognisable, within LOOK_NEAR of it and in its sight for LOOK_FOR s in all: known, and the jobs are left for the chase.
   * Not the one writing your ticket: that is its own business.
   */
  _knows(dt, s, p) {
    const g = this.game, k = g.known, u = s.unit;
    if (!u || !this.scenes.includes(s) || s.phase === 'toyou' || s.phase === 'ticket' || !k || !k.file || !(k.recognisable || (k.halfKnown && !window.__oldSceneBlind))) return false;
    const v = u.vehicle;
    const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
    if (gap < LOOK_NEAR && g.dispatcher._visibleTo(u, p)) s.look = (s.look || 0) + dt;
    // Resprayed, twice the look, as anywhere else (known.js PARTIAL_LOOK).
    if ((s.look || 0) < LOOK_FOR * (k.recognisable ? 1 : 2)) return false;
    this.reset();
    k._recognised(u);
    return true;
  }

  /**
   * On its way and getting no nearer -- the wrong side of the ring road, stuck behind something -- for STUCK_FOR s: swapped for a
   * fresh car sent from nearby, as game/blocking.js does.
   */
  _watch(s) {
    if (s.phase !== 'coming' || !s.unit || !this.scenes.includes(s)) return;
    const to = s.kind === 'car' ? s.v.position : s.at, v = s.unit.vehicle;
    const d = dist2(v.position.x, v.position.z, to.x, to.z);
    if (s.best === undefined || d < s.best - STUCK_GAIN) { s.best = d; s.gainT = s.t; return; }
    if (s.t - s.gainT < STUCK_FOR) return;
    const old = s.unit;
    const fresh = this.game.spawnPoliceNear(to, 1);
    if (!fresh) { s.gainT = s.t; return; }
    s.unit = null;
    this._release(old);
    const i = this.game.dispatcher.units.indexOf(fresh);
    if (i >= 0) this.game.dispatcher.units.splice(i, 1);
    fresh.setRole(ROLE.RESPOND);
    fresh.driver.setPath([]);
    fresh.vehicle.onCall = true;
    s.unit = fresh;
    s.best = undefined;
  }

  /** Your car on file (the car symbol, game/known.js), for `reason`: what a unit says when it knows you again. */
  _file(reason, seen = this._asSeen()) {
    const g = this.game, k = g.known;
    if (!k) return;
    // The level on file only for the same car (KnownCar.recordFor): a report on a car they never chased you in is one star.
    const was = k.recordFor ? k.recordFor(seen) : null;
    k.file = { kind: seen.kind, colour: seen.colour, tier: Math.max(this.recordTier, was ? was.tier : 1),
      reason: was && was.tier > 1 && was.reason !== 'hits' ? was.reason : this.recordTier > 1 ? 'hits' : reason };
  }

  /**
   * Your car as it was when you hit them: what the other driver tells the police, however long they take to come. "I hit a
   * civilian car ... I then spray painted my car red ... the police car arrived and they got the details, but they could still
   * see what colour car I had. But if I changed it back to the original colour ... They didn't recognise it." The paint was
   * read when the police got there.
   */
  _asSeen() {
    return lookOf(this.game.player);
  }

  /** Driven off from a ticket: one star, from the unit at hand, which goes back on the board to chase. */
  _pursue(u) {
    const g = this.game, h = g.heat;
    g.say('crashPursue', [
      (x) => `${x.cs}, they're driving off. In pursuit.`,
      (x) => `${x.cs}, driver's making off before the ticket. Going after them.`,
    ], { cs: u.callsign }, true);
    this.reset();
    if (h.value <= 0) h.bump(1, 'failing to stop');
    if (h.value < 1) h.value = 1;
    h.peak = Math.max(h.peak, h.value);
  }

  _attending(u) {
    this.game.say('crashAttend', [
      (x) => `${x.cs}, I'll attend.`,
      (x) => `${x.cs}, show me attending.`,
      (x) => `${x.cs}, on my way to that one.`,
    ], { cs: u.callsign }, false, { every: 10 });
  }

  _blip(s, v, dt) {
    s.blip -= dt;
    if (s.blip <= 0) { s.blip = BLIP_EVERY; v.blipFor = BLIP_FOR; }
  }

  /** A patrol car for it: the nearest to `to` on the board, not already at a crash, or a new one; off the board, lights and siren on. */
  _send(to) {
    const g = this.game, d = g.dispatcher;
    const busy = new Set(this.units());
    let best = null, bd = Infinity;
    for (const u of d.units) {
      if (u.human || busy.has(u) || !u.vehicle || u.vehicle.disabled || u.vehicle.removed || u.vehicle.unmarked) continue;
      const dd = dist2(u.vehicle.position.x, u.vehicle.position.z, to.x, to.z);
      if (dd < bd) { bd = dd; best = u; }
    }
    let u = best && bd < PICK_NEAR ? best : g.spawnPoliceNear(to, 1);
    if (!u) u = best;
    if (!u) return null;
    const i = d.units.indexOf(u);
    if (i >= 0) d.units.splice(i, 1);
    u.setRole(ROLE.RESPOND);
    u.driver.setPath([]);
    u.vehicle.onCall = true;
    return u;
  }

  /** Driven to `to` on the roads, at up to `cap` m/s, and pulled up `stop` m short of it. True once pulled up. */
  _drive(u, to, dt, stop, cap = PACE) {
    const g = this.game, v = u.vehicle, d = u.driver;
    const gap = dist2(v.position.x, v.position.z, to.x, to.z) - v.spec.dims.l * 0.5 - 2.3;
    if (gap < stop) { this._hold(v); return true; }
    d.avoid(g.vehicles, dt, null);
    if (d.needsRepath) { d.needsRepath = false; d.setPath([]); }
    if (gap < 40) {
      v.setControls(d.driveTo({ x: to.x, z: to.z }, Math.max(3, Math.min(12, gap * 0.35)), dt));
      return false;
    }
    u._crashRepath = (u._crashRepath || 0) - dt;
    if (!d.hasPath || u._crashRepath <= 0) {
      u._crashRepath = 3;
      // At the scene's height and from the car's own: on Ashfield a crash beside the raised ring road, asked flat, could find the
      // ring's junction over it, and the car went round the edge of the map with its lights on ("they didn't actually come to the
      // civilian cars ... just driving around the edge of the map").
      // To the scene itself, along its road (RoadGraph.pathToPoint): to the nearest junction only, a crash halfway down a long street
      // was never reached.
      g.graph.queryY = to.y !== undefined ? to.y : v.position.y - 0.9;
      const pts = g.graph.pathToPoint(v.position.x, v.position.z, v.forward.x, v.forward.z, to, 3.0, Infinity, v.speed, 9);
      g.graph.queryY = null;
      if (pts && pts.length > 1) d.setPath(pts);
    }
    v.setControls(d.hasPath ? d.followPath(dt, cap) : d.driveTo({ x: to.x, z: to.z }, 12, dt));
    return false;
  }

  _hold(v) {
    const moving = v.forwardSpeed > 0.5;
    v.setControls({ throttle: 0, brake: moving ? 1 : 0, steer: 0, handbrake: moving ? 0 : 1 });
    if (v.gear < 0) v.gear = 1;
    v.reverseHold = 0;
  }

  _bar(f, left, label) {
    if (!this.el) return;
    if (!this.label) this.label = document.getElementById('ticketlabel');
    if (this.label && this.label.textContent !== label) this.label.textContent = label;
    this.el.classList.add('on');
    this.barAt = performance.now();
    this.fill.style.width = `${Math.round(Math.min(1, f) * 100)}%`;
    this.secs.textContent = left.toFixed(1);
  }

  /** A scene over: its traffic car back into traffic, its unit back on the board. */
  _end(s) {
    if (s.v) s.v._crashDoneAt = this.game.clock;
    const i = this.scenes.indexOf(s);
    if (i >= 0) this.scenes.splice(i, 1);
    // A hurt driver does not drive off: "the supposedly injured civilian car just started driving off". Left on the verge with its
    // hazards on, and let go out of sight (_wrecks).
    if (s.c && s.v && s.v.injured) {
      (this.wrecks || (this.wrecks = [])).push(s.c);
      this._release(s.unit);
      return;
    }
    if (s.c) {
      s.c.crash = false;
      s.c.v.hazards = false;
      if (this.game.traffic._route && !s.c.v.removed) this.game.traffic._route(s.c);
    }
    this._release(s.unit);
  }

  /** A unit back on the board, on its beat, lights off. */
  _release(u) {
    if (!u || !u.vehicle || u.vehicle.removed) return;
    u.vehicle.blipFor = 0;
    u.vehicle.onCall = false;
    u.setRole(ROLE.PATROL);
    u.driver.setPath([]);
    if (!this.game.dispatcher.units.includes(u)) this.game.dispatcher.adopt(u);
  }
}
