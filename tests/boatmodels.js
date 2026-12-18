// The boat models (src/game/boatmodels/), side by side on Saltmouth's water, for looking at.
//
//   const b = await import('/tests/boatmodels.js?v=' + Date.now());  await b.showBoats()            // all four, three-quarter view
//   await b.showBoats({ angle: 90 })    // from the side; 0 from the bow, 180 from the stern; { dist: 9 } closer, { high: 6 } higher
//   b.checkBoats()                      // each model's size against its SIZE, how deep it goes, how high, triangles, named parts
//
// Load the seaside map first (sessionStorage pc.map = 'seaside', reload; or tests/allmaps.js goTo('seaside')). The models are imported
// fresh every call, so an edit shows on the next call without reloading the game. They are laid out on a flat calm patch of the bay
// at the real waterline (y = 0 of the model on the sea), with a thin white line where the water is, so a hull that sits too high or too
// low shows at once. Nothing here moves the real boats.
import * as THREE from 'three';

const SEA_SPOT = { x: -820, z: 520 };

async function models() {
  const v = Date.now();
  const S = await import('/src/game/boatmodels/service.js?v=' + v);
  const C = await import('/src/game/boatmodels/civil.js?v=' + v);
  return [
    ['police', S.policeBoatModel(), S.SIZE.police],
    ['fire', S.fireBoatModel(), S.SIZE.fire],
    ['launch', C.launchModel(0x2f6fa8), C.SIZE.launch],
    ['speedboat', C.speedboatModel(0xd8342a), C.SIZE.speedboat],
  ];
}

export async function showBoats({ angle = 35, dist = 22, high = 4 } = {}) {
  const g = window.__game;
  const at = g.world.__map && g.world.__map.waterAt;
  if (!at) return 'load the seaside map first';
  const sea = at(SEA_SPOT.x, SEA_SPOT.z);
  if (window.__boatShow) g.scene.remove(window.__boatShow);
  const holder = new THREE.Group();
  holder.name = 'boat-show';
  const list = await models();
  list.forEach(([, m], i) => {
    m.position.set(SEA_SPOT.x + (i - 1.5) * 6, sea, SEA_SPOT.z);
    holder.add(m);
  });
  // The waterline, drawn round where each sits.
  const line = new THREE.Mesh(new THREE.BoxGeometry(26, 0.02, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12 }));
  line.position.set(SEA_SPOT.x, sea, SEA_SPOT.z);
  holder.add(line);
  g.scene.add(holder);
  window.__boatShow = holder;
  const a = angle * Math.PI / 180;
  const s = await import('/tests/seaside.js?v=' + Date.now());
  s.view(SEA_SPOT.x + Math.sin(a) * dist, sea + high, SEA_SPOT.z + Math.cos(a) * dist, SEA_SPOT.x, sea + 0.8, SEA_SPOT.z);
  return 'drawn: police, fire, launch, speedboat, left to right as seen from the bow';
}

export async function checkBoats() {
  const out = {};
  for (const [kind, m, size] of await models()) {
    m.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m);
    let tris = 0;
    const names = new Set();
    m.traverse((o) => {
      if (o.name) names.add(o.name);
      if (o.isMesh) { const gg = o.geometry; tris += (gg.index ? gg.index.count : gg.attributes.position.count) / 3; }
    });
    out[kind] = {
      length: +(box.max.z - box.min.z).toFixed(2), wantLength: size.l,
      beam: +(box.max.x - box.min.x).toFixed(2), wantBeam: size.w,
      deepest: +box.min.y.toFixed(2), highest: +box.max.y.toFixed(2), maxHighest: 3.2,
      bowAt: +box.max.z.toFixed(2), sternAt: +box.min.z.toFixed(2),
      triangles: Math.round(tris),
      beacons: [...names].filter((n) => n === 'beacon-blue').length ? 'yes' : 'no',
      monitorMount: names.has('monitorMount') ? 'yes' : 'no',
    };
  }
  return out;
}
