// Left alone, the camera goes for a wander.
//
// "If you are AFK for ... a minute ... Not moving anything, not looking around or anything, completely no input at all ... the camera
// kind of changes and it kind of starts to zoom out from your car, kind of starts going above your car and kind of zooms out and starts
// kind of just doing cinematic shots of kind of the map ... if you move again with the cinematic shots, it just ... snap[s] back."
//
// IDLE_AFTER seconds without a key, a click, a touch, the mouse or a pad, in a game that is running (not paused, not the daily): first
// up and away from the car, then shots round the map, one after another -- a slow turn round the car from high up, a drift over
// somewhere else, a run along a road -- with the HUD faded out. Anything at all and it is back behind the car at once.

import * as THREE from 'three';

/** Seconds of nothing before it starts. */
const IDLE_AFTER = 60;
/** How long the first shot (up from the car) and each after it last, s. */
const RISE_FOR = 9;
const SHOT_FOR = 11;
/** A run along a road wants one at least this long, m (a 10 m one barely moved). */
const ROAD_MIN = 90;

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
    const allowed = p && !g.paused && !g.daily && !window.__noIdleCam && !document.hidden;
    const idle = (performance.now() - this.lastInput) / 1000;
    if (this.active && (idle < 0.5 || !allowed)) { this._stop(); return; }
    if (!this.active) {
      if (allowed && idle > IDLE_AFTER) this._start();
      else return;
    }
    this.t += dt;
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

  /** The next shot: round the car, over somewhere, or along a road, in turn. */
  _next() {
    const g = this.game, p = g.player, gr = g.graph;
    this.t = 0;
    this.n++;
    const kind = ['orbit', 'drift', 'road'][this.n % 3];
    if (kind === 'orbit' || !gr || !gr.nodes.length) {
      this.shot = { kind: 'orbit', dur: SHOT_FOR + 3, centre: p.position.clone(), r: 45 + Math.random() * 25, h: 30 + Math.random() * 25, a0: Math.random() * Math.PI * 2, turn: (Math.random() < 0.5 ? -1 : 1) * 0.7 };
      return;
    }
    const n = this._place(p.position, 150, 700);
    // Along its longest road, if that is long enough to be worth the run.
    let e = null;
    for (const id of n.edges || []) { const x = gr.edges[id]; if (x && x.points && x.points.length > 1 && (!e || x.length > e.length)) e = x; }
    if (kind === 'drift' || !e || e.length < ROAD_MIN) {
      const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 40, h = 35 + Math.random() * 45;
      const centre = new THREE.Vector3(n.x, this._ground(n.x, n.z), n.z);
      this.shot = {
        kind: 'drift', dur: SHOT_FOR, look: centre,
        from: new THREE.Vector3(n.x + Math.sin(a) * r, centre.y + h, n.z + Math.cos(a) * r),
        to: new THREE.Vector3(n.x + Math.sin(a + 0.9) * r * 0.8, centre.y + h * 0.7, n.z + Math.cos(a + 0.9) * r * 0.8),
      };
      return;
    }
    // Along a road from the place: low and quick-ish, looking ahead.
    const pts = e.a === n.id ? e.points : e.points.slice().reverse();
    this.shot = { kind: 'road', dur: SHOT_FOR, pts, len: e.length, h: 9 + Math.random() * 10 };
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
    } else if (s.kind === 'orbit') {
      const a = s.a0 + s.turn * t;
      cam.position.set(s.centre.x + Math.sin(a) * s.r, s.centre.y + s.h, s.centre.z + Math.cos(a) * s.r);
      cam.lookAt(s.centre);
    } else if (s.kind === 'drift') {
      cam.position.lerpVectors(s.from, s.to, ease(t));
      cam.lookAt(s.look);
    } else {
      // Along the road's line, a little ahead of where it is, looking further on.
      const at = this._along(s.pts, t * 0.75, _a), ahead = this._along(s.pts, Math.min(1, t * 0.75 + 0.2), _b);
      cam.position.set(at.x, this._ground(at.x, at.z) + s.h, at.z);
      ahead.y = this._ground(ahead.x, ahead.z) + 2;
      cam.lookAt(ahead);
    }
    cam.updateMatrixWorld();
  }

  /** The point `f` of the way along a polyline. */
  _along(pts, f, out) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    let want = total * Math.max(0, Math.min(1, f));
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (want <= l || i === pts.length - 1) {
        const k = l ? Math.min(1, want / l) : 0;
        return out.set(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, 0, pts[i - 1].z + (pts[i].z - pts[i - 1].z) * k);
      }
      want -= l;
    }
    return out.set(pts[0].x, 0, pts[0].z);
  }
}
