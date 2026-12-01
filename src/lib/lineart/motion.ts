// Ported from motion.ts of line-art-animation
// (https://github.com/JDhruv14/line-art-animation), MIT License, Copyright (c) 2026 JDhruv14.
//
// Differences: no Math.random and no pointer input (a video has to come out the
// same on every render), so `pointerWind` became `breeze`. Springs are plain
// objects: copy one with `{ ...s }` to try a step without committing it.

export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const ease = (t: number): number => smooth(0, 1, t);

export interface Spring {
  x: number;
  v: number;
  step(target: number, dt: number): number;
}

/**
 * Damped spring toward a moving target. Use for anything attached to a moving body:
 * sleeves, bags, a scarf, arms swinging opposite the legs.
 */
export function spring(stiffness = 40, damping = 6, x = 0): Spring {
  return {
    x,
    v: 0,
    step(target, dt) {
      this.v += (stiffness * (target - this.x) - damping * this.v) * dt;
      this.x += this.v * dt;
      return this.x;
    },
  };
}

export interface Pendulum {
  a: number;
  v: number;
  step(force: number, dt: number): number;
}

/** Pendulum (angle in radians) for hanging things: `force` is this step's push (wind, the carrier's acceleration). */
export function pendulum(stiffness = 10, damping = 1.1, a = 0): Pendulum {
  return {
    a,
    v: 0,
    step(force, dt) {
      this.v += (-this.a * stiffness + force - this.v * damping) * dt;
      this.a += this.v * dt;
      return this.a;
    },
  };
}

export interface Wind {
  aim: number;
  value: number;
  /** Call once per 1/60 s step. */
  step(t: number): number;
}

/** A slow breeze around `base` (the original adds pointer gusts on top). */
export function breeze(base = 0.3): Wind {
  return {
    aim: base,
    value: base,
    step(t) {
      this.aim = lerp(this.aim, base + 0.25 * Math.sin(t * 0.21) + 0.15 * Math.sin(t * 0.67), 0.012);
      this.value = lerp(this.value, this.aim, 0.05);
      return this.value;
    },
  };
}
