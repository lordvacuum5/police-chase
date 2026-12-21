// The computer's police boat coming for you round Saltmouth's headlands, pier and harbour walls: "their routing system is kind of
// bad."   const m = await import('/tests/policeboat.js?v=' + Date.now());  await m.policeBoat()     // on Saltmouth
// You sit still in a boat at a spot of open water; it starts at another, out of the straight line's reach. s: seconds to within 15 m
// (null: not in 90 s), for the same pairs with the old steering and the new.
export async function policeBoat({ n = 8, limit = 90 } = {}) {
  const g = window.__game, B = g.boats, map = B.map, p0 = g.player;
  window.__noIdleCam = true; g.paused = true;
  const yield_ = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  let seed = 5;
  const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const spots = [];
  for (let k = 0; k < 4000 && spots.length < 200; k++) {
    const x = (r() * 2 - 1) * 1300, z = r() * 1000 - 100;
    if (map.waterAt(x, z) !== null && B._open(x, z, 10)) spots.push({ x, z });
  }
  const pairs = [];
  for (let k = 0; k < 3000 && pairs.length < n; k++) {
    const a = spots[Math.floor(r() * spots.length)], b = spots[Math.floor(r() * spots.length)];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d > 150 && d < 500 && !B._lineOpen(a, b) && B._waterPath(a, b)) pairs.push([a, b]);
  }
  const you = B._make('speedboat', pairs[0][1].x, pairs[0][1].z, 0, false);
  g.player = you;
  const out = { pairs: pairs.length, old: [], now: [] };
  for (const [name, old] of [['old', true], ['now', false]]) {
    for (const [a, b] of pairs) {
      window.__oldBoatRoute = old;
      g.outcome = null; g.heat.value = 2.05; B._way = null; B._route = null;
      you.teleport({ x: b.x, y: map.waterAt(b.x, b.z) + 0.5, z: b.z }, 0);
      if (B.police && !B.police.removed) { B.police.removed = true; g.removeVehicle(B.police); }
      B.police = B._make('police', a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z), true);
      B.police.isPolice = true;
      let t = 0;
      while (t < limit && Math.hypot(B.police.position.x - you.position.x, B.police.position.z - you.position.z) > 15) {
        g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
        t += 0.25;
        if (t % 5 === 0) await yield_();
      }
      out[name].push(t >= limit ? null : t);
    }
  }
  window.__oldBoatRoute = false;
  g.player = p0;
  return out;
}
