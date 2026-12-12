// Does every forest fire get its road closed? "With a grass forest fire or whatever it is, just double check the police always cordon
// bits of road off that are near it." From the console, on a map:
//   const t = await import('/tests/forestcordon.js'); await t.run(6);
// Each fire: reported at once, you 600 m off (so the cordons go in unseen), 20 s, then counted. Each row: cars, how far the nearest
// road is from the fire's middle (m), and the burning squares' nearest road distance (m).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run(n = 6, kind = 'forest') {
  const g = window.__game, em = g.emergency, p = g.player;
  const rows = [];
  for (let i = 0; i < n; i++) {
    em.reset();
    let f = null;
    for (let j = 0; j < 40 && !f; j++) { em.fire = null; if (em.startFire(null, true, kind) && em.fire && em.fire.kind === kind) f = em.fire; }
    if (!f) { rows.push('no fire'); continue; }
    f.reportAt = 0;
    p.teleport({ x: f.x + 600, y: g.groundAt(f.x + 600, f.z) + 2, z: f.z }, 0);
    p.setVelocity({ x: 0, y: 0, z: 0 });
    await sleep(20000);
    const s = em._sprayRoad(f.x, f.z);
    rows.push({ cars: em.cordons.length, plan: em.cordonPlan.length, road: s ? Math.round(s.dist) : null, called: !!f.called });
  }
  em.reset();
  return rows;
}
