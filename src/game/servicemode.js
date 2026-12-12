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

import * as THREE from 'three';
import { addCannon } from './emergency.js';
import { dist2 } from '../util/math.js';

/** The first call this long after starting, s; the next this long after the last is done. */
const CALL_FIRST = 15;
const CALL_EVERY = [30, 55];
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
// 0.5 lost to a small fire (ten squares, each catching again at 1/6 a second): sprayed on the nearest square for 35 s, it grew.
// 1.6 over 6.5 m (and a third as much 3.5 m beyond) had a seven-square fire out in 3 s; 1.1 over 5.5 m, eight full squares in 8 s,
// aimed at the nearest each half second (tests in the README). 0.8: a small fire a quarter of a minute's work, a big one a minute.
const HOSE_DOUSE = 0.8;
const HOSE_SPLASH = 5;
/** The phone's stick: turn, rad/s, and reach, m/s, at full push (squared, so small pushes are fine). */
const STICK_TURN = 1.7;
const STICK_REACH = 32;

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
    // Out on the apron, not in the bay: in the bay the camera behind it was inside the station (a red screen).
    if (this.home && kind === 'fireengine' && em.station) {
      const w = em.station.toWorld(-6, -12.5);
      this.home = { x: w.x, z: w.z, heading: this.home.heading };
    }
    // And the ambulance out from under the emergency department's canopy, for the same reason.
    if (this.home && kind === 'ambulance' && em.hospital) {
      const w = em.hospital.toWorld(18.5, -8);
      this.home = { x: w.x, z: w.z, heading: this.home.heading };
    }
    if (this.home && p) {
      const y = game.groundAt ? game.groundAt(this.home.x, this.home.z) : p.position.y;
      p.teleport({ x: this.home.x, y: y + 1.2, z: this.home.z }, this.home.heading);
      p.setVelocity({ x: 0, y: 0, z: 0 });
      game.startPlace = { position: { x: this.home.x, y: y + 1.2, z: this.home.z }, heading: this.home.heading };
    }
    if (kind === 'fireengine') {
      this.cannon = p ? addCannon(p) : null;
      this.jet = { v: p, cannon: this.cannon, spraying: false, target: { x: 0, y: 0, z: 0 } };
      if (em) {
        em.playerJet = this.jet;
        em.nextFire = CALL_FIRST;
      }
      this.aim = null;
      this._wireHose();
    }
    this._panel();
    if (game.hud) {
      game.hud.notice(kind === 'fireengine' ? 'FIRE CREW' : 'AMBULANCE',
        kind === 'fireengine' ? 'Wait for a call. Q for lights and siren.' : 'Wait for a call. Q for lights and siren.', 6);
    }
  }

  // ------------------------------------------------------------------ the loop

  update(dt) {
    const g = this.game, p = g.player;
    if (!p || p.removed) return;
    // Its lights go with the siren (Game._render lights a service vehicle by serviceLit).
    p.serviceLit = !!p.sirenOn;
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
      // Called in quickly: it is you they are calling.
      f.reportAt = Math.min(f.reportAt, 3 + Math.random() * 3);
    }
    if (f && f.called && this._called !== f) {
      this._called = f;
      const s = em._sprayRoad(f.x, f.z);
      if (g.hud) {
        g.hud.notice('FIRE', `Grass fire ${g.roadName({ x: f.x, z: f.z })}. Get there and put it out.`, 7);
        if (s) g.hud.setNav(s.x, s.z);
      }
    }
    if (!f && this._fireSeen) {
      // Out (or burnt out).
      this._fireSeen = null;
      this._called = null;
      this.done++;
      if (g.hud) {
        g.hud.clearNav();
        if (g.hud.flash) g.hud.flash('FIRE OUT', `Fires put out: <b>${this.done}</b>`, 4);
        g.hud.toast('Fire out · well done', 'good');
      }
      em.nextFire = CALL_EVERY[0] + Math.random() * (CALL_EVERY[1] - CALL_EVERY[0]);
    }
    // The hose.
    this._aimHose(dt);
    const j = this.jet;
    j.spraying = !!(this.aim && this.spraying && !p.disabled && !g.outcome);
    if (this.ring) this.ring.visible = !!this.aim && (j.spraying || !!(f && em.nearestBurning(p.position.x, p.position.z, HOSE_MAX + 25)));
    if (!this.aim) return;
    const y = g.groundAt ? g.groundAt(this.aim.x, this.aim.z) : 0;
    j.target.x = this.aim.x; j.target.y = y; j.target.z = this.aim.z;
    if (this.ring) {
      this.ring.position.set(this.aim.x, y + 0.15, this.aim.z);
      this.ring.material.color.setHex(j.spraying ? 0x8fd0ff : 0xffffff);
    }
    if (!j.spraying || !f) return;
    const douse = window.__hoseDouse || HOSE_DOUSE, R = window.__hoseSplash || HOSE_SPLASH;
    for (const c of f.cells.values()) {
      if (!c.burning) continue;
      const d = dist2(c.x, c.z, this.aim.x, this.aim.z);
      if (d > R + 3) continue;
      const k = d < R ? 1 - 0.4 * (d / R) : 0.25;
      c.heat -= douse * k * dt;
      c.doused = true;
    }
  }

  /**
   * Where the water goes. The mouse: the ground under the pointer, within reach (HOSE_MIN to HOSE_MAX from the engine); held, the left
   * button fires it. The phone: the HOSE stick, which fires while held and moves the aim round the engine and out and in; on first touch
   * it starts on the nearest burning square in reach.
   */
  _aimHose(dt) {
    const g = this.game, p = g.player, cam = g.camera, em = g.emergency;
    if (this.stick && this.stick.on) {
      // A new touch starts on the nearest burning square in reach, unless the aim is already on the fire.
      if (this._snap || !this.aimRel) {
        this._snap = false;
        const c = em && em.fire && em.nearestBurning(p.position.x, p.position.z, HOSE_MAX);
        const onIt = this.aimRel && em && em.fire && (() => { const a = this._fromRel(this.aimRel); return !!em.nearestBurning(a.x, a.z, 8); })();
        if (c && !onIt) this.aimRel = this._toRel(c.x, c.z);
        else if (!this.aimRel) this.aimRel = { yaw: 0, range: 18 };
      }
      const sx = this.stick.x, sy = this.stick.y;
      this.aimRel.yaw += Math.sign(sx) * sx * sx * STICK_TURN * dt;
      this.aimRel.range = Math.max(HOSE_MIN, Math.min(HOSE_MAX, this.aimRel.range - Math.sign(sy) * sy * sy * STICK_REACH * dt));
      this.aim = this._fromRel(this.aimRel);
      this.spraying = true;
      return;
    }
    if (this.aimRel && this.touchAimed) {
      // The stick let go: the aim stays where it was put, turning with the engine, and the water stops.
      this.aim = this._fromRel(this.aimRel);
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
    const r = Math.max(HOSE_MIN, Math.min(HOSE_MAX, d));
    dx *= r / d; dz *= r / d;
    this.aim = { x: p.position.x + dx, z: p.position.z + dz };
    this.spraying = this.mouseDown;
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
    return { yaw, range: Math.max(HOSE_MIN, Math.min(HOSE_MAX, Math.hypot(dx, dz))) };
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

  /** A hurt driver of your own making (Emergency.callEMS): your call, now or after the one you are on. */
  emsCall(at, forV) {
    const c = { at: { x: at.x, y: at.y, z: at.z }, cars: forV ? [forV] : [], state: 'going', t: 0, made: false };
    if (this.call) this.queue.push(c);
    else this._start(c);
    return true;
  }

  _start(c) {
    const g = this.game;
    this.call = c;
    const road = g.roadName(c.at);
    // The line Control always says for a crash, so the voice pack has it (tools/voice/build.py).
    g.say('emsControl', [
      (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
      (x) => `Control, all units, a member of the public injured ${x.road}. EMS have been called.`,
    ], { road }, true, { every: 1, final: true });
    if (g.hud) {
      g.hud.notice('CRASH', `Serious collision ${road}. Get there, lights on.`, 7);
      g.hud.setNav(c.at.x, c.at.z);
    }
  }

  /** Two cars, one into the other's side, on a road out of sight: the crash scene. Null if nowhere would do. */
  _makeCrash() {
    const g = this.game, gr = g.graph, p = g.player, t = g.traffic;
    if (!t) return null;
    for (let k = 0; k < 40; k++) {
      const e = gr.edges[Math.floor(Math.random() * gr.edges.length)];
      if (!e || e.dead || e.cut || e.elevated || e.kind === 'alley' || e.kind === 'track' || e.kind === 'ramp' || e.width < 7 || e.length < 50) continue;
      const along = 20 + Math.random() * (e.length - 40);
      const q = gr.pointAt(e, along);
      const d = dist2(q.x, q.z, p.position.x, p.position.z);
      if (d < CRASH_FROM[0] || d > CRASH_FROM[1]) continue;
      if (g.seenByAnyone({ x: q.x, y: 0, z: q.z })) continue;
      if (g.landmarks && g.landmarks.covers && g.landmarks.covers(q.x, q.z, 10)) continue;
      // Nothing else there.
      if (g.vehicles.some((v) => !v.removed && dist2(v.position.x, v.position.z, q.x, q.z) < 16)) continue;
      const h = Math.atan2(q.tx, q.tz), nx = -q.tz, nz = q.tx;
      const ax = q.x + nx * e.width * 0.2, az = q.z + nz * e.width * 0.2;
      const kinds = ['hatchback', 'estate', 'civsuv'];
      const a = t.place({ x: ax, y: g.groundAt(ax, az) + 1, z: az }, h + 0.25, kinds[Math.floor(Math.random() * 3)]);
      if (!a) continue;
      // The other a car's length on, nose into it, turned across the road.
      const bx = ax + q.tx * 4.6 - nx * 1.1, bz = az + q.tz * 4.6 - nz * 1.1;
      const b = t.place({ x: bx, y: g.groundAt(bx, bz) + 1, z: bz }, h + Math.PI * 0.62, kinds[Math.floor(Math.random() * 3)]);
      const cars = [a, b].filter(Boolean);
      for (const c of cars) {
        const v = c.v;
        v.setVelocity({ x: 0, y: 0, z: 0 });
        v.damage = Math.max(v.damage || 0, 0.78);
        v.smoking = true;
        v.injured = true;
        v.treated = false;
        v._injuredAt = g.clock;
        v.hazards = true;
      }
      return { at: { x: q.x, y: g.groundAt(q.x, q.z), z: q.z }, cars: cars.map((c) => c.v), state: 'going', t: 0, made: true };
    }
    return null;
  }

  _ambulance(dt) {
    const g = this.game, p = g.player, em = g.emergency;
    if (!this.call) {
      if (this.queue.length) { this._start(this.queue.shift()); return; }
      this.nextCall -= dt;
      if (this.nextCall <= 0) {
        const c = this._makeCrash();
        if (c) this._start(c);
        else this.nextCall = 5;
      }
      return;
    }
    const c = this.call;
    const still = p.speed < STILL;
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
      if (still) c.t += dt;
      if (c.t >= LOAD_TIME) {
        c.state = 'hospital';
        c.t = 0;
        // Seen to: a car of the traffic's let go (Traffic: hurt), a crash scene's wrecks taken away when nobody is looking.
        // The car stays where it is and goes when nobody is looking, yours too: let go, its driver now in the back of the
        // ambulance, it drove off.
        for (const o of c.cars) if (o) o.treated = true;
        this.wrecks.push(...c.cars.filter((o) => o && !o.removed));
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
      else {
        let left = 0, all = 0;
        for (const c of f.cells.values()) { all++; if (c.burning) left += Math.max(0.1, c.heat); }
        const near = em.nearestBurning(p.position.x, p.position.z, HOSE_MAX);
        const touch = document.body.classList.contains('touch');
        if (near) text = touch ? 'Hold the HOSE stick and steer the water onto the flames' : 'Point at the flames and hold the left mouse button';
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
    if (text !== this._text) { this._text = text; P.st.textContent = text; }
    const showBar = bar >= 0;
    if (showBar !== this._bar) { this._bar = showBar; P.bar.style.display = showBar ? 'block' : 'none'; }
    if (showBar) P.fill.style.width = `${Math.round(bar * 100)}%`;
  }
}
