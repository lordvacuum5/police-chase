// The emergency services: the ambulance parked outside the hospital, the fire engine outside the fire station, what calls
// them out, and the fires they go to.
//
// "If you hit a civilian car or a police car extremely fast ... a big hit ... I want one of the officers to say ... member of
// the public ... injured here. We need EMS ... an EMS truck. I want it to come out of the hospital ... just have it parked
// outside the hospital ... when it gets called, it will go to that thing, and then they'll just kind of wait there for a
// second with their flashing lights on, and then they'll head back to the hospital and park again in the same place."
//
// "And sort of same with the fire engine ... occasionally a forest fire, where it spreads ... the police will say ... we have
// reports of a fire, and then say where it is ... And then fire engine will come out. And ... if you're not that near the
// fire station, then lots will come out, or 3 fire engines, and they will spray water ... it'll kind of lessen and stop, and
// then they'll go back and they'll park outside."
//
// "If a police car goes out of the pursuit ... if it was a tiny bump because it was basically near 100% damage, then it's
// fine, just leave it there. But I think EMS should be called if it was a massive smash."
//
// And "an ambulance occasionally driving around. It should act like all the other cars ... only one on the map at a time":
// handed to the traffic (Traffic.adopt) now and then, out of sight.
//
// Cheap on purpose: two to four vehicles, one fire at a time drawn with one instanced mesh of flames, one of scorched ground,
// and two point clouds (smoke, water), whose buffers are made once.
import * as THREE from 'three';
import { ENGINE_BAYS } from './landmarks.js';
import { Driver, SKILL } from '../ai/driver.js';
import { Officer } from '../ai/officer.js';
import { dist2, angleDelta, clamp } from '../util/math.js';
import { addCone, GROUP, groups, RAPIER, raycast, RAY_GROUNDS, sweepBox } from '../physics/world.js';
import { session } from '../net/session.js';

/** A hit this hard, m/s of speed changed at once, is a serious crash (Vehicle.lastHit.dv). About 55 km/h stopped dead. */
export const EMS_HIT = 15;
/** You knocking the ambulance or a fire engine this hard, m/s: reported (Crashes.serviceHit). As a crash with a traffic car. */
const SERVICE_HIT = 2.5;
/** A member of the public hurt is called in this long after, s; by a unit only if one is this near with a clear line, m. */
const EMS_DELAY = [6, 15];
const EMS_SEEN = 100;
/** Another car this near with a line to it saw it, m; nobody did: the first car this near it finds it, m, waited for this long, s. */
const WITNESS_NEAR = 70;
const PASSER_NEAR = 22;
const PASSER_WAIT = 300;
/** The ambulance: stops this far short, m; waits there, s; drives at most this fast, m/s. */
const ARRIVE = 9;
const EMS_WAIT = 12;
const PACE = 24;
/** How often it looks for a new way there, s. */
const REPATH = 10;
/** On a call, the corner taken as a police car in a hurry takes it (Officer CUT_CORNER), m. */
const CALL_CORNER = 30;
/** After coming off its route, this long at a crawl, s. */
const LOST_CRAWL = 2.5;
/** And its hairpins braked for sooner and taken gentler: braking, m/s/s (4 on the level); done this far short of the bend, m; of CORNER_G. */
const STEEP_BRAKE = 2.6, STEEP_SHORT = 5, STEEP_CORNER = 0.85;
/** Off its route and this far, m, past the edge of every road: back to the road first, at this, m/s, for this long, s (Responder._rejoin). */
const REJOIN_OFF = 6, REJOIN_PACE = 5, REJOIN_FOR = 14;
/** Out on the grass this long, s, with nobody to see: put back on its road (Responder._unstick). */
const ASTRAY_FOR = 12;
/**
 * A fire this near a road has it closed: a police car and cones CORDON_OUT m either side, put down out of sight. Every fire now: they are
 * no more than FIRE_ROAD (34) from one, and 26 left some with none ("sometimes when a fire happens, the police roadblock doesn't appear").
 */
const CORDON_NEAR = 46, CORDON_OUT = 55;
/** The longest a cordon waits for the ambulance after the fire is out, s. */
const CORDON_HOLD = 150;
/** In view all this long, s: the car drives in from further out instead (Emergency._driveInCordon). */
const CORDON_SEEN_WAIT = 8;
/** The cones: radius and height, m; out from the car, m; apart across the road, m. A real one is 0.75-1 m; these were 0.75 at 1 m apart. */
const CONE_R = 0.34, CONE_H = 1.0, CONE_OUT = 5.5, CONE_GAP = 1.8;
/** A cordon's car pulls aside for a responder coming through within this, m. */
const CORDON_MAKE_WAY = 70;
/** For a fire in a tunnel, or by one: this far, m, past its mouth. */
const TUNNEL_CLEAR = 30;
/** A cordon's officer knows a car it has in plain view within this, m. */
const CORDON_SEE = 45;
/**
 * The car on file in another colour, or in a chase a car they have not seen you in: this near such a car, m, in its sight for this long,
 * s, and it comes for a proper look. "There was a police car at a fire ... and it didn't seem to care that I was right next to it, and it
 * should have known my car ... the police know my car but don't know my spray paint colour." It asked only for the very same car.
 */
const CORDON_HALF = 22;
const CORDON_HALF_FOR = 1.5;
/** The most each goes on a call, m/s (PACE was for both: 86 km/h in a fire engine). */
// 16 and 21 were "very slow". With the grip and lock they have now, the corners are held down by _cornerCap instead.
const TOP = { ambulance: 27, fireengine: 22 };
/** How hard each takes a corner, sideways m/s/s (a police car's driver goes to about 9): a fire engine never looks as if it pivots. */
const CORNER_G = { ambulance: 5.5, fireengine: 4.2 };
/** Hardly moving this long, s, out of sight (STUCK_SEEN in sight): put back on its way (Responder._unstick). */
const STUCK_FOR = 6;
const STUCK_SEEN = 25;
/** Put back on the road (Responder._unstick) only with nobody playing nearer than this, m, as well as nobody seeing it. */
const UNSTICK_FAR = 250;
/** Back within this of its place, m, and slow: put exactly in it. */
const HOME_SNAP = 7;
/** Parking (Responder._parkIn): begun this near the bay (plus the vehicle's length), m; out past it before backing in, m; in within, m
 * and rad; held up this long, s, before trying the other way; given up after, s (and put there, out of sight). */
const PARK_FROM = 30, PARK_OUT = 9, PARK_TOL = 0.8, PARK_YAW = 0.12, PARK_STUCK = 2.5, PARK_GIVE_UP = 120;
/** A fire: no sooner than this into a game, s, then one every FIRE_EVERY s or so; from this far from you, m. */
// A little less often: "I think there's the fires a little bit too often, just a little bit." Was 240 and 420-720 s.
/** Stopped this far, m, short of a car in its way; held by one that does not move this long, s, it creeps round. */
const YIELD_GAP = 4, YIELD_WAIT = 5;
/** Nose to nose: backed off this long, s, steering a little this way (to its left, the kerb). */
const BACK_FOR = 2.6, DRIVE_SIDE_STEER = 0.35;
/**
 * Round something stopped in its way (Responder._pass): seen this far ahead, m; this much room left beside it, m; at most this fast going
 * by, m/s; up on the pavement by as much as KERB m; given up if it has not got by in PASS_GIVE_UP s. Nothing to go round by and a police
 * car in the way: into it at PUSH_SPEED m/s, pushing it aside. "It should try and go round, or even it could just gently push the police
 * car out of the way, because it's still an emergency."
 */
const PASS_LOOK = 30, PASS_ROOM = 0.8, PASS_SPEED = 4.5, KERB = 1.6, PASS_GIVE_UP = 12, PUSH_SPEED = 1.2;
/**
 * On a call, round a car or a queue of them (not one of ours) at this, m/s; and with no way round, on into it at no less than PUSH_ON,
 * pushing it along (Responder._giveWay).
 */
const PASS_SPEED_CALL = 7, PUSH_ON = 3.5;
/** On a call, one of ours under PASS_SLOW m/s for PASS_SLOW_FOR s in its way: gone past, not followed (Responder._giveWay, _follow). */
const PASS_SLOW = 2.5, PASS_SLOW_FOR = 2;
/** Pushing at something that does not give, this long, s, before backing off it to look again (Responder._holdPush). */
const PUSH_HOLD = 8;
/** What going round off the road has to miss. */
const PASS_SOLID = groups(0xFFFF, GROUP.BUILDING | GROUP.PROP | GROUP.HEDGE);
/** Stopped this long, s, nose to a wall with nothing else in the way: backed out (Responder._drive). */
const WALLED_FOR = 2.5;
/** A cordon's car does not go back across the road while a responder is this near it, m (Emergency._cordonCar). */
const CORDON_STAY = 30;
/** Two cordon cars no nearer than this, m, whichever roads they are on (Emergency._planCordon). */
const CORDON_APART = 16;
/**
 * Ambulances at a major incident: this far back, m, past where the engines could stand; the second of a side this much further; their
 * middle this far in from the road's edge (half the ambulance's width and a little) (Emergency._ambSpots).
 */
const AMB_BACK = 14, AMB_GAP = 12, AMB_KERB = 1.4;
const FIRE_FIRST = window.__oldFireEvery ? 240 : 300;
const FIRE_EVERY = window.__oldFireEvery ? [420, 720] : [540, 900];
/**
 * The train crash (Emergency.startTrainCrash): now and then instead of a fire, on a map with a railway. "Add like a new scenario where a
 * train crashes ... on its side with like fire all over it. Now this happens quite occasionally, but you have to take the call basically,
 * and it's like a critical incident." This share of the fires, none within TRAIN_AGAIN s of the last; the wreck taken away TRAIN_CLEAR s
 * after it is out (once nobody is looking), and the trains run again.
 */
const TRAIN_SHARE = 0.15, TRAIN_AGAIN = 1500, TRAIN_CLEAR = 150;
/** The wreck's carriages: where along the line from the crossing (m, either side), how far off it (m), turned (rad), rolled (rad). */
const WRECK = [
  { s: 19, off: 1.5, yaw: 0.28, roll: Math.PI / 2 },
  { s: 33, off: 5.5, yaw: -0.45, roll: Math.PI / 2 },
  { s: -19, off: -1.2, yaw: -0.18, roll: -0.42 },
  { s: -33, off: -4.5, yaw: 0.36, roll: -Math.PI / 2 },
];
const FIRE_FROM = [250, 800];
/** Stopped this near the fire station, m, this long, s: a fire, this far from it, m (Emergency._fireUpdate). */
const STATION_NEAR = 70;
const STATION_WAIT = 8;
const STATION_FIRE = [450, 1100];
/** Not again for this long after the last one went out, s. */
const STATION_AGAIN = 60;
/** Its squares, m; how many it grows to (small, big); how fast a square catches and spreads. */
const CELL = 7;
const FIRE_SMALL = [10, 18];
const FIRE_BIG = [28, 42];
/**
 * A forest fire nobody has got water on (`wild`): "if the fire engines don't get there within like a certain amount of time, the fire
 * starts rapidly spreading ... the forest fire should have been absolutely massive." This long after the call, s (one or the other end, or
 * between: "sometimes"); up to this many squares (fewer with others in the game, each square being sent to them twice a second); how fast
 * each spreads, of a second; the share of those that are embers, landing EMBER_JUMP squares off, over a road as like as not. It goes on into
 * the trees past the hoses' reach (`deep` squares): those burn themselves down in DEEP_FOR s, DEEP_LAST with nothing left by the road.
 */
const WILD_AFTER = [70, 130], WILD_SIZE = 240, WILD_SIZE_NET = 130, WILD_SPREAD = 0.34, EMBERS = 0.16, EMBER_JUMP = [2, 4];
// (90-150 s at first: round Saltmouth's mountain the first engine took 260 s, and found the trees burnt down.)
const DEEP_FOR = [260, 420], DEEP_LAST = 12;
/** "That fire engine should call for backup": one engine for this many squares burning, asked for this often, s, once one is there. Nobody
 *  there this long after it took off, s: Control sends one more. A train or a plane crash: this many at once. */
const PER_ENGINE = 14, BACKUP_EVERY = 12, WILD_ALONE = 100, MAJOR_ENGINES = 3;
const SPREAD = 0.18;
const CATCH = 1 / 6;
/** An engine sprays what is within this, m; puts out this much of a square a second. */
const REACH = 42;
/** A square catches only this near a road's middle, m: in reach of an engine on it. */
const FIRE_ROAD = 34;
/** Engines sent together leave this far apart, s; keep this far behind one another, m; spray from spots this far apart, m. */
const ENGINE_GAP = 6;
const FOLLOW = 16;
const SPOT_APART = 14;
const DOUSE = 0.22;
/** Nobody there in this long, s: it burns itself out slowly. */
const BURN_OUT_AFTER = 300;
/** The ambulance in the traffic: one at a time, no sooner than this apart, s. */
const AMB_EVERY = [150, 330];

const FLAMES_PER = 5;
/** The smoke: how many puffs, how big, m; a wild fire's, seen over the hill. */
const SMOKE_N = 280, SMOKE_SIZE = 14, SMOKE_WILD = 24;
/** In the fire: damage a second at first, at most, and how long to get there, s (Emergency._burn). */
const BURN_RATE = 0.04, BURN_MAX = 0.14, BURN_RAMP = 4;
/**
 * No grass fires: "I don't want grass fires ... I want either to be forest fires ... even in the town centres, there can be fires ...
 * in buildings and make it look pretty realistic. And have that people are trapped." A building's front: a window every BLD_COL m
 * across, a floor every BLD_FLOOR m, the lowest BLD_FLOORS floors, and a low one's roof. Its front within BLD_ROAD of a road before it.
 */
const BLD_COL = 5, BLD_FLOOR = 3.3, BLD_FLOORS = 6, BLD_ROAD = 26;
/** Of the fires, this share in a building (the rest in a wood; whichever there is, if not both). */
const BUILDING_SHARE = 0.65;
/** Of the building fires with the docks in range, how many are there, and of those how many on the ship: "I can imagine a fire is at a
 *  container yard. That'd be super cool." Left to chance it was 40 of the city's 3,600 buildings, and nobody would have seen one. */
const PORT_SHARE = 0.2, SHIP_SHARE = 0.3;
/** An ambulance waits while a car fire burns this near its casualty, m (Emergency.carAlight). */
const CAR_FIRE_NEAR = 25;
/** Fires remembered per map, and how far from all of them a new one is, m (Emergency._recentFires). */
const RECENT_FIRES = 8, RECENT_APART = 150;
/**
 * A wood: this many trunks in the 7 by 7 squares round a square for a fire to start there; a square catches only under trees (one in it
 * or the eight round it), within a hose's reach of a road (_burnable). The city's woods are thin: at 8 trunks in 5 by 5, 7 places on the
 * whole map would do; at 4, 56. Wexbury's stand back from the roads: of its 806 thick enough, 743 are past an engine's reach, and 43
 * places do at 4 in 7 by 7. A building, where there is none in range.
 */
const WOOD_TREES = 4;
/**
 * Someone trapped: how long from the call, s: the drive from the station along the roads at TRAPPED_PACE m/s, plus TRAPPED_BASE, plus
 * TRAPPED_PER a window that can burn; TRAPPED_HOT times as fast with the fire at a window next to theirs. Off the straight line it was
 * unfair both ways: the computer's two engines alone put out a fire 894 m off with 68 s of 169 to spare, and took 129 s to one 735 m off.
 */
// TRAPPED_BASE 35 to 60 with the slower hose on a building (servicemode HOSE_DOUSE_BUILDING): putting it out went from 2-7 s to 21-39 s.
// "Make the fire more time critical ... it's a little bit too easy at the moment." tests/firehose.js trapped(): arriving at 14 m/s (the
// computer's engines' pace, which they kept), seconds left when it went out: alone 25, 3, 16 and one lost (18 windows); with the other
// two engines 4, 10, 17. So it was only easy driven faster than that, as a player does: TRAPPED_PACE 14 to 17 (a fifth less drive time),
// and TRAPPED_HOT 1.25 to 1.6 (the fire next to them: the clock goes much faster, so where you point matters).
// "Make it so that you have a bit less time." TRAPPED_BASE 60 to 55 (window.__trappedBase to try others). trapped(5, base, 4, false, 17,
// 17), arriving at a player's 17 m/s, reloaded between: 60, four out of five saved with 21, 3, 50, 29 s left; 55, four with 21, 5,
// 25, 21; 50, one (4 s left) and four lost. 50 was much more than a bit.
const TRAPPED_PACE = window.__oldTrapped ? 14 : 17, TRAPPED_BASE = 55, TRAPPED_PER = 2, TRAPPED_HOT = window.__oldTrapped ? 1.25 : 1.6;
/**
 * In your fire engine's game the other two are backup, leaving this long after the call: the fire is yours to beat. With them going at
 * once, a run sat at the station still saved the person trapped.
 */
const BACKUP_AFTER = 45;
/** A side road into a junction the cordon's walk out went through: blocked this far down it, m (Emergency._walkOut). */
const SIDE_OUT = 14;
/** The hospital's ambulances: three, one to a call. "There's 3 ambulances and only one goes on one call at a time, not like the fire engines." */
const AMB_BAYS = [18.5, 23, 14];
/**
 * The roads they take: down an alley only if there is truly no other way. Wexbury's fire engine was routed down Pump Alley (7 m)
 * and spent a minute and a half wedged at the mouth of it.
 */
const BIG_ROADS = { midSteep: true, weight: (e) => (e.inTown && (e.kind === 'alley' || e.width < 6) ? 24 : e.kind === 'alley' || e.width < 8 ? 8 : 1) };
const NO_UTURN = { ...BIG_ROADS, noUTurn: true };
const LEAVING = { noTurnRound: true };
/** A fire engine on its way: no turn-round where it is, but back down the road from the junction ahead is allowed (RoadGraph). */
const NO_TURN_HERE = { ...BIG_ROADS, noTurnHere: true };
/**
 * A fire engine going home, done: turned round where it stands only when that saves HOME_UTURN s or more (5 s otherwise, RoadGraph's
 * UTURN_COST). "When a fire engine's finished ... going back to the fire station, try and favour to not turn round ... Because otherwise
 * they end up just kind of getting a bit stuck." `window.__oldHomeTurn` for the old way.
 */
const HOME_UTURN = 40;
const HOME_ROADS = { ...BIG_ROADS, uTurnCost: HOME_UTURN };

export class Emergency {
  constructor(game) {
    this.game = game;
    /** The hospital's three (AMB_BAYS); `ambulance` is the first, kept for what asks for one. */
    this.ambulances = [];
    this.engines = [];
    this.fire = null;
    this.nextFire = FIRE_FIRST + Math.random() * 120;
    this.nextAmbient = 60 + Math.random() * 90;
    this.ambient = null;
    this.calls = 0;
    this.pending = [];
    /** Police closing the road at a fire: { edge, along, sgn } waiting for a moment nobody is looking; then the cordons themselves. */
    this.cordonPlan = [];
    this.cordons = [];
    const lm = game.landmarks;
    if (!lm || window.__noEmergency) return;
    // A multiplayer guest: the host's fire, engines, ambulance and cordons, as it says (applyNet, mirrorUpdate). "I don't think even the
    // fire truck's synced with multiplayer. Also, the fire itself doesn't sync." Its own parked here never moved while the host's went.
    this.mirror = !!(session.active && !session.isHost);
    /** On a guest: the host's last word on the fire, and its cordons' cones, by cordon id. */
    this.netFire = null;
    this.netCones = new Map();
    const mine = this.mirror ? 'none' : game.serviceMode;
    if (lm.hospital && lm.hospital.site) {
      const h = lm.hospital;
      this.hospital = h;
      /** Where the ambulance parks, and where yours starts and delivers (game/servicemode.js). */
      this.ambulanceBays = AMB_BAYS.map((u) => spot(h, u, -1.5));
      this.ambulanceBay = this.ambulanceBays[0];
      // Yours, when you are the ambulance, is the first bay's: the other two the computer's.
      if (!this.mirror) for (const [i, b] of this.ambulanceBays.entries()) if (!(mine === 'ambulance' && i === 0)) this.ambulances.push(new Responder(game, 'ambulance', b));
    }
    if (lm.fire && lm.fire.site) {
      const f = lm.fire;
      this.station = f;
      // Six, one in front of each bay: "make the actual fire station just have 6 fire engines ... make it the actual fire station bigger".
      // (It was three.) There all along: made at the station when called, they appeared in front of a player waiting there.
      // With you in one (Game.serviceMode), the other five: yours is the first here, where it has always been.
      this.engineBays = ENGINE_BAYS.map((u) => spot(f, u, -6));
      for (const [i, b] of this.engineBays.entries()) if (!(mine === 'fireengine' && i === 0) && !this.mirror) this.engines.push(new Responder(game, 'fireengine', b));
    }
    // The boat station's own, for its side of the mountain only: "it needs to actually respond to fires, but only fires that are on that
    // side ... it can send more units if needed ... it stops fire engines coming all the way."
    const cb = game.world && game.world.__map && game.world.__map.coastEngine;
    if (cb && this.engines.length && !this.mirror && !game.daily && !window.__noCoastEngine) {
      const r = new Responder(game, 'fireengine', cb);
      r.covers = (f) => f.x < cb.east;
      this.engines.push(r);
    }
    this._buildFx();
  }

  /** The first of the hospital's ambulances (or null). */
  get ambulance() { return this.ambulances[0] || null; }

  /** One at the hospital, free to go: one to a call. */
  _freeAmbulance() {
    return this.ambulances.find((a) => a.v && !a.v.removed && !a.v.disabled && a.state === 'home') || null;
  }

  // ------------------------------------------------------------------ calls

  /**
   * A serious crash at `at`: the ambulance, if it is home. `who`: 'public' (one of yours with somebody's car) or 'officer' (a
   * police car smashed), and the unit saying it.
   */
  callEMS(at, who, unit, forV = null) {
    const g = this.game, a = this._freeAmbulance();
    if (forV) forV.emsReported = true;
    // You are the ambulance (Game.serviceMode): the call is yours.
    if (g.service && g.service.kind === 'ambulance') return g.service.emsCall(at, forV, who, unit);
    if (!a) return false;
    const road = g.roadName(at);
    if (who === 'officer' && unit) {
      g.say('emsOfficer', [
        (x) => `${x.cs}, officer injured ${x.road}. We need EMS here now.`,
        (x) => `${x.cs}, officer down ${x.road}. Requesting an ambulance urgently.`,
      ], { cs: unit.callsign, road }, true, { every: 20, final: true });
    } else if (unit) {
      g.say('emsPublic', [
        (x) => `${x.cs}, we have a member of the public injured ${x.road}. We need EMS.`,
        (x) => `${x.cs}, member of the public hurt ${x.road}. Requesting an ambulance.`,
      ], { cs: unit.callsign, road }, true, { every: 20, final: true });
    } else {
      g.say('emsControl', [
        (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
        (x) => `Control, all units, a member of the public injured ${x.road}. EMS have been called.`,
      ], { road }, true, { every: 20, final: true });
    }
    a.send(at, EMS_WAIT);
    // The car it is for: treated once it has been and gone (Crashes: the unit with it waits for that).
    a.forV = forV;
    this.calls++;
    return true;
  }

  /** Big hits on anybody else's car since the last look: the player's doing, or a police car smashed. */
  _watchHits() {
    const g = this.game, p = g.player;
    if (!p || p.isAircraft || g.daily) return;
    // You into the ambulance or a fire engine, a knock or more by your own car's jolt (theirs is small: 4-6.5 t): the police come to
    // look (Crashes.serviceHit).
    const ph = p.lastHit;
    if (ph && ph.at !== this._playerHit) {
      this._playerHit = ph.at;
      if (!ph.ground && !ph.edge && ph.dv > SERVICE_HIT && g.crashes) {
        for (const r of [...this.ambulances, ...this.engines]) {
          const v = r && r.v;
          if (!v || v.removed) continue;
          const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
          // Yours, not its: parked or stopped at the call, or you the faster. Waiting on the station's apron as they pulled out, the
          // engine nudging you was you hitting a fire engine.
          const still = r.state === 'home' || r.state === 'there' || r.delay > 0;
          if (gap < 2.5 && (still || p.speed > v.speed + 2)) { g.crashes.serviceHit(v); break; }
        }
      }
    }
    for (const v of g.vehicles) {
      const h = v.lastHit;
      if (!h || h.at === v._emsSeen || v === p || v.remote) continue;
      v._emsSeen = h.at;
      if (h.ground || h.edge) continue;
      // Yours: your car jolted at the same moment, close by, and nothing else closer (a fire engine into a car beside you is not you).
      const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
      const near = gap < 3 && !!p.lastHit && Math.abs(p.lastHit.at - h.at) < 300 && !(g.crashes && g.crashes._otherNearer(v, gap));
      if (v.isService) continue;
      if (!(h.dv > (window.__emsHit || EMS_HIT))) continue;
      const unit = v.isPolice ? g.dispatcher.units.find((u) => u.vehicle === v)
        || (g.sideUnits ? g.sideUnits().find((u) => u.vehicle === v) : null) : null;
      // Called in a little later, not the moment it happens: "the police were searching for me ... and they weren't even near the
      // civilian car, and they instantly said, a civilian has been injured". EMS_DELAY s on (the injured officer's own call sooner),
      // by a unit that is there and can see it, or else Control has it from the public.
      const at = { x: v.position.x, y: v.position.y, z: v.position.z };
      if (v.isPolice) {
        // Put out of it by a big smash: one that was all but wrecked already and only knocked is left where it is.
        if (v.disabled && !this.pending.some((c) => c.v === v)) this.pending.push({ at, v, who: 'officer', unit, t: 2 + Math.random() * 3 });
      } else if (near && !(v.injured && !v.treated) && !this.pending.some((c) => c.v === v)) {
        // Hurt: the driver cannot ring anybody. Somebody who saw it does, after a while; or, with nobody about, the first car to come
        // past it. "There were no other cars nearby. Like, how did they know? Because if the driver was injured, they're not going to
        // be going to call police, are they? Or EMS." The hit and run waits on the same call (Crashes, `injured`).
        v.injured = true;
        v.treated = false;
        v.emsReported = false;
        v._injuredAt = g.clock;
        const seen = this._witness(at, v);
        this.pending.push({ at, v, who: 'public', passer: !seen, left: PASSER_WAIT,
          t: EMS_DELAY[0] + Math.random() * (EMS_DELAY[1] - EMS_DELAY[0]) });
      }
    }
  }

  // ------------------------------------------------------------------ the road closed at a fire

  /**
   * "With a forest fire, I think police units should rush there before the fire engines get there, and kind of almost section that bit
   * off with cones ... if the fire is on a road or very near a road, then just spawn 2 police roadblocks. As long as the player can't
   * see them being spawned." A police car across the middle of the road and a line of cones either side of it, CORDON_OUT m each way
   * along the road from the fire, facing out. "And make sure the police move out the way for the fire engines": the car pulls in to
   * the kerb on the fire side while one comes through (_cordonUpdate), and back.
   */
  /**
   * A train off the rails by a level crossing, out of sight, on its side and alight from end to end; someone trapped in it. False if
   * the map has no railway (the city) or every crossing is in view. The trains stop running (Railway.off) until the wreck is cleared.
   */
  startTrainCrash(outOfSight = false) {
    const g = this.game, rw = g.world && g.world.__map && g.world.__map.railway;
    // Now one you see happen (game/derail.js): armed, it waits for a crossing in view. "You need to be able to see it derail and make it
    // look really good." This one, out of sight, if none comes into view (or `window.__oldTrainCrash`).
    if (!outOfSight && g.derail && !window.__oldTrainCrash && !this.fire && !this.wreck && !this.planeComing()) {
      if (!g.derail.arm()) return false;
      this._trainAt = g.clock;
      return true;
    }
    if (this.fire || !this.engines.length || !rw || !rw.rail.cross || !rw.rail.cross.length || this.wreck || this.planeComing()) return false;
    const p = g.player.position;
    const ok = rw.rail.cross.filter((c) => !g.seenByAnyone({ x: c.x, y: 0, z: c.z }) && g.graph.edges[c.edge]);
    if (!ok.length) return false;
    // Not on top of you, not across the map: nearest to 400 m.
    ok.sort((a, b) => Math.abs(dist2(a.x, a.z, p.x, p.z) - 400) - Math.abs(dist2(b.x, b.z, p.x, p.z) - 400));
    const cr = ok[0];
    const f = this.fire = { kind: 'train', major: true, t: 0, big: true, cells: new Map(), called: false, out: false, x: cr.x, z: cr.z, spots: [] };
    this._buildWreck(rw, cr, f);
    f.size = f.spots.length;
    // Most of it alight from the start: "fire all over it".
    for (const o of f.spots) if (Math.random() < 0.8) f.cells.set(o.key, { ...o, heat: 0.45, burning: true, phase: Math.random() * 10 });
    // Someone trapped on the cab's side, waving: the ambulances' to take once it is out (the building fire's way: Emergency._standby).
    const top = this.wreck.cars[0];
    const sr = this._sprayRoad(cr.x, cr.z);
    const e = sr ? sr.edge : g.graph.edges[cr.edge], along = sr ? sr.along : cr.along;
    const st = pointAlong(e, Math.max(2, Math.min(e.length - 2, along + (along + 28 < e.length - 2 ? 28 : -28))));
    // The ambulances' places, beside the wreck along the crossing's road, either side, and off to the side of it: "the ambulances,
    // just have them right next to the train wreck and everything." Back past where the engines stand, now (_ambSpots).
    f.ambAt = this._ambSpots(f, e, along);
    f.trapped = { x: top.x, y: top.y + 1.1, z: top.z, yaw: top.yaw, state: 'trapped', left: 0, max: 0, train: true,
      stage: { x: st.x, z: st.z }, door: { x: sr ? sr.x : cr.x, z: sr ? sr.z : cr.z } };
    f.reportAt = 6;
    this._trainAt = g.clock;
    return true;
  }

  /**
   * A plane down (game/planecrash.js), its pieces settled where they fell: a major incident as a train crash is (f.major), burning
   * where the hoses reach from the road beside it, someone trapped in the front of it. False with a fire already going.
   */
  startPlaneCrash(at, pieces, extra = [], kind = 'plane', rw = null) {
    const g = this.game;
    // A fire or a crash still going: put out and cleared, the plane before it. It used to be refused, pieces and all, if a fire had
    // started while the plane was coming down: "I got the Mayday thing ... it didn't even give me a route ... I didn't think any of the
    // fire engines or ambulances did anything." (No fire starts while one is coming down now either: planeComing.)
    if (this.fire && !this.fire.major) { for (const c of this.fire.cells.values()) { c.burning = false; c.heat = 0; } this._fireUpdate(0); }
    if (this.wreck && !this.fire) this._clearWreck();
    if (this.fire || this.wreck || !this.engines.length) {
      for (const p of pieces) { g.scene.remove(p.mesh); g.world.removeRigidBody(p.body); }
      for (const m of extra) g.scene.remove(m);
      return false;
    }
    // The train come off its rails in view (game/derail.js) as well: kind 'train', the trains stopped till it is cleared (`rw`).
    const f = this.fire = { kind, major: true, t: 0, big: true, cells: new Map(), called: false, out: false, x: at.x, z: at.z, spots: [] };
    this.wreck = { cars: pieces.map((p) => ({ mesh: p.mesh, body: p.body, x: p.x, y: p.y, z: p.z, yaw: p.yaw })), rw, wasOff: false, extra };
    const seen = new Set();
    for (const p of pieces) for (const o of p.along) {
      const r = this._sprayRoad(o.x, o.z);
      if (!r || r.dist > REACH - 4) continue;
      const ci = Math.round(o.x / CELL), cj = Math.round(o.z / CELL), key = `${ci},${cj}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // On the piece where it burns (PlaneCrash._burnSpots gives each its height); its scorch on the ground under it (`gy`), not a
      // dark disc in the air at the top of the wreck: "there seems to be just a circle in the air".
      f.spots.push({ key, i: ci, j: cj, x: o.x, z: o.z, y: o.y ?? p.y, gy: window.__oldWreck ? undefined : g.groundAt(o.x, o.z), tall: 1, row: 1 });
    }
    // Nothing near enough a road (not expected: the site is within 30 m of one): the middle of it, all the same.
    if (!f.spots.length) f.spots.push({ key: 'plane', i: 0, j: 0, x: at.x, z: at.z, y: at.gy + 2, tall: 1, row: 1 });
    f.size = f.spots.length;
    for (const o of f.spots) if (Math.random() < 0.85) f.cells.set(o.key, { ...o, heat: 0.55, burning: true, phase: Math.random() * 10 });
    const top = pieces.find((p) => p.name === 'front') || pieces[0] || { x: at.x, y: at.gy + 2, z: at.z, yaw: 0 };
    const sr = this._sprayRoad(at.x, at.z);
    const e = sr.edge, along = sr.along;
    const st = pointAlong(e, Math.max(2, Math.min(e.length - 2, along + (along + 28 < e.length - 2 ? 28 : -28))));
    f.ambAt = this._ambSpots(f, e, along);
    f.trapped = { x: top.x, y: top.y + 0.6, z: top.z, yaw: top.yaw, state: 'trapped', left: 0, max: 0, train: true, plane: kind === 'plane',
      stage: { x: st.x, z: st.z }, door: { x: sr.x, z: sr.z } };
    f.reportAt = 2;
    return true;
  }

  /**
   * Where the ambulances wait at a major incident (f.ambAt), on its road `e` either side of `along`. They were 20 and 30 m off it, on
   * the very stretch the engines stand on to spray (sprayFrom), and counted there 9 m short of it (ARRIVE), across the road: "the
   * ambulances got here first and are blocking the road, and the fire engines can't get through ... they need to kind of stay back a bit
   * at the side of the road and pull over to the side of the road so the fire engines can get through. Because obviously sometimes like
   * the plane's blocking the entire road." Now AMB_BACK m beyond the furthest the engines could stand (the spray spots on this road,
   * SPOT_APART either side), round a bend if the road goes on, in to the kerb and right up to it (`stop`); the two nearer first, then
   * one behind each. (`window.__oldAmbBack`: as before.)
   */
  _ambSpots(f, e, along) {
    const g = this.game;
    if (window.__oldAmbBack) {
      return [20, -20, 30].map((d) => {
        const a = Math.max(2, Math.min(e.length - 2, along + d)), q = g.graph.pointAt(e, a), side = e.width * 0.5 - 1.6;
        return { x: q.x - q.tz * side * Math.sign(d), z: q.z + q.tx * side * Math.sign(d) };
      });
    }
    let lo = along, hi = along;
    for (const o of f.spots) {
      const r = this._sprayRoad(o.x, o.z);
      if (r && r.edge === e) { lo = Math.min(lo, r.along); hi = Math.max(hi, r.along); }
    }
    const out = [];
    for (const back of [AMB_BACK, AMB_BACK + AMB_GAP]) {
      for (const sgn of [1, -1]) {
        const a = sgn > 0 ? hi : lo, q = g.graph.pointAt(e, Math.max(0, Math.min(e.length, a)));
        const t = g.graph.edgeDirection(e, Math.max(0, Math.min(e.length, a)), { x: 0, z: 1 });
        const w = g.graph.walkAhead(q.x, q.z, t.x * sgn, t.z * sgn, SPOT_APART + back);
        if (!w) continue;
        const ne = g.graph.nearestEdge(w.x, w.z, 20), side = (ne ? ne.edge.width : e.width) * 0.5 - AMB_KERB;
        out.push({ x: w.x - w.dz * side, z: w.z + w.dx * side, stop: 2.5 });
      }
    }
    return out.length ? out : [{ x: f.x, z: f.z }];
  }

  /** The carriages (the train's own bodywork, Railway.cars), each a fixed box, and the spots on them that burn. */
  _buildWreck(rw, cr, f) {
    const g = this.game, W = this.wreck = { cars: [], wasOff: rw.off, rw };
    rw.off = true;
    const seen = new Set();
    WRECK.forEach((w, i) => {
      const src = rw.cars[i === 0 ? 0 : Math.min(i, rw.cars.length - 2)];
      const sc = cr.s + w.s, a = rw._pose(sc + 6), b = rw._pose(sc - 6);
      const tx = a.x - b.x, tz = a.z - b.z, tl = Math.hypot(tx, tz) || 1, ux = tx / tl, uz = tz / tl;
      const x = (a.x + b.x) * 0.5 + uz * w.off, z = (a.z + b.z) * 0.5 - ux * w.off;
      const yaw = Math.atan2(ux, uz) + w.yaw + (w.s < 0 ? Math.PI : 0);
      const ground = g.groundAt ? g.groundAt(x, z) : 0;
      const side = Math.abs(Math.abs(w.roll) - Math.PI / 2) < 0.1;
      const y = ground + (side ? 1.45 : 1.9);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, w.roll, 'YXZ'));
      const mesh = new THREE.Mesh(src.mesh.geometry, src.mesh.material);
      mesh.castShadow = true;
      mesh.name = 'wreck';
      mesh.position.set(x, y, z);
      mesh.quaternion.copy(q);
      g.scene.add(mesh);
      const body = g.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
      g.world.createCollider(RAPIER.ColliderDesc.cuboid(1.4, 1.85, 11.5).setTranslation(0, 0.2, 0).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
      const topY = ground + (side ? 2.9 : 3.6);
      W.cars.push({ mesh, body, x, y: topY, z, yaw });
      // Burning along it, as far as the hoses reach from the crossing's road; one to a square of the grid (as the guests draw them).
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      for (const d of [-8, -2.5, 3, 8.5]) {
        const px = x + fx * d, pz = z + fz * d;
        if (dist2(px, pz, cr.x, cr.z) > 40) continue;
        const ci = Math.round(px / CELL), cj = Math.round(pz / CELL), key = `${ci},${cj}`;
        if (seen.has(key)) continue;
        seen.add(key);
        f.spots.push({ key, i: ci, j: cj, x: px, z: pz, y: topY, gy: window.__oldWreck ? undefined : g.groundAt(px, pz), tall: 1, row: 1 });
      }
    });
  }

  /** The wreck away, the trains back. */
  _clearWreck() {
    const W = this.wreck, g = this.game;
    if (!W) return;
    for (const c of W.cars) { g.scene.remove(c.mesh); g.world.removeRigidBody(c.body); }
    for (const m of W.extra || []) g.scene.remove(m);
    if (W.rw) W.rw.off = W.wasOff;
    this.wreck = null;
  }

  _wreckUpdate() {
    const g = this.game, W = this.wreck;
    if (!W || this.fire) return;
    if (g.clock - (this._outAt || 0) < TRAIN_CLEAR) return;
    if (W.cars.some((c) => g.seenByAnyone({ x: c.x, y: c.y, z: c.z }))) return;
    this._clearWreck();
  }

  /**
   * The call: every engine, every ambulance, police on every road in, and the helicopter over it. "Every single fire engine comes out,
   * and there's like police just everywhere ... blocking off roads ... send all 3 ambulances ... massive like this disaster basically."
   * "Send airborne up with a spotlight and stuff ... to survey the scene ... SUVs, police cars ... no interceptor police cars."
   * Not offered to your fire engine: yours (ServiceMode._mine), and the others with you.
   */
  _trainCall(f) {
    const g = this.game, road = g.roadName({ x: f.x, z: f.z });
    if (f.kind === 'plane') {
      g.say('planeCrash', [
        (x) => `Control, all units, major incident. A passenger aircraft has come down ${x.road}. All fire, ambulance and police units respond.`,
        (x) => `Control, all units, declaring a major incident. Aircraft down ${x.road}, wreckage burning, casualties reported. Every available unit to attend.`,
        (x) => `Control, all units, plane crash ${x.road}. All fire crews, all ambulances, every police unit to attend now.`,
      ], { road }, true, { every: 1, final: true });
    } else g.say('trainCrash', [
      (x) => `Control, all units, major incident. A train has derailed ${x.road} and is on fire, persons trapped. All fire, ambulance and police units respond.`,
      (x) => `Control, all units, declaring a major incident. Derailed train ${x.road}, carriages alight, casualties reported. Every available unit to attend.`,
      (x) => `Control, all units, train crash ${x.road}, carriages on their side and burning. All fire crews, all ambulances, police to close the roads.`,
    ], { road }, true, { every: 1, final: true });
    if (g.service && g.service.kind === 'fireengine') g.service._mine = f;
    if (g.service && g.service.criticalCall) g.service.criticalCall(f);
    if (!this.noBackup) this.dispatchEngines(MAJOR_ENGINES);
    // The ambulances up the road, waiting for it to be out; yours told where (ServiceMode.fireCall).
    const tr = f.trapped;
    f.ambs = [];
    if (g.service && g.service.kind === 'ambulance' && g.service.fireCall) g.service.fireCall(tr, f);
    let k = 0;
    const taken = new Set();
    for (const a of this.ambulances) {
      // Whatever it is doing, dropped: "whatever any ambulance service or fire engine is doing, just cancel it and send everything
      // there". Its call's casualty waits (the car stays hurt till another comes). (`window.__oldMajorAmb`: only those free.)
      const free = ['home', 'back', 'parking'].includes(a.state);
      if ((!free && window.__oldMajorAmb) || !a.v || a.v.removed || a.v.disabled) continue;
      if (!free) { a.forV = null; a.onDone = null; a.rescue = null; a.fire = false; }
      const along = { x: tr.stage.x + (k % 2 ? 6 : -6) * Math.floor((k + 1) / 2), z: tr.stage.z };
      a._parking = null;
      // The nearest place left to it: not the far side's, through the wreck, when one this side is free.
      let to = f.ambAt[k % f.ambAt.length];
      if (!window.__oldAmbBack && !window.__oldAmbAt && a.v) {
        const left = f.ambAt.filter((q) => !taken.has(q));
        if (left.length) to = left.reduce((b, q) => (dist2(q.x, q.z, a.v.position.x, a.v.position.z) < dist2(b.x, b.z, a.v.position.x, a.v.position.z) ? q : b));
        taken.add(to);
      }
      a.send(window.__oldAmbAt ? (k ? along : tr.stage) : to, 1e9, false, a.state === 'home' ? k * ENGINE_GAP : 0);
      if (!k && !(g.service && g.service.kind === 'ambulance')) a.rescue = tr;
      else f.ambs.push(a);
      k++;
    }
    // Police: on every road in, two rings out, SUVs and patrol cars.
    if (!window.__noCordon) {
      const before = this.cordonPlan.length;
      this._planCordon(f, [CORDON_OUT, CORDON_OUT * 2.4]);
      this.cordonPlan.slice(before).forEach((c, i) => { c.kind = i % 2 ? 'suv' : 'patrol'; });
    }
    if (g.helicopter && !window.__noTrainHeli) g.helicopter.survey = { x: f.x, z: f.z };
    // Where it is, in every game but a shared one: "it didn't even give me a route ... I didn't know even where the plane had crashed
    // ... It should be on every single mode except multiplayer." The police are sent by PoliceJobs, the fire engine and the ambulance
    // by ServiceMode; running from them, a notice and the route, unless you are already going somewhere.
    if (!g.service && !g.soloPolice && !session.active && g.hud) {
      g.hud.notice('MAJOR INCIDENT', `${f.kind === 'plane' ? 'Plane down' : 'Train crash'} ${road}. Every fire engine, ambulance and police car is going.`, 8);
      if (!g.hud.nav) { const s = this._sprayRoad(f.x, f.z); g.hud.setNav(s ? s.x : f.x, s ? s.z : f.z); this._majorNav = true; }
    }
  }

  /** Where a train crash is, while it burns and has been called in: for the dispatcher, which sends every patrol car to it. */
  majorPoint() {
    const f = this.fire;
    if (f && f.major && f.called) return { x: f.x, z: f.z };
    // Out, and still there until the ambulance has been: "after the fire's been put out, the police cars still don't wait until the
    // ambulance gets there". As the cordons (CORDON_HOLD at most).
    const l = this._lastFire;
    if (l && l.major && l.trapped && l.trapped.state === 'safe' && this.game.clock - (this._outAt || 0) < CORDON_HOLD) return { x: l.x, z: l.z };
    return null;
  }

  /** Out: the other ambulances in to the wreck as well, a while there each, and home. */
  _trainAmbulancesIn(f) {
    (f.ambs || []).forEach((a, i) => {
      if (!a.v || a.v.removed || a.state === 'home') return;
      a.patient = true;
      // Already beside it: a while where it is, then home.
      const d = f.trapped.door, at = window.__oldAmbAt ? { x: d.x + (i % 2 ? 7 : -7), z: d.z + (i % 2 ? 4 : -4) } : { x: a.v.position.x, z: a.v.position.z };
      a.send(at, EMS_WAIT + 4 * i);
    });
  }

  _planCordon(f, rings = [CORDON_OUT]) {
    const s = this._sprayRoad(f.x, f.z);
    if (!s || s.dist > CORDON_NEAR) return;
    for (const out of rings) for (const sgn of [-1, 1]) {
      // Along the roads, on through a junction if the fire's road runs out first: a fire near the end of a short road had no room for
      // one (it skipped any less than 22 m out), "sometimes when a fire happens, the police roadblock doesn't appear".
      const sides = [];
      let at = this._walkOut(s.edge, s.along, sgn, out, window.__oldCordonSides ? null : sides);
      // Never in a tunnel: a car across it has nowhere to make way to, and the engine it was for sat behind it. At the mouth, clear of it.
      if (at && at.edge.tunnel && !window.__oldToPoint) {
        at = this._walkOut(at.edge, at.along, at.sgn, (at.sgn > 0 ? at.edge.length - at.along : at.along) + TUNNEL_CLEAR);
        if (at && at.edge.tunnel) at = null;
      }
      // Not two on one spot (a second ring, a side road reached both ways).
      const dup = (c) => this.cordonPlan.some((o) => o.edge === c.edge && Math.abs(o.along - c.along) < 20)
        || this.cordons.some((k) => k.edge === c.edge && dist2(k.x, k.z, ...(() => { const q = this.game.graph.pointAt(c.edge, c.along); return [q.x, q.z]; })()) < 20)
        // Nor two on top of each other at a junction, on two of its roads: two police cars 7 m apart in the mouth of it, between them
        // most of the way through, and an ambulance driven into one of them (tests/cordonpass.js). (`window.__oldCordonDup`.)
        || (!window.__oldCordonDup && (() => {
          const gr = this.game.graph, q = gr.pointAt(c.edge, c.along);
          return this.cordonPlan.some((o) => { const r = gr.pointAt(o.edge, o.along); return dist2(r.x, r.z, q.x, q.z) < CORDON_APART; })
            || this.cordons.some((k) => dist2(k.x, k.z, q.x, q.z) < CORDON_APART);
        })());
      if (at && !dup(at)) this.cordonPlan.push({ edge: at.edge, along: at.along, sgn: at.sgn, wait: CORDON_SEEN_WAIT });
      // And every other road into a junction it went through: "if there's say like a 4-direction road, the cars still just end up
      // managing to get through the roadblock because there's different roads going onto that ... sometimes there needs to be like
      // 4 different directions all blocked." A little way down each, away from the junction.
      for (const sd of sides) if (!dup(sd)) this.cordonPlan.push({ edge: sd.edge, along: sd.along, sgn: sd.sgn, wait: CORDON_SEEN_WAIT });
    }
  }

  /**
   * `dist` m along the roads from `along` on `e`, going `sgn` (+1: towards e.b); through a junction by the straightest road on. As far as
   * a dead end allows if that is 30 m or more; else null.
   */
  _walkOut(e, along, sgn, dist, sides = null) {
    const gr = this.game.graph;
    let left = dist;
    for (let guard = 0; guard < 6; guard++) {
      const room = sgn > 0 ? e.length - along : along;
      if (room - 8 >= left) return { edge: e, along: along + sgn * left, sgn };
      const nodeId = sgn > 0 ? e.b : e.a, node = gr.nodes[nodeId];
      const dir = gr.edgeDirection(e, sgn > 0 ? e.length - 0.5 : 0.5, { x: 0, z: 1 });
      const dx = dir.x * sgn, dz = dir.z * sgn;
      let best = null, bd = -0.2;
      for (const id of node ? node.edges : []) {
        const o = gr.edges[id];
        if (!o || o === e || o.dead || o.cut || o.kind === 'alley' || o.kind === 'track' || o.width < 6 || o.length < 20) continue;
        const os = o.a === nodeId ? 1 : -1;
        const od = gr.edgeDirection(o, os > 0 ? 0.5 : o.length - 0.5, { x: 0, z: 1 });
        const dot = (od.x * dx + od.z * dz) * os;
        if (dot > bd) { bd = dot; best = { o, os }; }
      }
      const used = dist - left + Math.max(0, room - 8);
      left -= Math.max(0, room);
      if (!best) return used >= 30 && room > 8 ? { edge: e, along: sgn > 0 ? e.length - 8 : 8, sgn } : null;
      // The roads into this junction it does not take: each blocked SIDE_OUT m down it, facing away.
      if (sides) {
        for (const id of node.edges) {
          const o = gr.edges[id];
          if (!o || o === e || o === best.o || o.dead || o.cut || o.kind === 'track' || o.length < SIDE_OUT + 8) continue;
          const os = o.a === nodeId ? 1 : -1;
          sides.push({ edge: o, along: os > 0 ? SIDE_OUT : o.length - SIDE_OUT, sgn: os });
        }
      }
      e = best.o; sgn = best.os; along = sgn > 0 ? 0 : e.length;
    }
    return null;
  }

  /** One police car to a burning car: driven in from out of sight along its road, stopped short of it, lights on, until the fire is out. */
  _sceneCar(f) {
    const g = this.game, s = this._sprayRoad(f.x, f.z);
    if (!s || s.dist > CORDON_NEAR * 1.5) return;
    for (const sgn of Math.random() < 0.5 ? [-1, 1] : [1, -1]) {
      const stop = this._walkOut(s.edge, s.along, sgn, 11);
      if (!stop) continue;
      const p = g.graph.pointAt(stop.edge, stop.along);
      const k = this._driveInCordon({ edge: stop.edge, along: stop.along, sgn: stop.sgn, kind: 'patrol' }, p);
      if (!k) continue;
      k.scene = f;
      k.arriveFor = 0;
      k.said = false;
      this.cordons.push(k);
      return;
    }
  }

  /** The scene car: on its way in, then stopped short of the fire with its lights on, taking the description of whoever did it. */
  _sceneCarUpdate(k, dt) {
    const g = this.game, v = k.v, f = k.scene;
    if (k.state === 'arrive') {
      const gap = dist2(v.position.x, v.position.z, k.x, k.z);
      k.driver.avoid(g.vehicles, dt, null);
      if (gap > 6 && k.driver.hasPath) { v.setControls(k.driver.followPath(dt, Math.min(18, 3 + gap * 0.3))); return; }
      if (gap > 6) { v.setControls(k.driver.driveTo({ x: k.x, z: k.z }, 6, dt)); return; }
      k.state = 'block';
    }
    v.onCall = true;
    v.setControls({ throttle: 0, brake: v.forwardSpeed > 0.4 ? 1 : 0, steer: 0, handbrake: v.speed < 0.6 ? 1 : 0 });
    if (v.gear < 0) v.gear = 1;
    if (k.said) return;
    k.said = true;
    // Your car on file, if it was you: not before it has got there.
    if (f.byPlayer && g.crashes && g.crashes._file && g.heat.value <= 0 && !g.daily) g.crashes._file('hitrun');
    g.say('wreckScene', [
      () => 'Control, unit on scene at the burning vehicle. Holding here until the fire crew arrive.',
      () => 'Control, we are at the vehicle fire. Keeping the road clear for the engine.',
    ], {}, false, { every: 15 });
  }

  _cordonUpdate(dt) {
    const g = this.game;
    this._cordonCheck = (this._cordonCheck || 0) - dt;
    if (this._cordonCheck <= 0) {
      this._cordonCheck = 0.5;
      for (const c of this.cordonPlan.slice()) {
        c.wait -= 0.5;
        const p = g.graph.pointAt(c.edge, c.along);
        const drop = () => this.cordonPlan.splice(this.cordonPlan.indexOf(c), 1);
        if (!this.fire) { drop(); continue; }
        if (!g.seenByAnyone({ x: p.x, y: 0, z: p.z })) {
          drop();
          const k = this._buildCordon(c, p);
          if (k) this.cordons.push(k);
          continue;
        }
        // In view all along (you at the fire, looking down the road): the car comes in from further out, out of sight, lights on, and the
        // cones go down once it is there. It was never made at all after 90 s of being looked at.
        if (c.wait <= 0) {
          drop();
          const k = this._driveInCordon(c, p);
          if (k) this.cordons.push(k);
        }
      }
      // Once the fire is out and the ambulance has been, the car back on patrol and the cones taken away once nobody is looking. "They
      // just despawn. They should after the ambulance has been ... the police car should really just then continue patrol." (The car
      // was taken away with the cones, as soon as nobody was looking, ambulance there or not.) At most CORDON_HOLD s after it went out.
      const held = this.rescue && this.rescue.state === 'safe' && g.clock - (this._outAt || 0) < CORDON_HOLD;
      for (const k of this.cordons.slice()) {
        if ((this.fire || held) && !k.overrun) continue;
        if (k.v && !k.v.removed && !window.__oldCordonGo) this._backOnPatrol(k);
        if (g.seenByAnyone({ x: k.x, y: 0, z: k.z }) || (k.v && !k.v.removed && g.seenByAnyone(k.v.position))) continue;
        this._removeCordon(k);
      }
    }
    for (const k of this.cordons) this._cordonCar(k, dt);
    for (const k of this.cordons) {
      for (const c of k.cones) {
        const t = c.body.translation(), r = c.body.rotation();
        c.mesh.position.set(t.x, t.y, t.z);
        c.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }
  }

  /** Is there level, clear ground for a cordon's car to pull forward on to, to the left (`side` 1) or the right of the road, looking out? */
  _roomAside(p, ox, oz, w, side, gy) {
    const h = Math.atan2(ox, oz) + Math.PI * 0.4 * side, dx = Math.sin(h), dz = Math.cos(h), far = w * 0.5 + 3.2, y = gy(p.x, p.z);
    for (let s = 2; s <= far; s += 1.5) if (Math.abs(gy(p.x + dx * s, p.z + dz * s) - y) > 0.5 + s * 0.12) return false;
    return !raycast(this.game.world, { x: p.x, y: y + 0.9, z: p.z }, { x: dx, y: 0, z: dz }, far, RAY_GROUNDS, null);
  }

  /** The car (at `carAt`, to drive in: no cones yet; else in place, across the road) and the cones, at `p` (`c.sgn`: away from the fire). */
  _buildCordon(c, p, carAt = null) {
    const g = this.game, e = c.edge, w = e.width;
    // Out: away from the fire along the road. Across: the road's left, looking out.
    const ox = p.tx * c.sgn, oz = p.tz * c.sgn, nx = -oz, nz = ox;
    const gy = (x, z) => (g.roadY ? g.roadY(x, z, e) : g.groundAt(x, z));
    // Nose to whichever side it has room to pull on to: always the one, by the Carn Tunnel's mouth that was the rock, and the fire
    // engine it was to let by stood behind it.
    const heading = Math.atan2(ox, oz) + Math.PI * (window.__oldToPoint || this._roomAside(p, ox, oz, w, 1, gy) || !this._roomAside(p, ox, oz, w, -1, gy) ? 0.4 : -0.4);
    const at = carAt || { x: p.x, z: p.z, heading };
    const kind = c.kind || 'patrol';
    const v = g.createVehicle(kind, kind, { x: at.x, y: gy(at.x, at.z) + 0.95, z: at.z }, at.heading, { police: true, spawn: true });
    if (!v) return null;
    v.lampPhase = Math.random();
    v.onCall = true;
    v.setVelocity({ x: 0, y: 0, z: 0 });
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    const k = {
      id: (this._cordonIds = (this._cordonIds || 0) + 1), coneAt: [],
      x: p.x, z: p.z, ox, oz, width: w, v, cones: [], state: carAt ? 'arrive' : 'block', driver: new Driver(v, SKILL.regular),
      block: { x: p.x, z: p.z, heading }, clearFor: 0, edge: e, gy, arriveFor: 0,
      // Out of the way: straight on, nose first, to the kerb, and then straight back. "They could just go forwards to get out of the way
      // ... and then once the fire engines have come past, then they should just go backwards. They don't need to kind of go round in
      // a weird pattern." (It drove itself round to a spot by the kerb and back, three-point turns and all.) Across the road at 0.4 of a
      // half-turn, its front corner then stops just over the kerb and the middle of the road is open.
      // "The police car didn't move out the way enough for the ambulance and me." It went w/2 - 1.2 m on (2.2 to 4.2): on an 8 m road
      // that left about 4.4 m, and an engine or an ambulance down the middle of it touched the car. Now w/2 + 0.4 (3.4 to 6), its front
      // up on the pavement: about 6 m left on the same road.
      clearBy: window.__oldClear ? Math.max(2.2, Math.min(4.2, w * 0.5 - 1.2)) : Math.max(3.4, Math.min(6, w * 0.5 + 0.4)),
    };
    if (!carAt) this._layCones(k);
    return k;
  }

  /**
   * The cones: one straight line kerb to kerb CONE_OUT m out, CONE_GAP apart, with the car's width open in the middle; and a short taper
   * of three in from each kerb. "The cones look a little bit too small, and there's loads of them, a bit messily placed. It needs to be
   * bigger and more proper." They were 0.75 m, a metre apart, and a four-cone taper each side: 20 or so to a cordon.
   */
  _layCones(k) {
    const g = this.game, w = k.width, ox = k.ox, oz = k.oz, nx = -oz, nz = ox;
    if (!this._coneGeo) this._coneGeo = coneGeometry();
    if (!this._coneMat) this._coneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const half = w * 0.5 - 0.6;
    const cone = (out, u) => {
      const cx = k.x + ox * out + nx * u, cz = k.z + oz * out + nz * u;
      const mesh = new THREE.Mesh(this._coneGeo, this._coneMat);
      mesh.castShadow = true;
      g.scene.add(mesh);
      k.coneAt.push(Math.round(cx * 100) / 100, Math.round(cz * 100) / 100);
      const body = addCone(g.world, cx, k.gy(cx, cz) + 0.01, cz, CONE_R, CONE_H);
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      const t = body.translation();
      mesh.position.set(t.x, t.y, t.z);
      k.cones.push({ mesh, body });
    };
    const n = Math.max(2, Math.round((2 * half) / CONE_GAP));
    for (let i = 0; i <= n; i++) {
      const u = -half + (2 * half * i) / n;
      if (Math.abs(u) > 2.4) cone(CONE_OUT, u);
    }
    for (const side of [-1, 1]) for (let i = 1; i <= 3; i++) cone(CONE_OUT + i * 5, side * (half - (i / 4) * Math.max(0, half - 2.6)));
  }

  /** In view: the car put down out of sight further out along the road, to drive in to the cordon. */
  _driveInCordon(c, p) {
    const g = this.game;
    for (let d = 90; d <= 330; d += 40) {
      const at = this._walkOut(c.edge, c.along, c.sgn, d);
      if (!at) break;
      const q = g.graph.pointAt(at.edge, at.along);
      if (g.seenByAnyone({ x: q.x, y: 0, z: q.z })) continue;
      // Facing back towards the fire, in the lane on its left.
      const fx = -q.tx * at.sgn, fz = -q.tz * at.sgn;
      const put = { x: q.x - fz * at.edge.width * 0.22, z: q.z + fx * at.edge.width * 0.22, heading: Math.atan2(fx, fz) };
      const k = this._buildCordon(c, p, put);
      if (!k) continue;
      const pts = g.graph.pathToPoint(put.x, put.z, fx, fz, { x: p.x, z: p.z }, 0, Infinity, 0, 9);
      if (pts && pts.length > 1) k.driver.setPath(pts);
      return k;
    }
    return null;
  }

  /** Out of the way while a responder comes through; back across the road once it has. */
  _cordonCar(k, dt) {
    const v = k.v, g = this.game;
    if (!v || v.removed || v.disabled) return;
    if (this._cordonSees(k, dt)) { this._handOver(k); return; }
    if (k.scene) { this._sceneCarUpdate(k, dt); return; }
    if (k.state === 'arrive') {
      // On its way in: along the road to the spot, then put across the road with its cones down the moment nobody is looking (or after
      // 20 s, looked at or not).
      const gap = dist2(v.position.x, v.position.z, k.x, k.z);
      k.driver.avoid(g.vehicles, dt, null);
      if (gap > 7 && k.driver.hasPath) { v.setControls(k.driver.followPath(dt, Math.min(16, 3 + gap * 0.3))); return; }
      if (gap > 7) { v.setControls(k.driver.driveTo({ x: k.x, z: k.z }, 6, dt)); return; }
      v.setControls({ throttle: 0, brake: v.forwardSpeed > 0.4 ? 1 : 0, steer: 0, handbrake: v.speed < 0.5 ? 1 : 0 });
      k.arriveFor += dt;
      if (v.speed < 1 && (k.arriveFor > 20 || !g.seenByAnyone(v.position))) {
        const b = k.block;
        v.teleport({ x: b.x, y: k.gy(b.x, b.z) + 0.95, z: b.z }, b.heading);
        v.setVelocity({ x: 0, y: 0, z: 0 });
        if (v.gear < 0) v.gear = 1;
        this._layCones(k);
        k.state = 'block';
      }
      return;
    }
    const coming = [...this.ambulances, ...this.engines, ...this._playerResponder()].some((r) => {
      const rv = r && r.v;
      if (!rv || rv.removed) return false;
      if (dist2(rv.position.x, rv.position.z, k.x, k.z) > CORDON_MAKE_WAY) return false;
      // Close by, whichever way it is going, and not yet gone home: kept out of the way, not backed across the road into it. One went back
      // while the ambulance was stopping 9 m off it, on its way to wait up the road, and the two met (tests/cordonpass.js).
      // (`window.__oldCordonBack`.)
      if (!window.__oldCordonBack && (r.isPlayer ? !!rv.sirenOn : r.state !== 'home' && r.state !== 'parking')) {
        const kv = k.v;
        if (dist2(rv.position.x, rv.position.z, k.block.x, k.block.z) < CORDON_STAY || dist2(rv.position.x, rv.position.z, kv.position.x, kv.position.z) < CORDON_STAY) return true;
      }
      if (r.isPlayer) {
        // You in the fire engine or the ambulance, lights on, heading for it.
        const dx = k.x - rv.position.x, dz = k.z - rv.position.z, d = Math.hypot(dx, dz) || 1;
        return !!rv.sirenOn && (dx * rv.forward.x + dz * rv.forward.z) / d > 0.5 && rv.speed > 2;
      }
      if (r.state !== 'going' && r.state !== 'back') return false;
      const d = r.driver, pts = d.path || [];
      for (let i = d.pathIndex; i < Math.min(pts.length, d.pathIndex + 40); i++) if (dist2(pts[i].x, pts[i].z, k.x, k.z) < 8) return true;
      return false;
    });
    k.clearFor = coming ? 0 : k.clearFor + dt;
    if (coming) k.state = 'aside';
    else if (k.state === 'aside' && k.clearFor > 4) k.state = 'back';
    if (k.state === 'block') { v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 }); return; }
    // How far on from its place across the road, along its own nose.
    const f = { x: Math.sin(k.block.heading), z: Math.cos(k.block.heading) };
    // (Along the car's own nose as it is now, not the heading it was put down at: one's nose was 0.22 of the way along that heading, it
    // went 6 m the other way, and stopped there, 6 m out of its place, since "on" said it was already back.)
    const nf = window.__oldClear || !v.forward ? f : v.forward;
    const on = (v.position.x - k.block.x) * nf.x + (v.position.z - k.block.z) * nf.z;
    const slow = v.speed < 2.2;
    if (k.state === 'aside') {
      // Into first: it sat in reverse (from braking to a stop), and the gearbox only comes out of it for more than half throttle, so at
      // 0.45 it never moved at all. "The police car didn't move out the way enough for the ambulance and me."
      if (on < k.clearBy - 0.25) { if (v.gear < 1 && !window.__oldClear) v.gear = 1; v.setControls({ throttle: slow ? 0.45 : 0, brake: 0, steer: 0, handbrake: 0 }); }
      else v.setControls({ throttle: 0, brake: v.forwardSpeed > 0.3 ? 1 : 0, steer: 0, handbrake: v.speed < 0.4 ? 1 : 0 });
      return;
    }
    // Back: straight back the way it came (the brake is reverse once stopped).
    // (Off the brake a little early: it rolls back about 0.6 m more, and stopping at 0.25 left it 0.9 m past its place.)
    if (on > 0.7) v.setControls({ throttle: 0, brake: slow ? 0.8 : 0, steer: 0, handbrake: 0 });
    else {
      v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      if (v.speed < 0.4) { k.state = 'block'; if (v.gear < 0) v.gear = 1; }
    }
  }

  /** You, in the fire engine or the ambulance (Game.serviceMode), as a responder a cordon makes way for. */
  _playerResponder() {
    const p = this.game.player;
    return p && p.isService && !p.removed ? [{ v: p, isPlayer: true }] : [];
  }

  /**
   * The cordon's officer has seen you, in a car they know or while you are wanted, near and in plain view. "I had a criminal profile, so I
   * knew the colour and everything ... I went past that police, right past it, and sat next to it, watching the fire engine ... It
   * should have just zoomed after me, and then the traffic cars just wait where it was." The car was a prop the dispatcher never
   * looked through, so nothing could know it.
   */
  _cordonSees(k, dt = 0) {
    const g = this.game, p = g.player, v = k.v, known = g.known;
    if (!p || p.isPolice || p.isAircraft || g.outcome || g.daily || !g.dispatcher) return false;
    const wanted = g.heat && g.heat.value > 0;
    const sure = wanted ? !(known && known.disguised) : known && known.recognisable;
    const half = !sure && known && !window.__oldSceneBlind && (wanted ? known.disguised : known.halfKnown);
    if (!sure && !half) { k.look = 0; return false; }
    const near = dist2(v.position.x, v.position.z, p.position.x, p.position.z) <= (sure ? CORDON_SEE : CORDON_HALF);
    const sees = near && (!g._sees || g._sees(v.position, p.position));
    if (sure) return sees;
    k.look = sees ? (k.look || 0) + dt : Math.max(0, (k.look || 0) - dt * 0.5);
    return k.look >= CORDON_HALF_FOR;
  }

  /** The cordon's car given to the dispatcher as a unit like any other, which goes for you (Known.suspect at no stars); the cones stay. */
  _handOver(k) {
    const g = this.game, v = k.v;
    const unit = new Officer(g, v, { skill: SKILL.advanced, kind: 'patrol' });
    g.dispatcher.adopt(unit);
    if (!(g.heat && g.heat.value > 0) && g.known && g.known.suspect(unit) && !window.__oldSceneBlind) g.known.watched(unit);
    k.v = null;
    k.handed = (k.handed || 0) + 1;
  }

  /** The cordon's car given to the dispatcher as a patrol car, which drives off on patrol; the cones stay until nobody is looking. */
  _backOnPatrol(k) {
    const g = this.game, v = k.v;
    if (!g.dispatcher) return;
    v.onCall = false;
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    if (v.gear < 1) v.gear = 1;
    g.dispatcher.adopt(new Officer(g, v, { skill: SKILL.regular, kind: 'patrol' }));
    k.v = null;
  }

  _removeCordon(k) {
    const g = this.game;
    if (k.v && !k.v.removed) { k.v.removed = true; g.removeVehicle(k.v); }
    for (const c of k.cones) { g.scene.remove(c.mesh); g.world.removeRigidBody(c.body); }
    this.cordons.splice(this.cordons.indexOf(k), 1);
  }

  /** Somebody who saw it happen at `at`: a police car (as _nearestUnit) or another car within WITNESS_NEAR with a clear line to it. */
  _witness(at, v) {
    const g = this.game;
    if (this._nearestUnit(at)) return true;
    for (const c of g.traffic ? g.traffic.cars : []) {
      const o = c.v;
      if (o === v || o.removed || o.dormant) continue;
      if (dist2(o.position.x, o.position.z, at.x, at.z) < WITNESS_NEAR && (!g._sees || g._sees(o.position, at))) return true;
    }
    return false;
  }

  /** The calls waiting to come in. */
  _calls(dt) {
    const g = this.game;
    for (const c of this.pending.slice()) {
      // Nobody saw: waiting for a car to come by and find it.
      if (c.passer) {
        c.left -= dt;
        if (c.left <= 0 || !c.v || c.v.removed) { this.pending.splice(this.pending.indexOf(c), 1); continue; }
        // Asleep or not: once you have gone, the traffic round it is only glided along its roads (Traffic._glide), and it was never
        // counted, so a crash nobody saw was never found (tests/emergency.js hurt()).
        const by = (g.traffic ? g.traffic.cars : []).some((t) => t.v !== c.v && !t.v.removed && !t.crash
          && dist2(t.v.position.x, t.v.position.z, c.v.position.x, c.v.position.z) < PASSER_NEAR);
        if (by) { c.passer = false; c.t = 3 + Math.random() * 6; }
        continue;
      }
      c.t -= dt;
      if (c.t > 0) continue;
      this.pending.splice(this.pending.indexOf(c), 1);
      // Where the car is now, not where it was hit: "I hit a police car really hard ... it said where I actually hit the police car
      // ... and the police car had actually gone flying somewhere else. So it made me stop at the wrong place." (`window.__oldCallAt`.)
      if (c.v && !c.v.removed && !window.__oldCallAt) c.at = { x: c.v.position.x, y: c.v.position.y, z: c.v.position.z };
      if (c.who === 'officer') this.callEMS(c.at, 'officer', c.unit && c.unit.vehicle && !c.unit.vehicle.removed ? c.unit : null, window.__oldCallAt ? null : c.v);
      else if (!this.callEMS(c.at, 'public', this._nearestUnit(c.at), c.v) && c.v && c.v.injured && !c.v.treated && !c.v.removed && !(c.tries > 30)) {
        // The ambulance out on another call: asked again in a while, so somebody does come (it was dropped, and the car waited for
        // nobody).
        c.t = 10;
        c.tries = (c.tries || 0) + 1;
        this.pending.push(c);
      }
    }
  }

  /** The nearest police car there, within EMS_SEEN m with a clear line to it, to say so; or nobody (Control says it). */
  _nearestUnit(at) {
    const g = this.game;
    let best = null, bd = EMS_SEEN;
    for (const u of [...g.dispatcher.units, ...(g.sideUnits ? g.sideUnits() : [])]) {
      if (!u.vehicle || u.vehicle.disabled || u.vehicle.removed || u.human) continue;
      const d = dist2(u.vehicle.position.x, u.vehicle.position.z, at.x, at.z);
      if (d < bd && (!g._sees || g._sees(u.vehicle.position, at))) { bd = d; best = u; }
    }
    return best;
  }

  // ------------------------------------------------------------------ fires

  /** Somewhere among trees, off the roads, `range` from `from` (you). */
  /** A random number: the day's (Emergency.pick, set by the daily challenge) while it chooses its fire, else any. */
  _r() { return this.pick ? this.pick() : Math.random(); }

  /**
   * The last RECENT_FIRES fires' places on this map, kept from game to game: a new one not within RECENT_APART m of any. "The fires
   * need to happen in lots of different places, so otherwise they happen too often in the same place." Picked 250-800 m from you,
   * and you start in the same place, so the same few buildings came up. (`window.__fireAnywhere`.)
   */
  _recentFires() {
    if (this.pick || window.__fireAnywhere) return [];
    try { return JSON.parse(localStorage.getItem('pc.fires.' + (sessionStorage.getItem('pc.map') || 'city')) || '[]'); } catch (e) { return []; }
  }

  _nearRecent(x, z, list) { return list.some((o) => dist2(o[0], o[1], x, z) < RECENT_APART); }

  _keepFire(x, z) {
    if (this.pick) return;
    try {
      const l = this._recentFires(); l.push([Math.round(x), Math.round(z)]);
      localStorage.setItem('pc.fires.' + (sessionStorage.getItem('pc.map') || 'city'), JSON.stringify(l.slice(-RECENT_FIRES)));
    } catch (e) { /* private mode */ }
  }

  /** The trunks of the map's trees, and how many stand in each square. */
  _treeList() {
    if (!this._trees) {
      this._trees = [];
      this.game.world.forEachCollider((c) => {
        try { if (c.halfHeight && c.radius && c.halfHeight() > 2) { const t = c.translation(); this._trees.push({ x: t.x, z: t.z }); } } catch (e) { /* not a trunk */ }
      });
      this._treeAt = new Map();
      for (const t of this._trees) {
        const k = `${Math.round(t.x / CELL)},${Math.round(t.z / CELL)}`;
        this._treeAt.set(k, (this._treeAt.get(k) || 0) + 1);
      }
    }
    return this._trees;
  }

  _treesIn(i, j) { this._treeList(); return this._treeAt.get(`${i},${j}`) || 0; }

  /** A square in a wood (WOOD_TREES round it) `range` from `from`, a fire engine's reach from a road: null if none. */
  _forestSite(from, range, recent = this._recentFires()) {
    const trees = this._treeList();
    if (!trees.length) return null;
    for (let k = 0; k < 160; k++) {
      const t = trees[Math.floor(this._r() * trees.length)];
      const d = dist2(t.x, t.z, from.x, from.z);
      if (d < range[0] || d > range[1] || this._nearRecent(t.x, t.z, recent)) continue;
      const i = Math.round(t.x / CELL), j = Math.round(t.z / CELL);
      let n = 0;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) n += this._treesIn(i + a, j + b);
      if (n < WOOD_TREES || !this._burnable(i * CELL, j * CELL)) continue;
      return { x: i * CELL, z: j * CELL };
    }
    return null;
  }

  /** The map's buildings a fire could be in: boxes, [x, z, half sizes, turn, top]. Not the landmarks', not the trains'. */
  _buildingList() {
    if (this._blds) return this._blds;
    const out = [];
    this.game.world.forEachCollider((c) => {
      const m = c.collisionGroups() >>> 16;
      if (!(m & GROUP.BUILDING) || (m & GROUP.HEDGE)) return;
      const body = c.parent();
      if (body && !body.isFixed()) return;
      const he = c.halfExtents ? c.halfExtents() : null;
      if (!he || he.y < 3 || he.y > 60 || he.x > 22 || he.z > 22 || he.x < 3 || he.z < 3) return;
      const t = c.translation(), q = c.rotation();
      const b = { x: t.x, z: t.z, hx: he.x, hz: he.z, yaw: 2 * Math.atan2(q.y, q.w), top: t.y + he.y };
      // A block of containers is a building like any other (world/cityport.js), but in the daily: somebody is trapped in every one of its.
      const map = this.game.world.__map;
      if (map && map.portAt && map.portAt(b.x, b.z)) { if (this.game.daily) return; b.port = true; }
      out.push(b);
    });
    // And the stacks on the ship at the quay.
    const map = this.game.world.__map;
    if (map && map.shipStacks && !this.game.daily) for (const s of map.shipStacks) out.push({ ...s, port: true });
    return (this._blds = out);
  }

  /** A building `range` from `from` with a front on a road an engine can stand on: { b, face }, or null. */
  _buildingSite(from, range, recent = this._recentFires()) {
    const g = this.game;
    let list = this._buildingList();
    if (!list.length) return null;
    const all = list, port = list.filter((b) => b.port);
    if (port.length && this._r() < PORT_SHARE) { const ship = this._r() < SHIP_SHARE; list = port.filter((b) => !!b.ship === ship); }
    for (let k = 0; k < 160; k++) {
      // Nothing there in range: anywhere.
      if (k === 80 || !list.length) list = all;
      const b = list[Math.floor(this._r() * list.length)];
      const d = dist2(b.x, b.z, from.x, from.z);
      if (d < range[0] || d > range[1] || this._nearRecent(b.x, b.z, recent)) continue;
      if (g.landmarks && g.landmarks.covers(b.x, b.z, 6)) continue;
      if (g.garage && g.garage.covers(b.x, b.z, 6)) continue;
      const face = this._frontOf(b);
      if (face) return { b, face };
    }
    return null;
  }

  /** The side of `b` to burn: facing the road; a stack on the ship, the quay. (The fire boat's, the water: game/boats.js.) */
  _frontOf(b) { return b.ship ? this._shipFace(b, 1) : this._frontOfRoad(b); }

  /** A stack on the ship: its side to the quay (1) or to the river (-1), the road along the quay. */
  _shipFace(b, side) {
    const nx = b.nx * side, nz = b.nz * side, r = this._sprayRoad(b.x + b.nx * b.hx, b.z + b.nz * b.hx);
    return r && { nx, nz, tx: -nz, tz: nx, fx: b.x + nx * b.hx, fz: b.z + nz * b.hx, half: b.hz, road: r };
  }

  /** The side of `b` facing a road within BLD_ROAD, nearest: its middle, outward normal, along, half its width, and the road. */
  _frontOfRoad(b) {
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    let best = null;
    for (const [a, bb] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = a * c + bb * s, nz = -a * s + bb * c;
      const off = a ? b.hx : b.hz, half = a ? b.hz : b.hx;
      const fx = b.x + nx * off, fz = b.z + nz * off;
      const r = this._sprayRoad(fx + nx * 2, fz + nz * 2);
      if (!r || r.dist > BLD_ROAD || (r.x - fx) * nx + (r.z - fz) * nz < 4) continue;
      if (!best || r.dist < best.road.dist) best = { nx, nz, tx: -nz, tz: nx, fx, fz, half, road: r };
    }
    return best;
  }

  /** A building fire's windows (and a low one's roof): where each is, its column and floor. */
  _buildingPlan(b, face) {
    const g = this.game;
    const ground = b.ship ? b.base : g.groundAt ? g.groundAt(face.fx + face.nx, face.fz + face.nz) : 0;
    const h = b.top - ground;
    // A house of 6 to 8.5 m is two floors (it came out one at 3.5 m a floor).
    const floors = Math.max(1, Math.min(BLD_FLOORS, Math.round((h - 1) / BLD_FLOOR)));
    const storey = Math.min(BLD_FLOOR, (h - 1) / floors);
    const cols = Math.max(2, Math.min(6, Math.round((face.half * 2) / BLD_COL)));
    const roof = h < 14;
    const slots = [];
    for (let r = 0; r < floors + (roof ? 1 : 0); r++) {
      for (let k = 0; k < cols; k++) {
        const u = ((k + 0.5) / cols - 0.5) * face.half * 2 * 0.9;
        const onRoof = r === floors;
        // A window: 0.7 m out from the front. The roof: back from it, on top.
        const out = onRoof ? -Math.min(b.hx, b.hz) * 0.55 : 0.7;
        slots.push({ col: k, row: r, roof: onRoof, x: face.fx + face.tx * u + face.nx * out, z: face.fz + face.tz * u + face.nz * out, y: onRoof ? b.top + 0.3 : ground + 1.5 + r * storey });
      }
    }
    return { bld: b, face, slots, cols, floors, ground };
  }

  /** Off the roads and out of the water: somewhere a fire can be. */
  _burnable(x, z, deep = false) {
    const g = this.game, map = g.world.__map;
    if (map && map.clearAt && map.clearAt(x, z)) return false;
    // Off the road, but within a hose's reach of one: the engines stay on the roads ("one of them just hit a tree and got stuck in a
    // tree. Because obviously they're quite big"), so a square they could not reach from one does not catch.
    const any = g.graph.nearestEdge(x, z, 30);
    if (any && any.dist < any.edge.width * 0.5 + 4) return false;
    const s = this._sprayRoad(x, z);
    if (!deep && (!s || s.dist > FIRE_ROAD)) return false;
    if (g.garage && g.garage.covers(x, z, 4)) return false;
    if (g.landmarks && g.landmarks.covers(x, z, 4)) return false;
    return true;
  }

  /**
   * A fire near `at` (within `range`, else 90 m of it), or `range` (FIRE_FROM) from you: in a building or a wood (`kind`, or either).
   * `big` or not. False if there was nowhere.
   */
  startFire(at = null, big = this._r() < 0.4, kind = null, range = null) {
    const g = this.game;
    if (this.fire || !this.engines.length || this.planeComing()) return false;
    const from = at || g.player.position;
    range = range || (at ? [0, 90] : FIRE_FROM);
    const order = kind ? [kind, kind === 'building' ? 'forest' : 'building'] : this._r() < BUILDING_SHARE ? ['building', 'forest'] : ['forest', 'building'];
    let site = null;
    // Somewhere new if there is one; anywhere in range if not.
    for (const recent of [this._recentFires(), []]) {
      for (const k of order) {
        site = k === 'building' ? this._buildingSite(from, range, recent) : this._forestSite(from, range, recent);
        if (site) { kind = k; break; }
      }
      if (site) break;
    }
    if (!site) return false;
    const f = this.fire = { kind, t: 0, big, cells: new Map(), called: false, out: false };
    if (kind === 'building') {
      Object.assign(f, this._buildingPlan(site.b, site.face));
      f.x = site.face.fx; f.z = site.face.fz;
      // Not every window: all of them alight read as a pattern.
      f.size = Math.max(Math.min(4, f.slots.length), Math.ceil(f.slots.length * (big ? 0.7 : 0.45)));
      const col = Math.floor(this._r() * f.cols), row = Math.min(1, f.floors - 1);
      this._igniteSlot(Math.max(0, f.slots.findIndex((o) => o.row === row && o.col === col)));
      const svc = g.service && g.service.kind;
      // Nobody in a container.
      if (site.b.port) f.port = true;
      else if (this.alwaysTrapped || svc === 'fireengine' || this._r() < (svc === 'ambulance' ? 0.7 : 0.4)) this._trap(f);
    } else {
      f.x = site.x; f.z = site.z;
      const r = big ? FIRE_BIG : FIRE_SMALL;
      f.size = Math.round(r[0] + this._r() * (r[1] - r[0]));
      this._ignite(Math.round(site.x / CELL), Math.round(site.z / CELL));
    }
    this._keepFire(f.x, f.z);
    // A minute or so on, it is reported (_fireUpdate), by which time there is something to see.
    f.reportAt = 20 + this._r() * 25;
    return true;
  }

  /**
   * A crashed car alight (ServiceMode._makeCrash): its bonnet first, then the cabin, then the car it hit. Reported in a few seconds, the
   * engines sent as to any fire; the ambulance waits till it is out (carAlight).
   */
  startCarFire(cars) {
    const live = (cars || []).filter((v) => v && !v.removed);
    if (this.fire || !this.engines.length || !live.length || window.__noCarFire || this.planeComing()) return false;
    const v0 = live[0];
    const f = this.fire = { kind: 'car', t: 0, big: false, cells: new Map(), called: false, out: false, x: v0.position.x, z: v0.position.z, spots: [] };
    let k = 0;
    for (const v of live) {
      const l = v.spec.dims.l;
      for (const d of [0.32, -0.05]) {
        const x = v.position.x + v.forward.x * l * d, z = v.position.z + v.forward.z * l * d;
        f.spots.push({ key: 'car' + k++, i: k, j: 'c', x, z, y: v.position.y + 0.5, tall: 0.3, row: 1, car: v });
      }
    }
    f.size = f.spots.length;
    for (const o of f.spots.slice(0, 2)) f.cells.set(o.key, { ...o, heat: 0.5, burning: true, phase: Math.random() * 10 });
    for (const v of live) v.smoking = true;
    f.reportAt = 4;
    return true;
  }

  /**
   * A blown-up car's wreck alight (game/burnout.js): "then fire engines will be called. Well, a fire engine per car." A car fire of
   * its own, or added to the one going with another engine. False while there is some other fire: it waits.
   */
  wreckFire(w) {
    const f = this.fire;
    if (!f) {
      if (!this.startCarFire([w])) return false;
      for (const o of [...this.fire.spots, ...this.fire.cells.values()]) o.small = true;
      this.fire.wrecks = 1;
      this.fire.reportAt = 2;
      this.fire.byPlayer = !!w.byPlayer;
      return true;
    }
    if (f.kind !== 'car' || f.out) return false;
    const k = f.spots.length;
    for (const d of [0.32, -0.05]) {
      const x = w.position.x + w.forward.x * w.spec.dims.l * d, z = w.position.z + w.forward.z * w.spec.dims.l * d;
      const o = { key: 'car' + f.spots.length, i: f.spots.length + 1, j: 'c', x, z, y: w.position.y + 0.3, tall: 0.3, row: 1, car: w, small: true };
      f.spots.push(o);
      if (f.spots.length === k + 1) f.cells.set(o.key, { ...o, heat: 0.5, burning: true, phase: Math.random() * 10 });
    }
    f.size = f.spots.length;
    f.byPlayer = f.byPlayer || !!w.byPlayer;
    f.wrecks = (f.wrecks || 1) + 1;
    if (f.called) this._sendEngines(1);
    return true;
  }

  /** A plane in the air or its pieces still coming to rest (game/planecrash.js): no other fire or crash starts meanwhile. */
  planeComing() {
    const pc = this.game.planeCrash, dr = this.game.derail;
    return !!((pc && (pc.flight || pc.impactAt)) || (dr && dr.busy()));
  }

  /** A car fire burning within CAR_FIRE_NEAR of a point: the ambulance's to wait for. */
  carAlight(at) {
    const f = this.fire;
    if (!f || f.out || f.kind !== 'car') return false;
    for (const c of f.cells.values()) if (c.burning && dist2(c.x, c.z, at.x, at.z) < CAR_FIRE_NEAR) return true;
    return false;
  }

  /** A wood's square: only with a tree on it. */
  _ignite(i, j) {
    const f = this.fire, key = `${i},${j}`;
    if (f.cells.has(key) || f.cells.size >= f.size) return;
    const x = i * CELL, z = j * CELL;
    let trees = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) trees += this._treesIn(i + a, j + b);
    if (f.kind === 'forest' && f.cells.size && !trees) return;
    if (f.cells.size && !this._burnable(x, z, f.wild)) return;
    const s = f.wild ? this._sprayRoad(x, z) : null, deep = !!f.wild && (!s || s.dist > FIRE_ROAD);
    // Nor in a house: a garden's tree is one of its trees too.
    if (f.wild && this._buildingList().some((b) => dist2(b.x, b.z, x, z) < Math.max(b.hx, b.hz) + 4)) return;
    const y = this.game.groundAt ? this.game.groundAt(x, z) : 0;
    f.cells.set(key, { i, j, x, z, y, heat: 0.15, burning: true, phase: Math.random() * 10, tall: Math.min(1, trees / 3),
      deep, fuel: deep ? DEEP_FOR[0] + Math.random() * (DEEP_FOR[1] - DEEP_FOR[0]) : 0 });
  }

  /** A forest fire nobody got to in time takes off; whoever is at it calls for more engines; the police too near it move. */
  _wildUpdate(f, dt, burning) {
    const g = this.game;
    if (f.kind !== 'forest' || !f.called || g.daily || window.__noWild) return;
    if (f.wildIn === undefined) f.wildIn = window.__wildAfter ?? (WILD_AFTER[0] + Math.random() * (WILD_AFTER[1] - WILD_AFTER[0]));
    const road = g.roadName({ x: f.x, z: f.z }), fireCrew = g.service && g.service.kind === 'fireengine';
    if (!f.wild) {
      if (f.wet) return;
      f.wildIn -= dt;
      if (f.wildIn > 0) return;
      f.wild = true;
      f.wildT = 0;
      f.askIn = 0;
      f.size = session.active ? WILD_SIZE_NET : WILD_SIZE;
      g.say('fireWild', [
        (x) => `Control, all units, the fire ${x.road} is out of control and spreading through the trees. Stay well back.`,
        (x) => `Control, all units, be advised, the forest fire ${x.road} is spreading fast. Keep the roads clear for the fire crews.`,
      ], { road }, true, { every: 1, final: true });
      if (fireCrew && g.service._mine === f && g.hud) g.hud.notice('OUT OF CONTROL', `The forest fire ${road} is spreading fast. Get there.`, 6);
      return;
    }
    f.wildT += dt;
    f.askIn -= dt;
    if (f.askIn > 0) return;
    f.askIn = 2;
    this._overrun(f);
    // Somebody there to see it: one of the engines, or you with your hose on it.
    const there = this.engines.some((e) => e.fire && e.state === 'there') || (fireCrew && f.wet);
    const out = this.engines.filter((e) => e.fire && (e.state === 'going' || e.state === 'there')).length + (fireCrew && f.wet ? 1 : 0);
    if (this.noBackup || (!there && (f.wildT < WILD_ALONE || out > 1))) return;
    const want = there ? Math.ceil(burning / PER_ENGINE) : 2;
    if (want <= out) return;
    const n = this.dispatchEngines(want - out);
    if (!n) return;
    f.askIn = BACKUP_EVERY;
    if (!there || f.backup) return;
    f.backup = true;
    g.say('fireBackup', [
      (x) => `Control, all units, the fire crew ${x.road} say it is far bigger than reported. More engines are on the way.`,
      (x) => `Control, all units, fire crews ${x.road} are calling for backup. They can't hold it on their own.`,
    ], { road }, true, { every: 1, final: true });
    if (fireCrew && g.hud) g.hud.toast(`Backup called · ${n > 1 ? `${n} more engines are` : 'another engine is'} on the way`, 'good');
  }

  /** The fire at a cordon's feet: that one away, and the road closed again further out. */
  _overrun(f) {
    const hit = this.cordons.filter((k) => !k.overrun && this.nearestBurning(k.x, k.z, 24));
    if (!hit.length) return;
    for (const k of hit) k.overrun = true;
    let r = 0;
    for (const c of f.cells.values()) if (c.burning) r = Math.max(r, dist2(c.x, c.z, f.x, f.z));
    this._planCordon(f, [r + CORDON_OUT]);
  }

  /** A building's window (or roof) `idx`. */
  _igniteSlot(idx) {
    const f = this.fire, o = f.slots[idx], key = `b${idx}`;
    if (!o || f.cells.has(key) || f.cells.size >= f.size) return;
    // Not the window somebody is at: they would be in the flames (and hidden by them). The fire round it is what hurries them.
    if (f.trapped && f.trapped.slot === idx && f.trapped.state === 'trapped') return;
    f.cells.set(key, { i: idx, j: 'b', x: o.x, z: o.z, y: o.y, heat: 0.15, burning: true, phase: Math.random() * 10,
      wall: !o.roof, roof: o.roof, row: o.row, nx: f.face.nx, nz: f.face.nz, char: 0 });
  }

  /** From a burning window to the next: up most often (fire climbs), then either side, now and then down. */
  _spreadSlot(f, idx) {
    const o = f.slots[idx], r = Math.random();
    const [dc, dr] = r < 0.4 ? [0, 1] : r < 0.65 ? [-1, 0] : r < 0.9 ? [1, 0] : [0, -1];
    const n = f.slots.findIndex((q) => q.col === o.col + dc && q.row === o.row + dr);
    if (n >= 0) this._igniteSlot(n);
  }

  /** Someone at a window on the first or second floor (the ground floor of a bungalow), waving. */
  _trap(f) {
    // Not where it started.
    let idx = -1;
    for (let k = 0; k < 20 && (idx < 0 || f.cells.has(`b${idx}`)); k++) {
      const row = f.floors >= 2 ? 1 + Math.floor(this._r() * Math.min(2, f.floors - 1)) : 0;
      const col = Math.floor(this._r() * f.cols);
      idx = f.slots.findIndex((o) => o.row === row && o.col === col && !o.roof);
    }
    if (idx < 0 || f.cells.has(`b${idx}`)) return;
    const o = f.slots[idx], F = f.face;
    f.trapped = { slot: idx, x: o.x - F.nx * 0.4, y: o.y - 1.5, z: o.z - F.nz * 0.4, yaw: Math.atan2(F.nx, F.nz), state: 'trapped', left: 0, max: 0 };
  }

  /**
   * An ambulance for whoever is trapped, to wait up the road until the fire is out: "you should also send an ambulance because if
   * there's someone trapped, they'll need help. But the ambulance should wait until the fire's out, and then they collect the person".
   * Yours, if you are the ambulance (game/servicemode.js).
   */
  _standby(f) {
    const g = this.game, tr = f.trapped, r = f.face.road, e = r.edge;
    const along = Math.max(2, Math.min(e.length - 2, r.along + (r.along + 32 < e.length - 2 ? 32 : -32)));
    const p = pointAlong(e, along);
    tr.stage = { x: p.x, z: p.z };
    tr.door = { x: r.x, z: r.z };
    if (g.service && g.service.kind === 'ambulance') { if (g.service.fireCall) g.service.fireCall(tr, f); return; }
    const a = this._freeAmbulance();
    if (!a) return;
    // In to the kerb on the house's side, not stopped in the middle of the road: there, 9 m short of the middle of a Wexbury avenue, the
    // three engines came up behind it and stayed there for three minutes (tests/cordonpass.js). (`window.__oldStage`.)
    let at = tr.stage;
    if (!window.__oldStage) {
      const q = pointAlong(e, Math.min(e.length, along + 1)), tx = q.x - p.x, tz = q.z - p.z, tl = Math.hypot(tx, tz) || 1;
      let mx = tz / tl, mz = -tx / tl;
      if (mx * -f.face.nx + mz * -f.face.nz < 0) { mx = -mx; mz = -mz; }
      const off = Math.max(0, e.width * 0.5 - 1.9);
      at = { x: p.x + mx * off, z: p.z + mz * off, stop: 2.5 };
    }
    a.send(at, 1e9);
    a.rescue = tr;
  }

  /** The fire out with them alive: the ambulance in to the door, a while there, and away with them. */
  _collect(tr) {
    const g = this.game;
    this.rescue = tr;
    tr.state = 'safe';
    if (g.service && g.service.kind === 'ambulance') { if (g.service.fireOut) g.service.fireOut(tr); return; }
    const a = this.ambulances.find((o) => o.rescue === tr && o.state !== 'home' && o.v && !o.v.removed);
    if (!a) { tr.state = 'rescued'; return; }
    a.send(tr.door, EMS_WAIT);
    a.onDone = () => { tr.state = 'rescued'; a.rescue = null; };
  }

  /** How far by road from `a` to `b`, m: null if no way. */
  _roadLength(a, b) {
    const G = this.game.graph, na = G.nearestNode(a.x, a.z), nb = G.nearestNode(b.x, b.z);
    const path = na && nb && G.route(na.id, nb.id);
    if (!path || path.length < 2) return null;
    return pathLength(G.pathToPoints(path, 0, true)) + dist2(a.x, a.z, na.x, na.z) + dist2(b.x, b.z, nb.x, nb.z);
  }

  /** Back to how it started (Game.restart): no fire, everybody home, no cordons. */
  reset() {
    const g = this.game;
    this.fire = null;
    this._lastFire = null;
    this.rescue = null;
    this._scorchedUntil = 0;
    for (const r of [...this.ambulances, ...this.engines]) {
      if (!r.v || r.v.removed) continue;
      const h = r.home, y = g.groundAt ? g.groundAt(h.x, h.z) : r.v.position.y;
      if (r.v.disabled && r.v.repair) r.v.repair();
      r.v.teleport({ x: h.x, y: y + 1.0, z: h.z }, h.heading);
      r.v.setVelocity({ x: 0, y: 0, z: 0 });
      r.state = 'home'; r.spraying = false; r.onDone = null; r.rescue = null; r.forV = null; r.delay = 0;
      r._park();
    }
    for (const k of this.cordons.slice()) this._removeCordon(k);
    this.cordonPlan = [];
    this._clearWreck();
    if (g.helicopter) g.helicopter.survey = null;
    this.nextFire = FIRE_FIRST + Math.random() * 120;
  }

  _fireUpdate(dt) {
    const g = this.game, f = this.fire;
    if (!f) {
      this.nextFire -= dt;
      // Waiting at the fire station for them to come out: "if I'm in front of the fire station or near it, then the fire should just
      // start then ... across the map or something somewhere else ... I was trying to wait in there, waiting for the fire engine."
      // Stopped within STATION_NEAR of it for STATION_WAIT s, with the engine home: a fire now, STATION_FIRE from the station.
      const st = this.station && this.station.site, p = g.player, home = this.engines.every((e) => e.state === 'home');
      const waiting = st && home && g.clock - (this._outAt ?? -1e9) > STATION_AGAIN && p.speed < 3 && dist2(p.position.x, p.position.z, st.cx, st.cz) < STATION_NEAR;
      this.waitedAt = waiting ? (this.waitedAt || 0) + dt : 0;
      if (this.waitedAt >= STATION_WAIT && !g.daily && !g.outcome) {
        this.waitedAt = 0;
        if (this.startFire({ x: st.cx, z: st.cz }, undefined, null, STATION_FIRE)) {
          this.fire.reportAt = 4;
          this.nextFire = FIRE_EVERY[0] + Math.random() * (FIRE_EVERY[1] - FIRE_EVERY[0]);
        }
        return;
      }
      if (this.nextFire <= 0 && !g.daily && !g.outcome) {
        this.nextFire = FIRE_EVERY[0] + Math.random() * (FIRE_EVERY[1] - FIRE_EVERY[0]);
        // (Not with others in the game: the carriages are only on this machine, and theirs had the flames with no train in them.)
        const trainOk = !session.active && g.clock - (this._trainAt ?? -1e9) > TRAIN_AGAIN && Math.random() < (window.__trainShare ?? TRAIN_SHARE);
        if (!(trainOk && this.startTrainCrash())) this.startFire();
      }
      return;
    }
    f.t += dt;
    let burning = 0, near = 0;
    const sprayed = f.t < BURN_OUT_AFTER ? 0 : 0.004;
    for (const c of f.cells.values()) {
      if (!c.burning) continue;
      burning++;
      if (!c.deep) near++;
      if (c.doused) f.wet = true;
      if (!c.doused) c.heat = Math.min(1, c.heat + CATCH * dt);
      c.heat -= sprayed * dt;
      // Past the hoses' reach, in the trees: burnt down by itself.
      if (c.deep) {
        if (f.nearOut) c.fuel = Math.min(c.fuel, DEEP_LAST * (0.3 + 0.07 * (c.phase % 10)));
        c.fuel -= dt;
        if (c.fuel <= 0) c.heat -= (CATCH + 0.2) * dt;
      }
      c.doused = false;
      // Soot up the front, the longer it has burnt.
      if (c.wall || c.roof) c.char = Math.min(1, (c.char || 0) + dt / 40);
      if (c.heat > 0.6 && Math.random() < (f.wild ? WILD_SPREAD : SPREAD) * dt) {
        if (f.kind === 'building') this._spreadSlot(f, c.i);
        else if (f.major || f.kind === 'car') {
          const o = f.spots[Math.floor(Math.random() * f.spots.length)];
          if (!f.cells.has(o.key)) f.cells.set(o.key, { ...o, heat: 0.2, burning: true, phase: Math.random() * 10 });
        } else {
          const n = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]][Math.floor(Math.random() * 8)];
          const far = f.wild && Math.random() < EMBERS ? EMBER_JUMP[0] + Math.floor(Math.random() * (EMBER_JUMP[1] - EMBER_JUMP[0] + 1)) : 1;
          this._ignite(c.i + n[0] * far, c.j + n[1] * far);
        }
      }
      if (c.heat <= 0.06) { c.burning = false; c.heat = 0; }
    }
    f.nearOut = !!f.wild && !near;
    this._wildUpdate(f, dt, near);
    if (!f.called && f.t >= f.reportAt && f.major) {
      f.called = true;
      this._trainCall(f);
    } else if (!f.called && f.t >= f.reportAt) {
      f.called = true;
      const road = g.roadName({ x: f.x, z: f.z });
      if (f.trapped) {
        // Two more of each: "they're just the same basically every single time ... add like 2 more for each one."
        g.say('fireTrapped', [
          (x) => `Control, all units, a building fire ${x.road}, persons reported trapped. Fire and ambulance are on their way.`,
          (x) => `Control, all units, house fire ${x.road}, we have a person trapped at a window. Fire and ambulance responding.`,
          (x) => `Control, all units, building alight ${x.road}, someone is still inside. Fire crews and an ambulance are en route.`,
        ], { road }, true, { every: 1, final: true });
      } else if (f.port) {
        g.say('firePort', g.world.__map.portAt(f.x, f.z) === 'ship' ? [
          (x) => `Control, all units, fire on board a container ship at the docks, ${x.road}. Fire crews are on their way.`,
          (x) => `Control, all units, we have a ship alight alongside at the docks. Fire service responding.`,
        ] : [
          (x) => `Control, all units, containers alight at the docks, ${x.road}. Fire crews are on their way.`,
          (x) => `Control, all units, a fire in the container yard at the docks. Fire service responding.`,
        ], { road }, true, { every: 30, final: true });
      } else {
        g.say('fireReport', [
          (x) => `Control, all units, we have reports of a fire ${x.road}. Fire department has been requested.`,
          (x) => `Control, all units, smoke and flames seen ${x.road}. Fire crews are on their way.`,
          (x) => `Control, all units, fire reported ${x.road} by members of the public. Fire service responding.`,
        ], { road }, true, { every: 30, final: true });
      }
      // All three, every fire: "the fire department should send all 3 fire engines at all times." (It was one, unless the fire was
      // big or over 700 m from the station.)
      // Your fire engine's game: yours to take or pass on first (ServiceMode.offerFire), and the engines go as you choose.
      // Only in the fire engine: in the ambulance the offer went nowhere (ServiceMode.offerFire returns for any other kind) and no engine
      // left. "I waited there with the ambulance, but no fire truck even put on their sirens. I don't think they even got the signal."
      if (g.service && g.service.offerFire && g.service.kind === 'fireengine' && !g.daily && !this.noBackup && !window.__oldFireCall) g.service.offerFire(f);
      else {
        // The daily's Fire Crew (yours alone), and the old way: yours without asking.
        if (g.service && g.service.kind === 'fireengine') g.service._mine = f;
        // One, the nearest free: "only ever send one fire engine at a time. Unless obviously a plane crash or a train crash." (It was all
        // three: "the fire department should send all 3 fire engines at all times." `window.__allEngines` for that.)
        this._sendEngines(window.__allEngines ? this.engines.length : f.wrecks || 1);
      }
      // A car on fire: one police car comes to it, out of sight and driving in, and waits there. "I just destroyed a civilian car, and
      // they instantly just spawned like 2 police cars at either end of the road. They shouldn't do that. A police car should come to
      // the scene and sit there until the fire engine has come ... and then they should also get my description." (The road closed
      // either side is for a fire of buildings and woods, a plane or a train. `window.__oldCarCordon`.)
      if (!window.__noCordon) {
        if (f.kind === 'car' && !f.major && !window.__oldCarCordon) this._sceneCar(f);
        else this._planCordon(f);
      }
    }
    // Whoever is trapped: an ambulance up the road, and (yours to beat: Emergency.trappedClock) their time running out.
    const tr = f.trapped;
    // A train's too: "there's no like gauge for the casualties". From the station by road, the base time, and a little for each burning
    // place on the wreck; its ambulances are its own (_trainCall). (`window.__oldTrainGauge`: none.)
    if (tr && f.called && tr.state === 'trapped' && f.major && !tr.max && !window.__oldTrainGauge) {
      const st = this.station && this.station.site;
      const d = st ? this._roadLength({ x: st.cx, z: st.cz }, { x: f.x, z: f.z }) || 1.4 * dist2(st.cx, st.cz, f.x, f.z) : 800;
      tr.max = tr.left = window.__trappedTime || (d / TRAPPED_PACE + (window.__trappedBase || TRAPPED_BASE) + TRAPPED_PER * f.spots.length);
    }
    if (tr && f.called && tr.state === 'trapped' && (!f.major || tr.max)) {
      if (!tr.max) {
        const st = this.station && this.station.site;
        const d = st ? this._roadLength({ x: st.cx, z: st.cz }, f.face.road) || 1.4 * dist2(st.cx, st.cz, f.x, f.z) : 800;
        tr.max = tr.left = (window.__trappedTime || (d / TRAPPED_PACE + (window.__trappedBase || TRAPPED_BASE) + TRAPPED_PER * f.slots.length));
        this._standby(f);
      }
      // In your fire engine's game, only once it is yours: "there should be no gauge until you take the call ... If you say I'm not
      // gonna take it, or even before you decide ... because it should be impossible for the other fire engines to not get there in
      // time." (ServiceMode._mine; the clock starts full when you take it.)
      const svc = g.service, yours = !svc || svc.kind !== 'fireengine' || svc._mine === f || window.__oldGauge;
      if (this.trappedClock && burning && yours) {
        const at = f.slots && f.slots[tr.slot];
        const hot = !!at && [...f.cells.values()].some((c) => c.burning && c.heat > 0.5 && f.slots[c.i] && Math.abs(f.slots[c.i].col - at.col) + Math.abs(f.slots[c.i].row - at.row) === 1);
        tr.left -= dt * (hot ? TRAPPED_HOT : 1);
        if (tr.left <= 0) {
          tr.left = 0;
          tr.state = 'lost';
          for (const a of this.ambulances) if (a.rescue === tr) { a.rescue = null; a.goHome(); }
          if (g.service && g.service.trappedLost) g.service.trappedLost(f);
        }
      }
    }
    if (!burning) {
      if (tr && tr.state === 'trapped') this._collect(tr);
      if (f.major) {
        this._trainAmbulancesIn(f);
        if (this.game.helicopter) this.game.helicopter.survey = null;
      }
      if (f.called) {
        g.say('fireOut', [
          (x) => `Control, all units, fire department reports the fire ${x.road} is out.`,
          (x) => `Control, fire crews report the fire ${x.road} is under control.`,
          (x) => `Control, all units, the fire ${x.road} has been put out. Crews are damping down.`,
          (x) => `Control, fire service confirms the fire ${x.road} is out. Thanks, all.`,
        ], { road: g.roadName({ x: f.x, z: f.z }) }, false, { every: 30, final: true });
      }
      for (const e of this.engines) if (e.state !== 'home' && e.state !== 'parking') e.goHome();
      if (this._majorNav && g.hud) { g.hud.clearNav(); this._majorNav = false; }
      this._scorchedUntil = g.clock + 240;
      f.out = true;
      this.fire = null;
      this._lastFire = f;
      this._outAt = g.clock;
    }
  }

  /** The engines at the station, free to go: not out at a fire, nor on their way back from one. */
  // And on the way home, or parking: "2 fire engines, they were going back home, so they weren't actually on a call, and I couldn't
  // send them ... if they go into a fire or put a fire out, then they can't be sent, but they can be sent any other time."
  // (`window.__oldFreeEngines`: at the station only.)
  freeEngines() {
    const ok = window.__oldFreeEngines ? ['home'] : ['home', 'back', 'parking'];
    return this.engines.filter((e) => ok.includes(e.state) && e.v && !e.v.removed && !e.v.disabled);
  }

  /** `n` of the free engines to the fire now, ENGINE_GAP s apart; how many went. */
  dispatchEngines(n) {
    const f = this.fire;
    if (!f) return 0;
    let k = 0;
    // The nearest first.
    const free = this.freeEngines().filter((e) => !e.covers || e.covers(f)).sort((a, b) => dist2(a.v.position.x, a.v.position.z, f.x, f.z) - dist2(b.v.position.x, b.v.position.z, f.x, f.z));
    for (const e of free) {
      if (k >= n) break;
      // One already on the road goes now; those at the station a few seconds apart, so they leave in a line.
      e.send({ x: f.x, z: f.z }, 0, true, e.state === 'home' ? k * ENGINE_GAP : 0);
      e._parking = null;
      k++;
    }
    return k;
  }

  /** `n` engines to the fire, from those at home, ENGINE_GAP s apart so they leave in a line rather than into each other. */
  _sendEngines(n) {
    const f = this.fire, g = this.game;
    // The daily challenge's Fire Crew: yours alone. Your fire engine's game: the others as backup, later.
    if (this.noBackup) return;
    const later = g.service && g.service.kind === 'fireengine' ? BACKUP_AFTER : 0;
    let k = 0;
    const near = (e) => (e.v ? dist2(e.v.position.x, e.v.position.z, f.x, f.z) : 1e12);
    for (const e of this.engines.slice().sort((a, b) => near(a) - near(b))) {
      if (k >= n) break;
      if (e.covers && !e.covers(f)) continue;
      // On its way home from the last one too: turned round, not left out (fires come often in the fire crew's mode).
      if ((e.state !== 'home' && e.state !== 'back' && e.state !== 'parking') || !e.v || e.v.removed || e.v.disabled) continue;
      e.send({ x: f.x, z: f.z }, 0, true, e.state === 'home' ? later + k * ENGINE_GAP : later);
      k++;
    }
  }

  /**
   * Where `r` should stop to spray: the point on the road nearest a burning square, nearest first, at least SPOT_APART from where the
   * other engines are or are going.
   */
  sprayFrom(r, from) {
    const f = this.fire, g = this.game;
    if (!f) return null;
    const cells = [...f.cells.values()].filter((c) => c.burning && !c.deep)
      .sort((a, b) => dist2(a.x, a.z, from.x, from.z) - dist2(b.x, b.z, from.x, from.z));
    const taken = (at) => this.engines.some((o) => o !== r && o.state !== 'home' && o.v && (
      (o.aim && dist2(o.aim.x, o.aim.z, at.x, at.z) < SPOT_APART) || dist2(o.v.position.x, o.v.position.z, at.x, at.z) < SPOT_APART));
    let first = null;
    for (const c of cells) {
      const s = this._sprayRoad(c.x, c.z);
      if (!s) continue;
      const at = { x: s.x, z: s.z, edge: s.edge, along: s.along };
      first = first || at;
      if (!taken(at)) return at;
    }
    if (!first) return null;
    // Every square's nearest spot taken (a fire along one short stretch): along the road from the nearest, either way, while the hose
    // still reaches something. Two of Haldon's three stopped on the same spot.
    const e = first.edge;
    for (let k = 1; k <= 4; k++) {
      for (const sgn of [1, -1]) {
        const along = first.along + sgn * k * SPOT_APART;
        if (along < 2 || along > e.length - 2) continue;
        const pt = pointAlong(e, along);
        const at = { x: pt.x, z: pt.z, edge: e, along };
        if (!taken(at) && this.nearestBurning(at.x, at.z, REACH - 4, true)) return at;
      }
    }
    return first;
  }

  /**
   * The nearest road an engine can stand on to reach (x, z): not a farm track or an alley (Haldon's three all went for a spot on
   * Drovers Lane, a track, and milled about at the end of it). Null if none within FIRE_ROAD + 10.
   */
  _sprayRoad(x, z) {
    const g = this.game, R = FIRE_ROAD + 10;
    let best = null;
    for (const e of g.graph.edgesNear(x, z, R)) {
      if (e.dead || e.cut || e.kind === 'track' || e.kind === 'alley' || e.width < 6) continue;
      for (const seg of e.segs) {
        const dx = seg.b.x - seg.a.x, dz = seg.b.z - seg.a.z, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - seg.a.x) * dx + (z - seg.a.z) * dz) / L2));
        const px = seg.a.x + dx * t, pz = seg.a.z + dz * t, d = Math.hypot(px - x, pz - z);
        if (d < R && (!best || d < best.dist)) best = { edge: e, x: px, z: pz, dist: d, along: seg.start + t * seg.len };
      }
    }
    return best;
  }

  /** The burning square nearest a point within `reach`, or null. `road`: only those a hose on a road can get to. */
  nearestBurning(x, z, reach = Infinity, road = false) {
    const f = this.fire;
    if (!f) return null;
    let best = null, bd = reach;
    for (const c of f.cells.values()) {
      if (!c.burning || (road && c.deep)) continue;
      const d = dist2(c.x, c.z, x, z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // ------------------------------------------------------------- the ambient one

  _ambientUpdate(dt) {
    const g = this.game, t = g.traffic;
    if (this.ambient && (this.ambient.removed || !t || !t.recordOf(this.ambient))) this.ambient = null;
    // None any more: "Never have an ambulance sometimes patrolling around ... when we spawn and just kind of drive around like a normal
    // civilian car. We don't do that anymore." Ambulances are the hospital's, out on a call or there. (`window.__ambientAmbulance`.)
    if (this.ambient || !t || !t.enabled || g.daily || !window.__ambientAmbulance) return;
    this.nextAmbient -= dt;
    if (this.nextAmbient > 0) return;
    this.nextAmbient = AMB_EVERY[0] + Math.random() * (AMB_EVERY[1] - AMB_EVERY[0]);
    const p = g.player;
    for (let k = 0; k < 20; k++) {
      const n = g.graph.randomNode(Math.random, 'street') || g.graph.randomNode(Math.random);
      if (!n) continue;
      const d = dist2(n.x, n.z, p.position.x, p.position.z);
      if (d < 160 || d > 420) continue;
      const place = g._placeOnRoad(n);
      if (!place || g.seenByAnyone(place.position)) continue;
      const v = g.createVehicle('ambulance', 'ambulance', place.position, place.heading, { spawn: true });
      if (!v) continue;
      v.isService = 'ambulance';
      if (t.adopt(v, null, null)) { this.ambient = v; return; }
      g.removeVehicle(v);
    }
  }

  // ------------------------------------------------------------------ multiplayer

  /**
   * What a guest needs to draw the fire (the host, Game._netSend, twice a second): each square [i, j, heat in hundredths, burning],
   * the engines spraying [which, x, z], and each cordon's cones where they were put down [id, x, z, x, z ...]. The engines, the
   * ambulance and the cordons' cars go as cars (`#e`, `#a`, `#k`). Null with nothing to say.
   */
  netState() {
    const f = this.fire || (this._lastFire && this.game.clock < (this._scorchedUntil || 0) ? this._lastFire : null);
    const jets = [];
    this.engines.forEach((e, i) => {
      if (e.spraying && e.target && e.v && !e.v.removed) jets.push([i, Math.round(e.target.x * 10) / 10, Math.round(e.target.z * 10) / 10]);
    });
    const cones = this.cordons.filter((k) => k.coneAt.length).map((k) => [k.id, ...k.coneAt]);
    if (!f && !jets.length && !cones.length) return this._netWasIdle ? null : ((this._netWasIdle = true), { c: null, j: [], k: [] });
    this._netWasIdle = false;
    const cells = [];
    const r1 = (v) => Math.round(v * 100) / 100;
    // A wreck's (a car, a plane, a train) with where it is: it is not on the squares.
    for (const c of f ? f.cells.values() : []) {
      cells.push([c.i, c.j, Math.round(c.heat * 100), c.burning ? 1 : 0, ...(f.kind === 'car' || f.major ? [r1(c.x), r1(c.z), r1(c.y || 0)] : [])]);
    }
    // A building's: the building and its front, so a guest lays out the same windows (_buildingPlan); whoever is trapped.
    const B = f && f.bld, F = f && f.face;
    const b = B ? [r1(B.x), r1(B.z), r1(B.hx), r1(B.hz), Math.round(B.yaw * 1e4) / 1e4, r1(B.top), r1(F.nx), r1(F.nz), r1(F.fx), r1(F.fz), r1(F.half), ...(B.ship ? [r1(B.base)] : [])] : null;
    const T = (f && f.trapped) || this.rescue;
    const t = T ? [r1(T.x), r1(T.y), r1(T.z), r1(T.yaw), ['trapped', 'safe'].includes(T.state) ? 1 : 0, T.max ? Math.round((100 * T.left) / T.max) : 100] : null;
    return { c: f ? cells : null, x: f ? Math.round(f.x) : 0, z: f ? Math.round(f.z) : 0, out: f && f.out ? 1 : 0, j: jets, k: cones, b, tr: t, q: f ? f.kind : null };
  }

  /** Another player's hose (Game._netJet): on with where its water lands, or off. */
  applyJet(id, msg) {
    if (!this._jetsOf) this._jetsOf = new Map();
    this._jetsOf.set(id, { on: !!msg.s, x: msg.x, y: msg.y, z: msg.z, at: this.game.clock });
  }

  /** The other players' hoses, on their engines and boats as this machine has them, to be drawn as ours is; off if unheard of for a second. */
  get otherJets() {
    const out = [];
    // And the computer's fire boat's (game/boats.js _aiFireBoat).
    if (this.boatJet && this.boatJet.v && !this.boatJet.v.removed) out.push(this.boatJet);
    if (!this._jetsOf || !this._jetsOf.size) return out;
    for (const [id, m] of this._jetsOf) {
      const v = this.game.netCars && this.game.netCars.get(id);
      if (!v || v.removed || !v.cannon) { this._jetsOf.delete(id); continue; }
      out.push({ v, cannon: v.cannon, spraying: m.on && this.game.clock - m.at < 1, target: m });
    }
    return out;
  }

  /** On a guest: the host's netState, kept for mirrorUpdate. */
  applyNet(msg) {
    if (!this.mirror) return;
    this.netFire = msg;
    this.netFireAt = this.game.clock;
  }

  /**
   * A guest's frame: the host's fire put into this.fire (so the flames, the smoke and _burn work as they do on the host), its cones put
   * down here as cones of this machine's own to knock about, its engines' water from the cars the host sends, and the drawing.
   */
  mirrorUpdate(dt) {
    const g = this.game, m = this.netFire;
    // Heard nothing for a while (the host's page gone quiet): what it last said stands, as a car stands.
    if (m) {
      if (m.c && !m.out) {
        const f = this.fire && !this.fire.out ? this.fire : (this.fire = { x: m.x, z: m.z, t: 0, size: 99, cells: new Map(), called: true, out: false });
        f.x = m.x; f.z = m.z;
        const bk = m.b ? m.b.join(',') : '';
        if (bk !== (f.bk || '')) {
          f.bk = bk;
          f.cells.clear();
          if (m.b) {
            const [x, z, hx, hz, yaw, top, nx, nz, fx, fz, half, base] = m.b;
            Object.assign(f, this._buildingPlan({ x, z, hx, hz, yaw, top, ship: base !== undefined, base }, { nx, nz, tx: -nz, tz: nx, fx, fz, half }));
            f.kind = 'building';
          } else f.slots = null;
        }
        f.kind = m.b ? 'building' : m.q || 'forest';
        const live = new Set();
        for (const [i, j, heat, burning, wx, wz, wy] of m.c) {
          const key = `${i},${j}`;
          live.add(key);
          let c = f.cells.get(key);
          if (!c && j === 'b' && f.slots && f.slots[i]) {
            const o = f.slots[i];
            c = { i, j, x: o.x, z: o.z, y: o.y, heat: heat / 100, burning: !!burning, phase: Math.random() * 10, wall: !o.roof, roof: o.roof, row: o.row, nx: f.face.nx, nz: f.face.nz, char: 0 };
            f.cells.set(key, c);
          } else if (!c && wx !== undefined) {
            c = { i, j, x: wx, z: wz, y: wy, heat: heat / 100, burning: !!burning, phase: Math.random() * 10, tall: f.kind === 'car' ? 0.3 : 1, row: 1 };
            f.cells.set(key, c);
          } else if (!c && typeof j === 'number') {
            const x = i * CELL, z = j * CELL;
            c = { i, j, x, z, y: g.groundAt ? g.groundAt(x, z) : 0, heat: heat / 100, burning: !!burning, phase: Math.random() * 10, tall: Math.min(1, [-1, 0, 1].reduce((n, a) => n + [-1, 0, 1].reduce((m, b) => m + this._treesIn(i + a, j + b), 0), 0) / 3) };
            f.cells.set(key, c);
          }
          if (!c) continue;
          // Eased to it, not stepped twice a second.
          c.target = heat / 100;
          c.burning = !!burning;
        }
        for (const key of [...f.cells.keys()]) if (!live.has(key)) f.cells.delete(key);
      } else if (this.fire) {
        // Out: scorched for a while, as on the host.
        this.fire.out = true;
        if (m.c) for (const [i, j] of m.c) { const c = this.fire.cells.get(`${i},${j}`); if (c) { c.burning = false; c.heat = 0; } }
        this._lastFire = this.fire;
        this._scorchedUntil = g.clock + 240;
        this.fire = null;
      }
      this._mirrorCones(m.k || []);
      this._netJetsFrom = m.j || [];
      // (`tr`: as `t` it was over the message's own `t`, its type, and from the day there were people to rescue no guest saw any fire.)
      const T = m.tr;
      this.rescue = T ? { x: T[0], y: T[1], z: T[2], yaw: T[3], state: T[4] ? 'trapped' : 'gone', left: T[5], max: 100 } : null;
    }
    // The water: from whichever of the host's engines this machine has as a car; the rest with their cannons turned home.
    const jets = [];
    for (const [id, v] of g.netCars || []) {
      if (!id.startsWith('#e') || v.removed || !v.cannon) continue;
      const on = (this._netJetsFrom || []).find((j) => `#e${j[0]}` === id);
      const target = on ? { x: on[1], y: g.groundAt ? g.groundAt(on[1], on[2]) : 0, z: on[2] } : null;
      jets.push({ v, cannon: v.cannon, spraying: !!on, target });
    }
    this.netJets = jets;
    if (this.fire) {
      for (const c of this.fire.cells.values()) {
        if (c.target !== undefined) c.heat += (c.target - c.heat) * Math.min(1, dt * 2);
        if (c.burning && (c.wall || c.roof)) c.char = Math.min(1, (c.char || 0) + dt / 40);
      }
    }
    this._burn(dt);
    this._drawFx(dt);
  }

  /** The host's cones, by cordon: put down when a cordon is new, taken up when it has gone. */
  _mirrorCones(list) {
    const g = this.game, live = new Set();
    if (!this._coneGeo) this._coneGeo = coneGeometry();
    if (!this._coneMat) this._coneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const [id, ...at] of list) {
      live.add(id);
      if (this.netCones.has(id)) continue;
      const cones = [];
      for (let n = 0; n + 1 < at.length; n += 2) {
        const cx = at[n], cz = at[n + 1];
        const mesh = new THREE.Mesh(this._coneGeo, this._coneMat);
        mesh.castShadow = true;
        g.scene.add(mesh);
        const body = addCone(g.world, cx, (g.groundAt ? g.groundAt(cx, cz) : 0) + 0.01, cz, CONE_R, CONE_H);
        body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        cones.push({ mesh, body });
      }
      this.netCones.set(id, cones);
    }
    for (const [id, cones] of [...this.netCones]) {
      if (live.has(id)) continue;
      for (const c of cones) { g.scene.remove(c.mesh); g.world.removeRigidBody(c.body); }
      this.netCones.delete(id);
    }
    for (const cones of this.netCones.values()) {
      for (const c of cones) {
        const t = c.body.translation(), r = c.body.rotation();
        c.mesh.position.set(t.x, t.y, t.z);
        c.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }
  }

  // ------------------------------------------------------------------ update

  update(dt) {
    if (!this.game.player) return;
    this._burn(dt);
    this._watchHits();
    this._calls(dt);
    this._cordonUpdate(dt);
    for (const a of this.ambulances) a.update(dt, this);
    for (const e of this.engines) e.update(dt, this);
    // Extra engines gone home are put away.
    this._fireUpdate(dt);
    this._wreckUpdate();
    this._ambientUpdate(dt);
    this._drawFx(dt);
  }

  /**
   * You in the fire: through it, a little damage; sat in it, a lot. "If you go through the fire, you take a small amount of damage, or if
   * you sit in the fire, you start taking quite a lot of damage." BURN_RATE a second at first, up to BURN_MAX after BURN_RAMP s in it:
   * through a square at 15 m/s is about 2%, ten seconds in it most of a car.
   */
  _burn(dt) {
    const g = this.game, p = g.player, f = this.fire;
    if (!f || !p || p.isAircraft || p.removed || g.outcome) { this.inFire = 0; return; }
    let hot = false;
    for (const c of f.cells.values()) {
      if (c.burning && c.heat > 0.2 && !c.roof && !(c.row > 0) && Math.abs(c.x - p.position.x) < CELL * 0.75 && Math.abs(c.z - p.position.z) < CELL * 0.75) { hot = true; break; }
    }
    if (!hot) { this.inFire = Math.max(0, (this.inFire || 0) - dt * 2); return; }
    if (!(this.inFire > 0) && g.hud) g.hud.toast('YOU ARE IN THE FIRE');
    this.inFire = (this.inFire || 0) + dt;
    const rate = BURN_RATE + (BURN_MAX - BURN_RATE) * Math.min(1, this.inFire / BURN_RAMP);
    if (p.applyDamage) p.applyDamage(rate * dt);
  }

  /** How many of the game's vehicles are these (not counted against the police's limit: Game.carCount). */
  count() {
    let n = 0;
    for (const r of [...this.ambulances, ...this.engines]) if (r && r.v && !r.v.removed) n++;
    for (const k of this.cordons) if (k.v && !k.v.removed) n++;
    return n;
  }

  /** Cars with their sirens going, for the sound (GameAudio.update). */
  sounding() {
    // Asked by every traffic car every frame (Traffic._sirenNear): worked out once a frame.
    const now = this.game.clock;
    if (this._soundAt === now && this._sound) return this._sound;
    this._soundAt = now;
    const out = this._sound = [];
    if (this.mirror) {
      for (const [id, v] of this.game.netCars || []) if ((id.startsWith('#e') || id.startsWith('#a')) && !v.removed && v.sirenOn) out.push(v);
      return out;
    }
    for (const r of [...this.ambulances, ...this.engines]) if (r && r.v && !r.v.removed && r.v.sirenOn) out.push(r.v);
    return out;
  }

  // ------------------------------------------------------------------ drawing

  _buildFx() {
    const scene = this.game.scene;
    const cap = FIRE_BIG[1] + 4, woods = WILD_SIZE + 4;
    // Flames: one card each, turned to the camera every frame, additive. Two crossed cards showed their edges and read as flat X
    // shapes: "the fire doesn't look very good".
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0, 0.5, 0);
    const flameMat = new THREE.MeshBasicMaterial({
      map: flameTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    this.flames = new THREE.InstancedMesh(geo, flameMat, woods * FLAMES_PER);
    this.flames.frustumCulled = false;
    this.flames.count = 0;
    this.flames.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Ground first, then the flames, then smoke and water: all see-through, so drawn in that order, not by distance.
    this.flames.renderOrder = 3;
    scene.add(this.flames);
    // Scorched ground.
    const sg = new THREE.PlaneGeometry(CELL * 1.9, CELL * 1.9);
    sg.rotateX(-Math.PI / 2);
    this.scorch = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({
      color: 0x1b1712, map: scorchTexture(), transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), woods);
    this.scorch.renderOrder = 1;
    this.scorch.frustumCulled = false;
    this.scorch.count = 0;
    scene.add(this.scorch);
    // The ground lit orange under what is burning.
    const gg = new THREE.PlaneGeometry(CELL * 2.6, CELL * 2.6);
    gg.rotateX(-Math.PI / 2);
    this.glow = new THREE.InstancedMesh(gg, new THREE.MeshBasicMaterial({
      map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    }), woods);
    this.glow.renderOrder = 2;
    this.glow.frustumCulled = false;
    this.glow.count = 0;
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.glow);
    // Embers going up off it.
    this.embers = points(scene, 220, dotTexture(), 0xffa040, 0.35, 1, THREE.AdditiveBlending);
    this.embers.material.toneMapped = false;
    this.embers.renderOrder = 4;
    this._emberP = Array.from({ length: 220 }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    // Smoke and water: points, their positions in buffers made once.
    this.smoke = points(scene, SMOKE_N, smokeTexture(), 0x3a3633, SMOKE_SIZE, 0.42, THREE.NormalBlending);
    this.water = points(scene, 360, dotTexture(), 0xcfe8ff, 0.7, 0.85, THREE.NormalBlending);
    this.smoke.renderOrder = 5;
    this.water.renderOrder = 4;
    this._smokeP = Array.from({ length: SMOKE_N }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    // A building's front: soot up the wall over each window that has burnt, and the windows lit orange from inside.
    const wg = new THREE.PlaneGeometry(1, 1);
    wg.translate(0, 0.5, 0);
    this.soot = new THREE.InstancedMesh(wg, new THREE.MeshBasicMaterial({
      color: 0x15110d, map: sootTexture(), transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), cap);
    this.soot.renderOrder = 1;
    this.soot.frustumCulled = false;
    this.soot.count = 0;
    scene.add(this.soot);
    this.windows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: windowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    }), cap);
    this.windows.setColorAt(0, new THREE.Color(1, 1, 1));
    this.windows.renderOrder = 2;
    this.windows.frustumCulled = false;
    this.windows.count = 0;
    this.windows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.windows);
    // Out of a window: the same flame faded out at its foot, which shows against a wall (on the ground the ground hides it).
    this.wallFlames = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
      map: flameTexture(true), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    }), cap * 3);
    this.wallFlames.frustumCulled = false;
    this.wallFlames.count = 0;
    this.wallFlames.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wallFlames.renderOrder = 3;
    scene.add(this.wallFlames);
    // Whoever is trapped, at their window, waving.
    this.person = trappedFigure();
    this.person.visible = false;
    scene.add(this.person);
    // Their shaders made now, while loading, not the first time a fire is in view (a 55 ms frame).
    const inst = [this.flames, this.wallFlames, this.scorch, this.glow, this.soot, this.windows];
    try {
      for (const o of inst) o.count = 1;
      this.person.visible = true;
      this.game.renderer.compile(scene, this.game.camera);
      for (const o of inst) o.count = 0;
    } catch (err) { /* compiled when first drawn, as before */ }
    this.person.visible = false;
    // Out of the frame until there is a fire: an instanced mesh of none is still a draw.
    for (const o of [...inst, this.embers, this.smoke, this.water]) o.visible = false;
    this._waterP = Array.from({ length: 360 }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
  }

  /** Each engine's roof cannon turned to the square it is spraying, and home to the front when not. */
  _aimCannons(dt) {
    const k = Math.min(1, dt * 3);
    // Yours (game/servicemode.js) too, quicker to follow the aim: it is your hand on it.
    // (On a guest too: theirs was left out, and their cannon pointed straight ahead whatever they aimed at.)
    for (const e of [...(this.mirror ? this.netJets || [] : this.engines), ...(this.playerJet ? [this.playerJet] : []), ...this.otherJets]) {
      const c = e.cannon;
      if (!c || !e.v || e.v.removed) continue;
      let yaw = 0, pitch = -0.12;
      if (e.spraying && e.target) {
        c.yaw.getWorldPosition(_tip);
        _d.set(e.target.x - _tip.x, 0, e.target.z - _tip.z);
        const h = _d.length();
        c.root.getWorldQuaternion(_q).invert();
        _d.applyQuaternion(_q);
        yaw = Math.atan2(_d.x, _d.z);
        // Up the more the further: the water's arc (_drawFx) peaks well above the barrel.
        pitch = -Math.min(0.75, 0.25 + h / 90);
      }
      let dy = yaw - c.yaw.rotation.y;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const kk = e === this.playerJet ? Math.min(1, dt * 12) : k;
      c.yaw.rotation.y += dy * kk;
      c.pitch.rotation.x += (pitch - c.pitch.rotation.x) * kk;
    }
  }

  _drawFx(dt) {
    if (!this.flames) return;
    const f = this.fire || null, t = this.game.clock;
    // Whoever is trapped: at the window till the ambulance has them.
    const tr = (f && f.trapped) || this.rescue;
    // Not drawn: "the people, I think just remove them ... the people in the train buildings or everything ... You can't see them."
    // Still there for the gauge and the ambulance. (`window.__showTrapped`.)
    const showP = !!(window.__showTrapped && tr && (tr.state === 'trapped' || tr.state === 'safe'));
    if (showP !== this.person.visible) this.person.visible = showP;
    if (showP) {
      this.person.position.set(tr.x, tr.y, tr.z);
      this.person.rotation.y = tr.yaw;
      this.person.userData.arm.rotation.z = 2.5 + 0.45 * Math.sin(t * 7.5);
    } else if (this.rescue && this.rescue.state !== 'trapped' && this.rescue.state !== 'safe' && !this.mirror) this.rescue = null;
    // Nothing burning, scorched, flying or spraying: nothing to work out (the cannons still come home).
    const scorched = this._lastFire && t < (this._scorchedUntil || 0);
    const live = (ps) => ps.some((o) => o.life > 0);
    if (!f && !scorched && !this.flames.count && !this.wallFlames.count && !this.scorch.count && !this.soot.count && !live(this._emberP) && !live(this._smokeP) && !live(this._waterP)
      && !(this.mirror ? (this.netJets || []).some((e) => e.spraying) : this.engines.some((e) => e.spraying))
      && !(this.playerJet && this.playerJet.spraying) && !this.otherJets.some((e) => e.spraying)) {
      this._aimCannons(dt);
      return;
    }
    const m = _fxM, q = _fxQ, s = _fxS, p = _fxP;
    let n = 0, ns = 0, ng = 0;
    // Facing the camera, turned about the upright only.
    const cam = this.game.camera;
    const yaw = cam ? Math.atan2(cam.position.x - (f ? f.x : 0), cam.position.z - (f ? f.z : 0)) : 0;
    const cells = f ? f.cells.values() : (this._lastFire && this.game.clock < (this._scorchedUntil || 0) ? this._lastFire.cells.values() : []);
    const burningCells = [];
    let nw = 0, nsoot = 0, nwf = 0;
    for (const c of cells) {
      // A car's fire is drawn its own way (game/carfire.js). (`window.__oldCarFire`: as a building's.)
      const onCar = f && f.kind === 'car' && this.game.carFire && !window.__oldCarFire;
      if (onCar) {
        c.gy = c.car ? c.car.position.y : c.y - 0.5;
        // Where the car is now, not where it was when it caught: "the flames didn't actually move onto the car".
        const car = c.car;
        if (car && !car.removed) {
          const along = car.spec.dims.l * (c.i % 2 ? 0.32 : -0.05);
          c.x = car.position.x + car.forward.x * along;
          c.z = car.position.z + car.forward.z * along;
          c.y = car.position.y + 0.4;
        }
      }
      if (c.wall || c.roof) {
        // Soot up the front from the window: taller and darker the longer it burnt.
        if (c.wall && c.char > 0.02) {
          p.set(c.x - c.nx * 0.66, c.y + 0.55, c.z - c.nz * 0.66);
          s.set(2.4 + 1.2 * c.char, 0.6 + 4.5 * c.char, 1);
          m.compose(p, q.setFromAxisAngle(_up, Math.atan2(c.nx, c.nz)), s);
          this.soot.setMatrixAt(nsoot++, m);
        }
      } else if (c.heat > 0.15 || !c.burning) {
        // Scorched where it has caught: on the ground under a wreck's fire (`gy`), not up on it.
        p.set(c.x, (c.gy ?? c.y) + 0.06, c.z);
        const k = 0.8 + 0.4 * ((c.phase * 7.3) % 1);
        s.set(k, 1, k);
        m.compose(p, q.setFromAxisAngle(_up, c.phase), s);
        this.scorch.setMatrixAt(ns++, m);
      }
      if (!c.burning) continue;
      burningCells.push(c);
      // Doused, it dies down: the flames shrink with the heat.
      const heat = Math.max(0.15, c.heat);
      if (onCar) {
        const car = c.car;
        // About the middle of the car, each cell half its tongues.
        this.game.carFire.add(car ? car.position.x : c.x, c.gy, car ? car.position.z : c.z, car ? car.forward.x : 0, car ? car.forward.z : 1,
          heat, c.phase, t, 1 + (c.i % 2));
        continue;
      }
      if (c.wall) {
        // The window lit from inside, and flames out of it and up the front.
        p.set(c.x - c.nx * 0.64, c.y, c.z - c.nz * 0.64);
        s.set(2.2, 1.5, 1);
        m.compose(p, q.setFromAxisAngle(_up, Math.atan2(c.nx, c.nz)), s);
        this.windows.setMatrixAt(nw, m);
        const lit = (0.35 + 0.65 * heat) * (0.85 + 0.15 * Math.sin(t * 13 + c.phase));
        this.windows.setColorAt(nw++, _wc.setRGB(lit, lit, lit));
        // Flat to the front, just off it: turned to the camera they cut into the wall, a flat-bottomed stamp of a flame.
        q.setFromAxisAngle(_up, Math.atan2(c.nx, c.nz));
        for (let k = 0; k < 3; k++) {
          const ph = c.phase + k * 2.39;
          const big = k === 0 ? 1.2 : 0.7 + 0.4 * ((ph * 3.7) % 1);
          const h = big * (1.0 + 3.4 * heat) * (0.8 + 0.22 * Math.sin(t * 8.3 + ph) + 0.14 * Math.sin(t * 21 + ph * 3));
          const w = big * (0.9 + 1.4 * heat) * (0.9 + 0.12 * Math.sin(t * 6.1 + ph * 2));
          const u = k === 0 ? 0 : (k === 1 ? -0.7 : 0.7);
          p.set(c.x - c.nx * (0.45 - 0.05 * k) - c.nz * u, c.y - 1.1, c.z - c.nz * (0.45 - 0.05 * k) + c.nx * u);
          s.set(w, h, 1);
          m.compose(p, q, s);
          this.wallFlames.setMatrixAt(nwf++, m);
        }
        continue;
      }
      q.setFromAxisAngle(_up, yaw);
      // A blown-up car's (wreckFire) smaller, so that the wreck shows in it.
      const low = c.small ? 0.5 : 1;
      // A wood's square goes up into the trees; a roof's a little more than the ground's.
      const up = 1 + 0.75 * (c.tall || 0) + (c.roof ? 0.3 : 0);
      for (let k = 0; k < FLAMES_PER; k++) {
        const ph = c.phase + k * 2.39;
        const big = k === 0 ? 1.35 : 0.7 + 0.5 * ((ph * 3.7) % 1);
        const h = low * up * big * (1.4 + 4.2 * heat) * (0.8 + 0.22 * Math.sin(t * 8.3 + ph) + 0.14 * Math.sin(t * 21 + ph * 3));
        const w = low * (1 + 0.12 * (c.tall || 0)) * big * (1.2 + 2.2 * heat) * (0.9 + 0.12 * Math.sin(t * 6.1 + ph * 2));
        const r = k === 0 ? 0 : CELL * (c.roof ? 0.25 : c.small ? 0.16 : 0.42);
        p.set(c.x + Math.cos(ph * 1.7) * r, c.y - 0.1, c.z + Math.sin(ph * 1.7) * r);
        s.set(w, h, 1);
        m.compose(p, q, s);
        this.flames.setMatrixAt(n++, m);
      }
      if (c.roof) continue;
      const gk = low * (0.6 + 0.5 * heat) * (0.92 + 0.08 * Math.sin(t * 11 + c.phase));
      p.set(c.x, c.y + 0.1, c.z);
      s.set(gk, 1, gk);
      m.compose(p, q.identity(), s);
      this.glow.setMatrixAt(ng++, m);
    }
    this.wallFlames.count = nwf;
    this.wallFlames.visible = nwf > 0;
    if (nwf) this.wallFlames.instanceMatrix.needsUpdate = true;
    this.windows.count = nw;
    this.windows.visible = nw > 0;
    if (nw) { this.windows.instanceMatrix.needsUpdate = true; this.windows.instanceColor.needsUpdate = true; }
    if (nsoot !== this.soot.count || burningCells.length) this.soot.instanceMatrix.needsUpdate = true;
    this.soot.count = nsoot;
    this.soot.visible = nsoot > 0;
    this.glow.count = ng;
    this.glow.visible = ng > 0;
    if (ng) this.glow.instanceMatrix.needsUpdate = true;
    // Embers: up fast, drifting, out in a second or two.
    const ep = this._emberP;
    let eEmit = burningCells.length ? Math.min(80, burningCells.length * 5) * dt : 0;
    // Off a car, a few small sparks.
    const onACar = f && f.kind === 'car' && !window.__oldCarFire;
    if (onACar) eEmit *= 0.3;
    this.embers.material.size = onACar ? 0.12 : 0.35;
    for (const o of ep) {
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vx += (Math.random() - 0.5) * 6 * dt; o.vz += (Math.random() - 0.5) * 6 * dt;
      } else if (eEmit > Math.random()) {
        eEmit -= 1;
        const c = burningCells[Math.floor(Math.random() * burningCells.length)];
        o.life = 0.8 + Math.random() * 1.4;
        const wide = f && f.kind === 'car' ? 1.4 : CELL;
        o.x = c.x + (Math.random() - 0.5) * wide; o.y = c.y + (wide < CELL ? 0.3 + Math.random() : 1 + Math.random() * 2); o.z = c.z + (Math.random() - 0.5) * wide;
        o.vx = (Math.random() - 0.5) * 1.5; o.vy = 3 + Math.random() * 4; o.vz = (Math.random() - 0.5) * 1.5;
      }
    }
    writePoints(this.embers, ep);
    this.flames.count = n;
    this.flames.visible = n > 0;
    if (n) this.flames.instanceMatrix.needsUpdate = true;
    // The scorch only changes as squares catch or go out: sent when its count does, or while anything burns.
    if (ns !== this.scorch.count || burningCells.length) this.scorch.instanceMatrix.needsUpdate = true;
    this.scorch.count = ns;
    this.scorch.visible = ns > 0;

    // Smoke off the burning squares.
    const sp = this._smokeP;
    const wild = burningCells.length > 60;
    let emit = burningCells.length ? Math.min(wild ? 26 : 40, burningCells.length * 3) * dt : 0;
    // Ordinary fires keep to the 160 puffs they have always had.
    const puffs = wild ? SMOKE_N : 160;
    const ms = this.smoke.material;
    // A car's is a thin column you can drive past and see by, not a building's cloud.
    const carSmoke = f && f.kind === 'car' && !window.__oldCarFire;
    if (carSmoke) emit *= 0.4;
    ms.size += ((carSmoke ? SMOKE_SIZE * 0.45 : wild ? SMOKE_WILD : SMOKE_SIZE) - ms.size) * Math.min(1, dt * (carSmoke ? 4 : 0.4));
    let at = 0;
    for (const o of sp) {
      at++;
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vx += 0.6 * dt;
      } else if (at < puffs && emit > Math.random()) {
        emit -= 1;
        const c = burningCells[Math.floor(Math.random() * burningCells.length)];
        o.life = 6 + Math.random() * 4;
        const wide = f && f.kind === 'car' ? 1.2 : CELL;
        o.x = c.x + (Math.random() - 0.5) * wide; o.y = c.y + (wide < CELL ? 1.6 : 2.5); o.z = c.z + (Math.random() - 0.5) * wide;
        o.vx = (Math.random() - 0.5) * 0.8; o.vy = 2.2 + Math.random() * 1.6; o.vz = (Math.random() - 0.5) * 0.8;
        if (wild) { o.vy += 3 + Math.random() * 2; o.life += 2; }
      }
    }
    writePoints(this.smoke, sp);

    this._aimCannons(dt);
    // Water from each engine spraying.
    const wp = this._waterP;
    const jets = this.mirror ? (this.netJets || []).filter((e) => e.spraying) : this.engines.filter((e) => e.spraying && e.target && e.v && !e.v.removed);
    if (this.playerJet && this.playerJet.spraying && this.playerJet.v && !this.playerJet.v.removed) jets.push(this.playerJet, this.playerJet);
    for (const e of this.otherJets) if (e.spraying) jets.push(e, e);
    let wEmit = jets.length * 90 * dt;
    for (const o of wp) {
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vy -= 9.8 * dt;
      } else if (wEmit > Math.random() && jets.length) {
        wEmit -= 1;
        const e = jets[Math.floor(Math.random() * jets.length)], v = e.v, c = e.target;
        if (e.cannon) {
          e.cannon.tip.getWorldPosition(_tip);
          o.x = _tip.x; o.y = _tip.y; o.z = _tip.z;
        } else {
          o.x = v.position.x + v.forward.x * 2.5; o.y = v.position.y + 3.2; o.z = v.position.z + v.forward.z * 2.5;
        }
        // A ballistic arc to the square: up, and across in the time it takes to come down.
        const dx = c.x + (Math.random() - 0.5) * 3 - o.x, dz = c.z + (Math.random() - 0.5) * 3 - o.z;
        const tf = 1.4 + Math.min(1.2, Math.hypot(dx, dz) / 40);
        o.vx = dx / tf; o.vz = dz / tf;
        o.vy = (c.y + 0.5 - o.y + 4.9 * tf * tf) / tf;
        o.life = tf;
      }
    }
    writePoints(this.water, wp);
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _fxM = new THREE.Matrix4(), _fxQ = new THREE.Quaternion(), _fxS = new THREE.Vector3(), _fxP = new THREE.Vector3();
const _tip = new THREE.Vector3();
const _wc = new THREE.Color();
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();

let cannonParts = null;
/**
 * A monitor on the fire engine's roof, which the water comes out of: "where it sprays the water jet from the actual fire engine,
 * there's no actual water jet cannon. Can you just add one on top of the model that looks really realistic". A chrome base and swivel,
 * a red body, a gooseneck up to a tapered steel barrel, a brass nozzle. Turned to the fire (Emergency._aimCannons). The model is a
 * glTF of unknown units and orientation, so its roof and front are measured from its own outline.
 */
export function addCannon(v) {
  const view = v.view;
  if (!view) return null;
  if (!cannonParts) {
    const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ced3, metalness: 0.9, roughness: 0.28 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, metalness: 0.6, roughness: 0.5 });
    const red = new THREE.MeshStandardMaterial({ color: 0xb3161b, metalness: 0.35, roughness: 0.42 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc8963c, metalness: 0.95, roughness: 0.3 });
    cannonParts = { chrome, dark, red, brass,
      plate: new THREE.CylinderGeometry(0.34, 0.38, 0.06, 20),
      base: new THREE.CylinderGeometry(0.2, 0.24, 0.22, 18),
      swivel: new THREE.CylinderGeometry(0.17, 0.17, 0.12, 18),
      body: new THREE.SphereGeometry(0.16, 16, 12),
      neck: new THREE.TorusGeometry(0.16, 0.075, 10, 16, Math.PI / 2),
      barrel: new THREE.CylinderGeometry(0.065, 0.085, 0.95, 16),
      ring: new THREE.CylinderGeometry(0.095, 0.095, 0.05, 16),
      nozzle: new THREE.CylinderGeometry(0.05, 0.08, 0.22, 16),
      handle: new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8),
    };
  }
  const P = cannonParts;
  // The model's outline in its own frame.
  const saved = view.matrixWorld.clone();
  view.matrixWorld.identity();
  for (const c of view.children) c.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const c of view.children) box.expandByObject(c);
  view.matrixWorld.copy(saved);
  view.updateMatrixWorld(true);
  if (box.isEmpty()) return null;
  // Its front: the body's own +Z, as every car's (its lamps, its wheels). It was the car's forward taken back into the model's frame,
  // which on yours is read before the engine has been turned to face out of the station, so the forward was another way and the
  // cannon stood 2.5 m back from the middle, off the roof: "the positioning of the spray hose ... is like completely off ... on my
  // fire engine." The computer's engines, made already turned, came out right (`window.__oldCannon` for the old).
  let f = new THREE.Vector3(0, 0, 1);
  if (window.__oldCannon) {
    const q = view.quaternion.clone().invert();
    f = new THREE.Vector3(v.forward.x, 0, v.forward.z).applyQuaternion(q);
    f.y = 0; f.normalize();
  }
  const s = view.scale.x || 1;
  const len = Math.abs(f.x) > Math.abs(f.z) ? box.max.x - box.min.x : box.max.z - box.min.z;
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; return m; };
  const root = new THREE.Group();
  // On a flat piece of roof. A little forward of the middle it stood across the step from the cab to the body, "half on one bit and
  // half on another, so it's sort of floating slightly. You could just put it a bit far forward". The roof's height felt for with rays
  // straight down at the plate's middle and four points round it; the first spot going forward whose five agree within 4 cm.
  const rc = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0).transformDirection(view.matrixWorld);
  const top = (lx, lz) => {
    const o = new THREE.Vector3(lx, box.max.y + 1, lz).applyMatrix4(view.matrixWorld);
    rc.set(o, down);
    const hit = rc.intersectObject(view, true)[0];
    return hit ? view.worldToLocal(hit.point.clone()).y : -Infinity;
  };
  const r = 0.42 / s, sx = -f.z, sz = f.x;
  let at = null;
  for (let k = 0.16; k <= 0.42 && !at; k += 0.02) {
    const px = cx + f.x * len * k, pz = cz + f.z * len * k;
    const hs = [top(px, pz), top(px + f.x * r, pz + f.z * r), top(px - f.x * r, pz - f.z * r), top(px + sx * r, pz + sz * r), top(px - sx * r, pz - sz * r)];
    if (Math.max(...hs) - Math.min(...hs) < 0.04 / s && Number.isFinite(hs[0])) at = { x: px, y: Math.max(...hs), z: pz };
  }
  at = at || { x: cx + f.x * len * 0.3, y: box.max.y, z: cz + f.z * len * 0.3 };
  root.position.set(at.x, at.y, at.z);
  root.rotation.y = Math.atan2(f.x, f.z);
  root.scale.setScalar(1 / s);
  const plate = mesh(P.plate, P.dark); plate.position.y = 0.03; root.add(plate);
  const base = mesh(P.base, P.chrome); base.position.y = 0.17; root.add(base);
  const yaw = new THREE.Group(); yaw.position.y = 0.28; root.add(yaw);
  const swivel = mesh(P.swivel, P.chrome); swivel.position.y = 0.06; yaw.add(swivel);
  const body = mesh(P.body, P.red); body.position.y = 0.2; yaw.add(body);
  // The gooseneck: a quarter bend from upright to forward, then the barrel on a pitch hinge.
  const neck = mesh(P.neck, P.red); neck.position.set(0, 0.2, 0.16); neck.rotation.set(0, Math.PI / 2, 0); yaw.add(neck);
  const pitch = new THREE.Group(); pitch.position.set(0, 0.36, 0.16); yaw.add(pitch);
  const barrel = mesh(P.barrel, P.chrome); barrel.rotation.x = Math.PI / 2; barrel.position.z = 0.47; pitch.add(barrel);
  const ring = mesh(P.ring, P.red); ring.rotation.x = Math.PI / 2; ring.position.z = 0.06; pitch.add(ring);
  const ring2 = mesh(P.ring, P.dark); ring2.rotation.x = Math.PI / 2; ring2.position.z = 0.9; pitch.add(ring2);
  const nozzle = mesh(P.nozzle, P.brass); nozzle.rotation.x = -Math.PI / 2; nozzle.position.z = 1.04; pitch.add(nozzle);
  const handle = mesh(P.handle, P.dark); handle.rotation.z = Math.PI / 2; handle.position.set(0, 0.02, 0.32); pitch.add(handle);
  const tip = new THREE.Object3D(); tip.position.z = 1.16; pitch.add(tip);
  pitch.rotation.x = -0.12;
  view.add(root);
  return { root, yaw, pitch, tip };
}

/** A route's length, m. */
function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist2(pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
  return L;
}

/** The point `along` m down an edge's polyline. */
function pointAlong(e, along) {
  for (const s of e.segs) {
    if (along <= s.start + s.len) {
      const t = Math.max(0, Math.min(1, (along - s.start) / (s.len || 1)));
      return { x: s.a.x + (s.b.x - s.a.x) * t, z: s.a.z + (s.b.z - s.a.z) * t };
    }
  }
  const s = e.segs[e.segs.length - 1];
  return { x: s.b.x, z: s.b.z };
}

/** A parking place in a landmark's lot: the point, and nose to the road. */
function spot(lm, u, v) {
  const w = lm.toWorld(u, v);
  return { x: w.x, z: w.z, heading: Math.atan2(-lm.site.nx, -lm.site.nz) };
}

/**
 * One ambulance or fire engine: home (parked), going (lights and siren), there (lights; a fire engine sprays), back (none),
 * home again.
 */
class Responder {
  constructor(game, kind, home) {
    this.game = game;
    this.kind = kind;
    this.home = home;
    this.returnTo = home;
    this.state = 'home';
    this.done = false;
    const y = game.groundAt ? game.groundAt(home.x, home.z) : 0;
    this.v = game.createVehicle(kind, kind, { x: home.x, y: y + 1.2, z: home.z }, home.heading, {});
    if (!this.v) return;
    this.v.isService = kind;
    this.v.serviceUnit = this;
    // Driven as a police car on a call is ("make it the same as the police, but just less fast, maybe a bit less crazy"): a steadier
    // driver than traffic's, down the middle of the road with the turn started early and taken wide (Officer._routeTo), on the
    // road always (no allowOffRoad).
    this.oldDrive = !!window.__oldResponderDrive;
    this.driver = new Driver(this.v, this.oldDrive ? SKILL.regular : SKILL.advanced);
    if (kind === 'fireengine') this.cannon = addCannon(this.v);
    this._park();
  }

  /**
   * Into its bay backwards, so it leaves forwards: out along the bay's line, nose out, till it is straight on it (the driver turns it
   * round if it came in facing the station), then back down the line to the bay, steering the back end onto it. Off the line or not
   * straight, out again and another go; held up (something in the way) PARK_STUCK s, the other way for a moment. In when it is within
   * PARK_TOL m and PARK_YAW rad of the bay; then the last few centimetres settled. After PARK_GIVE_UP s, and nobody looking, put there.
   */
  _parkIn(dt) {
    const g = this.game, v = this.v, d = this.driver, h = this.returnTo, P = this._parking;
    P.t += dt;
    const fx = Math.sin(h.heading), fz = Math.cos(h.heading);
    const rx = v.position.x - h.x, rz = v.position.z - h.z;
    const s = rx * fx + rz * fz, lat = rx * fz - rz * fx;
    const nose = Math.atan2(v.forward.x, v.forward.z), err = angleDelta(h.heading, nose);
    const L = v.spec.dims.l, out = L * 0.5 + PARK_OUT;
    // In: left where it stopped, not put on the spot (a jump of half a metre is the snap the player saw).
    if (Math.abs(s) < PARK_TOL && Math.abs(lat) < PARK_TOL && Math.abs(err) < PARK_YAW && v.speed < 0.8) return true;
    if (P.t > PARK_GIVE_UP && !(window.__oldUnstickFar ? g.seenByAnyone(v.position) : this._watched())) {
      const y = g.groundAt ? g.groundAt(h.x, h.z) : v.position.y;
      v.teleport({ x: h.x, y: y + 1.0, z: h.z }, h.heading);
      v.setVelocity({ x: 0, y: 0, z: 0 });
      return true;
    }
    // Something in the way: the other phase for a moment.
    P.still = v.speed < 0.3 ? P.still + dt : 0;
    if (P.still > PARK_STUCK) { P.still = 0; P.phase = P.phase === 'in' ? 'out' : 'in'; P.flip = 1.5; }
    if (P.flip > 0) P.flip -= dt;
    if (P.phase === 'out') {
      // Straight on the line, nose out, far enough out to back in: go.
      // Well inside what would send it out again (the in phase's 1.6 m and 0.45 rad), or it went back and forth every step: 169 goes in
      // 42 s (tests/enginestuck.js park()).
      if ((Math.abs(lat) < 0.5 && Math.abs(err) < 0.1 && s > out - 3) || (s > out + 20 && Math.abs(lat) < 1.2 && Math.abs(err) < 0.28)) { P.phase = 'in'; return false; }
      const ahead = Math.max(s, 0) + 9;
      // Out in front at a fair pace, slowing to line up: "they kind of go out in front of the fire station. That's a bit slow ... they
      // can reverse nice and slow so that they can maneuver perfectly". It was 2-2.5 m/s all the way. (`window.__oldParkOut`.)
      const lining = Math.abs(lat) < 1.5 && Math.abs(err) < 0.3 && s > out - 8;
      const pace = window.__oldParkOut ? (Math.abs(lat) > 2 || Math.abs(err) > 0.5 ? 2.5 : 2) : lining ? 2.5 : Math.abs(err) > 1.2 ? 4 : 6;
      const c = d.driveTo({ x: h.x + fx * ahead, z: h.z + fz * ahead }, pace, dt, {});
      if (v.forwardSpeed > pace + 1) { c.throttle = 0; c.brake = 0.4; }
      v.setControls(c);
      return false;
    }
    // In: backwards down the line, the back end aimed at a point on it behind.
    // Off the line, not straight, or past the bay (into the wall behind it): out again for another go.
    if (P.flip <= 0 && (((Math.abs(lat) > 1.6 || Math.abs(err) > 0.45) && s > 1) || s < -PARK_TOL || (s < PARK_TOL && (Math.abs(lat) >= PARK_TOL || Math.abs(err) >= PARK_YAW)))) {
      P.phase = 'out'; P.tries = (P.tries || 0) + 1; return false;
    }
    const back = Math.max(0, s - 6);
    const tx = h.x + fx * back - v.position.x, tz = h.z + fz * back - v.position.z;
    const alpha = angleDelta(nose + Math.PI, Math.atan2(tx, tz));
    const want = s < 3 ? 0.7 : s < 15 ? 1.5 : 3.5;
    if (s < PARK_TOL * 0.5) { v.setControls({ throttle: 0, brake: 1, steer: 0 }); return false; }
    const rev = -v.forwardSpeed;
    if (v.gear >= 0 && v.forwardSpeed > 0.3) { v.setControls({ throttle: 0, brake: 1, steer: 0 }); return false; }
    v.setControls({ throttle: rev > want + 0.4 ? 0.5 : 0, brake: rev < want ? 0.55 : 0, steer: clamp(-alpha * 1.8, -1, 1) });
    return false;
  }

  _park() {
    const v = this.v;
    v.sirenOn = false;
    v.serviceLit = false;
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
  }

  /** Off to `to`: lights and siren, `wait` s there (an ambulance), or until the fire is out (`fire`). After `delay` s. */
  send(to, wait = 0, fire = false, delay = 0) {
    this.to = to;
    this.wait = wait;
    this.fire = fire;
    this.delay = delay;
    if (this.state === 'home') this.leftHomeAt = this.game.clock + delay;
    this.state = 'going';
    // Lit when it sets off, not while it waits its turn: "the other fire engines put on their flashing lights, but obviously don't
    // move. That's a bit weird." (Your fire engine's backup waits BACKUP_AFTER s, lit at the station all that time.)
    const lit = !(delay > 0) || !!window.__oldLit;
    this.v.sirenOn = lit;
    this.v.serviceLit = lit;
    this.repath = 0;
    this.aim = null;
    this.pass = null;
    this.driver.setPath([]);
  }

  goHome(urgent = false) {
    this.state = 'back';
    this.to = this.returnTo;
    this.urgent = urgent;
    this.v.sirenOn = urgent;
    this.v.serviceLit = urgent;
    this.spraying = false;
    this.pass = null;
    this.repath = 0;
    this.driver.setPath([]);
  }

  /** Towards `to` along the roads (as Crashes._drive), true when within `stop` m. */
  _drive(to, dt, stop, cap = PACE) {
    const g = this.game, v = this.v, d = this.driver;
    if (!this.oldDrive) cap = Math.min(cap, TOP[this.kind] || PACE, this._cornerCap());
    this._whereabouts(dt);
    d.markRoad(g.graph, dt);
    d.holdRoute = !this.oldDrive;
    // Off the line where it helps, as a police car on a call: "they don't need to follow the roads that much ... It can cut corners".
    // Through gardens and between buildings never (no cuts in the route), and not when merely driving home.
    // Nor on a mountain road, where what is off the line is a drop.
    // Saltmouth's old town is steep, bent and narrow: at 65 km/h down Fore Street a fire engine went wide, into a garden.
    const town = this.onEdge && this.onEdge.edge.inTown && !window.__oldToPoint;
    if (town) cap = Math.min(cap, g.graph.tightLane(this.onEdge.edge) ? 6 : 11);
    d.allowOffRoad = !this.oldDrive && !!v.sirenOn && !window.__noResponderCut && !(this.steep && !window.__oldToPoint) && !town;
    const gap = dist2(v.position.x, v.position.z, to.x, to.z) - v.spec.dims.l * 0.5;
    if (gap < stop) { this._hold(); return true; }
    d.avoid(g.vehicles, dt, null);
    // On a call, steered round traffic (the driver's own nudge) but never slowed for it (_onCall).
    if (this._onCall()) d.wayCap = Infinity;
    // Off its route (a turn missed): slow to a crawl for a moment and ask again. At speed every new route depended on which way it
    // happened to be pointing mid-swing, came every 0.6 s, and the turn-round (Driver._turnRound, RoadGraph's U-turn) is only
    // offered under 3 m/s: a fire engine on full lock round a Wexbury junction for half a minute, "just kind of going around in
    // circles". Measured at Albion Road / Chapel Street (tests/emergency.js corner()).
    if (d.needsRepath) {
      d.needsRepath = false; d.setPath([]);
      if (!window.__noLost) this.lost = LOST_CRAWL;
      if (this.offRoad > REJOIN_OFF && !window.__oldToPoint && !(this.rejoin > 0)) this.rejoin = REJOIN_FOR;
    }
    if (this.lost > 0) { this.lost -= dt; cap = Math.min(cap, 2.5); if (v.speed > 3.5) this.repath = Math.min(this.repath, 0.3); }
    // The last of it: straight at the spot where there is nothing in between; else on along its road. It was always straight at it from
    // 40 m: into the corner of a building on Kilnworth's streets, and off the side of the mountain from the leg of road above it.
    if (gap < 40) {
      let pace = Math.max(3, Math.min(12, gap * 0.35));
      if (window.__oldToPoint || this._openTo(to, gap, dt)) {
        // The last of the way, straight at it: still not into whatever is between. Nothing between it and its spot was looked at, and
        // the engines drove into the ambulance waiting up the road and into each other here. (`window.__oldPass`: as before.)
        if (!window.__oldPass) {
          const by = this._passing(dt);
          if (by) { v.setControls(by); return false; }
          pace = this._yield(dt, pace, to);
          if (this._backOff(dt)) return false;
          if (this._walled(dt)) pace = 3;
        }
        v.setControls(d.driveTo({ x: to.x, z: to.z }, pace, dt));
        return false;
      }
      if (d.hasPath) cap = Math.min(cap, Math.max(pace, d.remaining(60) * 0.35));
    }
    this.repath -= dt;
    if (!d.hasPath || this.repath <= 0) {
      // Not every 3 s as Crashes._drive does: a long fire engine a little past a turn was given the way back round, then the way
      // on, and sat at a Wexbury junction for 25 s deciding. The driver asks again itself when it is off its path (needsRepath).
      this.repath = REPATH;
      const e = to.edge;
      const n = e ? g.graph.nodes[to.along < e.length * 0.5 ? e.a : e.b] : g.graph.nearestNode(to.x, to.z);
      g.graph.queryY = v.position.y - 0.9;
      const call = v.sirenOn && !this.oldDrive;
      // Just out of its bay, nose to the road: either way along it, whichever is the shorter, and never a turn-round where it stands
      // (a wall behind it: seen leaving the Wexbury station backwards and put back off the apron). Pointed only the way its nose
      // happened to fall, it went the long way round the block, 20 s.
      const leaving = this.leftHomeAt !== undefined && g.clock - this.leftHomeAt < 10;
      // Tried, and measured worse (tests/enginestuck.js, Wexbury, seeds 1-5): a fire engine that never turns round where it stands, "if
      // they're like on a tree-lined road, they should just continue on until they have lots of space to turn around". With NO_UTURN (no
      // coming back from the junction ahead either) seed 1 went the long way round and was not there in 150 s (86 before); with only the
      // turn here banned (NO_TURN_HERE) it missed the Albion Road / Chapel Street corner and went round the block again and again; with
      // the driver's turn-round banned as well, seed 3 was put back once and never got there (97 s before). `window.__engineNoTurnHere`
      // to try it again. What holds: it is never put back while anyone can see it (_unstick).
      const longOne = this.kind === 'fireengine' && !!window.__engineNoTurnHere;
      const home = this.kind === 'fireengine' && this.state === 'back' && !call && !window.__oldHomeTurn;
      // A point with no road given (an EMS call, home): along its road to it (RoadGraph.pathToPoint), not to the nearest junction.
      const route = (fx, fz) => (e && window.__oldToPoint ? g.graph.pathFromPosition(v.position.x, v.position.z, fx, fz, n.id, call ? 0 : 3.0, Infinity, v.speed,
        call ? (window.__callCorner || CALL_CORNER) : 9, leaving ? NO_UTURN : longOne ? NO_TURN_HERE : home ? HOME_ROADS : BIG_ROADS)
        : g.graph.pathToPoint(v.position.x, v.position.z, fx, fz, to, call ? 0 : 3.0, Infinity, v.speed,
          call ? (window.__callCorner || CALL_CORNER) : 9, leaving ? NO_UTURN : longOne ? NO_TURN_HERE : home ? HOME_ROADS : BIG_ROADS));
      let pts = n && route(v.forward.x, v.forward.z);
      if (n && leaving && v.speed < 4 && !window.__oneWayOut) {
        const s = g.graph.nearestEdge(v.position.x, v.position.z, 40);
        if (s) {
          const t = g.graph.edgeDirection(s.edge, s.along, { x: 0, z: 1 });
          for (const k of [1, -1]) {
            const alt = route(t.x * k, t.z * k);
            if (alt.length > 1 && (!pts || pts.length < 2 || pathLength(alt) < pathLength(pts))) pts = alt;
          }
        }
      }
      g.graph.queryY = null;
      if (pts && pts.length > 1) d.setPath(window.__oldToPoint ? this._onTo(pts, n, to) : pts);
    }
    if (this.rejoin > 0 && this._rejoin(dt)) return false;
    // Out of the bay forwards: no three-point turn backing it into the station wall.
    // Nor a fire engine anywhere (a 10 m engine backing and filling across a lined road), as its routes never ask it to.
    const out = (this.leftHomeAt !== undefined && g.clock - this.leftHomeAt < 10) || (this.kind === 'fireengine' && window.__engineNoTurnRound) ? LEAVING : undefined;
    if (this._backOff(dt)) return false;
    if (!window.__oldPass) {
      const by = this._passing(dt);
      if (by) { v.setControls(by); return false; }
    }
    // (A creep's or a lost crawl's 2.5 m/s is under the 3 the driver's own stall check asks for: put up to it to back out of a wall.)
    const walled = this._walled(dt);
    v.setControls(d.hasPath ? d.followPath(dt, walled ? 3.2 : this._yield(dt, this._follow(cap)), out) : d.driveTo({ x: to.x, z: to.z }, 12, dt, out));
    return false;
  }

  /** Where it is, four times a second: the nearest road at its level (`onEdge`), how far past the edge of it (`offRoad`, m), and whether that is a steep one. */
  _whereabouts(dt) {
    this._whereT = (this._whereT || 0) - dt;
    if (this._whereT > 0) return;
    this._whereT = 0.25;
    const gr = this.game.graph, p = this.v.position;
    gr.queryY = p.y - 0.9;
    const s = gr.nearestEdge(p.x, p.z, 80);
    gr.queryY = null;
    this.onEdge = s;
    this.offRoad = s ? s.dist - s.edge.width * 0.5 : 80;
    this.steep = !!s && gr.steepRoad(s.edge);
  }

  /**
   * Can it be driven straight at from here? The end of its road, or no further by road than straight; or open ground, no steeper than a
   * road, with nothing on it. Asked four times a second.
   */
  _openTo(to, gap, dt) {
    const g = this.game, v = this.v, d = this.driver;
    this._openT = (this._openT || 0) - dt;
    if (this._openT > 0 && this._openAt === to) return this._open;
    this._openT = 0.25; this._openAt = to;
    const dx = to.x - v.position.x, dz = to.z - v.position.z, l = Math.hypot(dx, dz) || 1;
    const left = d.hasPath ? d.remaining(80) : 0;
    const end = d.hasPath ? d.path[d.path.length - 1] : null;
    // Its road ends here, and the spot is off it; or the rest of the road is as good as straight.
    if (gap < 4 || (end && left < 3)) return (this._open = true);
    if (end && dist2(end.x, end.z, to.x, to.z) < 6 && left < l * 1.06 + 1) return (this._open = true);
    if (this.steep) return (this._open = false);
    let y0 = g.groundAt(v.position.x, v.position.z);
    for (let s = 3; s < l; s += 3) {
      const y = g.groundAt(v.position.x + dx * s / l, v.position.z + dz * s / l);
      if (Math.abs(y - y0) > 0.9) return (this._open = false);
      y0 = y;
    }
    return (this._open = d.clearAhead({ x: dx / l, y: 0, z: dz / l }, gap) > gap - 1.5);
  }

  /**
   * Off the road and off its route: to the nearest of the road first, slowly, and only then on. Every 0.6 s more than 22 m off its line
   * the line was thrown away, it crawled for a moment, and the new one set off whichever way its nose then pointed: minutes of it on the
   * moor below the Carn Road's hairpins. "It was just doing circles in a bit of empty grass. It had no idea what it was doing."
   */
  _rejoin(dt) {
    const v = this.v, d = this.driver, s = this.onEdge;
    this.rejoin -= dt;
    if (!s || this.offRoad < 0.5) { this.rejoin = 0; this.lost = 0; d.setPath([]); this.repath = 0; return false; }
    // A little along the road from the nearest of it, the way its route goes.
    const p = d.hasPath ? d.path[Math.min(d.path.length - 1, d.pathIndex + 3)] : s;
    const t = this.game.graph.pointAt(s.edge, s.along), k = (p.x - s.x) * t.tx + (p.z - s.z) * t.tz >= 0 ? 1 : -1;
    const q = this.game.graph.pointAt(s.edge, s.along + k * Math.min(12, 4 + this.offRoad * 0.4));
    d.needsRepath = false;
    v.setControls(d.driveTo({ x: q.x, z: q.z }, REJOIN_PACE, dt));
    return true;
  }

  /**
   * Stopped by its own driver with nothing else in its way, WALLED_FOR s (nose to a wall, or the way it is to go out of reach where it is):
   * the driver's own reverse out of it, and a new route from there. It never backed out: crawling (LOST_CRAWL, a creep behind something)
   * it never asked for the 3 m/s the driver's stall check looks for, so that never fired. Two engines sat nose to a garden wall off Heron
   * Way, Wexbury, for two minutes on their way home, the second queued behind the first; another sat on full lock at the end of Heron Way
   * asking for a new route every 0.6 s, each one a turn round it could not make where it was (tests/cordonpass.js). True while it is
   * backing out. (`window.__oldWallStuck`.)
   */
  _walled(dt) {
    const v = this.v, d = this.driver;
    if (window.__oldWallStuck) return false;
    if (d.reverseTimer > 0) return this.walledOut > 0 && (this.walledOut -= dt) > 0;
    const c = d.caps || {};
    const walled = v.speed < 0.4 && (d.wallNear < 4 || (c.asked >= 1 && c.out < 0.3)) && !this._inWay(14);
    this.walledFor = walled ? (this.walledFor || 0) + dt : 0;
    if (this.walledFor < WALLED_FOR) return false;
    this.walledFor = 0;
    d.reverseTimer = 2.6;
    d.reverseFrom = v.position.clone();
    this.walledOut = 2.6;
    this.backedOut = (this.backedOut || 0) + 1;
    return true;
  }

  /**
   * The nearest thing on the road ahead on its way, within `ahead` m: along its route, or straight at `to` if given (the last of the way,
   * driven straight at its spot). As Driver.carInWay, but measured by the thing's real outline across the way: a police car put across the
   * road is a car's length wide, not a car's width, and was not seen in the way until the ambulance hit it. With how far along and off
   * the way its middle is, how far it reaches across and along it, and the way's direction (u) and its normal (n).
   */
  _inWay(ahead, to = null) {
    const g = this.game, v = this.v, d = this.driver;
    let lx = 0, lz = 0, ll = 0;
    if (to) {
      lx = to.x - v.position.x; lz = to.z - v.position.z; ll = Math.hypot(lx, lz) || 1; lx /= ll; lz /= ll;
    } else if (!d.hasPath) return null;
    let best = null;
    for (const o of g.vehicles) {
      if (o === v || o.removed || o.isAircraft || !o.spec || !o.forward) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
      if (dx * dx + dz * dz > (ahead + 14) * (ahead + 14)) continue;
      let along, off, ux, uz;
      if (to) {
        along = dx * lx + dz * lz; off = dx * lz - dz * lx; ux = lx; uz = lz;
        if (along > ll + 6) continue;
      } else {
        const rel = d._pathRelative(o.position.x, o.position.z, ahead);
        if (!rel) continue;
        along = rel.along; off = rel.off; ux = -rel.nz; uz = rel.nx;
      }
      if (along <= 0 || along > ahead + 8) continue;
      const nx = uz, nz = -ux;
      const fu = o.forward.x * ux + o.forward.z * uz, fn = o.forward.x * nx + o.forward.z * nz;
      const hl = o.spec.dims.l * 0.5, hw = o.spec.dims.w * 0.5;
      const across = Math.abs(hl * fn) + Math.abs(hw * fu), long = Math.abs(hl * fu) + Math.abs(hw * fn);
      if (Math.abs(off) > d.halfWidth + across + 0.5) continue;
      if (!best || along < best.along) best = { o, along, off, across, long, ux, uz, nx, nz };
    }
    return best;
  }

  /**
   * On a call: lights on, and not as it was (`window.__oldCallStops`). Then nothing but another fire engine or ambulance is slowed or
   * stopped for, and that one gone round, off the road if need be. "An ambulance kind of just like slowed down for me because I was in a
   * normal car ... and it like came to a halt because I was in front of it. It shouldn't do that. It should just continue on ... It's the
   * two emergency services hitting each other [that I care about]. I don't really care about them hitting police cars ... they don't need
   * to slow down or stop for like civilian cars or even me, unless I'm a fire engine or an ambulance. But then they should just try and go
   * around. Like, they should just go off road and around."
   */
  _onCall() { return !!this.v.sirenOn && !window.__oldCallStops; }

  /**
   * Which side to go round `w` (from _inWay) by: +1 or -1 along its n, 0 if neither. Room for it on the road, or up on the pavement by no
   * more than KERB m, PASS_ROOM m clear of it; and nobody else there. On a call (_onCall), off the road too where nothing solid is in the
   * way (a box its width swept along the line beside it: buildings, trees, walls, hedges), the road's side first.
   */
  _passSide(w, chain = null) {
    const g = this.game, v = this.v, hw = this.driver.halfWidth, o = w.o, L = v.spec.dims.l * 0.5;
    const failed = this.passFailed && this.passFailed.o === o && g.clock < this.passFailed.until ? this.passFailed.s : 0;
    // Off the road on a call, or round one of ours whenever: "an ambulance was trying to get past an ambulance, and it didn't seem to just
    // go off road and get past it. It just sat there."
    const offRoad = this._onCall() || (!!o.isService && !window.__oldCallStops);
    // How far past its middle the way round has to go: to its far end, or the far end of the queue it is the back of.
    const end = chain ? chain.end : w.long, skip = chain ? chain.vs : new Set([o]);
    const at = (S, t) => ({ x: o.position.x + w.nx * S + w.ux * t, z: o.position.z + w.nz * S + w.uz * t });
    let best = null, bestRoom = -Infinity;
    for (const s of [1, -1]) {
      if (s === failed) continue;
      // Out past whichever of them sticks out furthest on this side.
      let reach = w.across;
      if (chain) for (const q of chain.vs) reach = Math.max(reach, s * chain.off.get(q) + chain.half.get(q));
      const S = s * (reach + hw + PASS_ROOM);
      // Beside it every 8 m or so, from its near end to past its far end.
      let room = Infinity;
      const n = Math.max(2, Math.ceil((end + w.long + 2 * L) / 8));
      for (let i = 0; i <= n; i++) {
        const q = at(S, -w.long - L + (i / n) * (end + w.long + 2 * L));
        const ne = g.graph.nearestEdge(q.x, q.z, 40);
        room = Math.min(room, ne ? ne.edge.width * 0.5 + KERB - (ne.dist + hw) : -1);
      }
      // Up on the verge as well as off it, the ground has to be level with the road: a kerb's width out is off Saltmouth's ledge.
      let ok = room >= 0 && this._levelBeside(at(S, -w.long - L), at(S, end + L), w.nx * s * hw, w.nz * s * hw);
      if (!ok && room < 0 && offRoad) {
        // Off it: from beside its near end to past its far end, and in to there from where this one is, with nothing solid on the way.
        const y = v.position.y + 0.3, a = { ...at(S, -w.long - L - 2), y }, b = { ...at(S, end + L + 4), y };
        const clearTo = (from, to) => {
          const dx = to.x - from.x, dz = to.z - from.z, l = Math.hypot(dx, dz);
          return l < 0.5 || sweepBox(g.world, from, { x: dx / l, y: 0, z: dz / l }, l, PASS_SOLID, v.body, hw + 0.2) >= l - 0.05;
        };
        // And only on ground level with the road: never off the side of the mountain, or off a bridge.
        const flat = (from, to) => this._levelBeside(from, to, w.nx * s * hw, w.nz * s * hw);
        const here = { x: v.position.x, y, z: v.position.z };
        if (clearTo(here, a) && clearTo(a, b) && flat(here, a) && flat(a, b)) { ok = true; room = -1; }
      }
      if (!ok) continue;
      // Nobody else on that line (whatever it is going round aside).
      let clear = true;
      const mid = at(S, 0);
      for (const q of g.vehicles) {
        if (q === v || skip.has(q) || q.removed || q.isAircraft || !q.spec) continue;
        const dx = q.position.x - mid.x, dz = q.position.z - mid.z;
        const t = dx * w.ux + dz * w.uz, c = dx * w.nx + dz * w.nz;
        const r = Math.max(q.spec.dims.l, q.spec.dims.w) * 0.5;
        if (t > -w.long - 2 * L - r - 2 && t < end + 2 * L + r + 2 && Math.abs(c) < hw + r + 0.4) { clear = false; break; }
      }
      if (clear && room > bestRoom) { bestRoom = room; best = { s, S, end }; }
    }
    return best;
  }

  /**
   * Is the ground from `from` to `to`, and out to (ox, oz) beside it (the vehicle's far side), near enough the height of the road
   * there? No drop of more than 1.2 m or bank over 1.5 m; and never off a road that is itself up on a deck. (`window.__oldPassDrop`.)
   */
  _levelBeside(from, to, ox, oz) {
    const g = this.game, v = this.v;
    if (window.__oldPassDrop || !g.groundAt) return true;
    if (v.position.y - g.groundAt(v.position.x, v.position.z) > 3.5) return false;
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 3));
    for (let i = 0; i <= n; i++) {
      const x = from.x + (to.x - from.x) * i / n, z = from.z + (to.z - from.z) * i / n;
      const ne = g.graph.nearestEdge(x, z, 60);
      if (!ne) return false;
      const road = g.groundAt(ne.x, ne.z);
      for (const k of [0, 1]) {
        const h = g.groundAt(x + ox * k, z + oz * k);
        if (h < road - 1.2 || h > road + 1.5) return false;
      }
    }
    return true;
  }

  /**
   * The queue `w`'s thing is the back of: what stands (under 2 m/s) one behind another down the way from it, each within 8 m of the last,
   * as far as 70 m; not one of ours. With how far each is off the line through the first (along n) and reaches across it, and where the
   * last one's far end is (along u, from the first's middle). "The fire engine's trying to get to it, but for some reason it's not just
   * like pushing the cars out of the way": on a call it sat at the back of a queue of cars at a junction in the city.
   */
  _queue(w) {
    const g = this.game, v = this.v, o = w.o;
    const vs = new Set([o]), off = new Map([[o, 0]]), half = new Map([[o, w.across]]);
    let end = w.long;
    for (let k = 0; k < 12; k++) {
      let next = null, nt = Infinity, nc = 0, nh = 0, nl = 0;
      for (const q of g.vehicles) {
        if (vs.has(q) || q === v || q.removed || q.isAircraft || !q.spec || !q.forward || q.isService || q.speed > 2) continue;
        const dx = q.position.x - o.position.x, dz = q.position.z - o.position.z;
        const t = dx * w.ux + dz * w.uz, c = dx * w.nx + dz * w.nz;
        if (t <= 0 || t > 70 || t >= nt) continue;
        const fu = q.forward.x * w.ux + q.forward.z * w.uz, fn = q.forward.x * w.nx + q.forward.z * w.nz;
        const hl = q.spec.dims.l * 0.5, hq = q.spec.dims.w * 0.5;
        const across = Math.abs(hl * fn) + Math.abs(hq * fu), long = Math.abs(hl * fu) + Math.abs(hq * fn);
        if (Math.abs(c) > w.across + across + 0.5 || t - long - end > 8) continue;
        next = q; nt = t; nc = c; nh = across; nl = long;
      }
      if (!next) break;
      vs.add(next); off.set(next, nc); half.set(next, nh);
      end = Math.max(end, nt + nl);
    }
    return { vs, off, half, end };
  }

  /** Off round `w` on the side `p` gives (_passSide): backed off a little first if it is too close to swing out round it. */
  _startPass(w, p, fast = false) {
    const v = this.v, L = v.spec.dims.l * 0.5, gap = w.along - L - w.long;
    this.pass = {
      o: w.o, s: p.s, S: p.S, end: p.end, ux: w.ux, uz: w.uz, nx: w.nx, nz: w.nz, t: 0, still: 0, back: gap < L * 0.9 ? 1.8 : 0,
      // (Past one still going at a crawl, a little faster than it.)
      speed: Math.max(fast ? PASS_SPEED_CALL : PASS_SPEED, w.o.speed + 3), giveUp: PASS_GIVE_UP + p.end / 4,
    };
    this.passes = (this.passes || 0) + 1;
  }

  /**
   * Going round something stopped in its way: along a line beside it, PASS_ROOM clear of it, at PASS_SPEED at most, until its back end is
   * past the other's far end; then a new route from there. Controls while it is, else null. Stuck at it (3 s still) or PASS_GIVE_UP s in
   * all: given up, and that side not tried again for 15 s.
   */
  _passing(dt) {
    const P = this.pass;
    if (!P) return null;
    const v = this.v, d = this.driver, o = P.o;
    P.t += dt;
    if (!o || o.removed || P.t > P.giveUp) { this._endPass(true); return null; }
    if (P.back > 0) {
      P.back -= dt;
      if (P.back <= 0 && v.gear < 0) v.gear = 1;
      return { throttle: 0, brake: 0.5, steer: 0, handbrake: 0 };
    }
    const L = v.spec.dims.l * 0.5, hw = d.halfWidth;
    const rx = v.position.x - o.position.x, rz = v.position.z - o.position.z;
    const a = rx * P.ux + rz * P.uz;
    if (a - L > P.end + 1.5) { this._endPass(false); return null; }
    const S = P.S;
    const t = Math.min(a + Math.max(7, L + 3 + P.speed * 0.4), P.end + L + 8);
    const aim = { x: o.position.x + P.nx * S + P.ux * t, z: o.position.z + P.nz * S + P.uz * t };
    const err = Math.abs(rx * P.nx + rz * P.nz - S);
    const sp = P.speed * (err > 2 ? 0.6 : 1);
    if (v.gear < 0) v.gear = 1;
    const c = d.driveTo(aim, sp, dt);
    if (v.forwardSpeed > sp + 1) { c.throttle = 0; c.brake = 0.4; }
    P.still = v.speed < 0.4 ? P.still + dt : 0;
    if (P.still > 3) this._endPass(true);
    return c;
  }

  _endPass(failed) {
    const P = this.pass;
    this.pass = null;
    this.driver.setPath([]);
    this.repath = 0;
    if (failed && P) { this.passFailed = { o: P.o, s: P.s, until: this.game.clock + 15 }; this.passGaveUp = (this.passGaveUp || 0) + 1; }
    if (this.v.gear < 0) this.v.gear = 1;
  }

  /**
   * Anything in its way on its route, not only another of them: a police car, you, a car. "Fire engines don't seem to care about police
   * cars, and also like they were just ramming into me, like even ... when it wasn't an emergency." Slowed to its pace and stopped
   * YIELD_GAP m short; held up YIELD_WAIT s by one that does not move, it creeps on and the driver's own steering takes it round.
   * (`window.__oldYield`.)
   *
   * Something stopped in its way, it goes round it if there is the room (_passSide, _passing): at once on a call, after YIELD_WAIT s
   * otherwise (and never round stopped traffic off a call). "There was a police roadblock, and the police car didn't get out of the way
   * ... And the fire engine was just stuck. So it should try and go round, or even it could just gently push the police car out of the way,
   * because it's still an emergency ... ideally they'd go kind of slow if there's a hit police car, and just go slow." With no room and a
   * police car there, after YIELD_WAIT s it goes into it at PUSH_SPEED and shoves it aside; never you, nor another of them. It crept to
   * 1.5 m short of anything and stopped there for good: three fire engines sat behind the ambulance waiting up the road from the fire for
   * three minutes and never got to it. `to`: the last of the way, straight at its spot (_drive). (`window.__oldPass`: as before.)
   */
  _yield(dt, cap, to = null) {
    const g = this.game, v = this.v, d = this.driver;
    if (window.__oldYield) return cap;
    if (!window.__oldPass) return this._giveWay(dt, cap, to);
    if (!d.hasPath) return cap;
    const o = d.carInWay(g.vehicles, 32);
    if (!o) { this.heldFor = 0; this.facing = null; return cap; }
    const gap = dist2(v.position.x, v.position.z, o.position.x, o.position.z) - (v.spec.dims.l + o.spec.dims.l) * 0.5;
    const toward = o.forward && o.forward.x * v.forward.x + o.forward.z * v.forward.z < -0.5;
    let want = gap < YIELD_GAP ? 0 : Math.max(0, Math.max(0, o.speed * (toward ? 0 : 1)) + (gap - YIELD_GAP) * 0.6);
    this.heldFor = want < 0.5 && v.speed < 1 ? (this.heldFor || 0) + dt : 0;
    // Nose to nose with another stopped car: one of the two backs off (_backOff). "2 ambulances would just like head on each other ...
    // they couldn't seem to work out to reverse because they were just hitting each other."
    this.facing = toward && gap < 9 && o.speed < 1.5 ? o : null;
    // Creeping, never into it: the last 1.5 m are left to the driver's steering round it, or to _unstick.
    if (this.heldFor > YIELD_WAIT && gap > 1.5) want = 2.5;
    return Math.min(cap, want);
  }

  /**
   * _yield as it is now: the gap measured by the thing's outline (_inWay); round it, or a police car pushed aside. On a call (_onCall)
   * only another fire engine or ambulance is stopped for. Anything else (traffic, police, you in a car) standing in its way, or the queue
   * it is the back of (_queue), is gone round, off the road if need be; with no way round, it goes on into it at PUSH_ON, pushing it
   * along, and up behind one that is moving it comes up to it and stays with it, a little faster.
   */
  _giveWay(dt, cap, to) {
    const g = this.game, v = this.v;
    cap = Math.min(cap, this._crossing());
    const w = this._inWay(PASS_LOOK, to);
    if (!w) { this.heldFor = 0; this.facing = null; this.blockedFor = 0; return cap; }
    const o = w.o, gap = w.along - v.spec.dims.l * 0.5 - w.long;
    const toward = o.forward.x * v.forward.x + o.forward.z * v.forward.z < -0.5;
    // Its speed along the way this one is going: one coming at it closes the gap too, and was not counted (two engines met nose to nose
    // on their way home at 5 m/s between them).
    const theirs = o.linvel.x * w.ux + o.linvel.z * w.uz;
    if (this._onCall() && !o.isService) {
      this.heldFor = 0; this.facing = null; this.blockedFor = 0;
      // (Looked for every 0.4 s, not every step: a dozen sweeps each.)
      if (o.speed < 2 && !this.pass && (this.passLook = (this.passLook || 0) - dt) <= 0) {
        this.passLook = 0.4;
        const q = this._queue(w), p = this._passSide(w, q);
        if (p) { this._startPass(w, p, true); return Math.min(cap, PASS_SPEED_CALL); }
      }
      this.pushing = gap < 2 ? o : null;
      if (this.pushing && this._pushed !== o) { this.pushes = (this.pushes || 0) + 1; this._pushed = o; }
      this._holdPush(dt);
      // Braking at no more than 2.5 m/s/s down to PUSH_ON as it reaches it (2 m short), on top of whatever it is doing itself.
      return Math.min(cap, Math.max(PUSH_ON, theirs + Math.sqrt(PUSH_ON * PUSH_ON + 5 * Math.max(0, gap - 2))));
    }
    let want = gap < YIELD_GAP ? 0 : Math.max(0, theirs + (gap - YIELD_GAP) * 0.6);
    this.heldFor = want < 0.5 && v.speed < 1 ? (this.heldFor || 0) + dt : 0;
    // Up to it and not getting on: kept counting while it pushes (heldFor stops at the push's crawl).
    const close = gap < YIELD_GAP + 1.5 && v.speed < 2;
    this.blockedFor = close ? (this._blockedBy === o ? this.blockedFor || 0 : 0) + dt : 0;
    this._blockedBy = close ? o : null;
    const them = o.serviceUnit || null;
    const onItsWay = !!them && (them.state === 'going' || them.state === 'back') && (them.stillFor || 0) < YIELD_WAIT;
    this.facing = toward && gap < 9 && o.speed < 1.5 ? o : null;
    // Slow (under PASS_SLOW m/s) this long, whatever it is doing: on a call, gone past too, not followed at its crawl (_follow).
    this.slowAhead = o.speed < PASS_SLOW ? (this._slowAheadOf === o ? this.slowAhead || 0 : 0) + dt : 0;
    this._slowAheadOf = o;
    const parked = (o.speed < 0.8 && !onItsWay) || (this._onCall() && this.slowAhead > PASS_SLOW_FOR);
    // Round it: at once on a call; otherwise once it has waited, and never round stopped traffic (a queue at the lights).
    if (parked && !this.pass && (v.sirenOn ? true : this.heldFor > YIELD_WAIT && !o.isTraffic)) {
      const s = this._passSide(w);
      if (s) { this._startPass(w, s); return Math.min(cap, PASS_SPEED); }
    }
    // Nothing to go round by: a police car shoved aside at a crawl.
    if (parked && o.isPolice && o !== g.player && this.blockedFor > YIELD_WAIT) {
      this.pushing = o;
      this.pushes = (this.pushes || 0) + (this._pushed === o ? 0 : 1);
      this._pushed = o;
      this._holdPush(dt);
      return Math.min(cap, PUSH_SPEED);
    }
    this.pushing = null;
    // Slow up to a police car: a touch is at a walk, not a ram.
    if (o.isPolice && gap < 12) want = Math.min(want, Math.max(PUSH_SPEED, gap * 0.4));
    if (this.heldFor > YIELD_WAIT && gap > 1.5) want = 2.5;
    return Math.min(cap, want);
  }

  /**
   * Pushing something (this.pushing): kept at it for PUSH_HOLD s without getting anywhere, not backed off it by the driver's own stall
   * reverse 1.2 s in (Driver: under 1.2 m/s asking for over 3); then that reverse, and another look for a way round. At a plane crash
   * on the Ridgeway two police cars stood across the road with their cones, the engines and an ambulance queued behind them, and the
   * person trapped was lost: "The fire engine should just push past or go round on the grass where I am." (`window.__oldCallStops`.)
   */
  _holdPush(dt) {
    const o = this.pushing, v = this.v;
    if (!o || window.__oldCallStops) { this.pushFor = 0; return; }
    this.pushFor = this._pushFor === o && v.speed < 1.2 ? (this.pushFor || 0) + dt : 0;
    this._pushFor = o;
    if (this.pushFor < PUSH_HOLD) this.driver.stuckTimer = 0;
    else if (this.pushFor > PUSH_HOLD + 1.5) this.pushFor = 0;
  }

  /**
   * Another of them about to meet it, not ahead on its way but coming across it (both turning out from the fire for home, one turning
   * round in front of another): the one that gives way slows to a stop until it is past. On lights before off; else the one made first
   * goes first, as _backOff. Not counted in the way (_inWay) until it was in it, three engines leaving a fire together met each other
   * fourteen times on the way home, eight of them at 3 m/s or more, the worst at 8 (tests/cordonpass.js). (`window.__oldCrossing`.)
   */
  _crossing() {
    if (window.__oldCrossing) return Infinity;
    const em = this.game.emergency, v = this.v, d = this.driver;
    let cap = Infinity;
    // And you in a fire engine or an ambulance, whom it always lets go first.
    for (const r of [...em.engines, ...em.ambulances, ...em._playerResponder()]) {
      const o = r && r !== this && r.v;
      // (One standing still is in the way or not: _inWay's to say, and round it.)
      if (!o || o.removed || r.state === 'home' || o.speed < 0.5) continue;
      if (dist2(o.position.x, o.position.z, v.position.x, v.position.z) > 30) continue;
      const mine = v.sirenOn ? 1 : 0, theirs = o.sirenOn ? 1 : 0;
      if (!r.isPlayer && (mine > theirs || (mine === theirs && (v.id || 0) < (o.id || 0)))) continue;
      const t = d._timeToContact(o, 2.5);
      if (t < 2.5) cap = Math.min(cap, t < 1.2 ? 0 : 2);
    }
    return cap;
  }

  /**
   * Backing off a car nose to nose with it for BACK_FOR s, then a new route. Of two of them the one with the lower priority backs off (not
   * on lights before one that is; else the one made later); a car that is not one of them is backed off from.
   */
  _backOff(dt) {
    const v = this.v, d = this.driver;
    if (window.__oldYield) return false;
    if (this.backing > 0) {
      this.backing -= dt;
      v.setControls({ throttle: 0, brake: 0.55, steer: this.backSteer || 0, handbrake: 0 });
      if (this.backing <= 0) { d.setPath([]); this.repath = 0; this.heldFor = 0; }
      return true;
    }
    const o = this.facing;
    if (!o || (this.heldFor || 0) < 1.2) return false;
    const em = this.game.emergency, them = em && [...em.ambulances, ...em.engines].find((r) => r.v === o);
    if (them) {
      const mine = v.sirenOn ? 1 : 0, theirs = o.sirenOn ? 1 : 0;
      if (mine > theirs) return false;
      if (mine === theirs && (v.id || 0) < (o.id || 0)) return false;
    }
    this.backing = BACK_FOR;
    // Back away a little to the kerb side, so the other gets by.
    this.backSteer = DRIVE_SIDE_STEER;
    this.facing = null;
    return true;
  }

  /**
   * The fastest it may take what is ahead in the next 45 m: the tightest bend's radius, from the change of direction over each 8 m of the
   * route, at CORNER_G sideways. Started early enough to brake for (4 m/s/s).
   */
  _cornerCap() {
    const d = this.driver, pts = d.path, v = this.v;
    if (!pts || pts.length < 3) return Infinity;
    let best = Infinity, run = 0;
    // Into the Carn Road's first hairpin at 37 km/h for the 27 it is taken at, a fire engine ran wide, stopped and backed up.
    const steep = this.steep && !window.__oldToPoint;
    const g = (CORNER_G[this.kind] || 5) * (steep ? STEEP_CORNER : 1), slow = steep ? STEEP_BRAKE : 4;
    for (let i = Math.max(1, d.pathIndex); i < pts.length - 1 && run < (steep ? 70 : 45); i++) {
      run += dist2(pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
      // The bend over the next 8 m of route.
      let j = i, s = 0;
      while (j < pts.length - 1 && s < 8) { s += dist2(pts[j].x, pts[j].z, pts[j + 1].x, pts[j + 1].z); j++; }
      if (s < 3) break;
      const a1 = Math.atan2(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      const a2 = Math.atan2(pts[j].x - pts[j - 1].x, pts[j].z - pts[j - 1].z);
      let da = Math.abs(a2 - a1);
      if (da > Math.PI) da = 2 * Math.PI - da;
      if (da < 0.05) continue;
      const radius = s / da;
      const vCorner = Math.sqrt(g * radius);
      // Braking down to it in the distance there is.
      const dist = Math.max(0, dist2(v.position.x, v.position.z, pts[i].x, pts[i].z) - (steep ? STEEP_SHORT : 0));
      best = Math.min(best, Math.sqrt(vCorner * vCorner + 2 * slow * dist));
    }
    return Math.max(3, best);
  }

  /**
   * The route runs to a junction; a spot part way along a road (Emergency.sprayFrom gives its edge) is driven on to along that road,
   * from whichever end the route arrives at.
   */
  _onTo(pts, n, to) {
    const e = to.edge;
    if (!e || (e.a !== n.id && e.b !== n.id)) return pts;
    const line = e.a === n.id ? e.points : e.points.slice().reverse();
    const stop = e.a === n.id ? to.along : e.length - to.along;
    const out = pts.slice();
    let run = 0;
    for (let i = 1; i < line.length; i++) {
      run += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
      if (run >= stop) break;
      out.push({ x: line[i].x, z: line[i].z });
    }
    out.push({ x: to.x, z: to.z });
    return out;
  }

  /** Another of them just ahead in the same lane: no faster than it, and stopped if close. In a line, not into its back. */
  _follow(cap) {
    const v = this.v, em = this.game.emergency;
    if (!em) return cap;
    for (const o of [...em.ambulances, ...em.engines]) {
      const ov = o && o !== this && o.v;
      if (!ov || ov.removed) continue;
      // In a line behind one on its way, going the same way: not one parked at its post, nor one stood still a while, nor one coming the
      // other way. Those are for _yield (round it, or one of the two backs off): held to its pace here, three engines queued behind the
      // ambulance waiting up the road from the fire, never got there, and two facing each other on the way home each waited for the
      // other for good (tests/cordonpass.js). (`window.__oldFollow`.)
      if (!window.__oldFollow && ((o.state !== 'going' && o.state !== 'back') || (o.stillFor || 0) > YIELD_WAIT
        || ov.forward.x * v.forward.x + ov.forward.z * v.forward.z < 0.3)) continue;
      // Nor, on a call, one at a crawl: gone past (_giveWay).
      if (this._onCall() && (o.slowFor || 0) > PASS_SLOW_FOR) continue;
      const dx = ov.position.x - v.position.x, dz = ov.position.z - v.position.z;
      const ahead = dx * v.forward.x + dz * v.forward.z, side = Math.abs(dx * v.forward.z - dz * v.forward.x);
      const gap = ahead - (v.spec.dims.l + ov.spec.dims.l) * 0.5;
      if (ahead <= 0 || side > 3.2 || gap > FOLLOW) continue;
      cap = Math.min(cap, gap < 5 ? 0 : Math.max(0, ov.speed - 1 + (gap - 5) * 0.4));
    }
    return cap;
  }

  /**
   * Stuck on the way, STUCK_FOR s hardly moving with a road still to drive, and nobody looking (or STUCK_SEEN s even if they
   * are): put back on its route a little further on. A 10 m fire engine's back end runs inside the line the driver steers, and
   * at a sharp Wexbury turn off Northgate it went into a driveway and spent the rest of the call backing and filling.
   */
  _unstick(dt) {
    const g = this.game, v = this.v, d = this.driver;
    const driving = (this.state === 'going' || this.state === 'back') && d.hasPath;
    // Driving about on the grass, well off every road, is as good as stuck: never slow enough to count, a fire engine was out there for
    // four minutes.
    this.astray = driving && !window.__oldToPoint && this.offRoad > 10 ? (this.astray || 0) + dt : 0;
    const astray = this.astray > ASTRAY_FOR && !g.seenByAnyone(v.position);
    if (astray) { this.stuckFor = STUCK_FOR; this.astray = 0; }
    // Crawling on purpose after a missed turn (LOST_CRAWL) is not stuck.
    else if (!driving || v.speed > (this.lost > 0 ? 0.8 : 2.5)) { this.stuckFor = 0; return; }
    this.stuckFor = (this.stuckFor || 0) + dt;
    // A fire engine never while anyone can see it: "they get stuck and then they suddenly teleport back onto the road, and it looks
    // really bad." Now neither of them, nor with anyone near (_watched).
    if (window.__oldUnstickFar) {
      const seen = g.seenByAnyone(v.position);
      if (this.stuckFor < STUCK_FOR || (seen && (this.stuckFor < STUCK_SEEN || (this.kind === 'fireengine' && !window.__oldEngineTurn)))) return;
    } else if (this.stuckFor < STUCK_FOR || this._watched()) return;
    this.stuckFor = 0;
    // Somewhere clear on it: put down inside another engine, "they got it stuck, and it was a bit of a mess".
    const pts = d.path;
    let put = null;
    for (let i = d.pathIndex + 3; i < Math.min(pts.length - 1, d.pathIndex + 30) && !put; i++) {
      const a = pts[i], b = pts[i + 1], heading = Math.atan2(b.x - a.x, b.z - a.z);
      const y = g.groundAt ? g.groundAt(a.x, a.z) : v.position.y;
      const pos = { x: a.x, y: y + 1.0, z: a.z };
      // (Not counting itself: for the moment of asking, out of the list Game._footprintFree reads.)
      v.removed = true;
      const free = g._footprintFree(v.spec, pos, heading);
      v.removed = false;
      if (free) put = { pos, heading };
    }
    if (!put) return;
    v.teleport(put.pos, put.heading);
    v.setVelocity({ x: 0, y: 0, z: 0 });
    if (v.gear < 0) v.gear = 1;
    d.reverseTimer = 0;
    this.repath = 0;
    this.rejoin = 0; this.lost = 0; this._whereT = 0;
    this.unstuck = (this.unstuck || 0) + 1;
  }

  /**
   * Whether anyone could see it put somewhere else (_unstick, a parking given up): in view, or anyone playing within UNSTICK_FAR m of it,
   * looking or not. An ambulance was put back on the road in view after STUCK_SEEN s, and nothing kept either from it just out of view
   * round a corner: "I know sometimes the fire engines or ambulances get stuck somewhere. Try and make sure if they do get stuck, only
   * teleport them out of being stuck when I'm far away." (`window.__oldUnstickFar`: as before.)
   */
  _watched() {
    const g = this.game, p = this.v.position;
    return g.seenByAnyone(p) || (!!g.player && g.watcherDistance(p) < UNSTICK_FAR);
  }

  /** Another fire engine (yours too) stopped or crawling just ahead, in the way. */
  _heldUp(em) {
    const v = this.v, p = this.game.player;
    const others = [...em.engines.map((o) => o.v), p && p.isService === 'fireengine' ? p : null];
    for (const ov of others) {
      if (!ov || ov === v || ov.removed || ov.speed > 2.5) continue;
      const dx = ov.position.x - v.position.x, dz = ov.position.z - v.position.z;
      const ahead = dx * v.forward.x + dz * v.forward.z, side = Math.abs(dx * v.forward.z - dz * v.forward.x);
      if (ahead > 0 && ahead < 24 && side < 4.5) return true;
    }
    return false;
  }

  _hold() {
    const v = this.v, moving = v.forwardSpeed > 0.5;
    v.setControls({ throttle: 0, brake: moving ? 1 : 0, steer: 0, handbrake: moving ? 0 : 1 });
    if (v.gear < 0) v.gear = 1;
    v.reverseHold = 0;
  }

  update(dt, em) {
    const g = this.game, v = this.v;
    if (!v || v.removed) { this.done = true; return; }
    // How long it has stood still, whatever it is doing (_follow, _giveWay read it of one in their way).
    this.stillFor = v.speed < 0.8 ? (this.stillFor || 0) + dt : 0;
    this.slowFor = v.speed < PASS_SLOW ? (this.slowFor || 0) + dt : 0;
    if (v.disabled) { if (this.state !== 'home') this.goHome(); }
    if (this.state === 'home') return;
    if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay <= 0) { v.sirenOn = true; v.serviceLit = true; }
      this._hold();
      return;
    }
    this._unstick(dt);
    if (this.state === 'going') {
      if (this.fire) {
        // To a spot on the road in reach of the fire, and never off it. One the other engines have not taken, so they do not pile into
        // each other ("the fire engines kept on crashing into each other").
        const c = em.nearestBurning(v.position.x, v.position.z, Infinity, true);
        if (!c) {
          // Only what is burning itself down in the trees: the one there waits for it, the rest on the way go back.
          if (em.fire && dist2(v.position.x, v.position.z, em.fire.x, em.fire.z) < 200 && em.nearestBurning(v.position.x, v.position.z)) this._hold();
          else this.goHome();
          return;
        }
        const inReach = !!em.nearestBurning(v.position.x, v.position.z, REACH - 4, true);
        // In reach and held up behind another engine, or stopped there a moment for whatever reason: spray from where it is. "One will
        // just stop in the middle of the road and it's not spraying right, and then the other one will come behind it and just start
        // ramming it and just trying to get past. What it should do is this should kind of spread out, and then they should all kind of
        // start firing their hoses."
        this.slowFor = inReach && v.speed < 1.2 ? (this.slowFor || 0) + dt : 0;
        if (inReach && (this.slowFor > 2 || this._heldUp(em))) { this.state = 'there'; this._hold(); return; }
        if (inReach && v.speed < 4 && this.aim && dist2(v.position.x, v.position.z, this.aim.x, this.aim.z) < 25) { this.state = 'there'; this._hold(); return; }
        if (!this.aim || !em.nearestBurning(this.aim.x, this.aim.z, REACH - 4, true)) {
          this.aim = em.sprayFrom(this, v.position);
          this.repath = 0;
          if (!this.aim) { this.goHome(); return; }
        }
        if (this._drive(this.aim, dt, 4, PACE * 0.85)) {
          if (inReach) { this.state = 'there'; this._hold(); } else this.aim = null;
        }
        return;
      }
      if (this._drive(this.to, dt, this.to.stop || ARRIVE)) { this.state = 'there'; this.t = 0; v.sirenOn = false; this.pass = null; }
      return;
    }
    if (this.state === 'there') {
      this._hold();
      if (this.fire) {
        const c = em.nearestBurning(v.position.x, v.position.z, REACH);
        this.target = c;
        this.spraying = !!c;
        if (c) {
          c.heat -= DOUSE * dt;
          c.doused = true;
          // A little on the squares round it too.
          for (const o of em.fire.cells.values()) {
            if (o !== c && o.burning && dist2(o.x, o.z, c.x, c.z) < CELL * 1.6 && Math.abs(o.y - c.y) < 4) { o.heat -= DOUSE * 0.35 * dt; o.doused = true; }
          }
        } else if (em.nearestBurning(v.position.x, v.position.z, Infinity, true)) {
          this.state = 'going';
          this.aim = null;
          v.sirenOn = false;
        } else if (!em.nearestBurning(v.position.x, v.position.z)) this.goHome();
        return;
      }
      // A car alight: they are got out once the fire crews have put it out.
      if (em.carAlight(v.position)) return;
      this.t += dt;
      if (this.t >= this.wait) {
        const hurt = !!this.forV;
        if (this.forV) { this.forV.treated = true; this.forV = null; }
        // Someone aboard: back on lights and siren as fast as it goes. "The ambulance should go back to the ... ambulance station ...
        // with its flashing lights on, like zoom as fast as it can, trying to get the person back, to safety." (It went at 0.7 pace,
        // lights off, whoever it had.)
        // And every ambulance from a fire or a train crash: "on the way back from the train fire, the ambulances don't have their
        // flashing lights on. They should be rushing back to the hospital ... the same with house fires." (`this.patient`.)
        const aboard = (hurt || !!this.onDone || (this.patient && !window.__oldScenePatient)) && this.kind === 'ambulance' && !window.__oldGoHome;
        this.patient = false;
        if (this.onDone) { const d = this.onDone; this.onDone = null; d(); }
        this.goHome(aboard);
      }
      return;
    }
    if (this.state === 'parking') {
      if (this._parkIn(dt)) { this.state = 'home'; this._park(); }
      return;
    }
    if (this.state === 'back') {
      const h = this.returnTo;
      // Near its bay: backed into it, not put there. "When the fire engines and ambulances come back to their base ... they kind of just
      // snap into position. Make it so they actually properly park and just keep trying until they perfectly do it, even if sometimes
      // there's interference." (`window.__oldPark`: put there.)
      if (!window.__oldPark && h.heading !== undefined && dist2(v.position.x, v.position.z, h.x, h.z) < PARK_FROM + v.spec.dims.l) {
        this.state = 'parking';
        this._parking = { phase: 'out', t: 0, still: 0 };
        this.driver.setPath([]);
        return;
      }
      const there = this._drive(h, dt, 3, this.urgent ? PACE : PACE * 0.7);
      const close = dist2(v.position.x, v.position.z, h.x, h.z) < HOME_SNAP + v.spec.dims.l * 0.5;
      if ((there || close) && v.speed < 2) {
        const y = g.groundAt ? g.groundAt(h.x, h.z) : v.position.y;
        v.teleport({ x: h.x, y: y + 1.0, z: h.z }, h.heading);
        v.setVelocity({ x: 0, y: 0, z: 0 });
        this.state = 'home';
        this._park();
      }
    }
  }
}

// ------------------------------------------------------------------ pieces

/**
 * A traffic cone CONE_H tall, centred as its collider is (Rapier's cone: its middle at the body): a square black foot, an orange body,
 * two white reflective bands. One geometry, coloured by vertex, so a cordon's cones are one material.
 */
function coneGeometry() {
  const h = CONE_H, r = CONE_R, y0 = -h / 2;
  const at = (y) => r * (1 - (y / h) * 0.92);
  const parts = [];
  const band = (a, b, colour) => {
    const g = new THREE.CylinderGeometry(at(b), at(a), b - a, 16, 1, true);
    g.translate(0, y0 + (a + b) / 2, 0);
    parts.push([g, colour]);
  };
  const orange = new THREE.Color(0xe8551a), white = new THREE.Color(0xf2f2f2), black = new THREE.Color(0x1d1d1f);
  band(0.05, 0.38, orange);
  band(0.38, 0.5, white);
  band(0.5, 0.62, orange);
  band(0.62, 0.7, white);
  band(0.7, h, orange);
  const foot = new THREE.BoxGeometry(r * 2.3, 0.05, r * 2.3);
  foot.translate(0, y0 + 0.025, 0);
  parts.push([foot, black]);
  let n = 0;
  const flat = parts.map(([g, c]) => { const ng = g.index ? g.toNonIndexed() : g; n += ng.attributes.position.count; return [ng, c]; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const [g, c] of flat) {
    const p = g.attributes.position, q = g.attributes.normal;
    for (let i = 0; i < p.count; i++, o++) {
      pos.set([p.getX(i), p.getY(i), p.getZ(i)], o * 3);
      nor.set([q.getX(i), q.getY(i), q.getZ(i)], o * 3);
      col.set([c.r, c.g, c.b], o * 3);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function points(scene, n, map, colour, size, opacity, blending) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setDrawRange(0, 0);
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({
    color: colour, map, size, sizeAttenuation: true, transparent: true, opacity, depthWrite: false, blending,
  }));
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}

function writePoints(pts, list) {
  const a = pts.geometry.attributes.position;
  let n = 0;
  for (const o of list) if (o.life > 0) a.setXYZ(n++, o.x, o.y, o.z);
  // Nothing to draw (no fire, which is nearly always): nothing sent to the graphics card, and no draw. It was every buffer every frame.
  if (!n && !pts.visible) return;
  pts.geometry.setDrawRange(0, n);
  pts.visible = n > 0;
  a.needsUpdate = true;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A flame: three tongues, white-yellow at the root, orange, a red tip fading out. */
function flameTexture(fadeFoot = false) {
  return canvasTex(128, 256, (g, w, h) => {
    const tongue = (cx, top, half, a) => {
      const grd = g.createLinearGradient(0, h, 0, top);
      grd.addColorStop(0, `rgba(255,245,200,${a})`);
      grd.addColorStop(0.2, `rgba(255,205,80,${a})`);
      grd.addColorStop(0.55, `rgba(255,120,25,${a * 0.85})`);
      grd.addColorStop(0.85, `rgba(200,45,10,${a * 0.35})`);
      grd.addColorStop(1, 'rgba(120,20,0,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(cx, top);
      g.bezierCurveTo(cx + half * 0.3, top + h * 0.25, cx + half * 1.1, h * 0.62, cx + half * 0.75, h * 0.92);
      g.quadraticCurveTo(cx, h * 1.02, cx - half * 0.75, h * 0.92);
      g.bezierCurveTo(cx - half * 1.1, h * 0.62, cx - half * 0.3, top + h * 0.25, cx, top);
      g.fill();
    };
    g.filter = 'blur(3px)';
    tongue(w * 0.32, h * 0.22, w * 0.2, 0.7);
    tongue(w * 0.7, h * 0.3, w * 0.18, 0.7);
    tongue(w * 0.5, h * 0.02, w * 0.3, 0.95);
    g.filter = 'none';
    if (fadeFoot) {
      const fade = g.createLinearGradient(0, h, 0, h * 0.7);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = fade;
      g.fillRect(0, h * 0.7, w, h * 0.3);
    }
  });
}

/** Orange light on the ground, brightest in the middle. */
function glowTexture() {
  return canvasTex(64, 64, (g, w) => {
    const grd = g.createRadialGradient(w / 2, w / 2, 1, w / 2, w / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,140,40,0.55)');
    grd.addColorStop(0.5, 'rgba(255,90,20,0.22)');
    grd.addColorStop(1, 'rgba(255,60,10,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

/** A burnt patch: dark in the middle, ragged and fading at the edge. */
function scorchTexture() {
  return canvasTex(64, 64, (g, w) => {
    for (let k = 0; k < 14; k++) {
      const x = w / 2 + (Math.random() - 0.5) * w * 0.35, y = w / 2 + (Math.random() - 0.5) * w * 0.35, r = w * (0.18 + Math.random() * 0.2);
      const grd = g.createRadialGradient(x, y, 1, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.55)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, w);
    }
  });
}

/** Soot up a wall: black at the foot, where the window is, thinning and ragged going up. */
function sootTexture() {
  return canvasTex(64, 128, (g, w, h) => {
    for (let k = 0; k < 18; k++) {
      const x = w / 2 + (Math.random() - 0.5) * w * 0.5, y = h * (0.55 + Math.random() * 0.45), r = w * (0.2 + Math.random() * 0.25);
      const grd = g.createRadialGradient(x, y, 1, x, y, r * (1 + (h - y) / h));
      grd.addColorStop(0, 'rgba(255,255,255,0.5)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    }
    const fade = g.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.6, 'rgba(0,0,0,0)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
  });
}

/** A window with the fire behind it: orange, brightest low down, a dark frame and glazing bar. */
function windowTexture() {
  return canvasTex(64, 48, (g, w, h) => {
    const grd = g.createLinearGradient(0, h, 0, 0);
    grd.addColorStop(0, 'rgba(255,200,90,1)');
    grd.addColorStop(0.5, 'rgba(255,120,30,0.95)');
    grd.addColorStop(1, 'rgba(160,40,10,0.7)');
    g.fillStyle = grd;
    g.fillRect(4, 4, w - 8, h - 8);
    g.fillStyle = 'rgba(0,0,0,1)';
    g.fillRect(w / 2 - 1.5, 4, 3, h - 8);
    g.fillRect(4, h * 0.45, w - 8, 2.5);
  });
}

let figureParts = null;
/** Somebody at a window: legs, a coat, a head, one arm down and one waving (userData.arm, turned about z). About 1.75 m. */
function trappedFigure() {
  if (!figureParts) {
    figureParts = {
      skin: new THREE.MeshStandardMaterial({ color: 0xd9a77f, roughness: 0.8 }),
      coat: new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: 0.75 }),
      legs: new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.85 }),
    };
  }
  const P = figureParts, root = new THREE.Group();
  const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; return m; };
  root.add(box(0.36, 0.85, 0.22, P.legs, 0, 0.43, 0));
  root.add(box(0.46, 0.62, 0.26, P.coat, 0, 1.16, 0));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), P.skin);
  head.position.set(0, 1.62, 0.02);
  root.add(head);
  root.add(box(0.1, 0.58, 0.12, P.coat, -0.29, 1.15, 0));
  const arm = new THREE.Group();
  arm.position.set(0.28, 1.42, 0);
  const a = box(0.1, 0.6, 0.12, P.coat, 0, -0.3, 0);
  arm.add(a);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), P.skin);
  hand.position.set(0, -0.63, 0);
  arm.add(hand);
  root.add(arm);
  root.userData.arm = arm;
  return root;
}

function smokeTexture() {
  return canvasTex(64, 64, (g, w) => {
    const grd = g.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

function dotTexture() {
  return canvasTex(32, 32, (g, w) => {
    const grd = g.createRadialGradient(w / 2, w / 2, 1, w / 2, w / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}
