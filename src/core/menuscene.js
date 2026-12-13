// The menu's backdrop: a town's high street at night, driven down on blue lights.
//
// "I think the blue flashing lights look pretty good. But it'd be nice to even have cool road animation ... Make the
// menu really nice and good." Drawn on a 2D canvas, like the menu's map drawings, and not with three.js: the menu has
// to be up at once, and nothing of the game is built before START. It runs only while the menu shows (hideMenu stops
// it), skips its drawing while the shop is over it, and holds still on a system set to reduce motion.
//
// The light bar under the name and the light on the street run off one clock, so they flash together. Only the small
// light bar flashes hard. What lights the street, the buildings and the name is the same beat smoothed into a swell,
// once a second each side, well under the three flashes a second that is the line for flashing light on a screen.
//
// We drive on the left, up to the cars that pull over for us and past the ones coming the other way, under the
// street lamps, in whatever weather the menu has picked: rain streaking past and the road wet, or snow coming at the
// glass.

const TAU = Math.PI * 2;

const SPEED = 19;              // m/s, about 42 mph
const CAM_H = 2.4;             // eye height in an ambulance's cab, or an engine's
const LANE = 3.5;              // a lane each way
const BAY = 2.5;               // and a parking lane each side of those
const KERB = LANE + BAY;       // 6 m from the middle line to the kerb
const FRONT = KERB + 4.5;      // the shop fronts, behind a 4.5 m pavement
const CAM_X = -LANE / 2;       // the middle of the left-hand lane
const NEAR = 1.5, FAR = 320;   // m
const LAMP_GAP = 34;           // m between lamps, each side; the two sides staggered
const COL = 3.6;               // m between window columns along a front
const DASH = 3, DASH_PERIOD = 9;

// The road bends one way and the other: two slow waves of curvature (1/m), and the heading that follows from them.
const C1 = 0.0009, L1 = 240, C2 = 0.00045, L2 = 87;
const curveAt = (d) => C1 * Math.sin(d / L1) + C2 * Math.sin(d / L2 + 1.3);
const headingAt = (d) => -C1 * L1 * Math.cos(d / L1) - C2 * L2 * Math.cos(d / L2 + 1.3);

/** The light bar: two quick flashes red, two blue, round once a second. Hard on and off: for the small lamps only. */
export function lightBar(t) {
  const p = t - Math.floor(t);
  const q = (p % 0.5) * 2;
  const on = q < 0.17 || (q > 0.3 && q < 0.47) ? 1 : 0;
  return p < 0.5 ? [on, 0] : [0, on];
}

/** The same beat, smoothed: what washes over the street and the name. Each side swells once a second. */
export function lightWash(t) {
  const p = t - Math.floor(t);
  const r = Math.max(0, Math.cos(TAU * (p - 0.12)));
  const b = Math.max(0, Math.cos(TAU * (p - 0.62)));
  return [r * r, b * b];
}

const WINDOW_INK = ['#ffd08a', '#ffe6b8', '#b9d4ff', '#ff6fa8', '#48e0cf', '#ffb24d'];
const CAR_TONES = ['#1d232c', '#272b31', '#2c1a1c', '#1a2533', '#2d2d2a', '#20262a', '#3a3e44'];
const FACADE_TONES = [[24, 18, 18], [22, 23, 27], [27, 29, 34], [19, 22, 27], [30, 24, 22], [17, 20, 24]];
const HAZE = [27, 38, 56];
// By day: "when I change it to daytime, nighttime, it doesn't change. So can you make a daytime so it changes?" The same street in
// daylight: a pale sky, the fronts in their colours, no lit windows or lamps, the road grey; a dull grey sky in rain or snow.
const DAY_SKIES = {
  dry: { road: ['#7d838c', '#5f656e', '#4b5059'], walk: ['#9097a0', '#7c838c', '#6b727b'], kerb: '#a4aab2', shine: 0, slush: 0,
    sky: ['#4f86cf', '#8fb5e2', '#cbdcec'], haze: [196, 210, 226], skyline: '#8e9cae', back: '#6f7a88', ground: '#5a616b' },
  rain: { road: ['#5f6670', '#484e57', '#3a3f47'], walk: ['#7a8089', '#666c75', '#565c65'], kerb: '#8c929a', shine: 0.12, slush: 0,
    sky: ['#6b737e', '#8d959f', '#aab1ba'], haze: [160, 168, 178], skyline: '#7c8590', back: '#5e6670', ground: '#4b5159' },
  snow: { road: ['#8a929c', '#6c737c', '#5a6069'], walk: ['#d5dbe2', '#c6ccd4', '#b7bec6'], kerb: '#e2e6ea', shine: 0.05, slush: 0.35,
    sky: ['#8d97a3', '#aeb6c0', '#cdd3da'], haze: [205, 211, 218], skyline: '#9aa3ae', back: '#7d8692', ground: '#6c737c' },
};
const DAY_FACADES = [[150, 82, 64], [176, 164, 140], [128, 120, 112], [196, 186, 166], [140, 96, 76], [112, 118, 126]];
const DAY_CARS = ['#c9ccd1', '#2f4a7a', '#7a1f22', '#e3e5e8', '#3d4146', '#5c6f52', '#9aa0a8'];

const SKIES = {
  dry: { road: ['#1b2536', '#121820', '#0c0f13'], walk: ['#1b2433', '#14181e', '#111419'], kerb: '#3a4049', shine: 0.1, slush: 0 },
  rain: { road: ['#1d293b', '#141b25', '#0e1218'], walk: ['#1c2636', '#161b23', '#12161c'], kerb: '#3e4651', shine: 0.36, slush: 0 },
  snow: { road: ['#243045', '#192029', '#14181e'], walk: ['#2a3443', '#39414d', '#444c58'], kerb: '#69717d', shine: 0.14, slush: 0.22 },
};

function sprite(rgb, size, hot) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  if (hot) {
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.12, `rgba(${rgb},0.95)`);
    grd.addColorStop(0.35, `rgba(${rgb},0.32)`);
  } else {
    grd.addColorStop(0, `rgba(${rgb},1)`);
    grd.addColorStop(0.45, `rgba(${rgb},0.38)`);
  }
  grd.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

function hash(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const mix = (a, b, t) => `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
const fogAt = (z) => 1 - Math.exp(-z / 150);

/**
 * Starts the street on `canvas` and returns { stop, weather }. `brand` gets the light bar's beat as CSS variables
 * (--lr, --lb hard; --wr, --wb smoothed); `covered()` says when something opaque is over the menu.
 */
export function startMenuScene(canvas, { brand = null, covered = () => false } = {}) {
  const ctx = canvas && canvas.getContext('2d', { alpha: false });
  if (!ctx) return { stop() {}, weather() {} };
  canvas.classList.add('on');
  const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const coarse = window.matchMedia ? matchMedia('(pointer: coarse)').matches : false;
  const rnd = Math.random;

  let W = 0, H = 0, F = 1, HY = 0, CX = 0, dpr = 1;
  let maxDpr = coarse ? 1.25 : 1.5;
  let bg = null, skyline = null, vignette = null, roadFill = null, walkFill = null;
  let dist = 500 + rnd() * 3000, clock = 0, last = 0, raf = 0, stopped = false, drawn = false;
  let sky = 'dry', pal = SKIES.dry, day = false, HZ = HAZE;
  let slowFrames = 0, timed = 0;
  const shown = { lr: -1, lb: -1, wr: '', wb: '' };

  const glowLamp = sprite('255,196,128', 128, true);
  const glowHead = sprite('225,236,255', 128, true);
  const glowTail = sprite('255,40,32', 64, true);
  const glowAmber = sprite('255,166,40', 64, true);
  const poolLamp = sprite('255,180,110', 128, false);
  const poolWhite = sprite('205,220,255', 128, false);
  const poolRed = sprite('255,40,30', 64, false);
  const washRed = sprite('255,38,28', 256, false);
  const washBlue = sprite('40,104,255', 256, false);
  let haze = sprite(HAZE.join(','), 256, false);

  // The buildings along each side, nearest first, in road distance (s): a gap or not, a front 9 to 31 m long.
  const rows = { '-1': [], 1: [] };
  let nextId = 1;
  const addBuilding = (side) => {
    const row = rows[side];
    const end = row.length ? row[row.length - 1].s1 : dist - 30;
    const gap = rnd() < 0.22 ? 2.5 + rnd() * 5 : 0;
    const len = 9 + rnd() * 22;
    const tall = rnd() < 0.12;
    const h = tall ? 24 + rnd() * 20 : 8 + rnd() * 11;
    row.push({
      id: nextId++, s0: end + gap, s1: end + gap + len, h,
      floors: Math.max(1, Math.floor((h - 3.6) / 3.2)), cols: Math.max(1, Math.floor((len - 1.4) / COL)),
      tone: FACADE_TONES[Math.floor(rnd() * FACADE_TONES.length)], lit: 0.18 + rnd() * 0.32, shop: rnd() < 0.72,
      dayTone: DAY_FACADES[Math.floor(rnd() * DAY_FACADES.length)],
    });
  };
  const keepBuildings = () => {
    for (const side of [-1, 1]) {
      const row = rows[side];
      while (row.length && row[0].s1 < dist - 2) row.shift();
      while (!row.length || row[row.length - 1].s1 < dist + FAR + 40) addBuilding(side);
    }
  };

  // Now and then a police car, a fire engine or an ambulance among them: "can you make it so some of the traffic occasionally is the
  // police and sometimes fire engines as well and ambulances on the home screen?" Most lit up, the rest not on a call.
  const carKind = () => { if (window.__menuKind) return window.__menuKind; const r = rnd(); return r < 0.07 ? 'police' : r < 0.11 ? 'fire' : r < 0.15 ? 'amb' : null; };
  // Traffic: ahead of us in our lane, pulling over as we come up; and coming the other way, slowing for us.
  const cars = [];
  let aheadIn = 1 + rnd() * 3, oncomingIn = rnd() * 3;
  const addCar = (ahead, s) => cars.push({
    ahead, s, v0: ahead ? 9.5 : -(9 + rnd() * 3), v: 0, X: ahead ? -LANE / 2 : LANE / 2, pull: 0,
    pullAt: 95 + rnd() * 30, tone: CAR_TONES[Math.floor(rnd() * CAR_TONES.length)], blink: rnd(),
    dayTone: DAY_CARS[Math.floor(rnd() * DAY_CARS.length)], kind: carKind(), lit: rnd() < 0.6,
  });
  // A street already going, not an empty one filling up.
  for (let s = 40; s < FAR; s += 70 + rnd() * 60) addCar(true, dist + s);
  for (let s = 60; s < FAR; s += 90 + rnd() * 80) addCar(false, dist + s);
  for (const c of cars) c.v = c.v0;

  const moveCars = (dt) => {
    aheadIn -= dt; oncomingIn -= dt;
    if (aheadIn <= 0) { addCar(true, dist + FAR + 15); aheadIn = 6 + rnd() * 6; }
    if (oncomingIn <= 0) { addCar(false, dist + FAR + 15); oncomingIn = 3.5 + rnd() * 5; }
    for (const c of cars) {
      const z = c.s - dist;
      if (c.ahead) {
        if (z < c.pullAt) c.pull = Math.min(1, c.pull + dt / 2.4);
        const e = c.pull * c.pull * (3 - 2 * c.pull);
        c.X = -LANE / 2 - e * (LANE / 2 + BAY / 2 - 0.15);
        c.v = c.v0 * (1 - e) + 1.2 * e;
      } else {
        c.v = z < 90 ? Math.min(-2.5, c.v + 5 * dt) : c.v0;
      }
      c.s += c.v * dt;
    }
    for (let i = cars.length - 1; i >= 0; i--) if (cars[i].s - dist < NEAR - 1) cars.splice(i, 1);
  };

  // Snow or rain, as points in the air ahead that we drive into.
  const drops = [];
  const resetDrop = (p, anywhere) => {
    p.x = (rnd() - 0.5) * 34; p.y = rnd() * 13; p.ph = rnd() * TAU;
    p.z = anywhere ? NEAR + rnd() * 52 : 34 + rnd() * 22;
    return p;
  };

  function layers() {
    // The sky: near black overhead, the town's glow low down, a few stars where it is dark enough.
    bg = document.createElement('canvas');
    bg.width = W; bg.height = H;
    let g = bg.getContext('2d');
    const sg = g.createLinearGradient(0, 0, 0, HY + 4);
    sg.addColorStop(0, day ? pal.sky[0] : '#020409');
    sg.addColorStop(0.55, day ? pal.sky[1] : '#07101d');
    sg.addColorStop(1, day ? pal.sky[2] : '#1a2840');
    g.fillStyle = sg;
    g.fillRect(0, 0, W, HY + 4);
    g.fillStyle = day ? pal.ground : '#07090d';
    g.fillRect(0, HY, W, H - HY);
    for (let i = 0; i < (day ? 0 : 70); i++) {
      const y = Math.pow(rnd(), 1.6) * HY * 0.8;
      g.globalAlpha = 0.15 + rnd() * 0.45 * (1 - y / HY);
      g.fillStyle = '#cfdcff';
      const r = (0.5 + rnd() * 0.9) * dpr;
      g.fillRect(rnd() * W, y, r, r);
    }
    g.globalAlpha = 1;

    // The skyline past the end of the street: tileable, as it slides across when the road bends.
    const sw = Math.ceil(1500 * dpr), sh = Math.max(8, Math.ceil(H * 0.15));
    skyline = document.createElement('canvas');
    skyline.width = sw; skyline.height = sh;
    g = skyline.getContext('2d');
    const blocks = [];
    for (let x = 0; x < sw;) {
      const w = (14 + rnd() * 46) * dpr;
      const mid = 1 - Math.abs((x / sw) * 2 - 1);
      const hgt = sh * (0.18 + rnd() * 0.42 + (rnd() < 0.14 ? 0.35 : 0)) * (0.7 + 0.3 * mid);
      blocks.push([x, w, Math.min(sh - 2, hgt)]);
      x += w + (rnd() < 0.2 ? rnd() * 10 * dpr : 0);
    }
    for (const [x, w, hgt] of blocks) {
      for (const dx of [0, -sw]) {
        g.fillStyle = day ? pal.skyline : '#0a111c';
        g.fillRect(x + dx, sh - hgt, w, hgt);
        if (day) continue;
        if (hgt > sh * 0.55 && rnd() < 0.5) g.fillRect(x + dx + w * 0.45, sh - hgt - sh * 0.08, Math.max(1, dpr), sh * 0.08);
        for (let wy = sh - hgt + 3 * dpr; wy < sh - 2 * dpr; wy += 4 * dpr) {
          for (let wx = x + dx + 2 * dpr; wx < x + dx + w - 3 * dpr; wx += 4 * dpr) {
            if (hash(wx | 0, wy | 0, 7) > 0.16) continue;
            g.fillStyle = hash(wx | 0, wy | 0, 9) < 0.7 ? 'rgba(255,205,140,0.55)' : 'rgba(170,200,255,0.5)';
            g.fillRect(wx, wy, 1.4 * dpr, 1.6 * dpr);
          }
        }
      }
    }

    // Darker round the edges, and lower down, where the menu's words sit on it.
    vignette = document.createElement('canvas');
    vignette.width = W; vignette.height = H;
    g = vignette.getContext('2d');
    const vg = g.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.25, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
    // By day lighter, but enough that the menu's words still read on it.
    vg.addColorStop(0, day ? 'rgba(6,10,16,0.22)' : 'rgba(2,3,6,0.28)');
    vg.addColorStop(1, day ? 'rgba(6,10,16,0.5)' : 'rgba(2,3,6,0.62)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    const lg = g.createLinearGradient(0, HY, 0, H);
    lg.addColorStop(0, 'rgba(3,5,8,0)');
    lg.addColorStop(1, day ? 'rgba(3,5,8,0.4)' : 'rgba(3,5,8,0.5)');
    g.fillStyle = lg;
    g.fillRect(0, HY, W, H - HY);
    fills();
  }

  function fills() {
    if (!W) return;
    roadFill = ctx.createLinearGradient(0, HY, 0, H);
    roadFill.addColorStop(0, pal.road[0]);
    roadFill.addColorStop(0.07, pal.road[1]);
    roadFill.addColorStop(1, pal.road[2]);
    walkFill = ctx.createLinearGradient(0, HY, 0, H);
    walkFill.addColorStop(0, pal.walk[0]);
    walkFill.addColorStop(0.07, pal.walk[1]);
    walkFill.addColorStop(1, pal.walk[2]);
  }

  function resize() {
    const cw = Math.max(1, canvas.clientWidth), ch = Math.max(1, canvas.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (cw * ch * dpr * dpr > 2.6e6) dpr = Math.sqrt(2.6e6 / (cw * ch));
    W = Math.round(cw * dpr); H = Math.round(ch * dpr);
    canvas.width = W; canvas.height = H;
    const portrait = ch > cw;
    HY = H * (portrait ? 0.24 : 0.3);
    F = portrait ? Math.min(H * 0.95, W * 1.25) : H * 1.05;
    CX = W / 2;
    layers();
    drawn = false;
  }

  function draw(dt, still) {
    const k = curveAt(dist);
    const head = headingAt(dist);
    const sx = (X, z) => CX + (X - CAM_X + 0.5 * k * z * z) * F / z;
    const sy = (y, z) => HY + (CAM_H - y) * F / z;
    const zs = [];
    for (let i = 0; i <= 44; i++) zs.push(NEAR * Math.pow(FAR / NEAR, i / 44));

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(bg, 0, 0);

    // The skyline at the end of the street, sliding the other way as we turn.
    const sw = skyline.width;
    const off = (((-head * F) % sw) + sw) % sw;
    const base = sy(0, FAR) + 1;
    for (let x = -off; x < W; x += sw) ctx.drawImage(skyline, x, base - skyline.height);

    // Behind the buildings, where there is a gap: dark backs of things.
    ctx.fillStyle = day ? pal.back : '#05070b';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      zs.forEach((z, i) => (i ? ctx.lineTo(sx(side * (FRONT + 9), z), sy(0, z)) : ctx.moveTo(sx(side * (FRONT + 9), z), sy(0, z))));
      for (let i = zs.length - 1; i >= 0; i--) ctx.lineTo(sx(side * (FRONT + 9), zs[i]), sy(11, zs[i]));
      ctx.fill();
    }

    // The buildings, far to near, with their lit windows saved up and drawn in a few batches after.
    const quads = WINDOW_INK.map(() => [[], [], [], []]);
    for (const side of [-1, 1]) {
      const Xf = side * FRONT;
      const row = rows[side];
      for (let bi = row.length - 1; bi >= 0; bi--) {
        const b = row[bi];
        const z0 = b.s0 - dist, z1 = b.s1 - dist;
        if (z1 < NEAR || z0 > FAR) continue;
        const za = Math.max(z0, NEAR), zb = Math.min(z1, FAR);
        if (z0 >= NEAR) {
          // The end wall facing us, out from the front: lit a little by the street.
          ctx.fillStyle = mix((day ? b.dayTone : b.tone).map((v) => v * (day ? 0.82 : 1.25)), HZ, fogAt(z0));
          const xa = sx(Xf, z0), xb = sx(Xf + side * 9, z0);
          ctx.fillRect(Math.min(xa, xb), sy(b.h, z0), Math.abs(xb - xa), sy(0, z0) - sy(b.h, z0));
        }
        const n = Math.max(2, Math.ceil((zb - za) / 9) + 1);
        const xn = sx(Xf, za), xf = sx(Xf, zb);
        const grd = ctx.createLinearGradient(xn, 0, xf, 0);
        grd.addColorStop(0, mix(day ? b.dayTone : b.tone, HZ, fogAt(za)));
        grd.addColorStop(1, mix(day ? b.dayTone : b.tone, HZ, fogAt(zb)));
        ctx.fillStyle = grd;
        ctx.beginPath();
        for (let i = 0; i < n; i++) { const z = za + ((zb - za) * i) / (n - 1); ctx.lineTo(sx(Xf, z), sy(0, z)); }
        for (let i = n - 1; i >= 0; i--) { const z = za + ((zb - za) * i) / (n - 1); ctx.lineTo(sx(Xf, z), sy(b.h, z)); }
        ctx.fill();

        for (let c = 0; c < b.cols; c++) {
          const s0 = b.s0 + 0.9 + c * COL;
          const wa = s0 - dist;
          if (wa + 3 < NEAR || wa > FAR) continue;
          const fi = wa < 16 ? 3 : wa < 45 ? 0 : wa < 120 ? 1 : 2;
          // The ground floor: a shop window, often lit, now and then in a colour.
          if (b.shop && hash(b.id, c, 0) < 0.62 && wa > NEAR) {
            const ink = hash(b.id, c, 99) < 0.82 ? (hash(b.id, c, 98) < 0.6 ? 1 : 2) : 3 + Math.floor(hash(b.id, c, 97) * 3);
            const wb2 = Math.min(wa + 3.0, s0 + COL - 0.4 - dist);
            quads[ink][fi].push(sx(Xf, wa), sy(3.0, wa), sx(Xf, wb2), sy(3.0, wb2), sx(Xf, wb2), sy(0.35, wb2), sx(Xf, wa), sy(0.35, wa));
          }
          const wb = wa + 1.5;
          if (wa < NEAR) continue;
          for (let f = 1; f <= b.floors; f++) {
            if (hash(b.id, c, f) > (day ? 0.8 : b.lit)) continue;
            const y0 = 3.6 + (f - 1) * 3.2 + 0.75, y1 = y0 + 1.55;
            if (y1 > b.h - 0.6) break;
            const ink = hash(b.id, c, f + 50) < 0.74 ? 0 : 2;
            quads[ink][fi].push(sx(Xf, wa), sy(y1, wa), sx(Xf, wb), sy(y1, wb), sx(Xf, wb), sy(y0, wb), sx(Xf, wa), sy(y0, wa));
          }
        }
      }
    }
    // Near ones dimmer: up close a window is a slab of light across half the screen, and the menu sits on top.
    const FOG_ALPHA = [0.7, 0.55, 0.32, 0.22];
    for (let ink = 0; ink < quads.length; ink++) {
      // By day glass, not light.
      ctx.fillStyle = day ? (ink >= 3 ? '#4a5a6c' : '#33404f') : WINDOW_INK[ink];
      for (let fi = 0; fi < 4; fi++) {
        const q = quads[ink][fi];
        if (!q.length) continue;
        ctx.globalAlpha = FOG_ALPHA[fi] * (ink >= 3 ? 0.85 : 1);
        ctx.beginPath();
        for (let i = 0; i < q.length; i += 8) {
          ctx.moveTo(q[i], q[i + 1]); ctx.lineTo(q[i + 2], q[i + 3]); ctx.lineTo(q[i + 4], q[i + 5]); ctx.lineTo(q[i + 6], q[i + 7]);
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // Pavements, kerbs, the road.
    const strip = (xa, xb, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      zs.forEach((z, i) => (i ? ctx.lineTo(sx(xa, z), sy(0, z)) : ctx.moveTo(sx(xa, z), sy(0, z))));
      for (let i = zs.length - 1; i >= 0; i--) ctx.lineTo(sx(xb, zs[i]), sy(0, zs[i]));
      ctx.fill();
    };
    strip(-FRONT, -KERB, walkFill);
    strip(KERB, FRONT, walkFill);
    strip(-KERB, KERB, roadFill);
    strip(-KERB - 0.18, -KERB, pal.kerb);
    strip(KERB, KERB + 0.18, pal.kerb);
    if (pal.slush) {
      ctx.globalAlpha = pal.slush;
      strip(-KERB, -KERB + 0.9, '#c9d3df');
      strip(KERB - 0.9, KERB, '#c9d3df');
      ctx.globalAlpha = 1;
    }
    // Double yellow lines along both kerbs, and the white line between the lanes and the parking.
    strip(-KERB + 0.22, -KERB + 0.32, '#9a8230');
    strip(-KERB + 0.42, -KERB + 0.52, '#9a8230');
    strip(KERB - 0.32, KERB - 0.22, '#9a8230');
    strip(KERB - 0.52, KERB - 0.42, '#9a8230');
    strip(-LANE - 0.06, -LANE + 0.06, 'rgba(200,208,218,0.55)');
    strip(LANE - 0.06, LANE + 0.06, 'rgba(200,208,218,0.55)');
    // The centre line, going by.
    ctx.fillStyle = 'rgba(232,236,242,0.85)';
    ctx.beginPath();
    const first = Math.ceil((dist + NEAR) / DASH_PERIOD) * DASH_PERIOD - dist;
    for (let z = first - DASH_PERIOD; z < 260; z += DASH_PERIOD) {
      const a = Math.max(z, NEAR), b2 = z + DASH;
      if (b2 <= NEAR) continue;
      ctx.moveTo(sx(-0.07, a), sy(0, a)); ctx.lineTo(sx(-0.07, b2), sy(0, b2));
      ctx.lineTo(sx(0.07, b2), sy(0, b2)); ctx.lineTo(sx(0.07, a), sy(0, a));
    }
    ctx.fill();

    // The haze at the end of the street.
    const vx = sx(0, FAR), vy = sy(0, FAR);
    ctx.globalAlpha = 0.85;
    ctx.drawImage(haze, vx - W * 0.42, vy - H * 0.16, W * 0.84, H * 0.3);
    ctx.globalAlpha = 1;

    // What lies on the ground: light under the lamps, and its smear on a wet road.
    ctx.globalCompositeOperation = 'lighter';
    const lamps = [];
    for (const side of [-1, 1]) {
      const offset = side < 0 ? 0 : LAMP_GAP / 2;
      for (let n = Math.ceil((dist + NEAR - offset) / LAMP_GAP); ; n++) {
        const z = n * LAMP_GAP + offset - dist;
        if (z > FAR) break;
        if (z < NEAR) continue;
        lamps.push({ z, side });
        if (day) continue;
        const Xh = side * (KERB + 0.4 - 1.8);
        const fade = 1 - fogAt(z);
        ctx.globalAlpha = 0.2 * (0.35 + 0.65 * fade);
        const za = Math.max(NEAR, z - 7);
        const top = sy(0, z + 7), bot = sy(0, za);
        const xl = sx(Xh - 5, z), xr = sx(Xh + 5, z);
        ctx.drawImage(poolLamp, xl, top, xr - xl, bot - top);
        // On the building front behind it, too.
        const xfr = sx(side * FRONT, z), wy = sy(4, z), rr = 5 * F / z;
        ctx.globalAlpha = 0.09 * (0.3 + 0.7 * fade);
        ctx.drawImage(poolLamp, xfr - rr, wy - rr, rr * 2, rr * 2);
        if (pal.shine > 0) {
          const g0 = sy(0, z), g1 = sy(0, Math.max(NEAR, z - 16));
          const ww = 0.9 * F / z;
          ctx.globalAlpha = pal.shine * (0.3 + 0.7 * fade);
          ctx.drawImage(poolLamp, sx(Xh, z) - ww, g0, ww * 2, Math.max(2, g1 - g0));
        }
      }
    }

    // Lamps and cars, far to near.
    const things = lamps.map((l) => ({ z: l.z, lamp: l }));
    for (const c of cars) { const z = c.s - dist; if (z >= NEAR && z <= FAR) things.push({ z, car: c }); }
    things.sort((a, b) => b.z - a.z);
    for (const t of things) {
      if (t.lamp) drawLamp(t.lamp, sx, sy);
      else drawCar(t.car, t.z, sx, sy);
    }

    // Our own lights, on everything round us; the sky's corners too, as the old menu's were.
    let [wr, wb] = still ? [0.4, 0.4] : lightWash(clock);
    if (day) { wr *= 0.45; wb *= 0.45; }
    ctx.globalCompositeOperation = 'lighter';
    if (wr > 0.005) {
      ctx.globalAlpha = 0.42 * wr;
      ctx.drawImage(washRed, -W * 0.45, H * 0.18, W * 1.0, H * 1.3);
      ctx.globalAlpha = 0.2 * wr;
      ctx.drawImage(washRed, -W * 0.3, -H * 0.5, W * 0.8, H * 1.0);
    }
    if (wb > 0.005) {
      ctx.globalAlpha = 0.46 * wb;
      ctx.drawImage(washBlue, W * 0.45, H * 0.18, W * 1.0, H * 1.3);
      ctx.globalAlpha = 0.22 * wb;
      ctx.drawImage(washBlue, W * 0.5, -H * 0.5, W * 0.8, H * 1.0);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    weatherPass(dt, still);
    ctx.drawImage(vignette, 0, 0);
  }

  function drawLamp(l, sx, sy) {
    const { z, side } = l;
    const u = F / z, fade = 1 - fogAt(z);
    const Xp = side * (KERB + 0.4);
    const x = sx(Xp, z), g = sy(0, z), top = sy(7.6, z);
    const xh = sx(Xp - side * 1.8, z), yh = sy(7.9, z);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.35 + 0.65 * fade;
    ctx.strokeStyle = '#232a33';
    ctx.lineWidth = Math.max(1, 0.16 * u);
    ctx.beginPath();
    ctx.moveTo(x, g); ctx.lineTo(x, top); ctx.lineTo(xh, yh);
    ctx.stroke();
    ctx.fillStyle = '#2b323c';
    ctx.fillRect(xh - 0.45 * u, yh - 0.1 * u, 0.9 * u, 0.2 * u);
    if (day) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5 + 0.5 * fade;
    const r = Math.max(3 * dpr, 1.3 * u);
    ctx.drawImage(glowLamp, xh - r, yh + 0.12 * u - r, r * 2, r * 2);
  }

  function drawCar(c, z, sx, sy) {
    const u = F / z, fade = 1 - fogAt(z);
    const x = sx(c.X, z), g = sy(0, z);
    const y = (m) => g - m * u;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.55 * fade;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(x, g, 1.1 * u, 0.14 * u, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 0.25 + 0.75 * fade;
    if (c.kind === 'fire' || c.kind === 'amb') { drawTall(c, z, x, g, u, y, fade); return; }
    ctx.fillStyle = c.kind === 'police' ? (day ? '#e8ecf0' : '#3a4048') : day ? c.dayTone : c.tone;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - 0.9 * u, y(0.96), 1.8 * u, 0.68 * u, 0.14 * u);
    else ctx.rect(x - 0.9 * u, y(0.96), 1.8 * u, 0.68 * u);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 0.8 * u, y(0.95)); ctx.lineTo(x - 0.6 * u, y(1.44)); ctx.lineTo(x + 0.6 * u, y(1.44)); ctx.lineTo(x + 0.8 * u, y(0.95));
    ctx.fill();
    ctx.fillStyle = '#0a0e14';
    ctx.beginPath();
    ctx.moveTo(x - 0.7 * u, y(0.99)); ctx.lineTo(x - 0.55 * u, y(1.37)); ctx.lineTo(x + 0.55 * u, y(1.37)); ctx.lineTo(x + 0.7 * u, y(0.99));
    ctx.fill();
    if (c.kind === 'police') {
      // The blue and yellow down its side, and its light bar.
      ctx.fillStyle = '#1f4fbf';
      ctx.fillRect(x - 0.9 * u, y(0.62), 1.8 * u, 0.1 * u);
      ctx.fillStyle = '#e8d21d';
      ctx.fillRect(x - 0.9 * u, y(0.52), 1.8 * u, 0.1 * u);
      roofBar(c, x, y(1.44), u, fade, false);
    }
    ctx.globalAlpha = 0.4 + 0.6 * fade;
    if (c.ahead) {
      const brake = c.pull > 0 && c.pull < 1;
      ctx.fillStyle = brake ? '#ff5248' : '#d8261f';
      ctx.fillRect(x - 0.86 * u, y(0.88), 0.28 * u, 0.15 * u);
      ctx.fillRect(x + 0.58 * u, y(0.88), 0.28 * u, 0.15 * u);
      ctx.fillStyle = '#b39a3c';
      ctx.fillRect(x - 0.26 * u, y(0.55), 0.52 * u, 0.12 * u);
      ctx.globalCompositeOperation = 'lighter';
      const r = Math.max(2 * dpr, (brake ? 0.75 : 0.5) * u);
      ctx.globalAlpha = (brake ? 0.95 : 0.7) * (0.45 + 0.55 * fade);
      ctx.drawImage(glowTail, x - 0.72 * u - r, y(0.8) - r, r * 2, r * 2);
      ctx.drawImage(glowTail, x + 0.72 * u - r, y(0.8) - r, r * 2, r * 2);
      // Indicating left as it pulls in.
      if (z < c.pullAt + 40 && ((clock * 1.6 + c.blink) % 1) < 0.5) {
        const ra = Math.max(2 * dpr, 0.45 * u);
        ctx.globalAlpha = 0.9 * (0.45 + 0.55 * fade);
        ctx.drawImage(glowAmber, x - 0.8 * u - ra, y(0.66) - ra, ra * 2, ra * 2);
      }
      ctx.globalAlpha = (pal.shine * 1.2 + 0.08) * (0.4 + 0.6 * fade);
      const rl = Math.max(2, sy(0, Math.max(NEAR, z - 10)) - g);
      ctx.drawImage(poolRed, x - 0.95 * u, g, 0.5 * u, rl);
      ctx.drawImage(poolRed, x + 0.45 * u, g, 0.5 * u, rl);
    } else {
      ctx.fillStyle = '#eef3ff';
      ctx.fillRect(x - 0.84 * u, y(0.72), 0.3 * u, 0.12 * u);
      ctx.fillRect(x + 0.54 * u, y(0.72), 0.3 * u, 0.12 * u);
      ctx.fillStyle = '#c9ced6';
      ctx.fillRect(x - 0.26 * u, y(0.5), 0.52 * u, 0.11 * u);
      ctx.globalCompositeOperation = 'lighter';
      // The beams on the road in front of it, towards us, and the lamps' own glare.
      const zn = Math.max(NEAR, z - 24);
      const bt = sy(0, z), bb = sy(0, zn), bw = 3.6 * F / ((z + zn) / 2);
      ctx.globalAlpha = (day ? 0.03 : 0.16 + pal.shine * 0.4) * (0.35 + 0.65 * fade);
      ctx.drawImage(poolWhite, x - bw, bt, bw * 2, Math.max(2, bb - bt));
      const r = Math.max(3 * dpr, 1.15 * u);
      ctx.globalAlpha = 0.85 * (0.4 + 0.6 * fade);
      ctx.drawImage(glowHead, x - 0.69 * u - r, y(0.66) - r, r * 2, r * 2);
      ctx.drawImage(glowHead, x + 0.69 * u - r, y(0.66) - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** A light bar on a roof at `top`: blue (and red on an engine) flashing when it is on a call, else dark. */
  function roofBar(c, x, top, u, fade, red) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.4 + 0.6 * fade;
    ctx.fillStyle = '#1b2230';
    ctx.fillRect(x - 0.5 * u, top - 0.12 * u, 1.0 * u, 0.12 * u);
    if (!c.lit) return;
    const [a, b] = lightBar(clock + c.blink);
    ctx.globalCompositeOperation = 'lighter';
    const r = Math.max(2 * dpr, 0.55 * u);
    ctx.globalAlpha = 0.95 * (0.45 + 0.55 * fade);
    if (a) ctx.drawImage(red ? glowTail : washBlue, x - 0.32 * u - r, top - 0.06 * u - r, r * 2, r * 2);
    if (b) ctx.drawImage(washBlue, x + 0.32 * u - r, top - 0.06 * u - r, r * 2, r * 2);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** A fire engine or an ambulance: a box, taller than a car, in its colours, its light bar on top and its lamps. */
  function drawTall(c, z, x, g, u, y, fade) {
    const fire = c.kind === 'fire', hw = fire ? 1.15 : 1.0, top = fire ? 2.9 : 2.6;
    ctx.fillStyle = fire ? '#b3171a' : day ? '#f2f2ea' : '#c9cbc2';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - hw * u, y(top), hw * 2 * u, (top - 0.3) * u, 0.12 * u);
    else ctx.rect(x - hw * u, y(top), hw * 2 * u, (top - 0.3) * u);
    ctx.fill();
    if (fire) {
      // A ladder along the top, and the white stripe.
      ctx.fillStyle = '#c8ccd2';
      ctx.fillRect(x - 0.7 * u, y(top + 0.12), 1.4 * u, 0.12 * u);
      ctx.fillRect(x - hw * u, y(1.0), hw * 2 * u, 0.09 * u);
    } else {
      // The green and yellow squares down its side.
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 ? '#1f8a3a' : '#e8d21d';
        ctx.fillRect(x - hw * u + (i * hw * 2 * u) / 8, y(1.05), (hw * 2 * u) / 8, 0.22 * u);
      }
    }
    ctx.fillStyle = '#0a0e14';
    ctx.fillRect(x - hw * 0.8 * u, y(top - 0.35), hw * 1.6 * u, 0.5 * u);
    ctx.globalAlpha = 0.4 + 0.6 * fade;
    if (c.ahead) {
      ctx.fillStyle = '#d8261f';
      ctx.fillRect(x - hw * 0.95 * u, y(0.75), 0.24 * u, 0.2 * u);
      ctx.fillRect(x + hw * 0.95 * u - 0.24 * u, y(0.75), 0.24 * u, 0.2 * u);
    } else {
      ctx.fillStyle = '#eef3ff';
      ctx.fillRect(x - hw * 0.9 * u, y(0.7), 0.3 * u, 0.14 * u);
      ctx.fillRect(x + hw * 0.9 * u - 0.3 * u, y(0.7), 0.3 * u, 0.14 * u);
    }
    roofBar(c, x, y(top), u, fade, fire);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  function weatherPass(dt, still) {
    if (sky === 'dry') { drops.length = 0; return; }
    const rain = sky === 'rain';
    const want = rain ? 380 : 280;
    while (drops.length < want) drops.push(resetDrop({}, true));
    drops.length = want;
    const fall = rain ? 9 : 1.2;
    ctx.beginPath();
    for (const p of drops) {
      if (!still) {
        p.z -= SPEED * dt;
        p.y -= fall * dt;
        p.x += (rain ? -1.2 : Math.sin(clock * 0.9 + p.ph) * 0.7) * dt;
      }
      if (p.z < NEAR || p.y < 0) { resetDrop(p, false); continue; }
      const u = F / p.z;
      const x = CX + p.x * u, y = HY + (CAM_H - p.y) * u;
      if (x < -40 || x > W + 40 || y < -40 || y > H + 40) { resetDrop(p, false); continue; }
      if (rain) {
        // Where it was a moment ago: the streak it leaves on the eye.
        const z2 = p.z + SPEED * 0.035, y2 = p.y + fall * 0.035, u2 = F / z2;
        ctx.moveTo(x, y);
        ctx.lineTo(CX + p.x * u2, HY + (CAM_H - y2) * u2);
      } else {
        const r = Math.max(0.7 * dpr, 0.05 * u);
        ctx.rect(x - r, y - r, r * 2, r * 2);
      }
    }
    if (rain) {
      ctx.strokeStyle = 'rgba(178,198,224,0.34)';
      ctx.lineWidth = Math.max(1, dpr * 0.9);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(236,242,252,0.82)';
      ctx.fill();
    }
  }

  function beat(still) {
    if (!brand) return;
    const [lr, lb] = still ? [0.85, 0.85] : lightBar(clock);
    const [wr, wb] = still ? [0.45, 0.45] : lightWash(clock);
    const wrs = wr.toFixed(2), wbs = wb.toFixed(2);
    if (lr !== shown.lr) { brand.style.setProperty('--lr', lr); shown.lr = lr; }
    if (lb !== shown.lb) { brand.style.setProperty('--lb', lb); shown.lb = lb; }
    if (wrs !== shown.wr) { brand.style.setProperty('--wr', wrs); shown.wr = wrs; }
    if (wbs !== shown.wb) { brand.style.setProperty('--wb', wbs); shown.wb = wbs; }
  }

  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    clock = now / 1000;
    const still = reduce.matches;
    beat(still);
    if (canvas.clientWidth && (Math.round(canvas.clientWidth * dpr) !== W || Math.round(canvas.clientHeight * dpr) !== H)) resize();
    if (covered() || (still && drawn)) return;
    if (!still) dist += SPEED * dt;
    keepBuildings();
    if (!still) moveCars(dt);
    const t0 = performance.now();
    draw(still ? 0 : dt, still);
    drawn = true;
    // Too slow to draw at this size (a slow phone): once, drop to one pixel per point.
    if (maxDpr > 1 && ++timed > 30) {
      slowFrames = (performance.now() - t0 > 9) ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 40) { maxDpr = 1; resize(); }
    }
  }

  /** The palette for the sky and the time of day; the sky and the haze made again. */
  function relight() {
    pal = day ? DAY_SKIES[sky] : SKIES[sky];
    HZ = day ? pal.haze : HAZE;
    haze = sprite(HZ.join(','), 256, false);
    if (W) layers();
    drawn = false;
  }

  resize();
  keepBuildings();
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      canvas.classList.remove('on');
      // Let the memory go before the game builds its world.
      canvas.width = canvas.height = 1;
      bg = skyline = vignette = null;
    },
    /** The menu's weather: 'dry', 'rain' or 'snow'. */
    weather(next) {
      const s = SKIES[next] ? next : 'dry';
      if (s === sky) return;
      sky = s;
      drops.length = 0;
      relight();
    },
    /** Day (true) or night. */
    daytime(on) {
      if (!!on === day) return;
      day = !!on;
      relight();
    },
  };
}
