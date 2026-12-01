// The getaway driver: a car that is being chased and would rather not be.
//
// Everything else in src/ai drives *toward* something. The dispatcher sends
// units at a target, the officer closes on it, and the whole pursuit is built
// on knowing where the quarry is and going there. This is the other side of
// that, and it exists because of a request to be able to play the police on
// your own: "where you can be the police, but not chasing [a person], but
// chasing a computer that's driving a getaway vehicle... so I can easily test
// out and, you know, it's just a cool feature without having to play in
// multiplayer."
//
// The approach is deliberately the mirror of the intercept solver rather than
// anything new. RoadGraph.predict already expands the road network forward
// from a car -- every junction it could reach inside a horizon, when it would
// get there, and how likely that way is for a driver who mostly goes straight
// on. The dispatcher uses that to work out where to cut somebody off. Run the
// same expansion from the runner and score each junction by how far it is
// from the nearest police car instead, and "where do I go" answers itself:
// the best reachable corner of the map, re-asked every second or so.
//
// That one reused primitive is what keeps this file small. It also means the
// getaway car plans with exactly the same model of the road the force uses
// against it, which is the right kind of fair.

import { Driver, SKILL } from './driver.js';
import { planFast } from './fastplan.js';
import { requestPlan } from './localplan.js';
import { clamp, dist2 } from '../util/math.js';

/**
 * How far ahead to plan, in seconds of driving.
 *
 * Long enough to commit to a direction and short enough to still be about
 * this chase. At 40 s the expansion reaches most of the map, every junction
 * scores about the same, and the car picks a corner and drives at it through
 * everything in between; at 8 s it never sees past the next pursuer and
 * dithers at junctions. Twenty-two is roughly a quarter of the way across
 * either map at the speed one of these actually travels.
 */
/** Seconds of going backwards before a getaway driver gives up on whatever it was doing (Runner.update). */
const BACK_MAX = 5;
const HORIZON = 22;

/**
 * Seconds between plans. Quick enough to react to a car appearing ahead,
 * slow enough that it is not changing its mind at every junction -- the same
 * problem Officer._goTo documents, and the same answer.
 */
const REPATH = 1.2;

/**
 * How much a junction's distance from the police is worth against the time it
 * takes to get there, in metres per second of travel.
 *
 * This is the whole personality of the driver. At 0 it is pure greed for
 * distance and it will happily spend fifteen seconds driving to somewhere
 * fractionally safer; high, and it never commits to anything more than the
 * next corner. 6 m/s says "a second of driving is worth about six metres of
 * daylight", which is near enough the speed of the car itself -- so it will
 * take a longer road only when that road genuinely ends up further away.
 */
const TIME_COST = 6;

/**
 * How much better a new junction has to score before the car abandons the one
 * it is already driving to, as a fraction.
 *
 * Without this it re-chose from scratch every REPATH and the two best options
 * are usually within a few points of each other, so it swapped between them
 * -- turning into a junction, changing its mind halfway, and scrubbing across
 * the road to pick up the other line. Reported as "they turn sort of weird",
 * and it is the same failure Officer._goTo documents on the police side:
 * "a unit that re-plans on every one of those changes is a unit that keeps
 * changing its mind". A fifth better, or it keeps the road it is on.
 */
const SWITCH_MARGIN = 0.2;

/**
 * The tightest corner it plans for, in metres of radius.
 *
 * Has to match the route it is actually given. The path is built with the
 * 16 m cut-corner fillet a car in a hurry gets, but the Driver's default floor
 * is 6 -- the lane-discipline figure -- so the speed planner was braking for a
 * turn far tighter than the one coming, then arriving with the wrong line and
 * the wrong speed for the one that was. The police use 13 for exactly the same
 * routes (Officer.CUT_ARC); so does this.
 */
const CUT_ARC = 13;

/**
 * Distance at which a police car ahead stops being a reason to turn, in
 * metres. Inside this a candidate junction is scored as if the pursuer were
 * sitting on it, which is what makes the car refuse to drive into a roadblock
 * it can see.
 */
const THREAT_NEAR = 60;

/**
 * Nothing has been seen for this long and the driver stops running flat out.
 *
 * A getaway car that keeps doing 200 km/h round an empty town twenty minutes
 * after it lost everybody is not evading, it is just a fast car. Once it has
 * been clear for a while it settles down -- which is also what lets the heat
 * decay and the chase actually end.
 */
const CALM_AFTER = 12;

/**
 * Being held against something by a police car, rather than merely stopped.
 *
 * Measured from a chase that would not end: the car was PITed onto a
 * pavement, a unit stopped a few metres off it, and then nothing happened for
 * the rest of the run. The Driver was doing its job -- a car asking to move
 * and not moving is stuck, so it reversed, which moved it a few centimetres,
 * which reset the arrest clock in heat.js, which wants the suspect under
 * 3 km/h. The two fought and the chase just stopped being one.
 *
 * So a pinned car gives up. The police side already does exactly this when it
 * is the one making the arrest (Officer._holdingArrest) and for the same
 * reason: the manoeuvre that opens the gap cancels the arrest it just earned.
 */
/** _planners: slower than this for this long it asks for a plan out, m/s, s; how fast and how long it drives one, m/s, s; a line off the road, from what speed and how often. */
const STUCK_SPEED = 2;
const STUCK_FOR = 0.8;
const PLAN_SPEED = 10;
const PLAN_MAX = 6;
const LINE_FROM = 8;
const LINE_EVERY = 0.8;
/** Leaving the road for a line: the junction at least this far off, m, and the road this many times as long; back on the road this near the end of it, m. */
const CROSS_FROM = 60;
const CROSS_SAVING = 1.25;
const LINE_END = 20;
const PIN_GAP = 7;
const PIN_SPEED = 2.5;
const PIN_SECONDS = 1.2;

/**
 * How long it drives like anybody else before it makes a break for it.
 *
 * It used to start running the instant the game did, which meant the pursuit
 * existed before the player had done anything: "it shouldn't instantly start
 * running. They should drive normally for a bit and then within a random time
 * between ten seconds and one minute they should suddenly start speeding off."
 *
 * So there are two drivers in this file now. Before the break it is an
 * ordinary car -- lane discipline, the posted limit, no corner cutting, no
 * alleys, and a route picked for somewhere to be rather than away from
 * anybody. It is not wanted and the force has no reason to look at it. After
 * the break it is the getaway driver, and everything below about clearance
 * and horizons applies.
 *
 * Nothing announces the break. The heat system notices a car doing eighty
 * past a patrol exactly as it notices the player doing it, which is the
 * answer to "if a police car sees them like normal, then it will start
 * pursuit" -- that path already existed and this just stops short-circuiting
 * it.
 */
const BREAK_MIN = 10;
const BREAK_MAX = 60;

/**
 * Route geometry, which is not the same job before and after the break.
 *
 * The fillet is how far back a turn starts and the lane offset is how far
 * from the centreline it drives -- the same two numbers Officer._routeTo
 * passes, and for the same reasons. Cruising it keeps a lane and takes
 * junctions properly; running it uses the width of the road.
 *
 * `cuts` is the one that was doing visible damage. It was on always and with
 * only 0.6 m of clearance, so the getaway car spent the chase threading gaps
 * between buildings barely wider than itself -- which is most of what "they
 * turn quite weird" was. The police only cut when they are a long way off the
 * target (Officer.CUT_FROM) and allow 1.2 m; this now does both, and never
 * cuts while it is being driven normally.
 */
const LANE_CORNER = 9;
const CUT_CORNER = 16;
const CRUISE_LANE = 3.0;
const RUN_LANE = 2.4;
const CUT_CLEARANCE = 1.2;
const CUT_FROM = 140;

/** The posted limit is what an ordinary car does, in m/s. */
const CRUISE_CAP = 22;
/** _planScript: on a road of the route within this, m; looking this many roads past where it was; a node reached this near, m; and this many nodes of route driven to at once. */
const SCRIPT_SNAP = 14;
const SCRIPT_LOOK = 4;
const SCRIPT_REACH = 12;
const SCRIPT_AHEAD = 6;
/**
 * Its corners as the road has them, not cut: the day's route goes down lanes, and cut at 16 m on an 8 m lane's bend it
 * went through the inside of it and into a wall for ten seconds (tests/runscript.js, Haldon, 1 December).
 */
const SCRIPT_CORNER = LANE_CORNER;
/** Nearer the middle than RUN_LANE: on an 8 m lane its side of the road had a building at the edge of it. */
const SCRIPT_LANE = 1.0;
/** And steering harder than this, at most this much throttle. */
const SCRIPT_LOCK = 0.6;
const SCRIPT_LOCK_POWER = 0.45;
/** Only moving faster than this, m/s: pulling away from a standstill (or off a wall) needs the power. */
const SCRIPT_LOCK_FROM = 3;

const _dir = { x: 0, z: 0 };

export class Runner {
  constructor(game, vehicle, opts = {}) {
    this.game = game;
    this.vehicle = vehicle;
    // Pursuit skill, because this is the one car in the world whose whole job
    // is to out-drive the pursuit. A rookie getaway driver is a short chase.
    this.driver = new Driver(vehicle, opts.skill || SKILL.pursuit);
    this.repathTimer = 0;
    this.goalNode = null;
    this.clearFor = 0;
    this.recoverTimer = 0;
    this.pinnedFor = 0;
    /**
     * Seconds until it stops behaving. Counted down in update; once it hits
     * zero `running` is true for the rest of the session -- a car that has
     * shown its hand does not get to be innocent again.
     */
    const rng = game.rng || Math.random;
    this.breakIn = BREAK_MIN + rng() * (BREAK_MAX - BREAK_MIN);
    this.running = false;
    /** Set from outside: how hard it is being looked for. See Game._runnerSight. */
    this.hunted = true;
  }

  get position() { return this.vehicle.position; }

  /**
   * The cars worth running away from.
   *
   * Every police unit on the board, plus the player when the player is the
   * one doing the chasing -- which in this mode they are, and they are not in
   * the dispatcher's roster, so asking the dispatcher alone would leave the
   * runner ignoring the only car being driven by a person.
   */
  _threats() {
    // A suspect's own pursuers are not on the dispatcher's board: whoever
    // owns it says (game/suspects.js).
    if (this.threats) return this.threats();
    const out = [];
    const player = this.game.player;
    if (player && player !== this.vehicle && !player.isAircraft) out.push(player);
    for (const u of this.game.dispatcher.units) {
      if (u.vehicle && !u.vehicle.disabled && u.vehicle !== this.vehicle) out.push(u.vehicle);
    }
    return out;
  }

  /** How far the nearest threat is from a point, in metres. */
  _clearanceAt(x, z, threats) {
    let worst = Infinity;
    for (const t of threats) {
      const d = dist2(x, z, t.position.x, t.position.z);
      if (d < worst) worst = d;
    }
    return worst;
  }

  /**
   * Choose somewhere to be, and route there.
   *
   * Scored over everything RoadGraph.predict says is reachable: clearance from
   * the nearest pursuer at that junction, less the time it takes to arrive,
   * nudged by how likely the way there is for a car that mostly goes straight
   * on. The probability term is not about realism here -- it is what stops the
   * planner picking a junction that is only reachable by a sequence of four
   * hard turns it will make a mess of.
   *
   * Before the break none of that applies: it is not running from anybody, so
   * it just wants somewhere to be. It takes the furthest thing it can reach
   * that it is most likely to drive to anyway, which comes out as "carry on
   * down this road and turn when the road turns".
   */
  _plan() {
    const g = this.game.graph;
    const v = this.vehicle;
    const threats = this.running ? this._threats() : null;
    const reach = g.predict(v.position.x, v.position.z, v.forward.x, v.forward.z,
      Math.max(v.speed, 10), 0.6, HORIZON);
    if (!reach.size) return false;

    const score = (id, rec) => {
      const n = g.nodes[id];
      if (!n) return null;
      if (!this.running) return rec.eta + rec.prob * 12;
      let clearance = this._clearanceAt(n.x, n.z, threats);
      // A junction with a police car sitting near it is not an escape, however
      // far away it looks on the clock. Collapsing everything inside THREAT_NEAR
      // to the same bad score means the planner treats "they are there" as a
      // wall rather than as a gradient it can shave.
      if (clearance < THREAT_NEAR) clearance = clearance * 0.25;
      return clearance - rec.eta * TIME_COST + rec.prob * 25;
    };

    let best = null, bestScore = -Infinity;
    for (const [id, rec] of reach) {
      const v2 = score(id, rec);
      if (v2 === null) continue;
      if (v2 > bestScore) { bestScore = v2; best = { id, node: g.nodes[id] }; }
    }
    if (!best) return false;

    // Stay on the road already chosen unless the alternative is clearly
    // better. See SWITCH_MARGIN.
    if (this.goalNode !== null && this.goalNode !== best.id && this.driver.hasPath) {
      const hold = reach.get(this.goalNode);
      if (hold) {
        const holdScore = score(this.goalNode, hold);
        if (holdScore !== null && bestScore < holdScore + Math.abs(holdScore) * SWITCH_MARGIN) {
          return true;             // keep the current path, and the current line
        }
      }
    }

    // Geometry to match what it is doing: lane discipline and proper junctions
    // while it is behaving, the width of the road once it is not. Alleys only
    // when it is running AND well clear of everybody, which is the rule the
    // police use on the same road network. See the route constants above.
    const far = !threats || !threats.length
      || this._clearanceAt(v.position.x, v.position.z, threats) > CUT_FROM;
    const pts = g.pathFromPosition(
      v.position.x, v.position.z, v.forward.x, v.forward.z, best.id,
      this.running ? RUN_LANE : CRUISE_LANE,
      Infinity, v.speed, this.running ? CUT_CORNER : LANE_CORNER,
      {
        cuts: this.running && far,
        minWidth: v.spec.dims.w
          + (g.cutRoom === undefined ? CUT_CLEARANCE : g.cutRoom),
      },
    );
    if (pts.length < 2) return false;
    this.driver.setPath(pts);
    this.goalNode = best.id;
    return true;
  }

  /**
   * The daily challenge's getaway: one road route, the same for everybody (`script`, graph node ids, from
   * DailyChallenge._runScript), rather than wherever is furthest from the police this second. "The getaway car on
   * today's daily challenge doesn't always do the same route ... If it gets pushed off, it tries to go back to the road
   * and go on the same route." `scriptI` is the node it is making for; when it is on a road of the route it takes it
   * from there, and off it, it finds its way back to that node by road and carries on.
   */
  _planScript() {
    const g = this.game.graph, v = this.vehicle, sc = this.script, P = v.position;
    if (this.scriptI === undefined) this.scriptI = 1;
    // On one of the route's roads (a little behind or ahead of where it was), it is making for that road's far end.
    const snap = g.nearestEdge(P.x, P.z, SCRIPT_SNAP);
    let onEdge = false;
    if (snap) {
      for (let j = Math.max(0, this.scriptI - 1); j < Math.min(sc.length - 1, this.scriptI + SCRIPT_LOOK); j++) {
        if (g.edgeBetween(sc[j], sc[j + 1]) === snap.edge) { this.scriptI = j + 1; onEdge = true; break; }
      }
    }
    // Reached the node: on to the next.
    while (this.scriptI < sc.length - 1) {
      const n = g.nodes[sc[this.scriptI]];
      if (!n || dist2(P.x, P.z, n.x, n.z) > SCRIPT_REACH) break;
      this.scriptI++;
      onEdge = true;
    }
    if (this.scriptI >= sc.length - 1) return this._plan();   // the end of it: as it would anyway
    const i = this.scriptI, ahead = sc.slice(i - 1, i + SCRIPT_AHEAD);
    let pts;
    if (onEdge) {
      // Down the route from the road it is on, with the junctions rounded, from the point nearest it on.
      pts = g.pathToPoints(ahead, SCRIPT_LANE, true, SCRIPT_CORNER);
      let k = 0, best = Infinity;
      for (let j = 0; j < Math.min(pts.length, 40); j++) {
        const d = dist2(P.x, P.z, pts[j].x, pts[j].z);
        if (d < best) { best = d; k = j; }
      }
      pts = pts.slice(k);
    } else {
      // Pushed off: back by road to the node it was making for, then on as before.
      pts = g.pathFromPosition(P.x, P.z, v.forward.x, v.forward.z, sc[i], SCRIPT_LANE, Infinity, v.speed, SCRIPT_CORNER,
        { cuts: false, minWidth: v.spec.dims.w + CUT_CLEARANCE });
      const more = g.pathToPoints(sc.slice(i, i + SCRIPT_AHEAD), SCRIPT_LANE, true, SCRIPT_CORNER);
      pts = pts.concat(more.slice(1));
    }
    if (pts.length < 2) return false;
    this.driver.setPath(pts);
    this.goalNode = sc[Math.min(sc.length - 1, i + SCRIPT_AHEAD - 1)];
    return true;
  }

  /**
   * Stopped, with a police car on top of it. See PIN_GAP.
   *
   * Deliberately a shade more generous than the arrest test in heat.js -- it
   * has to be, or the car starts struggling again in exactly the window the
   * arrest needs it still.
   */
  _pinned(dt) {
    const v = this.vehicle;
    if (this.neverPinned) return false;
    if (Math.abs(v.forwardSpeed) * 3.6 > PIN_SPEED) { this.pinnedFor = 0; return false; }
    let near = Infinity;
    for (const t of this._threats()) {
      near = Math.min(near, dist2(v.position.x, v.position.z, t.position.x, t.position.z));
    }
    if (near > PIN_GAP) { this.pinnedFor = 0; return false; }
    this.pinnedFor = (this.pinnedFor || 0) + dt;
    return this.pinnedFor > PIN_SECONDS;
  }

  update(dt) {
    const v = this.vehicle;
    if (!v || !this.game.graph) return;
    this.game.graph.queryY = v.position.y - 0.9;

    // On its roof or wrecked: the same deal the police get. Righted where it
    // lies after a few seconds, because a getaway car that is permanently out
    // of action leaves the player driving around an empty town with no way to
    // finish the chase.
    if (v.disabled || v.flippedFor > 2.2) {
      this.recoverTimer += dt;
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      if (v.flippedFor > 2.2 && this.recoverTimer > 3.0) {
        const at = { x: v.position.x, y: v.position.y + 1.2, z: v.position.z };
        v.teleport(at, Math.atan2(v.forward.x, v.forward.z));
        v.damage = Math.min(v.damage, 0.55);
        v.disabled = false;
        this.recoverTimer = 0;
      }
      return;
    }
    this.recoverTimer = 0;

    // Going backwards for longer than any way out of a corner takes: "sometimes when we're in pursuit of
    // a civilian car, they just start going backwards, and they just stay going backwards." Not caught
    // in a rig (tests/backwards.js: 6 chases, one 4.5 s reverse out of a tight spot), so a guard rather
    // than a fix: whatever it was doing is dropped and it is routed again, forwards.
    this._backFor = v.forwardSpeed < -1.5 ? (this._backFor || 0) + dt : 0;
    if (this._backFor > BACK_MAX) {
      this._backFor = 0;
      const d = this.driver;
      d.reverseTimer = 0;
      d.turnRoundState = null;
      d.stuckTimer = 0;
      this._lp = null;
      this._lpTicket = null;
      this._line = null;
      d.planned = false; d.trustRoute = false; d.freeLined = false;
      d.setPath([]);
      this.repathTimer = 0;
    }

    // The break. Counted while it is still behaving; once it goes it stays
    // gone. See BREAK_MIN.
    if (!this.running) {
      this.breakIn -= dt;
      if (this.breakIn <= 0) {
        this.running = true;
        // A new line as well as a new attitude: the route it was cruising was
        // chosen to be somewhere to go, and it is now the wrong shape -- the
        // wrong lane, and junctions taken as a law-abiding car takes them.
        this.driver.setPath([]);
        this.repathTimer = 0;
        this.goalNode = null;
      }
    }

    // Caught. Everything stops, including this.
    if (this.game.outcome) {
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      return;
    }

    // How long since anyone was looking. Set from Game._runnerSight.
    this.clearFor = this.hunted ? 0 : this.clearFor + dt;

    // Caught and held: stop fighting it, so the arrest can actually complete.
    // See PIN_SECONDS.
    if (this._pinned(dt)) {
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 0 });
      return;
    }

    // Getting wedged is the Driver's own problem and it already solves it:
    // Driver.planSpeed notices a car that is asking to move and not moving,
    // reverses out, and raises `needsRepath` when it has made room. All this
    // has to do is honour that flag, below -- a second recovery on top fought
    // the first one and left the car rocking against the wall it hit.
    this.driver.avoid(this.game.vehicles, dt, null);
    // Running, it is allowed everything a pursuing unit is allowed -- the
    // width of the road, the verge, the gaps between buildings. Cruising, it
    // keeps to the carriageway like anything else on it, which is most of
    // what makes the two read as different cars from a distance.
    this.driver.allowOffRoad = this.running;
    // Plan for the corner it is actually being given, which is not the same
    // corner in the two modes. See CUT_ARC.
    this.driver.arcFloor = this.running && !this.script ? CUT_ARC : 6;
    this.driver.limitScale = !this.running ? 1.0
      : (this.clearFor > CALM_AFTER ? 1.2 : 3.0);

    if (this.driver.needsRepath) {
      this.driver.needsRepath = false;
      this.driver.setPath([]);
      this.repathTimer = 0;
      this.goalNode = null;
    }

    // The police's planners, for a civilian on the run: "can you also give them the
    // same routing system as the police?"
    if (this.usePlanners && !window.__noRunnerPlan) {
      const c = this._planners(dt);
      if (c) { v.setControls(c); return; }
    }

    this.repathTimer -= dt;
    // Re-plan on the clock, when the path has run out, or when the junction it
    // was heading for has stopped being the safe one -- which is what happens
    // the moment a unit gets in front of it.
    if (this.repathTimer <= 0 || !this.driver.hasPath || this.driver.remaining(30) < 30) {
      if (this.script && this.running ? this._planScript() : this._plan()) this.repathTimer = REPATH;
      else this.repathTimer = 0.4;
    }

    if (!this.driver.hasPath) {
      // Nowhere to go by road -- off the network, usually. Drive at the
      // nearest piece of it and try again next tick.
      const snap = this.game.graph.nearestEdge(v.position.x, v.position.z, 220);
      if (snap) {
        const n = this.game.graph.nodes[snap.edge.b] || this.game.graph.nodes[snap.edge.a];
        if (n) { v.setControls(this.driver.driveTo(n, 22, dt)); return; }
      }
      v.setControls({ throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
      return;
    }

    // The posted limit before the break; flat out while it is being chased;
    // brisk once it has been clear a while. `speedCap` is the driver's own
    // planner from there -- corners, grip and the road still apply, so "flat
    // out" means as fast as the car can actually go, not a number that drives
    // it into a wall.
    const cap = !this.running ? CRUISE_CAP
      : (this.clearFor > CALM_AFTER ? 26 : Infinity);
    const c = this.driver.followPath(dt, cap);
    // On the daily's route, off the power with the wheel hard over: full throttle at full lock spun it on Haldon's
    // hairpin, round past the road and into a building, ten seconds stuck there (tests/runscript.js).
    if (this.script && this.running && v.forwardSpeed > SCRIPT_LOCK_FROM && Math.abs(c.steer) > SCRIPT_LOCK) c.throttle = Math.min(c.throttle, SCRIPT_LOCK_POWER);
    v.setControls(c);
  }

  /**
   * Stopped against something, a plan out of it (ai/localplan.js); off the road at
   * speed, a line to the junction it is making for (ai/fastplan.js). Null on the road
   * and moving, which is the route's. The same as Officer._localDrive and _fastLine,
   * with the road route as what it goes back to.
   */
  _planners(dt) {
    const v = this.vehicle, d = this.driver, g = this.game;
    const goal = g.graph.nodes[this.goalNode];
    if (!goal) return null;
    this._slowFor = v.speed < STUCK_SPEED && !(d.reverseTimer > 0) ? (this._slowFor || 0) + dt : 0;
    const t = this._lpTicket;
    if (t && t.done) {
      this._lpTicket = null;
      if (t.result) { this._lp = t.result; this._lp.age = 0; }
    }
    if (this._lp) {
      const lp = this._lp;
      lp.age += dt;
      const c = lp.done || lp.lost || lp.blocked || lp.age > PLAN_MAX ? null : d.followLocal(lp, PLAN_SPEED, dt);
      if (c) return c;
      this._lp = null;
      this._slowFor = 0;
      this.repathTimer = 0;
    } else if (!this._lpTicket && this._slowFor > STUCK_FOR) {
      this._lpTicket = requestPlan(g, v, goal, { cuts: true });
    }

    const dropLine = () => {
      if (this._line) {
        d.planned = false; d.trustRoute = false; d.freeLined = false;
        d.setPath([]);
        this.repathTimer = 0;
      }
      this._line = null;
      return null;
    };
    if (v.speed < LINE_FROM) return dropLine();
    // On the road it stays on it, unless the way to where it is going across the fields is a
    // good deal shorter: "put a full police routing system, so they don't follow the road."
    // Off it, or on a line already, it goes on planning.
    const onRoad = d._onCarriageway();
    if (onRoad && (this._line ? d.remaining(LINE_END) < LINE_END : g.mapDef && g.mapDef.id === 'city')) return dropLine();
    this._lineFor = (this._lineFor || 0) - dt;
    if (onRoad && !this._line) {
      if (this._lineFor > 0) return null;
      const straight = Math.hypot(goal.x - v.position.x, goal.z - v.position.z);
      if (straight < CROSS_FROM || d.remaining() < straight * CROSS_SAVING) { this._lineFor = LINE_EVERY; return null; }
    }
    if (this._lineFor <= 0 && !(g.clock - (g._fastAt ?? -1) < 1 / 30)) {
      g._fastAt = g.clock;
      this._lineFor = LINE_EVERY;
      const res = planFast(g, v, goal);
      if (!res || !res.line) return dropLine();
      this._line = res;
      d.planned = true; d.trustRoute = true; d.freeLined = true;
      d.setPath(res.line);
    }
    if (!this._line || !d.hasPath) return null;
    return d.followPath(dt, Infinity, { lane: false });
  }

  /** Scrub the roster entry, so nothing holds a reference to a dead car. */
  dispose() {
    this.driver.setPath([]);
    this.goalNode = null;
  }
}

/** The cars a getaway driver turns up in, and how good the driver is. */
export const RUNNER_CARS = ['runner', 'supercar', 'offroad'];

/** Pick one, so two sessions in a row are not the same chase. */
export function pickRunnerCar(rng) {
  const r = typeof rng === 'function' ? rng() : Math.random();
  return RUNNER_CARS[Math.floor(r * RUNNER_CARS.length) % RUNNER_CARS.length];
}

export { HORIZON as RUNNER_HORIZON };
