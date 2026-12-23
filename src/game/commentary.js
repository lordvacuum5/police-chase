// Pursuit commentary: the police saying what is actually going on.
//
// The dispatcher only ever spoke when it made a decision -- a unit responding,
// a PIT authorised, a roadblock going in -- so for most of a chase the net was
// silent, and nothing on it ever told you what they could see. A real pursuit
// is the opposite: the primary unit keeps up a running commentary (direction,
// road, speed, what the vehicle is doing), Control acknowledges and escalates,
// and everyone else says what is happening to them.
//
// This watches the game and says those things. It never decides anything; it
// only reports. Everything is rate-limited twice over -- a gap between any two
// lines, and a cooldown per kind of line -- and routine commentary is marked
// low priority: it only goes out into a real pause on the net, waits for the
// next one if there is none, and is cut off by anything urgent. A line about
// where the car is, read out five seconds later, is a line about where it was.
//
// Every kind of line has several wordings, drawn through the game's phrasebook
// so the same one does not come round again until the others have had a turn
// (see game/phrases.js). A search used to produce "Control, still no further
// sighting, keep looking" three times in a row.


import { SPRAY_COLOURS } from './garage.js';
import { areaAt } from './areas.js';
import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';

/**
 * How a unit describes the car it is chasing.
 *
 * Measured off the cars rather than remembered, because these were written
 * when every body was generated geometry in a colour this file chose, and
 * three of them have had imported bodies with their own paint since. Control
 * was putting out a description of a green four-by-four while the player was
 * driving a grey one -- the same way the menu used to promise an orange saloon
 * and hand over a grey coupe, which is why the cards photograph themselves now
 * (game/cards.js).
 *
 * Taken from the dominant hue of the actual rendered body: the Runner is
 * 212-218 degrees at about 40% saturation, the Stiletto 23 degrees at 89%, and
 * the Badger is within 22% of neutral at any lightness, which is to say grey.
 * Replace a .glb and these want measuring again -- the quickest way is to read
 * the card in localStorage under `pc.cards`, which is a photograph of the car
 * as the game actually draws it.
 */
const DESCRIBE = {
  runner: 'a blue-grey coupe',
  supercar: 'an orange sports car',
  offroad: 'a grey four-by-four',
};
/** And resprayed (game/garage.js SPRAY_COLOURS): its colour and what it is. "After a repaint Control could say ..." */
const NOUN = { runner: 'coupe', supercar: 'sports car', offroad: 'four-by-four' };

/**
 * How many cars are on it, from Control, a few seconds after the chase starts and after each star: "Control says how many cars are
 * coming". The number as a word, for the recorded voice (tools/voice/lines.py COUNTS).
 */
const COUNT_AFTER = 6;
const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** In a named area this long, s, before it counts as entered (game/areas.js); not called oftener than AREA_EVERY. */
const AREA_SETTLE = 2.5;
const AREA_EVERY = 25;

/** Minimum seconds between any two lines of commentary. */
const GAP = 9;
/**
 * Air support's running commentary while it has the car in the light, s apart: "the helicopter ... I think it should give updates
 * of where my position is occasionally." It said where you were every 30 s at best, as a routine line (only into real quiet on the
 * net), and the lock call was lost when the net was busy at the moment of the lock: in three minutes at four stars with 51 s of
 * the car in the light, it said nothing.
 */
const HELI_EVERY = 20;
/** Out of the light this long, s, after having it: air support says where it lost the car. */
const HELI_LOST_AFTER = 3;
/** Control asks how the search is going: a unit answers this long after, s, and goes to look somewhere this far from where they lost you, m. */
const ANSWER_AFTER = 4;
const ANSWER_FROM = 90;
const ANSWER_TO = 420;
/**
 * After a unit says it has been rammed, s: Control warns everyone. "Control says all units be advised, subject is driving
 * dangerously and ramming patrol units." Not oftener than RAM_ADVISE_EVERY.
 */
const RAM_ADVISE_AFTER = 3;
const RAM_ADVISE_EVERY = 90;

/** " on Eighth Street", or nothing. */
const on = (road) => (road ? ' ' + road : '');

export class Commentary {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.gap = 0;
    this.cool = {};
    this.primary = null;
    this.secondary = null;
    this.lastTier = 0;
    this.seenBefore = false;
    this.lostFor = 0;
    this.lostCalled = false;
    this.controlLostCalled = false;
    this.seenFor = 0;
    this.searchTimer = 0;
    this.answerIn = null;
    this.runTimer = 6;
    this.pinnedFor = 0;
    this.pinStage = 0;
    this.offRoadFor = 0;
    this.disabled = new Set();
    this.heliLocked = false;
    this.heliTimer = 0;
    this.heliOutFor = 0;
    this.rams = 0;
    this.ramAdviseIn = null;
    this.countIn = null;
    this.describedAs = null;
    this.descIn = null;
    this.area = undefined;
    this.areaCand = null;
    this.areaFor = 0;
    this.lastImpactAt = 0;
    // Whether anyone has called primary yet this chase. The first call is the
    // one that describes the car; a unit taking over later just says so.
    this.announced = false;
    this.calledPrimary = null;
    this.lastPrimary = null;
    this.pinUnit = null;
  }

  // ---------------------------------------------------------------- speaking

  /**
   * Put a line on the net, if the net is free enough for it.
   *
   * `variants` are wordings for this kind of line (strings, or functions of
   * `vars`); one is only chosen once the line is actually going out, so a line
   * the gap blocked does not use up a wording. `cooldown` is per kind; `force`
   * ignores the gap (not the cooldown), for the lines that must not be lost --
   * an arrest, an escalation.
   */
  _say(kind, variants, vars = {}, { hot = false, cooldown = 10, force = false, low = !hot } = {}) {
    if (!force && this.gap > 0) return false;
    if ((this.cool[kind] || 0) > 0) return false;
    // A routine line only goes out into real quiet on the net (see
    // Game.say). When there is none it is not said *and not spent*: the gap
    // and cooldown stay open, so it goes out at the next pause instead.
    if (!this.game.say(kind.replace(/-U\d+$/, ''), variants, vars, hot, { low })) return false;
    this.gap = GAP;
    this.cool[kind] = cooldown;
    return true;
  }

  // ------------------------------------------------------------- describing

  /** "northbound", from which way the car is actually moving. */
  _heading(vel, fallback) {
    let x = vel.x, z = vel.z;
    if (Math.hypot(x, z) < 2 && fallback) { x = fallback.x; z = fallback.z; }
    if (Math.abs(x) > Math.abs(z)) return x > 0 ? 'eastbound' : 'westbound';
    return z > 0 ? 'northbound' : 'southbound';
  }

  /** "on Eighth Street", or nothing for a road with no name. */
  _road(pos) {
    const r = this.game.roadName(pos);
    return r && !/in the city/.test(r) ? r : '';
  }

  /** Speed as a unit would call it: rounded to the nearest ten. */
  /**
   * The speed to say on the radio, in mph and rounded to ten, because that is
   * what the speedometer in front of the player reads and a unit calling in
   * "speeds 130" while the driver's needle says 80 is nonsense.
   */
  _speed(v) {
    const mph = Math.abs(v.forwardSpeed) * 2.2369363;
    return Math.max(10, Math.round(mph / 10) * 10);
  }

  /**
   * The junction the car is heading into, if it is close and has a name.
   * Returns { node, name, dist, edge } or null.
   */
  junctionAhead(v) {
    const g = this.game.graph;
    const snap = g.nearestEdgeTo(v.position, 30);
    if (!snap) return null;
    const dir = g.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    const along = dir.x * v.linvel.x + dir.z * v.linvel.z;
    const id = along >= 0 ? snap.edge.b : snap.edge.a;
    const n = g.nodes[id];
    if (!n || !n.name || !n.name.includes('/')) return null;
    const dist = Math.hypot(n.x - v.position.x, n.z - v.position.z);
    return { node: n, name: n.name, dist, edge: snap.edge };
  }

  _describe() {
    const q = this.game.quarry, paint = SPRAY_COLOURS[q.paint || 0];
    if (paint && paint.hex !== null && NOUN[q.specKey]) return `a ${paint.name.toLowerCase()} ${NOUN[q.specKey]}`;
    return DESCRIBE[q.specKey] || 'the suspect vehicle';
  }

  // ------------------------------------------------------------------ update

  update(dt) {
    const g = this.game;
    // The car being chased, which is not always the player's: as the police
    // in BE THE POLICE it is the getaway car. Reading the player here had the
    // radio describing your own police car as the suspect's.
    const heat = g.heat, d = g.dispatcher, p = g.quarry;
    if (!p || g.outcome) return;

    this.gap -= dt;
    for (const k of Object.keys(this.cool)) this.cool[k] -= dt;

    if (heat.value <= 0) {
      // Nothing to talk about. Keep the per-chase state clean for the next one.
      if (this.lastTier > 0) {
        const cool = this.cool;
        this.reset();
        this.cool = cool;
      }
      return;
    }

    const k = d.knowledge;
    this._ramAdvise(dt);
    this._unitCount(dt, d);
    this._description(dt, k);
    this._area(dt, p, k);
    this._escalation(heat);
    this._roles(d, p, k);
    this._unitsDown(d);

    if (k.seen) {
      this.seenFor += dt;
      this._regained(k, p);
      this.lostFor = 0;
      this.lostCalled = false;
      this.controlLostCalled = false;
      this.searchTimer = 0;
      this._running(dt, p);
      this._offRoad(dt, p);
      this._crashes(p);
      this._helicopter(dt, p);
    } else {
      this._heliLost(dt, p);
      this.seenFor = 0;
      this.lostFor += dt;
      this._lost(dt, k);
    }

    this._arrest(dt, heat, d, p);
  }

  // --------------------------------------------------------------- the lines

  /** Control raising the response as the heat climbs. */
  _escalation(heat) {
    const tier = heat.tier;
    if (tier > this.lastTier) {
      const lines = {
        2: [
          'Control, pursuit authorised. Commentary please.',
          'Control, all units, pursuit authorised.',
        ],
        // The fleet climbs with it (main.js policeKindFor), and Control says so: Cruisers at three, SUVs at four with the patrol cars
        // stood down, the Interceptors and the vans at five. "Put it in the radio, and also come up with some more radio lines."
        3: [
          'Control, tactical contact authorised.',
          'Control, contact authorised. Roadblocks going in.',
          'Control, cruisers joining. Tactical contact authorised.',
          'Control, all units, cruisers to the pursuit.',
          'Control, contact authorised. Cruisers and roadblocks going in.',
        ],
        4: [
          'Control, SUVs deploying. Take them off the road.',
          'Control, patrol cars stand down. SUVs and cruisers only.',
          'Control, SUVs to the pursuit. Force them to stop.',
          'Control, all units, SUVs joining. Patrol cars clear the area.',
        ],
        5: [
          'Control, all units, critical incident.',
          'Control, critical incident. Every car to assist.',
          'Control, critical incident. Interceptors released.',
          'Control, all units, interceptors and vans deploying.',
          'Control, interceptors are out. Vans to ram, air support to assist.',
        ],
      };
      if (lines[tier]) this._say(`tier${tier}`, lines[tier], {}, { hot: true, force: true, cooldown: 60 });
      this.countIn = COUNT_AFTER;
    }
    this.lastTier = tier;
  }

  /** Who is primary and secondary: the two nearest units actually chasing. */
  _roles(d, p, k) {
    if (!k.seen) return;
    const chasing = d.units
      .filter((u) => !u.vehicle.disabled
        && (u.role === 'pursue' || u.role === 'pit' || u.role === 'box'))
      .map((u) => ({ u, dist: u.distanceTo(p.position) }))
      .filter((x) => x.dist < 260)
      .sort((a, b) => a.dist - b.dist);
    let first = chasing[0] ? chasing[0].u : null;
    let second = chasing[1] ? chasing[1].u : null;
    // Hysteresis. Two cars trading places a length apart would otherwise hand
    // primary back and forth -- "taking over as primary" every fourteen
    // seconds. The current primary keeps it until somebody is well ahead of it.
    const held = chasing.find((x) => x.u === this.calledPrimary);
    if (held && chasing[0] && held.dist < chasing[0].dist + 25) {
      second = first === held.u ? second : first;
      first = held.u;
    }

    // Who is primary is tracked every frame; who has *said* so is tracked
    // separately, so a change the net was too busy for is announced when there
    // is room rather than silently skipped.
    this.primary = first;
    if (first) this.lastPrimary = first;
    if (first && first !== this.calledPrimary && (this.cool.primary || 0) <= 0) {
      const opening = !this.announced;
      const vars = {
        cs: first.callsign, car: this._describe(),
        dir: this._heading(p.linvel, p.forward), road: this._road(p.position),
      };
      const said = opening
        ? this._say('primary-open', [
          (v) => `${v.cs}, I'm primary, following ${v.car}.`,
          (v) => `${v.cs}, show me primary, ${v.dir}${on(v.road)}.`,
          (v) => `${v.cs}, primary, behind ${v.car}, ${v.dir}.`,
        ], vars, { hot: true, force: true, cooldown: 14 })
        : this._say('primary', [
          (v) => `${v.cs}, I'm primary now.`,
          (v) => `${v.cs}, taking primary.`,
          (v) => `${v.cs}, I've got the lead.`,
        ], vars, { cooldown: 30 });
      if (said) {
        if (opening && this.descIn === null && this.describedAs === null) this.descIn = 4;
        this.cool.primary = 30;
        this.calledPrimary = first;
        this.announced = true;
        this.runTimer = 16;
      }
    }
    if (second && second !== this.secondary && this.calledPrimary === first) {
      if (this._say('secondary', [
        (v) => `${v.cs}, secondary.`,
        (v) => `${v.cs}, show me secondary.`,
        (v) => `${v.cs}, backing up ${v.p}.`,
      ], { cs: second.callsign, p: first.callsign }, { cooldown: 60 })) {
        this.secondary = second;
      }
    }
  }

  /** The primary's running commentary: which way, where, how fast. */
  _running(dt, p) {
    this.runTimer -= dt;
    if (this.runTimer > 0) return;
    // Only once somebody has actually called primary: the commentary is theirs
    // to give, and a unit narrating before anyone has said they are chasing
    // reads as the net talking to itself.
    if (!this.primary || this.primary.vehicle.disabled || this.calledPrimary !== this.primary) return;

    const kph = Math.abs(p.forwardSpeed) * 3.6;
    const snap = this.game.graph.nearestEdgeTo(p.position, 20);
    const ahead = this.junctionAhead(p);
    const v = {
      cs: this.primary.callsign, dir: this._heading(p.linvel, p.forward),
      road: this._road(p.position), speed: this._speed(p), junction: ahead && ahead.name,
    };

    let kind, lines;
    if (kph < 12) {
      kind = 'run-slow';
      lines = [
        (x) => `${x.cs}, they're slowing${on(x.road)}.`,
        (x) => `${x.cs}, almost stopped, stand by.`,
        (x) => `${x.cs}, they're crawling now. Driver might bail.`,
      ];
    } else if (snap && snap.edge.kind === 'motorway') {
      kind = 'run-motorway';
      lines = [
        (x) => `${x.cs}, motorway, ${x.dir}, ${x.speed}.`,
        (x) => `${x.cs}, still on the motorway, ${x.speed}.`,
        (x) => `${x.cs}, ${x.dir} on the motorway.`,
      ];
    } else if (ahead && ahead.dist < 90 && kph > 20) {
      kind = 'run-junction';
      lines = [
        (x) => `${x.cs}, approaching ${x.junction}.`,
        (x) => `${x.cs}, coming up to ${x.junction}, ${x.speed}.`,
        (x) => `${x.cs}, heading for ${x.junction}.`,
      ];
    } else if (kph > 150) {
      kind = 'run-fast';
      lines = [
        (x) => `${x.cs}, doing ${x.speed}. Losing ground.`,
        (x) => `${x.cs}, ${x.speed} plus, ${x.dir}.`,
        (x) => `${x.cs}, ${x.speed}, very dangerous driving.`,
      ];
    } else {
      kind = 'run';
      lines = [
        (x) => `${x.cs}, ${x.dir}${on(x.road)}, doing ${x.speed}.`,
        (x) => `${x.cs}, still with them, ${x.dir}.`,
        (x) => `${x.cs}, speed ${x.speed}, ${x.dir}.`,
        (x) => `${x.cs}, no change${on(x.road)}.`,
      ];
    }
    if (this._say(kind, lines, v, { cooldown: 20 })) {
      this.runTimer = 22 + Math.random() * 8;
    }
  }

  /**
   * Through a red light. Called by the game, which does the detecting --
   * running a red in front of a patrol car is also what can start a chase.
   * `witness` is the unit that saw it, or null.
   */
  onRanRed(junction, witness, startsChase) {
    const k = this.game.dispatcher.knowledge;
    // Somebody has to have seen it. `witness` is the unit that did -- within
    // 120 m with a clear line to the car -- and when there is nobody, the call
    // used to fall back to whoever was primary, who then read out a junction
    // name from the other side of town while the whole force was searching:
    // "they kept giving commentary, saying red light through Elmstown Road,
    // like they knew where I was". The fallbacks now only stand in while the
    // force can actually see the car.
    const eyes = witness || (k.seen ? (this.primary || (k.spotter && k.spotter.callsign ? k.spotter : null)) : null);
    const who = eyes;
    if (!who) return;
    const v = { cs: who.callsign, junction, car: this._describe() };
    if (startsChase) {
      // Not rate-limited against anything: this is how the chase begins.
      this.game.say('red-start', [
        (x) => `${x.cs}, ${x.car} just ran the red at ${x.junction}. Going after it.`,
        (x) => `${x.cs}, red light at ${x.junction}, right in front of me. Lights on.`,
        (x) => `${x.cs}, ${x.car} through a red at ${x.junction}. Stopping it.`,
      ], v, true);
      this.gap = GAP;
      return;
    }
    this._say('red', [
      (x) => `${x.cs}, through a red at ${x.junction}.`,
      (x) => `${x.cs}, they've run the red at ${x.junction}.`,
      (x) => `${x.cs}, red light, ${x.junction}. Didn't even brake.`,
    // An event, not routine commentary: it is not held back behind "on my
    // way" from a unit that happened to speak first.
    ], v, { cooldown: 18, force: true, low: false });
  }

  /** Off the carriageway, across whatever is there. */
  _offRoad(dt, p) {
    const sim = this.game.sim;
    const off = sim && sim.surfaceAt && sim.surfaceAt(p.position.x, p.position.z) === 0
      && Math.abs(p.forwardSpeed) > 6;
    this.offRoadFor = off ? this.offRoadFor + dt : 0;
    if (this.offRoadFor > 1.2 && this.primary) {
      this._say('offroad', [
        (x) => `${x.cs}, they've left the road.`,
        (x) => `${x.cs}, off-road, across the grass.`,
        (x) => `${x.cs}, gone off the road, following.`,
      ], { cs: this.primary.callsign }, { cooldown: 45 });
    }
  }

  /**
   * True when the police car `o` was the one driving into you. The velocities are a frame after the hit, so the ones from before it
   * are used (Vehicle.hitBefore, kept by takeImpact).
   */
  _theyRammed(p, o) {
    const dx = o.position.x - p.position.x, dz = o.position.z - p.position.z, l = Math.hypot(dx, dz) || 1;
    const now = performance.now(), before = (v) => (v.hitBefore && now - v.hitBeforeAt < 300 ? v.hitBefore : v._prevVel || v.linvel);
    const pv = before(p), ov = before(o);
    const mine = (pv.x * dx + pv.z * dz) / l;
    const theirs = -(ov.x * dx + ov.z * dz) / l;
    return theirs > mine + 1;
  }

  /** The suspect hitting things -- scenery, or the police. */
  _crashes(p) {
    // Only the suspect's hits are the suspect's doing. "If I ram a police car
    // accidentally, when I'm a police car, it will say 'They've just rammed
    // us' ... no, that was me." In a multiplayer game the car the force is
    // after is somebody else's, and the one this machine knows the knocks of
    // is a police car -- so it says nothing.
    if (p.isPolice) return;
    if (!p.lastImpactAt || p.lastImpactAt === this.lastImpactAt) return;
    if (performance.now() - p.lastImpactAt > 200) return;
    this.lastImpactAt = p.lastImpactAt;
    if (p.lastImpact < 5.5) return;

    const d = this.game.dispatcher;
    let rammed = null, rd = 6.5;
    for (const u of d.units) { const k = u.distanceTo(p.position); if (k < rd) { rd = k; rammed = u; } }
    if (rammed) {
      // Who went into whom: each car's speed towards the other just before. Theirs the greater, it was them ramming you, and they do
      // not call it in as you ramming them: "it kept on saying subject just rammed us ... and it was actually them ramming us".
      if (this._theyRammed(p, rammed.vehicle)) return;
      let said;
      if (rammed.vehicle.damage > 0.5) {
        said = this._say('rammed-bad', [
          (x) => `${x.cs}, they've rammed us, car's badly damaged.`,
          (x) => `${x.cs}, big hit, car's in a bad way.`,
        ], { cs: rammed.callsign }, { hot: true, cooldown: 20 });
      } else {
        said = this._say('rammed', [
          (x) => `${x.cs}, they've rammed us!`,
          (x) => `${x.cs}, contact, they've hit me!`,
          (x) => `${x.cs}, deliberate ram, still with them.`,
        ], { cs: rammed.callsign }, { hot: true, cooldown: 20 });
      }
      // Control's warning only after a unit has said it on the net: counted from every knock, it went out before anyone had said
      // they were rammed (radiotalk.js: at 20 s, the first "they've hit me" at 32 s).
      if (said && this.ramAdviseIn === null && !(this.cool['ram-advise'] > 0)) this.ramAdviseIn = RAM_ADVISE_AFTER;
      return;
    }
    if (!this.primary) return;
    if (p.damage > 0.6) {
      this._say('crash-bad', [
        (x) => `${x.cs}, crashed again, they're slowing.`,
        (x) => `${x.cs}, car's badly damaged. Won't be long.`,
      ], { cs: this.primary.callsign }, { cooldown: 25 });
    } else {
      this._say('crash', [
        (x) => `${x.cs}, they've hit something, still mobile.`,
        (x) => `${x.cs}, collision, still going.`,
        (x) => `${x.cs}, clipped something, carrying on.`,
      ], { cs: this.primary.callsign }, { cooldown: 25 });
    }
  }

  /** A police car taken out of the chase. */
  _unitsDown(d) {
    for (const u of d.units) {
      if (!u.vehicle.disabled || this.disabled.has(u)) continue;
      this.disabled.add(u);
      this._say(`down-${u.callsign}`, [
        (x) => `${x.cs}, we're out, car's disabled.`,
        (x) => `${x.cs}, car's done, we're out.`,
        (x) => `${x.cs}, we're immobile, someone take over.`,
      ], { cs: u.callsign }, { hot: true, cooldown: 60 });
      if (this.primary === u) this.primary = null;
      if (this.secondary === u) this.secondary = null;
    }
  }

  /** Losing them, and Control organising the search. */
  _lost(dt, k) {
    if (!this.seenBefore) return;
    if (this.lostFor > 2.5 && !this.lostCalled) {
      // Whoever was primary when they got away -- this.primary is cleared the
      // moment contact goes, so it cannot be used here.
      const v = {
        cs: this.lastPrimary ? this.lastPrimary.callsign : 'Control',
        dir: this._heading(k.velocity), road: this._road(k.position),
      };
      if (this._say('lost', [
        (x) => `${x.cs}, lost visual, last seen ${x.dir}${on(x.road)}.`,
        (x) => `${x.cs}, I've lost them, ${x.dir}.`,
        (x) => `${x.cs}, no longer in sight, ${x.dir}.`,
      ], v, { hot: true, force: true, cooldown: 10 })) {
        this.lostCalled = true;
      }
    }
    if (this.lostFor > 8 && !this.controlLostCalled) {
      const road = this._road(k.position);
      if (this._say('search', [
        (x) => `Control, all units, last seen${x.road ? ' ' + x.road : ' in your area'}. Search the area.`,
        (x) => `Control, all units, search around${x.road ? ' ' + x.road.replace(/^on /, '') : ' the last location'}.`,
        () => 'Control, all units, set up a search.',
      ], { road }, { hot: true, cooldown: 15 })) {
        this.controlLostCalled = true;
        this.searchTimer = 0;
      }
    }
    if (this.controlLostCalled) {
      this.searchTimer += dt;
      if (this.answerIn !== null) {
        this.answerIn -= dt;
        if (this.answerIn <= 0) { this.answerIn = null; this._answer(k); }
      }
      if (this.searchTimer > 35) {
        this.searchTimer = 0;
        const said = this._say('searching', [
          'Control, any units, anything on that vehicle?',
          'Control, nothing further. Keep looking.',
          'Control, widen the search.',
          'Control, check car parks and alleys.',
          'Control, update on the search please.',
          'Control, nothing on cameras either.',
        ], {}, { cooldown: 30 });
        // The two that are questions get an answer.
        if (said && !window.__oldNoAnswer && /\?$|update on the search/.test(this.game.lastLine || '')) this.answerIn = ANSWER_AFTER;
      }
    }
    this.primary = null;
    this.secondary = null;
  }

  /**
   * A unit answers Control, and goes where it says. "Control goes, is there any update on the search? And then there's just silence. The
   * unit should go ... still nothing, Control. We'll check, and then say a place name, and ... send at least one unit over there."
   */
  _answer(k) {
    const g = this.game, d = g.dispatcher;
    const free = d.units.filter((u) => !u.human && u.vehicle && !u.vehicle.disabled && (u.role === ROLE.SEARCH || u.role === ROLE.RESPOND) && !u._sentTo);
    if (!free.length) return;
    // Somewhere with a name, not the road they lost you on: a named part of the map now and then, else a road.
    const here = this._road(k.position), map = g.world && g.world.__map;
    let to = null;
    for (let i = 0; i < 14 && !to; i++) {
      const a = Math.random() * Math.PI * 2, r = ANSWER_FROM + Math.random() * (ANSWER_TO - ANSWER_FROM);
      const s = g.graph.nearestEdge(k.position.x + Math.cos(a) * r, k.position.z + Math.sin(a) * r, 80);
      if (!s) continue;
      const area = i % 2 === 0 ? areaAt(map, s.x, s.z) : null, road = this._road({ x: s.x, y: 0, z: s.z });
      if (area && area !== areaAt(map, k.position.x, k.position.z)) to = { x: s.x, z: s.z, area };
      else if (road && road !== here && !/alley/i.test(road)) to = { x: s.x, z: s.z, road };
    }
    if (!to) return;
    const far = (u) => dist2(u.position.x, u.position.z, to.x, to.z);
    const u = free.reduce((b, c) => (far(c) < far(b) ? c : b));
    d.sendToLook(u, to);
    const cs = u.callsign;
    g.say('searchAnswer', to.area ? [
      (x) => `${x.cs}, still nothing, Control. We'll check ${x.area}.`,
      (x) => `${x.cs}, no sign of them. Heading over to ${x.area} for a look.`,
      (x) => `${x.cs}, negative, Control. We'll try ${x.area}.`,
    ] : [
      (x) => `${x.cs}, still nothing, Control. We'll have a look ${x.road}.`,
      (x) => `${x.cs}, no sign of them. Moving over to search ${x.road}.`,
      (x) => `${x.cs}, negative, Control. Going to look again ${x.road}.`,
    ], { cs, area: to.area, road: to.road }, false);
  }

  /** Seeing them again after losing them. */
  _regained(k, p) {
    if (this.seenBefore && this.lostFor > 5) {
      const cs = k.spotter && k.spotter.callsign ? k.spotter.callsign
        : (k.spotter === this.game.helicopter ? 'India 99' : 'Control');
      this._say('regained', [
        (x) => `${x.cs}, eyes on! ${x.dir}${on(x.road)}.`,
        (x) => `${x.cs}, got them again, ${x.dir}!`,
        (x) => `${x.cs}, found them! ${x.dir}${on(x.road)}.`,
      ], { cs, dir: this._heading(p.linvel, p.forward), road: this._road(p.position) },
      { hot: true, force: true, cooldown: 10 });
    }
    this.seenBefore = true;
  }

  /** How many police are on it now, from Control, COUNT_AFTER s after the chase starts and after each star. */
  _unitCount(dt, d) {
    if (this.countIn === null) return;
    this.countIn -= dt;
    if (this.countIn > 0) return;
    const n = d.units.filter((u) => u.vehicle && !u.vehicle.disabled && !u.human).length;
    if (n < 2) { this.countIn = null; return; }
    const count = n > 20 ? 'more than twenty' : COUNT_WORDS[n];
    const said = this._say('unit-count', [
      (x) => `Control, ${x.count} units responding.`,
      (x) => `Control, ${x.count} units now in the pursuit.`,
      (x) => `Control, all units, ${x.count} cars committed.`,
    ], { count }, { force: true, low: false, cooldown: 20 });
    if (said || this.countIn < -8) this.countIn = null;
  }

  /**
   * The car's description from Control, a little after the first unit calls it; and when it is seen again in another colour:
   * "suspect may have changed vehicle colour" (GTA 6's police go by your car's description).
   */
  _description(dt, k) {
    const car = this._describe();
    // A boat has no description: "suspect vehicle is the suspect vehicle", and taken to from a car, "resprayed".
    if (this.game.quarry.isBoat) { this.descIn = null; return; }
    if (this.descIn !== null) {
      this.descIn -= dt;
      if (this.descIn > 0) return;
      const said = this._say('describe', [
        (x) => `Control, all units, suspect vehicle is ${x.car}.`,
        (x) => `Control, all units, look out for ${x.car}.`,
      ], { car }, { force: true, low: false, cooldown: 20 });
      if (said) this.describedAs = car;
      if (said || this.descIn < -8) this.descIn = null;
      return;
    }
    if (!k.seen || this.describedAs === null || car === this.describedAs) return;
    if (this._say('respray', [
      (x) => `Control, all units be advised, suspect vehicle has been resprayed. Now ${x.car}.`,
      (x) => `Control, all units, suspect has changed colour. Look out for ${x.car}.`,
    ], { car }, { hot: true, force: true, cooldown: 10 })) this.describedAs = car;
  }

  /** Into a named part of the map (game/areas.js), while they have eyes on: said by air support, or the primary. */
  _area(dt, p, k) {
    const g = this.game, a = areaAt(g.world && g.world.__map, p.position.x, p.position.z);
    // Where the chase starts is not "entering" anywhere.
    if (this.area === undefined) { this.area = a; this.areaCand = a; return; }
    if (a !== this.areaCand) { this.areaCand = a; this.areaFor = 0; return; }
    this.areaFor += dt;
    if (a === this.area || this.areaFor < AREA_SETTLE) return;
    // Nothing to say, or not now: taken as known. A busy net is tried again for a few seconds, not lost (it was).
    if (!a || !k.seen || (this.cool.area || 0) > 0 || this.areaFor > AREA_SETTLE + 8) { this.area = a; return; }
    const h = g.helicopter, v = { area: a, dir: this._heading(p.linvel, p.forward) };
    let said;
    if (h && h.active && h.beamLocked) {
      said = this._say('area-air', [
        (x) => `India 99, suspect entering ${x.area}.`,
        (x) => `India 99, they're heading into ${x.area}, ${x.dir}.`,
      ], v, { hot: true, cooldown: 10 });
    } else if (this.primary) {
      v.cs = this.primary.callsign;
      said = this._say('area-unit', [
        (x) => `${x.cs}, they're entering ${x.area}.`,
        (x) => `${x.cs}, into ${x.area} now, ${x.dir}.`,
        (x) => `${x.cs}, suspect heading into ${x.area}.`,
      ], v, { hot: true, cooldown: 10 });
    }
    if (said) { this.cool.area = AREA_EVERY; this.area = a; } else if (!h || !h.active || !h.beamLocked) { if (!this.primary) this.area = a; }
  }

  /** Control to everyone, a little after a unit says it has been rammed. */
  _ramAdvise(dt) {
    if (this.ramAdviseIn === null) return;
    this.ramAdviseIn -= dt;
    if (this.ramAdviseIn > 0) return;
    const said = this._say('ram-advise', this.rams > 0 ? [
      'Control, all units be advised, suspect has rammed several patrol units. Approach with caution.',
      'Control, all units be advised, subject is still ramming patrol units. Use caution.',
    ] : [
      'Control, all units be advised, subject is driving dangerously and ramming patrol units.',
      'Control, all units be advised, suspect is ramming patrol units. Use caution.',
      'Control, all units, suspect has rammed a patrol unit. Approach with caution.',
    ], {}, { hot: true, force: true, cooldown: RAM_ADVISE_EVERY });
    // Not lost to a busy moment: tried again until it goes, for a few seconds.
    if (said) this.rams++;
    if (said || this.ramAdviseIn < -8) this.ramAdviseIn = null;
  }

  /** Air support commentary, once the aircraft has them in the light: the lock, then where they are every HELI_EVERY s. */
  _helicopter(dt, p) {
    const h = this.game.helicopter;
    if (!h || !h.active) { this.heliLocked = false; return; }
    const v = { dir: this._heading(p.linvel, p.forward), road: this._road(p.position), speed: this._speed(p) };
    if (h.beamLocked) this.heliOutFor = 0;
    if (h.beamLocked && !this.heliLocked) {
      // Only counted as called once it has gone out: it was set first, and a lock on a busy net was never said.
      if (this._say('heli-lock', [
        (x) => `India 99, we have them, ${x.dir}${on(x.road)}. I'll commentate.`,
        (x) => `India 99, eyes on from above, ${x.dir}${on(x.road)}.`,
        (x) => `India 99, vehicle in the light, ${x.dir}.`,
      ], v, { hot: true, force: true, cooldown: 30 }) || (this.cool['heli-lock'] || 0) > 0) {
        this.heliLocked = true;
        this.heliTimer = 0;
      }
      return;
    }
    if (!h.beamLocked) { this._heliLost(dt, p); return; }
    this.heliTimer += dt;
    if (this.heliTimer > HELI_EVERY) {
      if (this._say('heli-run', [
        (x) => `India 99, still with them, ${x.dir}, doing ${x.speed}.`,
        (x) => `India 99, ${x.dir}${on(x.road)}, ground units behind.`,
        (x) => `India 99, doing ${x.speed}, ${x.dir}. Staying with it.`,
        (x) => `India 99, suspect now ${x.dir}${on(x.road)}.`,
        (x) => `India 99, subject ${x.dir}${on(x.road)}, doing ${x.speed}.`,
        (x) => `India 99, update, they're ${x.dir}${on(x.road)}.`,
      ], v, { hot: true, cooldown: HELI_EVERY - 2 })) this.heliTimer = 0;
    }
  }

  /** Air support had the car in the light and has not now: where it was last. */
  _heliLost(dt, p) {
    const h = this.game.helicopter;
    if (!this.heliLocked || !h || !h.active || h.beamLocked) return;
    this.heliOutFor += dt;
    if (this.heliOutFor < HELI_LOST_AFTER) return;
    this.heliLocked = false;
    this._say('heli-lost', [
      (x) => `India 99, lost them, last seen ${x.dir}${on(x.road)}.`,
      (x) => `India 99, they're out of the light, last seen ${x.dir}${on(x.road)}.`,
      (x) => `India 99, lost visual, they were ${x.dir}${on(x.road)}.`,
    ], { dir: this._heading(p.linvel, p.forward), road: this._road(p.position) }, { hot: true, cooldown: 30 });
  }

  /** Pinning the car and moving in, and the car pushing free again. */
  _arrest(dt, heat, d, p) {
    if (heat.bustPinned) {
      this.pinnedFor += dt;
      const near = d.units
        .filter((u) => !u.vehicle.disabled)
        .sort((a, b) => a.distanceTo(p.position) - b.distanceTo(p.position))[0];
      if (near) this.pinUnit = near;
      const cs = near ? near.callsign : 'Control';
      if (this.pinStage === 0 && this.pinnedFor > 0.8) {
        this.pinStage = 1;
        this._say('pin1', [
          (x) => `${x.cs}, they're stopped! Moving in.`,
          (x) => `${x.cs}, stopped, going in!`,
          (x) => `${x.cs}, vehicle pinned, out and on them!`,
        ], { cs }, { hot: true, force: true, cooldown: 20 });
      } else if (this.pinStage === 1 && heat.bustProgress > 0.55) {
        this.pinStage = 2;
        this._say('pin2', [
          (x) => `${x.cs}, blocked in, going to the driver.`,
          (x) => `${x.cs}, going nowhere. At the door.`,
          (x) => `${x.cs}, boxed in, getting the driver out.`,
        ], { cs }, { hot: true, force: true, cooldown: 20 });
      }
    } else {
      if (this.pinStage > 0 && heat.bustTimer <= 0.05) {
        // The unit that had them pinned is the one that saw them get away.
        this._say('pushed', [
          (x) => `${x.cs}, they've pushed free!`,
          (x) => `${x.cs}, they've forced their way out!`,
          (x) => `${x.cs}, they've shoved past us!`,
        ], { cs: this.pinUnit ? this.pinUnit.callsign : 'Control' },
        { hot: true, force: true, cooldown: 20 });
        this.pinStage = 0;
      }
      if (heat.bustTimer <= 0.05) this.pinnedFor = 0;
    }
  }

  /** Called on the arrest itself, before Control stands everybody down. */
  onBusted() {
    const g = this.game, p = g.quarry;
    const near = g.dispatcher.units
      .filter((u) => !u.vehicle.disabled)
      .sort((a, b) => a.distanceTo(p.position) - b.distanceTo(p.position))[0];
    const text = g.phrases.pick('detained', [
      (x) => `${x.cs}, one detained.`,
      (x) => `${x.cs}, driver's in custody.`,
      (x) => `${x.cs}, got them. One in cuffs.`,
    ], { cs: near ? near.callsign : 'Unit 1' });
    g.radio(text, true, { final: true });
  }
}
