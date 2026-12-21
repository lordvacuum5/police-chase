// How long a police car takes up the Carn Road, from its foot to you at the tunnel's mouth: "they're super slow ... find the actual
// optimal route for them to go up both sides of the windy road."   const m = await import('/tests/climb.js?v=' + Date.now());
// await m.climb()      // on Saltmouth, as the getaway driver; also  m.climb({ kinds: ['interceptor'], sides: ['west'], goes: 2 })
// One unit at a time, nobody else; the air support marking you, so it never goes to a search. s: seconds to within 25 m;
// kmh: the road covered over that time; slow: s under 20 km/h; off: s more than a car's width past the road's edge; fell; hits.
import { FLIGHTS, flightPoints, TUNNEL } from '/src/world/seasideplan.js';

export async function climb({ kinds = ['patrol', 'interceptor', 'unmarked', 'suv'], sides = ['west', 'east'], stars = 3, goes = 1, limit = 240 } = {}) {
  const g = window.__game, p = g.player, graph = g.graph;
  g.paused = true;
  const yield_ = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const rows = [];
  window.__climb = { rows, done: false };
  for (const side of sides) {
    const f = flightPoints(FLIGHTS[side]).points, w = side === 'west';
    // Below the first hairpin's leg, out on the approach; and the tunnel's mouth on that side.
    const lead = w ? { x: -362, z: -122 } : { x: f[f.length - 1].x + 26, z: f[f.length - 1].z - 42 };
    const foot = graph.nearestEdge(lead.x, lead.z, 60), aim = w ? f[0] : f[f.length - 1];
    let { tx, tz } = graph.pointAt(foot.edge, foot.along);
    if (tx * (aim.x - foot.x) + tz * (aim.z - foot.z) < 0) { tx = -tx; tz = -tz; }
    const top = w ? TUNNEL.a : TUNNEL.b;
    for (const kind of kinds) for (let go = 0; go < goes; go++) {
      for (const v of [...g.vehicles]) if (v !== p && v.isPolice) g.removeVehicle(v);
      g.dispatcher.units.length = 0;
      p.repair(); g.outcome = null;
      p.teleport({ x: top.x + (w ? -4 : 4), y: g.sim.heightAt(top.x, top.z) + 0.9, z: top.z }, w ? -Math.PI / 2 : Math.PI / 2);
      g.heat.value = stars + 0.05;
      g.vehicleLimit = Infinity;
      const u = g.spawnUnitAt({ x: foot.x, y: g.sim.heightAt(foot.x, foot.z) + 0.95, z: foot.z }, Math.atan2(tx, tz), kind);
      if (!u) { rows.push({ side, kind, s: 'no room' }); continue; }
      g.dispatcher.adopt(u);
      const v = u.vehicle, was = g.vehicleLimit;
      g.vehicleLimit = g.carCount();
      let t = 0, road = 0, slow = 0, off = 0, hits = 0, fell = 0, hit = v.lastImpactAt, x = v.position.x, z = v.position.z;
      const slowAt = [], trace = [];
      let full = 0, brk = 0, coast = 0;
      while (t < limit && Math.hypot(v.position.x - p.position.x, v.position.z - p.position.z) > 25) {
        g.dispatcher.markedAt = g.clock;
        g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
        t += 0.25;
        const c = v.controls;
        if (c.brake > 0.15) brk += 0.25; else if (c.throttle > 0.85) full += 0.25; else coast += 0.25;
        if (t % 1 === 0) trace.push([Math.round(v.position.x), Math.round(v.position.z), Math.round(v.speed * 3.6), Math.round(Math.min(99, (u.driver.bendCap || 99)) * 3.6), c.brake > 0.15 ? 'B' : c.throttle > 0.85 ? 'F' : '-']);
        road += Math.hypot(v.position.x - x, v.position.z - z); x = v.position.x; z = v.position.z;
        if (v.speed < 5.6) { slow += 0.25; if (slowAt.length < 12 && t % 2 === 0) slowAt.push([Math.round(x), Math.round(z)]); }
        const e = graph.nearestEdge(x, z, 30);
        if (!e || e.dist > e.edge.width * 0.5 + 2) off += 0.25;
        if (e && v.position.y < g.sim.heightAt(e.x, e.z) - 5) fell++;
        if (v.lastImpactAt !== hit) { hit = v.lastImpactAt; hits++; }
        if (t % 5 === 0) await yield_();
      }
      g.vehicleLimit = was === Infinity ? 40 : was;
      rows.push({ side, kind, s: t >= limit ? null : t, kmh: Math.round(road / t * 3.6), m: Math.round(road), slow, off, fell: fell ? 1 : 0, hits, full, brk, coast, slowAt, trace });
      await yield_();
    }
  }
  window.__climb.done = true;
  return rows;
}
