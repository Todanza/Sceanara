// Draws motion-graphics slides (lib/motion-spec.ts) on a 2D canvas with the
// active theme, and plugs into the shared renderer as the "motion" format.
// Everything is a pure function of the scene's local time, so the preview and
// the MP4 export show the same frames.
import type { Aspect, Scene } from "../types";
import { designSize } from "../types";
import { registerExternalRenderer, type ElementBox, type ExternalRenderer, type FrameImage } from "./renderer";
import { cleanMotionSpec, cueTimes, MOTION_TYPE_LABEL, timeOf, type Box, type MotionElement, type MotionSpec, type TextRole } from "./motion-spec";
import { DEFAULT_THEME, themeById, type MotionTheme } from "./motion-themes";
import { drawIcon } from "./motion-icons";
import type { ImageInput } from "./platform";

// ---------- state ----------

let activeTheme: MotionTheme = themeById(DEFAULT_THEME);

/** The project's theme; set by the app whenever the project changes. */
export function setMotionTheme(id: string | undefined) {
  activeTheme = themeById(id);
}

const cleaned = new WeakMap<object, MotionSpec>();

export function motionSpecOf(scene: Scene): MotionSpec | null {
  const raw = scene.motion?.spec;
  if (!raw || typeof raw !== "object") return null;
  let spec = cleaned.get(raw);
  if (!spec) {
    spec = cleanMotionSpec(raw).spec;
    cleaned.set(raw, spec);
  }
  return spec;
}

// ---------- helpers ----------

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const backOut = (t: number) => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);

interface Frame {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  /** Short side, the unit for type sizes. */
  u: number;
  theme: MotionTheme;
  bg: MotionSpec["background"];
  local: number;
  duration: number;
  cues: number[];
}

const px = (f: Frame, b: Box) => ({ x: (b[0] / 100) * f.W, y: (b[1] / 100) * f.H, w: (b[2] / 100) * f.W, h: (b[3] / 100) * f.H });

const onDarkBg = (f: Frame) => f.bg === "dark" || f.bg === "accent" || (f.bg === "light" && isDark(f.theme.colors.page)) || (f.bg === "tint" && isDark(f.theme.colors.tint));

function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}

function withAlpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
}

/** A colour name from the spec (or theme slot) for the current background. */
function color(f: Frame, ref: string | null, d: string): string {
  const c = f.theme.colors;
  const dark = onDarkBg(f);
  const r = ref ?? d;
  if (r.startsWith("#")) return r;
  switch (r) {
    case "text":
      return f.bg === "accent" ? c.onAccent : dark ? c.onDark : c.text;
    case "muted":
      return f.bg === "accent" ? withAlpha(c.onAccent, 0.78) : dark ? c.mutedOnDark : c.muted;
    case "accent":
      return f.bg === "accent" ? c.onAccent : c.accent;
    case "accent2":
      return f.bg === "accent" ? withAlpha(c.onAccent, 0.85) : c.accent2;
    case "positive":
      return c.positive;
    case "negative":
      return c.negative;
    case "surface":
      return f.bg === "accent" ? withAlpha(c.onAccent, 0.12) : dark ? c.surfaceOnDark : c.surface;
    case "line":
      return f.bg === "accent" ? withAlpha(c.onAccent, 0.3) : dark ? c.lineOnDark : c.line;
  }
  return c.text;
}

const font = (f: Frame, weight: number, size: number) => `${weight} ${size}px ${f.theme.font}`;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (ctx.measureText(next).width <= maxW || !line.trim()) {
        line = next;
        while (ctx.measureText(line).width > maxW && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else {
        out.push(line.trim());
        line = word.trimStart();
      }
    }
    out.push(line.trim());
  }
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out;
}

interface Fitted {
  lines: string[];
  size: number;
  /** 1 when the text fits at its intended size, below 1 when it had to shrink; >1 means it overflows even at the minimum. */
  overflow: number;
}

/** Wraps text into maxW x maxH, shrinking the type down to 55% when needed. */
function fit(f: Frame, text: string, weight: number, size: number, maxW: number, maxH: number, lh = 1.3): Fitted {
  const ctx = f.ctx;
  let s = size;
  for (;;) {
    ctx.font = font(f, weight, s);
    const lines = wrap(ctx, text, maxW);
    const h = lines.length * s * lh;
    if (h <= maxH * 1.02 || s <= size * 0.55) return { lines, size: s, overflow: h <= maxH * 1.02 ? 1 : h / maxH };
    s *= 0.93;
  }
}

const ROLE: Record<TextRole, { size: keyof MotionTheme["sizes"]; weight: keyof MotionTheme["weights"]; color: string; middle: boolean }> = {
  title: { size: "title", weight: "title", color: "text", middle: true },
  subtitle: { size: "subtitle", weight: "body", color: "muted", middle: true },
  heading: { size: "heading", weight: "heading", color: "text", middle: false },
  body: { size: "body", weight: "body", color: "text", middle: false },
  caption: { size: "caption", weight: "body", color: "muted", middle: false },
  quote: { size: "quote", weight: "heading", color: "text", middle: true },
  label: { size: "label", weight: "heading", color: "accent", middle: false },
};

// ---------- animation ----------

interface Anim {
  alpha: number;
  dx: number;
  dy: number;
  scale: number;
  /** 0..1 progress of "draw"/"wipe"/"type" style reveals (1 = complete). */
  reveal: number;
}

const HIDDEN: Anim = { alpha: 0, dx: 0, dy: 0, scale: 1, reveal: 0 };

/** Entrance state of something that starts at t0 with effect `enter`. */
function entrance(f: Frame, enter: string, t0: number, span = f.theme.motion.duration): Anim {
  if (f.local < t0) return HIDDEN;
  if (enter === "none") return { alpha: 1, dx: 0, dy: 0, scale: 1, reveal: 1 };
  const raw = clamp01((f.local - t0) / span);
  const p = easeOut(raw);
  const d = f.theme.motion.distance * f.u;
  switch (enter) {
    case "rise":
      return { alpha: p, dx: 0, dy: (1 - p) * d, scale: 1, reveal: 1 };
    case "slide-left":
      return { alpha: p, dx: -(1 - p) * d * 2, dy: 0, scale: 1, reveal: 1 };
    case "slide-right":
      return { alpha: p, dx: (1 - p) * d * 2, dy: 0, scale: 1, reveal: 1 };
    case "pop":
      return { alpha: clamp01(raw * 2.5), dx: 0, dy: 0, scale: 0.86 + 0.14 * backOut(raw), reveal: 1 };
    case "wipe":
    case "draw":
    case "type":
      return { alpha: 1, dx: 0, dy: 0, scale: 1, reveal: enter === "type" ? raw : easeInOut(raw) };
    default:
      return { alpha: p, dx: 0, dy: 0, scale: 1, reveal: 1 };
  }
}

/** Seconds a typewriter entrance takes for `text`. */
const typeSpan = (text: string) => Math.max(0.4, Math.min(2.5, text.length * 0.035));

function startOf(f: Frame, e: MotionElement): number {
  return timeOf(e, f.cues, f.duration) ?? 0;
}

/** Fade/sink applied once the element's exit moment has come. */
function exitState(f: Frame, e: MotionElement): { alpha: number; dy: number } {
  if (!e.exit) return { alpha: 1, dy: 0 };
  const te = timeOf(e.exit, f.cues, f.duration);
  if (te === null || f.local < te) return { alpha: 1, dy: 0 };
  const q = easeOut(clamp01((f.local - te) / 0.45));
  return { alpha: 1 - q, dy: e.exit.effect === "sink" ? q * f.theme.motion.distance * f.u : 0 };
}

/** Entrance of item k of a list element, with the element's exit applied. */
function itemAnim(f: Frame, e: MotionElement, t0: number, fallback: string): Anim {
  const a = entrance(f, e.enter === "fade" ? fallback : e.enter, t0);
  const ex = exitState(f, e);
  a.alpha *= ex.alpha;
  a.dy += ex.dy;
  return a;
}

/** Whole-element state: entrance, exit and emphasis pulse. */
function elementAnim(f: Frame, e: MotionElement, span?: number): Anim {
  const t0 = startOf(f, e);
  const a = entrance(f, e.enter, t0, span);
  const ex = exitState(f, e);
  a.alpha *= ex.alpha;
  a.dy += ex.dy;
  if (e.emphasis?.kind === "pulse") {
    const tm = timeOf(e.emphasis, f.cues, f.duration);
    if (tm !== null && f.local >= tm) a.scale *= 1 + 0.06 * Math.sin(Math.PI * clamp01((f.local - tm) / 0.6));
  }
  return a;
}

/** Emphasis progress (0..1) once its moment has come, else 0. */
function emphasisAt(f: Frame, e: MotionElement, kind: string): number {
  if (e.emphasis?.kind !== kind) return 0;
  const tm = timeOf(e.emphasis, f.cues, f.duration);
  return tm === null || f.local < tm ? 0 : easeOut(clamp01((f.local - tm) / 0.5));
}

/** Applies alpha/offset/scale around the box centre and runs `draw`. */
function withAnim(f: Frame, a: Anim, b: { x: number; y: number; w: number; h: number }, draw: () => void) {
  if (a.alpha <= 0.001) return;
  const ctx = f.ctx;
  ctx.save();
  ctx.globalAlpha *= a.alpha;
  ctx.translate(b.x + b.w / 2 + a.dx, b.y + b.h / 2 + a.dy);
  ctx.scale(a.scale, a.scale);
  ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
  draw();
  ctx.restore();
}

/** Staggered start of item k in a list element. */
function itemStart(f: Frame, e: MotionElement & { stagger: number | null }, k: number, cue?: number | null): number {
  if (cue !== null && cue !== undefined) return f.cues[Math.min(cue, f.cues.length - 1)] ?? 0;
  return startOf(f, e) + k * (e.stagger ?? f.theme.motion.stagger);
}

// ---------- background ----------

function drawBackground(f: Frame, decor: MotionSpec["decor"]) {
  const { ctx, W, H, u, theme } = f;
  const c = theme.colors;
  if (f.bg === "accent") {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, c.accentBg);
    g.addColorStop(1, shade(c.accentBg, -0.18));
    ctx.fillStyle = g;
  } else ctx.fillStyle = f.bg === "dark" ? c.dark : f.bg === "tint" ? c.tint : c.page;
  ctx.fillRect(0, 0, W, H);
  const ink = f.bg === "accent" ? c.onAccent : c.accent;
  ctx.save();
  switch (decor) {
    case "corner":
      ctx.fillStyle = withAlpha(ink, f.bg === "accent" ? 0.12 : 0.08);
      ctx.beginPath();
      ctx.arc(W, 0, u * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = withAlpha(ink, f.bg === "accent" ? 0.08 : 0.05);
      ctx.beginPath();
      ctx.arc(W, 0, u * 0.62, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "band":
      ctx.fillStyle = ink;
      ctx.fillRect(0, 0, W * 0.006 + 2, H);
      break;
    case "grid": {
      ctx.strokeStyle = withAlpha(onDarkBg(f) ? c.onDark : c.text, 0.05);
      ctx.lineWidth = 1;
      const step = u * 0.06;
      for (let x = step; x < W; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = step; y < H; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      break;
    }
    case "dots": {
      ctx.fillStyle = withAlpha(ink, 0.18);
      const step = u * 0.03;
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        ctx.beginPath();
        ctx.arc(W - u * 0.06 - i * step, H - u * 0.06 - j * step, u * 0.004, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
  ctx.restore();
}

function shade(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const ch = (v: string) => Math.round(Math.max(0, Math.min(255, parseInt(v, 16) * (1 + k))));
  return `rgb(${ch(m[1])}, ${ch(m[2])}, ${ch(m[3])})`;
}

// ---------- elements ----------

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function drawText(f: Frame, e: Extract<MotionElement, { type: "text" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const role = ROLE[e.role];
  const weight = f.theme.weights[role.weight];
  const quoteMark = e.role === "quote" ? f.theme.sizes.quote * f.u * 1.6 : 0;
  const ft = fit(f, e.text, weight, f.theme.sizes[role.size] * f.u, b.w - quoteMark * 0.6, b.h, e.role === "title" ? 1.18 : 1.32);
  const lh = ft.size * (e.role === "title" ? 1.18 : 1.32);
  const a = elementAnim(f, e, e.enter === "type" ? typeSpan(e.text) : undefined);
  const totalH = ft.lines.length * lh;
  const top = role.middle ? b.y + (b.h - totalH) / 2 : b.y;
  const fill = color(f, e.color, role.color);
  withAnim(f, a, b, () => {
    ctx.font = font(f, weight, ft.size);
    ctx.textBaseline = "middle";
    ctx.textAlign = e.align;
    const x = e.align === "left" ? b.x + quoteMark * 0.6 : e.align === "right" ? b.x + b.w : b.x + b.w / 2;
    if (e.role === "quote") {
      ctx.save();
      ctx.font = font(f, 800, quoteMark);
      ctx.fillStyle = withAlpha(color(f, "accent", "accent"), 0.9);
      ctx.textAlign = "left";
      ctx.fillText("“", b.x - quoteMark * 0.08, top + quoteMark * 0.25);
      ctx.restore();
    }
    // Emphasis behind/under the text, sized to each line.
    const hl = emphasisAt(f, e, "highlight");
    const ul = emphasisAt(f, e, "underline");
    const glow = emphasisAt(f, e, "glow");
    let shown = e.enter === "type" ? Math.floor(a.reveal * e.text.replace(/\s+/g, " ").length + 0.001) : Infinity;
    ft.lines.forEach((line, i) => {
      const y = top + lh * (i + 0.5);
      const visible = shown >= line.length ? line : line.slice(0, Math.max(0, shown));
      shown -= line.length + 1;
      const w = ctx.measureText(line).width;
      const lx = e.align === "left" ? x : e.align === "right" ? x - w : x - w / 2;
      if (hl > 0) {
        ctx.fillStyle = withAlpha(f.theme.colors.highlight, onDarkBg(f) ? 0.55 : 0.9);
        ctx.fillRect(lx - ft.size * 0.12, y - ft.size * 0.18, (w + ft.size * 0.24) * hl, ft.size * 0.62);
      }
      if (ul > 0) {
        ctx.fillStyle = color(f, "accent", "accent");
        ctx.fillRect(lx, y + ft.size * 0.58, w * ul, Math.max(2, ft.size * 0.08));
      }
      if (e.enter === "wipe") {
        ctx.save();
        ctx.beginPath();
        ctx.rect(b.x - 4, b.y - ft.size, (b.w + 8) * a.reveal, b.h + ft.size * 2);
        ctx.clip();
      }
      ctx.fillStyle = fill;
      if (glow > 0) {
        ctx.shadowColor = color(f, "accent", "accent");
        ctx.shadowBlur = ft.size * 0.5 * glow;
      }
      ctx.fillText(visible, x, y);
      ctx.shadowBlur = 0;
      if (e.enter === "wipe") ctx.restore();
    });
  });
}

function drawBullets(f: Frame, e: Extract<MotionElement, { type: "bullets" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const weight = theme.weights.body;
  let size = theme.sizes.body * f.u;
  const marker = size * 1.6;
  const gap = size * 0.7;
  // One size for every item: shrink until the whole list fits the box.
  let layout: { lines: string[] }[] = [];
  for (let k = 0; k < 14; k++) {
    ctx.font = font(f, weight, size);
    layout = e.items.map((t) => ({ lines: wrap(ctx, t, b.w - marker) }));
    const h = layout.reduce((acc, it) => acc + it.lines.length * size * 1.32, 0) + gap * (e.items.length - 1);
    if (h <= b.h * 1.02 || size < theme.sizes.body * f.u * 0.55) break;
    size *= 0.93;
  }
  const lh = size * 1.32;
  let y = b.y;
  e.items.forEach((_, k) => {
    const a = itemAnim(f, e, itemStart(f, e, k, e.itemCues[k]), "rise");
    const h = layout[k].lines.length * lh;
    const ib = { x: b.x, y, w: b.w, h };
    withAnim(f, a, ib, () => {
      const cy = y + lh / 2;
      const mc = color(f, "accent", "accent");
      if (e.marker === "number") {
        ctx.fillStyle = mc;
        ctx.beginPath();
        ctx.arc(b.x + size * 0.55, cy, size * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = f.bg === "accent" ? theme.colors.accentBg : theme.colors.onAccent;
        ctx.font = font(f, theme.weights.heading, size * 0.62);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(k + 1), b.x + size * 0.55, cy + size * 0.03);
      } else if (e.marker === "check") drawIcon(ctx, "check", b.x + size * 0.55, cy, size * 1.05, mc);
      else if (e.marker === "arrow") drawIcon(ctx, "arrow-right", b.x + size * 0.55, cy, size * 1.05, mc);
      else {
        ctx.fillStyle = mc;
        ctx.beginPath();
        ctx.arc(b.x + size * 0.45, cy, size * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = font(f, weight, size);
      ctx.fillStyle = color(f, "text", "text");
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      layout[k].lines.forEach((line, i) => ctx.fillText(line, b.x + marker, y + lh * (i + 0.5)));
    });
    y += h + gap;
  });
}

function drawSteps(f: Frame, e: Extract<MotionElement, { type: "steps" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const n = Math.max(1, e.items.length);
  const horizontal = e.direction === "horizontal";
  const base = exitState(f, e);
  if (base.alpha <= 0.001) return;
  const r = horizontal ? Math.min((b.w / n) * 0.16, b.h * 0.14) : Math.min((b.h / n) * 0.3, b.w * 0.06);
  const centers = e.items.map((_, k) => (horizontal ? { x: b.x + (b.w / n) * (k + 0.5), y: b.y + r } : { x: b.x + r, y: b.y + (b.h / n) * (k + 0.5) }));
  const starts = e.items.map((_, k) => itemStart(f, e, k));
  // Connecting line grows towards each step as it appears.
  ctx.save();
  ctx.globalAlpha *= base.alpha;
  ctx.strokeStyle = color(f, "line", "line");
  ctx.lineWidth = Math.max(2, r * 0.12);
  for (let k = 0; k < n - 1; k++) {
    const p = easeInOut(clamp01((f.local - starts[k]) / Math.max(0.2, starts[k + 1] - starts[k])));
    if (p <= 0) continue;
    const a = centers[k];
    const c = centers[k + 1];
    ctx.strokeStyle = color(f, "accent", "accent");
    ctx.beginPath();
    ctx.moveTo(a.x + (horizontal ? r : 0), a.y + (horizontal ? 0 : r));
    ctx.lineTo(a.x + (horizontal ? r : 0) + (c.x - a.x - (horizontal ? 2 * r : 0)) * p, a.y + (horizontal ? 0 : r) + (c.y - a.y - (horizontal ? 0 : 2 * r)) * p);
    ctx.stroke();
  }
  ctx.restore();
  e.items.forEach((it, k) => {
    const a = itemAnim(f, e, starts[k], "pop");
    const c = centers[k];
    const cell = horizontal ? { x: b.x + (b.w / n) * k, y: b.y, w: b.w / n, h: b.h } : { x: b.x, y: b.y + (b.h / n) * k, w: b.w, h: b.h / n };
    withAnim(f, a, cell, () => {
      ctx.fillStyle = color(f, "accent", "accent");
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = f.bg === "accent" ? theme.colors.accentBg : theme.colors.onAccent;
      ctx.font = font(f, theme.weights.title, r * 0.95);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(k + 1), c.x, c.y + r * 0.04);
      const tx = horizontal ? cell.x + cell.w * 0.08 : c.x + r * 1.8;
      const tw = horizontal ? cell.w * 0.84 : b.w - r * 1.8;
      let ty = horizontal ? c.y + r * 1.6 : cell.y + cell.h * 0.12;
      const avail = horizontal ? b.y + b.h - ty : cell.h * 0.8;
      const title = fit(f, it.title, theme.weights.heading, theme.sizes.heading * f.u * 0.7, tw, avail * 0.45, 1.25);
      ctx.font = font(f, theme.weights.heading, title.size);
      ctx.fillStyle = color(f, "text", "text");
      ctx.textAlign = horizontal ? "center" : "left";
      ctx.textBaseline = "top";
      const ax = horizontal ? cell.x + cell.w / 2 : tx;
      title.lines.forEach((l) => {
        ctx.fillText(l, ax, ty);
        ty += title.size * 1.25;
      });
      if (it.text) {
        ty += title.size * 0.25;
        const body = fit(f, it.text, theme.weights.body, theme.sizes.body * f.u * 0.9, tw, Math.max(10, (horizontal ? b.y + b.h : cell.y + cell.h) - ty), 1.32);
        ctx.font = font(f, theme.weights.body, body.size);
        ctx.fillStyle = color(f, "muted", "muted");
        body.lines.forEach((l) => {
          ctx.fillText(l, ax, ty);
          ty += body.size * 1.32;
        });
      }
    });
  });
}

function drawCards(f: Frame, e: Extract<MotionElement, { type: "cards" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const n = Math.max(1, e.items.length);
  const cols = Math.min(e.columns, n);
  const rows = Math.ceil(n / cols);
  const gap = f.u * 0.022;
  const cw = (b.w - gap * (cols - 1)) / cols;
  const ch = (b.h - gap * (rows - 1)) / rows;
  const pad = Math.min(cw, ch) * 0.1;
  e.items.forEach((it, k) => {
    const x = b.x + (k % cols) * (cw + gap);
    const y = b.y + Math.floor(k / cols) * (ch + gap);
    const a = itemAnim(f, e, itemStart(f, e, k), "rise");
    withAnim(f, a, { x, y, w: cw, h: ch }, () => {
      ctx.save();
      if (theme.shadow && !onDarkBg(f)) {
        ctx.shadowColor = theme.shadow;
        ctx.shadowBlur = f.u * 0.03;
        ctx.shadowOffsetY = f.u * 0.008;
      }
      ctx.fillStyle = onDarkBg(f) ? color(f, "surface", "surface") : theme.colors.page === "#ffffff" && f.bg === "light" ? theme.colors.page : color(f, "surface", "surface");
      roundRect(ctx, x, y, cw, ch, theme.radius * f.u);
      ctx.fill();
      ctx.restore();
      if (!onDarkBg(f) && f.bg === "light") {
        ctx.strokeStyle = color(f, "line", "line");
        ctx.lineWidth = 1.5;
        roundRect(ctx, x, y, cw, ch, theme.radius * f.u);
        ctx.stroke();
      }
      let ty = y + pad;
      if (it.icon) {
        const s = Math.min(ch * 0.24, cw * 0.2, f.u * 0.085);
        ctx.fillStyle = withAlpha(color(f, "accent", "accent").startsWith("#") ? color(f, "accent", "accent") : theme.colors.accent, 0.12);
        ctx.beginPath();
        ctx.arc(x + pad + s / 2, ty + s / 2, s / 2, 0, Math.PI * 2);
        ctx.fill();
        drawIcon(ctx, it.icon, x + pad + s / 2, ty + s / 2, s * 0.56, color(f, "accent", "accent"));
        ty += s + pad * 0.6;
      }
      const tw = cw - pad * 2;
      const title = fit(f, it.title, theme.weights.heading, theme.sizes.heading * f.u * 0.66, tw, (y + ch - pad - ty) * 0.45, 1.25);
      ctx.font = font(f, theme.weights.heading, title.size);
      ctx.fillStyle = color(f, "text", "text");
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      title.lines.forEach((l) => {
        ctx.fillText(l, x + pad, ty);
        ty += title.size * 1.25;
      });
      if (it.text) {
        ty += title.size * 0.3;
        const body = fit(f, it.text, theme.weights.body, theme.sizes.body * f.u * 0.9, tw, Math.max(8, y + ch - pad - ty), 1.32);
        ctx.font = font(f, theme.weights.body, body.size);
        ctx.fillStyle = color(f, "muted", "muted");
        body.lines.forEach((l) => {
          ctx.fillText(l, x + pad, ty);
          ty += body.size * 1.32;
        });
      }
    });
  });
}

function drawTimeline(f: Frame, e: Extract<MotionElement, { type: "timeline" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const n = Math.max(1, e.items.length);
  const base = exitState(f, e);
  if (base.alpha <= 0.001 || f.local < startOf(f, e)) return;
  const ly = b.y + b.h * 0.36;
  const step = b.w / n;
  const starts = e.items.map((_, k) => itemStart(f, e, k));
  const lastStart = starts[starts.length - 1];
  const p = easeInOut(clamp01((f.local - starts[0]) / Math.max(0.6, lastStart - starts[0] + 0.6)));
  ctx.save();
  ctx.globalAlpha *= base.alpha;
  ctx.strokeStyle = color(f, "line", "line");
  ctx.lineWidth = Math.max(2, f.u * 0.004);
  ctx.beginPath();
  ctx.moveTo(b.x, ly);
  ctx.lineTo(b.x + b.w * p, ly);
  ctx.stroke();
  ctx.restore();
  e.items.forEach((it, k) => {
    const cx = b.x + step * (k + 0.5);
    const a = itemAnim(f, e, starts[k], "rise");
    withAnim(f, a, { x: cx - step / 2, y: b.y, w: step, h: b.h }, () => {
      const r = Math.min(step * 0.06, f.u * 0.014);
      ctx.fillStyle = color(f, "accent", "accent");
      ctx.beginPath();
      ctx.arc(cx, ly, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = "center";
      const tw = step * 0.9;
      const label = fit(f, it.label, theme.weights.heading, theme.sizes.heading * f.u * 0.68, tw, ly - b.y - r * 2, 1.2);
      ctx.font = font(f, theme.weights.heading, label.size);
      ctx.textBaseline = "bottom";
      label.lines.forEach((l, i) => ctx.fillText(l, cx, ly - r * 2 - (label.lines.length - 1 - i) * label.size * 1.2));
      let ty = ly + r * 2.4;
      ctx.textBaseline = "top";
      const title = fit(f, it.title, theme.weights.heading, theme.sizes.body * f.u * 1.05, tw, (b.y + b.h - ty) * 0.45, 1.25);
      ctx.font = font(f, theme.weights.heading, title.size);
      ctx.fillStyle = color(f, "text", "text");
      title.lines.forEach((l) => {
        ctx.fillText(l, cx, ty);
        ty += title.size * 1.25;
      });
      if (it.text) {
        const body = fit(f, it.text, theme.weights.body, theme.sizes.body * f.u * 0.88, tw, Math.max(8, b.y + b.h - ty), 1.3);
        ctx.font = font(f, theme.weights.body, body.size);
        ctx.fillStyle = color(f, "muted", "muted");
        body.lines.forEach((l) => {
          ctx.fillText(l, cx, ty + body.size * 0.2);
          ty += body.size * 1.3;
        });
      }
    });
  });
}

function fmtNum(v: number, unit: string): string {
  const s = Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("ko-KR") : Number.isInteger(v) ? String(v) : v.toFixed(1);
  return `${s}${unit}`;
}

function drawChart(f: Frame, e: Extract<MotionElement, { type: "chart" }>) {
  const ctx = f.ctx;
  const b0 = px(f, e.box);
  const theme = f.theme;
  const a = elementAnim(f, e, 1.3);
  if (a.alpha <= 0.001) return;
  const grow = e.enter === "none" ? 1 : easeOut(clamp01((f.local - startOf(f, e)) / 1.3));
  const labelSize = theme.sizes.label * f.u * 1.05;
  withAnim(f, { ...a, reveal: 1 }, b0, () => {
    let b = { ...b0 };
    if (e.title) {
      ctx.font = font(f, theme.weights.heading, theme.sizes.body * f.u);
      ctx.fillStyle = color(f, "text", "text");
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(e.title, b.x, b.y);
      const off = theme.sizes.body * f.u * 1.6;
      b = { x: b.x, y: b.y + off, w: b.w, h: b.h - off };
    }
    const n = e.values.length;
    const colorOf = (k: number) => (e.highlight === null || e.highlight === k ? color(f, "accent", "accent") : onDarkBg(f) ? theme.colors.lineOnDark : theme.colors.chartMuted);
    ctx.font = font(f, theme.weights.body, labelSize);
    if (e.chart === "pie" || e.chart === "donut") {
      const total = e.values.reduce((s, v) => s + Math.max(0, v), 0) || 1;
      const r = Math.min(b.h / 2, b.w * 0.28);
      const cx = b.x + r;
      const cy = b.y + b.h / 2;
      let ang = -Math.PI / 2;
      const end = -Math.PI / 2 + Math.PI * 2 * grow;
      e.values.forEach((v, k) => {
        const sweep = (Math.max(0, v) / total) * Math.PI * 2;
        const a1 = Math.min(ang + sweep, end);
        if (a1 > ang) {
          ctx.fillStyle = e.highlight !== null && e.highlight !== k ? withAlpha(theme.palette[k % theme.palette.length], 0.45) : theme.palette[k % theme.palette.length];
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, e.highlight === k ? r * 1.04 : r, ang, a1);
          ctx.closePath();
          ctx.fill();
        }
        ang += sweep;
      });
      if (e.chart === "donut") {
        ctx.fillStyle = f.bg === "dark" ? theme.colors.dark : f.bg === "accent" ? theme.colors.accentBg : f.bg === "tint" ? theme.colors.tint : theme.colors.page;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
        ctx.fill();
      }
      // Legend.
      const lx = cx + r * 1.3;
      const rowH = Math.min(labelSize * 2, b.h / Math.max(1, n));
      const top = cy - (rowH * n) / 2;
      e.labels.forEach((l, k) => {
        const appear = clamp01((grow - k / n) * n);
        ctx.globalAlpha = a.alpha * appear;
        const y = top + rowH * (k + 0.5);
        ctx.fillStyle = theme.palette[k % theme.palette.length];
        roundRect(ctx, lx, y - labelSize * 0.4, labelSize * 0.8, labelSize * 0.8, labelSize * 0.2);
        ctx.fill();
        ctx.fillStyle = color(f, "text", "text");
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = font(f, e.highlight === k ? theme.weights.heading : theme.weights.body, labelSize);
        ctx.fillText(`${l}  ${fmtNum(Math.round((e.values[k] / total) * 1000) / 10, "%")}`, lx + labelSize * 1.3, y);
      });
      return;
    }
    const max = Math.max(0, ...e.values);
    const min = Math.min(0, ...e.values);
    const span = (max - min || 1) * 1.12;
    if (e.chart === "hbar") {
      ctx.font = font(f, theme.weights.body, labelSize);
      const labelW = Math.min(b.w * 0.3, Math.max(...e.labels.map((l) => ctx.measureText(l).width)) + labelSize);
      const rowH = b.h / n;
      const bh = rowH * 0.62;
      const zero = b.x + labelW + ((0 - min) / span) * (b.w - labelW - labelSize * 4);
      e.values.forEach((v, k) => {
        const p = easeOut(clamp01(grow * 1.4 - k * (0.4 / n)));
        const y = b.y + rowH * k + (rowH - bh) / 2;
        const w = (v / span) * (b.w - labelW - labelSize * 4) * p;
        ctx.fillStyle = colorOf(k);
        roundRect(ctx, Math.min(zero, zero + w), y, Math.abs(w), bh, Math.min(bh * 0.18, theme.radius * f.u));
        ctx.fill();
        ctx.fillStyle = color(f, "text", "text");
        ctx.textBaseline = "middle";
        ctx.textAlign = "right";
        ctx.font = font(f, theme.weights.body, labelSize);
        ctx.fillText(e.labels[k], b.x + labelW - labelSize * 0.6, y + bh / 2);
        if (p > 0.95) {
          ctx.textAlign = "left";
          ctx.font = font(f, theme.weights.heading, labelSize);
          ctx.fillText(fmtNum(v, e.unit), zero + w + labelSize * 0.5, y + bh / 2);
        }
      });
      return;
    }
    const plotTop = b.y + labelSize * 1.6;
    const plotBottom = b.y + b.h - labelSize * 1.9;
    const plotH = plotBottom - plotTop;
    const zeroY = plotBottom - ((0 - min) / span) * plotH;
    const step = b.w / n;
    ctx.strokeStyle = color(f, "line", "line");
    ctx.lineWidth = Math.max(1.5, f.u * 0.002);
    ctx.beginPath();
    ctx.moveTo(b.x, zeroY);
    ctx.lineTo(b.x + b.w, zeroY);
    ctx.stroke();
    ctx.font = font(f, theme.weights.body, labelSize);
    ctx.fillStyle = color(f, "muted", "muted");
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    e.labels.forEach((l, k) => ctx.fillText(l, b.x + step * (k + 0.5), plotBottom + labelSize * 0.5, step * 0.95));
    if (e.chart === "line") {
      const pts = e.values.map((v, k) => ({ x: b.x + step * (k + 0.5), y: zeroY - (v / span) * plotH }));
      const upto = grow * (n - 1);
      ctx.strokeStyle = color(f, "accent", "accent");
      ctx.lineWidth = Math.max(3, f.u * 0.005);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      pts.forEach((p, k) => {
        if (k > Math.ceil(upto)) return;
        const q = k <= upto ? p : { x: pts[k - 1].x + (p.x - pts[k - 1].x) * (upto - (k - 1)), y: pts[k - 1].y + (p.y - pts[k - 1].y) * (upto - (k - 1)) };
        if (k === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.stroke();
      pts.forEach((p, k) => {
        if (k > upto + 0.001) return;
        const hi = e.highlight === k;
        ctx.fillStyle = hi ? color(f, "accent", "accent") : f.bg === "light" ? theme.colors.page : color(f, "surface", "surface");
        ctx.strokeStyle = color(f, "accent", "accent");
        ctx.lineWidth = Math.max(2, f.u * 0.004);
        ctx.beginPath();
        ctx.arc(p.x, p.y, f.u * (hi ? 0.012 : 0.008), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = color(f, "text", "text");
        ctx.font = font(f, hi ? theme.weights.heading : theme.weights.body, labelSize);
        ctx.textBaseline = "bottom";
        ctx.fillText(fmtNum(e.values[k], e.unit), p.x, p.y - f.u * 0.018);
      });
      return;
    }
    const bw = step * 0.56;
    e.values.forEach((v, k) => {
      const p = easeOut(clamp01(grow * 1.4 - k * (0.4 / n)));
      const h = (v / span) * plotH * p;
      const x = b.x + step * (k + 0.5) - bw / 2;
      ctx.fillStyle = colorOf(k);
      roundRect(ctx, x, Math.min(zeroY, zeroY - h), bw, Math.abs(h), Math.min(bw * 0.12, theme.radius * f.u));
      ctx.fill();
      if (p > 0.95) {
        ctx.fillStyle = color(f, "text", "text");
        ctx.font = font(f, e.highlight === k ? theme.weights.title : theme.weights.heading, labelSize * (e.highlight === k ? 1.15 : 1));
        ctx.textAlign = "center";
        ctx.textBaseline = v >= 0 ? "bottom" : "top";
        ctx.fillText(fmtNum(v, e.unit), x + bw / 2, zeroY - h + (v >= 0 ? -labelSize * 0.35 : labelSize * 0.35));
      }
    });
  });
}

function drawCounter(f: Frame, e: Extract<MotionElement, { type: "counter" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const a = elementAnim(f, e);
  const p = e.enter === "none" ? 1 : easeOut(clamp01((f.local - startOf(f, e)) / 1.4));
  const v = e.value * p;
  const text = `${e.prefix}${v.toLocaleString("ko-KR", { minimumFractionDigits: e.decimals, maximumFractionDigits: e.decimals })}${e.suffix}`;
  const finalText = `${e.prefix}${e.value.toLocaleString("ko-KR", { minimumFractionDigits: e.decimals, maximumFractionDigits: e.decimals })}${e.suffix}`;
  const labelH = e.label ? theme.sizes.body * f.u * 1.5 : 0;
  // Size the number on its final text so it does not jump while counting.
  const num = fit(f, finalText, theme.weights.title, theme.sizes.number * f.u, b.w, b.h - labelH, 1.05);
  withAnim(f, { ...a, reveal: 1 }, b, () => {
    ctx.font = font(f, theme.weights.title, num.size);
    ctx.fillStyle = color(f, "accent", "accent");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const cy = b.y + (b.h - labelH) / 2;
    if (emphasisAt(f, e, "glow") > 0) {
      ctx.shadowColor = color(f, "accent", "accent");
      ctx.shadowBlur = num.size * 0.4 * emphasisAt(f, e, "glow");
    }
    ctx.fillText(text, b.x + b.w / 2, cy);
    ctx.shadowBlur = 0;
    if (e.label) {
      const lab = fit(f, e.label, theme.weights.body, theme.sizes.body * f.u, b.w, labelH * 1.4, 1.25);
      ctx.font = font(f, theme.weights.body, lab.size);
      ctx.fillStyle = color(f, "muted", "muted");
      lab.lines.forEach((l, i) => ctx.fillText(l, b.x + b.w / 2, cy + num.size * 0.62 + lab.size * (0.6 + i * 1.25)));
    }
  });
}

function drawTable(f: Frame, e: Extract<MotionElement, { type: "table" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const theme = f.theme;
  const base = elementAnim(f, e);
  if (base.alpha <= 0.001) return;
  const cols = Math.max(e.header.length, ...e.rows.map((r) => r.length), 1);
  const nRows = e.rows.length + (e.header.length ? 1 : 0);
  const rowH = b.h / Math.max(1, nRows);
  const colW = b.w / cols;
  const size = Math.min(theme.sizes.body * f.u * 0.9, rowH * 0.42);
  const pad = size * 0.6;
  const cell = (text: string, x: number, y: number, weight: number, fill: string) => {
    const t = fit(f, text, weight, size, colW - pad * 2, rowH * 0.9, 1.2);
    ctx.font = font(f, weight, t.size);
    ctx.fillStyle = fill;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    t.lines.forEach((l, i) => ctx.fillText(l, x + pad, y + rowH / 2 + (i - (t.lines.length - 1) / 2) * t.size * 1.2));
  };
  let y = b.y;
  if (e.header.length) {
    const a = { ...base };
    withAnim(f, a, { x: b.x, y, w: b.w, h: rowH }, () => {
      ctx.fillStyle = color(f, "surface", "surface");
      roundRect(ctx, b.x, y, b.w, rowH, theme.radius * f.u * 0.6);
      ctx.fill();
      e.header.forEach((h, c) => cell(h, b.x + colW * c, y, theme.weights.heading, color(f, "text", "text")));
    });
    y += rowH;
  }
  e.rows.forEach((row, r) => {
    const a = itemAnim(f, e, startOf(f, e) + (r + 1) * 0.25, "rise");
    const ry = y;
    withAnim(f, a, { x: b.x, y: ry, w: b.w, h: rowH }, () => {
      ctx.strokeStyle = color(f, "line", "line");
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(b.x, ry + rowH);
      ctx.lineTo(b.x + b.w, ry + rowH);
      ctx.stroke();
      row.forEach((v, c) => cell(v, b.x + colW * c, ry, c === 0 ? theme.weights.heading : theme.weights.body, c === 0 ? color(f, "text", "text") : color(f, "muted", "muted")));
    });
    y += rowH;
  });
}

function drawIconEl(f: Frame, e: Extract<MotionElement, { type: "icon" }>) {
  const b = px(f, e.box);
  const a = elementAnim(f, e);
  withAnim(f, a, b, () => {
    const s = Math.min(b.w, b.h);
    if (emphasisAt(f, e, "glow") > 0) {
      f.ctx.shadowColor = color(f, "accent", "accent");
      f.ctx.shadowBlur = s * 0.3 * emphasisAt(f, e, "glow");
    }
    drawIcon(f.ctx, e.icon, b.x + b.w / 2, b.y + b.h / 2, s * 0.92, color(f, e.color, "accent"));
  });
}

function arrowHead(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - s * Math.cos(ang - 0.45), y - s * Math.sin(ang - 0.45));
  ctx.lineTo(x - s * Math.cos(ang + 0.45), y - s * Math.sin(ang + 0.45));
  ctx.closePath();
  ctx.fill();
}

function drawLine(f: Frame, x1: number, y1: number, x2: number, y2: number, p: number, c: string, arrow: boolean) {
  const ctx = f.ctx;
  const x = x1 + (x2 - x1) * p;
  const y = y1 + (y2 - y1) * p;
  ctx.strokeStyle = c;
  ctx.fillStyle = c;
  ctx.lineWidth = Math.max(2.5, f.u * 0.004);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x, y);
  ctx.stroke();
  if (arrow && p > 0.05) arrowHead(ctx, x, y, Math.atan2(y2 - y1, x2 - x1), f.u * 0.022);
}

function drawShape(f: Frame, e: Extract<MotionElement, { type: "shape" }>) {
  const ctx = f.ctx;
  const b = px(f, e.box);
  const a = elementAnim(f, e);
  const c = color(f, e.color, e.shape === "rect" ? "surface" : "accent");
  withAnim(f, { ...a, reveal: 1 }, b, () => {
    if (e.shape === "line" || e.shape === "arrow") {
      drawLine(f, b.x, b.y, b.x + b.w, b.y + b.h, e.enter === "draw" || e.enter === "wipe" ? a.reveal : 1, c, e.shape === "arrow");
      return;
    }
    const k = e.enter === "draw" ? a.reveal : 1;
    ctx.beginPath();
    if (e.shape === "circle") ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
    else ctx.roundRect(b.x, b.y, b.w * (e.enter === "wipe" ? a.reveal : 1), b.h, Math.min(f.theme.radius * f.u, b.w / 2, b.h / 2));
    if (e.fill && k >= 1) {
      ctx.fillStyle = e.shape === "circle" && !e.color ? withAlpha(f.theme.colors.accent, 0.14) : c;
      ctx.fill();
    } else {
      ctx.strokeStyle = c;
      ctx.lineWidth = Math.max(2.5, f.u * 0.004);
      ctx.stroke();
    }
  });
}

/** Where the segment from the centre of `b` towards (tx, ty) leaves the box. */
function edgePoint(b: { x: number; y: number; w: number; h: number }, tx: number, ty: number, gap: number) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  const k = 1 / Math.max(Math.abs(dx) / (b.w / 2 + gap) || 1e-9, Math.abs(dy) / (b.h / 2 + gap) || 1e-9);
  return { x: cx + dx * Math.min(k, 1), y: cy + dy * Math.min(k, 1) };
}

function connectorEnds(f: Frame, spec: MotionSpec, e: Extract<MotionElement, { type: "connector" }>) {
  const from = spec.elements.find((x) => x.id === e.from);
  const to = spec.elements.find((x) => x.id === e.to);
  if (!from || !to) return null;
  const a = px(f, from.box);
  const b = px(f, to.box);
  const gap = f.u * 0.012;
  const p1 = edgePoint(a, b.x + b.w / 2, b.y + b.h / 2, gap);
  const p2 = edgePoint(b, a.x + a.w / 2, a.y + a.h / 2, gap);
  return { p1, p2 };
}

function drawConnector(f: Frame, spec: MotionSpec, e: Extract<MotionElement, { type: "connector" }>) {
  const ends = connectorEnds(f, spec, e);
  if (!ends) return;
  const a = elementAnim(f, e);
  if (a.alpha <= 0.001) return;
  const { p1, p2 } = ends;
  const ctx = f.ctx;
  ctx.save();
  ctx.globalAlpha *= a.alpha;
  const p = e.enter === "draw" || e.enter === "wipe" ? a.reveal : 1;
  drawLine(f, p1.x, p1.y, p2.x, p2.y, p, color(f, "muted", "muted"), true);
  if (e.label && p >= 1) {
    const size = f.theme.sizes.label * f.u;
    ctx.font = font(f, f.theme.weights.heading, size);
    const w = ctx.measureText(e.label).width + size;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    ctx.fillStyle = f.bg === "dark" ? f.theme.colors.dark : f.bg === "accent" ? f.theme.colors.accentBg : f.bg === "tint" ? f.theme.colors.tint : f.theme.colors.page;
    roundRect(ctx, mx - w / 2, my - size * 0.8, w, size * 1.6, size * 0.8);
    ctx.fill();
    ctx.fillStyle = color(f, "accent", "accent");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(e.label, mx, my + size * 0.04);
  }
  ctx.restore();
}

function drawElement(f: Frame, spec: MotionSpec, e: MotionElement) {
  switch (e.type) {
    case "text":
      return drawText(f, e);
    case "bullets":
      return drawBullets(f, e);
    case "steps":
      return drawSteps(f, e);
    case "cards":
      return drawCards(f, e);
    case "timeline":
      return drawTimeline(f, e);
    case "chart":
      return drawChart(f, e);
    case "counter":
      return drawCounter(f, e);
    case "table":
      return drawTable(f, e);
    case "icon":
      return drawIconEl(f, e);
    case "shape":
      return drawShape(f, e);
    case "connector":
      return drawConnector(f, spec, e);
  }
}

/** Draws a whole slide at local time into ctx (W x H). */
export function drawMotion(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, spec: MotionSpec, local: number, theme = activeTheme) {
  const f: Frame = { ctx, W, H, u: Math.min(W, H), theme, bg: spec.background, local, duration: scene.duration, cues: cueTimes(scene.narration, scene.duration) };
  ctx.save();
  drawBackground(f, spec.decor);
  for (const e of spec.elements) {
    ctx.save();
    drawElement(f, spec, e);
    ctx.restore();
  }
  ctx.restore();
}

// ---------- geometry for selection ----------

function elementRect(f: Frame, spec: MotionSpec, e: MotionElement): ElementBox | null {
  if (e.type === "connector") {
    const ends = connectorEnds(f, spec, e);
    if (!ends) return null;
    const pad = f.u * 0.015;
    const x = Math.min(ends.p1.x, ends.p2.x) - pad;
    const y = Math.min(ends.p1.y, ends.p2.y) - pad;
    return { x, y, w: Math.abs(ends.p2.x - ends.p1.x) + pad * 2, h: Math.abs(ends.p2.y - ends.p1.y) + pad * 2 };
  }
  return px(f, e.box);
}

function frameFor(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, spec: MotionSpec, local: number): Frame {
  return { ctx, W, H, u: Math.min(W, H), theme: activeTheme, bg: spec.background, local, duration: scene.duration, cues: cueTimes(scene.narration, scene.duration) };
}

let measureCtx: CanvasRenderingContext2D | null = null;
function scratch(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d")!;
  return measureCtx;
}

/** Whether element e is on screen at `local` (appeared and not yet gone). */
function visibleAt(f: Frame, e: MotionElement): boolean {
  if (f.local < startOf(f, e)) return false;
  if (e.exit) {
    const te = timeOf(e.exit, f.cues, f.duration);
    if (te !== null && f.local > te + 0.45) return false;
  }
  return true;
}

// ---------- quality check for the model ----------

/**
 * Text that does not fit its box even after shrinking, and elements that end
 * up off the frame: sent back to the model once so it can fix the layout.
 */
export function motionLayoutProblems(scene: Scene, rawSpec: unknown, aspect: Aspect, themeId?: string): string[] {
  const spec = cleanMotionSpec(rawSpec).spec;
  const d = designSize(aspect);
  const f: Frame = { ...frameFor(scratch(), d.w, d.h, scene, spec, scene.duration), theme: themeById(themeId) };
  const out: string[] = [];
  for (const e of spec.elements) {
    const [x, y, w, h] = e.box;
    if (x < 0 || y < 0 || x + w > 100.5 || y + h > 100.5) out.push(`"${e.id}" box [${e.box.join(", ")}] goes off the frame`);
    if (e.type === "text") {
      const role = ROLE[e.role];
      const b = px(f, e.box);
      const ft = fit(f, e.text, f.theme.weights[role.weight], f.theme.sizes[role.size] * f.u, b.w, b.h, e.role === "title" ? 1.18 : 1.32);
      if (ft.overflow > 1.05) out.push(`text "${e.id}" does not fit its box (needs about ${Math.round(ft.overflow * 100)}% of the box height even at the smallest size): shorten the text or enlarge the box`);
      else if (ft.size < f.theme.sizes[role.size] * f.u * 0.7) out.push(`text "${e.id}" only fits at ${Math.round((ft.size / (f.theme.sizes[role.size] * f.u)) * 100)}% of its ${e.role} size: shorten it or enlarge the box`);
    }
  }
  return out;
}

// ---------- renderer adapter ----------

let canvas: HTMLCanvasElement | null = null;

function render(scene: Scene, local: number, W: number, H: number): FrameImage | string {
  const spec = motionSpecOf(scene);
  if (!spec) return scene.status === "error" ? "슬라이드 생성 실패" : scene.status === "generating" ? "슬라이드를 만드는 중…" : "슬라이드 대기 중";
  if (!canvas) canvas = document.createElement("canvas");
  const w = Math.max(2, Math.round(W));
  const h = Math.max(2, Math.round(H));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  drawMotion(ctx, w, h, scene, spec, local);
  return { image: canvas, sx: 0, sy: 0, sw: w, sh: h };
}

/** PNG of the slide at `local` (short side 720), with the element outlined: shown to the model when editing. */
export function motionSnapshot(scene: Scene, local: number, aspect: Aspect, element?: string): { image: ImageInput; w: number; h: number; boxed: boolean } | string {
  const spec = motionSpecOf(scene);
  if (!spec) return "슬라이드가 아직 없습니다";
  const d = designSize(aspect);
  const k = 720 / Math.min(d.w, d.h);
  const w = Math.round(d.w * k);
  const h = Math.round(d.h * k);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  drawMotion(ctx, w, h, scene, spec, local);
  let boxed = false;
  const el = element ? spec.elements.find((e) => e.id === element) : undefined;
  if (el) {
    const r = elementRect(frameFor(ctx, w, h, scene, spec, local), spec, el);
    if (r) {
      ctx.save();
      ctx.strokeStyle = "#ff2d55";
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 6]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
      boxed = true;
    }
  }
  return { image: { mediaType: "image/png", base64: c.toDataURL("image/png").split(",")[1] ?? "" }, w, h, boxed };
}

const adapter: ExternalRenderer = {
  render,
  elements(scene) {
    const spec = motionSpecOf(scene);
    return spec ? spec.elements.map((e) => ({ key: e.id, label: `${e.id} · ${MOTION_TYPE_LABEL[e.type]}` })) : [];
  },
  hitTest(scene, local, x, y, W, H) {
    const spec = motionSpecOf(scene);
    if (!spec) return [];
    const f = frameFor(scratch(), W, H, scene, spec, local);
    const hits: string[] = [];
    for (const e of [...spec.elements].reverse()) {
      if (!visibleAt(f, e)) continue;
      const r = elementRect(f, spec, e);
      if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) hits.push(e.id);
    }
    // Small things on top of big ones are what the user means.
    return hits.sort((a, b) => {
      const ra = elementRect(f, spec, spec.elements.find((e) => e.id === a)!)!;
      const rb = elementRect(f, spec, spec.elements.find((e) => e.id === b)!)!;
      return ra.w * ra.h - rb.w * rb.h;
    });
  },
  elementBox(scene, element, local, W, H) {
    const spec = motionSpecOf(scene);
    const e = spec?.elements.find((x) => x.id === element);
    if (!spec || !e) return null;
    return elementRect(frameFor(scratch(), W, H, scene, spec, local), spec, e);
  },
  subscribe: () => () => {},
  async prepare() {
    await document.fonts?.ready;
  },
  retain() {},
};

registerExternalRenderer("motion", adapter);
