// Line-art scenes: a JSON spec (lineart-spec.ts) drawn by fixed app code with
// the ink/gait/motion library in lib/lineart (ported from the line-art-animation
// skill). The model never writes drawing code; it only fills in the spec.
//
// Layout: the frame is 480 card units wide. Figures and props are drawn in world
// units (figure space: an adult is ~95 tall) scaled by the shot.
//
// Time: springs and gaits are integrated in fixed 1/60 s steps from the start of
// the scene, so a frame depends only on its time. Rendering forwards (playback,
// export) continues from the previous frame; seeking backwards re-runs the steps.

import type { Scene } from "../types";
import { registerExternalRenderer, type ElementBox, type ExternalRenderer, type FrameImage } from "./renderer";
import { blot, f, figureFrame, limb, oval, paint, pen, pt, rotated, SCENE, shape, shoe, PEN, type Frame, type Ink, type Pt, type Vec } from "./lineart/ink";
import { gait, type Gait } from "./lineart/gait";
import { breeze, clamp, ease, lerp, pendulum, spring, type Pendulum, type Spring, type Wind } from "./lineart/motion";
import { mix, nightTint, palette, rgb, toRGB, type Palette, type RGB } from "./lineart/daynight";
import { cleanLineartSpec, SHOT_SCALE, type ActionKind, type LineartFigure, type LineartProp, type LineartSpec } from "./lineart-spec";
import { FONT } from "./renderer";

const CARD_W = 480;
const DT = 1 / 60;
const TAU: Record<LineartSpec["time"], number> = { day: 0.5, sunset: 0.735, night: 0.9 };
const WARM: RGB = [255, 214, 140];

function specOf(scene: Scene): LineartSpec | null {
  if (scene.lineart?.spec === undefined) return null;
  try {
    return cleanLineartSpec(scene.lineart.spec);
  } catch {
    return null;
  }
}

/** Deterministic 0..1 values for a prop's small variations. */
function seeded(key: string): () => number {
  let s = 2166136261;
  for (let i = 0; i < key.length; i++) s = Math.imul(s ^ key.charCodeAt(i), 16777619);
  s = (Math.abs(s) % 2147483646) + 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

// ---------- figure builds ----------

interface Build {
  gait: Gait;
  /** Hip to shoulder. */
  torso: number;
  /** Vertical and horizontal proportions relative to the adult. */
  k: number;
  kw: number;
  head: [number, number];
  upper: number;
  fore: number;
  legW: number;
  armW: number;
  /** Peak arm swing, degrees. */
  swing: number;
  /** Forward lean of the upper body, degrees. */
  lean: number;
  /** How far the forearm is bent forward at the elbow, radians (runners carry their arms bent). */
  elbow: number;
  /** Arm spring stiffness and damping: a run needs arms that keep up with the legs. */
  arm: [number, number];
}

const CHILD_LEGS = { thigh: 13, shin: 13 };

function buildOf(w: LineartFigure): Build {
  const child = w.age === "child";
  const run = w.move === "run";
  const g = child
    ? run
      ? gait({ kind: "run" })
      : gait({ kind: "walk", ...CHILD_LEGS, period: 0.7, stride: 15, lift: 2.6, ankleY: 118.4, toe: 3 })
    : run
      ? gait({ kind: "run", thigh: 23, shin: 23, period: 0.64, stride: 26, lift: 13, heelKick: 5, toe: 4.2 })
      : gait({ kind: w.outfit === "dress" ? "shuffle" : "walk", ...(w.outfit === "dress" ? { ankleY: 118.4, stride: 21 } : {}) });
  return child
    ? { gait: g, torso: 21, k: 0.66, kw: 0.8, head: [4.3, 5], upper: 10.5, fore: 10, legW: 3.6, armW: 3, swing: run ? 34 : 18, lean: run ? 9 : 0, elbow: run ? 1.3 : 0.2, arm: run ? [260, 18] : [60, 9] }
    : { gait: g, torso: 32.2, k: 1, kw: 1, head: [3.6, 4.6], upper: 17, fore: 16, legW: 4.2, armW: 3.6, swing: run ? 38 : 16, lean: run ? 8 : 0, elbow: run ? 1.4 : 0.2, arm: run ? [220, 16] : [60, 9] };
}

// ---------- simulation ----------

interface Sim {
  t: number;
  phase: number;
  x: number;
  /** Index of the next action to start, the running one and its clock. */
  next: number;
  act: ActionKind | null;
  actT: number;
  actLen: number;
  /** 0..1 how far into the gesture pose (hand up), and how stopped. */
  reach: number;
  halt: number;
  go: number;
  arms: [Spring, Spring];
  bag: Pendulum;
  tail: Spring;
  farA: number;
  nearA: number;
  bagA: number;
  flow: number;
}

interface SceneSim {
  key: string;
  /** Whole 1/60 s steps taken. */
  n: number;
  wind: Wind;
  figs: Sim[];
  builds: Build[];
}

const newSim = (w: LineartFigure, b: Build): Sim => ({ t: 0, phase: 0, x: w.x, next: 0, act: null, actT: 0, actLen: 0, reach: 0, halt: 0, go: w.move === "stand" ? 0 : 1, arms: [spring(b.arm[0], b.arm[1]), spring(b.arm[0], b.arm[1])], bag: pendulum(14, 1.8), tail: spring(30, 4), farA: 0, nearA: 0, bagA: 0, flow: 0 });
const copySim = (s: Sim): Sim => ({ ...s, arms: [{ ...s.arms[0] }, { ...s.arms[1] }], bag: { ...s.bag }, tail: { ...s.tail } });

const IN = 0.4;
const OUT = 0.4;

function stepFigure(s: Sim, w: LineartFigure, b: Build, scale: number, wind: number, dt: number): void {
  s.t += dt;
  // Gestures: slow to a stop, do it, walk on.
  const a = w.actions[s.next];
  if (!s.act && a && s.t >= a.at) {
    s.act = a.do;
    s.actT = 0;
    s.actLen = a.do === "tip" ? 1.6 : a.do === "wave" ? 2.4 : IN + (a.for ?? 2) + OUT;
    s.next++;
  }
  let amount = 0;
  if (s.act) {
    s.actT += dt;
    const hold = s.actLen - OUT;
    amount = s.act === "tip" ? (s.actT < 0.35 ? ease(s.actT / 0.35) : s.actT < 1.2 ? 1 : 1 - ease((s.actT - 1.2) / 0.4)) : s.actT < IN ? ease(s.actT / IN) : s.actT < hold ? 1 : 1 - ease((s.actT - hold) / OUT);
    if (s.actT >= s.actLen) {
      s.act = null;
      amount = 0;
    }
  }
  s.reach = s.act === "pause" ? 0 : amount;
  s.halt = amount;
  const moving = w.move === "stand" ? 0 : 1;
  s.go = moving * (1 - amount * (s.act === "tip" ? 0.85 : 1));
  s.phase += (dt / b.gait.period) * s.go;
  // Exactly the gait's speed, or the planted foot slides.
  s.x += w.dir * b.gait.speed * scale * dt * s.go;

  const p = b.gait.pose(s.phase, s.go);
  // Arms swing opposite the legs, through springs so they lag and settle.
  const legSwing = clamp((p.feet[0].ankle[0] - 40) / (b.gait.stride / 2), -1.2, 1.2);
  s.farA = (s.arms[0].step(-legSwing * b.swing * s.go, dt) * Math.PI) / 180;
  s.nearA = (s.arms[1].step(legSwing * (b.swing - 2) * s.go, dt) * Math.PI) / 180;
  // The wind is a scene direction; the figure's own space is mirrored when it walks left.
  const local = wind * w.dir;
  s.flow = s.tail.step(-6 * (0.35 + 0.65 * s.go) - b.gait.speed * 0.08 * s.go - local * 5 + Math.sin(s.t * 9) * 0.8, dt);
  const accel = Math.cos(2 * Math.PI * s.phase * 2) * 1.6 * s.go;
  s.bagA = s.bag.step(-accel - local * 0.3, dt);
}

const sims = new Map<string, SceneSim>();

/** State of every figure at `local` seconds: whole steps are kept for the next frame, the remainder is a trial step. */
function simAt(sceneId: string, spec: LineartSpec, local: number): { figs: Sim[]; builds: Build[]; wind: number } {
  const key = JSON.stringify(spec.figures) + spec.shot;
  const n = Math.max(0, Math.floor(local / DT + 1e-6));
  let e = sims.get(sceneId);
  if (!e || e.key !== key || e.n > n) {
    const builds = spec.figures.map(buildOf);
    e = { key, n: 0, wind: breeze(0.2), figs: spec.figures.map((w, i) => newSim(w, builds[i])), builds };
    sims.set(sceneId, e);
  }
  const scale = SHOT_SCALE[spec.shot];
  while (e.n < n) {
    e.n++;
    const wind = e.wind.step(e.n * DT);
    e.figs.forEach((s, i) => stepFigure(s, spec.figures[i], e!.builds[i], scale, wind, DT));
  }
  const rest = local - n * DT;
  if (rest < 1e-5) return { figs: e.figs, builds: e.builds, wind: e.wind.value };
  const windTrial = { ...e.wind };
  const wind = windTrial.step(local);
  const figs = e.figs.map(copySim);
  figs.forEach((s, i) => stepFigure(s, spec.figures[i], e!.builds[i], scale, wind, rest));
  return { figs, builds: e.builds, wind };
}

// ---------- layout ----------

interface Layout {
  u: number;
  ground: number;
  scale: number;
}

/** Ground line at about 73 % of the frame height (the original card: 196 of 240 units at 2:1), above the subtitle band. */
function layout(W: number, H: number, spec: LineartSpec): Layout {
  const u = W / CARD_W;
  return { u, ground: Math.round((H / u) * 0.726), scale: SHOT_SCALE[spec.shot] };
}

/** A prop's frame: local (0, 0) is its centre on the ground, y is negative upwards, in world units. */
const propFrame = (x: number, ground: number, s: number): Frame => ({ map: (p) => [x + s * p[0], ground + s * p[1]], s });

const lerpP = (a: Pt, b: Pt, t: number): Vec => {
  t = clamp(t, 0, 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
};

// ---------- figures ----------

/** A figure back to front, in figure space (feet on y = 120, hip above x = 40). */
function drawFigure(k: Ink, base: Frame, w: LineartFigure, b: Build, s: Sim, P: Palette): void {
  const p = b.gait.pose(s.phase, s.go);
  const tint = (c: string) => nightTint(c, P);
  const accent = tint(w.accent);
  const still = 1 - s.go;
  // Idle life: a standing figure breathes.
  const breath = still * 0.35 * Math.sin(s.t * 1.9);
  const hipY = p.hip[1];
  const { k: K, kw, torso } = b;
  // The upper body leans into a run.
  const fr = b.lean ? rotated(base, b.lean * s.go, [40, hipY]) : base;
  const sh: Vec = [41, hipY - torso + breath];
  const hc: Vec = [sh[0] + 1.6 * kw, sh[1] - 9.4 * (0.6 + 0.4 * K) - (b.head[1] - 4.6)];
  const Y = (dy: number) => sh[1] + dy * K;
  const X = (dx: number) => 40 + dx * kw;
  const tipping = s.act === "tip";
  const lift = tipping ? s.reach * 5 : 0;
  const shF: Vec = [sh[0] - 1 * kw, sh[1] + 2 * K];
  const shN: Vec = [sh[0] + 1.6 * kw, sh[1] + 2.4 * K];
  const front = p.feet[p.front];
  const back = p.feet[1 - p.front];
  const trousers = w.outfit === "shirt" ? rgb(P.ink) : undefined;
  const sleeve = w.outfit === "coat" ? undefined : accent;

  // far arm
  const bend = lerp(0.2, b.elbow, s.go);
  const elbF: Vec = [shF[0] + b.upper * Math.sin(s.farA), shF[1] + b.upper * Math.cos(s.farA)];
  limb(k, fr, [shF, elbF, [elbF[0] + b.fore * Math.sin(s.farA + bend + 0.05), elbF[1] + b.fore * Math.cos(s.farA + bend + 0.05)]], b.armW, [0.2, 0.5], PEN, sleeve);

  // legs: the leading leg is drawn on top
  for (const fo of [back, front]) {
    limb(k, base, [p.hip, fo.knee, fo.ankle], b.legW, [0.3, 0.8], PEN, trousers);
    shoe(k, base, fo.ankle, fo.pitch);
  }

  // clothes are drawn around the skeleton, so the cloth opens and closes with the stride
  const collar = `M${f(sh[0] - 6 * kw)} ${f(sh[1] + 1)} Q${f(sh[0] - 1 * kw)} ${f(sh[1] - 2.4)} ${f(sh[0] + 5 * kw)} ${f(sh[1] + 1)}`;
  if (w.outfit === "coat") {
    const hemY = 120 - 28 * K;
    const WY = Y(29);
    const fx = Math.max(front.knee[0] + 2.4, X(6.4));
    shape(k, fr, `${collar} L${f(fx - 0.6)} ${f(WY)} Q${f(fx)} ${f((WY + hemY) / 2 + 1)} ${f(Math.max(fx, front.ankle[0] - 4))} ${f(hemY)} L${f(X(-9.4))} ${f(hemY + 1)} L${f(X(-6.8))} ${f(WY)}Z`);
    pen(k, fr, `M${f(sh[0] + 2.6 * kw)} ${f(Y(4))} L${f(sh[0] + 3.8 * kw)} ${f(Y(25))}`, PEN * 0.6);
  } else if (w.outfit === "shirt") {
    const HY = hipY + 2.4;
    paint(k, fr, `${collar} L${f(X(6))} ${f(HY - 1)} Q${f(40)} ${f(HY + 1.8)} ${f(X(-6.4))} ${f(HY)} Q${f(X(-7.4))} ${f((sh[1] + HY) / 2)} ${f(sh[0] - 6 * kw)} ${f(sh[1] + 1)}Z`, accent);
  } else {
    // dress: fitted to the waist, then an A-line skirt pushed out by the forward knee and back by the trailing one
    const hemY = 120 - 22 * K;
    const WY = Y(19);
    const fx = Math.max(front.knee[0] + 3, X(7.5));
    const bx = Math.min(back.knee[0] - 3.6, X(-9));
    paint(k, fr, `${collar} L${f(X(4.6))} ${f(WY)} Q${f(fx - 0.5)} ${f((WY + hemY) / 2)} ${f(fx + 1.2)} ${f(hemY)} Q${f((fx + bx) / 2)} ${f(hemY + 1.6)} ${f(bx)} ${f(hemY + 0.4)} Q${f(bx + 2.4)} ${f((WY + hemY) / 2)} ${f(X(-5))} ${f(WY)} Q${f(X(-6.6))} ${f((sh[1] + WY) / 2)} ${f(sh[0] - 6 * kw)} ${f(sh[1] + 1)}Z`, accent);
    pen(k, fr, `M${f(X(-5))} ${f(WY)} Q${f(40)} ${f(WY + 1.2)} ${f(X(4.6))} ${f(WY)}`, PEN * 0.6);
  }

  // head and what is on it; H() places hat points around the head centre
  const hk = b.head[0] / 3.6;
  const H = (dx: number, dy: number, up = 0): string => `${f(hc[0] + dx * hk)} ${f(hc[1] + dy * hk - up)}`;
  if (w.outfit === "coat") {
    // scarf tail streaming behind (drawn before the head, the knot after it)
    paint(k, fr, `M${H(-3.6, 6)} Q${f(hc[0] - 6 + s.flow * 0.4)} ${f(hc[1] + 9)} ${f(hc[0] - 4 + s.flow)} ${f(hc[1] + 16 + s.flow * 0.2)} L${f(hc[0] - 1 + s.flow * 0.9)} ${f(hc[1] + 16.6 + s.flow * 0.2)} Q${f(hc[0] - 3 + s.flow * 0.3)} ${f(hc[1] + 10)} ${H(-0.8, 7.4)}Z`, accent, PEN * 0.8);
  }
  limb(k, fr, [[hc[0] - 0.6, hc[1] + b.head[1] - 0.6], [sh[0] + 0.4, sh[1] + 0.6]], 3, [0, 0], PEN * 0.8);
  oval(k, fr, hc, b.head[0], b.head[1]);
  if (w.hat === "bowler") {
    blot(k, fr, `M${H(-6.4, -3.6, lift)} L${H(6.6, -3.6, lift)} Q${H(4.4, -5, lift)} ${H(4, -8, lift)} Q${H(0, -11, lift)} ${H(-3.8, -8, lift)} Q${H(-4.2, -5, lift)} ${H(-6.4, -3.6, lift)}Z`);
  } else if (w.hat === "cap") {
    blot(k, fr, `M${H(-4.3, -2.4, lift)} Q${H(-4.6, -7.4, lift)} ${H(0.2, -7.6, lift)} Q${H(4.2, -7.2, lift)} ${H(4.6, -3.4, lift)} L${H(9, -2.6, lift)} Q${H(9.2, -1.4, lift)} ${H(8, -1.4, lift)} L${H(-4.3, -2.4, lift)}Z`);
  } else if (w.hat === "straw") {
    const straw = tint("#e6d29a");
    paint(k, fr, `M${H(-4.6, -3.2, lift)} Q${H(-4.8, -9.2, lift)} ${H(0, -9.4, lift)} Q${H(4.8, -9.2, lift)} ${H(4.8, -3, lift)}Z`, straw, PEN * 0.8);
    paint(k, fr, `M${H(-10, -2.6, lift)} Q${H(0, -5.6, lift)} ${H(10.6, -2.2, lift)} Q${H(0, -0.8, lift)} ${H(-10, -2.6, lift)}Z`, straw, PEN * 0.8);
    pen(k, fr, `M${H(-4.5, -4.6, lift)} Q${H(0, -5.8, lift)} ${H(4.7, -4.4, lift)}`, PEN * 1.1);
  } else {
    // hair: a cap of ink over the crown and the back of the head; a bun behind
    blot(k, fr, `M${H(3.3, -3)} Q${H(2.2, -5.6)} ${H(-0.6, -5.5)} Q${H(-4.9, -5)} ${H(-4.3, 1)} Q${H(-2.8, -2.2)} ${H(3.3, -3)}Z`);
    if (w.hat === "bun") {
      const c: Vec = [hc[0] - 4.4 * hk, hc[1] - 3.6 * hk];
      blot(k, fr, `M${f(c[0] - 2.3)} ${f(c[1])} Q${f(c[0] - 2.3)} ${f(c[1] - 2.3)} ${f(c[0])} ${f(c[1] - 2.3)} Q${f(c[0] + 2.3)} ${f(c[1] - 2.3)} ${f(c[0] + 2.3)} ${f(c[1])} Q${f(c[0] + 2.3)} ${f(c[1] + 2.3)} ${f(c[0])} ${f(c[1] + 2.3)} Q${f(c[0] - 2.3)} ${f(c[1] + 2.3)} ${f(c[0] - 2.3)} ${f(c[1])}Z`);
    }
  }
  if (w.outfit === "coat") {
    paint(k, fr, `M${H(-4.6, 4.6)} Q${H(0, 8.4)} ${H(4, 4.8)} L${H(4.4, 7.6)} Q${H(0, 11)} ${H(-4.8, 7.4)}Z`, accent, PEN * 0.8);
  }

  // near arm: swings, or goes up to the hat brim (tip) or above the head (wave)
  const swingElb: Vec = [shN[0] + b.upper * Math.sin(s.nearA), shN[1] + b.upper * Math.cos(s.nearA)];
  const swingHand: Vec = [swingElb[0] + b.fore * Math.sin(s.nearA + bend - 0.1), swingElb[1] + b.fore * Math.cos(s.nearA + bend - 0.1)];
  let hand = swingHand;
  if (s.reach > 0.01) {
    // A wave is three keyed swings of the forearm, eased, not a free-running sine.
    const beat = s.act === "wave" ? Math.sin(clamp((s.actT - IN) / (s.actLen - IN - OUT), 0, 1) * Math.PI * 6) * ease(clamp((s.actT - IN) / 0.2, 0, 1)) : 0;
    const target: Vec = tipping ? [hc[0] + 4 * hk, hc[1] - 4 * hk - lift] : [hc[0] + (9 + 3.4 * beat) * kw, hc[1] - 5 * K - Math.abs(beat) * 0.8];
    const mid = lerpP(shN, target, 0.5);
    const elb: Vec = tipping ? [mid[0] + 7 * kw * s.reach, mid[1] + 3] : [shN[0] + b.upper * 0.82, shN[1] + b.upper * 0.3];
    hand = lerpP(swingHand, target, s.reach);
    limb(k, fr, [shN, lerpP(swingElb, elb, s.reach), hand], b.armW, [0.2, 0.4], PEN, sleeve);
  } else {
    limb(k, fr, [shN, swingElb, swingHand], b.armW, [0.2, 0.4], PEN, sleeve);
  }

  // what the near hand carries hangs from it (and stays at the figure's side while that hand gestures)
  const ch: Vec = s.reach > 0.01 ? lerpP(swingHand, [shN[0] + 6 * kw, shN[1] + b.upper + b.fore + 1], s.reach) : hand;
  if (w.carry === "briefcase") {
    const hung = rotated(fr, s.bagA * 57.3, ch);
    paint(k, hung, `M${f(ch[0] - 8 * kw)} ${f(ch[1] + 2.4)} L${f(ch[0] + 8 * kw)} ${f(ch[1] + 2.4)} L${f(ch[0] + 8 * kw)} ${f(ch[1] + 2.4 + 10.6 * kw)} L${f(ch[0] - 8 * kw)} ${f(ch[1] + 2.4 + 10.6 * kw)}Z`, tint("#6b4a32"), PEN * 0.8);
    pen(k, hung, `M${f(ch[0] - 2.4)} ${f(ch[1] + 2.4)} Q${pt(ch)} ${f(ch[0] + 2.4)} ${f(ch[1] + 2.4)}`, PEN * 0.7);
  } else if (w.carry === "bag") {
    const hung = rotated(fr, s.bagA * 70, ch);
    const t = 6 * kw;
    pen(k, hung, `M${f(ch[0] - t * 0.55)} ${f(ch[1] + 6)} Q${f(ch[0] - 0.6)} ${f(ch[1] - 1.4)} ${pt(ch)} Q${f(ch[0] + 0.6)} ${f(ch[1] - 1.4)} ${f(ch[0] + t * 0.55)} ${f(ch[1] + 6)}`, PEN * 0.7);
    paint(k, hung, `M${f(ch[0] - t)} ${f(ch[1] + 6)} L${f(ch[0] + t)} ${f(ch[1] + 6)} Q${f(ch[0] + t + 1.4)} ${f(ch[1] + 6 + 6 * kw)} ${f(ch[0] + t + 0.8)} ${f(ch[1] + 6 + 12 * kw)} L${f(ch[0] - t - 0.8)} ${f(ch[1] + 6 + 12 * kw)} Q${f(ch[0] - t - 1.4)} ${f(ch[1] + 6 + 6 * kw)} ${f(ch[0] - t)} ${f(ch[1] + 6)}Z`, tint("#d9c7a3"), PEN * 0.8);
  } else if (w.carry === "balloon") {
    // The balloon trails behind on its string, the way the scarf does.
    const top: Vec = [ch[0] - 3 + s.flow * 1.3, ch[1] - 40 * (0.7 + 0.3 * K) + Math.abs(s.flow) * 0.25];
    pen(k, fr, `M${pt(ch)} Q${f(ch[0] + 1.5)} ${f((ch[1] + top[1]) / 2)} ${f(top[0])} ${f(top[1] + 8.6)}`, PEN * 0.45);
    const r = 6.4;
    paint(k, fr, `M${f(top[0])} ${f(top[1] + 8)} Q${f(top[0] - r * 1.25)} ${f(top[1] + 3)} ${f(top[0] - r)} ${f(top[1] - 2.4)} Q${f(top[0] - r * 0.7)} ${f(top[1] - 8.4)} ${f(top[0])} ${f(top[1] - 8.4)} Q${f(top[0] + r * 0.7)} ${f(top[1] - 8.4)} ${f(top[0] + r)} ${f(top[1] - 2.4)} Q${f(top[0] + r * 1.25)} ${f(top[1] + 3)} ${f(top[0])} ${f(top[1] + 8)}Z`, accent, PEN * 0.8);
    blot(k, fr, `M${f(top[0] - 1.1)} ${f(top[1] + 9.4)} L${f(top[0])} ${f(top[1] + 7.6)} L${f(top[0] + 1.1)} ${f(top[1] + 9.4)}Z`);
  }
}

// ---------- props ----------

/** World-unit extent of each prop: [left, right, height]. */
const PROP_BOX: Record<LineartProp["type"], [number, number, number]> = {
  lamp: [-12, 12, 150],
  tree: [-46, 46, 170],
  bench: [-32, 32, 42],
  fence: [-45, 45, 32],
  house: [-86, 86, 182],
  shop: [-88, 88, 168],
};

interface Light {
  /** Scene units. */
  at: Vec;
  r: number;
  power: number;
}

function drawLamp(k: Ink, fr: Frame, P: Palette, lights: Light[]): void {
  shape(k, fr, "M-3.4 0 L-1.8 -128 L1.8 -128 L3.4 0Z", 1);
  pen(k, fr, "M-5.4 0 L5.4 0 M-4.4 -6 L4.4 -6", 1);
  const lit = clamp((P.lamp - 0.35) / 0.3, 0, 1);
  const pane = rgb(mix(P.paper, WARM, lit));
  paint(k, fr, "M-8.6 -128 L8.6 -128 L6.2 -142 L-6.2 -142Z", pane, 1);
  pen(k, fr, "M-5 -135 L5 -135 M0 -142 L0 -148 M-9.6 -128 L9.6 -128", 0.7);
  if (lit > 0) lights.push({ at: fr.map([0, -134]), r: 90 * fr.s, power: lit * 0.75 });
}

function drawTree(k: Ink, fr: Frame, id: string, wind: number): void {
  const rnd = seeded(id);
  const lean = (rnd() - 0.5) * 8;
  const sway = wind * 1.6;
  // trunk: two pen lines that do not meet, like a limb
  limb(k, fr, [[0, 0], [lean * 0.4, -44], [lean + sway * 0.4, -86]], 9, [0, 0], 1.2);
  pen(k, fr, `M${f(lean * 0.5 - 1)} -52 Q${f(lean - 9)} -66 ${f(lean - 16 + sway * 0.5)} -84 M${f(lean * 0.5 + 2)} -60 Q${f(lean + 9)} -72 ${f(lean + 15 + sway * 0.5)} -88`, 1);
  // canopy: a scalloped outline, each lobe a little different
  const cx = lean + sway;
  const cy = -118;
  const n = 11;
  const pts: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    pts.push([cx + Math.cos(a) * (40 + rnd() * 8) + sway * 0.6 * -Math.sin(a), cy + Math.sin(a) * (34 + rnd() * 7)]);
  }
  let d = `M${pt(lerpP(pts[n - 1], pts[0], 0.5))}`;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const m = lerpP(a, b, 0.5);
    const out: Vec = [a[0] + (a[0] - cx) * 0.2, a[1] + (a[1] - cy) * 0.2];
    d += ` Q${pt(out)} ${pt(m)}`;
  }
  shape(k, fr, d + "Z", 1.1);
  // a few leaf arcs inside, so the canopy is not an empty blob
  let arcs = "";
  for (let i = 0; i < 7; i++) {
    const x = cx + (rnd() - 0.5) * 50;
    const y = cy + (rnd() - 0.5) * 40;
    arcs += `M${f(x - 5)} ${f(y)} Q${f(x)} ${f(y - 5)} ${f(x + 5)} ${f(y)} `;
  }
  pen(k, fr, arcs, 0.6);
}

function drawBench(k: Ink, fr: Frame): void {
  shape(k, fr, "M-30 -24 L30 -24 L30 -20 L-30 -20Z", 1);
  shape(k, fr, "M-28 -42 L28 -42 L28 -37 L-28 -37Z", 1);
  shape(k, fr, "M-28 -34 L28 -34 L28 -29.6 L-28 -29.6Z", 1);
  pen(k, fr, "M-24 -20 L-25.4 0 M24 -20 L25.4 0 M-23 -42 L-24 -24 M23 -42 L24 -24 M-27 -10 L-22 -10 M22 -10 L27 -10", 1);
}

function drawFence(k: Ink, fr: Frame): void {
  let d = "";
  for (let x = -42; x <= 42; x += 10.5) d += `M${f(x - 2)} 0 L${f(x - 2)} -27 Q${f(x)} -31.4 ${f(x + 2)} -27 L${f(x + 2)} 0 `;
  shape(k, fr, "M-45 -21 L45 -21 L45 -18 L-45 -18Z M-45 -9 L45 -9 L45 -6 L-45 -6Z", 0.9);
  shape(k, fr, d, 0.9);
}

/** A window: the pane first (lit at night), then its frame and bars. */
function drawWindow(k: Ink, fr: Frame, x: number, y: number, w: number, h: number, bars: number, P: Palette, lit: number, lights: Light[]): void {
  const pane = rgb(mix(P.paper, WARM, lit));
  paint(k, fr, `M${x} ${y} L${x + w} ${y} L${x + w} ${y + h} L${x} ${y + h}Z`, pane, 1);
  let d = `M${x - 2.4} ${y + h + 1.6} L${x + w + 2.4} ${y + h + 1.6} M${x} ${f(y + h / 2)} L${x + w} ${f(y + h / 2)} `;
  for (let i = 1; i <= bars; i++) d += `M${f(x + (w * i) / (bars + 1))} ${y} L${f(x + (w * i) / (bars + 1))} ${y + h} `;
  pen(k, fr, d, 0.7);
  if (lit > 0) lights.push({ at: fr.map([x + w / 2, y + h / 2]), r: Math.max(w, h) * 1.5 * fr.s, power: lit * 0.5 });
}

function drawHouse(k: Ink, fr: Frame, prop: LineartProp, P: Palette, lights: Light[]): void {
  const rnd = seeded(prop.id);
  const flip = rnd() < 0.5 ? 1 : -1;
  const m: Frame = { map: (p) => fr.map([p[0] * flip, p[1]]), s: fr.s };
  const WALL = 128;
  // each window has its own threshold, so lights come on one by one toward night
  const lit = (th: number) => clamp((P.lamp - th) / 0.25, 0, 1);
  if (rnd() < 0.6) {
    shape(k, m, "M40 -150 L40 -186 L54 -186 L54 -150Z", 1);
    pen(k, m, "M38 -186 L56 -186 M38 -183 L56 -183", 0.9);
  }
  // wall, plinth
  shape(k, m, `M-75 0 L-75 -${WALL} L75 -${WALL} L75 0Z`, 1.1);
  pen(k, m, "M-75 -8 L-18 -8 M18 -8 L75 -8", 0.6);
  // door with panels, a knob and a step
  const door = nightTint(prop.accent ?? "#5b6f8a", P);
  paint(k, m, "M-18 0 L-18 -106 Q0 -112 18 -106 L18 0Z", door, 1.1);
  pen(k, m, "M-12 -96 L12 -96 L12 -58 L-12 -58Z M-12 -50 L12 -50 L12 -10 L-12 -10Z", 0.6);
  blot(k, m, "M10.4 -53 Q12 -55 13.6 -53 Q12 -51 10.4 -53Z");
  shape(k, m, "M-24 0 L-24 -4 L24 -4 L24 0Z", 0.9);
  drawWindow(k, m, 32, -100, 32, 44, 2, P, lit(0.35 + rnd() * 0.3), lights);
  drawWindow(k, m, -62, -100, 30, 44, 2, P, lit(0.4 + rnd() * 0.35), lights);
  // flower box under one window
  shape(k, m, "M30 -52 L66 -52 L64 -45 L32 -45Z", 0.8);
  pen(k, m, "M36 -52 Q37 -58 40 -55 M44 -52 Q46 -60 49 -55 M54 -52 Q55 -58 59 -55", 0.6);
  // tiled roof: eave with round tile ends, tile channels converging to the ridge
  shape(k, m, `M-86 -${WALL} L86 -${WALL} L62 -${WALL + 50} L-62 -${WALL + 50}Z`, 1.1);
  let tiles = "";
  for (let i = -8; i <= 8; i++) tiles += `M${f(i * 9.8)} -${WALL + 2} L${f(i * 7)} -${WALL + 48} `;
  pen(k, m, tiles, 0.5);
  let ends = "";
  for (let i = -8; i <= 8; i++) ends += `M${f(i * 9.8 - 2.6)} -${WALL} Q${f(i * 9.8)} -${WALL - 3.6} ${f(i * 9.8 + 2.6)} -${WALL} `;
  pen(k, m, ends, 0.7);
  shape(k, m, `M-64 -${WALL + 50} L64 -${WALL + 50} L64 -${WALL + 54} L-64 -${WALL + 54}Z`, 0.9);
}

function drawShop(k: Ink, fr: Frame, prop: LineartProp, P: Palette, lights: Light[]): void {
  const WALL = 150;
  const lit = clamp((P.lamp - 0.3) / 0.25, 0, 1);
  const awning = nightTint(prop.accent ?? "#b3412d", P);
  shape(k, fr, `M-80 0 L-80 -${WALL} L80 -${WALL} L80 0Z`, 1.1);
  // parapet and cornice
  shape(k, fr, `M-84 -${WALL} L84 -${WALL} L84 -${WALL + 7} L-84 -${WALL + 7}Z`, 1);
  let dent = "";
  for (let x = -78; x <= 78; x += 6) dent += `M${x} -${WALL} L${x} -${WALL - 4} `;
  pen(k, fr, dent, 0.5);
  // display window with goods on a shelf, and the door
  drawWindow(k, fr, -68, -84, 84, 62, 1, P, lit, lights);
  pen(k, fr, "M-62 -36 L-50 -36 L-52 -46 L-60 -46Z M-44 -36 Q-38 -50 -32 -36Z M-24 -36 L-24 -48 L-14 -48 L-14 -36Z M-6 -36 Q0 -46 6 -36Z M-68 -36 L16 -36", 0.6);
  shape(k, fr, "M-72 -22 L20 -22 L20 0 L-72 0Z", 1);
  pen(k, fr, "M-66 -16 L14 -16 L14 -6 L-66 -6Z", 0.5);
  paint(k, fr, "M30 0 L30 -92 L66 -92 L66 0Z", rgb(mix(P.paper, WARM, lit * 0.7)), 1.1);
  pen(k, fr, "M35 -86 L61 -86 L61 -40 L35 -40Z M35 -32 L61 -32 L61 -6 L35 -6Z M48 -86 L48 -40", 0.6);
  blot(k, fr, "M57 -36 Q58.6 -38 60.2 -36 Q58.6 -34 57 -36Z");
  if (lit > 0) lights.push({ at: fr.map([48, -50]), r: 70 * fr.s, power: lit * 0.35 });
  // striped awning with a scalloped edge
  const top = -112;
  const bot = -94;
  paint(k, fr, `M-78 ${top} L78 ${top} L84 ${bot} L-84 ${bot}Z`, rgb(P.paper), 1);
  let stripes = "";
  for (let i = 0; i < 8; i++) {
    const a = -78 + i * 19.5;
    const b = -84 + i * 21;
    stripes += `M${f(a)} ${top} L${f(a + 9.75)} ${top} L${f(b + 10.5)} ${bot} L${f(b)} ${bot}Z `;
  }
  paint(k, fr, stripes, awning, 0.6);
  let scallop = `M-84 ${bot}`;
  for (let i = 0; i < 16; i++) scallop += ` Q${f(-84 + i * 10.5 + 5.25)} ${bot + 6} ${f(-84 + (i + 1) * 10.5)} ${bot}`;
  shape(k, fr, scallop + "Z", 0.8);
  // signboard with real lettering
  shape(k, fr, "M-52 -142 L52 -142 L52 -120 L-52 -120Z", 1);
  if (prop.sign) {
    const { ctx, u } = k;
    const c = fr.map([0, -130.4]);
    ctx.save();
    ctx.fillStyle = k.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let size = 15 * fr.s * u;
    ctx.font = `600 ${size}px ${FONT}`;
    const max = 96 * fr.s * u;
    const wide = ctx.measureText(prop.sign).width;
    if (wide > max) {
      size *= max / wide;
      ctx.font = `600 ${size}px ${FONT}`;
    }
    ctx.fillText(prop.sign, c[0] * u, c[1] * u);
    ctx.restore();
  }
}

function drawProp(k: Ink, fr: Frame, prop: LineartProp, P: Palette, wind: number, lights: Light[]): void {
  if (prop.type === "lamp") drawLamp(k, fr, P, lights);
  else if (prop.type === "tree") drawTree(k, fr, prop.id, wind);
  else if (prop.type === "bench") drawBench(k, fr);
  else if (prop.type === "fence") drawFence(k, fr);
  else if (prop.type === "house") drawHouse(k, fr, prop, P, lights);
  else drawShop(k, fr, prop, P, lights);
}

// ---------- sky and ground ----------

function drawSky(k: Ink, W: number, H: number, G: number, P: Palette, id: string): void {
  const { ctx, u } = k;
  const g = ctx.createLinearGradient(0, 0, 0, G * u);
  g.addColorStop(0, rgb(P.top));
  g.addColorStop(1, rgb(P.bottom));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (P.night > 0.05) {
    const rnd = seeded(`${id}-sky`);
    ctx.fillStyle = rgb(mix(P.top, toRGB("#efe6cf"), 0.9));
    for (let i = 0; i < 46; i++) {
      const x = rnd() * CARD_W;
      const y = rnd() * G * 0.7;
      const r = 0.35 + rnd() * 0.5;
      ctx.globalAlpha = P.night * (0.35 + rnd() * 0.65);
      ctx.beginPath();
      ctx.arc(x * u, y * u, r * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = P.night;
    // a pale crescent: a disc with the sky colour bitten out of it
    const mx = 70;
    const my = G * 0.2;
    ctx.beginPath();
    ctx.arc(mx * u, my * u, 9 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgb(mix(P.top, P.bottom, my / G));
    ctx.beginPath();
    ctx.arc((mx + 4.2) * u, (my - 2.4) * u, 8 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawGround(k: Ink, W: number, H: number, G: number, spec: LineartSpec, id: string): void {
  const { ctx, u } = k;
  ctx.fillStyle = k.paper;
  ctx.fillRect(0, G * u, W, H - G * u);
  if (spec.ground === "street") {
    // kerb and paving joints
    pen(k, SCENE, `M0 ${G} L${CARD_W} ${G} M0 ${G + 9} L${CARD_W} ${G + 9}`, 0.9);
    pen(k, SCENE, Array.from({ length: 16 }, (_, i) => `M${i * 32 + 10} ${G} l0 9`).join(" "), 0.55);
    return;
  }
  // a path: one ground line, grass tufts and a few pebbles
  const rnd = seeded(`${id}-ground`);
  pen(k, SCENE, `M0 ${G} L${CARD_W} ${G}`, 0.9);
  let tufts = "";
  for (let i = 0; i < 22; i++) {
    const x = rnd() * CARD_W;
    const y = G + 2 + rnd() * 16;
    const h = 2.4 + rnd() * 2.4;
    tufts += `M${f(x - 2)} ${f(y)} Q${f(x - 1.6)} ${f(y - h)} ${f(x - 2.6)} ${f(y - h - 1)} M${f(x)} ${f(y)} L${f(x)} ${f(y - h - 1.4)} M${f(x + 2)} ${f(y)} Q${f(x + 1.6)} ${f(y - h)} ${f(x + 2.8)} ${f(y - h - 0.8)} `;
  }
  pen(k, SCENE, tufts, 0.55);
  let pebbles = "";
  for (let i = 0; i < 9; i++) {
    const x = rnd() * CARD_W;
    const y = G + 4 + rnd() * 14;
    pebbles += `M${f(x - 2)} ${f(y)} Q${f(x)} ${f(y - 2.2)} ${f(x + 2.2)} ${f(y)} `;
  }
  pen(k, SCENE, pebbles, 0.5);
}

/** All light lives on one layer drawn last with "screen", so it brightens the night without covering lines. */
function drawLights(k: Ink, lights: Light[]): void {
  const { ctx, u } = k;
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (const l of lights) {
    const g = ctx.createRadialGradient(l.at[0] * u, l.at[1] * u, 0, l.at[0] * u, l.at[1] * u, l.r * u);
    g.addColorStop(0, `rgba(255, 206, 128, ${l.power.toFixed(3)})`);
    g.addColorStop(1, "rgba(255, 206, 128, 0)");
    ctx.fillStyle = g;
    ctx.fillRect((l.at[0] - l.r) * u, (l.at[1] - l.r) * u, l.r * 2 * u, l.r * 2 * u);
  }
  ctx.restore();
}

export function drawLineart(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, spec: LineartSpec, local: number): void {
  const L = layout(W, H, spec);
  const P = palette(TAU[spec.time]);
  const k: Ink = { ctx, ink: rgb(P.ink), paper: rgb(P.paper), u: L.u, wobble: 0.12 };
  const t = clamp(local, 0, Math.max(0, scene.duration));
  const { figs, builds, wind } = simAt(scene.id, spec, t);
  const lights: Light[] = [];
  drawSky(k, W, H, L.ground, P, scene.id);
  drawGround(k, W, H, L.ground, spec, scene.id);
  for (const prop of spec.props) drawProp(k, propFrame(prop.x, L.ground, L.scale), prop, P, wind, lights);
  spec.figures.forEach((w, i) => drawFigure(k, figureFrame(figs[i].x, L.ground, w.dir, L.scale), w, builds[i], figs[i], P));
  drawLights(k, lights);
}

// ---------- renderer adapter ----------

let canvas: HTMLCanvasElement | null = null;

function render(scene: Scene, local: number, W: number, H: number): FrameImage | string {
  const spec = specOf(scene);
  if (!spec) return scene.status === "error" ? "선화 장면 생성 실패" : scene.status === "generating" ? "선화 장면을 만드는 중…" : "선화 장면 대기 중";
  if (!canvas) canvas = document.createElement("canvas");
  const w = Math.max(2, Math.round(W));
  const h = Math.max(2, Math.round(H));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  drawLineart(canvas.getContext("2d")!, w, h, scene, spec, local);
  return { image: canvas, sx: 0, sy: 0, sw: w, sh: h };
}

const LABEL: Record<LineartProp["type"], string> = { lamp: "가로등", tree: "나무", bench: "벤치", fence: "울타리", house: "집", shop: "가게" };

/** Bounding boxes of every element in canvas px, back to front. */
function boxes(scene: Scene, spec: LineartSpec, local: number, W: number, H: number): { key: string; box: ElementBox }[] {
  const L = layout(W, H, spec);
  const { figs, builds } = simAt(scene.id, spec, clamp(local, 0, Math.max(0, scene.duration)));
  const out: { key: string; box: ElementBox }[] = [];
  for (const p of spec.props) {
    const [l, r, h] = PROP_BOX[p.type];
    out.push({ key: p.id, box: { x: (p.x + l * L.scale) * L.u, y: (L.ground - h * L.scale) * L.u, w: (r - l) * L.scale * L.u, h: h * L.scale * L.u } });
  }
  spec.figures.forEach((w, i) => {
    const tall = builds[i].torso + (w.age === "child" ? 46 : 62);
    const half = (w.carry === "balloon" ? 30 : 26) * L.scale;
    const extra = w.carry === "balloon" ? 26 : 0;
    out.push({ key: w.id, box: { x: (figs[i].x - half) * L.u, y: (L.ground - (tall + extra) * L.scale) * L.u, w: half * 2 * L.u, h: (tall + extra + 3) * L.scale * L.u } });
  });
  return out;
}

const adapter: ExternalRenderer = {
  render,
  elements(scene) {
    const spec = specOf(scene);
    if (!spec) return [];
    return [...spec.figures.map((w) => ({ key: w.id, label: `${w.id} · ${w.age === "child" ? "아이" : "어른"}` })), ...spec.props.map((p) => ({ key: p.id, label: `${p.id} · ${LABEL[p.type]}` }))];
  },
  hitTest(scene, local, x, y, W, H) {
    const spec = specOf(scene);
    if (!spec) return [];
    return boxes(scene, spec, local, W, H)
      .filter(({ box: r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
      .reverse()
      .map((e) => e.key);
  },
  elementBox(scene, element, local, W, H) {
    const spec = specOf(scene);
    return (spec && boxes(scene, spec, local, W, H).find((e) => e.key === element)?.box) || null;
  },
  subscribe: () => () => {},
  async prepare() {
    await document.fonts?.ready;
  },
  retain(scenes) {
    const keep = new Set(scenes.map((s) => s.id));
    for (const id of sims.keys()) if (!keep.has(id)) sims.delete(id);
  },
};

registerExternalRenderer("lineart", adapter);
