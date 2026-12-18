// Boats, on a map with a sea (Saltmouth): "let's chuck in the boats ... fire boats, police boats".
//
// Two harbour launches and the fire boat lie off the Esplanade and the lifeboat station. Stopped on the front beside one, F takes it,
// as any car you have left (game/steal.js, BOARD_REACH: a boat lies further out than a car parks); your car stays on the quay, and F
// by it gets you back. Afloat with the police after you, the police boat puts out from the harbour mouth and comes for you
// (POLICE_*): eyes on you while it is near, and alongside you with you stopped for BUST_FOR s, you are caught. Police cars that drive
// into the sea after you flood (Game._checkWater), as yours would. Not in the daily, a multiplayer game or as the police.

import * as THREE from 'three';
import { MeshBuilder, shinyVertexMaterial } from '../util/meshbuild.js';
import { boatSpec } from './vehicles.js';
import { Vehicle } from '../physics/vehicle.js';
import { session } from '../net/session.js';
import { clamp, dist2 } from '../util/math.js';
import { addCannon } from './emergency.js';
import { rockDetail } from '../world/buildtex.js';

/** The police boat: comes out when you have been afloat this long with stars, s; from this far off at least, m; its top pace, m/s. */
const POLICE_AFTER = 4;
const POLICE_FROM = 160;
const POLICE_PACE = 25;
/** It has eyes on you within this, m. Alongside (this near, m) with you under BUST_SLOW m/s for BUST_FOR s: caught. */
const POLICE_SEES = 260;
const BUST_NEAR = 12;
/** Nearer than this, m, it coasts: alongside, not pushing you on. */
const COAST_IN = 9;
const BUST_SLOW = 2;
const BUST_FOR = 3;
/** How far ahead it looks for land, m, and how much it swings off for it. */
const LOOK = 26;
/**
 * The fire boat's monitor: "make the fireboats put out the fire". Space (or the mouse held, or the pad's X) and it plays on the nearest
 * thing burning within FIREBOAT_REACH m -- further than the engine's hose (game/servicemode.js HOSE_MAX 46), it is a boat's monitor and
 * the fire is ashore. Puts each square out as the hose does (HOSE_DOUSE 0.8 a second, a building's 0.2) over FIREBOAT_SPLASH m.
 */
const FIREBOAT_REACH = 80;
const FIREBOAT_SPLASH = 5;
const FIREBOAT_DOUSE = 0.8;
const FIREBOAT_DOUSE_BUILDING = 0.14;
/** Stuck against something: astern this long, s. */
const BACK_FOR = 2.5;

export class Boats {
  constructor(game) {
    this.game = game;
    this.boats = [];
    this.police = null;
    this._afloat = 0;
    this._bust = 0;
    const map = game.world && game.world.__map;
    const spots = map && map.boatSpots;
    if (!spots || !map.waterAt || game.daily || game.runner || (session && session.active) || window.__noBoats) return;
    Vehicle.waterAt = map.waterAt;
    this.map = map;
    for (const s of spots) {
      const v = this._make(s.kind, s.x, s.z, s.heading);
      if (!v) continue;
      this.boats.push(v);
      if (game.steal) game.steal.left.push(v);
    }
    this.mouth = map.harbourMouth || null;
    this.spots = spots;
  }

  /** A new game: every boat back where it was moored, the police boat gone. */
  reset() {
    if (!this.map) return;
    const g = this.game;
    for (const v of [...this.boats, this.police]) if (v && !v.removed && !v.destroyed && v !== g.player) { v.removed = true; g.removeVehicle(v); }
    this.boats = [];
    this.police = null;
    this._afloat = 0;
    this._bust = 0;
    for (const s of this.spots) {
      const v = this._make(s.kind, s.x, s.z, s.heading);
      if (!v) continue;
      this.boats.push(v);
      if (g.steal && !g.steal.left.includes(v)) g.steal.left.push(v);
    }
  }

  _make(kind, x, z, heading) {
    const g = this.game, level = this.map.waterAt(x, z);
    if (level === null) return null;
    const v = g.createVehicle('offroad', 'offroad', { x, y: level + 0.4, z }, heading, { spec: boatSpec(kind), police: kind === 'police', mesh: boatMesh(kind) });
    if (!v) return null;
    v.specKey = kind === 'police' ? 'policeboat' : kind === 'fire' ? 'fireboat' : 'launch';
    v.isBoat = kind;
    if (kind === 'fire') v.cannon = addCannon(v);
    v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    return v;
  }

  update(dt) {
    if (!this.map) return;
    const g = this.game, p = g.player;
    // Boats nobody is in lie still.
    for (const v of this.boats) if (v !== p && !v.removed) v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    this._monitor(dt);
    const afloat = !!(p && p.spec && p.spec.boat && !g.outcome);
    this._afloat = afloat && g.heat && g.heat.value > 0 ? this._afloat + dt : 0;
    if (this._afloat > POLICE_AFTER && !this.police) this._launch();
    if (this.police && !this.police.removed) this._chase(dt, afloat);
    // Gone back ashore and the chase over: the police boat goes, once out of sight.
    if (this.police && !afloat && g.heat.value <= 0 && !(g.seenByAnyone && g.seenByAnyone(this.police.position))) {
      this.police.removed = true;
      g.removeVehicle(this.police);
      this.police = null;
    }
  }

  /** You in the fire boat: its monitor on the nearest fire within reach while Space (or the mouse) is held. */
  _monitor(dt) {
    const g = this.game, p = g.player, em = g.emergency;
    const mine = !!(p && p.isBoat === 'fire' && em && !window.__noFireBoat);
    if (!this._mouseWired && mine) this._wireMouse();
    if (!mine) {
      if (this.jet && em && em.playerJet === this.jet) { this.jet.spraying = false; em.playerJet = null; }
      return;
    }
    // The fire crew's own jet stays theirs (game/servicemode.js); otherwise this one is drawn as theirs is (Emergency._drawFx).
    if (!this.jet || this.jet.v !== p) this.jet = { v: p, cannon: p.cannon, spraying: false, target: { x: 0, y: 0, z: 0 } };
    if (!em.playerJet || (em.playerJet.v && em.playerJet.v.removed) || em.playerJet.v === p) em.playerJet = this.jet;
    const f = em.fire, c = f && em.nearestBurning(p.position.x, p.position.z, FIREBOAT_REACH);
    const held = !!((p.controls && p.controls.handbrake > 0.5) || this._mouseDown);
    const j = this.jet;
    j.spraying = !!(c && held && !p.disabled && !g.outcome);
    if (c && !this._hinted && g.hud) { this._hinted = true; g.hud.toast('Fire in reach · hold Space for the monitor'); }
    if (!j.spraying) return;
    j.target.x = c.x; j.target.y = c.y || (g.groundAt ? g.groundAt(c.x, c.z) : 0); j.target.z = c.z;
    const douse = f.kind === 'building' ? FIREBOAT_DOUSE_BUILDING : FIREBOAT_DOUSE;
    for (const q of f.cells.values()) {
      if (!q.burning) continue;
      const d = dist2(q.x, q.z, c.x, c.z);
      if (d > FIREBOAT_SPLASH || ((q.wall || q.roof) && Math.abs((q.y || 0) - (c.y || 0)) > 3.3)) continue;
      q.heat -= douse * (1 - 0.4 * d / FIREBOAT_SPLASH) * dt;
      q.doused = true;
    }
  }

  _wireMouse() {
    this._mouseWired = true;
    const el = this.game.renderer && this.game.renderer.domElement;
    if (el) el.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.button === 0) this._mouseDown = true; });
    window.addEventListener('pointerup', (e) => { if (e.button === 0) this._mouseDown = false; });
    window.addEventListener('blur', () => { this._mouseDown = false; });
  }

  /** The police boat, out of sight, between you and the harbour mouth where it can be, POLICE_FROM m off or more. */
  _launch() {
    const g = this.game, p = g.player, at = this.map.waterAt;
    let best = null, bs = -Infinity;
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2, r = POLICE_FROM + (k % 4) * 40;
      const x = p.position.x + Math.cos(a) * r, z = p.position.z + Math.sin(a) * r;
      if (at(x, z) === null || !this._open(x, z, 6)) continue;
      const seen = g.seenByAnyone && g.seenByAnyone({ x, y: at(x, z), z });
      const m = this.mouth ? -Math.hypot(x - this.mouth.x, z - this.mouth.z) : 0;
      const s = m - (seen ? 1000 : 0);
      if (s > bs) { bs = s; best = { x, z }; }
    }
    if (!best) return;
    const v = this._make('police', best.x, best.z, Math.atan2(p.position.x - best.x, p.position.z - best.z));
    if (!v) return;
    this.police = v;
    v.isPolice = true;
    v.lightsOn = true;
    g.say('policeBoat', [
      'Control, marine unit launching. Suspect is on the water.',
      'Control, police boat is out. Suspect has taken to the water.',
    ], {}, true, { every: 20 });
  }

  /** Deep enough water all round (x, z) within r. */
  _open(x, z, r) {
    const at = this.map.waterAt, ground = this.game.sim.heightAt;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, lv = at(px, pz);
      if (lv === null || ground(px, pz) > lv - 1.2) return false;
    }
    return true;
  }

  _chase(dt, afloat) {
    const g = this.game, v = this.police, p = g.player;
    const dx = p.position.x - v.position.x, dz = p.position.z - v.position.z, d = Math.hypot(dx, dz);
    // Steer at you, and off the land: of three lines ahead, the one with water furthest along it nearest your way.
    const want = Math.atan2(dx, dz), now = Math.atan2(v.forward.x, v.forward.z);
    let aim = want, bestClear = -1;
    for (const off of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
      const a = want + off;
      let clear = 0;
      for (let s = 6; s <= LOOK; s += 5) {
        const x = v.position.x + Math.sin(a) * s, z = v.position.z + Math.cos(a) * s, lv = this.map.waterAt(x, z);
        if (lv === null || g.sim.heightAt(x, z) > lv - 0.9) break;
        clear = s;
      }
      if (clear > bestClear + 4) { bestClear = clear; aim = a; }
    }
    let err = aim - now;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    // Close, no faster than you: alongside, not shoving you on across the bay (which kept you too quick to be caught).
    const close = d < 16, pace = close ? (d < COAST_IN ? 0 : (p.speed || 0) + 0.6 + (d - COAST_IN) * 0.5) : POLICE_PACE;
    const along = v.linvel.x * v.forward.x + v.linvel.z * v.forward.z;
    // Up against something it cannot see from the water's depth alone (the pier's legs, a moored hull): astern, the wheel the other
    // way, for BACK_FOR s.
    this._held = afloat && !close && v.speed < 1 ? (this._held || 0) + dt : 0;
    if (this._held > 2) { this._held = 0; this._back = BACK_FOR; this._backSteer = -Math.sign(err || 1); }
    if (this._back > 0) {
      this._back -= dt;
      v.setControls({ steer: this._backSteer, throttle: 0, brake: 1, handbrake: 0 });
      return;
    }
    v.setControls({
      steer: clamp(err * 1.8, -1, 1),
      throttle: !afloat ? 0 : along < pace ? clamp((pace - along) / 4, close ? 0.05 : 0.25, 1) * (Math.abs(err) > 1.4 ? 0.4 : 1) : 0,
      brake: afloat && along > pace + (close ? 0.5 : 3) ? 0.6 : 0,
      handbrake: 0,
    });
    if (!afloat) { this._bust = 0; return; }
    // Eyes on you, as air support's are (Dispatcher.markedAt).
    if (d < POLICE_SEES && g.dispatcher) g.dispatcher.markedAt = g.clock;
    this._bust = d < BUST_NEAR && (p.speed || 0) < BUST_SLOW ? this._bust + dt : 0;
    if (this._bust > BUST_FOR && !g.outcome) {
      this._bust = 0;
      g.onBusted();
    }
  }
}

/** A boat's body, drawn round its middle: hull, deck, cabin; the police boat's battenburg band and blue lamps, the fire boat's monitor. */
function boatMesh(kind) {
  const b = new MeshBuilder();
  const hull = kind === 'police' ? 0x1d2f5c : kind === 'fire' ? 0xb3221b : 0xf1efe8;
  const cabin = kind === 'launch' ? 0x2a6f9e : 0xf4f2ec;
  const L = 7.2, W = 2.5;
  // Hull: tapered to the bow (+z), below and above the line.
  b.addBox(W, 1.1, L, 0, -0.2, 0, hull, 0);
  b.addTaperedBox(W * 0.6, 0.9, 1.6, 0, -0.1, L * 0.5 + 0.4, hull, 0.15, 0.6, 0);
  b.addBox(W * 0.98, 0.12, L * 0.95, 0, 0.4, 0, 0xd8d1bf, 0);
  b.addBox(W * 0.72, 1.3, L * 0.32, 0, 1.1, -0.4, cabin, 0);
  b.addBox(W * 0.74, 0.12, L * 0.34, 0, 1.8, -0.4, 0x2b2f33, 0);
  b.addBox(W * 0.7, 0.5, 0.05, 0, 1.25, L * 0.16 - 0.4 + 0.02, 0x1b2733, 0);       // the windscreen
  b.addBox(W * 0.9, 0.14, 0.14, 0, 0.55, -L * 0.5 + 0.1, 0x3a3a3a, 0);           // the transom rail
  if (kind === 'police') {
    // Blue and yellow blocks along the sides, and the lamps.
    for (let i = 0; i < 8; i++) {
      const z = -L * 0.42 + i * (L * 0.84 / 8) + 0.4, col = i % 2 ? 0xf2d21b : 0x1f5bd6;
      for (const s of [-1, 1]) b.addBox(0.04, 0.32, L * 0.84 / 8, s * W * 0.47, 0.05, z, col, 0);
    }
    b.addBox(0.9, 0.22, 0.3, -0.35, 1.97, -0.4, 0x1f5bff, 0);
    b.addBox(0.9, 0.22, 0.3, 0.35, 1.97, -0.4, 0x1f5bff, 0);
  } else if (kind === 'fire') {
    b.addBox(0.8, 0.22, 0.3, 0, 1.97, -0.4, 0x1f5bff, 0);
  }
  // Boards on the hull, deck and cabin, under the paint: "make the boats textured too" (buildtex.js woodTexture).
  const mesh = rockDetail(new THREE.Mesh(b.build(), shinyVertexMaterial()), 'wood', 1.4);
  mesh.castShadow = true;
  // In a group, as a car's model is: the fire boat's monitor (emergency.js addCannon) is sized from the view's children.
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}
