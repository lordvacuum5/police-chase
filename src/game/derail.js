// The train coming off the rails where you can see it. "Same with the train, you need to be able to see it derail and make it look really
// good." And: "for the train and the plane ... a massive explosion sound as it hits the ground".
//
// How: when a train crash is due (Emergency.startTrainCrash's turn), it waits for a level crossing in view, ARM_FOR s at most (then the
// old one, out of sight). The train is given a run of its own (Railway.forced) from out of view, at full speed, the barriers coming
// down for it as for any train; just short of the crossing it comes off. The carriages are moved here (Railway.scripted), as a chain
// that folds up: the front ploughs on off the line and slows, each one after it swinging the other way a moment later, the outer
// ones tipping onto their sides. Sparks and dust while they slide, the bang and a fireball as the front one goes over, the camera
// shaken. Once it has all stopped, the carriages are left where they lie, solid and alight, and it is a train crash as before
// (Emergency.startPlaneCrash, kind 'train'): every engine, every ambulance, more police.

import * as THREE from 'three';
import { dist2, clamp } from '../util/math.js';
import { GROUP, groups, RAPIER, hasLineOfSight } from '../physics/world.js';
import { session } from '../net/session.js';
import { TRAIN_SPEED, CAR_LEN, CAR_GAP } from '../world/countryextras.js';

/** Waiting for a crossing in view this long, s, looked for every LOOK s; then the old crash, out of sight. */
const ARM_FOR = 360, LOOK = 1.5;
/** The crossing this far from the camera, m (and inside the fog). */
const SITE_FROM = [70, 420];
/** Off the rails this far short of the crossing, m; the front stops this long after, s. */
const SHORT_OF = 22, STOP_IN = 3.6;
/** Each carriage this much after the one in front, s. */
const LAG = 0.24;
/** Out of sight when it starts, at least this far back, m, and at most. */
const LEAD = [160, 720];
const EXTRA_POLICE = 4;
const SPARKS = 420, DUST = 220;

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3();
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeOut = (t) => { t = clamp(t, 0, 1); return 1 - (1 - t) * (1 - t); };

export class Derail {
  constructor(game) {
    this.game = game;
    this.armed = null;     // { until, look }
    this.run = null;       // the train on its way in: { cr, dir, sOff, until }
    this.slide = null;     // coming off: { t, ... }
    this.fx = null;
  }

  get rw() {
    const g = this.game;
    return g.world && g.world.__map && g.world.__map.railway;
  }

  /** Busy: waiting, running in or sliding. No other fire or crash starts meanwhile (Emergency.planeComing). */
  busy() { return !!(this.run || this.slide); }

  /** A crash due: wait for a crossing in view. False with no railway. */
  arm() {
    const rw = this.rw;
    if (!rw || !rw.rail.cross || !rw.rail.cross.length || this.busy()) return false;
    this.armed = { until: this.game.clock + ARM_FOR, look: 0 };
    return true;
  }

  /** Now, if a crossing is in view (the `train` typed shortcut): false if none. */
  now() {
    if (this.busy()) return false;
    const site = this._site();
    if (!site) return false;
    this.armed = null;
    this._start(site);
    return true;
  }

  update(dt) {
    const g = this.game, em = g.emergency;
    if (this.armed && !this.busy()) {
      const A = this.armed;
      if (g.clock > A.until || g.daily || session.active || (em && (em.fire || em.wreck))) {
        this.armed = null;
        // None came into view: as it was, out of sight.
        if (em && !em.fire && !em.wreck && g.clock > A.until) em.startTrainCrash(true);
      } else if ((A.look -= dt) <= 0) {
        A.look = LOOK;
        const site = this._site();
        if (site) { this.armed = null; this._start(site); }
      }
    }
    if (this.run) this._runIn();
    if (this.slide) this._slide(dt);
    this._fxUpdate(dt);
  }

  // ------------------------------------------------------------------ where

  /** On screen, within `far`, and nothing in the way (a row of houses hid the first one tried). */
  _inView(x, y, z, far) {
    const cam = this.game.camera;
    if (Math.hypot(x - cam.position.x, z - cam.position.z) > far) return false;
    _v.set(x, y, z).project(cam);
    if (!(_v.z < 1 && Math.abs(_v.x) < 0.85 && Math.abs(_v.y) < 0.9)) return false;
    _v.set(x, y, z);
    return hasLineOfSight(this.game.world, cam.position, _v, 1.0);
  }

  /** A crossing in view and a way in to it from out of sight: { cr, dir, s0, sOff }, or null. */
  _site() {
    const g = this.game, rw = this.rw, cam = g.camera;
    if (!rw || !cam || !g.player || rw.off || rw.scripted) return null;
    // Not with the timetable's train in view: it would jump.
    const f = rw.frontAt(rw.clock);
    if (f) for (let i = 0; i < 5; i++) { const p = rw.pointAt(f.s - f.dir * i * 24); if (g.seenByAnyone({ x: p.x, y: p.y + 2, z: p.z })) return null; }
    const fog = g.scene.fog, far = Math.min(SITE_FROM[1], fog && fog.far ? fog.far * 0.75 : Infinity);
    const cands = [];
    for (const cr of rw.rail.cross) {
      if (!g.graph.edges[cr.edge]) continue;
      const d = Math.hypot(cr.x - cam.position.x, cr.z - cam.position.z);
      if (d < SITE_FROM[0] || d > far) continue;
      for (const dir of [1, -1]) {
        const sOff = cr.s - dir * SHORT_OF;
        // Where it comes off and where it ends up, in plain view: three of these four points along the line.
        const seen = [sOff - dir * 30, sOff, cr.s, cr.s + dir * 25].filter((s) => { const p = rw.pointAt(s); return this._inView(p.x, p.y + 2.5, p.z, far); }).length;
        if (seen < 3) continue;
        // Room behind it for the whole train, and where it pulls up.
        if (sOff - dir * 130 < 0 || sOff - dir * 130 > rw.len || cr.s + dir * 70 < 0 || cr.s + dir * 70 > rw.len) continue;
        // Back along the line until out of view (or in fog).
        let s0 = null;
        for (let back = LEAD[0]; back <= LEAD[1]; back += 20) {
          const s = sOff - dir * back;
          if (s < -60 || s > rw.len + 60) break;
          const q = rw.pointAt(s);
          if (!this._inView(q.x, q.y + 2, q.z, (fog && fog.far) || 1e9)) { s0 = s; break; }
        }
        if (s0 === null) continue;
        cands.push({ cr, dir, s0, sOff, d, lead: Math.abs(sOff - s0) });
      }
    }
    if (!cands.length) return null;
    // The one with the longest run in view, nearer the middle distance.
    cands.sort((a, b) => (b.lead - Math.abs(b.d - 220) * 0.5) - (a.lead - Math.abs(a.d - 220) * 0.5));
    return cands[0];
  }

  // ------------------------------------------------------------------ in

  _start(site) {
    const g = this.game, rw = this.rw;
    const t0 = rw.clock, until = t0 + Math.abs(site.sOff - site.s0) / TRAIN_SPEED;
    rw.forced = { s0: site.s0, dir: site.dir, t0, until };
    this.run = { ...site, until };
    if (g.planeCrash) g.planeCrash._loadBoom();
    if (window.__derailDebug && g.hud) g.hud.toast('derail', 'info');
  }

  _runIn() {
    const rw = this.rw, R = this.run;
    if (rw.clock < R.until) return;
    // Off the rails: the carriages ours from here.
    this.run = null;
    this._comeOff(R);
  }

  _comeOff(R) {
    const g = this.game, rw = this.rw;
    rw.scripted = true;
    const dir = R.dir;
    const a = rw.pointAt(R.sOff + dir * 6), b = rw.pointAt(R.sOff - dir * 6);
    const ux = a.x - b.x, uz = a.z - b.z, ul = Math.hypot(ux, uz) || 1;
    const u = { x: ux / ul, z: uz / ul }, r = { x: u.z, z: -u.x };
    const nose = rw.pointAt(R.sOff);
    const side = Math.random() < 0.5 ? 1 : -1;
    const n = rw.cars.length;
    const pattern = [0.36, -0.78, 0.72, -0.46, 0.16], rolls = [Math.PI / 2, Math.PI / 2, 0.42, Math.PI / 2, 0];
    const cars = rw.cars.map((car, i) => {
      // Where it is now, as an angle off the line here: no jump from the rails to the chain.
      const fwd = new THREE.Vector3(0, 0, car.flip ? -1 : 1).applyQuaternion(car.mesh.quaternion);
      const th0 = Math.atan2(fwd.x * r.x + fwd.z * r.z, fwd.x * u.x + fwd.z * u.z);
      const k = pattern[Math.min(i, pattern.length - 1)] * side * (0.85 + Math.random() * 0.3);
      const roll = rolls[Math.min(i, rolls.length - 1)] * Math.sign(k) * (i === n - 1 ? 0 : 1);
      return { car, th0, th: k, roll, i };
    });
    this.slide = { t: 0, u, r, nose: { x: nose.x, z: nose.z }, side, cars, boomed: false, rest: 0, cr: R.cr, dir };
    this._fxInit();
    // The first crunch, as the wheels leave the rails.
    this._screech();
  }

  /** The chain at time t: each carriage's middle, turn and roll. */
  _pose(S, t) {
    const g = this.game, V = TRAIN_SPEED, A = V / STOP_IN;
    const tt = Math.min(t, STOP_IN), along = V * tt - 0.5 * A * tt * tt;
    const lat = S.side * 6.5 * easeOut(t / STOP_IN);
    let jx = S.nose.x + S.u.x * along + S.r.x * lat, jz = S.nose.z + S.u.z * along + S.r.z * lat;
    const out = [];
    for (const c of S.cars) {
      const k = ease((t - c.i * LAG) / (STOP_IN * 0.85));
      const th = c.th0 + (c.th - c.th0) * k;
      const dx = S.u.x * Math.cos(th) + S.r.x * Math.sin(th), dz = S.u.z * Math.cos(th) + S.r.z * Math.sin(th);
      const cx = jx - dx * CAR_LEN * 0.5, cz = jz - dz * CAR_LEN * 0.5;
      jx -= dx * (CAR_LEN + CAR_GAP); jz -= dz * (CAR_LEN + CAR_GAP);
      // Tipping: up onto its edge (the middle rising) and over.
      const rk = ease((t - c.i * LAG - 0.55) / 1.5);
      const roll = c.roll * rk, ar = Math.abs(roll);
      const hop = 0.5 * Math.sin(Math.PI * clamp((t - c.i * LAG) / 0.6, 0, 1));
      const ground = g.groundAt(cx, cz);
      const h = 1.4 * Math.sin(ar) + 1.88 * Math.cos(ar) + 0.18 * (1 - ar / (Math.PI / 2));
      out.push({ c, x: cx, z: cz, y: ground + h + hop, yaw: Math.atan2(dx, dz) + (c.car.flip ? Math.PI : 0), roll: c.car.flip ? -roll : roll, ar, moving: t < STOP_IN + c.i * LAG });
    }
    return out;
  }

  _slide(dt) {
    const g = this.game, S = this.slide;
    S.t += dt;
    const poses = this._pose(S, S.t);
    for (const p of poses) {
      _e.set(0, p.yaw, p.roll, 'YXZ');
      _q.setFromEuler(_e);
      const car = p.c.car;
      car.mesh.visible = true;
      car.mesh.position.set(p.x, p.y, p.z);
      car.mesh.quaternion.copy(_q);
      car.away = false;
      car.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
      car.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      // Sparks off the wheels and the bodywork while it slides; dust where it ploughs.
      if (p.moving && S.t > p.c.i * LAG) {
        const fwdx = Math.sin(p.yaw), fwdz = Math.cos(p.yaw);
        this._emit('spark', 3, p.x + fwdx * (Math.random() - 0.5) * CAR_LEN, g.groundAt(p.x, p.z) + 0.3, p.z + fwdz * (Math.random() - 0.5) * CAR_LEN, S.u);
        if (Math.random() < 0.6) this._emit('dust', 1, p.x + fwdx * (Math.random() - 0.5) * CAR_LEN, g.groundAt(p.x, p.z) + 0.8, p.z + fwdz * (Math.random() - 0.5) * CAR_LEN, S.u);
      }
    }
    // The bang: the front going over.
    if (!S.boomed && S.t > 1.7) {
      S.boomed = true;
      const p = poses[0], cam = g.camera, d = Math.hypot(cam.position.x - p.x, cam.position.z - p.z);
      if (g.planeCrash) { g.planeCrash._boom(d * 0.8); g.planeCrash._fireball(p.x, g.groundAt(p.x, p.z), p.z); }
      if (g.camera3) g.camera3.impulse(Math.max(0, 1 - d / 600) * 0.8);
      for (let k = 0; k < 4; k++) this._emit('dust', 12, p.x, g.groundAt(p.x, p.z) + 1, p.z, S.u);
    }
    const end = STOP_IN + LAG * S.cars.length + 1.8;
    if (S.t > end) { this.slide = null; this._landed(poses, S); }
  }

  // ------------------------------------------------------------------ down

  _landed(poses, S) {
    const g = this.game, rw = this.rw, em = g.emergency;
    // The train's own carriages away (Railway.step, no train); a copy of each where it lies, solid.
    rw.scripted = false;
    rw.forced = null;
    const pieces = poses.map((p, i) => {
      const src = p.c.car.mesh;
      const mesh = new THREE.Mesh(src.geometry, src.material);
      mesh.castShadow = true;
      mesh.name = 'wreck';
      mesh.position.copy(src.position);
      mesh.quaternion.copy(src.quaternion);
      g.scene.add(mesh);
      const q = src.quaternion;
      const body = g.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
      g.world.createCollider(RAPIER.ColliderDesc.cuboid(1.4, 1.85, CAR_LEN * 0.5).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), top = g.groundAt(p.x, p.z) + (p.ar > 1 ? 2.9 : 3.6);
      return { mesh, body, x: p.x, y: top, z: p.z, yaw: p.yaw, name: i === 0 ? 'front' : 'car' + i,
        along: [-8.5, -3, 3, 8.5].map((d) => ({ x: p.x + fx * d, z: p.z + fz * d })) };
    });
    // The train's bodies off the line (as at the end of a run).
    for (const car of rw.cars) { car.body.setTranslation({ x: 0, y: -60, z: 0 }, false); car.away = true; car.mesh.visible = false; }
    // Called in at the carriage nearest the crossing's road (where the crews can get at it).
    const mid = pieces.slice().sort((p, q) => dist2(p.x, p.z, S.cr.x, S.cr.z) - dist2(q.x, q.z, S.cr.x, S.cr.z))[0];
    const at = { x: mid.x, z: mid.z, gy: g.groundAt(mid.x, mid.z) };
    if (!em) return;
    const wasOff = rw.off;
    rw.off = true;
    if (!em.startPlaneCrash(at, pieces, [], 'train', rw)) { rw.off = wasOff; return; }
    em.wreck.wasOff = wasOff;
    em.fire.reportAt = 3;
    em._trainAt = g.clock;
    // More police, on roads out of sight: the dispatcher sends them in (Emergency.majorPoint).
    const nodes = g.graph.nodes.filter((nd) => nd && nd.edges && nd.edges.length > 1 && (() => { const d = dist2(nd.x, nd.z, at.x, at.z); return d > 150 && d < 400; })());
    let sent = 0;
    for (let k = 0; sent < EXTRA_POLICE && k < 30 && nodes.length && g.dispatcher && g.dispatcher.tier === 0; k++) {
      const nd = nodes.splice(Math.floor(Math.random() * nodes.length), 1)[0];
      const place = g._placeOnRoad(nd);
      if (!place || g.seenByAnyone(place.position)) continue;
      const u = g.spawnPoliceAt(place.position, place.heading, 0);
      if (u) { g.dispatcher.adopt(u); sent++; }
    }
  }

  // ------------------------------------------------------------------ sparks and dust

  _fxInit() {
    if (this.fx) return;
    const g = this.game;
    const mk = (n, color, size, blending, opacity) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-9999), 3));
      const mat = new THREE.PointsMaterial({ color, size, transparent: true, opacity, depthWrite: false, blending, sizeAttenuation: true });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      g.scene.add(pts);
      return { pts, list: Array.from({ length: n }, () => ({ life: 0, x: 0, y: -9999, z: 0, vx: 0, vy: 0, vz: 0 })), next: 0 };
    };
    this.fx = { spark: mk(SPARKS, 0xffb347, 0.5, THREE.AdditiveBlending, 1), dust: mk(DUST, 0x8a7a66, 7, THREE.NormalBlending, 0.38), idle: 0 };
  }

  _emit(kind, n, x, y, z, u) {
    const P = this.fx && this.fx[kind];
    if (!P) return;
    for (let k = 0; k < n; k++) {
      const o = P.list[P.next];
      P.next = (P.next + 1) % P.list.length;
      o.x = x; o.y = y; o.z = z;
      if (kind === 'spark') {
        const s = 6 + Math.random() * 14;
        o.vx = u.x * TRAIN_SPEED * 0.4 + (Math.random() - 0.5) * s; o.vz = u.z * TRAIN_SPEED * 0.4 + (Math.random() - 0.5) * s; o.vy = 2 + Math.random() * 7;
        o.life = 0.4 + Math.random() * 0.5;
      } else {
        o.vx = (Math.random() - 0.5) * 4 + u.x * 4; o.vz = (Math.random() - 0.5) * 4 + u.z * 4; o.vy = 0.6 + Math.random() * 1.6;
        o.life = 3 + Math.random() * 3;
      }
    }
  }

  _fxUpdate(dt) {
    const F = this.fx;
    if (!F) return;
    let alive = 0;
    for (const kind of ['spark', 'dust']) {
      const P = F[kind], arr = P.pts.geometry.attributes.position.array;
      P.list.forEach((o, i) => {
        if (o.life > 0) {
          o.life -= dt;
          if (kind === 'spark') { o.vy -= 14 * dt; } else { o.vx *= 0.98; o.vz *= 0.98; o.vy *= 0.99; }
          o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
          alive++;
        }
        const live = o.life > 0;
        arr[i * 3] = live ? o.x : 0; arr[i * 3 + 1] = live ? o.y : -9999; arr[i * 3 + 2] = live ? o.z : 0;
      });
      P.pts.geometry.attributes.position.needsUpdate = true;
    }
    if (!alive && !this.slide) {
      for (const kind of ['spark', 'dust']) { const P = F[kind]; this.game.scene.remove(P.pts); P.pts.geometry.dispose(); P.pts.material.dispose(); }
      this.fx = null;
    }
  }

  // ------------------------------------------------------------------ sound

  /** Steel on steel: a scream of brakes and scraping, fading as it stops; louder the nearer. */
  _screech() {
    const g = this.game, a = g.audio, ctx = a && a.ctx;
    if (!ctx || !a.master) return;
    const S = this.slide, cam = g.camera, d = Math.hypot(cam.position.x - S.nose.x, cam.position.z - S.nose.z);
    const level = 0.12 + 0.55 * Math.pow(clamp(1 - d / 900, 0, 1), 1.3);
    const dur = STOP_IN + 1.6, len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 9;
    const t = ctx.currentTime;
    bp.frequency.setValueAtTime(3200, t);
    bp.frequency.linearRampToValueAtTime(1700, t + dur);
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'lowpass'; rumble.frequency.value = 180;
    const g1 = ctx.createGain(), g2 = ctx.createGain();
    g1.gain.setValueAtTime(0, t);
    g1.gain.linearRampToValueAtTime(level, t + 0.15);
    g1.gain.setValueAtTime(level, t + STOP_IN * 0.7);
    g1.gain.linearRampToValueAtTime(0, t + dur);
    g2.gain.setValueAtTime(level * 2.2, t);
    g2.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp); bp.connect(g1); g1.connect(a.master);
    src.connect(rumble); rumble.connect(g2); g2.connect(a.master);
    src.start(t);
    src.stop(t + dur);
  }
}
