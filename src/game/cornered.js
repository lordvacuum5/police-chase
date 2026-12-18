// Up on the mountain where no police car can follow: "at level ... 3 or whatever, I should just be out the side of this mountain,
// couldn't I? And the police wouldn't be able to get to me unless they jump themselves ... I don't really just want it that a thing
// pops up saying, oh, you can't be on here ... Unless after like 30 seconds a police helicopter comes or something. And they like
// just then start busting you if you're kind of just on that bit."
//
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
/** No police car within this, m. */
const NEAR = 60;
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
    const g = this.game, p = g.player, x = p.position.x, z = p.position.z;
    const near = g.graph.nearestEdge(x, z, OFF_ROAD + 5);
    if (near && near.dist < OFF_ROAD) return false;
    // How high above the nearest road, and how steep it is here.
    const far = near || g.graph.nearestEdge(x, z, 400);
    const above = far ? p.position.y - g.sim.heightAt(far.x, far.z) : 0;
    const H = g.sim.heightAt;
    const steep = Math.max(Math.abs(H(x + 4, z) - H(x - 4, z)), Math.abs(H(x, z + 4) - H(x, z - 4))) / 8;
    if (above < HIGH && steep < STEEP) return false;
    for (const v of g.vehicles) {
      if (!v.isPolice || v === p || v.removed || v.disabled || v.isAircraft || v.isBoat) continue;
      if (Math.hypot(v.position.x - x, v.position.z - z) < NEAR) return false;
    }
    return true;
  }

  update(dt) {
    const g = this.game, p = g.player;
    const on = !window.__noCornered && p && !g.outcome && !g.daily && !session.active && !p.isPolice
      && !p.isAircraft && !(p.spec && p.spec.boat) && g.heat && g.heat.tier >= 2;
    if (!on) {
      if (this.out || this.called) this.reset();
      return;
    }
    const away = this.unreachable();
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
