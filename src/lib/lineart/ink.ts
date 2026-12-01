// Canvas port of ink.ts from line-art-animation
// (https://github.com/JDhruv14/line-art-animation), MIT License, Copyright (c) 2026 JDhruv14.
//
// The original keeps SVG nodes and updates their `d` every frame. Scenara draws
// every frame on a canvas, so the same primitives are immediate-mode here: call
// them back to front. Path data uses the same strings (M, L, Q, Z and relative l).
//
// Conventions (unchanged)
//  - A figure is drawn in its own space: ~95 units tall, feet on y = 120, facing +x,
//    standing on x = 40. `figureFrame()` places it in the scene.
//  - The scene is in "card units"; Ink.u is canvas px per card unit.
//  - The SVG wobble filter (feTurbulence + feDisplacementMap) is replaced by
//    displacing path points with a fixed noise field in scene space, so lines read
//    as ink and boil slightly as a figure moves, as they do under the filter.

export type Vec = [number, number];
export type Pt = readonly number[];

export const PAPER = "#fdfcf8";
export const INK_DAY = "#1c1c1c";
/** Pen width in figure units: about 1.4 % of a 95-unit figure. */
export const PEN = 1.35;

export const f = (n: number): string => n.toFixed(2);
export const pt = (p: Pt): string => `${f(p[0])} ${f(p[1])}`;

export interface Ink {
  ctx: CanvasRenderingContext2D;
  ink: string;
  paper: string;
  /** Canvas px per scene unit. */
  u: number;
  /** Line wobble amplitude in scene units (0 = clean vector lines). */
  wobble: number;
}

/** Maps local (figure or prop) coordinates to scene units. */
export interface Frame {
  map(p: Pt): Vec;
  /** Scene units per local unit (pen widths scale with it). */
  s: number;
}

export const SCENE: Frame = { map: (p) => [p[0], p[1]], s: 1 };

/** A figure whose local (40, 120) lands on scene (x, y); dir mirrors it, s scales it. */
export const figureFrame = (x: number, y: number, dir: 1 | -1 = 1, s = 0.5): Frame => ({
  map: (p) => [x + dir * s * (p[0] - 40), y + s * (p[1] - 120)],
  s,
});

/** The same frame with local coordinates first rotated by `deg` around `pivot` (things that hang from a hand). */
export function rotated(frame: Frame, deg: number, pivot: Pt): Frame {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    s: frame.s,
    map: (p) => {
      const dx = p[0] - pivot[0];
      const dy = p[1] - pivot[1];
      return frame.map([pivot[0] + dx * c - dy * s, pivot[1] + dx * s + dy * c]);
    },
  };
}

// ---------- path data ----------

interface Sub {
  pts: Vec[];
  closed: boolean;
}

const cache = new Map<string, Sub[]>();

/** Parses the path subset the library writes (M, L, Q, Z, relative l) into polylines; curves are sampled. */
function parse(d: string): Sub[] {
  const hit = cache.get(d);
  if (hit) return hit;
  const subs: Sub[] = [];
  const tokens = d.match(/[MLQZlz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let cur: Sub | null = null;
  let cmd = "";
  let i = 0;
  let pos: Vec = [0, 0];
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const t = tokens[i];
    if (/[MLQZlz]/.test(t)) {
      cmd = t;
      i++;
      if (cmd === "Z" || cmd === "z") {
        if (cur) cur.closed = true;
        continue;
      }
    }
    if (cmd === "M") {
      pos = [num(), num()];
      cur = { pts: [pos], closed: false };
      subs.push(cur);
      cmd = "L"; // further pairs after M are line-tos
    } else if (cmd === "L" || cmd === "l") {
      const x = num();
      const y = num();
      pos = cmd === "l" ? [pos[0] + x, pos[1] + y] : [x, y];
      cur?.pts.push(pos);
    } else if (cmd === "Q") {
      const c: Vec = [num(), num()];
      const e: Vec = [num(), num()];
      const a = pos;
      const n = Math.max(4, Math.min(24, Math.ceil((Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(e[0] - c[0], e[1] - c[1])) / 1.5)));
      for (let k = 1; k <= n; k++) {
        const v = k / n;
        const w = 1 - v;
        cur?.pts.push([w * w * a[0] + 2 * w * v * c[0] + v * v * e[0], w * w * a[1] + 2 * w * v * c[1] + v * v * e[1]]);
      }
      pos = e;
    } else {
      i++; // unknown token: skip
    }
  }
  if (cache.size > 4000) cache.clear();
  cache.set(d, subs);
  return subs;
}

// ---------- wobble ----------

const hash = (x: number, y: number, k: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** Smooth value noise in -1..1; k selects an independent channel. */
function noise(x: number, y: number, k: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, k);
  const b = hash(xi + 1, yi, k);
  const c = hash(xi, yi + 1, k);
  const e = hash(xi + 1, yi + 1, k);
  return (a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy) * 2 - 1;
}

const FREQ = 0.6; // matches the filter's baseFrequency, per scene unit
const STEP = 0.6; // scene units between displaced points on straight runs

function trace(k: Ink, frame: Frame, subs: Sub[]): void {
  const { ctx, u, wobble } = k;
  ctx.beginPath();
  for (const sub of subs) {
    let prev: Vec | null = null;
    let first = true;
    const emit = (p: Vec) => {
      const x = p[0] + (wobble ? noise(p[0] * FREQ, p[1] * FREQ, 1) * wobble : 0);
      const y = p[1] + (wobble ? noise(p[0] * FREQ, p[1] * FREQ, 2) * wobble : 0);
      if (first) ctx.moveTo(x * u, y * u);
      else ctx.lineTo(x * u, y * u);
      first = false;
    };
    for (const local of sub.pts) {
      const p = frame.map(local);
      if (prev && wobble) {
        // Long straight runs get intermediate points, or they would stay ruler-straight.
        const n = Math.min(400, Math.floor(Math.hypot(p[0] - prev[0], p[1] - prev[1]) / STEP));
        for (let j = 1; j < n; j++) emit([prev[0] + ((p[0] - prev[0]) * j) / n, prev[1] + ((p[1] - prev[1]) * j) / n]);
      }
      emit(p);
      prev = p;
    }
    if (sub.closed) ctx.closePath();
  }
}

function stroke(k: Ink, frame: Frame, w: number, colour = k.ink): void {
  const { ctx } = k;
  ctx.strokeStyle = colour;
  ctx.lineWidth = w * frame.s * k.u;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}

// ---------- primitives ----------

/** Open pen stroke. */
export function pen(k: Ink, frame: Frame, d: string, w = PEN): void {
  trace(k, frame, parse(d));
  stroke(k, frame, w);
}

/** Closed outline filled with paper: hides what is behind it (coats, heads, walls). */
export function shape(k: Ink, frame: Frame, d: string, w = PEN): void {
  trace(k, frame, parse(d));
  k.ctx.fillStyle = k.paper;
  k.ctx.fill();
  stroke(k, frame, w);
}

/** Solid ink: shoes, hats, small dark details. */
export function blot(k: Ink, frame: Frame, d: string): void {
  trace(k, frame, parse(d));
  k.ctx.fillStyle = k.ink;
  k.ctx.fill();
}

/** Closed outline with a flat colour fill (clothes, props). */
export function paint(k: Ink, frame: Frame, d: string, colour: string, w = PEN): void {
  trace(k, frame, parse(d));
  k.ctx.fillStyle = colour;
  k.ctx.fill();
  stroke(k, frame, w);
}

/** Paper-filled ellipse with a pen outline (heads). */
export function oval(k: Ink, frame: Frame, c: Pt, rx: number, ry: number, w = PEN): void {
  const pts: Vec[] = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    pts.push([c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a)]);
  }
  trace(k, frame, [{ pts, closed: true }]);
  k.ctx.fillStyle = k.paper;
  k.ctx.fill();
  stroke(k, frame, w);
}

/**
 * A limb drawn as two separate pen lines either side of a soft curve through the
 * joints, open at the ends, paper between them. This open double stroke is the
 * single most recognisable trait of the style: never draw limbs as closed tubes.
 * joints: [start, end] or [start, bend, end]. endGap: how far each line stops short at the far end.
 * fill: paper by default; pass a colour for solid trousers or sleeves.
 */
export function limb(k: Ink, frame: Frame, joints: readonly Pt[], width: number, endGap: readonly [number, number] = [0.4, 0.9], w = PEN, fill?: string): void {
  const half = (width - w) / 2;
  const s = joints[0];
  const e = joints[joints.length - 1];
  let c: Vec = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2];
  if (joints.length === 3) {
    const m = joints[1];
    c = [m[0] + 0.55 * (m[0] - c[0]), m[1] + 0.55 * (m[1] - c[1])];
  }
  const P: Vec[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const v = 1 - t;
    P.push([v * v * s[0] + 2 * v * t * c[0] + t * t * e[0], v * v * s[1] + 2 * v * t * c[1] + t * t * e[1]]);
  }
  const side = (sgn: number): Vec[] =>
    P.map((p, i) => {
      const q = P[Math.min(P.length - 1, i + 1)];
      const o = P[Math.max(0, i - 1)];
      const dx = q[0] - o[0];
      const dy = q[1] - o[1];
      const l = Math.hypot(dx, dy) || 1;
      return [p[0] - (dy / l) * half * sgn, p[1] + (dx / l) * half * sgn];
    });
  const L = side(1);
  const R = side(-1);
  trace(k, frame, [{ pts: [...L, ...R.slice().reverse()], closed: true }]);
  k.ctx.fillStyle = fill ?? k.paper;
  k.ctx.fill();
  const cut = (arr: Vec[], gap: number) => arr.slice(0, arr.length - Math.round(gap * 2));
  trace(k, frame, [
    { pts: cut(L, endGap[0]), closed: false },
    { pts: cut(R, endGap[1]), closed: false },
  ]);
  stroke(k, frame, w);
}

/** Shoe: a fat ink wedge at the ankle, pitched by `toe` degrees (toe down positive). */
export function shoe(k: Ink, frame: Frame, ankle: Pt, toe = 0): void {
  const r = (toe * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const S = (x: number, y: number): Vec => [ankle[0] + x * c - y * s, ankle[1] + x * s + y * c];
  blot(k, frame, `M${pt(S(-1.6, -0.6))} L${pt(S(4.6, -0.2))} Q${pt(S(6.6, 0.4))} ${pt(S(5.6, 1.6))} L${pt(S(-1.4, 1.5))} Q${pt(S(-2.2, 0.5))} ${pt(S(-1.6, -0.6))}Z`);
}
