// Level six: the lockdown.
//
// "I'm thinking about adding wanted level 6 ... We've locked down the entire city ... no more traffic spawns ... you just have police
// cars, and you just have as many police cars as ... a game can run ... basically make it impossible for them to lose you." And then,
// what to put in it: "1, yep [the lockdown on the radio, a banner, the screen's edge red]. 2, yep [the traffic drains away]. 3, yep
// [every way out sealed]. 4, yep [rolling roadblocks]. 5, yep [armoured trucks]. 6, yep [stingers everywhere] ... 8, yes [no losing
// them] ... make it so the helicopter still has to refuel, and we only have one helicopter ... literally no police cars despawn, and
// they just like at full speed just zoom around the map, just searching for you ... make the area that they can actually see you
// around like quite a lot bigger ... being at level 5 for 3 minutes ... there should be no way to escape." And: "Don't make wanted
// level 5 any easier": nothing here, or anything it switches, does anything before the lockdown starts.
//
// Five stars for LOCK_AFTER s in one go, in a chase of your own: the lockdown, for the rest of the run (Heat.lockdown; the HUD shows
// six stars). What it changes elsewhere, each behind `heat.lockdown`:
//   Heat         no going down, ever
//   Dispatcher   as many units as Game.lockUnits, never retired unless wrecked; seeing you LOCK_SIGHT as far; searching for good;
//                the head-on van oftener (an armoured truck of its own was tried, and taken out: "not as good as ... the
//                original police van")
//   Officer      searching at full speed
//   Traffic      none comes, and what there is goes once it is out of everyone's sight
// And here: the radio and the banner; every bridge over water closed with a block that stays (RoadblockManager.seal); a rolling
// roadblock now and then (three cars across the road ahead, driven at you); a stinger laid on the road ahead every so often.

import { ROLE } from '../ai/officer.js';
import { dist2 } from '../util/math.js';

/** Seconds at five stars in one go before the lockdown. */
export const LOCK_AFTER = 180;
/** Bridges closed at most; none nearer you than this, m. */
const SEAL_MAX = 6;
const SEAL_NEAR = 140;
/** A rolling roadblock every so often, s; its cars driven at you at this pace, m/s; and let go after this long, s. */
const ROLL_EVERY = 30;
const ROLL_PACE = 24;
const ROLL_FOR = 20;
/** A stinger laid ahead of you every so often, s; at most this many down at once. */
const STINGER_EVERY = 11;
const STINGERS_MAX = 4;
/** Out of sight this long, s, and a camera sees you: the search starts again where you are. Not sooner again than REPORT_EVERY. */
const REPORT_AFTER = 12;
const REPORT_EVERY = 15;

export class Lockdown {
  constructor(game) {
    this.game = game;
    this.rolling = [];
    this.reset();
  }

  reset() {
    for (const r of this.rolling) this._release(r);
    this.rolling = [];
    this.on = false;
    this.rollIn = ROLL_EVERY * 0.5;
    this.stingIn = 4;
    this.reportIn = 0;
    document.body.classList.remove('lockdown');
  }

  /** Off the force's board (rolling roadblocks): on the map and heard (Game.sideUnits). */
  units() {
    return this.rolling.map((r) => r.u).filter((u) => u && u.vehicle && !u.vehicle.removed);
  }

  /**
   * Whether it may start. Not on its own with other people in the game, but typed (`six`, Game._wantedShortcut) it may: "when you
   * type in 6 on the keyboard to get to [wanted] level 6, it should work in multiplayer."
   */
  _allowed(typed = false) {
    const g = this.game, p = g.player;
    const others = !typed && g.humanPositions && g.humanPositions().length > 0;
    return p && !g.outcome && !g.daily && !g.runner && !g.openWorld && !p.isPolice && !p.isAircraft && !others && g.dispatcher;
  }

  update(dt) {
    const g = this.game, h = g.heat;
    if (!h) return;
    if (!h.lockdown) {
      if (this.on) this.reset();
      if (!this._allowed() || h.value < 5) { h.fiveFor = 0; return; }
      h.fiveFor = (h.fiveFor || 0) + dt;
      if (h.fiveFor >= LOCK_AFTER) this.start();
      return;
    }
    if (g.outcome) return;
    this._roll(dt);
    this._sting(dt);
    this._report(dt);
  }

  start() {
    const g = this.game, h = g.heat;
    h.lockdown = true;
    this.on = true;
    document.body.classList.add('lockdown');
    // Room for them: as many as this machine was given (Game.lockLimit), even where five stars' traffic had made it shed cars
    // (the traffic goes now): a laptop kept its five-star cut, and "there were only like 15 police on me". If the lockdown itself
    // is too much, the frame-rate ladder takes a few off at a time (Game._trackPerformance), and gets a fresh look first.
    g.vehicleLimit = g.lockLimit;
    g.fpsTimer = 0;
    const id = g.mapDef && g.mapDef.id;
    const lines = id === 'wexbury' ? [
      () => 'Control, all units. Wexbury is in lockdown. Every road out is closed.',
      () => 'Control, all units. Lockdown across Wexbury. Nobody leaves town.',
    ] : id === 'seaside' ? [
      () => 'Control, all units. Saltmouth is in lockdown. The tunnel and every road out are closed.',
      () => 'Control, all units. Lockdown across Saltmouth. Nobody leaves town.',
    ] : id === 'haldon' ? [
      () => 'Control, all units. The whole valley is in lockdown. Every road is closed.',
      () => 'Control, all units. Lockdown across the valley. Nobody gets out.',
    ] : [
      () => 'Control, all units. The city is in lockdown. Every bridge is closed.',
      () => 'Control, all units. Lockdown across Ashfield. Nobody leaves the city.',
    ];
    g.say('lockdown', lines, {}, true, { final: true });
    if (g.hud && g.hud.flash) g.hud.flash('LOCKDOWN', 'There is no way out', 4);
    this._seal();
  }

  /** Every bridge over water, a block across it that stays: the furthest from you first, none in sight or close. */
  _seal() {
    const g = this.game, gr = g.graph, map = g.world && g.world.__map, p = g.player;
    if (!gr || !map) return;
    // Over water: the map's water where it says, or inside a river as the minimap draws it (Wexbury's water stops short of the
    // ground under its bridges).
    const rivers = (map.minimapWater && map.minimapWater.rivers) || [];
    const overWater = (x, z) => {
      if (map.waterAt && map.waterAt(x, z) !== null) return true;
      for (const r of rivers) {
        const pts = r.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
          if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < r.width * 0.5) return true;
        }
      }
      return false;
    };
    const sites = [];
    for (const e of gr.edges) {
      if (e.dead || e.cut || e.elevated || !(e.length > 12) || e.width < 6) continue;
      let m = null;
      for (let t = 0.5, k = 0; k < 9 && !m; k++, t = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.1) {
        const q = gr.pointAt(e, e.length * t);
        if (overWater(q.x, q.z)) m = q;
      }
      if (!m) continue;
      if (sites.some((s) => dist2(s.x, s.z, m.x, m.z) < 80)) continue;
      const d = dist2(m.x, m.z, p.position.x, p.position.z);
      if (d < SEAL_NEAR || g.inView({ x: m.x, z: m.z })) continue;
      // Facing you: the way you would come at it from where you are.
      const toward = (p.position.x - m.x) * m.tx + (p.position.z - m.z) * m.tz > 0 ? -1 : 1;
      sites.push({ x: m.x, z: m.z, tx: m.tx * toward, tz: m.tz * toward, width: e.width, name: e.name || 'the bridge', edge: e, d });
    }
    sites.sort((a, b) => a.d - b.d);
    let n = 0;
    for (const s of sites) {
      if (n >= SEAL_MAX) break;
      if (g.roadblocks.seal(s)) n++;
    }
    this.sealed = n;
  }

  /** Three cars across the road ahead, driven at you side by side; let go to the chase once past you or after ROLL_FOR. */
  _roll(dt) {
    const g = this.game, k = g.dispatcher.knowledge, p = g.player;
    this.rollIn -= dt;
    if (this.rollIn <= 0 && k.seen && !this.rolling.length) {
      this.rollIn = ROLL_EVERY;
      const site = g.roadblocks._findSite(p);
      if (site) {
        const heading = Math.atan2(-site.tx, -site.tz), nx = -site.tz, nz = site.tx;
        const step = Math.min(site.width * 0.3, 3.2);
        for (const f of [-1, 0, 1]) {
          const x = site.x + nx * f * step, z = site.z + nz * f * step;
          const u = g.spawnPoliceAt({ x, y: 0.95 + g.roadY(x, z, site.edge), z }, heading, 5);
          if (!u) continue;
          u.vehicle.onCall = true;
          u.vehicle.setVelocity({ x: -site.tx * 12, y: 0, z: -site.tz * 12 });
          this.rolling.push({ u, f, t: 0, step });
        }
        if (this.rolling.length) {
          g.say('lockRoll', [
            (v) => `Control, rolling block coming at them ${v.road}. Three units abreast.`,
            (v) => `Control, three cars across the road ${v.road}. Nowhere to go.`,
          ], { road: g.roadName(site) }, true, { every: 20 });
        }
      }
    }
    if (!this.rolling.length) return;
    // The line: square to the way from its middle to you, each car at its place along it.
    let cx = 0, cz = 0;
    for (const r of this.rolling) { cx += r.u.vehicle.position.x; cz += r.u.vehicle.position.z; }
    cx /= this.rolling.length; cz /= this.rolling.length;
    let dx = p.position.x - cx, dz = p.position.z - cz;
    const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    for (const r of this.rolling.slice()) {
      const u = r.u, v = u.vehicle;
      r.t += dt;
      const past = (p.position.x - v.position.x) * dx + (p.position.z - v.position.z) * dz < -4;
      if (v.removed || v.disabled || past || r.t > ROLL_FOR) {
        this.rolling.splice(this.rolling.indexOf(r), 1);
        this._release(r);
        continue;
      }
      const ax = p.position.x + -dz * r.f * r.step, az = p.position.z + dx * r.f * r.step;
      v.setControls(u.driver.driveTo({ x: ax, z: az }, ROLL_PACE, dt));
    }
  }

  _release(r) {
    const u = r.u;
    if (!u || !u.vehicle || u.vehicle.removed) return;
    u.setRole(ROLE.PURSUE);
    this.game.dispatcher.adopt(u);
  }

  /**
   * Out of sight a while: a camera has you, and they know where you are again. "I just escaped from them just then because
   * the helicopter ran out of fuel ... almost seems easier than wanted level 5." Not eyes on (no arrest, no PIT from it): where
   * you are and which way you are going, as a radio report gives it, so the whole force turns towards you.
   */
  _report(dt) {
    const g = this.game, d = g.dispatcher, k = d.knowledge, p = g.player;
    this.reportIn -= dt;
    if (k.seen || k.timeSinceSeen < REPORT_AFTER || this.reportIn > 0) return;
    this.reportIn = REPORT_EVERY;
    k.position.copy(p.position);
    k.velocity.copy(p.linvel);
    k.timeSinceSeen = 0;
    k.confidence = 1;
    g.say('lockCamera', [
      (v) => `Control, cameras have them ${v.road}. All units.`,
      (v) => `Control, camera has them ${v.road}. Close it down.`,
      (v) => `Control, they're on camera ${v.road}. Move in.`,
    ], { road: g.roadName(p.position) }, true, { every: 10 });
  }

  /** A stinger kerb to kerb on the road ahead, every STINGER_EVERY s while they can see you. */
  _sting(dt) {
    const g = this.game, k = g.dispatcher.knowledge;
    this.stingIn -= dt;
    if (this.stingIn > 0 || !k.seen) return;
    this.stingIn = STINGER_EVERY;
    if (g.roadblocks.blocks.filter((b) => b.thrown).length >= STINGERS_MAX) return;
    const site = g.roadblocks._findSite(g.player);
    if (!site) return;
    g.roadblocks.layStinger(site);
    g.say('lockStinger', [
      (v) => `Control, stinger down ${v.road}.`,
      (v) => `Control, stinger out ${v.road}. Drive them onto it.`,
    ], { road: g.roadName(site) }, false, { every: 25 });
  }
}
