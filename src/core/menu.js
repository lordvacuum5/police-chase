// Main menu: settle everything before anything heavy is built.
//
// Three ways in, and the menu shows only what each one has to answer:
//
// Four ways in, in two groups, because they answer two questions rather than
// one: how many of you there are, and which side you are on.
//
//   ON YOUR OWN    RUN FROM THE POLICE   car, weather, ground
//                  BE THE POLICE         police car, weather, ground -- the
//                                        getaway car drives itself, see
//                                        ai/runner.js
//   WITH FRIENDS   HOST A GAME           a name for the game, then the same
//                                        three; you run and what you pick is
//                                        what everyone plays
//                  JOIN A GAME           the name of the game, and which
//                                        police car you turn up in. The ground
//                                        and the weather are the host's, so
//                                        there is no point showing them here;
//                                        greyed out only made it look broken.
//
// It used to be a flat row of four, and the row did not survive meeting a
// player: "the menu's really kind of messy -- it's single player, then it says
// be the police, then create a game, then join game, and obviously if you join
// a game you're the police. So it makes no sense." Which was fair. Two of the
// four put you in a police car and nothing said so, and SINGLE PLAYER was the
// only one not named after what you actually do in it. Every button now says
// which side it puts you on, and the grouping says who else is in the game.
//
// Nothing starts until START is pressed. Picking a map used to start the game
// on the spot, which meant you could not look at the second map without
// playing it.
//
// The thumbnails are schematics drawn with 2D canvas rather than renders of the
// real map -- generating a map costs a second or so, and the whole point of the
// menu is to appear instantly.

import { MAPS, mapById, mapsOnMenu } from '../world/maps.js';
import { session, deptRefusal } from '../net/session.js';
import { prefersTouch } from './touch.js';
import { startMenuScene } from './menuscene.js';
import { openShop } from '../game/cosmetics.js';
import { coins, inApp } from '../game/coins.js';
import { chosenConditions, setConditions } from '../game/weather.js';
import { carCards } from '../game/cards.js';
import { mapShots } from '../game/mapshots.js';
import { TYPE_RULES, dailyPlan, dailyBest, setDaily, fetchBoard, boardHtml, fmtTime, savedName, triesLimited, triesUsed, localTries, DAILY_TRIES } from '../game/daily.js';
import { makeRng, TAU } from '../util/math.js';
import {
  englishVoices, pickVoices, voiceChoices, setVoiceChoice, speakSample, SPEAKER_NAMES, voicePack, setVoicePack, fetchVoicePack,
} from '../game/audio.js';

/**
 * The cars you can run in.
 *
 * Every figure is measured by tests/supercar.js, not estimated: top speed and
 * 0-60 on flat tarmac past the map edge, grip as the peak steady lateral
 * acceleration at 120 km/h, and toughness as how many 50 km/h shunts into a
 * parked patrol car it takes to wreck the car. Speeds are in mph, like the
 * speedometer and like the radio. Each bar is scaled to the best of the three,
 * so the cards read as a trade rather than a rating. Re-run the test and
 * update these if a spec changes.
 */
// All five cards re-measured 2026-11-13 (tests/supercar.js, tests/policecars.js): see README, "Interceptor 5". 0-60 again
// 2026-11-27, every car half a second to a second slower off the line than that (the same on Haldon's lane past the edge and on
// Ashfield's, so not the lane), and the SUV 20 hits, not 22; top speed and grip as they were. Note tests/supercar.js's lane, x 1100,
// is inside Ashfield now it is 3 km across: run it on Haldon Vale.
export const CARS = [
  {
    id: 'runner',
    name: 'Runner',
    tag: 'TOUGH',
    colour: '#d94f16',
    shape: 'saloon',
    stats: [
      ['Top speed', 125, 'mph'],
      ['0-60', 7.1, 's', true],
      ['Grip', 1.49, 'g'],
      ['Toughness', 11, 'hits'],
    ],
  },
  {
    id: 'supercar',
    name: 'Stiletto',
    tag: 'FAST, FRAGILE',
    colour: '#b3101e',
    shape: 'wedge',
    stats: [
      ['Top speed', 148, 'mph'],
      ['0-60', 5.6, 's', true],
      ['Grip', 1.59, 'g'],
      ['Toughness', 5, 'hits'],
    ],
  },
  {
    id: 'offroad',
    name: 'Badger',
    tag: 'OFF-ROAD',
    colour: '#4c7a3a',
    roof: '#e9e2c8',
    shape: 'boxy',
    stats: [
      ['Top speed', 88, 'mph'],
      ['0-60', 10.3, 's', true],
      ['Grip', 1.08, 'g'],
      ['Toughness', 18, 'hits'],
    ],
  },
];

/**
 * The police cars a human unit can turn up in.
 *
 * Joining a game puts you in the fleet rather than in front of it, so this is
 * the one thing that side of the menu picks. The figures are measured by
 * tests/policecars.js on the car as a person gets it -- the drivable tyre
 * model, the extra mass, the extra engine (see drivablePoliceSpec) -- and not
 * on the fleet car the AI drives, so the cards describe what you will actually
 * be holding. Toughness is hits from a *civilian* car: one from another police
 * car costs a third of that (see Vehicle.FRIENDLY). Bars are scaled within this list, as the escapee's are within
 * theirs: these two are a choice between each other, not against a Stiletto.
 *
 * Two, and marked ones. The fleet's other cars stay the AI's to drive: the
 * patrol car because, measured, it is slower than the interceptor, no tougher
 * and less grippy, so nobody would pick it for a reason; the unmarked car
 * because a police player turns up as a unit that has been sent, with a light
 * bar on the roof. What is left is a real choice -- the interceptor is a
 * second quicker to sixty, and the SUV is half as breakable again.
 */
export const POLICE_CARS = [
  {
    id: 'interceptor',
    name: 'Interceptor',
    tag: 'PURSUIT',
    colour: '#16233c',
    shape: 'saloon',
    stats: [
      ['Top speed', 162, 'mph'],
      ['0-60', 5.0, 's', true],
      ['Grip', 1.55, 'g'],
      ['Toughness', 14, 'hits'],
    ],
  },
  {
    id: 'suv',
    name: 'Police SUV',
    tag: 'HEAVY, 4WD',
    colour: '#eef2f6',
    roof: '#13233f',
    shape: 'suv',
    stats: [
      ['Top speed', 148, 'mph'],
      ['0-60', 7.1, 's', true],
      ['Grip', 1.53, 'g'],
      ['Toughness', 20, 'hits'],
    ],
  },
  {
    id: 'helicopter',
    name: 'Air Support',
    tag: 'EYES ONLY',
    colour: '#1b2432',
    roof: '#e8c33a',
    shape: 'heli',
    stats: [
      // Measured with tests/flyheli.js: 251 km/h at the steepest lean that holds
      // height, 13.4 m/s on full collective, and 4.5 minutes of hovering.
      ['Top speed', 156, 'mph'],
      ['Climb', 13, 'm/s'],
      ['Endurance', 4.5, 'min'],
      ['Arrests', 0, ''],
    ],
  },
];

/**
 * The helicopter card. The car profile above is all body outline, glass run
 * and wheels, none of which this has, so it draws its own: a cabin, a tail
 * boom with a fin, skids, and the rotor as a line, which is what a rotor
 * looks like from the side at any speed worth drawing.
 */
function drawHeliProfile(canvas, car) {
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  const ground = H - 26;
  const len = W * 0.78, x0 = (W - len) * 0.5;
  const px = (u) => x0 + u * len;
  const tall = 104;
  const py = (v) => ground - v * tall;

  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, ground + 4, len * 0.34, 7, 0, 0, TAU);
  ctx.fill();

  // Cabin, nose to the right, with the boom running back off to the left.
  ctx.fillStyle = car.colour;
  ctx.beginPath();
  const body = [[0.30, 0.30], [0.28, 0.52], [0.33, 0.70], [0.46, 0.78], [0.62, 0.76],
    [0.74, 0.64], [0.78, 0.46], [0.74, 0.32], [0.60, 0.24], [0.40, 0.24]];
  body.forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v)) : ctx.moveTo(px(u), py(v))));
  ctx.closePath();
  ctx.fill();

  // Tail boom and fin.
  ctx.beginPath();
  [[0.30, 0.56], [0.04, 0.62], [0.02, 0.86], [0.00, 0.86], [0.00, 0.56],
    [0.04, 0.50], [0.30, 0.44]]
    .forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v)) : ctx.moveTo(px(u), py(v))));
  ctx.closePath();
  ctx.fill();

  // The yellow top, which is how it reads as this aircraft and not any other.
  if (car.roof) {
    ctx.fillStyle = car.roof;
    ctx.beginPath();
    [[0.38, 0.76], [0.62, 0.76], [0.74, 0.64], [0.72, 0.60], [0.40, 0.66]]
      .forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v)) : ctx.moveTo(px(u), py(v))));
    ctx.closePath();
    ctx.fill();
  }

  // Glazed nose.
  ctx.fillStyle = 'rgba(150,200,235,0.55)';
  ctx.beginPath();
  [[0.62, 0.72], [0.73, 0.62], [0.76, 0.46], [0.66, 0.40], [0.62, 0.56]]
    .forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v)) : ctx.moveTo(px(u), py(v))));
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(232,237,244,0.85)';
  ctx.lineWidth = 3;
  // Mast and main rotor.
  ctx.beginPath();
  ctx.moveTo(px(0.52), py(0.78));
  ctx.lineTo(px(0.52), py(0.92));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(px(0.06), py(0.94));
  ctx.lineTo(px(0.98), py(0.94));
  ctx.stroke();
  // Tail rotor.
  ctx.beginPath();
  ctx.moveTo(px(0.01), py(0.44));
  ctx.lineTo(px(0.01), py(0.94));
  ctx.stroke();

  // Skids.
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(190,205,220,0.9)';
  ctx.beginPath();
  ctx.moveTo(px(0.30), py(0.02));
  ctx.lineTo(px(0.76), py(0.02));
  ctx.stroke();
  for (const u of [0.38, 0.66]) {
    ctx.beginPath();
    ctx.moveTo(px(u), py(0.26));
    ctx.lineTo(px(u - 0.01), py(0.02));
    ctx.stroke();
  }
}

const CAR_KEY = 'pc.car';
const POLICE_KEY = 'pc.policecar';
// Not 'pc.map': that name is taken, in sessionStorage, by the map a refresh
// drops you back into.
const MAP_KEY = 'pc.ground';
// sessionStorage, like the map a refresh restores, and for the same reason:
// which side you are playing belongs to this sitting rather than for ever.
const ROLE_KEY = 'pc.side';

/** The car picked on the menu, remembered between visits. */
export function chosenCar() {
  let id = null;
  try { id = localStorage.getItem(CAR_KEY); } catch (e) { /* storage blocked */ }
  return CARS.some((c) => c.id === id) ? id : CARS[0].id;
}

function rememberCar(id) {
  try { localStorage.setItem(CAR_KEY, id); } catch (e) { /* storage blocked */ }
}

/** The police car picked for joining somebody else's game. */
export function chosenPoliceCar() {
  let id = null;
  try { id = localStorage.getItem(POLICE_KEY); } catch (e) { /* storage blocked */ }
  return POLICE_CARS.some((c) => c.id === id) ? id : POLICE_CARS[0].id;
}

/**
 * Which side of an offline game you are on: 'runner' to be chased, 'police' to
 * do the chasing with the computer in the getaway car.
 *
 * Remembered the same way the car and the map are, so a refresh drops you back
 * into the mode you were actually playing rather than always into the escapee's
 * seat -- `launch` restores a session from sessionStorage without going near
 * the menu, and it would otherwise restore the wrong game.
 */
export function soloRole() {
  try {
    const r = sessionStorage.getItem(ROLE_KEY);
    return SOLO_ROLES.includes(r) ? r : 'runner';
  } catch (e) {
    return 'runner';
  }
}

/** 'fire' and 'ems': the fire engine or the ambulance, yours (Game.serviceMode, game/servicemode.js). On your own only. */
const SOLO_ROLES = ['runner', 'police', 'fire', 'ems'];

export function setSoloRole(role) {
  try { sessionStorage.setItem(ROLE_KEY, SOLO_ROLES.includes(role) ? role : 'runner'); }
  catch (e) { /* storage blocked */ }
}

/** The map picked on the menu. Only the escapee's side of it ever asks. */
export function chosenMap() {
  let id = null;
  try { id = localStorage.getItem(MAP_KEY); } catch (e) { /* storage blocked */ }
  return mapsOnMenu().some((m) => m.id === id) ? id : MAPS[0].id;
}

function remember(key, id) {
  try { localStorage.setItem(key, id); } catch (e) { /* storage blocked */ }
}

/** The street behind the menu (core/menuscene.js), while it shows. */
let scene = null;

export function showMenu(onPick) {
  const menu = document.getElementById('menu');
  menu.classList.remove('gone');
  if (!scene) {
    const shop = document.getElementById('shop');
    scene = startMenuScene(document.getElementById('menuroad'), {
      brand: document.getElementById('brand'),
      covered: () => !!(shop && !shop.hidden),
    });
    const c = chosenConditions();
    scene.weather(c.snow ? 'snow' : c.rain ? 'rain' : 'dry');
    if (scene.daytime) scene.daytime(!c.night);
  }
  buildMaps();
  buildConditions();
  buildVoicePicker();
  buildModes(onPick);
  buildShop();
  if (prefersTouch()) {
    const hint = document.getElementById('menuhint');
    if (hint) hint.innerHTML = 'Tap <b>MENU</b> in game to come back here';
  }
}

/**
 * The ground. Picking one only selects it; START is what starts the game.
 */
function buildMaps() {
  const holder = document.getElementById('maps');
  if (!holder) return;
  holder.innerHTML = '';
  let current = chosenMap();
  const cards = [], shots = mapShots();

  const paint = () => {
    for (const c of cards) c.classList.toggle('chosen', c.dataset.id === current);
  };

  for (const m of mapsOnMenu()) {
    const card = document.createElement('div');
    card.className = 'mapcard';
    card.tabIndex = 0;
    card.dataset.id = m.id;

    const canvas = document.createElement('canvas');
    canvas.width = 620; canvas.height = 300;
    card.appendChild(canvas);

    const title = document.createElement('h2');
    title.textContent = m.name;
    card.appendChild(title);

    const tag = document.createElement('div');
    tag.className = 'tag';
    tag.textContent = m.tag;
    card.appendChild(tag);

    const blurb = document.createElement('p');
    blurb.textContent = m.blurb;
    card.appendChild(blurb);

    if (m.id === 'wexbury') drawTown(canvas);
    else if (m.id === 'haldon') drawCountry(canvas);
    else if (m.id === 'seaside') drawSeaside(canvas);
    else drawCity(canvas);
    // The map's photograph: the one taken the last time it was loaded here (game/mapshots.js), or the one that comes with the
    // game (resources/maps, taken the same way); the drawing only if neither will load.
    const img = new Image();
    img.onload = () => canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = shots[m.id] || `resources/maps/${m.id}.jpg`;

    const select = () => { current = m.id; remember(MAP_KEY, m.id); paint(); };
    card.addEventListener('click', select);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
    });
    cards.push(card);
    holder.appendChild(card);
  }
  paint();
}

/** The shop's button, with what you have to spend (game/cosmetics.js, game/coins.js). */
function buildShop() {
  const b = document.getElementById('shopbtn');
  if (!b) return;
  const label = () => { b.innerHTML = inApp() ? `CUSTOMIZATION &middot; <span>${coins().toLocaleString()} coins</span>` : 'CUSTOMIZATION'; };
  label();
  window.addEventListener('pc-coins', label);
  b.onclick = () => openShop(label);
}

export function hideMenu() {
  document.getElementById('menu').classList.add('gone');
  if (scene) { scene.stop(); scene = null; }
}

/**
 * Car cards. Picking one only selects it -- START is what starts the game --
 * so the choice is shown as a highlighted card rather than acted on.
 *
 * The same cards do both sides of the game: the escapee's three, or, for
 * somebody joining as a police unit, the three cars the fleet will hand them.
 */
function buildCarCards(list, key, chosen) {
  const holder = document.getElementById('cars');
  if (!holder) return;
  holder.innerHTML = '';
  let current = chosen();

  const best = list[0].stats.map((_, i) => {
    const vals = list.map((c) => c.stats[i][1]);
    return list[0].stats[i][3] ? Math.min(...vals) : Math.max(...vals);
  });

  const cards = [];
  for (const car of list) {
    const card = document.createElement('div');
    card.className = 'carcard';
    card.tabIndex = 0;
    card.setAttribute('role', 'radio');

    const canvas = document.createElement('canvas');
    canvas.width = 620; canvas.height = 168;
    card.appendChild(canvas);
    drawCar(canvas, car);

    const title = document.createElement('h2');
    title.innerHTML = `<span>${car.name}</span><small>${car.tag}</small>`;
    card.appendChild(title);

    const stats = document.createElement('div');
    stats.className = 'stats';
    car.stats.forEach(([label, value, unit, lowerIsBetter], i) => {
      // Lower-is-better figures (a 0-100 time) fill by how close they are to
      // the best time rather than by their size.
      const frac = lowerIsBetter ? best[i] / value : value / best[i];
      const shown = unit === 's' ? `${value.toFixed(1)} s`
        : unit === 'g' ? `${value.toFixed(2)} g` : `${value} ${unit}`;
      stats.insertAdjacentHTML('beforeend',
        `<span>${label}</span><span class="bar"><i style="width:${Math.round(frac * 100)}%"></i></span>`
        + `<span class="v">${shown}</span>`);
    });
    card.appendChild(stats);

    const select = () => {
      current = car.id;
      remember(key, car.id);
      for (const c of cards) {
        const on = c.dataset.id === current;
        c.classList.toggle('chosen', on);
        c.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    card.dataset.id = car.id;
    card.addEventListener('click', select);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
    });
    cards.push(card);
    holder.appendChild(card);
  }
  for (const c of cards) {
    const on = c.dataset.id === current;
    c.classList.toggle('chosen', on);
    c.setAttribute('aria-checked', on ? 'true' : 'false');
  }
}

/** Day or night; dry, rain or snow: remembered for next time. */
/**
 * Single player, hosting, or joining.
 *
 * Multiplayer is one escapee and any number of police cars, and a game is just
 * a name: whoever hosts it is the one being chased and picks the ground and
 * the weather, and anyone who types the same name joins as a police unit in
 * that game. The name is the whole of the lobby -- there is no list of games
 * to browse and nothing to sign into.
 *
 * Hosting and joining are separate choices rather than two small buttons
 * inside one multiplayer panel, because they are not the same job: one of them
 * decides what everybody plays, and the other turns up to it. A joiner is
 * shown a car and nothing else -- the ground and the weather are already
 * settled, and greying them out only made the menu look broken.
 */
let netMode = 'single';       // 'single' | 'create' | 'join'
let starting = false;         // a connection is already in flight

function gameName() {
  const el = document.getElementById('gamename');
  return el ? el.value.trim().toUpperCase().replace(/\s+/g, ' ') : '';
}

function netStatus(text, kind) {
  const el = document.getElementById('netstatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = kind || '';
}

const START_LABEL = {
  daily: 'START THE CHALLENGE',
  single: 'START THE RUN', chase: 'START THE PURSUIT', fire: 'START THE SHIFT', ems: 'START THE SHIFT',
  create: 'CREATE & START', join: 'JOIN GAME',
};

/** A picture for each button: line drawings, in the button's own colour. */
const ICONS = {
  solo: '<circle cx="12" cy="7.5" r="3.8"/><path d="M4.5 20.5c0-4.2 3.4-7.5 7.5-7.5s7.5 3.3 7.5 7.5"/>',
  multi: '<circle cx="8.5" cy="8" r="3.3"/><path d="M2.5 20c0-3.5 2.7-6.3 6-6.3s6 2.8 6 6.3"/><circle cx="16.5" cy="8.5" r="2.8"/><path d="M15.6 13.9c.3 0 .6-.1.9-.1 2.9 0 5 2.4 5 5.6"/>',
  daily: '<path d="M7.5 3.5h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 5.5H4.5a3 3 0 0 0 3.3 4.2M16.5 5.5h3a3 3 0 0 1-3.3 4.2M12 13v4M8 20.5h8M9.5 17h5"/>',
  run: '<path d="M4 15.5v-2.3l2.2-.8 2.3-3.4h6.2l3.1 3.3 2.7.7v2.5z"/><circle cx="8" cy="16" r="1.7"/><circle cx="16.5" cy="16" r="1.7"/><path d="M1 9.5h3M0.5 12h2"/>',
  police: '<path d="M7 18v-4.5a5 5 0 0 1 10 0V18"/><path d="M5 18h14v3H5z"/><path d="M12 2.5v2.2M4.6 5.6l1.5 1.5M19.4 5.6l-1.5 1.5M2.5 12h2M19.5 12h2"/>',
  fire: '<path d="M12 2.5c.8 3.4 5.5 5.8 5.5 11a5.5 5.5 0 0 1-11 0c0-2.6 1.3-4.3 2.7-5.6.2 1.7 1 2.9 2.1 3.4-.4-3.2.1-6 .7-8.8z"/>',
  ems: '<path d="M2 12.5h4.2l2.2-5.5 4 11 2.6-7 1.6 3.5H22"/>',
  boat: '<path d="M3 14.5h18l-2.6 4.5H5.8z"/><path d="M7 14.5v-4h7l2.5 4"/><path d="M10 10.5V6.5h2.5"/><path d="M2 21.5c1.5 0 1.5-1 3-1s1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
/** The colour of each job, carried to its chip, the chosen cards and START: and the ink that reads on it. */
const ACCENT = {
  single: ['#ff8a2a', '#1c0d00'], create: ['#ff8a2a', '#1c0d00'], chase: ['#4ea3ff', '#fff'], join: ['#4ea3ff', '#fff'],
  fire: ['#ff4a32', '#fff'], ems: ['#2ccf7c', '#03190c'], daily: ['#ffcb52', '#241800'],
};


/**
 * The menu, one question a screen: "redo the menu ... multiplayer or single player ... choose ... fire crew ... choose your car. Then
 * choose your map ... Daily challenge ... easy to get to ... joining ... code ... choose your car ... runner greyed out". It was one
 * long page with everything on it.
 *
 *   home      DAILY CHALLENGE (first, gold), SINGLE PLAYER, MULTIPLAYER
 *   daily     today's challenge, START
 *   role      who you are: the getaway driver, the police, the fire crew, the ambulance (on your own, or hosting)
 *   multi     HOST A GAME, JOIN A GAME
 *   code      the game's name, to join it (connects, and hears who is in it)
 *   dept      who you are in that game: one getaway driver at most, and none with a fire crew or ambulance (session.deptRefusal)
 *   car       the car; the police car; the fire crew's engine or boat (the boat on a map with a harbour); the ambulance has none
 *   map       the ground and the weather (and the game's name, hosting), START
 */
const FIRE_KEY = 'pc.fireVehicle';   // game/boats.js FIRE_VEHICLE_KEY: 'boat', or the engine
const DEPT_TILES = [
  ['RUN FROM THE POLICE', 'runner', 'run', 'The getaway driver'],
  ['BE THE POLICE', 'police', 'police', 'A police unit'],
  ['FIRE CREW', 'fire', 'fire', 'Fire engine or fire boat'],
  ['AMBULANCE', 'ems', 'ems', 'Crashes to hospital'],
];
const DEPT_NAME = { runner: 'Getaway driver', police: 'Police', fire: 'Fire crew', ems: 'Ambulance' };
const DEPT_MODE = { runner: 'single', police: 'chase', fire: 'fire', ems: 'ems' };
const ROLE_OF_DEPT = { runner: 'runner', police: 'police', fire: 'fire', ems: 'ems' };

/**
 * Why a job cannot be taken joining a game, or ''. The getaway driver hosts: the chase (the force, the heat, the traffic) runs on
 * their machine, and a game is hosted before anybody joins it.
 */
function joinRefusal(dept, others) {
  const why = deptRefusal(dept, others);
  if (why || dept !== 'runner') return why;
  return 'The getaway driver hosts the game';
}

function fireVehicle() {
  try { return sessionStorage.getItem(FIRE_KEY) === 'boat' ? 'boat' : 'engine'; } catch (e) { return 'engine'; }
}
function setFireVehicle(v) {
  try { sessionStorage.setItem(FIRE_KEY, v === 'boat' ? 'boat' : 'engine'); } catch (e) { /* storage blocked */ }
}

function buildModes(onPick) {
  const holder = document.getElementById('mode');
  const startBtn = document.getElementById('startbtn');
  const nameBox = document.getElementById('gamename');
  const backBtn = document.getElementById('menuback');
  const question = document.getElementById('menuq');
  if (!holder || !startBtn) return;
  netMode = 'single';
  starting = false;
  // Where you are, and how you got there (BACK).
  const flow = { how: 'solo', dept: 'runner' };
  let step = 'home';
  const trail = [];

  const show = (id, on, text) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = !on;
    if (text !== undefined) el.textContent = text;
  };
  const accent = (mode) => {
    const menuEl = document.getElementById('menu');
    menuEl.style.setProperty('--accent', ACCENT[mode][0]);
    menuEl.style.setProperty('--accent-ink', ACCENT[mode][1]);
  };
  // A big button: a picture, what it is, a line under it; `off` greys it with why.
  const tile = (label, ic, sub, onClick, { cls = '', off = '', colour = null } = {}) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bigtile ${cls}`;
    if (colour) b.style.setProperty('--c', colour);
    b.innerHTML = `${icon(ic)}<span>${label}<small>${off || sub || ''}</small></span>`;
    if (off) { b.disabled = true; b.classList.add('off'); }
    else b.addEventListener('click', onClick);
    holder.appendChild(b);
    return b;
  };
  const go = (next) => { trail.push(step); render(next); };
  const back = () => {
    if (step === 'dept' && session.active && !session.isHost) session.close();
    render(trail.pop() || 'home');
  };
  if (backBtn) backBtn.onclick = back;

  // What START does, and says, on each screen.
  let action = null;
  const startAs = (label, fn) => { startBtn.textContent = label; startBtn.disabled = false; action = fn; show('startbtn', true); };

  function render(next) {
    step = next;
    starting = false;
    holder.innerHTML = '';
    holder.className = `step-${step}`;
    for (const id of ['netpanel', 'dailypanel', 'carsub', 'cars', 'joinnote', 'conditions', 'menusub', 'maps', 'startbtn']) show(id, false);
    netStatus('');
    const home = step === 'home';
    // The customization, the voices and the hint on the first screen only (index.html, #menu[data-step]).
    document.getElementById('menu').dataset.step = step;
    show('menuback', !home);
    if (question) { question.hidden = home; question.textContent = ''; }
    const ask = (q) => { if (question) question.textContent = q; };
    const mapsOnly = (ok) => {
      // Maps a choice rules out: greyed, and the chosen one moved off them.
      const cards = [...document.querySelectorAll('#maps .mapcard')];
      for (const c of cards) {
        const m = mapById(c.dataset.id);
        const fits = !ok || ok(m);
        c.classList.toggle('off', !fits);
        c.setAttribute('aria-disabled', fits ? 'false' : 'true');
      }
      if (ok && !ok(mapById(chosenMap()))) {
        const first = mapsOnMenu().find(ok);
        if (first) { remember(MAP_KEY, first.id); buildMaps(); mapsOnly(ok); }
      }
    };

    if (step === 'home') {
      accent('single');
      tile('DAILY CHALLENGE', 'daily', 'The same run for everyone today', () => { flow.how = 'daily'; accent('daily'); go('daily'); }, { cls: 't-daily wide' });
      tile('SINGLE PLAYER', 'solo', 'On your own', () => { flow.how = 'solo'; go('role'); });
      tile('MULTIPLAYER', 'multi', 'With friends', () => go('multi'));
      return;
    }
    if (step === 'daily') {
      ask("TODAY'S CHALLENGE");
      show('dailypanel', true);
      paintDaily();
      startAs(START_LABEL.daily, () => {
        const plan = dailyPlan();
        // Three goes a day (game/daily.js, DAILY_TRIES): none left, and it does not start.
        if (triesLimited(plan.day) && localTries(plan.day) >= DAILY_TRIES) { paintDaily(); return; }
        setDaily(plan.day);
        setSoloRole('runner');
        hideMenu();
        onPick(mapById(plan.mapId) || MAPS[0]);
      });
      return;
    }
    if (step === 'multi') {
      ask('MULTIPLAYER');
      tile('HOST A GAME', 'run', 'You choose the map', () => { flow.how = 'host'; go('role'); }, { colour: '#ff8a2a' });
      tile('JOIN A GAME', 'police', 'Type its name', () => { flow.how = 'join'; go('code'); }, { colour: '#4ea3ff' });
      return;
    }
    if (step === 'role' || step === 'dept') {
      ask('WHO ARE YOU?');
      const others = step === 'dept' ? session.otherDepts().filter(Boolean) : [];
      for (const [label, dept, ic, sub] of DEPT_TILES) {
        const mode = DEPT_MODE[dept];
        tile(label, ic, sub, () => {
          flow.dept = dept;
          accent(mode);
          if (flow.how === 'solo') setSoloRole(ROLE_OF_DEPT[dept]);
          go(dept === 'ems' ? (flow.how === 'join' ? 'ready' : 'map') : 'car');
        }, { colour: ACCENT[mode][0], off: step === 'dept' ? joinRefusal(dept, others) : '' });
      }
      if (step === 'dept') {
        const who = session.players.filter((p) => p.id !== session.id)
          .map((p) => `${String(p.name || 'Unit').replace(/[<>&]/g, '').slice(0, 16)}: <b>${DEPT_NAME[session.depts[p.id]] || 'choosing'}</b>`);
        const note = document.getElementById('joinnote');
        if (note) { note.innerHTML = who.length ? `In <b>${String(session.room).replace(/[<>&]/g, '')}</b> &middot; ${who.join(' &middot; ')}` : ''; note.hidden = !who.length; }
      }
      return;
    }
    if (step === 'code') {
      ask('WHICH GAME?');
      show('netpanel', true);
      show('netlabel', true, 'GAME TO JOIN');
      if (nameBox) { nameBox.placeholder = 'GAME NAME'; nameBox.focus(); }
      startAs('NEXT', async () => {
        const room = gameName();
        if (!room) { netStatus('Type the name of the game to join.', 'bad'); if (nameBox) nameBox.focus(); return; }
        starting = true;
        startBtn.disabled = true;
        netStatus(`Joining "${room}"...`);
        try {
          await session.connect({ room, create: false });
        } catch (err) {
          netStatus(err.message, 'bad');
          starting = false;
          startBtn.disabled = false;
          return;
        }
        // A moment to hear who is in it and as what (session 'dept').
        netStatus('In. Who is playing...', 'good');
        await new Promise((r) => setTimeout(r, 700));
        if (step === 'code') go('dept');
      });
      return;
    }
    if (step === 'car') {
      const dept = flow.dept, mode = DEPT_MODE[dept];
      const then = flow.how === 'join' ? 'ready' : 'map';
      if (dept === 'fire') {
        ask('ENGINE OR BOAT?');
        // The boat only where there is a harbour (world/maps.js `boats`): joining, the host's map decides.
        const joinMap = flow.how === 'join' ? mapById(session.map) : null;
        const noBoat = joinMap && !joinMap.boats ? `Not on ${joinMap.name}` : '';
        tile('FIRE ENGINE', 'fire', 'On the roads', () => { setFireVehicle('engine'); go(then); }, { colour: ACCENT.fire[0], cls: fireVehicle() === 'engine' ? 'on' : '' });
        tile('FIRE BOAT', 'boat', `From the water · ${MAPS.filter((m) => m.boats && !m.hidden).map((m) => m.name.replace(' City', '')).join(', ')}`, () => { setFireVehicle('boat'); go(then); }, { colour: ACCENT.fire[0], off: noBoat, cls: fireVehicle() === 'boat' ? 'on' : '' });
        return;
      }
      const police = dept === 'police';
      ask(police ? 'CHOOSE YOUR POLICE CAR' : 'CHOOSE YOUR CAR');
      buildCarCards(police ? POLICE_CARS : CARS, police ? POLICE_KEY : CAR_KEY, police ? chosenPoliceCar : chosenCar);
      show('cars', true);
      accent(mode);
      if (then === 'ready') startAs(START_LABEL.join, () => joinNow());
      else startAs('NEXT', () => go('map'));
      return;
    }
    if (step === 'ready') {
      // Joining as the ambulance or the fire crew: nothing more to choose.
      ask(DEPT_NAME[flow.dept].toUpperCase());
      startAs(START_LABEL.join, () => joinNow());
      return;
    }
    if (step === 'map') {
      const dept = flow.dept, mode = DEPT_MODE[dept];
      ask('CHOOSE YOUR MAP');
      buildMaps();
      show('maps', true);
      show('conditions', true);
      mapsOnly(dept === 'fire' && fireVehicle() === 'boat' ? (m) => !!(m && m.boats) : null);
      if (flow.how === 'host') {
        show('netpanel', true);
        show('netlabel', true, 'NAME YOUR GAME');
        if (nameBox) nameBox.placeholder = 'NEW GAME NAME';
        startAs(START_LABEL.create, () => hostNow());
      } else {
        startAs(START_LABEL[mode], () => {
          setDaily(null);
          setSoloRole(ROLE_OF_DEPT[dept]);
          hideMenu();
          onPick(mapById(chosenMap()) || MAPS[0]);
        });
      }
    }
  }

  async function hostNow() {
    const room = gameName();
    if (!room) { netStatus('Give the game a name first.', 'bad'); if (nameBox) nameBox.focus(); return; }
    setDaily(null);
    starting = true;
    startBtn.disabled = true;
    netStatus(`Creating "${room}"...`);
    try {
      await session.connect({ room, create: true, map: chosenMap(), conditions: chosenConditions(), dept: flow.dept });
    } catch (err) {
      netStatus(err.message, 'bad');
      starting = false;
      startBtn.disabled = false;
      return;
    }
    netStatus('In. Starting...', 'good');
    hideMenu();
    onPick(mapById(chosenMap()) || MAPS[0]);
  }

  function joinNow() {
    if (!session.active) { render('code'); return; }
    // Taken while choosing? Back to choosing, with what is left.
    const why = joinRefusal(flow.dept, session.otherDepts().filter(Boolean));
    if (why) { render('dept'); netStatus(why, 'bad'); return; }
    setDaily(null);
    session.sayDept(flow.dept);
    hideMenu();
    // A joiner plays the host's map, whatever it is.
    onPick(mapById(session.map) || MAPS[0]);
  }

  const start = () => { if (!starting && action) action(); };
  startBtn.onclick = start;
  if (nameBox) {
    nameBox.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      start();
    };
  }
  render('home');
}

/** Today's challenge on the menu: where, in what, your best, and the table. */
/** Goes left today, or none. */
function triesLine(day, used) {
  const left = Math.max(0, DAILY_TRIES - used);
  return left ? `Tries left today <b>${left}</b> of ${DAILY_TRIES}` : '<b>No tries left today.</b> A new challenge tomorrow!';
}

async function paintDaily() {
  const el = document.getElementById('dailypanel');
  if (!el) return;
  const plan = dailyPlan();
  const best = dailyBest(plan.day);
  el.innerHTML = `<div class="dhead">${plan.day} &nbsp;·&nbsp; <b>${plan.typeName}</b> &nbsp;·&nbsp; <b>${plan.mapName}</b> &nbsp;·&nbsp; <b>${plan.carName}</b></div>`
    + `<div class="drules">${TYPE_RULES[plan.type] || TYPE_RULES.escape}</div>`
    + `<div class="dbest">${best !== null ? `Your best today <b>${fmtTime(best)}</b>` : 'Not finished yet today'}</div>`
    + (triesLimited(plan.day) ? `<div class="dbest dtries">${triesLine(plan.day, localTries(plan.day))}</div>` : '')
    + '<div class="dtable">Loading today&rsquo;s times…</div>';
  if (triesLimited(plan.day)) {
    triesUsed(plan.day).then((n) => { const e = el.querySelector('.dtries'); if (e) e.innerHTML = triesLine(plan.day, n); });
  }
  const rows = await fetchBoard(plan.day);
  const t = el.querySelector('.dtable');
  if (t) t.innerHTML = boardHtml(rows, savedName());
}

function buildConditions() {
  const holder = document.getElementById('conditions');
  if (!holder) return;
  holder.innerHTML = '';
  const cond = chosenConditions();
  const seg = (key, options) => {
    const wrap = document.createElement('div');
    wrap.className = 'seg';
    const buttons = options.map(([label, value]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => {
        cond[key] = value;
        if (key === 'sky') { cond.rain = value === 'rain'; cond.snow = value === 'snow'; }
        setConditions(cond);
        if (scene && key === 'sky') scene.weather(value);
        if (scene && key === 'night' && scene.daytime) scene.daytime(!value);
        for (const x of buttons) x.classList.toggle('on', x === b);
      });
      b.classList.toggle('on', cond[key] === value);
      wrap.appendChild(b);
      return b;
    });
    holder.appendChild(wrap);
  };
  seg('night', [['DAY', false], ['NIGHT', true]]);
  // Dry, rain or snow: one choice of three, kept as two flags (game/weather.js).
  cond.sky = cond.snow ? 'snow' : cond.rain ? 'rain' : 'dry';
  seg('sky', [['DRY', 'dry'], ['RAIN', 'rain'], ['SNOW', 'snow']]);
}

/**
 * Which voice says each speaker's lines.
 *
 * The radio speaks with the browser's own voices, and which ones there are is
 * down to the machine and the browser: Windows has one British man, George,
 * who is noticeably quieter than the women and hard to make out under an
 * engine. Nothing in the game can make a speech voice louder, so the fix that
 * always works is a different voice -- and only the player can hear which one
 * suits them. Choosing one plays a sample; the choice is remembered.
 */
let voicesListening = false;

/**
 * The optional voice pack, at the very bottom: recorded police voices, fetched from the server when switched on and
 * remembered. "Can you make it possible that I can? ... a thing at the very bottom saying optional like voice pack."
 */
function buildVoicePack(changed) {
  const box = document.getElementById('voicepack');
  if (!box) return;
  const show = (note) => {
    const on = voicePack();
    box.innerHTML = `<div class="menusub">VOICE PACK · OPTIONAL</div><div class="row">`
      + `<button type="button" id="vpon" class="${on ? 'on' : ''}" aria-pressed="${on}">${on ? 'ON' : 'TURN ON'}</button>`
      + (on ? Object.keys(SPEAKER_NAMES).map((w) => `<button type="button" data-who="${w}">&#9654; ${SPEAKER_NAMES[w]}</button>`).join('') : '')
      + `</div><div class="note">${note || (on ? 'Recorded police voices, through the radio.' : 'Recorded police voices instead of the browser’s. About 8 MB the first time.')}</div>`;
    box.querySelector('#vpon').addEventListener('click', async () => {
      if (voicePack()) { setVoicePack(false); show(); changed(); return; }
      show('Downloading…');
      const ok = await fetchVoicePack();
      setVoicePack(ok);
      show(ok ? '' : 'Could not be downloaded. Try again in a minute.');
      changed();
    });
    for (const b of box.querySelectorAll('[data-who]')) b.addEventListener('click', () => {
      speakSample(b.dataset.who, null);
    });
  };
  show();
}

function buildVoicePicker() {
  const holder = document.getElementById('voices');
  const sub = document.getElementById('voicesub');
  const hint = document.getElementById('voicehint');
  const speech = window.speechSynthesis;
  if (!speech) buildVoicePack(() => {});
  if (!holder || !speech) return;

  const short = (v) => (v ? v.name
    .replace(/^(Microsoft|Google)\s+/, '')
    .replace(/\s+Online\s+\(Natural\)/i, ' (natural)')
    .replace(/\s+-\s+English\s+\((.+?)\)\s*$/, (m, where) => ` · ${where
      .replace('United Kingdom', 'UK').replace('United States', 'US')}`) : 'none');

  const render = () => {
    const all = speech.getVoices();
    const list = englishVoices(all);
    // The browser's voices to pick from: not while the voice pack is on, which is what is heard.
    const shown = list.length > 0 && !voicePack();
    holder.hidden = sub.hidden = hint.hidden = !shown;
    if (!shown) return;

    const chosen = voiceChoices(), auto = pickVoices(all, {});
    holder.innerHTML = '';
    for (const who of Object.keys(SPEAKER_NAMES)) {
      const card = document.createElement('div');
      card.className = 'voice';
      const id = `voice-${who}`;
      card.innerHTML = `<label for="${id}">${SPEAKER_NAMES[who].toUpperCase()}</label>`
        + `<div class="row"><select id="${id}"></select>`
        + `<button type="button" title="Hear it">&#9654;</button></div>`;
      const select = card.querySelector('select');
      select.add(new Option(`Auto: ${short(auto[who])}`, ''));
      for (const v of list) select.add(new Option(short(v), v.name, false, chosen[who] === v.name));
      const current = () => (pickVoices(speech.getVoices()) || {})[who];
      select.addEventListener('change', () => {
        setVoiceChoice(who, select.value);
        speakSample(who, current());
      });
      card.querySelector('button').addEventListener('click', () => speakSample(who, current()));
      holder.appendChild(card);
    }

    // Where more voices come from, when this browser has so few.
    const windows = /Windows/.test(navigator.userAgent);
    const edge = /Edg\//.test(navigator.userAgent);
    hint.textContent = !windows ? 'Pick a voice to hear it.'
      : `Pick a voice to hear it. More voices: Windows Settings › Time & language › Speech › Add voices${
        edge ? '.' : ', or play in Microsoft Edge, which has clearer natural voices.'}`;
  };

  buildVoicePack(render);
  render();
  if (!voicesListening) {
    voicesListening = true;
    // Most browsers fill the list in a moment after the page asks for it.
    speech.addEventListener('voiceschanged', render);
  }
}

/**
 * The car on its card: a photograph of the real one if the game has taken one
 * (see game/cards.js), and the schematic below if it has not -- a first visit,
 * or a browser that will not keep anything.
 */
function drawCar(canvas, car) {
  const shot = carCards()[car.id];
  if (!shot) { drawCarProfile(canvas, car); return; }
  // Something to look at while the image decodes, and what is left if it will
  // not decode at all.
  drawCarProfile(canvas, car);
  const img = new Image();
  img.onload = () => {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  };
  img.src = shot;
}

/**
 * A side view of the car, drawn in the same flat schematic style as the map
 * thumbnails. Profiles are polylines in a 0..1 box (x forward, y up) so the
 * two shapes are easy to compare by eye.
 */
function drawCarProfile(canvas, car) {
  if (car.shape === 'heli') { drawHeliProfile(canvas, car); return; }
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  const ground = H - 26;
  const len = W * 0.74, x0 = (W - len) * 0.5;
  const px = (u) => x0 + u * len;
  const py = (v, tall) => ground - v * tall;

  // [u, v] outline from the rear bumper, over the roof, to the nose and back
  // along the sills. `glass` is the side window run.
  const shapes = {
    saloon: {
      tall: 118,
      body: [[0.00, 0.20], [0.00, 0.50], [0.04, 0.58], [0.22, 0.60], [0.34, 0.92],
        [0.40, 1.00], [0.62, 1.00], [0.72, 0.66], [0.96, 0.56], [1.00, 0.44],
        [1.00, 0.20], [0.86, 0.14], [0.14, 0.14]],
      glass: [[0.27, 0.64], [0.36, 0.90], [0.41, 0.95], [0.61, 0.95], [0.69, 0.65]],
      wheels: [0.20, 0.79], r: 0.19,
    },
    // Not a flat-decked eighties wedge: the roof is the high point, the
    // engine cover falls away behind it to a raised tail, and the nose is the
    // lowest part of the car.
    wedge: {
      tall: 96,
      body: [[0.00, 0.30], [0.00, 0.62], [0.05, 0.66], [0.30, 0.78], [0.42, 0.97],
        [0.47, 1.00], [0.60, 1.00], [0.73, 0.76], [0.90, 0.58], [0.985, 0.46],
        [1.00, 0.34], [1.00, 0.18], [0.86, 0.12], [0.14, 0.12]],
      glass: [[0.40, 0.80], [0.46, 0.95], [0.60, 0.95], [0.70, 0.76]],
      intake: [[0.29, 0.52], [0.37, 0.64], [0.37, 0.40], [0.31, 0.36]],
      wheels: [0.21, 0.80], r: 0.22,
    },
    // Square-rigged: an upright screen, a flat roof the full length of the
    // body, a short bonnet, and big wheels standing well clear of the ground.
    // A police estate: the boxy body without the ladder-frame spare on the
    // back door, sitting a little lower on smaller wheels.
    suv: {
      tall: 116,
      body: [[0.00, 0.26], [0.00, 0.93], [0.03, 0.97], [0.62, 0.97], [0.70, 0.62],
        [0.97, 0.60], [1.00, 0.54], [1.00, 0.26], [0.86, 0.20], [0.14, 0.20]],
      glass: [[0.06, 0.66], [0.06, 0.91], [0.60, 0.91], [0.67, 0.66]],
      roof: [[0.03, 0.97], [0.62, 0.97], [0.63, 0.935], [0.03, 0.935]],
      wheels: [0.19, 0.79], r: 0.22,
    },
    boxy: {
      tall: 124,
      body: [[0.00, 0.26], [0.00, 0.95], [0.02, 0.99], [0.66, 0.99], [0.69, 0.96],
        [0.72, 0.64], [0.98, 0.62], [1.00, 0.56], [1.00, 0.26], [0.86, 0.20], [0.14, 0.20]],
      glass: [[0.05, 0.68], [0.05, 0.93], [0.64, 0.93], [0.68, 0.68]],
      roof: [[0.02, 0.99], [0.66, 0.99], [0.67, 0.955], [0.02, 0.955]],
      spare: [-0.015, 0.60],
      wheels: [0.19, 0.81], r: 0.25,
    },
  };
  const s = shapes[car.shape];

  // Ground shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, ground + 4, len * 0.52, 7, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = car.colour;
  ctx.beginPath();
  s.body.forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v, s.tall)) : ctx.moveTo(px(u), py(v, s.tall))));
  ctx.closePath();
  ctx.fill();

  // A highlight along the shoulder, so the shape reads as a body and not a
  // cut-out.
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  s.body.slice(1, 4).forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v, s.tall) + 3) : ctx.moveTo(px(u), py(v, s.tall) + 3)));
  ctx.stroke();

  if (s.roof && car.roof) {
    ctx.fillStyle = car.roof;
    ctx.beginPath();
    s.roof.forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v, s.tall)) : ctx.moveTo(px(u), py(v, s.tall))));
    ctx.closePath();
    ctx.fill();
  }
  if (s.spare) {
    ctx.fillStyle = '#07090c';
    ctx.beginPath();
    ctx.arc(px(s.spare[0]), py(s.spare[1], s.tall), s.r * s.tall * 0.8, -Math.PI / 2, Math.PI / 2, true);
    ctx.fill();
  }

  ctx.fillStyle = '#0c1118';
  for (const poly of [s.glass, s.intake]) {
    if (!poly) continue;
    ctx.beginPath();
    poly.forEach(([u, v], i) => (i ? ctx.lineTo(px(u), py(v, s.tall)) : ctx.moveTo(px(u), py(v, s.tall))));
    ctx.closePath();
    ctx.fill();
  }

  for (const u of s.wheels) {
    const r = s.r * s.tall;
    ctx.fillStyle = '#07090c';
    ctx.beginPath(); ctx.arc(px(u), ground - r + 2, r + 5, 0, TAU); ctx.fill();
    ctx.fillStyle = '#5c646e';
    ctx.beginPath(); ctx.arc(px(u), ground - r + 2, r * 0.58, 0, TAU); ctx.fill();
  }
}

function base(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0d1116';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return ctx;
}

/** Haldon Vale: contour rings of hills, a patchwork, a ring lane, two A-roads. */
function drawCountry(canvas) {
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2;
  const rng = makeRng(41);

  // field patchwork, faint
  for (let i = 0; i < 70; i++) {
    const x = cx + (rng() - 0.5) * 380, y = cy + (rng() - 0.5) * 270;
    ctx.fillStyle = ['#141b14', '#18201a', '#1d2318', '#171b12'][i % 4];
    ctx.fillRect(x, y, 22 + rng() * 34, 16 + rng() * 26);
  }
  // hills, as contour rings
  ctx.strokeStyle = '#263024';
  ctx.lineWidth = 1.5;
  for (const [hx, hy, hr] of [[-110, -60, 60], [120, 40, 52], [30, 90, 40]]) {
    for (let k = 1; k <= 4; k++) {
      ctx.beginPath();
      ctx.ellipse(cx + hx, cy + hy, hr * k / 4, hr * k / 4 * 0.8, 0.3, 0, TAU);
      ctx.stroke();
    }
  }
  // lanes, wandering
  ctx.strokeStyle = '#2f353d';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    let x = cx + (rng() - 0.5) * 300, y = cy + (rng() - 0.5) * 220;
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (rng() - 0.5) * 70; y += (rng() - 0.5) * 60; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // the Ridgeway, round it all
  ctx.strokeStyle = '#3b444f';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * TAU;
    const rr = 120 * (1 + Math.sin(a * 4) * 0.05);
    const x = cx + Math.cos(a) * rr * 1.35, y = cy + Math.sin(a) * rr;
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // two A-roads across, crossing in the middle
  ctx.strokeStyle = '#4a5766';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(cx - 162, cy + 10);
  ctx.bezierCurveTo(cx - 70, cy - 40, cx + 60, cy + 40, cx + 162, cy - 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 6, cy - 120);
  ctx.bezierCurveTo(cx - 40, cy - 40, cx + 40, cy + 40, cx - 4, cy + 120);
  ctx.stroke();
  // villages
  ctx.fillStyle = '#6b7684';
  for (const [vx, vy] of [[-70, -10], [90, -60], [-30, 70]]) {
    ctx.beginPath(); ctx.arc(cx + vx, cy + vy, 6, 0, TAU); ctx.fill();
  }
}

function drawCity(canvas) {
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2;

  // street grid
  ctx.strokeStyle = '#2f353d';
  ctx.lineWidth = 2;
  for (let i = -5; i <= 5; i++) {
    const x = cx + i * 26, y = cy + i * 26;
    ctx.beginPath(); ctx.moveTo(x, cy - 132); ctx.lineTo(x, cy + 132); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 132, y); ctx.lineTo(cx + 132, y); ctx.stroke();
  }
  // avenues
  ctx.strokeStyle = '#3b444f';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(cx, cy - 132); ctx.lineTo(cx, cy + 132); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 132, cy); ctx.lineTo(cx + 132, cy); ctx.stroke();

  // ring motorway
  ctx.strokeStyle = '#4a5766';
  ctx.lineWidth = 6;
  ctx.beginPath();
  const r = 40, x0 = cx - 160, y0 = cy - 118, w = 320, h = 236;
  ctx.moveTo(x0 + r, y0);
  ctx.arcTo(x0 + w, y0, x0 + w, y0 + h, r);
  ctx.arcTo(x0 + w, y0 + h, x0, y0 + h, r);
  ctx.arcTo(x0, y0 + h, x0, y0, r);
  ctx.arcTo(x0, y0, x0 + w, y0, r);
  ctx.closePath();
  ctx.stroke();
}

/** Saltmouth's card: the sea along the bottom, the town on its bay, the mountain behind with its hairpins. */
function drawSeaside(canvas) {
  // Two sides of the Black Carn: Saltmouth's bay and pastel rows on the left, Kilnworth's cooling towers and chimney on the right.
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#6f8150'; ctx.fillRect(W * 0.5, H * 0.7, W * 0.5, H * 0.3);
  ctx.fillStyle = '#bdb8ad';
  for (const [u, s] of [[0.7, 1], [0.8, 1.1], [0.9, 1]]) {
    const x = W * u, w = W * 0.035 * s, y0 = H * 0.74, y1 = H * (0.74 - 0.2 * s);
    ctx.beginPath(); ctx.moveTo(x - w, y0); ctx.quadraticCurveTo(x - w * 0.45, H * 0.62, x - w * 0.62, y1);
    ctx.lineTo(x + w * 0.62, y1); ctx.quadraticCurveTo(x + w * 0.45, H * 0.62, x + w, y0); ctx.fill();
    ctx.fillStyle = 'rgba(245,245,242,0.7)';
    ctx.beginPath(); ctx.arc(x + w * 0.3, y1 - H * 0.06, w * 0.75, 0, TAU); ctx.arc(x + w, y1 - H * 0.13, w * 0.9, 0, TAU); ctx.fill();
    ctx.fillStyle = '#bdb8ad';
  }
  ctx.fillStyle = '#8b857a'; ctx.fillRect(W * 0.6, H * 0.3, W * 0.012, H * 0.44);
  ctx.fillStyle = '#b52a22'; ctx.fillRect(W * 0.6, H * 0.3, W * 0.012, H * 0.03);
  ctx.fillStyle = '#5e605a';
  ctx.beginPath(); ctx.moveTo(W * 0.3, H); ctx.lineTo(W * 0.46, H * 0.12); ctx.lineTo(W * 0.5, H * 0.06); ctx.lineTo(W * 0.56, H * 0.16); ctx.lineTo(W * 0.68, H); ctx.fill();
  ctx.strokeStyle = '#c8a070'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(W * 0.36, H * 0.66); ctx.lineTo(W * 0.48, H * 0.17); ctx.stroke();
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(W * 0.4, H * 0.72, W * 0.014, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#1d4a5e';
  ctx.beginPath(); ctx.moveTo(0, H * 0.82);
  for (let x = 0; x <= W * 0.34; x += 8) ctx.lineTo(x, H * (0.82 - 0.08 * Math.sin((x / W) * 9)));
  ctx.lineTo(W * 0.34, H); ctx.lineTo(0, H); ctx.fill();
  const cols = ['#e9a3b5', '#9cc7df', '#a8d8b9', '#f3d98a', '#f2efe6'];
  for (let i = 0; i < 48; i++) {
    const a = -0.9 + (i % 12) * 0.14, r = 34 + Math.floor(i / 12) * 10;
    ctx.fillStyle = cols[i % cols.length];
    ctx.fillRect(W * 0.17 + Math.sin(a) * r * 1.3 - 3, H * 0.86 - Math.cos(a) * r - 3, 6, 5);
  }
}

function drawTown(canvas) {
  const ctx = base(canvas);
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2;
  const rng = makeRng(99);

  // concentric ring lanes, deliberately wobbly
  const radii = [26, 54, 86, 120];
  ctx.strokeStyle = '#2f353d';
  for (let ri = 0; ri < radii.length; ri++) {
    ctx.lineWidth = ri === 0 ? 2 : 2.5;
    ctx.beginPath();
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * TAU;
      const rr = radii[ri] * (1 + Math.sin(a * 3 + ri) * 0.07 + Math.cos(a * 5 - ri) * 0.05);
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.86;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // radial A-roads, wandering
  ctx.strokeStyle = '#3b444f';
  ctx.lineWidth = 3.5;
  const angles = [];
  for (let i = 0; i < 6; i++) angles.push((i / 6) * TAU + (rng() - 0.5) * 0.5);
  for (const a0 of angles) {
    ctx.beginPath();
    let a = a0;
    ctx.moveTo(cx + Math.cos(a) * 20, cy + Math.sin(a) * 20 * 0.86);
    for (let r = 20; r < 190; r += 22) {
      a += (rng() - 0.5) * 0.20;
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.86);
    }
    ctx.stroke();
  }

  // bypass round one side
  ctx.strokeStyle = '#4a5766';
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (let k = 0; k <= 40; k++) {
    const a = -0.7 + (k / 40) * 3.1;
    const rr = 150 + Math.sin(a * 2) * 8;
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.86;
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // roundabouts where they meet
  ctx.strokeStyle = '#6d7178';
  ctx.lineWidth = 3;
  for (const a of [-0.4, 0.55, 1.6, 2.4]) {
    const rr = 150 + Math.sin(a * 2) * 8;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.86, 7, 0, TAU);
    ctx.stroke();
  }

  // market square
  ctx.fillStyle = '#3a4048';
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, TAU);
  ctx.fill();
}
