// Texture on the buildings.
//
// "Building textures." After the ground (world/groundtex.js: "Amazing job with the textures"), the houses
// were the flattest thing left: every wall one colour from corner to corner. The same idea as the ground:
// textures drawn here, not downloaded, mapped by where a point is in the world, multiplied over the colours
// already there, so a pink house is still pink, now pink brick.
//
// Every face of a building mesh is sorted by which way it faces: walls (near vertical) get brick -- or, in
// Ashfield City, concrete panels -- and anything sloped or flat on top gets roof tiles (or, in the city, a
// gravel roof). The mesh keeps one geometry with two material groups, walls then roofs: one more draw call
// per building mesh, which is a handful in all. Doors and windows are faces like any other, dark enough that
// the pattern barely shows on them.
//
// `window.__flatBuildings = true` before load leaves them as they were, to compare.

import * as THREE from 'three';

const SIZE = 512;
const cache = {};

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

function toTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A canvas filled with a grey, and its context. */
function canvas(grey, size = SIZE) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = `rgb(${grey},${grey},${grey})`;
  x.fillRect(0, 0, size, size);
  return { c, x };
}

/**
 * Fine speckle over everything, so no surface is perfectly flat.
 *
 * White or black with the speck's strength as globalAlpha, not an rgba() string made and read for every one of the
 * 56,000 a texture: in a fifth to a half of the time (0.7 s of Wexbury's load was these textures), and as near the
 * same pixels as makes none -- compared, every one, the gravel is identical, and of the brick's, the panels' and the
 * roof's 6.3 million colour values 21 are one step (of 255) different.
 */
function speckle(x, r, n, amt, size = SIZE) {
  let was = -1;
  for (let k = 0; k < n; k++) {
    const light = r() < 0.5 ? 1 : 0;
    if (light !== was) { x.fillStyle = light ? '#ffffff' : '#000000'; was = light; }
    x.globalAlpha = amt * r();
    x.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2);
  }
  x.globalAlpha = 1;
}

/**
 * Weathering: broad soft patches, lighter and darker, wrapped at the edges, so a wall is not the same tile of
 * texture over and over. "I can see the repeating pattern on the houses. So can you like randomize it?"
 */
function weather(x, r, n, size) {
  for (let k = 0; k < n; k++) {
    const px = r() * size, py = r() * size, rad = size * (0.06 + r() * 0.16);
    const dark = r() < 0.6;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const g = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, rad);
        g.addColorStop(0, dark ? `rgba(30,25,20,${0.08 + r() * 0.1})` : `rgba(255,250,240,${0.06 + r() * 0.08})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = g;
        x.fillRect(px + ox - rad, py + oy - rad, rad * 2, rad * 2);
      }
    }
  }
}

/**
 * Brick, stretcher bond: 48 courses and 16 bricks a course over BRICK_TILE metres (about 20 by 6.7 cm a
 * brick), each brick its own shade, mortar lighter between, weathered in patches. Mean about 0.78: fainter
 * than this did not show past a few metres. 1.6 m of it at first, which repeated visibly along a wall.
 */
const BRICK_TILE = 3.2;
function brickTexture() {
  if (cache.brick) return cache.brick;
  const r = rng(11);
  const B = SIZE * 2;
  const { c, x } = canvas(250, B);
  const rows = 48, per = 16, bh = B / rows, bw = B / per, m = 4;
  for (let row = 0; row < rows; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let k = -1; k < per; k++) {
      const v = Math.round(255 * (0.6 + r() * 0.22));
      x.fillStyle = `rgb(${v},${Math.round(v * 0.97)},${Math.round(v * 0.95)})`;
      x.fillRect(off + k * bw + m / 2, row * bh + m / 2, bw - m, bh - m);
    }
  }
  weather(x, r, 26, B);
  speckle(x, r, 56000, 0.12, B);
  cache.brick = toTexture(c);
  return cache.brick;
}

/** Concrete panels for the city: 3 by 1.5 m slabs (half that read as bathroom tiles on a tower) with dark joints, streaked by weather. Mean about 0.88. */
const PANEL_TILE = 6;
function panelTexture() {
  if (cache.panel) return cache.panel;
  const r = rng(23);
  const { c, x } = canvas(232);
  const cols = 2, rows = 4, pw = SIZE / cols, ph = SIZE / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const v = Math.round(255 * (0.84 + r() * 0.1));
      x.fillStyle = `rgb(${v},${v},${v})`;
      x.fillRect(i * pw + 2, j * ph + 2, pw - 4, ph - 4);
    }
  }
  // Rain streaks down from the joints.
  for (let k = 0; k < 90; k++) {
    const sx = r() * SIZE, sy = Math.floor(r() * rows) * ph, len = ph * (0.3 + r() * 0.7);
    const gr = x.createLinearGradient(0, sy, 0, sy + len);
    gr.addColorStop(0, `rgba(0,0,0,${0.08 + r() * 0.08})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr;
    x.fillRect(sx, sy, 2 + r() * 5, len);
  }
  speckle(x, r, 12000, 0.1);
  cache.panel = toTexture(c);
  return cache.panel;
}

/** Roof tiles: courses of overlapping tiles, each course shadowed along its lower edge. Mean about 0.82. */
const TILE_TILE = 1.2;
function roofTexture() {
  if (cache.roof) return cache.roof;
  const r = rng(37);
  const { c, x } = canvas(230);
  const rows = 6, per = 4, th = SIZE / rows, tw = SIZE / per;
  for (let row = 0; row < rows; row++) {
    const off = row % 2 ? tw / 2 : 0;
    for (let k = -1; k < per; k++) {
      const v = Math.round(255 * (0.68 + r() * 0.2));
      const gr = x.createLinearGradient(0, row * th, 0, (row + 1) * th);
      gr.addColorStop(0, `rgb(${v},${v},${v})`);
      gr.addColorStop(0.85, `rgb(${Math.round(v * 0.9)},${Math.round(v * 0.9)},${Math.round(v * 0.9)})`);
      gr.addColorStop(1, `rgb(${Math.round(v * 0.4)},${Math.round(v * 0.4)},${Math.round(v * 0.4)})`);
      x.fillStyle = gr;
      x.fillRect(off + k * tw + 2, row * th, tw - 4, th);
    }
  }
  speckle(x, r, 10000, 0.14);
  cache.roof = toTexture(c);
  return cache.roof;
}

/** A flat roof of gravel and tar, for the city's tops. Mean about 0.85. */
function gravelTexture() {
  if (cache.gravel) return cache.gravel;
  const r = rng(53);
  const { c, x } = canvas(216);
  speckle(x, r, 60000, 0.35);
  cache.gravel = toTexture(c);
  return cache.gravel;
}

function faceHash(a, b, c) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c, 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 13;
  return h >>> 0;
}

/**
 * Give a building mesh its textures. `style` 'brick' (towns, villages, farms) or 'panel' (the city). The
 * geometry is non-indexed with a flat normal per face (util/meshbuild.js), so each triangle is sorted on
 * its own: walls first, roofs after, as two groups.
 */
export function buildingDetail(mesh, style = 'brick') {
  if (window.__flatBuildings || !mesh || !mesh.geometry || mesh.geometry.index) return mesh;
  const geo = mesh.geometry;
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const tris = pos.count / 3;
  const wallTile = style === 'panel' ? PANEL_TILE : BRICK_TILE;
  const roofTile = style === 'panel' ? 3 : TILE_TILE;
  const walls = [], roofs = [];
  for (let t = 0; t < tris; t++) (Math.abs(nor.getY(t * 3)) < 0.35 ? walls : roofs).push(t);
  const order = walls.concat(roofs);
  const out = {};
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name];
    out[name] = new Float32Array(a.count * a.itemSize);
  }
  const uv = new Float32Array(pos.count * 2);
  let w = 0;
  for (const t of order) {
    const nx = nor.getX(t * 3), ny = nor.getY(t * 3), nz = nor.getZ(t * 3);
    const wall = Math.abs(ny) < 0.35;
    // Along the face, level: the horizontal at right angles to the way it faces.
    let hx = nz, hz = -nx;
    const hl = Math.hypot(hx, hz);
    if (hl > 1e-3) { hx /= hl; hz /= hl; } else { hx = 1; hz = 0; }
    // Each wall its own place in the texture, and every other one mirrored, so neighbouring walls and
    // houses do not repeat the same bricks: from the plane the face lies in, which both triangles of a
    // wall share.
    const plane = Math.round((pos.getX(t * 3) * nx + pos.getY(t * 3) * ny + pos.getZ(t * 3) * nz) * 4);
    const hsh = faceHash(Math.round(nx * 50), Math.round(nz * 50), plane);
    const ou = (hsh & 1023) / 1024, ov = ((hsh >>> 10) & 1023) / 1024, flip = (hsh >>> 20) & 1 ? -1 : 1;
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k, o = w * 3 + k;
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.attributes[name];
        for (let c = 0; c < a.itemSize; c++) out[name][o * a.itemSize + c] = a.array[i * a.itemSize + c];
      }
      const x = pos.getX(i) + mesh.position.x, y = pos.getY(i) + mesh.position.y, z = pos.getZ(i) + mesh.position.z;
      if (wall) {
        uv[o * 2] = flip * (x * hx + z * hz) / wallTile + ou;
        uv[o * 2 + 1] = y / wallTile + ov;
      } else if (hl > 0.05) {
        // A slope: courses run along it, level; the other way is distance down the slope (the
        // horizontal the face looks along, stretched by how steep it is).
        const dx = -hz, dz = hx;
        uv[o * 2] = flip * (x * hx + z * hz) / roofTile + ou;
        uv[o * 2 + 1] = -(x * dx + z * dz) / Math.max(0.2, Math.abs(ny)) / roofTile + ov;
      } else {
        uv[o * 2] = x / roofTile;
        uv[o * 2 + 1] = z / roofTile;
      }
    }
    w++;
  }
  for (const name of Object.keys(out)) geo.setAttribute(name, new THREE.BufferAttribute(out[name], geo.attributes[name].itemSize));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.clearGroups();
  geo.addGroup(0, walls.length * 3, 0);
  geo.addGroup(walls.length * 3, roofs.length * 3, 1);
  const base = mesh.material;
  const wm = base.clone();
  wm.map = style === 'panel' ? panelTexture() : brickTexture();
  const rm = base.clone();
  rm.map = style === 'panel' ? gravelTexture() : roofTexture();
  mesh.material = [wm, rm];
  return mesh;
}

/** Rock: blotched grey, speckled, a few cracks. Mean about 0.85, so the vertex colour still says which rock. */
function rockTexture() {
  if (cache.rock) return cache.rock;
  const r = rng(71);
  const { c, x } = canvas(214);
  for (let k = 0; k < 90; k++) {
    x.globalAlpha = 0.08 + r() * 0.12;
    x.fillStyle = r() < 0.55 ? '#000000' : '#ffffff';
    x.beginPath();
    x.ellipse(r() * SIZE, r() * SIZE, 6 + r() * 30, 4 + r() * 18, r() * Math.PI, 0, Math.PI * 2);
    x.fill();
  }
  x.globalAlpha = 0.35;
  x.strokeStyle = '#2a2a2a';
  for (let k = 0; k < 14; k++) {
    let px = r() * SIZE, pz = r() * SIZE;
    x.lineWidth = 0.6 + r() * 1.2;
    x.beginPath(); x.moveTo(px, pz);
    for (let s = 0; s < 6; s++) { px += (r() - 0.5) * 30; pz += (r() - 0.5) * 30; x.lineTo(px, pz); }
    x.stroke();
  }
  x.globalAlpha = 1;
  speckle(x, r, 40000, 0.3);
  cache.rock = toTexture(c);
  return cache.rock;
}

/**
 * Give a mesh of rocks (Saltmouth's boulders and sea stacks) a stone grain: "they're not textures". Each triangle mapped from the
 * world plane it most faces, ROCK_TILE m to the repeat; the texture on the material's map, its vertex colours kept.
 */
const ROCK_TILE = 2.6;
export function rockDetail(mesh, tex = 'rock', tile = ROCK_TILE) {
  if (window.__flatRocks || !mesh || !mesh.geometry || mesh.geometry.index) return mesh;
  const geo = mesh.geometry, pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let t = 0; t < pos.count / 3; t++) {
    const ax = Math.abs(nor.getX(t * 3)), ay = Math.abs(nor.getY(t * 3)), az = Math.abs(nor.getZ(t * 3));
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k, X = pos.getX(i), Y = pos.getY(i), Z = pos.getZ(i);
      const [u, v] = ay >= ax && ay >= az ? [X, Z] : ax >= az ? [Z, Y] : [X, Y];
      uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  mesh.material.map = tex === 'wood' ? woodTexture() : rockTexture();
  mesh.material.needsUpdate = true;
  return mesh;
}

/** A tunnel's lining: square tiles in a grout grid, grimed toward the bottom of the repeat. Mean about 0.9. */
export function tunnelTexture() {
  if (cache.tunnel) return cache.tunnel;
  const r = rng(83);
  const { c, x } = canvas(236);
  const n = 8, t = SIZE / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = 222 + Math.floor(r() * 26);
      x.fillStyle = `rgb(${v},${v},${v - 4})`;
      x.fillRect(i * t + 2, j * t + 2, t - 4, t - 4);
    }
  }
  x.fillStyle = '#000000';
  for (let k = 0; k < 220; k++) { x.globalAlpha = 0.03 + r() * 0.05; x.fillRect(r() * SIZE, r() * SIZE, 4 + r() * 50, 2 + r() * 12); }
  x.globalAlpha = 1;
  speckle(x, r, 20000, 0.16);
  cache.tunnel = toTexture(c);
  return cache.tunnel;
}

/**
 * Boards: planks of a few greys with dark joints and a grain along them, for the pier's deck and the beach huts ("just double check
 * everything has textures"). Mean about 0.85 so the vertex colour still says the paint. rockDetail(mesh, 'wood', tile).
 */
function woodTexture() {
  if (cache.wood) return cache.wood;
  const r = rng(97);
  const { c, x } = canvas(220);
  const n = 8, t = SIZE / n;
  for (let i = 0; i < n; i++) {
    const v = 200 + Math.floor(r() * 40);
    x.fillStyle = `rgb(${v},${v},${v})`;
    x.fillRect(0, i * t, SIZE, t);
    x.globalAlpha = 0.12;
    x.strokeStyle = '#000000';
    for (let k = 0; k < 6; k++) {
      const y = i * t + r() * t;
      x.lineWidth = 0.5 + r();
      x.beginPath(); x.moveTo(0, y); x.bezierCurveTo(SIZE * 0.3, y + (r() - 0.5) * 6, SIZE * 0.7, y + (r() - 0.5) * 6, SIZE, y); x.stroke();
    }
    x.globalAlpha = 1;
    x.fillStyle = '#4a4a4a';
    x.fillRect(0, i * t, SIZE, 2);
    // A butt joint somewhere along each plank.
    x.fillRect(Math.floor(r() * SIZE), i * t, 2, t);
  }
  speckle(x, r, 20000, 0.18);
  cache.wood = toTexture(c);
  return cache.wood;
}
