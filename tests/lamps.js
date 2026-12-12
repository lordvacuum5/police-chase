// Where the flashing lamps sit on each model: "Take screenshots and micro position them on every single vehicle that has flashing lights."
//   const m = await import('/tests/lamps.js'); m.show('fireengine', 'side');   views: 'front', 'side', 'top', 'back', 'quarter'; close on the lamps 'bar' (above), 'barfront', 'barside'
//   m.show(kind, view, false) draws it with no lamps, to see the model's own bar. m.done() puts the game back.
// The game paused, the car put down on an empty bit of ground by the camera, every lamp lit, drawn once.
import * as THREE from 'three';

const EMS = { ambulance: 1, fireengine: 1 };
let car = null;

export function show(kind, view = 'quarter', lit = true, dist = 1) {
  const g = window.__game, c = g.camera;
  g.paused = true;
  for (const d of document.body.children) if (d.tagName !== 'CANVAS') d.style.visibility = 'hidden';
  if (car && car.kind !== kind) { g.removeVehicle(car.v); car = null; }
  const at = { x: g.player.position.x + 40, z: g.player.position.z + 40 };
  const y = g.groundAt(at.x, at.z);
  if (!car) {
    const v = g.createVehicle(kind, kind, { x: at.x, y: y + 1.2, z: at.z }, 0, { police: !EMS[kind] });
    car = { v, kind };
  }
  const v = car.v;
  v.teleport({ x: at.x, y: y + 1.0, z: at.z }, 0);
  v.view.position.copy(v.position);
  v.view.quaternion.copy(v.quaternion);
  v.view.updateMatrixWorld(true);
  const lamps = v.view.userData.lamps || (v.view.geometry && v.view.geometry.userData.lamps) || [];
  const b = new THREE.Box3().setFromObject(v.view);
  const top = b.max.y, len = b.max.z - b.min.z;
  const k = dist * Math.max(4, len * 1.1);
  const eye = {
    front: [0, top + 0.8 * dist, k], back: [0, top + 0.8 * dist, -k], side: [k, top - 0.3, 0],
    top: [0.01, top + k * 0.9, 0], quarter: [k * 0.7, top + k * 0.45, k * 0.7],
  }[view];
  if (view === 'bar' || view === 'barfront' || view === 'barback' || view === 'barside') {
    // Close on the lamps: from above, from ahead and a little up, or from the side. `dist` m away (default 2.2).
    const L = lamps.length ? lamps.reduce((a, q) => ({ x: a.x + q.x / lamps.length, y: a.y + q.y / lamps.length, z: a.z + q.z / lamps.length }), { x: 0, y: 0, z: 0 }) : { x: 0, y: top - v.position.y, z: 0 };
    const d = dist === 1 ? 2.2 : dist, wx = at.x + L.x, wy = v.position.y + L.y, wz = at.z + L.z;
    const e = view === 'bar' ? [0, d, -0.01] : view === 'barfront' ? [0, d * 0.35, d] : view === 'barback' ? [0, d * 0.35, -d] : [d, d * 0.15, 0];
    c.position.set(wx + e[0], wy + e[1], wz + e[2]);
    c.lookAt(wx, wy, wz);
  } else {
    c.position.set(at.x + eye[0], eye[1], at.z + eye[2]);
    c.lookAt(at.x, top - 0.3, at.z);
  }
  c.updateMatrixWorld();
  // Lit by the game's own drawing (a frame drawn here alone is drawn over by the next of the game's): every lamp on at once, and
  // purple with window.__lampDebugOn, until done().
  window.__allLampsOn = true;
  window.__lampDebug = !!window.__lampDebugOn;
  if (EMS[kind]) { v.isService = kind; v.serviceLit = lit; } else v.sirenOn = lit;
  v.disabled = false;
  return { kind, lamps: lamps.map((q) => [+q.x.toFixed(3), +q.y.toFixed(3), +q.z.toFixed(3)]), top: +(top - v.position.y).toFixed(3), len: +len.toFixed(2), w: +(b.max.x - b.min.x).toFixed(2) };
}

export function done() {
  const g = window.__game;
  window.__allLampsOn = false;
  window.__lampDebug = false;
  if (car) { g.removeVehicle(car.v); car = null; }
  g.paused = false;
  for (const d of document.body.children) if (d.tagName !== 'CANVAS') d.style.visibility = '';
}
