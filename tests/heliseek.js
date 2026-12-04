// How well does the helicopter search? "Make the helicopter search pattern much better, because at the moment it's really, really
// easy to avoid."
//   const m = await import('/tests/heliseek.js'); await m.run()   (a run started, any map)
// Contact lost where the car is, going at 25 m/s along its heading. The car is then parked at each spot (ahead, to the side,
// diagonally, behind, m) and only the helicopter is run (nothing else moves; the force's knowledge frozen at the loss) for up to
// LIMIT s: seconds until the crew sees it (Helicopter.canSee), or null.
const SPOTS = [[0, 150], [0, 300], [0, 450], [150, 0], [-200, 100], [150, 250], [-250, 250], [0, -120], [300, 300]];
const LIMIT = 120;
export async function run() {
  const g = window.__game, p = g.player, h = g.helicopter, k = g.dispatcher.knowledge;
  g.paused = true;
  const x0 = p.position.x, z0 = p.position.z, fx = p.forward.x, fz = p.forward.z, rx = fz, rz = -fx;
  const out = [];
  for (const [side, ahead] of SPOTS) {
    h.stand_down && h.stand_down();
    h.refuelTimer = 0;
    h.overhead(p);
    h.beamLocked = false;
    k.seen = false;
    k.timeSinceSeen = 3;
    k.position.set(x0, p.position.y, z0);
    k.velocity.set(fx * 25, 0, fz * 25);
    const car = { position: { x: x0 + fx * ahead + rx * side, y: p.position.y, z: z0 + fz * ahead + rz * side }, forward: { x: fx, z: fz }, speed: 0, linvel: { x: 0, y: 0, z: 0 } };
    let found = null;
    for (let t = 0; t < LIMIT; t += 0.1) {
      k.timeSinceSeen += 0.1;
      h.update(0.1, car);
      if (h.canSee(car)) { found = +t.toFixed(1); break; }
    }
    out.push(`${side}/${ahead}: ${found === null ? '-' : found}`);
  }
  return out.join('  ');
}
