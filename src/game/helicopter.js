// Air support.
//
// Turns up at five stars and changes the shape of the chase rather than adding
// another car to it. A helicopter does not have to route anywhere, cannot be
// shaken by cornering, and -- the whole point -- sees over buildings. Ducking
// down a side street stops working while it is overhead; what still works is
// distance, because it has a finite radius like everything else.
//
// It is deliberately not a physics body. It flies above the world, touches
// nothing, and exists to feed the dispatcher a spotter that ignores line of
// sight.

import * as THREE from 'three';
import { clamp, clamp01, lerp, damp } from '../util/math.js';
import { MeshBuilder, vertexColorMaterial } from '../util/meshbuild.js';
import { loadHelicopterModel, buildImportedHelicopter } from './helimodel.js';
import { raycast, groups, GROUP, treeCount } from '../physics/world.js';

/** Sent over a crash (survey): this long getting up, s, and then in from this far off, m (at up to 78 m/s, about 20 s more). */
const SURVEY_LIFT = 40, SURVEY_FROM = 1500;

/** What the searchlight lands on besides the ground: rock, walls, roofs. See _surfaceAt. */
const SURFACE_RAYS = groups(0xFFFF, GROUP.BUILDING);
const DOWN = { x: 0, y: -1, z: 0 };
const _down = { x: 0, y: 0, z: 0 };

/** Over a train crash: circling this far out, m, at this many rad/s (Helicopter.survey). */
const SURVEY_R = 110, SURVEY_TURN = 0.11;
/** Cruise height above the ground. */
const ALTITUDE = 62;

/**
 * The searchlight, which is what actually does the spotting.
 *
 * The beam is aimed independently of the airframe -- a real observer swings the
 * light around while the aircraft flies its own line -- so what matters is
 * whether the pool of light is on you, not how close the helicopter is. That
 * makes the light something you can watch and dodge rather than an invisible
 * radius, and it means a crew that has lost you sweeps for you.
 */
const BEAM_RADIUS = 26;          // radius of the pool on the ground
/**
 * How far from directly below the aircraft the crew will notice a car without
 * the light being on it. See canSee. Shorter than ALTITUDE on purpose: this is
 * "underneath us", not "in view".
 */
const CREW_EYES = 55;
/**
 * Trees in the way: with this many trunks within TREE_R m of the car it is under full cover, and the crew must have it in view for
 * TREE_HOLD s before they make it out (less, under fewer). "When the helicopter is searching for you, make it so it's less likely to
 * see you when you're in the trees."
 */
const TREE_FULL = 5, TREE_R = 8, TREE_HOLD = 3;
const BEAM_TRACK = 2.6;          // how fast the light follows a target it holds
const BEAM_SWEEP = 1.1;          // how fast it hunts when it has lost you
const BEAM_MAX_OFFSET = 210;     // how far from the aircraft the light reaches
/** The search (Helicopter._updateBeam): squares of the ground, m; how fast the light goes from one to the next, m/s. */
const SEARCH_CELL = 40;
const SEARCH_SPEED = 60;
/** Where the car could be: the reach from the start, and its growth, m/s, up to the most, m. */
const SEARCH_R0 = 70;
const SEARCH_GROW = 10;
const SEARCH_R_MAX = 480;
/** The middle of it carried on the way the car was going: this share of the way it could have gone, up to this far, m. */
const SEARCH_AHEAD = 0.1;
const SEARCH_ON_MAX = 300;
/** And squares ahead of the last sighting, the way it was going, counted as this much nearer per metre ahead. */
const SEARCH_FORWARD = 0.3;
/** How much nearer the middle counts for, against nearer the light; a square lit this long ago, s, is looked at again. */
const SEARCH_MIDDLE = 1.6;
const SEARCH_FORGET = 60;

/**
 * Endurance. It is a real aircraft with a fuel load, and going off to refuel
 * gives you a window that is earned rather than random -- if you can survive
 * until the tanks are low, you get a few minutes with nothing overhead.
 */
const ENDURANCE = 165;           // seconds on station
const REFUEL_TIME = 70;          // seconds away
const REFUEL_TOP = 25;           // seconds away at five stars (the relief aircraft)

/**
 * Top speed, m/s. Faster than any car, but it still has to cover ground.
 *
 * It was 62 -- 223 km/h -- which was faster than any car until the Stiletto.
 * tests/outrun.js flies it over a car on a long straight: at 62 it held a
 * 200 km/h car the whole two minutes, lost a 230 km/h one within seconds and
 * never found it again, and a Stiletto flat out was 2.4 km away by the end. So
 * the one thing that shook five stars outright was keeping your foot down on a
 * straight. 280 km/h is about what a light twin can do flat out, and it is
 * clear of the fastest car in the game.
 */
const TOP_SPEED = 78;

/**
 * How far ahead of the target it tries to sit. A helicopter crew keeps the car
 * in the front quarter of the window rather than directly under the airframe,
 * where they would lose it beneath their own floor.
 */
const LEAD = 34;

/** To and from the police station, m/s; and how high its middle sits over the roof pad, m. */
const FERRY_SPEED = 75, PAD_SIT = 1.5;

/** Nominal beam length; the cone is scaled from this to reach the ground. */
const BEAM_LEN = 100;

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _axis = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Helicopter {
  constructor(game) {
    this.game = game;
    // Fetched now, used whenever it next launches. The aircraft does not
    // appear until five stars, so in practice it is always ready; if it is
    // not, the generated body flies this sortie and the model takes over on
    // the next one.
    this._model = null;
    loadHelicopterModel().then((m) => { this._model = m; });
    this.active = false;
    this.pos = new THREE.Vector3(0, ALTITUDE, 0);
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.roll = 0;
    this.rotor = 0;
    this.spotlight = 0;
    this.mesh = null;

    // Where the searchlight is pointed, on the ground. Moves independently of
    // the aircraft.
    this.beam = new THREE.Vector3();
    this.beamLocked = false;
    this.sweepPhase = 0;

    this.fuel = ENDURANCE;
    this.refuelTimer = 0;

    // A real light as well as the drawn pool. The pool is a disc laid on the
    // ground, and the footways stand a kerb above the road, so wherever the
    // beam fell on a pavement the pavement covered it: "the police helicopter
    // is not lighting up the pavements." A spotlight lights whatever is
    // actually there -- road, kerb, pavement, the side of a car, a wall. Made
    // up front and left at zero rather than added at launch, because adding a
    // light to a scene recompiles every material in it, and that is a hitch
    // at exactly the moment the aircraft arrives.
    this.light = new THREE.SpotLight(0xfff4d6, 0, 0, 0.3, 0.45, 1);
    this.light.castShadow = false;
    this.lightTarget = new THREE.Object3D();
    this.light.target = this.lightTarget;
    if (game.scene && game.scene.add) {
      game.scene.add(this.light);
      game.scene.add(this.lightTarget);
    }
  }

  /**
   * Called up at five stars, and only when it has fuel in it. Once up, it stays
   * until the heat is below four: with a single threshold, heat hovering around
   * five launched it, sent it home and launched it again inside twenty seconds,
   * with a radio call each way.
   */
  get wanted() {
    // Grounded while the stars were asked for rather than earned. Typing `five`
    // is how the ground chase gets tested, and an air unit watching from above
    // means the routing never has to work: every car is handed your position
    // whatever the roads are doing. Earn five stars the ordinary way and it
    // flies. See Game._setWanted.
    // Over a train crash (Emergency._trainCall): "send airborne up with a spotlight and stuff ... to survey the scene."
    // Not at once: "the helicopter should take a bit of time to get there, because otherwise it's instant." SURVEY_LIFT s to get up,
    // then in from SURVEY_FROM m off (launch) rather than 420. (`window.__oldSurvey`: up the moment it was asked for.)
    if (this.survey !== this._svSeen) { this._svSeen = this.survey; this._svAt = this.game.clock || 0; }
    if (this.survey && this.refuelTimer <= 0 && (window.__oldSurvey || (this.game.clock || 0) - this._svAt > SURVEY_LIFT)) return true;
    if (this.game.heliGrounded) return false;
    // Called up for you out of reach on a hillside, whatever the stars (game/cornered.js).
    if (this.game.cornered && this.game.cornered.wantsAir && this.game.heat.tier >= 1 && this.refuelTimer <= 0) return true;
    return this.game.heat.tier >= (this.active ? 4 : 5) && this.refuelTimer <= 0;
  }

  // ------------------------------------------------------------------ launch

  launch(target) {
    if (this.active) return;
    this.active = true;
    if (!this.mesh) {
      this.mesh = buildImportedHelicopter(this._model) || buildHelicopterMesh();
      const lit = buildBeam();
      this.mesh.userData.beam = lit.beam;
      this.mesh.userData.pool = lit.pool;
    }
    this.game.scene.add(this.mesh);
    this.game.scene.add(this.mesh.userData.beam);
    this.game.scene.add(this.mesh.userData.pool);

    // Comes in from off to one side rather than appearing overhead.
    const a = this.game.rng() * Math.PI * 2;
    const from = this.survey && !window.__oldSurvey ? SURVEY_FROM : 420;
    this.pos.set(
      target.position.x + Math.cos(a) * from,
      ALTITUDE + 30,
      target.position.z + Math.sin(a) * from,
    );
    // Up off the police station's roof (game/garage.js Garages.helipad), "make the helicopter spawn on top of the police station" --
    // when that is no further from you than where it would have come in from, so it is never later over you for it: "don't make wanted
    // level 5 any easier". `window.__oldPad` for before.
    const pad = !window.__oldPad && this.game.garage && this.game.garage.helipad;
    // Always now: "the computer controlled one should always take off from the police station helipad". From further off than it came
    // in from before, it flies the difference at FERRY_SPEED, so it is no later over you (`this._hurry`).
    this._hurry = 0;
    if (pad) {
      // Sat on the pad already (flown back to refuel): from there as it is.
      if (!this.ferry) this.pos.set(pad.x, pad.y + PAD_SIT, pad.z);
      if (Math.hypot(pad.x - target.position.x, pad.z - target.position.z) > from) this._hurry = from;
    }
    this.ferry = null;
    this.vel.set(0, 0, 0);
    this.game.say('heli-up', [
      'India 99, airborne, en route.',
      'Air support is up.',
      'India 99, lifted, on our way.',
    ], {}, true);
  }

  /**
   * Already up, full of fuel, just behind the target and with the light on it: for the daily challenge,
   * which starts with the chase already on. "I managed to escape the helicopter before it could even lock
   * onto me ... make sure the helicopter is already there and it's locked onto me as I started."
   */
  overhead(target, at = null) {
    this.refuelTimer = 0;
    this.fuel = ENDURANCE;
    this._warned = false;
    if (!this.active) this.launch(target);
    // `at` is where the car is being put ({ position, heading }): after R the car has been teleported but
    // its position does not read back until the next physics step, so `target` still says where it was
    // busted. Put over that, the helicopter was left the far side of the map: "I respawn, and there's no
    // helicopter near me."
    const px = at ? at.position.x : target.position.x, pz = at ? at.position.z : target.position.z;
    const fx = at ? Math.sin(at.heading) : target.forward.x, fz = at ? Math.cos(at.heading) : target.forward.z;
    const x = px - fx * 25, z = pz - fz * 25;
    const ground = this.game.groundAt ? this.game.groundAt(x, z) : 0;
    this.pos.set(x, ALTITUDE + ground, z);
    this.vel.set(0, 0, 0);
    this.heading = Math.atan2(fx, fz);
    this.beam.set(px, 0, pz);
    this.beamLocked = true;
    this.spotlight = 1;
    this._syncMesh();
  }

  /**
   * Flying home to the police station's roof and sat on it: "when the police helicopter says I'm going back to refuel, actually have
   * it refuel at the police station ... actually land on top of the police station roof". It sees nothing on the way (not `active`);
   * the refuel clock runs from when it broke off, as before, so it is up again no later.
   */
  _ferry(dt) {
    const pad = this.game.garage && this.game.garage.helipad;
    if (!pad || !this.mesh) { this._stow(); return; }
    const dx = pad.x - this.pos.x, dz = pad.z - this.pos.z, d = Math.hypot(dx, dz);
    const down = this.ferry === 'down';
    if (!down) {
      const sp = Math.min(FERRY_SPEED, 4 + d * 0.5);
      const k = Math.min(1, (sp * dt) / (d || 1));
      this.pos.x += dx * k;
      this.pos.z += dz * k;
      // Up at height till it is nearly there, then down on to it.
      const high = d > 60 ? ALTITUDE + (this.game.groundAt ? this.game.groundAt(this.pos.x, this.pos.z) : 0) : pad.y + PAD_SIT + d * 0.4;
      this.pos.y = damp(this.pos.y, high, d > 60 ? 1.2 : 2.5, dt);
      if (d > 2) this.heading = Math.atan2(dx, dz);
      this.roll = damp(this.roll, 0, 3, dt);
      if (d < 0.5 && Math.abs(this.pos.y - (pad.y + PAD_SIT)) < 0.3) { this.ferry = 'down'; this._sat = 0; this.pos.set(pad.x, pad.y + PAD_SIT, pad.z); }
    } else this._sat += dt;
    // Rotors winding down on the roof.
    this.rotor += dt * (down ? Math.max(4, 34 - this._sat * 8) : 34);
    this.vel.set(0, 0, 0);
    this._syncMesh();
    // Put away once it has sat there, nobody wants it and nobody is looking.
    if (down && this.refuelTimer <= 0 && this._sat > 30 && !(this.game.seenByAnyone && this.game.seenByAnyone(this.pos))) this._stow();
  }

  _stow() {
    this.ferry = null;
    if (this.mesh) this.game.scene.remove(this.mesh);
  }

  stand_down(why) {
    if (!this.active) return;
    this.active = false;
    if (this.light) this.light.intensity = 0;
    const home = !window.__oldFerry && why !== 'reset' && this.game.garage && this.game.garage.helipad;
    if (home) this.ferry = 'home';
    if (this.mesh) {
      if (!home) this.game.scene.remove(this.mesh);
      this.game.scene.remove(this.mesh.userData.beam);
      this.game.scene.remove(this.mesh.userData.pool);
    }
    if (why === 'refuel') {
      this.game.say('heli-refuel', [
        'India 99, breaking off to refuel.',
        'India 99, fuel state, leaving you.',
        'India 99, off to refuel.',
      ]);
    } else {
      this.game.say('heli-rtb', [
        'India 99, released, returning to base.',
        'India 99, heading home.',
        'India 99, back to base.',
      ]);
    }
  }

  // ------------------------------------------------------------------ update

  update(dt, target) {
    if (this.refuelTimer > 0) {
      this.refuelTimer -= dt;
      if (this.refuelTimer <= 0) this.fuel = ENDURANCE;
    }
    // Circling the train crash, light on it, unless there is a chase at four stars or more to be in.
    const sv = this.survey, surveying = !!sv && !(this.game.heat && this.game.heat.tier >= 4);
    if (surveying || !target) target = { position: { x: sv ? sv.x : 0, y: 0, z: sv ? sv.z : 0 }, forward: { x: 0, z: 1 }, linvel: { x: 0, y: 0, z: 0 }, speed: 0 };
    if (this.wanted && !this.active) this.launch(target);
    else if (!this.wanted && this.active) this.stand_down();
    if (!this.active) { if (this.ferry) this._ferry(dt); return; }

    // Burn fuel, and go home when it runs low. Warned on the radio first, so
    // the window is something you can hear coming and use.
    this.fuel -= dt;
    if (this.fuel < 22 && !this._warned) {
      this._warned = true;
      this.game.say('heli-lowfuel', [
        'India 99, low fuel, breaking off soon.',
        'India 99, a couple of minutes fuel left.',
        'India 99, low fuel, not long left.',
      ]);
    }
    if (this.fuel <= 0) {
      // At five stars another aircraft is up soon after: "You wait for the helicopter to land, and yeah, it's pretty easy."
      this.refuelTimer = this.game.heat && this.game.heat.tier >= 5 ? REFUEL_TOP : REFUEL_TIME;
      this._warned = false;
      this.stand_down('refuel');
      return;
    }

    // Aim for a point ahead of the target, so it is looking down at the car
    // rather than hovering on top of it -- but only while somebody actually
    // knows where the target is. Once the force has lost the car the crew has
    // lost it too, and the aircraft goes where its own light is searching.
    // It used to go on flying over the car wherever it went, sweeping the light
    // round a spot a mile behind: "the spotlight looks around, but the
    // helicopter still stays with me."
    const k = this.game.dispatcher ? this.game.dispatcher.knowledge : null;
    const tracking = !k || k.seen || this.beamLocked || k.timeSinceSeen < 3;
    let wantX, wantZ;
    if (surveying) {
      this._orbit = (this._orbit || 0) + dt * SURVEY_TURN;
      wantX = sv.x + Math.cos(this._orbit) * SURVEY_R;
      wantZ = sv.z + Math.sin(this._orbit) * SURVEY_R;
    } else if (tracking) {
      const lead = clamp(target.speed * 0.9, 0, LEAD);
      wantX = target.position.x + target.forward.x * lead;
      wantZ = target.position.z + target.forward.z * lead;
    } else {
      wantX = this.beam.x;
      wantZ = this.beam.z;
    }

    // Steer-and-accelerate rather than lerping the position: a helicopter has
    // momentum, and letting it overshoot and swing back is most of what makes
    // it read as flying rather than sliding along a rail.
    const dx = wantX - this.pos.x, dz = wantZ - this.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    if (this._hurry && dist < this._hurry) this._hurry = 0;
    const want = this._hurry ? FERRY_SPEED : Math.min(TOP_SPEED, dist * 0.85);
    const ax = (dx / dist) * want - this.vel.x;
    const az = (dz / dist) * want - this.vel.z;
    const accel = this._hurry ? 45 : 9.5;
    this.vel.x += clamp(ax, -accel, accel) * dt;
    this.vel.z += clamp(az, -accel, accel) * dt;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    // Above the ground under it, not above sea level: on Haldon Vale the
    // hills stand forty metres up and the turbines on them seventy more.
    // Looked for a little ahead too, so it climbs before a hill, not into it.
    // And round it, the highest of two rings of ground, 45 and 130 m out: over
    // Haldon Vale's quarry the ground under it fell fifty metres in a few, and
    // it dropped into the pit and climbed out over the rim, down among the
    // terraces -- "the police helicopter acts weird on the terracing". The
    // outer ring spans the quarry, so it crosses it at the rim's height.
    const ga = this.game.groundAt ? this.game.groundAt.bind(this.game) : () => 0;
    let ground = Math.max(
      ga(this.pos.x, this.pos.z),
      ga(this.pos.x + this.vel.x * 3, this.pos.z + this.vel.z * 3),
    );
    for (const r of [45, 130]) {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ground = Math.max(ground, ga(this.pos.x + Math.cos(a) * r, this.pos.z + Math.sin(a) * r));
      }
    }
    const tall = this.game.world && this.game.world.__map && this.game.world.__map.hills ? 15 : 0;
    this.pos.y = damp(this.pos.y, ALTITUDE + ground + tall, 1.4, dt);

    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 1) this.heading = Math.atan2(this.vel.x, this.vel.z);
    // Bank into the turn, from how much the velocity is being bent.
    const turn = (ax * this.vel.z - az * this.vel.x) / Math.max(40, speed * speed);
    this.roll = damp(this.roll, clamp(turn * 1.6, -0.5, 0.5), 3, dt);
    this.rotor += dt * 34;

    if (surveying) {
      // The light over the wreck, wandering along it.
      const tt = this.game.clock || 0;
      this.beamLocked = false;
      this.spotlight = damp(this.spotlight, 1, 2.5, dt);
      this.beam.x = damp(this.beam.x, sv.x + Math.sin(tt * 0.35) * 22, 1.2, dt);
      this.beam.z = damp(this.beam.z, sv.z + Math.cos(tt * 0.27) * 22, 1.2, dt);
    } else this._updateBeam(dt, target);
    this._syncMesh();
  }

  /**
   * Swing the searchlight.
   *
   * The crew aim the light, not the aircraft, so this runs on its own: it
   * chases the target while it has it, and hunts around the last known
   * position when it does not. Because the beam lags, a hard change of
   * direction genuinely slips out of it -- which is the whole point of making
   * the light the thing that sees you rather than a radius round the aircraft.
   */
  /** The top of whatever is at (x, z): the ground, or something solid standing on it. */
  _surfaceAt(x, z) {
    const sim = this.game.sim;
    const ground = sim && sim.heightAt ? sim.heightAt(x, z) || 0 : 0;
    const world = this.game.world;
    if (!world) return ground;
    _down.x = x; _down.y = this.pos.y + 5; _down.z = z;
    const hit = raycast(world, _down, DOWN, this.pos.y + 80, SURFACE_RAYS);
    return hit ? Math.max(ground, hit.point.y) : ground;
  }

  _updateBeam(dt, target) {
    const reach = this.distanceTo(target.position);
    const k = this.game.dispatcher ? this.game.dispatcher.knowledge : null;

    // It can only point the light where the aircraft can actually shine it.
    const inRange = reach < BEAM_MAX_OFFSET;

    let aimX, aimZ, rate;
    if (inRange && (this.beamLocked || this._lit(target))) {
      // Holding you: lead slightly, as an observer would.
      aimX = target.position.x + target.linvel.x * 0.35;
      aimZ = target.position.z + target.linvel.z * 0.35;
      rate = BEAM_TRACK;
    } else {
      // Hunting. "Make the helicopter search pattern much better, because at the moment it's really, really easy to avoid."
      // It was a spiral round the last sighting, out to 150 m at the most: a car that had driven on 300 m and parked was never
      // lit (tests/heliseek.js: found at 1 of 9 spots in two minutes). Now a search of the ground, square by square: the
      // squares (SEARCH_CELL m) within reach of where the car could have got to -- the last sighting carried on along the way it
      // was going, SEARCH_AHEAD of the way it could have gone, the reach growing at SEARCH_GROW m/s -- the light taken to the
      // nearest one not lit in the last SEARCH_FORGET s, nearer the likely middle first, at SEARCH_SPEED, and every square it
      // passes over marked.
      const t = k ? Math.max(0, k.timeSinceSeen) : 0;
      const lx = k && k.position ? k.position.x : target.position.x;
      const lz = k && k.position ? k.position.z : target.position.z;
      const vx = k && k.velocity ? k.velocity.x : 0, vz = k && k.velocity ? k.velocity.z : 0;
      const vs = Math.hypot(vx, vz);
      const hx = vs > 1 ? vx / vs : 0, hz = vs > 1 ? vz / vs : 0;
      const on = vs > 1 ? Math.min(vs * t * SEARCH_AHEAD, SEARCH_ON_MAX) : 0;
      const cx = lx + hx * on, cz = lz + hz * on;
      const R = Math.min(SEARCH_R_MAX, SEARCH_R0 + t * SEARCH_GROW);
      if (!this.searchCells || this._searchFor !== k) { this.searchCells = new Map(); this._searchFor = k; this.searchAim = null; }
      // A new loss (it was seen again since): a fresh search.
      if (t < this._searchT) { this.searchCells.clear(); this.searchAim = null; }
      this._searchT = t;
      const now = this.game.clock || 0;
      const key = (i, j) => i * 100003 + j;
      const C = SEARCH_CELL;
      this.searchCells.set(key(Math.round(this.beam.x / C), Math.round(this.beam.z / C)), now);
      const fresh = (i, j) => { const at = this.searchCells.get(key(i, j)); return at === undefined || now - at > SEARCH_FORGET; };
      const aim = this.searchAim;
      if (!aim || Math.hypot(aim.x - this.beam.x, aim.z - this.beam.z) < C * 0.4 || !fresh(aim.i, aim.j)) {
        let best = null, bs = Infinity;
        const i0 = Math.floor((cx - R) / C), i1 = Math.ceil((cx + R) / C), j0 = Math.floor((cz - R) / C), j1 = Math.ceil((cz + R) / C);
        for (let i = i0; i <= i1; i++) {
          for (let j = j0; j <= j1; j++) {
            const x = i * C, z = j * C, dc = Math.hypot(x - cx, z - cz);
            if (dc > R || !fresh(i, j)) continue;
            const sc = Math.hypot(x - this.beam.x, z - this.beam.z) + dc * SEARCH_MIDDLE - Math.max(0, (x - lx) * hx + (z - lz) * hz) * SEARCH_FORWARD;
            if (sc < bs) { bs = sc; best = { x, z, i, j }; }
          }
        }
        // All of it lit lately: back round from the middle.
        this.searchAim = best || { x: cx, z: cz, i: Math.round(cx / C), j: Math.round(cz / C) };
      }
      aimX = this.searchAim.x;
      aimZ = this.searchAim.z;
      rate = 0;
    }

    // Keep the light within reach of the aircraft.
    const ox = aimX - this.pos.x, oz = aimZ - this.pos.z;
    const off = Math.hypot(ox, oz);
    if (off > BEAM_MAX_OFFSET) {
      aimX = this.pos.x + (ox / off) * BEAM_MAX_OFFSET;
      aimZ = this.pos.z + (oz / off) * BEAM_MAX_OFFSET;
    }

    if (rate > 0) {
      this.beam.x = damp(this.beam.x, aimX, rate, dt);
      this.beam.z = damp(this.beam.z, aimZ, rate, dt);
    } else {
      // Searching: swung straight at the next square, at the crew's pace.
      const bx = aimX - this.beam.x, bz = aimZ - this.beam.z, bd = Math.hypot(bx, bz), step = SEARCH_SPEED * dt;
      if (bd <= step) { this.beam.x = aimX; this.beam.z = aimZ; } else { this.beam.x += (bx / bd) * step; this.beam.z += (bz / bd) * step; }
    }

    this.beamLocked = this._lit(target);
    // Lit the whole time it is up: searching is when the light matters most.
    this.spotlight = damp(this.spotlight, 1, 2.5, dt);
  }

  /** Is the target actually standing in the pool of light? */
  _lit(target) {
    return Math.hypot(this.beam.x - target.position.x, this.beam.z - target.position.z)
      < BEAM_RADIUS;
  }

  distanceTo(p) {
    return Math.hypot(this.pos.x - p.x, this.pos.z - p.z);
  }

  /**
   * Can it see the target? Only if the searchlight is actually on them.
   *
   * No line-of-sight test on purpose -- looking down over the rooftops is the
   * entire reason it is up there, so hiding behind a building does not work.
   * Getting out from under the beam does, and since the light lags the car, a
   * hard change of direction can genuinely shake it.
   */
  /**
   * Can the crew see the car?
   *
   * The beam is the main answer and the visible one -- if you are standing in
   * the pool of light, you have been seen. But it was the *only* answer, which
   * made the crew a searchlight on a stick: the car could pass directly under
   * the aircraft during a search and go unnoticed because the light happened
   * to be pointing forty metres off.
   *
   * So being more or less underneath it counts too. CREW_EYES is deliberately
   * short -- less than the altitude the thing flies at -- so this is "right
   * below us" and not "anywhere we can see", which would turn air support into
   * a map reveal. While it is tracking a car the beam is already on it and
   * this changes nothing; it only matters during a search, which is where it
   * was missing.
   */
  canSee(target) {
    if (!this.active) return false;
    const p = target.position, g = this.game, map = g.world && g.world.__map;
    // Not through a mountain: "make it so the helicopter can't see you in the tunnel".
    if (map && ((map.roofedAt && map.roofedAt(p.x, p.z, p.y)) || (map.inMine && map.inMine(p.x, p.z, p.y)))) { this._inView = null; return false; }
    const raw = (this.spotlight > 0.4 && this._lit(target)) || this.distanceTo(p) < CREW_EYES;
    if (!raw || window.__oldTreeCover) { this._inView = null; return raw; }
    const cover = clamp01(treeCount(g.sim && g.sim.world, p.x, p.z, TREE_R) / TREE_FULL);
    if (cover < 0.2) return true;
    const now = g.clock || 0;
    if (!this._inView || this._inView.target !== target) this._inView = { target, since: now };
    return now - this._inView.since >= cover * TREE_HOLD;
  }

  _syncMesh() {
    const m = this.mesh;
    if (!m) return;
    m.position.copy(this.pos);
    m.rotation.set(0, this.heading, 0);
    m.rotateZ(this.roll);
    // Nose down a little with speed, as one does.
    m.rotateX(clamp(Math.hypot(this.vel.x, this.vel.z) * 0.004, 0, 0.18));

    const { main, tail, beam, pool } = m.userData;
    // Which axis each rotor turns about is the body's to say: the generated
    // one builds discs lying in particular planes, an imported one is measured
    // (see helimodel.js). The tail rotor turns faster than the main, as it
    // does on the real thing.
    if (main) main.rotation[m.userData.mainAxis || 'z'] = this.rotor;
    if (tail) tail.rotation[m.userData.tailAxis || 'y'] = this.rotor * 1.7;

    // The beam is a child of the scene, not of the airframe, because it points
    // where the crew aim it rather than where the aircraft happens to be
    // facing. Stretch a cone from the aircraft down to wherever the light is
    // actually landing.
    // Where the light lands: the ground, or whatever stands on it -- the
    // quarry's ledges, a roof. "The helicopter spotlight is a bit messed up
    // because of the quarry, because of its different levels." The cone ran
    // down to sea level whatever was under it, so over the quarry it stopped
    // in mid air and on a hill it went into it.
    const landsAt = this.spotlight > 0.05 ? this._surfaceAt(this.beam.x, this.beam.z) : 0;
    // Not drawn by day: "the spotlight I almost think it shouldn't show in daylight." Still the crew's eyes (canSee): only the beam, the
    // pool and the light are not shown. (`window.__dayBeam` shows them as before.)
    const shown = !!window.__dayBeam || !this.game.weather || !!this.game.weather.night;
    if (beam) {
      const on = this.spotlight > 0.05 && shown;
      beam.visible = on;
      if (on) {
        _from.copy(this.pos);
        _to.set(this.beam.x, landsAt + 0.06, this.beam.z);
        const mid = _mid.addVectors(_from, _to).multiplyScalar(0.5);
        const len = _from.distanceTo(_to);
        beam.position.copy(mid);
        // The cone is built along +Y, so point it from the aircraft to the pool.
        _axis.subVectors(_to, _from).normalize();
        beam.quaternion.setFromUnitVectors(UP, _axis);
        beam.scale.set(1, len / BEAM_LEN, 1);
        const boost = this.game.weather ? this.game.weather.lightBoost : 1;
        const op = Math.min(0.5, this.spotlight * (window.__oldBeam ? 0.12 : 0.3) * boost);
        beam.material.opacity = op;
        if (beam.material.uniforms) beam.material.uniforms.uOpacity.value = op;
      }
    }
    if (pool) {
      // Not on the hills. The disc is flat, laid at the height of the ground
      // under its middle: across the quarry's terraces it was buried under
      // one ledge and hanging in the air off the next. The spot light lights
      // whatever it falls on, ledge by ledge, and is the pool there.
      const on = this.spotlight > 0.05 && shown && !(this.game.sim && this.game.sim.terrainAt);
      pool.visible = on;
      if (on) {
        // Above the kerb, or the footway hides it. Additive and not writing depth,
        // so standing a few centimetres off the road does not show.
        //
        // Faint now: the spot light below does the actual lighting, and the disc
        // is only the bright edge that makes it read as a searchlight. At its old
        // strength the two added together and blew a night-time junction out
        // to flat white.
        pool.position.set(this.beam.x, landsAt + 0.4, this.beam.z);
        pool.material.opacity = Math.min(window.__oldBeam ? 0.2 : 0.4, this.spotlight * (window.__oldBeam ? 0.075 : 0.16) * (this.game.weather ? this.game.weather.lightBoost : 1));
      }
    }

    // The real light: from the aircraft, down the beam, the cone sized so its
    // edge lands where the pool's does.
    if (this.light) {
      const on = this.active && this.spotlight > 0.05 && shown;
      if (on) {
        this.light.position.copy(this.pos);
        this.lightTarget.position.set(this.beam.x, landsAt, this.beam.z);
        this.lightTarget.updateMatrixWorld();
        const len = this.pos.distanceTo(this.lightTarget.position) || 1;
        this.light.angle = Math.atan(BEAM_RADIUS / len) * 1.08;
        const boost = this.game.weather ? this.game.weather.lightBoost : 1;
        this.light.intensity = this.spotlight * 140 * boost;
      } else {
        this.light.intensity = 0;
      }
    }
  }

  reset() {
    this.stand_down('reset');
    this._stow();
    this._hurry = 0;
  }
}

/**
 * A recognisable police helicopter in the same faceted style as the cars:
 * cabin, tail boom, skids, and two rotor discs that spin.
 */
export function buildHelicopterMesh() {
  const group = new THREE.Group();
  const b = new MeshBuilder();

  const BODY = 0x1b2432;
  const TRIM = 0xe8edf4;
  const GLASS = 0x0d1218;

  // Cabin: a tapered box with a glazed nose.
  b.addTaperedBox(2.5, 2.0, 4.6, 0, 0, 0.2, BODY, 0.78, 0.72);
  b.addTaperedBox(2.1, 1.3, 1.9, 0, 0.15, 2.5, GLASS, 0.7, 0.5);
  // A white stripe down the flank, so it reads as police from below.
  b.addBox(2.56, 0.42, 3.2, 0, -0.15, 0.4, TRIM);
  // Tail boom and fin.
  b.addTaperedBox(0.62, 0.62, 4.4, 0, 0.35, -3.6, BODY, 0.7, 0.7);
  b.addTaperedBox(0.22, 1.5, 1.1, 0, 1.0, -5.5, BODY, 0.6, 0.5);
  // Rotor mast.
  b.addBox(0.5, 0.7, 0.5, 0, 1.3, 0.1, 0x11161f);
  // Skids.
  for (const s of [-1, 1]) {
    b.addBox(0.18, 0.18, 3.6, s * 1.0, -1.5, 0.1, 0x2a3140);
    b.addBox(0.16, 0.7, 0.16, s * 1.0, -1.15, 1.4, 0x2a3140);
    b.addBox(0.16, 0.7, 0.16, s * 1.0, -1.15, -1.2, 0x2a3140);
  }
  const hull = new THREE.Mesh(b.build(), vertexColorMaterial());
  hull.castShadow = true;
  group.add(hull);

  // Rotors as thin discs -- at rotor speed that is what you see anyway.
  const rotorMat = new THREE.MeshBasicMaterial({
    color: 0x2b3242, transparent: true, opacity: 0.34, side: THREE.DoubleSide,
  });
  const main = new THREE.Mesh(new THREE.CircleGeometry(6.2, 24), rotorMat);
  main.rotation.x = -Math.PI / 2;
  main.position.set(0, 1.72, 0.1);
  group.add(main);

  const tail = new THREE.Mesh(new THREE.CircleGeometry(1.15, 16), rotorMat);
  tail.position.set(0.36, 1.0, -5.5);
  group.add(tail);

  group.userData.mainAxis = 'z';
  group.userData.tailAxis = 'y';
  group.userData.main = main;
  group.userData.tail = tail;
  return group;
}

/**
 * The searchlight: a cone from the aircraft plus a bright pool where it lands.
 *
 * Built separately from the airframe and added straight to the scene, because
 * the crew aim the light independently -- it has to be able to point somewhere
 * the aircraft is not.
 */
function buildBeam() {
  // Built along +Y with unit length, so it can be pointed and stretched.
  // Its middle at the origin, its point at -Y (the aircraft's end: _syncMesh turns +Y to point down the beam to the pool) and
  // its wide end at +Y, on the pool. It was moved along by half its length after the flip, which put its point on the ground
  // where the light landed and its wide end as far again under it: "I can see it just underneath my car ... a really small
  // version, like ... just underneath the boot of my car."
  const geo = new THREE.ConeGeometry(BEAM_RADIUS, BEAM_LEN, window.__oldBeam ? 20 : 40, 1, true);
  geo.rotateX(Math.PI);
  // "The spotlight on the helicopter doesn't look very good." It was one flat sheet of colour, as bright at its hard edges as down
  // its middle and right up to the aircraft. Now a shaft: brightest where you look through the most of it (down the middle), fading
  // to nothing at its sides, and out of nothing just under the light, so it reads as light in the air and not a cone of plastic.
  // (`window.__oldBeam`.)
  const beamMat = window.__oldBeam ? new THREE.MeshBasicMaterial({
    color: 0xfff3c4, transparent: true, opacity: 0.12,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  }) : new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xfff3c4) }, uOpacity: { value: 0.3 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying float vT;
      void main() {
        vT = position.y / ${BEAM_LEN.toFixed(1)} + 0.5;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity;
      varying vec3 vN; varying vec3 vV; varying float vT;
      void main() {
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        float along = smoothstep(0.0, 0.3, vT) * (0.55 + 0.45 * vT);
        gl_FragColor = vec4(uColor * uOpacity * edge * along, 1.0);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(geo, beamMat);
  beam.frustumCulled = false;

  const poolGeo = new THREE.CircleGeometry(BEAM_RADIUS, 40);
  poolGeo.rotateX(-Math.PI / 2);
  // The pool soft at its edge, brightest in the middle, not a flat disc.
  let soft = null;
  if (!window.__oldBeam && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    gr.addColorStop(0.8, 'rgba(255,255,255,0.25)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, 128, 128);
    soft = new THREE.CanvasTexture(c);
  }
  const pool = new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({
    color: 0xfff6d2, transparent: true, opacity: 0.3, map: soft, alphaMap: soft,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  pool.frustumCulled = false;
  return { beam, pool };
}
