// Bumps by the fire engines and ambulances on a fire call (Responder._yield, _backOff): start a fire and count each new touch
// (Rapier contact between a responder's body and any other vehicle's, not touching the sample before) for `secs`, and how long
// they spend touching. Run once per page load: window.__oldYield = true first for the old way.
export async function rams(secs = 120) {
  const g = window.__game, em = g.emergency, w = g.world;
  em.startFire();
  em.fire.reportAt = 1;
  const was = new Set();
  let touches = 0, touching = 0;
  const kinds = {};
  const t0 = performance.now();
  // And an ambulance call every 20 s at a junction (a fixed sequence, so the two runs get the same calls).
  const nodes = g.graph.nodes.filter((n) => n && n.edges && n.edges.length > 2);
  let k = 0, nextCall = 0;
  while (performance.now() - t0 < secs * 1000) {
    await new Promise((r) => setTimeout(r, 100));
    if (performance.now() - t0 > nextCall && nodes.length) {
      nextCall += 20000;
      const n = nodes[(k++ * 37) % nodes.length];
      em.callEMS({ x: n.x, y: g.groundAt(n.x, n.z), z: n.z }, 'public', null, null);
    }
    const now = new Set();
    for (const r of [...em.ambulances, ...em.engines]) {
      const v = r.v;
      if (!v || v.removed || !v.collider || (r.state !== 'going' && r.state !== 'back')) continue;
      for (const o of g.vehicles) {
        if (o === v || !o.collider || o.removed) continue;
        const dx = o.position.x - v.position.x, dz = o.position.z - v.position.z;
        if (dx * dx + dz * dz > 225) continue;
        let t = false;
        w.contactPair(v.collider, o.collider, (m) => { if (m.numContacts() > 0) t = true; });
        if (!t) continue;
        const key = v.id + ':' + o.id;
        now.add(key);
        touching += 0.1;
        if (!was.has(key)) { touches++; const k = r.kind + '>' + (o.isPolice ? 'police' : o === g.player ? 'player' : o.isTraffic ? 'traffic' : [...em.ambulances, ...em.engines].some((q) => q.v === o) ? 'service' : 'other'); kinds[k] = (kinds[k] || 0) + 1; }
      }
    }
    was.clear(); for (const k of now) was.add(k);
  }
  return { touches, touchingS: Math.round(touching), kinds, states: [...em.ambulances, ...em.engines].map((r) => r.state) };
}
