// What the radio says in a chase, and how often. "The helicopter ... I think it should give updates of where my position is
// occasionally." "Control says all units be advised, subject is driving dangerously and ramming patrol units."
//   const m = await import('/tests/radiotalk.js');  m.radioTalk({ secs: 150, rams: 2 })   // window.__rt
// Four stars on the city, the helicopter overhead with the car in the light from the start (as in the daily), the player a ghost
// carried round a long route of roads at `kph` (it cannot be pinned, so the chase keeps going), and `rams` police cars rammed: one
// put alongside and the knock a ram leaves on the player, every `ramEvery` s from 20 s in. Every line that goes out, by kind,
// with when; and how long the car was in the light. `repaintAt` s: the car resprayed red then.
export async function radioTalk(opts = {}) {
  const { stars = 4, secs = 150, kph = 80, rams = 0, ramEvery = 45, repaintAt = -1 } = opts;
  const g = window.__game, p = g.player, gr = g.graph, out = window.__rt = { done: false };
  g.paused = true;
  g.fpsTimer = -1e9;
  g.onBusted = () => {};
  if (g.heat._checkBust) g.heat._checkBust = () => {};
  // A long route: legs between nodes 300-900 m apart, each from where the last ended.
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const nodes = gr.nodes.filter((n) => n && (n.edges || []).length >= 2 && !n.quarry);
  let cur = nodes.reduce((b, n) => (Math.hypot(n.x, n.z) < Math.hypot(b.x, b.z) ? n : b), nodes[0]);
  const pts = [];
  for (let leg = 0; leg < 40 && pts.length < 4000; leg++) {
    let next = null;
    for (let k = 0; k < 40 && !next; k++) {
      const n = nodes[Math.floor(rnd() * nodes.length)], d = Math.hypot(n.x - cur.x, n.z - cur.z);
      if (d > 300 && d < 900) next = n;
    }
    const path = next && gr.route(cur.id, next.id);
    if (!path || path.length < 2) continue;
    cur = next;
    for (const q of gr.pathToPoints(path, 2.5, true)) {
      const l = pts[pts.length - 1];
      if (!l || Math.hypot(q.x - l.x, q.z - l.z) > 0.5) pts.push(q);
    }
  }
  const gy = (x, z) => (g.roadY ? g.roadY(x, z) : 0);
  p.teleport({ x: pts[0].x, y: gy(pts[0].x, pts[0].z) + 1.2, z: pts[0].z }, Math.atan2(pts[3].x - pts[0].x, pts[3].z - pts[0].z));
  const said = [];
  const say0 = g.say.bind(g);
  g.say = (key, ...rest) => {
    const t = say0(key, ...rest);
    if (t) said.push([g.clock, key, t]);
    return t;
  };
  g._setWanted(stars, false);
  g.heliGrounded = false;
  if (g.helicopter && g.helicopter.overhead) g.helicopter.overhead(p);
  const t0 = g.clock, speed = kph / 3.6;
  let leg = 1, along = 0, lit = 0, ramsDone = 0, nextRam = 20;
  for (let s = 0; s < secs; s++) {
    for (let j = 0; j < 30; j++) {
      along += speed / 30;
      let a = pts[leg - 1], b = pts[leg], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      while (along > len && leg < pts.length - 1) { along -= len; leg++; a = pts[leg - 1]; b = pts[leg]; len = Math.hypot(b.x - a.x, b.z - a.z) || 1; }
      const f = Math.min(1, along / len), x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f;
      const hx = (b.x - a.x) / len, hz = (b.z - a.z) / len;
      p.teleport({ x, y: 0.9 + gy(x, z), z }, Math.atan2(hx, hz));
      p.setVelocity({ x: hx * speed, y: 0, z: hz * speed });
      p._readState();
      g.heat.value = Math.max(g.heat.value, stars);
      if (ramsDone < rams && s >= nextRam && j === 0) {
        // A ram: the nearest police car put alongside, and the knock on the player a ram leaves (Commentary._crashes).
        const u = g.dispatcher.units.filter((x) => x.vehicle && !x.vehicle.disabled && !x.human)
          .sort((m, n) => m.distanceTo(p.position) - n.distanceTo(p.position))[0];
        if (u) {
          const at = { x: x + hz * 3, y: 0.9 + gy(x, z), z: z - hx * 3 };
          u.vehicle.teleport(at, Math.atan2(hx, hz));
          u.vehicle._readState();
          p.lastImpact = 9;
          p.lastImpactAt = performance.now();
          ramsDone++;
        }
        nextRam = s + ramEvery;
      }
      g.stepHeadless(1 / 30, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
      if (g.helicopter && g.helicopter.active && g.helicopter.beamLocked) lit += 1 / 30;
    }
    // A respray (Game.paintCar), red, as the garage would: "suspect may have changed vehicle colour".
    if (s === repaintAt) g.paintCar(p, 2);
    if (s % 5 === 0) await new Promise((r) => setTimeout(r));
  }
  g.say = say0;
  const kinds = {};
  for (const [, k] of said) kinds[k] = (kinds[k] || 0) + 1;
  const heli = said.filter(([, k]) => /^heli/.test(k)).map(([t]) => Math.round(t - t0));
  Object.assign(out, {
    done: true, secs, litSecs: Math.round(lit), ramsDone, kinds, heliAt: heli,
    lines: said.map(([t, k, s]) => `${Math.round(t - t0)} ${k}: ${s}`),
  });
  return out;
}
