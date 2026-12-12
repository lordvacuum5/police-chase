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

/**
 * One responder to a road node `distance` m from home (ambulance: 'ambulance'; an engine: 'fireengine'), as an EMS call is. Samples
 * every 0.1 s: sliding (sideways speed over 2.5 m/s), off the road (more than 2 m past its edge). m.log() then gives the totals.
 */
export async function drive(kind = 'fireengine', distance = 600, seed = 1, old = false) {
  const g = window.__game, em = g.emergency;
  const r = kind === 'ambulance' ? em.ambulance : em.engines[0];
  // `old`: driven as before (traffic's driver, its lane, tight corners, no top speed of its own). Reload between the two.
  const { Driver, SKILL } = await import('/src/ai/driver.js');
  r.oldDrive = old;
  r.driver = new Driver(r.v, old ? SKILL.regular : SKILL.advanced);
  const h = r.home;
  const nodes = g.graph.nodes.filter((n) => n.edges.length && Math.abs(Math.hypot(n.x - h.x, n.z - h.z) - distance) < 60);
  const n = nodes[(seed * 7919) % nodes.length];
  r.send({ x: n.x, z: n.z }, 3);
  const st = { slide: 0, off: 0, t: 0, there: null, home: null, unstuck: 0, trace: [] };
  window.__driveSt = st;
  const t0 = g.clock;
  let lastTrace = -2, lastPut = 0;
  out.length = 0;
  clearInterval(timer);
  timer = setInterval(() => {
    const v = r.v;
    const dtv = (g.clock - t0) - st.t;
    st.t = g.clock - t0;
    const side = Math.abs(v.linvel.x * v.forward.z - v.linvel.z * v.forward.x);
    if (side > 2.5) st.slide += dtv;
    if (st.t - lastTrace >= 2 || (r.unstuck || 0) !== lastPut) {
      st.trace.push(`${Math.round(st.t)}:${Math.round(v.position.x)},${Math.round(v.position.z)}${r.driver.reverseTimer > 0 ? 'R' : ''}${(r.unstuck || 0) !== lastPut ? '*' : ''}`);
      lastTrace = st.t; lastPut = r.unstuck || 0;
    }
    const s = g.graph.nearestEdge(v.position.x, v.position.z, 60);
    if (!s || s.dist > s.edge.width * 0.5 + 2) st.off += dtv;
    if (st.there === null && r.state === 'there') st.there = +st.t.toFixed(1);
    if (st.home === null && st.there !== null && r.state === 'home') st.home = +st.t.toFixed(1);
    st.unstuck = r.unstuck || 0;
    out[0] = `${kind} to ${Math.round(n.x)},${Math.round(n.z)}: there ${st.there}s, home ${st.home}s, sliding ${st.slide.toFixed(1)}s, off road ${st.off.toFixed(1)}s, put back ${st.unstuck}, ${r.state}`;
    if (st.home !== null) clearInterval(timer);
  }, 100);
  return [Math.round(n.x), Math.round(n.z)];
}

/**
 * The Wexbury corner the fire engine got stuck on (Albion Road / Chapel Street, a turn of about 135 degrees): engine 0 put 90 m before
 * it, heading in, sent to (547, 416). `corner` is the route's corner cut (window.__callCorner). Says after 25 s how far it got.
 */
export async function corner(corner = 30) {
  const g = window.__game, r = g.emergency.engines[0];
  window.__callCorner = corner;
  r.v.teleport({ x: 197, y: g.groundAt(197, 226) + 1.2, z: 226 }, Math.atan2(145 - 197, 260 - 226));
  r.state = 'home';
  r.driver.setPath([]);
  r.unstuck = 0;
  r.send({ x: 547, z: 416 }, 3);
  r.delay = 0;
  const t0 = performance.now(), tr = [];
  while (performance.now() - t0 < 25000) {
    await new Promise((res) => setTimeout(res, 1000));
    tr.push(`${Math.round(r.v.position.x)},${Math.round(r.v.position.z)}`);
  }
  return `corner ${corner}: after 25 s at ${tr[tr.length - 1]}, put back ${r.unstuck || 0} | ${tr.join(' ')}`;
}

/**
 * A fire by a road, `from` m or more from you, reported at once: the cordon either side (Emergency._planCordon) and whether its cars
 * pull aside for the engines. m.log() every 5 s: cordons built, each car's state and distance from its block spot, engines.
 */
export function cordon(from = 300) {
  const g = window.__game, em = g.emergency, p = g.player.position;
  let at = null;
  for (const e of g.graph.edges) {
    if (e.dead || e.cut || e.kind === 'alley' || e.kind === 'track' || e.width < 6 || e.length < 160) continue;
    const m = g.graph.pointAt(e, e.length / 2);
    if (Math.hypot(m.x - p.x, m.z - p.z) < from) continue;
    const ox = -m.tz * (e.width / 2 + 9), oz = m.tx * (e.width / 2 + 9);
    at = { x: m.x + ox, z: m.z + oz };
    break;
  }
  if (!at) return 'no site';
  em.fire = null;
  em.startFire(at, true);
  em.fire.reportAt = 0.5;
  watch(() => `${Math.round(g.clock)} plan ${em.cordonPlan.length} built ${em.cordons.length}: ${em.cordons.map((k) => `${k.state}:${Math.round(Math.hypot(k.v.position.x - k.block.x, k.v.position.z - k.block.z))}`).join(',')} | ${em.engines.map((e) => e.state + ':' + Math.round(Math.hypot(e.v.position.x - at.x, e.v.position.z - at.z))).join(',')} | burning ${em.fire ? [...em.fire.cells.values()].filter((c) => c.burning).length : 'out'}`);
  return [Math.round(at.x), Math.round(at.z)];
}

/**
 * A hurt driver, staged: a traffic car put down on a quiet road (no traffic within 200 m, no police within 250 m), your car against its
 * back bumper, and a hit of 20 m/s on both at the same moment (what Emergency._watchHits and Crashes._carHit read). You then leave
 * (teleported 200 m off, out of sight): a hit and run. `witness`: a second traffic car parked 40 m off with a line to it. Without one,
 * a car is sent past it `passerAt` s in. m.log() every 2 s: the scene's phase, the call waiting, the car's injured / reported / treated,
 * the ambulance, and the radio lines said (keys).
 */
export async function hurt(witness = false, passerAt = 30) {
  const g = window.__game, em = g.emergency, gr = g.graph, p = g.player;
  const far = (x, z, list, d) => list.every((o) => Math.hypot(o.position.x - x, o.position.z - z) > d);
  const traffic = g.traffic.cars.map((c) => c.v), police = g.dispatcher.units.map((u) => u.vehicle).filter(Boolean);
  let site = null;
  for (const e of gr.edges) {
    if (e.dead || e.cut || e.kind === 'alley' || e.kind === 'track' || e.width < 8 || e.length < 220) continue;
    const m = gr.pointAt(e, e.length / 2);
    if (far(m.x, m.z, traffic, 200) && far(m.x, m.z, police, 250) && Math.hypot(m.x - em.ambulance.home.x, m.z - em.ambulance.home.z) > 300) { site = { e, m }; break; }
  }
  if (!site) return 'no quiet road';
  const { e, m } = site;
  const heading = Math.atan2(m.tx, m.tz);
  const side = 2.2, sx = -m.tz * side, sz = m.tx * side;
  const at = { x: m.x + sx, z: m.z + sz };
  // You first, so the traffic near you wakes; then the car you hit, 5.2 m ahead of your middle.
  p.teleport({ x: at.x - m.tx * 5.2, y: g.groundAt(at.x, at.z) + 1.2, z: at.z - m.tz * 5.2 }, heading);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  // Traffic near where you were is let go, and a car put down before it knows you have moved is taken straight back.
  await new Promise((r) => setTimeout(r, 2500));
  const c = g.traffic.place({ x: at.x, y: g.groundAt(at.x, at.z) + 1, z: at.z }, heading, 'hatchback');
  if (!c) return 'could not place';
  c.v.setVelocity({ x: 0, y: 0, z: 0 });
  // Held on its brake until it is hit (Traffic: `taking`, as when a car is being stolen), so it is where it was put.
  c.taking = true;
  let wit = null;
  if (witness) {
    const wx = m.x - sx + m.tx * 40, wz = m.z - sz + m.tz * 40;
    wit = g.traffic.place({ x: wx, y: g.groundAt(wx, wz) + 1, z: wz }, heading + Math.PI, 'estate');
    if (wit) wit.v.setVelocity({ x: 0, y: 0, z: 0 });
  }
  const said = [];
  if (!g.__sayHooked) {
    const say = g.say.bind(g);
    g.say = (key, ...rest) => { (window.__said || []).push(`${Math.round(g.clock)}:${key}`); return say(key, ...rest); };
    g.__sayHooked = true;
  }
  window.__said = said;
  const t0 = g.clock;
  const st = { hit: false, left: false, passer: null, cars: () => g.traffic.cars.includes(c) && g.vehicles.includes(c.v) };
  out.length = 0;
  clearInterval(timer);
  timer = setInterval(() => {
    const t = g.clock - t0, v = c.v;
    if (!st.hit && t > 1.5) {
      st.hit = true;
      // Against its back bumper, as it was hit.
      p.teleport({ x: v.position.x - v.forward.x * 4.9, y: v.position.y + 0.3, z: v.position.z - v.forward.z * 4.9 }, Math.atan2(v.forward.x, v.forward.z));
      p.setVelocity({ x: 0, y: 0, z: 0 });
      st.gap = +(Math.hypot(p.position.x - v.position.x, p.position.z - v.position.z) - (v.spec.dims.l + p.spec.dims.l) / 2).toFixed(2);
      const now = performance.now();
      c.taking = false;
      v.lastHit = { x: 0, y: 0, z: 1, dv: 20, ground: false, edge: false, at: now };
      p.lastHit = { x: 0, y: 0, z: -1, dv: 20, ground: false, edge: false, at: now };
      st.witnessed = em._witness({ x: v.position.x, z: v.position.z }, v);
    }
    if (st.hit && !st.left && t > 5) {
      st.left = true;
      const ax = m.x - m.tz * 200, az = m.z + m.tx * 200;
      p.teleport({ x: ax, y: g.groundAt(ax, az) + 1.2, z: az }, 0);
      p.setVelocity({ x: 0, y: 0, z: 0 });
    }
    if (!witness && !st.passer && t > passerAt) {
      // A car down the same road, through the scene.
      const pts = [];
      const start = Math.max(4, e.length / 2 - 90);
      for (let a = start; a < Math.min(e.length - 2, e.length / 2 + 120); a += 4) { const q = gr.pointAt(e, a); pts.push({ x: q.x + m.tz * 2.2, z: q.z - m.tx * 2.2 }); }
      const q0 = pts[0], q1 = pts[1];
      st.passer = g.traffic.place({ x: q0.x, y: g.groundAt(q0.x, q0.z) + 1, z: q0.z }, Math.atan2(q1.x - q0.x, q1.z - q0.z), 'estate') || 'failed';
      if (st.passer !== 'failed') { st.passer.driver.setPath(pts); st.passerT = Math.round(t); }
    }
    const s = g.crashes.scenes.find((x) => x.v === v);
    const call = em.pending.find((x) => x.v === v);
    const a = em.ambulance;
    const pd = st.passer && st.passer !== 'failed' ? Math.round(Math.hypot(st.passer.v.position.x - v.position.x, st.passer.v.position.z - v.position.z)) : '-';
    const u = s && s.unit && s.unit.vehicle;
    if (Math.round(t) % 3 !== 0 && out.length) return;
    out.push(`${Math.round(t)} scene:${s ? s.phase : 'none'} call:${call ? (call.passer ? 'waiting-passer' : call.t.toFixed(0)) : '-'} inj:${v.injured ? 1 : 0} rep:${v.emsReported ? 1 : 0} tr:${v.treated ? 1 : 0} car:${Math.round(v.speed * 3.6)}km/h crash:${c.crash ? 1 : 0} amb:${a.state}:${Math.round(Math.hypot(a.v.position.x - v.position.x, a.v.position.z - v.position.z))} unit:${u ? Math.round(Math.hypot(u.position.x - v.position.x, u.position.z - v.position.z)) + (u.onCall ? 'L' : '') : '-'} passer:${pd}`);
    if (out.length > 200) out.shift();
  }, 1000);
  window.__hurt = { c, st, said, site: [Math.round(at.x), Math.round(at.z)] };
  return [Math.round(at.x), Math.round(at.z), e.kind];
}
