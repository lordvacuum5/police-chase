// The car thrown off small bumps at low speed: "I was just like going up, like there was a little hill, and I was going like 20 miles
// an hour, and I kind of bounced and just flew, almost. It was way too much." And: "going up like a really steep sort of like bumpy hill
// has always been a bit weird with the physics."
//
// Your own car, off the roads on rough slopes, driven straight up them at `kph` (held by a simple cruise control) for `secs`.
//   const m = await import('/tests/hop.js');  m.begin({ n: 40, kph: 32 });  then  await m.run(25000)  until it says done;  m.report()
// Counts: hops (all four wheels off the ground for over 0.2 s), the highest the body got above its ride height, the biggest upward
// speed in the air, and the steps where the upward speed jumped more than 2.5 m/s (a kick).

let S = null;

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }

function spots(g, n, seed, lo = 0.12, hi = 0.5, minRough = 0.25) {
  const r = rng(seed), out = [], H = (x, z) => g.sim.heightAt(x, z), map = g.world.__map;
  const half = (g.world.__half || 1400) * 0.8;
  for (let k = 0; k < 6000 && out.length < n; k++) {
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half, a = r() * Math.PI * 2;
    const ux = Math.sin(a), uz = Math.cos(a);
    if (map && map.waterAt && map.waterAt(x, z) !== null) continue;
    const e = g.graph.nearestEdge(x, z, 25);
    if (e && e.dist < 20) continue;
    // Starting on the flat (a car's length either way, along and across), then uphill ahead, 8 to 40 m on, and bumpy.
    const flat = Math.max(Math.abs(H(x + ux * 2, z + uz * 2) - H(x - ux * 2, z - uz * 2)), Math.abs(H(x + uz * 2, z - ux * 2) - H(x - uz * 2, z + ux * 2))) / 4;
    if (flat > 0.05) continue;
    const h0 = H(x + ux * 8, z + uz * 8), h1 = H(x + ux * 40, z + uz * 40), grade = (h1 - h0) / 32;
    if (grade < lo || grade > hi) continue;
    let rough = 0, prev = null, clear = true;
    for (let s = 8; s <= 40; s += 2) {
      const px = x + ux * s, pz = z + uz * s, gr = (H(px + ux, pz + uz) - H(px - ux, pz - uz)) / 2;
      if (prev !== null) rough += Math.abs(gr - prev);
      prev = gr;
      if (map && map.waterAt && map.waterAt(px, pz) !== null) clear = false;
      const ee = g.graph.nearestEdge(px, pz, 12);
      if (ee && ee.dist < 8) clear = false;
    }
    if (!clear || rough < minRough) continue;
    out.push({ x, z, a, grade, rough });
  }
  return out;
}

export function begin({ n = 40, kph = 32, secs = 8, seed = 7, lo = 0.12, hi = 0.5, rough = 0.25 } = {}) {
  const g = window.__game;
  window.__noIdleCam = true;
  S = { g, list: spots(g, n, seed, lo, hi, rough), i: 0, kph, secs, rows: [], who: {}, offs: [] };
  return `${S.list.length} spots on ${g.mapDef.id}`;
}

/** What the body box and the keel are touching (collision group of the other, hex). */
function touching(p) {
  const out = [];
  for (const c of p.keel ? [p.collider, p.keel] : [p.collider]) {
    p.world.contactPairsWith(c, (o) => {
      if (o === p.collider || o === p.keel) return;
      let t = false;
      p.world.contactPair(c, o, (m) => { if (m.numContacts() > 0) t = true; });
      if (t) out.push((c === p.keel ? 'keel:' : 'body:') + (o.collisionGroups() >>> 16).toString(16));
    });
  }
  return out.sort().join(',') || 'wheels';
}

function one(sp) {
  const g = S.g, p = g.player, want = S.kph / 3.6;
  p.teleport({ x: sp.x, y: g.sim.heightAt(sp.x, sp.z) + 0.9, z: sp.z }, sp.a);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  p.damage = 0;
  g.stepHeadless(1, { throttle: 0, brake: 1, steer: 0 });
  const rideY = p.position.y - g.sim.heightAt(p.position.x, p.position.z);
  let air = 0, hops = 0, top = 0, upAir = 0, kicks = 0, worstKick = 0, lastVy = p.linvel.y;
  const dt = 1 / 30;
  // Up to the speed from rest, as you would: counted from the start, on the flat.
  for (let t = 0; t < S.secs; t += dt) {
    const sp2 = p.speed;
    g.stepHeadless(dt, { throttle: sp2 < want ? Math.min(1, (want - sp2) * 0.5 + 0.2) : 0, brake: sp2 > want + 2 ? 0.3 : 0, steer: 0 });
    const off = p.wheels.every((w) => !w.grounded);
    if (off && air === 0) {
      // Taking off: how fast up, against what the ground under it was asking (its speed along times the grade it just climbed).
      const f = p.forward, fl = Math.hypot(f.x, f.z) || 1, ux = f.x / fl, uz = f.z / fl, px = p.position.x, pz = p.position.z;
      const grade = (g.sim.heightAt(px, pz) - g.sim.heightAt(px - ux * 2, pz - uz * 2)) / 2;
      S.offs.push([+p.linvel.y.toFixed(2), +(p.speed * grade).toFixed(2)]);
    }
    if (off) { air += dt; if (air > 0.2 && air - dt <= 0.2) hops++; } else air = 0;
    const above = p.position.y - g.sim.heightAt(p.position.x, p.position.z) - rideY;
    if (above > top) top = above;
    const vy = p.linvel.y;
    if (off && vy > upAir) upAir = vy;
    if (vy - lastVy > 2.5) {
      kicks++; worstKick = Math.max(worstKick, vy - lastVy);
      const who = touching(p);
      S.who[who] = (S.who[who] || 0) + 1;
    }
    lastVy = vy;
    if (p.wheels.filter((w) => w.grounded && w.compression >= (p.spec.suspension.travel - 0.005)).length >= 2) S.bottomSteps = (S.bottomSteps || 0) + 1;
  }
  let minUp = 1;
  void minUp;
  return { rolled: p.up.y < 0.5 ? 1 : 0, bottomed: S._bot || 0, hops, top: +top.toFixed(2), upAir: +upAir.toFixed(1), kicks, worstKick: +worstKick.toFixed(1), grade: +sp.grade.toFixed(2) };
}

export async function run(budget = 25000) {
  const t0 = performance.now();
  while (S.i < S.list.length && performance.now() - t0 < budget) S.rows.push(one(S.list[S.i++]));
  return S.i < S.list.length ? `${S.i}/${S.list.length}` : 'done';
}

export function report() {
  const r = S.rows, sum = (f) => r.reduce((a, x) => a + f(x), 0);
  const sorted = r.map((x) => x.top).sort((a, b) => a - b);
  return {
    map: S.g.mapDef.id, car: S.g.player.specKey, kph: S.kph, runs: r.length,
    rolled: sum((x) => x.rolled), bottomSteps: S.bottomSteps || 0, hops: sum((x) => x.hops), runsWithHop: r.filter((x) => x.hops).length,
    over05m: r.filter((x) => x.top > 0.5).length, over1m: r.filter((x) => x.top > 1).length,
    topMedian: sorted[Math.floor(sorted.length / 2)], topMax: sorted[sorted.length - 1],
    upAirMax: Math.max(...r.map((x) => x.upAir)), kicks: sum((x) => x.kicks), worstKick: Math.max(...r.map((x) => x.worstKick)), who: S.who, offs: S.offs.length, upOverSlope: S.offs.filter((o) => o[0] > o[1] + 1).length, upMean: +(S.offs.reduce((a, o) => a + o[0], 0) / (S.offs.length || 1)).toFixed(2), slopeMean: +(S.offs.reduce((a, o) => a + o[1], 0) / (S.offs.length || 1)).toFixed(2),
  };
}

/** Run `i` again, step by step (1/120 s), and the trace around its first hop: [t, above ride, vy, ground grade ahead, compressions]. */
export function trace(i) {
  const g = S.g, p = g.player, sp = S.list[i], want = S.kph / 3.6;
  p.teleport({ x: sp.x, y: g.sim.heightAt(sp.x, sp.z) + 0.9, z: sp.z }, sp.a);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  p.damage = 0;
  g.stepHeadless(1, { throttle: 0, brake: 1, steer: 0 });
  const rideY = p.position.y - g.sim.heightAt(p.position.x, p.position.z);
  const out = [];
  let air = 0, first = -1;
  for (let t = 0; t < S.secs; t += 1 / 120) {
    g.stepHeadless(1 / 120, { throttle: p.speed < want ? 0.6 : 0, brake: 0, steer: 0 });
    const f = p.forward, fl = Math.hypot(f.x, f.z) || 1, ux = f.x / fl, uz = f.z / fl, px = p.position.x, pz = p.position.z;
    const gr = (g.sim.heightAt(px + ux * 1.5, pz + uz * 1.5) - g.sim.heightAt(px - ux * 1.5, pz - uz * 1.5)) / 3;
    const off = p.wheels.every((w) => !w.grounded);
    air = off ? air + 1 / 120 : 0;
    out.push([+t.toFixed(3), +(p.position.y - g.sim.heightAt(px, pz) - rideY).toFixed(2), +p.linvel.y.toFixed(2), +gr.toFixed(2),
      p.wheels.map((w) => w.grounded ? +w.compression.toFixed(2) : '-').join(' '), touching(p), +p.speed.toFixed(1), +p.up.y.toFixed(2), +(g.sim.terrainAt ? g.sim.terrainAt(px, pz) : 0).toFixed ? 0 : 0]);
    if (air > 0.2 && first < 0) first = out.length - 1;
  }
  return first < 0 ? 'no hop' : out.slice(Math.max(0, first - 60), first + 10).filter((_, k) => k % 3 === 0);
}

/** The run under way, for poking at from the page. */
export const state = () => S;
