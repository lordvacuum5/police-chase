// How close to a tree's bark a car is when it hits it: "it didn't look like I was actually hit the tree. Like I could see a
// gap between me ... and the tree." Trees near the player, each driven straight at from 12 m at 6 m/s (the player's car,
// teleported); the gap between the car's front (its collider's front face) and the drawn trunk's face at the moment the
// car is stopped, m. Positive is air between them.
//   const m = await import('/tests/treegap.js');  await m.treeGap({ n: 8 })   // window.__tg
export async function treeGap(opts = {}) {
  const g = window.__game, p = g.player;
  const trees = [];
  g.world.forEachCollider((c) => {
    const m = c.collisionGroups() >>> 16;
    if (!(m & 4)) return;
    const t = c.translation();
    const he = c.halfExtents ? c.halfExtents() : null;
    const isTrunk = he ? Math.abs(he.x - 0.65) < 1e-3 && Math.abs(he.z - 0.65) < 1e-3 && Math.abs(he.y - 2.6) < 1e-3 : !!(c.radius && c.halfHeight && Math.abs(c.halfHeight() - 2.6) < 1e-3);
    if (isTrunk) trees.push({ x: t.x, y: t.y, z: t.z });
  });
  trees.sort((a, b) => Math.hypot(a.x - p.position.x, a.z - p.position.z) - Math.hypot(b.x - p.position.x, b.z - p.position.z));
  // world/trees.js's own hash and trunk (copied: the version before trunkRadius has none to import).
  const hash = (x, z, k) => {
    let h = Math.imul(Math.round(x * 10) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.round(z * 10) + k * 0x632be5ab, 0xc2b2ae35);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  };
  const trunkRadius = (x, z, h, conifers) => {
    const conifer = hash(x, z, 1) < conifers, w = conifer ? 0.35 + h * 0.025 : 0.55 + h * 0.035;
    const top = conifer ? 0.6 : 0.55, tall = h * (conifer ? 0.5 : 0.55);
    return (w / 2) * (1 - (1 - top) * Math.min(1, 0.6 / tall)) * 1.15;
  };
  const out = [];
  for (const tr of trees.slice(0, 60)) {
    if (out.length >= (opts.n || 8)) break;
    // A clear run in: from 12 m off, at an angle of its own, nothing else within 14 m of the line.
    const a = (out.length * 1.3) % (Math.PI * 2);
    const sx = tr.x + Math.sin(a) * 12, sz = tr.z + Math.cos(a) * 12;
    let clear = true;
    for (const o of trees) if (o !== tr && Math.hypot(o.x - (sx + tr.x) / 2, o.z - (sz + tr.z) / 2) < 7) clear = false;
    if (!clear) continue;
    const gy = g.groundAt ? g.groundAt(sx, sz) : 0;
    if (Math.abs(gy - (g.groundAt ? g.groundAt(tr.x, tr.z) : 0)) > 1) continue;
    p.teleport({ x: sx, y: gy + 1, z: sz }, a + Math.PI);
    p.repair();
    for (let i = 0; i < 30; i++) g.stepHeadless(1 / 30, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    p.setVelocity({ x: -Math.sin(a) * 6, y: 0, z: -Math.cos(a) * 6 });
    let stopped = null;
    for (let i = 0; i < 120; i++) {
      g.stepHeadless(1 / 60, { throttle: 0.15, brake: 0, steer: 0, handbrake: 0 });
      if (p.speed < 1.2) { stopped = i; break; }
    }
    if (stopped === null) continue;
    const half = p.spec.dims.l / 2 + (p.spec.colliderZ || 0);
    const fx = p.position.x + p.forward.x * half, fz = p.position.z + p.forward.z * half;
    const toCentre = Math.hypot(fx - tr.x, fz - tr.z);
    // The drawn trunk's half-width at bumper height (trunkRadius without its 15% allowance).
    const drawn = trunkRadius(tr.x, tr.z, 10, opts.conifers ?? 0.3) / 1.15;
    out.push(+(toCentre - drawn).toFixed(2));
  }
  const avg = out.length ? +(out.reduce((s, x) => s + x, 0) / out.length).toFixed(2) : null;
  return (window.__tg = { map: g.mapDef.id, gaps: out, avg });
}
