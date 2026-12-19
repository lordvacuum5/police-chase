// Ashfield's river in a boat (world/citygen.js, world/cityport.js). In the browser console, on the city:
//
//   const r = await import('/tests/river.js');
//   r.clearance()              every bridge over the water: the air under it at the middle and 20 m off it, against the boats' height
//   await r.length(kind, side) the boat of `kind` down the whole river and back, `side` m off its middle: how long, where it stuck, what it hit,
//                              the camera's lowest roof and whether it was ever in or over a deck
//   await r.ashore(kind)       flat out at the bank in twenty places: how far from the water it gets, and whether it can back off
//   await r.wedged(star)      each boat hard up the bank and rocked back and forth 40 s (wanted, 90), as somebody would: off it, offered the way back, or
//                              (wanted, `star`) caught. `left` is those with none of the three
//   await r.landing()          the car from Third Street down Dock Road, the quay, the ramp, along the stage to a boat, F
//   await r.chase(secs)        wanted, afloat, up the river: does the police boat come, stay on the water and catch you stopped
//
// Runs on the clock's own time, in slices, so a hidden tab's 45 s limit does not stop it: read window.__river.

import { driveTo, pressF } from './boats.js';

const g = () => window.__game;
const map = () => g().world.__map;
const nap = () => new Promise((r) => setTimeout(r, 0));
const IDLE = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };

export function clearance() {
  const m = map(), out = [];
  for (let i = 0; i < m.waterLine.length - 1; i++) {
    for (let t = 0; t < 1; t += 0.05) {
      const a = m.waterLine[i], b = m.waterLine[i + 1], x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = m.deckAt(x, z);
      if (y === -Infinity) continue;
      const last = out[out.length - 1], air = y - m.deckUnder - m.waterAt(x, z);
      const at20 = Math.min(...[-20, 20].map((s) => { const q = m.deckAt(x + s, z); return q === -Infinity ? 99 : q - m.deckUnder - m.waterAt(x, z); }));
      if (last && z - last.to < 4) { last.to = z; last.air = Math.min(last.air, air); last.at20 = Math.min(last.at20, at20); } else out.push({ from: z, to: z, air, at20 });
    }
  }
  return out.map((o) => [Math.round(o.from), Math.round(o.to), +o.air.toFixed(2), +o.at20.toFixed(2)]);
}

/** Into the boat of `kind`, wherever you are. */
export function into(kind = 'speedboat') {
  const G = g(), v = G.boats.boats.find((b) => b.isBoat === kind && !b.removed);
  if (!v) return null;
  if (G.player !== v) {
    if (!G.player.isBoat && G.steal && G.steal._leave) G.steal._leave(G.player);
    G.steal.left = G.steal.left.filter((x) => x !== v);
    v._boarded = true;
    G.player = v;
    if (G.camera3.snapTo) G.camera3.snapTo(v);
  }
  return v;
}

/** The river's middle `side` m over, from its first point to its last and back. */
function course(side, from, to) {
  const L = map().waterLine, out = [], d = from < to ? 1 : -1;
  for (let i = from; i !== to + d; i += d) {
    const a = L[Math.max(0, i - 1)], b = L[Math.min(L.length - 1, i + 1)], k = (b.x - a.x) / (b.z - a.z), l = Math.hypot(1, k);
    out.push({ x: L[i].x + side / l, z: L[i].z - side * k / l });
  }
  return out;
}

export async function length(kind = 'speedboat', side = 0, throttle = 1) {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { kind, side, done: false, secs: 0, top: 0, stuck: [], hits: [], cam: { min: 99, inDeck: 0, above: 0, under: 0 }, aground: 0 });
  G.paused = true;
  if (G.outcome) G.restart();
  const v = into(kind), start = Date.now();
  let dmg = v.damage || 0, still = 0, back = 0;
  const legs = [...course(side, Math.max(0, L.findIndex((p) => p.z > v.position.z) - 1), 0), ...course(side, 0, L.length - 1), ...course(side, L.length - 1, 0)];
  let i = 0;
  while (i < legs.length && out.secs < 600) {
    const q = legs[i], dx = q.x - v.position.x, dz = q.z - v.position.z;
    if (Math.hypot(dx, dz) < 16 || (i + 1 < legs.length && (legs[i + 1].x - v.position.x) * dx + (legs[i + 1].z - v.position.z) * dz < 0)) { i++; continue; }
    let err = Math.atan2(dx, dz) - Math.atan2(v.forward.x, v.forward.z);
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    G.heat.value = 0;
    // As somebody steers it: off the throttle for a bend, and back off the bank when it is on it.
    if (back > 0) back -= 0.1;
    const ab = Math.abs(err);
    G.stepHeadless(0.1, back > 0 ? { throttle: 0, brake: 1, steer: 0, handbrake: 0 } : { throttle: ab > 1 ? 0.35 : ab > 0.4 ? 0.6 : throttle, brake: 0, steer: Math.max(-1, Math.min(1, err * 2)), handbrake: 0 });
    out.secs += 0.1;
    const sp = v.speed || 0;
    out.top = Math.max(out.top, sp);
    if ((v.boatAground || 0) > 0) out.aground += 0.1;
    still = sp < 1.5 ? still + 0.1 : 0;
    if (back <= 0 && still > 2) { out.stuck.push([i, Math.round(v.position.x), Math.round(v.position.z)]); back = 4; still = 0; if (out.stuck.length > 12) break; }
    if ((v.damage || 0) > dmg + 0.002) { out.hits.push([Math.round(v.position.x), Math.round(v.position.z), +((v.damage || 0) - dmg).toFixed(3)]); dmg = v.damage || 0; }
    const c = G.camera.position, deck = m.deckAt(c.x, c.z);
    if (deck > -Infinity && m.bedAt(c.x, c.z) < deck - 1) {
      const under = deck - m.deckUnder - c.y;
      out.cam.min = Math.min(out.cam.min, under);
      if (under < 0.1) { if (c.y > deck) out.cam.above++; else out.cam.inDeck++; } else out.cam.under++;
    }
    if (Date.now() - start > 1000 && Math.round(out.secs * 10) % 5 === 0) await nap();
  }
  out.leg = [i, legs.length];
  out.done = true;
  return out;
}

/** How much room each boat needs to turn round, flat out and at a third: the width of its track, m, on the open middle of the river. */
export async function turning() {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { done: false });
  G.paused = true;
  if (G.outcome) G.restart();
  for (const kind of ['speedboat', 'launch', 'police', 'fire']) {
    for (const th of [1, 0.35]) {
      const v = into(kind), p = L[Math.round(L.length * 0.62)], q = L[Math.round(L.length * 0.62) + 1], yaw = Math.atan2(q.x - p.x, q.z - p.z);
      const nx = Math.cos(yaw), nz = -Math.sin(yaw);
      v.teleport({ x: p.x - nx * 18, y: m.waterAt(p.x, p.z) + 0.4, z: p.z - nz * 18 }, yaw);
      v.setVelocity({ x: 0, y: 0, z: 0 });
      G.heat.value = 0;
      for (let t = 0; t < 3; t += 0.1) G.stepHeadless(0.1, { ...IDLE, throttle: th });
      let lo = Infinity, hi = -Infinity, secs = 0, turned = 0, last = Math.atan2(v.forward.x, v.forward.z);
      for (; secs < 30 && turned < Math.PI; secs += 0.1) {
        G.stepHeadless(0.1, { ...IDLE, throttle: th, steer: 1 });
        const a = Math.atan2(v.forward.x, v.forward.z);
        let d = a - last;
        if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
        turned += Math.abs(d); last = a;
        const ac = (v.position.x - p.x) * nx + (v.position.z - p.z) * nz;
        lo = Math.min(lo, ac); hi = Math.max(hi, ac);
      }
      out[`${kind} ${th}`] = [+(hi - lo).toFixed(1), +secs.toFixed(1), v.boatAground > 0 ? 'aground' : 'afloat'];
      await nap();
    }
  }
  out.done = true;
  return out;
}

/** Flat out into everything that stands in the river: how high the boat rides up, whether it stays upright, and whether it backs off. */
export async function ram(kinds = ['speedboat', 'launch', 'police', 'fire']) {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { done: false, rows: [] });
  G.paused = true;
  if (G.outcome) G.restart();
  const at = (z) => L.reduce((a, b) => (Math.abs(b.z - z) < Math.abs(a.z - z) ? b : a));
  const pier = m.waterLine.length ? { z: -541 } : null;
  // What, where from (z, m off the middle), and which way it points.
  const cases = [['ship side', -1012, -14, (p) => Math.PI / 2], ['ship bow', -900, 12, null, -1012], ['quay', -960, 0, () => Math.PI / 2], ['stage', -880, -10, () => Math.PI / 2], ['moored boats', -820, 18, null, -900], ['pier', -600, 20, null, pier.z], ['south end', -1100, 0, null, -1300], ['north end', 1100, 0, null, 1300]];
  for (const kind of kinds) {
    for (const [name, z, side, yawOf, toZ] of cases) {
      const v = into(kind), p = at(z), q = toZ ? at(toZ) : null;
      const from = { x: p.x + side, z: p.z }, yaw = yawOf ? yawOf(p) : Math.atan2(q.x + side - from.x, (Math.abs(toZ) > 1200 ? toZ : q.z) - from.z);
      v.teleport({ x: from.x, y: m.waterAt(p.x, p.z) + 0.4, z: from.z }, yaw);
      v.setVelocity({ x: 0, y: 0, z: 0 });
      if (v.repair) v.repair();
      if (G.outcome) G.outcome = null;
      let hi = 0, up = 1, hit = 0;
      for (let t = 0; t < 12; t += 0.1) { G.heat.value = 0; G.stepHeadless(0.1, { ...IDLE, throttle: 1 }); hi = Math.max(hi, v.position.y - m.waterAt(p.x, p.z)); up = Math.min(up, v.up.y); hit = Math.max(hit, v.damage || 0); }
      const a = { x: v.position.x, z: v.position.z };
      for (let t = 0; t < 8; t += 0.1) { G.heat.value = 0; G.stepHeadless(0.1, { ...IDLE, brake: 1 }); }
      out.rows.push([kind, name, 'high', +hi.toFixed(1), 'upright', +up.toFixed(2), 'damage', +hit.toFixed(2), 'at', Math.round(a.x), Math.round(a.z), 'back', +Math.hypot(v.position.x - a.x, v.position.z - a.z).toFixed(0), v.disabled ? 'wrecked' : '']);
      await nap();
    }
  }
  out.done = true;
  return out;
}

export async function ashore(kind = 'speedboat') {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { kind, done: false, rows: [], worst: 0, stayed: 0 });
  G.paused = true;
  if (G.outcome) G.restart();
  const v = into(kind);
  for (let n = 0; n < 20; n++) {
    const i = Math.round(4 + (n / 19) * (L.length - 9)), p = L[i], s = n % 2 ? 1 : -1, yaw = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    v.teleport({ x: p.x - s * 14, y: m.waterAt(p.x, p.z) + 0.4, z: p.z }, yaw);
    v.setVelocity({ x: 0, y: 0, z: 0 });
    if (v.repair) v.repair();
    let far = 0;
    for (let t = 0; t < 7; t += 0.1) G.stepHeadless(0.1, { ...IDLE, throttle: 1 });
    const water = m.waterAt(v.position.x, v.position.z);
    for (let d = 0; d < 40; d++) { const x = v.position.x - s * d; if (m.waterAt(x, v.position.z) !== null && m.bedAt(x, v.position.z) < m.waterAt(x, v.position.z)) { far = d; break; } }
    const y = v.position.y, wet = v.boatWet;
    for (let t = 0; t < 6; t += 0.1) G.stepHeadless(0.1, { ...IDLE, brake: 1 });
    const off = (v.boatWet || 0) >= 3;
    if (!off) out.stayed++;
    out.worst = Math.max(out.worst, far);
    out.rows.push([Math.round(p.z), s, far, +(y - (water ?? 0)).toFixed(1), wet, off ? 'off' : 'stayed']);
    await nap();
  }
  out.done = true;
  return out;
}

export async function wedged(star = 0, spots = [-860, -640, -250, 100, 300, 400, 700]) {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { star, done: false, rows: [], left: 0 });
  G.paused = true;
  for (const kind of star ? ['speedboat', 'launch'] : ['speedboat', 'launch', 'police', 'fire']) {
    for (const z of spots) {
      if (G.outcome) { G.restart(); G.stepHeadless(1, IDLE); }
      const v = into(kind), c = L[L.findIndex((p) => p.z > z)];
      v.teleport({ x: c.x, y: m.waterAt(c.x, c.z) + 0.4, z: c.z }, Math.PI / 2);
      if (v.repair) v.repair();
      v.setVelocity({ x: 16, y: 0, z: 0 });
      G.heat.value = star;
      G.stepHeadless(6, { ...IDLE, throttle: 1 });
      const x = v.position.x, zz = v.position.z, wet = v.boatWet;
      let offer = null, off = null, caught = null;
      for (let t = 0; t < (star ? 90 : 40) && offer === null && off === null && caught === null; t++) {
        G.heat.value = star ? Math.max(star, G.heat.value) : 0;
        G.stepHeadless(1, t % 12 < 8 ? { ...IDLE, brake: 1, steer: Math.sin(t) } : { ...IDLE, throttle: 1, steer: Math.sin(t) });
        if (G.outcome) caught = t; else if (G.boats.offer) offer = t; else if (Math.hypot(v.position.x - x, v.position.z - zz) > 8) off = t;
        await nap();
      }
      if (offer === null && off === null && caught === null) out.left++;
      out.rows.push([kind, z, wet, off !== null ? `off ${off}` : offer !== null ? `offered ${offer}` : caught !== null ? `${G.outcome} ${caught}` : 'LEFT']);
      if (offer !== null) { const h = v.home; G.boats.respawn(); G.stepHeadless(1, IDLE); if (Math.hypot(v.position.x - h.x, v.position.z - h.z) > 3 || v.boatWet < 4) out.rows[out.rows.length - 1].push('NOT HOME'); }
    }
  }
  out.done = true;
  return out;
}

export async function landing() {
  const G = g(), m = map(), out = (window.__river = { done: false });
  G.paused = true;
  if (G.outcome) G.restart();
  const L = m.graph.edges.filter((e) => e.dock && !e.dead).sort((a, b) => b.length - a.length)[0], p = G.player;
  const pts = L.points[0].z > L.points[L.points.length - 1].z ? L.points : L.points.slice().reverse();
  p.teleport({ x: pts[2].x, y: m.heightAt(pts[2].x, pts[2].z) + 1, z: pts[2].z }, Math.atan2(pts[4].x - pts[2].x, pts[4].z - pts[2].z));
  p.setVelocity({ x: 0, y: 0, z: 0 });
  G.stepHeadless(0.5, IDLE);
  const at = (z, d) => { const i = m.waterLine.findIndex((q) => q.z > z), a = m.waterLine[i - 1], b = m.waterLine[i], t = (z - a.z) / (b.z - a.z), k = (b.x - a.x) / (b.z - a.z), l = Math.hypot(1, k); return { x: a.x + (b.x - a.x) * t + d / l, z: z - d * k / l }; };
  const steps = [['road', 57, -790, 30], ['quay', 38, -803, 18], ['head', 29, -806, 12], ['ramp', 29, -830, 15], ['stage', 29, -852, 12]];
  for (const [name, d, z, kph] of steps) { const q = at(z, d); out[name] = driveTo(q.x, q.z, { kph, near: 3, secs: 25 }); await nap(); }
  const b = G.boats.boats.reduce((o, v) => { const d = Math.hypot(v.position.x - p.position.x, v.position.z - p.position.z); return !o || d < o.d ? { v, d } : o; }, null);
  out.nearest = [b.v.isBoat, +b.d.toFixed(1)];
  out.dry = [!p.wet, p.flood || 0, p.damage || 0];
  pressF(1.5);
  G.stepHeadless(3, IDLE);
  out.f = G.player.isBoat || 'still in the car';
  out.done = true;
  return out;
}

export async function chase(secs = 90, kind = 'speedboat') {
  const G = g(), m = map(), L = m.waterLine, out = (window.__river = { done: false, rows: [], came: null, dry: 0, outcome: null });
  G.paused = true;
  if (G.outcome) G.restart();
  const v = into(kind);
  const drown = G._takeOut.bind(G);
  out.drowned = 0;
  G._takeOut = (o, s) => { if (o.isPolice) out.drowned++; drown(o, s); };
  let i = L.findIndex((p) => p.z > v.position.z), dir = 1;
  for (let t = 0; t < secs && !G.outcome; t += 0.1) {
    G.heat.value = Math.max(G.heat.value, 3.05);
    if (v.repair && t % 10 < 0.1) v.repair();
    const q = L[Math.max(0, Math.min(L.length - 1, i))], dx = q.x - v.position.x, dz = q.z - v.position.z;
    if (Math.hypot(dx, dz) < 18) { i += dir; if (i >= L.length || i < 0) { dir = -dir; i += dir * 2; } }
    let err = Math.atan2(dx, dz) - Math.atan2(v.forward.x, v.forward.z);
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    const stop = t > secs * 0.6;
    G.stepHeadless(0.1, stop ? { ...IDLE, brake: (v.speed || 0) > 1 ? 1 : 0 } : { ...IDLE, throttle: 1, steer: Math.max(-1, Math.min(1, err * 2)) });
    const b = G.boats.police;
    if (b && !b.removed) {
      if (out.came === null) out.came = +t.toFixed(1);
      if ((b.boatWet || 0) < 2) out.dry += 0.1;
      if (Math.round(t * 10) % 50 === 0) out.rows.push([Math.round(t), Math.round(Math.hypot(b.position.x - v.position.x, b.position.z - v.position.z)), Math.round((b.speed || 0) * 3.6), Math.round((v.speed || 0) * 3.6), stop ? 'stopped' : '']);
    }
    if (Math.round(t * 10) % 10 === 0) await nap();
  }
  G._takeOut = drown;
  out.outcome = G.outcome;
  out.done = true;
  return out;
}
