// Chase camera.
//
// The camera tracks the direction the car is *travelling*, not the direction
// it is pointing. That one decision is what makes a drift readable: the car
// rotates in front of you and you can see how much opposite lock you are
// carrying, instead of the world swinging around a nose-locked view.

import * as THREE from 'three';
import { clamp, clamp01, lerp, damp, angleDelta, smoothstep } from '../util/math.js';

const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _dir = new THREE.Vector3();
// The car as it is being drawn this frame, rather than as the solver left it.
const _carPos = new THREE.Vector3();
const _cPos = new THREE.Vector3(), _cLookFrom = new THREE.Vector3();
const _carQuat = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const _upv = new THREE.Vector3();
const AXIS_F = new THREE.Vector3(0, 0, 1);
const AXIS_U = new THREE.Vector3(0, 1, 0);

export const CAM_MODES = ['chase', 'close', 'hood', 'cinematic'];

/**
 * How far below the horizon the car's own bodywork may first appear in the
 * bonnet view before the camera is moved, in degrees.
 *
 * The bottom of the frame is about 36 degrees down. Measured at the settings
 * that were already there, every car in the game sits between 20 and 28 --
 * a strip of bonnet across the bottom of the screen -- except one:
 *
 *   Stiletto 23.5    interceptor 20.5    patrol 24
 *   Runner   26.5    SUV         28      Badger 38.5
 *
 * which is the bug, and the number is the line those numbers already drew.
 */
const HOOD_BODY_DEG = 28;
const _hoodEye = new Map();
const _ray = new THREE.Raycaster();

/**
 * Where to put the bonnet camera: the old arithmetic, checked against the car.
 *
 * The viewpoint is a fraction of the car's own size -- far enough forward to
 * be ahead of the screen, 62% of the way up the body -- and for five of the
 * six cars that is right and stays exactly as it was. It fails on a Land
 * Rover, whose bonnet is nearly as high as its roof: the camera came out five
 * centimetres above the bonnet surface, looking straight along it, and the
 * view had no car in it at all. "I can't quite see the bonnet on the cam on
 * the Land Rover."
 *
 * So the sum is checked by looking. A ray from the viewpoint, swept downward,
 * finds the angle at which the body first gets in the way. Inside
 * HOOD_BODY_DEG the answer stands and nothing moves. Past it the bonnet has
 * dropped off the bottom of the screen, and the camera goes back over the
 * scuttle and climbs until the body is in frame again -- on a tall cab that
 * ends up above the screen line, because inside that cabin there is nowhere
 * you can see the bonnet from at all. A body imported later gets caught the
 * same way without anybody tuning it.
 *
 * Measured once per kind of car and remembered: it is a property of the shape,
 * and a sweep of rays is not something to do every frame.
 */
function hoodEye(v) {
  // A body the sum cannot read says for itself.
  if (v.spec.hoodSeat) return v.spec.hoodSeat;
  const key = v.specKey || v.spec.name;
  const had = _hoodEye.get(key);
  if (had) return had;

  // The mesh follows the physics in the render step, which has not run yet on
  // the frame a car is created -- so put it where the car is before asking it
  // anything, or the rays are cast at where it used to be.
  v.view.position.copy(v.position);
  v.view.quaternion.copy(v.quaternion);
  v.view.updateMatrixWorld(true);

  const bodyAt = (fwd, eye) => {
    _pos.copy(v.position).addScaledVector(v.forward, fwd).addScaledVector(v.up, eye);
    for (let deg = 2; deg <= 44; deg += 1) {
      _dir.copy(v.forward).addScaledVector(v.up, -Math.tan((deg * Math.PI) / 180)).normalize();
      _ray.set(_pos, _dir);
      _ray.far = 12;
      if (_ray.intersectObject(v.view, true).length) return deg;
    }
    return 90;                       // nothing in the way at all
  };

  const base = (v.spec.colliderY === undefined ? 0.1 : v.spec.colliderY);
  let out = { fwd: v.spec.dims.l * 0.16, eye: base + v.spec.dims.h * 0.62 };
  if (bodyAt(out.fwd, out.eye) > HOOD_BODY_DEG) {
    // Back over the scuttle, then bisect on height. The angle climbs with the
    // eye -- the higher you sit the further down the screen your own bodywork
    // appears -- so this is the highest seat that still has the car in frame:
    // low enough to see over the bonnet, high enough not to be looking at the
    // inside of the windscreen.
    const fwd = -0.25;
    let lo = base, hi = base + v.spec.dims.h * 1.6;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (bodyAt(fwd, mid) > HOOD_BODY_DEG) hi = mid; else lo = mid;
    }
    out = { fwd, eye: lo };
  }
  _hoodEye.set(key, out);
  return out;
}

/** How far above the ground the camera is always kept, metres; less from the bonnet seat. */
const CAM_CLEAR = 0.6;
/** How quickly the air camera swings round behind the aircraft's nose, 1/s. */
const AIR_FOLLOW = 7;
const HOOD_CLEAR = 0.3;
/** The bonnet view's turn from the car's: facing its nose (+Z; a camera looks down its own -Z), HOOD_DOWN below it, rad. */
const HOOD_DOWN = Math.atan2(1.4, 30);
const HOOD_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -HOOD_DOWN));
/** How far the view may be swung down below and up above the usual, rad. */
const LOOK_LOW = -0.25;
const LOOK_HIGH = 1.1;
/** Swung this far, rad, and the look-around is a plain orbit round the car (see update). */
const ORBIT_FROM = 0.5;
/**
 * The helicopter's second view: on top of the nose, bolted on. "Create a second camera on a
 * helicopter ... almost like a bonnet view." Metres from the skids, from the shape of
 * police_helicopter.glb: the top of the hull is 2.41 here and 1.73 at z 3.4, so the nose fills the
 * bottom of the picture from about 24 degrees down, as a bonnet does. Under the rotor, at 3.52.
 */
// Then a little higher and further back, looking a little higher: "Can you make it look very, very slightly
// up? And it's also glitched through the actual nose ... slightly." 0.14 m over the hull let the near plane
// through it as the aircraft rocked (the near plane is 0.4 m out); 0.5 does not. Looking 3 degrees down rather than 6.
const AIR_NOSE = { fwd: 1.2, eye: 2.95, look: -1.6, fov: 70 };
/** The views of an aircraft, which has its own two. */
const AIR_MODES = ['chase', 'nose'];
/** Where round the camera the ground is also sampled for that. */
const CLEAR_RING = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.mode = 0;
    this.heading = 0;
    this.pos = new THREE.Vector3(0, 5, -12);
    this.look = new THREE.Vector3();
    this.fov = 62;
    this.shake = 0;
    this.buzz = 0;            // stinger shudder: see rumble()
    this.buzzFor = 0;
    this.buzzPhase = 0;
    this.orbit = 0;
    this.airMode = 0;
    this._inAir = false;
    // Swung round by the player (Input.sampleLook): yaw round the car, and up or down. See look().
    this.lookYaw = 0;
    this.lookPitch = 0;
  }

  /** Swing the view round by this much, radians. */
  swing(yaw, pitch) {
    this.lookYaw = ((this.lookYaw + yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    this.lookPitch = clamp(this.lookPitch + pitch, LOOK_LOW, LOOK_HIGH);
  }

  /** Back behind the car. */
  resetSwing() { this.lookYaw = 0; this.lookPitch = 0; }

  cycle() {
    if (this._inAir) this.airMode = (this.airMode + 1) % AIR_MODES.length;
    else this.mode = (this.mode + 1) % CAM_MODES.length;
  }

  /** Bolted to the nose: it pitches and rolls with the aircraft, as a bonnet view does with a car. */
  _airNose(dt, v, alpha = 1) {
    _carPos.copy(v.prevPos || v.position).lerp(v.position, alpha);
    _carQuat.copy(v.prevQuat || v.quaternion).slerp(v.quaternion, alpha);
    _fwd.copy(AXIS_F).applyQuaternion(_carQuat);
    _upv.copy(AXIS_U).applyQuaternion(_carQuat);
    // Kept up to date, so going back to the other view does not swing round.
    const nose = v.yaw !== undefined ? v.yaw : Math.atan2(v.forward.x, v.forward.z);
    this.heading = nose;
    this.pos.copy(_carPos).addScaledVector(_fwd, AIR_NOSE.fwd).addScaledVector(_upv, AIR_NOSE.eye);
    this.look.copy(this.pos).addScaledVector(_fwd, 30).addScaledVector(_upv, AIR_NOSE.look);
    this.fov = damp(this.fov, AIR_NOSE.fov, 3.5, dt);
    this.camera.position.copy(this.pos);
    if (this.shake > 0.001) {
      const sk = this.shake * this.shake * 0.2;
      this.camera.position.x += (Math.random() - 0.5) * sk;
      this.camera.position.y += (Math.random() - 0.5) * sk;
      this.camera.position.z += (Math.random() - 0.5) * sk;
    }
    this.camera.up.copy(_upv);
    this.camera.lookAt(this.look);
    this.camera.up.set(0, 1, 0);
    if (this.camera.fov !== this.fov) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Behind and above an aircraft, pointed where its nose is.
   *
   * Deliberately loose: the camera lags the aircraft's heading rather than
   * being bolted to it, so a pedal turn swings the world past you instead of
   * snapping, and the lag is what makes a fast yaw read as a fast yaw. It
   * does not follow pitch or roll at all -- a camera that rolls with the
   * aircraft is how flight games make people ill, and the horizon tilting
   * against a steady camera is the clearer way to show a bank.
   */
  _air(dt, v, alpha = 1) {
    const back = 17, up = 5.4;
    _carPos.copy(v.prevPos || v.position).lerp(v.position, alpha);
    // Followed by the middle of the airframe, not its skids. "When I'm flying
    // at an angle, the camera doesn't stay behind the helicopter ... it looks
    // like I'm looking at it slightly from the side." The aircraft's position
    // is at the skids, and it banks about them: rolled 30 degrees, the cabin
    // swings a metre sideways and the rotor two, so a camera aimed at the
    // skids sat off to one side of what you were looking at. Height is still
    // taken from the skids, so a bank does not bob the camera up and down.
    if (v.quaternion) {
      _upv.copy(AXIS_U).applyQuaternion(v.quaternion);
      const mid = ((v.spec && v.spec.dims && v.spec.dims.h) || 3) * 0.5;
      _carPos.x += _upv.x * mid;
      _carPos.z += _upv.z * mid;
    }
    const nose = v.yaw !== undefined ? v.yaw : Math.atan2(v.forward.x, v.forward.z);
    // And closer behind it in a turn: at 3.4 the camera trailed a steady turn
    // by a third of a second, which is a view from the side as well.
    this.heading += angleDelta(this.heading, nose) * (1 - Math.exp(-AIR_FOLLOW * dt));

    const sh = Math.sin(this.heading + this.lookYaw), ch = Math.cos(this.heading + this.lookYaw);
    // Rise with speed so the ground stays in shot in a dash across town, and
    // drop in the hover where the pilot is looking at something below.
    const lift = up + smoothstep(10, 60, v.speed) * 3.5 + Math.sin(this.lookPitch) * back;
    const reach = back * Math.cos(this.lookPitch);
    this.pos.set(_carPos.x - sh * reach, _carPos.y + lift, _carPos.z - ch * reach);
    // Look a little past the aircraft and a little down, which puts the
    // ground -- the thing the job is about -- in the middle of the screen.
    this.look.copy(_carPos).addScaledVector(AXIS_F.clone().set(sh, 0, ch), 12);
    this.look.y -= 3.0 + smoothstep(0, 160, _carPos.y - (v.groundY || 0)) * 10;

    const wantFov = 64 + smoothstep(20, 80, v.speed) * 8;
    this.fov = damp(this.fov, wantFov, 3.5, dt);

    this._aboveGround(this.pos, CAM_CLEAR);
    this.camera.position.copy(this.pos);
    if (this.shake > 0.001) {
      const sk = this.shake * this.shake * 0.45;
      this.camera.position.x += (Math.random() - 0.5) * sk;
      this.camera.position.y += (Math.random() - 0.5) * sk;
      this.camera.position.z += (Math.random() - 0.5) * sk;
    }
    this._aboveGround(this.camera.position, CAM_CLEAR);
    this.camera.lookAt(this.look);
    // Bank the picture a little with the aircraft -- a fraction of the real
    // roll, which reads as a turn without taking the horizon away.
    this.camera.rotateZ(clamp(-(v.roll || 0) * 0.35, -0.3, 0.3));
    if (this.camera.fov !== this.fov) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
  get modeName() { return this._inAir ? AIR_MODES[this.airMode] : CAM_MODES[this.mode]; }

  /** Add a jolt -- called on impacts. */
  impulse(strength) { this.shake = Math.min(1.2, this.shake + strength); }

  /**
   * A shudder held for a while, rather than a knock that decays in half a
   * second: a tyre going down over a stinger, which is not an impact so much
   * as the car starting to fight you. The camera buzzes at a fixed rate
   * instead of jittering randomly, so it reads as the car vibrating rather
   * than as the picture breaking up.
   */
  rumble(strength, seconds) {
    this.buzz = Math.max(this.buzz || 0, strength);
    this.buzzFor = Math.max(this.buzzFor || 0, seconds);
  }

  /**
   * `alpha` is how far through the current physics substep the frame is being
   * drawn (Game._render). The camera has to follow the car that is on screen,
   * not the one the solver last wrote down: in the bonnet view the camera is
   * bolted to the body, and following the raw pose there would have the car
   * sliding about in front of a camera that is meant to be inside it.
   */
  update(dt, v, alpha = 1) {
    const mode = CAM_MODES[this.mode];
    this.shake = Math.max(0, this.shake - dt * 2.2);

    // An aircraft is not a car and the car camera is wrong for it in one
    // specific way: it swings toward the direction of travel, which is right
    // for something that mostly goes where it points and useless for
    // something that can fly sideways, backwards and straight down. The air
    // camera sits behind the nose and stays there.
    this._inAir = !!v.isAircraft;
    if (v.isAircraft) {
      this._rel = this._lookRel = null;
      if (AIR_MODES[this.airMode] === 'nose') this._airNose(dt, v, alpha);
      else this._air(dt, v, alpha);
      return;
    }

    // On the slipway: from beside it (game/slipway.js), eased to and from.
    this._onSlip = !!v.onSlip;
    if (v.onSlip && v.slipView && v.slipView(_pos, _look)) {
      const e = 1 - Math.exp(-2.6 * dt);
      this.pos.lerp(_pos, e);
      this.look.lerp(_look, 1 - Math.exp(-5 * dt));
      this._rel = this._lookRel = null;
      this.heading = Math.atan2(v.forward.x, v.forward.z);
      this.fov = damp(this.fov, 58, 3, dt);
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      // (Wider on a phone held upright, as below.)
      const as = this.camera.aspect, fov = as < 1 ? Math.min(96, Math.atan(Math.tan((this.fov * Math.PI) / 360) / Math.sqrt(as)) * 360 / Math.PI) : this.fov;
      if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
      return;
    }

    _carPos.copy(v.prevPos).lerp(v.position, alpha);
    _carQuat.copy(v.prevQuat).slerp(v.quaternion, alpha);
    _fwd.copy(AXIS_F).applyQuaternion(_carQuat);
    _upv.copy(AXIS_U).applyQuaternion(_carQuat);

    // ---- which way is "behind"? ----
    const noseHeading = Math.atan2(_fwd.x, _fwd.z);
    let targetHeading = noseHeading;
    if (v.speed > 6) {
      const velHeading = Math.atan2(v.linvel.x, v.linvel.z);
      // Blend toward the velocity vector as speed rises, but never all the way
      // -- a pure velocity camera looks unmoored during a slow spin.
      const blend = smoothstep(6, 22, v.speed) * 0.75;
      targetHeading = noseHeading + angleDelta(noseHeading, velHeading) * blend;
    }
    // Reversing should not whip the camera around to face the boot.
    if (v.forwardSpeed < -1.5) targetHeading = noseHeading;

    const turnRate = mode === 'cinematic' ? 1.6 : 5.0;
    this.heading += angleDelta(this.heading, targetHeading) * (1 - Math.exp(-turnRate * dt));

    // The chase views spring an offset from the car (below); anything else
    // starts them afresh when it hands back.
    if (mode === 'hood' || mode === 'cinematic') this._rel = this._lookRel = null;

    if (mode === 'hood') {
      // Out over the bonnet, from a seat the car itself decides: see hoodEye.
      const seat = hoodEye(v);
      _pos.copy(_carPos)
        .addScaledVector(_fwd, seat.fwd)
        .addScaledVector(_upv, seat.eye);
      _look.copy(_pos).addScaledVector(_fwd, 30).addScaledVector(_upv, -1.4);
      this.pos.copy(_pos);
      this.look.lerp(_look, 1 - Math.exp(-18 * dt));
      this.fov = damp(this.fov, 66 + clamp(v.speed * 0.32, 0, 20), 4, dt);
    } else if (mode === 'cinematic') {
      this.orbit += dt * 0.25;
      const r = 13 + v.speed * 0.16;
      _pos.set(
        _carPos.x + Math.sin(this.orbit) * r,
        _carPos.y + 4.5 + Math.sin(this.orbit * 0.6) * 1.6,
        _carPos.z + Math.cos(this.orbit) * r,
      );
      this.pos.lerp(_pos, 1 - Math.exp(-3.0 * dt));
      this.look.lerp(_carPos, 1 - Math.exp(-6 * dt));
      this.fov = damp(this.fov, 52, 3, dt);
    } else {
      const close = mode === 'close';
      // A body bigger than the rest says how much further back: spec.chaseFit.
      const fit = v.spec.chaseFit;
      const dist = (close ? 5.6 : 7.4) + clamp(v.speed * 0.075, 0, 3.2) + (fit ? fit.back : 0);
      const height = (close ? 2.2 : 3.05) + clamp(v.speed * 0.012, 0, 0.7) + (fit ? fit.up : 0);

      // Swung round by the player, as far as they have swung it: see swing().
      const sh = Math.sin(this.heading + this.lookYaw), ch = Math.cos(this.heading + this.lookYaw);
      // Follow with a spring so kerbs and jumps read as movement -- but a
      // spring on the car's offset, not on where the car is in the world.
      //
      // "There is quite a bad judder on the player's car just driving along,
      // even on single player, possibly when there are a lot of police cars."
      // A spring chasing a moving point trails it by about speed / rate, but
      // only about: one step of it trails by less when the step is longer. So
      // every uneven frame moved the camera's gap to the car -- by a foot at
      // 130 km/h between a 17 ms frame and a 33 ms one -- and the car shook on
      // screen, worst when a big chase made the frames uneven.
      // tests/camjudder.js. Springing the offset from the car instead, with
      // the trail the old spring settled to put in by hand (the velocity over
      // the rate), keeps the same picture without the shake.
      const kPos = close ? 11 : 8.5, kLook = 9;
      // Swung round, it orbits the car itself: the trail behind the car and the look ahead of it, which
      // make the usual view, fade out as the view is swung, so the car stays in the middle whichever way
      // the camera points. "If I'm going fast, I can't actually see the front of my car ... it needs to
      // just be able to orbit 360 degrees completely ... completely symmetrically, in all directions."
      // At 150 km/h, swung to the front, the camera sat ahead of the car looking at a point 10 m further
      // ahead still, away from it.
      const swung = clamp01(Math.max(Math.abs(this.lookYaw) / ORBIT_FROM, Math.abs(this.lookPitch) / ORBIT_FROM));
      const plain = 1 - swung;
      _pos.set(-sh * dist * Math.cos(this.lookPitch), height + Math.sin(this.lookPitch) * dist, -ch * dist * Math.cos(this.lookPitch))
        .addScaledVector(_tmp.set(v.linvel.x, v.linvel.y, v.linvel.z), -plain / kPos);
      if (!this._rel) this._rel = this.pos.clone().sub(_carPos);
      this._rel.lerp(_pos, 1 - Math.exp(-kPos * dt));
      this.pos.copy(_carPos).add(this._rel);

      // Look slightly ahead of the car, further the faster it is going.
      _look.copy(_fwd).multiplyScalar((3.5 + v.speed * 0.16) * plain)
        .add(_tmp.set(0, 1.15 + (fit ? fit.look : 0), 0))
        .addScaledVector(_tmp.set(v.linvel.x, v.linvel.y, v.linvel.z), -plain / kLook);
      if (!this._lookRel) this._lookRel = this.look.clone().sub(_carPos);
      this._lookRel.lerp(_look, 1 - Math.exp(-kLook * dt));
      this.look.copy(_carPos).add(this._lookRel);

      this.fov = damp(this.fov, 60 + clamp(v.speed * 0.42, 0, 26), 3.5, dt);
    }

    // ---- apply ----
    if (mode === 'hood') {
      // Bolted to the body, turn and all: "when I'm ... going up a really big hill really fast and do a massive jump and then hit down,
      // when I'm on the bonnet view camera ... You can see inside the car slightly. So just make sure it's ... completely attached to
      // the actual bonnet." The look used to trail the body, the shake moved the camera up and down, and the clearance over the ground
      // could lift it -- each, on a hard landing, put it through the bodywork. Now the car's own turn, looking HOOD_DOWN below its nose;
      // a knock shakes the view, not the seat; nothing moves it off the seat.
      this.camera.position.copy(this.pos);
      this.camera.quaternion.copy(_carQuat).multiply(HOOD_TURN);
      const knock = this.shake * this.shake * 0.02 + (this.buzzFor > 0 ? this.buzz * 0.004 : 0);
      if (this.buzzFor > 0) { this.buzzFor = Math.max(0, this.buzzFor - dt); if (this.buzzFor <= 0) this.buzz = 0; }
      if (knock > 0.0001) { this.camera.rotateX((Math.random() - 0.5) * knock); this.camera.rotateY((Math.random() - 0.5) * knock); }
    } else {
    this._aboveGround(this.pos, mode === 'hood' ? HOOD_CLEAR : CAM_CLEAR);
    this.camera.position.copy(this.pos);
    if (this.shake > 0.001) {
      const s = this.shake * this.shake * 0.45;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
    }
    // The shudder: two fast sine waves at different rates, so it never quite
    // repeats, fading out over whatever is left of its time.
    if (this.buzzFor > 0) {
      this.buzzFor = Math.max(0, this.buzzFor - dt);
      this.buzzPhase = (this.buzzPhase || 0) + dt;
      const fade = clamp01(this.buzzFor / 0.9);
      const a = this.buzz * fade * 0.16;
      this.camera.position.y += Math.sin(this.buzzPhase * 61) * a;
      this.camera.position.x += Math.sin(this.buzzPhase * 43) * a * 0.7;
      if (this.buzzFor <= 0) this.buzz = 0;
    }
    // And again after the shake, which can dip it as well.
    this._aboveGround(this.camera.position, mode === 'hood' ? HOOD_CLEAR : CAM_CLEAR);
    this.camera.lookAt(this.look);

    // A touch of roll in the direction of the slide sells the lateral load.
    if (mode !== 'cinematic') {
      const roll = clamp(-v.lateralSpeed * 0.006, -0.07, 0.07);
      this.camera.rotateZ(roll);
    }
    }

    // The fire engine's hose on a phone (ServiceMode._cannonView): down the water from behind the nozzle, blended in and out.
    const C = this.cannon;
    this._cannonK = (this._cannonK || 0) + ((C ? 1 : 0) - (this._cannonK || 0)) * (1 - Math.exp(-4 * dt));
    if (C) this._cannonLast = C;
    if (this._cannonK > 0.01 && this._cannonLast) {
      const c = this._cannonLast, k = this._cannonK;
      if (!this._cLook) this._cLook = new THREE.Vector3();
      this._cLook.set(c.look.x, c.look.y, c.look.z);
      // From where the chase view is looking, over to the water.
      _cLookFrom.copy(this.look).lerp(this._cLook, k);
      this.camera.position.lerp(_cPos.set(c.pos.x, c.pos.y, c.pos.z), k);
      this._aboveGround(this.camera.position, CAM_CLEAR);
      this.camera.lookAt(_cLookFrom);
    } else this._cannonLast = null;

    // The field of view is vertical, so on a screen taller than it is wide --
    // a phone held upright -- the same number leaves a sliver of road either
    // side of the car. Widen it there by the square root of how tall the
    // screen is: 66 degrees on a phone becomes about 88, which is a wide view
    // rather than a fisheye, and a landscape screen is untouched.
    let fov = this.fov;
    const aspect = this.camera.aspect;
    if (aspect < 1) {
      const half = Math.atan(Math.tan((fov * Math.PI) / 360) / Math.sqrt(aspect));
      fov = Math.min(96, (half * 360) / Math.PI);
    }
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Never under the ground. "The camera sometimes phases into the ground when
   * you're going to different camera views. You need to make sure it never
   * ever phases into the ground." Switching view, the camera springs from one
   * place to the next, and on the way from the bonnet to behind the car -- or
   * swinging round in the cinematic orbit, or behind a car climbing a hill --
   * the straight line it takes can run through the hillside. Nothing here
   * knew where the ground was. Now it is held above the highest point under
   * it and a little round it, so the near plane cannot clip into a slope
   * either. `groundAt` is given by the game: terrain and kerbs.
   */
  _aboveGround(p, clear) {
    const at = this.groundAt;
    if (!at) return;
    // Down a mine: in with the car (`holdIn`, Game).
    if (this.holdIn && this.holdIn(p)) return;
    let g = at(p.x, p.z);
    for (const [ox, oz] of CLEAR_RING) g = Math.max(g, at(p.x + ox, p.z + oz));
    // Under a bridge, in a boat: below its deck (`roofAt`, Game: null where there is none, or you are not under one).
    const roof = this.roofAt ? this.roofAt(p.x, p.z) : null;
    if (roof !== null && p.y > roof) p.y = roof;
    if (p.y < g + clear) p.y = g + clear;
  }

  /** Drawn from the bonnet, bolted to the body (and to nothing else for now). */
  get onHood() { return CAM_MODES[this.mode] === 'hood' && !this._inAir && !this._onSlip && !(this._cannonK > 0.01); }

  snapTo(v) {
    this.heading = Math.atan2(v.forward.x, v.forward.z);
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
    this.pos.set(v.position.x - sh * 7.4, v.position.y + 3.05, v.position.z - ch * 7.4);
    this.look.copy(v.position);
    this._rel = this._lookRel = null;
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }
}
