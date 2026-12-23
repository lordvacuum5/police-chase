// The boat station's winch (game/slipway.js): back a damaged boat on to the slip (or stop it under Ashfield's hoist) and time what follows.
//   const m = await import('/tests/slipway.js');   await m.haul()         // 'launch' | 'speedboat' | 'policeboat' | 'fireboat'
//   await m.side()       // a boat at the side of the slip at full tilt: does it stop, or come through?
import { start } from '/tests/boatchase.js';
const nap = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const err = (g) => (g.updateErrors ? String((g.updateError && g.updateError.stack) || g.updateError).slice(0, 300) : 0);
const r = (n) => +n.toFixed(2);

export function place(kind = 'launch', damage = 0.6, away = 12) {
  const g = window.__game, S = g.boats.slip, s = S.s, h = S.h;
  start(kind, 0);
  g.heat.value = 0;
  const p = g.player, yaw = s ? 0.25 : h.heading;
  const at = s ? { x: s.x + 2.5, z: s.zFoot + p.spec.dims.l / 2 + away } : { x: h.x + 0.8, z: h.z + 1 };
  p.teleport({ x: at.x, y: S.site.level + 0.4, z: at.z }, yaw);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  p.damage = damage;
  S.again = 0;
  return p;
}

export async function haul(kind = 'launch', { damage = 0.6, upTo = null, secs = 60 } = {}) {
  const g = window.__game, S = g.boats.slip, p = place(kind, damage), log = [], jumps = [];
  let was = null, last = p.position.clone(), top = 0;
  for (let t = 0; t < secs; t += 1 / 60) {
    const back = S.state === 'idle' && S.s && !S.v && t < 25 && log.length < 2;
    g.stepHeadless(1 / 60, { throttle: 0, brake: back ? 1 : 0, steer: 0, handbrake: 0 });
    const d = p.position.distanceTo(last);
    if (d > 0.2) jumps.push([S.state, r(t), r(d)]);
    last.copy(p.position);
    top = Math.max(top, p.position.y);
    if (S.state !== was) { log.push([S.state, r(t), r(p.position.x), r(p.position.y), r(p.position.z), r(p.damage), r(S.door)]); was = S.state; }
    if (upTo && S.state === upTo[0] && S.t >= upTo[1]) return { log, at: [r(p.position.x), r(p.position.y), r(p.position.z)] };
    if (log.length > 3 && S.state === 'idle' && p.position.z > (S.s ? S.s.zFoot + 6 : -1e9)) break;
    if (Math.round(t * 60) % 60 === 0) await nap();
  }
  g.stepHeadless(2, { throttle: 0, brake: 0, steer: 0 });
  return { log, jumps: jumps.slice(0, 5), top: r(top), end: [r(p.position.x), r(p.position.y), r(p.position.z)], up: r(p.up ? p.up.y : 1), damage: r(p.damage), held: !!p.onSlip, err: err(g) };
}

export async function side(kind = 'speedboat') {
  const g = window.__game, s = g.boats.slip.s, out = [];
  for (const [dx, yaw, z] of [[16, -Math.PI / 2, s.zWet + 3], [-14, Math.PI / 2, s.zFoot - 2]]) {
    const p = place(kind, 0, 0);
    g.boats.slip.again = 99;
    p.teleport({ x: s.x + dx, y: s.level + 0.4, z }, yaw); p.setVelocity({ x: Math.sin(yaw) * 9, y: 0, z: 0 });
    let min = Infinity;
    for (let t = 0; t < 4; t += 0.1) { g.stepHeadless(0.1, { throttle: 1, brake: 0, steer: 0 }); min = Math.min(min, (p.position.x - s.x) * Math.sign(dx)); await nap(); }
    out.push({ from: dx, nearestMiddle: r(min), end: [r(p.position.x), r(p.position.y), r(p.position.z)] });
  }
  return { half: 2.6, out, err: err(g) };
}
