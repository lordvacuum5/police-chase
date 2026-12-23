// Wanted level.
//
// Heat is a continuous value from 0 to 5. Its integer part is the tier, which
// is what the dispatcher reads to decide how many units to field and which
// tactics they may attempt. It climbs while the police have eyes on you and
// falls only once they have genuinely lost you -- breaking line of sight
// starts a clock, and being seen again resets it.

import { FOOT_SPEED } from './cornered.js';
import { clamp, clamp01, lerp } from '../util/math.js';
import { SEARCH_SECONDS } from '../ai/dispatcher.js';
import { raycast, groups, GROUP } from '../physics/world.js';

const MAX = 5;
/** How long you have to be pinned before the arrest lands. */
const BUST_SECONDS = 5;
/** As it was (window.__oldCrawl): from two stars, this slow, m/s (10 km/h), with a police car within 3 m was being arrested too. */
const CRAWL_BUST = 10 / 3.6;
/** On the quarry's ledges: seconds before the warning, the countdown after it, and off them all to start again. See Heat._checkLedges. */
const LEDGE_GRACE = 10;
const LEDGE_COUNT = 10;
const LEDGE_RESET = 60;
/** Slack round the ledges' radii, m, for the way they wander; height over the floor, m; metres either side of the cutting's line that are track, not ledge. */
const LEDGE_EDGE = 1.5;
const LEDGE_ABOVE = 2;
const LEDGE_CUT = 18;
/**
 * Boxed in where a police car cannot reach (Heat._checkBoxedIn): how long, s, before the warning, and how
 * long it counts; staying within this of one spot, m; a police car at most this far off, m (they give up
 * trying to reach a wedged car at 40-200 m, tests/wedge.js, so not very close); something solid this near,
 * m, on two sides at least this far round from each other, radians. How often it looks, s.
 */
const BOX_GRACE = 20;
const BOX_COUNT = 10;
const BOX_STAY = 10;
/** Back within this of the spot, m, and the count carries on; out of it, it runs back down at this many seconds a second. */
const BOX_NEAR = 45, BOX_DRAIN = 0.2;
const BOX_POLICE = 300;
const BOX_SOLID = 4;
const BOX_ACROSS = 2.3;
const BOX_LOOK = 0.25;
const BOX_RAYS = 12;
const BOX_MASK = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP);
/** _checkStranded: seconds of it before the countdown, and the countdown; how far above the ground a building
 * top under the car counts, m, and how far up off the ground, no wheel down, against a building counts as wedged. */
const STRAND_GRACE = 2;
const STRAND_COUNT = 10;
const STRAND_UP = 0.8;
const STRAND_WEDGE = 1.4;
const STRAND_MASK = groups(0xFFFF, GROUP.BUILDING);
const _boxO = { x: 0, y: 0, z: 0 };
const _boxD = { x: 0, y: 0, z: 0 };

/**
 * Seconds of being watched to climb one tier, indexed by the tier you are on.
 *
 * It used to be one rate for the whole range -- about seventy seconds a tier,
 * whichever tier it was -- so the top of the range arrived at the same pace as
 * the bottom of it, and five stars turned up while you were still working out
 * what three meant. The climb now gets slower the higher it goes: the first
 * step is quick, and the last one takes over twice as long as it did. Ten
 * minutes of unbroken contact, end to end, and half that if you drive the
 * whole way like the reason they are chasing you.
 *
 * Index 0 is never used: a chase starts at one star, from an offence, not by
 * creeping up from nothing.
 *
 * Three to four a quarter quicker, and four to five not much longer than that: "with [wanted level] 3, I think it takes a bit
 * too long to get to [wanted level] 4 ... split [it] into 4 sections. I want you to remove one of that sections ... with
 * [wanted level] 4, I want it to be not much longer than how long it takes to get from [wanted level] 3 to 4." 135 and 170 s.
 */
const TIER_SECONDS = [80, 80, 105, 100, 115];

/**
 * Control's call when a chase starts, by why. It was one sentence with the reason dropped in -- "Control, all units, vehicle
 * driving dangerously. Respond.", "a vehicle a hit and run", "report of a vehicle a request from the control room" -- and "some
 * of the things they say aren't ... really bad English ... they don't sound like a real person would say that." Each its own now.
 */
const CHASE_CALLS = {
  'failing to stop': [
    'Control, all units, vehicle failing to stop. Respond.',
    'Control, any units, a vehicle has failed to stop for police.',
  ],
  'driving dangerously': [
    'Control, all units, a vehicle being driven dangerously. Respond.',
    'Control, any units, reports of a vehicle driving dangerously.',
  ],
  'speeding': [
    'Control, all units, a vehicle speeding through the area. Respond.',
    'Control, any units, report of a vehicle at excessive speed.',
  ],
  'running a red light': [
    'Control, all units, a vehicle has run a red light and failed to stop. Respond.',
    'Control, any units, report of a vehicle going through a red light.',
  ],
  // The whole car on the pavement, or knocking street furniture over, in front of them (Game._checkWild).
  'driving on the pavement': [
    'Control, all units, a vehicle driving on the pavement. Respond.',
    'Control, any units, a car is being driven along the pavement. Respond.',
  ],
  // A getaway job: somebody wanted, collected (game/jobs.js).
  'a getaway': [
    'Control, all units, a wanted person has just been collected by a waiting car. Respond.',
    'Control, any units, getaway in progress. Wanted person picked up, vehicle making off.',
  ],
  // Taking a car in front of the police (game/steal.js).
  'stealing a car': [
    'Control, all units, a vehicle has just been stolen in front of a patrol unit. Respond.',
    'Control, any units, car theft in progress, suspect now driving the stolen vehicle.',
  ],
  'ramming a patrol car': [
    'Control, all units, a vehicle has rammed a patrol car. Respond.',
    'Control, all units be advised, a patrol car has been rammed. Respond.',
  ],
  'obstructing a police officer': [
    'Control, all units, a vehicle has obstructed an officer and made off. Respond.',
    'Control, any units, vehicle making off after obstructing an officer.',
  ],
  'obstructing traffic': [
    'Control, all units, a vehicle blocking traffic has made off. Respond.',
    'Control, any units, vehicle was holding up traffic and is now making off.',
  ],
  'a hit and run': [
    'Control, all units, a vehicle involved in a hit and run. Respond.',
    'Control, any units, hit and run, the vehicle has made off.',
  ],
  'damaging a parked car': [
    'Control, all units, a vehicle has hit a parked car and driven off. Respond.',
    'Control, any units, report of a vehicle damaging a parked car and making off.',
  ],
  'matching an earlier suspect': [
    'Control, all units, vehicle matching an earlier suspect is making off. Respond.',
    'Control, any units, that is the suspect vehicle from earlier. Respond.',
  ],
  'a request from the control room': [
    'Control, all units, we have a vehicle of interest. Respond.',
    'Control, all units, pursuit requested on a vehicle. Respond.',
  ],
  'the daily challenge': [
    'Control, all units, vehicle making off at speed. Respond.',
    'Control, all units, we have a vehicle failing to stop. Respond.',
  ],
};

export class Heat {
  constructor(game) {
    this.game = game;
    this.value = 0;
    this.evadeTimer = 0;
    this.bustTimer = 0;
    // Time on the quarry's ledges, and off them since (see _checkLedges).
    this.ledgeTime = 0;
    this.offLedges = 0;
    this.chaseStarted = 0;
    /** Police cars already counted as wrecked (update). */
    this._done = new WeakSet();
    this.peak = 0;
    this.escapes = 0;
    this.pitsSurvived = 0;
    this.lastEvent = '';
  }

  get tier() { return clamp(Math.floor(this.value), 0, MAX); }
  /** The stars shown: six in a lockdown (game/lockdown.js), which is five stars to everything else. */
  get stars() { return this.lockdown ? 6 : this.tier; }
  /**
   * Seconds of no contact before the heat starts falling. Matches the police
   * search window, so the countdown on the HUD is telling you exactly how long
   * you have to stay hidden.
   */
  get evadeRequired() { const d = this.game.dispatcher; return d && d.searchSeconds ? d.searchSeconds : SEARCH_SECONDS; }

  bump(amount, reason) {
    if (this.value <= 0 && amount > 0) {
      this.value = 1.0;
      this.chaseStarted = performance.now();
      // Whoever called it in knows where you were when they did (see
      // Dispatcher.beginChase). Otherwise the chase inherits the last thing
      // the force knew, which may be nothing for several minutes.
      // The car being chased, which is not always the player's: see
      // Game.quarry.
      const hunted = this.game.quarry || this.game.player;
      if (this.game.dispatcher) this.game.dispatcher.beginChase(hunted && hunted.position);
      this.game.say('chase-start', CHASE_CALLS[reason] || CHASE_CALLS['failing to stop'], {}, true);
    } else {
      this.value = clamp(this.value + amount, 0, MAX);
    }
    this.peak = Math.max(this.peak, this.value);
    this.lastEvent = reason;
  }

  /**
   * A police car wrecked beside you at one star is two, there and then: "if I'm on to level 1 and I wreck a police car, instant
   * bump up ... to level 2". Each car once, whether it was disabled or blown up (game/burnout.js).
   */
  wrecked(v) {
    if (this._done.has(v)) return;
    this._done.add(v);
    const p = this.game.player;
    if (this.value > 0 && this.tier < 2 && p && v !== p && v.position.distanceTo(p.position) < 25) {
      this.bump(2 - this.value, 'wrecking a police car');
    }
  }

  update(dt, player, dispatcher) {
    const k = dispatcher.knowledge;

    for (const v of this.game.vehicles) if (v.isPolice && v.disabled) this.wrecked(v);

    if (this.value > 0) {
      if (k.seen) {
        this.evadeTimer = 0;
        // Being watched is itself incriminating: the longer they hold contact,
        // the more resources get committed. A tier is a real escalation -- new
        // car types, new tactics unlocked -- so it is deliberately slow, and
        // slower the further up you are (TIER_SECONDS).
        //
        // Driving like the reason they are chasing you is worth more of it,
        // but as a multiplier rather than a flat addition, so it speeds up the
        // top of the range in the same proportion as the bottom: half again
        // for over 137 km/h, a quarter again for a drift, and both together
        // halve the climb.
        let rate = 1 / TIER_SECONDS[Math.min(this.tier, TIER_SECONDS.length - 1)];
        if (Math.abs(player.forwardSpeed) > 38) rate *= 1.6;
        if (player.isDrifting) rate *= 1.25;
        // Ten minutes of unbroken contact to the top of the range.
        this.value = clamp(this.value + rate * dt, 0, MAX);
        this.peak = Math.max(this.peak, this.value);
      } else {
        this.evadeTimer += dt;
        // Level six: "there should be no way to escape." They go on looking for good.
        // Nor with a police boat still on its way out to you (game/boats.js).
        if (this.lockdown || (this.game.boats && this.game.boats.coming)) this.evadeTimer = 0;
        else if (this.evadeTimer > this.evadeRequired) {
          // Decay is slower at high tiers -- shaking five stars takes commitment.
          const decay = lerp(0.55, 0.22, this.tier / MAX);
          this.value = clamp(this.value - decay * dt, 0, MAX);
          if (this.value <= 0) {
            this.escapes++;
            this.game.onEscaped();
          }
        }
      }
    }

    this._checkBust(dt, player, dispatcher);
    this._checkLedges(dt, player);
    this._checkBoxedIn(dt, player, dispatcher);
    this._checkStranded(dt, player);
  }

  /**
   * Wedged where they cannot come near enough to arrest you. "You can wedge yourself in between two houses
   * in certain spots ... and obviously then the police actually can't bust you ... you can kind of fit in
   * between ... the petrol pumps and stuff, and the police can't actually get to you ... it's only when
   * they're in between two houses." A helicopter calling an airstrike was the player's first thought, and
   * not one they liked: so the officers get out and walk. In one small spot, with something solid close on
   * two opposite sides and a police car near, BOX_GRACE seconds and then a BOX_COUNT countdown to an arrest.
   * Drive out and it starts again. Out in the open none of this applies: the ordinary arrest does.
   */
  /**
   * In a pursuit, or searching and you are still where they lost you: "the police were searching for me, and then it said officers on
   * foot. That it should only be if they're in a pursuit. Or ... if I was basically where I was when I lost them. I'm basically in the
   * same place, but I kind of moved quite a lot." (`window.__oldFootAnywhere`.)
   */
  inReachOfSearch(player, dispatcher) {
    if (window.__oldFootAnywhere || !dispatcher || !dispatcher.knowledge) return true;
    const k = dispatcher.knowledge;
    if (k.seen) return true;
    const at = k.position;
    return !!at && Math.hypot(player.position.x - at.x, player.position.z - at.z) < 60;
  }

  _checkBoxedIn(dt, player, dispatcher) {
    const g = this.game;
    if (this.value <= 0 || player !== g.player || g.outcome || player.isAircraft || !this.inReachOfSearch(player, dispatcher)) {
      this.boxTime = 0; this._boxAt = null;
      return;
    }
    // Never at speed: "I was doing 40 miles an hour through these trees. And they managed to bust me somehow."
    const lv = player.linvel;
    if (!window.__oldCornered && Math.hypot(lv.x, lv.z) >= FOOT_SPEED) {
      this.boxTime = 0; this._boxAt = null;
      return;
    }
    const p = player.position;
    // Out of the spot, and it runs back down slowly, not away: "I moved out that wall, and I moved back into it, and it reset the
    // timer ... once you go back in, the timer will resume instead of just resetting." Somewhere else altogether is a new spot.
    const gone = this._boxAt ? Math.hypot(p.x - this._boxAt.x, p.z - this._boxAt.z) : Infinity;
    if (gone > BOX_STAY && !(this.boxTime > 0 && gone < BOX_NEAR)) {
      this._boxAt = { x: p.x, z: p.z };
      this.boxTime = 0;
      this._boxLook = 0;
    }
    this._boxLook = (this._boxLook || 0) - dt;
    if (this._boxLook <= 0) {
      this._boxLook = BOX_LOOK;
      this._boxed = this._boxedIn(player, dispatcher);
    }
    this.boxTime = this._boxed ? (this.boxTime || 0) + dt : Math.max(0, (this.boxTime || 0) - dt * BOX_DRAIN);
    const t = this.boxTime;
    if (t < BOX_GRACE || !this._boxed) { this._boxSaid = null; return; }
    const left = Math.ceil(BOX_GRACE + BOX_COUNT - t);
    if (left <= 0) { this.boxArrest = true; g.onBusted(); return; }
    if (g.hud && left !== this._boxSaid) {
      this._boxSaid = left;
      g.hud.centreLine(`Officers on foot. Drive out or you're arrested: ${left}`);
    }
  }

  /**
   * Somewhere no car can be: up on a building, or wedged up between two. "You can basically wedge yourself in
   * there, and you can just keep on pressing R to go up because you're ... touching the building ... make
   * sure it ... kills them or puts a warning up on screen ... with a 10-second countdown. But ... it doesn't
   * actually affect ... someone doing something actually legit." The getaway car only, whoever drives it.
   * STRAND_GRACE seconds of it -- a jump that clips a roof is shorter -- and then STRAND_COUNT down: still
   * there at the end, an arrest if anyone is after you, and back on the nearest road if nobody is. No road
   * or bridge in the game stands on a building collider, so being on one is never driving.
   */
  _checkStranded(dt, player) {
    const g = this.game;
    // (Nor in the boat station, on its winch: it was put out on the nearest road half mended.)
    if (player !== g.player || g.outcome || player.isAircraft || player.isPolice || player.onSlip || !player.collider) {
      this.strandTime = 0;
      return;
    }
    this._strandLook = (this._strandLook || 0) - dt;
    if (this._strandLook <= 0) {
      this._strandLook = BOX_LOOK;
      this._stranded = this._strandedNow(player);
    }
    // Wanted up on a quarry bench, the air support and the foot team deal with it (game/cornered.js), not a countdown: "I don't really
    // just want it that a thing pops up saying, oh, you can't be on here ... Put that on the quarry bit as well." `window.__oldBench`.
    if (this._stranded && this.value > 0 && !window.__oldBench && g.cornered
      && g.cornered._benched(player.position.x, player.position.y, player.position.z)) this._stranded = false;
    this.strandTime = this._stranded ? (this.strandTime || 0) + dt : 0;
    const t = this.strandTime;
    if (t < STRAND_GRACE) { this._strandSaid = null; return; }
    const left = Math.ceil(STRAND_GRACE + STRAND_COUNT - t);
    if (left <= 0) {
      this.strandTime = 0;
      if (this.value > 0) { g.onBusted(); return; }
      const place = g.graph && g._placeOnRoad(g.graph.nearestNode(player.position.x, player.position.z, g.sim.decks ? player.position.y : null));
      if (place) {
        player.teleport(place.position, place.heading);
        player.setVelocity({ x: 0, y: 0, z: 0 });
      }
      return;
    }
    if (g.hud && left !== this._strandSaid) {
      this._strandSaid = left;
      g.hud.centreLine(`You can't be up there. Get back on the road: ${left}`);
    }
  }

  /** On top of a building, or up off the ground against one with no wheel down. */
  _strandedNow(player) {
    const g = this.game, w = g.world, p = player.position;
    const ground = g.sim && g.sim.heightAt ? g.sim.heightAt(p.x, p.z, p.y) : 0;
    const solid = (c) => {
      const m = c && c.collisionGroups ? (c.collisionGroups() >>> 16) : 0;
      // A building, and not a quarry rock (RAMP) or a hedge with a wall in it (HEDGE): those are driven on.
      return (m & GROUP.BUILDING) && !(m & (GROUP.RAMP | GROUP.HEDGE));
    };
    const under = raycast(w, { x: p.x, y: p.y + 0.5, z: p.z }, { x: 0, y: -1, z: 0 }, 4, STRAND_MASK, player.body);
    if (under && solid(under.collider) && under.point.y > ground + STRAND_UP) return true;
    if (p.y < ground + STRAND_WEDGE || player.grounded > 0) return false;
    let against = false;
    w.contactPairsWith(player.collider, (o) => {
      if (against || !solid(o)) return;
      w.contactPair(player.collider, o, (m) => { if (m.numContacts() > 0) against = true; });
    });
    return against;
  }

  /** Solid on two sides that face each other, and a police car close by. */
  _boxedIn(player, dispatcher) {
    const p = player.position;
    let near = false;
    for (const u of dispatcher.units) {
      if (u.vehicle.disabled) continue;
      if (u.distanceTo(p) < BOX_POLICE) { near = true; break; }
    }
    if (!near) {
      for (const v of this.game.vehicles) {
        if (v === player || !v.isPolice || v.disabled || v.removed) continue;
        if (Math.hypot(v.position.x - p.x, v.position.z - p.z) < BOX_POLICE) { near = true; break; }
      }
    }
    if (!near) return false;
    const m = this.game.world && this.game.world.__map;
    if (m && m.inMine && m.inMine(p.x, p.z, p.y)) return false;
    _boxO.x = p.x; _boxO.y = p.y + 0.3; _boxO.z = p.z;
    let boxed = false;
    const seen = [];
    for (let k = 0; k < BOX_RAYS && !boxed; k++) {
      const a = (k / BOX_RAYS) * Math.PI * 2;
      _boxD.x = Math.sin(a); _boxD.y = 0; _boxD.z = Math.cos(a);
      const hit = raycast(player.world, _boxO, _boxD, BOX_SOLID, BOX_MASK, player.body);
      // A tree is not a wall: a wood is somewhere to drive through, not to be wedged in.
      if (!hit || (!window.__oldCornered && player.world.__trunkColliders && player.world.__trunkColliders.has(hit.collider.handle))) continue;
      for (const o of seen) {
        const d = Math.abs(Math.atan2(Math.sin(a - o), Math.cos(a - o)));
        if (d >= BOX_ACROSS) { boxed = true; break; }
      }
      seen.push(a);
    }
    return boxed;
  }

  /** Seconds left on the boxed-in countdown, or null when it is not running. */
  get wedgeRemaining() {
    const t = this.boxTime || 0;
    return t < BOX_GRACE ? null : Math.max(0, BOX_GRACE + BOX_COUNT - t);
  }
  get wedgeArrest() { return !!this.boxArrest; }
  set wedgeArrest(v) { this.boxArrest = v; }

  /**
   * Arrest condition: stopped, with a police car right on top of you, for five
   * seconds. "Within 3 m" is measured between the cars rather than between
   * their centres -- centre to centre, 3 m would mean the two were already
   * overlapping.
   *
   * The countdown decays about twice as fast as it fills, so nudging free for
   * a moment buys real time back rather than just pausing the clock.
   */
  _checkBust(dt, player, dispatcher) {
    if (this.value <= 0) { this.bustTimer = 0; this.bustPinned = false; return; }

    const myHalf = player.spec.dims.l * 0.5;
    let closest = Infinity;
    for (const u of dispatcher.units) {
      if (u.vehicle.disabled) continue;
      const gap = u.distanceTo(player.position) - myHalf - u.vehicle.spec.dims.l * 0.5;
      if (gap < closest) closest = gap;
    }

    // 3 km/h is 0.833 m/s, at every level. It was CRAWL_BUST from two stars ("you can literally just drive 2 miles an hour down a
    // road and you'll be fine"), taken back: "at higher levels you have to be going ... like 5 miles an hour. I don't like that."
    // How fast the car is going, not its wheels: "I'm being pushed by a police car ... at like 20 ... but because I'm going
    // sideways, my wheels are actually going less than 1 mile an hour, so then it counts as busting me." window.__oldCrawl: as it was.
    const old = typeof window !== 'undefined' && window.__oldCrawl;
    const slow = old && this.tier >= 2 ? CRAWL_BUST : 3 / 3.6;
    const moving = old ? Math.abs(player.forwardSpeed) : Math.max(Math.abs(player.forwardSpeed), player.speed);
    // Or afloat with a police boat alongside: "no busting symbol appears when I'm in a boat". It had a clock of its own, on no bar.
    const pinned = (moving < slow && closest <= 3.0) || !!(this.game.boats && this.game.boats.alongside);
    this.bustPinned = pinned;

    if (pinned) {
      this.bustTimer += dt;
      if (this.bustTimer >= BUST_SECONDS) this.game.onBusted();
    } else {
      this.bustTimer = Math.max(0, this.bustTimer - dt * 2.2);
    }
  }

  /** Seconds left before arrest, and how far the bar has filled. */
  get bustRemaining() { return Math.max(0, BUST_SECONDS - this.bustTimer); }
  get bustProgress() { return clamp01(this.bustTimer / BUST_SECONDS); }

  /** Fraction of the way to the next tier, for the HUD bar. */
  get progress() {
    if (this.value <= 0) return 0;
    if (this.value >= MAX) return 1;
    return this.value - Math.floor(this.value);
  }

  /** Seconds survived in the current chase. */
  get elapsed() {
    return this.value > 0 ? (performance.now() - this.chaseStarted) / 1000 : 0;
  }

  reset() {
    this.value = 0;
    // Level six (game/lockdown.js): five stars and no way down.
    this.lockdown = false;
    this.fiveFor = 0;
    this.evadeTimer = 0;
    this.bustTimer = 0;
    this.peak = 0;
    this.ledgeTime = 0;
    this.offLedges = 0;
    this.boxTime = 0;
    this.boxArrest = false;
    this._boxAt = null;
  }

  /**
   * Hiding on the quarry's ledges, where a police car cannot follow, is an
   * arrest on a timer. "If you stay on any of those ledges for like 10
   * seconds, then a warning starts appearing. And even if you're on any other
   * ledge ... the countdown will still be going, and it'll be 10, 9, until you
   * just get busted ... I want that to reset, so if the person ... goes ...
   * off all the ledges resets every ... one minute. Just otherwise, police cars
   * actually can't get onto the ledges, really."
   *
   * Time on any ledge adds up (the haul road that ran up them is gone, so a
   * car only gets onto one by falling); the floor, the rim and the cutting are not ledges, since a
   * unit can drive to all three. LEDGE_GRACE seconds of it, then a warning and
   * a LEDGE_COUNT countdown, then busted. Off every ledge it holds, and after
   * LEDGE_RESET seconds off them it starts again from nothing. Only while
   * wanted, and only for the player's own car.
   */
  _checkLedges(dt, player) {
    const g = this.game;
    const map = g.world && g.world.__map;
    const q = map && map.quarry;
    // Replaced by the air support and the foot team (game/cornered.js, Cornered._benched): "that clever thing ... the helicopter, like
    // coming ... to like stop someone just camping up on the mountainside. Put that on the quarry bit as well." This countdown stays
    // behind `window.__oldBench`.
    if (!q || q.inner === undefined || this.value <= 0 || player !== g.player || g.outcome || !window.__oldBench) {
      this.ledgeTime = 0; this.offLedges = 0;
      return;
    }
    const p = player.position;
    const d = Math.hypot(p.x - q.x, p.z - q.z);
    const a = Math.atan2(p.z - q.z, p.x - q.x);
    const fromCut = Math.abs(Math.atan2(Math.sin(a - q.open), Math.cos(a - q.open)));
    const on = d > q.inner - LEDGE_EDGE && d < q.rimIn + LEDGE_EDGE
      && p.y > q.floor + LEDGE_ABOVE
      && fromCut > LEDGE_CUT / Math.max(1, d);
    if (on) {
      this.offLedges = 0;
      this.ledgeTime = (this.ledgeTime || 0) + dt;
    } else if ((this.ledgeTime || 0) > 0) {
      this.offLedges = (this.offLedges || 0) + dt;
      if (this.offLedges > LEDGE_RESET) { this.ledgeTime = 0; this.offLedges = 0; }
    }
    const t = this.ledgeTime || 0;
    if (t < LEDGE_GRACE) return;
    const left = Math.ceil(LEDGE_GRACE + LEDGE_COUNT - t);
    if (left <= 0) { g.onBusted(); return; }
    if (g.hud && left !== this._ledgeSaid) {
      this._ledgeSaid = left;
      g.hud.centreLine(`Off the ledges or you're arrested: ${left}`);
    }
  }

  /** Seconds left on the ledge countdown, or null when it is not running. */
  get ledgeRemaining() {
    const t = this.ledgeTime || 0;
    return t < LEDGE_GRACE ? null : Math.max(0, LEDGE_GRACE + LEDGE_COUNT - t);
  }
}
