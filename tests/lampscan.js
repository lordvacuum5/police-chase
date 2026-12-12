// The light bar's segments, read off the model: rays straight down across the bar every centimetre, and the colour of what each hits
// (its texture at the hit, or its material colour). Runs of the same colour are the bar's lamps.
//   const s = await import('/tests/lampscan.js'); s.scan('fireengine')   (after lamps.js has shown that kind, so the car is there)
import * as THREE from 'three';

export function scan(kind, zAt = null, yTop = null, half = 1.4) {
  const g = window.__game;
  const v = g.vehicles.find((o) => o.specKey === kind && !o.removed && o.view);
  if (!v) return 'none';
  v.view.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(v.view.matrixWorld).invert();
  const lamps = v.view.userData.lamps || [];
  const z = zAt !== null ? zAt : lamps.length ? lamps[0].z : 0;
  const y = yTop !== null ? yTop : lamps.length ? lamps[0].y + 0.5 : 3;
  const meshes = [];
  v.view.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const ray = new THREE.Raycaster(), from = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
  const canvasOf = new Map();
  const colourAt = (hit) => {
    const m = Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material;
    const map = m && m.map;
    if (map && map.image && hit.uv) {
      let c = canvasOf.get(map.image);
      if (!c) {
        const cv = document.createElement('canvas');
        cv.width = map.image.width; cv.height = map.image.height;
        const ctx = cv.getContext('2d');
        ctx.drawImage(map.image, 0, 0);
        c = { ctx, w: cv.width, h: cv.height };
        canvasOf.set(map.image, c);
      }
      const uv = hit.uv.clone();
      map.transformUv(uv);
      const d = c.ctx.getImageData(Math.floor(uv.x * (c.w - 1)), Math.floor(uv.y * (c.h - 1)), 1, 1).data;
      return [d[0], d[1], d[2]];
    }
    const col = m && m.color ? m.color : new THREE.Color(1, 1, 1);
    return [Math.round(col.r * 255), Math.round(col.g * 255), Math.round(col.b * 255)];
  };
  const name = (rgb) => (rgb[0] > 150 && rgb[1] < 110 && rgb[2] < 110 ? 'R' : rgb[2] > 90 && rgb[2] > rgb[0] + 50 && rgb[2] > rgb[1] + 25 ? 'B' : rgb[0] > 180 && rgb[1] > 180 && rgb[2] > 180 ? 'W' : rgb[0] > 170 && rgb[1] > 120 && rgb[2] < 90 ? 'A' : '.');
  const out = [];
  let run = null;
  for (let x = -half; x <= half + 1e-6; x += 0.01) {
    const w = new THREE.Vector3(x, y, z).applyMatrix4(v.view.matrixWorld);
    ray.set(from.copy(w), down);
    const hit = ray.intersectObjects(meshes, false)[0];
    let tag = ' ', hy = null;
    if (hit) {
      const local = hit.point.clone().applyMatrix4(inv);
      hy = local.y;
      tag = name(colourAt(hit));
    }
    if (!run || run.tag !== tag) { run = { tag, a: x, b: x, y: hy }; out.push(run); } else { run.b = x; if (hy !== null) run.y = Math.max(run.y ?? -1e9, hy); }
  }
  return out.filter((r) => r.tag !== ' ').map((r) => `${r.tag} ${r.a.toFixed(2)}..${r.b.toFixed(2)} y${r.y === null ? '-' : r.y.toFixed(3)}`).join(' | ');
}

/**
 * Where the red (or blue) lamps are on a face: rays along `dir` ('-z' from ahead, '+z' from behind, '-x' from the right, '+x' from
 * the left) over a grid of the other two axes every 2 cm; each run of lamp colour in a row, with where it was hit.
 */
export function face(kind, dir = '-z', want = 'R', y0 = 1.5, y1 = 3, u0 = -1.5, u1 = 1.5) {
  const g = window.__game;
  const v = g.vehicles.find((o) => o.specKey === kind && !o.removed && o.view);
  if (!v) return 'none';
  v.view.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(v.view.matrixWorld).invert();
  const meshes = [];
  v.view.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const ray = new THREE.Raycaster();
  const q = new THREE.Quaternion().setFromRotationMatrix(v.view.matrixWorld);
  const d = { '-z': [0, 0, -1], '+z': [0, 0, 1], '-x': [-1, 0, 0], '+x': [1, 0, 0] }[dir];
  const dw = new THREE.Vector3(...d).applyQuaternion(q);
  const rows = [];
  for (let y = y0; y <= y1 + 1e-6; y += 0.02) {
    let run = null;
    const hits = [];
    for (let u = u0; u <= u1 + 1e-6; u += 0.02) {
      const local = dir[1] === 'z' ? new THREE.Vector3(u, y, -d[2] * 8) : new THREE.Vector3(-d[0] * 4, y, u);
      ray.set(local.applyMatrix4(v.view.matrixWorld), dw);
      const hit = ray.intersectObjects(meshes, false)[0];
      let tag = ' ', at = null;
      if (hit) { tag = tagOf(hit); at = hit.point.clone().applyMatrix4(inv); }
      if (tag === want) {
        if (!run) { run = { a: u, b: u, at }; hits.push(run); } else run.b = u;
      } else run = null;
    }
    if (hits.length) rows.push(`y${y.toFixed(2)}: ` + hits.map((r) => `${r.a.toFixed(2)}..${r.b.toFixed(2)}@${dir[1] === 'z' ? 'z' + r.at.z.toFixed(2) : 'x' + r.at.x.toFixed(2)}`).join(' '));
  }
  return rows.join('\n');
}

const _cv = new Map();
function tagOf(hit) {
  const m = Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material;
  let rgb;
  const map = m && m.map;
  if (map && map.image && hit.uv) {
    let c = _cv.get(map.image);
    if (!c) {
      const cv = document.createElement('canvas');
      cv.width = map.image.width; cv.height = map.image.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(map.image, 0, 0);
      c = { ctx, w: cv.width, h: cv.height };
      _cv.set(map.image, c);
    }
    const uv = hit.uv.clone();
    map.transformUv(uv);
    const px = c.ctx.getImageData(Math.floor(uv.x * (c.w - 1)), Math.floor(uv.y * (c.h - 1)), 1, 1).data;
    rgb = [px[0], px[1], px[2]];
  } else {
    const col = m && m.color ? m.color : new THREE.Color(1, 1, 1);
    rgb = [col.r * 255, col.g * 255, col.b * 255];
  }
  return rgb[0] > 100 && rgb[0] > rgb[1] * 1.8 && rgb[0] > rgb[2] * 1.8 ? 'R' : rgb[2] > 90 && rgb[2] > rgb[0] + 50 && rgb[2] > rgb[1] + 25 ? 'B' : rgb[0] > 180 && rgb[1] > 180 && rgb[2] > 180 ? 'W' : rgb[0] > 170 && rgb[1] > 120 && rgb[2] < 90 ? 'A' : '.';
}

/**
 * Every coloured panel on a bar's front and back faces, as lamps: rays along -z (the front) and +z (the back) every centimetre over
 * x0..x1 and y0..y1, runs of red, blue and white merged across rows, each a lamp just proud of its face (1 cm), its size and colour.
 * Returns [[x, y, z, w, h, d, colour], ...] rounded to the millimetre.
 */
export function faces(kind, y0, y1, x0 = -1, x1 = 1, cols = ['R', 'B', 'W'], step = 0.01) {
  const g = window.__game;
  const v = g.vehicles.find((o) => o.specKey === kind && !o.removed && o.view);
  if (!v) return 'none';
  v.view.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(v.view.matrixWorld).invert();
  const meshes = [];
  v.view.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const ray = new THREE.Raycaster();
  const q = new THREE.Quaternion().setFromRotationMatrix(v.view.matrixWorld);
  const out = [];
  for (const sg of [-1, 1]) {
    const dw = new THREE.Vector3(0, 0, sg).applyQuaternion(q);
    const blobs = [];
    for (let y = y0; y <= y1 + 1e-6; y += step) {
      let run = null;
      for (let x = x0; x <= x1 + 1e-6; x += step) {
        ray.set(new THREE.Vector3(x, y, -sg * 8).applyMatrix4(v.view.matrixWorld), dw);
        const hit = ray.intersectObjects(meshes, false)[0];
        const tag = hit ? tagOf(hit) : ' ';
        const z = hit ? hit.point.clone().applyMatrix4(inv).z : 0;
        if (cols.includes(tag)) {
          if (run && run.tag === tag) { run.b = x; run.z = sg < 0 ? Math.max(run.z, z) : Math.min(run.z, z); } else {
            run = { tag, a: x, b: x, y, z };
            // Onto a blob from the row below that it overlaps, of its colour.
            const into = blobs.find((o) => o.tag === tag && o.y1 >= y - step * 1.5 && o.y1 < y && o.a <= x + step && o.b >= x - step);
            if (into) { run.blob = into; } else { run.blob = { tag, a: x, b: x, y0: y, y1: y, z }; blobs.push(run.blob); }
          }
        } else run = null;
        if (run && run.blob) { const o = run.blob; o.a = Math.min(o.a, run.a); o.b = Math.max(o.b, run.b); o.y1 = y; o.z = sg < 0 ? Math.max(o.z, run.z) : Math.min(o.z, run.z); }
      }
    }
    for (const o of blobs) {
      const w = o.b - o.a + step, h = o.y1 - o.y0 + step;
      if (w < 0.04 || h < 0.03) continue;
      const colour = o.tag === 'R' ? 'red' : o.tag === 'B' ? 'blue' : 'white';
      // Its face 1 cm proud of the model's, 3 cm deep.
      const zc = o.z - sg * 0.01 + sg * 0.015;
      out.push([+((o.a + o.b) / 2).toFixed(3), +((o.y0 + o.y1) / 2).toFixed(3), +zc.toFixed(3), +(w + 0.01).toFixed(3), +(h + 0.01).toFixed(3), 0.03, colour]);
    }
  }
  return out;
}
