// Left alone, the camera goes for a wander.
//
// "If you are AFK for ... a minute ... Not moving anything, not looking around or anything, completely no input at all ... the camera
// kind of changes and it kind of starts to zoom out from your car, kind of starts going above your car and kind of zooms out and starts
// kind of just doing cinematic shots of kind of the map ... if you move again with the cinematic shots, it just ... snap[s] back."
//
// IDLE_AFTER seconds without a key, a click, a touch, the mouse or a pad, in a game that is running (not paused, not the daily): first
// up and away from the car, then shots round the map, one after another -- runs along the roads, or a police chase after a
// civilian followed from above -- with the HUD faded out. Anything at all and it is back behind the car at once.

import * as THREE from 'three';

/** Seconds of nothing before it starts. */
const IDLE_AFTER = 60;
/** How long the first shot (up from the car) and each after it last, s. */
const RISE_FOR = 9;
/** A run along the roads: a route at least this long, m; flown at this pace, m/s, for at most this long, s; looking this far ahead, m. */
const ROAD_MIN = 200;
const ROAD_PACE = 17;
const ROAD_MAX = 18;
const ROAD_LOOK = 40;
/** A chase shot lasts this long, s, from one of these places relative to the chased car (m behind, m to the side, m up). */
const CHASE_FOR = 12;
const CHASE_VIEWS = [{ back: 26, side: 0, up: 16 }, { back: 8, side: 28, up: 12 }, { back: 14, side: 0, up: 45 }];

const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const ease = (t) => t * t * (3 - 2 * t);

export class IdleCam {
  constructor(game) {
    this.game = game;
    this.lastInput = performance.now();
    this.active = false;
    const poke = () => { this.lastInput = performance.now(); };
    for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'mousedown']) window.addEventListener(ev, poke, { capture: true, passive: true });
    document.addEventListener('mousemove', poke, { passive: true });
  }

  /** A pad being used counts as input too. */
  _pad() {
    if (!navigator.getGamepads) return false;
    for (const p of navigator.getGamepads()) {
      if (!p) continue;
      if (p.buttons.some((b) => b.pressed || b.value > 0.1)) return true;
      if (p.axes.some((x) => Math.abs(x) > 0.2)) return true;
    }
    return false;
  }

  /** After the chase camera, every frame: takes the camera over when it is time, and gives it back on any input. */
  update(dt) {
    const g = this.game, p = g.player, cam = g.camera;
    if (this._pad()) this.lastInput = performance.now();
    // "If you start to be busted when you're in the cinematic camera, you instantly get snapped back to reality." Once an arrest
    // starts (or the run is over), it is as if you had touched it: back behind the car, the HUD and the BUSTED screen in view, and
    // another minute before it wanders again. Before, it went on flying over the arrest, and on a phone there was no way out of it.
    if (g.outcome || (g.heat && g.heat.bustTimer > 0)) this.lastInput = performance.now();
    const allowed = p && !g.paused && !g.daily && !window.__noIdleCam && !document.hidden;
    const idle = (performance.now() - this.lastInput) / 1000;
    if (this.active && (idle < 0.5 || !allowed)) { this._stop(); return; }
    if (!this.active) {
      if (allowed && idle > IDLE_AFTER) this._start();
      else return;
    }
    this.t += dt;
    this.dt = dt;
    const s = this.shot;
    if (this.t > s.dur) { this._next(); }
    this._pose(this.shot, Math.min(1, this.t / this.shot.dur), cam);
  }

  _start() {
    const g = this.game, p = g.player;
    this.active = true;
    document.body.classList.add('idlecam');
    const from = g.camera.position.clone();
    this.n = 0;
    this.t = 0;
    const back = Math.atan2(p.forward.x, p.forward.z) + Math.PI;
    this.shot = {
      kind: 'rise', dur: RISE_FOR, from,
      to: new THREE.Vector3(p.position.x + Math.sin(back + 0.6) * 55, p.position.y + 48, p.position.z + Math.cos(back + 0.6) * 55),
      look: p.position.clone(),
    };
  }

  _stop() {
    this.active = false;
    document.body.classList.remove('idlecam');
    const g = this.game;
    if (g.player && g.camera3) g.camera3.snapTo(g.player);
  }

  /**
   * The next shot. A police chase after a civilian, if there is one, followed from above ("If police cars are in a chase with a
   * civilian vehicle ... follow them from above a bit. Do some cinematic shots of the police cars ... as they chase"); otherwise a
   * run along the roads ("I really liked it when it was like following sort of the road"). Not round buildings any more: "I don't
   * think you should really circle around buildings."
   */
  _next() {
    const g = this.game, p = g.player, gr = g.graph;
    this.t = 0;
    this.n++;
    const chase = this._chase();
    if (chase) {
      const view = CHASE_VIEWS[this.n % CHASE_VIEWS.length];
      this.shot = { kind: 'chase', dur: CHASE_FOR, v: chase.v, s: chase, view, pos: null, look: null };
      return;
    }
    // A route of a few hundred metres from somewhere off a way, flown along at a road-following pace.
    for (let tries = 0; tries < 8 && gr && gr.nodes.length; tries++) {
      const a = this._place(p.position, 120, 900), b = this._place(a, 280, 700);
      const path = a && b && a !== b ? gr.route(a.id, b.id) : null;
      if (!path || path.length < 2) continue;
      const pts = gr.pathToPoints(path, 0, true, 16);
      if (pts.length < 3) continue;
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
      const len = cum[cum.length - 1];
      if (len < ROAD_MIN) continue;
      this.shot = { kind: 'road', dur: Math.min(ROAD_MAX, len / ROAD_PACE), pts, cum, len, h: 11 + Math.random() * 9 };
      return;
    }
    // Nowhere to fly: up over the car.
    this.shot = { kind: 'rise', dur: RISE_FOR, from: g.camera.position.clone(),
      to: new THREE.Vector3(p.position.x, p.position.y + 60, p.position.z + 40), look: p.position.clone() };
  }

  /** A civilian being chased by the police now (game/suspects.js), nearest you first. */
  _chase() {
    const sus = this.game.suspects, p = this.game.player;
    if (!sus || !sus.list) return null;
    let best = null, bd = Infinity;
    for (const s of sus.list) {
      if (s.state !== 'run' || !s.v || s.v.removed || !s.units || !s.units.length) continue;
      const d = Math.hypot(s.v.position.x - p.position.x, s.v.position.z - p.position.z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /** A node between `near` and `far` metres from `at`, or any. */
  _place(at, near, far) {
    const nodes = this.game.graph.nodes;
    for (let i = 0; i < 30; i++) {
      const n = nodes[Math.floor(Math.random() * nodes.length)];
      if (!n || !n.edges || !n.edges.length || n.quarry) continue;
      const d = Math.hypot(n.x - at.x, n.z - at.z);
      if (d > near && d < far) return n;
    }
    return nodes[Math.floor(Math.random() * nodes.length)];
  }

  _ground(x, z) {
    const g = this.game;
    return g.groundAt ? g.groundAt(x, z) : (g.sim && g.sim.heightAt ? g.sim.heightAt(x, z) || 0 : 0);
  }

  _pose(s, t, cam) {
    const g = this.game, p = g.player;
    if (s.kind === 'rise') {
      // Up and away, still looking at the car, which may be moving off on its own (it is not).
      cam.position.lerpVectors(s.from, s.to, ease(t));
      _a.copy(p.position);
      cam.lookAt(_a);
    } else if (s.kind === 'chase') {
      // Above and behind (or beside, or high over) the car being chased, eased after it, looking between it and the nearest unit.
      const v = s.v;
      if (v.removed || s.s.state !== 'run') { this.t = s.dur; return; }
      const f = v.forward, w = s.view;
      _a.set(v.position.x - f.x * w.back + f.z * w.side, v.position.y + w.up, v.position.z - f.z * w.back - f.x * w.side);
      let near = null, nd = Infinity;
      for (const u of s.s.units) {
        if (!u.vehicle || u.vehicle.removed) continue;
        const d = u.vehicle.position.distanceTo(v.position);
        if (d < nd) { nd = d; near = u.vehicle; }
      }
      _b.copy(v.position);
      if (near && nd < 120) _b.lerp(near.position, 0.3);
      const k = 1 - Math.exp(-(this.dt || 0.016) * 2.2);
      if (!s.pos) { s.pos = _a.clone(); s.look = _b.clone(); }
      s.pos.lerp(_a, k);
      s.look.lerp(_b, k * 1.5);
      cam.position.copy(s.pos);
      cam.lookAt(s.look);
    } else {
      // Along the route at ROAD_PACE, a little above it, looking down it a way ahead.
      const d = Math.min(s.len, t * s.dur * ROAD_PACE);
      const at = this._at(s, d, _a), ahead = this._at(s, Math.min(s.len, d + ROAD_LOOK), _b);
      cam.position.set(at.x, this._ground(at.x, at.z) + s.h, at.z);
      ahead.y = this._ground(ahead.x, ahead.z) + 2;
      cam.lookAt(ahead);
    }
    cam.updateMatrixWorld();
  }

  /** The point `d` metres along a route shot's line. */
  _at(s, d, out) {
    const { pts, cum } = s;
    let k = 1;
    while (k < cum.length - 1 && cum[k] < d) k++;
    const seg = cum[k] - cum[k - 1], f = seg ? Math.min(1, Math.max(0, (d - cum[k - 1]) / seg)) : 0;
    return out.set(pts[k - 1].x + (pts[k].x - pts[k - 1].x) * f, 0, pts[k - 1].z + (pts[k].z - pts[k - 1].z) * f);
  }
}
