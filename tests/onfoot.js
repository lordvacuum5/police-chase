// Officers on foot: only on the mountain, only under 20 mph. "It activated when I went through there ... it's just some hills, right?
// With loads of trees on."  const m = await import('/tests/onfoot.js');  m.onFoot()     // on Saltmouth, running
// Looks for off-road places, and asks Cornered whether each is out of reach: how many on the Black Carn, how many off it.
export function onFoot() {
  const G = window.__game, p = G.player, at = { position: { x: 0, y: 0, z: 0 } }, C = G.cornered, map = G.world.__map, H = G.sim.heightAt;
  G.paused = true;
  const out = {};
  for (const [name, old] of [['old', true], ['now', false]]) {
    window.__oldCornered = old;
    const n = { onCarn: 0, offCarn: 0, offCarnWooded: 0 };
    for (let x = -1400; x <= 1400; x += 40) {
      for (let z = -1400; z <= 700; z += 40) {
        const y = H(x, z) + 0.6;
        if (map.waterAt && typeof map.waterAt(x, z) === "number") continue;
        Object.assign(at.position, { x, y, z });
        G.player = at;
        if (!C.unreachable()) continue;
        if (map.mountainAt(x, z)) n.onCarn++; else { n.offCarn++; if (map.forestAt && map.forestAt(x, z) > 0.5) n.offCarnWooded++; }
      }
    }
    out[name] = n;
  }
  window.__oldCornered = false;
  G.player = p;
  return out;
}
