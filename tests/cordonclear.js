// How far each cordon car moves out of the way of a responder: "the police car didn't move out the way enough for the ambulance and me."
//   const t = await import('/tests/cordonclear.js'); await t.run();        (window.__oldClear = true before the fire for the old distance)
// A building fire, its cordons put in out of sight, then for each car a pretend ambulance on its way through and you 25 m off (cars far
// from you are not driven). Each: clearBy (m it should go), moved (m from its place), back (m from its place 15 s after), state.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run() {
  const g = window.__game, em = g.emergency, p = g.player;
  window.__trappedTime = 9999;
  g.outcome = null;
  let ok = false;
  for (let i = 0; i < 30 && !ok; i++) { em.fire = null; ok = em.startFire(null, true, 'building') && em.fire && em.fire.kind === 'building'; }
  if (!ok) return 'no fire';
  const f = em.fire;
  f.reportAt = 0;
  p.teleport({ x: f.x + 600, y: g.groundAt(f.x + 600, f.z) + 2, z: f.z }, 0);
  await sleep(25000);
  const out = [];
  for (const k of em.cordons) {
    if (k.state !== 'block') continue;
    const v = k.v, b = k.block, fw = { x: Math.sin(b.heading), z: Math.cos(b.heading) };
    const sx = k.x + fw.z * 25, sz = k.z - fw.x * 25;
    p.teleport({ x: sx, y: g.groundAt(sx, sz) + 2, z: sz }, 0);
    p.setVelocity({ x: 0, y: 0, z: 0 });
    await sleep(1000);
    // A responder coming at it, lights on (a pretend one in the ambulance list threw in their update and stopped the whole frame).
    const real = em._playerResponder;
    em._playerResponder = () => [{ isPlayer: true, v: { position: { x: k.x - fw.z * 20, z: k.z + fw.x * 20 }, forward: { x: fw.z, z: -fw.x }, sirenOn: true, speed: 8, removed: false } }];
    await sleep(6000);
    const off = () => +Math.hypot(v.position.x - b.x, v.position.z - b.z).toFixed(2);
    const r = { clearBy: +k.clearBy.toFixed(1), moved: off() };
    em._playerResponder = real;
    await sleep(15000);
    r.back = off();
    r.state = k.state;
    out.push(r);
  }
  return out;
}
