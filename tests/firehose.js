// How long a fire takes to put out with the hose, aimed well: "I somehow failed to put out the fire ... it was on kind of different
// sides, and it didn't just go out as easily as it should have." In fire crew mode, from the console:
//   const t = await import('/tests/firehose.js'); await t.building(); await t.forest();
// The other engines stay home (noBackup), so it is the player's hose alone. Aim: the hottest burning square within reach, held till it
// is out (a player pointing at a flame), from where the engine would stop, after `arrive` s of the fire burning unchecked (the drive).

const reach = 46;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(kind, secs, place, arrive, sloppy = 0) {
  const g = window.__game, em = g.emergency, s = g.service, p = g.player;
  em.noBackup = true;
  // The hose alone is measured, not the trapped person's clock: a run that ran out of it stopped the water (the end screen).
  window.__trappedTime = 9999;
  g.outcome = null;
  let f = null;
  for (let i = 0; i < 40 && !f; i++) {
    em.fire = null;
    if (em.startFire(null, true, kind) && em.fire && em.fire.kind === kind) f = em.fire;
  }
  if (!f) return `no ${kind} fire here`;
  f.reportAt = 0;
  const at = place(f);
  p.teleport({ x: at.x, y: g.groundAt(at.x, at.z) + 1.5, z: at.z }, at.h || 0);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  let tgt = null;
  const orig = s._aimHose;
  const inReach = (c) => Math.hypot(c.x - p.position.x, c.z - p.position.z) <= reach;
  const t0 = g.clock;
  s._aimHose = function () {
    // Not there yet: the fire has the drive to grow.
    if (g.clock - t0 < arrive) { this.spraying = false; return; }
    const live = [...f.cells.values()].filter((c) => c.burning && inReach(c));
    if (!live.length) { this.spraying = false; return; }
    if (!tgt || !tgt.burning || !inReach(tgt)) {
      tgt = live.sort((a, b) => b.heat - a.heat)[0];
      // A hand on a mouse: up to `sloppy` m off along the wall, and as much again up or down.
      tgt.off = [(Math.random() * 2 - 1) * sloppy, (Math.random() * 2 - 1) * sloppy];
    }
    const o = tgt.off || [0, 0], ax = tgt.x - f.face.nz * o[0], az = tgt.z + f.face.nx * o[0];
    this.aim = tgt.wall || tgt.roof ? { x: ax, z: az, y: tgt.y + o[1], wall: { nx: f.face.nx, nz: f.face.nz } } : { x: ax, z: az, y: g.groundAt(ax, az) };
    this.spraying = true;
  };
  const log = [];
  let peak = 0;
  while (g.clock - t0 < secs) {
    await sleep(2000);
    const all = [...f.cells.values()].filter((c) => c.burning);
    log.push(`${all.length}/${all.filter((c) => !inReach(c)).length}`);
    peak = Math.max(peak, all.length);
    if (!all.length || em.fire !== f) break;
  }
  s._aimHose = orig;
  const left = em.fire === f ? [...f.cells.values()].filter((c) => c.burning).length : 0;
  return { kind, arrive, secs: Math.round(g.clock - t0 - arrive), out: !left, left, peak, size: f.size, log: log.join(' ') };
}

/** A building fire, the engine 16 m out from its front. */
export function building(arrive = 60, secs = 240, sloppy = 0) {
  return run('building', secs, (f) => {
    const cx = f.slots.reduce((a, o) => a + o.x, 0) / f.slots.length, cz = f.slots.reduce((a, o) => a + o.z, 0) / f.slots.length;
    return { x: cx + f.face.nx * 16, z: cz + f.face.nz * 16, h: Math.atan2(-f.face.nx, -f.face.nz) };
  }, arrive, sloppy);
}

/** A forest fire, the engine on the road the radio sends it to. Each log entry: burning / burning out of reach. */
export function forest(arrive = 60, secs = 240) {
  return run('forest', secs, (f) => window.__game.emergency._sprayRoad(f.x, f.z) || { x: f.x + 20, z: f.z }, arrive);
}

/**
 * Someone trapped, their clock running: "make the fire more time critical ... it's a little bit too easy at the moment." The engine
 * arrives after the drive the clock allows for (road metres from the station / TRAPPED_PACE: tr.max less `base` and 2 s a window, so
 * pass the TRAPPED_BASE in force), and hoses as building() does; `backup`: the other two engines come too, as outside the daily. Each: seconds left on their clock when the fire went out (negative: lost).
 */
export async function trapped(n = 4, base = 60, sloppy = 4, backup = false, pace = 14, speed = 14) {
  const g = window.__game, em = g.emergency, s = g.service, p = g.player;
  const rows = [];
  for (let i = 0; i < n; i++) {
    em.reset();
    em.noBackup = !backup;
    em.alwaysTrapped = true;
    em.trappedClock = true;
    window.__trappedTime = 0;
    g.outcome = null;
    let f = null;
    for (let j = 0; j < 40 && !f; j++) { em.fire = null; if (em.startFire(null, true, 'building') && em.fire && em.fire.kind === 'building' && em.fire.trapped) f = em.fire; }
    if (!f) { rows.push('no fire'); continue; }
    f.reportAt = 0;
    const cx = f.slots.reduce((a, o) => a + o.x, 0) / f.slots.length, cz = f.slots.reduce((a, o) => a + o.z, 0) / f.slots.length;
    p.teleport({ x: cx + f.face.nx * 16, y: g.groundAt(cx + f.face.nx * 16, cz + f.face.nz * 16) + 1.5, z: cz + f.face.nz * 16 }, Math.atan2(-f.face.nx, -f.face.nz));
    p.setVelocity({ x: 0, y: 0, z: 0 });
    await sleep(1500);
    const tr = f.trapped;
    // The clock's drive allowance is road m / `pace` (TRAPPED_PACE); arriving at `speed` m/s instead.
    const arrive = Math.max(0, ((tr.max || 0) - base - 2 * f.slots.length) * pace / speed);
    let tgt = null;
    const orig = s._aimHose, t0 = g.clock;
    s._aimHose = function () {
      if (g.clock - t0 < arrive) { this.spraying = false; return; }
      const live = [...f.cells.values()].filter((c) => c.burning);
      if (!live.length) { this.spraying = false; return; }
      if (!tgt || !tgt.burning) { tgt = live.sort((a, b) => b.heat - a.heat)[0]; tgt.off = [(Math.random() * 2 - 1) * sloppy, (Math.random() * 2 - 1) * sloppy]; }
      const o = tgt.off, ax = tgt.x - f.face.nz * o[0], az = tgt.z + f.face.nx * o[0];
      this.aim = { x: ax, z: az, y: tgt.y + o[1], wall: { nx: f.face.nx, nz: f.face.nz } };
      this.spraying = true;
    };
    while (em.fire === f && tr.state === 'trapped' && g.clock - t0 < 400) await sleep(1000);
    s._aimHose = orig;
    rows.push({ max: Math.round(tr.max), arrive: Math.round(arrive), left: tr.state === 'lost' ? -1 : Math.round(tr.left), state: tr.state, windows: f.slots.length });
  }
  window.__trappedTime = 0;
  em.alwaysTrapped = false;
  g.outcome = null;
  return rows;
}
