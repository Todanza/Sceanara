import type { Layer, LayerPart, PartKeyframe, Project, Scene, SceneFormat } from "../types";
import { sceneFormat } from "../types";
import { sliceLayer } from "./svg";
import { designSize } from "../types";

export const FONT = `"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`;

// ---------- external frame sources (3D scenes) ----------

/** A region of an image to compose as the scene picture. */
export interface FrameImage {
  image: CanvasImageSource;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface ElementBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Renders scenes of a format the canvas cannot draw itself (3D scenes drawn
 * with WebGL). Everything else (subtitles, transitions, highlight, hit
 * testing order) stays in this file.
 */
export interface ExternalRenderer {
  /** The picture at local time, or a status/error label to show instead. */
  render(scene: Scene, local: number, W: number, H: number): FrameImage | string;
  /** Named elements the user may pick. */
  elements(scene: Scene): { key: string; label: string }[];
  /** Elements under canvas point (px, py), topmost first. */
  hitTest(scene: Scene, local: number, px: number, py: number, W: number, H: number): string[];
  elementBox(scene: Scene, element: string, local: number, W: number, H: number): ElementBox | null;
  /** Called when a picture becomes available later (assets loaded). */
  subscribe(fn: () => void): () => void;
  /** Loads everything the scenes need so render() is synchronous afterwards. */
  prepare(scenes: Scene[]): Promise<void>;
  retain(scenes: Scene[]): void;
}

const external = new Map<SceneFormat, ExternalRenderer>();

export function registerExternalRenderer(format: SceneFormat, r: ExternalRenderer) {
  external.set(format, r);
}

export const externalRenderer = (scene: Scene): ExternalRenderer | undefined => external.get(sceneFormat(scene));

export function subscribeExternal(fn: () => void): () => void {
  const offs = Array.from(external.values()).map((r) => r.subscribe(fn));
  return () => offs.forEach((off) => off());
}

export async function prepareExternal(scenes: Scene[]): Promise<void> {
  for (const [format, r] of external) await r.prepare(scenes.filter((s) => sceneFormat(s) === format));
}

export function retainExternal(scenes: Scene[]): void {
  for (const r of external.values()) r.retain(scenes);
}
const TRANSITION = 0.6;
const ENTER = 0.7;

/** Rasterises SVG strings into <img> elements once and serves them synchronously. */
export class AssetCache {
  private pending = new Map<string, Promise<HTMLImageElement | null>>();
  private ready = new Map<string, HTMLImageElement | null>();
  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  peek(svg: string): HTMLImageElement | null | undefined {
    if (!svg) return null;
    if (this.ready.has(svg)) return this.ready.get(svg);
    void this.load(svg);
    return undefined;
  }

  load(svg: string): Promise<HTMLImageElement | null> {
    let p = this.pending.get(svg);
    if (!p) {
      p = (async () => {
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const img = new Image();
        img.src = url;
        try {
          await img.decode();
          this.ready.set(svg, img);
          return img;
        } catch {
          this.ready.set(svg, null);
          return null;
        } finally {
          this.listeners.forEach((fn) => fn());
        }
      })();
      this.pending.set(svg, p);
    }
    return p;
  }

  private alphaMaps = new Map<string, { w: number; h: number; data: Uint8ClampedArray } | null>();

  /**
   * Opacity (0..255) of the rasterised SVG at normalised position (u, v),
   * taking the maximum over a small neighbourhood so thin strokes stay clickable.
   * Returns 255 when the image is not available, so hit-testing falls back to the box.
   */
  alphaAt(svg: string, u: number, v: number): number {
    if (u < 0 || v < 0 || u > 1 || v > 1) return 0;
    let map = this.alphaMaps.get(svg);
    if (map === undefined) {
      const img = this.peek(svg);
      if (!img) return 255;
      const k = Math.min(1, 256 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 256) * k));
      const h = Math.max(1, Math.round((img.naturalHeight || 256) * k));
      try {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(img, 0, 0, w, h);
        map = { w, h, data: g.getImageData(0, 0, w, h).data };
      } catch {
        map = null;
      }
      this.alphaMaps.set(svg, map);
    }
    if (!map) return 255;
    const cx = Math.round(u * (map.w - 1));
    const cy = Math.round(v * (map.h - 1));
    let best = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
        best = Math.max(best, map.data[(y * map.w + x) * 4 + 3]);
      }
    }
    return best;
  }

  async loadScenes(scenes: Scene[]): Promise<void> {
    await Promise.all(sceneAssets(scenes).map((svg) => this.load(svg)));
  }

  /** Drops images that are no longer referenced by any scene. */
  retain(scenes: Scene[]): void {
    const keep = new Set(sceneAssets(scenes));
    for (const key of Array.from(this.pending.keys())) {
      if (!keep.has(key)) {
        const img = this.ready.get(key);
        if (img) URL.revokeObjectURL(img.src);
        this.pending.delete(key);
        this.ready.delete(key);
        this.alphaMaps.delete(key);
      }
    }
  }
}

/** Every SVG string a set of scenes needs rasterised, part slices included. */
export function sceneAssets(scenes: Scene[]): string[] {
  const out: string[] = [];
  for (const s of scenes) {
    if (s.background) out.push(s.background);
    for (const l of s.layers) {
      if (!l.svg) continue;
      out.push(l.svg);
      const parts = l.parts?.filter((x) => x.keyframes?.length) ?? [];
      if (parts.length) {
        const slices = sliceLayer(l.svg, parts.map((x) => x.id));
        out.push(slices.base, ...Object.values(slices.parts));
      }
    }
  }
  return out;
}

export function totalDuration(scenes: Scene[]): number {
  return scenes.reduce((a, s) => a + s.duration, 0);
}

export function sceneStarts(scenes: Scene[]): number[] {
  const out: number[] = [];
  let t = 0;
  for (const s of scenes) {
    out.push(t);
    t += s.duration;
  }
  return out;
}

export function sceneAt(scenes: Scene[], t: number): { index: number; local: number } {
  let acc = 0;
  for (let i = 0; i < scenes.length; i++) {
    if (t < acc + scenes[i].duration || i === scenes.length - 1) return { index: i, local: Math.max(0, Math.min(t - acc, scenes[i].duration)) };
    acc += scenes[i].duration;
  }
  return { index: -1, local: 0 };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const backOut = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

interface LayerGeometry {
  cx: number;
  cy: number;
  /** Drawn size before scale/rotation (aspect-fit inside the layer box). */
  w: number;
  h: number;
  scale: number;
  rotate: number;
  alpha: number;
}

/** Where a layer is drawn at local time `local`, in design-space pixels. */
function layerGeometry(layer: Layer, img: HTMLImageElement | null | undefined, p: number, local: number, dw: number, dh: number): LayerGeometry {
  const enterT = clamp01(local / ENTER);
  let alpha = 1;
  let ox = 0;
  let oy = 0;
  let pop = 1;
  switch (layer.enter) {
    case "fade":
      alpha = enterT;
      break;
    case "pop":
      alpha = clamp01(enterT * 2);
      pop = Math.max(0.01, backOut(enterT));
      break;
    case "slide-left":
      ox = -(1 - easeOut(enterT)) * dw * 0.35;
      alpha = enterT;
      break;
    case "slide-right":
      ox = (1 - easeOut(enterT)) * dw * 0.35;
      alpha = enterT;
      break;
    case "slide-up":
      oy = (1 - easeOut(enterT)) * dh * 0.3;
      alpha = enterT;
      break;
  }
  const m = layer.motion ?? {};
  const iw = img?.naturalWidth || layer.w;
  const ih = img?.naturalHeight || layer.h;
  const k = Math.min(layer.w / iw, layer.h / ih);
  return {
    cx: layer.x + layer.w / 2 + (m.dx ?? 0) * p + ox,
    cy: layer.y + layer.h / 2 + (m.dy ?? 0) * p + oy,
    w: iw * k,
    h: ih * k,
    scale: (1 + ((m.scale ?? 1) - 1) * p) * pop,
    rotate: (((m.rotate ?? 0) * p) * Math.PI) / 180,
    alpha,
  };
}

interface PartState {
  rotate: number;
  dx: number;
  dy: number;
  scale: number;
  opacity: number;
}

/** Interpolated state of a part at local scene time. */
export function partState(part: LayerPart, local: number, duration: number): PartState {
  const kfs = part.keyframes;
  const out: PartState = { rotate: 0, dx: 0, dy: 0, scale: 1, opacity: 1 };
  if (!kfs.length) return out;
  const period = part.period && part.period > 0.05 ? part.period : 2;
  const t = part.loop === false ? clamp01(local / Math.max(duration, 0.01)) : ((local % period) + period) % period / period;
  let a = kfs[0];
  let b = kfs[kfs.length - 1];
  for (let i = 0; i < kfs.length - 1; i++) {
    if (t >= kfs[i].t && t <= kfs[i + 1].t) {
      a = kfs[i];
      b = kfs[i + 1];
      break;
    }
  }
  const span = b.t - a.t;
  const u = span > 0 ? easeInOut(clamp01((t - a.t) / span)) : 0;
  const pick = (k: keyof PartKeyframe, d: number) => {
    const va = a[k] ?? d;
    const vb = b[k] ?? d;
    return va + (vb - va) * u;
  };
  out.rotate = pick("rotate", 0);
  out.dx = pick("dx", 0);
  out.dy = pick("dy", 0);
  out.scale = pick("scale", 1);
  out.opacity = clamp01(pick("opacity", 1));
  return out;
}

function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  img: HTMLImageElement,
  p: number,
  local: number,
  duration: number,
  dw: number,
  dh: number,
  cache: AssetCache,
) {
  const g = layerGeometry(layer, img, p, local, dw, dh);
  ctx.save();
  ctx.globalAlpha *= g.alpha;
  ctx.translate(g.cx, g.cy);
  ctx.rotate(g.rotate);
  ctx.scale(g.scale, g.scale);
  const parts = layer.parts?.filter((x) => x.keyframes?.length) ?? [];
  if (!parts.length) {
    ctx.drawImage(img, -g.w / 2, -g.h / 2, g.w, g.h);
    ctx.restore();
    return;
  }
  const slices = sliceLayer(layer.svg, parts.map((x) => x.id));
  const base = cache.peek(slices.base);
  // Fall back to the flat image while the slices are still rasterising.
  if (!base) {
    ctx.drawImage(img, -g.w / 2, -g.h / 2, g.w, g.h);
    ctx.restore();
    return;
  }
  const [vx, vy, vw, vh] = slices.viewBox;
  const k = g.w / vw; // viewBox unit -> drawn px (aspect-fit, so the same on both axes)
  ctx.drawImage(base, -g.w / 2, -g.h / 2, g.w, g.h);
  for (const part of parts) {
    const slice = slices.parts[part.id];
    const pimg = slice ? cache.peek(slice) : null;
    if (!pimg) continue;
    const st = partState(part, local, duration);
    const [px, py] = part.pivot ?? [vx + vw / 2, vy + vh / 2];
    const ox = -g.w / 2 + (px - vx) * k;
    const oy = -g.h / 2 + (py - vy) * k;
    ctx.save();
    ctx.globalAlpha *= st.opacity;
    ctx.translate(ox + st.dx * k, oy + st.dy * k);
    ctx.rotate((st.rotate * Math.PI) / 180);
    ctx.scale(st.scale, st.scale);
    ctx.translate(-ox, -oy);
    ctx.drawImage(pimg, -g.w / 2, -g.h / 2, g.w, g.h);
    ctx.restore();
  }
  ctx.restore();
}

/** Camera transform for a scene at local time: design point -> canvas point. */
function camera(project: Project, scene: Scene, local: number, W: number) {
  const d = designSize(project.style.aspect);
  const e = easeInOut(clamp01(local / scene.duration));
  const { from, to } = scene.camera;
  const z = from.zoom + (to.zoom - from.zoom) * e;
  const fx = from.x + (to.x - from.x) * e;
  const fy = from.y + (to.y - from.y) * e;
  const cx = Math.min(1 - 0.5 / z, Math.max(0.5 / z, fx)) * d.w;
  const cy = Math.min(1 - 0.5 / z, Math.max(0.5 / z, fy)) * d.h;
  return { d, z, cx, cy, s: (W / d.w) * z };
}

export const BACKGROUND_ELEMENT = "__background__";

export interface ElementRef {
  sceneId: string;
  element: string;
}

/** Canvas-space bounding box of a layer at time t (rotation ignored). */
function layerBox(project: Project, scene: Scene, layer: Layer, local: number, W: number, H: number, cache: AssetCache) {
  const cam = camera(project, scene, local, W);
  const g = layerGeometry(layer, cache.peek(layer.svg), clamp01(local / scene.duration), local, cam.d.w, cam.d.h);
  const w = g.w * g.scale * cam.s;
  const h = g.h * g.scale * cam.s;
  const x = (g.cx - cam.cx) * cam.s + W / 2 - w / 2;
  const y = (g.cy - cam.cy) * cam.s + H / 2 - h / 2;
  return { x, y, w, h };
}

/** Minimum opacity (0..255) for a click to count as hitting a layer. */
const HIT_ALPHA = 40;

/**
 * Every element under canvas point (px, py) at time t, topmost first, ending
 * with the background. A layer only counts where it is actually painted, so
 * large mostly-transparent layers (fog, glow, fireflies) do not swallow clicks.
 */
export function hitTestAll(project: Project, t: number, px: number, py: number, W: number, H: number, cache: AssetCache): ElementRef[] {
  if (!project.scenes.length) return [];
  const { index, local } = sceneAt(project.scenes, t);
  const scene = project.scenes[index];
  if (sceneFormat(scene) === "html") return [{ sceneId: scene.id, element: BACKGROUND_ELEMENT }];
  const ext = externalRenderer(scene);
  if (ext) return [...ext.hitTest(scene, local, px, py, W, H).map((element) => ({ sceneId: scene.id, element })), { sceneId: scene.id, element: BACKGROUND_ELEMENT }];
  const cam = camera(project, scene, local, W);
  const p = clamp01(local / scene.duration);
  const hits: ElementRef[] = [];
  for (const layer of [...scene.layers].reverse()) {
    const g = layerGeometry(layer, cache.peek(layer.svg), p, local, cam.d.w, cam.d.h);
    // Canvas point -> design space -> layer-local (undo translate, rotate, scale).
    const dx = (px - W / 2) / cam.s + cam.cx - g.cx;
    const dy = (py - H / 2) / cam.s + cam.cy - g.cy;
    const cos = Math.cos(-g.rotate);
    const sin = Math.sin(-g.rotate);
    const lx = (dx * cos - dy * sin) / g.scale;
    const ly = (dx * sin + dy * cos) / g.scale;
    const u = lx / g.w + 0.5;
    const v = ly / g.h + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    if (cache.alphaAt(layer.svg, u, v) >= HIT_ALPHA) hits.push({ sceneId: scene.id, element: layer.name });
  }
  hits.push({ sceneId: scene.id, element: BACKGROUND_ELEMENT });
  return hits;
}

/** Topmost element under canvas point (px, py) at time t. */
export function hitTest(project: Project, t: number, px: number, py: number, W: number, H: number, cache: AssetCache): ElementRef | null {
  return hitTestAll(project, t, px, py, W, H, cache)[0] ?? null;
}

/** Outlines the selected element if it belongs to the scene shown at time t. */
export function drawHighlight(ctx: CanvasRenderingContext2D, W: number, H: number, project: Project, t: number, sel: ElementRef, cache: AssetCache) {
  if (!project.scenes.length) return;
  const { index, local } = sceneAt(project.scenes, t);
  const scene = project.scenes[index];
  if (scene.id !== sel.sceneId || sceneFormat(scene) === "html") return;
  const lw = Math.max(2, W / 400);
  let box = { x: lw, y: lw, w: W - lw * 2, h: H - lw * 2 };
  let label = "배경";
  const ext = externalRenderer(scene);
  if (ext && sel.element !== BACKGROUND_ELEMENT) {
    const b = ext.elementBox(scene, sel.element, local, W, H);
    if (!b) return;
    box = b;
    label = sel.element;
  } else if (ext) {
    label = "장면 전체";
  } else if (sel.element !== BACKGROUND_ELEMENT) {
    const layer = scene.layers.find((l) => l.name === sel.element);
    if (!layer) return;
    box = layerBox(project, scene, layer, local, W, H, cache);
    label = layer.name;
  }
  ctx.save();
  ctx.strokeStyle = "#ffd84d";
  ctx.lineWidth = lw;
  ctx.setLineDash([lw * 4, lw * 3]);
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.setLineDash([]);
  const fs = Math.max(11, W / 70);
  ctx.font = `700 ${fs}px ${FONT}`;
  const tw = ctx.measureText(label).width + fs;
  const ly = Math.max(0, box.y - fs * 1.6);
  ctx.fillStyle = "#ffd84d";
  ctx.fillRect(Math.max(0, box.x), ly, tw, fs * 1.5);
  ctx.fillStyle = "#1a1a1a";
  ctx.textBaseline = "middle";
  ctx.fillText(label, Math.max(0, box.x) + fs / 2, ly + fs * 0.78);
  ctx.restore();
}

function drawPlaceholder(ctx: CanvasRenderingContext2D, d: { w: number; h: number }, label: string, top = "#2a2f45", bottom = "#151827") {
  const g = ctx.createLinearGradient(0, 0, 0, d.h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, d.w, d.h);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = `600 ${d.h * 0.04}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  wrap(ctx, label, d.w * 0.8).forEach((line, i, all) => ctx.fillText(line, d.w / 2, d.h / 2 + (i - (all.length - 1) / 2) * d.h * 0.055));
}

/** 3D scenes: the external renderer draws the whole picture (its program owns the camera, so the Ken Burns camera is not applied). */
function drawExternalScene(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, local: number, alpha: number, ext: ExternalRenderer) {
  const out = ext.render(scene, local, W, H);
  ctx.save();
  ctx.globalAlpha = alpha;
  if (typeof out === "string") drawPlaceholder(ctx, { w: W, h: H }, `${scene.title} · ${out}`, "#1d2a2e", "#0f1518");
  else ctx.drawImage(out.image, out.sx, out.sy, out.sw, out.sh, 0, 0, W, H);
  ctx.restore();
}

function drawScene(ctx: CanvasRenderingContext2D, W: number, H: number, project: Project, scene: Scene, local: number, alpha: number, cache: AssetCache) {
  const p = clamp01(local / scene.duration);
  const { d, cx, cy, s: scale } = camera(project, scene, local, W);
  const ext = externalRenderer(scene);
  if (ext) {
    drawExternalScene(ctx, W, H, scene, local, alpha, ext);
    drawCaption(ctx, W, H, scene, local, alpha);
    return;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(W / 2, H / 2);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  const bg = sceneFormat(scene) === "html" ? null : cache.peek(scene.background);
  if (bg) {
    ctx.drawImage(bg, 0, 0, d.w, d.h);
  } else if (sceneFormat(scene) === "html") {
    const g = ctx.createLinearGradient(0, 0, 0, d.h);
    g.addColorStop(0, "#1f2a3a");
    g.addColorStop(1, "#0f141c");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, d.w, d.h);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `600 ${d.h * 0.04}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${scene.title} · HTML 장면 (미리보기는 앱에서, 내보내기는 렌더 워커로)`, d.w / 2, d.h / 2);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, d.h);
    g.addColorStop(0, "#2a2f45");
    g.addColorStop(1, "#151827");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, d.w, d.h);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `600 ${d.h * 0.04}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = scene.status === "error" ? "그림 생성 실패" : scene.status === "generating" ? "그리는 중…" : "그림 대기 중";
    ctx.fillText(`${scene.title} · ${label}`, d.w / 2, d.h / 2);
  }
  for (const layer of scene.layers) {
    const img = cache.peek(layer.svg);
    if (img) drawLayer(ctx, layer, img, p, local, scene.duration, d.w, d.h, cache);
  }
  ctx.restore();
  drawCaption(ctx, W, H, scene, local, alpha);
}

function drawCaption(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, local: number, alpha: number) {
  if (scene.caption?.text) {
    const size = Math.min(W, H) * 0.075;
    ctx.save();
    ctx.globalAlpha = alpha * clamp01(local / 0.5);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = size * 0.35;
    ctx.fillStyle = "#fff";
    const y = scene.caption.position === "top" ? H * 0.14 : scene.caption.position === "center" ? H * 0.5 : H * 0.68;
    wrap(ctx, scene.caption.text, W * 0.86).forEach((line, i, all) => ctx.fillText(line, W / 2, y + (i - (all.length - 1) / 2) * size * 1.2));
    ctx.restore();
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (ctx.measureText(next).width <= maxWidth || !line.trim()) {
        line = next;
        // A single over-long token (e.g. no spaces): break by characters.
        while (ctx.measureText(line).width > maxWidth && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else {
        lines.push(line.trim());
        line = word.trimStart();
      }
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines;
}

/** Splits narration into subtitle cues timed proportionally to their length. */
function subtitleCues(text: string, duration: number, maxLen: number): { text: string; start: number; end: number }[] {
  const sentences = (text.match(/[^.!?。…]+[.!?。…"”']*\s*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
  const groups: string[] = [];
  for (const s of sentences) {
    const last = groups[groups.length - 1];
    if (last && last.length + s.length + 1 <= maxLen) groups[groups.length - 1] = `${last} ${s}`;
    else groups.push(s);
  }
  const total = groups.reduce((a, g) => a + g.length, 0) || 1;
  let t = 0;
  return groups.map((g) => {
    const len = (g.length / total) * duration;
    const cue = { text: g, start: t, end: t + len };
    t += len;
    return cue;
  });
}

function drawSubtitle(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, local: number, alpha: number) {
  if (!scene.narration.trim()) return;
  const portrait = H > W;
  const cues = subtitleCues(scene.narration, scene.duration, portrait ? 36 : 60);
  const cue = cues.find((c) => local >= c.start && local < c.end) ?? cues[cues.length - 1];
  const size = portrait ? W * 0.048 : H * 0.042;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrap(ctx, cue.text, W * (portrait ? 0.84 : 0.8)).slice(0, 3);
  const lh = size * 1.35;
  const boxH = lines.length * lh + size * 0.7;
  const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 1.4;
  const bottom = H * (portrait ? 0.84 : 0.93);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.beginPath();
  ctx.roundRect(W / 2 - boxW / 2, bottom - boxH, boxW, boxH, size * 0.4);
  ctx.fill();
  ctx.fillStyle = "#fff";
  lines.forEach((l, i) => ctx.fillText(l, W / 2, bottom - boxH + size * 0.35 + lh * (i + 0.5)));
  ctx.restore();
}

/** What the preview needs to show HTML scenes in DOM overlays under the canvas. */
export interface FrameOverlays {
  current: { scene: Scene; local: number; alpha: number } | null;
  prev: { scene: Scene; local: number } | null;
}

/**
 * Draws the video frame at time t (seconds) onto a W x H canvas.
 * With `overlayHtml`, HTML scenes are not drawn (the preview shows them as
 * DOM overlays beneath a transparent canvas) and the function returns which
 * ones to show. In a crossfade with an HTML scene the canvas draws the SVG
 * side so the result is a symmetric crossfade either way.
 */
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, project: Project, t: number, cache: AssetCache, overlayHtml = false): FrameOverlays {
  const overlays: FrameOverlays = { current: null, prev: null };
  ctx.save();
  if (overlayHtml) ctx.clearRect(0, 0, W, H);
  else {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
  }
  const scenes = project.scenes;
  if (!scenes.length) {
    ctx.restore();
    return overlays;
  }
  const { index, local } = sceneAt(scenes, t);
  const scene = scenes[index];
  const fading = scene.transition === "fade" && index > 0 && local < TRANSITION;
  const a = fading ? easeInOut(local / TRANSITION) : 1;
  const prev = fading ? scenes[index - 1] : null;
  const isHtml = (s: Scene) => overlayHtml && sceneFormat(s) === "html";
  if (isHtml(scene)) {
    overlays.current = { scene, local, alpha: prev && !isHtml(prev) ? 1 : a };
    // SVG predecessor fades out on top of the HTML overlay.
    if (prev && !isHtml(prev)) drawScene(ctx, W, H, project, prev, prev.duration, 1 - a, cache);
    if (prev && isHtml(prev)) overlays.prev = { scene: prev, local: prev.duration };
  } else {
    if (prev) {
      if (isHtml(prev)) overlays.prev = { scene: prev, local: prev.duration };
      else drawScene(ctx, W, H, project, prev, prev.duration, 1, cache);
    }
    if (!(overlayHtml && sceneFormat(scene) === "html")) drawScene(ctx, W, H, project, scene, local, a, cache);
  }
  if (project.style.subtitles) {
    if (prev) drawSubtitle(ctx, W, H, prev, prev.duration - 0.001, 1 - a);
    drawSubtitle(ctx, W, H, scene, local, a);
  }
  ctx.restore();
  return overlays;
}

/** Single cache shared by the player, thumbnails and exporter. */
export const sharedCache = new AssetCache();
