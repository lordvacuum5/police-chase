// The emergency services: the ambulance parked outside the hospital, the fire engine outside the fire station, what calls
// them out, and the fires they go to.
//
// "If you hit a civilian car or a police car extremely fast ... a big hit ... I want one of the officers to say ... member of
// the public ... injured here. We need EMS ... an EMS truck. I want it to come out of the hospital ... just have it parked
// outside the hospital ... when it gets called, it will go to that thing, and then they'll just kind of wait there for a
// second with their flashing lights on, and then they'll head back to the hospital and park again in the same place."
//
// "And sort of same with the fire engine ... occasionally a forest fire, where it spreads ... the police will say ... we have
// reports of a fire, and then say where it is ... And then fire engine will come out. And ... if you're not that near the
// fire station, then lots will come out, or 3 fire engines, and they will spray water ... it'll kind of lessen and stop, and
// then they'll go back and they'll park outside."
//
// "If a police car goes out of the pursuit ... if it was a tiny bump because it was basically near 100% damage, then it's
// fine, just leave it there. But I think EMS should be called if it was a massive smash."
//
// And "an ambulance occasionally driving around. It should act like all the other cars ... only one on the map at a time":
// handed to the traffic (Traffic.adopt) now and then, out of sight.
//
// Cheap on purpose: two to four vehicles, one fire at a time drawn with one instanced mesh of flames, one of scorched ground,
// and two point clouds (smoke, water), whose buffers are made once.
import * as THREE from 'three';
import { Driver } from '../ai/driver.js';
import { dist2 } from '../util/math.js';

/** A hit this hard, m/s of speed changed at once, is a serious crash (Vehicle.lastHit.dv). About 55 km/h stopped dead. */
export const EMS_HIT = 15;
/** You knocking the ambulance or a fire engine this hard, m/s: reported (Crashes.serviceHit). As a crash with a traffic car. */
const SERVICE_HIT = 2.5;
/** Your car within this of the one hit, m: yours. */
const EMS_YOURS = 12;
/** The ambulance: stops this far short, m; waits there, s; drives at most this fast, m/s. */
const ARRIVE = 9;
const EMS_WAIT = 12;
const PACE = 24;
/** How often it looks for a new way there, s. */
const REPATH = 10;
/** Hardly moving this long, s, out of sight (STUCK_SEEN in sight): put back on its way (Responder._unstick). */
const STUCK_FOR = 6;
const STUCK_SEEN = 25;
/** Back within this of its place, m, and slow: put exactly in it. */
const HOME_SNAP = 7;
/** A fire: no sooner than this into a game, s, then one every FIRE_EVERY s or so; from this far from you, m. */
const FIRE_FIRST = 240;
const FIRE_EVERY = [420, 720];
const FIRE_FROM = [250, 800];
/** Stopped this near the fire station, m, this long, s: a fire, this far from it, m (Emergency._fireUpdate). */
const STATION_NEAR = 70;
const STATION_WAIT = 8;
const STATION_FIRE = [450, 1100];
/** Not again for this long after the last one went out, s. */
const STATION_AGAIN = 60;
/** Its squares, m; how many it grows to (small, big); how fast a square catches and spreads. */
const CELL = 7;
const FIRE_SMALL = [10, 18];
const FIRE_BIG = [28, 42];
const SPREAD = 0.18;
const CATCH = 1 / 6;
/** A big fire, or one further than this from the station, m: three engines. */
const FAR_FIRE = 700;
/** An engine sprays what is within this, m; puts out this much of a square a second. */
const REACH = 42;
const DOUSE = 0.22;
/** Nobody there in this long, s: it burns itself out slowly. */
const BURN_OUT_AFTER = 300;
/** The ambulance in the traffic: one at a time, no sooner than this apart, s. */
const AMB_EVERY = [150, 330];

const FLAMES_PER = 3;
/**
 * The roads they take: down an alley only if there is truly no other way. Wexbury's fire engine was routed down Pump Alley (7 m)
 * and spent a minute and a half wedged at the mouth of it.
 */
const BIG_ROADS = { weight: (e) => (e.kind === 'alley' || e.width < 8 ? 8 : 1) };

export class Emergency {
  constructor(game) {
    this.game = game;
    this.ambulance = null;
    this.engines = [];
    this.fire = null;
    this.nextFire = FIRE_FIRST + Math.random() * 120;
    this.nextAmbient = 60 + Math.random() * 90;
    this.ambient = null;
    this.calls = 0;
    const lm = game.landmarks;
    if (!lm || window.__noEmergency) return;
    if (lm.hospital && lm.hospital.site) {
      const h = lm.hospital;
      this.ambulance = new Responder(game, 'ambulance', spot(h, 18.5, -1.5));
    }
    if (lm.fire && lm.fire.site) {
      const f = lm.fire;
      this.station = f;
      this.engines.push(new Responder(game, 'fireengine', spot(f, -6, -6)));
    }
    this._buildFx();
  }

  // ------------------------------------------------------------------ calls

  /**
   * A serious crash at `at`: the ambulance, if it is home. `who`: 'public' (one of yours with somebody's car) or 'officer' (a
   * police car smashed), and the unit saying it.
   */
  callEMS(at, who, unit) {
    const g = this.game, a = this.ambulance;
    if (!a || !a.v || a.v.removed || a.state !== 'home') return false;
    const road = g.roadName(at);
    if (who === 'officer' && unit) {
      g.say('emsOfficer', [
        (x) => `${x.cs}, officer injured ${x.road}. We need EMS here now.`,
        (x) => `${x.cs}, officer down ${x.road}. Requesting an ambulance urgently.`,
      ], { cs: unit.callsign, road }, true, { every: 20, final: true });
    } else if (unit) {
      g.say('emsPublic', [
        (x) => `${x.cs}, we have a member of the public injured ${x.road}. We need EMS.`,
        (x) => `${x.cs}, member of the public hurt ${x.road}. Requesting an ambulance.`,
      ], { cs: unit.callsign, road }, true, { every: 20, final: true });
    } else {
      g.say('emsControl', [
        (x) => `Control, all units, reports of a serious collision ${x.road}. An ambulance is on its way.`,
        (x) => `Control, all units, a member of the public injured ${x.road}. EMS have been called.`,
      ], { road }, true, { every: 20, final: true });
    }
    a.send(at, EMS_WAIT);
    this.calls++;
    return true;
  }

  /** Big hits on anybody else's car since the last look: the player's doing, or a police car smashed. */
  _watchHits() {
    const g = this.game, p = g.player;
    if (!p || p.isAircraft || g.daily) return;
    // You into the ambulance or a fire engine, a knock or more by your own car's jolt (theirs is small: 4-6.5 t): the police come to
    // look (Crashes.serviceHit).
    const ph = p.lastHit;
    if (ph && ph.at !== this._playerHit) {
      this._playerHit = ph.at;
      if (!ph.ground && !ph.edge && ph.dv > SERVICE_HIT && g.crashes) {
        for (const r of [this.ambulance, ...this.engines]) {
          const v = r && r.v;
          if (!v || v.removed) continue;
          const gap = dist2(v.position.x, v.position.z, p.position.x, p.position.z) - (v.spec.dims.l + p.spec.dims.l) * 0.5;
          // Yours, not its: parked or stopped at the call, or you the faster. Waiting on the station's apron as they pulled out, the
          // engine nudging you was you hitting a fire engine.
          const still = r.state === 'home' || r.state === 'there' || r.delay > 0;
          if (gap < 2.5 && (still || p.speed > v.speed + 2)) { g.crashes.serviceHit(v); break; }
        }
      }
    }
    for (const v of g.vehicles) {
      const h = v.lastHit;
      if (!h || h.at === v._emsSeen || v === p || v.remote) continue;
      v._emsSeen = h.at;
      if (h.ground || h.edge) continue;
      const near = dist2(v.position.x, v.position.z, p.position.x, p.position.z) < EMS_YOURS;
      if (v.isService) continue;
      if (!(h.dv > (window.__emsHit || EMS_HIT))) continue;
      const unit = v.isPolice ? g.dispatcher.units.find((u) => u.vehicle === v)
        || (g.sideUnits ? g.sideUnits().find((u) => u.vehicle === v) : null) : null;
      if (v.isPolice) {
        // Put out of it by a big smash: one that was all but wrecked already and only knocked is left where it is.
        if (v.disabled) this.callEMS(v.position, 'officer', unit);
      } else if (near) {
        this.callEMS(v.position, 'public', this._nearestUnit(v.position));
      }
    }
  }

  /** The nearest police car able to see it, within 120 m, to say so; or nobody (Control says it). */
  _nearestUnit(at) {
    let best = null, bd = 120;
    for (const u of this.game.dispatcher.units) {
      if (!u.vehicle || u.vehicle.disabled || u.vehicle.removed) continue;
      const d = dist2(u.vehicle.position.x, u.vehicle.position.z, at.x, at.z);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  // ------------------------------------------------------------------ fires

  /** Somewhere among trees, off the roads, `range` from `from` (you). */
  _fireSite(from = this.game.player.position, range = FIRE_FROM) {
    const g = this.game;
    if (!this._trees) {
      this._trees = [];
      g.world.forEachCollider((c) => {
        try { if (c.halfHeight && c.radius && c.halfHeight() > 2) { const t = c.translation(); this._trees.push({ x: t.x, z: t.z }); } } catch (e) { /* not a trunk */ }
      });
    }
    for (let k = 0; k < 60; k++) {
      const t = this._trees.length ? this._trees[Math.floor(Math.random() * this._trees.length)]
        : { x: (Math.random() * 2 - 1) * 900, z: (Math.random() * 2 - 1) * 900 };
      const x = t.x + (Math.random() - 0.5) * 10, z = t.z + (Math.random() - 0.5) * 10;
      const d = dist2(x, z, from.x, from.z);
      if (d < range[0] || d > range[1]) continue;
      if (!this._burnable(x, z)) continue;
      return { x, z };
    }
    return null;
  }

  /** Off the roads and out of the water: somewhere a fire can be. */
  _burnable(x, z) {
    const g = this.game, map = g.world.__map;
    if (map && map.clearAt && map.clearAt(x, z)) return false;
    const s = g.graph.nearestEdge(x, z, 30);
    if (s && s.dist < s.edge.width * 0.5 + 4) return false;
    if (g.garage && g.garage.covers(x, z, 4)) return false;
    if (g.landmarks && g.landmarks.covers(x, z, 4)) return false;
    return true;
  }

  /** A fire, at `at` (or somewhere). `big` or not. */
  startFire(at = null, big = Math.random() < 0.4) {
    const g = this.game;
    if (this.fire || !this.engines.length) return false;
    at = at || this._fireSite();
    if (!at) return false;
    const range = big ? FIRE_BIG : FIRE_SMALL;
    this.fire = {
      x: at.x, z: at.z, t: 0, size: Math.round(range[0] + Math.random() * (range[1] - range[0])), big,
      cells: new Map(), called: false, out: false,
    };
    this._ignite(Math.round(at.x / CELL), Math.round(at.z / CELL));
    // A minute or so on, it is reported (_fireUpdate), by which time there is something to see.
    this.fire.reportAt = 20 + Math.random() * 25;
    return true;
  }

  _ignite(i, j) {
    const f = this.fire, key = `${i},${j}`;
    if (f.cells.has(key) || f.cells.size >= f.size) return;
    const x = i * CELL, z = j * CELL;
    if (f.cells.size && !this._burnable(x, z)) return;
    const y = this.game.groundAt ? this.game.groundAt(x, z) : 0;
    f.cells.set(key, { i, j, x, z, y, heat: 0.15, burning: true, phase: Math.random() * 10 });
  }

  _fireUpdate(dt) {
    const g = this.game, f = this.fire;
    if (!f) {
      this.nextFire -= dt;
      // Waiting at the fire station for them to come out: "if I'm in front of the fire station or near it, then the fire should just
      // start then ... across the map or something somewhere else ... I was trying to wait in there, waiting for the fire engine."
      // Stopped within STATION_NEAR of it for STATION_WAIT s, with the engine home: a fire now, STATION_FIRE from the station.
      const st = this.station && this.station.site, p = g.player, home = this.engines.every((e) => e.state === 'home');
      const waiting = st && home && g.clock - (this._outAt ?? -1e9) > STATION_AGAIN && p.speed < 3 && dist2(p.position.x, p.position.z, st.cx, st.cz) < STATION_NEAR;
      this.waitedAt = waiting ? (this.waitedAt || 0) + dt : 0;
      if (this.waitedAt >= STATION_WAIT && !g.daily && !g.outcome) {
        this.waitedAt = 0;
        if (this.startFire(this._fireSite({ x: st.cx, z: st.cz }, STATION_FIRE))) {
          this.fire.reportAt = 4;
          this.nextFire = FIRE_EVERY[0] + Math.random() * (FIRE_EVERY[1] - FIRE_EVERY[0]);
        }
        return;
      }
      if (this.nextFire <= 0 && !g.daily && !g.outcome) {
        this.nextFire = FIRE_EVERY[0] + Math.random() * (FIRE_EVERY[1] - FIRE_EVERY[0]);
        this.startFire();
      }
      return;
    }
    f.t += dt;
    let burning = 0;
    const sprayed = f.t < BURN_OUT_AFTER ? 0 : 0.004;
    for (const c of f.cells.values()) {
      if (!c.burning) continue;
      burning++;
      if (!c.doused) c.heat = Math.min(1, c.heat + CATCH * dt);
      c.heat -= sprayed * dt;
      c.doused = false;
      if (c.heat > 0.6 && Math.random() < SPREAD * dt) {
        const n = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]][Math.floor(Math.random() * 8)];
        this._ignite(c.i + n[0], c.j + n[1]);
      }
      if (c.heat <= 0.06) { c.burning = false; c.heat = 0; }
    }
    if (!f.called && f.t >= f.reportAt) {
      f.called = true;
      const road = g.roadName({ x: f.x, z: f.z });
      g.say('fireReport', [
        (x) => `Control, all units, we have reports of a fire ${x.road}. Fire department has been requested.`,
        (x) => `Control, all units, a grass fire has been reported ${x.road}. Fire crews are on their way.`,
      ], { road }, true, { every: 30, final: true });
      const n = f.big || dist2(f.x, f.z, this.station.site.cx, this.station.site.cz) > FAR_FIRE ? 3 : 1;
      this._sendEngines(n);
    }
    if (!burning) {
      if (f.called) {
        g.say('fireOut', [
          (x) => `Control, all units, fire department reports the fire ${x.road} is out.`,
          (x) => `Control, fire crews report the fire ${x.road} is under control.`,
        ], { road: g.roadName({ x: f.x, z: f.z }) }, false, { every: 30, final: true });
      }
      for (const e of this.engines) if (e.state !== 'home') e.goHome();
      this._scorchedUntil = g.clock + 240;
      f.out = true;
      this.fire = null;
      this._lastFire = f;
      this._outAt = g.clock;
    }
  }

  /** `n` engines to the fire: the one at the station, and the rest made there, as soon as there is room. */
  _sendEngines(n) {
    const f = this.fire, st = this.station;
    const bays = [spot(st, -6, -6), spot(st, -12, -6), spot(st, 0, -6)];
    for (let k = 0; k < n; k++) {
      let e = this.engines.find((x) => x.state === 'home');
      if (!e) {
        // Not on top of you, if you are parked in that bay.
        const bay = bays.find((b, i) => i >= k % bays.length && this._bayFree(b)) || bays.find((b) => this._bayFree(b));
        if (!bay) continue;
        e = new Responder(this.game, 'fireengine', bay, true, bays[0]);
        if (!e.v) continue;
        this.engines.push(e);
      }
      e.send({ x: f.x, z: f.z }, 0, true, k * 4);
    }
  }

  /** No car within 3.5 m of a bay's middle (the bays are 6 m apart). */
  _bayFree(b) {
    return !this.game.vehicles.some((v) => !v.removed && !v.isAircraft && dist2(v.position.x, v.position.z, b.x, b.z) < 3.5);
  }

  /** The burning square nearest a point within `reach`, or null. */
  nearestBurning(x, z, reach = Infinity) {
    const f = this.fire;
    if (!f) return null;
    let best = null, bd = reach;
    for (const c of f.cells.values()) {
      if (!c.burning) continue;
      const d = dist2(c.x, c.z, x, z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // ------------------------------------------------------------- the ambient one

  _ambientUpdate(dt) {
    const g = this.game, t = g.traffic;
    if (this.ambient && (this.ambient.removed || !t || !t.recordOf(this.ambient))) this.ambient = null;
    if (this.ambient || !t || !t.enabled || g.daily || window.__noAmbientAmbulance) return;
    this.nextAmbient -= dt;
    if (this.nextAmbient > 0) return;
    this.nextAmbient = AMB_EVERY[0] + Math.random() * (AMB_EVERY[1] - AMB_EVERY[0]);
    const p = g.player;
    for (let k = 0; k < 20; k++) {
      const n = g.graph.randomNode(Math.random, 'street') || g.graph.randomNode(Math.random);
      if (!n) continue;
      const d = dist2(n.x, n.z, p.position.x, p.position.z);
      if (d < 160 || d > 420) continue;
      const place = g._placeOnRoad(n);
      if (!place || g.seenByAnyone(place.position)) continue;
      const v = g.createVehicle('ambulance', 'ambulance', place.position, place.heading, { spawn: true });
      if (!v) continue;
      v.isService = 'ambulance';
      if (t.adopt(v, null, null)) { this.ambient = v; return; }
      g.removeVehicle(v);
    }
  }

  // ------------------------------------------------------------------ update

  update(dt) {
    if (!this.game.player) return;
    this._watchHits();
    if (this.ambulance) this.ambulance.update(dt, this);
    for (const e of this.engines) e.update(dt, this);
    // Extra engines gone home are put away.
    this.engines = this.engines.filter((e) => !(e.extra && e.done));
    this._fireUpdate(dt);
    this._ambientUpdate(dt);
    this._drawFx(dt);
  }

  /** Cars with their sirens going, for the sound (GameAudio.update). */
  sounding() {
    const out = [];
    for (const r of [this.ambulance, ...this.engines]) if (r && r.v && !r.v.removed && r.v.sirenOn) out.push(r.v);
    return out;
  }

  // ------------------------------------------------------------------ drawing

  _buildFx() {
    const scene = this.game.scene;
    const cap = FIRE_BIG[1] + 4;
    // Flames: two crossed quads, additive, one instance per flame.
    const a = new THREE.PlaneGeometry(1, 1);
    a.translate(0, 0.5, 0);
    const b = a.clone();
    b.rotateY(Math.PI / 2);
    const geo = mergeTwo(a, b);
    const flameMat = new THREE.MeshBasicMaterial({
      map: flameTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    this.flames = new THREE.InstancedMesh(geo, flameMat, cap * FLAMES_PER);
    this.flames.frustumCulled = false;
    this.flames.count = 0;
    this.flames.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Ground first, then the flames, then smoke and water: all see-through, so drawn in that order, not by distance.
    this.flames.renderOrder = 3;
    scene.add(this.flames);
    // Scorched ground.
    const sg = new THREE.PlaneGeometry(CELL * 1.9, CELL * 1.9);
    sg.rotateX(-Math.PI / 2);
    this.scorch = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({
      color: 0x1b1712, map: scorchTexture(), transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), cap);
    this.scorch.renderOrder = 1;
    this.scorch.frustumCulled = false;
    this.scorch.count = 0;
    scene.add(this.scorch);
    // Smoke and water: points, their positions in buffers made once.
    this.smoke = points(scene, 160, smokeTexture(), 0x4a4643, 9, 0.38, THREE.NormalBlending);
    this.water = points(scene, 360, dotTexture(), 0xcfe8ff, 0.7, 0.85, THREE.NormalBlending);
    this.smoke.renderOrder = 5;
    this.water.renderOrder = 4;
    this._smokeP = Array.from({ length: 160 }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    this._waterP = Array.from({ length: 360 }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
  }

  _drawFx(dt) {
    if (!this.flames) return;
    const f = this.fire || null, t = this.game.clock;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let n = 0, ns = 0;
    const cells = f ? f.cells.values() : (this._lastFire && this.game.clock < (this._scorchedUntil || 0) ? this._lastFire.cells.values() : []);
    const burningCells = [];
    for (const c of cells) {
      if (c.heat > 0.15 || !c.burning) {
        // Scorched where it has caught.
        p.set(c.x, c.y + 0.06, c.z);
        const k = 0.8 + 0.4 * ((c.phase * 7.3) % 1);
        s.set(k, 1, k);
        m.compose(p, q.setFromAxisAngle(_up, c.phase), s);
        this.scorch.setMatrixAt(ns++, m);
      }
      if (!c.burning) continue;
      burningCells.push(c);
      for (let k = 0; k < FLAMES_PER; k++) {
        const ph = c.phase + k * 2.1;
        const h = (1.6 + 3.4 * c.heat) * (0.82 + 0.25 * Math.sin(t * 9 + ph) + 0.12 * Math.sin(t * 23 + ph * 3));
        const w = (1.4 + 2.4 * c.heat) * (0.9 + 0.1 * Math.sin(t * 7 + ph));
        p.set(c.x + Math.cos(ph * 1.7) * CELL * 0.3, c.y, c.z + Math.sin(ph * 1.3) * CELL * 0.3);
        q.setFromAxisAngle(_up, ph);
        s.set(w, h, w);
        m.compose(p, q, s);
        this.flames.setMatrixAt(n++, m);
      }
    }
    this.flames.count = n;
    this.flames.instanceMatrix.needsUpdate = true;
    this.scorch.count = ns;
    this.scorch.instanceMatrix.needsUpdate = true;

    // Smoke off the burning squares.
    const sp = this._smokeP;
    let emit = burningCells.length ? Math.min(40, burningCells.length * 3) * dt : 0;
    for (const o of sp) {
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vx += 0.6 * dt;
      } else if (emit > Math.random()) {
        emit -= 1;
        const c = burningCells[Math.floor(Math.random() * burningCells.length)];
        o.life = 6 + Math.random() * 4;
        o.x = c.x + (Math.random() - 0.5) * CELL; o.y = c.y + 2.5; o.z = c.z + (Math.random() - 0.5) * CELL;
        o.vx = (Math.random() - 0.5) * 0.8; o.vy = 2.2 + Math.random() * 1.6; o.vz = (Math.random() - 0.5) * 0.8;
      }
    }
    writePoints(this.smoke, sp);

    // Water from each engine spraying.
    const wp = this._waterP;
    const jets = this.engines.filter((e) => e.spraying && e.target && e.v && !e.v.removed);
    let wEmit = jets.length * 90 * dt;
    for (const o of wp) {
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vy -= 9.8 * dt;
      } else if (wEmit > Math.random() && jets.length) {
        wEmit -= 1;
        const e = jets[Math.floor(Math.random() * jets.length)], v = e.v, c = e.target;
        const fx = v.forward.x, fz = v.forward.z;
        o.x = v.position.x + fx * 2.5; o.y = v.position.y + 3.2; o.z = v.position.z + fz * 2.5;
        // A ballistic arc to the square: up, and across in the time it takes to come down.
        const dx = c.x + (Math.random() - 0.5) * 3 - o.x, dz = c.z + (Math.random() - 0.5) * 3 - o.z;
        const tf = 1.4 + Math.min(1.2, Math.hypot(dx, dz) / 40);
        o.vx = dx / tf; o.vz = dz / tf;
        o.vy = (c.y + 0.5 - o.y + 4.9 * tf * tf) / tf;
        o.life = tf;
      }
    }
    writePoints(this.water, wp);
  }
}

const _up = new THREE.Vector3(0, 1, 0);

/** A parking place in a landmark's lot: the point, and nose to the road. */
function spot(lm, u, v) {
  const w = lm.toWorld(u, v);
  return { x: w.x, z: w.z, heading: Math.atan2(-lm.site.nx, -lm.site.nz) };
}

/**
 * One ambulance or fire engine: home (parked), going (lights and siren), there (lights; a fire engine sprays), back (none),
 * home again. `extra`: an engine made for one fire, put away when it gets back (`done`).
 */
class Responder {
  constructor(game, kind, home, extra = false, returnTo = null) {
    this.game = game;
    this.kind = kind;
    this.home = home;
    this.extra = extra;
    this.returnTo = returnTo || home;
    this.state = 'home';
    this.done = false;
    const y = game.groundAt ? game.groundAt(home.x, home.z) : 0;
    this.v = game.createVehicle(kind, kind, { x: home.x, y: y + 1.2, z: home.z }, home.heading, extra ? { spawn: true } : {});
    if (!this.v) return;
    this.v.isService = kind;
    this.v.serviceUnit = this;
    this.driver = new Driver(this.v);
    this._park();
  }

  _park() {
    const v = this.v;
    v.sirenOn = false;
    v.serviceLit = false;
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 1 });
  }

  /** Off to `to`: lights and siren, `wait` s there (an ambulance), or until the fire is out (`fire`). After `delay` s. */
  send(to, wait = 0, fire = false, delay = 0) {
    this.to = to;
    this.wait = wait;
    this.fire = fire;
    this.delay = delay;
    this.state = 'going';
    this.v.sirenOn = true;
    this.v.serviceLit = true;
    this.repath = 0;
    this.aim = null;
    this.direct = false;
    this.driver.setPath([]);
  }

  goHome() {
    this.state = 'back';
    this.to = this.returnTo;
    this.v.sirenOn = false;
    this.v.serviceLit = false;
    this.spraying = false;
    this.repath = 0;
    this.driver.setPath([]);
  }

  /** Towards `to` along the roads (as Crashes._drive), true when within `stop` m. */
  _drive(to, dt, stop, cap = PACE) {
    const g = this.game, v = this.v, d = this.driver;
    const gap = dist2(v.position.x, v.position.z, to.x, to.z) - v.spec.dims.l * 0.5;
    if (gap < stop) { this._hold(); return true; }
    d.avoid(g.vehicles, dt, null);
    if (d.needsRepath) { d.needsRepath = false; d.setPath([]); }
    if (gap < 40) {
      v.setControls(d.driveTo({ x: to.x, z: to.z }, Math.max(3, Math.min(12, gap * 0.35)), dt));
      return false;
    }
    this.repath -= dt;
    if (!d.hasPath || this.repath <= 0) {
      // Not every 3 s as Crashes._drive does: a long fire engine a little past a turn was given the way back round, then the way
      // on, and sat at a Wexbury junction for 25 s deciding. The driver asks again itself when it is off its path (needsRepath).
      this.repath = REPATH;
      const n = g.graph.nearestNode(to.x, to.z);
      g.graph.queryY = v.position.y - 0.9;
      const pts = n && g.graph.pathFromPosition(v.position.x, v.position.z, v.forward.x, v.forward.z, n.id, 3.0, Infinity, v.speed, 9, BIG_ROADS);
      g.graph.queryY = null;
      if (pts && pts.length > 1) d.setPath(pts);
    }
    v.setControls(d.hasPath ? d.followPath(dt, cap) : d.driveTo({ x: to.x, z: to.z }, 12, dt));
    return false;
  }

  /**
   * Stuck on the way, STUCK_FOR s hardly moving with a road still to drive, and nobody looking (or STUCK_SEEN s even if they
   * are): put back on its route a little further on. A 10 m fire engine's back end runs inside the line the driver steers, and
   * at a sharp Wexbury turn off Northgate it went into a driveway and spent the rest of the call backing and filling.
   */
  _unstick(dt) {
    const g = this.game, v = this.v, d = this.driver;
    const driving = (this.state === 'going' || this.state === 'back') && d.hasPath && !this.direct;
    if (!driving || v.speed > 2.5) { this.stuckFor = 0; return; }
    this.stuckFor = (this.stuckFor || 0) + dt;
    if (this.stuckFor < STUCK_FOR || (this.stuckFor < STUCK_SEEN && g.seenByAnyone(v.position))) return;
    this.stuckFor = 0;
    const pts = d.path, i = Math.min(pts.length - 2, d.pathIndex + 3);
    if (i < 0) return;
    const a = pts[i], b = pts[i + 1];
    const y = g.groundAt ? g.groundAt(a.x, a.z) : v.position.y;
    v.teleport({ x: a.x, y: y + 1.0, z: a.z }, Math.atan2(b.x - a.x, b.z - a.z));
    v.setVelocity({ x: 0, y: 0, z: 0 });
    if (v.gear < 0) v.gear = 1;
    d.reverseTimer = 0;
    this.repath = 0;
    this.unstuck = (this.unstuck || 0) + 1;
  }

  _hold() {
    const v = this.v, moving = v.forwardSpeed > 0.5;
    v.setControls({ throttle: 0, brake: moving ? 1 : 0, steer: 0, handbrake: moving ? 0 : 1 });
    if (v.gear < 0) v.gear = 1;
    v.reverseHold = 0;
  }

  update(dt, em) {
    const g = this.game, v = this.v;
    if (!v || v.removed) { this.done = true; return; }
    if (v.disabled) { if (this.state !== 'home') this.goHome(); }
    if (this.state === 'home') return;
    if (this.delay > 0) { this.delay -= dt; this._hold(); return; }
    this._unstick(dt);
    if (this.state === 'going') {
      if (this.fire) {
        // To the road nearest the nearest burning square, then off it if the fire is further than the hose reaches.
        const c = em.nearestBurning(v.position.x, v.position.z);
        if (!c) { this.goHome(); return; }
        const inReach = dist2(c.x, c.z, v.position.x, v.position.z) < REACH;
        if (inReach && v.speed < 4) { this.state = 'there'; this._hold(); return; }
        // Where to go, picked once a trip: the road nearest the fire's burning edge as it was. Picked again every frame, as the fire
        // spread and the engine moved, it swapped between roads either side of it and the engine went round in circles.
        if (!this.aim || !em.nearestBurning(this.aim.x, this.aim.z, REACH * 1.5)) {
          const snap = g.graph.nearestEdge(c.x, c.z, 200);
          // At the road and still out of reach: across the grass to it.
          // The road nearest it, however far: the node nearest a square out in a field was a dead end 180 m off at Wexbury.
          this.aimRoad = !this.direct && !!snap;
          this.aim = this.aimRoad ? { x: snap.x, z: snap.z } : { x: c.x, z: c.z };
          this.repath = 0;
        }
        if (inReach && !this.aimRoad) { this.state = 'there'; this._hold(); return; }
        if (this._drive(this.aim, dt, this.aimRoad ? 4 : REACH * 0.6, PACE * 0.85) && !inReach) { this.aim = null; this.direct = true; }
        return;
      }
      if (this._drive(this.to, dt, ARRIVE)) { this.state = 'there'; this.t = 0; v.sirenOn = false; }
      return;
    }
    if (this.state === 'there') {
      this._hold();
      if (this.fire) {
        const c = em.nearestBurning(v.position.x, v.position.z, REACH);
        this.target = c;
        this.spraying = !!c;
        if (c) {
          c.heat -= DOUSE * dt;
          c.doused = true;
          // A little on the squares round it too.
          for (const o of em.fire.cells.values()) {
            if (o !== c && o.burning && dist2(o.x, o.z, c.x, c.z) < CELL * 1.6) { o.heat -= DOUSE * 0.35 * dt; o.doused = true; }
          }
        } else if (em.nearestBurning(v.position.x, v.position.z)) {
          this.state = 'going';
          v.sirenOn = false;
        } else this.goHome();
        return;
      }
      this.t += dt;
      if (this.t >= this.wait) this.goHome();
      return;
    }
    if (this.state === 'back') {
      const h = this.returnTo;
      const there = this._drive(h, dt, 3, PACE * 0.7);
      const close = dist2(v.position.x, v.position.z, h.x, h.z) < HOME_SNAP + v.spec.dims.l * 0.5;
      if ((there || close) && v.speed < 2) {
        if (this.extra) {
          // Made for this fire: put away, once out of sight.
          if (!g.seenByAnyone(v.position)) { g.removeVehicle(v); this.done = true; }
          return;
        }
        const y = g.groundAt ? g.groundAt(h.x, h.z) : v.position.y;
        v.teleport({ x: h.x, y: y + 1.0, z: h.z }, h.heading);
        v.setVelocity({ x: 0, y: 0, z: 0 });
        this.state = 'home';
        this._park();
      }
    }
  }
}

// ------------------------------------------------------------------ pieces

function mergeTwo(a, b) {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const x = a.attributes[name], y = b.attributes[name];
    const arr = new Float32Array(x.array.length + y.array.length);
    arr.set(x.array, 0);
    arr.set(y.array, x.array.length);
    g.setAttribute(name, new THREE.BufferAttribute(arr, x.itemSize));
  }
  const ia = a.index.array, ib = b.index.array, off = a.attributes.position.count;
  const idx = new Uint16Array(ia.length + ib.length);
  idx.set(ia, 0);
  for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + off;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function points(scene, n, map, colour, size, opacity, blending) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setDrawRange(0, 0);
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({
    color: colour, map, size, sizeAttenuation: true, transparent: true, opacity, depthWrite: false, blending,
  }));
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}

function writePoints(pts, list) {
  const a = pts.geometry.attributes.position;
  let n = 0;
  for (const o of list) if (o.life > 0) a.setXYZ(n++, o.x, o.y, o.z);
  pts.geometry.setDrawRange(0, n);
  a.needsUpdate = true;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function flameTexture() {
  return canvasTex(64, 128, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h * 0.8, 2, w / 2, h * 0.62, h * 0.55);
    grd.addColorStop(0, 'rgba(255,250,200,1)');
    grd.addColorStop(0.25, 'rgba(255,200,60,0.95)');
    grd.addColorStop(0.55, 'rgba(255,110,20,0.7)');
    grd.addColorStop(0.85, 'rgba(200,40,10,0.25)');
    grd.addColorStop(1, 'rgba(120,20,0,0)');
    g.fillStyle = grd;
    // A tongue: narrow at the top.
    g.beginPath();
    g.moveTo(w * 0.5, 0);
    g.quadraticCurveTo(w * 0.95, h * 0.55, w * 0.78, h);
    g.lineTo(w * 0.22, h);
    g.quadraticCurveTo(w * 0.05, h * 0.55, w * 0.5, 0);
    g.fill();
  });
}

/** A burnt patch: dark in the middle, ragged and fading at the edge. */
function scorchTexture() {
  return canvasTex(64, 64, (g, w) => {
    for (let k = 0; k < 14; k++) {
      const x = w / 2 + (Math.random() - 0.5) * w * 0.35, y = w / 2 + (Math.random() - 0.5) * w * 0.35, r = w * (0.18 + Math.random() * 0.2);
      const grd = g.createRadialGradient(x, y, 1, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.55)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, w);
    }
  });
}

function smokeTexture() {
  return canvasTex(64, 64, (g, w) => {
    const grd = g.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

function dotTexture() {
  return canvasTex(32, 32, (g, w) => {
    const grd = g.createRadialGradient(w / 2, w / 2, 1, w / 2, w / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}
