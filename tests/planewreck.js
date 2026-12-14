// The plane crash's wreck as you meet it on the ground (game/planecrash.js, Emergency.startPlaneCrash).
//
// "With the plane crash, so it crashed, and then I saw like some fire floating in the air, and I tried to go under it, and I hit an
// invisible wall ... there seems to be just a circle in the air when it actually does crash, but then it's mainly the broken pieces that
// really work very well."
//
//   const m = await import('/tests/planewreck.js');
//   m.begin({ n: 8, seed: 1 });
//   await m.run(25000)          // again until it says done (keep each JS call under ~30 s)
//   m.report()                  // window.__pwReport; each crash in window.__pw
//
// Each crash: you put on a road node picked by the seed, facing a way picked by it; a plane brought down ahead of you (PlaneCrash._site,
// its flight skipped to the last moment); SETTLE s for the pieces to come down and the call to be made. Then:
//   fire    the fire's spots whose flames start more than FLOAT m above whatever is under them (a piece, or the ground): `floating`;
//           more than FLOAT m under the top of a piece in that column: `inside`
//   scorch  the fire's scorch marks (Emergency.scorch) drawn more than FLOAT m above the ground under them; and the impact's own scorch
//           (the dark patch put down at the impact): its highest point above the ground and its deepest below
//   solid   m² of a 1 m grid round the wreck where, at 0.5 m and at 1.2 m above the ground, a car would meet one of the wreck's colliders
//           with no wreck drawn at that height (`invisible`), and where the wreck is drawn and there is nothing solid (`ghost`)
//   rest    the pieces' lowest points against the ground under them: sunk more than SINK m into it, or resting more than FLOAT m above
import * as THREE from 'three';

const FLOAT = 0.75, SINK = 0.4, SETTLE = 7;
const STOP = { throttle: 0, brake: 1, steer: 0, handbrake: 1 };

let S = null;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function begin(opts = {}) {
  S = { o: { n: 8, seed: 1, ...opts }, i: 0, cases: [] };
  S.r = rng(S.o.seed * 7919 + 3);
  window.__pw = S.cases;
  return `${S.o.n} crashes`;
}

function step(g, secs) {
  for (let k = 0; k < Math.round(secs * 60); k++) {
    if (g.idleCam) g.idleCam.lastInput = performance.now();
    g.stepHeadless(1 / 60, STOP);
  }
}

/** A plane down ahead of you, somewhere new: the flight skipped to its last moment. The site, or null. */
function bringDown(g) {
  const P = g.planeCrash, em = g.emergency, r = S.r;
  em.reset();
  const nodes = g.graph.nodes.filter((n) => n.edges.length > 1);
  for (let k = 0; k < 25; k++) {
    const n = nodes[Math.floor(r() * nodes.length)];
    g.player.teleport({ x: n.x, y: g.groundAt(n.x, n.z) + 1.2, z: n.z }, r() * Math.PI * 2);
    g.player.setVelocity({ x: 0, y: 0, z: 0 });
    step(g, 0.3);
    g._render(1 / 60);
    // Not kept from crash to crash: the rig's own are not the player's last few sites.
    try { localStorage.removeItem('pc.planes.' + (sessionStorage.getItem('pc.map') || 'city')); } catch (e) { /* private */ }
    const site = P._site();
    if (!site) continue;
    P._start(site);
    P.flight.t = P.flight.dur - 0.02;
    return site;
  }
  return null;
}

/** Drawn surfaces of the wreck in the column at (x, z): the highest a ray from above meets and the lowest a ray from below meets. */
function column(meshes, x, z, gy) {
  const ray = new THREE.Raycaster();
  const drawn = (h) => !(h.object.isPoints || (h.object.material && h.object.material.blending === THREE.AdditiveBlending));
  ray.set(new THREE.Vector3(x, gy + 60, z), new THREE.Vector3(0, -1, 0));
  ray.far = 80;
  const down = ray.intersectObjects(meshes, true).filter(drawn);
  ray.set(new THREE.Vector3(x, gy - 15, z), new THREE.Vector3(0, 1, 0));
  ray.far = 80;
  const up = ray.intersectObjects(meshes, true).filter(drawn);
  if (!down.length && !up.length) return null;
  const ys = [...down, ...up].map((h) => h.point.y);
  return { top: Math.max(...ys), bottom: Math.min(...ys), downs: down.map((h) => h.point.y) };
}

function measure(g) {
  const em = g.emergency, W = em.wreck, f = em.fire;
  if (!W || !f) return { none: true };
  const meshes = W.cars.map((c) => c.mesh);
  for (const m of meshes) m.updateMatrixWorld(true);
  const out = { spots: f.spots.length, floating: 0, inside: 0, worstFloat: 0, scorchAir: 0, scorchN: 0, invisible: { 0.5: 0, 1.2: 0 }, ghost: { 0.5: 0, 1.2: 0 }, sunk: 0, aloft: 0, worstSunk: 0, worstAloft: 0 };
  // Fire.
  for (const s of f.spots) {
    const gy = g.groundAt(s.x, s.z), c = column(meshes, s.x, s.z, gy);
    // In the wreck's own column, between its underside and its top: on it (a ray from inside a hull meets nothing below).
    const on = c && s.y >= c.bottom - 0.1 && s.y <= c.top + 0.1;
    const gap = on ? 0 : s.y - (c ? Math.max(gy, ...c.downs.filter((y) => y <= s.y + 0.1)) : gy);
    out.worstFloat = Math.max(out.worstFloat, +gap.toFixed(2));
    if (gap > FLOAT) out.floating++;
    if (c && c.top > s.y + FLOAT) out.inside++;
  }
  // The fire's scorch marks, as drawn.
  const sc = em.scorch, m4 = new THREE.Matrix4(), p = new THREE.Vector3();
  for (let i = 0; i < (sc ? sc.count : 0); i++) {
    sc.getMatrixAt(i, m4);
    p.setFromMatrixPosition(m4);
    out.scorchN++;
    if (p.y - g.groundAt(p.x, p.z) > FLOAT) out.scorchAir++;
  }
  // The impact's own scorch, by its vertices.
  const patch = (W.extra || []).find((o) => o.isMesh && o.userData && o.userData.impactScorch) || (W.extra || []).find((o) => o.isMesh && o.geometry && o.geometry.type === 'CircleGeometry');
  if (patch) {
    patch.updateMatrixWorld(true);
    const a = patch.geometry.attributes.position, v = new THREE.Vector3();
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(patch.matrixWorld);
      const d = v.y - g.groundAt(v.x, v.z);
      hi = Math.max(hi, d); lo = Math.min(lo, d);
    }
    out.patchAbove = +hi.toFixed(2); out.patchBelow = +lo.toFixed(2);
  }
  // Colliders against what is drawn, on a 1 m grid round the wreck.
  const box = new THREE.Box3();
  for (const m of meshes) box.expandByObject(m);
  const bodies = new Set(W.cars.map((c) => c.body.handle));
  for (let x = Math.floor(box.min.x) - 3; x <= box.max.x + 3; x++) {
    for (let z = Math.floor(box.min.z) - 3; z <= box.max.z + 3; z++) {
      const gy = g.groundAt(x, z), c = column(meshes, x, z, gy);
      for (const h of [0.5, 1.2]) {
        const y = gy + h;
        let solid = false;
        g.world.intersectionsWithPoint({ x, y, z }, (col) => { const b = col.parent(); if (b && bodies.has(b.handle)) { solid = true; return false; } return true; });
        const drawn = !!c && y >= c.bottom - 0.3 && y <= c.top + 0.3;
        if (solid && !drawn) out.invisible[h]++;
        if (!solid && c && y > c.bottom + 0.3 && y < c.top - 0.3) out.ghost[h]++;
      }
    }
  }
  // How the pieces sit.
  const v = new THREE.Vector3();
  for (const m of meshes) {
    let lowest = Infinity;
    m.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || (o.material && o.material.blending === THREE.AdditiveBlending)) return;
      const a = o.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld);
        lowest = Math.min(lowest, v.y - g.groundAt(v.x, v.z));
      }
    });
    if (lowest < -SINK) out.sunk++;
    if (lowest > FLOAT) out.aloft++;
    out.worstSunk = Math.min(out.worstSunk, +lowest.toFixed(2));
    out.worstAloft = Math.max(out.worstAloft, +lowest.toFixed(2));
  }
  return out;
}

export async function run(ms = 25000) {
  const g = window.__game;
  if (!S) return 'begin() first';
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    if (S.i >= S.o.n) return 'done';
    let c;
    try {
      const site = bringDown(g);
      if (!site) c = { none: true };
      else { step(g, SETTLE); c = { site: [Math.round(site.x), Math.round(site.z)], ...measure(g) }; }
    } catch (e) { c = { error: String(e && e.stack || e).slice(0, 300) }; }
    S.cases.push(c);
    S.i++;
  }
  return `${S.i}/${S.o.n}`;
}

export function report() {
  const cs = S.cases.filter((c) => !c.none && !c.error);
  const t = { crashes: cs.length, errors: S.cases.filter((c) => c.error).length, spots: 0, floating: 0, inside: 0, worstFloat: 0, scorchN: 0, scorchAir: 0,
    patchAbove: 0, patchBelow: 0, invisible05: 0, invisible12: 0, ghost05: 0, ghost12: 0, pieces: cs.length * 4, sunk: 0, aloft: 0, worstSunk: 0, worstAloft: 0 };
  for (const c of cs) {
    t.spots += c.spots; t.floating += c.floating; t.inside += c.inside; t.worstFloat = Math.max(t.worstFloat, c.worstFloat);
    t.scorchN += c.scorchN; t.scorchAir += c.scorchAir;
    t.patchAbove = Math.max(t.patchAbove, c.patchAbove || 0); t.patchBelow = Math.min(t.patchBelow, c.patchBelow || 0);
    t.invisible05 += c.invisible[0.5]; t.invisible12 += c.invisible[1.2]; t.ghost05 += c.ghost[0.5]; t.ghost12 += c.ghost[1.2];
    t.sunk += c.sunk; t.aloft += c.aloft; t.worstSunk = Math.min(t.worstSunk, c.worstSunk); t.worstAloft = Math.max(t.worstAloft, c.worstAloft);
  }
  window.__pwReport = t;
  return t;
}
