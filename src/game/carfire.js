/**
 * Fire on a vehicle. The buildings' and the woods' flames are tall sheets a few metres across, which on a car were a wall of orange
 * with no car in it: "It just doesn't look very good on vehicles." These are many small tongues from where a car burns (under the
 * bonnet, the windows, the roof, the wheel arches), shaped and moved by noise in the shader, the car still showing between them.
 *
 * Immediate: whoever has something alight says so each frame (`add`), then `flush` draws it. (game/emergency.js for a fire the
 * service is attending, game/burnout.js for a car just caught or a wreck not yet reported.)
 */
import * as THREE from 'three';

const MAX = 420;

/** Each tongue: across the car, along it, its foot above the road, its width, its height (m). */
const TONGUES = [
  [0.0, 0.05, 0.85, 1.15, 1.35],
  [0.45, 0.45, 0.72, 0.6, 0.85],
  [-0.5, -0.35, 0.8, 0.65, 0.95],
  [0.92, -0.2, 0.55, 0.45, 0.8],
  [-0.92, 0.25, 0.6, 0.45, 0.75],
  [0.92, 0.5, 0.15, 0.4, 0.55],
  [-0.92, -0.55, 0.15, 0.4, 0.5],
  [0.15, -0.55, 1.05, 0.55, 0.9],
  [-0.25, 0.6, 0.8, 0.55, 0.8],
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
void main() {
  float seed = vSeed.x, t = time * 2.4;
  // Two sizes of noise running up it: the body of the flame licks, the edges tear.
  float n = noise(vec2(vUv.x * 3.0 + seed, vUv.y * 2.6 - t)) * 0.65 + noise(vec2(vUv.x * 7.0 - seed, vUv.y * 6.0 - t * 2.1)) * 0.35;
  float x = (vUv.x - 0.5) * 2.0 + (n - 0.5) * 1.1 * vUv.y;
  float width = pow(max(0.0, 1.0 - vUv.y), 0.6) * 0.9 + 0.04;
  float side = 1.0 - smoothstep(0.35, 1.0, abs(x) / width);
  float up = 1.0 - smoothstep(0.2, 0.95, vUv.y + (n - 0.5) * 1.25);
  float foot = smoothstep(0.0, 0.16, vUv.y);
  float f = side * up * foot;
  if (f < 0.02) discard;
  // Hottest low in the middle: deep red at the torn edges, orange, then yellow, pale only at the heart.
  float heat = f * (1.0 - vUv.y * 0.55) * (0.65 + 0.7 * n);
  vec3 col = mix(vec3(0.45, 0.03, 0.0), vec3(0.98, 0.27, 0.01), smoothstep(0.06, 0.32, heat));
  col = mix(col, vec3(1.0, 0.68, 0.08), smoothstep(0.34, 0.68, heat));
  col = mix(col, vec3(1.0, 0.93, 0.62), smoothstep(0.72, 1.0, heat));
  float a = smoothstep(0.02, 0.4, f) * vSeed.y;
  // Premultiplied, and let some of what is behind through: it glows against night, and still shows in daylight.
  gl_FragColor = vec4(col * a, a * 0.68);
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
