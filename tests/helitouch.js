// Coming down in the helicopter, as a thumb on a phone does it: "the helicopter still breaks too easily when you're coming down,
// especially on the phone." From `alt` m up, full down collective, the stick held hard in one direction (all or nothing), until it
// is down. Whether it is wrecked, how fast it was coming down and across, and how far over it leant, at the moment it met the ground.
//   On a helicopter day: sessionStorage pc.dailytest = '2026-11-27' (Air Rescue, Haldon), then
//   const m = await import('/tests/helitouch.js');  await m.heliTouch()      // window.__ht
export async function heliTouch(opts = {}) {
  for (let i = 0; i < 600 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 100));
  const g = window.__game, p = g.player;
  if (!p.isAircraft) return (window.__ht = { error: 'not a helicopter' });
  g.paused = true;
  const out = window.__ht = { cases: [] };
  // [m up, m/s forward, stick, s it is held (then let go), collective]
  const cases = opts.cases || [
    [15, 15, { pitch: 0.5 }, 99, -1], [15, 0, { pitch: 1 }, 1.0, -1], [8, 20, { pitch: 0.3 }, 99, -0.5], [20, 0, { roll: 0.7 }, 99, -1],
    [12, 10, { pitch: 0.7, roll: 0.4 }, 99, -1], [25, 25, { pitch: 0.4 }, 99, -1], [6, 8, { pitch: 1 }, 99, -1], [15, 0, { pitch: -0.6 }, 99, -1],
  ];
  for (const [alt, fwd, stick, hold, coll] of cases) {
    // Up and flying, level, still, over open ground near where it is.
    const x = p.position.x + 40, z = p.position.z + 40;
    p.disabled = false; p.partsOff = false; p.sliding = false; p.engineOff = false; p.damage = 0;
    if (p.repair) p.repair();
    p.fuel = 1e6;
    p.position.set(x, p.groundY + alt, z);
    const h = Math.atan2(p.forward ? p.forward.x : 0, p.forward ? p.forward.z : 1);
    p.linvel.set(Math.sin(h) * fwd, 0, Math.cos(h) * fwd);
    p.pitch = 0; p.roll = 0; p.pitchRate = 0; p.rollRate = 0;
    p.onGround = false;
    p.spin = 1; p.collective = 0.6;
    let met = null, wrecks = 0;
    const wreck = p.wreck.bind(p);
    let why = null;
    p.wreck = () => { wrecks++; if (!why) why = { by: (new Error().stack.split('\n')[2] || '').trim().slice(0, 90), alt: +p.radarAlt.toFixed(1), met: !!met }; wreck(); };
    const meet = p._meetGround.bind(p);
    p._meetGround = () => {
      const up = new (window.__modules.THREE.Vector3)(0, 1, 0).applyQuaternion(p.quaternion);
      if (!met) met = { down: +(-p.linvel.y).toFixed(1), across: +Math.hypot(p.linvel.x, p.linvel.z).toFixed(1), lean: Math.round(Math.acos(Math.min(1, up.y)) * 180 / Math.PI) };
      meet();
    };
    // An aircraft reads the input itself (Game._update), not forceControls.
    const sample = g.input.sampleAir;
    let now = { collective: coll, pitch: stick.pitch || 0, roll: stick.roll || 0, yaw: 0 };
    g.input.sampleAir = () => now;
    for (let i = 0; i < 60 * 12 && !met; i++) {
      if (i === Math.round(hold * 60)) now = { collective: coll, pitch: 0, roll: 0, yaw: 0 };
      // Flying, as it would be: the rig's start in mid-air leaves the engine as it was on the ground.
      p.engineOff = false;
      g.stepHeadless(1 / 60);
    }
    now = { collective: -1, pitch: 0, roll: 0, yaw: 0 };
    for (let i = 0; i < 60 * 2; i++) g.stepHeadless(1 / 60);
    g.input.sampleAir = sample;
    p._meetGround = meet;
    p.wreck = wreck;
    out.cases.push({ alt, fwd, stick, hold, met, wrecked: wrecks > 0, why });
  }
  out.wrecked = out.cases.filter((c) => c.wrecked).length;
  out.done = true;
  return out;
}
