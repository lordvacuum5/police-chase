// Cars catching fire and blowing up: "I want cars to now be able to blow up ... once smoke appears, the police cars will be disabled.
// But if you keep ramming them, then it might like catch fire and then blow up. Then fire engines will be called ... a fire engine
// per car ... police cars [that] have a massive fall when they land on their roof, for example, or go like really fast into a tree,
// they should just blow up ... make sure that I never do like a little bump and then it'll blow up. It should only happen if there's
// a big bump, massive smash." Police and civilian cars; never a person's.
//
// What blows one up, from Vehicle.bigHit (the hardest knock since last looked, m/s of change):
//   - anything of BLOW or more in one go (about 40 mph to nothing);
//   - landing on its roof from ROOF_FALL, or coming down from FALL whichever way up;
//   - already disabled (smoking): RAMS hard rams, RAM or more each, a HARD_RAM counting two -- then it burns FUSE s and goes up.
// The car is taken away and a wreck put in its place: its own model, burnt and buckled, loose to be shoved about.

import * as THREE from 'three';
import { RAPIER, groups, GROUP } from '../physics/world.js';
import { session } from '../net/session.js';

/** One knock that does it, m/s; a fall landed on the roof; a fall landed any way (vertical speed stopped). */
const BLOW = 18, ROOF_FALL = 8.5, FALL = 16;
/** A ram on a disabled car that counts; one that counts twice; how many; no sooner than this after it was disabled, or each other, s. */
const RAM = 5, HARD_RAM = 10, RAMS = 3, SETTLE = 1.2, BETWEEN = 0.8;
/** A civilian car's damage past which it smokes and counts as done for. */
const WRECKED_CIVIL = 0.7;
/** Alight this long before it goes, s (and up to half as long again). A hard knock then sets it off at once. */
const FUSE = 3.5;
/** The blast: its reach, m, the shove at its middle, m/s, and the damage. */
const REACH = 9, SHOVE = 7, HURT = 0.14;
/** Wrecks kept at once. */
const WRECKS = 8;

export class Burnout {
  constructor(game) {
    this.game = game;
    this.wrecks = [];
    this.burning = new Map();
    this.fx = [];
    this.debris = [];
    this._queue = [];
    this._tex = null;
  }

  /** Cars that can: police and civilian cars driven by the computer. */
  _can(v) {
    const g = this.game;
    return v && !v.removed && v !== g.player && v !== g.quarry && !v.remote && !v.isSuspect && !v.isAircraft && !v.dormant
      && !(v.spec && v.spec.boat)
      // (A civilian car is never "disabled" to the rest of the game; it can still go up.)
      && (v.isTraffic || (v.isPolice && !(v.spec && v.spec.neverDisabled)));
  }

  /** Off in the daily (the same run for everybody) and on a joined game (the host's say: `boom`). */
  get off() { return window.__noBurnout || !!this.game.daily || (session.active && !session.isHost); }

  update(dt) {
    const g = this.game, now = g.clock || 0;
    if (!this.off) {
      for (const v of g.vehicles) {
        const hit = v.bigHit;
        v.bigHit = null;
        // Smoking and done for: a police car disabled; a civilian one knocked about badly enough.
        const dead = v.disabled || (v.isTraffic && (v.damage || 0) >= WRECKED_CIVIL);
        if (dead && v._deadAt === undefined) v._deadAt = now;
        if (!dead) v._deadAt = v._rams = undefined;
        if (!hit || !this._can(v)) continue;
        const roofed = v.up.y < 0.25;
        if (hit.dv >= BLOW || (roofed && hit.fall >= ROOF_FALL) || hit.fall >= FALL) { this.explode(v); break; }
        if (this.burning.has(v)) { if (hit.dv >= HARD_RAM) { this.explode(v); break; } continue; }
        if (!dead || hit.dv < RAM || now - v._deadAt < SETTLE || now - (v._ramAt || -9) < BETWEEN) continue;
        v._ramAt = now;
        v._rams = (v._rams || 0) + (hit.dv >= HARD_RAM ? 2 : 1);
        if (v._rams >= RAMS) this.burning.set(v, { left: FUSE * (1 + Math.random() * 0.5), puff: 0 });
      }
      for (const [v, b] of this.burning) {
        if (v.removed) { this.burning.delete(v); continue; }
        b.left -= dt;
        b.puff -= dt;
        v.smoking = true;
        // Small at first, under the bonnet, and grown by the time it goes.
        b.full ??= b.left + dt;
        const grown = 1 - Math.max(0, b.left) / b.full;
        const ahead = v.spec.dims.l * 0.3 * (1 - grown);
        if (g.carFire) g.carFire.add(v.position.x + v.forward.x * ahead, v.position.y, v.position.z + v.forward.z * ahead,
          v.forward.x, v.forward.z, 0.15 + 0.85 * grown, 1.3, g.clock);
        if (b.puff <= 0) { b.puff = 0.3; this._smoke(v.position, 0.14 + 0.2 * grown, 0.8 + grown); }
        if (b.left <= 0) { this.explode(v); break; }
      }
    } else for (const v of g.vehicles) v.bigHit = null;
    this._wrecksUpdate(dt);
    this._fxUpdate(dt);
    this._calls();
  }

  /** The car gone and its wreck in its place, with the bang. */
  explode(v) {
    const g = this.game;
    this.burning.delete(v);
    if (!v || v.removed || !v.view) return;
    if (v.isPolice && g.heat && g.heat.wrecked) g.heat.wrecked(v);
    const at = v.position.clone(), lv = v.body.linvel(), q = v.body.rotation(), t = v.body.translation();
    const dims = v.spec.dims, police = v.isPolice;
    if (session.active && session.isHost) session.sendEvent('boom', { x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10, z: Math.round(at.z * 10) / 10 });
    const mesh = burnt(v.view), off = hull(mesh, v, t, q);
    this._take(v);
    this._wreck(mesh, t, q, off, { x: lv.x * 0.6, y: Math.max(0, lv.y * 0.3) + 4, z: lv.z * 0.6 }, v.spec, police);
    this._blast(at, dims, lv);
  }

  /** Away with the car itself, by whoever has it. */
  _take(v) {
    const g = this.game;
    const was = v.body && v.body.translation && { t: v.body.translation(), q: v.body.rotation() };
    const unit = g.dispatcher && g.dispatcher.units.find((u) => u.vehicle === v);
    if (unit) { g.dispatcher.retire(unit); if (!v.removed && g.vehicles.includes(v)) g.removeVehicle(v); }
    else {
      const c = g.traffic && g.traffic.recordOf(v);
      if (c) g.traffic._remove(c); else g.removeVehicle(v);
    }
    v.removed = true;
    // Whoever is still holding it (a camera, a voice line, a call-out) must be able to touch it: a removed Rapier body panics and
    // the game stops.
    if (was && v.destroyed) { v.body = inert(was); v.collider = inert(was); }
  }

  /** `off`: where the model's own origin sits from the body's, in the body's frame (hull). */
  _wreck(mesh, t, q, off, vel, spec, police) {
    const g = this.game, d = spec.dims;
    g.scene.add(mesh);
    const body = g.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(t.x, t.y + 0.1, t.z).setRotation(q)
      .setLinvel(vel.x, vel.y, vel.z).setAngvel({ x: (Math.random() - 0.5) * 1.6, y: (Math.random() - 0.5) * 3, z: (Math.random() - 0.5) * 1.6 })
      .setLinearDamping(0.25).setAngularDamping(1.2).setCcdEnabled(true));
    // Sat on its bare rims: from just under them to the sagged roof.
    const low = off.y + 0.12, top = off.y + d.h * 0.85;
    g.world.createCollider(RAPIER.ColliderDesc.cuboid(d.w * 0.5, (top - low) * 0.5, d.l * 0.48)
      .setTranslation(off.x, (top + low) * 0.5, off.z).setMass(spec.mass || 1400).setFriction(0.9).setRestitution(0.05)
      .setCollisionGroups(groups(GROUP.VEHICLE, 0xFFFF)), body);
    const w = { mesh, body, age: 0, burn: 40, puff: 0, police, l: d.l, position: new THREE.Vector3(t.x, t.y, t.z), forward: new THREE.Vector3(0, 0, 1),
      spec, removed: false, told: false, off };
    this._pose(w);
    this.wrecks.push(w);
    while (this.wrecks.length > WRECKS) this._drop(0);
    this._queue.push(w);
  }

  _pose(w) {
    const t = w.body.translation(), q = w.body.rotation();
    w.mesh.quaternion.set(q.x, q.y, q.z, q.w);
    w.mesh.position.copy(w.off).applyQuaternion(w.mesh.quaternion);
    w.mesh.position.x += t.x; w.mesh.position.y += t.y; w.mesh.position.z += t.z;
  }

  /**
   * On the ground. A car rides `heightAt` on its wheels and has nothing solid under it, so a wreck is held there too: its model's
   * origin (where the tyres met the road) on the ground, settled to lie as the ground does, scraping to a stop.
   */
  _ground(w, dt) {
    const H = this.game.sim && this.game.sim.heightAt;
    if (!H) return;
    const b = w.body, t = b.translation(), q = _q.copy(b.rotation()), up = _n.set(0, 1, 0).applyQuaternion(q);
    // Where the model's origin is now, and the road under it.
    const o = _o.copy(w.off).applyQuaternion(q), rest = H(t.x + o.x, t.z + o.z, t.y) - w.off.y * Math.max(0.3, up.y);
    if (t.y > rest + 0.04) return;
    const v = b.linvel(), a = b.angvel(), k = Math.max(0, 1 - 2.2 * dt);
    b.setTranslation({ x: t.x, y: rest, z: t.z }, true);
    b.setLinvel({ x: v.x * k, y: v.y < -3 ? -v.y * 0.2 : Math.max(0, v.y), z: v.z * k }, true);
    b.setAngvel({ x: a.x * 0.6, y: a.y * k, z: a.z * 0.6 }, true);
    // Over on to its bare wheels, along the slope.
    const f = _f.set(0, 0, 1).applyQuaternion(q);
    f.y = 0;
    f.normalize();
    const x = t.x, z = t.z, n = _n.set(H(x - 1, z, t.y) - H(x + 1, z, t.y), 2, H(x, z - 1, t.y) - H(x, z + 1, t.y)).normalize();
    f.addScaledVector(n, -f.dot(n)).normalize();
    _m.makeBasis(_o.crossVectors(n, f), n, f);
    q.slerp(_want.setFromRotationMatrix(_m), Math.min(1, dt * 5));
    b.setRotation(q, true);
  }

  _drop(i) {
    const w = this.wrecks[i], g = this.game;
    w.removed = true;
    g.scene.remove(w.mesh);
    w.mesh.traverse((o) => { if (o.isMesh && !o.userData.shared) o.geometry.dispose(); });
    g.world.removeRigidBody(w.body);
    this.wrecks.splice(i, 1);
  }

  /** A fire engine for each, once it has come to rest: one fire at a time, so the rest wait their turn (Emergency.wreckFire). */
  _calls() {
    const em = this.game.emergency;
    if (!em || em.mirror || !this._queue.length) return;
    const w = this._queue[0];
    if (w.removed) { this._queue.shift(); return; }
    if (w.age < 2.5) return;
    if (em.wreckFire && em.wreckFire(w)) { w.told = true; this._queue.shift(); }
    else if (w.age > 90) this._queue.shift();
  }

  _wrecksUpdate(dt) {
    const g = this.game, p = g.player && g.player.position;
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i], t = w.body.translation();
      w.age += dt;
      this._ground(w, dt);
      this._pose(w);
      w.position.set(t.x, t.y, t.z);
      w.forward.set(0, 0, 1).applyQuaternion(w.mesh.quaternion);
      // Alight until a hose has had it, or it burns itself out.
      const em = g.emergency, f = em && em.fire;
      const doused = w.told && (!f || f.kind !== 'car' || f.out);
      w.burn -= dt * (doused ? 8 : 1);
      // Ours till the fire service has it (its own cells draw it then).
      if (w.burn > 0 && !(w.told && !doused) && g.carFire) {
        g.carFire.add(w.position.x, w.position.y, w.position.z, w.forward.x, w.forward.z, Math.min(1, w.burn / 25), i * 2.7, g.clock);
      }
      w.puff -= dt;
      if (w.puff <= 0 && w.age < 120) {
        // Once the fire service has it, its flames and smoke are the fire's own (Emergency): only little licks of ours, or you could
        // not see the wreck for them.
        const theirs = w.told && !doused;
        w.puff = theirs ? 0.5 : w.burn > 0 ? 0.14 : 0.3;
        if (!theirs) this._smoke(w.position, w.burn > 0 ? 0.14 : 0.3, w.burn > 0 ? 1.7 : 1.2);
      }
      // Cleared away once it has been a while and you are not there to see it go.
      if (p && w.age > 90 && w.position.distanceTo(p) > 250) this._drop(i);
    }
  }

  // ------------------------------------------------------------------ the bang

  _blast(at, dims, lv) {
    const g = this.game;
    // The flash, the ball of fire rolling up and out, black smoke after it, sparks, and bits of the car.
    this._sprite('glow', at.x, at.y + 0.8, at.z, 0, 0, 0, 0.18, 9, 16, 0xfff2c0, 1, true);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.283, s = 1 + Math.random() * 4.5, up = 1.5 + Math.random() * 5;
      this._sprite('puff', at.x + Math.cos(a) * 0.8, at.y + 0.6 + Math.random(), at.z + Math.sin(a) * 0.8, Math.cos(a) * s, up, Math.sin(a) * s,
        0.35 + Math.random() * 0.5, 1.2, 3.6 + Math.random() * 2, i % 3 ? 0xff6a10 : 0xffb030, 0.7, true);
    }
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.283, s = Math.random() * 2.5;
      this._sprite('puff', at.x + Math.cos(a), at.y + 1 + Math.random() * 1.5, at.z + Math.sin(a), Math.cos(a) * s, 2 + Math.random() * 3.5, Math.sin(a) * s,
        2 + Math.random() * 2, 1.8, 6 + Math.random() * 3, 0x1a1715, 0.75, false);
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * 6.283, s = 4 + Math.random() * 10;
      this._sprite('glow', at.x, at.y + 0.8, at.z, Math.cos(a) * s, 3 + Math.random() * 8, Math.sin(a) * s, 0.5 + Math.random() * 0.8, 0.28, 0.1, 0xffb050, 1, true, 14);
    }
    this._chunks(at, lv, dims);
    this._scorch(at, dims.l * 0.9);
    // Shoved and singed, whatever is by it.
    for (const o of g.vehicles) {
      if (!o || o.removed || o.dormant || o.isAircraft) continue;
      const d = o.position.distanceTo(at);
      if (d > REACH) continue;
      const k = 1 - d / REACH, dx = (o.position.x - at.x) / (d || 1), dz = (o.position.z - at.z) / (d || 1), v = o.body.linvel();
      o.body.setLinvel({ x: v.x + dx * SHOVE * k, y: v.y + SHOVE * 0.35 * k, z: v.z + dz * SHOVE * k }, true);
      o.applyDamage(HURT * k);
    }
    const p = g.player && g.player.position;
    const d = p ? p.distanceTo(at) : 1e9;
    if (g.camera3 && d < 60) g.camera3.impulse(1.1 * (1 - d / 60));
    if (g.audio && g.audio.boom) g.audio.boom(Math.max(0, 1 - d / 350));
  }

  _smoke(pos, opacity, size) {
    this._sprite('puff', pos.x + (Math.random() - 0.5) * 0.7, pos.y + 1.4, pos.z + (Math.random() - 0.5) * 0.7,
      (Math.random() - 0.5) * 0.6 + 0.4, 1.8 + Math.random(), (Math.random() - 0.5) * 0.6, 3.5, size * 0.6, size * 2.2, 0x141210, opacity * 2.4, false);
  }

  _sprite(kind, x, y, z, vx, vy, vz, life, from, to, colour, opacity, add, fall = 0) {
    if (this.fx.length > 420) return;
    const tex = this._textures()[kind];
    const m = new THREE.SpriteMaterial({ map: tex, color: colour, transparent: true, opacity, depthWrite: false,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
    const s = new THREE.Sprite(m);
    s.position.set(x, y, z);
    s.scale.setScalar(from);
    s.renderOrder = 6;
    this.game.scene.add(s);
    this.fx.push({ s, vx, vy, vz, life, age: 0, from, to, opacity, fall });
  }

  _fxUpdate(dt) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i];
      e.age += dt;
      const t = e.age / e.life;
      if (t >= 1) { this.game.scene.remove(e.s); e.s.material.dispose(); this.fx.splice(i, 1); continue; }
      e.vy -= e.fall * dt;
      const drag = e.fall ? 0.4 : 1.3;
      e.vx *= 1 - drag * dt; e.vz *= 1 - drag * dt; if (!e.fall) e.vy *= 1 - 0.5 * dt;
      e.s.position.x += e.vx * dt; e.s.position.y += e.vy * dt; e.s.position.z += e.vz * dt;
      e.s.scale.setScalar(e.from + (e.to - e.from) * Math.sqrt(t));
      e.s.material.opacity = e.opacity * (t < 0.55 ? 1 : (1 - t) / 0.45);
    }
    const H = this.game.sim && this.game.sim.heightAt;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      if (d.age > 25) { this.game.scene.remove(d.m); d.m.geometry.dispose(); this.debris.splice(i, 1); continue; }
      if (d.rest) continue;
      d.v.y -= 9.81 * dt;
      d.m.position.addScaledVector(d.v, dt);
      d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
      const floor = (H ? H(d.m.position.x, d.m.position.z, d.m.position.y + 1) : 0) + 0.06;
      if (d.m.position.y < floor) {
        d.m.position.y = floor;
        if (Math.abs(d.v.y) < 2) { d.rest = true; d.m.rotation.x = d.m.rotation.z = 0; }
        d.v.y *= -0.3; d.v.x *= 0.5; d.v.z *= 0.5; d.w.multiplyScalar(0.5);
      }
    }
  }

  /** Panels, a wheel or two and scraps, flung out. */
  _chunks(at, lv, dims) {
    if (!this._char) this._char = [0x17130f, 0x2b211a, 0x4a2c1a].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    for (let i = 0; i < 16; i++) {
      const wheel = i < 2;
      const geo = wheel ? new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10).rotateZ(Math.PI / 2)
        : i < 6 ? new THREE.BoxGeometry(0.5 + Math.random() * 0.7, 0.04, 0.4 + Math.random() * 0.5) : new THREE.BoxGeometry(0.08 + Math.random() * 0.2, 0.06, 0.1 + Math.random() * 0.25);
      const m = new THREE.Mesh(geo, this._char[wheel ? 0 : i % 3]);
      const a = Math.random() * 6.283, s = 2 + Math.random() * 8;
      m.position.set(at.x + Math.cos(a) * dims.w * 0.4, at.y + 0.5 + Math.random() * 0.6, at.z + Math.sin(a) * dims.w * 0.4);
      this.game.scene.add(m);
      this.debris.push({ m, age: 0, rest: false, v: new THREE.Vector3(Math.cos(a) * s + lv.x * 0.4, 3 + Math.random() * 7, Math.sin(a) * s + lv.z * 0.4),
        w: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14) });
    }
  }

  _scorch(at, r) {
    const H = this.game.sim && this.game.sim.heightAt;
    const geo = new THREE.CircleGeometry(r, 20);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, (H ? H(at.x + p.getX(i), at.z + p.getZ(i), at.y + 1) : 0) + 0.05);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this._textures().puff, color: 0x000000, transparent: true, opacity: 0.85,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    m.position.set(at.x, 0, at.z);
    this.game.scene.add(m);
    (this.scorches || (this.scorches = [])).push(m);
    while (this.scorches.length > 12) { const o = this.scorches.shift(); this.game.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }

  _textures() {
    if (this._tex) return this._tex;
    const make = (stops, lumpy) => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      const blob = (x, y, r, a) => {
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        for (const [at, al] of stops) grd.addColorStop(at, `rgba(255,255,255,${al * a})`);
        g.fillStyle = grd;
        g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
      };
      if (lumpy) for (let i = 0; i < 14; i++) blob(64 + Math.cos(i * 2.4) * (8 + i * 1.8), 64 + Math.sin(i * 2.4) * (8 + i * 1.8), 24 - i * 0.6, 0.6);
      blob(64, 64, lumpy ? 44 : 63, 1);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    this._tex = { puff: make([[0, 0.95], [0.6, 0.55], [1, 0]], true), glow: make([[0, 1], [0.25, 0.7], [1, 0]], false) };
    return this._tex;
  }

  /** All gone: a new game. */
  reset() {
    while (this.wrecks.length) this._drop(0);
    for (const e of this.fx) { this.game.scene.remove(e.s); e.s.material.dispose(); }
    for (const d of this.debris) { this.game.scene.remove(d.m); d.m.geometry.dispose(); }
    for (const m of this.scorches || []) { this.game.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.fx = []; this.debris = []; this.scorches = []; this._queue = []; this.burning.clear();
  }

  /** On a joined game: the host's says one blew up here. The nearest of its cars we are drawing, if it is still there. */
  netBoom(msg) {
    const g = this.game, at = new THREE.Vector3(msg.x, msg.y, msg.z);
    let best = null, bd = 8;
    for (const v of g.vehicles) {
      if (v === g.player || !v.remote || v.removed) continue;
      const d = v.position.distanceTo(at);
      if (d < bd) { bd = d; best = v; }
    }
    if (!best || !best.view) { this._blast(at, { w: 1.9, l: 4.5 }, { x: 0, y: 0, z: 0 }); return; }
    // Drawn gone till the host stops sending it; its wreck here is our own.
    const t = best.body.translation(), q = best.body.rotation(), mesh = burnt(best.view), off = hull(mesh, best, t, q);
    best.view.visible = false;
    this._wreck(mesh, t, q, off, { x: 0, y: 4, z: 0 }, best.spec, best.isPolice);
    this._queue.length = 0;
    this._blast(at, best.spec.dims, { x: 0, y: 0, z: 0 });
  }
}

/** Stands for a destroyed car's body: where it last was, at rest, and nothing done by anything asked of it. */
function inert({ t, q }) {
  const still = { x: 0, y: 0, z: 0 };
  const has = { translation: () => ({ ...t }), rotation: () => ({ ...q }), linvel: () => ({ ...still }), angvel: () => ({ ...still }), mass: () => 1 };
  return new Proxy(has, { get: (o, k) => o[k] || (() => undefined) });
}

let BURNT = null, RIM = null;
const _q = new THREE.Quaternion(), _want = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _n = new THREE.Vector3(), _o = new THREE.Vector3(), _f = new THREE.Vector3();

/** The model's origin from the body's, in the body's frame; and the four bare rims put on where its wheels were. */
function hull(mesh, v, t, q) {
  // As the physics has it now, not as it was last drawn (nothing draws it in a headless run, or off the screen).
  v.view.position.copy(v.position);
  v.view.quaternion.copy(v.quaternion);
  const back = new THREE.Quaternion(q.x, q.y, q.z, q.w).invert();
  const off = v.view.position.clone().sub(new THREE.Vector3(t.x, t.y, t.z)).applyQuaternion(back);
  if (!RIM) RIM = [new THREE.CylinderGeometry(0.23, 0.23, 0.24, 12).rotateZ(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x241b15, flatShading: true })];
  const unturn = v.view.quaternion.clone().invert(), at = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    v.wheelCentre(i, at, { position: v.view.position, quaternion: v.view.quaternion, up: new THREE.Vector3(0, 1, 0).applyQuaternion(v.view.quaternion) });
    at.sub(v.view.position).applyQuaternion(unturn);
    const rim = new THREE.Mesh(RIM[0], RIM[1]);
    rim.position.set(at.x, 0.3, at.z);
    rim.rotation.z = (Math.random() - 0.5) * 0.4;
    rim.userData.shared = true;
    mesh.add(rim);
  }
  return off;
}

/**
 * The car's own model after the fire: its glass and lamps gone, the panels buckled and the roof pushed down, every bit of it charred,
 * with rust where the paint has burnt off and pale ash on top.
 */
const CHARRED = new Map();

/** A car's paint after the fire: the same picture, near black, with rust come through and pale ash where it burnt hottest. */
function charred(map) {
  let out = CHARRED.get(map.uuid);
  if (out) return out;
  const size = 1024, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(map.image, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size), d = img.data;
  const blot = (x, y, a, b) => Math.sin(x / a + 2 * Math.sin(y / b)) * Math.sin(y / a + 2 * Math.sin(x / b));
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      const lum = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
      const speck = ((x * 73856093) ^ (y * 19349663)) & 15;
      // The paint: what was light left a little lighter, so the glass and the arches still read.
      let r = 7 + lum * 0.2, g = 6 + lum * 0.17, b = 5 + lum * 0.155;
      const rust = blot(x, y, 37, 61) + 0.5 * blot(x, y, 13, 19);
      if (lum > 80 && rust > 0.45) {
        const k = Math.min(1, (rust - 0.45) * 2.5);
        r += (78 + speck - r) * k; g += (34 + speck * 0.5 - g) * k; b += (14 - b) * k;
      }
      const ash = blot(x + 311, y + 97, 53, 29);
      if (lum > 80 && ash > 0.6) {
        const k = Math.min(1, (ash - 0.6) * 2.5);
        r += (92 + speck - r) * k; g += (88 + speck - g) * k; b += (82 + speck - b) * k;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = map.flipY;
  tex.colorSpace = map.colorSpace;
  tex.wrapS = map.wrapS;
  tex.wrapT = map.wrapT;
  out = new THREE.MeshLambertMaterial({ map: tex, flatShading: true, side: THREE.DoubleSide });
  CHARRED.set(map.uuid, out);
  return out;
}

export function burnt(view) {
  if (!BURNT) BURNT = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const out = view.clone(true);
  out.visible = true;
  const gone = [];
  // The same buckling at the same place, so that panels which met still meet.
  const noise = (x, y, z, k) => Math.sin(x * 7.3 + k) * Math.sin(y * 9.1 + k * 2) * Math.sin(z * 4.7 + k * 3);
  const c = new THREE.Color();
  out.traverse((o) => {
    if (o.isSprite || o.isLight || o.isPoints || o.isLine) { gone.push(o); return; }
    if (!o.isMesh) return;
    o.visible = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.every((m) => m && m.transparent)) { gone.push(o); return; }
    const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    const p = src.attributes.position, colour = new Float32Array(p.count * 3), was = src.attributes.color;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // Buckled, but still the car it was: a few centimetres of ripple, and the roof sat down.
      const nx = noise(x * 0.45, y * 0.45, z * 0.45, 1), ny = noise(x * 0.4, y * 0.4, z * 0.4, 5);
      x += nx * 0.05;
      if (y > 1.05) y -= (y - 1.05) * 0.4 + Math.abs(ny) * 0.06;
      else if (z > 0.9 && y > 0.6) y += Math.max(0, noise(x * 0.3, 0, z * 0.3, 2)) * 0.12;
      p.setXYZ(i, x, y, z);
      const t = noise(x * 0.22, y * 0.3, z * 0.2, 13), grain = Math.abs(noise(x * 0.9, y * 0.9, z * 0.9, 9));
      // What was glass or black trim is a hole now: the windows burnt out, which is what says "car".
      if (was && Math.max(was.getX(i), was.getY(i), was.getZ(i)) < 0.015) c.setRGB(0.002, 0.002, 0.002);
      else if (t > 0.3) c.setRGB(0.09 + grain * 0.05, 0.034 + grain * 0.012, 0.014);
      else if (t < -0.35 && y > 0.7) c.setRGB(0.085, 0.08, 0.075);
      else c.setRGB(0.02 + grain * 0.025, 0.018 + grain * 0.018, 0.017 + grain * 0.012);
      colour[i * 3] = c.r; colour[i * 3 + 1] = c.g; colour[i * 3 + 2] = c.b;
    }
    src.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    // A model with a painted skin keeps it, burnt: its windows, doors and arches are in the paint.
    const map = mats.find((m) => m && m.map && m.map.image);
    src.clearGroups();
    src.computeVertexNormals();
    o.geometry = src;
    o.material = map ? charred(map.map) : BURNT;
    o.castShadow = true;
    o.frustumCulled = false;
  });
  for (const o of gone) if (o.parent) o.parent.remove(o);
  return out;
}
