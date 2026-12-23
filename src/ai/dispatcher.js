// Pursuit command and control.
//
// This is what separates a police chase from a queue of cars behind you. The
// dispatcher holds the only shared model of where the target is, decides what
// each unit is for, and hands out permission to attempt the risky manoeuvres.
//
// The important idea is the *intercept*: rather than every unit driving at the
// target's current position, the dispatcher expands the road graph forward from
// the target to find every junction they could plausibly reach in the next
// twenty seconds, then asks each free unit whether it can be at one of those
// junctions first. A unit that can gets sent there and told to ignore the
// target completely until it arrives. That is why the police appear in front
// of you rather than behind you.

import * as THREE from 'three';
import { Officer, ROLE } from './officer.js';
import { pitViable, swipeViable, assignBoxSlots, boxClosed, relativeTo } from './tactics.js';
import { hasLineOfSight } from '../physics/world.js';
import { clamp, clamp01, lerp, dist2, damp } from '../util/math.js';

const _eye = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** How long the police keep hunting after losing contact, in seconds. */
export const SEARCH_SECONDS = 60;
/**
 * In a chase of your own, by the level you are at: "on level 1 ... only search for you for like 30 seconds. And level 2 ... 50
 * seconds ... level 3 ... 60 seconds ... level 4 ... 1 minute and 20 seconds ... level 5 ... 2 minutes." (Dispatcher.searchSeconds;
 * the daily and the runner keep SEARCH_SECONDS.)
 */
const SEARCH_BY_TIER = [30, 30, 50, 60, 80, 120];
/** Level six: how much further they see you (the red ring), and the head-on truck's cooldown, s. */
const LOCK_SIGHT = 1.8;
/** You on the water (_shoreWatch): their places for where you will be in this long, s; looked at again this often, s; this far apart, m. */
const SHORE_AHEAD = 6;
const SHORE_EVERY = 2.5;
const SHORE_APART = 70;
/** A unit sent to look somewhere (sendToLook): this long to get there, s; there within this, m; and this long looking round it, s. */
const SENT_FOR = 60;
const SENT_THERE = 45;
const SENT_LOOK = 30;
/** The search's reach (Dispatcher.searchReach): its furthest, m; and in the lockdown, how fast it grows, m/s, and its furthest. */
const SEARCH_REACH_MAX = 600;
const LOCK_REACH_GROW = 8;
const LOCK_REACH_MAX = 1600;
/** The split-up search: grows this fast, m/s, to this far, m; searchers at least this far apart, m. window.__slowSearch: as it was. */
const SEARCH_GROW = 12;
const SEARCH_FAR = 1400;
const SEARCH_APART = 150;
const SEARCH_SLOW = () => typeof window !== 'undefined' && !!window.__slowSearch;
const OLD_SEARCH = () => typeof window !== 'undefined' && !!window.__oldSearch;
const LOCK_RHINO_EVERY = 12;
/** Five stars and up, in a chase: a unit this far back, m, and out of sight this long, s, is put back in ahead; one every BEHIND_GAP s. */
const BEHIND_FAR = 400;
/** Searching: a unit this near where they last had you (or within the search's reach and 150 m) is not retired for being far, m. */
const SEARCH_KEEP = 450;
/** A patrol car further than this from everybody is taken off, out of sight, and another put on its beat nearer (Game.spawnPatrol), m. */
const PATROL_KEEP = 1700;
/** Searching, with you this far from where they last had you, m: new units are put at the search (Game.spawnPoliceAt). */
const SEARCH_SPAWN_FAR = 350;
const BEHIND_FOR = 4;
const BEHIND_GAP = 0.25;
/** And put in where you can see, only this far off or more, m (Game.spawnPoliceAhead's seenPast). */
const AHEAD_SEEN_PAST = 280;
/** Past this, m, in a clear line is not in view for that: across open fields a car 900 m back was "seen" and never went. */
const BEHIND_SEEN = 500;
/** And past this, m, whichever side of you: going round a bend, one across the curve flicked between behind and ahead. */
const BEHIND_ANY = 600;

/**
 * How long the force keeps a hard fix on you after losing sight. Inside this
 * window they still know exactly where you are; outside it, they only know
 * where you were, and it becomes a search. Regaining sight resets it.
 */
export const TRACK_SECONDS = 3;
/**
 * In a car they have not seen you in (game/known.js disguised, after game/steal.js), how you drive gives you away. "If you act very
 * much like a normal civilian vehicle and be very slow and kind of do everything properly, then they're less likely to recognise you
 * ... I think they should still be able to recognise you, otherwise it feels a little bit too easy ... if you're trying to shoot past
 * them relatively fast and kind of driving a bit off the road and a bit weird ... they engage pursuit of you most of the time."
 * A unit with you in sight within RECOGNISE_RANGE m (fully within RECOGNISE_CLOSE) builds a look at RECOGNISE_CALM a second driving
 * like traffic, up to RECOGNISE_WILD a second at the worst: past RECOGNISE_SLOW to RECOGNISE_FAST m/s (30 to 60 mph), on the grass,
 * sliding, or just hit something. RECOGNISE_FOR of look and it is you. It drains at RECOGNISE_DRAIN a second out of their sight.
 * Calm, right beside one: 37 s. Flat out past one: 1.5 s. Hitting a police car: at once (Game._checkProvocation).
 */
export const RECOGNISE_RANGE = 70;
export const RECOGNISE_CLOSE = 20;
export const RECOGNISE_FOR = 3;
export const RECOGNISE_CALM = 0.08;
export const RECOGNISE_WILD = 2;
export const RECOGNISE_SLOW = 30 * 0.44704;
export const RECOGNISE_FAST = 60 * 0.44704;
const RECOGNISE_DRAIN = 0.5;
/**
 * Right beside them it is quicker, however you drive: "a police car parked 7 m from you took 37 seconds to realise it was you ...
 * Make them recognise you much faster when they're that close" -- yes. Within RECOGNISE_NEAR m the calm rate is RECOGNISE_NEAR_CALM
 * (3 s of look in about 7 s), down to RECOGNISE_CALM by RECOGNISE_CLOSE.
 */
const RECOGNISE_NEAR = 10;
const RECOGNISE_NEAR_CALM = 0.43;
/**
 * Air support, which could never tell a car you took from any other: driven like the getaway car (Game.wild past RECOGNISE_AIR_WILD)
 * under it while it has you in sight, a look at RECOGNISE_WILD times that; driven calmly, still nothing. "Let it recognise you when
 * you drive like the getaway car (fast, sliding, crashing) while it's watching?" -- yes.
 */
const RECOGNISE_AIR_WILD = 0.5;
const AIR_CALLSIGN = 'India 99';

/**
 * How long they keep driving at your last known position before admitting they
 * have lost you and starting to search properly. Much shorter than the search
 * itself -- otherwise every unit converges on a spot you left half a minute ago
 * and mills about there.
 */
const LOST_CONTACT_SECONDS = 5;
/** The unit that follows your road once you are lost: how near counts as there, how far each leg runs, how far in all. See _trail. */
const TRAIL_ARRIVE = 40;
const TRAIL_STEP = 250;
const TRAIL_MAX = 1200;

/**
 * A player pilot's report counts as eyes on the car for this long after it
 * arrives -- the reports come every 0.25 s (flyheli REPORT_EVERY), so this
 * covers one dropped. And the "spotter" it stands for: the commentary reads a
 * callsign off whoever saw the car, and the dangerous-driving rule asks how far
 * they are from it, which a report does not say, so it is never close enough
 * to be the witness that starts a chase -- the aircraft feeds a chase, it does
 * not open one (see Game.applyMark).
 */
const AIR_MARK_HOLD = 0.6;

/** Seconds between rolling blocks in the daily challenge, against 14 in an ordinary chase. */
const DAILY_BLOCK_EVERY = 4;
/** In the daily challenge: seconds between head-on vans (30 otherwise), and between any two things that come at you (CONTACT_GAP). */
const DAILY_RHINO_EVERY = 12;
const DAILY_CONTACT_GAP = 3;
/** Seconds on one heading before a rolling block is put down ahead. */
const BLOCK_COMMIT = 2;

/** Afloat with their boats after you, all of them see this much further. */
const SEA_SIGHT = 1.6;
const AIR_REPORT = { callsign: 'India 99', distanceTo: () => Infinity };

/**
 * How close a unit has to be to the last known position before it stops
 * driving to it and starts searching around it, in metres.
 *
 * Far enough out that the drive in is done at pursuit pace, close enough that
 * "searching" means searching the area the car was lost in rather than the
 * road three streets away. See the lost-contact branch in _assignRoles.
 */
const SEARCH_FROM = 90;

/**
 * How many cars the pursuit may have on the board at once, however they got
 * there.
 *
 * The tier budget below says how many are *sent*; a chase collects cars beyond
 * it, because every roadblock the player beats releases its crews into the
 * pursuit. Trimming those straight back down to the tier budget left the chase
 * looking thin -- "there's almost too few units now" -- so the pack is allowed
 * to build up to this, and only past it does the car furthest away drop off.
 *
 * Eighteen read well for a long time, and was the board's own hard limit back
 * when that number was chosen. Thirty is what it holds now, asked for in those
 * words -- "increase the cap limit of police officers ... at the moment it's
 * 18, change it to like 30". Raising this alone would have changed nothing,
 * twice over: the ceiling below is the *tier* budget plus three, so five stars
 * also had to be allowed to send enough cars to reach it, and MAX_VEHICLES in
 * main.js had to grow to hold them -- at 24 the board ran out at about twenty
 * police and then refused to build roadblocks.
 */
export const PACK_CAP = 25;

/** How many units of each role a given heat tier is allowed to run. */
const TIER = [
  // Tier 0 still fields ambient patrols -- somebody has to notice you.
  { units: 3, pursue: 0, intercept: 0, pit: false, box: false },
  { units: 2, pursue: 2, intercept: 0, pit: false, box: false },
  { units: 4, pursue: 2, intercept: 1, pit: false, box: false },
  { units: 7, pursue: 3, intercept: 3, pit: true,  box: false },
  // The top two tiers grew with PACK_CAP: tier five sends 27 so that the
  // ceiling below -- sent plus three for the crews off beaten roadblocks --
  // lands on 30, and tier four sits between so five stars is still a step up
  // rather than a cliff from eleven cars to thirty.
  //
  // The role budgets grew with them on purpose. A unit with no role falls back
  // to RESPOND, which drives at the last known position; with 27 cars and the
  // old 5 pursue / 6 intercept, sixteen of them would have been driving at the
  // same point in a queue. Keeping roughly three quarters of the pack assigned
  // -- as 11 of 15 did -- is what spreads them over the junctions instead.
  { units: 14, pursue: 5, intercept: 5, pit: true, box: true },
  // Down from 27 when the cap went from 30 to 25 to make room for traffic:
  // "make the cap of police cars 25, so that maybe we have five more normal
  // cars on the road" (game/traffic.js).
  { units: 22, pursue: 7, intercept: 10, pit: true, box: true },
];

/**
 * The same after a person, in an ordinary chase. "I want to make the wanted levels higher up feel really hard and feel more intentional
 * instead of ... just chuck more units at them": fewer of them at four and five, and more of what they do (CONTACT_GAPS). Nobody
 * lying in wait at two, where nobody is to touch you; and no box ("there's no point trying to make it into a box because that's just way too hard").
 * The computer's own getaway car and the daily challenge are as they were.
 */
const PERSON_TIER = [
  { units: 3, pursue: 0, intercept: 0, pit: false, box: false },
  { units: 2, pursue: 2, intercept: 0, pit: false, box: false },
  { units: 4, pursue: 4, intercept: 0, pit: false, box: false },
  { units: 6, pursue: 4, intercept: 2, pit: true, box: false },
  { units: 10, pursue: 6, intercept: 3, pit: true, box: false },
  { units: 15, pursue: 8, intercept: 6, pit: true, box: false },
];
/** Seconds between any two things that come at you, by star, after a person; and between one unit's go and the next's. */
const CONTACT_GAPS = [9, 9, 9, 10, 6, 3.5];
const PIT_GAPS = [3, 3, 3, 6, 3.5, 2];
/** Above this, m/s, a swipe rather than a PIT as a rule. */
const SWIPE_ABOVE = 16;
/** The short daily challenge (game/daily.js SHORT_FROM): five cars, nothing put across the road, something at you every this many s. */
const SHORT_DAILY = { units: 5, pursue: 4, intercept: 1, pit: true, box: false };
const SHORT_CONTACT_GAP = 7;
/** A unit that has got less than this far, m, for 14 s, more than 200 m from anyone, is taken off (Dispatcher.update). */
const STRAND_MOVED = 6;
/** Wrecks near you: this many left lying about, each for this long at least, s; cleared no nearer than this, m (Dispatcher._clearWrecks). */
const WRECKS_KEPT = 4, WRECK_STAYS = 15, WRECK_NEAR = 45;
/**
 * After a person, from three stars: a car out of a side road ahead every CUT_EVERY s (by star), and from four a stinger thrown out behind a
 * unit that is ahead of you, every STINGER_EVERY s. "1, 2, 8": cut off from side roads, the radio saying where, and stingers from cars.
 */
const CUT_EVERY = [0, 0, 22, 16, 11, 8];
const STINGER_EVERY = 18;
/** A stinger run (_stingerRun): out to the side to come past, m; how far in front to get, m; the least gap it is thrown at, m; given up after, s. */
const STINGER_PASS_LAT = 3.6, STINGER_PASS_AHEAD = 14, STINGER_LEAD = 52, STINGER_GAP = 40, STINGER_GIVE_UP = 25;
/** How long a car cutting them off is left to it, s. */
const CUT_HOLD = 14;

/**
 * Seconds between any two things that come at the player -- a PIT, a rolling
 * block, the van. See Dispatcher.contactCooldown.
 */
const CONTACT_GAP = 9;

/** Further than this from the suspect, the player and the camera, m, units think every other frame, if a frame is shorter than this, s. */
const THINK_FAR = 100, THINK_DT = 0.034;

export class Dispatcher {
  /** Seconds between any two things that come at the player: shorter in the daily challenge. */
  get contactGap() { return this.game.daily ? (this.game.daily.short ? SHORT_CONTACT_GAP : DAILY_CONTACT_GAP) : this.person ? CONTACT_GAPS[this.tier] : CONTACT_GAP; }

  /** After somebody playing, in an ordinary chase: see PERSON_TIER. */
  /** How long they hunt for you once they have lost you, s: by your level in a chase of your own (SEARCH_BY_TIER). */
  get searchSeconds() {
    if (this.lockdown) return Infinity;
    if (!this.person) return SEARCH_SECONDS;
    const h = this.game.heat;
    return SEARCH_BY_TIER[Math.max(0, Math.min(SEARCH_BY_TIER.length - 1, h ? h.tier : 0))];
  }

  /**
   * How far from where they lost you the search reaches by now, m: near at first, wider as you have had time to drive off. "They
   * just keep searching around the same area ... They need to be really split up ... especially at this one level, they have such
   * large ... field of view ... So they can really split off quite a lot more and just drive around in the countryside in general."
   * It stopped at 320 m; now SEARCH_REACH_MAX, and in the lockdown faster and as far as LOCK_REACH_MAX.
   */
  get searchReach() {
    const t = this.knowledge.timeSinceSeen || 0;
    // The rig's way to the old search (tests/searchspread.js): 320 m at most, searchers turned back past SEARCH_FROM.
    if (OLD_SEARCH()) return Math.min(320, Math.max(90, 80 + t * 4));
    if (this.lockdown) return Math.min(LOCK_REACH_MAX, 120 + t * LOCK_REACH_GROW);
    // "They should almost just kind of completely split off into loads of different roads and just zoom off ... and kind of just go
    // all over the map, even off-road." Out faster and further: SEARCH_GROW m/s to SEARCH_FAR (was 4 m/s to SEARCH_REACH_MAX).
    if (!SEARCH_SLOW()) return Math.min(SEARCH_FAR, Math.max(150, 120 + t * SEARCH_GROW));
    return Math.min(SEARCH_REACH_MAX, Math.max(90, 80 + t * 4));
  }

  /** Searchers this far apart at least, m: about what each of them can see; further apart since they split up (SEARCH_APART). */
  get searchSpacing() {
    const base = SEARCH_SLOW() ? 70 : SEARCH_APART;
    return this.lockdown && !OLD_SEARCH() ? base * LOCK_SIGHT : base;
  }

  /** Level six (game/lockdown.js). */
  get lockdown() { return !!(this.game.heat && this.game.heat.lockdown); }

  get person() { return !this.game.daily && !this.game.runner; }

  /** How many units of each role, at a wanted level. */
  _rules(tier = this.tier) {
    // The short daily: SHORT_UNITS police at most, after you and none waiting (game/daily.js).
    if (this.game.daily && this.game.daily.short && tier > 0) return SHORT_DAILY;
    // Level six: as many as the machine will run (Game.lockUnits), most of them after you or getting ahead of you.
    if (this.lockdown && tier > 0) {
      const n = this.game.lockUnits;
      return { units: n, pursue: Math.round(n * 0.35), intercept: Math.round(n * 0.35), pit: true, box: false };
    }
    return (this.person ? PERSON_TIER : TIER)[tier];
  }

  constructor(game) {
    this.game = game;
    this.units = [];

    this.knowledge = {
      seen: false,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      confidence: 0,
      timeSinceSeen: 999,
      spotter: null,
    };

    this.clock = 0;            // seconds of game time, for rate-limiting radio calls
    this.roleTimer = 0;
    this.interceptTimer = 0;
    this.spawnTimer = 0;
    this.trimTimer = 0;
    this.pitCooldown = 0;
    this.blockCooldown = 0;
    /**
     * Shared by every tactic that puts a car in the player's way -- the PIT,
     * the rolling block and the van. They each had their own timer and nothing
     * held them apart, so a block could arrive and the van two seconds behind
     * it: "the police car would appear and try to ram me, and then literally
     * two seconds afterwards the van will also appear and try to ram me."
     * Each one is supposed to be a thing that happens to you, and three at
     * once is just noise.
     */
    this.contactCooldown = 0;
    this.blockUnit = null;
    // The other cars of a rolling roadblock -- see Game.spawnBlockMates.
    this.blockMates = [];
    this.rhinoCooldown = 25;
    this.rhinoUnit = null;
    // How long the car has been going the same way, for the head-on van: it
    // only works on a road the driver is committed to.
    this.straightFor = 0;
    this._courseX = 0;
    this._courseZ = 0;
    this.activePit = null;
    this.boxAssignment = null;
    this.boxTightness = 0;
    this.boxTimer = 0;
    this.boxCooldown = 0;
    this.claimedNodes = new Set();
    this.lastReport = '';

    // How often this driver goes straight on at a junction, learned from what
    // the police have watched them do (see _learnHabits). Starts at a typical
    // fleeing driver's and feeds RoadGraph.predict.
    this.straightShare = 0.65;
    // Junctions less likely than this are not worth sending a car to. Measured
    // with tests/intercept.js: 0.08 made the intercepts right a third of the
    // time but sent so few that no more of them came off; 0.03 is right a
    // fifth of the time -- twice the old solver -- and sends enough to meet the
    // car at more junctions.
    this.interceptMinProb = 0.03;
    // How long a hard fix survives losing sight, and how much of the sighting
    // range is left once it has gone. Fields rather than the constants they
    // start from, so tests/force.js can sweep them in one page session -- see
    // the note on the doom loop in _updateKnowledge.
    // Why units end up on RESPOND rather than cutting the target off. Counted
    // because RESPOND running at two thirds of the force, when the five-star
    // rules budget it a quarter, says the intercept solver is failing and not
    // that it was not wanted. See tests/force.js.
    this.interceptStats = {
      solved: 0, late: 0, noShortlist: 0, noMargin: 0, overLimit: 0, candidates: 0,
    };
    // Whether a car can be put in front of the target at all -- see
    // tests/force.js. Counted because the whole of the force's answer to being
    // outrun is to get something ahead, and 'ahead' is worked out along the
    // road network.
    this.blockStats = { tried: 0, placed: 0, tier: 0, unseen: 0, busy: 0, cooling: 0, contact: 0, slow: 0, abreast: 0 };
    // How containment went: how often it was called, how many ways out it found
    // and how many of them had a unit sent, summed over calls. See tests/force.js.
    this.containStats = { calls: 0, exits: 0, covered: 0, ring: 0 };

    // The shape of the intercept window: how soon and how far ahead a junction
    // is worth predicting, how much time a unit may have in hand when it gets
    // there, how late it may be and still be sent, and how many units may be on
    // the job at once.
    //
    // All five are fields rather than constants because all five look like the
    // bug and none of them is. Against a car doing 110 km/h through a town the
    // solver turns a unit down for want of margin 114 to 226 times for each one
    // it places, two thirds of the force falls through to RESPOND, and nobody is
    // ever in front -- so the window is the obvious thing to widen. Measured on
    // eight routes of tests/force.js, every way of widening or narrowing it came
    // back neutral or worse: a 45 s horizon with 32 s of margin, letting a unit
    // take a junction it will reach up to 9 s late, ranking the shortlist by
    // what the unit could nearly make instead of by distance, four more
    // interceptors (which does take over-limit refusals to zero and changes the
    // outcome not at all), and a narrow 3-to-12 s window, which is much worse.
    //
    // What they all miss is in the rig's other number: the car goes past 11% of
    // the junctions units are sent to. The margin arithmetic is sound and the
    // predictions it works from are not, because this all comes from
    // RoadGraph.predict walking the road network and a car cutting through
    // gardens is not on it. Nor is feeding that a slower, truer rate of progress
    // the answer -- net displacement over fifteen seconds of weaving is only
    // 0.21 to 0.47 of the distance actually driven, so every junction comes out
    // over twice too far up the road, and correcting for it moved accuracy 11%
    // to 9%. Adding candidates from a cone ahead of the car rather than along
    // the roads was worse still, 5%, for the same reason the helicopter is
    // better off circling the last sighting than running on down the last
    // heading: a weaving car does not go where it is pointing.
    //
    // So interception is not what is failing the force in a built-up area. Where
    // the car will be fifteen seconds from now is genuinely not knowable to
    // within a junction, and what closed the gap instead was giving a unit a
    // long way back the grip to cover ground -- see Officer._updateAssist.
    this.interceptHorizon = 24;
    this.interceptEtaMin = 4.5;
    this.interceptMarginMax = 15;
    this.interceptMarginMin = 1.2;
    this.interceptLimitBonus = 0;
    this.trackSeconds = TRACK_SECONDS;
    this.lostSightScale = 1;
    this._junction = null;
  }

  get tier() { return this.game.heat.tier; }
  get rules() { return this._rules(clamp(this.tier, 0, 5)); }

  // =================================================================== update

  update(dt, target) {
    this.clock += dt;
    this.pitCooldown -= dt;
    this.blockCooldown -= dt;
    this.rhinoCooldown -= dt;
    this.contactCooldown -= dt;
    this._trackCourse(dt, target);
    this._updateKnowledge(dt, target);
    this._learnHabits(target);
    this._manageRoster(dt, target);

    // How long the car has been off the roads, as far as the force knows --
    // (it was the trigger for containment, which is gone).
    const sim = this.game.sim;
    const kp = this.knowledge.position;
    const offRoad = sim && sim.surfaceAt && sim.surfaceAt(kp.x, kp.z) !== 1;
    this.offRoadFor = offRoad ? (this.offRoadFor || 0) + dt : Math.max(0, (this.offRoadFor || 0) - dt * 2);

    this.roleTimer -= dt;
    this._dtSince = (this._dtSince || 0) + dt;
    this.interceptTimer -= dt;
    if (this.roleTimer <= 0) {
      this.roleTimer = 0.25;
      this._dtNow = this._dtSince;
      this._dtSince = 0;
      this._assignRoles(target);
    }
    this._updateBox(dt, target);

    // A long way from whoever they are after, they think every other frame, the controls held between: two dozen of them were
    // 6 ms of a frame at five stars. Not at a frame rate where that would be seldom.
    this._thinkNo = (this._thinkNo || 0) + 1;
    const p = this.game.player.position, c = this.game.camera.position;
    for (const u of this.units) {
      const q = u.position;
      if (dt < THINK_DT && !window.__noHalf && !u.human && Math.hypot(q.x - p.x, q.z - p.z) > THINK_FAR && Math.hypot(q.x - c.x, q.z - c.z) > THINK_FAR
        && (!target || Math.hypot(q.x - target.position.x, q.z - target.position.z) > THINK_FAR)) {
        u._owed = (u._owed || 0) + dt;
        if ((this._thinkNo + u.vehicle.id) & 1) continue;
        u.update(u._owed, target);
      } else u.update(dt + (u._owed || 0), target);
      u._owed = 0;
    }
  }

  // ------------------------------------------------------------- perception

  _updateKnowledge(dt, target) {
    const k = this.knowledge;

    // Holding a car you are already following is easy; picking a specific car
    // out of a city you have lost it in is not. The reacquire range is much
    // shorter than the tracking range, and shorter again if the target has
    // slowed right down and is keeping its head down.
    //
    // The line between the two is the tracking window itself, and nothing
    // else: while the bar on the screen is still draining they have a hard fix
    // on the car and everything behaves that way. It used to break at 1.5 s
    // with the bar running for 3, so the force quietly downgraded itself to a
    // search halfway through -- "it shows that they're searching, but they
    // still need to be in full pursuit of me... not searching until that timer
    // runs out."
    const hasContact = k.timeSinceSeen < this.trackSeconds;
    // Searching units get 20% more range than a plain reacquire, and look all
    // the way round rather than through a forward cone -- a crew hunting for a
    // car is scanning every direction, not staring out of the windscreen.
    // Steeper with the wanted level than it used to be. The old 120 + 22/tier
    // gave a single first-star patrol car 142 m of vision, which is most of a
    // city block in every direction and far too much for one car that has just
    // been told to look out for you. Same 230 m at five stars, so the top of
    // the range is unchanged.
    let sightRange = hasContact
      ? 70 + this.tier * 32
      : (55 + this.tier * 10) * 1.2 * this.lostSightScale;
    if (!hasContact && target.speed < 5) sightRange *= 0.6;
    // Level six: "make the area that they can actually see you around like quite a lot bigger ... the red circle".
    if (this.lockdown) sightRange *= LOCK_SIGHT;

    // Across open water there is nothing in the way, and they see further.
    const crews = this.game.boats && target === this.game.player ? this.game.boats.lookouts : [];
    if (crews.length) sightRange *= SEA_SIGHT;

    // Published for the HUD, which draws it as the detection ring. Taken from
    // the same variable the perception test uses rather than recomputed, so the
    // circle can never drift away from the rule it is drawing.
    this.sightRange = sightRange;
    this.inContact = hasContact;

    let spotter = null;
    let best = Infinity;
    const map = this.game.world && this.game.world.__map;
    // Not the car they saw you in (game/steal.js): see below.
    const known = this.game.known;
    const disguised = !!(known && known.disguised && target === this.game.player);
    let lookBy = null, lookRate = 0;
    const wild = disguised ? this._suspicion(target) : 0;

    // Cars chasing a civilian are off this board but not blind: "if the police cars
    // are in pursuit of a traffic vehicle, they cannot get in a pursuit with you."
    // Past one at 110 km/h, nothing at all (tests/busycop.js).
    const busy = this.game.suspects ? this.game.suspects.units() : [];
    for (const u of busy.length || crews.length ? this.units.concat(busy, crews) : this.units) {
      if (u.disabled) continue;
      const d = u.distanceTo(target.position);
      if (d > sightRange || d > best) continue;

      // No field-of-view cone at all. There used to be one that blanked
      // anything more than about 124 degrees off the nose, which meant a car
      // sitting directly behind a police unit was completely invisible to it --
      // and dropping in behind them is the most natural thing in the world to
      // do in a chase. A crew has mirrors, a passenger, and a radio; the thing
      // that actually stops them seeing you is a building, and that is the line
      // of sight test below.

      _eye.copy(u.vehicle.position); _eye.y += 1.1;
      _tgt.copy(target.position); _tgt.y += 0.8;
      if (!hasLineOfSight(this.game.world, _eye, _tgt, 1.5)) continue;
      if (map && map.earthBetween && !window.__noMineRun && map.earthBetween(_eye, _tgt)) continue;

      // Seen, but in a car they do not know: a look, quicker the nearer and the stranger the driving (RECOGNISE_*).
      if (disguised) {
        if (d < RECOGNISE_RANGE) {
          const near = d < RECOGNISE_CLOSE ? 1 : 1 - (d - RECOGNISE_CLOSE) / (RECOGNISE_RANGE - RECOGNISE_CLOSE);
          const calm = d < RECOGNISE_NEAR ? RECOGNISE_NEAR_CALM : d < RECOGNISE_CLOSE
            ? RECOGNISE_NEAR_CALM + (RECOGNISE_CALM - RECOGNISE_NEAR_CALM) * (d - RECOGNISE_NEAR) / (RECOGNISE_CLOSE - RECOGNISE_NEAR) : RECOGNISE_CALM;
          const rate = near * (calm + wild * (RECOGNISE_WILD - calm));
          if (rate > lookRate) { lookRate = rate; lookBy = u; }
        }
        continue;
      }

      spotter = u;
      best = d;
    }
    // Air support sees over the rooftops. It is a spotter like any other, but
    // exempt from the line-of-sight test above -- looking down is the whole
    // reason it is up there. Ducking behind a building stops working while it
    // is overhead; outrunning it still does, because it has a range like
    // everything else.
    const heli = this.game.helicopter;
    if (disguised && wild > RECOGNISE_AIR_WILD && heli && heli.canSee(target) && wild * RECOGNISE_WILD > lookRate) {
      lookRate = wild * RECOGNISE_WILD;
      lookBy = heli;
    }
    // Who has you in sight this frame in a car they do not know, for a swap they watch (game/steal.js).
    this.lookBy = disguised ? lookBy : null;
    if (disguised) {
      this.recogniseLook = lookBy ? (this.recogniseLook || 0) + lookRate * dt : Math.max(0, (this.recogniseLook || 0) - dt * RECOGNISE_DRAIN);
      if (lookBy && this.recogniseLook >= RECOGNISE_FOR) { this.recognise(lookBy); spotter = lookBy; }
    } else this.recogniseLook = 0;

    // Air support has no better look at a car it does not know than a unit has: from up there, one car is like another.
    if (!spotter && !disguised && heli && heli.canSee(target)) spotter = heli;

    // A player flying air support is seeing the car too, and says so four times
    // a second (Game.applyMark). Between reports this pass found nobody, set
    // `seen` false and started the tracking clock, and the next report zeroed
    // it again -- so the escapee's screen flashed TRACKING and refilled the bar
    // the whole time the pilot had them: "it keeps on saying tracking ... it
    // shouldn't be constantly there, because I can see him using the
    // helicopter's line of sight system." A report younger than AIR_MARK_HOLD
    // now counts as eyes on, which outlasts one lost packet; when the pilot
    // loses them the reports stop, and tracking and then the search follow as
    // they do for anyone else.
    if (!spotter && this.markedAt !== undefined
      && (this.game.clock || 0) - this.markedAt < AIR_MARK_HOLD) {
      spotter = AIR_REPORT;
    }

    if (spotter) {
      k.seen = true;
      k.spotter = spotter;
      k.position.copy(target.position);
      k.velocity.copy(target.linvel);
      k.timeSinceSeen = 0;
      k.confidence = 1;
    } else {
      k.seen = false;
      k.timeSinceSeen += dt;
      // A police boat still on its way out to you: they have not lost you yet (game/boats.js).
      if (this.game.boats && this.game.boats.coming) k.timeSinceSeen = Math.min(k.timeSinceSeen, this.trackSeconds + 0.1);
      // Breaking line of sight does not lose you instantly. For TRACK_SECONDS
      // they still know exactly where you are -- radio, other units, a good
      // guess at where that road goes -- and only then does it become a
      // search. Ducking behind one building is not an escape; staying out of
      // sight is.
      // Which way you are going, too, not only where: the unit sent on down
      // your road when they lose you (_trail) reads it. "When it says tracking
      // and then it stops saying tracking ... that's when they should look at
      // my current trajectory." The heading used to be the one from the last
      // sighting, so a car that turned out of sight was predicted down the
      // road it had left.
      if (k.timeSinceSeen < this.trackSeconds) {
        k.position.copy(target.position);
        k.velocity.copy(target.linvel);
      }
      k.confidence = clamp01(1 - k.timeSinceSeen / this.searchSeconds);
    }
  }

  /**
   * Learn how this driver takes junctions.
   *
   * Only from what the police can see: the heading going into a junction
   * against the heading coming out, straight on or not, folded into a running
   * share that weighs the last five or so junctions most. Somebody who throws
   * the car down every side road gets intercepts spread across the side
   * roads; somebody who stays on the main road finds cars waiting on it.
   */
  _learnHabits(target) {
    const k = this.knowledge;
    const sp = target.speed;
    if (!k.seen || sp < 5) return;
    const g = this.game.graph;
    const x = target.position.x, z = target.position.z;
    const vx = target.linvel.x / sp, vz = target.linvel.z / sp;
    const j = this._junction;
    if (j) {
      if (Math.hypot(j.x - x, j.z - z) > 20) {
        const straight = j.hx * vx + j.hz * vz > 0.82 ? 1 : 0;
        this.straightShare = this.straightShare * 0.8 + straight * 0.2;
        this._junction = null;
      }
      return;
    }
    const snap = g.nearestEdge(x, z, 30);
    if (!snap) return;
    for (const id of [snap.edge.a, snap.edge.b]) {
      const n = g.nodes[id];
      if (g.roadDegree(n) >= 3 && Math.hypot(n.x - x, n.z - z) < 12) {
        this._junction = { x: n.x, z: n.z, hx: vx, hz: vz };
        return;
      }
    }
  }

  // ------------------------------------------------------------- unit roster

  /** They think you are down the old mine (ai/minerun.js). */
  _mineWord() { return this.tier > 0 && !!(this.game.mineRun && this.game.mineRun.word && !this.game.mineRun.word.out); }

  _manageRoster(dt, target) {
    this.spawnTimer -= dt;
    this.trimTimer -= dt;
    const want = this.rules.units;
    // Cars manning a roadblock do not count against the pursuit's budget, and
    // are not the roster's to retire. They are standing in a road on purpose;
    // counting them as active pursuers would quietly starve the chase of the
    // cars that are actually chasing.
    // Human-driven police cars in a multiplayer game are units for counting,
    // sirens and the arrest, but they take no orders: see RemoteUnit in main.js.
    const alive = this.units.filter((u) => !u.human && !u.vehicle.disabled && u.role !== ROLE.HOLD);

    if (alive.length < want && this.spawnTimer <= 0) {
      this.spawnTimer = this.lockdown ? 0.5 : 1.6;
      // Five stars and up, in a chase: up the road ahead of you first (Game.spawnPoliceAhead, 90-420 m on, going your way), for
      // the same reason the left-behind are moved there (below). Anywhere 210-700 m off, a lockdown's fresh cars were most of the
      // 23 of its 50 that sat over 600 m away. tests/edgechase.js.
      const ahead = this.tier >= 5 && this.knowledge.seen && !this._mineWord() && this.game.carCount() < this.game.vehicleLimit - 4
        && !window.__noRespawn ? this.game.spawnPoliceAhead(target, this.tier, { seenPast: AHEAD_SEEN_PAST }) : null;
      // Searching, and you are far from where they think you are: the new car comes to the search, not to you (Game.spawnPoliceNearPoint).
      const k = this.knowledge, lost = this.tier > 0 && !k.seen && k.timeSinceSeen >= this.trackSeconds && !window.__oldSearchSpawn;
      const there = !ahead && lost && dist2(k.position.x, k.position.z, target.position.x, target.position.z) > SEARCH_SPAWN_FAR
        ? this.game.spawnPoliceNearPoint(k.position, this.tier) : null;
      // Nobody wanted: on its beat somewhere in the world, not round you (Game.spawnPatrol).
      // Down the old mine: to a mouth of it, not onto the road over your head (ai/minerun.js).
      const mouth = this._mineWord() ? this.game.mineRun.spawnBy() : null;
      const u = (mouth && this.game.spawnPoliceNearPoint(mouth, this.tier, 900)) || ahead || there || (this.tier === 0 && !window.__oldPatrolSpawn ? this.game.spawnPatrol(alive) : this.game.spawnPoliceNear(target.position, this.tier));
      if (u) {
        this.units.push(u);
        // A car joining the ambient patrol is not responding to anything --
        // there is nothing to respond to -- so it just comes on duty. Only once
        // there is a chase does a new car say it is on its way.
        const vars = { cs: u.callsign, dir: this._bearingWord(u.position, target.position) };
        if (this.tier === 0) {
          this.game.say('onduty', [
            (v) => `${v.cs}, show me on duty.`,
            (v) => `${v.cs}, on patrol.`,
            (v) => `${v.cs}, starting patrol.`,
            (v) => `${v.cs}, on duty, available.`,
            (v) => `${v.cs}, back on patrol.`,
          ], vars, false, { low: true, every: 40 });
        } else if (u.vehicle.specKey === 'interceptor' || u.vehicle.specKey === 'van' || u.vehicle.specKey === 'suv' || u.vehicle.specKey === 'cruiser') {
          // What it is, as it comes on: the fleet is the stars ("I really want to be able to see a kind of difference between these
          // cars"), and now it is heard.
          const lines = {
            interceptor: [
              (v) => `${v.cs}, interceptor joining. Closing fast.`,
              (v) => `${v.cs}, interceptor en route. I'll catch them.`,
              (v) => `${v.cs}, interceptor on the way, ${v.dir}bound. Coming in hot.`,
            ],
            van: [
              (v) => `${v.cs}, van en route. We'll ram them off.`,
              (v) => `${v.cs}, van joining. Brace for contact.`,
            ],
            suv: [
              (v) => `${v.cs}, SUV joining. Nowhere to hide off-road.`,
              (v) => `${v.cs}, SUV en route. We can follow them anywhere.`,
            ],
            cruiser: [
              (v) => `${v.cs}, cruiser joining.`,
              (v) => `${v.cs}, cruiser en route, ${v.dir}bound.`,
            ],
          }[u.vehicle.specKey];
          this.game.say(`joining-${u.vehicle.specKey}`, lines, vars, false, { low: true, every: 20 });
        } else {
          this.game.say('responding', [
            (v) => `${v.cs}, responding.`,
            (v) => `${v.cs}, on my way.`,
            (v) => `${v.cs}, show me attending.`,
            (v) => `${v.cs}, en route.`,
            (v) => `${v.cs}, making my way, ${v.dir}bound.`,
          ], vars, false, { low: true, every: 20 });
        }
      }
    }

    this._clearWrecks(dt);

    // Retire units that are hopelessly out of it, so the roster stays useful.
    // A wreck blocking a side street is fine for a while -- it is a hazard the
    // chase has to deal with -- but a permanently dead unit that the roster
    // still counts as active would quietly starve the pursuit of cars.
    this.behindTimer = (this.behindTimer || 0) - dt;
    const contact = this.knowledge.seen || this.knowledge.timeSinceSeen < this.trackSeconds;
    const searching = this.tier > 0 && !contact && !window.__oldSearchSpawn, kp = this.knowledge.position;
    // As far as the search reaches by now, and a margin: they spread out to look (searchReach).
    const keep = searching ? Math.max(SEARCH_KEEP, this.searchReach + 150) : 0;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      if (u.human) continue;                // somebody else is driving it
      if (u.role === ROLE.HOLD) continue;   // the roadblock owns its own cars
      // Distance from the nearest person, not from the escapee: in a
      // multiplayer game a car 900 m from the suspect can be alongside a
      // police player, and they watched it vanish.
      const d = this.game.watcherDistance(u.vehicle.position);
      // Level six: "literally no police cars despawn". Only a wreck goes.
      // Nor one at the search, however far you have got from it: "I was like super far away from the area ... the only police cars
      // spawned on the closest road to me ... all the police cars at the area they were searching had just despawned."
      const atSearch = searching && dist2(u.vehicle.position.x, u.vehicle.position.z, kp.x, kp.z) < keep;
      // On its way round to a mouth of the old mine, which can be 900 m of mountain from you.
      const toMine = this._mineWord() && this.game.mineRun.jobs.has(u) && d < 1500;
      const far = d > (this.tier === 0 && !window.__oldPatrolSpawn ? PATROL_KEEP : 900) && !this.lockdown && !atSearch && !toMine;

      // Not by its speed: one rocking to and fro against a wall goes over 1 m/s each way and never counted (tests/citychase.js, Wexbury:
      // one reversing at 3 km/h for minutes, 461 m off). By how far it has got: under STRAND_MOVED m since it was last measured.
      const vp = u.vehicle.position, mark = u._strandMark;
      if (u.role === ROLE.INTERCEPT && u.driver.remaining(30) < 30) { u.strandedFor = 0; u._strandMark = null; }
      else if (!mark || Math.hypot(vp.x - mark.x, vp.z - mark.z) > STRAND_MOVED) { u.strandedFor = 0; u._strandMark = { x: vp.x, z: vp.z }; }
      else u.strandedFor = (u.strandedFor || 0) + dt;

      // Damaged units are pulled off the board once they are far enough away
      // that you will not see them vanish.
      const wrecked = u.vehicle.disabled && d > 200;
      const stranded = u.strandedFor > 14 && d > 200 && !this.lockdown && u._mode !== 'mine';

      // Through retire(), not by splicing the array here: a unit can also be
      // the one the dispatcher is holding as its blocker or its authorised
      // PIT, and dropping it from the roster without clearing those leaves the
      // dispatcher steering a car that no longer exists.
      if (far || wrecked || stranded) { this.retire(u); continue; }

      // Five stars and the lockdown: left far behind in a chase, out of everyone's sight, and it goes; the spawner puts a fresh one
      // up the road ahead of you (Game.spawnPoliceNear). "Some of the units are so far behind me that I never really get to see
      // them. So make it so they then kind of despawn and then they kind of spawn new ... getting closer to me." Not while they are
      // searching: spread out is what a search is for. tests/edgechase.js.
      const ahead = target && target.forward
        ? ((vp.x - target.position.x) * target.forward.x + (vp.z - target.position.z) * target.forward.z) / Math.max(1, d) : 0;
      if (this.tier >= 5 && contact && d > BEHIND_FAR && (ahead < 0.5 || d > BEHIND_ANY) && u.role !== ROLE.BLOCK && u.role !== ROLE.BOX
        && !this.game.nearHuman(vp) && (d > BEHIND_SEEN || !this._visibleTo(u, target))) u.behindFor = (u.behindFor || 0) + dt;
      else u.behindFor = 0;
      if (u.behindFor > BEHIND_FOR && this.behindTimer <= 0 && !window.__noRespawn) {
        this.behindTimer = BEHIND_GAP;
        this.retire(u);
        // Its place taken up the road ahead of you, going your way, not left to the spawner: that puts a car anywhere from 210 to
        // 700 m off, often behind again, and in the lockdown they were taken off and put back far away over and over (38 in a minute
        // and a half, with 24 of the 50 still over 600 m off).
        const n = this.game.spawnPoliceAhead(target, this.tier, { seenPast: AHEAD_SEEN_PAST });
        if (n) { this.units.push(n); this.respawned = (this.respawned || 0) + 1; }
      }
    }

    // Over budget, which is what a chase *ending* looks like: nine cars on the
    // board and an ambient patrol of three. Nothing used to bring that number
    // back down except the 900 m rule, so the town stayed full of police long
    // after they had stopped looking for you.
    //
    // They are not deleted where you can see them. One at a time, furthest
    // first, and only once it is far enough away or out of sight -- so the
    // force thins out over the next half minute instead of blinking out.
    // The further over budget, the harder this bites. A chase that has been
    // going a while collects cars: every roadblock the player beats releases
    // its crews into the pursuit, and they are not counted when deciding
    // whether to spawn more. Left gentle, the board reached the game's hard
    // limit on vehicles, and then nothing else could be built --
    // including the next roadblock, which simply did not appear: "I couldn't
    // see half the roadblocks because there were too many police cars."
    //
    // They are still never deleted in front of the player: furthest first, and
    // only once far enough away or out of sight. What changes with the excess
    // is how often, and how close is close enough to count as gone.
    const live = this.units.filter((u) => !u.human && !u.vehicle.disabled && u.role !== ROLE.HOLD);
    // Two different ceilings. While a chase is on, the pack may keep whatever
    // it has collected up to PACK_CAP and only sheds cars past that. Once the
    // heat is off, the tier budget is the ceiling again and the force thins
    // back to an ambient patrol -- otherwise thirty cars would follow you
    // around the town for the rest of the session.
    // Never more than the board can hold, either: on a machine that has cut
    // the vehicle limit to hold its frame rate, the pack comes down with it.
    // Room for the cars the chase has collected on top of the ones it was
    // sent -- a beaten roadblock's crews, mostly -- but still tied to the
    // wanted level, so dropping from five stars to three thins the pursuit
    // instead of keeping thirty cars on a two-car call. Five stars reaches
    // PACK_CAP; nothing below it does -- tier four's ceiling is 17.
    const room = Math.max(want, this.game.vehicleLimit - 6);
    const ceiling = this.lockdown ? Math.max(want + 3, live.length)
      : this.tier > 0 && !(this.game.daily && this.game.daily.short) ? Math.min(want + 3, PACK_CAP, room) : want;
    const over = live.length - ceiling;
    if (over > 0 && this.trimTimer <= 0) {
      let pick = null, pickD = 0;
      for (const u of live) {
        const d = this.game.watcherDistance(u.vehicle.position);
        if (d <= pickD) continue;
        pick = u; pickD = d;
      }
      // One spare car is a straggler; five is a crowd nobody can see anyway.
      const nearLimit = this.game.carCount() >= this.game.vehicleLimit - 4;
      const gap = over >= 3 || nearLimit ? 160 : 260;
      const hidden = over >= 3 || nearLimit ? 70 : 110;
      if (pick && !this.game.nearHuman(pick.vehicle.position)
        && (pickD > gap || (pickD > hidden && !this._visibleTo(pick, target)))) {
        this.trimTimer = clamp(2.2 / over, 0.5, 2.2);
        this.retire(pick);
      }
    }

    // At four stars and up the fleet is interceptors and SUVs, but the patrol
    // cars that were already out when the heat went up would otherwise stay
    // for the rest of the chase. So they are stood down one at a time --
    // furthest first, never where you can see it happen, never mid-manoeuvre
    // -- and the spawner above fills each gap with a car from the higher tiers.
    if (this.tier >= 4 && this.trimTimer <= 0 && !this.lockdown) {
      let pick = null, pickD = 0;
      for (const u of live) {
        // And at five, the Cruisers too: five is the Interceptor's (main.js policeKindFor).
        if (u.vehicle.specKey !== 'patrol' && !(this.tier >= 5 && u.vehicle.specKey === 'cruiser')) continue;
        if (u.role === ROLE.BOX || u.role === ROLE.PIT || u.role === ROLE.BLOCK || u._mode === 'mine') continue;
        const d = this.game.watcherDistance(u.vehicle.position);
        if (d > pickD) { pick = u; pickD = d; }
      }
      if (pick && !this.game.nearHuman(pick.vehicle.position)
        && (pickD > 160 || (pickD > 70 && !this._visibleTo(pick, target)))) {
        this.trimTimer = 3;
        this.retire(pick);
      }
    }
  }

  /**
   * Wrecks cleared away near you too, once there are a few: the oldest first, off the screen, WRECK_NEAR m off at least. One only ever
   * went when you were 200 m from it (below), so going round and round one place, "basically just going around in circles ... trying to
   * repair constantly, and kind of just ramming them", they all stayed. One a second at most. (Game.carCount.)
   */
  _clearWrecks(dt) {
    this.wreckTimer = (this.wreckTimer || 0) - dt;
    if (window.__oldBoard || this.wreckTimer > 0 || this.game.daily) return;
    this.wreckTimer = 1;
    const g = this.game, wrecks = this.units.filter((u) => !u.human && u.vehicle.disabled && u.role !== ROLE.HOLD);
    for (const u of wrecks) if (u._wreckAt === undefined) u._wreckAt = this.clock;
    if (wrecks.length <= WRECKS_KEPT) return;
    wrecks.sort((a, b) => a._wreckAt - b._wreckAt);
    for (const u of wrecks) {
      if (this.clock - u._wreckAt < WRECK_STAYS) break;
      const p = u.vehicle.position;
      if (g.watcherDistance(p) < WRECK_NEAR || g.inView(p)) continue;
      // (Another player near it, in a multiplayer game, sees it whichever way you look.)
      if (g.humanPositions().some((h) => dist2(h.x, h.z, p.x, p.z) < 170)) continue;
      this.retire(u);
      return;
    }
  }

  /**
   * How long the car has been going the same way.
   *
   * Not "on a straight road" -- a long curve is fine, and a road that bends
   * gently is still a road the driver is committed to. What disqualifies a
   * stretch is the driver actually changing direction: a turn at a junction, a
   * U-turn, a swerve into a side street. Anything over about thirty degrees
   * from the heading a moment ago starts the count again.
   */
  _trackCourse(dt, target) {
    const sp = target.speed;
    if (sp < 8) { this.straightFor = 0; return; }
    const hx = target.linvel.x / sp, hz = target.linvel.z / sp;
    if (this._courseX || this._courseZ) {
      const dot = hx * this._courseX + hz * this._courseZ;
      if (dot < 0.86) this.straightFor = 0; else this.straightFor += dt;
    }
    // The reference heading follows slowly, so a steady curve counts as
    // committed while a flick into a side road does not.
    this._courseX = lerp(this._courseX, hx, 1 - Math.exp(-1.1 * dt));
    this._courseZ = lerp(this._courseZ, hz, 1 - Math.exp(-1.1 * dt));
    const l = Math.hypot(this._courseX, this._courseZ) || 1;
    this._courseX /= l; this._courseZ /= l;
  }

  /** A car chasing behind, near enough to come past: the nearest from 70 m back to alongside, on the same road and heading. */
  _pickStingerRunner(target) {
    let best = null, bd = Infinity;
    for (const u of this.units) {
      if (u.human || u.vehicle.disabled || u.role === ROLE.HOLD || u.role === ROLE.BLOCK || u.role === ROLE.RHINO || u === this.blockUnit) continue;
      const r = relativeTo(target, u.vehicle);
      if (r.long > 2 || r.long < -70 || Math.abs(r.lat) > 10 || u.vehicle.forward.dot(target.forward) < 0.7) continue;
      const d = -r.long + Math.abs(r.lat);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  /**
   * A stinger from in front, put there by a car that came past: "try and make it so like one police car quite often will try and get
   * in front of me and then release the spike strip ... a little bit far in front of me ... just so someone actually has time to
   * react." Alongside first, out to one side (STINGER_PASS_LAT), then in ahead to STINGER_LEAD m in front, and once it is
   * STINGER_GAP or more ahead in the same lane, the stinger goes out of its back. Given up after STINGER_GIVE_UP s, or if it falls
   * far behind; back to the chase either way.
   */
  _stingerRun(target, dt) {
    const run = this.stingerRun, u = run.u;
    run.t += dt;
    const end = () => {
      this.stingerRun = null;
      u.stingerRun = false;
      if (!u.vehicle.disabled && this.units.includes(u)) u.setRole(ROLE.PURSUE);
    };
    if (!this.units.includes(u) || u.vehicle.disabled || run.t > STINGER_GIVE_UP || Math.abs(target.forwardSpeed) < 8) { end(); return; }
    const r = relativeTo(target, u.vehicle);
    if (r.long < -110) { end(); return; }
    if (run.phase === 'pass' && r.long > 3) {
      run.phase = 'lead';
      u.setRole(ROLE.BOX, { slot: { name: 'stinger', x: 0, z: STINGER_LEAD }, tightness: 0 });
    }
    if (run.phase === 'lead' && r.long > STINGER_GAP && Math.abs(r.lat) < 3.5 && u.vehicle.forward.dot(target.forward) > 0.8) {
      if (this.game.roadblocks.throwStinger(u.vehicle)) {
        this.game.say('stinger-thrown', [
          (v) => `${v.cs}, stinger out behind me.`,
          (v) => `${v.cs}, deploying stinger.`,
          (v) => `${v.cs}, spikes down, they're coming at it.`,
        ], { cs: u.callsign }, true, { every: 10 });
        end();
      }
    }
  }

  /** Rough "could the player see this car" test, for tidying up off screen. */
  _visibleTo(unit, target) {
    _eye.copy(target.position); _eye.y += 1.1;
    _tgt.copy(unit.position); _tgt.y += 0.8;
    return hasLineOfSight(this.game.world, _eye, _tgt, 1.2);
  }

  // ------------------------------------------------------------ role assignment

  /**
   * The car that carries on down your road once they have lost you.
   *
   * "When they lose you, they go to my last known location. I want the first
   * police car that gets there to continue on my predicted route ... if I'm
   * going down a straight road, just continue." Everybody else goes to the
   * last known position and searches round it, as before; the first unit to
   * get within TRAIL_ARRIVE of it is sent on, along the road the car was on
   * and straight on through junctions, the way it was going -- TRAIL_STEP at
   * a time, extended as it gets near the end, out to TRAIL_MAX in all. A car
   * that was not moving when it was lost leaves no heading to follow, and
   * nobody is sent.
   *
   * Returns the unit doing it, so the role loop leaves it alone.
   */
  _trail(k) {
    let t = this.trailUnit;
    if (k.seen || k.timeSinceSeen <= LOST_CONTACT_SECONDS || window.__trail === false) {
      this.trailUnit = null;
      this._trailFrom = null;
      return null;
    }
    if (t && (!this.units.includes(t) || t.vehicle.disabled)) t = this.trailUnit = null;
    // A new loss: remember where and which way, once.
    if (!this._trailFrom || this._trailFrom.x !== k.position.x || this._trailFrom.z !== k.position.z) {
      const sp = Math.hypot(k.velocity.x, k.velocity.z);
      this._trailFrom = { x: k.position.x, z: k.position.z, dx: sp > 3 ? k.velocity.x / sp : 0, dz: sp > 3 ? k.velocity.z / sp : 0 };
      this._trailAt = null;
      this._trailRun = 0;
      t = this.trailUnit = null;
    }
    const from = this._trailFrom;
    if (!from.dx && !from.dz) return null;
    if (!t) {
      let best = null, bd = TRAIL_ARRIVE;
      for (const u of this.units) {
        if (u.role === ROLE.HOLD || u.vehicle.disabled) continue;
        const d = dist2(u.position.x, u.position.z, from.x, from.z);
        if (d < bd) { bd = d; best = u; }
      }
      if (!best) return null;
      t = this.trailUnit = best;
      this._trailAt = this.game.graph.walkAhead(from.x, from.z, from.dx, from.dz, TRAIL_STEP);
      this._trailRun = TRAIL_STEP;
    }
    const at = this._trailAt;
    if (!at) return null;
    // Nearly there: on down the road, until it has gone far enough.
    if (dist2(t.position.x, t.position.z, at.x, at.z) < TRAIL_ARRIVE && this._trailRun < TRAIL_MAX) {
      const next = this.game.graph.walkAhead(at.x, at.z, at.dx, at.dz, TRAIL_STEP);
      if (next && dist2(next.x, next.z, at.x, at.z) > 20) {
        this._trailAt = next;
        this._trailRun += TRAIL_STEP;
      } else {
        // The road has run out: a dead end. Done following.
        this._trailRun = TRAIL_MAX;
      }
    }
    const goal = this._trailAt;
    if (t.role !== ROLE.RESPOND || !t.orders || !t.orders.point
      || t.orders.point.x !== goal.x || t.orders.point.z !== goal.z) {
      t.setRole(ROLE.RESPOND, { point: new THREE.Vector3(goal.x, 0, goal.z) });
    }
    // Run out of road to follow: it searches with everybody else.
    if (this._trailRun >= TRAIL_MAX && dist2(t.position.x, t.position.z, goal.x, goal.z) < TRAIL_ARRIVE) {
      return null;
    }
    return t;
  }

  /**
   * You in a boat, wanted and seen: the cars along the shore roads with you, each to a place of its own near where you are heading, and
   * stopped there till you have moved on. They went for the nearest road to you, and into the sea off it. False: nothing for them to do
   * here (you are aground: they come for you as in any chase; no roads by the water). `window.__oldShore`.
   */
  _shoreWatch(target, available) {
    const b = this.game.boats;
    const on = !window.__oldShore && target.spec && target.spec.boat && (target.boatWet || 0) >= 3 && !(target.boatAground >= 2) && b && b.shoreRoads;
    if (!on) { for (const u of this.units) if (u._shoreAt) { u._shoreAt = null; u._atMajor = false; } return false; }
    const pts = b.shoreRoads();
    if (!pts.length) return false;
    const v = target.linvel, px = target.position.x + v.x * SHORE_AHEAD, pz = target.position.z + v.z * SHORE_AHEAD, clock = this.game.clock || 0;
    if (clock - (this._shoreT ?? -1e9) > SHORE_EVERY || !this._shorePts) {
      this._shoreT = clock;
      const near = pts.map((q) => ({ q, d: dist2(q.x, q.z, px, pz) })).sort((a, c) => a.d - c.d), out = [];
      for (const { q } of near) {
        if (out.some((o) => dist2(o.x, o.z, q.x, q.z) < SHORE_APART)) continue;
        out.push(q);
        if (out.length >= Math.min(8, available.length)) break;
      }
      this._shorePts = out;
      const left = available.slice();
      for (const q of out) {
        if (!left.length) break;
        let bi = 0, bd = Infinity;
        // One already on its way there or near it keeps it, so they do not swap about.
        left.forEach((u, i) => { const d = dist2(u.position.x, u.position.z, q.x, q.z) - (u._shoreAt && dist2(u._shoreAt.x, u._shoreAt.z, q.x, q.z) < SHORE_APART ? 80 : 0); if (d < bd) { bd = d; bi = i; } });
        const u = left.splice(bi, 1)[0];
        if (!u._shoreAt || u._shoreAt.x !== q.x || u._shoreAt.z !== q.z) { u._shoreAt = q; u._atMajor = false; u.setRole(ROLE.RESPOND, { point: new THREE.Vector3(q.x, 0, q.z), shore: true }); }
      }
      // More cars than places: on to the nearest of them behind the others.
      for (const u of left) {
        const q = out[0];
        if (q && (!u.orders || !u.orders.shore)) { u._shoreAt = q; u._atMajor = false; u.setRole(ROLE.RESPOND, { point: new THREE.Vector3(q.x, 0, q.z), shore: true }); }
      }
    }
    for (const u of available) if (u._shoreAt && (u.role !== ROLE.RESPOND || !u.orders || !u.orders.shore)) { u._atMajor = false; u.setRole(ROLE.RESPOND, { point: new THREE.Vector3(u._shoreAt.x, 0, u._shoreAt.z), shore: true }); }
    return true;
  }

  /** A searching unit off to look at (to.x, to.z), as it has just told Control (Commentary._answer). */
  sendToLook(u, to) {
    u._sentTo = { x: to.x, z: to.z, there: false, until: (this.game.clock || 0) + SENT_FOR };
  }

  _assignRoles(target) {
    const k = this.knowledge;
    const rules = this.rules;

    // A train crash (Emergency.majorPoint): every car on patrol to it, lights and siren. "I want every single patrolling police car
    // also to turn on their sirens and everything, and just zoom to there ... just send every single unit there." Only those on
    // patrol: a chase keeps its cars. Each to its own point round the wreck, not all onto the crossing. (`window.__oldMajor`.)
    const major = !window.__oldMajor && this.tier === 0 && this.game.emergency && this.game.emergency.majorPoint ? this.game.emergency.majorPoint() : null;
    for (const u of this.units) {
      if (u._toMajor && !major) { u._toMajor = false; u._atMajor = false; if (u.vehicle) u.vehicle.onCall = false; if (this.tier === 0) u.setRole(ROLE.PATROL); }
    }
    if (this.tier === 0 || k.timeSinceSeen > LOST_CONTACT_SECONDS) {
      const trail = this.tier > 0 ? this._trail(k) : null;
      let ring = 0;
      for (const u of this.units) {
        if (u.role === ROLE.HOLD) continue;
        if (this.tier === 0) {
          if (major && u.vehicle && !u.vehicle.disabled) {
            if (!u._toMajor) {
              // On a road, 45 m out or more: not on the crossing, where the engines go (one stopped on it, 4 m from the middle).
              let pt = null;
              for (let tries = 0; tries < 8 && !pt; tries++) {
                const a = (ring++ * 2.39996) % (Math.PI * 2), r = 50 + (ring % 3) * 18;
                const s = this.game.graph.nearestEdge(major.x + Math.cos(a) * r, major.z + Math.sin(a) * r, 60);
                if (s && dist2(s.x, s.z, major.x, major.z) > 45) pt = s;
              }
              if (!pt) pt = { x: major.x + 60, z: major.z };
              u.setRole(ROLE.RESPOND, { point: new THREE.Vector3(pt.x, 0, pt.z) });
              u.driver.setPath([]);
              u._toMajor = true;
              u._atMajor = false;
              u.vehicle.onCall = true;
            }
            continue;
          }
          if (u.role !== ROLE.PATROL) u.setRole(ROLE.PATROL);
          continue;
        }
        if (u === trail) continue;
        // Told Control it would look somewhere (sendToLook): there, and searching round it, for as long as that lasts.
        if (u._sentTo) {
          const s = u._sentTo, clock = this.game.clock || 0;
          if (clock > s.until) u._sentTo = null;
          else {
            const near = dist2(u.position.x, u.position.z, s.x, s.z) < SENT_THERE;
            if (near && !s.there) { s.there = true; s.until = clock + SENT_LOOK; }
            const role = s.there ? ROLE.SEARCH : ROLE.RESPOND;
            if (u.role !== role || !u.orders || !u.orders.point || u.orders.point.x !== s.x || u.orders.point.z !== s.z) {
              u.setRole(role, { point: new THREE.Vector3(s.x, 0, s.z) });
            }
            continue;
          }
        }
        // Get there first, then look.
        //
        // Every unit used to flip straight to SEARCH the moment contact was
        // five seconds old, wherever it happened to be -- and SEARCH drops the
        // speed limiter from 3.0 to 1.5, so a car four hundred metres away
        // began pottering toward search spots instead of driving to the scene.
        // "When the police cars lose you, I want them to use their pursuit
        // routing system to get to my last known position as fast as possible,
        // and then slow down and start searching."
        //
        // So distance decides which it is. Far off it is RESPOND, which is
        // _goTo at pursuit pace down the road network; inside SEARCH_FROM it
        // is a search, which is the slower, deliberate thing it should be.
        // Units arrive quickly and spread out once they are there, rather than
        // crawling the whole way in.
        //
        // The old comment on LOST_CONTACT_SECONDS warns that this is how you
        // get "every unit converging on a spot you left half a minute ago and
        // milling about there". That worry is about where they end up, and it
        // is handled where it should be: _search spreads arrived units out by
        // scoring a spot down 80 if another searcher is within 70 m of it.
        // Nothing is gained by making them slow to walking pace to get there.
        // From a global so a rig can measure against the old behaviour, as
        // with __shovePatience and __arcLead. Infinity is exactly what this
        // did before -- nobody is ever "far", so everybody searches from
        // wherever they happen to be standing.
        const from = typeof window !== 'undefined' && window.__searchFrom !== undefined
          ? window.__searchFrom : SEARCH_FROM;
        // And once searching, out as far as the search reaches by now: a searcher on its way to a spot further out than SEARCH_FROM
        // was turned round and sent back to the middle, so the whole force milled about one spot -- and where that spot was in a
        // field none of them could drive within SEARCH_FROM of, nobody searched at all: Haldon, lockdown, two minutes lost, all 42
        // still driving at it, half of them within 120 m of it (tests/searchspread.js). A unit coming in starts looking once it is
        // within half the reach.
        const reach = this.searchReach;
        const d = u.distanceTo(k.position);
        const far = OLD_SEARCH() ? d > from : u.role === ROLE.SEARCH ? d > Math.max(from, reach + 100) : d > Math.max(from, reach * 0.5);
        if (far) {
          if (u.role !== ROLE.RESPOND) u.setRole(ROLE.RESPOND, { point: k.position.clone() });
          // Keep the point fresh while the fix is still being updated. _goTo
          // already re-routes only when the goal has genuinely moved, so this
          // costs nothing and stops a unit driving at a stale spot.
          else if (u.orders && u.orders.point) u.orders.point.copy(k.position);
        } else if (u.role !== ROLE.SEARCH) {
          u.setRole(ROLE.SEARCH, { point: k.position.clone() });
        }
      }
      this.activePit = null;
      this.boxAssignment = null;
      // No contact means nothing to get in front of.
      this.blockUnit = null;
      return;
    }

    // Cars manning a roadblock are not available for anything: they are where
    // they are meant to be, and they decide for themselves when to leave.
    const available = this.units.filter((u) => !u.human && !u.vehicle.disabled && u.role !== ROLE.HOLD && !u.stingerRun);
    available.sort((a, b) => a.distanceTo(k.position) - b.distanceTo(k.position));

    if (this._shoreWatch(target, available)) {
      this.boxAssignment = null;
      this.activePit = null;
      this.blockUnit = null;
      return;
    }

    const assigned = new Set();

    // ---- 1. the box, if one is running, keeps its units ----
    if (this.boxAssignment) {
      for (const [unit] of this.boxAssignment) {
        if (available.includes(unit)) assigned.add(unit);
      }
    }

    // ---- 2. an authorised PIT keeps its unit ----
    if (this.activePit && available.includes(this.activePit) && !this.activePit.vehicle.disabled) {
      assigned.add(this.activePit);
    } else if (this.activePit) {
      this.activePit = null;
    }

    // An existing blocker is spoken for. This has to happen before pursuit is
    // handed out: a car sitting on the road in front of the target is one of
    // the closest units there is, so the pursuit loop would otherwise draft it
    // straight back into the pack on the very next role tick.
    if (this.blockUnit) {
      if (this.blockUnit.vehicle.disabled || !available.includes(this.blockUnit)) {
        this.blockUnit = null;
      } else {
        assigned.add(this.blockUnit);
      }
    }
    // And the rest of a rolling roadblock, for the same reason.
    this.blockMates = this.blockMates.filter((u) => u.role === ROLE.BLOCK
      && !u.vehicle.disabled && available.includes(u));
    for (const u of this.blockMates) assigned.add(u);

    // A car cutting them off, until it has done it: at the junction with them within 70 m (Officer._intercept), or CUT_HOLD s.
    for (const u of available) if (u.orders && u.orders.cut && u.role === ROLE.INTERCEPT && (u._cutFor = (u._cutFor || 0) + 0.25) < CUT_HOLD) assigned.add(u);

    // ---- 3. direct pursuit ----
    //
    // A box needs three cars in the same place, and the pursuit budget alone
    // never put them there: two units would sit on a crawling target while
    // everybody else was away claiming junctions, and the box was simply never
    // called. So when the target is slow enough to be boxed and the force is
    // allowed to try, the pack takes two extra cars off intercept duty. There
    // is nothing to get in front of at walking pace anyway.
    // Only when a box is genuinely on, though: two units already in touch, a
    // target down to walking-to-jogging pace, and the tier that allows it. A
    // looser test turns the whole pursuit into a pack every time you slow for
    // a junction, and a pack drives across gardens -- measured, the units well
    // off the carriageway in the town went from 5% of the chase to 15%.
    const boxable = rules.box && !this.boxAssignment && this.boxCooldown <= 0
      && Math.abs(target.forwardSpeed) < 13
      && available.filter((u) => u.distanceTo(target.position) < 70).length >= 2;
    const pursueWant = rules.pursue + (boxable ? 2 : 0);

    const pursuers = [];
    for (const u of available) {
      if (assigned.has(u)) continue;
      if (pursuers.length >= pursueWant) break;
      const d = u.distanceTo(k.position);
      if (d > 420) continue;
      pursuers.push(u);
      assigned.add(u);
      if (u.role !== ROLE.PURSUE) {
        u.setRole(ROLE.PURSUE);
        if (d < 120) {
          this.game.say('visual', [
            (v) => `${v.cs}, visual, joining.`,
            (v) => `${v.cs}, visual ${v.road}.`,
            (v) => `${v.cs}, I've got them ${v.road}.`,
            (v) => `${v.cs}, visual on the vehicle.`,
          ], { cs: u.callsign, road: this.game.roadName(k.position) }, false, { low: true, every: 25 });
        }
      }
    }

    // ---- 4. PIT authorisation ----
    // One tactic at a time across the whole pursuit. A PIT run through a
    // forming box wrecks both: the boxing units are holding station relative
    // to the target and the PIT car arrives across their line.
    if (rules.pit && !this.activePit && !this.boxAssignment && this.pitCooldown <= 0
        && this.contactCooldown <= 0 && k.seen) {
      for (const u of pursuers) {
        // Alongside and over into them, as a rule; a PIT when it is slow enough for one to do much, and now and then.
        const swipe = this.person && (Math.abs(target.forwardSpeed) > SWIPE_ABOVE || this.game.rng() < 0.4) && swipeViable(u.vehicle, target);
        if (swipe) {
          this.activePit = u;
          this.contactCooldown = this.contactGap;
          u.setRole(ROLE.PIT, { kind: 'swipe' });
          this.game.say('swipe', [
            (v) => `${v.cs}, coming alongside.`,
            (v) => `${v.cs}, pulling level.`,
            (v) => `${v.cs}, going alongside, pushing them off.`,
            (v) => `${v.cs}, I'm level, forcing them over.`,
          ], { cs: u.callsign }, true, { every: 12 });
          break;
        }
        if (pitViable(u.vehicle, target)) {
          this.activePit = u;
          this.contactCooldown = this.contactGap;
          u.setRole(ROLE.PIT);
          this.game.say('pit', [
            (v) => `${v.cs}, PIT authorised.`,
            (v) => `${v.cs}, clear to PIT.`,
            (v) => `${v.cs}, PIT when ready.`,
            (v) => `${v.cs}, go for the PIT.`,
          ], { cs: u.callsign }, true, { every: 20 });
          break;
        }
      }
    }

    // ---- 5. box-in ----
    if (rules.box && !this.boxAssignment && k.seen && this.boxCooldown <= 0) {
      // 55 m, not 42. A box takes a few seconds to form up and the units have
      // to be allowed to arrive: measured on a crawling target, the third car
      // was typically 45 to 55 m back at the moment the decision was made, so
      // the old radius turned down nearly every box that was on.
      const close = available.filter((u) => !u.vehicle.disabled
        && u.distanceTo(target.position) < 55);
      const slow = Math.abs(target.forwardSpeed) < 24;
      if (close.length >= 3 && slow && !this.activePit) {
        this.boxAssignment = assignBoxSlots(target, close.slice(0, 4));
        this.boxTightness = 0;
        this.boxTimer = 0;
        for (const [unit, slot] of this.boxAssignment) {
          unit.setRole(ROLE.BOX, { slot, tightness: 0 });
          assigned.add(unit);
        }
        this.game.say('box', [
          'All units, box them in.',
          'Control, all units, box formation.',
          'All units, form the box.',
          'Control, close them down. Box them in.',
        ], {}, true, { every: 40 });
      }
    }

    // ---- 5b. rolling block ----
    // A unit put on the road in front of the target, going the same way but
    // slower. Distinct from an intercept, which races to a junction and waits.
    const bg = this.blockStats;
    if (this.tier < 2) bg.tier++;
    else if (!k.seen) bg.unseen++;
    else if (this.blockUnit || this.blockMates.length) bg.busy++;
    else if (this.blockCooldown > 0) bg.cooling++;
    else if (this.contactCooldown > 0) bg.contact++;
    else if (Math.abs(target.forwardSpeed) <= 12) bg.slow++;
    // Only on a road the car has committed to, as with the van: put down ahead
    // of a car about to turn off, a block is a block on the wrong road.
    const committed = typeof window !== 'undefined' && window.__oldBlockSite
      ? true : this.straightFor > BLOCK_COMMIT || !!this.game.daily;
    // From two stars after a person too, one car on its own (abreast is from three): "at [wanted level] 2 ... they shouldn't ram you,
    // but maybe they should try to stop you."
    if (this.tier >= 2 && k.seen && !this.blockUnit && !this.blockMates.length && !(this.game.daily && this.game.daily.short)
        && this.blockCooldown <= 0 && committed
        && this.contactCooldown <= 0 && Math.abs(target.forwardSpeed) > 12) {
      // The daily challenge's route is known, so there is no waiting to see which road it is on, and they
      // come "quite often" (game/daily.js).
      this.blockCooldown = this.game.daily ? DAILY_BLOCK_EVERY : this.person && this.tier >= 5 ? 9 : 14;
      this.blockStats.tried++;
      const u = this.game.spawnPoliceAhead(target, this.tier);
      if (u) this.blockStats.placed++;
      // No hidden spot ahead right now -- a straight road in open view. Look
      // again in a few seconds rather than waiting out the whole cooldown; the
      // next corner usually has one.
      if (!u) this.blockCooldown = 3;
      if (u) {
        this.contactCooldown = this.contactGap;
        this.units.push(u);
        // Also into `available`, which was snapshotted before this unit
        // existed -- otherwise the validation immediately below decides it is
        // not a real unit and drops the block on the frame it was created.
        available.push(u);
        u.setRole(ROLE.BLOCK);
        this.blockUnit = u;
        assigned.add(u);
        // From three stars, a rolling roadblock: more cars abreast of this
        // one across the carriageway, which then hold their places across it
        // and slow together. See Game.spawnBlockMates and Officer._block.
        const abreast = this.tier >= 3 && !(typeof window !== 'undefined' && window.__oneCarBlock)
          ? this.game.spawnBlockMates(u, this.tier) : null;
        if (abreast) {
          const group = { members: [u], ended: false, squeeze: 0 };
          u.setRole(ROLE.BLOCK, { group, slot: abreast.leaderSlot });
          for (const m of abreast.mates) {
            this.units.push(m.officer);
            available.push(m.officer);
            assigned.add(m.officer);
            m.officer.setRole(ROLE.BLOCK, { group, slot: m.slot });
            group.members.push(m.officer);
            this.blockMates.push(m.officer);
          }
          this.blockStats.abreast++;
          this.game.say('rollingBlock', [
            'All units, rolling roadblock. Bring them down.',
            'Control, rolling block ahead of them. Ease them down.',
            'All units ahead, form up across the road and slow them.',
          ], {}, true, { every: 30 });
        } else this.game.say('block', [
          (v) => `${v.cs}, I'm ahead, slowing them.`,
          (v) => `${v.cs}, getting in front.`,
          (v) => `${v.cs}, up front, bringing them down.`,
          (v) => `${v.cs}, in front of them.`,
        ], { cs: u.callsign }, true, { every: 30 });
      }
    }

    // ---- 5b2. cut off from a side road ----
    this.cutCooldown = (this.cutCooldown ?? 6) - (this._dtNow || 0);
    // And cut off from a side road from two stars as well; less often there.
    if (this.person && this.tier >= 2 && k.seen && this.cutCooldown <= 0 && Math.abs(target.forwardSpeed) > 8) {
      this.cutCooldown = CUT_EVERY[this.tier];
      const cut = this.game.spawnCutOff(target, this.tier);
      if (!cut) this.cutCooldown = 3;
      else {
        this.units.push(cut.unit);
        available.push(cut.unit);
        assigned.add(cut.unit);
        cut.unit.setRole(ROLE.INTERCEPT, { node: cut.node.id, cut: true });
        // Said, and true: where it is going is where it goes.
        this.game.say('cutoff', [
          (v) => `Control, ${v.cs} to cut them off at ${v.node}.`,
          (v) => `Control, ${v.cs}, block them at ${v.node}.`,
          (v) => `${v.cs}, coming out at ${v.node}, I'll cut them off.`,
        ], { cs: cut.unit.callsign, node: this.game.nodeName(cut.node.id) }, true, { every: 6 });
      }
    }

    // ---- 5b3. a stinger out of the back of a unit ahead ----
    this.stingerCooldown = (this.stingerCooldown ?? 8) - (this._dtNow || 0);
    if (this.stingerRun) this._stingerRun(target, this._dtNow || 0);
    if (this.person && this.tier >= 4 && k.seen && this.stingerCooldown <= 0 && Math.abs(target.forwardSpeed) > 12) {
      const ahead = this.units.find((u) => {
        if (u.human || u.vehicle.disabled) return false;
        const r = relativeTo(target, u.vehicle);
        // In front, near enough the way they are heading (a road bends), and going the same way.
        return r.long > 20 && r.long < 120 && Math.abs(r.lat) < 4 + r.long * 0.35 && u.vehicle.forward.dot(target.forward) > 0.5 && u.vehicle.speed > 4;
      });
      // Or, more often, one of the cars behind comes past to do it (_stingerRun).
      const runner = !ahead && !this.stingerRun ? this._pickStingerRunner(target) : null;
      if (runner) {
        this.stingerRun = { u: runner, t: 0, side: Math.random() < 0.5 ? 1 : -1, phase: 'pass' };
        runner.stingerRun = true;
        runner.setRole(ROLE.BOX, { slot: { name: 'stinger', x: this.stingerRun.side * STINGER_PASS_LAT, z: STINGER_PASS_AHEAD }, tightness: 0 });
        this.stingerCooldown = STINGER_EVERY;
        this.game.say('stinger-run', [
          (v) => `${v.cs}, coming past them, stinger ready.`,
          (v) => `${v.cs}, I'll get in front and put the spikes down.`,
          (v) => `${v.cs}, overtaking, stinger to follow.`,
        ], { cs: runner.callsign }, true, { every: 12 });
      } else if (this.stingerRun) {
        this.stingerCooldown = 1;
      } else if (ahead && relativeTo(target, ahead.vehicle).long > STINGER_GAP && this.game.roadblocks.throwStinger(ahead.vehicle)) {
        this.stingerCooldown = STINGER_EVERY;
        this.game.say('stinger-thrown', [
          (v) => `${v.cs}, stinger out behind me.`,
          (v) => `${v.cs}, deploying stinger.`,
          (v) => `${v.cs}, spikes down, they're coming at it.`,
        ], { cs: ahead.callsign }, true, { every: 10 });
      } else if (!ahead && !this.blockUnit && !this.blockMates.length && this.contactCooldown <= 0) {
        // Nobody ahead to throw one: one put on the road in front, as a rolling block is, to throw it when they come up behind.
        const u = this.game.spawnPoliceAhead(target, this.tier);
        if (u) {
          this.units.push(u);
          available.push(u);
          assigned.add(u);
          u.setRole(ROLE.BLOCK);
          this.blockUnit = u;
          this.contactCooldown = this.contactGap;
        }
        this.stingerCooldown = u ? 3 : 2;
      } else this.stingerCooldown = 1.5;
    }

    // ---- 5c. the head-on van ----
    //
    // An armoured van put on the road well ahead, pointing the wrong way up
    // it, which then drives at the car as hard as it will go. It only works on
    // a road the driver has committed to -- there is no point aiming a van
    // down a street somebody is about to turn out of -- so it wants a straight
    // run and speed, and it is the top of the force's response: four stars up,
    // one at a time, with a long cooldown between attempts.
    if (this.tier >= 4 && k.seen && !this.rhinoUnit && this.rhinoCooldown <= 0 && !(this.game.daily && this.game.daily.short)
        && this.contactCooldown <= 0
        && (this.straightFor > 3.2 || !!this.game.daily) && Math.abs(target.forwardSpeed) > 22) {
      // In the daily challenge, "a fair amount of head-on vehicles", and on a road it is known to be on.
      this.rhinoCooldown = this.game.daily ? DAILY_RHINO_EVERY : this.lockdown ? LOCK_RHINO_EVERY : this.person && this.tier >= 5 ? 18 : 30;
      // The van, level six too: an armoured truck of its own was tried and taken out -- "remove that new van you put in ... it's
      // not as good as what the original police van. You didn't need to make another one."
      const u = this.game.spawnRhino(target, this.tier);
      // Nowhere to put it on this stretch: look again shortly rather than
      // waiting out the whole cooldown.
      if (!u) this.rhinoCooldown = 4;
      if (u) {
        this.contactCooldown = this.contactGap;
        this.units.push(u);
        available.push(u);
        u.setRole(ROLE.RHINO);
        this.rhinoUnit = u;
        assigned.add(u);
        // `roadName` already reads "on Cold Harbour", so nothing here may end
        // with a preposition of its own.
        this.game.say('rhino', [
          (v) => `${v.cs}, van's coming at them ${v.road}. Brace.`,
          (v) => `All units, van coming the wrong way ${v.road}. Stand clear.`,
          (v) => `${v.cs}, coming the other way ${v.road}. Stand clear.`,
          (v) => `Control, ${v.cs} going head-on. All units, hold back.`,
        ], { cs: u.callsign, road: this.game.roadName(u.position) }, true, { every: 25 });
      }
    }

    // ---- 6. intercepts ----
    const free = available.filter((u) => !assigned.has(u));
    if (this.interceptTimer <= 0) {
      this.interceptTimer = 1.0;
      this._assignIntercepts(free, target, rules.intercept + this.interceptLimitBonus);
    } else {
      // Between reassignments, anyone without a job keeps driving at the last
      // known position rather than idling.
      for (const u of free) {
        if (u.role !== ROLE.INTERCEPT && u.role !== ROLE.RESPOND) {
          u.setRole(ROLE.RESPOND, { point: k.position.clone() });
        }
      }
    }
  }

  /**
   * The intercept solver.
   *
   * Expand the graph forward from the target to get { junction -> earliest the
   * target could arrive }. For each free unit, route to the most promising of
   * those junctions and compare travel times. A junction is only worth taking
   * if the unit beats the target there by a sensible margin -- too small and
   * they arrive mid-corner with no time to set up, too large and the target
   * will simply have turned off before they matter.
   */
  _assignIntercepts(free, target, limit) {
    const k = this.knowledge;
    const g = this.game.graph;
    this.claimedNodes.clear();

    if (!free.length || limit <= 0) {
      for (const u of free) u.setRole(ROLE.RESPOND, { point: k.position.clone() });
      return;
    }

    // Containment -- every road out of the area covered once the car was off the roads -- is gone: "if I go into a housing estate
    // ... it says, oh, all units sealed off, all exits ... it's never really helps ... sometimes just driving in the countryside map
    // and it just says that ... Makes no sense. So just remove that thing altogether."

    // Direction of travel: velocity if they are moving, nose if not.
    _dir.copy(k.velocity);
    _dir.y = 0;
    const speed = _dir.length();
    if (_dir.lengthSq() < 4) _dir.copy(target.forward);
    _dir.normalize();

    // Where they are likely to go, not merely where they could: see
    // RoadGraph.predict. Candidates are ranked by how likely the target is to
    // come through, and by whether the time is right -- far enough ahead to be
    // worth driving to, near enough that the prediction still means something.
    // Chokepoints still count for extra: there is no way round them.
    const horizon = this.interceptHorizon;
    const likely = g.predict(k.position.x, k.position.z, _dir.x, _dir.z, speed, this.straightShare, horizon);
    const candidates = [];
    for (const [id, rec] of likely) {
      if (rec.eta < this.interceptEtaMin || rec.eta > horizon
        || rec.prob < this.interceptMinProb) continue;
      const node = g.nodes[id];
      if (g.roadDegree(node) < 3 && !node.chokepoint) continue;
      // Falls away past sixteen seconds, because a prediction that far out is
      // a guess -- but never to nothing, or a junction a unit could actually
      // reach first is worth less than one it cannot.
      const timing = rec.eta < 6 ? 0.6 + (rec.eta - 4.5) * 0.27
        : rec.eta > 16 ? Math.max(0.35, 1 - (rec.eta - 16) * 0.05) : 1;
      const value = rec.prob * timing * (node.chokepoint ? 1.3 : 1);
      candidates.push({ id, eta: rec.eta, prob: rec.prob, value, x: node.x, z: node.z });
    }
    candidates.sort((a, b) => b.value - a.value);
    const shortlist = candidates.slice(0, 12);

    this.interceptStats.candidates = shortlist.length;
    if (!shortlist.length) {
      this.interceptStats.noShortlist += free.length;
      for (const u of free) u.setRole(ROLE.RESPOND, { point: k.position.clone() });
      return;
    }

    let placed = 0;
    for (const u of free) {
      if (placed >= limit) {
        this.interceptStats.overLimit++;
        u.setRole(ROLE.RESPOND, { point: k.position.clone() });
        continue;
      }

      const from = g.nodeAhead(
        u.position.x, u.position.z, u.vehicle.forward.x, u.vehicle.forward.z,
      );
      const cruise = u.vehicle.spec.topSpeedHint * 0.55;

      // ---- stay on the job ----
      // This is re-solved every second and the junction that looks best moves
      // with the target, so a unit was handed a different one most seconds of
      // the chase: it turned round, lost the road it was committed to, and
      // from a distance the whole pack read as cars that could not make up
      // their minds. A unit keeps the junction it has while that junction is
      // still worth having -- it only gives it up when it can no longer get
      // there in time, or the target is clearly not coming that way any more.
      const held = u.role === ROLE.INTERCEPT && u.orders.node !== undefined
        && u.orders.node !== null && !this.claimedNodes.has(u.orders.node)
        ? candidates.find((c) => c.id === u.orders.node) : null;
      if (held) {
        const path = g.route(from.id, held.id, cruise);
        const margin = path ? held.eta - g.routeTime(path, 0.82) : null;
        // Wider than the window a job is taken on (1.2 to 15 s): having
        // committed, a unit sees it through unless it has genuinely fallen
        // out of reach.
        if (margin !== null && margin >= this.interceptMarginMin
          && margin <= this.interceptMarginMax + 5) {
          this.claimedNodes.add(held.id);
          placed++;
          continue;
        }
      }

      // Pre-filter by straight-line distance so we only pay for a handful of
      // A* runs per unit per second.
      //
      // Ranking these by how nearly the unit could make each junction instead
      // -- its eta less the straight line over the unit's cruise -- was tried on
      // the reasoning that the junctions nearest a unit behind the target are
      // the ones the target reaches first, so a nearest-four filter must be
      // throwing away the ones it could actually beat them to. It placed fewer,
      // not more: 129 intercepts over eight routes against 140. In a town of
      // crooked lanes a straight line is a bad guess at road time, and the
      // ranking it gives is worse than distance rather than better.
      const open = shortlist.filter((c) => !this.claimedNodes.has(c.id));
      const near = open
        .map((c) => Object.assign({ raw: dist2(u.position.x, u.position.z, c.x, c.z) }, c))
        .sort((a, b) => a.raw - b.raw)
        .slice(0, 4);
      // And always the likeliest junction still unclaimed, near or not.
      if (open.length && !near.some((c) => c.id === open[0].id)) near.push(open[0]);

      let best = null;
      for (const c of near) {
        const path = g.route(from.id, c.id, cruise);
        if (!path) continue;
        const t = g.routeTime(path, 0.82);
        const margin = c.eta - t;
        if (margin < this.interceptMarginMin || margin > this.interceptMarginMax) continue;
        // Prefer arriving with a small but real cushion, somewhere they are
        // actually likely to come through: a certain junction reached with
        // eight seconds to spare beats a coin-toss one reached with four.
        //
        // And below that, a junction the unit will *not* quite get to first is
        // still worth taking. This used to be rejected outright, and against a
        // car doing 110 km/h through a town that is nearly every unit nearly
        // every second -- the solver turned one down for want of margin 114 to
        // 226 times for each one it placed. They all fell through to RESPOND,
        // which drives at where the car is, from behind, so two thirds of the
        // force was in a stern chase it could not win. Arriving at a junction
        // four seconds after they have gone through it is not an interception,
        // but it is a point on the road in front of them, and it beats aiming
        // at one they have already left. Scored well below any genuine beat, so
        // it is only ever taken when there is nothing better.
        const cushion = margin >= 6 ? Math.max(0.35, 1 - (margin - 6) * 0.07)
          : margin >= 2.5 ? 1
          : margin >= 1.2 ? 0.6
          : 0.3 * clamp01((margin - this.interceptMarginMin)
            / (1.2 - this.interceptMarginMin));
        const quality = c.prob * cushion;
        if (!best || quality > best.quality) best = { c, path, quality, margin };
      }

      if (best) {
        if (best.margin >= 1.2) this.interceptStats.solved++;
        else this.interceptStats.late++;
        this.claimedNodes.add(best.c.id);
        const changed = u.role !== ROLE.INTERCEPT || u.orders.node !== best.c.id;
        u.setRole(ROLE.INTERCEPT, { node: best.c.id });
        // Start the path at the car, not at the junction behind it.
        u._routeTo(best.c.id, 2.4);
        placed++;
        // The intercept is re-solved every second and the best junction moves
        // with the target, so "changed" is true for most units most of the
        // time. Announcing every change put about sixty "cut them off at the
        // roundabout, 4s" calls a minute on the net once the radio actually
        // spoke -- more than half of everything said. A unit says it is going
        // to cut them off when it first takes the job, and again only if it is
        // still at it forty-five seconds later.
        const quietFor = this.clock - (u.lastInterceptCall || -1e9);
        if (changed && quietFor > 45) {
          const said = this.game.say('intercept', [
            (v) => `${v.cs}, cutting them off at ${v.node}.`,
            (v) => `${v.cs}, heading for ${v.node}.`,
            (v) => `${v.cs}, I'll head them off at ${v.node}.`,
            (v) => `${v.cs}, going round to ${v.node}.`,
          ], { cs: u.callsign, node: this.game.nodeName(best.c.id) }, false, { low: true, every: 45 });
          if (said) u.lastInterceptCall = this.clock;
        }
      } else {
        this.interceptStats.noMargin++;
        u.setRole(ROLE.RESPOND, { point: k.position.clone() });
      }
    }
  }

  // --------------------------------------------------------------- box logic

  _updateBox(dt, target) {
    this.boxCooldown -= dt;
    if (!this.boxAssignment) return;
    this.boxTimer += dt;

    // A box that is not going to form should be given up on. One unit wedged
    // against a wall forty metres away counts as live, holds three slots open
    // and never arrives, so without this the pursuit can spend the rest of the
    // chase in a formation of two.
    if (this.boxTimer > 15 && !boxClosed(target, this.boxAssignment)) {
      for (const [unit] of this.boxAssignment) {
        if (unit.role === ROLE.BOX) unit.setRole(ROLE.PURSUE);
      }
      this.boxAssignment = null;
      this.boxCooldown = 7;
      this.game.say('boxfail', [
        'Control, box isn\'t forming. Stay with them.',
        'Control, forget the box.',
        'Control, abandon the box, stay on them.',
      ], {}, false, { every: 40 });
      return;
    }

    // Drop the box if it has fallen apart or the target has got away.
    let live = 0;
    for (const [unit] of this.boxAssignment) {
      if (!unit.vehicle.disabled && unit.distanceTo(target.position) < 55) live++;
    }
    if (live < 3 || Math.abs(target.forwardSpeed) > 33) {
      for (const [unit] of this.boxAssignment) {
        if (unit.role === ROLE.BOX) unit.setRole(ROLE.PURSUE);
      }
      this.boxAssignment = null;
      this.game.say('boxbroken', [
        'Control, box broken. Resume pursuit.',
        'Control, they\'re out of the box.',
        'Control, box failed, stay with them.',
      ], {}, false, { every: 40 });
      return;
    }

    this.boxTightness = clamp01(this.boxTightness + dt * 0.32);
    for (const [unit, slot] of this.boxAssignment) {
      unit.orders.tightness = this.boxTightness;
      unit.orders.slot = slot;
    }

    if (boxClosed(target, this.boxAssignment)) {
      this.game.onBoxClosed();
    }
  }

  // ------------------------------------------------------------------ events

  /**
   * Take on a unit somebody else created -- currently the roadblock manager.
   * It goes on the board and on the minimap immediately, but keeps whatever
   * role its owner gave it until it gives that role up itself.
   */
  adopt(unit) {
    if (!this.units.includes(unit)) this.units.push(unit);
  }

  /** Remove a unit from the board and from the world. */
  retire(unit) {
    // Off the board first. Without this the officer stays on the roster with
    // its car destroyed underneath it: it still counts against the budget, so
    // no replacement is sent; it still shows on the minimap and still talks on
    // the radio. "There were like 50 supposedly chasing me. I couldn't
    // actually see them."
    const i = this.units.indexOf(unit);
    if (i >= 0) this.units.splice(i, 1);
    if (this.blockUnit === unit) this.blockUnit = null;
    this.blockMates = this.blockMates.filter((u) => u !== unit);
    if (this.rhinoUnit === unit) this.rhinoUnit = null;
    if (this.activePit === unit) this.activePit = null;
    // A boxing unit is held by the assignment as well. Leaving it there means
    // _updateBox keeps reading the position of a car that has been removed
    // from the world, and a box of three that has lost one of its three can
    // never close either -- so the whole box goes.
    if (this.boxAssignment && this.boxAssignment.has(unit)) {
      for (const [u] of this.boxAssignment) {
        if (u !== unit && u.role === ROLE.BOX) u.setRole(ROLE.PURSUE);
      }
      this.boxAssignment = null;
    }
    this.game.despawnPolice(unit);
  }

  /**
   * The chase is over and nobody is in custody: put everything away.
   *
   * Every tactic is cancelled, every unit goes back on its beat, and the
   * shared model of where you are is thrown out -- so a car that happens to
   * drive past you thirty seconds later has to notice you again from scratch,
   * the same as it would have before any of this started. The roster trims
   * itself back to the ambient patrol from here; see _manageRoster.
   */
  standDown() {
    this.activePit = null;
    this.boxAssignment = null;
    this.blockUnit = null;
    this.blockMates = [];
    this.rhinoUnit = null;
    this.claimedNodes.clear();
    this.pitCooldown = 0;
    this.blockCooldown = 0;
    this.rhinoCooldown = 25;
    this.knowledge.seen = false;
    this.knowledge.spotter = null;
    this.knowledge.confidence = 0;
    this.knowledge.timeSinceSeen = 999;
    for (const u of this.units) {
      if (u.role === ROLE.HOLD) continue;
      u.setRole(ROLE.PATROL);
    }
    // Let the first car go without the usual wait, so the thinning out starts
    // while you are still driving away from it.
    this.trimTimer = 1.0;
  }

  /** A blocker that has been passed, or has lost the target, goes back in the pack. */
  onBlockEnded(unit) {
    if (this.blockUnit === unit) this.blockUnit = null;
    this.blockMates = this.blockMates.filter((u) => u !== unit);
    this.blockCooldown = Math.max(this.blockCooldown, 8);
  }

  /**
   * The van's run is over -- it has been past, or it has been stopped. It goes
   * back to being an ordinary, very heavy pursuit car.
   */
  onRhinoEnded(unit, hit) {
    if (this.rhinoUnit === unit) this.rhinoUnit = null;
    this.rhinoCooldown = Math.max(this.rhinoCooldown, hit ? 26 : 18);
    if (unit.role === ROLE.RHINO) unit.setRole(ROLE.PURSUE);
    if (hit) {
      this.game.say('rhino-hit', [
        (v) => `${v.cs}, contact! Straight through them.`,
        (v) => `${v.cs}, hard contact, head-on.`,
        'Control, the van\'s made contact.',
      ], { cs: unit.callsign }, true, { every: 12 });
    } else {
      this.game.say('rhino-miss', [
        (v) => `${v.cs}, missed them, turning round.`,
        (v) => `${v.cs}, they're past me. Coming about.`,
        (v) => `${v.cs}, no contact, they went by.`,
      ], { cs: unit.callsign }, true, { every: 12 });
    }
  }

  onPitFinished(unit, result) {
    if (this.activePit === unit) this.activePit = null;
    this.pitCooldown = this.person ? (result.contact ? 1.6 : 1) * PIT_GAPS[this.tier] : result.reason === 'spun' ? 5.0 : 3.0;
    // Never got there: somebody else's go, and soon.
    if (this.person && !result.contact) this.contactCooldown = Math.min(this.contactCooldown, 1.5);
    // Out of the PIT role now, not at the next role tick. Left in it, the unit
    // started a fresh attempt on the very next frame, found the target still
    // spinning from the first one, and reported a second successful PIT a
    // tenth of a second after the first.
    if (unit.role === ROLE.PIT) unit.setRole(ROLE.PURSUE);
    if (result.reason === 'spun') {
      this.game.say('spun', [
        (v) => `${v.cs}, contact, they've spun!`,
        (v) => `${v.cs}, PIT successful!`,
        (v) => `${v.cs}, got them, they've gone round!`,
        (v) => `${v.cs}, target's spun out.`,
      ], { cs: unit.callsign }, true);
    }
  }

  /** Called by the game when the player rams a unit. */
  /** How much like the getaway car you are driving, 0 to 1 (RECOGNISE_*). */
  _suspicion(v) {
    if (this.game.wild) return this.game.wild(v);
    const fwd = Math.abs(v.forwardSpeed || v.speed || 0);
    return clamp01((fwd - RECOGNISE_SLOW) / (RECOGNISE_FAST - RECOGNISE_SLOW));
  }

  /** In a car they did not know (game/known.js disguised): `u` knows it is you now. */
  recognise(u) {
    const known = this.game.known;
    this.recogniseLook = 0;
    if (!known || !known.disguised) return;
    known.seenAs();
    if (this.game.onSwapRecognised) this.game.onSwapRecognised(u === this.game.helicopter ? { callsign: AIR_CALLSIGN } : u);
  }

  onRammed(unit) {
    this.pitCooldown = Math.min(this.pitCooldown, 1.0);
  }

  reset() {
    for (const u of this.units) { if (!u.human) this.game.despawnPolice(u); }
    this.units = this.units.filter((u) => u.human);
    this.activePit = null;
    this.boxAssignment = null;
    this.knowledge.confidence = 0;
    this.knowledge.timeSinceSeen = 999;
  }

  _bearingWord(from, to) {
    const dx = to.x - from.x, dz = to.z - from.z;
    if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 'east' : 'west';
    return dz > 0 ? 'north' : 'south';
  }

  /** Compact status for the HUD. */
  /**
   * A chase has just started: somebody reported this car, here, now.
   *
   * Without this the force carried whatever it last knew into the new chase,
   * which after a quiet spell is "nobody has seen that car for eight
   * minutes". Blow past a patrol car and run the red before it can take a
   * proper look and the screen went straight to COOLING DOWN while units were
   * being sent and the radio was calling a pursuit -- the status line and the
   * chase describing two different situations. A fresh report is what has
   * actually happened, so the search starts from where the offence was.
   */
  beginChase(position) {
    const k = this.knowledge;
    k.timeSinceSeen = 0;
    k.confidence = 1;
    if (position) {
      k.position.copy(position);
      k.velocity.set(0, 0, 0);
    }
  }

  statusLine() {
    const k = this.knowledge;
    if (this.tier === 0) return { text: 'NO ACTIVE PURSUIT', cls: 'clear' };
    // Out of sight but still tracked is still being chased: the force knows
    // exactly where the car is until the tracking bar empties, and the screen
    // says so rather than announcing a search that has not started.
    if (k.seen || k.timeSinceSeen < TRACK_SECONDS) {
      const n = this.units.filter((u) => !u.vehicle.disabled).length;
      // None here: a police player's own machine, where nobody is driven.
      return { text: n ? `PURSUED — ${n} UNIT${n === 1 ? '' : 'S'} ENGAGED` : 'IN PURSUIT', cls: 'spotted' };
    }
    if (this.lockdown) return { text: 'LOCKDOWN — SEARCHING', cls: 'searching' };
    if (k.timeSinceSeen < this.searchSeconds) {
      return {
        text: `SEARCHING — ${(this.searchSeconds - k.timeSinceSeen).toFixed(1)}s`,
        cls: 'searching',
      };
    }
    return { text: 'COOLING DOWN', cls: 'clear' };
  }
}
