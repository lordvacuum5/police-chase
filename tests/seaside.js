// Saltmouth from above, before it is built: the ground shaded, contours every 10 m, the sea, the roads and the railway
// (world/seasideplan.js). For laying the map out without loading it.
//   const t = await import('/tests/seaside.js?v=' + Date.now()); t.draw();   // a canvas over the page; t.hide() takes it away
import { makeRng } from '/src/util/math.js';

// The plan fresh each time (a module once imported stays as it was in the page).
export async function draw(px = 560, half = 1500, opts = {}) {
  const { SEA, baseHeight, seaward, planRoads, planRail, railProfile, TUNNEL, SHELF, lakeR, LAKE, DAM, flightPoints, FLIGHTS } = await import('/src/world/seasideplan.js?v=' + Date.now());
  hide();
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  cv.id = 'seasidePlan';
  cv.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;width:' + px + 'px;height:' + px + 'px;background:#000';
  document.body.appendChild(cv);
  const c = cv.getContext('2d');
  const img = c.createImageData(px, px);
  const m = (2 * half) / px, X0 = (opts.cx || 0) - half, Z0 = (opts.cz || 0) - half;
  const H = new Float32Array(px * px);
  for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) H[j * px + i] = baseHeight(X0 + i * m, Z0 + j * m);
  let top = 0;
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const h = H[j * px + i];
      top = Math.max(top, h);
      const hx = H[j * px + Math.min(px - 1, i + 1)] - h, hz = H[Math.min(px - 1, j + 1) * px + i] - h;
      const shade = Math.max(0.35, Math.min(1.3, 1 - (hx + hz) / m * 0.9));
      let r, gg, b;
      const x = X0 + i * m, z = Z0 + j * m;
      if (seaward(x, z) > 0 || (lakeR(x, z) < 1)) { const d = Math.min(1, ((seaward(x, z) > 0 ? SEA : LAKE.level) - h) / 6); r = 30 - d * 15; gg = 80 - d * 30; b = 140 - d * 30; }
      else {
        const t = Math.min(1, (h - SEA) / 260);
        r = 70 + t * 110; gg = 110 + t * 60; b = 60 + t * 100;
        const slope = Math.hypot(hx, hz) / m;
        if (slope > 0.5) { r = 120; gg = 115; b = 110; }
      }
      // Contours every 10 m.
      const k = Math.floor(h / 10), kx = Math.floor(H[j * px + Math.min(px - 1, i + 1)] / 10), kz = Math.floor(H[Math.min(px - 1, j + 1) * px + i] / 10);
      const line = (k !== kx || k !== kz) ? (k % 5 === 0 ? 0.55 : 0.8) : 1;
      const o = (j * px + i) * 4;
      img.data[o] = r * shade * line; img.data[o + 1] = gg * shade * line; img.data[o + 2] = b * shade * line; img.data[o + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  const tx = (x) => (x - X0) / m, tz = (z) => (z - Z0) / m;
  const stroke = (pts, col, w) => {
    c.strokeStyle = col; c.lineWidth = w; c.beginPath();
    pts.forEach((p, k) => (k ? c.lineTo(tx(p.x), tz(p.z)) : c.moveTo(tx(p.x), tz(p.z))));
    c.stroke();
  };
  const roads = planRoads(makeRng(opts.seed || 90210));
  const col = { street: '#fff', lane: '#f4e3a0', alley: '#d9b58a', country: '#ffd27a' };
  for (const r of roads) stroke(r.pts, r.tag === 'carn' ? '#ff6a4a' : r.tag === 'tunnel' ? '#222' : r.kind === 'dirt' ? '#c8a070' : r.tag === 'dam' ? '#fff' : col[r.kind] || '#fff', r.kind === 'street' ? 2.6 : 1.6);
  const rp = planRail(), prof = railProfile(rp);
  stroke(rp, '#8a5cff', 1.6);
  for (const [k0, k1] of prof.tunnels) stroke(rp.slice(k0, k1 + 1), '#000', 3.2);
  const railInfo = { len: Math.round(prof.S[prof.S.length - 1]), tunnels: prof.tunnels.map(([k0, k1]) => [Math.round(rp[k0].x), Math.round(rp[k0].z), Math.round(prof.S[k1] - prof.S[k0])]),
    maxCut: Math.round(Math.max(...prof.tunnels.length ? [0] : [0], ...Array.from(prof.B).map((b, k) => (prof.tunnels.some(([a, z]) => k >= a && k <= z) ? 0 : b - prof.ys[k])))), lo: Math.round(Math.min(...prof.ys)), hi: Math.round(Math.max(...prof.ys)) };
  c.strokeStyle = '#fff'; c.beginPath(); c.arc(tx(SHELF.x), tz(SHELF.z), SHELF.r / m, 0, 7); c.stroke();
  c.fillStyle = '#fff'; c.font = '14px monospace';
  c.fillText(`top ${top.toFixed(0)} m`, 10, 20);
  void TUNNEL; void flightPoints; void FLIGHTS; void DAM;
  const at = {};
  for (const [k, q] of Object.entries(opts.spots || {})) at[k] = Math.round(baseHeight(q[0], q[1]));
  return { top: Math.round(top), roads: roads.length, at, rail: railInfo };
}

export function hide() { const o = document.getElementById('seasidePlan'); if (o) o.remove(); }

// In the game, on Saltmouth: put the car at (x, z) facing `heading` (radians, 0 = +z), stopped, and draw a frame.
//   const t = await import('/tests/seaside.js');  t.tp(-300, -100, 0)
export function tp(x, z, heading = 0, under = false, up = 0.55) {
  const g = window.__game, p = g.player;
  // `under`: the ground under everything (in a tunnel), not the top (the mountain over it).
  const y = (!under && g.sim.heightAtY ? g.sim.heightAtY(x, z, 9999) : g.sim.heightAt(x, z)) + up;
  p.body.setTranslation({ x, y, z }, true);
  p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  p.body.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
  g.paused = false;
  const pz = document.getElementById('pause');
  if (pz) pz.style.display = '';
  return { y: +y.toFixed(1) };
}

/** Drive with fixed controls for `secs` (headless steps), then draw: where it got to and how fast. */
export async function drive(secs, ctl = { throttle: 1, brake: 0, steer: 0, handbrake: 0 }) {
  const g = window.__game;
  for (let t = 0; t < secs; t += 0.05) {
    g.stepHeadless(0.05, ctl);
    if (Math.round(t * 20) % 10 === 0) { g._render(0.016); await new Promise((r) => setTimeout(r)); }
  }
  g._render(0.016);
  const q = g.player.body.translation(), v = g.player.body.linvel();
  return { x: Math.round(q.x), y: +q.y.toFixed(1), z: Math.round(q.z), v: +Math.hypot(v.x, v.z).toFixed(1), ground: +g.sim.heightAt(q.x, q.z).toFixed(1) };
}

/** A still from anywhere: the camera at (x, y, z) looking at (tx, ty, tz). Fog pushed out by `fog` m for overviews. */
export function view(x, y, z, tx, ty, tz, fog = 0) {
  const g = window.__game, c = g.camera, f = g.scene.fog, near = f.near, far = f.far;
  g.paused = true;
  const pz = document.getElementById('pause');
  if (pz) pz.style.display = 'none';
  f.near += fog; f.far += fog;
  const cf = c.far; c.far = Math.max(cf, 1400 + fog);
  c.position.set(x, y, z); c.lookAt(tx, ty, tz); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  g.renderer.render(g.scene, c);
  f.near = near; f.far = far; c.far = cf; c.updateProjectionMatrix();
  return 'drawn';
}

/**
 * Every road's steepest 12 m, and how much its surface tilts across (one kerb above the other), by road name: the worst first.
 * `under` for the tunnel (the ground, not the mountain).
 */
export function grades() {
  const g = window.__game, gr = g.graph, H = (x, z) => g.sim.heightAt(x, z);
  const rows = [];
  for (const e of gr.edges) {
    if (e.dead) continue;
    const pts = e.points;
    let S = 0, worst = 0, at = null, tilt = 0;
    const samp = [];
    for (let k = 0; k < pts.length; k++) {
      if (k) S += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
      samp.push({ s: S, x: pts[k].x, z: pts[k].z, y: H(pts[k].x, pts[k].z) });
    }
    for (let i = 0, j = 0; i < samp.length; i++) {
      while (j < samp.length - 1 && samp[j].s - samp[i].s < 12) j++;
      const ds = samp[j].s - samp[i].s;
      if (ds < 8) continue;
      const gr2 = Math.abs(samp[j].y - samp[i].y) / ds;
      if (gr2 > worst) { worst = gr2; at = [Math.round(samp[i].x), Math.round(samp[i].z)]; }
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const p = pts[k], q = pts[k + 1], L = Math.hypot(q.x - p.x, q.z - p.z) || 1, nx = -(q.z - p.z) / L, nz = (q.x - p.x) / L, w = e.width / 2;
      tilt = Math.max(tilt, Math.abs(H(p.x + nx * w, p.z + nz * w) - H(p.x - nx * w, p.z - nz * w)) / (2 * w));
    }
    rows.push({ name: e.name, tag: e.tag || e.kind, grade: +worst.toFixed(3), at, tilt: +tilt.toFixed(3), len: Math.round(S) });
  }
  rows.sort((a, b) => b.grade - a.grade);
  return rows;
}
