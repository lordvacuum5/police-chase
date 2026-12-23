// The boat station's slipway: "how do you repair boats?" Then: "if you kind of back onto the [ramp] ... a little ... hook should come down
// and hook you underneath and put you into the station. Then it should repair you ... Make it look really clean as well, as it kind of
// pulls you back. Make it look kind of realistic."
//
// Saltmouth: back up to the foot of the slipway (world/seasidetown.js, map.slipway). A cradle runs down the rails on the winch's cable, its
// hook swings up and takes the boat by the keel; the door rolls up, the winch hauls it up the slip, stern first, over the sill and level
// on to the floor; it is mended; and it is let down the slip again and off. Ashfield's river has no beach for one: a hoist on the
// quay (map.boatHoist): stop under it, and the slings lift the boat clear of the water, mend it and put it back.
//
// Held (`v.onSlip`), a boat is moved along the slip by this and not by the water (physics/vehicle.js _boatPass). Any boat of yours: the
// getaway driver's, the police's, the fire crew's. Wanted too, as the garages are; one taking on water stops doing so.

import * as THREE from 'three';
import { GROUP, groups, addStaticBox } from '../physics/world.js';
import { clamp, clamp01, lerp, smoothstep } from '../util/math.js';

/** Backing in: the stern this near the foot, m, square to it within this, rad, no quicker than this, m/s. */
const NEAR = 7, SQUARE = 0.75, SLOW = 4.5;
/** Stopped there with damage this long, s, it comes for you without backing. */
const WAIT = 1.2;
/** The cradle's pace down the rails, m/s; the hook taking hold, s; up the slip and down it, m/s; how fast they come on, m/s². */
const RUN = 9, LATCH = 0.7, HAUL = 4.2, DOWN = 5.5, EASE = 2.6;
/** Mended, share of all of it a second; no less than this inside, s. */
const MEND = 0.17, LEAST = 1.5;
/** Let go, off with this, m/s; not again till this far away, m, or this long, s. */
const OFF = 4.5, CLEAR = 22, AGAIN = 25;
/** The hoist: this high out of the water, m, and how quick, m/s. */
const LIFT = 2.6, LIFT_PACE = 1.1;
const DOOR_FOR = 1.8;

const mat = (color, extra) => new THREE.MeshLambertMaterial({ color, ...extra });
const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _c = new THREE.Vector3(), _e = new THREE.Euler();

export class Slipway {
  constructor(game, map) {
    this.game = game;
    this.map = map;
    this.s = map.slipway || null;
    this.h = this.s ? null : map.boatHoist || null;
    this.state = 'idle';
    this.t = 0;
    this.door = 0;
    this.repairing = false;
    if (this.s) this._buildSlip(); else if (this.h) this._buildHoist();
  }

  get site() { return this.s || this.h; }

  /** For the maps: where to bring a boat. */
  get marker() {
    if (this.s) return { x: this.s.x, z: this.s.zDoor };
    return this.h ? { x: this.h.x, z: this.h.z } : null;
  }

  /** Is `v` in here being seen to (game/dents.js, by way of Garages)? */
  inBay(v) { return !!this.v && this.v === v; }

  // ------------------------------------------------------------------ where things are

  /** The slip's top at `z`, or the floor inside. */
  _top(z) {
    const s = this.s;
    return z <= s.zDoor ? s.yTop : lerp(s.yTop, s.yFoot, clamp01((z - s.zDoor) / (s.zFoot - s.zDoor)));
  }

  /** How far a boat's keel is under its own origin, m. */
  _keel(v) {
    if (v._keelBy === undefined) {
      const q = v.view.quaternion.clone(), p = v.view.position.clone();
      v.view.quaternion.identity(); v.view.position.set(0, 0, 0); v.view.updateMatrixWorld(true);
      const low = new THREE.Box3().setFromObject(v.view).min.y;
      v.view.quaternion.copy(q); v.view.position.copy(p); v.view.updateMatrixWorld(true);
      v._keelBy = clamp(-low, 0.2, 1.2);
    }
    return v._keelBy;
  }

  /** The boat's middle at `z` on the slip: its keel on the cradle, bow and stern each on what is under them, or on the water. */
  _pose(v, z) {
    const hl = v.spec.dims.l * 0.4, keel = this._keel(v), float = this.level + 0.1 - keel, on = (q) => Math.max(this._top(q) + 0.34, float);
    const stern = on(z - hl), bow = on(z + hl);
    return { x: this.s.x, y: (stern + bow) / 2 + keel, z, pitch: Math.atan2(stern - bow, hl * 2), yaw: 0 };
  }

  // ------------------------------------------------------------------ the work

  update(dt) {
    if (!this.site) return;
    const g = this.game, p = g.player;
    this.level = this.site.level;
    // The boat gone (a new game, another boat taken): let go.
    if (this.v && (this.v !== p || this.v.removed || g.outcome)) this._free(false);
    this.t += dt;
    if (this.again > 0) {
      this.again -= dt;
      if (p && Math.hypot(p.position.x - this.site.x, p.position.z - (this.s ? this.s.zFoot : this.h.z)) > CLEAR) this.again = 0;
    }
    if (this.state === 'idle') this._look(dt, p); else this._run(dt);
    this._draw(dt);
  }

  _worn(v) { return (v.damage || 0) > 0.001 || !!(this.game.dents && this.game.dents.dented.has(v)); }

  /** Is it backing in? */
  _look(dt, p) {
    this.near = false;
    if (p && p.isBoat) p.slipNear = Math.hypot(p.position.x - this.site.x, p.position.z - (this.s ? this.s.zFoot : this.h.z)) < 14 && p.forwardSpeed < 5;
    if (!p || !p.isBoat || this.again > 0 || p.speed > SLOW || this.game.outcome) { this.wait = 0; return; }
    const worn = this._worn(p);
    if (this.h) {
      this.near = Math.hypot(p.position.x - this.h.x, p.position.z - this.h.z) < 6;
      if (!this.near || p.speed > 1.2 || !worn) { this.wait = 0; return; }
      this.wait = (this.wait || 0) + dt;
      if (this.wait > WAIT) this._take(p);
      return;
    }
    const s = this.s, hl = p.spec.dims.l / 2, sx = p.position.x - p.forward.x * hl, sz = p.position.z - p.forward.z * hl;
    const off = Math.hypot(sx - s.x, sz - Math.min(Math.max(sz, s.zWet - 2), s.zFoot));
    this.near = off < NEAR + 6 && p.position.z > s.zWet - 4;
    // From beyond the foot or between the walls, not over one of them.
    if (off > NEAR || (sz < s.zFoot - 0.5 && Math.abs(sx - s.x) > 2.4) || p.forward.z < Math.cos(SQUARE) || p.position.z < s.zWet) { this.wait = 0; return; }
    this.wait = (this.wait || 0) + dt;
    if ((p.forwardSpeed < -0.4 && this.wait > 0.25) || (worn && p.speed < 0.8 && this.wait > WAIT)) this._take(p);
  }

  _to(state) { this.state = state; this.t = 0; }

  _take(v) {
    this.v = v;
    v.onSlip = true;
    v.slipView = (pos, look) => this.view(pos, look);
    const q = v.body.rotation(), e = _e.setFromQuaternion(_q.set(q.x, q.y, q.z, q.w), 'YXZ'), t = v.body.translation();
    this.from = { x: t.x, y: t.y, z: t.z, yaw: e.y, pitch: e.x, roll: e.z };
    this.pace = 0;
    if (this.s) {
      this.z = clamp(t.z, this.s.zWet + v.spec.dims.l * 0.45, this.s.zFoot + v.spec.dims.l * 0.5);
      this.zIn = this.s.zDoor - 1.4 - v.spec.dims.l / 2;
      this.runFor = Math.max(1.2, (this.z - v.spec.dims.l * 0.3 - this.s.zDoor) / RUN + 0.5);
    } else { this.up = 0; this.runFor = 1.8; }
    this._to('reach');
    this._sound('motor', this.runFor);
    if (this.game.hud) this.game.hud.toast(this.s ? 'Hold on · the winch has you' : 'Hold on · the hoist has you', 'good');
  }

  _free(push = true) {
    const v = this.v;
    this.v = null;
    this.repairing = false;
    this.again = AGAIN;
    this._to('idle');
    this.wait = 0;
    if (!v) return;
    v.onSlip = false;
    if (push && this.s && !v.removed) v.setVelocity({ x: 0, y: 0, z: OFF });
  }

  _run(dt) {
    const v = this.v, s = this.s, c = v.controls || {};
    let P;
    if (this.state === 'reach' || this.state === 'latch') {
      // Drawn round square to the slip while the cradle comes down to it.
      const all = this.runFor + LATCH, k = smoothstep(0, 1, clamp01((this.t + (this.state === 'latch' ? this.runFor : 0)) / all));
      const to = s ? this._pose(v, this.z) : { x: this.h.x, y: this.level + 0.1, z: this.h.z, pitch: 0, yaw: this.h.heading };
      let turn = to.yaw - this.from.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      // A hoist takes it whichever way it lies.
      if (this.h && Math.abs(turn) > Math.PI / 2) turn -= Math.sign(turn) * Math.PI;
      const bob = 0.05 * Math.sin(this.game.clock * 1.8) * (1 - k);
      P = { x: lerp(this.from.x, to.x, k), y: lerp(this.from.y, to.y, k) + bob, z: lerp(this.from.z, to.z, k), yaw: this.from.yaw + turn * k, pitch: lerp(this.from.pitch, to.pitch, k), roll: this.from.roll * (1 - k) };
      this.yaw = P.yaw;
      if (this.state === 'reach' && this.t >= this.runFor) { this._to('latch'); this._sound('clank'); }
      else if (this.state === 'latch' && this.t >= LATCH) { this._to('haul'); this._sound('motor', s ? (this.z - this.zIn) / HAUL + 1.4 : LIFT / LIFT_PACE); }
    } else if (s) {
      if (this.state === 'haul') {
        const left = this.z - this.zIn;
        this.pace = Math.min(this.pace + EASE * dt, HAUL, Math.sqrt(2 * 1.6 * Math.max(0, left)) + 0.06);
        this.z = Math.max(this.zIn, this.z - this.pace * dt);
        if (left < 0.01) { this._to('work'); this._sound('clank'); }
      } else if (this.state === 'work') {
        this._mend(dt);
        if (!this.repairing && this.t > LEAST || (c.throttle > 0.6 && this.t > 0.8)) { this.repairing = false; this.pace = 0; this._to('down'); this._sound('motor', 3); }
      } else {
        if (this.door > 0.9) this.pace = Math.min(this.pace + EASE * dt, DOWN);
        this.z += this.pace * dt;
        if (this.z > s.zFoot + v.spec.dims.l * 0.35) { this._sound('splash'); this._free(); return; }
      }
      P = this._pose(v, this.z);
      P.roll = 0;
    } else {
      const go = this.state === 'haul' ? 1 : this.state === 'down' ? -1 : 0;
      this.up = clamp(this.up + go * LIFT_PACE * dt, 0, LIFT);
      if (this.state === 'haul' && this.up >= LIFT) this._to('work');
      else if (this.state === 'work') {
        this._mend(dt);
        if (!this.repairing && this.t > LEAST || (c.throttle > 0.6 && this.t > 0.8)) { this.repairing = false; this._to('down'); this._sound('motor', LIFT / LIFT_PACE); }
      } else if (this.state === 'down' && this.up <= 0) { this._sound('splash'); this._free(); return; }
      const sway = Math.sin(this.game.clock * 1.3) * 0.02 * (this.up / LIFT);
      P = { x: this.h.x, y: this.level + 0.1 + this.up, z: this.h.z, yaw: this.yaw, pitch: sway, roll: sway * 0.8 };
    }
    this._put(v, P, dt);
  }

  /** Mended a little at a time, the dents with it (game/dents.js). */
  _mend(dt) {
    const v = this.v;
    this.repairing = this._worn(v);
    if (!this.repairing) return;
    v.damage = Math.max(0, (v.damage || 0) - MEND * dt);
    if (v.damage < 0.002) v.damage = 0;
    if (v.disabled && v.damage < 0.9) v.disabled = false;
    if (this.t > 0.4 && (this.sparkIn = (this.sparkIn || 0) - dt) <= 0) { this.sparkIn = 0.9; this._sound('tool'); }
    // Nothing keeps it for ever.
    if (this.t > 14) { if (this.game.dents && this.game.dents.mend) this.game.dents.mend(v); this.repairing = false; }
  }

  _put(v, P, dt) {
    const b = v.body, was = b.translation(), k = dt > 0 ? 1 / dt : 0;
    _q.setFromEuler(_e.set(P.pitch, P.yaw, P.roll || 0, 'YXZ'));
    b.setLinvel({ x: (P.x - was.x) * k, y: (P.y - was.y) * k, z: (P.z - was.z) * k }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    b.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    // Where it is to be after this step's move, which its velocity takes it to.
  }

  /** On the panel the garages use (Hud), or null. */
  get readout() {
    if (!this.site) return null;
    const p = this.game.player;
    if (!p || !p.isBoat) return null;
    const pct = `${Math.round((1 - (p.damage || 0)) * 100)}%`, fill = 1 - (p.damage || 0);
    switch (this.state) {
      case 'reach': case 'latch': return { label: 'HOOKING ON', value: pct, fill, cls: 'wait' };
      case 'haul': return { label: 'HAULING IN', value: pct, fill, cls: 'wait' };
      case 'work': return this.repairing ? { label: 'REPAIRING', value: pct, fill, cls: 'work' } : { label: 'FULLY REPAIRED', value: '100%', fill: 1, cls: 'work' };
      case 'down': return { label: fill > 0.995 ? 'FULLY REPAIRED' : 'LAUNCHING', value: pct, fill, cls: 'work' };
      default: return this.near && this._worn(p) ? { label: this.s ? 'BACK ON TO THE SLIPWAY' : 'STOP UNDER THE HOIST', value: pct, fill, cls: 'wait' } : null;
    }
  }

  /** The camera, while it has you: off to one side and looking at the boat (game/camera.js). The one behind would be in the back wall. */
  view(pos, look) {
    const v = this.v;
    if (!v || window.__noSlipCam) return false;
    const p = v.position;
    if (this.h) {
      const o = this.h;
      pos.set(p.x - o.nx * 13 + o.tx * 7, this.level + 5.5, p.z - o.nz * 13 + o.tz * 7);
      look.set(p.x, p.y + 0.8, p.z);
      return true;
    }
    const s = this.s, k = smoothstep(0, 1, clamp01((s.zFoot - p.z) / (s.zFoot - this.zIn)));
    pos.set(s.x - lerp(10.5, 2.4, k), lerp(this.level + 4.2, s.yTop + 3.4, k), lerp(p.z + 9, s.zDoor + 8.5, k));
    look.set(p.x, p.y + 0.9, p.z - 1.5);
    return true;
  }

  // ------------------------------------------------------------------ how it looks

  _box(w, h, d, x, y, z, m, to) {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
    return o;
  }

  _rope(to) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6), this.m.steel);
    r.frustumCulled = false;
    to.add(r);
    return r;
  }

  /** A rope from a to b. */
  _stretch(r, a, b) {
    _d.copy(b).sub(a);
    const l = Math.max(0.01, _d.length());
    r.position.copy(a).addScaledVector(_d, 0.5);
    r.quaternion.setFromUnitVectors(UP, _d.divideScalar(l));
    r.scale.set(1, l, 1);
  }

  _mats() {
    this.m = {
      steel: mat(0x8d959c), dark: mat(0x2b3036), red: mat(0xc3202a), white: mat(0xf1f0ea), yellow: mat(0xe5a81c), blue: mat(0x1f3a6b),
      lamp: new THREE.MeshBasicMaterial({ color: 0xfff2cf }), beacon: new THREE.MeshBasicMaterial({ color: 0x5a3208 }),
    };
  }

  /** The cradle's hook: a shank and a bend of steel, on a pin at its foot. */
  _hook(to) {
    const pin = new THREE.Group(), bend = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.07, 8, 16, Math.PI * 1.25), this.m.yellow);
    bend.rotation.y = Math.PI / 2;
    bend.rotation.x = 0;
    bend.position.set(0, 0.62, 0.05);
    pin.add(bend);
    this._box(0.14, 0.62, 0.14, 0, 0.28, 0, this.m.yellow, pin);
    to.add(pin);
    return pin;
  }

  _buildSlip() {
    const s = this.s, scene = this.game.scene, G = (this.group = new THREE.Group());
    this._mats();
    G.name = 'slipway';
    // The roller door, in slats, hung from its top and rolled up into the drum over it.
    const door = (this.doorMesh = new THREE.Group());
    door.position.set(s.x, s.yTop + s.doorH, s.zDoor - 0.15);
    const n = 14, dh = s.doorH / n;
    for (let i = 0; i < n; i++) this._box(s.doorW, dh * 0.92, 0.1, 0, -dh * (i + 0.5), i % 2 ? 0.02 : 0, i === n - 1 ? this.m.yellow : this.m.blue, door);
    G.add(door);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, s.doorW + 0.3, 14).rotateZ(Math.PI / 2), this.m.steel);
    drum.position.set(s.x, s.yTop + s.doorH + 0.35, s.zDoor - 0.65);
    G.add(drum);
    this.doorBody = addStaticBox(this.game.world, s.x, s.yTop + s.doorH / 2, s.zDoor - 0.2, s.doorW / 2, s.doorH / 2, 0.15, GROUP.BUILDING);
    // The winch at the back: its bed, the motor, and the drum the cable winds on.
    const wz = s.zBack + 1.3;
    this._box(2.4, 0.3, 1.5, s.x, s.yTop + 0.15, wz, this.m.dark, G);
    this._box(0.8, 0.9, 0.9, s.x + 1.05, s.yTop + 0.75, wz, this.m.red, G);
    for (const o of [-0.55, 0.55]) this._box(0.12, 1.1, 0.9, s.x + o, s.yTop + 0.75, wz, this.m.steel, G);
    const reel = (this.reel = new THREE.Group());
    reel.position.set(s.x, s.yTop + 0.9, wz);
    reel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 1.0, 12).rotateZ(Math.PI / 2), this.m.dark));
    for (const o of [-0.5, 0.5]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 14).rotateZ(Math.PI / 2), this.m.yellow); f.position.x = o; reel.add(f); this._box(0.07, 0.9, 0.08, o * 1.1, 0, 0, this.m.dark, reel); }
    G.add(reel);
    // Strip lights, a bench, tyres to lie on, tools on the wall: a workshop.
    for (const o of [-2.4, 2.4]) this._box(0.3, 0.08, 9, s.x + o, s.yTop + s.doorH + 0.9, (s.zDoor + s.zBack) / 2, this.m.lamp, G);
    this._box(0.8, 0.9, 4.5, s.x - 4.1, s.yTop + 0.45, s.zBack + 4, this.m.dark, G);
    this._box(0.9, 0.08, 4.7, s.x - 4.1, s.yTop + 0.94, s.zBack + 4, this.m.steel, G);
    for (let i = 0; i < 4; i++) this._box(0.35, 0.35, 0.5, s.x - 4.1, s.yTop + 1.15, s.zBack + 2.4 + i * 1.05, i % 2 ? this.m.red : this.m.yellow, G);
    // The cradle on the rails: two runners, cross-beams red and white, its rollers, the hook, a lamp.
    const C = (this.cradle = new THREE.Group());
    for (const o of [-1.0, 1.0]) {
      this._box(0.16, 0.18, 3.0, o, 0.24, 0, this.m.steel, C);
      this._box(0.3, 0.16, 2.6, o * 0.72, 0.36, 0, this.m.dark, C).rotation.z = o * 0.35;     // the pads the keel sits between
      for (const z of [-1.25, 1.25]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.12, 10).rotateZ(Math.PI / 2), this.m.dark); w.position.set(o * 1.6, 0.16, z); C.add(w); }
    }
    for (let i = 0; i < 6; i++) for (const z of [-1.25, 1.25]) this._box(0.54, 0.16, 0.18, -1.35 + i * 0.54, 0.22, z, i % 2 ? this.m.white : this.m.red, C);
    this.hook = this._hook(C);
    this.hook.position.set(0, 0.2, 1.1);
    this.beacons = [this._box(0.2, 0.2, 0.2, 1.45, 0.45, -1.25, this.m.beacon, C)];
    G.add(C);
    this.beacons.push(this._box(0.35, 0.3, 0.35, s.x - s.doorW / 2 - 0.5, s.yTop + s.doorH + 0.5, s.zDoor + 0.3, this.m.beacon, G));
    this.ropes = [this._rope(G), this._rope(G)];
    G.add(...this._signs());
    scene.add(G);
    this.cz = s.zDoor - 2.5;
    this._draw(0);
  }

  _signs() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = '#1f3a6b'; x.fillRect(0, 0, 1024, 128);
    x.fillStyle = '#c3202a'; x.fillRect(0, 108, 1024, 20);
    x.fillStyle = '#ffffff'; x.font = '700 74px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('BOAT STATION · REPAIRS', 512, 56, 980);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    const m = new THREE.MeshLambertMaterial({ map: t }), s = this.s, out = [];
    for (const [z, r] of [[s.zDoor + 0.06, 0], [s.zBack - 0.36, Math.PI]]) {
      const o = new THREE.Mesh(new THREE.PlaneGeometry(8, 1), m);
      o.position.set(s.x, s.yTop + s.doorH + 0.95, z);
      o.rotation.y = r;
      out.push(o);
    }
    return out;
  }

  /** On the quay: two posts and an arm out over the water, four falls to two slings. */
  _buildHoist() {
    const h = this.h, G = (this.group = new THREE.Group());
    this._mats();
    G.name = 'boat-hoist';
    G.position.set(h.x, 0, h.z);
    G.rotation.y = Math.atan2(h.tx, h.tz);
    // In its own frame: z along the quay, and `sd` the side the quay is on (x).
    const sd = Math.sign(h.nx * h.tz - h.nz * h.tx) || 1, foot = h.out, top = h.quay + 6.2;
    this.top = top - 0.5;
    for (const z of [-2.2, 2.2]) {
      this._box(0.5, top - h.quay, 0.5, sd * foot, (top + h.quay) / 2, z, this.m.blue, G);
      this._box(1.1, 0.25, 1.1, sd * foot, h.quay + 0.12, z, this.m.dark, G);
      this._box(foot + 2.2, 0.45, 0.4, sd * (foot - 1.6) / 2, top, z, this.m.yellow, G);
      const brace = this._box(0.22, 3.2, 0.22, sd * (foot - 1.05), top - 1.2, z, this.m.blue, G);
      brace.rotation.z = sd * 0.75;
      const p = _a.set(sd * foot, 0, z).applyAxisAngle(UP, G.rotation.y);
      addStaticBox(this.game.world, h.x + p.x, (top + h.quay) / 2, h.z + p.z, 0.3, (top - h.quay) / 2, 0.3, GROUP.BUILDING, G.rotation.y);
    }
    this._box(0.4, 0.4, 5.2, 0, top + 0.1, 0, this.m.yellow, G);
    this._box(1.2, 0.8, 1.2, sd * (foot - 0.8), top + 0.6, 0, this.m.red, G);
    this.beacons = [this._box(0.3, 0.3, 0.3, sd * foot, top + 0.45, 2.2, this.m.beacon, G)];
    this.slings = new THREE.Group();
    for (const z of [-1.9, 1.9]) {
      const belt = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.07, 6, 20, Math.PI), this.m.yellow);
      belt.rotation.z = Math.PI;
      belt.position.set(0, 0.35, z);
      belt.scale.set(1, 0.75, 2.4);
      this.slings.add(belt);
      this._box(2.9, 0.16, 0.2, 0, 2.2, z, this.m.steel, this.slings);
      for (const o of [-1.35, 1.35]) this._box(0.05, 1.9, 0.05, o, 1.28, z, this.m.steel, this.slings);
    }
    G.add(this.slings);
    this.ropes = [this._rope(G), this._rope(G)];
    this.game.scene.add(G);
    this.sy = this.top - 3;
    this._draw(0);
  }

  _draw(dt) {
    const busy = this.state !== 'idle', on = busy && Math.floor(performance.now() / 230) % 2 === 0;
    this.m.beacon.color.setHex(on ? 0xffa41c : 0x5a3208);
    if (this.h) {
      // The slings: up under the arm; down in the water when it comes for you; then with the boat.
      const under = this.v ? this.level + 0.1 + (this.up || 0) - this._keel(this.v) - 0.12 : 0;
      const want = !busy ? this.top - 3 : under + (this.state === 'reach' ? -0.5 : 0.0);
      const k = this.state === 'reach' ? (want - this.sy) * Math.min(1, dt / Math.max(dt, this.runFor - this.t)) : (want - this.sy) * Math.min(1, dt * (busy ? 14 : 1.2));
      this.sy += k;
      this.slings.position.y = this.sy + 0.65;
      // (Either way round is the same to a sling: the falls crossed over with the boat's bow the other way.)
      if (this.v) { const w = this.yaw - this.group.rotation.y; this.slings.rotation.y = w - Math.PI * Math.round(w / Math.PI); } else this.slings.rotation.y *= Math.max(0, 1 - dt);
      for (const [i, z] of [-1.9, 1.9].entries()) this._stretch(this.ropes[i], _a.set(0, this.top, z), _b.set(0, this.sy + 2.85, z).applyAxisAngle(UP, this.slings.rotation.y));
      return;
    }
    const s = this.s, was = this.cz, v = this.v, under = v ? this.z - v.spec.dims.l * 0.12 : 0;
    if (!busy) this.cz += clamp(s.zDoor - 2.5 - this.cz, -dt * 5, dt * 5);
    else if (this.state === 'reach') this.cz = lerp(s.zDoor - 2.5, under, smoothstep(0, 1, clamp01(this.t / this.runFor)));
    else this.cz = under;
    const open = busy || this.cz > s.zDoor - 2.4;
    this.door = clamp01(this.door + (open ? dt : -dt) / DOOR_FOR);
    const shut = Math.max(0.04, 1 - smoothstep(0, 1, this.door));
    this.doorMesh.scale.y = shut;
    const solid = shut > 0.6;
    if (solid !== this._solid) {
      this._solid = solid;
      const c = this.doorBody.collider(0);
      if (c) c.setCollisionGroups(solid ? groups(GROUP.BUILDING, 0xFFFF) : groups(0, 0));
    }
    const y0 = this._top(this.cz - 1.3), y1 = this._top(this.cz + 1.3), y = (y0 + y1) / 2;
    this.cradle.position.set(s.x, y, this.cz);
    this.cradle.rotation.x = Math.atan2(y0 - y1, 2.6);
    // The hook lies back on the way down, and swings up to take hold.
    const up = this.state === 'latch' ? smoothstep(0, 1, clamp01(this.t / (LATCH * 0.7))) : !busy || this.state === 'reach' ? 0 : 1;
    this.hook.rotation.x = lerp(1.35, 0.12, up);
    this.reel.rotation.x += (this.cz - was) / 0.32;
    _a.set(s.x, s.yTop + 0.9, s.zBack + 1.3);
    const sill = _b.set(s.x, s.yTop + 0.42, Math.min(s.zDoor + 0.2, this.cz - 1.6));
    this._stretch(this.ropes[0], _a, sill);
    this._stretch(this.ropes[1], _c.copy(sill), _a.set(s.x, y + 0.3 + Math.sin(this.cradle.rotation.x) * 1.3, this.cz - 1.3));
  }

  // ------------------------------------------------------------------ how it sounds

  _sound(kind, secs = 1) {
    const A = this.game.audio;
    if (!A || !A.ready || A.muted || !A.ctx || A.ctx.state !== 'running') return;
    try {
      const ctx = A.ctx, now = ctx.currentTime, out = ctx.createGain();
      out.connect(A.master);
      if (kind === 'motor') {
        // An electric winch: a low hum and its gears' whine, running up and down again.
        out.gain.setValueAtTime(0.0001, now);
        out.gain.linearRampToValueAtTime(0.07, now + 0.35);
        out.gain.setValueAtTime(0.07, now + Math.max(0.4, secs - 0.4));
        out.gain.linearRampToValueAtTime(0.0001, now + secs);
        for (const [f, w, l] of [[58, 'sawtooth', 0.8], [116, 'square', 0.22], [392, 'triangle', 0.4]]) {
          const o = ctx.createOscillator(), q = ctx.createGain();
          o.type = w;
          o.frequency.setValueAtTime(f * 0.6, now); o.frequency.linearRampToValueAtTime(f, now + 0.6);
          q.gain.value = l;
          o.connect(q); q.connect(out); o.start(now); o.stop(now + secs);
        }
        return;
      }
      const noise = kind === 'splash', len = noise ? 0.9 : kind === 'tool' ? 0.35 : 0.3;
      out.gain.setValueAtTime(noise ? 0.16 : 0.13, now);
      out.gain.exponentialRampToValueAtTime(0.0001, now + len);
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
      src.buffer = A.noiseBuffer; src.loop = true;
      f.type = 'bandpass'; f.frequency.value = noise ? 700 : kind === 'tool' ? 4200 : 1500; f.Q.value = noise ? 0.7 : 5;
      src.connect(f); f.connect(out); src.start(now); src.stop(now + len);
      if (kind === 'clank') for (const h of [310, 742, 1190]) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = h; o.connect(out); o.start(now); o.stop(now + len); }
    } catch (e) { /* no sound for it */ }
  }

  reset() { if (this.v) this._free(false); this.again = 0; this.state = 'idle'; }
}
