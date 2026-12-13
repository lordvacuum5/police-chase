// A passenger plane coming down: very rare, and made to be seen.
//
// "Have the plane actually like come down and crash in like loads and loads of different places ... make the plane model really good
// ... have like a captain sort of Mayday, we're going down, and it has like smoke coming out of it and stuff, and make it look really
// cool ... try and make the spawning of the plane very rare, obviously. But try and make it so it kind of ... comes into your field of
// view, because I want people to be able to notice it." And: "a massive explosion sound as it hits the ground and breaks into ... a few
// pieces. And then just like whatever any ambulance service or fire engine is doing, just cancel it and send everything there and spawn
// extra police units just to go there."
//
// Where: a field beside a road (hoses reach it), 220-650 m off and in front of the camera, not near a building or one of the last
// RECENT crash sites on this map. How: in from the side of the view, one engine alight and trailing smoke, the Mayday on the radio,
// a steepening dive over FLY_FOR s; then the explosion (a recording, resources/sounds/plane-crash-explosion.wav, heard late with
// distance), a fireball, the plane in four pieces and a spray of debris. Then Emergency.startPlaneCrash: a major incident like the
// train's (every engine and ambulance, police on every road in), and PLANE_POLICE more police cars sent.
// When: not before FIRST s, then a check every CHECK s with chance CHANCE; after one, not for AGAIN s. `window.__planeNow = true` now.

import * as THREE from 'three';
import { dist2, clamp } from '../util/math.js';
import { GROUP, groups, RAPIER } from '../physics/world.js';
import { session } from '../net/session.js';

const FIRST = 600, CHECK = 60, CHANCE = 1 / 25, AGAIN = 2700;
/** Flight: this long, s, this far, m, from this high, m. */
const FLY_FOR = 21, FLY_LEN = 1500, FLY_HIGH = 230;
/** Crash sites: this far from the camera, m, within this of straight ahead (cos), this far from a building, m. */
const SITE_FROM = [160, 650], SITE_AHEAD = 0.82, SITE_CLEAR = 18, SITE_FOG = 0.55;
/** Kept per map: the last RECENT sites, and a new one this far from all of them, m. */
const RECENT = 6, RECENT_APART = 200;
const PLANE_POLICE = 4;
const BOOM_FILE = 'resources/sounds/plane-crash-explosion.wav';
const SMOKE_PUFFS = 260;

const WHITE = 0xf2f4f7, GREY = 0xc6ccd4, BLUE = 0x1d4f9e, DARK = 0x1b2230;

export class PlaneCrash {
  constructor(game) {
    this.game = game;
    this.wait = FIRST + Math.random() * 300;
    this.flight = null;
    this.bits = [];
    this.smoke = null;
  }

  _allowed() {
    const g = this.game, em = g.emergency;
    return !!(g.player && em && em.engines.length && !em.fire && !em.wreck && !g.daily && !g.outcome && !session.active && g.camera && !window.__noPlane);
  }

  update(dt) {
    const g = this.game;
    if (this.flight) this._fly(dt);
    this._bitsUpdate(dt);
    this._smokeUpdate(dt);
    if (this.flight) return;
    this.wait -= dt;
    const now = !!window.__planeNow;
    if ((this.wait > 0 && !now) || !this._allowed()) return;
    this.wait = CHECK;
    if (!now && Math.random() > CHANCE) return;
    const site = this._site();
    if (!site) { this.wait = 20; return; }
    window.__planeNow = false;
    this.wait = AGAIN;
    this._start(site);
    if (g.hud && window.__planeDebug) g.hud.toast('plane', 'info');
  }

  // ------------------------------------------------------------------ where

  _recent() {
    try { return JSON.parse(localStorage.getItem('pc.planes.' + (sessionStorage.getItem('pc.map') || 'city')) || '[]'); } catch (e) { return []; }
  }

  _keep(x, z) {
    try {
      const l = this._recent(); l.push([Math.round(x), Math.round(z)]);
      localStorage.setItem('pc.planes.' + (sessionStorage.getItem('pc.map') || 'city'), JSON.stringify(l.slice(-RECENT)));
    } catch (e) { /* private mode */ }
  }

  /** A field beside a road, in front of the camera: { x, y, z }, or null. */
  _site() {
    const g = this.game, cam = g.camera, gr = g.graph, em = g.emergency;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) return null;
    fwd.normalize();
    const blds = em._buildingList(), recent = this._recent();
    // Inside what can be seen in this weather: snow's fog ends at 460 m, and at 520 m it came down unseen.
    const fog = g.scene.fog, far0 = Math.min(SITE_FROM[1], fog && fog.far ? fog.far * SITE_FOG : Infinity);
    // Straight ahead and near enough first; then wider and a little further; then anywhere not long ago or not.
    // On the road itself, ahead, before off to the side: in snow on Wexbury nothing open was in front, and one to the side was not seen.
    // "In front": inside what the camera shows across (a phone held upright shows far less than 35 degrees either side).
    const half = Math.atan(Math.tan((cam.fov || 60) * Math.PI / 360) * (cam.aspect || 1)) * 0.75, inView = Math.max(SITE_AHEAD, Math.cos(half));
    for (const [ahead, reach, avoid, road] of [[inView, 1, true, false], [inView, 1.3, true, true], [inView, 1.6, false, true], [0.2, 1.3, true, false], [0.2, 1.3, false, true]]) {
      const site = this._siteTry(fwd, blds, avoid ? recent : [], ahead, Math.max(SITE_FROM[0] + 60, far0 * reach), road);
      if (site) return site;
    }
    return null;
  }

  _siteTry(fwd, blds, recent, ahead, far, road) {
    const g = this.game, cam = g.camera, gr = g.graph, em = g.emergency;
    for (let k = 0; k < 400; k++) {
      const e = gr.edges[Math.floor(Math.random() * gr.edges.length)];
      if (!e || e.dead || e.cut || e.elevated || e.length < 40 || e.width < 6) continue;
      const q = gr.pointAt(e, 10 + Math.random() * (e.length - 20)), side = Math.random() < 0.5 ? 1 : -1;
      const off = road ? Math.random() * e.width * 0.3 : e.width * 0.5 + 12 + Math.random() * 10;
      const x = q.x - q.tz * side * off, z = q.z + q.tx * side * off;
      const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
      if (d < SITE_FROM[0] || d > far || (dx * fwd.x + dz * fwd.z) / d < ahead) continue;
      if (recent.some((o) => dist2(o[0], o[1], x, z) < RECENT_APART)) continue;
      if (g.landmarks && g.landmarks.covers && g.landmarks.covers(x, z, 30)) continue;
      if (g.garage && g.garage.covers && g.garage.covers(x, z, 30)) continue;
      if (blds.some((b) => dist2(b.x, b.z, x, z) < Math.max(b.hx, b.hz) + (road ? 4 : SITE_CLEAR))) continue;
      // Level ground, and a road for the hoses.
      const y = g.groundAt(x, z);
      if ([[14, 0], [-14, 0], [0, 14], [0, -14]].some(([a, b]) => Math.abs(g.groundAt(x + a, z + b) - y) > 2.5)) continue;
      const r = em._sprayRoad(x, z);
      if (!r || r.dist > 30) continue;
      // Nothing on the road in the way of the pieces.
      return { x, y, z };
    }
    return null;
  }

  // ------------------------------------------------------------------ the flight

  _start(site) {
    const g = this.game, cam = g.camera;
    // A straight line in, from whichever way keeps it longest on screen on the way down. A curve through a point ahead of the camera
    // turned it round: "it kind of turns round for some reason."
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    const fog = g.scene.fog, far = fog && fog.far ? fog.far * 0.85 : 1200;
    // In fog, a shorter run in, slower and lower: 1500 m in snow's 460 m fog was out of sight for all but the last 4 s of 21.
    const len = Math.min(FLY_LEN, Math.max(380, far * 1.05)), dur = Math.max(13, FLY_FOR * len / FLY_LEN), high = FLY_HIGH * Math.min(1, len / 900);
    const half = Math.atan(Math.tan((cam.fov || 60) * Math.PI / 360) * (cam.aspect || 1)) * 0.8, cosHalf = Math.cos(half);
    let best = null;
    const a0 = Math.random() * Math.PI * 2;
    for (let k = 0; k < 36; k++) {
      const a = a0 + k * Math.PI / 18, ux = Math.sin(a), uz = Math.cos(a);
      let seen = 0;
      for (let s = 0.3; s <= 1.001; s += 0.05) {
        const x = site.x - ux * len * (1 - s), z = site.z - uz * len * (1 - s);
        const y = site.y + high * Math.pow(1 - s, 1.7) - cam.position.y;
        const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
        if (d < 30 || Math.hypot(d, y) > far) continue;
        if ((dx * fwd.x + dz * fwd.z) / d < cosHalf) continue;
        seen++;
      }
      if (!best || seen > best.seen) best = { seen, ux, uz };
    }
    const ux = best.ux, uz = best.uz;
    const side = Math.random() < 0.5 ? 1 : -1;
    const model = buildPlane();
    g.scene.add(model.root);
    this.flight = { site, side, t: 0, model, ux, uz, from: { x: site.x - ux * len, z: site.z - uz * len }, len, dur, high, speed: len / dur };
    this._keep(site.x, site.z);
    this._smokeInit();
    this._loadBoom();
    this._jetStart();
    // The captain, as it comes in: the helicopter's voice on the radio (Audio voiceFor: "Mayday").
    g.say('planeMayday', [
      () => 'Mayday, mayday, mayday. Skyline four two seven, engine fire, we are losing height. We are going down.',
      () => 'Mayday, mayday, mayday. Skyline four two seven, we have lost an engine and we cannot hold it. Brace, brace, we are going down.',
      () => 'Mayday, mayday, mayday. Skyline four two seven, fire in the left engine, no height left. We are not going to make it.',
    ], {}, true, { every: 1, final: true });
  }

  _fly(dt) {
    const g = this.game, F = this.flight, m = F.model;
    F.t += dt;
    const s = Math.min(1, F.t / F.dur);
    const x = F.from.x + F.ux * F.len * s, z = F.from.z + F.uz * F.len * s, tl = F.len;
    const gy = g.groundAt(x, z);
    const alt = F.high * Math.pow(1 - s, 1.7);
    const y = Math.max(gy, F.site.y) + alt + 2.2;
    // Nose down as steep as it is coming down; rolling over a little more as it goes, and wallowing.
    const pitch = Math.atan(F.high * 1.7 * Math.pow(1 - s, 0.7) / tl);
    const roll = F.side * (0.18 + 0.42 * s) + 0.07 * Math.sin(F.t * 1.3);
    m.root.position.set(x, y, z);
    m.root.rotation.set(pitch, Math.atan2(F.ux, F.uz), roll, 'YXZ');
    // The burning engine: flickering, its smoke behind it.
    const fl = 0.75 + 0.35 * Math.sin(F.t * 31) * Math.sin(F.t * 17.3);
    m.flame.scale.set(fl, fl * (1.1 + 0.4 * Math.random()), fl);
    m.root.updateMatrixWorld(true);
    const at = new THREE.Vector3();
    m.flame.getWorldPosition(at);
    this._emit(at, 32 * dt, s);
    this._jetLevel(at);
    if (s >= 1) this._impact(x, gy, z);
  }

  // ------------------------------------------------------------------ the end of it

  _impact(x, gy, z) {
    const g = this.game, F = this.flight, m = F.model;
    this.flight = null;
    this._jetStop();
    const cam = g.camera, d = dist2(cam.position.x, cam.position.z, x, z);
    this._boom(d);
    if (g.camera3) g.camera3.impulse(Math.max(0, 1 - d / 700) * 0.9);
    // The pieces, thrown on along the way it was going.
    m.root.updateMatrixWorld(true);
    const speed = F.speed || FLY_LEN / FLY_FOR;
    const throwOf = { front: [0.42, 0, 9], rear: [0.16, 0, 7], left: [0.22, -9, 10], right: [0.22, 9, 10] };
    const rx = F.uz, rz = -F.ux;
    for (const [name, grp] of Object.entries(m.pieces)) {
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      grp.matrixWorld.decompose(pos, q, sc);
      m.root.remove(grp);
      grp.position.copy(pos);
      grp.quaternion.copy(q);
      g.scene.add(grp);
      const [fw, sd, up] = throwOf[name];
      this.bits.push({
        mesh: grp, name, big: true, rest: name === 'front' || name === 'rear' ? 1.7 : 0.9,
        v: new THREE.Vector3(F.ux * speed * fw + rx * sd * (0.6 + Math.random() * 0.8), up * (0.7 + Math.random() * 0.6), F.uz * speed * fw + rz * sd * (0.6 + Math.random() * 0.8)),
        w: new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 1.2), t: 0,
      });
    }
    g.scene.remove(m.root);
    // A spray of smaller bits.
    const mats = [new THREE.MeshStandardMaterial({ color: WHITE, roughness: 0.5 }), new THREE.MeshStandardMaterial({ color: GREY, roughness: 0.6, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.9 })];
    for (let i = 0; i < 26; i++) {
      const s = 0.4 + Math.random() * 1.4;
      const b = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.25, s * (0.6 + Math.random())), mats[i % 3]);
      b.position.set(x + (Math.random() - 0.5) * 4, gy + 2, z + (Math.random() - 0.5) * 4);
      b.castShadow = true;
      g.scene.add(b);
      const a = Math.random() * Math.PI * 2, sp = 6 + Math.random() * 22;
      this.bits.push({ mesh: b, rest: 0.15, v: new THREE.Vector3(Math.cos(a) * sp + F.ux * speed * 0.2, 6 + Math.random() * 16, Math.sin(a) * sp + F.uz * speed * 0.2),
        w: new THREE.Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4), t: 0 });
    }
    // Scorched ground, the fireball and its smoke.
    const scorch = new THREE.Mesh(new THREE.CircleGeometry(16, 28), new THREE.MeshBasicMaterial({ color: 0x0b0907, transparent: true, opacity: 0.72, depthWrite: false }));
    scorch.rotation.x = -Math.PI / 2;
    scorch.position.set(x + F.ux * 10, gy + 0.06, z + F.uz * 10);
    scorch.scale.set(1, 1.8, 1);
    scorch.rotation.z = -Math.atan2(F.ux, F.uz);
    g.scene.add(scorch);
    this.extra = [scorch];
    this._fireball(x, gy, z);
    this.impactAt = { x, z, gy, ux: F.ux, uz: F.uz, settle: 4.5 };
  }

  _fireball(x, y, z) {
    const g = this.game;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffa640, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
    const core = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
    const cloud = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), new THREE.MeshLambertMaterial({ color: 0x2a2522, transparent: true, opacity: 0.0, depthWrite: false }));
    for (const o of [ball, core, cloud]) { o.position.set(x, y + 3, z); g.scene.add(o); }
    this.balls = { ball, core, cloud, t: 0, y };
  }

  _bitsUpdate(dt) {
    const g = this.game;
    const B = this.balls;
    if (B) {
      B.t += dt;
      const t = B.t;
      const r = 26 * (1 - Math.exp(-t * 5));
      B.ball.scale.setScalar(r);
      B.ball.position.y = B.y + 3 + t * 6;
      B.ball.material.opacity = Math.max(0, 1 - t / 1.8);
      B.core.scale.setScalar(r * 0.55);
      B.core.position.y = B.ball.position.y;
      B.core.material.opacity = Math.max(0, 1 - t / 0.8);
      B.cloud.scale.setScalar(10 + t * 7);
      B.cloud.position.y = B.y + 6 + t * 9;
      B.cloud.material.opacity = Math.min(0.75, t * 1.5) * Math.max(0, 1 - t / 9);
      if (t > 9) { for (const o of [B.ball, B.core, B.cloud]) { g.scene.remove(o); o.geometry.dispose(); o.material.dispose(); } this.balls = null; }
    }
    let moving = false;
    for (const b of this.bits) {
      if (b.still) continue;
      moving = true;
      b.t += dt;
      b.v.y -= 9.8 * dt;
      b.mesh.position.addScaledVector(b.v, dt);
      const ax = b.w.length();
      if (ax > 1e-4) b.mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(b.w.clone().normalize(), ax * dt));
      const gy = g.groundAt(b.mesh.position.x, b.mesh.position.z) + b.rest;
      if (b.mesh.position.y < gy) {
        b.mesh.position.y = gy;
        b.v.y = Math.abs(b.v.y) * 0.22;
        b.v.x *= 0.55; b.v.z *= 0.55;
        b.w.multiplyScalar(0.5);
        if (b.big) {
          // The big pieces come to rest more or less upright: only the turn about the vertical kept.
          const e = new THREE.Euler().setFromQuaternion(b.mesh.quaternion, 'YXZ');
          e.x *= 0.6; e.z *= 0.6;
          b.mesh.quaternion.setFromEuler(e);
        }
      }
      if (b.t > 5 || (b.t > 1 && b.v.lengthSq() < 0.5 && b.mesh.position.y <= gy + 0.05)) b.still = true;
    }
    // All down: solid, alight, and the call.
    const I = this.impactAt;
    if (I) {
      I.settle -= dt;
      if (I.settle <= 0 || !moving) { this.impactAt = null; this._landed(I); }
    }
  }

  _landed(I) {
    const g = this.game, em = g.emergency;
    const pieces = [];
    for (const b of this.bits) {
      if (!b.big) continue;
      b.still = true;
      const p = b.mesh.position, q = b.mesh.quaternion;
      const fus = b.name === 'front' || b.name === 'rear';
      const body = g.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
      g.world.createCollider(RAPIER.ColliderDesc.cuboid(fus ? 2.1 : 7.5, fus ? 2.1 : 0.5, fus ? 6.5 : 2.6).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q), side = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      pieces.push({ mesh: b.mesh, body, x: p.x, y: p.y + (fus ? 1.8 : 0.6), z: p.z, yaw: Math.atan2(fwd.x, fwd.z), name: b.name,
        along: fus ? [-5, 0, 5].map((d) => ({ x: p.x + fwd.x * d, z: p.z + fwd.z * d })) : [3, 9].map((d) => ({ x: p.x + side.x * d * (b.name === 'left' ? -1 : 1), z: p.z + side.z * d * (b.name === 'left' ? -1 : 1) })) });
    }
    const little = this.bits.filter((b) => !b.big).map((b) => b.mesh);
    this.bits = [];
    if (em && em.startPlaneCrash(I, pieces, [...(this.extra || []), ...little])) {
      // More police, on roads 150-400 m out, out of sight: the dispatcher sends them in (Emergency.majorPoint).
      const nodes = g.graph.nodes.filter((n) => n && n.edges && n.edges.length > 1 && (() => { const d = dist2(n.x, n.z, I.x, I.z); return d > 150 && d < 400; })());
      let sent = 0;
      for (let k = 0; sent < PLANE_POLICE && k < 30 && nodes.length && g.dispatcher && g.dispatcher.tier === 0; k++) {
        const n = nodes.splice(Math.floor(Math.random() * nodes.length), 1)[0];
        const place = g._placeOnRoad(n);
        if (!place || g.seenByAnyone(place.position)) continue;
        const u = g.spawnPoliceAt(place.position, place.heading, 0);
        if (u) { g.dispatcher.adopt(u); sent++; }
      }
      this.police = sent;
    }
    this.extra = null;
  }

  // ------------------------------------------------------------------ smoke behind it

  _smokeInit() {
    if (this.smoke) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SMOKE_PUFFS * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SMOKE_PUFFS * 3), 3));
    geo.setDrawRange(0, 0);
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: puff(), size: 24, sizeAttenuation: true, transparent: true, opacity: 0.75, depthWrite: false, vertexColors: true }));
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    this.game.scene.add(pts);
    this.smoke = { pts, puffs: Array.from({ length: SMOKE_PUFFS }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vy: 0 })), owed: 0 };
  }

  _emit(at, n, s) {
    const S = this.smoke;
    if (!S) return;
    S.owed += n;
    for (const o of S.puffs) {
      if (S.owed < 1) break;
      if (o.life > 0) continue;
      S.owed -= 1;
      o.x = at.x + (Math.random() - 0.5) * 1.5; o.y = at.y + (Math.random() - 0.5) * 1.5; o.z = at.z + (Math.random() - 0.5) * 1.5;
      o.vy = 0.6 + Math.random();
      o.max = o.life = 7 + Math.random() * 4;
      o.dark = 0.3 + 0.5 * s;
    }
    S.owed = Math.min(S.owed, 3);
  }

  _smokeUpdate(dt) {
    const S = this.smoke;
    if (!S) return;
    const pos = S.pts.geometry.attributes.position, col = S.pts.geometry.attributes.color;
    let n = 0;
    for (const o of S.puffs) {
      if (o.life <= 0) continue;
      o.life -= dt;
      o.y += o.vy * dt;
      o.x += 0.8 * dt;
      const a = o.life / o.max, c = (0.05 + 0.12 * (1 - o.dark)) * (0.6 + 0.4 * a) + 0.2 * (1 - a);
      pos.setXYZ(n, o.x, o.y, o.z);
      col.setXYZ(n, c, c, c * 1.02);
      n++;
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    S.pts.geometry.setDrawRange(0, n);
    if (!n && !this.flight) { this.game.scene.remove(S.pts); S.pts.geometry.dispose(); S.pts.material.dispose(); this.smoke = null; }
  }

  // ------------------------------------------------------------------ sound

  async _loadBoom() {
    const a = this.game.audio;
    if (this.boomBuf || !a || !a.ctx) return;
    try {
      const res = await fetch(BOOM_FILE);
      if (!res.ok) throw new Error('http ' + res.status);
      this.boomBuf = await a.ctx.decodeAudioData(await res.arrayBuffer());
    } catch (e) { this.boomBuf = null; }
  }

  /** The explosion, `d` m off: quieter and duller the further. */
  _boom(d) {
    const a = this.game.audio, ctx = a && a.ctx;
    if (!ctx || !this.boomBuf || !a.master) return;
    // The moment it hits, wherever you are: "the second it kind of hits the ground, it needs to explode." (It came d / 343 s late.)
    const at = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.boomBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 600 + 11000 * Math.pow(clamp(1 - d / 1500, 0, 1), 2);
    const gn = ctx.createGain();
    gn.gain.value = 0.25 + 1.1 * Math.pow(clamp(1 - d / 1800, 0, 1), 1.2);
    src.connect(lp); lp.connect(gn); gn.connect(a.master);
    src.start(at);
  }

  /** The jet coming down: a roar and a failing engine's whine, louder as it nears. */
  _jetStart() {
    const a = this.game.audio, ctx = a && a.ctx;
    if (!ctx || !a.master) return;
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let l = 0;
    for (let i = 0; i < len; i++) { l = l * 0.9 + (Math.random() * 2 - 1) * 0.1; d[i] = l * 3; }
    const noise = ctx.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.6;
    const whine = ctx.createOscillator();
    whine.type = 'sawtooth'; whine.frequency.value = 1900;
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    noise.connect(bp); bp.connect(gain);
    whine.connect(wg); wg.connect(gain);
    gain.connect(a.master);
    noise.start(); whine.start();
    this.jet = { noise, whine, gain, wg };
  }

  _jetLevel(at) {
    const J = this.jet, a = this.game.audio, cam = this.game.camera;
    if (!J || !a.ctx) return;
    const d = Math.hypot(at.x - cam.position.x, at.y - cam.position.y, at.z - cam.position.z);
    J.gain.gain.setTargetAtTime(0.5 * Math.pow(clamp(1 - d / 1400, 0, 1), 1.5), a.ctx.currentTime, 0.1);
    // The engine failing: the whine sagging and coming back.
    J.whine.frequency.setTargetAtTime(1500 + 500 * Math.abs(Math.sin(this.flight.t * 0.7)), a.ctx.currentTime, 0.2);
  }

  _jetStop() {
    const J = this.jet;
    if (!J) return;
    try { J.noise.stop(); J.whine.stop(); J.gain.disconnect(); } catch (e) { /* gone */ }
    this.jet = null;
  }
}

/** A soft round puff. */
function puff() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Half an ellipsoid of revolution (the nose) or a taper (the tail cone), along +z from 0 to `len`. */
function lathe(len, r0, r1, nose, seg = 22) {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = nose ? r0 * Math.sqrt(Math.max(0, 1 - t * t)) : r0 + (r1 - r0) * Math.pow(t, 1.4);
    pts.push(new THREE.Vector2(Math.max(0.02, r), t * len));
  }
  const geo = new THREE.LatheGeometry(pts, seg);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** A flat swept surface: root chord [z0, z1] at x0, tip chord [z2, z3] at x1; thickness `th`; lying flat. */
function surface(x0, z0, z1, x1, z2, z3, th) {
  const s = new THREE.Shape();
  s.moveTo(x0, z0); s.lineTo(x1, z2); s.lineTo(x1, z3); s.lineTo(x0, z1); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, th / 2, 0);
  return geo;
}

/**
 * A twin-engined airliner, 38 m, nose to +z, in four pieces (front, rear with the tail, each wing with its engine) for when it breaks
 * up. White, a blue stripe and tail, a row of windows down each side; the left engine alight.
 */
function buildPlane() {
  const root = new THREE.Group();
  root.name = 'plane';
  const white = new THREE.MeshStandardMaterial({ color: WHITE, roughness: 0.42, metalness: 0.15 });
  const grey = new THREE.MeshStandardMaterial({ color: GREY, roughness: 0.5, metalness: 0.35 });
  const blue = new THREE.MeshStandardMaterial({ color: BLUE, roughness: 0.45, metalness: 0.1 });
  const glass = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.15, metalness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.8 });
  const R = 2.0;
  const add = (grp, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; grp.add(m); return m; };
  const cyl = (len) => { const g = new THREE.CylinderGeometry(R, R, len, 24, 1, true); g.rotateX(Math.PI / 2); return g; };
  const windows = (grp, z0, z1) => {
    const n = Math.floor((z1 - z0) / 0.95);
    const geo = new THREE.BoxGeometry(0.12, 0.42, 0.34);
    const im = new THREE.InstancedMesh(geo, glass, n * 2);
    const m4 = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < n; i++) for (const sx of [-1, 1]) { m4.makeTranslation(sx * (R - 0.02), 0.55, z0 + 0.5 + i * 0.95); im.setMatrixAt(k++, m4); }
    grp.add(im);
  };
  const stripe = (grp, z0, z1) => {
    for (const sx of [-1, 1]) add(grp, new THREE.BoxGeometry(0.06, 0.34, z1 - z0), blue, sx * (R - 0.0), -0.15, (z0 + z1) / 2);
  };

  // Front: the nose and the forward half of the cabin.
  const front = new THREE.Group();
  add(front, cyl(12), white, 0, 0, 6);
  add(front, lathe(5.2, R, 0, true), white, 0, 0, 12);
  windows(front, 0.4, 10.5);
  stripe(front, 0, 12.5);
  // Cockpit windows: a dark band round the top of the nose.
  const cw = add(front, new THREE.BoxGeometry(2.6, 0.55, 0.9), glass, 0, 0.85, 13.6);
  cw.rotation.x = -0.45;
  add(front, new THREE.BoxGeometry(0.06, 1.3, 0.8), dark, R - 0.02, -0.25, 9.6);
  // Rear: the after cabin, the tail cone, the fin and tailplanes.
  const rear = new THREE.Group();
  add(rear, cyl(12), white, 0, 0, -6);
  const tail = add(rear, lathe(8, R, 0.45, false), white, 0, 0, -12);
  tail.rotation.y = Math.PI;
  tail.position.y = 0.25;
  windows(rear, -11.5, -0.5);
  stripe(rear, -15, 0);
  const fin = new THREE.Shape();
  fin.moveTo(0, 0); fin.lineTo(-6.5, 0); fin.lineTo(-9.2, 7.2); fin.lineTo(-6.8, 7.2); fin.closePath();
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.32, bevelEnabled: false });
  finGeo.rotateY(-Math.PI / 2);
  finGeo.translate(0.16, 0, 0);
  add(rear, finGeo, blue, 0, 1.2, -11.2);
  for (const sx of [-1, 1]) add(rear, surface(sx * 0.5, -14.2, -17.4, sx * 6.2, -17.6, -19.2, 0.22), white, 0, 0.6, 0);
  // Wings, each with its engine under it.
  const wing = (sx) => {
    const grp = new THREE.Group();
    const w = add(grp, surface(sx * R * 0.8, 3.2, -3.6, sx * 17.5, -7.4, -9.4, 0.38), grey, 0, -1.05, 0);
    w.rotation.z = sx * 0.06;
    add(grp, new THREE.BoxGeometry(0.4, 0.9, 1.4), white, sx * 17.3, -0.15, -8.4);
    const nac = new THREE.CylinderGeometry(0.95, 0.78, 3.8, 18, 1, false);
    nac.rotateX(Math.PI / 2);
    add(grp, nac, white, sx * 6.4, -2.0, 1.6);
    add(grp, new THREE.CircleGeometry(0.88, 18), dark, sx * 6.4, -2.0, 3.52);
    add(grp, new THREE.BoxGeometry(0.3, 0.9, 2.4), grey, sx * 6.4, -1.3, 0.4);
    return grp;
  };
  const left = wing(-1), right = wing(1);
  for (const p of [front, rear, left, right]) root.add(p);
  // The left engine alight: a flame out of its back.
  const flame = new THREE.Mesh(new THREE.ConeGeometry(1.4, 9, 12), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  flame.geometry.rotateX(-Math.PI / 2);
  flame.geometry.translate(0, 0, -4.5);
  flame.position.set(-6.4, -2.0, -0.4);
  left.add(flame);
  root.scale.setScalar(1);
  return { root, pieces: { front, rear, left, right }, flame };
}
