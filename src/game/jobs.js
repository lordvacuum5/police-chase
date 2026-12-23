// Getaway jobs.
//
// "They should spawn occasionally, not in multiplayer ... It should be like on the map, so flashing thing ... You go there and
// you have to press like ... a button ... you pick up someone and you instantly get like a pretty high wanted level ... sometimes
// level 6, occasionally ... any wanted level apart from 1 and 2. And ... you drive across the other end of the map. And not get
// captured."
//
// Now and then, with nobody after you, somebody wants collecting: a gold marker flashes on the map and a gold beam stands over the
// kerb. Stop by it with no stars and press F (PICK UP on a phone); BOARD_FOR s later they are in and the police know: three, four,
// five stars, now and then the lockdown (STARS). The drop-off is the far side of the map, green. Stop in it for DROP_FOR s and you
// are paid (PAY, in coins: game/coins.js) -- and the police are still after you. Arrested on the way, nothing.
// Not in multiplayer, the daily, chasing the computer, the open world, or as the police.

import * as THREE from 'three';
import { session } from '../net/session.js';
import { addCoins, inApp } from './coins.js';

/** When the first offer comes, s into a run; and the next, after one is over. */
const FIRST_MIN = 75, FIRST_MAX = 150;
const NEXT_MIN = 180, NEXT_MAX = 360;
/** An offer stands this long, s. */
const OFFER_FOR = 150;
/** Picking up: this near the marker, m, no faster than this, m/s, for this long, s. */
const PICK_NEAR = 9, PICK_SLOW = 1.5, BOARD_FOR = 2;
/** Dropping off: the same. */
const DROP_NEAR = 11, DROP_SLOW = 2, DROP_FOR = 2;
/** The pickup this far from you, m; the drop-off at least DROP_MIN from the pickup, as far as can be found. */
const PICK_MIN = 250, PICK_MAX = 650, DROP_MIN = 700;
/** The stars you get, and how often: never one or two; the lockdown now and then. */
const STARS = [[3, 0.4], [4, 0.33], [5, 0.2], [6, 0.07]];
/** What it pays, coins, by the stars it started at. */
const PAY = { 3: 150, 4: 250, 5: 400, 6: 700 };
const GOLD = 0xffc531, GREEN = 0x35d0a5;
/** Roads a pickup or drop-off may be on: none raised, on a bridge, a motorway or its ramps, an alley or a cut-through. */
const NOT_ON = new Set(['alley', 'cut', 'motorway', 'dual', 'ramp']);

export class Jobs {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.state = 'idle';
    this.wait = FIRST_MIN + Math.random() * (FIRST_MAX - FIRST_MIN);
    this.pick = null;
    this.drop = null;
    this.t = 0;
    this.stars = 0;
    this._hinted = false;
    this._place();
    this._line(null);
  }

  /** May there be a job here and now at all? */
  allowed() {
    const g = this.game, p = g.player;
    return !!(p && !p.isPolice && !p.isAircraft && !g.daily && !g.runner && !g.openWorld && !g.soloPolice
      && !(session && session.active) && g.graph && g.traffic);
  }

  /** Where the map shows it: { x, z, kind: 'pickup' | 'drop' }, or null. */
  get marker() {
    if (this.state === 'offer' || this.state === 'boarding') return this.pick && { x: this.pick.x, z: this.pick.z, kind: 'pickup' };
    if (this.state === 'carry' || this.state === 'dropping') return this.drop && { x: this.drop.x, z: this.drop.z, kind: 'drop' };
    return null;
  }

  get busy() { return this.state === 'boarding'; }

  /** Stopped by the pickup: what the phone's button is for (core/touch.js). */
  get can() { return this.state === 'offer' && this._at(this.pick, PICK_NEAR, PICK_SLOW); }

  _at(s, near, slow) {
    const p = this.game.player;
    return !!(s && p && Math.hypot(p.position.x - s.x, p.position.z - s.z) < near && p.speed < slow);
  }

  /** F: pick them up. True if it was for this (and not for taking a car: game/steal.js). */
  press() {
    const g = this.game;
    if (this.state === 'boarding') { this.state = 'offer'; g.hud.toast('Not picked up · you stopped'); return true; }
    if (!this.allowed() || g.outcome || !this.can) return false;
    if (g.heat.value > 0) { g.hud.toast('They will not get in with the police after you', 'warn'); return true; }
    this.state = 'boarding';
    this.t = 0;
    return true;
  }

  /** Arrested, or the run over: the job with it. */
  fail() {
    if (this.state === 'carry' || this.state === 'dropping') this.game.hud.toast('Getaway job failed', 'warn');
    this.state = 'idle';
    this.wait = NEXT_MIN + Math.random() * (NEXT_MAX - NEXT_MIN);
    this._place();
    this._line(null);
  }

  update(dt) {
    const g = this.game, p = g.player;
    if (!this.allowed()) {
      if (this.state !== 'idle') this.fail();
      this._line(null);
      return;
    }
    if (g.outcome) { this._line(null); return; }
    this._pulse();
    switch (this.state) {
      case 'idle': {
        this.wait -= dt;
        // Offered only with nobody after you.
        if (this.wait <= 0 && g.heat.value <= 0) this._offer();
        else if (g.heat.value > 0) this.wait = Math.max(this.wait, 15);
        this._line(null);
        return;
      }
      case 'offer': {
        this.t -= dt;
        if (this.t <= 0) {
          // Not said: the line at the side goes, and once is enough ("it doesn't need to happen twice").
          this.fail();
          return;
        }
        if (this.can && !this._hinted) {
          this._hinted = true;
          g.hud.toast(g.heat.value > 0 ? 'They will not get in with the police after you'
            : g.touch && g.touch.enabled ? 'Tap PICK UP to pick them up' : 'F · pick them up', g.heat.value > 0 ? 'warn' : 'info');
        }
        if (!this._at(this.pick, PICK_NEAR * 2, 99)) this._hinted = false;
        const left = Math.ceil(this.t);
        this._line(`Getaway job · pick up on ${this.pick.road} · ${dist(p, this.pick)} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, false);
        return;
      }
      case 'boarding': {
        if (!this._at(this.pick, PICK_NEAR, PICK_SLOW * 2) || g.heat.value > 0) {
          this.state = 'offer';
          g.hud.toast('Not picked up · you moved off');
          return;
        }
        this.t += dt;
        if (g.crashes) g.crashes._bar(this.t / BOARD_FOR, Math.max(0, BOARD_FOR - this.t), 'PICKING UP');
        if (this.t >= BOARD_FOR) this._go();
        this._line(`Getaway job · picking up on ${this.pick.road}`, false);
        return;
      }
      case 'carry':
      case 'dropping': {
        const there = this._at(this.drop, DROP_NEAR, DROP_SLOW);
        if (this.state === 'carry' && there) { this.state = 'dropping'; this.t = 0; }
        if (this.state === 'dropping') {
          if (!this._at(this.drop, DROP_NEAR, DROP_SLOW * 2)) { this.state = 'carry'; return; }
          this.t += dt;
          if (g.crashes) g.crashes._bar(this.t / DROP_FOR, Math.max(0, DROP_FOR - this.t), 'DROPPING OFF');
          if (this.t >= DROP_FOR) { this._pay(); return; }
        }
        this._line(`Get them to ${this.drop.road} · ${dist(p, this.drop)}`, true);
        return;
      }
    }
  }

  // ---------------------------------------------------------------- the job

  _offer() {
    const g = this.game, p = g.player;
    const pick = this._spot(p.position, PICK_MIN, PICK_MAX, false);
    if (!pick) { this.wait = 20; return; }
    this.pick = pick;
    this.state = 'offer';
    this.t = OFFER_FOR;
    this._hinted = false;
    this._place();
    // Said by the line at the side (_line), not at the bottom of the screen as well.
  }

  _go() {
    const g = this.game, h = g.heat;
    let r = Math.random(), want = 3;
    for (const [s, w] of STARS) { if (r < w) { want = s; break; } r -= w; }
    const drop = this._spot(this.pick, DROP_MIN, Infinity, true);
    if (!drop) { this.state = 'offer'; g.hud.toast('Not picked up · nowhere to take them'); return; }
    this.drop = drop;
    this.stars = want;
    this.state = 'carry';
    this.t = 0;
    this._place();
    // Earned stars, not typed ones: the score keeps counting, and the helicopter may come as it would.
    g.heliGrounded = false;
    h.bump(1, 'a getaway');
    h.value = Math.min(5, want);
    h.peak = Math.max(h.peak, h.value);
    if (want >= 6 && g.lockdown && g.lockdown._allowed()) g.lockdown.start();
    // They know the car the wanted person got into.
    if (g.known && g.known.seenAs) g.known.seenAs();
    g.hud.toast(`Picked up · ${want >= 6 ? 'lockdown' : '★'.repeat(want)} · get them to ${drop.road}`, 'warn');
  }

  _pay() {
    const g = this.game, n = PAY[this.stars] || PAY[3];
    if (inApp()) {
      const total = addCoins(n);
      if (g.hud.flash) g.hud.flash('DELIVERED', `+<b>${n}</b> coins &nbsp;·&nbsp; ${total.toLocaleString()} in all &nbsp;·&nbsp; now lose them`, 4);
      g.hud.toast(`+${n} coins · delivered`, 'good');
    } else {
      if (g.hud.flash) g.hud.flash('DELIVERED', `${n} coins in the app &nbsp;·&nbsp; now lose them`, 4);
      g.hud.toast('Delivered · coins are earned in the app', 'good');
    }
    this.state = 'idle';
    this.wait = NEXT_MIN + Math.random() * (NEXT_MAX - NEXT_MIN);
    this.pick = this.drop = null;
    this._place();
    this._line(null);
  }

  /**
   * A place at the kerb of an ordinary road: between `min` and `max` m from `from`; `far`, the furthest of those found.
   */
  _spot(from, min, max, far) {
    const g = this.game, G = g.graph, map = g.world.__map || {};
    // Roads of some length, and a piece from the middle of one: not at a junction. (A road's pieces are a few metres each.)
    const edges = G.edges.filter((e) => !e.dead && !NOT_ON.has(e.kind) && !e.elevated && !e.bridge && e.segs && e.segs.length > 6);
    if (!edges.length) return null;
    let best = null, bestD = -1;
    for (let k = 0; k < 700; k++) {
      const e = edges[Math.floor(Math.random() * edges.length)];
      const sg = e.segs[Math.floor(e.segs.length * (0.25 + Math.random() * 0.5))];
      if (!sg || !(sg.len > 0.5)) continue;
      const fx = (sg.b.x - sg.a.x) / sg.len, fz = (sg.b.z - sg.a.z) / sg.len;
      const off = Math.max(0, (e.width || 10) * 0.5 - 2.2);
      const x = (sg.a.x + sg.b.x) / 2 - fz * off, z = (sg.a.z + sg.b.z) / 2 + fx * off;
      const d = Math.hypot(x - from.x, z - from.z);
      if (d < min || d > max) continue;
      if (g.sim.surfaceAt && g.sim.surfaceAt(x, z) !== 1) continue;
      if (map.clearAt && map.clearAt(x, z)) continue;
      if (map.inWater && map.inWater(x, z, (g.sim.heightAt(x, z) || 0) + 0.2)) continue;
      if (!far) { best = { x, z }; break; }
      if (d > bestD) { bestD = d; best = { x, z }; }
    }
    if (!best) return null;
    best.y = g.sim.heightAt(best.x, best.z) || 0;
    const snap = G.nearestEdgeTo ? G.nearestEdgeTo(best) : null;
    best.road = snap && snap.edge.name ? snap.edge.name : 'the marker';
    return best;
  }

  // ---------------------------------------------------------------- what you see

  _line(text, drop) {
    if (!this.el) this.el = document.getElementById('jobline');
    if (!this.el) return;
    if (!this.span) this.span = this.el.querySelector('span');
    const on = !!text;
    if (on !== this._on) { this._on = on; this.el.classList.toggle('on', on); }
    if (!on) return;
    if (drop !== this._drop) { this._drop = drop; this.el.classList.toggle('drop', !!drop); }
    if (this.span.textContent !== text) this.span.textContent = text;
  }

  _build() {
    if (this.group) return;
    const g = this.group = new THREE.Group();
    g.name = 'getaway-job';
    const mat = (opacity) => new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mats = [mat(0.55), mat(0.22)];
    const ring = new THREE.Mesh(new THREE.RingGeometry(PICK_NEAR - 1.2, PICK_NEAR, 40), this.mats[0]);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.3;
    // Seen over the roofs from across the town.
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 160, 14, 1, true), this.mats[1]);
    beam.position.y = 80;
    for (const m of [ring, beam]) { m.frustumCulled = false; m.renderOrder = 6; g.add(m); }
    this.game.scene.add(g);
  }

  _place() {
    const m = this.marker;
    if (!m) { if (this.group) this.group.visible = false; return; }
    this._build();
    const s = m.kind === 'drop' ? this.drop : this.pick;
    this.group.visible = true;
    this.group.position.set(s.x, s.y, s.z);
    const c = m.kind === 'drop' ? GREEN : GOLD;
    const r = m.kind === 'drop' ? DROP_NEAR : PICK_NEAR;
    this.group.children[0].scale.setScalar(r / PICK_NEAR);
    for (const mt of this.mats) mt.color.setHex(c);
  }

  _pulse() {
    if (!this.group || !this.group.visible) return;
    const f = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
    this.mats[0].opacity = 0.35 + 0.4 * f;
    this.mats[1].opacity = 0.12 + 0.18 * f;
  }

  dispose() {
    if (!this.group) return;
    this.game.scene.remove(this.group);
    for (const o of this.group.children) { o.geometry.dispose(); o.material.dispose(); }
    this.group = null;
  }
}

function dist(p, s) {
  const d = Math.hypot(p.position.x - s.x, p.position.z - s.z);
  return d > 950 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`;
}
