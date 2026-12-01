import * as THREE from 'three';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  return current + shortestAngleDiff(current, target) * (1 - Math.exp(-lambda * dt));
}

/**
 * Critically damped 3D spring filter — eliminates high-frequency skeletal jitter
 * for Monster Hunter-style camera lock-on and smooth procedural secondary motion.
 */
export class CriticallyDampedSpring3 {
  public position: THREE.Vector3;
  public velocity: THREE.Vector3;
  private _temp: THREE.Vector3;

  constructor(initial?: THREE.Vector3) {
    this.position = initial ? initial.clone() : new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this._temp = new THREE.Vector3();
  }

  reset(pos: THREE.Vector3): void {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
  }

  update(target: THREE.Vector3, omega: number, dt: number): THREE.Vector3 {
    const safeDt = Math.min(dt, 0.05);
    const exp = Math.exp(-omega * safeDt);
    // delta = position - target
    this._temp.copy(this.position).sub(target);
    // tempVel = (velocity + omega * delta) * dt
    const vx = (this.velocity.x + omega * this._temp.x) * safeDt;
    const vy = (this.velocity.y + omega * this._temp.y) * safeDt;
    const vz = (this.velocity.z + omega * this._temp.z) * safeDt;

    this.velocity.x = (this.velocity.x - omega * vx) * exp;
    this.velocity.y = (this.velocity.y - omega * vy) * exp;
    this.velocity.z = (this.velocity.z - omega * vz) * exp;

    this.position.x = target.x + (this._temp.x + vx) * exp;
    this.position.y = target.y + (this._temp.y + vy) * exp;
    this.position.z = target.z + (this._temp.z + vz) * exp;

    return this.position;
  }
}

export function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2D(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return value;
}

export function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
