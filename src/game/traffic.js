// Traffic: ordinary cars going about their business.
//
// "I'm thinking of adding traffic ... my ideal thing would be add traffic on
// every single map." Started on Haldon Vale (TRAFFIC_MAPS), where the police
// have the room to go round it, and written so that turning it on for another
// map is adding its id to the list.
//
// A traffic car is a patrol car without the light bar: the same Driver, the
// same road graph, its own lane, the road's speed (a little under), red
// lights, and a queue behind whatever is in front of it. What it adds:
//
//   * it only ever appears and disappears out of everyone's sight
//     (Game.seenByAnyone), TRAFFIC_NEAR to TRAFFIC_FAR from a player, and goes
//     again past TRAFFIC_GONE -- a dozen cars round the people playing, not a
//     map full of them;
//   * it pulls over for a car running with blue lights, slowing to a stop in
//     its lane -- the near side of the road -- until the police are past -- which is what keeps
//     the chase moving: traffic is in the escapee's way, and gets out of the
//     police's;
//   * each car is one of three models in its own colour (opts.paint).
//
// Only the machine that runs the AI runs this; in a multiplayer game the other
// players are sent the cars like the AI police (Game._netSend), and each car's
// colour follows from its id, so it is the same colour on every screen.

import * as THREE from 'three';
import { Driver, SKILL } from '../ai/driver.js';
import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';
import { DRIVE_SIDE, LANES } from '../world/roadgraph.js';
import { groups, GROUP } from '../physics/world.js';

/** Which maps have traffic. */
export const TRAFFIC_MAPS = ['haldon', 'wexbury', 'city', 'seaside'];
/** How many cars, and the ring round the players they live in, m. */
// Five more than the first trial's twelve, paid for by five fewer police
// cars at five stars (Dispatcher.PACK_CAP 30 -> 25).
// The ring was 160-460 m (gone at 640): "I saw hardly any traffic" -- in
// Wexbury's streets nobody sees 160 m, and seventeen cars spread to 640 m left
// under two within 150 m of a driving player. Still only ever out of sight.
const TRAFFIC_COUNT = 17;
/**
 * No new car where CROWD_MAX are already within CROWD_R m: "you need to like limit the amount of traffic in one place.
 * Sometimes there's just so much traffic that spawns." And in a game with more than one person a share of the map's
 * count (MP_SHARE): the host drives every car and sends them all thirty times a second -- "constant lag ... with the
 * traffic", "maybe just have quite a lot less traffic on multiplayer".
 */
const CROWD_R = 70, CROWD_MAX = 5, MP_SHARE = 0.5;
/** A traffic car waits this long, s, behind a car stopped against its nose before trying its own way round (Traffic._drive). */
const WAIT_BLOCKED = 8;
const TRAFFIC_NEAR = 70;
/** As near on a map with traffic out to the fog (Ashfield City), m. */
const CITY_NEAR = 130;
const TRAFFIC_FAR = 260;
const TRAFFIC_GONE = 360;
/** On a raised road (Ashfield's motorway): spawned as far out as this, and past DECK_HAZE even in view, m. */
const DECK_FAR = 460;
const DECK_HAZE = 300;
/**
 * On a map with fog, up on a raised road, further: out past where the fog has all but hidden it, a share of its end. Made at
 * 300 m in plain view they "fade into existence too close to the player": 29 in a minute at 240 km/h, as near as 276 m
 * (tests/seenahead.js). Those behind go sooner, for more ahead.
 */
const FOG_HID = 0.9;
const BEHIND_GONE = 340;
/** On the motorway and expressway, m/s: by the lane, inside first. */
const LANE_PACE = { motorway: [30, 27, 23], dual: [25, 21] };
/** Which side of the road, m off the middle (clamped to the road's width). */
const LANE = 2.4;
/** Within this of a player, m, a traffic car is simulated; beyond it, moved along its route. */
const SIM_RANGE = 150;
/** Nearer anybody than this, m, a car's driver thinks every frame. */
const DRIVE_NEAR = 90;
/** How far from a player in the air a car may come on to the road, m. */
const SKY_CLEAR = 160;
const SIM_SLACK = 40;
/**
 * How far past the edge of the road a car pulls over onto the verge, m: short
 * of Haldon Vale's hedges, which stand 1.8 m off the tarmac.
 */
const VERGE = 0.9;
/** And how fast it goes on getting there, m/s. */
const CRAWL = 3;
/** How long a car stays pulled over once it has started, s. */
const PULL_HOLD = 4;
/** The chance a car runs a red light it comes to, when a patrol car is close enough to see. */
const RED_RUN = 0.1;
/** Pull over for blue lights within this, m. */
const PULL_RANGE = 70;
/** Traffic stops this far out from a fire cordon's police car, m: past the end of its cones (Emergency._buildCordon, 21 m). */
const CORDON_STOP = 25;
/**
 * Of the road's speed limit, how much a traffic car drives at, and never more
 * than TOP_SPEED, m/s. "Sometimes the cars seem to go way too fast": at 85%
 * of Haldon's country roads they were doing 80-86 km/h between the hedges.
 */
const PACE = 0.75;
const TOP_SPEED = 20;

/** A gliding car re-routes rather than heading for a route point further off than this, m. */
const GLIDE_GAP = 30;
/** A gliding car faces where it will be this far on, m; turning no quicker than round this radius, m, or this, rad/s, if that is more. */
const GLIDE_AHEAD = 5, GLIDE_RADIUS = 7, GLIDE_TURN = 0.9;
/** How high a settled hatchback rides, m, body origin above the ground. */
const RIDE = 0.46;
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();

const KINDS = ['hatchback', 'hatchback', 'estate', 'estate', 'civsuv'];
/**
 * The road graph's spurs: road that leads only to dead ends -- a lane up to a
 * farm, a drive, a close. The leaves pruned off over and over until there are
 * none; whatever went is spur, whatever is left is through road. Traffic is
 * made only on through road and only sent to it. "Suddenly there were like a
 * line of cars, civilian cars, seemingly all come from this farm building
 * ... if it's a tiny road, and the only place that road leads it to was a
 * farm building, like, that's not very realistic." A car was made at any node
 * out of sight, a farm lane's end as soon as any; and while the farm stayed
 * out of sight, the next one too. Once per graph.
 */
const _spurs = new WeakMap();
export function spurNodes(gr) {
  let out = _spurs.get(gr);
  if (out && out.edges === gr.edges.length && out.old === !!window.__oldSpur) return out.nodes;
  const live = (e) => !e.cut && !e.quarry && !e.noTraffic;
  const deg = new Map();
  for (const n of gr.nodes) {
    let k = 0;
    for (const id of n.edges) if (live(gr.edges[id])) k++;
    deg.set(n.id, k);
  }
  const spur = new Set();
  // And a junction of nothing but roads traffic is kept off (Saltmouth's shelf, the tunnel's mouths, the Gap): with no road of its
  // own to prune it by, it stood as through road, and cars were made there whenever the player was up the mountain and sent there
  // from town -- 24 of 30 cars on the Carn Road, the tunnel and the Gap Road after five minutes parked on the shelf, queued down the
  // hairpins. (`window.__oldSpur` for the old.)
  if (!window.__oldSpur) for (const n of gr.nodes) if (n.edges.length && n.edges.every((id) => gr.edges[id].noTraffic)) spur.add(n.id);
  let leaves = gr.nodes.filter((n) => deg.get(n.id) === 1);
  while (leaves.length) {
    const next = [];
    for (const n of leaves) {
      if (spur.has(n.id)) continue;
      spur.add(n.id);
      for (const id of n.edges) {
        const e = gr.edges[id];
        if (!live(e)) continue;
        const o = e.a === n.id ? e.b : e.a;
        if (spur.has(o)) continue;
        deg.set(o, deg.get(o) - 1);
        if (deg.get(o) === 1) next.push(gr.nodes[o]);
      }
    }
    leaves = next;
  }
  _spurs.set(gr, { edges: gr.edges.length, nodes: spur, old: !!window.__oldSpur });
  return spur;
}

/** Ordinary car colours: greys and silvers mostly, a few that are not. */
const PAINTS = [
  0xc9ccce, 0x8d9094, 0x4a4d52, 0x1d1f22, 0xf2f2ef, 0xe8e6e0,
  0x7d1d1f, 0x1f3550, 0x2e4a33, 0x9a8a6c, 0x5b6f86, 0xb0461f,
];

/** A car's colour from its id, so it is the same on every screen. */
export function trafficPaint(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return PAINTS[(h >>> 0) % PAINTS.length];
}

/**
 * What a ramp costs a civilian's route, as a share more than its length. "The civilian cars seem to spawn a lot on the on ramps, and
 * there's so many that they were almost on top. Some of them were on top of each other." Ramps were 4% of Ashfield's road and had 21%
 * of its traffic, ten times as thick as the streets: every route across town went up on to the motorway and down again, and cars were
 * made on them too. Now they are only taken where the motorway saves a good deal, and no car is made on one (tests/crowds.js).
 */
const RAMP_COST = 2.5;
// And kept off a road a map says is not for them (Saltmouth's Carn Road: "ideally there wouldn't be really any civilian cars going up
// there"), unless there is no other way at all.
const rampDear = (e, from) => (e.kind === 'ramp' ? RAMP_COST : e.noTraffic ? 40 : narrow(e) ? (from === (e.oneWay < 0 ? e.b : e.a) ? LANE_COST : WRONG_WAY) : 1);
/**
 * Saltmouth's old town: a lane of 5.6 m. Two cars that met in one stood there, and the next ones behind them: the traffic at the bottom
 * of Fore Street was at a standstill 23% of the time with no police anywhere near (tests/jam.js). Kept out of them altogether, there was
 * none at all in the west of the town, its streets joined up by nothing else. So: no car made in one, through one only to get somewhere
 * the streets do not, and one way (`edge.oneWay`, seasideplan.js), the next lane along going the other. `window.__oldLaneTraffic`.
 */
const LANE_COST = 2, WRONG_WAY = 30;
/** Standing this long, s, on Saltmouth, whatever it is behind, and out of sight: gone. */
const HELD_GONE = 40;
const narrow = (e) => !!e.inTown && e.width < 6 && !window.__oldLaneTraffic;
/** A car up on the motorway goes somewhere else up there this often (Traffic._route). */
const STAY_UP = 0.8;
/** A gliding car this near another going its way, m, takes that one's pace; this near, stops (Traffic._queue). */
const QUEUE_GAP = 14, QUEUE_STOP = 7;

/**
 * Giving way at a junction with no lights (Traffic._giveWay): the box, m from the middle of it, that one car at a time is in; looked for
 * this far up the route, m. "Loads of civilian cars coming from all directions. It almost feels intentional ... it needs to be a bit
 * more natural." Three junctions in four have no lights, and there they drove into the middle together.
 */
const JUNCTION_BOX = 9, JUNCTION_LOOK = 32;

/** Is this point of a route on a big raised road? */
const onBig = (at) => !!(at && at.edge && at.edge.elevated && LANES[at.edge.kind]);

/** Level six: a traffic car this far from everyone, m, and out of sight, is gone (none come in its place). */
const LOCK_GONE = 60;

/** Its driver hurt and not yet seen to by the ambulance (Emergency._watchHits); let go after HURT_KEEP s whatever happens. */
const HURT_KEEP = 420;
function hurt(c) {
  const v = c.v;
  if (!v || !v.injured || v.treated) return false;
  const g = window.__game;
  if (v._injuredAt !== undefined && g && g.clock - v._injuredAt > HURT_KEEP) { v.injured = false; return false; }
  return true;
}

export class Traffic {
  constructor(game) {
    this.game = game;
    /** { v, driver, id, stuckFor, pullFor } */
    this.cars = [];
    this._spawnIn = 1;
    this._made = 0;
  }

  get enabled() {
    const g = this.game;
    if (typeof window !== 'undefined' && window.__traffic === false) return false;
    return !!g.mapDef && TRAFFIC_MAPS.includes(g.mapDef.id);
  }

  /** The vehicles that are traffic, for anything that needs to tell. */
  has(v) { return this.cars.some((c) => c.v === v); }

  /** Where the people playing are. */
  _watchers() {
    const g = this.game;
    const out = g.player ? [g.player.position] : [];
    return out.concat(g.humanPositions());
  }

  update(dt) {
    if (!this.enabled) {
      if (this.cars.length) this.clear();
      return;
    }
    const g = this.game;
    const watchers = this._watchers();
    const nearest = (p) => {
      let best = Infinity;
      for (const w of watchers) best = Math.min(best, dist2(w.x, w.z, p.x, p.z));
      return best;
    };

    const map = (g.world && g.world.__map) || {};
    // Gone: far off, or wrecked or stuck -- and in every case out of sight.
    for (const c of this.cars.slice()) {
      // In a crash with you (game/crashes.js), or being taken (game/steal.js): stays till that is over.
      if (c.crash || c.taking || hurt(c)) continue;
      const p = c.v.position;
      const far = nearest(p);
      // Up on a raised road it may be further off before it goes: it can have come into being out there.
      const up = p.y - g.groundAt(p.x, p.z) > 3;
      const done = far > (up ? this._deckFar() + 80 : Math.max(TRAFFIC_GONE, (map.trafficFar || 0) + 100))
        || (far > BEHIND_GONE && (map.trafficFar || up) && this._behind(p))
        || (map.trafficFar && !up && far > TRAFFIC_GONE && !this._behind(p, -0.8))
        || (c.v.disabled && far > TRAFFIC_NEAR)
        || (c.stuckFor > 20 && far > 80)
        || (c.heldFor > HELD_GONE && far > 40 && g.graph.holdLane)
        // Level six (game/lockdown.js): "no more traffic spawns, and ... it kind of just despawns ... once it's relatively far away".
        || (g.heat && g.heat.lockdown && far > LOCK_GONE)
        || p.y < -10;
      // Under the ground: its bodywork ignores the hills (see adopt), so one off the edge of a raised road goes
      // through where it lands, to the plate beneath, and sat there for the rest of the game. Nobody sees it go.
      const buried = !c.v.dormant && g.sim.terrainAt && p.y < g.sim.terrainAt(p.x, p.z) - 1.5;
      if (buried || (done && !g.seenByAnyone(p))) this._remove(c);
    }

    // New: one at a time, a few a second, until there are enough.
    this._spawnIn -= dt;
    // Fewer on a machine that has already had to shed police cars to hold its
    // frame rate (Game's quality ladder lowers vehicleLimit).
    // A map can ask for more (Ashfield City, 3 km across: "ideally add in more cars, because it just seems so
    // empty"). Most are gliding, out of anyone's sight, which costs next to nothing.
    const count = window.__trafficCount || map.trafficCount || TRAFFIC_COUNT;
    const mp = g.humanPositions && g.humanPositions().length > 0;
    const want = Math.round((g.vehicleLimit < 30 || g.trafficCut ? count / 2 : count) * (mp ? MP_SHARE : 1));
    if (!this.preset && !(g.heat && g.heat.lockdown) && this.cars.length < want && this._spawnIn <= 0 && watchers.length) {
      // Oftener the faster they are going through it, on the map that has it out to the fog.
      this._spawnIn = map.trafficFar ? Math.max(0.1, 0.35 - (g.player ? g.player.speed : 0) * 0.005) : 0.35;
      this._spawn(watchers, nearest);
    }

    // Only the ones near somebody are simulated; the rest are moved along
    // their routes without physics until someone gets near (SIM_RANGE). Each
    // car costs about what a police car does -- twelve of them took a frame
    // from 4 to 11 ms -- and a car four hundred metres away and out of sight
    // has nothing to do but be somewhere sensible when it is next looked at.
    // With room between waking and sleeping, or a car hovering at the line
    // flips every frame -- and taking a body in and out of the simulation is
    // dear: it was most of what traffic cost.
    // Waking does not wait until nobody is looking: a dormant car has no body,
    // and one that stayed asleep because it was in view was a ghost -- "there
    // were like two, and I went straight through them." Waking moves nothing
    // the player can see; only sleeping waits for nobody to be looking.
    const simRange = window.__trafficSim || map.trafficSim || SIM_RANGE;
    for (const c of this.cars) {
      // Its driver hurt (Emergency._watchHits) and not yet seen to: where it stopped, hazards on, whatever comes past with its lights on,
      // and never taken away. "If I hit the civilian car and they're injured, then it shouldn't move. And then the paramedics need to go
      // to that location." It drove on, or was pulled over to the verge for the sirens, or went once you were far enough off: when you
      // were wanted no crash scene held it (Crashes._allowed), and nothing else did.
      if (hurt(c)) {
        c.v.hazards = true;
        if (!c.v.dormant) {
          const moving = c.v.forwardSpeed > 0.4 || c.v.forwardSpeed < -0.4;
          c.v.setControls({ throttle: 0, brake: moving ? 1 : 0, steer: 0, handbrake: moving ? 0 : 1 });
          if (c.v.gear < 0) c.v.gear = 1;
          c.v.reverseHold = 0;
        }
        c.inWay = null;
        continue;
      }
      // In a crash with you (game/crashes.js): onto the verge as for blue lights, hazards on, and stopped there; never into reverse.
      if (c.crash) {
        if (!c.v.dormant) {
          c.v.hazards = true;
          this._pullOver(c, dt);
          if (c.v.gear < 0) c.v.gear = 1;
          c.v.reverseHold = 0;
        }
        c.inWay = null;
        continue;
      }
      // Being taken (game/steal.js): its driver sits there, on the brake.
      if (c.taking) {
        if (c.v.dormant) this._wake(c);
        c.v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
        c.inWay = null;
        continue;
      }
      // Asked as this car, at its height: on the raised motorway, not the street under it (RoadGraph.levelOn).
      g.graph.queryY = c.v.position.y - 0.9;
      const far = nearest(c.v.position);
      if (c.v.dormant && far < simRange) this._wake(c);
      else if (!c.v.dormant && far > simRange + SIM_SLACK && !g.seenByAnyone(c.v.position)) this._sleep(c);
      if (c.v.dormant) this._glide(c, dt);
      else if (far < DRIVE_NEAR) this._drive(c, dt);
      else {
        // Far enough off that nobody can tell, its driver thinks a third as often: the
        // car still runs on the controls it was given. A traffic car's thinking was a
        // quarter of a millisecond a frame, a dozen of them a frame's worth of judder.
        c.driveDt = (c.driveDt || 0) + dt;
        c.driveTick = ((c.driveTick || 0) + 1) % 3;
        if (c.driveTick === 0) { this._drive(c, c.driveDt); c.driveDt = 0; }
      }
    }
  }

  _sleep(c) {
    const v = c.v;
    c.cruise = Math.max(8, v.speed);
    v.body.setEnabled(false);
    v.dormant = true;
  }

  _wake(c) {
    const v = c.v;
    v.body.setEnabled(true);
    v.dormant = false;
    v.setVelocity({ x: v.forward.x * c.cruise, y: 0, z: v.forward.z * c.cruise });
    v._readState();
  }

  /** A dormant car, moved along its route at its cruising speed, no physics. */
  _glide(c, dt) {
    const g = this.game, v = c.v, d = c.driver;
    if (!d.hasPath || d.remaining(40) < 40) this._route(c);
    const pts = d.path;
    if (!pts || pts.length < 2) return;
    let x = v.position.x, z = v.position.z, i = d.pathIndex, step = c.cruise * dt;
    let hx = v.forward.x, hz = v.forward.z;
    while (step > 0 && i < pts.length - 1) {
      const q = pts[i + 1];
      const dx = q.x - x, dz = q.z - z, l = Math.hypot(dx, dz);
      // A route point far off is not one to glide straight at -- that went
      // across the fields. A fresh route from here instead.
      if (l > GLIDE_GAP) { this._route(c); return; }
      if (l < 1e-3) { i++; continue; }
      hx = dx / l; hz = dz / l;
      if (l <= step) { x = q.x; z = q.z; step -= l; i++; } else { x += hx * step; z += hz * step; step = 0; }
    }
    d.pathIndex = i;
    // At the road's pace from here on, as it would be driving.
    const at = pts[Math.min(i, pts.length - 1)];
    // Gives way to blue lights while gliding too: it simply waits.
    // But not on the motorway, where what is coming through has two more lanes.
    c.cruise = !onBig(at) && this._sirenNear(v) ? 0 : this._queue(c, this._pace(c, at));
    // Round a corner, not snapped round it: "sometimes when civilian cars are far away, like when they turn, they suddenly snap turn."
    // Facing where it will be GLIDE_AHEAD on, and no quicker than a car of its speed could come round.
    {
      let ax = x, az = z, left = GLIDE_AHEAD, k = i;
      while (left > 0 && k < pts.length - 1) {
        const q = pts[k + 1], l = Math.hypot(q.x - ax, q.z - az);
        if (l < 1e-3) { k++; continue; }
        if (l <= left) { ax = q.x; az = q.z; left -= l; k++; } else { ax += (q.x - ax) / l * left; az += (q.z - az) / l * left; left = 0; }
      }
      const want = Math.hypot(ax - x, az - z) > 0.5 ? Math.atan2(ax - x, az - z) : Math.atan2(hx, hz), now = Math.atan2(v.forward.x, v.forward.z);
      const most = Math.max(GLIDE_TURN, c.cruise / GLIDE_RADIUS) * dt;
      const turn = Math.max(-most, Math.min(most, Math.atan2(Math.sin(want - now), Math.cos(want - now))));
      hx = Math.sin(now + turn); hz = Math.cos(now + turn);
    }
    // On the ground and with it: at the height a settled car of this kind
    // rides, tilted to the slope. "A car came down the hill ... almost
    // floating a few metres above the ground, level instead of going down":
    // a glide used whatever height the car had when it fell asleep -- most
    // fell asleep just after appearing, still dropping onto their wheels, and
    // rode 0.95 m up instead of 0.46 -- and was always level.
    // Up on a raised road's deck when the route is (Ashfield City's motorway): the ground's height there
    // is the street under it.
    const on = pts[Math.min(i, pts.length - 1)] && pts[Math.min(i, pts.length - 1)].edge;
    const h = on && on.deck ? (px, pz) => g.graph.levelOn(on, px, pz) : (px, pz) => g.sim.heightAt(px, pz);
    const y = h(x, z) + c.rideY;
    const e = 1.6;
    const pitch = Math.atan2(h(x + hx * e, z + hz * e) - h(x - hx * e, z - hz * e), 2 * e);
    // The car's left is (hz, -hx); up on the left is a positive roll about Z.
    const roll = Math.atan2(h(x + hz * e, z - hx * e) - h(x - hz * e, z + hx * e), 2 * e);
    _e.set(-pitch, Math.atan2(hx, hz), roll, 'YXZ');
    _q.setFromEuler(_e);
    v.body.setTranslation({ x, y, z }, false);
    v.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, false);
    v._readState();
    v.linvel.set(hx * c.cruise, 0, hz * c.cruise);
    v.speed = c.cruise;
    v.forwardSpeed = c.cruise;
  }

  _spawn(watchers, nearest) {
    const g = this.game, gr = g.graph;
    const w = watchers[Math.floor(g.rng() * watchers.length)];
    const spur = spurNodes(gr);
    const through = (e) => !spur.has(e.a) && !spur.has(e.b);
    // From the junctions near enough, not twelve picked from the whole map: on Ashfield City's 3 km a random
    // twelve were almost never within reach, and with the player up on the motorway no car came at all in two
    // minutes -- "the civilian car routing system, it doesn't work on highways". A raised road may have them
    // further off (DECK_FAR): from up there everything nearer is in plain view, and nothing may appear in view.
    const cands = [];
    const map = (g.world && g.world.__map) || {}, deckFar = this._deckFar(), ground = map.trafficFar || TRAFFIC_FAR;
    const up = !!map.trafficFar && w.y - g.groundAt(w.x, w.z) > 3;
    // Going anywhere, three in four of them ahead.
    const me = g.player && g.player.speed > 12 && dist2(g.player.position.x, g.player.position.z, w.x, w.z) < 5 ? g.player.linvel : null;
    const ahead = me && g.rng() < 0.75;
    // Not just round the next corner, on the map that has them out to the fog: there they came out of the junctions ahead as you got
    // to them, "from all directions. It almost feels intentional."
    const near = map.trafficFar ? CITY_NEAR : TRAFFIC_NEAR;
    for (const n of gr.nodes) {
      if (!n.edges.length || spur.has(n.id) || n.edges.every((id) => narrow(gr.edges[id]))) continue;
      const d = dist2(n.x, n.z, w.x, w.z);
      const far = n.elevated ? deckFar : ground;
      if (d < near || d > far) continue;
      // Up there, the streets under it are not what is seen coming.
      if (up && !n.elevated && d > 160) continue;
      // On the streets, that far only up the one they are on: all round, it thinned those near by to four in 150 m.
      if (!n.elevated && d > TRAFFIC_FAR && !(me && (n.x - w.x) * me.x + (n.z - w.z) * me.z > 0.9 * d * g.player.speed)) continue;
      if (ahead && (n.x - w.x) * me.x + (n.z - w.z) * me.z < 0) continue;
      cands.push(n);
    }
    for (let i = 0; i < (map.trafficFar ? 20 : 12) && cands.length; i++) {
      const n = cands[Math.floor(g.rng() * cands.length)];
      const d = dist2(n.x, n.z, w.x, w.z);
      if (nearest(n) < near) continue;
      // Out along any of its roads, not the first: on the motorway that was all one way.
      // Never on to a ramp: they were heaped there already (rampDear).
      const outs = n.edges.map((id) => gr.edges[id]).filter((e) => !e.cut && e.kind !== 'ramp' && through(e) && !narrow(e));
      const pickE = outs.length ? outs[Math.floor(g.rng() * outs.length)] : null;
      const place = g._placeOnRoad(n, pickE ? (e) => e === pickE : (e) => through(e) && e.kind !== 'ramp' && !narrow(e));
      if (!place) continue;
      if (this._closedOff(place.position)) continue;
      let crowd = 0;
      for (const c of this.cars) if (dist2(c.v.position.x, c.v.position.z, place.position.x, place.position.z) < CROWD_R) crowd++;
      if (crowd >= CROWD_MAX) continue;
      const lanes = pickE && pickE.elevated && LANES[pickE.kind];
      const lane = lanes ? Math.floor(g.rng() * lanes.length) : 0;
      if (lanes) {
        // Into its lane from the one _placeOnRoad uses.
        const over = (lanes[lane] - Math.min(3, pickE.width * 0.25)) * DRIVE_SIDE, h = place.heading;
        place.position.x += -Math.cos(h) * over;
        place.position.z += Math.sin(h) * over;
      }
      // Far out, where the fog has it, it may come into being even in view.
      // Ahead along a raised road is in view whatever the barrier says: it hides the road, not a car over it.
      const open = up && n.elevated && me && (n.x - w.x) * me.x + (n.z - w.z) * me.z > 0;
      if (open && d < FOG_HID * g.scene.fog.far) continue;
      // Hidden by the fog from everybody playing, not only from the one it is being made near: with the other player far off, a car
      // "too far to see" from them came out right in front of you. "I also kept on seeing civilian cars spawn in front of me."
      const from = window.__oldHazy ? d : g.watcherDistance(place.position);
      const hazy = map.trafficFar ? d > FOG_HID * g.scene.fog.far && from > FOG_HID * g.scene.fog.far : n.elevated && d > DECK_HAZE && from > DECK_HAZE;
      // From a helicopter that is most of the map, so nothing ever came: "when I'm the
      // helicopter ... there's literally no traffic spawns." From up there a car coming on
      // to a road SKY_CLEAR off is a dot nobody is watching appear.
      const flying = g.player && g.player.isAircraft;
      if (flying ? (dist2(place.position.x, place.position.z, w.x, w.z) < SKY_CLEAR || g.nearHuman(place.position)) : (!hazy && g.seenByAnyone(place.position))) continue;
      const id = `t${++this._made}`;
      const kind = KINDS[Math.floor(g.rng() * KINDS.length)];
      const v = g.createVehicle(kind, kind, place.position, place.heading, {
        spawn: true, paint: trafficPaint(id),
      });
      if (!v) continue;
      v.isTraffic = true;
      v.setVelocity({ x: Math.sin(place.heading) * 9, y: 0, z: Math.cos(place.heading) * 9 });
      // The height it rides at, settled on its wheels: 0.46 m measured for
      // the hatchback and the estate, a little more on the SUV's bigger
      // wheels. Kept up to date while it is simulated (see _drive).
      const rideY = RIDE + (v.spec.wheelRadius - 0.32);
      const c = { v, driver: new Driver(v, SKILL.regular), id, stuckFor: 0, pullFor: 0, rideY, lane, paint: trafficPaint(id) };
      this.cars.push(c);
      this._route(c);
      return;
    }
  }

  /**
   * Inside a road the police have closed (Emergency cordons round a fire, a plane or a train): never made there. "Say the police have
   * blocked off a road ... I'll be driving up, but a civilian car will spawn inside that roadblock area. That's kind of annoying." Within
   * the furthest cordon's distance of the fire, and 10 m more. (`window.__oldClosedSpawn`.)
   */
  _closedOff(pos) {
    const em = this.game.emergency;
    if (window.__oldClosedSpawn || !em || !em.cordons || !em.cordons.length) return false;
    const f = em.fire || em._lastFire;
    if (!f) return false;
    let r = 0;
    for (const k of em.cordons) r = Math.max(r, dist2(k.x, k.z, f.x, f.z));
    return dist2(pos.x, pos.z, f.x, f.z) < r + 10;
  }

  /**
   * A traffic car of `kind` at a given place, driving off from it: for the daily challenge's preset traffic
   * (DailyChallenge.begin), which sets `preset` so nothing else is spawned. Null if there is no room.
   */
  place(position, heading, kind) {
    const g = this.game;
    const id = `t${++this._made}`;
    const v = g.createVehicle(kind, kind, position, heading, { spawn: true, paint: trafficPaint(id) });
    if (!v) return null;
    v.isTraffic = true;
    v.setVelocity({ x: Math.sin(heading) * 9, y: 0, z: Math.cos(heading) * 9 });
    const rideY = RIDE + (v.spec.wheelRadius - 0.32);
    const c = { v, driver: new Driver(v, SKILL.regular), id, stuckFor: 0, pullFor: 0, rideY, paint: trafficPaint(id) };
    this.cars.push(c);
    this._route(c);
    return c;
  }

  _route(c) {
    const g = this.game, gr = g.graph, v = c.v;
    // On somewhere, never back. "They should just be going in loops and
    // around the map and stuff. They should really never be turning around."
    // A new goal used to be anywhere, and the router would turn the car round
    // for one behind it -- where it stood, or at the next junction and
    // straight back down the same road -- or send it to the end of a dead end
    // to turn round there, onto the verge. Now: not a dead end, the route
    // never turning round (`noUTurn`), and a goal it has to turn round for
    // passed over for another.
    // Nor up a spur to get there (spurNodes): a goal on through road can be
    // reached without one.
    const spur = spurNodes(gr);
    const deadEnd = (n) => spur.has(n.id) || gr.roadDegree(n) < 2 || n.edges.some((id) => gr.edges[id].turningHead);
    let pts = null;
    // Up on the motorway, mostly on along it: going off it to anywhere in town, they came down the ramps in a stream.
    if (!this._deck) this._deck = gr.nodes.filter((n) => n.elevated && n.edges.some((id) => gr.edges[id].kind !== 'ramp' && gr.edges[id].elevated));
    const stayUp = this._deck.length && v.position.y - g.groundAt(v.position.x, v.position.z) > 3 && g.rng() < STAY_UP;
    for (let i = 0; i < 12; i++) {
      const n = stayUp && i < 8 ? this._deck[Math.floor(g.rng() * this._deck.length)] : gr.randomNode(g.rng);
      const d = dist2(n.x, n.z, v.position.x, v.position.z);
      if (d < 150 || d > 800 || deadEnd(n)) continue;
      const p = gr.pathFromPosition(
        v.position.x, v.position.z, v.forward.x, v.forward.z, n.id, LANE,
        Infinity, v.speed, 9, { cuts: false, noUTurn: true, weight: rampDear },
      );
      if (p.length >= 2 && !turnsBack(p, v.forward)) { pts = p; break; }
      if (!pts && p.length >= 2) pts = p;
    }
    if (pts) c.driver.setPath(this._inLane(c, this._onItsRoads(pts, v.position.y - 0.9)));
  }

  /**
   * Every point of a route told which road it is on. Simplified, a route keeps only its corners, and everything after one is
   * said to be on that one's road: 18% of Ashfield's points were on a road they were nowhere near, 439 m off at the worst, and a
   * car gliding along the motorway took its height from there, up to 9 m over the deck. "I've seen some civilian cars still
   * in the sky, certain positions when they're on the highway and I'm beneath."
   */
  _onItsRoads(pts, y) {
    // Only Ashfield has roads over roads, and says how high the ground is under them.
    if (!this.game.graph.levelGround) return pts;
    const gr = this.game.graph, off = (e, p) => {
      let best = Infinity;
      for (const s of e.segs) {
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, l2 = dx * dx + dz * dz;
        let t = l2 > 1e-9 ? ((p.x - s.a.x) * dx + (p.z - s.a.z) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        best = Math.min(best, Math.hypot(s.a.x + dx * t - p.x, s.a.z + dz * t - p.z));
      }
      return best;
    };
    const level = (e, p) => (e.deck ? gr.levelOn(e, p.x, p.z) : gr.levelGround(p.x, p.z));
    let was = y;
    for (const p of pts) {
      if (!p.edge) continue;
      if (off(p.edge, p) > p.edge.width * 0.5 + 4) {
        // The road it is on: near it, and at the height of the point before, not the street under it.
        let best = null, bs = Infinity;
        for (const e of gr.edgesNear(p.x, p.z, 30)) {
          const d = off(e, p);
          if (d > e.width * 0.5 + 4) continue;
          const at = level(e, p), score = d + 3 * Math.abs(at - was) + (e.kind === p.edge.kind ? 0 : 3);
          if (score < bs) { bs = score; best = e; }
        }
        if (best) { p.edge = best; p.speed = best.speed; }
      }
      was = level(p.edge, p);
    }
    return pts;
  }

  /**
   * Its route moved over into its own lane where it runs along a big raised road, 90 m to get across at either end of that.
   * The router's one offset (LANE) had both directions' traffic nose to tail either side of the middle line.
   */
  _inLane(c, pts) {
    let i = 0;
    while (i < pts.length) {
      const kind = (e) => (e && e.elevated && LANES[e.kind] ? e.kind : null);
      const k = kind(pts[i].edge);
      if (!k) { i++; continue; }
      let j = i;
      while (j + 1 < pts.length && kind(pts[j + 1].edge)) j++;
      const S = [0];
      for (let n = i + 1; n <= j; n++) S.push(S[n - i - 1] + Math.hypot(pts[n].x - pts[n - 1].x, pts[n].z - pts[n - 1].z));
      const L = S[S.length - 1], out = [];
      for (let n = i; n <= j; n++) {
        const a = pts[Math.max(i, n - 1)], b = pts[Math.min(j, n + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const lanes = LANES[kind(pts[n].edge)], want = lanes[Math.min(c.lane || 0, lanes.length - 1)] - LANE;
        // From where it is, when it starts up here; across from the slip road, when it does not.
        const s = S[n - i], ease = Math.min(i === 0 ? 1 : s / 90, j === pts.length - 1 ? 1 : (L - s) / 90, 1), off = want * ease * DRIVE_SIDE;
        out.push({ x: pts[n].x - (b.z - a.z) / l * off, z: pts[n].z + (b.x - a.x) / l * off });
      }
      for (let n = i; n <= j; n++) { pts[n].x = out[n - i].x; pts[n].z = out[n - i].z; }
      i = j + 1;
    }
    return pts;
  }

  /**
   * Behind another car, as fast as it, or stopped. A gliding car had nothing in front of it, so on a road everyone took they ran
   * through each other, and woke up near you in heaps.
   */
  _queue(c, pace) {
    const v = c.v, p = v.position, f = v.forward;
    for (const o of this.cars) {
      if (o === c) continue;
      const q = o.v.position, dx = q.x - p.x, dz = q.z - p.z;
      if (dx > QUEUE_GAP || dx < -QUEUE_GAP || dz > QUEUE_GAP || dz < -QUEUE_GAP || Math.abs(q.y - p.y) > 2.5) continue;
      const ahead = dx * f.x + dz * f.z;
      if (ahead <= 0 || ahead > QUEUE_GAP || Math.abs(dx * f.z - dz * f.x) > 2.2 || o.v.forward.x * f.x + o.v.forward.z * f.z < 0.5) continue;
      // Where two roads meet each can be just ahead of the other, and both stood there for good: the older one goes.
      const of = o.v.forward, back = -dx * of.x - dz * of.z;
      if (back > 0 && Math.abs(dx * of.z - dz * of.x) < 2.2 && +c.id.slice(1) < +o.id.slice(1)) continue;
      pace = ahead < QUEUE_STOP ? 0 : Math.min(pace, o.v.speed * (ahead - QUEUE_STOP) / (QUEUE_GAP - QUEUE_STOP) + 2);
    }
    return pace;
  }

  /**
   * As fast as it may go and still stop short of the next junction, if another car crossing its way is in the middle of it or is nearer
   * to it; otherwise Infinity. One already in the box goes on. Two as near as each other: the older one goes.
   */
  _giveWay(c) {
    const v = c.v, d = c.driver, pts = d.path, gr = this.game.graph;
    if (!pts || window.__giveWay === false) return Infinity;
    let node = null, into = null, along = 0, x = v.position.x, z = v.position.z;
    for (let i = d.pathIndex; i < pts.length - 1 && along < JUNCTION_LOOK; i++) {
      const a = pts[i], b = pts[i + 1];
      along += Math.hypot(b.x - x, b.z - z); x = b.x; z = b.z;
      const e1 = a.edge, e2 = b.edge;
      if (!e1 || !e2 || e1 === e2) continue;
      const id = e1.a === e2.a || e1.a === e2.b ? e1.a : e1.b, n = gr.nodes[id];
      if (n && n.edges.length >= 3) { node = n; into = e2; break; }
    }
    if (!node) return Infinity;
    const p = v.position, f = v.forward, mine = Math.hypot(node.x - p.x, node.z - p.z);
    if (mine < JUNCTION_BOX) return Infinity;
    const at = pts[d.pathIndex], offRamp = !!(at && at.edge && at.edge.kind === 'ramp');
    for (const o of this.game.vehicles) {
      if (o === v || o.dormant || o.removed) continue;
      const q = o.position, theirs = Math.hypot(node.x - q.x, node.z - q.z);
      if (theirs > JUNCTION_LOOK || Math.abs(q.y - p.y) > 3) continue;
      // Coming the other way it is no matter, unless it turns into the same road as this one: two that did met nose to nose in the mouth
      // of Harbour Street and stood there, Fore Street queued both ways (tests/jam.js).
      const facing = o.forward.x * f.x + o.forward.z * f.z;
      if (facing > 0.7 || (facing < -0.7 && !this._turnsInto(o, into))) continue;
      const inBox = theirs < JUNCTION_BOX;
      // Coming to it, not leaving it.
      const coming = (node.x - q.x) * o.linvel.x + (node.z - q.z) * o.linvel.z > 0 && o.speed > 1.5;
      if (!inBox && !coming) continue;
      // Off a ramp it has the way, or they queued back up it: only one in the middle is waited for.
      if (!inBox && offRamp) continue;
      if (!inBox) {
        if (theirs > mine) continue;
        const rc = o.isTraffic && this.recordOf(o);
        if (theirs > mine - 1 && rc && +c.id.slice(1) < +rc.id.slice(1)) continue;
      }
      return Math.sqrt(2 * 3.4 * Math.max(0, mine - JUNCTION_BOX - 1.5));
    }
    return Infinity;
  }

  /** Is this traffic car about to turn into that road? (Saltmouth, with its one-way lanes.) */
  _turnsInto(o, edge) {
    if (!this.game.graph.holdLane || !o.isTraffic) return false;
    const c = this.recordOf(o), d = c && c.driver, at = d && d.path && d.path[d.pathIndex];
    if (!at || at.edge === edge) return false;
    let along = 0;
    for (let i = d.pathIndex; i < d.path.length - 1 && along < JUNCTION_LOOK; i++) {
      const a = d.path[i], b = d.path[i + 1];
      if (b.edge === edge) return true;
      along += Math.hypot(b.x - a.x, b.z - a.z);
    }
    return false;
  }

  /** The pace it keeps at a point of its route, m/s. */
  _pace(c, at) {
    const e = at && at.edge, l = e && e.elevated && LANE_PACE[e.kind];
    return l ? l[Math.min(c.lane || 0, l.length - 1)] : Math.min(((at && at.speed) || 15) * PACE, TOP_SPEED);
  }

  /** How far out on a raised road they are, m. */
  _deckFar() {
    const map = (this.game.world && this.game.world.__map) || {}, fog = this.game.scene && this.game.scene.fog;
    return map.trafficFar && fog ? fog.far + 60 : DECK_FAR;
  }

  /** Behind everyone playing, as they are going; with `cos` -0.8, ahead of them, within the angle of that cosine. */
  _behind(p, cos = 0) {
    const me = this.game.player;
    return !!me && me.speed > 12 && this.game.humanPositions().length === 0
      && ((p.x - me.position.x) * me.linvel.x + (p.z - me.position.z) * me.linvel.z) * (cos < 0 ? 1 : -1) > -cos * me.speed * dist2(p.x, p.z, me.position.x, me.position.z);
  }

  /** Blue lights near enough to get out of the way of. */
  _sirenNear(v) {
    const g = this.game;
    // Coming at it, not merely near it: a roadblock crew parked by the road,
    // or a unit going the other way, used to have every car within 70 m
    // stopped on the verge.
    const coming = (o) => {
      const dx = v.position.x - o.position.x, dz = v.position.z - o.position.z;
      const l = Math.hypot(dx, dz);
      if (l > PULL_RANGE || o.speed < 5) return false;
      const theirs = (o.linvel.x * dx + o.linvel.z * dz) / (l || 1);
      const mine = (v.linvel.x * dx + v.linvel.z * dz) / (l || 1);
      return theirs - mine > 2;
    };
    if (g.heat && g.heat.value > 0) {
      for (const u of g.dispatcher.units) {
        if (u.role === ROLE.PATROL || !u.vehicle || u.vehicle.disabled) continue;
        if (coming(u.vehicle)) return true;
      }
    }
    // One after a civilian is coming through whoever is wanted, and is on its list.
    if (g.suspects) {
      for (const u of g.suspects.units()) {
        if (u.vehicle && !u.vehicle.disabled && coming(u.vehicle)) return true;
      }
    }
    // The ambulance and the fire engines on a call (game/emergency.js): "none of the traffic seem to care that they have flashing
    // lights."
    if (g.emergency) {
      for (const o of g.emergency.sounding()) if (o !== v && coming(o)) return true;
    }
    // A police player's car, when its siren is on (Q / SIRENS) -- whatever
    // anybody's wanted level, so the open world's traffic gets out of the way
    // of a car on a call too.
    const me = g.player;
    // You in a police car, or in the fire engine or the ambulance (Game.serviceMode), siren on.
    return !!(me && (me.isPolice || me.isService) && me.sirenOn && me !== v && coming(me));
  }

  _drive(c, dt) {
    const g = this.game, v = c.v, d = c.driver;
    if (v.disabled) { v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 }); return; }
    if (c.pullFor <= 0 && (!d.hasPath || d.remaining(40) < 40)) this._route(c);

    const was = c.pullFor > 0;
    // Once it starts, it finishes: a few seconds at least, so a car that
    // began to pull over is stopped on the verge rather than drifting back
    // into the lane the moment the police car is past.
    c.pullFor = !onBig(d.path[d.pathIndex]) && this._sirenNear(v) ? Math.max(c.pullFor, PULL_HOLD) : Math.max(0, c.pullFor - dt);
    if (c.pullFor <= 0 && was) this._route(c);
    if (c.pullFor > 0) { this._pullOver(c, dt); return; }

    const here = d.path[d.pathIndex];
    let cap = this._pace(c, here);
    // Red lights, the same way a patrol car stops for them (Officer._signalCap).
    if (g.signals) {
      const s = g.signals.stopDistanceAt(v.position.x, v.position.z, v.forward.x, v.forward.z, v.speed);
      if (Number.isFinite(s)) {
        // Now and then one goes through it, with a patrol car there to see:
        // "very, very, very occasionally a traffic car will say run a red
        // light in front of a police officer." Decided once a light. Then it
        // is a suspect (game/suspects.js), and the getaway driver has it.
        if (c.redCall === undefined) {
          const w = g.suspects && g.rng() < RED_RUN ? g.suspects.witnessAt(v.position.x, v.position.z) : null;
          c.redCall = !!w;
          if (w && g.suspects.offence(c, 'red', w)) return;
        }
        cap = Math.min(cap, Math.sqrt(2 * 3.4 * Math.max(0, s - 1.0)));
      } else {
        c.redCall = undefined;
      }
    }

    cap = Math.min(cap, this._giveWay(c));
    cap = Math.min(cap, this._cordonCap(c));

    // Queueing behind what is in front, and nothing else: Driver.avoid sweeps
    // for scenery and other cars to dodge, which a car keeping to its lane at
    // the limit does not need, and it was the dearest thing a traffic car did.
    const inWay = d.carInWay(g.vehicles, 45, g.world.__map && g.world.__map.movers);
    d.holdBehind(inWay, dt);
    // What it is waiting on, for game/blocking.js (you, holding the traffic up).
    const nose = v.speed < 1.5 ? this._blockedBy(v) : null;
    c.inWay = d.heldBy ? inWay : nose;
    // Nose to nose with a car stopped across it (one that hit it, a police car parked askew): wait, on the handbrake, rather
    // than the driver's unstick -- which reversed, came forward, reversed: "a police car just hit a traffic vehicle ... and
    // then it kept on backing up." After WAIT_BLOCKED it may find its own way round as before.
    const blocker = nose;
    c.waitFor = blocker ? (c.waitFor || 0) + dt : 0;
    if (blocker && c.waitFor < WAIT_BLOCKED) {
      d.stuckTimer = 0;
      d.reverseTimer = 0;
      v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    } else v.setControls(d.followPath(dt, cap));

    c.heldFor = v.speed < 0.5 && c.pullFor <= 0 && !c.atCordon ? (c.heldFor || 0) + dt : 0;
    c.stuckFor = v.speed < 0.5 && c.pullFor <= 0 && !d.heldBy && !c.atCordon ? c.stuckFor + dt : 0;
    if (v.grounded >= 4 && v.up.y > 0.9) {
      const up = v.position.y - g.sim.heightAt(v.position.x, v.position.z);
      if (Math.abs(up - c.rideY) < 0.3) c.rideY += (up - c.rideY) * 0.05;
    }
  }

  /**
   * Stopped short of a road closed at a fire (Emergency._buildCordon), CORDON_STOP m out from its police car, and waiting there: "the
   * civilian cars were just like going past the police roadblock ... The civilian car should wait at the roadblock." Only coming in
   * towards the fire; one already inside drives out. Queued behind it by holdBehind as at a light.
   */
  _cordonCap(c) {
    c.atCordon = false;
    const ks = this.game.emergency && this.game.emergency.cordons;
    if (!ks || !ks.length) return Infinity;
    const v = c.v;
    for (const k of ks) {
      const dx = v.position.x - k.x, dz = v.position.z - k.z;
      const out = dx * k.ox + dz * k.oz;
      if (out < 0 || out > 90) continue;
      // Within the road's width of its line, and heading in.
      if (Math.abs(dx * k.oz - dz * k.ox) > k.width * 0.5 + 3) continue;
      if (v.forward.x * k.ox + v.forward.z * k.oz > -0.3) continue;
      const room = out - CORDON_STOP;
      if (room < 6) c.atCordon = true;
      return Math.sqrt(2 * 3.4 * Math.max(0, room - 1));
    }
    return Infinity;
  }

  /** A car within a couple of metres of this one's nose, ahead of it: what it is waiting on, or null. */
  _blockedBy(v) {
    for (const o of this.game.vehicles) {
      if (o === v || o.isAircraft || o.removed) continue;
      const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z, d = Math.hypot(dx, dz);
      const reach = (v.spec.dims.l + Math.max(o.spec.dims.l, o.spec.dims.w)) * 0.5 + 2.2;
      if (d > reach || d < 1e-3) continue;
      if ((dx * v.forward.x + dz * v.forward.z) / d > 0.45) return o;
    }
    return null;
  }

  /**
   * Off the road for blue lights. "When they pull off the road, they don't
   * just pull to the side very well." Moving the route over sideways sent one
   * car eight metres out into a field and left others never stopping. Now it
   * steers for a point eight metres up the road and just past its near-side
   * edge -- measured from the road, so it cannot wander further -- at a crawl,
   * and once it is past the edge it stops, on the handbrake: the brake held
   * at a standstill is reverse in this game, and the first version backed
   * off down the lane at 36 km/h.
   */
  _pullOver(c, dt) {
    const g = this.game, v = c.v, d = c.driver;
    const here = g.graph.nearestEdge(v.position.x, v.position.z, 30);
    // On a raised road or a bridge there is no verge: in to its edge and stop there. Aimed past the edge as
    // anywhere else, a car on a ramp "kind of just drove off the edge and then couldn't get back on".
    const deck = here && (here.edge.elevated || here.edge.bridge);
    const onVerge = !here || here.dist > here.edge.width * 0.5 + (deck ? -1.9 : 0.3);
    if (onVerge || v.forwardSpeed < -0.5) {
      v.setControls({ throttle: 0, brake: v.forwardSpeed > 2.5 ? 0.5 : 0, steer: 0, handbrake: v.forwardSpeed > 2.5 ? 0 : 1 });
      return;
    }
    const ax = v.position.x + v.forward.x * 8, az = v.position.z + v.forward.z * 8;
    const snap = g.graph.nearestEdge(ax, az, 30);
    if (!snap) { v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 }); return; }
    const t = g.graph.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    const s = t.x * v.forward.x + t.z * v.forward.z >= 0 ? 1 : -1;
    const tx = t.x * s, tz = t.z * s;
    const off = snap.edge.width * 0.5 + (deck || snap.edge.elevated || snap.edge.bridge ? -1.5 : VERGE);
    const aim = { x: snap.x + -tz * off * DRIVE_SIDE, z: snap.z + tx * off * DRIVE_SIDE };
    const out = d.driveTo(aim, CRAWL, dt, {});
    if (v.forwardSpeed > CRAWL + 1.5) { out.throttle = 0; out.brake = 0.4; }
    v.setControls(out);
  }

  /** Its record in `cars`, for a traffic vehicle. */
  /**
   * A car back from the suspects (Suspects._free): traffic again, under its old id, on its old spec,
   * routed on from where it is. False if this map has no traffic.
   */
  adopt(v, id, spec) {
    if (!this.enabled || !v || v.removed) return false;
    if (spec) v.spec = spec;
    v.isTraffic = true;
    v.fleeing = false;
    // Traffic's bodywork ignores the hills, as when it was made (Vehicle, and Suspects._groundIt).
    if (this.game.sim.terrainAt) v.meets(0xFFFF & ~GROUP.HILL);
    const rideY = RIDE + (v.spec.wheelRadius - 0.32);
    id = id || `t${++this._made}`;
    const c = { v, driver: new Driver(v, SKILL.regular), id, stuckFor: 0, pullFor: 0, rideY, paint: trafficPaint(id) };
    this.cars.push(c);
    this._route(c);
    return true;
  }

  recordOf(v) {
    return this.cars.find((c) => c.v === v) || null;
  }

  /**
   * Hand a car over to something else -- the suspects (game/suspects.js) --
   * still in the world, no longer traffic: not driven, counted or removed
   * from here.
   */
  release(c) {
    if (c.v.dormant) { c.v.body.setEnabled(true); c.v.dormant = false; }
    const i = this.cars.indexOf(c);
    if (i >= 0) this.cars.splice(i, 1);
    c.v.isTraffic = false;
    // Drawn like any car again (Game._cullTraffic).
    if (c.v.view) { c.v.view.visible = true; if (c.v._shadowOn === false) c.v.view.traverse((o) => { if (o.isMesh) o.castShadow = this.game.renderer.shadowMap.enabled; }); }
    c.v._shadowOn = undefined;
    c.v._far = false;
  }

  _remove(c) {
    if (c.v.dormant) { c.v.body.setEnabled(true); c.v.dormant = false; }
    const i = this.cars.indexOf(c);
    if (i >= 0) this.cars.splice(i, 1);
    this.game.removeVehicle(c.v);
  }

  clear() {
    for (const c of this.cars.slice()) this._remove(c);
  }
}

/**
 * Does a path send the car back the way it is pointing from? Anywhere in it a
 * stretch that runs against `fwd` -- the car's heading -- within its first
 * 60 m, which is a turn round, not a corner.
 */
function turnsBack(pts, fwd) {
  let run = 0;
  for (let i = 1; i < pts.length && run < 60; i++) {
    const dx = pts[i].x - pts[i - 1].x, dz = pts[i].z - pts[i - 1].z, l = Math.hypot(dx, dz);
    if (l < 1e-3) continue;
    if ((dx * fwd.x + dz * fwd.z) / l < -0.7) return true;
    run += l;
  }
  return false;
}
