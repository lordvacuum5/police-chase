// Saltmouth's railway tunnel: the gates on its mouths, and the train pushing you out.
//
// "It should be super tight, only big enough for the train ... the same barriers on the exact entrance of the tunnel ... you're gonna get
// rammed by the train, and you're just gonna get pushed out the other end ... make sure it gets cleanly pushed out."
//
//   gates()             every few metres a second into a shut gate, from outside and in: how far past it the car got, m
//   push(u, o)          the player in the tunnel, `u` (0..1) of the way through from where the train comes in: where they end up and how
//                       long after, the most sideways or up they ever were in it, whether the train kept its time, the damage
//   sweep()             push for a spread of places, ways round, across the tunnel, speeds and cars, both ways -> window.__res

const G = () => window.__game, RW = () => G().world.__map.railway;
const rest = () => new Promise((r) => setTimeout(r));

/** The clock when the front is at `s` going `dir`. */
export function due(s, dir) {
  const R = RW();
  let best = null, bd = 2;
  for (let t = 0; t < R.period; t += 0.05) {
    const f = R.frontAt(t);
    if (f && f.dir === dir && Math.abs(f.s - s) < bd) { bd = Math.abs(f.s - s); best = t; }
  }
  return best;
}

export async function push(u = 0.5, { dir = 1, across = 0, yaw = 0, speed = 0, ctl = null, v = null, secs = 60 } = {}) {
  const g = G(), R = RW(), p = v || g.player, T = R.tubes[0];
  window.__noIdleCam = true;
  g.heat.value = 0;
  g.onBusted = () => { g.outcome = null; };
  const s = dir > 0 ? T.s0 + u * (T.s1 - T.s0) : T.s1 - u * (T.s1 - T.s0), a = R._pose(s), b = R._pose(s + 1);
  const dx = b.x - a.x, dz = b.z - a.z;
  if (p.repair) p.repair();
  p.teleport({ x: a.x + dz * across, y: a.y + 0.6, z: a.z - dx * across }, Math.atan2(dx, dz) + yaw);
  p.setVelocity({ x: dx * speed, y: 0, z: dz * speed });
  R.clock = due(s - dir * 90, dir);
  R._held && R._held.clear();
  const t0 = R.clock, far = dir > 0 ? T.s1 : T.s0;
  const out = { u, dir, across, yaw: +yaw.toFixed(1), side: 0, high: 0, low: 0, held: 0, out: null };
  let last = null, jump = 0;
  for (let i = 0; i < secs * 60; i++) {
    g.forceControls = v ? null : ctl || { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    g._update(1 / 60);
    const q = p.position, n = R.nearestOnLine(q.x, q.z, null), y = R._pose(n.s).y;
    if (R._held && R._held.has(p)) out.held++;
    if (last) jump = Math.max(jump, Math.hypot(q.x - last.x, q.z - last.z));
    last = { x: q.x, z: q.z };
    if (n.s > T.s0 + 8 && n.s < T.s1 - 8) { out.side = Math.max(out.side, n.d); out.high = Math.max(out.high, q.y - y); out.low = Math.min(out.low, q.y - y); }
    if (out.out === null && (n.s - far) * dir > 6) { out.out = +(i / 60).toFixed(1); out.outSpeed = +(p.speed * 3.6).toFixed(0); }
    if (out.out !== null && i / 60 > out.out + 8) break;
    if (i % 60 === 0) await rest();
  }
  g.forceControls = null;
  const q = p.position, n = R.nearestOnLine(q.x, q.z, null);
  out.held = +(out.held / 60).toFixed(1);
  for (const k of ['side', 'high', 'low']) out[k] = +out[k].toFixed(2);
  out.jump = +jump.toFixed(2);
  out.end = { past: Math.round((n.s - far) * dir), off: +n.d.toFixed(1), up: +p.up.y.toFixed(2), over: +(q.y - g.sim.heightAt(q.x, q.z)).toFixed(2), kmh: Math.round(p.speed * 3.6) };
  out.damage = +(p.damage || 0).toFixed(2);
  return out;
}

export async function sweep(list = null) {
  window.__res = null;
  const rows = [];
  for (const o of list || [[0.02], [0.02, { dir: -1 }], [0.5], [0.5, { dir: -1 }], [0.97], [0.97, { dir: -1 }],
    [0.4, { across: 0.7, yaw: 0.2 }], [0.4, { yaw: Math.PI }], [0.4, { yaw: 1.4 }], [0.3, { speed: 25, ctl: { throttle: 1, brake: 0, steer: 0, handbrake: 0 } }],
    [0.4, { speed: -20 }], [0.6, { ctl: { throttle: 1, brake: 0, steer: 1, handbrake: 1 }, dir: -1 }]]) { rows.push(await push(...o)); window.__rows = rows; }
  window.__res = rows;
  return rows;
}

export async function gates() {
  const g = G(), R = RW(), p = g.player, T = R.tubes[0], rows = [];
  g.heat.value = 0;
  window.__noIdleCam = true;
  for (const [s, way] of [[T.s0, 1], [T.s1, -1]]) for (const inside of [false, true]) for (const kmh of [30, 80, 150]) {
    const w = inside ? -way : way, from = s - w * 30, a = R._pose(from), b = R._pose(from + 1);
    R.clock = R.runTime + 5;                                     // no train about
    p.repair();
    p.teleport({ x: a.x, y: a.y + 0.6, z: a.z }, Math.atan2((b.x - a.x) * w, (b.z - a.z) * w));
    p.setVelocity({ x: (b.x - a.x) * w * kmh / 3.6, y: 0, z: (b.z - a.z) * w * kmh / 3.6 });
    let past = -99;
    for (let i = 0; i < 240; i++) {
      g.forceControls = { throttle: 1, brake: 0, steer: 0, handbrake: 0 };
      g._update(1 / 60);
      past = Math.max(past, (R.nearestOnLine(p.position.x, p.position.z, null).s - s) * w);
    }
    rows.push([way, inside ? 'out' : 'in', kmh, +past.toFixed(1), +p.damage.toFixed(2)]);
    await rest();
  }
  g.forceControls = null;
  return (window.__res = rows);
}

/** Three cars in it at once, the player the middle one: every one out, none through another. */
export async function several(dir = 1) {
  const g = G(), R = RW(), T = R.tubes[0], s = (u) => T.s0 + u * (T.s1 - T.s0), cars = [];
  for (const u of [0.35, 0.65]) {
    const a = R._pose(s(u)), v = g.createVehicle('patrol', 'patrol', { x: a.x, y: a.y + 0.7, z: a.z }, Math.PI / 2, {});
    if (v) cars.push(v);
  }
  const r = await push(0.5, { dir });
  const ends = cars.map((v) => { const n = R.nearestOnLine(v.position.x, v.position.z, null); return { past: Math.round((n.s - (dir > 0 ? T.s1 : T.s0)) * dir), off: +n.d.toFixed(1), up: +v.up.y.toFixed(2), damage: +v.damage.toFixed(2) }; });
  return (window.__res = [r, ends]);
}
