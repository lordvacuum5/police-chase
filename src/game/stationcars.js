// Police cars parked outside the police station (game/landmarks.js PoliceStation), in its two bays marked POLICE.
//
// "We need to think of a use for the actual police station ... police cars just parked outside, so even if you ram into them, nothing
// really happens ... they should know your car ... they get a ... description of you. And also they send a police car over, just like
// a car crash. But obviously with different voice lines."
//
// Rammed while nobody is after you: your car as it is goes on file at once -- the station saw it, "they should know your car" -- and a
// unit is sent, as for any car you hit (game/crashes.js policeHit): a ticket if you are still there, on file as a hit and run if not.
// In a chase nothing more happens: they are after you already. Pushed out of its bay, a car is put back once nobody is looking.
// Not in the daily (its routes go past the station), a multiplayer game, or as the police.

import { dist2 } from '../util/math.js';
import { session } from '../net/session.js';
import { Officer } from '../ai/officer.js';
import { SKILL } from '../ai/driver.js';

/**
 * The bays, in the station's frame (u along the road, v in from it): game/landmarks.js marks them. The car's middle this far in.
 * "At the police station, there should be more police cars. Even maybe one really fast interceptor, and I think that if you're near the
 * police station, they should deploy from there." Three now, nose out, the third an interceptor, and they turn out after you.
 */
const BAYS = [[-14.5, 'patrol'], [-11.5, 'patrol'], [-8.5, 'interceptor']];
/**
 * The interceptor stays in its bay below this many stars, where the force starts to have them (main.js policeKindFor): "the really fast
 * car at the police station ... I started pursuit, and it came out ... it should only come out at higher wanted levels".
 */
const INTERCEPTOR_FROM = 5;
/** Wanted this near the station, m, they turn out, one every so often, s. New ones are there again after this long, unwanted and unseen. */
const DEPLOY_NEAR = 300;
const DEPLOY_EVERY = 2.5;
const RESTOCK = 60;
const BAY_V = 3.6;
/** You knocking one this hard, m/s, the gap between the cars under this, m: you rammed it. */
const RAM_HIT = 3;
const RAM_GAP = 2.5;
/** Moved this far from its bay, m: put back when nobody can see, after this long, s. */
const MOVED = 2.5;
const BACK_AFTER = 20;

export class StationCars {
  constructor(game) {
    this.game = game;
    this.cars = [];
    const st = game.landmarks && game.landmarks.police;
    if (!st || !st.site || game.daily || game.runner || (session && session.active) || window.__noStationCars) return;
    this.station = st;
    const s = st.site;
    // Nose out, ready to go.
    const heading = Math.atan2(-s.nx, -s.nz);
    for (const [u, kind] of BAYS) {
      const w = st.toWorld(u, -st.D * 0.5 + BAY_V);
      const c = { v: null, kind, home: { x: w.x, z: w.z, heading }, away: 0, gone: 0 };
      this._park(c);
      if (c.v) this.cars.push(c);
    }
    this._next = 0;
  }

  _park(c) {
    const g = this.game, y = g.groundAt ? g.groundAt(c.home.x, c.home.z) : 0;
    const v = g.createVehicle(c.kind, c.kind, { x: c.home.x, y: y + 0.95, z: c.home.z }, c.home.heading, { police: true, spawn: true });
    if (!v) return;
    v.stationCar = true;
    v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    c.v = v;
    c.away = 0;
  }

  /** Wanted near the station: the next car out of its bay and into the chase. */
  _deploy(dt) {
    const g = this.game, p = g.player, st = this.station;
    this._next -= dt;
    if (window.__oldStationCars || this._next > 0 || !p || p.isPolice || g.outcome || !(g.heat && g.heat.value >= 1) || !g.dispatcher) return;
    const s = st.site;
    if (dist2(p.position.x, p.position.z, s.cx, s.cz) > DEPLOY_NEAR) return;
    const ready = (k) => k.kind !== 'interceptor' || g.heat.tier >= INTERCEPTOR_FROM || window.__oldStationFast;
    const c = this.cars.find((k) => ready(k) && k.v && !k.v.removed && !k.v.disabled && dist2(k.v.position.x, k.v.position.z, k.home.x, k.home.z) <= MOVED);
    if (!c) return;
    this._next = DEPLOY_EVERY;
    c.v.stationCar = false;
    g.dispatcher.adopt(new Officer(g, c.v, { skill: c.kind === 'interceptor' ? SKILL.pursuit : SKILL.advanced, kind: c.kind }));
    c.v = null;
    c.gone = 0;
  }

  update(dt) {
    if (!this.cars.length) return;
    const g = this.game, p = g.player;
    this._deploy(dt);
    for (const c of this.cars) {
      const v = c.v;
      if (!v || v.removed) {
        // Gone out (or cleared away): another in its bay later, when nobody is wanted and nobody is looking.
        if (!(g.heat && g.heat.value > 0)) c.gone += dt;
        if (c.gone > RESTOCK && !(g.seenByAnyone && g.seenByAnyone(c.home))) { c.gone = 0; this._park(c); }
        continue;
      }
      v.setControls({ throttle: 0, brake: 1, steer: 0, handbrake: 1 });
      // Back in its bay once it has been shoved out and nobody is there to see it go.
      if (dist2(v.position.x, v.position.z, c.home.x, c.home.z) > MOVED) {
        c.away += dt;
        if (c.away > BACK_AFTER && !(g.seenByAnyone && g.seenByAnyone(c.home)) && !(g.seenByAnyone && g.seenByAnyone(v.position))) {
          const y = g.groundAt ? g.groundAt(c.home.x, c.home.z) : v.position.y;
          v.repair();
          v.teleport({ x: c.home.x, y: y + 0.95, z: c.home.z }, c.home.heading);
          v.setVelocity({ x: 0, y: 0, z: 0 });
          c.away = 0;
        }
      } else c.away = 0;
    }
    // You into one of them.
    if (!p || p.isPolice || p.isAircraft || g.outcome) return;
    const h = p.lastHit;
    if (!h || h.at === this._seen) return;
    this._seen = h.at;
    if (h.ground || h.edge || !(h.dv > RAM_HIT)) return;
    for (const c of this.cars) {
      const v = c.v;
      if (!v || v.removed) continue;
      const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
      if (gap < RAM_GAP) { if (g.crashes && g.crashes.policeHit) g.crashes.policeHit(v, this.station); break; }
    }
  }
}
