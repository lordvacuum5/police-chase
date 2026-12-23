// The police down the old mine (world/mine.js): "make the police good at routing, and also like sort of the line of sight in the mine
// shafts". No road goes in, so none of them ever did: they drove about on the mountain over your head. Here are the mine's own ways
// (its runs, and the open ground from each mouth to a road), the shortest way through them to you, and who goes: a few in after you, by
// different mouths, and the rest to stand at the mouths. They know only what the rest know (Dispatcher.knowledge): out of their sight, where
// you were last, then about the tunnels.
//
// Officer.update asks `run` before anything else it might do; null is "nothing to do with the mine".

import { clamp, dist2 } from '../util/math.js';

/** This many go in, by wanted level; no nearer each other than GAP m and their speed. */
const CREW = [0, 2, 2, 3, 4, 4, 5];
const GAP = 7;
/** Flat out down there by wanted level, m/s; round a bend of a right angle; how hard it slows for one, m/s². */
const PACE = [10, 14, 16, 18, 20, 21, 22], BEND = 5.5, SLOWING = 5;
/** Over the open ground to a mouth, m/s. */
const OPEN = 20;
/** Nose against the rock this long, s: astern this long. */
const STUCK = 1.1, BACK = 1.9;

const at2 = (a, b) => dist2(a.x, a.z, b.x, b.z);

export class MineRun {
  constructor(game, map) {
    this.game = game;
    this.map = map;
    const W = map.mineWays;
    this.nodes = W.nodes.map((n) => ({ ...n, y: n.y === undefined ? game.sim.heightAt(n.x, n.z) : n.y }));
    this.adj = this.nodes.map(() => []);
    this.links = W.links;
    for (const [a, b] of W.links) { const d = at2(this.nodes[a], this.nodes[b]); this.adj[a].push([b, d]); this.adj[b].push([a, d]); }
    this.mouths = W.mouths;
    this.t = 0;
    this.jobs = new Map();
  }

  inside(p) { return this.map.inMine(p.x, p.z, p.y); }

  /** The nearest place on its ways to `p`; `under` only the ways inside, `open` only those outside. */
  snap(p, under = null) {
    let best = null;
    for (const [a, b] of this.links) {
      const A = this.nodes[a], B = this.nodes[b], dug = !A.open && !B.open;
      if (under !== null && under !== dug) continue;
      const dx = B.x - A.x, dz = B.z - A.z, t = clamp(((p.x - A.x) * dx + (p.z - A.z) * dz) / (dx * dx + dz * dz), 0, 1);
      const x = A.x + dx * t, z = A.z + dz * t, d = dist2(p.x, p.z, x, z);
      if (!best || d < best.d) best = { a, b, x, z, d };
    }
    return best;
  }

  /** From one place on its ways to another: { pts, len }, or null. */
  way(from, to) {
    const S = this.snap(from, this.inside(from) ? true : null), E = this.snap(to, this.inside(to) ? true : null);
    if (!S || !E) return null;
    const end = { x: to.x, z: to.z };
    if ((S.a === E.a && S.b === E.b)) return { pts: [{ x: S.x, z: S.z }, end], len: at2(S, E), last: S.a };
    const N = this.nodes, D = N.map(() => Infinity), P = N.map(() => -1), done = N.map(() => false);
    D[S.a] = at2(S, N[S.a]); D[S.b] = at2(S, N[S.b]);
    for (;;) {
      let i = -1;
      for (let k = 0; k < N.length; k++) if (!done[k] && D[k] < Infinity && (i < 0 || D[k] < D[i])) i = k;
      if (i < 0) break;
      done[i] = true;
      for (const [j, d] of this.adj[i]) if (D[i] + d < D[j]) { D[j] = D[i] + d; P[j] = i; }
    }
    const da = D[E.a] + at2(E, N[E.a]), db = D[E.b] + at2(E, N[E.b]), last = da < db ? E.a : E.b;
    if (!(Math.min(da, db) < Infinity)) return null;
    const pts = [end];
    for (let i = last; i >= 0; i = P[i]) pts.push({ x: N[i].x, z: N[i].z });
    pts.push({ x: S.x, z: S.z });
    return { pts: pts.reverse(), len: Math.min(da, db) };
  }

  /** On the ways outside, within 30 m of them and `far` m of a mouth. */
  _by(p, far) {
    if (!this.mouths.some((m) => at2(this.nodes[m.node], p) < far)) return false;
    const on = this.snap(p, false);
    return !!on && on.d < 30 && Math.abs(this._height(on) - p.y) < 9;
  }

  /** Where they believe you are, if that is down here: { at, sure }. */
  _word(target) {
    const g = this.game, k = g.dispatcher.knowledge;
    if (!target || !(g.heat.value > 0) || (g.known && g.known.disguised)) return null;
    const sure = k.timeSinceSeen < g.dispatcher.trackSeconds, at = sure ? target.position : k.position;
    if (this.inside(at)) return { at, sure };
    // On the open ground by a mouth: those with you there stay with you, not off round by the roads (Officer._steepTo).
    if (sure) return this._by(at, 60) ? { at, sure, out: true } : null;
    // Lost at a mouth: in there.
    for (const m of this.mouths) if (at2(this.nodes[m.node], at) < 22) return { at: { ...this.nodes[m.node], y: this.nodes[m.node].y + 0.5 }, sure };
    return null;
  }

  /** Who does what, looked at once a second. */
  _plan(word) {
    const g = this.game, jobs = new Map(), tier = clamp(g.heat.tier | 0, 1, 6), taken = this.mouths.map(() => 0), held = this.mouths.map(() => 0);
    // What each was doing already counts for a lot, or they turned round every second for a mouth a few metres nearer.
    const was = this.jobs, keep = (u, i, inn) => { const j = was.get(u); return j && j.m === i && j.in === inn ? 250 : 0; };
    const free = g.dispatcher.units.filter((u) => !u.disabled && !u.vehicle.disabled && !u.vehicle.removed);
    // By way of each mouth: how far to it (as the crow flies, a third over for the roads), and in from there.
    const inFrom = this.mouths.map((m) => { const w = this.way({ ...this.nodes[m.node], y: this.nodes[m.node].y + 0.5 }, word.at); return w ? w.len : 1e6; });
    const cost = (u, i) => (this.inside(u.vehicle.position) ? 0 : at2(u.vehicle.position, this.nodes[this.mouths[i].node]) * 1.3 + inFrom[i]) + taken[i] * 160;
    const near = (u) => (this.inside(u.vehicle.position) ? (this.way(u.vehicle.position, word.at) || { len: 0 }).len : Math.min(...this.mouths.map((m, i) => cost(u, i))));
    const order = new Map(free.map((u) => [u, near(u) - (was.get(u) && was.get(u).in ? 200 : 0)]));
    free.sort((a, b) => order.get(a) - order.get(b));
    let n = 0;
    for (const u of free) {
      let m = 0;
      if (this.inside(u.vehicle.position)) { jobs.set(u, { in: true, m: (was.get(u) || { m: 0 }).m }); n++; continue; }
      if (n < CREW[tier]) {
        for (let i = 1; i < this.mouths.length; i++) if (cost(u, i) - keep(u, i, true) < cost(u, m) - keep(u, m, true)) m = i;
        taken[m]++; n++;
        jobs.set(u, { in: true, m });
      } else {
        // At a mouth: the one with fewest there, the nearest of those.
        const d = (i) => held[i] * 400 - keep(u, i, false) + at2(u.vehicle.position, this.nodes[this.mouths[i].node]);
        for (let i = 1; i < this.mouths.length; i++) if (d(i) < d(m)) m = i;
        jobs.set(u, { in: false, m, back: held[m]++ });
      }
    }
    this.jobs = jobs;
  }

  /** Where the next car should be put on: the road by one of the two mouths nearest you by the tunnels, in turn. */
  spawnBy() {
    const by = this.mouths.map((m) => { const w = this.way({ ...this.nodes[m.node], y: this.nodes[m.node].y + 0.5 }, this.word.at); return [w ? w.len : 1e6, m]; });
    by.sort((a, b) => a[0] - b[0]);
    this.turn = 1 - (this.turn || 0);
    return this.nodes[by[this.turn][1].road];
  }

  /** What `o` (an Officer) should do now, or null. */
  run(o, dt, target) {
    const g = this.game, v = o.vehicle, here = this.inside(v.position);
    if (window.__noMineRun) return null;
    const k = g.clock || 0;
    if (this.wordAt !== k) {
      this.wordAt = k;
      this.word = this._word(target);
      if (this.word && !this.word.out && !(k - this.t < 1 && k >= this.t)) { this.t = k; this._plan(this.word); }
      if (!this.word || this.word.out) this.jobs.clear();
    }
    const S = o._mine || (o._mine = {});
    const job = this.word && this.jobs.get(o), with_ = !here && this.word && this.word.out && this._by(v.position, 80);
    if (!here && !job && !with_) { S.pts = null; return null; }
    let goal, stop = false;
    if (!this.word) {
      // You are out, or it is over: out by the way nearest you.
      if (!S.out || !(k - S.outAt < 4)) {
        S.outAt = k;
        const to = target && g.heat.value > 0 ? target.position : v.position;
        let best = Infinity;
        for (const m of this.mouths) {
          const q = this.nodes[m.gate], w = this.way(v.position, { ...q, y: q.y + 0.5 }), c = w ? w.len + at2(q, to) : Infinity;
          if (c < best) { best = c; S.out = q; }
        }
      }
      goal = S.out;
    } else {
      S.out = null;
      if (job && !job.in) {
        // By the mouth, off to one side of it, facing it.
        const q = this.nodes[this.mouths[job.m].gate], w = this.nodes[this.mouths[job.m].node], d = at2(q, w) || 1, sd = (job.back % 2 ? 1 : -1) * 4;
        goal = { x: q.x + (q.x - w.x) / d * 7 * (job.back >> 1) - (q.z - w.z) / d * sd, z: q.z + (q.z - w.z) / d * 7 * (job.back >> 1) + (q.x - w.x) / d * sd, y: q.y };
        stop = true;
      } else if (this.word.sure) { goal = this.word.at; S.look = null; }
      else {
        // Lost down here: to where you were, then on through the tunnels, each its own way.
        if (!S.look) S.look = this.word.at;
        if (at2(S.look, v.position) < 7) {
          const dug = this.nodes.filter((n) => !n.open && at2(n, v.position) > 30);
          S.look = dug[Math.floor(g.rng ? g.rng() * dug.length : Math.random() * dug.length)] || S.look;
        }
        goal = S.look;
      }
    }
    // Still out on the roads: to the road's end of that mouth's way, by the roads.
    if (!here && !with_) {
      const M = this.mouths[job.m], on = this.snap(v.position, false), road = this.nodes[M.road];
      const by = on && on.d < 34 && Math.abs(this._height(on) - v.position.y) < 8;
      if (!by && !(at2(road, v.position) < 45)) { S.pts = null; o._mode = 'mine road'; o._hasLos = false; return o._goTo(dt, { x: road.x, y: road.y + 0.9, z: road.z }, 1); }
    }
    o._mode = 'mine';
    if (stop && at2(goal, v.position) < 5) return { steer: 0, throttle: 0, brake: 1, handbrake: v.speed < 1 ? 1 : 0 };
    // The way, looked for again as you move.
    S.t = (S.t || 0) - dt;
    if (!S.pts || S.t <= 0 || at2(S.goal, goal) > 9) {
      S.t = 0.8;
      S.goal = { x: goal.x, z: goal.z };
      let w = null;
      if (!here && job && job.in) {
        // By the mouth it was given, not whichever is nearest you.
        const m = this.nodes[this.mouths[job.m].node], q = { ...m, y: m.y + 0.5 }, a = this.way(v.position, q), b = this.way(q, goal);
        if (a && b) w = { pts: a.pts.concat(b.pts.slice(1)) };
      } else w = this.way(v.position, goal);
      S.pts = w ? w.pts : null;
      S.i = 0;
    }
    if (!S.pts) return null;
    return this._drive(o, S, dt, target, here);
  }

  _height(q) { return this.game.sim.heightAt(q.x, q.z); }

  _drive(o, S, dt, target, here) {
    const g = this.game, v = o.vehicle, p = v.position, pts = S.pts, tier = clamp(g.heat.tier | 0, 0, 6);
    // Which leg of it this is on.
    let bi = 0, bt = 0, bd = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const A = pts[i], B = pts[i + 1], dx = B.x - A.x, dz = B.z - A.z, l = dx * dx + dz * dz || 1;
      const t = clamp(((p.x - A.x) * dx + (p.z - A.z) * dz) / l, 0, 1), d = dist2(p.x, p.z, A.x + dx * t, A.z + dz * t);
      if (d < bd - 0.05) { bd = d; bi = i; bt = t; }
    }
    // On along it: the point to steer at, and how slow its bends make it.
    const look = here ? 4.5 + v.speed * 0.38 : 9 + v.speed * 0.7;
    let left = look, i = bi, x = pts[bi].x + (pts[bi + 1].x - pts[bi].x) * bt, z = pts[bi].z + (pts[bi + 1].z - pts[bi].z) * bt, aim = null, run = 0, cap = here ? PACE[tier] : OPEN;
    while (i < pts.length - 1) {
      const B = pts[i + 1], l = dist2(x, z, B.x, B.z);
      if (!aim && l >= left) aim = { x: x + (B.x - x) / l * left, z: z + (B.z - z) / l * left };
      left -= l; run += l;
      if (run > 70) break;
      if (i + 2 < pts.length) {
        const C = pts[i + 2];
        let turn = Math.atan2(C.x - B.x, C.z - B.z) - Math.atan2(B.x - pts[i].x, B.z - pts[i].z);
        turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
        const slow = Math.max(3, BEND * Math.sqrt(Math.PI / 2 / Math.max(0.15, turn)));
        cap = Math.min(cap, Math.sqrt(slow * slow + 2 * SLOWING * Math.max(0, run - 5)));
      }
      x = B.x; z = B.z; i++;
    }
    const end = pts[pts.length - 1];
    if (!aim) aim = end;
    // You, in a clear line: straight at you, the pace yours and a little more.
    const mine = this.word && this.word.sure && target ? at2(p, target.position) : Infinity;
    if (mine < 30 && this.word.out && !here) {
      aim = { x: target.position.x + target.linvel.x * 0.25, z: target.position.z + target.linvel.z * 0.25 };
      cap = OPEN;
    } else if (mine < 26 && here && this._clear(p, target.position)) {
      aim = { x: target.position.x + target.linvel.x * 0.2, z: target.position.z + target.linvel.z * 0.2 };
      cap = Math.min(cap, target.speed + 2 + Math.max(0, mine - 6) * 0.5);
    } else if (!(mine < 26)) cap = Math.min(cap, 4 + run * 0.7);
    // Not into the back of the one in front; past one coming the other way, on the left.
    let meet = false, room = false;
    for (const u of g.vehicles) {
      if (u === v || u === target || u.removed) continue;
      const dx = u.position.x - p.x, dz = u.position.z - p.z, d = Math.hypot(dx, dz);
      if (d > 24 || Math.abs(u.position.y - p.y) > 4) continue;
      const ahead = dx * v.forward.x + dz * v.forward.z, side = Math.abs(dx * v.forward.z - dz * v.forward.x);
      const facing = u.forward.x * v.forward.x + u.forward.z * v.forward.z;
      if (ahead > -2 && facing < -0.3 && here) { if (side < 4) meet = true; if (ahead > 0 && d < 12) cap = Math.min(cap, 5); continue; }
      // One in front backing off the rock: room for it.
      const w = u.officerMine;
      if (ahead > 0 && d < 13 && here && w && w.back > 0 && w !== S) room = true;
      if (ahead > 0 && side < 2.2) cap = Math.min(cap, Math.max(0, u.speed * (u.forward.x * v.forward.x + u.forward.z * v.forward.z) + (d - GAP) * 0.8));
    }
    if (meet) { const dx = aim.x - p.x, dz = aim.z - p.z, l = Math.hypot(dx, dz) || 1; aim = { x: aim.x + dz / l * 1.45, z: aim.z - dx / l * 1.45 }; }
    if (!here && !(at2(p, this.nodes[this.mouths[0].node]) < 34 || at2(p, this.nodes[this.mouths[1].node]) < 34 || at2(p, this.nodes[this.mouths[2].node]) < 34)) {
      o.driver.allowOffRoad = true;
      return o.driver.driveTo(aim, cap, dt);
    }
    v.officerMine = S;
    if (room && !(S.back > 0)) { S.back = 0.9; S.bs = 0; }
    let e = Math.atan2(aim.x - p.x, aim.z - p.z) - Math.atan2(v.forward.x, v.forward.z);
    e = Math.atan2(Math.sin(e), Math.cos(e));
    if (Math.abs(e) > 0.6) cap = Math.min(cap, 4);
    // Against the rock, or facing the wrong way in a tunnel no wider than it is long: astern on the other lock, and on.
    S.stuck = v.speed < 0.7 && cap > 1 && !(S.back > 0) ? (S.stuck || 0) + dt : 0;
    if (S.stuck > STUCK) { S.stuck = 0; S.back = BACK; S.bs = e > 0 ? -1 : 1; }
    if (S.back > 0) { S.back -= dt; return { steer: S.bs, throttle: 0, brake: 1, handbrake: 0 }; }
    const sp = v.forwardSpeed;
    return { steer: clamp(e * 2, -1, 1), throttle: sp < cap ? clamp((cap - sp) * 0.35 + 0.15, 0, 1) : 0, brake: sp > cap + 1 ? clamp((sp - cap) * 0.2, 0.2, 1) : 0, handbrake: 0 };
  }

  /** No rock between the two, by the tunnels' own shapes. */
  _clear(a, b) {
    const d = at2(a, b), n = Math.ceil(d / 1.5);
    for (let i = 1; i < n; i++) if (this.map.mineOut(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n) > -1.55) return false;
    return true;
  }
}
