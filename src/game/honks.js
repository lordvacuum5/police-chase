// Traffic honking at you for holding it up. "If I'm holding up traffic, I need cars to honk at me."
//
// A traffic car waiting on your car (Traffic records what each is waiting on, `inWay`), stopped for WAIT s, honks: one to
// three short ones, or one long one, and again every AGAIN s while it is still stuck. Not more than one horn every GAP s
// across the whole street, so a queue is a few angry drivers rather than a wall of noise.
import { dist2 } from '../util/math.js';

const WAIT = 2.5;
const AGAIN = [3, 7];
const GAP = 0.6;
/** Heard out to this, m. */
const HEARD = 90;

export class Honks {
  constructor(game) {
    this.game = game;
    this.next = 0;
    this.queue = [];
  }

  update(dt) {
    const g = this.game, p = g.player, a = g.audio, cars = g.traffic && g.traffic.cars;
    this.next -= dt;
    // The beeps of a pattern already going.
    for (const q of this.queue) q.at -= dt;
    while (this.queue.length && this.queue[0].at <= 0) {
      const q = this.queue.shift();
      if (a && a.horn) a.horn(q.level, q.dur, q.pitch);
    }
    // Never at the police, a fire engine or an ambulance: "cars should never honk at a police officer, a fire engine, or a ambulance
    // because obviously, they're emergency services." (`window.__honkAll`.)
    if (!p || !cars || !a || g.outcome || p.isAircraft || ((p.isPolice || p.isService) && !window.__honkAll)) return;
    for (const c of cars) {
      const v = c.v;
      // You, or the car in front waiting on you: the second in the queue leans on it too.
      const w = c.inWay, held = w === p || (w && w.isTraffic && (g.traffic.recordOf(w) || {}).inWay === p);
      if (!held || v.speed > 1 || v.dormant) { c.honkWait = 0; continue; }
      c.honkWait = (c.honkWait || 0) + dt;
      if (c.honkWait < WAIT || this.next > 0 || (c.honkAt || 0) > g.clock) continue;
      const d = dist2(v.position.x, v.position.z, p.position.x, p.position.z);
      if (d > HEARD) continue;
      c.honkAt = g.clock + AGAIN[0] + Math.random() * (AGAIN[1] - AGAIN[0]);
      this.next = GAP;
      const level = Math.pow(1 - d / HEARD, 1.4);
      const pitch = c.hornPitch || (c.hornPitch = 0.85 + Math.random() * 0.35);
      const r = Math.random();
      if (r < 0.3) this.queue.push({ at: 0, level, dur: 0.9, pitch });
      else {
        const n = r < 0.6 ? 1 : r < 0.85 ? 2 : 3;
        for (let k = 0; k < n; k++) this.queue.push({ at: k * 0.28, level, dur: 0.16, pitch });
      }
      this.queue.sort((x, y) => x.at - y.at);
    }
  }
}
