// Taking another car.
//
// "Yeah, swap cars to lose them." Then: "it shouldn't be instant that they swap over. I think there should be like a 5 or even
// longer swap over time ... and also make a timer. And obviously, if the police see you switch, then like they should then know the
// colour and the type of your car again."
//
// Stopped right next to a traffic car that has stopped too (at the lights, in a queue, pulled over), F -- or the TAKE CAR button on a
// phone -- starts STEAL_FOR seconds of taking it, with a bar. Its driver sits there; drive off or let it go and the job is off. At the
// end you are in it (game/vehicles.js stolenSpec: its body, the Badger's driving, the Runner's health) and your own car is left
// where it stood, hazards off, until you are far from it.
//
// What the police make of it is game/known.js: in a chase, a car they did not see you get into is one they do not know, and a unit
// has to have a proper look to know it is you (Dispatcher, RECOGNISE_*). Seen at it -- any time in those seconds -- and they know the
// new car at once; at no stars, it is a car theft in front of the police, and a chase.
// Not as the police, in the daily or the runner, in the air, or on a multiplayer guest (the traffic is the host's).

import { stolenSpec } from './vehicles.js';
import { dist2 } from '../util/math.js';
import { session } from '../net/session.js';

/** Between the two cars' middles, m: next to it. */
export const STEAL_NEAR = 6.5;
/** Both stopped: no faster than this, m/s. */
export const STEAL_SLOW = 1.5;
/** How long it takes, s. */
export const STEAL_FOR = 6;
/** You may roll this far, m, in that time; further and you have driven off. */
const STEAL_DRIFT = 2.5;
/** Your old car stays while you are this near it, m, or somebody can see it; at most this many are left about. */
const LEFT_FAR = 300;
const LEFT_MAX = 2;
/** "F · TAKE THIS CAR", when one is there to take: not oftener than this, s, and only the first few times ever -- in a queue at the
 * lights there is always one. */
const HINT_EVERY = 45;
const HINT_TIMES = 3;
const HINT_KEY = 'pc.stealhints';

export class Steal {
  constructor(game) {
    this.game = game;
    this.job = null;           // { c, t, at, seen }
    this.left = [];            // your old cars, where you left them
    this._hintAt = -1e9;
    this._can = null;
  }

  /** The start of a run: no job, no old cars. Game.restart puts you back in your own car. */
  reset() {
    if (this.job) this._cancel(null);
    const g = this.game;
    for (const v of this.left) if (v !== g.player) g.removeVehicle(v);
    this.left = [];
  }

  get busy() { return !!this.job; }

  /** May you take a car at all, here and now? */
  _allowed() {
    const g = this.game, p = g.player, s = session;
    return !!(p && !p.isPolice && !p.isAircraft && !g.outcome && !g.daily && !g.runner && !g.openWorld && g.traffic
      && !(s && s.active && !s.isHost));
  }

  /** The traffic car you could take now, or null. */
  target() {
    if (!this._allowed()) return null;
    const p = this.game.player;
    if (p.speed > STEAL_SLOW) return null;
    let best = null, bd = STEAL_NEAR;
    for (const c of this.game.traffic.cars) {
      const v = c.v;
      if (!v || v.dormant || v.removed || v.disabled || v.isSuspect || v.fleeing || c.crash || v === p) continue;
      if (Math.abs(v.speed || 0) > STEAL_SLOW) continue;
      const d = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  /** F: start taking the car beside you, or stop. */
  press() {
    const g = this.game;
    if (this.job) { this._cancel('STOPPED'); return; }
    if (!this._allowed()) return;
    const c = this.target();
    if (!c) { g.hud.toast('STOP RIGHT NEXT TO A STOPPED CAR TO TAKE IT'); return; }
    const p = g.player;
    c.taking = true;
    this.job = { c, t: 0, at: { x: p.position.x, z: p.position.z }, seen: false };
    g.hud.toast('TAKING THE CAR · STAY PUT');
  }

  update(dt) {
    const g = this.game, p = g.player;
    this._tidy();
    // Something to take: said once in a while, and the phone's button shows (core/touch.js reads `can`).
    this._can = this.job ? null : this.target();
    if (this._can && g.clock - this._hintAt > HINT_EVERY && hints() < HINT_TIMES) {
      this._hintAt = g.clock;
      hinted();
      g.hud.toast(g.touch && g.touch.enabled ? 'TAP TAKE CAR TO TAKE THIS ONE' : 'F · TAKE THIS CAR');
    }
    const j = this.job;
    if (!j) return;
    const v = j.c.v;
    if (!this._allowed() || !g.traffic.cars.includes(j.c) || !v || v.removed) { this._cancel('THE CAR HAS GONE'); return; }
    if (dist2(p.position.x, p.position.z, j.at.x, j.at.z) > STEAL_DRIFT || p.speed > STEAL_SLOW * 2) { this._cancel('YOU MOVED OFF'); return; }
    if (dist2(p.position.x, p.position.z, v.position.x, v.position.z) > STEAL_NEAR + 2) { this._cancel('THE CAR HAS GONE'); return; }
    // Watched at any time while you are at it.
    if (g.dispatcher && g.dispatcher.knowledge.seen) j.seen = true;
    j.t += dt;
    if (g.crashes) g.crashes._bar(j.t / STEAL_FOR, Math.max(0, STEAL_FOR - j.t), 'TAKING THE CAR');
    if (j.t >= STEAL_FOR) this._swap();
  }

  /** Is a car there to take? For the phone's button. */
  get can() { return !!this._can; }

  _cancel(why) {
    const j = this.job;
    this.job = null;
    if (j && j.c) j.c.taking = false;
    if (why) this.game.hud.toast(`NOT TAKEN · ${why}`);
  }

  _swap() {
    const g = this.game, j = this.job, c = j.c, t = c.v, old = g.player;
    this.job = null;
    const kind = t.specKey, colour = c.paint;
    const at = { x: t.position.x, y: t.position.y, z: t.position.z };
    const heading = Math.atan2(t.forward.x, t.forward.z);
    g.traffic._remove(c);
    const v = g.createVehicle(kind, kind, at, heading, { paint: colour, spec: stolenSpec(kind) });
    v.ownColour = colour;
    v.paint = 0;
    v.lampPhase = old.lampPhase;
    old.hazards = false;
    old.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    this.left.push(old);
    g.player = v;
    if (g.camera3 && g.camera3.snapTo) g.camera3.snapTo(v);
    g.onCarTaken(old, v, j.seen);
  }

  /** Your old cars: held on the handbrake where you left them, and gone once you are far off and nobody can see them. */
  _tidy() {
    const g = this.game, p = g.player;
    for (const v of this.left.slice()) {
      if (v === p) { this.left.splice(this.left.indexOf(v), 1); continue; }
      v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      const far = dist2(v.position.x, v.position.z, p.position.x, p.position.z) > LEFT_FAR;
      const many = this.left.length > LEFT_MAX && v === this.left[0];
      if ((far || many) && !(g.seenByAnyone && g.seenByAnyone(v.position))) {
        this.left.splice(this.left.indexOf(v), 1);
        g.removeVehicle(v);
      }
    }
  }
}

function hints() {
  try { return +(localStorage.getItem(HINT_KEY) || 0); } catch (e) { return HINT_TIMES; }
}

function hinted() {
  try { localStorage.setItem(HINT_KEY, String(hints() + 1)); } catch (e) { /* blocked */ }
}
