// The fire engine or the ambulance, yours: "make the fire engine and ambulance playable ... in their own special mode, a bit like Be the
// Police. ... relatively often. There's a fire. You spawn at the fire station, that sort of thing. And with an ambulance ... every so
// often, same oftenness ... there'll be severe car crash ... You just sit there and wait for it to be loaded on with the body of the
// person, and then you have to drive to the hospital ... with the fire engine, make it so you can control the actual hose, either using
// touchpad, or mouse, or on a phone like a joystick, and make it good sensitivity."
//
// On your own only (Game.serviceMode is never set in a multiplayer game). Played as the police side's open world is: nobody is wanted,
// no coins, no score. The calls:
//
//   fire engine   a fire every CALL_EVERY s once the last is out (Emergency.startFire, as ever: the other two engines and the cordons come
//                 too). The route on the map; the roof cannon aimed at the mouse pointer and fired while the left button is held, or on a
//                 phone with the HOSE stick (held: it sprays; pushed: the aim moves). A ring on the ground where the water lands.
//   ambulance     a bad crash every CALL_EVERY s (two cars, smoking: game/carsmoke.js), or a hurt driver of your own making
//                 (Emergency.callEMS hands those here). Drive there, stop by them for LOAD_TIME s while the casualty is loaded, then
//                 to the hospital and stop at the doors.
//
// And peril: "there needs to be peril, right?" A gauge down the left of the screen.
//   fire engine   someone trapped in the building (Emergency._trap): "if you don't put the fire out in that gauge, and then if the gauge
//                 runs out, then you lose." An ambulance waits up the road and takes them once it is out.
//   ambulance     the casualty's life: "there's a gauge until the person dies. So we need to get there and then collect the person, and
//                 then get them back to the hospital before their gauge runs out. And the thing is you have to be gentle ... you could hit
//                 them at slow speeds, but you really can't crash, otherwise you'll kill them." Each knock with them on board takes some
//                 of it (JOLT_LOSS), a big one (JOLT_KILL) all of it. And a building fire's trapped person is yours to take, once it is out.

import * as THREE from 'three';
import { addCannon } from './emergency.js';
import { dist2 } from '../util/math.js';
import { session } from '../net/session.js';
import { GROUP, groups, raycast } from '../physics/world.js';

const FIRE_NAME = { building: 'Building fire', car: 'Car fire', yard: 'Container fire', ship: 'Ship on fire' };
/** A fire's name: Ashfield's containers and ship by where they are (world/citygen.js portAt), a guest's game knows no more than that. */
function fireName(g, f) {
  const map = g.world && g.world.__map;
  return FIRE_NAME[(f.kind === 'building' && map && map.portAt && map.portAt(f.x, f.z)) || f.kind] || 'Forest fire';
}
/** The first call this long after starting, s; the next this long after the last is done. */
const CALL_FIRST = 15;
const CALL_EVERY = [30, 55];
/** The fire engine's: its first fire this long in, s, the next this long after the last is out. "The fires need to be less often,
 * especially when you first go in. Because I was the fire engine that time." Were CALL_FIRST and CALL_EVERY (15 s, 30-55 s). */
const FIRE_CALL_FIRST = window.__oldFireCalls ? CALL_FIRST : 45;
const FIRE_CALL_EVERY = window.__oldFireCalls ? CALL_EVERY : [75, 120];
/** A crash for the ambulance this far from you, m. */
const CRASH_FROM = [320, 900];
/** Stopped within this of the casualty, m, for LOAD_TIME s; at the hospital within HOSPITAL_NEAR, for UNLOAD_TIME. */
const SCENE_NEAR = 15;
const LOAD_TIME = 10;
const HOSPITAL_NEAR = 16;
const UNLOAD_TIME = 3;
/** Stopped: slower than this, m/s. */
const STILL = 1.6;
/** The hose: how near and far it can put water, m; how hard it puts a square out, a second, at the middle; how wide it lands, m. */
const HOSE_MIN = 6;
const HOSE_MAX = 46;
/** From the fire boat (game/boats.js), its monitor: further, the fire being ashore and the boat on the water. */
const BOAT_HOSE_MAX = 110;
/** The boat's HOSE stick held and not pushed: the water goes on the flames nearest the aim, within this of it, m (_aimBoat). */
const BOAT_LOCK = 25;
// 0.5 lost to a small fire (ten squares, each catching again at 1/6 a second): sprayed on the nearest square for 35 s, it grew.
// 1.6 over 6.5 m (and a third as much 3.5 m beyond) had a seven-square fire out in 3 s; 1.1 over 5.5 m, eight full squares in 8 s,
// aimed at the nearest each half second (tests in the README). 0.8: a small fire a quarter of a minute's work, a big one a minute.
const HOSE_DOUSE = 0.8;
/** A multiplayer guest's water goes to the host this often, s (ServiceMode._sendDouse; Game._netDouse holds a cell a little longer). */
const NET_WATER_EVERY = 0.25;
/** A multiplayer guest crew starts this much further out from the station or the hospital, m, for each one in the game before them. */
const GUEST_APART = 9;
// A building, slower: "it also should be hard to [put out]. It should take a bit more time than it currently does, but it should be
// easier with the positioning." With the easier aim (HOSE_FLOOR, HOSE_NEAR) a house fire went out in 2-7 s at 0.8, and 4-7 s at
// 0.4 and 0.25 too (a few windows, all in the splash at once). After a minute's burning, aim up to 4 m off: 0.12 took 21 s (4
// windows) and 39 s (9); 0.08, 43 s (4). A forest fire at 0.12 grew to 15 squares in two minutes of spraying and never went out,
// so forests keep 0.8.
// Then: "Maybe it is a bit too hard to put out the fire. Make it how it was. It was quite easy then. I kind of like that maybe."
// Back to 0.8, as a forest (`window.__hardHose` for 0.12).
// Then: "It's also way too easy to put out house fires." Between the two: tests/firehose.js building(45 s burning, aim 4 m off),
// one setting a page load: 0.8 out in 3 s (6 windows); 0.3 in 5 s (3) and 15 s (7); 0.2 in 18, 13 and 13 s (5, 3, 2). 0.2
// (`window.__easyHose` for 0.8).
const HOSE_DOUSE_BUILDING = window.__hardHose ? 0.12 : window.__easyHose ? 0.8 : 0.2;
const HOSE_SPLASH = 5;
/** A floor up or down from where the water hits still gets it; and missing everything, the nearest flame this close (m) does. */
const HOSE_FLOOR = 4.5, HOSE_NEAR = 11;
const _bb = new THREE.Box3(), _v3 = new THREE.Vector3(), _dn = new THREE.Vector3(0, -1, 0);
/**
 * The water stops at what it hits on the way (ServiceMode._landing): followed along the arc it is drawn on (Emergency._drawFx) in
 * WATER_STEPS pieces, against buildings (and wrecks: GROUP.BUILDING) and the burning building's own box and roof. "I was basically
 * managing to shoot water through the house, but that doesn't make sense ... even if I aim like past the house, it depends what it
 * hits." `window.__waterThrough` for the old way.
 */
const WATER_STEPS = 28;
const WATER_HITS = groups(0xFFFF, GROUP.BUILDING);
const _tipW = new THREE.Vector3(), _segRay = new THREE.Ray();
/**
 * The phone's view down the water (ChaseCamera.cannon): stopped (under VIEW_STILL m/s) with a flame within VIEW_NEAR m, spraying on
 * the HOSE stick; kept VIEW_HOLD s after you let go. Behind and above the nozzle by VIEW_BACK and VIEW_UP m. "When you start shooting
 * the fire gun, like if you're stopped and near the fire ... this is only on the phone, then it almost goes to a like first person
 * sort of water cannon view, so you can see very easily because I found it really hard to control." `window.__noCannonView`.
 */
const VIEW_STILL = 2, VIEW_NEAR = HOSE_MAX + 15, VIEW_HOLD = 2.5, VIEW_BACK = 6, VIEW_UP = 2.4;
/** The phone's stick: turn, rad/s, and reach, m/s, at full push (squared, so small pushes are fine). */
const STICK_TURN = 1.7;
const STICK_REACH = 32;
/** The stick as you see it (ServiceMode._aimHose): how fast the water's landing place moves at full push, m/s. */
const STICK_PACE = 11;
/**
 * The casualty's time, s: the drive there and on to the hospital (straight lines, times ROUTE_BENDS for the roads, at AMB_PACE m/s),
 * the loading and unloading, and LIFE_SPARE.
 */
const ROUTE_BENDS = 1.35, AMB_PACE = 14, LIFE_SPARE = 25;
/**
 * With them on board: a knock of `d` damage takes d * JOLT_LOSS of their whole time; one of JOLT_KILL or more, all of it. The ambulance
 * into a wall head on: 3 m/s nothing, 5 m/s 1.4%, 8 m/s 3%, 12 m/s 4.4%, 16 m/s 6%, 22 m/s 8.6%. So a tap at 18 km/h costs a tenth of
 * their time, 30 km/h a quarter, and about 50 km/h into something kills them.
 */
// "When you have a crash in the ambulance, it should suddenly lower the HP of the patient." It was 8 (a 30 km/h knock, a quarter of
// their time, and the gauge only moved the same as the seconds did): 14 now, so the same knock is 40% of it, and the gauge flashes red
// with what it cost (_paintGauge).
const JOLT_LOSS = 14, JOLT_KILL = 0.055;
/** A new call is offered (_offer): T or its button to take it, G to pass it to one of the hospital's other two; untouched, passed. */
const OFFER_FOR = 15;
/** The other ambulance at a call it was passed: s there before the casualty is in (Emergency's EMS_WAIT is the same). */
const PASSED_WAIT = 12;

/** A crash scene's ways (ServiceMode._makeCrash): into the side, head on, into the back (two or three), one car into the kerb. */
const CRASH_LAYOUTS = ['tbone', 'headon', 'rearend', 'kerb'];
/** Of crash scenes, the share with a car alight. */
const CAR_FIRE_SHARE = 0.3;

export class ServiceMode {
  constructor(game, kind) {
    this.game = game;
    this.kind = kind;
    this.done = 0;
    this.call = null;
    this.queue = [];
    this.wrecks = [];
    this.nextCall = CALL_FIRST;
    const em = game.emergency, p = game.player;
    // At the station's middle bay, or the ambulance's place at the hospital.
    this.home = kind === 'fireengine' ? em && em.engineBays && em.engineBays[0] : em && em.ambulanceBay;
    // A multiplayer guest: further out, one place each in the order they joined, not on the host's (or another crew's) engine.
    const slot = session.active && !session.isHost ? Math.max(1, session.players.findIndex((o) => o.id === session.id)) : 0;
    // Out on the apron, not in the bay: in the bay the camera behind it was inside the station (a red screen).
    if (this.home && kind === 'fireengine' && em.station) {
      const w = em.station.toWorld(-6, -12.5 - GUEST_APART * slot);
      this.home = { x: w.x, z: w.z, heading: this.home.heading };
    }
    // And the ambulance out from under the emergency department's canopy, for the same reason.
    if (this.home && kind === 'ambulance' && em.hospital) {
      const w = em.hospital.toWorld(18.5, -8 - GUEST_APART * slot);
      this.home = { x: w.x, z: w.z, heading: this.home.heading };
    }
    if (this.home && p) {
      const y = game.groundAt ? game.groundAt(this.home.x, this.home.z) : p.position.y;
      p.teleport({ x: this.home.x, y: y + 1.2, z: this.home.z }, this.home.heading);
      p.setVelocity({ x: 0, y: 0, z: 0 });
      game.startPlace = { position: { x: this.home.x, y: y + 1.2, z: this.home.z }, heading: this.home.heading };
    }
    // Somebody trapped in every building fire of yours, and their time is yours to beat (Emergency._fireUpdate).
    if (em) em.trappedClock = kind === 'fireengine';
    if (kind === 'fireengine') {
      this.cannon = p ? addCannon(p) : null;
      if (p) p.cannon = this.cannon;
      this.jet = { v: p, cannon: this.cannon, spraying: false, target: { x: 0, y: 0, z: 0 } };
      if (em) {
        em.playerJet = this.jet;
        em.nextFire = FIRE_CALL_FIRST;
      }
      this.aim = null;
      this._wireHose();
    }
    this._panel();
    this._gauge();
    if (game.hud) {
      game.hud.notice(kind === 'fireengine' ? 'FIRE CREW' : 'AMBULANCE',
        kind === 'fireengine' ? 'Wait for a call. Q for lights and siren.' : 'Wait for a call. Q for lights and siren.', 6);
    }
  }

  /** Game.restart: no call, the first a little way off, as at the start. */
  reset() {
    this._closeOffer();
    for (const v of this.police || []) if (v && !v.removed) { v.removed = true; this.game.removeVehicle(v); }
    this.police = [];
    this.call = null;
    this.queue = [];
    this.nextCall = CALL_FIRST;
    this._fireSeen = null;
    this._called = null;
    this._lastDmg = undefined;
    const em = this.game.emergency;
    if (em && this.kind === 'fireengine') em.nextFire = FIRE_CALL_FIRST;
    if (this.game.hud) this.game.hud.clearNav();
  }

  /** The gauge ran out, or the patient died: the end of the run, as BUSTED is. R to go again. */
  _lose(title, sub) {
    const g = this.game;
    if (g.outcome) return;
    // With others in the game it is not the end of anything: said, and on to the next call. Only the host can start again, so a guest's
    // ambulance was left for good at PATIENT LOST, and the host's starting again put everybody back at the start.
    if (session.active) {
      const c = this.call;
      if (c) {
        for (const v of c.cars) if (v) v.treated = true;
        this.wrecks.push(...[...c.cars, ...(c.police || [])].filter((v) => v && !v.removed));
        this.call = null;
        this.nextCall = CALL_EVERY[0] + Math.random() * (CALL_EVERY[1] - CALL_EVERY[0]);
      }
      if (g.hud) {
        if (c) g.hud.clearNav();
        g.hud.flash(title, sub);
      }
      return;
    }
    g.outcome = 'failed';
    if (this.jet) this.jet.spraying = false;
    if (g.hud) {
      g.hud.clearNav();
      g.hud.showOverlay(title, sub);
    }
    if (this.onLose) this.onLose(title);
  }

  /** Emergency: the gauge of whoever was trapped ran out before the fire was. */
  trappedLost(f) {
    if (this.kind !== 'fireengine') return;
    // One you passed on is the other crews' to lose, not the end of your run.
    if (f && this._passed === f) { if (this.game.hud) this.game.hud.toast('The crews you sent were too late', 'warn'); return; }
    this._lose('TOO LATE', `The person trapped did not make it &nbsp;·&nbsp; Fires put out <b>${this.done}</b>`);
  }

  // ------------------------------------------------------------------ the loop

  update(dt) {
    const g = this.game, p = g.player;
    if (!p || p.removed) return;
    // Its lights go with the siren (Game._render lights a service vehicle by serviceLit).
    p.serviceLit = !!p.sirenOn;
    // The hose from whatever you are in that has one: the engine, or the fire boat (game/boats.js), aimed the same way.
    if (this.jet && p.cannon && this.jet.v !== p) {
      this.jet.spraying = false;
      this.jet.v = p;
      this.jet.cannon = this.cannon = p.cannon;
      this.aim = null;
      this.aimRel = null;
    }
    if (this.kind === 'fireengine') this._fire(dt);
    else this._ambulance(dt);
    this._clearWrecks();
    this._paint();
  }

  // ------------------------------------------------------------------ fire

  _fire(dt) {
    const g = this.game, em = g.emergency, p = g.player;
    if (!em) return;
    const f = em.fire;
    if (f && !this._fireSeen) {
      this._fireSeen = f;
      // A call had, for the first big crash (PlaneCrash: by the EARLY_AFTER-th).
      if (!f.major) this.calls = (this.calls || 0) + 1;
      // Called in quickly: it is you they are calling.
      f.reportAt = Math.min(f.reportAt, 3 + Math.random() * 3);
    }
    // A guest's (Emergency.mirror): the host's fire is theirs as much as anybody's, no offer (the host's engines are the host's to send).
    if (em.mirror && f && f.called && this._mine !== f) this._mine = f;
    if (this.offered) this._offerTick(dt);
    if (f && f.called && this._called !== f && this._mine === f) {
      this._called = f;
      const s = em._sprayRoad(f.x, f.z);
      if (g.hud) {
        const what = fireName(g, f);
        if (f.kind === 'plane') g.hud.notice('MAJOR INCIDENT', `Plane down ${g.roadName({ x: f.x, z: f.z })}, wreckage alight. More crews are going: get there and put it out.`, 9);
        else if (f.kind === 'train') g.hud.notice('MAJOR INCIDENT', `Train crash ${g.roadName({ x: f.x, z: f.z })}, carriages alight. More crews are going: get there and put it out.`, 9);
        else g.hud.notice('FIRE', `${what} ${g.roadName({ x: f.x, z: f.z })}.${f.trapped ? ' Someone is trapped: put it out before their time runs out.' : ' Get there and put it out.'}`, 7);
        if (s) g.hud.setNav(s.x, s.z);
      }
    }
    if (!f && this._fireSeen) {
      // Out (or burnt out).
      const passed = this._passed === this._fireSeen;
      this._fireSeen = null;
      this._called = null;
      this._mine = null;
      this._passed = null;
      this._netWater = null;
      if (this.offered && this.offered.c.kind === 'fireOffer') this._closeOffer();
      if (passed) {
        if (g.hud) g.hud.toast('The fire you passed on is out', 'good');
      } else this.done++;
      if (!passed && g.hud) {
        g.hud.clearNav();
        const saved = em.rescue && em.rescue.state !== 'lost';
        if (g.hud.flash) g.hud.flash('FIRE OUT', `${saved ? 'They are safe · ' : ''}Fires put out: <b>${this.done}</b>`, 4);
        g.hud.toast(saved ? 'Fire out · the ambulance has them' : 'Fire out · well done', 'good');
      }
      em.nextFire = FIRE_CALL_EVERY[0] + Math.random() * (FIRE_CALL_EVERY[1] - FIRE_CALL_EVERY[0]);
    }
    // The hose.
    this._feelRoof();
    this._aimHose(dt);
    const j = this.jet;
    j.spraying = !!(this.aim && this.spraying && !p.disabled && !g.outcome);
    if (this.ring) this.ring.visible = !!this.aim && (j.spraying || !!(f && em.nearestBurning(p.position.x, p.position.z, this.reach + 25)));
    this._cannonView(dt, f);
    if (!this.aim) return;
    if (this.aim.y === undefined) this.aim.y = g.groundAt ? g.groundAt(this.aim.x, this.aim.z) : 0;
    // Where the water actually comes down: on the first thing in its way.
    const L = this.landing = window.__waterThrough ? this.aim : this._landing(this.aim);
    const y = L.y;
    j.target.x = L.x; j.target.y = y; j.target.z = L.z;
    if (this.ring) {
      const w = L.wall;
      // On a wall, stood up against it; on the ground, flat.
      if (w) { this.ring.position.set(L.x + w.nx * 0.15, y, L.z + w.nz * 0.15); this.ring.rotation.set(0, Math.atan2(w.nx, w.nz), 0); }
      else { this.ring.position.set(L.x, y + 0.15, L.z); this.ring.rotation.set(-Math.PI / 2, 0, 0); }
      this.ring.material.color.setHex(j.spraying ? 0x8fd0ff : 0xffffff);
    }
    if (!j.spraying || !f) return;
    const douse = window.__hoseDouse || (f.kind === 'building' ? HOSE_DOUSE_BUILDING : HOSE_DOUSE), R = window.__hoseSplash || HOSE_SPLASH;
    // A floor either way, as this always said: it was 3 m, and floors are 3.3 m apart, so it was the one floor only.
    const UP = window.__oldHose ? 3 : HOSE_FLOOR;
    let hitAny = false, near = null, nearD = Infinity;
    for (const c of f.cells.values()) {
      if (!c.burning) continue;
      const d = dist2(c.x, c.z, L.x, L.z);
      const d3 = Math.hypot(d, (c.wall || c.roof) ? c.y - y : 0);
      if (d3 < nearD) { nearD = d3; near = c; }
      // A building's window or roof: only what the water reaches up there.
      if ((c.wall || c.roof) && (Math.abs(c.y - y) > UP || d > R)) continue;
      if (d > R + 3) continue;
      const k = d < R ? 1 - 0.4 * (d / R) : 0.25;
      this._douse(c, douse * k * dt);
      hitAny = true;
    }
    // Near enough is good enough: "it was really hard to put out the fire. As it was on kind of different sides, and it didn't just go
    // out as easily as it should have." Water a little off a flame (another floor, a column along, the side of the building) still goes
    // on the nearest one within HOSE_NEAR, as water running down and across a wall would.
    if (!hitAny && near && nearD < HOSE_NEAR && !window.__oldHose) this._douse(near, douse * 0.8 * dt);
    this._sendDouse();
  }

  /**
   * Water on a cell of the fire: off its heat, and it does not catch again this frame. A multiplayer guest's fire is the host's
   * (Emergency.mirror), and what it does to its own copy the host's next update puts back: theirs goes to the host (Game._netDouse).
   */
  _douse(c, amt) {
    const em = this.game.emergency;
    if (em && em.mirror && session.active) {
      if (!this._netWater) this._netWater = new Map();
      const k = `${c.i},${c.j}`;
      this._netWater.set(k, (this._netWater.get(k) || 0) + amt);
      return;
    }
    c.heat -= amt;
    c.doused = true;
  }

  /** A guest's water so far, sent on to the host every NET_WATER_EVERY s. */
  _sendDouse() {
    const w = this._netWater, g = this.game;
    if (!w || !w.size || g.clock - (this._netWaterAt || 0) < NET_WATER_EVERY) return;
    this._netWaterAt = g.clock;
    const k = [];
    for (const [key, amt] of w) {
      const [i, j] = key.split(',');
      k.push([Number(i), j === 'b' ? 'b' : Number(j), Math.round(amt * 1000)]);
    }
    w.clear();
    session.sendEvent('douse', { k });
  }

  /** How far the water goes, m: the engine's hose, or the fire boat's monitor. */
  get reach() {
    const p = this.game.player;
    return p && p.isBoat === 'fire' && !window.__oldBoatReach ? BOAT_HOSE_MAX : HOSE_MAX;
  }

  /** Where the water leaves the engine: the cannon's nozzle. */
  _nozzle() {
    const p = this.game.player, c = this.cannon;
    if (c && c.tip) return c.tip.getWorldPosition(_tipW);
    return _tipW.set(p.position.x + p.forward.x * 2.5, p.position.y + 3.2, p.position.z + p.forward.z * 2.5);
  }

  /**
   * Where water aimed at `a` comes down: along the arc it is drawn on, the first building, wreck, roof or hillside in its way; `a`
   * itself if nothing is. { x, y, z, wall?: { nx, nz }, blocked }.
   */
  _landing(a) {
    const g = this.game, o = this._nozzle();
    const ox = o.x, oy = o.y, oz = o.z;
    const dx = a.x - ox, dz = a.z - oz;
    // As Emergency._drawFx throws it: across in tf, up and down to half a metre over the target.
    const tf = 1.4 + Math.min(1.2, Math.hypot(dx, dz) / 40);
    const vx = dx / tf, vz = dz / tf, vy = (a.y + 0.5 - oy + 4.9 * tf * tf) / tf;
    let px = ox, py = oy, pz = oz;
    for (let k = 1; k <= WATER_STEPS; k++) {
      const t = (tf * k) / WATER_STEPS;
      const x = ox + vx * t, y = oy + vy * t - 4.9 * t * t, z = oz + vz * t;
      const sx = x - px, sy = y - py, sz = z - pz, len = Math.hypot(sx, sy, sz) || 1e-6;
      const dir = { x: sx / len, y: sy / len, z: sz / len };
      let best = null;
      const h = g.world ? raycast(g.world, { x: px, y: py, z: pz }, dir, len, WATER_HITS) : null;
      if (h) best = { t: h.toi, x: h.point.x, y: h.point.y, z: h.point.z, nx: h.normal.x, ny: h.normal.y, nz: h.normal.z };
      // The burning building's own box and roof (its roof is not always solid).
      _segRay.origin.set(px, py, pz); _segRay.direction.set(dir.x, dir.y, dir.z);
      const w = this._wallHit(_segRay);
      if (w && w.t >= 0 && w.t <= len && (!best || w.t < best.t)) best = { t: w.t, x: w.x, y: w.y, z: w.z, nx: w.nx, ny: w.top ? 1 : 0, nz: w.nz };
      if (best) {
        const up = Math.abs(best.ny) > 0.6;
        return { x: best.x, y: best.y, z: best.z, wall: up ? null : { nx: best.nx, nz: best.nz }, blocked: true };
      }
      // Over a rise: it comes down on the slope. (Not the last few steps: that is where it was meant to land.)
      if (k < WATER_STEPS - 2 && g.groundAt) {
        const gy = g.groundAt(x, z);
        if (y < gy - 0.3) return { x, y: gy, z, wall: null, blocked: true };
      }
      px = x; py = y; pz = z;
    }
    return a;
  }

  /**
   * The phone's view down the water: on while you spray from a standstill near the fire (VIEW_*), and a moment after; ChaseCamera blends
   * to it and back.
   */
  _cannonView(dt, f) {
    const g = this.game, p = g.player, cam3 = g.camera3;
    if (!cam3) return;
    const touch = document.body.classList.contains('touch') || window.__cannonView;
    const near = !!(f && g.emergency.nearestBurning(p.position.x, p.position.z, VIEW_NEAR));
    const on = touch && !window.__noCannonView && this.stick && this.stick.on && near && Math.abs(p.speed) < VIEW_STILL && !p.disabled && !g.outcome;
    if (on) this._viewHold = VIEW_HOLD;
    else this._viewHold = Math.max(0, (this._viewHold || 0) - dt);
    // Moving off ends it at once.
    if (Math.abs(p.speed) >= VIEW_STILL || !near) this._viewHold = 0;
    const L = this.landing || this.aim;
    if (!(this._viewHold > 0) || !L) { cam3.cannon = null; return; }
    const o = this._nozzle();
    let dx = L.x - o.x, dz = L.z - o.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const ly = L.y ?? (g.groundAt ? g.groundAt(L.x, L.z) : 0);
    cam3.cannon = {
      pos: { x: o.x - dx * VIEW_BACK, y: o.y + VIEW_UP, z: o.z - dz * VIEW_BACK },
      // A little past and above where it lands: the flames over it in view.
      look: { x: L.x + dx * 2, y: ly + 1.5, z: L.z + dz * 2 },
    };
  }

  /**
   * Where the water goes. The mouse: the ground under the pointer, within reach (HOSE_MIN to HOSE_MAX from the engine); held, the left
   * button fires it. The phone: the HOSE stick, which fires while held and moves the aim round the engine and out and in; on first touch
   * it starts on the nearest burning square in reach.
   */
  _aimHose(dt) {
    const g = this.game, p = g.player, cam = g.camera, em = g.emergency;
    const boat = p && p.isBoat === 'fire' && !window.__oldBoatStick;
    if (boat && this.stick && this.stick.on) { this._aimBoat(dt, p, em, cam); return; }
    if (boat && this.aimRel && this.touchAimed && this.aim) { this.spraying = false; return; }
    if (this.stick && this.stick.on) {
      // A new touch starts on the nearest burning square in reach, unless the aim is already on the fire.
      // Only the first time: once it has been put somewhere it is picked up from there, "once you let go, it shouldn't auto go back
      // to the same position". (`window.__oldHoseStick`: to the nearest flame on every touch.)
      if ((this._snap && (window.__oldHoseStick || !this.aimRel)) || !this.aimRel) {
        this._snap = false;
        const c = em && em.fire && em.nearestBurning(p.position.x, p.position.z, this.reach);
        const onIt = this.aimRel && em && em.fire && (() => { const a = this._fromRel(this.aimRel); return !!em.nearestBurning(a.x, a.z, 8); })();
        if (c && !onIt) this.aimRel = this._toRel(c.x, c.z);
        else if (!this.aimRel) this.aimRel = { yaw: 0, range: 18 };
      }
      this._snap = false;
      const sx = this.stick.x, sy = this.stick.y;
      if (window.__oldHoseStick) {
        this.aimRel.yaw += Math.sign(sx) * sx * sx * STICK_TURN * dt;
        this.aimRel.range = Math.max(HOSE_MIN, Math.min(this.reach, this.aimRel.range - Math.sign(sy) * sy * sy * STICK_REACH * dt));
      } else if (sx || sy) {
        // The way you push it on the screen: up is away from you, right is to the right. "The sensitivity is too high ... the left-right
        // is the one-way round ... if you move the joystick up, the fire hose trajectory should go further away, not closer." It turned
        // round the engine and in and out from it, which from behind the engine's side was sideways and backwards.
        const a = this._fromRel(this.aimRel), f = cam.getWorldDirection(this._camF || (this._camF = new THREE.Vector3()));
        const fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl;
        const k = STICK_PACE * dt, mx = Math.sign(sx) * sx * sx * k, my = -Math.sign(sy) * sy * sy * k;
        let x = a.x + fx * my - fz * mx, z = a.z + fz * my + fx * mx;
        let dx = x - p.position.x, dz = z - p.position.z;
        const d = Math.hypot(dx, dz) || 1, cl = Math.max(HOSE_MIN, Math.min(this.reach, d));
        x = p.position.x + (dx / d) * cl; z = p.position.z + (dz / d) * cl;
        this.aimRel = this._toRel(x, z);
      }
      this.aim = this._raise(this._fromRel(this.aimRel));
      this.spraying = true;
      return;
    }
    if (this.aimRel && this.touchAimed) {
      // The stick let go: the aim stays where it was put, turning with the engine, and the water stops.
      this.aim = this._raise(this._fromRel(this.aimRel));
      this.spraying = false;
      return;
    }
    if (!this.mouse || !cam) { this.spraying = false; return; }
    this._ndc.set(this.mouse.x, this.mouse.y);
    this._ray.setFromCamera(this._ndc, cam);
    const hit = this._ground(this._ray.ray);
    if (!hit) { this.spraying = false; return; }
    let dx = hit.x - p.position.x, dz = hit.z - p.position.z;
    const d = Math.hypot(dx, dz) || 1;
    // The pointer on the burning building, in reach: the water where it points, up the front.
    if (this._hitWall && d <= this.reach) {
      this.aim = { x: hit.x, z: hit.z, y: hit.y, wall: this._hitWall };
      this.spraying = this.mouseDown;
      return;
    }
    // On its roof: the water there. "The roofs of buildings aren't actually properly counted as solid ... when I tried to put my
    // marker up on the roof to say where to spray, it just went straight through." It hit the roof and was then put down at the
    // ground below it, or on the lowest window still burning, never the roof (`window.__oldRoofAim`).
    if (this._hitRoof && d <= this.reach && !window.__oldRoofAim) {
      this.aim = { x: hit.x, z: hit.z, y: hit.y };
      this.spraying = this.mouseDown;
      return;
    }
    const r = Math.max(HOSE_MIN, Math.min(this.reach, d));
    dx *= r / d; dz *= r / d;
    this.aim = this._raise({ x: p.position.x + dx, z: p.position.z + dz });
    this.spraying = this.mouseDown;
  }

  /**
   * The HOSE stick on the fire boat: "the fireboat on phone control is really hard for the hose to control". Aiming by hand from a
   * boat that turns and bobs, at a fire 100 m off, the aim swung with every turn of the boat. Now held and not pushed, the water goes
   * to the flames themselves (nearest the aim, else nearest the boat), and follows them as they go out; pushed, it moves as you push,
   * faster for the longer reach; kept where it is on the ground, not turned with the boat. (`window.__oldBoatStick`.)
   */
  _aimBoat(dt, p, em, cam) {
    const s = this.stick, pushed = Math.hypot(s.x, s.y) > 0.2;
    let a = this.aim || { x: p.position.x + p.forward.x * 25, z: p.position.z + p.forward.z * 25 };
    let lock = null;
    if (pushed) {
      const f = cam.getWorldDirection(this._camF || (this._camF = new THREE.Vector3()));
      const fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl, k = STICK_PACE * 1.8 * dt;
      const mx = Math.sign(s.x) * s.x * s.x * k, my = -Math.sign(s.y) * s.y * s.y * k;
      a = { x: a.x + fx * my - fz * mx, z: a.z + fz * my + fx * mx };
    } else if (em && em.fire) {
      lock = em.nearestBurning(a.x, a.z, BOAT_LOCK) || em.nearestBurning(p.position.x, p.position.z, this.reach);
      if (lock && Math.hypot(lock.x - p.position.x, lock.z - p.position.z) > this.reach) lock = null;
    }
    if (lock) {
      this.aim = { x: lock.x, z: lock.z, y: lock.y || (this.game.groundAt ? this.game.groundAt(lock.x, lock.z) : 0) };
    } else {
      const dx = a.x - p.position.x, dz = a.z - p.position.z, d = Math.hypot(dx, dz) || 1, r = Math.max(HOSE_MIN, Math.min(this.reach, d));
      this.aim = this._raise({ x: p.position.x + (dx / d) * r, z: p.position.z + (dz / d) * r });
    }
    this.aimRel = this._toRel(this.aim.x, this.aim.z);
    this.spraying = true;
  }

  /**
   * Aimed at the ground by a burning building: up to the lowest window (or roof) still burning within the splash, as a hose on the
   * ground would be put. Else the ground.
   */
  _raise(a) {
    const g = this.game, f = g.emergency && g.emergency.fire;
    a.y = g.groundAt ? g.groundAt(a.x, a.z) : 0;
    if (!f || f.kind !== 'building') return a;
    let low = null;
    for (const c of f.cells.values()) {
      if (!c.burning || !(c.wall || c.roof)) continue;
      if (dist2(c.x, c.z, a.x, a.z) > HOSE_SPLASH) continue;
      if (!low || c.y < low.y) low = c;
    }
    if (low) { a.y = low.y; if (low.wall) a.wall = { nx: low.nx, nz: low.nz }; }
    return a;
  }

  /** Where a ray meets the burning building's box, or the roof on top of it, if it does: { t, x, y, z, nx, nz, top }. */
  _wallHit(ray) {
    const f = this.game.emergency && this.game.emergency.fire, B = f && f.bld;
    if (!B) return null;
    const c = Math.cos(B.yaw), s = Math.sin(B.yaw), o = ray.origin, d = ray.direction;
    const ox = o.x - B.x, oz = o.z - B.z;
    const lo = [ox * c - oz * s, o.y, ox * s + oz * c], ld = [d.x * c - d.z * s, d.y, d.x * s + d.z * c];
    const bottom = (f.ground ?? 0) - 3;
    /** The ray through a box from y0 to y1: where it goes in and out, and the face it goes in by. */
    const slab = (y1) => {
      const lo3 = [-B.hx, bottom, -B.hz], hi3 = [B.hx, y1, B.hz];
      let t0 = 0, t1 = 1e9, axis = -1, sign = 0;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(ld[k]) < 1e-9) { if (lo[k] < lo3[k] || lo[k] > hi3[k]) return null; continue; }
        let ta = (lo3[k] - lo[k]) / ld[k], tb = (hi3[k] - lo[k]) / ld[k], sg = -1;
        if (ta > tb) { const q = ta; ta = tb; tb = q; sg = 1; }
        if (ta > t0) { t0 = ta; axis = k; sign = sg; }
        t1 = Math.min(t1, tb);
        if (t0 > t1) return null;
      }
      return axis < 0 ? null : { t0, t1, axis, sign };
    };
    const at = (t, nx, nz, top) => ({ t, x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t, nx, nz, top });
    // The roof over the box (_roofOf): a ridge, sloping down to the box's top either side. A pitched roof stood above the box, and
    // the pointer on it went through to the ground behind: "the roofs of buildings aren't actually properly counted as solid".
    const R = window.__oldRoofAim ? null : this._roofOf(f);
    if (R && R.ridge > B.top + 0.2) {
      const e = slab(R.ridge);
      if (e) {
        const half = R.axis === 0 ? B.hx : B.hz;
        for (let t = e.t0; t <= e.t1; t += 0.15) {
          const ly = lo[1] + ld[1] * t, u = Math.abs(R.axis === 0 ? lo[0] + ld[0] * t : lo[2] + ld[2] * t);
          if (ly <= B.top) break;                       // under the eaves: the box's own faces, below
          if (ly <= Math.max(B.top, R.ridge - R.slope * Math.min(u, half))) return at(t, 0, 0, true);
        }
      }
    }
    const h = slab(B.top);
    if (!h) return null;
    // The face's outward normal, back into the world.
    const ln = [0, 0, 0];
    ln[h.axis] = h.sign;
    return at(h.t0, ln[0] * c + ln[2] * s, -ln[0] * s + ln[2] * c, h.axis === 1);
  }

  /**
   * The burning building's roof, felt for with three rays down onto the town's meshes, one a frame: the ridge's height, which way
   * across it slopes (0: along the building's x, 2: its z), and how steeply, m a m. Null until measured, or with no roof above the box.
   */
  _roofOf(f) {
    const B = f.bld;
    if (this._roof && this._roof.f === f) return this._roof.done ? this._roof : null;
    if (!this._roof || this._roof.f !== f) {
      const meshes = [];
      this.game.scene.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || !o.visible || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const bb = _bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (bb.min.x < B.x + 8 && bb.max.x > B.x - 8 && bb.min.z < B.z + 8 && bb.max.z > B.z - 8 && bb.max.y > B.top - 1) meshes.push(o);
      });
      this._roof = { f, meshes, h: [], done: false };
      return null;
    }
    return null;
  }

  /** One of the roof's rays this frame, if it is still being measured. */
  _feelRoof() {
    const r = this._roof, f = this.game.emergency && this.game.emergency.fire;
    if (!r || r.done || r.f !== f || !f || !f.bld) return;
    const B = f.bld, c = Math.cos(B.yaw), s = Math.sin(B.yaw);
    const k = r.h.length, lx = k === 1 ? B.hx * 0.7 : 0, lz = k === 2 ? B.hz * 0.7 : 0;
    const x = B.x + lx * c + lz * s, z = B.z - lx * s + lz * c;
    this._down = this._down || new THREE.Raycaster();
    this._down.set(_v3.set(x, B.top + 25, z), _dn);
    const hit = this._down.intersectObjects(r.meshes, false)[0];
    r.h.push(hit ? hit.point.y : B.top);
    if (r.h.length < 3) return;
    const [hc, hx, hz] = r.h;
    // It falls away across the ridge, not along it.
    const axis = hx < hz ? 0 : 2, fall = hc - Math.min(hx, hz), across = (axis === 0 ? B.hx : B.hz) * 0.7;
    Object.assign(r, { done: true, meshes: null, ridge: Math.min(hc, B.top + 8), axis, slope: Math.max(0, fall / across) });
  }

  /**
   * Where a ray from the camera meets the ground: stepped along it a metre and a half at a time, then halved down to the crossing. A flat
   * plane at the engine's height put the water 9 m off a fire down a bank.
   */
  _ground(ray) {
    const g = this.game, o = ray.origin, d = ray.direction;
    const below = (t) => o.y + d.y * t <= (g.groundAt ? g.groundAt(o.x + d.x * t, o.z + d.z * t) : 0);
    let a = 0, b = -1;
    for (let t = 1.5; t < 220; t += 1.5) { if (below(t)) { b = t; break; } a = t; }
    // The burning building in the way: the water onto it.
    const w = this._wallHit(ray);
    this._hitWall = null;
    this._hitRoof = false;
    if (w && (b < 0 || w.t < b)) {
      this._hitWall = w.top ? null : { nx: w.nx, nz: w.nz };
      this._hitRoof = !!w.top;
      return this._hit.set(w.x, w.y, w.z);
    }
    if (b < 0) {
      // Above the skyline: as far as it can reach, that way.
      if (d.y >= 0) return this._hit.set(o.x + d.x * 400, 0, o.z + d.z * 400);
      return null;
    }
    for (let k = 0; k < 8; k++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
    return this._hit.set(o.x + d.x * b, o.y + d.y * b, o.z + d.z * b);
  }

  /** A point as turn from the engine's nose and distance, and back: so a phone's aim stays put relative to the engine. */
  _toRel(x, z) {
    const p = this.game.player, dx = x - p.position.x, dz = z - p.position.z;
    const yaw = Math.atan2(dx, dz) - Math.atan2(p.forward.x, p.forward.z);
    return { yaw, range: Math.max(HOSE_MIN, Math.min(this.reach, Math.hypot(dx, dz))) };
  }

  _fromRel(r) {
    const p = this.game.player, a = Math.atan2(p.forward.x, p.forward.z) + r.yaw;
    return { x: p.position.x + Math.sin(a) * r.range, z: p.position.z + Math.cos(a) * r.range };
  }

  _wireHose() {
    const g = this.game;
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
    this.mouse = null;
    this.mouseDown = false;
    const el = g.renderer && g.renderer.domElement;
    if (el) {
      el.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const r = el.getBoundingClientRect();
        this.mouse = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
        this.touchAimed = false;
      });
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        const r = el.getBoundingClientRect();
        this.mouse = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
        this.mouseDown = true;
        this.touchAimed = false;
      });
    }
    window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch' && e.button === 0) this.mouseDown = false; });
    window.addEventListener('blur', () => { this.mouseDown = false; });
    // Where the water lands.
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.6, 2.1, 32), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 6;
    ring.visible = false;
    g.scene.add(ring);
    this.ring = ring;
    // The phone's stick: right-hand side, above the pedals. Only drawn on a touch screen (body.touch, core/touch.js).
    const box = document.createElement('div');
    box.id = 'hosestick';
    box.innerHTML = '<div class="knob"></div><span>HOSE</span>';
    // Just left of the pedals, level with them: the right edge above them is the map, the panel and SIRENS.
    box.style.cssText = `position:fixed;right:calc(236px + env(safe-area-inset-right, 0px));bottom:calc(22px + env(safe-area-inset-bottom, 0px));width:108px;height:108px;border-radius:50%;
      background:rgba(20,60,110,.35);border:2px solid rgba(143,208,255,.75);touch-action:none;z-index:30;display:none;
      align-items:center;justify-content:center;user-select:none;-webkit-user-select:none;`;
    const knob = box.querySelector('.knob');
    knob.style.cssText = 'position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(143,208,255,.85);pointer-events:none;';
    const label = box.querySelector('span');
    label.style.cssText = 'position:absolute;top:-17px;width:100%;text-align:center;font:600 11px system-ui,sans-serif;letter-spacing:2px;color:#cfe8ff;pointer-events:none;';
    document.body.appendChild(box);
    this.stick = { el: box, knob, on: false, id: null, x: 0, y: 0, cx: 0, cy: 0 };
    const s = this.stick;
    const move = (e) => {
      const R = 46;
      let dx = e.clientX - s.cx, dy = e.clientY - s.cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      s.x = Math.abs(dx / R) < 0.08 ? 0 : dx / R;
      s.y = Math.abs(dy / R) < 0.08 ? 0 : dy / R;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    box.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = box.getBoundingClientRect();
      s.cx = r.left + r.width / 2; s.cy = r.top + r.height / 2;
      s.on = true; s.id = e.pointerId;
      this.touchAimed = true;
      this._snap = true;
      try { box.setPointerCapture(e.pointerId); } catch (err) { /* old browser */ }
      move(e);
    });
    box.addEventListener('pointermove', (e) => { if (s.on && e.pointerId === s.id) { e.preventDefault(); e.stopPropagation(); move(e); } });
    const up = (e) => {
      if (e.pointerId !== s.id) return;
      s.on = false; s.id = null; s.x = 0; s.y = 0;
      knob.style.transform = '';
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  }

  // ------------------------------------------------------------------ ambulance

  /** A building fire with someone trapped (Emergency._standby): wait up the road till it is out, then take them. */
  fireCall(tr) {
    const c = { kind: 'fire', tr, at: { x: tr.door.x, y: 0, z: tr.door.z }, stage: tr.stage, cars: [], state: 'standby', t: 0, made: false };
    // A plane or a train: before the call you are on, unless you have someone aboard already. "Whatever any ambulance ... is doing, just
    // cancel it and send everything there." (The crash you were going to waits, next after this.)
    if (this.call && tr.train && this.call.state !== 'hospital') {
      this.queue.unshift(this.call);
      this.call = null;
    }
    if (this.call) this.queue.push(c);
    else this._start(c);
  }

  /** That fire out: in to the door for them, and now their time runs. */
  fireOut(tr) {
    const c = [this.call, ...this.queue].find((o) => o && o.tr === tr);
    if (!c) return;
    if (c === this.call) this._go(c);
    else c.out = true;
  }

  /** Off to them: their time starts. */
  _go(c) {
    const g = this.game;
    c.state = 'going';
    c.max = c.life = this._lifeFor(c.at);
    if (g.hud) {
      g.hud.setNav(c.at.x, c.at.z);
      if (c.kind === 'fire') g.hud.toast('Fire out · go in and get them', 'good');
    }
  }

  /** How long the casualty has: there from here, and on to the hospital. */
  _lifeFor(at) {
    const g = this.game, p = g.player.position, b = g.emergency && g.emergency.ambulanceBay;
    const d = dist2(p.x, p.z, at.x, at.z) + (b ? dist2(at.x, at.z, b.x, b.z) : 0);
    return window.__lifeTime || (d * ROUTE_BENDS) / AMB_PACE + LOAD_TIME + UNLOAD_TIME + LIFE_SPARE;
  }

  /** A hurt driver of your own making (Emergency.callEMS): your call, now or after the one you are on. */
  emsCall(at, forV, who = 'public', unit = null) {
    const c = { at: { x: at.x, y: at.y, z: at.z }, cars: forV ? [forV] : [], state: 'going', t: 0, made: false, who, unit };
    if (this.call || this.offered) this.queue.push(c);
    else if (this.game.daily) this._start(c);
    else this._offer(c);
    return true;
  }

  _start(c, said = false) {
    const g = this.game;
    this.call = c;
    const road = g.roadName(c.at);
    if (c.kind === 'fire') {
      if (g.hud) {
        if (c.tr.plane) g.hud.notice('MAJOR INCIDENT', `Plane down ${road}, people trapped. Wait up the road till the fire crews have it out.`, 9);
        else if (c.tr.train) g.hud.notice('MAJOR INCIDENT', `Train crash ${road}, people trapped. Wait up the road till the fire crews have it out.`, 9);
        else g.hud.notice('FIRE', `Building fire ${road}, someone trapped. Wait up the road till the fire crews have it out.`, 7);
        g.hud.setNav(c.stage.x, c.stage.z);
      }
      if (c.out || c.tr.state === 'safe') this._go(c);
      return;
    }
    c.max = c.life = this._lifeFor(c.at);
    // The line Control always says for a crash, so the voice pack has it (tools/voice/build.py).
    if (!said) this._sayCall(c, road);
    if (g.hud) {
      g.hud.notice('CRASH', `Serious collision ${road}. Get there, lights on.`, 7);
      g.hud.setNav(c.at.x, c.at.z);
    }
  }

  /** The daily challenge's crash: the same place for everyone (the day's numbers). */
  dailyCall(rng) {
    const c = this._makeCrash(rng);
    if (c) this._start(c);
    return !!c;
  }

  /** Two cars, one into the other's side, on a road out of sight: the crash scene. Null if nowhere would do. */
  _makeCrash(rng = Math.random) {
    const g = this.game, gr = g.graph, p = g.player, t = g.traffic;
    if (!t) return null;
    for (let k = 0; k < 40; k++) {
      const e = gr.edges[Math.floor(rng() * gr.edges.length)];
      if (!e || e.dead || e.cut || e.elevated || e.kind === 'alley' || e.kind === 'track' || e.kind === 'ramp' || e.width < 7 || e.length < 50) continue;
      const along = 20 + rng() * (e.length - 40);
      const q = gr.pointAt(e, along);
      const d = dist2(q.x, q.z, p.position.x, p.position.z);
      if (d < CRASH_FROM[0] || d > CRASH_FROM[1]) continue;
      if (g.seenByAnyone({ x: q.x, y: 0, z: q.z })) continue;
      if (g.landmarks && g.landmarks.covers && g.landmarks.covers(q.x, q.z, 10)) continue;
      // Nothing else there.
      if (g.vehicles.some((v) => !v.removed && dist2(v.position.x, v.position.z, q.x, q.z) < 16)) continue;
      const h = Math.atan2(q.tx, q.tz), nx = -q.tz, nz = q.tx;
      const kinds = ['hatchback', 'estate', 'civsuv'];
      // "Can you make it so it's not always looks exactly the same as the car crash? Have different variations." The daily's (its own
      // numbers, `rng`) stays the old one, so today's is where it was.
      const layout = rng === Math.random && !window.__oneCrash ? (window.__crashLayout || CRASH_LAYOUTS[Math.floor(Math.random() * CRASH_LAYOUTS.length)]) : 'tbone';
      const put = (along, side, turn) => {
        const x = q.x + q.tx * along + nx * e.width * side, z = q.z + q.tz * along + nz * e.width * side;
        return t.place({ x, y: g.groundAt(x, z) + 1, z }, h + turn, kinds[Math.floor(rng() * 3)]);
      };
      let parts;
      if (layout === 'headon') parts = [[0, 0.14, 0.3], [5.3, 0.0, Math.PI + 0.45]];
      else if (layout === 'rearend') parts = [[0, 0.2, 0.12], [5.0, 0.22, -0.18], ...(Math.random() < 0.5 ? [[10.2, 0.18, 0.3]] : [])];
      else if (layout === 'kerb') parts = [[0, 0.34, 1.05]];
      // The old one: the other a car's length on, nose into the first's side, turned across the road.
      else parts = [[0, 0.2, 0.25], [4.6, 0.2 - 1.1 / e.width, Math.PI * 0.62]];
      const a = put(...parts[0]);
      if (!a) continue;
      const cars = [a, ...parts.slice(1).map((o) => put(...o))].filter(Boolean);
      for (const c of cars) {
        const v = c.v;
        v.setVelocity({ x: 0, y: 0, z: 0 });
        v.damage = Math.max(v.damage || 0, 0.78);
        v.smoking = true;
        v.injured = true;
        v.treated = false;
        v._injuredAt = g.clock;
        v.hazards = true;
        // A multiplayer guest's traffic is not run here, so nothing else would hold it; and its colour goes with it (netScene).
        if (session.active && !session.isHost) { v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 }); v.colourKey = c.id; }
      }
      const police = this._scenePolice(q, e, h, nx, nz, rng);
      // Now and then alight: "sometimes it's on fire, sometimes it's not. And obviously that means that the ambulance sometimes has to
      // wait for the fire engine to put it out." (Emergency.startCarFire; not the daily's.)
      const em = g.emergency;
      const alight = rng === Math.random && em && !em.fire && Math.random() < (window.__carFireShare ?? CAR_FIRE_SHARE) && em.startCarFire(cars.map((c) => c.v));
      return { at: { x: q.x, y: g.groundAt(q.x, q.z), z: q.z }, cars: cars.map((c) => c.v), police, state: 'going', t: 0, made: true, layout, alight: !!alight };
    }
    return null;
  }

  /**
   * "There should be either like 1 or 2 police cars already at the scene. That spawned in with the crash." One behind the wrecks and,
   * half the time, one past them on the other side, each turned a little across its lane with its lights going, stopped. Taken away
   * with the wrecks, when nobody is looking, once the casualty is seen to.
   */
  _scenePolice(q, e, h, nx, nz, rng) {
    const g = this.game, out = [];
    const spots = [[-13, e.width * 0.18, h + 0.3], [15, -e.width * 0.18, h + Math.PI - 0.3]];
    const n = rng() < 0.5 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const [along, side, heading] = spots[i];
      const x = q.x + q.tx * along + nx * side, z = q.z + q.tz * along + nz * side;
      if (g.vehicles.some((v) => !v.removed && dist2(v.position.x, v.position.z, x, z) < 4.5)) continue;
      const v = g.createVehicle('patrol', 'patrol', { x, y: g.groundAt(x, z) + 0.95, z }, heading, { police: true, spawn: true });
      if (!v) continue;
      v.onCall = true;
      v.lampPhase = rng();
      v.setVelocity({ x: 0, y: 0, z: 0 });
      v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      out.push(v);
    }
    this.police = (this.police || []).concat(out);
    return out;
  }

  /**
   * What everybody else in a multiplayer game is to be shown of this scene (Game._netScene): the police at it, and a guest's wrecks (the
   * host's are its traffic's, sent as that). They were on the ambulance's own screen only: to anybody else it had stopped at nothing.
   */
  netScene() {
    const out = (this.police || []).filter((v) => v && !v.removed);
    if (!session.isHost && this.game.traffic) for (const c of this.game.traffic.cars) if (c.v && !c.v.removed) out.push(c.v);
    return out;
  }

  // ------------------------------------------------------------------ take it, or pass it on

  /**
   * "There should be an option to take the call or just give it to another ambulance. Yeah, so if you give it to another ambulance,
   * it goes there and everything." Offered on screen with two buttons (T, G); the casualty's time runs from when it is taken.
   */
  _offer(c) {
    const g = this.game;
    this.offered = { c, t: 0 };
    if (c.kind !== 'fireOffer') this.calls = (this.calls || 0) + 1;
    const road = g.roadName(c.at);
    const p = g.player.position, m = Math.round(dist2(p.x, p.z, c.at.x, c.at.z) / 10) * 10;
    let el = document.getElementById('calloffer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'calloffer';
      el.style.cssText = `position:fixed;left:50%;top:24%;transform:translateX(-50%);z-index:46;pointer-events:auto;text-align:center;
        width:min(420px,90vw);padding:14px 16px 16px;border-radius:14px;background:rgba(10,14,20,.92);border:1px solid rgba(60,200,255,.5);
        border-top:4px solid #3cc8ff;box-shadow:0 12px 34px rgba(0,0,0,.6);color:#e8eef5;font:14px/1.4 system-ui,"Segoe UI",sans-serif;`;
      el.innerHTML = `<div style="font-weight:800;letter-spacing:3px;color:#7fd8ff;font-size:13px">NEW CALL</div>
        <div class="what" style="margin:6px 0 2px;font-size:16px;font-weight:700"></div><div class="dist" style="margin:4px 0 2px;font-size:26px;font-weight:800;letter-spacing:1px"></div><div class="far" style="color:#9fb0c2;font-size:12px"></div>
        <div style="display:flex;gap:10px;margin-top:12px">
          <button type="button" class="take" style="flex:1;padding:12px 8px;border:0;border-radius:10px;cursor:pointer;font:800 14px system-ui,sans-serif;letter-spacing:1.5px;color:#03190c;background:#2ccf7c">TAKE IT <small>(T)</small></button>
          <button type="button" class="pass" style="flex:1;padding:12px 8px;border:1px solid rgba(255,255,255,.25);border-radius:10px;cursor:pointer;font:800 14px system-ui,sans-serif;letter-spacing:1.5px;color:#e8eef5;background:rgba(255,255,255,.08)">PASS IT ON <small>(G)</small></button>
        </div><div class="left" style="height:3px;margin-top:12px;border-radius:2px;background:#3cc8ff;transform-origin:left"></div>`;
      document.body.appendChild(el);
      el.querySelector('.take').addEventListener('click', () => this._decide(true));
      el.querySelector('.pass').addEventListener('click', () => this._decide(false));
    }
    const touch = document.body.classList.contains('touch');
    for (const s of el.querySelectorAll('small')) s.style.display = touch ? 'none' : '';
    const pass = el.querySelector('.pass');
    // How far, big: "Have a little thing showing how far away it is. Because obviously if it's really far away, you just send it to
    // another unit." It was there, in the small grey line under the call. Coloured by how far: under 600 m green, over 1.5 km red.
    const dEl = el.querySelector('.dist');
    dEl.textContent = m >= 1000 ? `${(m / 1000).toFixed(1)} km away` : `${m} m away`;
    dEl.style.color = m < 600 ? '#4fe08f' : m < 1500 ? '#ffd166' : '#ff6b6b';
    if (c.kind === 'fireOffer') {
      // "There's no option to give the fire to another fire engine." And "occasionally ... another fire ... they're not ready to take
      // the fire yet because they're still dealing with the other fire": with no engine back at the station, it is yours.
      const free = g.emergency ? g.emergency.freeEngines().length : 0;
      el.querySelector('.what').textContent = `${fireName(g, c.f)} ${road}${c.f.trapped ? ', someone trapped' : ''}`;
      el.querySelector('.far').textContent = free ? 'Take it yourself, or send another engine'
        : `The other engines are still out at the last one`;
      pass.disabled = !free;
      pass.style.opacity = free ? '' : '0.35';
    } else {
      el.querySelector('.what').textContent = c.alight ? `Collision, car on fire ${road}` : `Serious collision ${road}`;
      // A guest has no other ambulances to send (the host's are the host's).
      const alone = !!(g.emergency && g.emergency.mirror);
      el.querySelector('.far').textContent = alone ? 'You are the nearest ambulance' : `One of the other ambulances can go instead`;
      pass.disabled = alone;
      pass.style.opacity = alone ? '0.35' : '';
    }
    el.style.display = 'block';
    if (c.kind === 'fireOffer') return;
    this._sayCall(c, road);
  }

  /**
   * The radio for a crash: a police car's said as an officer hurt, by that car's crew, not "a member of the public" ("it said, a
   * member of the public has been injured ... so it shouldn't have said member of the public"). The same lines as Emergency.callEMS.
   */
  _sayCall(c, road) {
    const g = this.game, u = c.unit && c.unit.callsign ? c.unit : null;
    // Alight (Emergency.startCarFire): said as a fire as well. "The voice line for there's a car on fire thing. It's like it just says
    // that there's a serious collision. Ambulance is on its way ... It doesn't say about the fire in any way."
    if (c.alight && !window.__oldCarFireCall) {
      g.say('emsCarFire', [
        (x) => `Control, all units, a collision ${x.road}, and a car is on fire. Fire and ambulance are on their way.`,
        (x) => `Control, all units, vehicle fire after a collision ${x.road}. Fire crews and an ambulance are on their way.`,
      ], { road }, true, { every: 1, final: true });
      return;
    }
    if (c.who === 'officer' && !window.__oldCallAt) {
      if (u) g.say('emsOfficer', [
        (x) => `${x.cs}, officer injured ${x.road}. We need EMS here now.`,
        (x) => `${x.cs}, officer down ${x.road}. Requesting an ambulance urgently.`,
      ], { cs: u.callsign, road }, true, { every: 1, final: true });
      else g.say('emsControl', [
        (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
      ], { road }, true, { every: 1, final: true });
      return;
    }
    g.say('emsControl', [
      (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
      (x) => `Control, all units, a member of the public injured ${x.road}. EMS have been called.`,
    ], { road }, true, { every: 1, final: true });
  }

  _offerTick(dt) {
    const o = this.offered, i = this.game.input;
    o.t += dt;
    const el = document.getElementById('calloffer');
    if (el) el.querySelector('.left').style.transform = `scaleX(${Math.max(0, 1 - o.t / OFFER_FOR).toFixed(3)})`;
    if (i && i.tapped && i.tapped('KeyT')) this._decide(true);
    else if (i && i.tapped && i.tapped('KeyG')) this._decide(false);
    else if (o.t >= OFFER_FOR) this._decide(false);
  }

  _closeOffer() {
    this.offered = null;
    const el = document.getElementById('calloffer');
    if (el) el.style.display = 'none';
  }

  _decide(take) {
    const o = this.offered;
    if (!o) return;
    this._closeOffer();
    const g = this.game, c = o.c, em = g.emergency;
    if (c.kind === 'fireOffer') { this._decideFire(c.f, take); return; }
    const a = !take && em && em._freeAmbulance();
    if (take || !a) {
      if (!take && g.hud) g.hud.toast('No other ambulance free · this one is yours', 'warn');
      this._start(c, true);
      return;
    }
    // The other ambulance goes, lights and siren, waits while they are put in the back, and brings them in; the scene is cleared after.
    a.send({ x: c.at.x, y: c.at.y, z: c.at.z }, PASSED_WAIT);
    const left = [...c.cars, ...(c.police || [])];
    a.onDone = () => {
      for (const v of c.cars) if (v) v.treated = true;
      this.wrecks.push(...left.filter((v) => v && !v.removed));
    };
    this.nextCall = CALL_EVERY[0] + Math.random() * (CALL_EVERY[1] - CALL_EVERY[0]);
    if (g.hud) g.hud.toast('Passed on · another ambulance is going', 'good');
  }

  /**
   * A fire called in, in your fire engine's game: offered as the ambulance's crashes are (_offer). "Even if you take the call, one other
   * fire engine should still come with you to help. And if you give the call to another fire engine, then both of them go off."
   */
  offerFire(f) {
    if (this.kind !== 'fireengine' || this.game.outcome) return;
    if (this.offered) this._decide(false);
    this._offer({ kind: 'fireOffer', f, at: { x: f.x, y: 0, z: f.z } });
  }

  _decideFire(f, take) {
    const g = this.game, em = g.emergency;
    if (!em || em.fire !== f) return;
    const free = em.freeEngines().length;
    if (take || !free) {
      // Yours, and one of the others with you (if one is back at the station), going now.
      this._mine = f;
      // Their time from now, all of it.
      if (f.trapped && f.trapped.max) f.trapped.left = f.trapped.max;
      // You alone: "if I choose to take the job and I'm the fire person, then only me go." (One more went with you; `window.__allEngines`.)
      const sent = window.__allEngines ? em.dispatchEngines(1) : 0;
      if (g.hud) g.hud.toast(!take ? 'No other engine free · this one is yours' : sent ? 'Taken · one more engine is coming with you' : 'Taken · it is yours', take ? 'good' : 'warn');
      return;
    }
    // Both (or whichever is back) go; you stay free.
    this._passed = f;
    // One of them, the nearest: "only ever send one fire engine at a time".
    const n = em.dispatchEngines(window.__allEngines ? 2 : 1);
    if (g.hud) { g.hud.clearNav(); g.hud.toast(`Passed on · ${n > 1 ? 'the other two engines are' : 'another engine is'} going`, 'good'); }
  }

  _ambulance(dt) {
    const g = this.game, p = g.player, em = g.emergency;
    if (!this.call) {
      if (this.offered) { this._offerTick(dt); return; }
      if (this.queue.length) { const q = this.queue.shift(); if (q.kind === 'fire' || g.daily) this._start(q); else this._offer(q); return; }
      // The daily challenge's one call is its own (dailyCall).
      if (g.daily) return;
      this.nextCall -= dt;
      if (this.nextCall <= 0) {
        const c = this._makeCrash();
        if (c) this._offer(c);
        else this.nextCall = 5;
      }
      return;
    }
    const c = this.call;
    const still = p.speed < STILL;
    // Their time, from the call (a fire's, from when it is out); and knocks with them on board.
    const dmg = p.damage || 0, hit = dmg - (this._lastDmg ?? dmg);
    this._lastDmg = dmg;
    if (c.max && !g.outcome) {
      c.life -= dt;
      if (c.state === 'hospital' && hit > 0.002) {
        const lost = hit >= JOLT_KILL ? c.life : Math.min(c.life, hit * JOLT_LOSS * c.max);
        c.life -= lost;
        // "It shouldn't say -7 ... it suddenly looks like it's 7 seconds left for a second ... the bar should go and ... have a little
        // like decreased sound ... and just go to the new number of seconds." The bar slides down (_gauge) and this, once a knock.
        if (!window.__oldJolt && g.audio && g.audio.timeLost && g.clock - (this._joltAt ?? -9) > 0.5) g.audio.timeLost();
        this._joltAt = g.clock;
        this._joltLost = lost;
        if (g.hud && g.clock - (this._joltSaid || -9) > 1.5) { this._joltSaid = g.clock; g.hud.toast(hit >= JOLT_KILL ? 'You crashed with the patient on board' : 'Careful · the patient felt that', 'warn'); }
      }
      if (c.life <= 0) {
        c.life = 0;
        this._lose('PATIENT LOST', `${hit >= JOLT_KILL ? 'You crashed with them on board' : 'They did not reach the hospital in time'} &nbsp;·&nbsp; Patients brought in <b>${this.done}</b>`);
        return;
      }
    }
    if (c.state === 'standby') return;
    if (c.state === 'going') {
      // The casualty's car, if it is still there; else the spot.
      const v = c.cars.find((o) => o && !o.removed);
      const at = v ? v.position : c.at;
      if (dist2(p.position.x, p.position.z, at.x, at.z) - (p.spec.dims.l * 0.5) < SCENE_NEAR && still) { c.state = 'loading'; c.t = 0; }
      return;
    }
    if (c.state === 'loading') {
      const v = c.cars.find((o) => o && !o.removed);
      const at = v ? v.position : c.at;
      const near = dist2(p.position.x, p.position.z, at.x, at.z) - (p.spec.dims.l * 0.5) < SCENE_NEAR + 4;
      if (!near) { c.state = 'going'; if (g.hud) g.hud.toast('Go back · they are not loaded yet', 'warn'); return; }
      // The car alight: not till the fire crews have it out.
      if (em && em.carAlight(at)) {
        if (g.hud && g.clock - (this._fireWaitSaid ?? -99) > 12) { this._fireWaitSaid = g.clock; g.hud.toast('Car on fire · wait for the fire crews', 'warn'); }
        return;
      }
      if (still) c.t += dt;
      if (c.t >= LOAD_TIME) {
        c.state = 'hospital';
        c.t = 0;
        // Seen to: a car of the traffic's let go (Traffic: hurt), a crash scene's wrecks taken away when nobody is looking.
        // The car stays where it is and goes when nobody is looking, yours too: let go, its driver now in the back of the
        // ambulance, it drove off.
        for (const o of c.cars) if (o) o.treated = true;
        this.wrecks.push(...c.cars.filter((o) => o && !o.removed), ...(c.police || []).filter((o) => o && !o.removed));
        if (c.tr) c.tr.state = 'rescued';
        const b = em && em.ambulanceBay;
        if (g.hud) {
          g.hud.toast('Casualty on board · to the hospital', 'good');
          if (b) g.hud.setNav(b.x, b.z);
        }
      }
      return;
    }
    if (c.state === 'hospital') {
      const b = em && em.ambulanceBay;
      if (!b) { this._finish(); return; }
      if (dist2(p.position.x, p.position.z, b.x, b.z) < HOSPITAL_NEAR && still) c.t += dt;
      else c.t = 0;
      if (c.t >= UNLOAD_TIME) this._finish();
    }
  }

  _finish() {
    const g = this.game;
    this.call = null;
    this.done++;
    this.nextCall = CALL_EVERY[0] + Math.random() * (CALL_EVERY[1] - CALL_EVERY[0]);
    if (g.hud) {
      g.hud.clearNav();
      if (g.hud.flash) g.hud.flash('DELIVERED', `Patients brought in: <b>${this.done}</b>`, 4);
      g.hud.toast('At the hospital · well done', 'good');
    }
  }

  /** A crash scene's cars, once seen to: gone when nobody is looking. */
  _clearWrecks() {
    const g = this.game, t = g.traffic;
    if (!this.wrecks.length || !t) return;
    this._wreckCheck = (this._wreckCheck || 0) - 1 / 30;
    if (this._wreckCheck > 0) return;
    this._wreckCheck = 1;
    for (const v of this.wrecks.slice()) {
      if (!v || v.removed) { this.wrecks.splice(this.wrecks.indexOf(v), 1); continue; }
      // Held where it is till then (Traffic: hurt), whatever the ambulance being gone says.
      v.treated = false;
      if (g.seenByAnyone(v.position)) continue;
      const c = t.recordOf(v);
      if (c) t._remove(c);
      else { v.removed = true; g.removeVehicle(v); }
      this.wrecks.splice(this.wrecks.indexOf(v), 1);
    }
  }

  // ------------------------------------------------------------------ on screen

  /** The gauge down the left: TRAPPED (the fire crew's) or PATIENT (the ambulance's), seconds under it. Hidden with none. */
  _gauge() {
    const el = document.createElement('div');
    el.id = 'lifegauge';
    el.style.cssText = `position:fixed;left:calc(18px + env(safe-area-inset-left, 0px));top:30vh;height:38vh;width:30px;z-index:25;display:none;pointer-events:none;`;
    el.innerHTML = `<div class="lbl" style="position:absolute;bottom:100%;left:0;margin-bottom:6px;font:700 11px system-ui,sans-serif;letter-spacing:2px;color:#fff;white-space:nowrap;text-shadow:0 1px 3px #000"></div>
      <div style="position:absolute;inset:0;border-radius:8px;background:rgba(10,14,20,.78);border:2px solid rgba(255,255,255,.6);overflow:hidden"><i style="position:absolute;left:0;right:0;bottom:0;height:100%;background:#4cd964"></i></div>
      <div class="sec" style="position:absolute;top:100%;left:0;margin-top:6px;font:700 14px system-ui,sans-serif;color:#fff;white-space:nowrap;text-shadow:0 1px 3px #000"></div>`;
    document.body.appendChild(el);
    this.gauge = { el, lbl: el.querySelector('.lbl'), fill: el.querySelector('i'), sec: el.querySelector('.sec') };
  }

  _paintGauge(label, left, max) {
    const G = this.gauge;
    if (!G) return;
    const show = !!(label && max > 0);
    if (show !== this._gShown) {
      this._gShown = show;
      G.el.style.display = show ? 'block' : 'none';
      // Clear of the touch screen's pedals and steering, and the wanted box at the top left.
      if (show) { const touch = document.body.classList.contains('touch'); G.el.style.top = touch ? '36vh' : '30vh'; G.el.style.height = touch ? '24vh' : '38vh'; }
    }
    if (!show) return;
    const k = Math.max(0, Math.min(1, left / max));
    if (label !== this._gLabel) { this._gLabel = label; G.lbl.textContent = label; }
    const jolt = this._joltAt != null && this.game.clock - this._joltAt < 1.2;
    if (jolt !== this._gJolt) { this._gJolt = jolt; G.el.firstElementChild.nextElementSibling.style.boxShadow = jolt ? '0 0 0 3px #ff3b30, 0 0 26px 6px rgba(255,59,48,.8)' : ''; }
    const sec = jolt && window.__oldJolt ? `−${Math.round(this._joltLost)}s` : `${Math.ceil(left)}s`;
    if (sec !== this._gSec) { this._gSec = sec; G.sec.textContent = sec; }
    const ease = jolt && !window.__oldJolt ? 'height .45s ease-out' : '';
    if (ease !== this._gEase) { this._gEase = ease; G.fill.style.transition = ease; }
    G.fill.style.height = `${(k * 100).toFixed(1)}%`;
    const col = k > 0.5 ? '#4cd964' : k > 0.25 ? '#ffb020' : (k > 0.12 || Math.sin(this.game.clock * 10) > 0) ? '#ff3b30' : '#7a1510';
    if (col !== this._gCol) { this._gCol = col; G.fill.style.background = col; }
  }

  _panel() {
    const el = document.createElement('div');
    el.id = 'servicepanel';
    // Under the map, at the right: top middle it ran into the stars on a narrow screen (placed in _paint, from where the map is).
    el.style.cssText = `position:fixed;right:14px;top:220px;z-index:25;
      width:min(250px,40vw);padding:8px 14px 9px;border-radius:6px;background:rgba(10,14,20,.82);
      border:1px solid rgba(143,208,255,.45);border-left:4px solid ${this.kind === 'fireengine' ? '#ff5a3c' : '#3cc8ff'};
      color:#e8eef5;font:13px/1.4 system-ui,sans-serif;pointer-events:none;text-align:left;`;
    el.innerHTML = `<b style="letter-spacing:3px;font-size:12px;color:${this.kind === 'fireengine' ? '#ff8a70' : '#7fd8ff'}">${this.kind === 'fireengine' ? 'FIRE CREW' : 'AMBULANCE'}</b>
      <span class="st" style="margin-left:8px"></span>
      <div class="bar" style="height:5px;margin-top:6px;border-radius:3px;background:rgba(255,255,255,.15);display:none"><i style="display:block;height:100%;width:0;border-radius:3px;background:#7fd8ff"></i></div>`;
    document.body.appendChild(el);
    this.panel = { el, st: el.querySelector('.st'), bar: el.querySelector('.bar'), fill: el.querySelector('.bar i') };
  }

  _paint() {
    const g = this.game, p = g.player, P = this.panel;
    if (!P) return;
    this._placeFor = (this._placeFor || 0) - 1;
    if (this._placeFor <= 0) {
      this._placeFor = 30;
      // On a phone: under the wanted box at the top left, as the right is the map, SIRENS and the pedals. Else under the map.
      const touch = document.body.classList.contains('touch');
      const m = document.getElementById(touch ? 'heat' : 'mapwrap');
      const r = m && m.getBoundingClientRect();
      if (r && r.height) {
        const top = `${Math.round(r.bottom + 8)}px`;
        const left = touch ? `${Math.round(r.left)}px` : '', right = touch ? '' : `${Math.round(window.innerWidth - r.right)}px`;
        if (P.el.style.top !== top) P.el.style.top = top;
        if (P.el.style.right !== right) P.el.style.right = right;
        if (P.el.style.left !== left) P.el.style.left = left;
      }
    }
    let text = '', bar = -1;
    const far = (x, z) => `${Math.round(dist2(p.position.x, p.position.z, x, z) / 10) * 10} m`;
    if (this.kind === 'fireengine') {
      const em = g.emergency, f = em && em.fire;
      if (!f || !f.called) text = `Waiting for a call · fires put out ${this.done}`;
      // Passed on (or the offer ran out): another engine's, not yours. It read "Fire on Union Street · 690 m" with its bar, as if
      // you had been sent with no route: "if I don't pick anything and the timer runs out ... I think you get sent automatically,
      // but there was no routing for me."
      else if (this._passed === f && this._mine !== f) text = `Another engine has the fire ${g.roadName({ x: f.x, z: f.z })} · fires put out ${this.done}`;
      else {
        let left = 0, all = 0;
        for (const c of f.cells.values()) { all++; if (c.burning) left += Math.max(0.1, c.heat); }
        const near = em.nearestBurning(p.position.x, p.position.z, this.reach);
        const touch = document.body.classList.contains('touch');
        if (near) text = touch ? (this.game.player.isBoat === 'fire' ? 'Hold the HOSE stick: the water finds the flames. Push it to move along' : 'Hold the HOSE stick and steer the water onto the flames') : 'Point at the flames and hold the left mouse button';
        else {
          const c = em.nearestBurning(p.position.x, p.position.z);
          text = c ? `Fire ${g.roadName({ x: f.x, z: f.z })} · ${far(c.x, c.z)}` : 'Fire';
        }
        bar = all ? Math.min(1, left / all) : 0;
      }
      if (this.stick) {
        const show = document.body.classList.contains('touch') && !g.outcome;
        if (show !== this._stickShown) { this._stickShown = show; this.stick.el.style.display = show ? 'flex' : 'none'; }
      }
    } else {
      const c = this.call;
      if (!c) text = `Waiting for a call · patients brought in ${this.done}`;
      else if (c.state === 'going') {
        const v = c.cars.find((o) => o && !o.removed);
        const at = v ? v.position : c.at;
        text = `Crash ${g.roadName(c.at)} · ${far(at.x, at.z)}`;
      } else if (c.state === 'loading') {
        text = p.speed < STILL ? 'Loading the casualty · stay stopped' : 'Stop to load the casualty';
        bar = Math.min(1, c.t / LOAD_TIME);
      } else {
        const b = g.emergency && g.emergency.ambulanceBay;
        text = b ? `To the hospital · ${far(b.x, b.z)}` : 'To the hospital';
        if (c.t > 0) bar = Math.min(1, c.t / UNLOAD_TIME);
      }
    }
    // The gauge: whoever is trapped (yours to put out in time), or your patient.
    if (this.kind === 'fireengine') {
      const f = g.emergency && g.emergency.fire, tr = f && f.trapped, mine = this._mine === f || window.__oldGauge;
      this._paintGauge(mine && tr && tr.state === 'trapped' && tr.max ? 'TRAPPED' : null, tr ? tr.left : 0, tr ? tr.max : 0);
    } else {
      const c = this.call;
      this._paintGauge(c && c.max ? 'PATIENT' : null, c ? c.life : 0, c ? c.max : 0);
      if (c && c.state === 'standby') text = `Fire ${g.roadName(c.at)} · wait up the road till it is out`;
    }
    if (text !== this._text) { this._text = text; P.st.textContent = text; }
    const showBar = bar >= 0;
    if (showBar !== this._bar) { this._bar = showBar; P.bar.style.display = showBar ? 'block' : 'none'; }
    if (showBar) P.fill.style.width = `${Math.round(bar * 100)}%`;
  }
}
