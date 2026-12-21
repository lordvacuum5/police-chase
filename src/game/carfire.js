/**
 * Fire on a vehicle. The buildings' and the woods' flames are tall sheets a few metres across, which on a car were a wall of orange
 * with no car in it: "It just doesn't look very good on vehicles." (Then, of the first try's smooth teardrops, "a bit cartoony".)
 * These are many small flames from where a car burns (under the
 * bonnet, the windows, the roof, the wheel arches), shaped and moved by noise in the shader, the car still showing between them.
 *
 * Immediate: whoever has something alight says so each frame (`add`), then `flush` draws it. (game/emergency.js for a fire the
 * service is attending, game/burnout.js for a car just caught or a wreck not yet reported.)
 */
import * as THREE from 'three';

const MAX = 640;

/** Where a car burns: across it, along it, the foot above the road, the width, the height of the flame there (m). */
const TONGUES = [
  [0.0, 0.05, 0.8, 1.1, 1.25],
  [0.25, 0.2, 0.85, 0.75, 1.0],
  [-0.3, -0.2, 0.8, 0.8, 1.05],
  [0.4, 0.5, 0.68, 0.6, 0.75],
  [-0.45, 0.45, 0.7, 0.55, 0.7],
  [-0.15, -0.45, 0.95, 0.65, 0.9],
  [0.5, -0.4, 0.85, 0.55, 0.75],
  [0.9, -0.15, 0.55, 0.45, 0.75],
  [-0.9, 0.2, 0.58, 0.45, 0.7],
  [0.92, 0.5, 0.15, 0.35, 0.45],
  [-0.92, -0.55, 0.15, 0.35, 0.45],
  [-0.2, 0.62, 0.78, 0.55, 0.7],
  [0.1, -0.05, 1.05, 0.7, 1.15],
  [-0.55, -0.55, 0.75, 0.5, 0.65],
];

const VERT = `
attribute vec3 at;
attribute vec4 shape; // width, height, seed, strength
uniform float time;
varying vec2 vUv;
varying vec2 vSeed;
void main() {
  vUv = uv;
  vSeed = shape.zw;
  vec3 to = cameraPosition - at;
  vec3 right = normalize(vec3(to.z, 0.0, -to.x) + vec3(1e-5, 0.0, 0.0));
  float sway = sin(time * 4.3 + shape.z * 7.0 + uv.y * 3.0) * 0.14 * uv.y * uv.y * shape.y;
  vec3 p = at + right * (position.x * shape.x + sway) + vec3(0.0, position.y * shape.y, 0.0);
  // A touch towards the camera, so that a tongue at the car's side is not cut in half by the panel it comes from.
  p += normalize(to) * 0.12;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = `
uniform float time;
varying vec2 vUv;
varying vec2 vSeed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  return 0.5 * noise(p) + 0.25 * noise(p * 2.03 + 17.0) + 0.15 * noise(p * 4.1 + 5.0) + 0.1 * noise(p * 8.3 + 31.0);
}
void main() {
  float seed = vSeed.x, t = time * 2.2;
  vec2 p = vec2(vUv.x * 2.6 + seed, vUv.y * 2.2 - t);
  // The noise bent by noise, rising: folds and curls, not a shape that wobbles.
  vec2 bend = vec2(fbm(p * 1.1 + vec2(0.0, -t * 0.6)), fbm(p * 1.1 + vec2(4.7, -t * 0.8))) - 0.5;
  float n = fbm(p * 1.3 + bend * 2.4);
  float x = (vUv.x - 0.5) * 2.0 + bend.x * 1.5 * (0.25 + vUv.y);
  float body = max(0.0, 1.0 - abs(x) / (0.95 - 0.55 * vUv.y)) * smoothstep(0.0, 0.22, vUv.y);
  // Eaten from the top by the noise, so that pieces tear off and go out on their own; no outline anywhere.
  float f = body * 1.5 + (n - 0.5) * 2.3 - vUv.y * 1.25 + 0.12;
  f *= smoothstep(0.0, 0.25, 1.0 - abs(vUv.x - 0.5) * 2.0) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
  if (f < 0.02) discard;
  float heat = clamp(f, 0.0, 1.2) * (1.0 - vUv.y * 0.45);
  vec3 col = mix(vec3(0.22, 0.02, 0.0), vec3(0.78, 0.17, 0.01), smoothstep(0.04, 0.35, heat));
  col = mix(col, vec3(1.0, 0.48, 0.04), smoothstep(0.32, 0.66, heat));
  col = mix(col, vec3(1.0, 0.82, 0.38), smoothstep(0.66, 1.05, heat));
  float a = smoothstep(0.02, 0.55, f) * vSeed.y * 0.85;
  // Premultiplied and mostly light: what is behind shows through the thin of it.
  gl_FragColor = vec4(col * a, a * 0.5);
}`;

export class CarFire {
  constructor(scene) {
    const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.attributes.position = quad.attributes.position;
    geo.attributes.uv = quad.attributes.uv;
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.shape = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('at', this.at);
    geo.setAttribute('shape', this.shape);
    geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.n = 0;
  }

  /**
   * Alight at (x, y the road, z), heading (fx, fz), this hard (0..1). `part` of a car: 0 the whole of it, 1 and 2 the two halves of
   * a fire that is worked on in two places.
   */
  add(x, y, z, fx, fz, heat, seed, clock, part = 0) {
    const k = Math.max(0, Math.min(1, heat));
    if (k <= 0.02) return;
    const d = Math.hypot(fx, fz) || 1;
    fx /= d; fz /= d;
    const size = 0.7 + 0.75 * k;
    for (let i = 0; i < TONGUES.length && this.n < MAX; i++) {
      if (part && i % 2 !== part - 1) continue;
      const [side, along, foot, w, h] = TONGUES[i];
      // Each its own breath, so that no two rise together.
      const breath = 0.78 + 0.22 * Math.sin(clock * (5.1 + i * 0.83) + seed * 3.1 + i) + 0.12 * Math.sin(clock * 13 + seed + i * 2.2);
      const j = this.n++;
      this.at.setXYZ(j, x + fz * side + fx * along * 1.6, y + foot, z - fx * side + fz * along * 1.6);
      this.shape.setXYZW(j, w * (0.65 + 0.45 * size), h * size * breath, seed * 11 + i * 1.7, Math.min(1, 0.35 + k));
    }
  }

  /** What was added since the last one, drawn. */
  flush(clock) {
    const geo = this.mesh.geometry;
    geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) {
      this.at.needsUpdate = true;
      this.shape.needsUpdate = true;
      this.material.uniforms.time.value = clock % 1000;
    }
    this.n = 0;
  }
}
