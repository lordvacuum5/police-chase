// Left alone, the camera goes for a wander.
//
// "If you are AFK for ... a minute ... Not moving anything, not looking around or anything, completely no input at all ... the camera
// kind of changes and it kind of starts to zoom out from your car, kind of starts going above your car and kind of zooms out and starts
// kind of just doing cinematic shots of kind of the map ... if you move again with the cinematic shots, it just ... snap[s] back."
//
// IDLE_AFTER seconds without a key, a click, a touch, the mouse or a pad, in a game that is running (not paused, not the daily): first
// up and away from the car, then a slow drift across the land, broken by a police chase after a civilian followed from above when
// there is one -- with the HUD faded out. Anything at all and it is back behind the car at once.

import * as THREE from 'three';
import { WORLD_HALF } from '../world/common.js';
import { raycast, groups, GROUP } from '../physics/world.js';

/** Seconds of nothing before it starts. */
const IDLE_AFTER = 60;
/** How long the first shot (up from the car) and each after it last, s. */
const RISE_FOR = 9;
/**
 * The drift. "It doesn't need to follow the roads. It can just kind of go whatever route it wants. It can kind of just roll across
 * the landscape and be very slow at turning. It should be really smooth and silky the way it turns and moves." It used to fly
 * along a route of roads, which turned as sharply as the roads did. Now it goes where it is pointing at ROAM_PACE, m/s; how fast
 * it turns eases (over ROAM_EASE s) toward a new wish every ROAM_WISH s, never more than ROAM_TURN rad/s (about 4 degrees a
 * second); it keeps ROAM_UP m over the highest ground or roof a little ahead of it (rising and sinking over ROAM_RISE s), and
 * looks down ROAM_PITCH rad, the way it looks eased over ROAM_LOOK s. Within ROAM_EDGE of the map's edge it turns back in.
 * A drift lasts ROAM_FOR s before a chase shot may cut in; with no chase, it simply carries on.
 */
const ROAM_PACE = 11;
const ROAM_TURN = 0.07;
const ROAM_WISH = [5, 11];
const ROAM_EASE = 3.5;
const ROAM_UP = 22;
const ROAM_RISE = 2.5;
const ROAM_PITCH = 0.22;
const ROAM_LOOK = 1.6;
const ROAM_EDGE = 0.75;
const ROAM_FOR = 30;
/** Roofs and rock count as ground for the drift's height. */
const ROOF_RAYS = groups(0xFFFF, GROUP.BUILDING);
const DOWN = { x: 0, y: -1, z: 0 };
const _from = { x: 0, y: 0, z: 0 };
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
    const allowed = p && !g.paused && !g.daily && !window.__noIdleCam && !document.hidden
      // Not down the mine: its views are of the sky over it.
      && !(g.world && g.world.__map && g.world.__map.inMine && g.world.__map.inMine(p.position.x, p.position.z, p.position.y));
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
   * drift across the land (ROAM_PACE). It was a run along the roads until "It doesn't need to follow the roads."
   */
  _next() {
    const g = this.game;
    this.t = 0;
    this.n++;
    const chase = this._chase();
    if (chase) {
      const view = CHASE_VIEWS[this.n % CHASE_VIEWS.length];
      this.shot = { kind: 'chase', dur: CHASE_FOR, v: chase.v, s: chase, view, pos: null, look: null };
      return;
    }
    // Drift on from wherever the camera is now: no cut when it is already drifting.
    if (this.shot && this.shot.kind === 'roam') { this.shot.dur = ROAM_FOR; return; }
    this.shot = this._roam();
  }

  /**
   * A drift starting where the last shot left the camera, heading the way it faced. Kept from the last frame (this.was), not
   * read off the camera: by now the chase camera has put it back behind the car for this frame.
   */
  _roam() {
    const w = this.was;
    _b.copy(w.dir);
    const yaw = Math.hypot(_b.x, _b.z) > 0.05 ? Math.atan2(_b.x, _b.z) : Math.random() * Math.PI * 2;
    return {
      kind: 'roam', dur: ROAM_FOR, x: w.pos.x, z: w.pos.z, y: w.pos.y, yaw,
      rate: 0, want: 0, wishIn: 0, clear: null, clearIn: 0, dir: _b.clone(),
    };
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

  _ground(x, z) {
    const g = this.game;
    return g.groundAt ? g.groundAt(x, z) : (g.sim && g.sim.heightAt ? g.sim.heightAt(x, z) || 0 : 0);
  }

  /** The top of whatever stands at (x, z): the ground, or a roof, a wall, rock. */
  _top(x, z) {
    const ground = this._ground(x, z), world = this.game.world;
    if (!world) return ground;
    _from.x = x; _from.y = ground + 400; _from.z = z;
    const hit = raycast(world, _from, DOWN, 420, ROOF_RAYS);
    return hit ? Math.max(ground, hit.point.y) : ground;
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
      this._drift(s, this.dt || 0.016, cam);
    }
    cam.updateMatrixWorld();
    if (!this.was) this.was = { pos: new THREE.Vector3(), dir: new THREE.Vector3() };
    this.was.pos.copy(cam.position);
    cam.getWorldDirection(this.was.dir);
  }

  /** One frame of the drift: turn a little, glide on, keep clear of what is under and ahead, look the way it goes. */
  _drift(s, dt, cam) {
    // The turn rate eases toward a wish that changes now and then, so the heading bends in long curves with no corners.
    if ((s.wishIn -= dt) <= 0) {
      s.wishIn = ROAM_WISH[0] + Math.random() * (ROAM_WISH[1] - ROAM_WISH[0]);
      s.want = (Math.random() * 2 - 1) * ROAM_TURN;
    }
    const r = Math.hypot(s.x, s.z), edge = WORLD_HALF * ROAM_EDGE;
    if (r > edge) {
      // Out near the edge: bend back toward the middle, whichever way is shorter.
      const back = Math.atan2(-s.x, -s.z);
      const off = Math.atan2(Math.sin(back - s.yaw), Math.cos(back - s.yaw));
      if (Math.abs(off) > 0.3) s.want = Math.sign(off) * ROAM_TURN;
    }
    s.rate += (s.want - s.rate) * (1 - Math.exp(-dt / ROAM_EASE));
    s.yaw += s.rate * dt;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    s.x += fx * ROAM_PACE * dt;
    s.z += fz * ROAM_PACE * dt;
    // Height: over the highest of what is under it and a little ahead (a few rays, four times a second).
    if ((s.clearIn -= dt) <= 0 || s.clear === null) {
      s.clearIn = 0.25;
      let top = this._top(s.x, s.z);
      for (const ahead of [20, 45, 70]) {
        for (const side of [-15, 0, 15]) top = Math.max(top, this._top(s.x + fx * ahead + fz * side, s.z + fz * ahead - fx * side));
      }
      s.clear = top;
    }
    s.y += (s.clear + ROAM_UP - s.y) * (1 - Math.exp(-dt / ROAM_RISE));
    s.y = Math.max(s.y, this._ground(s.x, s.z) + 6);
    cam.position.set(s.x, s.y, s.z);
    // Look the way it is going, a little down, the look itself eased so the hand-over from the last shot glides too.
    _a.set(fx * Math.cos(ROAM_PITCH), -Math.sin(ROAM_PITCH), fz * Math.cos(ROAM_PITCH));
    s.dir.lerp(_a, 1 - Math.exp(-dt / ROAM_LOOK)).normalize();
    _b.copy(cam.position).add(s.dir);
    cam.lookAt(_b);
  }
}
