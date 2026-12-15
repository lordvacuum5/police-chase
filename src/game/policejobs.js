// Be the Police: a crash or a fire as your job.
//
// "If you're the police, then it doesn't, it doesn't matter if there's a car crash unless you have to respond to the car crash. ...
// sometimes a car crash happens and you have to go and respond to it. So block off the road or whatever. Same with a fire."
//
// Now and then, while no chase is on (JOB_EVERY s apart), Control gives you one: a crash out of sight (two cars, ServiceMode's
// _makeCrash, with no police already there: you are them), the ambulance sent to it; or, when a fire is called in, the fire. On the
// radio as yours (Game.radio lets it through), a notice and the route on the map. Stopped within ON_SCENE m of it for SETTLE s: the road
// closed, a line of cones in front of you across it. Done when the casualty has been seen to (a crash) or the fire is out and the
// ambulance has been (a fire), or after GIVE_UP s; the cones and the wrecks go once nobody is looking.

import { ServiceMode } from './servicemode.js';
import { dist2 } from '../util/math.js';

/** Between jobs, s (the first a little sooner). */
const JOB_EVERY = [150, 280], JOB_FIRST = [70, 130];
/** On scene: within this of it, m, stopped (under STILL m/s) for SETTLE s. */
const ON_SCENE = 40, STILL = 1.5, SETTLE = 2;
/** A job not reached or not finished in this long is dropped, s. */
const GIVE_UP = 420;

export class PoliceJobs {
  constructor(game) {
    this.game = game;
    this.job = null;
    this.wrecks = [];
    this.next = JOB_FIRST[0] + Math.random() * (JOB_FIRST[1] - JOB_FIRST[0]);
    this._fireSeen = null;
  }

  /** Only as the police on your own, in the open world (Game.soloPolice), not the daily. */
  _allowed() {
    const g = this.game, p = g.player;
    return !!(p && g.soloPolice && g.openWorld && !g.serviceMode && !g.daily && !g.outcome && p.isPolice && !window.__noPoliceJobs);
  }

  _chaseOn() {
    const s = this.game.suspects;
    return !!(s && s.wanted && s.wanted().tier > 0);
  }

  update(dt) {
    const g = this.game, p = g.player;
    if (!this._allowed()) return;
    this._tidy(dt);
    const em = g.emergency;
    // A fire called in: yours, if you have nothing else.
    const f = em && em.fire;
    if (f && f.called && f !== this._fireSeen) {
      this._fireSeen = f;
      // A plane or a train before whatever you were on: with a crash job already, the plane gave no route.
      if (this.job && f.major) this._finish(this.job, true);
      if (!this.job) this._give({ kind: 'fire', at: { x: f.x, z: f.z }, f });
    }
    if (!this.job) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 20;
        if (!this._chaseOn() && !(em && em.fire)) this._crash();
      }
      return;
    }
    const j = this.job;
    j.t += dt;
    const d = dist2(p.position.x, p.position.z, j.at.x, j.at.z);
    if (!j.there) {
      j.still = d < ON_SCENE && p.speed < STILL ? (j.still || 0) + dt : 0;
      if (j.still >= SETTLE) this._arrive(j);
    }
    if (this._done(j) || j.t > GIVE_UP) this._finish(j);
  }

  /** A crash out of sight, the ambulance sent, and you. */
  _crash() {
    const g = this.game;
    // ServiceMode's crash, without the police it puts there: that is you.
    const c = ServiceMode.prototype._makeCrash.call({ game: g, _scenePolice: () => [] }, Math.random);
    if (!c) return;
    this.wrecks.push(...c.cars);
    // Yours first: Control's own line for the ambulance then waits its turn (`every`), and is not heard twice.
    this._give({ kind: 'crash', at: { x: c.at.x, z: c.at.z }, cars: c.cars });
    const em = g.emergency;
    if (em && c.cars[0]) em.callEMS(c.at, 'public', null, c.cars[0]);
  }

  _give(j) {
    const g = this.game, road = g.roadName(j.at);
    this.job = { ...j, t: 0, there: false, cones: null };
    if (!(j.f && j.f.major)) this.calls = (this.calls || 0) + 1;
    // The same lines as everybody hears for it (so the voice pack has them), let through as yours.
    if (j.kind === 'fire' && j.f && j.f.major) {
      // Control's call for it is everyone's (Emergency._trainCall), and heard as the police.
      if (g.hud) g.hud.notice('MAJOR INCIDENT', `${j.f.kind === 'plane' ? 'Plane down' : 'Train crash'} ${road}. Get there and close the roads.`, 8);
    } else if (j.kind === 'fire') {
      g.say('fireReport', [
        (x) => `Control, all units, we have reports of a fire ${x.road}. Fire department has been requested.`,
        (x) => `Control, all units, smoke and flames seen ${x.road}. Fire crews are on their way.`,
      ], { road }, true, { every: 1, final: true, yours: true });
      if (g.hud) g.hud.notice('FIRE', `Fire ${road}. Get there and close the road for the fire crews.`, 7);
    } else {
      g.say('emsControl', [
        (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
      ], { road }, true, { every: 1, final: true, yours: true });
      if (g.hud) g.hud.notice('CRASH', `Serious collision ${road}. Get there and close the road.`, 7);
    }
    if (g.hud) g.hud.setNav(j.at.x, j.at.z);
  }

  /** There: the road closed, cones across it in front of you, facing the scene. */
  _arrive(j) {
    const g = this.game, p = g.player, em = g.emergency;
    j.there = true;
    if (g.hud) { g.hud.clearNav(); g.hud.toast('On scene · road closed', 'good'); }
    if (!em || !em._layCones || !g.graph) return;
    const s = g.graph.nearestEdge(p.position.x, p.position.z, 25);
    if (!s || !s.edge) return;
    // Out: from the scene towards you, along the road.
    const q = g.graph.pointAt(s.edge, s.along);
    let ox = q.tx, oz = q.tz;
    if ((p.position.x - j.at.x) * ox + (p.position.z - j.at.z) * oz < 0) { ox = -ox; oz = -oz; }
    const e = s.edge;
    const k = {
      x: p.position.x - ox * 6, z: p.position.z - oz * 6, ox, oz, width: e.width, coneAt: [], cones: [],
      gy: (x, z) => (g.roadY ? g.roadY(x, z, e) : g.groundAt(x, z)),
    };
    em._layCones(k);
    j.cones = k;
  }

  _done(j) {
    const em = this.game.emergency;
    // The ambulance is sent for the first car (Emergency.callEMS); seen to when it has been.
    if (j.kind === 'crash') { const v = j.cars && j.cars[0]; return !v || v.removed || !!v.treated; }
    // A fire: out, and the casualty (if any) away.
    const out = !em || em.fire !== j.f;
    const tr = j.f && j.f.trapped;
    return out && (!tr || tr.state === 'safe' || tr.state === 'lost' || tr.state === 'rescued');
  }

  _finish(j, quiet = false) {
    const g = this.game;
    if (g.hud) {
      g.hud.clearNav();
      if (j.there && !quiet) g.hud.toast('Scene clear · back on patrol', 'good');
    }
    if (j.cones) (this.oldCones || (this.oldCones = [])).push(j.cones);
    // Seen to, for the first big crash (PlaneCrash: after EARLY_AFTER of them).
    if (j.there) this.done = (this.done || 0) + 1;
    this.job = null;
    this.next = JOB_EVERY[0] + Math.random() * (JOB_EVERY[1] - JOB_EVERY[0]);
  }

  /** Cones and wrecks from jobs done, gone once nobody is looking; the cones moved with their bodies meanwhile. */
  _tidy(dt) {
    const g = this.game;
    const all = [...(this.oldCones || []), ...(this.job && this.job.cones ? [this.job.cones] : [])];
    for (const k of all) for (const c of k.cones) {
      const t = c.body.translation(), r = c.body.rotation();
      c.mesh.position.set(t.x, t.y, t.z);
      c.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    this._check = (this._check || 0) - dt;
    if (this._check > 0) return;
    this._check = 1;
    for (const k of (this.oldCones || []).slice()) {
      if (g.seenByAnyone({ x: k.x, y: 0, z: k.z })) continue;
      for (const c of k.cones) { g.scene.remove(c.mesh); g.world.removeRigidBody(c.body); }
      this.oldCones.splice(this.oldCones.indexOf(k), 1);
    }
    const busy = this.job && this.job.cars ? this.job.cars : [];
    const t = g.traffic;
    for (const v of this.wrecks.slice()) {
      if (!v || v.removed) { this.wrecks.splice(this.wrecks.indexOf(v), 1); continue; }
      if (busy.includes(v) || g.seenByAnyone(v.position)) continue;
      const c = t && t.recordOf(v);
      if (c) t._remove(c);
      else { v.removed = true; g.removeVehicle(v); }
      this.wrecks.splice(this.wrecks.indexOf(v), 1);
    }
  }

  reset() {
    this.job = null;
    if (this.game.hud) this.game.hud.clearNav();
  }
}
