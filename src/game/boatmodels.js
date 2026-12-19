// The boats' models, written by chat Claude from docs/boat-prompts.md and pasted in whole (2026-12-18). game/boats.js builds the boats
// from these; the rules it depends on are in that prompt (bow +Z, y = 0 the waterline, 'beacon-blue' lamps, the fire boat's
// 'monitorMount', SIZE the physics footprint). The placeholder it replaced drew them in the game's own builders.
import * as THREE from 'three';

// Saltmouth harbour boats. Bow towards +Z, origin = middle of the hull seen from above,
// y = 0 is the waterline. Driver's left (port) is +X, right (starboard) is -X.

export const SIZE = {
  police:    { l: 7.2, w: 2.5 },
  fire:      { l: 7.2, w: 2.5 },
  launch:    { l: 7.2, w: 2.5 },
  speedboat: { l: 6.2, w: 2.3 },
};

const HALF_PI = Math.PI / 2;

// ---------------------------------------------------------------- small helpers
function std(color, o = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.45, metalness: 0 }, o));
}

function add(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function finish(group) {
  group.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  return group;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function canvasTexture(canvas, repeat = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
  return t;
}

function css(c) { return '#' + new THREE.Color(c).getHexString(); }

function luminance(c) {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

// A planar polygon (array of Vector3, convex or star-shaped from its centroid).
function polyGeo(pts, uvs = null) {
  const pos = [], uv = [], idx = [];
  const c = new THREE.Vector3();
  pts.forEach((p) => c.add(p));
  c.multiplyScalar(1 / pts.length);
  pos.push(c.x, c.y, c.z);
  if (uvs) {
    const cu = uvs.reduce((a, q) => a + q[0], 0) / uvs.length, cv = uvs.reduce((a, q) => a + q[1], 0) / uvs.length;
    uv.push(cu, cv);
  }
  pts.forEach((p, i) => { pos.push(p.x, p.y, p.z); if (uvs) uv.push(uvs[i][0], uvs[i][1]); });
  for (let i = 0; i < pts.length; i++) idx.push(0, 1 + i, 1 + ((i + 1) % pts.length));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Quad a-b-c-d (bottom-left, bottom-right, top-right, top-left as seen from the front).
function quadGeo(a, b, c, d) {
  return polyGeo([a, b, c, d], [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

function V(x, y, z) { return new THREE.Vector3(x, y, z); }

function tube(points, r, segs, radial = 8, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  return new THREE.TubeGeometry(curve, segs, r, radial, closed);
}

function rod(a, b, r, radial = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, dir.length(), radial, 1);
  g.translate(0, dir.length() / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

// Closed cabin: a side profile [[z, y], ...] extruded across the boat. The bevel adds
// `bevel` all round, so the outside is the profile grown by `bevel`.
function cabinGeo(profile, width, bevel = 0.05) {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = width - 2 * bevel;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4,
  });
  g.rotateY(-HALF_PI);
  g.translate(depth / 2, 0, 0);
  return g;
}

// A window on both sides of a cabin: poly is [[z, y], ...] on the side plane |x| = xs.
function sideWindows(parent, mat, poly, xs) {
  for (const s of [1, -1]) {
    add(parent, polyGeo(poly.map(([z, y]) => V(s * xs, y, z))), mat);
  }
}

// Window on a sloped cabin front. p0 and p1 are [z, y] of the front edge (bottom, top) of the
// profile; the glass sits `off` outside it, between fractions f0..f1, across |x| <= hw.
function slopedGlass(parent, mat, p0, p1, off, f0, f1, hw) {
  const dz = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dz, dy);
  const nz = dy / len, ny = -dz / len;
  const at = (f) => [p0[0] + dz * f + nz * off, p0[1] + dy * f + ny * off];
  const [zb, yb] = at(f0), [zt, yt] = at(f1);
  add(parent, quadGeo(V(-hw, yb, zb), V(hw, yb, zb), V(hw * 0.97, yt, zt), V(-hw * 0.97, yt, zt)), mat);
}

// A text/graphic panel on both sides of something, facing outwards, reading correctly.
function sidePanels(parent, mat, xs, z0, z1, y0, y1) {
  // +X side: viewer sees the bow on the left.
  add(parent, quadGeo(V(xs, y0, z1), V(xs, y0, z0), V(xs, y1, z0), V(xs, y1, z1)), mat);
  add(parent, quadGeo(V(-xs, y0, z0), V(-xs, y0, z1), V(-xs, y1, z1), V(-xs, y1, z0)), mat);
}

function textPanelTexture(w, h, bg, text, color, weight = 900, fill = 0.78) {
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  let size = h * fill;
  ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
  const mw = ctx.measureText(text).width;
  if (mw > w * 0.92) { size *= (w * 0.92) / mw; ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`; }
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + size * 0.04);
  return canvasTexture(c);
}

// ---------------------------------------------------------------- hull
// Hull from cross-sections. t runs 0 (transom) .. 1 (stem).
function makeHull(o) {
  const N = o.N ?? 32, KB = o.KB ?? 10, KT = o.KT ?? 6, K = KB + KT + 1;
  const half = o.B / 2;
  const zAt = (t) => o.z0 + t * o.L;
  const tAt = (z) => (z - o.z0) / o.L;
  const hb = (t) => {
    if (t <= o.tm) { const u = t / o.tm; return half * (o.tf + (1 - o.tf) * (1 - (1 - u) * (1 - u))); }
    const u = Math.min(1, (t - o.tm) / (1 - o.tm));
    return half * Math.pow(Math.max(0, 1 - Math.pow(u, o.pb)), 1 / o.qb);
  };
  const ys = (t) => o.sa + (o.sb - o.sa) * Math.pow(t, o.sp);
  const yk = (t) => (t <= o.k0 ? -o.keel : -o.keel + (o.kTip + o.keel) * Math.pow((t - o.k0) / (1 - o.k0), o.kExp));
  const yc = (t) => Math.min(ys(t) - 0.06, Math.max(yk(t) + 0.02, o.c0 + (o.c1 - o.c0) * t * t));
  const nn = (t) => o.n0 + (o.n1 - o.n0) * t;
  const fl = (t) => o.f0 + o.f1 * t * t;

  function section(t) {
    const B = hb(t), w = B * (1 - fl(t)), k = yk(t), c = yc(t), s = ys(t), n = nn(t);
    const pts = [];
    for (let j = 0; j <= KB; j++) {
      const ph = (1 - j / KB) * HALF_PI;
      pts.push([w * Math.pow(Math.max(0, Math.cos(ph)), 2 / n), c - (c - k) * Math.pow(Math.max(0, Math.sin(ph)), 2 / n)]);
    }
    for (let j = 1; j <= KT; j++) {
      const a = j / KT;
      pts.push([w + (B - w) * Math.pow(a, 1.3), c + (s - c) * a]);
    }
    const sl = [0];
    let tot = 0;
    for (let j = 1; j < K; j++) { tot += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]); sl.push(tot); }
    for (let j = 0; j < K; j++) sl[j] = tot > 1e-9 ? sl[j] / tot : j / (K - 1);
    return { pts, s: sl };
  }

  function interpY(t, y, key) {          // s or x at height y on the section at t
    const { pts, s } = section(t);
    if (y <= pts[0][1]) return key === 's' ? 0 : pts[0][0];
    for (let j = 0; j < K - 1; j++) {
      const y0 = pts[j][1], y1 = pts[j + 1][1];
      if (y >= y0 && y <= y1 && y1 > y0) {
        const f = (y - y0) / (y1 - y0);
        return key === 's' ? s[j] + (s[j + 1] - s[j]) * f : pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f;
      }
    }
    return key === 's' ? 1 : pts[K - 1][0];
  }

  // a point on the bottom: frac 0 = keel .. 1 = chine
  function bottomPoint(t, frac) {
    const { pts } = section(t);
    const f = frac * KB, j = Math.min(KB - 1, Math.floor(f)), r = f - j;
    return [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * r, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * r];
  }

  const ts = [];
  for (let i = 0; i <= N; i++) { const u = i / N; ts.push(1 - Math.pow(1 - u, 1.3)); }

  function sidesGeometry() {
    const pos = [], uv = [], idx = [];
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      for (let i = 0; i <= N; i++) {
        const t = ts[i], sec = section(t), z = zAt(t);
        for (let j = 0; j < K; j++) {
          pos.push(side * sec.pts[j][0], sec.pts[j][1], z);
          uv.push(side < 0 ? 0.5 * t : 0.5 + 0.5 * (1 - t), sec.s[j]);
        }
      }
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < K - 1; j++) {
          const a = base + i * K + j, b = a + K, c = b + 1, d = a + 1;
          if (side > 0) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  function transomGeometry() {
    const { pts } = section(0);
    const ring = [...pts.slice().reverse().map((p) => [-p[0], p[1]]), ...pts.slice(1)];
    const hbt = hb(0), y0 = pts[0][1], y1 = pts[K - 1][1], z = zAt(0);
    return polyGeo(ring.map(([x, y]) => V(x, y, z)), ring.map(([x, y]) => [0.5 - x / (2 * hbt), (y - y0) / (y1 - y0)]));
  }

  // point on the sheer line in plan, offset `off` along the outward plan normal (+X side)
  function planPt(t, off) {
    const e = 0.004, t1 = Math.min(1, t + e), t0 = Math.max(0, t - e);
    const dx = hb(t1) - hb(t0), dz = zAt(t1) - zAt(t0), len = Math.hypot(dx, dz) || 1;
    return [hb(t) + off * (dz / len), zAt(t) + off * (-dx / len)];
  }

  // a line round the sheer: +X stern -> bow -> -X stern, offset in plan and height
  function sheerLine(off, yOff, t0 = 0, t1 = 0.985, tip = true, tailZ = null) {
    const right = [];
    if (tailZ !== null) { const [x] = planPt(t0, off); right.push(V(x, ys(t0) + yOff, tailZ)); }
    for (const t of ts) {
      if (t < t0 || t > t1) continue;
      const [x, z] = planPt(t, off);
      right.push(V(x, ys(t) + yOff, z));
    }
    const left = right.slice().reverse().map((p) => V(-p.x, p.y, p.z));
    const mid = tip ? [V(0, ys(1) + yOff, zAt(1) + off)] : [];
    return [...right, ...mid, ...left];
  }

  return { o, ts, zAt, tAt, hb, ys, yk, section, interpY, bottomPoint, sidesGeometry, transomGeometry, planPt, sheerLine };
}

// Deck lofted on the sheer, with optional sunken cockpits [{ z0, z1, sole }].
function makeDeck(hull, { cockpits = [], gw = 0.1, cam = 0.03 } = {}) {
  let tl = hull.ts.slice();
  for (const c of cockpits) {
    for (const z of [c.z0, c.z1]) { const t = hull.tAt(z); if (t > 0.003 && t < 0.997) tl.push(t - 0.002, t + 0.002); }
  }
  tl = tl.filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 1e-4);
  const solAt = (z) => { for (const c of cockpits) if (z >= c.z0 - 1e-6 && z <= c.z1 + 1e-6) return c.sole; return null; };
  const half = hull.o.B / 2;
  const row = (t) => {
    const B = Math.max(0, hull.hb(t) - 0.004), Y = hull.ys(t) - 0.002, z = hull.zAt(t);
    const g = Math.min(gw, B * 0.45), sole = solAt(z);
    if (sole !== null) return [[-B, Y], [-B + g, Y], [-B + g, sole], [0, sole], [B - g, sole], [B - g, Y], [B, Y]];
    const yi = Y + cam * 0.35;
    return [[-B, Y], [-B + g, yi], [-B + g, yi], [0, Y + cam], [B - g, yi], [B - g, yi], [B, Y]];
  };
  const pos = [], uv = [], idx = [];
  tl.forEach((t) => {
    const z = hull.zAt(t);
    row(t).forEach(([x, y]) => { pos.push(x, y, z); uv.push(x / (2 * half) + 0.5, z / 2); });
  });
  for (let i = 0; i < tl.length - 1; i++) {
    for (let j = 0; j < 6; j++) {
      const a = i * 7 + j, b = a + 7, c = b + 1, d = a + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // height of the deck top at (x, z), for placing things on it
  const top = (x, z) => {
    const t = Math.min(1, Math.max(0, hull.tAt(z))), sole = solAt(z);
    if (sole !== null) return sole;
    const B = hull.hb(t), Y = hull.ys(t);
    const g = Math.min(gw, B * 0.45), ax = Math.abs(x);
    if (ax <= B - g) return Y + cam - (cam * 0.65) * (ax / Math.max(1e-6, B - g));
    return Y + cam * 0.35 * (1 - (ax - (B - g)) / Math.max(1e-6, g));
  };
  return { geo, top };
}

// Paints the hull-side texture. Columns run along the boat; the left half of the canvas is
// the -X side (bow on the right), the right half the +X side (bow on the left).
function paintHull(hull, W, H, draw) {
  const c = makeCanvas(W, H), ctx = c.getContext('2d');
  const HW = W / 2, L = hull.o.L;
  const cols = [];
  for (let k = 0; k < HW; k++) {
    const t = (k + 0.5) / HW;
    const { pts, s } = hull.section(t);
    cols.push({ t, pts, s, ys: hull.ys(t), z: hull.zAt(t) });
  }
  const sOf = (col, y) => {
    const { pts, s } = col;
    if (y <= pts[0][1]) return 0;
    for (let j = 0; j < pts.length - 1; j++) {
      const y0 = pts[j][1], y1 = pts[j + 1][1];
      if (y >= y0 && y <= y1 && y1 > y0) return s[j] + (s[j + 1] - s[j]) * (y - y0) / (y1 - y0);
    }
    return 1;
  };
  const colPx = (k, side) => (side < 0 ? k : HW + (HW - 1 - k));
  const api = {
    ctx, W, H,
    fill(color) { ctx.fillStyle = css(color); ctx.fillRect(0, 0, W, H); },
    // fill between heights given per column by f(col) -> [y0, y1]
    region(f, color, t0 = 0, t1 = 1) {
      ctx.fillStyle = typeof color === 'string' ? color : css(color);
      for (let k = 0; k < HW; k++) {
        const col = cols[k];
        if (col.t < t0 || col.t > t1) continue;
        const r = f(col);
        if (!r) continue;
        const top = (1 - sOf(col, r[1])) * H, bot = (1 - sOf(col, r[0])) * H;
        if (bot - top <= 0) continue;
        for (const side of [-1, 1]) ctx.fillRect(colPx(k, side), top, 1.02, bot - top);
      }
    },
    band(y0, y1, color, t0, t1) { api.region(() => [y0, y1], color, t0, t1); },
    sheerBand(d0, d1, color, t0, t1) { api.region((col) => [col.ys - d1, col.ys - d0], color, t0, t1); },
    checkers(f, rows, sq, c1, c2, t0 = 0, t1 = 1) {
      for (let k = 0; k < HW; k++) {
        const col = cols[k];
        if (col.t < t0 || col.t > t1) continue;
        const [y0, y1] = f(col), cell = Math.floor((col.z + 100) / sq);
        for (let r = 0; r < rows; r++) {
          const ya = y0 + (y1 - y0) * r / rows, yb = y0 + (y1 - y0) * (r + 1) / rows;
          const top = (1 - sOf(col, yb)) * H, bot = (1 - sOf(col, ya)) * H;
          ctx.fillStyle = css((cell + r) % 2 === 0 ? c1 : c2);
          for (const side of [-1, 1]) ctx.fillRect(colPx(k, side), top, 1.02, bot - top);
        }
      }
    },
    text(str, tc, yc, h, maxW, color, outline = null, weight = 900) {
      const k = Math.min(HW - 1, Math.max(0, Math.round(tc * HW - 0.5))), col = cols[k];
      const top = (1 - sOf(col, yc + h / 2)) * H, bot = (1 - sOf(col, yc - h / 2)) * H;
      const hp = bot - top, cy = (top + bot) / 2;
      const sx = (HW / L) / (hp / h);
      for (const side of [-1, 1]) {
        const cx = colPx(k, side);
        ctx.save();
        ctx.translate(cx, cy);
        let size = hp;
        ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
        const wpx = ctx.measureText(str).width * sx, maxPx = maxW * HW / L;
        if (wpx > maxPx) { size *= maxPx / wpx; ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`; }
        ctx.scale(sx, 1);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (outline !== null) { ctx.lineWidth = size * 0.12; ctx.lineJoin = 'round'; ctx.strokeStyle = css(outline); ctx.strokeText(str, 0, size * 0.04); }
        ctx.fillStyle = css(color);
        ctx.fillText(str, 0, size * 0.04);
        ctx.restore();
      }
    },
  };
  draw(api);
  return canvasTexture(c);
}

// ---------------------------------------------------------------- shared fittings
function outboard(mats, scale = 1) {
  const g = new THREE.Group();
  const cowl = new THREE.CapsuleGeometry(0.19, 0.30, 5, 14);
  cowl.scale(1.0, 1.0, 1.32);
  add(g, cowl, mats.cowl, 0, 0.37, -0.27);
  const lid = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, HALF_PI);
  lid.scale(0.17, 0.07, 0.22);
  add(g, lid, mats.cowl, 0, 0.71, -0.29);
  add(g, new THREE.BoxGeometry(0.40, 0.035, 0.40), mats.leg, 0, 0.06, -0.26);          // cowl lower edge
  add(g, new THREE.BoxGeometry(0.30, 0.22, 0.10), mats.metal, 0, -0.02, -0.04);          // transom clamp
  add(g, new THREE.BoxGeometry(0.17, 0.56, 0.24), mats.leg, 0, -0.24, -0.29);            // midsection
  add(g, new THREE.BoxGeometry(0.36, 0.022, 0.40), mats.leg, 0, -0.53, -0.31);           // anti-ventilation plate
  add(g, new THREE.BoxGeometry(0.10, 0.12, 0.22), mats.leg, 0, -0.59, -0.31);
  const torp = new THREE.SphereGeometry(1, 12, 8);
  torp.scale(0.075, 0.075, 0.21);
  add(g, torp, mats.leg, 0, -0.66, -0.31);
  add(g, new THREE.BoxGeometry(0.03, 0.15, 0.15), mats.leg, 0, -0.78, -0.36);            // skeg
  add(g, new THREE.CylinderGeometry(0.035, 0.035, 0.08, 10).rotateX(HALF_PI), mats.metal, 0, -0.66, -0.54);
  const blade = new THREE.BoxGeometry(0.06, 0.15, 0.012);
  for (let k = 0; k < 3; k++) {
    const b = add(g, blade, mats.metal, 0, 0, -0.55);
    const a = (k / 3) * Math.PI * 2;
    b.position.set(Math.sin(a) * 0.085, -0.66 + Math.cos(a) * 0.085, -0.55);
    b.rotation.set(0, 0.5, -a);
  }
  g.scale.setScalar(scale);
  return g;
}

function fender(parent, mat, ropeMat, x, yTop, z, yc, r = 0.085, len = 0.30) {
  add(parent, new THREE.CapsuleGeometry(r, len, 4, 10), mat, x, yc, z);
  add(parent, rod(V(x, yc + len / 2 + r, z), V(x * 0.985, yTop, z), 0.008, 4), ropeMat);
}

function sheerFenders(parent, hull, mat, ropeMat, zs, dropBelowSheer, maxHalf) {
  const r = 0.085;
  for (const z of zs) {
    const t = hull.tAt(z), yc = hull.ys(t) - dropBelowSheer;
    const xs = hull.interpY(t, yc, 'x');
    const x = Math.min(xs + r, maxHalf - r);
    for (const s of [1, -1]) fender(parent, mat, ropeMat, s * x, hull.ys(t) + 0.03, z, yc);
  }
}

// ---------------------------------------------------------------- 1. police boat
export function policeBoatModel() {
  const g = new THREE.Group();
  g.name = 'policeBoat';
  const M = {
    navy: std(0x18233d, { side: THREE.DoubleSide }),
    collar: std(0x5c6168, { roughness: 0.6 }),
    deck: std(0x353a42, { roughness: 0.8, side: THREE.DoubleSide, flatShading: true }),
    white: std(0xf2f3f1),
    glass: std(0x0a121c, { roughness: 0.12, metalness: 0.5, side: THREE.DoubleSide }),
    metal: std(0x9aa1a8, { metalness: 0.6, roughness: 0.35 }),
    dark: std(0x1b1d21, { metalness: 0.3 }),
    cowl: std(0x111214, { roughness: 0.35, metalness: 0.2 }),
    leg: std(0x24262a, { metalness: 0.3 }),
    lampWhite: std(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.8 }),
  };
  const hull = makeHull({
    z0: -3.02, L: 6.29, B: 1.84, tf: 0.90, tm: 0.40, pb: 1.7, qb: 1.0, f0: 0.03, f1: 0.10,
    sa: 0.78, sb: 1.02, sp: 2.4, keel: 0.70, k0: 0.45, kTip: 0.55, kExp: 1.6, n0: 1.12, n1: 1.0, c0: 0.06, c1: 0.45,
  });
  const hullTex = paintHull(hull, 2048, 512, (p) => {
    p.fill(0x18233d);
    p.band(0.11, 0.135, 0xffffff, 0.02, 0.98);
    p.checkers(() => [0.135, 0.50], 2, 0.36, 0x1546a8, 0xffd200, 0.02, 0.98);
    p.band(0.50, 0.525, 0xffffff, 0.02, 0.98);
  });
  const hullMat = std(0xffffff, { map: hullTex, side: THREE.DoubleSide });
  const h = add(g, hull.sidesGeometry(), hullMat); h.name = 'hull';
  add(g, hull.transomGeometry(), M.navy).name = 'hull';

  // inflatable collar round the sides and bow, tails ending behind the transom
  const R = 0.23;
  const path = hull.sheerLine(0.10, 0.03, 0, 0.985, true, -3.37);
  add(g, tube(path, R, 88, 12), M.collar).name = 'hull';
  for (const p of [path[0], path[path.length - 1]]) {
    const cap = new THREE.SphereGeometry(R, 14, 8);
    add(g, cap, M.collar, p.x, p.y, p.z);
  }

  // deck (self-draining, a little below the collar)
  const deck = makeDeck(hull, { cockpits: [{ z0: -3.03, z1: 2.2, sole: 0.68 }], gw: 0.05, cam: 0.03 });
  add(g, deck.geo, M.deck);

  // wheelhouse, a little forward of the middle
  const prof = [[-0.60, 0.70], [1.40, 0.70], [1.40, 1.30], [1.00, 2.22], [-0.55, 2.27], [-0.60, 2.22]];
  add(g, cabinGeo(prof, 1.60), M.white);
  slopedGlass(g, M.glass, [1.40, 1.30], [1.00, 2.22], 0.055, 0.10, 0.92, 0.68);
  sideWindows(g, M.glass, [[0.38, 1.55], [1.21, 1.55], [0.963, 2.12], [0.38, 2.12]], 0.803);
  sideWindows(g, M.glass, [[-0.50, 1.55], [0.28, 1.55], [0.28, 2.12], [-0.50, 2.12]], 0.803);
  add(g, quadGeo(V(0.55, 1.55, -0.653), V(-0.55, 1.55, -0.653), V(-0.55, 2.10, -0.653), V(0.55, 2.10, -0.653)), M.glass);
  const policeTex = textPanelTexture(1024, 256, '#f2f3f1', 'POLICE', '#0b1f4d');
  sidePanels(g, std(0xffffff, { map: policeTex, side: THREE.DoubleSide }), 0.804, -0.50, 1.28, 1.07, 1.50);

  // roof grab rails
  for (const s of [1, -1]) {
    add(g, rod(V(s * 0.62, 2.44, -0.42), V(s * 0.62, 2.44, 0.92), 0.022), M.metal);
    for (const z of [-0.35, 0.28, 0.86]) add(g, rod(V(s * 0.62, 2.26, z), V(s * 0.62, 2.44, z), 0.018, 6), M.metal);
  }
  // mast with blue beacons, white masthead light and a radar dome
  add(g, rod(V(0, 2.25, -0.25), V(0, 3.0, -0.25), 0.035), M.metal);
  add(g, new THREE.BoxGeometry(0.72, 0.04, 0.06), M.metal, 0, 2.78, -0.25);
  for (const s of [1, -1]) {
    add(g, new THREE.CylinderGeometry(0.07, 0.07, 0.03, 14), M.dark, s * 0.29, 2.815, -0.25);
    const beacon = add(g, new THREE.CylinderGeometry(0.06, 0.065, 0.13, 14), new THREE.MeshBasicMaterial({ color: 0x1f5bff }), s * 0.29, 2.895, -0.25);
    beacon.name = 'beacon-blue';
  }
  add(g, new THREE.CylinderGeometry(0.04, 0.04, 0.08, 10), M.lampWhite, 0, 3.04, -0.25);
  add(g, new THREE.CylinderGeometry(0.045, 0.045, 0.02, 10), M.dark, 0, 3.09, -0.25);
  add(g, new THREE.CylinderGeometry(0.21, 0.21, 0.10, 20), M.white, 0, 2.36, 0.70);
  const dome = new THREE.SphereGeometry(0.21, 20, 8, 0, Math.PI * 2, 0, HALF_PI);
  dome.scale(1, 0.55, 1);
  add(g, dome, M.white, 0, 2.41, 0.70);

  // twin outboards on the transom, towing post aft
  for (const s of [1, -1]) {
    const e = outboard(M, 1);
    e.position.set(s * 0.40, hull.ys(0), -3.02);
    g.add(e);
  }
  add(g, new THREE.CylinderGeometry(0.075, 0.09, 0.46, 12), M.metal, 0, 0.68 + 0.23, -2.35);
  add(g, rod(V(-0.17, 1.02, -2.35), V(0.17, 1.02, -2.35), 0.025), M.metal);
  add(g, new THREE.CylinderGeometry(0.10, 0.10, 0.03, 12), M.metal, 0, 1.15, -2.35);
  return finish(g);
}

// ---------------------------------------------------------------- 2. fire boat
export function fireBoatModel(port = 'Saltmouth') {
  const g = new THREE.Group();
  g.name = 'fireBoat';
  const M = {
    red: std(0xc4161c, { side: THREE.DoubleSide }),
    white: std(0xf3f3f1),
    yellow: std(0xffc20e),
    deck: std(0xb5b9be, { roughness: 0.8, side: THREE.DoubleSide, flatShading: true }),
    glass: std(0x101a26, { roughness: 0.12, metalness: 0.5, side: THREE.DoubleSide }),
    metal: std(0xc9ced3, { metalness: 0.6, roughness: 0.3 }),
    dark: std(0x222428, { metalness: 0.3 }),
    rub: std(0x18191b, { roughness: 0.6 }),
    fender: std(0xf0f0ee, { roughness: 0.5 }),
    rope: std(0x2b3d66, { roughness: 0.8 }),
    hose: std(0xe9c63a, { roughness: 0.6 }),
    flood: std(0xfff6d8, { emissive: 0xfff3c4, emissiveIntensity: 0.6 }),
  };
  const hull = makeHull({
    z0: -3.57, L: 7.12, B: 2.40, tf: 0.82, tm: 0.42, pb: 1.9, qb: 1.15, f0: 0.04, f1: 0.12,
    sa: 0.95, sb: 1.40, sp: 2.2, keel: 0.72, k0: 0.50, kTip: 0.80, kExp: 1.5, n0: 1.35, n1: 1.1, c0: 0.05, c1: 0.60,
  });
  const hullTex = paintHull(hull, 2048, 512, (p) => {
    p.fill(0xc4161c);
    p.band(-2, -0.02, 0x1d1e21);
    p.sheerBand(0, 0.22, 0xffffff);
    p.sheerBand(0.22, 0.245, 0x1d1e21);
    p.checkers((col) => [0.12, col.ys - 0.28], 3, 0.22, 0xffd400, 0xc4161c, 0, 0.12);
    p.text('FIRE RESCUE', 0.60, 0.56, 0.36, 3.6, 0xffffff, 0x7a0b0f);
  });
  add(g, hull.sidesGeometry(), std(0xffffff, { map: hullTex, side: THREE.DoubleSide })).name = 'hull';
  // transom: red with chequered corners
  const tc = makeCanvas(512, 256), tx = tc.getContext('2d');
  tx.fillStyle = '#c4161c'; tx.fillRect(0, 0, 512, 256);
  tx.fillStyle = '#ffffff'; tx.fillRect(0, 0, 512, 40);
  for (const x0 of [0, 512 - 120]) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
      tx.fillStyle = (i + j) % 2 ? '#c4161c' : '#ffd400';
      tx.fillRect(x0 + i * 30, 48 + j * 30, 30, 30);
    }
  }
  tx.fillStyle = '#ffffff'; tx.font = '900 46px Arial, Helvetica, sans-serif'; tx.textAlign = 'center'; tx.textBaseline = 'middle';
  tx.fillText(port.toUpperCase(), 256, 112);
  add(g, hull.transomGeometry(), std(0xffffff, { map: canvasTexture(tc), side: THREE.DoubleSide })).name = 'hull';
  add(g, tube(hull.sheerLine(0.012, -0.01, 0, 0.985, true), 0.045, 80, 6), M.rub).name = 'hull';

  // deck: open foredeck at the sheer, sunken working deck aft
  const deck = makeDeck(hull, { cockpits: [{ z0: -3.58, z1: -2.10, sole: 0.70 }], gw: 0.10, cam: 0.03 });
  add(g, deck.geo, M.deck);

  // wheelhouse, a little aft of the middle, yellow roof
  const prof = [[-2.05, 0.95], [0.20, 0.95], [0.20, 1.55], [0.02, 2.38], [-1.98, 2.40], [-2.05, 2.36]];
  add(g, cabinGeo(prof, 1.90), M.white);
  add(g, new THREE.BoxGeometry(2.02, 0.06, 2.34), M.yellow, 0, 2.475, -0.92);
  slopedGlass(g, M.glass, [0.20, 1.55], [0.02, 2.38], 0.055, 0.10, 0.90, 0.85);
  sideWindows(g, M.glass, [[-0.85, 1.70], [0.087, 1.70], [-0.032, 2.25], [-0.85, 2.25]], 0.953);
  sideWindows(g, M.glass, [[-1.92, 1.70], [-0.97, 1.70], [-0.97, 2.25], [-1.92, 2.25]], 0.953);
  add(g, quadGeo(V(0.6, 1.70, -2.103), V(-0.6, 1.70, -2.103), V(-0.6, 2.22, -2.103), V(0.6, 2.22, -2.103)), M.glass);
  // grab rails along the wheelhouse sides
  for (const s of [1, -1]) {
    add(g, rod(V(s * 1.0, 1.50, -1.90), V(s * 1.0, 1.50, -0.10), 0.02), M.metal);
    for (const z of [-1.85, -1.0, -0.15]) add(g, rod(V(s * 0.95, 1.50, z), V(s * 1.0, 1.50, z), 0.016, 6), M.metal);
  }
  // roof: blue beacon each side, floodlights facing forward
  for (const s of [1, -1]) {
    add(g, new THREE.CylinderGeometry(0.085, 0.085, 0.03, 14), M.dark, s * 0.82, 2.52, -0.45);
    const beacon = add(g, new THREE.CylinderGeometry(0.07, 0.075, 0.15, 14), new THREE.MeshBasicMaterial({ color: 0x1f5bff }), s * 0.82, 2.61, -0.45);
    beacon.name = 'beacon-blue';
    add(g, new THREE.BoxGeometry(0.22, 0.15, 0.12), M.dark, s * 0.38, 2.60, 0.02);
    add(g, quadGeo(V(s * 0.38 - 0.09, 2.54, 0.081), V(s * 0.38 + 0.09, 2.54, 0.081), V(s * 0.38 + 0.09, 2.66, 0.081), V(s * 0.38 - 0.09, 2.66, 0.081)), M.flood);
    add(g, new THREE.BoxGeometry(0.06, 0.06, 0.06), M.dark, s * 0.38, 2.51, 0.0);
  }

  // railings round the open foredeck
  const t0 = hull.tAt(0.35), rails = [0.32, 0.62];
  for (const hgt of rails) {
    add(g, tube(hull.sheerLine(-0.07, hgt, t0, 0.975, true), 0.02, 50, 5), M.metal);
  }
  const postTs = [];
  for (let z = 0.40; z < 3.2; z += 0.55) postTs.push(hull.tAt(z));
  for (const t of postTs) {
    const [x, z] = hull.planPt(t, -0.07);
    for (const s of [1, -1]) add(g, rod(V(s * x, hull.ys(t), z), V(s * x, hull.ys(t) + 0.62, z), 0.018, 6), M.metal);
  }
  add(g, rod(V(0, hull.ys(1), hull.zAt(1) - 0.07), V(0, hull.ys(1) + 0.62, hull.zAt(1) - 0.07), 0.018, 6), M.metal);
  // aft rail on the bulwark round the working deck
  {
    const pts = [];
    const tb = hull.tAt(-2.15);
    for (const t of hull.ts) { if (t > tb) break; if (t < 0.02) continue; const [x, z] = hull.planPt(t, -0.05); pts.push(V(x, hull.ys(t) + 0.30, z)); }
    const right = pts.slice().reverse();
    const left = pts.map((p) => V(-p.x, p.y, p.z));
    const zt = hull.zAt(0) + 0.06, xt = hull.hb(0) - 0.06, yt = hull.ys(0) + 0.30;
    const across = [V(xt, yt, zt + 0.06), V(xt - 0.08, yt, zt), V(0, yt, zt), V(-xt + 0.08, yt, zt), V(-xt, yt, zt + 0.06)];
    add(g, tube([...right, ...across, ...left], 0.02, 60, 5), M.metal);
    for (const zz of [-3.45, -2.8, -2.2]) {
      const t = hull.tAt(zz), [x, z] = hull.planPt(t, -0.05);
      for (const s of [1, -1]) add(g, rod(V(s * x, hull.ys(t), z), V(s * x, hull.ys(t) + 0.30, z), 0.018, 6), M.metal);
    }
  }

  // monitor plinth and mount on the flat foredeck
  const mz = 2.0, my = deck.top(0, mz);
  add(g, new THREE.CylinderGeometry(0.26, 0.30, 0.10, 20), M.dark, 0, my + 0.05, mz);
  const mount = new THREE.Object3D();
  mount.name = 'monitorMount';
  mount.position.set(0, my + 0.10, mz);
  g.add(mount);

  // hose reels on the aft deck
  for (const s of [1, -1]) {
    const x = s * 0.55, y = 0.70 + 0.32, z = -2.85;
    add(g, new THREE.CylinderGeometry(0.21, 0.21, 0.34, 18).rotateZ(HALF_PI), M.hose, x, y, z);
    for (const d of [-0.19, 0.19]) add(g, new THREE.CylinderGeometry(0.27, 0.27, 0.025, 18).rotateZ(HALF_PI), M.red, x + d, y, z);
    for (const d of [-0.2, 0.2]) add(g, new THREE.BoxGeometry(0.04, 0.32, 0.30), M.dark, x + d, 0.70 + 0.16, z);
    add(g, new THREE.CylinderGeometry(0.04, 0.04, 0.46, 10).rotateZ(HALF_PI), M.metal, x, y, z);
  }
  sheerFenders(g, hull, M.fender, M.rope, [-2.75, -1.45, 2.65], 0.55, 1.265);
  return finish(g);
}

// ---------------------------------------------------------------- 3. harbour launch
const LAUNCH_NUMBERS = ['SM 214', 'SM 37', 'SM 102', 'SM 58', 'SM 161', 'SM 9', 'SM 77', 'SM 140'];

function woodTexture() {
  const c = makeCanvas(512, 512), ctx = c.getContext('2d');
  const tones = ['#cfa66a', '#c79c5f', '#d6b077', '#c49a62', '#d1aa6e'];
  const pw = 512 / 22;
  for (let i = 0; i < 22; i++) {
    let y = 0;
    while (y < 512) {
      const len = 160 + Math.random() * 260;
      ctx.fillStyle = pick(tones);
      ctx.fillRect(i * pw, y, pw, len);
      ctx.fillStyle = 'rgba(90,60,30,0.35)';
      ctx.fillRect(i * pw, y, pw, 2);
      y += len;
    }
    ctx.fillStyle = '#5c4329';
    ctx.fillRect(i * pw + pw - 2, 0, 2, 512);
  }
  return canvasTexture(c, true);
}

export function launchModel(paint = 0x1f4e79) {
  const g = new THREE.Group();
  g.name = 'launch';
  const number = pick(LAUNCH_NUMBERS);
  const M = {
    paint: std(paint, { side: THREE.DoubleSide }),
    cream: std(0xf1e7cc),
    roof: std(0xfaf8f2),
    wood: std(0xffffff, { map: woodTexture(), roughness: 0.6, side: THREE.DoubleSide, flatShading: true }),
    varnish: std(0x9a6232, { roughness: 0.4 }),
    door: std(0x8a5a2e, { roughness: 0.55, side: THREE.DoubleSide }),
    glass: std(0x2a3a4a, { roughness: 0.1, metalness: 0.4, side: THREE.DoubleSide }),
    metal: std(0xc6ccd2, { metalness: 0.6, roughness: 0.3 }),
    brass: std(0xc9a13b, { metalness: 0.7, roughness: 0.3 }),
    orange: std(0xff5a14),
    whiteBand: std(0xffffff),
    fender: std(0x1d2b4a, { roughness: 0.5 }),
    rope: std(0xd2bd8e, { roughness: 0.85 }),
    lampWhite: std(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.8 }),
  };
  const hull = makeHull({
    z0: -3.57, L: 7.11, B: 2.36, tf: 0.70, tm: 0.46, pb: 2.2, qb: 1.7, f0: 0.03, f1: 0.10,
    sa: 0.85, sb: 1.28, sp: 2.0, keel: 0.62, k0: 0.60, kTip: 0.55, kExp: 1.9, n0: 2.3, n1: 1.7, c0: 0.18, c1: 0.60,
  });
  const light = luminance(paint) > 0.55;
  const hullTex = paintHull(hull, 2048, 512, (p) => {
    p.fill(paint);
    p.band(-2, -0.04, 0x5a1717);
    p.band(-0.04, 0.08, 0x7d1c1c);
    p.sheerBand(0, 0.24, 0xf1e7cc);
    p.sheerBand(0.24, 0.26, 0x3a2a1a);
    p.text(number, 0.86, 0.80, 0.24, 1.4, light ? 0x14213d : 0xf1e7cc, light ? null : 0x1a1a1a);
  });
  add(g, hull.sidesGeometry(), std(0xffffff, { map: hullTex, side: THREE.DoubleSide })).name = 'hull';
  add(g, hull.transomGeometry(), M.paint).name = 'hull';
  add(g, tube(hull.sheerLine(0.012, -0.012, 0, 0.985, true), 0.05, 80, 6), M.varnish).name = 'hull';
  // long keel
  {
    const sh = new THREE.Shape([new THREE.Vector2(-3.45, -0.58), new THREE.Vector2(1.6, -0.58), new THREE.Vector2(0.9, -0.74), new THREE.Vector2(-3.35, -0.74)]);
    const kg = new THREE.ExtrudeGeometry(sh, { depth: 0.08, bevelEnabled: false });
    kg.rotateY(-HALF_PI); kg.translate(0.04, 0, 0);
    add(g, kg, M.paint);
  }

  // wooden deck with an open cockpit aft
  const deck = makeDeck(hull, { cockpits: [{ z0: -3.58, z1: 0.05, sole: 0.45 }], gw: 0.12, cam: 0.04 });
  add(g, deck.geo, M.wood);

  // wheelhouse forward of the middle
  const prof = [[0.10, 0.45], [1.70, 0.45], [1.70, 1.50], [1.45, 2.12], [0.15, 2.16], [0.10, 2.13]];
  add(g, cabinGeo(prof, 1.60), M.cream);
  add(g, new THREE.BoxGeometry(1.76, 0.05, 1.86), M.roof, 0, 2.235, 0.93);
  add(g, new THREE.BoxGeometry(1.78, 0.04, 1.88), M.varnish, 0, 2.195, 0.93);
  slopedGlass(g, M.glass, [1.70, 1.50], [1.45, 2.12], 0.055, 0.12, 0.88, 0.66);
  sideWindows(g, M.glass, [[0.95, 1.55], [1.60, 1.55], [1.41, 2.02], [0.95, 2.02]], 0.803);
  sideWindows(g, M.glass, [[0.28, 1.55], [0.85, 1.55], [0.85, 2.02], [0.28, 2.02]], 0.803);
  // wooden door on the back, with a lifebuoy beside it
  const za = -0.004;
  add(g, quadGeo(V(0.29, 0.47, za), V(-0.29, 0.47, za), V(-0.29, 1.96, za), V(0.29, 1.96, za)), M.door);
  add(g, quadGeo(V(0.18, 1.48, za - 0.003), V(-0.18, 1.48, za - 0.003), V(-0.18, 1.84, za - 0.003), V(0.18, 1.84, za - 0.003)), M.glass);
  add(g, new THREE.BoxGeometry(0.03, 0.10, 0.04), M.brass, -0.22, 1.20, -0.02);
  add(g, new THREE.TorusGeometry(0.23, 0.055, 10, 28), M.orange, 0.56, 1.36, -0.07);
  for (let k = 0; k < 4; k++) {
    const band = add(g, new THREE.TorusGeometry(0.23, 0.058, 10, 4, Math.PI / 7), M.whiteBand, 0.56, 1.36, -0.07);
    band.rotation.z = k * HALF_PI - Math.PI / 14;
  }

  // bench seat across the stern
  const bw = 0.72;
  add(g, new THREE.BoxGeometry(bw * 2, 0.36, 0.40), M.varnish, 0, 0.45 + 0.18, -3.12);
  add(g, new THREE.BoxGeometry(bw * 2 + 0.06, 0.05, 0.46), M.wood, 0, 0.45 + 0.385, -3.12);

  // short mast with a white light
  add(g, rod(V(0, 2.26, 0.60), V(0, 3.04, 0.60), 0.03), M.roof);
  add(g, new THREE.CylinderGeometry(0.04, 0.04, 0.08, 10), M.lampWhite, 0, 3.08, 0.60);
  add(g, new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10), M.varnish, 0, 3.13, 0.60);

  // coil of rope on the foredeck
  const rz = 2.55, rx = 0.28, ry = deck.top(rx, rz);
  for (let k = 0; k < 3; k++) {
    const ring = add(g, new THREE.TorusGeometry(0.17 - k * 0.025, 0.026, 6, 20), M.rope, rx, ry + 0.026 + k * 0.045, rz);
    ring.rotation.x = HALF_PI;
  }
  add(g, new THREE.BoxGeometry(0.06, 0.05, 0.22), M.metal, -0.35, deck.top(-0.35, 3.0) + 0.025, 3.0);   // bow cleat
  sheerFenders(g, hull, M.fender, M.rope, [-2.6, -1.0, 0.6], 0.50, 1.265);
  return finish(g);
}

// ---------------------------------------------------------------- 4. speedboat
export function speedboatModel(paint = 0xb3121b) {
  const g = new THREE.Group();
  g.name = 'speedboat';
  const lightPaint = luminance(paint) > 0.5;
  const stripe = lightPaint ? 0x1b1e24 : 0xf5f5f5;
  const accent = lightPaint ? 0xd21f2b : 0xc8ccd2;
  const M = {
    paint: std(paint, { side: THREE.DoubleSide }),
    deck: std(0xf6f6f3, { side: THREE.DoubleSide, flatShading: true }),
    vinyl: std(0xf1ede4, { roughness: 0.55 }),
    vinylDark: std(0x2c2f35, { roughness: 0.55 }),
    chrome: std(0xe2e6ea, { metalness: 0.9, roughness: 0.18 }),
    screen: std(0x1c2c3c, { roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    rub: std(0x1a1b1d, { roughness: 0.5 }),
    cowl: std(0x0f1012, { roughness: 0.3, metalness: 0.25 }),
    leg: std(0x202226, { metalness: 0.3 }),
    metal: std(0xa9b0b7, { metalness: 0.6, roughness: 0.3 }),
  };
  const hull = makeHull({
    z0: -2.46, L: 5.56, B: 2.23, tf: 0.90, tm: 0.36, pb: 1.45, qb: 0.85, f0: 0.05, f1: 0.16,
    sa: 0.55, sb: 0.86, sp: 2.0, keel: 0.62, k0: 0.35, kTip: 0.58, kExp: 1.4, n0: 1.05, n1: 0.95, c0: 0.02, c1: 0.42,
  });
  const hullTex = paintHull(hull, 2048, 512, (p) => {
    p.fill(paint);
    p.band(-2, -0.03, 0x15161a);
    // go-faster stripe sweeping up to a point near the bow
    const yc = (col) => 0.30 + 0.22 * col.t * col.t;
    const hw = (col) => 0.075 * Math.max(0, 1 - Math.pow(col.t / 0.93, 3));
    p.region((col) => [yc(col) - hw(col), yc(col) + hw(col)], stripe, 0, 0.93);
    p.region((col) => [yc(col) - hw(col) - 0.045, yc(col) - hw(col) - 0.025], accent, 0, 0.88);
  });
  add(g, hull.sidesGeometry(), std(0xffffff, { map: hullTex, side: THREE.DoubleSide })).name = 'hull';
  add(g, hull.transomGeometry(), M.paint).name = 'hull';
  add(g, tube(hull.sheerLine(0.01, -0.01, 0, 0.985, true), 0.03, 80, 6), M.rub).name = 'hull';
  // spray rails and chine rails
  for (const fr of [0.42, 0.72, 1.0]) {
    for (const s of [1, -1]) {
      const pts = [];
      for (const t of hull.ts) {
        if (t > 0.82) break;
        const [x, y] = hull.bottomPoint(t, fr);
        pts.push(V(s * (x + 0.006), y - 0.004, hull.zAt(t)));
      }
      add(g, tube(pts, fr === 1 ? 0.02 : 0.015, 26, 4), M.paint).name = 'hull';
    }
  }
  // swim platform pods either side of the engine, reaching to the stern of the box
  {
    const { pts } = hull.section(0);
    for (const s of [1, -1]) {
      const poly = [[0.34, 0.12]];
      const xb = hull.interpY(0, 0.12, 'x');
      poly.push([xb, 0.12]);
      for (const [x, y] of pts) if (y > 0.12) poly.push([x, y]);
      poly.push([0.34, hull.ys(0)]);
      const sh = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(s * x, y)));
      const pg = new THREE.ExtrudeGeometry(sh, { depth: 0.64, bevelEnabled: false });
      pg.translate(0, 0, -3.10);
      add(g, pg, M.paint).name = 'hull';
      add(g, new THREE.BoxGeometry(hull.hb(0) - 0.34, 0.025, 0.64), M.deck, s * (0.34 + hull.hb(0)) / 2, hull.ys(0) + 0.012, -2.78);
    }
  }

  // white deck with the open cockpit
  const deck = makeDeck(hull, { cockpits: [{ z0: -2.47, z1: 0.45, sole: 0.22 }], gw: 0.15, cam: 0.05 });
  add(g, deck.geo, M.deck);

  // curved tinted wraparound windscreen
  {
    const n = 18, ax = hull.hb(hull.tAt(0.30)) - 0.12, zc = 0.30, az = 0.62;
    const bot = [], topP = [];
    for (let k = 0; k <= n; k++) {
      const th = Math.PI * k / n, x = ax * Math.cos(th), z = zc + az * Math.sin(th);
      const y = deck.top(x, Math.max(z, 0.47));
      bot.push(V(x, y, z));
      topP.push(V(x * 0.93, y + 0.40, z - 0.26 * Math.sin(th) - 0.06));
    }
    const pos = [], idx = [];
    for (let k = 0; k <= n; k++) { pos.push(bot[k].x, bot[k].y, bot[k].z, topP[k].x, topP[k].y, topP[k].z); }
    for (let k = 0; k < n; k++) { const a = 2 * k; idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    sg.setIndex(idx);
    sg.computeVertexNormals();
    add(g, sg, M.screen);
    add(g, tube(topP, 0.014, 24, 6), M.chrome);
    add(g, tube(bot, 0.018, 24, 5), M.rub);
    for (const k of [0, n]) add(g, rod(bot[k], topP[k], 0.016, 6), M.chrome);
  }
  // helm console with wheel (starboard) and dash
  add(g, new THREE.BoxGeometry(0.62, 0.50, 0.32), M.deck, -0.42, 0.22 + 0.25, 0.40);
  add(g, new THREE.BoxGeometry(0.62, 0.04, 0.34), M.vinylDark, -0.42, 0.73, 0.40);
  const wheel = add(g, new THREE.TorusGeometry(0.15, 0.018, 8, 22), M.vinylDark, -0.42, 0.86, 0.22);
  wheel.rotation.x = -0.5;

  // two bucket seats
  for (const s of [1, -1]) {
    const x = s * 0.42, z = -0.18, y0 = 0.22;
    add(g, new THREE.CylinderGeometry(0.06, 0.09, 0.24, 10), M.metal, x, y0 + 0.12, z);
    add(g, new THREE.BoxGeometry(0.50, 0.12, 0.48), M.vinyl, x, y0 + 0.30, z);
    for (const d of [-0.25, 0.25]) add(g, new THREE.BoxGeometry(0.07, 0.20, 0.46), M.vinylDark, x + d, y0 + 0.38, z);
    const back = add(g, new THREE.BoxGeometry(0.50, 0.62, 0.11), M.vinyl, x, y0 + 0.62, z - 0.26);
    back.rotation.x = -0.18;
    const wing = add(g, new THREE.BoxGeometry(0.56, 0.50, 0.08), M.vinylDark, x, y0 + 0.58, z - 0.31);
    wing.rotation.x = -0.18;
  }
  // padded bench across the back
  add(g, new THREE.BoxGeometry(1.70, 0.30, 0.46), M.deck, 0, 0.22 + 0.15, -2.18);
  add(g, new THREE.BoxGeometry(1.72, 0.11, 0.48), M.vinyl, 0, 0.22 + 0.355, -2.18);
  const backrest = add(g, new THREE.BoxGeometry(1.72, 0.36, 0.11), M.vinyl, 0, 0.22 + 0.58, -2.40);
  backrest.rotation.x = -0.2;
  add(g, new THREE.BoxGeometry(1.74, 0.04, 0.49), M.vinylDark, 0, 0.22 + 0.30, -2.18);

  // chrome grab rails along the cockpit gunwales and on the foredeck
  for (const s of [1, -1]) {
    const pts = [];
    for (const z of [-1.9, -1.2, -0.5]) {
      const t = hull.tAt(z), x = s * (hull.hb(t) - 0.07), y = hull.ys(t);
      pts.push([x, y, z]);
    }
    add(g, rod(V(pts[0][0], pts[0][1] + 0.12, pts[0][2]), V(pts[2][0], pts[2][1] + 0.12, pts[2][2]), 0.016), M.chrome);
    for (const [x, y, z] of pts) add(g, rod(V(x, y, z), V(x, y + 0.12, z), 0.014, 6), M.chrome);
    const f0 = hull.tAt(2.1), f1 = hull.tAt(2.75);
    const [xa, za] = hull.planPt(f0, -0.10), [xb, zb] = hull.planPt(f1, -0.10);
    add(g, rod(V(s * xa, hull.ys(f0) + 0.09, za), V(s * xb, hull.ys(f1) + 0.09, zb), 0.014), M.chrome);
    for (const [xx, tt, zz] of [[xa, f0, za], [xb, f1, zb]]) add(g, rod(V(s * xx, hull.ys(tt), zz), V(s * xx, hull.ys(tt) + 0.09, zz), 0.012, 6), M.chrome);
  }

  // big black outboard on the stern
  const e = outboard(M, 1.12);
  e.position.set(0, hull.ys(0), -2.46);
  g.add(e);
  return finish(g);
}
