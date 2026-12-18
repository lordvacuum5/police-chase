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
/**
 * The first one sooner, on a call-out (fire engine, ambulance, police patrol): after EARLY_AFTER calls come in (or one fewer), the
 * first big crash, as soon as the one going on is over: so the third call at the latest. "The plane crash or train crash needs to
 * happen within 3 calls, because it was really boring." (It was after 3 or 4 seen to, and a passed-on call did not count.) A plane,
 * or on a map with a railway as often a train. "I think a plane crash or a train crash happen after like roughly 3 calls ... otherwise I was like there for ages. I did like 5 calls or something ... I just want something to happen relatively soon.
 * Get people excited. ... It doesn't have to happen again very often." After it, as before. (`window.__oldEarly`.)
 */
const EARLY_AFTER = 2, EARLY_TRAIN = 45;
/** Flight: this long, s, this far, m, from this high, m. */
const FLY_FOR = 21, FLY_LEN = 1500, FLY_HIGH = 230;
/** Crash sites: this far from the camera, m, within this of straight ahead (cos), this far from a building, m. */
const SITE_FROM = [160, 650], SITE_AHEAD = 0.82, SITE_CLEAR = 18, SITE_FOG = 0.55;
/** Kept per map: the last RECENT sites, and a new one this far from all of them, m. */
const RECENT = 6, RECENT_APART = 200;
const PLANE_POLICE = 4;
const BOOM_FILE = 'resources/sounds/plane-crash-explosion.wav';
/** The smoke behind it, and the cloud off the impact (_smokeBurst): puffs at most; puffs in the cloud. */
const SMOKE_PUFFS = 420, CLOUD_PUFFS = 150;
/**
 * The pieces down (_bitsUpdate, _landed): what each rests on is its own points, thinned to one a SUPPORT_CELL m cube; settled with the
 * lowest this far into the ground, m. "I saw like some fire floating in the air, and I tried to go under it, and I hit an invisible wall."
 * Each piece's collider was one box about its pivot, which for a wing is the root: 7.5 m of it off past the wing's own end where the
 * fuselage had been, and none under the outer half. They rested on a height above the ground at the pivot, not on themselves: the
 * engines in the ground, a wing a metre and a half under its fire. And of each half of the fuselage's three fires one was 5 m off its
 * broken end, over nothing. (`window.__oldWreck`; tests/planewreck.js.)
 */
const SUPPORT_CELL = 0.5, REST_DIG = 0.1;
/** Where each piece burns, in its own frame (x across, z along): on top of it there, found by looking straight down at it. */
const BURN_AT = {
  front: [[0, 2.5], [0, 7.5], [0, 12.5]], rear: [[0, -2.5], [0, -7.5], [0, -13]],
  left: [[-5, -2], [-10, -4.5], [-14.5, -6.8]], right: [[5, -2], [10, -4.5], [14.5, -6.8]],
};
/** The explosion (_burst): big slow fire puffs, and small fast ones; their sizes, m. */
const BURST_BIG = 36, BURST_SMALL = 110, BURST_BIG_SIZE = 30, BURST_SMALL_SIZE = 12;
const _w = new THREE.Vector3(), DOWN = new THREE.Vector3(0, -1, 0);

const WHITE = 0xf2f4f7, GREY = 0xc6ccd4, BLUE = 0x1d4f9e, DARK = 0x1b2230;

export class PlaneCrash {
  constructor(game) {
    this.game = game;
    this.wait = FIRST + Math.random() * 300;
    this._earlyAt = EARLY_AFTER - (Math.random() < 0.35 ? 1 : 0);
    this._early = false;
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
    if (!this._early && !window.__oldEarly) {
      const calls = g.service ? g.service.calls || 0 : g.policeJobs ? g.policeJobs.calls || 0 : -1;
      if (calls >= this._earlyAt && this._allowed()) {
        this._early = true;
        // A train, on a map with a crossing, half the time: at a crossing in view within EARLY_TRAIN s, or out of sight then (armed as
        // ever, it waited up to six minutes for one). Else a plane now.
        if (g.derail && Math.random() < 0.5 && g.derail.arm()) { g.derail.armed.until = g.clock + EARLY_TRAIN; this.wait = Math.max(this.wait, AGAIN * 0.5); }
        else { this._force = true; this.wait = 0; }
      }
    }
    const now = !!window.__planeNow || !!this._force;
    if ((this.wait > 0 && !now) || !this._allowed()) return;
    this.wait = CHECK;
    if (!now && Math.random() > CHANCE) return;
    const site = this._site();
    if (!site) { this.wait = 20; return; }
    window.__planeNow = false;
    this._force = false;
    this._early = true;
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
      // Not in Saltmouth's tunnel: the ground "beside" it is the mountain over it, and no engine gets up there.
      if (!e || e.dead || e.cut || e.elevated || e.tunnel || e.length < 40 || e.width < 6) continue;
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
    const old = !!window.__oldWreck;
    // The engine's flame off with the rest of it: a cone 9 m long left on the wing as it lay, lit, not moving. The fire takes over.
    if (!old && m.flame.parent) { m.flame.parent.remove(m.flame); m.flame.geometry.dispose(); m.flame.material.dispose(); }
    for (const [name, grp] of Object.entries(m.pieces)) {
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      grp.matrixWorld.decompose(pos, q, sc);
      m.root.remove(grp);
      grp.position.copy(pos);
      grp.quaternion.copy(q);
      g.scene.add(grp);
      const [fw, sd, up] = throwOf[name];
      const parts = old ? null : solidParts(grp);
      this.bits.push({
        support: parts && parts.support, hulls: parts && parts.hulls,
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
    // "There seems to be just a circle in the air when it actually does crash": the fireball was a ball of one flat colour (a disc,
    // whichever way you looked), 52 m across, and its smoke a dark see-through ball growing to 140 m, its edge a ring across the sky;
    // the scorch a flat ellipse 58 m long, held level at the impact's height, hanging off the hillside on Haldon (3.7 m up at one end,
    // 4.3 m in at the other, tests/planewreck.js). Now puffs of fire and of smoke, and a patch laid over the ground. (`window.__oldBoom`.)
    if (window.__oldBoom) {
      const scorch = new THREE.Mesh(new THREE.CircleGeometry(16, 28), new THREE.MeshBasicMaterial({ color: 0x0b0907, transparent: true, opacity: 0.72, depthWrite: false }));
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.set(x + F.ux * 10, gy + 0.06, z + F.uz * 10);
      scorch.scale.set(1, 1.8, 1);
      scorch.rotation.z = -Math.atan2(F.ux, F.uz);
      g.scene.add(scorch);
      this.extra = [scorch];
      this._fireball(x, gy, z);
    } else {
      const scorch = this._scorchPatch(x + F.ux * 10, z + F.uz * 10, F.ux, F.uz);
      g.scene.add(scorch);
      this.extra = [scorch];
      this._burst(x, gy, z, F.ux, F.uz);
      this._smokeBurst(x, gy, z, F.ux, F.uz);
    }
    this.impactAt = { x, z, gy, ux: F.ux, uz: F.uz, settle: 4.5 };
  }

  /** The ground burnt where it came down: a dark patch 34 m by 58 m along the way it came, laid over the ground, soft at the edges. */
  _scorchPatch(x, z, ux, uz) {
    const g = this.game, n = 22, geo = new THREE.PlaneGeometry(34, 58, n, n), a = geo.attributes.position;
    const rx = uz, rz = -ux;
    for (let i = 0; i < a.count; i++) {
      const u = a.getX(i), v = a.getY(i), wx = x + rx * u + ux * v, wz = z + rz * u + uz * v;
      a.setXYZ(i, wx, g.groundAt(wx, wz) + 0.08, wz);
    }
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x0b0907, map: scorchTexture(), transparent: true, opacity: 0.85, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
    mesh.renderOrder = 1;
    mesh.userData.impactScorch = true;
    return mesh;
  }

  /** The explosion: puffs of fire thrown out and up from the impact, on along the way it was going, burning out over a second or two. */
  _burst(x, y, z, ux, uz) {
    const g = this.game, tex = puff();
    const make = (n, size, big) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: tex, size, sizeAttenuation: true, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, vertexColors: true }));
      pts.frustumCulled = false;
      pts.renderOrder = 6;
      g.scene.add(pts);
      const parts = Array.from({ length: n }, () => {
        const a = Math.random() * Math.PI * 2, up = Math.random(), h = Math.sqrt(1 - up * up);
        const sp = big ? 5 + Math.random() * 12 : 9 + Math.random() * 24;
        return {
          x: x + (Math.random() - 0.5) * 4, y: y + 1 + Math.random() * 2, z: z + (Math.random() - 0.5) * 4,
          vx: Math.cos(a) * h * sp + ux * sp * 0.4, vy: up * sp * 0.9 + 2, vz: Math.sin(a) * h * sp + uz * sp * 0.4,
          t: 0, life: big ? 1.4 + Math.random() * 1.4 : 1.2 + Math.random() * 2,
        };
      });
      return { pts, parts, big };
    };
    this.burst = [make(BURST_BIG, BURST_BIG_SIZE, true), make(BURST_SMALL, BURST_SMALL_SIZE, false)];
  }

  _burstUpdate(dt) {
    if (!this.burst) return;
    let alive = false;
    for (const B of this.burst) {
      const pos = B.pts.geometry.attributes.position, col = B.pts.geometry.attributes.color;
      const drag = Math.exp(-(B.big ? 2.4 : 1.6) * dt), lift = B.big ? 5 : -4;
      B.parts.forEach((o, i) => {
        o.t += dt;
        const k = Math.min(1, o.t / o.life), heat = 1 - k;
        if (k < 1) alive = true;
        o.vx *= drag; o.vy = o.vy * drag + lift * dt; o.vz *= drag;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        pos.setXYZ(i, o.x, o.y, o.z);
        // White-yellow to orange to a dull red, and out (added light: black is nothing).
        col.setXYZ(i, 0.95 * Math.pow(heat, 0.7), 0.62 * Math.pow(heat, 1.4), 0.32 * Math.pow(heat, 3.5));
      });
      pos.needsUpdate = true;
      col.needsUpdate = true;
    }
    if (!alive) {
      for (const B of this.burst) { this.game.scene.remove(B.pts); B.pts.geometry.dispose(); B.pts.material.dispose(); }
      this.burst = null;
    }
  }

  /** The black cloud off the impact: puffs of the trail's smoke, out and up from it, slowing as they rise. */
  _smokeBurst(x, y, z, ux, uz) {
    this._smokeInit();
    let k = 0;
    for (const o of this.smoke.puffs) {
      if (k >= CLOUD_PUFFS) break;
      if (o.life > 0) continue;
      const a = Math.random() * Math.PI * 2, r = Math.random() * 9, out = 0.5 + Math.random() * 2;
      o.x = x + Math.cos(a) * r + ux * Math.random() * 10; o.y = y + 1 + Math.random() * 5; o.z = z + Math.sin(a) * r + uz * Math.random() * 10;
      o.vx = 0.8 + Math.cos(a) * out; o.vz = Math.sin(a) * out; o.vy = 2 + Math.random() * 6; o.slow = true;
      o.max = o.life = 8 + Math.random() * 7;
      o.dark = 1;
      k++;
    }
  }

  /**
   * How far the piece is into the ground, m (less than nothing: clear of it by that much): the furthest in of its own points, against a
   * plane laid on the ground under it as it falls, or (`exact`) the ground under each point.
   */
  _under(b, exact = false) {
    const g = this.game, p = b.mesh.position, q = b.mesh.quaternion;
    const g0 = g.groundAt(p.x, p.z);
    const gx = exact ? 0 : (g.groundAt(p.x + 4, p.z) - g.groundAt(p.x - 4, p.z)) / 8, gz = exact ? 0 : (g.groundAt(p.x, p.z + 4) - g.groundAt(p.x, p.z - 4)) / 8;
    let worst = -Infinity;
    for (const s of b.support) {
      _w.copy(s).applyQuaternion(q);
      const ground = exact ? g.groundAt(p.x + _w.x, p.z + _w.z) : g0 + gx * _w.x + gz * _w.z;
      worst = Math.max(worst, ground - (p.y + _w.y));
    }
    return worst;
  }

  /** Where a settled piece burns (BURN_AT): on its top, straight down onto it. */
  _burnSpots(b) {
    const p = b.mesh.position, q = b.mesh.quaternion, ray = new THREE.Raycaster(), out = [];
    b.mesh.updateMatrixWorld(true);
    for (const [lx, lz] of BURN_AT[b.name] || []) {
      _w.set(lx, 0, lz).applyQuaternion(q).add(p);
      ray.set(new THREE.Vector3(_w.x, _w.y + 30, _w.z), DOWN);
      ray.far = 60;
      const hit = ray.intersectObject(b.mesh, true).find((h) => h.object.isMesh && !h.object.userData.noSolid);
      if (hit) out.push({ x: hit.point.x, z: hit.point.z, y: hit.point.y });
    }
    return out;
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
    this._burstUpdate(dt);
    let moving = false;
    for (const b of this.bits) {
      if (b.still) continue;
      moving = true;
      b.t += dt;
      b.v.y -= 9.8 * dt;
      b.mesh.position.addScaledVector(b.v, dt);
      const ax = b.w.length();
      if (ax > 1e-4) b.mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(b.w.clone().normalize(), ax * dt));
      // Down on its own lowest point (a piece of the plane); a little bit, on a height above the ground at its middle.
      const under = b.support ? this._under(b) : 0;
      const gy = b.support ? b.mesh.position.y + under : g.groundAt(b.mesh.position.x, b.mesh.position.z) + b.rest;
      b.down = b.support ? under > -0.08 : b.mesh.position.y <= gy + 0.05;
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
      if (b.t > 5 || (b.t > 1 && b.v.lengthSq() < 0.5 && b.down)) b.still = true;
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
      // On the ground under every point of it, its lowest just into it: what it fell on was a plane laid under its middle.
      if (b.support) p.y += this._under(b, true) - REST_DIG;
      const body = g.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
      // Solid where it is drawn: a hull round each of its parts (the cabin, the nose, the fin, a wing, an engine ...).
      if (b.hulls) {
        for (const pts of b.hulls) {
          const d = RAPIER.ColliderDesc.convexHull(pts);
          if (d) g.world.createCollider(d.setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
        }
      } else g.world.createCollider(RAPIER.ColliderDesc.cuboid(fus ? 2.1 : 7.5, fus ? 2.1 : 0.5, fus ? 6.5 : 2.6).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q), side = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      pieces.push({ mesh: b.mesh, body, x: p.x, y: p.y + (fus ? 1.8 : 0.6), z: p.z, yaw: Math.atan2(fwd.x, fwd.z), name: b.name,
        along: b.support ? this._burnSpots(b)
          : fus ? [-5, 0, 5].map((d) => ({ x: p.x + fwd.x * d, z: p.z + fwd.z * d })) : [3, 9].map((d) => ({ x: p.x + side.x * d * (b.name === 'left' ? -1 : 1), z: p.z + side.z * d * (b.name === 'left' ? -1 : 1) })) });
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
    this.smoke = { pts, puffs: Array.from({ length: SMOKE_PUFFS }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vy: 0, vx: 0.8, vz: 0, slow: false })), owed: 0 };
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
      o.vx = 0.8; o.vz = 0; o.slow = false;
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
      // The cloud's (_smokeBurst) slow as they spread and rise.
      if (o.slow) { const k = Math.exp(-0.35 * dt); o.vy *= k; o.vx = 0.8 + (o.vx - 0.8) * k; o.vz *= k; }
      o.y += o.vy * dt;
      o.x += (o.vx ?? 0.8) * dt;
      o.z += (o.vz || 0) * dt;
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

/** The scorch's shape: dark in the middle, ragged and soft to nothing at the edge. */
function scorchTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const blot = (cx, cy, r, a) => {
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, 128, 128);
  };
  blot(64, 64, 62, 0.95);
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2, d = 18 + Math.random() * 26;
    blot(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 10 + Math.random() * 16, 0.35 + Math.random() * 0.3);
  }
  return new THREE.CanvasTexture(c);
}

/**
 * A piece's solid parts in its own frame: the points of a hull round each (Rapier's convexHull), and all of them thinned to one a
 * SUPPORT_CELL m cube, for what it rests on. Not the flame, the cabin's lining, nor the paper-thin trim (the stripe, a door, an intake).
 */
function solidParts(grp) {
  const hulls = [], seen = new Map(), v = new THREE.Vector3(), size = new THREE.Vector3();
  for (const o of grp.children) {
    if (!o.isMesh || o.isInstancedMesh || o.userData.noSolid) continue;
    const geo = o.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    geo.boundingBox.getSize(size);
    if (Math.min(size.x, size.y, size.z) < 0.1) continue;
    o.updateMatrix();
    const a = geo.attributes.position, pts = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(o.matrix);
      pts[i * 3] = v.x; pts[i * 3 + 1] = v.y; pts[i * 3 + 2] = v.z;
      const key = `${Math.round(v.x / SUPPORT_CELL)},${Math.round(v.y / SUPPORT_CELL)},${Math.round(v.z / SUPPORT_CELL)}`;
      if (!seen.has(key)) seen.set(key, v.clone());
    }
    hulls.push(pts);
  }
  return { hulls, support: [...seen.values()] };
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
  const cyl = (len, r = R) => { const g = new THREE.CylinderGeometry(r, r, len, 24, 1, true); g.rotateX(Math.PI / 2); return g; };
  // The cabin's inside, drawn only from within: the fuselage is a tube open at the break, and a tube is drawn from outside only, so
  // looking in at the broken end you saw through the far side of it to the field behind. "You can like see through. It's all a bit
  // messed up." (Not with `window.__oldWreck`.)
  const inside = new THREE.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.9, side: THREE.BackSide });
  const lining = (grp, geo, z, turn = false, y = 0) => {
    if (window.__oldWreck) return;
    const m = add(grp, geo, inside, 0, y, z);
    m.castShadow = false;
    m.userData.noSolid = true;
    if (turn) m.rotation.y = Math.PI;
  };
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
  lining(front, cyl(12, R - 0.06), 6);
  lining(front, lathe(5.1, R - 0.06, 0, true), 12);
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
  lining(rear, cyl(12, R - 0.06), -6);
  lining(rear, lathe(8, R - 0.06, 0.4, false), -12, true, 0.25);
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
  flame.userData.noSolid = true;
  left.add(flame);
  root.scale.setScalar(1);
  return { root, pieces: { front, rear, left, right }, flame };
}
