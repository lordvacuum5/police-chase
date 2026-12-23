// The car the police know.
//
// "When you're getting a pursuit ... the police see your car, they recognise your car ... even after they've
// fully lost you ... and they go back to patrol ... if a police car then sees you ... and you're still in the
// same car ... they kind of flash their lights and honk ... try to make you pull over. If you ... zoom away
// ... then they would get you in pursuit. But if they do recognise you, then I want it that it regains the
// earlier wanted level ... if you spray paint your car a different colour, they won't recognise you ... I
// don't want any bar on screen, but ... if they get relatively close to me to almost have a good look at my
// car, then it bumps up to the earlier wanted level that I was at. Obviously, don't bump it down ever."
//
// A chase that reaches KNOWN_FROM stars puts your car on file: its kind and its paint, and the highest level
// it reached. While you are in that car, in that colour (the car icon by the stars says so):
//  - Not wanted, a patrol car that sees you within STOP_SPOT comes after you to have a look: off the force's
//    board, driven here, blipping its lights and siren. A good look (LOOK_TIME seconds within LOOK_CLOSE, in
//    sight) and the old level is back. Get STOP_LOSE away from it with it still watching and it is a pursuit
//    for failing to stop, at the old level too; out of its sight STOP_UNSEEN seconds and it has lost you.
//  - Wanted, a unit's good look at you puts the level up to the old one if it is lower. Never down.
// A respray to another colour and they do not know it; back to the colour on file and they do again. Arrested, the run ends, and R
// starts it clean.
// In a multiplayer game, on the escapee's machine: the heat and the police are there (Game._update's host branch).

import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';

/**
 * A car's colour as the police would tell it apart: a respray (Game.paintCar), or the colour it came in -- a taken traffic car's own
 * (game/steal.js), or the kind's, which every getaway car of one kind shares.
 */
/** The parts in a colourOf string, and the paint. */
export const partsIn = (c) => (c || '').split('+')[1] || '';
export const paintIn = (c) => (c || '').split('+')[0];

export function colourOf(v) {
  if (!v) return null;
  // With what is fitted that they would see (cosmetics.js visibleKey): different parts, a different car to them, as a respray.
  return (v.paint ? `s${v.paint}` : `o${v.ownColour ?? v.specKey}`) + (v.looksKey ? `+${v.looksKey}` : '');
}

/** What a car looks like to the police: its kind and its colour. */
export function lookOf(v) {
  return v ? { kind: v.specKey, colour: colourOf(v) } : null;
}

/**
 * More than one car on file. "The police only remember one car. Take a car mid-chase, get spotted in it, escape, then get back in
 * your own car: your own car is wiped from their records ... Make them remember both cars?" -- yes. Up to FILE_MAX, the oldest
 * dropped. `file` is the one that matters for the car you are in: the same kind and colour, else the same kind, else the latest.
 */
const FILE_MAX = 4;

/** Stars a chase needs before the car is on file. */
export const KNOWN_FROM = 2;
/**
 * Not wanted: a patrol car this close that can see you comes to look, m. 70 at first, with LOOK_CLOSE 22 and
 * STOP_LOSE counted whether or not it could still see you: "I went behind a hedge and I was quite far away
 * from it, and then it regained pursuit of me. Like you need to be much closer to the police car, and also
 * within line of sight of it because I was behind a hedge."
 */
const STOP_SPOT = 40;
/**
 * Not wanted, seen by a patrol within STOP_SPOT: the chance it thinks you may be the car and comes to look. The car on file; the same
 * kind in another colour or other parts (a respray), which then needs PARTIAL_LOOK times the look. Decided once a unit, for this long, s.
 */
const SPOT_FULL = 0.75;
const SPOT_PARTIAL = 0.5;
const SPOT_AGAIN = 60;
/**
 * Within this gap of it, m, a unit that decided it was not you thinks again after SPOT_CLOSE_AGAIN s. It was 65% / 25% once a minute:
 * "I went next to 4 consecutive police cars, and they just didn't care. I followed one for ages ... if they pass me normal distance,
 * then ... sort of 50-50 chance that they might or might not notice me."
 */
const SPOT_CLOSE = 15;
const SPOT_CLOSE_AGAIN = 8;
/** The good look: within this gap, m, in sight (hedges count), for this long in all, s. */
const LOOK_CLOSE = 10;
const LOOK_TIME = 2.5;
/** In a chase, lower than the level on file: a good look from this far, m; or in the force's sight this long, s. */
const LOOK_CHASE = 60;
const CHASE_SEEN_FOR = 8;
/** The kind on file in another colour, in a chase below the level on file: driven like the getaway car in their sight this long, s. */
const PARTIAL_WILD_FOR = 2;
/** Driven quietly in their sight, it counts at this rate: CHASE_SEEN_FOR s of a unit on your tail, the same as the car on file. */
const PARTIAL_CALM_RATE = PARTIAL_WILD_FOR / CHASE_SEEN_FOR;
/**
 * Easier to be known: in sight and within LOOK_NEAR m of the car having its look for LOOK_NEAR_FOR s in all, that is a look too. "I
 * think it should be easier for them to see me ... if they stay relatively close to you for like 10 seconds, then ... just initiate it".
 */
const LOOK_NEAR = 30;
const LOOK_NEAR_FOR = 10;
const SAT_LOOKED = 0.85;
/**
 * And going over this, m/s (50 mph), with it after you is a chase at once, at one star: "if you like go over 50 miles an hour, then
 * even if they're still trying to have a look at you, then they should anyway initiate wanted level 1, because that's breaking the law".
 */
const STOP_SPEEDING = 50 * 0.44704;
/** The kind on file in another colour, looked at by a unit come to check (suspect): this many times as long a look. */
const PARTIAL_LOOK = 2;
/** What a look is worth when they drop back: it drains this much slower than it fills. */
const LOOK_DRAIN = 0.4;
/** Pulling away from the car looking at you, while it can still see you: this far from it, m, is failing to stop. */
const STOP_LOSE = 60;
/** Out of its sight this long, s, and it has lost you: no pursuit, it goes back to its beat. */
const STOP_UNSEEN = 4;
/** A look that goes nowhere -- it cannot get to you -- is given up after this long, s. */
const STOP_GIVE_UP = 45;
/** A unit that has looked and lost you does not try again for this long, s. */
const STOP_AGAIN = 20;
/** The blips while it follows: one this often, s, this long, s. */
const BLIP_EVERY = 1.6;
const BLIP_FOR = 0.7;

export class KnownCar {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  /** The start of a run: nothing on file. */
  reset() {
    if (this.stop) this._release();
    this.files = [];           // [{ kind, colour, tier, reason }], latest last (see `file`)
    // In a chase, the car the force has seen you in (lookOf): "if the police see you switch, then like they should then know the
    // colour and the type of your car again". Not seen in the car you are in now, and they do not know it (Dispatcher: disguised).
    this.chaseLook = null;
    this._filed = null;
    this.stop = null;          // { unit, look, t, blipIn }
    this.look = 0;
    this.again = 0;
  }

  /** The record for the car you are in, or the nearest to it, or the latest; null with nothing on file. */
  get file() {
    const fs = this.files, p = this.game.player;
    if (!fs || !fs.length) return null;
    if (p) {
      const c = colourOf(p);
      for (let i = fs.length - 1; i >= 0; i--) if (fs[i].kind === p.specKey && fs[i].colour === c) return fs[i];
      for (let i = fs.length - 1; i >= 0; i--) if (fs[i].kind === p.specKey) return fs[i];
    }
    return fs[fs.length - 1];
  }

  /** On file: replaces the record for the same car, kept with the others. null clears them all. */
  set file(rec) {
    if (!rec) { this.files = []; return; }
    this.files = this.files.filter((f) => !(f.kind === rec.kind && f.colour === rec.colour));
    this.files.push(rec);
    while (this.files.length > FILE_MAX) this.files.shift();
  }

  /** The record for exactly this car (lookOf), if there is one. */
  recordFor(look) {
    if (!look) return null;
    for (let i = this.files.length - 1; i >= 0; i--) if (this.files[i].kind === look.kind && this.files[i].colour === look.colour) return this.files[i];
    return null;
  }

  /** Is the car you are in the one on file? */
  get recognisable() {
    const f = this.file, p = this.game.player;
    return !!(f && p && p.specKey === f.kind && colourOf(p) === f.colour);
  }

  /**
   * The car on file with one thing changed, the paint or the parts that show: half known (SPOT_PARTIAL). Both changed is another car
   * to them: "I hit a civilian car. Then, before the police got there or got my description, I respray painted my car and changed
   * the [looks] to a roof rack, and the police still recognised my car ... the witness saw me without a roof rack."
   */
  get halfKnown() {
    const f = this.file, p = this.game.player;
    if (!f || !p || p.specKey !== f.kind || this.recognisable) return false;
    const [paint, parts = ''] = colourOf(p).split('+'), [paintWas, partsWas = ''] = f.colour.split('+');
    // The parts changed and they do not know it at all: "if you change any customizations, they should no longer recognize your car".
    if (!window.__oldParts && parts !== partsWas) return !!window.__oldHalfKnown;
    return paint === paintWas || parts === partsWas || !!window.__oldHalfKnown;
  }

  /** What the police think you are in: in a chase what they have seen, else what is on file. */
  get belief() {
    const h = this.game.heat;
    return (h && h.value > 0 && this.chaseLook) || this.file;
  }

  /** Do they know the kind of car you are in / its colour? The car and brush icons by the stars (Hud). */
  /**
   * The car: its kind and the parts on it that show. "If you change a roof rack or the lights or whatever, that little symbol should
   * vanish and they should no longer recognise your car." The colour: its paint. (`window.__oldParts`: parts were the colour's.)
   */
  get carKnown() {
    const b = this.belief, p = this.game.player;
    if (window.__oldParts) return !!(b && p && b.kind === p.specKey);
    return !!(b && p && b.kind === p.specKey && partsIn(b.colour) === partsIn(colourOf(p)));
  }

  get colourKnown() {
    const b = this.belief, p = this.game.player;
    if (window.__oldParts) return !!(b && p && b.colour === colourOf(p));
    return !!(b && p && paintIn(b.colour) === paintIn(colourOf(p)));
  }

  /** In a chase, in a car they have not seen you in: a unit has to have a proper look before it is you (Dispatcher). */
  get disguised() {
    const h = this.game.heat, p = this.game.player, c = this.chaseLook;
    return !!(h && h.value > 0 && c && p && !p.isPolice && (c.kind !== p.specKey || c.colour !== colourOf(p)));
  }

  /** A car put on file by a report (game/steal.js, stolen): what it is, and the level on file kept. */
  onFile(look, reason) {
    // At the level on file only if it is the same car: "If you were wanted at 5 stars earlier, then later steal a car and the owner
    // reports it, the stolen car goes on file at 5 stars -- even though police don't know the thief is you ... start at 1 star" -- yes.
    const was = this.recordFor(look);
    this.file = { kind: look.kind, colour: look.colour, tier: Math.max(1, was ? was.tier : 1), reason };
  }

  /**
   * A unit saw you do something small (the pavement, a red light) in a car like the one on file, at no stars: it comes for a look
   * rather than starting a chase on the spot. "They weren't actively searching for me. They just knew my description, so they
   * shouldn't have just instantly seen me on the pavement and just gone, that's him. They should have flashed their lights and said,
   * you know, we might have the subject and have a good look at me." True if it did.
   */
  suspect(u) {
    const g = this.game, p = g.player, f = this.file, d = g.dispatcher;
    if (this.stop) return true;
    if (!f || !p || !(this.recognisable || this.halfKnown) || g.heat.value > 0 || !u || u.human || !u.vehicle || u.vehicle.disabled || !d.units.includes(u)) return false;
    this._start(u);
    return true;
  }

  /** `u`, sat still beside you till now (at a fire), has had most of its look already: SAT_LOOKED of the long one (LOOK_NEAR_FOR). */
  watched(u) {
    const s = this.stop;
    if (s && s.unit === u) s.near = Math.max(s.near || 0, SAT_LOOKED * LOOK_NEAR_FOR * (this.recognisable ? 1 : PARTIAL_LOOK));
  }

  /** The force has seen you, in the car you are in: that is the car now. */
  seenAs() {
    this.chaseLook = lookOf(this.game.player);
  }

  /**
   * Resprayed: the file is kept, and the car is only known while it is the colour on file (recognisable). It was taken off file
   * altogether: "if I resprayed it back to the original colour, they still didn't recognise me, and the car symbol didn't come back."
   */
  resprayed() {
    if (this.stop) this._release();
    this.look = 0;
  }

  update(dt) {
    const g = this.game, p = g.player, h = g.heat, d = g.dispatcher;
    if (!p || g.outcome || g.daily || g.runner || p.isPolice || p.isAircraft || !d) {
      if (this.stop) this._release();
      return;
    }
    // What the force has seen you in, this chase; nothing between chases.
    if (h.value <= 0) this.chaseLook = null;
    else if (d.knowledge.seen && !this.disguised) this.seenAs();
    // On file, or the level on file raised, as the chase climbs: the car they have seen, which after an unseen swap (game/steal.js)
    // is not the one you are in.
    // Only when what they have seen changes: a stolen car reported in the meantime (onFile) stays on file until they see you again.
    const look = this.chaseLook, key = look && `${look.kind}|${look.colour}`;
    if (h.tier >= KNOWN_FROM && look) {
      // The car they chased: its own record, the others kept.
      const f = this.recordFor(look);
      if (!f) this.file = { kind: look.kind, colour: look.colour, tier: h.tier, reason: 'chase' };
      else { f.tier = Math.max(f.tier, h.tier); f.reason = 'chase'; }
      this._filed = key;
    }
    this.again = Math.max(0, this.again - dt);
    // The kind on file in another colour (a respray): half known. "They obviously kind of recognised the car, but they didn't really
    // recognise the colour ... It took quite a lot to like make them actually go in pursuit." Driven quietly it passes; driven like
    // the getaway car (Game.wild) with them watching for PARTIAL_WILD_FOR s in a chase, it is the car on file; quietly, but with a
    // unit on your tail all the while, it is too in the end.
    const partial = this.halfKnown;
    if (!this.recognisable && !partial) { if (this.stop) this._release(); return; }

    if (h.value > 0) {
      if (this.stop) this._release();
      if (h.tier >= this.file.tier) { this.look = 0; return; }
      if (partial) {
        const wild = g.wild ? g.wild(p) : 0;
        this.chaseSeen = d.knowledge.seen ? (this.chaseSeen || 0) + dt * (wild > 0.5 ? 1 : PARTIAL_CALM_RATE) : Math.max(0, (this.chaseSeen || 0) - dt * LOOK_DRAIN);
        if (this.chaseSeen >= PARTIAL_WILD_FOR) { this.chaseSeen = 0; this._recognised(this._nearest(d.units)); }
        return;
      }
      // Wanted at a lower level than on file: any unit's good look puts it back up.
      // Already after you, they are looking at you: "even when you're in pursuit of them, it's really easy for me just to not be
      // sighted by them ... I have to intentionally let them see me." In a chase, any unit with you in sight within LOOK_CHASE
      // (not LOOK_CLOSE) has its look, or the force has had you in sight (the chase's own contact) for CHASE_SEEN_FOR s.
      const close = d.units.some((u) => !u.human && !u.vehicle.disabled && this._gap(u) < LOOK_CHASE && d._visibleTo(u, p));
      this.chaseSeen = d.knowledge.seen ? (this.chaseSeen || 0) + dt : 0;
      if (this.chaseSeen >= CHASE_SEEN_FOR) { this.chaseSeen = 0; this._recognised(this._nearest(d.units)); return; }
      this.look = close ? this.look + dt : Math.max(0, this.look - dt * LOOK_DRAIN);
      if (this.look >= LOOK_TIME) this._recognised(this._nearest(d.units));
      return;
    }
    if (this.stop) { this._follow(dt); return; }
    // Not wanted: a patrol car that sees you may think it is the car, and comes for a look -- sometimes. "Sometimes they recognise
    // you, but sometimes they won't, because they obviously only recognise a bit of you ... they should say, oh, maybe that's the car,
    // and then they'll have another closer look." It was every time for the car on file, and never for it resprayed (partial), which
    // read as "I drove past one and they didn't care". Each unit decides once (SPOT_FULL, SPOT_PARTIAL), again after SPOT_AGAIN s.
    if (this.again > 0) return;
    const k = d.knowledge;
    const u = k.seen && k.spotter;
    if (!u || !u.vehicle || u.human || u.vehicle.disabled || !d.units.includes(u)) return;
    if (u.distanceTo(p.position) > STOP_SPOT || !d._visibleTo(u, p)) return;
    const now = g.clock || 0, seen = this._spotted || (this._spotted = new WeakMap());
    const was = seen.get(u);
    // Right beside it, it has another think every SPOT_CLOSE_AGAIN s: "I followed one for ages, and it just had no idea it was me."
    const close = this._gap(u) < SPOT_CLOSE;
    const fresh = was && now - was.at < (close ? SPOT_CLOSE_AGAIN : SPOT_AGAIN) && was.partial === partial;
    if (fresh) { if (!was.yes) return; }
    else {
      const yes = (window.__spotRoll ?? Math.random()) < (partial ? SPOT_PARTIAL : SPOT_FULL);
      seen.set(u, { at: now, yes, partial });
      if (!yes) return;
    }
    this._start(u);
  }

  /** The gap between a unit's car and yours, m. */
  _gap(u) {
    const p = this.game.player, v = u.vehicle;
    return dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
  }

  _nearest(units) {
    let best = null, bd = Infinity;
    for (const u of units) {
      if (u.human || !u.vehicle || u.vehicle.disabled) continue;
      const g = this._gap(u);
      if (g < bd) { bd = g; best = u; }
    }
    return best;
  }

  _start(u) {
    const g = this.game, d = g.dispatcher;
    const i = d.units.indexOf(u);
    if (i >= 0) d.units.splice(i, 1);
    u.setRole(ROLE.PURSUE);
    this.stop = { unit: u, look: 0, t: 0, blipIn: 0, unseen: 0 };
    if (u.vehicle) u.vehicle.inspecting = true;     // purple and blue (LightBars)
    // Saying what the car is on file for (game/crashes.js): "otherwise they might say it's this earlier subject from before. Doesn't
    // quite make sense."
    const why = this.file && this.file.reason;
    g.say(`knownStop-${why || 'chase'}`, why === 'hits' ? [
      (x) => `Control, ${x.cs}. Might have the vehicle that hit several cars. Going to have a look.`,
      (x) => `Control, ${x.cs}. Possible match on the car that hit multiple vehicles. Checking it out.`,
    ] : why === 'hitrun' ? [
      (x) => `Control, ${x.cs}. Vehicle matching the hit and run. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think I've got the hit and run car. Pulling it over.`,
    ] : why === 'parked' ? [
      (x) => `Control, ${x.cs}. Vehicle matching the one that hit a parked car. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think that's the car that hit the parked car. Checking it out.`,
    ] : why === 'policecar' ? [
      (x) => `Control, ${x.cs}. Vehicle matching the one that rammed our car at the station. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think that's the car that hit the patrol car outside the station. Pulling it over.`,
    ] : why === 'stolen' ? [
      (x) => `Control, ${x.cs}. Vehicle matching the stolen car. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think I've got the stolen vehicle. Pulling it over.`,
    ] : why === 'redlight' || why === 'dangerous' ? [
      (x) => `Control, ${x.cs}. Vehicle matching the caller's description. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think I've got the car that was reported. Pulling it over.`,
    ] : [
      (x) => `Control, ${x.cs}. Vehicle that matches one from earlier. Going to have a look.`,
      (x) => `Control, ${x.cs}. Think I've got the car from before. Pulling it over.`,
      (x) => `Control, ${x.cs}. Same make and colour as the earlier suspect. Checking it out.`,
    ], { cs: u.callsign }, true, { every: 6 });
  }

  /** The unit after you, not wanted yet: lights, a look, or you get away from it. */
  _follow(dt) {
    const g = this.game, s = this.stop, u = s.unit, p = g.player, d = g.dispatcher;
    if (!u.vehicle || u.vehicle.removed || u.vehicle.disabled) { this._release(); return; }
    s.t += dt;
    u.update(dt, p);
    s.blipIn -= dt;
    if (s.blipIn <= 0) { s.blipIn = BLIP_EVERY; u.vehicle.blipFor = BLIP_FOR; }
    const gap = this._gap(u);
    const sees = d._visibleTo(u, p);
    const close = gap < LOOK_CLOSE && sees;
    s.look = close ? s.look + dt : Math.max(0, s.look - dt * LOOK_DRAIN);
    if (gap < LOOK_NEAR && sees) s.near = (s.near || 0) + dt;
    // Another colour from the one on file: a longer look (PARTIAL_LOOK) before they are sure.
    const k = this.recognisable ? 1 : PARTIAL_LOOK;
    if (s.look >= LOOK_TIME * k || (s.near || 0) >= LOOK_NEAR_FOR * k) { this._recognised(u); return; }
    // Speeding away from it, seen: one star for that, whatever the look has come to.
    if (sees && p.speed > STOP_SPEEDING) {
      const word = d._bearingWord(u.vehicle.position, p.position);
      this._release();
      this.look = 0;
      const h = g.heat;
      if (h.value <= 0) h.bump(1, 'speeding');
      if (h.value < 1) h.value = 1;
      h.peak = Math.max(h.peak, h.value);
      g.say('knownSpeeding', [
        (v) => `${v.cs}, vehicle's taken off at speed, heading ${v.dir}bound. In pursuit.`,
        (v) => `${v.cs}, they're speeding off, ${v.dir}bound. Going after them.`,
      ], { cs: u.callsign, dir: word }, true);
      return;
    }
    // Out of its sight long enough, it has lost you: no pursuit.
    s.unseen = sees ? 0 : s.unseen + dt;
    if (s.unseen > STOP_UNSEEN) {
      this._release();
      this.again = STOP_AGAIN;
      g.say('knownLost', [
        () => 'Control, lost sight of that vehicle. Resuming patrol.',
        () => 'Control, no sign of it now. Back on patrol.',
      ], {}, false, { every: 10 });
      return;
    }
    if (gap > STOP_LOSE && sees) {
      // Away from it: that is a pursuit, for not stopping. Close enough later, they will know you.
      const word = d._bearingWord(u.vehicle.position, p.position);
      // Straight back to the level on file: running from the car that came to look is as good as the look. It was one star for
      // failing to stop and a second look to put it back: "it doesn't need to be where like they ... give me wanted level 1 and
      // then they go, 'Oh, I think it is actually them' ... Just bump up straight to the wanted level".
      this._release();
      const h = g.heat, tier = this.file.tier;
      h.bump(1, 'failing to stop');
      if (h.value < tier) h.value = tier;
      h.peak = Math.max(h.peak, h.value);
      this.look = 0;
      g.say('knownFled', [
        () => `Control, vehicle failed to stop, heading ${word}bound. It's the suspect from earlier.`,
        () => `Control, in pursuit ${word}bound, vehicle not stopping. That's our suspect from before.`,
      ], {}, true);
      return;
    }
    if (s.t > STOP_GIVE_UP) { this._release(); this.again = STOP_AGAIN; }
  }

  /** A good look: it is them. Back up to the level on file, never down. */
  _recognised(u) {
    const g = this.game, h = g.heat, tier = this.file.tier;
    if (this.stop) this._release();
    this.look = 0;
    const why = this.file.reason;
    if (h.value <= 0) {
      h.bump(1, why === 'hitrun' || why === 'hits' ? 'a hit and run' : why === 'parked' ? 'damaging a parked car' : why === 'policecar' ? 'ramming a police car' : why === 'redlight' ? 'running a red light'
        : why === 'dangerous' ? 'driving dangerously' : why === 'stolen' ? 'stealing a car' : 'matching an earlier suspect');
    }
    if (h.value < tier) h.value = tier;
    h.peak = Math.max(h.peak, h.value);
    g.say(`knownSeen-${why || 'chase'}`, why === 'hits' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the car that hit several vehicles. All units.`,
      (x) => `Control, ${x.cs}. Positive match on the car that hit multiple vehicles. Requesting backup.`,
    ] : why === 'hitrun' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the hit and run vehicle. All units.`,
      (x) => `Control, ${x.cs}. Positive match on the hit and run car. Requesting backup.`,
    ] : why === 'parked' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the car that damaged the parked vehicle.`,
      (x) => `Control, ${x.cs}. Positive match on the car that hit the parked car.`,
    ] : why === 'policecar' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the car that rammed our patrol car at the station. All units.`,
      (x) => `Control, ${x.cs}. Positive match on the car that hit the police car outside the station. Requesting backup.`,
    ] : why === 'stolen' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the stolen vehicle. All units.`,
      (x) => `Control, ${x.cs}. Positive match on the stolen car. Requesting backup.`,
    ] : why === 'redlight' || why === 'dangerous' ? [
      (x) => `Control, ${x.cs}. Confirmed, that's the car the caller reported. All units.`,
      (x) => `Control, ${x.cs}. Positive match on the reported vehicle. Requesting backup.`,
    ] : [
      (x) => `Control, ${x.cs}. Confirmed, it's the vehicle from earlier. All units.`,
      (x) => `Control, ${x.cs}. That's our suspect from before. Same car.`,
      (x) => `Control, ${x.cs}. Positive match on the earlier vehicle. Requesting backup.`,
    ], { cs: u ? u.callsign : 'unit' }, true);
  }

  /** The looking unit back on the force's board, on its beat or into the chase. */
  _release() {
    const u = this.stop && this.stop.unit;
    // Whatever ended the look -- known, a pursuit, lost -- its "going to have a look" is out of date if not heard yet.
    if (this.stop && this.game.audio && this.game.audio.unsay) this.game.audio.unsay('knownStop-');
    this.stop = null;
    if (u && u.vehicle) u.vehicle.inspecting = false;
    if (!u || !u.vehicle || u.vehicle.removed) return;
    u.vehicle.blipFor = 0;
    u.setRole(ROLE.PATROL);
    this.game.dispatcher.adopt(u);
  }
}
