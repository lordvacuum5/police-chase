// The emergency services, timed (game/emergency.js).
//
//   const m = await import('/tests/emergency.js');
//   m.fire({ x, z }, big)   // a fire there; the engines sent at once. m.log() for what has happened since.
//   m.ems(distance)         // the ambulance sent to a road node about that far from the hospital.
//
// Each logs every 5 s: clock, squares caught, squares burning, each engine's state and distance, the frame rate.
const out = [];
let timer = null;

export function log() { return out.join(' | '); }

function watch(fn) {
  out.length = 0;
  clearInterval(timer);
  timer = setInterval(() => out.push(fn()), 5000);
}

export function fire(site, big = false) {
  const g = window.__game, e = g.emergency;
  if (e.fire) e.fire.cells.clear();
  e.fire = null;
  e.startFire(site, big);
  e.fire.reportAt = 1;
  watch(() => {
    const f = e.fire;
    const burning = f ? [...f.cells.values()].filter((c) => c.burning).length : 0;
    const eng = e.engines.map((x) => `${x.state}${x.spraying ? '*' : ''}:${Math.round(Math.hypot(x.v.position.x - site.x, x.v.position.z - site.z))}`).join(',');
    return `${Math.round(g.clock)} ${f ? f.cells.size : 'out'} ${burning} ${eng} ${Math.round(g.fps || 0)}fps`;
  });
  return { size: e.fire.size, fromStation: Math.round(Math.hypot(site.x - e.station.site.cx, site.z - e.station.site.cz)) };
}

export function ems(distance = 220) {
  const g = window.__game, a = g.emergency.ambulance, h = a.home;
  const n = g.graph.nodes.find((n) => Math.abs(Math.hypot(n.x - h.x, n.z - h.z) - distance) < 40);
  g.emergency.callEMS({ x: n.x, y: 0, z: n.z }, 'public', null);
  watch(() => `${Math.round(g.clock)} ${a.state} ${Math.round(Math.hypot(a.v.position.x - n.x, a.v.position.z - n.z))} ${Math.round(Math.hypot(a.v.position.x - h.x, a.v.position.z - h.z))}`);
  return [Math.round(n.x), Math.round(n.z)];
}
