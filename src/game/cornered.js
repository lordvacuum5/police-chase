// Up on the mountain where no police car can follow: "at level ... 3 or whatever, I should just be out the side of this mountain,
// couldn't I? And the police wouldn't be able to get to me unless they jump themselves ... I don't really just want it that a thing
// pops up saying, oh, you can't be on here ... Unless after like 30 seconds a police helicopter comes or something. And they like
// just then start busting you if you're kind of just on that bit."
//
// Or up on one of Haldon Vale's quarry benches (_benched): "put that on the quarry bit as well".
// Wanted at two stars or more, well off the roads (OFF_ROAD m from the nearest, and HIGH m above it or on ground as steep as STEEP),
// with no police car within NEAR m: out of reach. CALL_AT s of that and the radio asks for air support and a foot team; the
// helicopter comes up whatever the stars (Helicopter.wanted reads `wantsAir`), and the foot team starts the climb. FOOT_FOR s more
// out of reach and they have you: busted, the way a stop is ("Officers on foot reached you"). The climb counts on while you are out
// of reach, and goes back down twice as fast while you are not -- back on the roads, or a police car up beside you, it is an
// ordinary chase again. The air support stands down with the stars as it always does. Not in the daily, a multiplayer game, as
// the police, or afloat. `window.__noCornered` turns it off.

import { session } from '../net/session.js';

/** Out of reach: this far from any road, m; and this high above it, m, or on ground this steep (rise over run). */
const OFF_ROAD = 45;
const HIGH = 15;
const STEEP = 0.5;
/** No police car within this, m, and this near your height, m. */
const NEAR = 60;
const LEVEL = 5;
/** On foot they only have you under 20 mph, m/s: "you can only bust if you're going under 20 miles an hour". */
export const FOOT_SPEED = 8.9;
/** On the mountain (the map's mountainAt), a road you are on: this near it, m, and this near its height, m. */
const ON_ROAD = 9;
const ROAD_LEVEL = 5;
/** Over the quarry floor by this, m: up on a bench (Cornered._benched). */
const BENCH_UP = 4;
/** This long out of reach before the call, s; then this long for the foot team to get to you, s. */
const CALL_AT = 20;
const FOOT_FOR = 30;

export class Cornered {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.out = 0;          // out of reach, s (and the foot team's climb, after the call)
    this.called = false;
    this.wantsAir = false;
    this._warned = 0;
  }

  /** Out of reach of every police car where you are now. */
  unreachable() {
    const g = this.game, p = g.player, x = p.position.x, y = p.position.y, z = p.position.z;
    const m = g.world && g.world.__map;
    if (m && m.inMine && m.inMine(x, z, y)) return false;
    if (!this._benched(x, y, z)) {
      // Only on the mountain itself: a wooded hill is not one. "It shouldn't activate through there because it's just some hills ...
      // It's only on the massive mountain bit. At the if you're on a ledge or whatever." (`window.__oldCornered`.)
      const map = g.world && g.world.__map;
      const H = g.sim.heightAt;
      const steep = Math.max(Math.abs(H(x + 4, z) - H(x - 4, z)), Math.abs(H(x, z + 4) - H(x, z - 4))) / 8;
      if (!window.__oldCornered) {
        if (!(map && map.mountainAt && map.mountainAt(x, z))) return false;
        // A ledge between two hairpins is a few metres off a road on the map and well above or below it: the height says which.
        const near = g.graph.nearestEdge(x, z, OFF_ROAD + 5);
        if (near && near.dist < OFF_ROAD) {
          const dy = Math.abs(y - H(near.x, near.z));
          if (dy < ROAD_LEVEL && (near.dist < ON_ROAD || steep < STEEP)) return false;
        }
      } else {
        const near = g.graph.nearestEdge(x, z, OFF_ROAD + 5);
        if (near && near.dist < OFF_ROAD) return false;
        const far = near || g.graph.nearestEdge(x, z, 400);
        const above = far ? y - H(far.x, far.z) : 0;
        if (above < HIGH && steep < STEEP) return false;
      }
    }
    // A police car beside you, at your level: one down at the foot of the face, or on the quarry floor under your bench, is not.
    for (const v of g.vehicles) {
      if (!v.isPolice || v === p || v.removed || v.disabled || v.isAircraft || v.isBoat) continue;
      if (Math.hypot(v.position.x - x, v.position.z - z) < NEAR && Math.abs(v.position.y - y) < LEVEL) return false;
    }
    return true;
  }

  /**
   * Up on one of Haldon Vale's quarry benches, the steps cut up its walls (world/countryextras.js): "put that on the quarry bit as
   * well". A car jumped up there sits over the floor where no police car can climb, near enough the track in for the road test to
   * call it reachable. On a bench: inside the quarry, BENCH_UP m over its floor, and not on the track (its ramp climbs as high).
   */
  _benched(x, y, z) {
    const g = this.game, q = g.world && g.world.__map && g.world.__map.quarry;
    if (!q || Math.hypot(x - q.x, z - q.z) > q.r + 4 || y < q.floor + BENCH_UP) return false;
    const e = g.graph.nearestEdge(x, z, 20);
    return !(e && e.dist < 12 && Math.abs(y - g.sim.heightAt(e.x, e.z)) < 3);
  }

  update(dt) {
    const g = this.game, p = g.player;
    const on = !window.__noCornered && p && !g.outcome && !g.daily && !session.active && !p.isPolice
      // A boat afloat is the police boat's (game/boats.js); one run aground out of their reach, theirs.
      && !p.isAircraft && !(p.spec && p.spec.boat && (p.boatWet || 0) >= 2) && g.heat
      && (g.heat.tier >= 2 || (g.heat.value > 0 && this._benched(p.position.x, p.position.y, p.position.z)));
    if (!on) {
      if (this.out || this.called) this.reset();
      return;
    }
    const v = p.linvel;
    const away = (window.__oldCornered || Math.hypot(v.x, v.z) < FOOT_SPEED) && g.heat.inReachOfSearch(p, g.dispatcher) && this.unreachable();
    this.out = away ? this.out + dt : Math.max(0, this.out - dt * 2);
    if (!this.called && this.out >= CALL_AT) {
      this.called = true;
      this.wantsAir = true;
      g.say('cornered', [
        'Control, suspect is up on the hillside where we cannot follow. Requesting air support and a foot team.',
        'Control, vehicle is off road up the mountain, units cannot reach. Air support and officers on foot, please.',
      ], {}, true);
      if (g.hud) g.hud.notice('OFFICERS ON FOOT', 'They are climbing up to you, and the helicopter is coming. Get back down to the roads.', 7);
    }
    if (this.called && this.out <= 0) {
      // Back where the cars can reach: the foot team turns back. The helicopter stays as long as the stars keep it.
      this.called = false;
      this._warned = 0;
      if (g.hud) g.hud.toast('The foot team has turned back');
    }
    if (!this.called) return;
    const left = CALL_AT + FOOT_FOR - this.out;
    if (left < 10 && this._warned < 1 && g.hud) { this._warned = 1; g.hud.toast('Officers on foot are nearly on you', 'bad'); }
    if (left <= 0) {
      this.reset();
      if (g.hud) g.hud.toast('Officers on foot reached you', 'bad');
      g.onBusted();
    }
  }
}
