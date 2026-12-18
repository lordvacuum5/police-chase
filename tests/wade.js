// How much the water holds a car back: driven from the beach into the sea at Saltmouth (or any map's water) at `kph`, its speed each
// half second after the front wheels are wet, and when its engine floods.
//
// "The water shouldn't slow you down so much. Like when you're a fire engine or a car ... That's too much friction."
//
//   const w = await import('/tests/wade.js?v=' + Date.now());  w.wade({ kph: 50, kind: 'runner' })    // window.__wadeDrag to try others
export function wade({ kph = 50, kind = null, x = -820, secs = 4 } = {}) {
  const g = window.__game, at = g.world.__map && g.world.__map.waterAt, H = (a, b) => g.sim.heightAt(a, b);
  if (!at) return 'no water on this map';
  // Up the beach from the water's edge at x: 30 m short of where the sea starts, facing it.
  let z = 0;
  for (let k = -400; k < 900; k += 1) if (at(x, k) !== null && H(x, k) < at(x, k)) { z = k; break; }
  if (g.outcome) { g.restart(); g.stepHeadless(0.5, { throttle: 0, brake: 1, steer: 0 }); }
  if (g.heat) g.heat.value = 0;
  const v = g.player;
  if (kind && kind !== v.specKey) return 'start as ' + kind;
  // From rest 70 m short, driven up to `kph` and held there (a brake-held start leaves it in reverse, so not setVelocity).
  v.teleport({ x, y: H(x, z - 70) + 1, z: z - 70 }, 0);
  g.stepHeadless(1, { throttle: 0, brake: 1, steer: 0 });
  v.repair && v.repair();
  v.flood = 0;
  const want = kph / 3.6, rows = [];
  let wetAt = null;
  for (let t = 0; t < 30; t += 0.1) {
    const sp = v.speed;
    // Holding the speed on the beach; once wet, the throttle the driver had there, so the water's hold shows.
    const thr = wetAt === null ? (sp < want ? Math.min(1, (want - sp) * 0.5 + 0.25) : 0.2) : 1;
    g.stepHeadless(0.1, { throttle: thr, brake: 0, steer: 0 });
    if (v.wet && wetAt === null) wetAt = t;
    if (wetAt !== null && Math.abs(((t - wetAt) + 1e-6) % 0.5) < 0.05) rows.push([+(t - wetAt).toFixed(1), Math.round(v.speed * 3.6), +(v.flooded || 0).toFixed(2), +(v.flood || 0).toFixed(2)]);
    if (wetAt !== null && t - wetAt > secs) break;
    if (g.outcome) { rows.push(['outcome', g.outcome]); break; }
  }
  return { drag: window.__wadeDrag === undefined ? 'default' : window.__wadeDrag, kph, water: z, rows };
}
