// Looks for your car, bought with coins (game/coins.js).
//
// "Unless we add a whole menu for cosmetics to make your car look nice. Like spoilers and all this stuff, and you can spend the
// coins that you get ... make sure it's pretty hard to get these things." Nothing here touches the physics: a spoiler is drawn on,
// it does not press the car down. One thing in each place (SLOTS); bought is yours for good, and fitted or taken off in the shop.
//
// On your own car only -- the Runner, the Stiletto, the Badger -- not a car you took (game/steal.js) or a police car. In a
// multiplayer game the others see them too: "make other players see my cosmetics in multiplayer." What is fitted goes with your
// car's packets as one number (looksMask, a bit per ITEMS entry) and their game dresses your car with it (dressCar's `mask`).
//
// The parts are placed from the body's own shape: its back, its roof and its bonnet found from the mesh (shape()), so they sit on
// whichever body the car has, generated or a model.

import * as THREE from 'three';
import { coins, spendCoins, inApp } from './coins.js';
import { standing } from './carlod.js';
import { SPECS } from './vehicles.js';
import { wheelGeometry, wheelMaterials } from './wheels.js';

const KEY = 'pc.looks';
const OWN_CARS = new Set(['runner', 'supercar', 'offroad']);

export const SLOTS = [
  { id: 'spoiler', name: 'SPOILERS' },
  { id: 'glow', name: 'UNDERGLOW' },
  { id: 'roof', name: 'ROOF' },
  { id: 'bonnet', name: 'BONNET' },
  { id: 'front', name: 'FRONT' },
  { id: 'sides', name: 'SIDES' },
  // "Make it so you can change the wheel, change it how the wheels look." A style from game/wheels.js on all four.
  { id: 'wheels', name: 'WHEELS' },
];

/**
 * What there is, and what it costs. A three-star job pays 150 and a five-star escape 125: the cheapest thing is several good
 * chases away and the wing a few dozen.
 */
export const ITEMS = [
  { id: 'lip', slot: 'spoiler', name: 'LIP SPOILER', price: 900 },
  { id: 'ducktail', slot: 'spoiler', name: 'DUCKTAIL', price: 1800 },
  { id: 'wing', slot: 'spoiler', name: 'GT WING', price: 3500 },
  { id: 'glow-blue', slot: 'glow', name: 'BLUE UNDERGLOW', price: 1500, colour: 0x2f7dff },
  { id: 'glow-green', slot: 'glow', name: 'GREEN UNDERGLOW', price: 1500, colour: 0x2bff8a },
  { id: 'glow-pink', slot: 'glow', name: 'PINK UNDERGLOW', price: 1500, colour: 0xff3fae },
  { id: 'glow-purple', slot: 'glow', name: 'PURPLE UNDERGLOW', price: 1500, colour: 0x9a4dff },
  { id: 'glow-red', slot: 'glow', name: 'RED UNDERGLOW', price: 1500, colour: 0xff2b3a },
  { id: 'glow-orange', slot: 'glow', name: 'ORANGE UNDERGLOW', price: 1500, colour: 0xff8a1f },
  { id: 'glow-white', slot: 'glow', name: 'WHITE UNDERGLOW', price: 1800, colour: 0xe8f2ff },
  { id: 'roofscoop', slot: 'roof', name: 'ROOF SCOOP', price: 1000 },
  { id: 'lightpod', slot: 'roof', name: 'LIGHT POD', price: 1200 },
  { id: 'rack', slot: 'roof', name: 'ROOF RACK', price: 1100 },
  { id: 'bonnetscoop', slot: 'bonnet', name: 'BONNET SCOOP', price: 1100 },
  { id: 'vents', slot: 'bonnet', name: 'BONNET VENTS', price: 1300 },
  { id: 'splitter', slot: 'front', name: 'FRONT SPLITTER', price: 1000 },
  { id: 'bullbar', slot: 'front', name: 'BULL BAR', price: 1600 },
  { id: 'skirts', slot: 'sides', name: 'SIDE SKIRTS', price: 1000 },
  { id: 'stripes', slot: 'sides', name: 'RACING STRIPES', price: 2200 },
  // At the end: what is fitted goes to the other players as a bit for each entry (looksMask), so the old ones keep their bits.
  { id: 'wheels-steel', slot: 'wheels', name: 'STEEL WHEELS', price: 700, wheel: 'steel' },
  { id: 'wheels-chrome', slot: 'wheels', name: 'CHROME', price: 1200, wheel: 'chrome' },
  { id: 'wheels-black', slot: 'wheels', name: 'BLACK SPORT', price: 1400, wheel: 'sport' },
  { id: 'wheels-mesh', slot: 'wheels', name: 'MESH', price: 1600, wheel: 'mesh' },
  { id: 'wheels-deep', slot: 'wheels', name: 'DEEP DISH', price: 1800, wheel: 'deepdish' },
  { id: 'wheels-gold', slot: 'wheels', name: 'GOLD', price: 2000, wheel: 'gold' },
];

const byId = new Map(ITEMS.map((t) => [t.id, t]));

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { owned: Array.isArray(s.owned) ? s.owned.filter((x) => byId.has(x)) : [], on: s.on && typeof s.on === 'object' ? s.on : {} };
  } catch (e) {
    return { owned: [], on: {} };
  }
}

function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage blocked */ }
  version++;
}

/** Bumped on every change, so the game dresses the car again (Game._update). */
let version = 0;
export function looksVersion() { return version; }

export function owns(id) { return load().owned.includes(id); }
export function fitted(slot) { const s = load(); const id = s.on[slot]; return id && s.owned.includes(id) ? id : null; }

/** Buy `id`: false if it cannot be (not enough coins, or already yours). Bought, it is fitted. */
export function buy(id) {
  const t = byId.get(id);
  const s = load();
  if (!t || s.owned.includes(id) || !spendCoins(t.price)) return false;
  s.owned.push(id);
  s.on[t.slot] = id;
  save(s);
  return true;
}

/** Fit `id` (yours already), or take off what is in `slot` with null. */
export function fit(slot, id) {
  const s = load();
  if (id && !s.owned.includes(id)) return;
  if (id) s.on[slot] = id; else delete s.on[slot];
  save(s);
}

// ---------------------------------------------------------------- on the car

/**
 * The body's shape, in its own frame (forward is +z): its box, the top of its back end, its roof and its bonnet. From every
 * third vertex of every mesh in it.
 */
function shape(view) {
  const p0 = view.position.clone(), q0 = view.quaternion.clone();
  view.position.set(0, 0, 0);
  view.quaternion.identity();
  view.updateMatrixWorld(true);
  const pts = [], glassy = [], v = new THREE.Vector3();
  view.traverse((o) => {
    if (!o.isMesh || !o.geometry || o.userData.cosmetic) return;
    const a = o.geometry.attributes.position;
    if (!a) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const glass = !!(m && /glass|glazing|window/i.test(m.name || ''));
    for (let i = 0; i < a.count; i += 3) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); pts.push(v.x, v.y, v.z); glassy.push(glass); }
  });
  view.position.copy(p0);
  view.quaternion.copy(q0);
  view.updateMatrixWorld(true);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
    z0 = Math.min(z0, pts[i + 2]); z1 = Math.max(z1, pts[i + 2]);
  }
  const w = x1 - x0, l = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  // The highest point within a band of the body: across its middle half, between two fractions of its length from the back.
  // And where along it that is: the roof's highest point is not always its middle, and a pod put ahead of it floated over the
  // windscreen.
  let atZ = cz;
  const top = (f0, f1) => {
    let y = -Infinity;
    for (let i = 0; i < pts.length; i += 3) {
      const f = (pts[i + 2] - z0) / l;
      if (f >= f0 && f <= f1 && Math.abs(pts[i] - cx) < w * 0.3 && pts[i + 1] > y) { y = pts[i + 1]; atZ = pts[i + 2]; }
    }
    return Number.isFinite(y) ? y : y1;
  };
  const back = top(0, 0.12), bonnet = top(0.8, 0.92), roof = top(0.3, 0.7), roofZ = atZ;
  // The top of the body along its length near the middle line, in RIDGE pieces: where the stripes lie.
  // Not over the glass: a stripe goes over the roof and the bonnet, not the windscreen (where the model names its glass).
  const RIDGE = 24, hs = new Array(RIDGE + 1).fill(-Infinity), hg = new Array(RIDGE + 1).fill(false);
  for (let i = 0; i < pts.length; i += 3) {
    if (Math.abs(pts[i] - cx - 0.16) > 0.14 && Math.abs(pts[i] - cx + 0.16) > 0.14) continue;
    const k = Math.round(((pts[i + 2] - z0) / l) * RIDGE);
    if (pts[i + 1] > hs[k]) { hs[k] = pts[i + 1]; hg[k] = glassy[i / 3]; }
  }
  for (let k = 0; k <= RIDGE; k++) if (!Number.isFinite(hs[k])) hs[k] = k ? hs[k - 1] : back;
  const ridge = [];
  for (let k = 0; k < RIDGE; k++) {
    const za = z0 + (l * k) / RIDGE, zb = z0 + (l * (k + 1)) / RIDGE, ya = hs[k], yb = hs[k + 1];
    if (k === 0 || k === RIDGE - 1 || hg[k] || hg[k + 1]) continue;    // the ends fall away over the bumpers
    ridge.push({ z: (za + zb) / 2, y: (ya + yb) / 2, len: Math.hypot(zb - za, yb - ya), slope: Math.atan2(yb - ya, zb - za) });
  }
  return { x0, x1, y0, y1, z0, z1, w, l, cx, cz, back, roof, roofZ, bonnet, ridge };
}

const mats = new Map();
function mat(key, make) { let m = mats.get(key); if (!m) { m = make(); mats.set(key, m); } return m; }
const carbon = () => mat('carbon', () => new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.45, metalness: 0.3 }));
const lamp = () => mat('lamp', () => new THREE.MeshBasicMaterial({ color: 0xfff4d6 }));
const chrome = () => mat('chrome', () => new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.22, metalness: 0.9 }));
const stripe = () => mat('stripe', () => new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.35, metalness: 0.1,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 6, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

function box(w, h, d, m, x, y, z, rx = 0) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z);
  o.rotation.x = rx;
  o.castShadow = true;
  return o;
}

/** The parts for `id` on a body of shape `s`, as one group. */
function part(id, s) {
  const g = new THREE.Group(), t = byId.get(id), C = carbon();
  const zb = s.z0;
  switch (id) {
    case 'lip':
      g.add(box(s.w * 0.78, 0.05, 0.2, C, s.cx, s.back + 0.03, zb + 0.16, -0.25));
      break;
    case 'ducktail':
      g.add(box(s.w * 0.84, 0.1, 0.34, C, s.cx, s.back + 0.06, zb + 0.2, -0.42));
      break;
    case 'wing': {
      const y = s.back + 0.34, z = zb + 0.28;
      for (const sx of [-1, 1]) {
        g.add(box(0.05, 0.34, 0.14, C, s.cx + sx * s.w * 0.27, s.back + 0.16, z));
        g.add(box(0.03, 0.16, 0.4, C, s.cx + sx * s.w * 0.47, y + 0.02, z - 0.02));
      }
      g.add(box(s.w * 0.94, 0.04, 0.36, C, s.cx, y, z - 0.02, 0.12));
      break;
    }
    case 'roofscoop':
      g.add(box(0.42, 0.12, 0.5, C, s.cx, s.roof + 0.03, s.roofZ, -0.1));
      break;
    case 'lightpod': {
      const z = s.roofZ, y = s.roof + 0.03;
      g.add(box(s.w * 0.62, 0.06, 0.12, C, s.cx, y, z));
      for (let k = 0; k < 4; k++) g.add(box(0.15, 0.11, 0.08, lamp(), s.cx + (k - 1.5) * s.w * 0.15, y + 0.07, z + 0.03));
      break;
    }
    case 'bonnetscoop':
      g.add(box(0.5, 0.1, 0.55, C, s.cx, s.bonnet + 0.03, s.z1 - s.l * 0.24, 0.06));
      break;
    case 'vents':
      // Two rows of louvres either side of the middle.
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 4; k++) g.add(box(s.w * 0.16, 0.025, 0.05, C, s.cx + sx * s.w * 0.17, s.bonnet + 0.02, s.z1 - s.l * 0.2 - k * 0.08, -0.35));
      }
      break;
    case 'rack': {
      const y = s.roof + 0.07, z = s.roofZ, L = s.l * 0.3;
      for (const sx of [-1, 1]) {
        g.add(box(0.04, 0.04, L, C, s.cx + sx * s.w * 0.32, y, z));
        for (const sz of [-1, 1]) g.add(box(0.04, 0.08, 0.04, C, s.cx + sx * s.w * 0.32, y - 0.04, z + sz * L * 0.42));
      }
      for (let k = 0; k < 3; k++) g.add(box(s.w * 0.64, 0.03, 0.04, C, s.cx, y + 0.01, z + (k - 1) * L * 0.38));
      break;
    }
    case 'splitter':
      g.add(box(s.w * 0.88, 0.035, 0.26, C, s.cx, s.y0 + 0.05, s.z1 - 0.06));
      for (const sx of [-1, 1]) g.add(box(0.03, 0.09, 0.2, C, s.cx + sx * s.w * 0.43, s.y0 + 0.09, s.z1 - 0.04));
      break;
    case 'bullbar': {
      const M = chrome(), z = s.z1 + 0.07, top = s.y0 + (s.bonnet - s.y0) * 0.72;
      for (const sx of [-1, 1]) g.add(box(0.06, top - s.y0 - 0.05, 0.06, M, s.cx + sx * s.w * 0.24, (top + s.y0 + 0.05) / 2, z));
      g.add(box(s.w * 0.56, 0.06, 0.06, M, s.cx, top, z));
      g.add(box(s.w * 0.62, 0.05, 0.06, M, s.cx, s.y0 + 0.2, z + 0.01));
      break;
    }
    case 'skirts':
      for (const sx of [-1, 1]) g.add(box(0.06, 0.08, s.l * 0.42, C, sx < 0 ? s.x0 + 0.04 : s.x1 - 0.04, s.y0 + 0.11, s.cz));
      break;
    case 'stripes':
      // Two stripes nose to tail over the top, each laid on as thin pieces that follow the body's height along it.
      for (const sx of [-1, 1]) {
        for (const seg of s.ridge) {
          const o = box(0.2, 0.012, seg.len + 0.02, stripe(), s.cx + sx * 0.16, seg.y + 0.012, seg.z, -seg.slope);
          o.castShadow = false;
          g.add(o);
        }
      }
      break;
    default:
      if (t && t.slot === 'glow') {
        const m = mat(`glow${t.colour}`, () => new THREE.MeshBasicMaterial({
          color: t.colour, map: glowTexture(), transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(s.w * 1.7, s.l * 1.3), m);
        pl.rotation.x = -Math.PI / 2;
        // On the ground under it, just above, where the wheels stand (groundOf): at the body's bottom less 0.12 it was under the
        // road on the Runner, whose sills are 6 cm up, and not seen at all.
        pl.position.set(s.cx, (s.ground ?? s.y0 - 0.06) + 0.025, s.cz);
        pl.renderOrder = 2;
        g.add(pl);
      }
  }
  g.traverse((o) => { o.userData.cosmetic = true; });
  return g;
}

/** What is fitted, as one number: a bit for each ITEMS entry. What goes over the network (net/session.js packCar). */
/**
 * What the police would notice of what is fitted: everything but the underglow. "If you change to a different cosmetic ... then they
 * won't know what your car looks like either ... underglow shouldn't count because the police wouldn't notice underglow ... But
 * like roof lights, most stuff counts." Part of the car's colour to them (known.js colourOf, via Vehicle.looksKey).
 */
export function visibleKey() {
  const s = load();
  // The underglow too now: "If it's underglow, if you change any customizations, they should no longer recognize your car."
  return SLOTS.filter((sl) => sl.id !== 'glow' || !window.__oldGlow).map((sl) => s.on[sl.id]).filter((id) => id && s.owned.includes(id)).sort().join(',');
}

/** What you own, in shop order. */
export function ownedItems() { const s = load(); return ITEMS.filter((t) => s.owned.includes(t.id)); }

/** A car that takes your looks: one of your own, not a police car or one you took. */
export function canDress(v) { return !!(v && OWN_CARS.has(v.specKey) && !v.isPolice && !(v.spec && v.spec.stolen) && !v.remote); }

export function looksMask() {
  const s = load();
  let m = 0;
  for (const sl of SLOTS) {
    const id = s.on[sl.id], i = ITEMS.findIndex((t) => t.id === id);
    if (i >= 0 && s.owned.includes(id)) m |= 1 << i;
  }
  return m;
}

/**
 * Put on `v` what is fitted, or take it all off: only your own car. Safe to call again. With `mask` (looksMask, from another
 * player's packets), what they have fitted, on their car here.
 */
export function dressCar(v, mask = null) {
  if (!v || !v.view) return;
  const old = v.view.userData.looks;
  if (old) { v.view.remove(old); old.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); v.view.userData.looks = null; }
  if (mask === null) v.looksKey = canDress(v) ? visibleKey() : '';
  // The wheels fitted, drawn by Game._render in place of the car's own style.
  v.wheelLook = null;
  v.bullBar = false;
  if (!OWN_CARS.has(v.specKey) || v.isPolice || (v.spec && v.spec.stolen)) return;
  let on;
  if (mask !== null) {
    // One per place, whatever came in.
    const seen = new Set();
    on = ITEMS.filter((t, i) => (mask & (1 << i)) && !seen.has(t.slot) && seen.add(t.slot)).map((t) => t.id);
  } else {
    if (v.remote) return;
    const s = load();
    on = SLOTS.map((sl) => s.on[sl.id]).filter((id) => id && s.owned.includes(id));
  }
  // A bull bar on the nose saves you damage ramming (physics/vehicle.js takeImpact, BULL_SAVE). The one cosmetic that does anything.
  v.bullBar = on.includes('bullbar');
  const wh = on.map((id) => byId.get(id)).find((t) => t && t.wheel);
  if (wh) v.wheelLook = wh.wheel;
  if (!on.length) return;
  const sh = v.view.userData.shape || (v.view.userData.shape = shape(v.view));
  if (sh.ground === undefined) sh.ground = groundOf(v.spec);
  const g = new THREE.Group();
  g.name = 'looks';
  g.userData.cosmetic = true;
  for (const id of on) g.add(part(id, sh));
  v.view.add(g);
  v.view.userData.looks = g;
}

/** Where the tyres meet the road, in the body's frame, from the spec (game/carlod.js standing); undefined if it cannot be told. */
function groundOf(spec) {
  if (!spec || !spec.wheelRadius) return undefined;
  try {
    const { wheels } = standing(spec);
    let low = Infinity;
    for (const w of wheels) low = Math.min(low, w[1] - spec.wheelRadius);
    return Number.isFinite(low) ? low : undefined;
  } catch (e) { return undefined; }
}

// ---------------------------------------------------------------- the shop

/**
 * A turning picture of your car in the shop, with whatever is picked on it: "make sure people that don't have the app can still see
 * the cosmetics." Its own small renderer, made when the shop opens and thrown away when it shuts. The car is your own (the one you
 * last drove, or the Runner), cloned from the game's model.
 */
export function makePreview(canvas, opts = {}) {
  const g = window.__game;
  if (!g || !canvas) return null;
  // The car picked on the menu (menu.js chosenCar, 'pc.car'), not the one last driven: "when you're in your menu ... and you press
  // customize, I want it to bring up your current car that you selected in the menu." (`window.__oldShopCar`: the last one driven.)
  let picked = null;
  try { picked = localStorage.getItem('pc.car'); } catch (e) { /* storage blocked */ }
  if (!OWN_CARS.has(picked)) picked = 'runner';
  const mine = g.player && OWN_CARS.has(g.player.specKey) && !(g.player.spec && g.player.spec.stolen)
    && (window.__oldShopCar || g.player.specKey === picked || opts.player);
  let src = mine ? g.player.view : null, kind = mine ? g.player.specKey : window.__oldShopCar ? 'runner' : picked;
  if (!src) {
    const m = g.carModels && (g.carModels[kind] || g.carModels.runner);
    if (m && !g.carModels[kind]) kind = 'runner';
    src = m ? m.scene : null;
  }
  if (!src) return null;
  const spec = (mine && g.player.spec) || SPECS[kind];
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch (e) { return null; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x20242c, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 7, 5);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x8fb4ff, 1.2);
  rim.position.set(-5, 3, -6);
  scene.add(rim);
  const car = src.clone(true);
  car.position.set(0, 0, 0);
  car.quaternion.identity();
  const old = car.children.filter((o) => o.userData.cosmetic);
  for (const o of old) car.remove(o);
  car.userData = Object.assign({}, src.userData, { looks: null });
  const sh = src.userData.shape || (src.userData.shape = shape(src));
  // Its wheels, the game's own, where the car stands on them (game/carlod.js standing).
  let lift = -sh.y0;
  const wheelsOn = [];
  if (spec && g.wheelMesh) {
    const { wheels } = standing(spec);
    let low = Infinity;
    for (const [wx, wy, wz, front] of wheels) {
      const wm = new THREE.Mesh(g.wheelMesh.geometry, g.wheelMesh.material);
      const width = !front && spec.wheelWidthRear ? spec.wheelWidthRear : spec.wheelWidth, rs = spec.wheelRadius / 0.34;
      wm.position.set(wx, wy, wz);
      wm.scale.set(width / 0.26, rs, rs);
      car.add(wm);
      wheelsOn.push(wm);
      low = Math.min(low, wy - spec.wheelRadius);
    }
    if (Number.isFinite(low)) lift = -low;
  }
  if (sh.ground === undefined) sh.ground = groundOf(spec);
  const turn = new THREE.Group();
  turn.add(car);
  car.position.set(-sh.cx, lift, -sh.cz);
  scene.add(turn);
  // The floor: a dark disc, so an underglow has something to light.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(Math.max(sh.l, sh.w) * 0.75, 48),
    new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  scene.add(floor);
  const cam = new THREE.PerspectiveCamera(32, 2, 0.1, 100);
  const r = sh.l * 1.55;
  let parts = null, raf = 0, a = 0.9, last = performance.now();
  // Where to look for each place on the car: "when you make changes, it kind of zooms in on where that will make the effect. If you
  // choose wheels and change different wheel, kind of the camera will zoom in, so you can have a nice close look at the wheels."
  // In the car's turned-to-face frame (front +z); eased there and the car eased round to face it, from the turning view and back.
  // (`window.__oldShopCam`: the turning view throughout.)
  turn.updateMatrixWorld(true);
  const bx = new THREE.Box3().setFromObject(car);
  const L = bx.max.z - bx.min.z, H = bx.max.y, Wd = bx.max.x, zF = bx.max.z, zR = bx.min.z;
  const wheelZ = wheelsOn.length ? Math.max(...wheelsOn.map((w) => w.position.z + car.position.z)) : zF - L * 0.2;
  const VIEWS = {
    spoiler: { pos: [Wd + 1.3, H * 1.45, zR - L * 0.55], look: [0, H * 0.85, zR + L * 0.1] },
    glow: { pos: [Wd + L * 0.55, 0.32, L * 0.35], look: [0, 0.12, 0] },
    roof: { pos: [Wd + 1.0, H * 2.1, zR - L * 0.15], look: [0, H, 0] },
    bonnet: { pos: [Wd + 0.9, H * 1.55, zF + L * 0.5], look: [0, H * 0.72, zF - L * 0.28] },
    front: { pos: [Wd * 0.8 + 0.6, H * 0.6, zF + L * 0.62], look: [0, H * 0.32, zF - 0.1] },
    sides: { pos: [Wd + L * 0.95, H * 0.65, 0], look: [0, H * 0.3, 0] },
    wheels: { pos: [Wd + 1.55, 0.6, wheelZ + 0.9], look: [Wd - 0.1, 0.36, wheelZ] },
  };
  let focus = null, camPos = null, camLook = null;
  const _goal = new THREE.Vector3(), _look = new THREE.Vector3();
  const size = () => {
    const w = canvas.clientWidth || 600, h = canvas.clientHeight || 260;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  };
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const v = !window.__oldShopCam && focus && VIEWS[focus];
    if (v) {
      // Round to face it the short way, then a slow sway so it does not sit dead still.
      let d = (-a) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      a += d * (1 - Math.exp(-dt * 3));
      const sway = Math.sin(now / 1000 * 0.45) * 0.12;
      turn.rotation.y = a + sway;
      _goal.set(...v.pos); _look.set(...v.look);
    } else {
      a += dt * 0.5;
      turn.rotation.y = a;
      _goal.set(r * 0.9, sh.l * 0.45, r * 0.9); _look.set(0, (sh.y1 - sh.y0) * 0.35, 0);
    }
    if (!camPos) { camPos = _goal.clone(); camLook = _look.clone(); }
    const k = 1 - Math.exp(-dt * 3.2);
    camPos.lerp(_goal, k); camLook.lerp(_look, k);
    cam.position.copy(camPos);
    cam.lookAt(camLook);
    renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  };
  size();
  raf = requestAnimationFrame(frame);
  return {
    /** Show `ids` on it (one per slot). */
    show(ids) {
      if (parts) { car.remove(parts); parts.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); }
      parts = new THREE.Group();
      for (const id of ids) if (id) parts.add(part(id, sh));
      car.add(parts);
      // The wheels picked, or the car's own.
      const wh = ids.map((id) => id && byId.get(id)).find((t) => t && t.wheel);
      for (const wm of wheelsOn) { wm.geometry = wh ? wheelGeometry(wh.wheel) : g.wheelMesh.geometry; wm.material = wh ? wheelMaterials() : g.wheelMesh.material; }
    },
    /** Look at that place on the car (a SLOTS id), or null for the turning view. */
    focus(id) { focus = id || null; },
    size,
    dispose() { cancelAnimationFrame(raf); if (parts) parts.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); renderer.dispose(); },
  };
}

/**
 * The shop, over the menu. One thing to choose a screen, big buttons: first where on the car, then what. Picking a thing shows it on
 * the car above; the one big button under it buys it, fits it or takes it off. Outside the app (coins.js inApp) everything can be
 * looked at and nothing bought.
 */
/**
 * `opts` from a garage's bay (Hud, the CUSTOMIZATION button): `player` -- the car you are in on the turntable, not the menu's pick;
 * `fit(slot, id)` -- fitting through the game (Game.restyle), so the police's knowing the car follows; `known()` -- the parts they
 * have on file, each marked. "The customization menu ... it should be your car almost on a turntable ... That doesn't work." It was
 * a row of buttons in the bay; this screen was the menu's only.
 */
export function openShop(onClose, opts = {}) {
  let el = document.getElementById('shop');
  if (!el) {
    el = document.createElement('div');
    el.id = 'shop';
    document.body.appendChild(el);
  }
  el.hidden = false;
  const app = inApp();
  let pv = null;
  const sum = () => { const c = el.querySelector('.shopcoins'); if (c && app) c.textContent = `${coins().toLocaleString()} COINS`; };
  window.addEventListener('pc-coins', sum);
  const close = () => { window.removeEventListener('pc-coins', sum); if (pv) pv.dispose(); pv = null; el.hidden = true; el.innerHTML = ''; if (onClose) onClose(); };
  const head = (title) => `<div class="shophead"><h2>${title}</h2><div class="shopcoins">${app ? `${coins().toLocaleString()} COINS` : 'LOOK ONLY'}</div></div>`;
  // One picture for the whole visit, so the camera can move from place to place rather than start again at every press.
  el.innerHTML = '<div class="shoptop"></div><canvas class="shopview"></canvas><div class="shopbody"></div>';
  const top = el.querySelector('.shoptop'), body = el.querySelector('.shopbody');
  const note = app ? 'Coins come from getaway jobs and from getting away. For show, except the bull bar: it takes the hit when you ram.'
    : 'Coins and looks are for the app. Install First Responders to earn coins and buy these; here you can see how each one looks.';
  const view = () => {
    if (pv) return;
    const c = el.querySelector('canvas.shopview');
    pv = makePreview(c, opts);
    if (!pv && c) c.hidden = true;
  };
  const worn = () => SLOTS.map((sl) => fitted(sl.id));
  const home = () => {
    top.innerHTML = head('CUSTOMIZATION');
    body.innerHTML = `<div class="shopnote">${note}</div>
      <div class="shopgrid">${SLOTS.map((sl) => {
        const f = fitted(sl.id);
        const kn = f && opts.known && opts.known().includes(f) ? ' · POLICE KNOW IT' : '';
        return `<button class="shopbig" data-slot="${sl.id}">${sl.name}<small>${f ? `FITTED · ${byId.get(f).name}${kn}` : 'NOTHING FITTED'}</small></button>`;
      }).join('')}</div>
      <button class="shopback" data-back>BACK</button>`;
    view();
    if (pv) { pv.show(worn()); pv.focus(null); }
    el.querySelectorAll('[data-slot]').forEach((b) => { b.onclick = () => slot(b.dataset.slot); });
    el.querySelector('[data-back]').onclick = close;
  };
  const slot = (id, pick) => {
    const sl = SLOTS.find((x) => x.id === id), have = coins(), f = fitted(id);
    const sel = pick || f || ITEMS.find((t) => t.slot === id).id;
    const t = byId.get(sel), mine = owns(t.id), on = f === t.id;
    const act = on ? 'TAKE OFF' : mine ? 'FIT' : !app ? 'GET THE APP TO BUY'
      : have >= t.price ? `BUY · ${t.price.toLocaleString()} COINS` : `NEED ${(t.price - have).toLocaleString()} MORE COINS`;
    const can = on || mine || (app && have >= t.price);
    top.innerHTML = head(sl.name);
    body.innerHTML = `<button class="shopact${on ? ' on' : ''}" data-act ${can ? '' : 'disabled'}>${t.name}<small>${act}</small></button>
      <div class="shopgrid">${ITEMS.filter((x) => x.slot === id).map((x) => {
        const xm = owns(x.id), xon = f === x.id;
        const tag = xon ? (opts.known && opts.known().includes(x.id) ? 'FITTED · POLICE KNOW IT' : 'FITTED') : xm ? 'YOURS' : `${x.price.toLocaleString()} COINS`;
        const sw = x.colour ? `<i style="background:#${x.colour.toString(16).padStart(6, '0')}"></i>` : '';
        return `<button class="shopbig${x.id === sel ? ' pick' : ''}${xon ? ' on' : ''}" data-item="${x.id}">${sw}${x.name}<small>${tag}</small></button>`;
      }).join('')}</div>
      <button class="shopback" data-back>BACK</button>`;
    view();
    if (pv) { pv.show(SLOTS.map((s2) => (s2.id === id ? sel : fitted(s2.id)))); pv.focus(id); }
    el.querySelectorAll('[data-item]').forEach((b) => { b.onclick = () => slot(id, b.dataset.item); });
    el.querySelector('[data-act]').onclick = () => {
      const put = opts.fit || fit;
      if (on) put(id, null);
      else if (mine) put(id, t.id);
      else if (!buy(t.id)) return;
      slot(id, sel);
    };
    el.querySelector('[data-back]').onclick = home;
  };
  home();
}
