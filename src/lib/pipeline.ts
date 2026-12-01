import type { Camera, Caption, EnterEffect, Layer, LayerPart, PartKeyframe, Project, Scene, Settings } from "../types";
import { sceneFormat } from "../types";
import { namedElements, replaceElement, sanitizeHtml } from "./html";
import { designSize } from "../types";
import { pool } from "./json";
import { callJson, type Logger } from "./llm";
import {
  BACKGROUND,
  type Task,
  editPlanPrompt,
  elementEditPrompt,
  htmlEditPrompt,
  htmlElementEditPrompt,
  htmlVisualPrompt,
  lecturePlanPrompt,
  motionSpecEditPrompt,
  motionSpecElementEditPrompt,
  motionSpecPrompt,
  lineartSpecPrompt,
  lineartSpecEditPrompt,
  lineartSpecElementEditPrompt,
  motionViewNote,
  storyboardPrompt,
  stylePrompt,
  threeEditPrompt,
  threeElementEditPrompt,
  threeSpecEditPrompt,
  threeSpecElementEditPrompt,
  threeSpecCheckPrompt,
  threeSpecPrompt,
  threeVisualPrompt,
  specViewNote,
  visualEditPrompt,
  visualPrompt,
} from "./prompts";
import { assetByName, assetCatalog, specCatalog } from "./assets3d";
import { checkThreeCode, sharedStage } from "./three-scene";
import { cleanSpec } from "./three-spec";
import { chunkText, excerpt, parseStory } from "./story";
import { sceneStarts } from "./renderer";
import { isCancelled, type ImageInput } from "./platform";
import { sanitizeSvg } from "./svg";
import { cleanMotionSpec } from "./motion-spec";
import { motionLayoutProblems, motionSnapshot } from "./motion-scene";
import "./lineart-scene";
import { cleanLineartSpec, harmoniseCast } from "./lineart-spec";
import { themeById } from "./motion-themes";
import { paletteDrift } from "./production-bible";

export interface Ctx {
  settings: Settings;
  get: () => Project;
  update: (fn: (p: Project) => Project) => void;
  log: Logger;
  cancelled: () => boolean;
  /** Playhead position on the whole timeline (seconds): 3D edits show the model the frame there. */
  playhead?: () => number;
}

let idCounter = 0;
export const newId = () => `s${Date.now().toString(36)}${(idCounter++).toString(36)}`;

// ---------- normalisation of model output ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

function camera(v: unknown, d: Camera): Camera {
  if (!isObj(v)) return d;
  return { zoom: num(v.zoom, d.zoom, 1, 2.5), x: num(v.x, d.x, 0, 1), y: num(v.y, d.y, 0, 1) };
}

function caption(v: unknown): Caption | null {
  if (!isObj(v) || !str(v.text).trim()) return null;
  const pos = str(v.position);
  return { text: str(v.text), position: pos === "center" || pos === "bottom" ? pos : "top" };
}

const ENTER: EnterEffect[] = ["none", "fade", "pop", "slide-left", "slide-right", "slide-up"];

function sceneMeta(raw: unknown, base?: Scene): Scene {
  if (!isObj(raw)) throw new Error("scene is not an object");
  const cam = isObj(raw.camera) ? raw.camera : {};
  const c0 = base?.camera ?? { from: { zoom: 1, x: 0.5, y: 0.5 }, to: { zoom: 1.12, x: 0.5, y: 0.5 } };
  return {
    id: base?.id ?? newId(),
    title: str(raw.title, base?.title ?? "장면"),
    summary: str(raw.summary, base?.summary ?? ""),
    narration: str(raw.narration, base?.narration ?? ""),
    duration: num(raw.duration, base?.duration ?? 5, 1.5, 30),
    mood: str(raw.mood, base?.mood ?? ""),
    visualDescription: str(raw.visualDescription, base?.visualDescription ?? ""),
    camera: { from: camera(cam.from, c0.from), to: camera(cam.to, c0.to) },
    transition: raw.transition === "cut" ? "cut" : raw.transition === "fade" ? "fade" : base?.transition ?? "fade",
    caption: "caption" in raw ? caption(raw.caption) : base?.caption ?? null,
    cast: Array.isArray(raw.cast) ? raw.cast.filter((n): n is string => typeof n === "string" && !!n.trim()).map((n) => n.trim()) : base?.cast,
    format: base?.format,
    html: base?.html,
    three: base?.three,
    motion: base?.motion,
    lineart: base?.lineart,
    background: base?.background ?? "",
    layers: base?.layers ?? [],
    status: hasArt(base) ? "ready" : "pending",
  };
}

/** Whether a scene already has a picture (SVG background or HTML markup). */
export function hasArt(s?: Scene): boolean {
  if (!s) return false;
  const f = sceneFormat(s);
  return f === "html" ? !!s.html : f === "three" ? !!s.three?.code || s.three?.spec !== undefined : f === "motion" ? s.motion?.spec !== undefined : f === "lineart" ? s.lineart?.spec !== undefined : !!s.background;
}

function threeVisual(raw: unknown): { code: string; note: string } {
  if (!isObj(raw)) throw new Error("artwork is not an object");
  const code = str(raw.code);
  const bad = checkThreeCode(code);
  if (bad) throw new Error(bad);
  return { code, note: str(raw.note) };
}

/**
 * Asks the model for a 3D program and test-runs it (build, two updates, a
 * small render). A runtime error is sent back to the model once for a fix.
 */
async function callThree(ctx: Ctx, task: "three-visual" | "three-edit" | "three-element-edit", label: string, prompt: string, duration: number): Promise<{ code: string; note: string }> {
  let extra = "";
  let last = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const art = await callJson(ctx.settings, { task, label: attempt > 1 ? `${label} (오류 수정)` : label, prompt: prompt + extra }, threeVisual, ctx.log);
    if (ctx.cancelled()) return art;
    const err = await sharedStage.test({ code: art.code }, duration, ctx.get().style.aspect);
    if (!err) return art;
    last = err;
    ctx.log(`${label}: 3D 프로그램 실행 오류 (${err})`, "error");
    extra = `\n\nIMPORTANT: Your previous program failed when run: ${err}. Fix the problem and reply again with ONLY the complete JSON object.\n\nPREVIOUS PROGRAM\n<<<CODE\n${art.code}\nCODE>>>`;
  }
  throw new Error(`3D 프로그램 실행 오류: ${last}`);
}

const specAsset = (name: string) => {
  const d = assetByName(name);
  return d ? { kind: d.kind, clips: d.clips } : undefined;
};

/** A scene spec reply: the spec is cleaned (numbers clamped, names checked); unknown assets are errors. */
function threeSpecArt(raw: unknown): { spec: unknown; note: string } {
  if (!isObj(raw)) throw new Error("reply is not an object");
  const { spec, errors } = cleanSpec(raw.spec, specAsset);
  if (errors.length) throw new Error(`invalid spec: ${errors.join("; ")}`);
  return { spec, note: str(raw.note) };
}

/** What a spec edit looks at: the scene before the edit, the instruction, and the element if any. */
interface SpecView {
  scene: Scene;
  instruction: string;
  element?: string;
}

/** Local time of the frame to show the model: the playhead if it is inside the scene, else the middle. */
function viewTime(ctx: Ctx, scene: Scene): number {
  const p = ctx.get();
  const i = p.scenes.findIndex((s) => s.id === scene.id);
  const local = i >= 0 && ctx.playhead ? ctx.playhead() - sceneStarts(p.scenes)[i] : NaN;
  const t = local >= 0 && local < scene.duration ? local : scene.duration / 2;
  return Math.min(Math.max(t, 0.05), Math.max(scene.duration - 0.05, 0.05));
}

async function specFrame(ctx: Ctx, scene: Scene, at: number, element: string | undefined, label: string) {
  const shot = await sharedStage.snapshot(scene, at, ctx.get().style.aspect, element);
  if (typeof shot === "string") {
    ctx.log(`${label}: 미리보기 이미지를 만들지 못했습니다 (${shot})`, "error");
    return null;
  }
  return shot;
}

/** Asks the model for a scene spec and test-builds it; a build error goes back to the model once. */
async function buildSpec(ctx: Ctx, task: Task, label: string, prompt: string, duration: number, images?: ImageInput[]): Promise<{ spec: unknown; note: string }> {
  let extra = "";
  let last = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const art = await callJson(ctx.settings, { task, label: attempt > 1 ? `${label} (오류 수정)` : label, prompt: prompt + extra, images }, threeSpecArt, ctx.log);
    if (ctx.cancelled()) return art;
    const err = await sharedStage.test({ spec: art.spec }, duration, ctx.get().style.aspect);
    if (!err) return art;
    last = err;
    ctx.log(`${label}: 3D 장면 조립 오류 (${err})`, "error");
    extra = `\n\nIMPORTANT: The scene could not be built from your previous spec: ${err}. Fix it and reply again with ONLY the complete JSON object.\n\nPREVIOUS SPEC\n${JSON.stringify(art.spec)}`;
  }
  throw new Error(`3D 장면 조립 오류: ${last}`);
}

/**
 * Spec generation and edits. For an edit (`view`), the model also sees the
 * current frame (with the element boxed), and the result is rendered and
 * reviewed once against the instruction; a failed review gets one retry.
 */
async function callThreeSpec(ctx: Ctx, task: "three-spec" | "three-spec-edit" | "three-spec-element-edit", label: string, prompt: string, duration: number, view?: SpecView): Promise<{ spec: unknown; note: string }> {
  if (!view) return buildSpec(ctx, task, label, prompt, duration);
  const at = viewTime(ctx, view.scene);
  const before = await specFrame(ctx, view.scene, at, view.element, label);
  if (ctx.cancelled()) throw new Error("작업을 중지했습니다");
  if (!before) return buildSpec(ctx, task, label, prompt, duration);
  ctx.log(`${label}: 현재 화면 이미지 첨부 (t=${at.toFixed(1)}s, ${before.w}×${before.h}, ${Math.round((before.image.base64.length * 3) / 4 / 1024)}KB${view.element ? (before.boxed ? ", 요소 상자 표시" : ", 요소가 화면 밖") : ""})`);
  const seen = prompt + specViewNote(at, view.scene.duration, view.element, before.boxed, before.w, before.h);
  const art = await buildSpec(ctx, task, label, seen, duration, [before.image]);
  if (ctx.cancelled()) return art;

  const after = await specFrame(ctx, { ...view.scene, three: { code: "", spec: art.spec } }, at, view.element, label);
  if (!after || ctx.cancelled()) return art;
  const review = await callJson(
    ctx.settings,
    { task: "three-spec-check", label: `${label} 결과 확인`, prompt: threeSpecCheckPrompt(view.instruction, view.element, art.note, at), images: [before.image, after.image] },
    (v) => {
      if (!isObj(v) || typeof v.ok !== "boolean") throw new Error("ok가 없습니다");
      return { ok: v.ok, problem: str(v.problem) };
    },
    ctx.log,
  ).catch((e) => {
    // A failed review never loses a good edit.
    if (!ctx.cancelled() && !isCancelled(e)) ctx.log(`${label} 결과 확인 실패: ${errMsg(e)}`, "error");
    return { ok: true, problem: "" };
  });
  if (review.ok || ctx.cancelled()) return art;
  ctx.log(`${label}: 결과가 지시와 다릅니다 (${review.problem}). 한 번 더 고칩니다`);
  const retry = `${seen}\n\nPREVIOUS ATTEMPT: you already returned the spec below, and the second attached image shows it rendered at the same moment. A reviewer found it does not do what the instruction asks: ${review.problem || "(no reason given)"}\nFix that and return the complete corrected spec (start from CURRENT SPEC or from this attempt, whichever is closer).\n\nPREVIOUS SPEC\n${JSON.stringify(art.spec)}`;
  return buildSpec(ctx, task, `${label} (다시)`, retry, duration, [before.image, after.image]);
}

function motionArt(raw: unknown): { spec: unknown; note: string } {
  if (!isObj(raw)) throw new Error("reply is not an object");
  const { errors } = cleanMotionSpec(raw.spec);
  if (errors.length) throw new Error(`invalid spec: ${errors.join("; ")}`);
  return { spec: raw.spec, note: str(raw.note) };
}

/**
 * Asks for a slide spec. Text that does not fit its box goes back to the
 * model once. For edits (`view`), the model also sees the current slide
 * (with the element outlined) at the playhead.
 */
async function callMotionSpec(
  ctx: Ctx,
  task: "motion-spec" | "motion-spec-edit" | "motion-spec-element-edit",
  label: string,
  scene: Scene,
  prompt: (p: Project, s: Scene) => string,
  view?: { element?: string },
): Promise<{ spec: unknown; note: string }> {
  const p = ctx.get();
  let text = prompt(p, scene);
  let images: ImageInput[] | undefined;
  if (view) {
    const at = viewTime(ctx, scene);
    const shot = motionSnapshot(scene, at, p.style.aspect, view.element);
    if (typeof shot !== "string") {
      images = [shot.image];
      text += motionViewNote(at, scene.duration, view.element, shot.boxed, shot.w, shot.h);
      ctx.log(`${label}: 현재 화면 이미지 첨부 (t=${at.toFixed(1)}s)`);
    }
  }
  let art = await callJson(ctx.settings, { task, label, prompt: text, images }, motionArt, ctx.log);
  if (ctx.cancelled()) return art;
  const problems = motionLayoutProblems(scene, art.spec, p.style.aspect, p.style.theme);
  if (!problems.length) return art;
  ctx.log(`${label}: 배치 문제 ${problems.length}개를 고치게 합니다 (${problems.slice(0, 2).join("; ")})`);
  const retry = `${text}\n\nIMPORTANT: your previous spec (below) has layout problems: ${problems.join("; ")}. Fix them and reply with the complete corrected JSON.\n\nPREVIOUS SPEC\n${JSON.stringify(art.spec)}`;
  try {
    art = await callJson(ctx.settings, { task, label: `${label} (배치 수정)`, prompt: retry, images }, motionArt, ctx.log);
  } catch (e) {
    // The first spec still renders (text shrinks to fit); keep it rather than fail.
    if (ctx.cancelled() || isCancelled(e)) throw e;
    ctx.log(`${label}: 배치 수정 실패, 처음 결과를 씁니다 (${errMsg(e)})`, "error");
  }
  return art;
}

function htmlVisual(raw: unknown): { html: string } {
  if (!isObj(raw)) throw new Error("artwork is not an object");
  const html = sanitizeHtml(str(raw.html));
  if (!html) throw new Error("html is missing or invalid");
  return { html };
}

function layerPlacement(v: Obj, d?: Layer) {
  const m = isObj(v.motion) ? v.motion : {};
  const dm = d?.motion ?? {};
  return {
    x: num(v.x, d?.x ?? 0, -5000, 10000),
    y: num(v.y, d?.y ?? 0, -5000, 10000),
    w: num(v.w, d?.w ?? 300, 4, 10000),
    h: num(v.h, d?.h ?? 300, 4, 10000),
    motion: {
      dx: num(m.dx, dm.dx ?? 0, -5000, 5000),
      dy: num(m.dy, dm.dy ?? 0, -5000, 5000),
      scale: num(m.scale, dm.scale ?? 1, 0.1, 5),
      rotate: num(m.rotate, dm.rotate ?? 0, -720, 720),
    },
    enter: ENTER.includes(v.enter as EnterEffect) ? (v.enter as EnterEffect) : d?.enter ?? "none",
  };
}

/** Validates the per-part animation list; parts without a matching id in the svg are dropped. */
function partsOf(raw: unknown, svg: string, fallback?: LayerPart[]): LayerPart[] | undefined {
  if (raw === undefined) return fallback;
  if (!Array.isArray(raw)) return undefined;
  const out: LayerPart[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== "string" || !r.id.trim()) continue;
    const id = r.id.trim();
    if (!new RegExp(`id=["']${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(svg)) continue;
    const kfs: PartKeyframe[] = (Array.isArray(r.keyframes) ? r.keyframes : [])
      .filter(isObj)
      .map((k) => {
        const kf: PartKeyframe = { t: num(k.t, 0, 0, 1) };
        if (k.rotate !== undefined) kf.rotate = num(k.rotate, 0, -360, 360);
        if (k.dx !== undefined) kf.dx = num(k.dx, 0, -2000, 2000);
        if (k.dy !== undefined) kf.dy = num(k.dy, 0, -2000, 2000);
        if (k.scale !== undefined) kf.scale = num(k.scale, 1, 0.05, 5);
        if (k.opacity !== undefined) kf.opacity = num(k.opacity, 1, 0, 1);
        return kf;
      })
      .sort((a, b) => a.t - b.t);
    if (kfs.length < 2) continue;
    const pivot = Array.isArray(r.pivot) && r.pivot.length === 2 ? ([num(r.pivot[0], 0, -1e5, 1e5), num(r.pivot[1], 0, -1e5, 1e5)] as [number, number]) : undefined;
    out.push({ id, pivot, loop: r.loop !== false, period: num(r.period, 2, 0.2, 60), keyframes: kfs });
    if (out.length >= 6) break;
  }
  return out;
}

function visual(raw: unknown, p: Project): { background: string; layers: Layer[] } {
  if (!isObj(raw)) throw new Error("artwork is not an object");
  const d = designSize(p.style.aspect);
  const background = sanitizeSvg(str(raw.background), d.w, d.h);
  if (!background) throw new Error("background SVG is missing or invalid");
  const layers: Layer[] = [];
  for (const l of Array.isArray(raw.layers) ? raw.layers : []) {
    if (!isObj(l)) continue;
    const svg = sanitizeSvg(str(l.svg), num(l.w, 300, 4, 10000), num(l.h, 300, 4, 10000));
    if (!svg) continue;
    layers.push({ name: str(l.name, `layer${layers.length + 1}`), svg, ...layerPlacement(l), parts: partsOf(l.parts, svg) });
  }
  return { background, layers: layers.slice(0, 6) };
}

/**
 * Applies layer patches from an edit plan. Layers the model does not mention
 * are kept unchanged; a layer is dropped only when it is marked
 * {"name": ..., "remove": true}.
 */
function mergeLayers(base: Layer[], raw: unknown): Layer[] {
  if (!Array.isArray(raw)) return base;
  const patches = new Map<string, Obj>();
  for (const r of raw) if (isObj(r) && typeof r.name === "string") patches.set(r.name, r);
  return base.flatMap((b) => {
    const patch = patches.get(b.name);
    if (!patch) return [b];
    if (patch.remove === true) return [];
    return [{ ...b, ...layerPlacement(patch, b), parts: partsOf(patch.parts, b.svg, b.parts) }];
  });
}

// ---------- helpers ----------

function patchScene(ctx: Ctx, id: string, patch: Partial<Scene>) {
  ctx.update((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
}

function storyExcerpt(p: Project): string {
  return excerpt(parseStory(p.story.text), p.range);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Puts a scene back to its pre-request state after Stop (late results are discarded). */
function revert(ctx: Ctx, id: string) {
  const s = ctx.get().scenes.find((x) => x.id === id);
  if (s) patchScene(ctx, id, { status: hasArt(s) ? "ready" : "pending" });
}

// ---------- operations ----------

/** Builds scenes from the selected story range, then draws every scene. */
export async function generateStoryboard(ctx: Ctx): Promise<void> {
  const p0 = ctx.get();
  const text = storyExcerpt(p0);
  if (!text.trim()) throw new Error("선택된 이야기 범위가 비어 있습니다");
  const chunks = chunkText(text, 18000);
  ctx.update((p) => ({ ...p, scenes: [], bible: "" }));
  ctx.log(`${p0.kind === "lecture" ? "강의 자료" : "이야기"} ${text.length.toLocaleString()}자를 ${chunks.length}개 구간으로 나눠 ${p0.kind === "lecture" ? "발표 구성을" : "스토리보드를"} 만듭니다`);

  for (let i = 0; i < chunks.length; i++) {
    if (ctx.cancelled()) return;
    const p = ctx.get();
    const seconds = Math.max(10, (p.style.targetSeconds * chunks[i].length) / text.length);
    const lecture = p.kind === "lecture";
    const result = await callJson(
      ctx.settings,
      lecture
        ? { task: "lecture-plan", label: `발표 구성 ${i + 1}/${chunks.length}`, prompt: lecturePlanPrompt(p, chunks[i], i, chunks.length, seconds, p.scenes) }
        : { task: "storyboard", label: `스토리보드 ${i + 1}/${chunks.length}`, prompt: storyboardPrompt(p, chunks[i], i, chunks.length, seconds, p.scenes) },
      (v) => {
        if (!isObj(v) || !Array.isArray(v.scenes) || v.scenes.length === 0) throw new Error("scenes 배열이 없습니다");
        return { bible: str(v.bible), scenes: v.scenes.map((s) => ({ ...sceneMeta(s), format: lecture ? ("motion" as const) : p.style.sceneFormat })) };
      },
      ctx.log,
    );
    if (ctx.cancelled()) return;
    ctx.update((q) => ({ ...q, bible: result.bible || q.bible, scenes: [...q.scenes, ...result.scenes] }));
  }
  await generateVisuals(ctx, ctx.get().scenes.map((s) => s.id));
}

/** Draws (or redraws from scratch) the artwork of the given scenes, in parallel. */
export async function generateVisuals(ctx: Ctx, ids: string[]): Promise<void> {
  await pool(ids, ctx.settings.concurrency, async (id) => {
    if (ctx.cancelled()) return;
    const scene = ctx.get().scenes.find((s) => s.id === id);
    if (!scene) return;
    patchScene(ctx, id, { status: "generating", error: undefined });
    try {
      const format = ctx.get().kind === "lecture" ? "motion" : ctx.get().style.sceneFormat;
      if (format === "motion") {
        const art = await callMotionSpec(ctx, "motion-spec", `슬라이드: ${scene.title}`, scene, (q, s) => motionSpecPrompt(q, s, themeById(q.style.theme)));
        if (ctx.cancelled()) return revert(ctx, id);
        patchScene(ctx, id, { format: "motion", motion: { spec: art.spec }, html: undefined, three: undefined, background: "", layers: [], status: "ready" });
        if (art.note) ctx.log(`슬라이드 (${scene.title}): ${art.note}`);
        return;
      }
      if (format === "lineart") {
        const art = await callJson(ctx.settings, { task: "lineart-spec", label: `선화 장면: ${scene.title}`, prompt: lineartSpecPrompt(ctx.get(), scene) }, lineartArt, ctx.log);
        if (ctx.cancelled()) return revert(ctx, id);
        patchScene(ctx, id, { format: "lineart", lineart: { spec: art.spec }, html: undefined, three: undefined, motion: undefined, background: "", layers: [], status: "ready" });
        if (art.note) ctx.log(`선화 장면 (${scene.title}): ${art.note}`);
        return;
      }
      if (format === "three" && ctx.get().style.threeAuthoring !== "code") {
        const art = await callThreeSpec(ctx, "three-spec", `3D 장면: ${scene.title}`, threeSpecPrompt(ctx.get(), scene, specCatalog()), scene.duration);
        if (ctx.cancelled()) return revert(ctx, id);
        patchScene(ctx, id, { format: "three", three: { code: "", spec: art.spec }, html: undefined, background: "", layers: [], status: "ready" });
        if (art.note) ctx.log(`3D 장면 (${scene.title}): ${art.note}`);
        return;
      }
      if (format === "three") {
        const art = await callThree(ctx, "three-visual", `3D 장면: ${scene.title}`, threeVisualPrompt(ctx.get(), scene, assetCatalog()), scene.duration);
        if (ctx.cancelled()) return revert(ctx, id);
        patchScene(ctx, id, { format: "three", three: { code: art.code }, html: undefined, background: "", layers: [], status: "ready" });
        if (art.note) ctx.log(`3D 장면 (${scene.title}): ${art.note}`);
        return;
      }
      if (format === "html") {
        const art = await callJson(
          ctx.settings,
          { task: "html-visual", label: `HTML 장면: ${scene.title}`, prompt: htmlVisualPrompt(ctx.get(), scene) },
          htmlVisual,
          ctx.log,
        );
        if (ctx.cancelled()) return revert(ctx, id);
        patchScene(ctx, id, { format: "html", html: art.html, background: "", layers: [], status: "ready" });
        return;
      }
      const art = await callJson(
        ctx.settings,
        { task: "visual", label: `그림: ${scene.title}`, prompt: visualPrompt(ctx.get(), scene) },
        (v) => visual(v, ctx.get()),
        ctx.log,
      );
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { ...art, format: "svg", html: undefined, status: "ready" });
      warnPaletteDrift(ctx, scene.title, [art.background, ...art.layers.map((l) => l.svg)].join(" "));
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "error", error: errMsg(e) });
      ctx.log(`그림 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
  });
  harmoniseLineartCast(ctx);
}

/** Logs when an SVG scene's saturated colours stray from the fixed palette (no change to the scene). */
function warnPaletteDrift(ctx: Ctx, title: string, svg: string): void {
  const d = paletteDrift(svg, ctx.get().look.palette);
  if (d && d.ratio > 0.5) ctx.log(`팔레트 이탈 (${title}): 채도 있는 색 ${d.total}개 중 ${d.off.length}개가 팔레트 밖입니다 (${d.off.slice(0, 5).join(", ")})`, "error");
}

/** Line-art scenes are staged in parallel: afterwards, give each recurring character the look of its first scene. */
function harmoniseLineartCast(ctx: Ctx): void {
  const scenes = ctx.get().scenes.filter((s) => sceneFormat(s) === "lineart" && s.lineart?.spec !== undefined);
  const changed = harmoniseCast(scenes.map((s) => s.lineart?.spec));
  if (!changed.size) return;
  const byId = new Map<string, unknown>();
  changed.forEach((spec, i) => byId.set(scenes[i].id, spec));
  ctx.update((p) => ({ ...p, scenes: p.scenes.map((s) => (byId.has(s.id) ? { ...s, lineart: { spec: byId.get(s.id) } } : s)) }));
  ctx.log(`선화 장면 ${changed.size}개에서 같은 인물의 옷·모자·색을 첫 장면에 맞췄습니다`);
}

async function editVisual(ctx: Ctx, id: string, instruction: string): Promise<void> {
  const scene = ctx.get().scenes.find((s) => s.id === id);
  if (!scene) return;
  if (!hasArt(scene)) return generateVisuals(ctx, [id]);
  patchScene(ctx, id, { status: "generating", error: undefined });
  if (sceneFormat(scene) === "lineart") {
    try {
      const art = await callJson(ctx.settings, { task: "lineart-spec-edit", label: `선화 장면 수정: ${scene.title}`, prompt: lineartSpecEditPrompt(ctx.get(), scene, instruction) }, lineartArt, ctx.log);
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { lineart: { spec: art.spec }, status: "ready" });
      if (art.note) ctx.log(`편집 내용: ${art.note}`);
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "ready", error: errMsg(e) });
      ctx.log(`선화 장면 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
    return;
  }
  if (sceneFormat(scene) === "motion") {
    try {
      const art = await callMotionSpec(ctx, "motion-spec-edit", `슬라이드 수정: ${scene.title}`, scene, (q, s) => motionSpecEditPrompt(q, s, instruction, themeById(q.style.theme)), {});
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { motion: { spec: art.spec }, status: "ready" });
      if (art.note) ctx.log(`편집 내용: ${art.note}`);
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "ready", error: errMsg(e) });
      ctx.log(`슬라이드 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
    return;
  }
  if (sceneFormat(scene) === "three" && scene.three?.spec !== undefined) {
    try {
      const art = await callThreeSpec(ctx, "three-spec-edit", `3D 장면 수정: ${scene.title}`, threeSpecEditPrompt(ctx.get(), scene, instruction, specCatalog()), scene.duration, { scene, instruction });
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { three: { code: "", spec: art.spec }, status: "ready" });
      if (art.note) ctx.log(`편집 내용: ${art.note}`);
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "ready", error: errMsg(e) });
      ctx.log(`3D 장면 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
    return;
  }
  if (sceneFormat(scene) === "three") {
    try {
      const art = await callThree(ctx, "three-edit", `3D 장면 수정: ${scene.title}`, threeEditPrompt(ctx.get(), scene, instruction, assetCatalog()), scene.duration);
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { three: { code: art.code }, status: "ready" });
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "ready", error: errMsg(e) });
      ctx.log(`3D 장면 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
    return;
  }
  if (sceneFormat(scene) === "html") {
    try {
      const art = await callJson(
        ctx.settings,
        { task: "html-edit", label: `HTML 장면 수정: ${scene.title}`, prompt: htmlEditPrompt(ctx.get(), scene, instruction) },
        htmlVisual,
        ctx.log,
      );
      if (ctx.cancelled()) return revert(ctx, id);
      patchScene(ctx, id, { html: art.html, status: "ready" });
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
      patchScene(ctx, id, { status: "ready", error: errMsg(e) });
      ctx.log(`HTML 장면 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
    }
    return;
  }
  try {
    const art = await callJson(
      ctx.settings,
      { task: "visual-edit", label: `그림 수정: ${scene.title}`, prompt: visualEditPrompt(ctx.get(), scene, instruction) },
      (v) => visual(v, ctx.get()),
      ctx.log,
    );
    if (ctx.cancelled()) return revert(ctx, id);
    patchScene(ctx, id, { ...art, status: "ready" });
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) return revert(ctx, id);
    patchScene(ctx, id, { status: "ready", error: errMsg(e) });
    ctx.log(`그림 수정 실패 (${scene.title}): ${errMsg(e)}`, "error");
  }
}

/**
 * Applies a natural-language edit to the selected scenes (or the whole video
 * when targetIds is null): first the model rewrites the storyboard entries,
 * then only the pictures it flagged are edited or redrawn.
 */
export async function applyPromptEdit(ctx: Ctx, targetIds: string[] | null, instruction: string): Promise<string> {
  const p = ctx.get();
  const whole = targetIds === null || targetIds.length === 0;
  const targets = whole ? p.scenes : p.scenes.filter((s) => targetIds!.includes(s.id));
  if (!targets.length) throw new Error("편집할 장면이 없습니다");
  const story = whole ? storyExcerpt(p).slice(0, 15000) : "";

  const plan = await callJson(
    ctx.settings,
    {
      task: "edit-plan",
      label: whole ? "전체 편집 계획" : `장면 ${targets.length}개 편집 계획`,
      prompt: editPlanPrompt(p, targets, whole, instruction, story),
    },
    (v) => {
      if (!isObj(v) || !Array.isArray(v.scenes)) throw new Error("scenes 배열이 없습니다");
      return {
        bible: typeof v.bible === "string" ? v.bible : null,
        note: str(v.note),
        items: v.scenes.map((raw) => {
          if (!isObj(raw)) throw new Error("scene is not an object");
          const base = targets.find((t) => t.id === raw.id);
          const scene = sceneMeta(raw, base);
          scene.layers = mergeLayers(base?.layers ?? [], raw.layers);
          const action = !hasArt(base) ? "regenerate" : str(raw.visualAction, "keep");
          return { scene, action, instruction: str(raw.visualInstruction, instruction) };
        }),
      };
    },
    ctx.log,
  );

  if (ctx.cancelled()) throw new Error("작업을 중지했습니다");

  // A scene id may only be reused once; duplicates become new scenes.
  const used = new Set<string>();
  for (const item of plan.items) {
    if (used.has(item.scene.id)) {
      item.scene = { ...item.scene, id: newId() };
      if (item.action === "keep") item.action = "edit";
    }
    used.add(item.scene.id);
  }

  ctx.update((q) => {
    const targetSet = new Set(targets.map((t) => t.id));
    const insertAt = q.scenes.findIndex((s) => targetSet.has(s.id));
    const rest = q.scenes.filter((s) => !targetSet.has(s.id));
    const at = insertAt < 0 ? rest.length : q.scenes.slice(0, insertAt).filter((s) => !targetSet.has(s.id)).length;
    const fresh = plan.items.map((i) => ({ ...i.scene, status: i.action === "keep" ? ("ready" as const) : ("pending" as const) }));
    return { ...q, bible: plan.bible ?? q.bible, scenes: [...rest.slice(0, at), ...fresh, ...rest.slice(at)] };
  });
  if (plan.note) ctx.log(`편집 내용: ${plan.note}`);

  const work = plan.items.filter((i) => i.action !== "keep");
  await pool(work, ctx.settings.concurrency, async (i) => {
    if (ctx.cancelled()) return;
    if (i.action === "edit") await editVisual(ctx, i.scene.id, i.instruction);
    else await generateVisuals(ctx, [i.scene.id]);
  });
  return plan.note;
}

/** Turns the reference images / video frames into a reusable textual style guide. */
export async function analyzeReferences(ctx: Ctx): Promise<string> {
  const p = ctx.get();
  if (!p.references.length) throw new Error("레퍼런스가 없습니다");
  const images = p.references
    .flatMap((r) => r.frames)
    .slice(0, 16)
    .map((d) => ({ mediaType: d.slice(5, d.indexOf(";")), base64: d.slice(d.indexOf(",") + 1) }));
  const result = await callJson(
    ctx.settings,
    {
      task: "style",
      label: `레퍼런스 분석 (이미지 ${images.length}장)`,
      images,
      prompt: stylePrompt(
        p,
        p.references.map((r) => ({ name: r.name, kind: r.kind, frames: r.frames.length, durationSec: r.durationSec, note: r.note })),
      ),
    },
    (v) => {
      if (!isObj(v) || !str(v.styleGuide).trim()) throw new Error("styleGuide가 없습니다");
      return { styleGuide: str(v.styleGuide), summary: str(v.summary) };
    },
    ctx.log,
  );
  ctx.update((q) => ({ ...q, styleGuide: result.styleGuide }));
  return result.summary;
}

/**
 * Edits a single element of one scene: a named layer, or the background
 * (BACKGROUND). Everything else in the scene is left untouched.
 */
export async function applyElementEdit(ctx: Ctx, sceneId: string, element: string, instruction: string): Promise<string> {
  const p = ctx.get();
  const scene = p.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error("장면을 찾을 수 없습니다");
  if (sceneFormat(scene) === "html") return applyHtmlElementEdit(ctx, scene, element, instruction);
  if (sceneFormat(scene) === "three") return applyThreeElementEdit(ctx, scene, element, instruction);
  if (sceneFormat(scene) === "motion") return applyMotionElementEdit(ctx, scene, element, instruction);
  if (sceneFormat(scene) === "lineart") return applyLineartElementEdit(ctx, scene, element, instruction);
  const label = element === BACKGROUND ? "배경" : element;
  const d = designSize(p.style.aspect);
  patchScene(ctx, sceneId, { status: "generating", error: undefined });
  try {
    const result = await callJson(
      ctx.settings,
      { task: "element-edit", label: `요소 수정: ${scene.title} / ${label}`, prompt: elementEditPrompt(p, scene, element, instruction) },
      (v) => {
        if (!isObj(v)) throw new Error("응답이 객체가 아닙니다");
        if (element === BACKGROUND) {
          const background = sanitizeSvg(str(v.background), d.w, d.h);
          if (!background) throw new Error("background SVG is missing or invalid");
          return { kind: "background" as const, background, note: str(v.note) };
        }
        const base = scene.layers.find((l) => l.name === element)!;
        const placement = layerPlacement(v, base);
        const svg = sanitizeSvg(str(v.svg), placement.w, placement.h);
        if (!svg) throw new Error("element SVG is missing or invalid");
        return { kind: "layer" as const, layer: { ...base, ...placement, svg, parts: partsOf(v.parts, svg, base.parts) } as Layer, note: str(v.note) };
      },
      ctx.log,
    );
    if (ctx.cancelled()) {
      revert(ctx, sceneId);
      throw new Error("작업을 중지했습니다");
    }
    ctx.update((q) => ({
      ...q,
      scenes: q.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (result.kind === "background") return { ...s, background: result.background, status: "ready" };
        return { ...s, layers: s.layers.map((l) => (l.name === element ? result.layer : l)), status: "ready" };
      }),
    }));
    if (result.note) ctx.log(`편집 내용: ${result.note}`);
    return result.note;
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) revert(ctx, sceneId);
    else patchScene(ctx, sceneId, { status: "ready", error: errMsg(e) });
    throw e;
  }
}

/** Line-art scenes: the model's reply, with the spec already cleaned (a spec with nothing in it is rejected and asked again). */
function lineartArt(raw: unknown): { spec: unknown; note: string } {
  if (!isObj(raw)) throw new Error("reply is not an object");
  return { spec: cleanLineartSpec(raw.spec), note: str(raw.note) };
}

/** Element-only edit for a line-art scene: `element` is a figure or prop id. */
async function applyLineartElementEdit(ctx: Ctx, scene: Scene, element: string, instruction: string): Promise<string> {
  if (element === BACKGROUND) return applyPromptEditToScene(ctx, scene, instruction);
  patchScene(ctx, scene.id, { status: "generating", error: undefined });
  try {
    const art = await callJson(ctx.settings, { task: "lineart-spec-element-edit", label: `요소 수정: ${scene.title} / ${element}`, prompt: lineartSpecElementEditPrompt(ctx.get(), scene, element, instruction) }, lineartArt, ctx.log);
    if (ctx.cancelled()) {
      revert(ctx, scene.id);
      throw new Error("작업을 중지했습니다");
    }
    patchScene(ctx, scene.id, { lineart: { spec: art.spec }, status: "ready" });
    if (art.note) ctx.log(`편집 내용: ${art.note}`);
    return art.note;
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) revert(ctx, scene.id);
    else patchScene(ctx, scene.id, { status: "ready", error: errMsg(e) });
    throw e;
  }
}

/** Element-only edit for a lecture slide: `element` is a spec element id. */
async function applyMotionElementEdit(ctx: Ctx, scene: Scene, element: string, instruction: string): Promise<string> {
  if (element === BACKGROUND) return applyPromptEditToScene(ctx, scene, instruction);
  patchScene(ctx, scene.id, { status: "generating", error: undefined });
  try {
    const art = await callMotionSpec(ctx, "motion-spec-element-edit", `요소 수정: ${scene.title} / ${element}`, scene, (q, s) => motionSpecElementEditPrompt(q, s, element, instruction, themeById(q.style.theme)), { element });
    if (ctx.cancelled()) {
      revert(ctx, scene.id);
      throw new Error("작업을 중지했습니다");
    }
    patchScene(ctx, scene.id, { motion: { spec: art.spec }, status: "ready" });
    if (art.note) ctx.log(`편집 내용: ${art.note}`);
    return art.note;
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) revert(ctx, scene.id);
    else patchScene(ctx, scene.id, { status: "ready", error: errMsg(e) });
    throw e;
  }
}

/** Element-only edit for an HTML scene: `element` is a CSS selector from namedElements(). */
async function applyHtmlElementEdit(ctx: Ctx, scene: Scene, selector: string, instruction: string): Promise<string> {
  const html = scene.html ?? "";
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const root = doc.body.firstElementChild;
  const target = selector === BACKGROUND ? root : root?.querySelector(selector);
  if (!root || !target) throw new Error("요소를 찾을 수 없습니다");
  if (selector === BACKGROUND) return applyPromptEditToScene(ctx, scene, instruction);
  const css = Array.from(root.querySelectorAll("style")).map((s) => s.textContent ?? "").join("\n");
  const label = namedElements(html).find((e) => e.selector === selector)?.label ?? selector;
  patchScene(ctx, scene.id, { status: "generating", error: undefined });
  try {
    const result = await callJson(
      ctx.settings,
      { task: "html-element-edit", label: `요소 수정: ${scene.title} / ${label}`, prompt: htmlElementEditPrompt(ctx.get(), scene, selector, target.outerHTML, css, instruction) },
      (v) => {
        if (!isObj(v) || !str(v.element).trim()) throw new Error("element가 없습니다");
        const next = replaceElement(html, selector, str(v.element), str(v.css));
        if (!next) throw new Error("바뀐 요소를 장면에 넣지 못했습니다 (id/data-name이 바뀌었을 수 있습니다)");
        return { html: next, note: str(v.note) };
      },
      ctx.log,
    );
    if (ctx.cancelled()) {
      revert(ctx, scene.id);
      throw new Error("작업을 중지했습니다");
    }
    patchScene(ctx, scene.id, { html: result.html, status: "ready" });
    if (result.note) ctx.log(`편집 내용: ${result.note}`);
    return result.note;
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) revert(ctx, scene.id);
    else patchScene(ctx, scene.id, { status: "ready", error: errMsg(e) });
    throw e;
  }
}

/** Element-only edit for a 3D scene: `element` is the name of a top-level object in the program's scene. */
async function applyThreeElementEdit(ctx: Ctx, scene: Scene, element: string, instruction: string): Promise<string> {
  if (element === BACKGROUND) return applyPromptEditToScene(ctx, scene, instruction);
  const names = sharedStage.elements(scene).map((e) => e.key);
  if (!names.includes(element)) throw new Error(`요소를 찾을 수 없습니다: ${element}`);
  patchScene(ctx, scene.id, { status: "generating", error: undefined });
  if (scene.three?.spec !== undefined) {
    try {
      const art = await callThreeSpec(ctx, "three-spec-element-edit", `요소 수정: ${scene.title} / ${element}`, threeSpecElementEditPrompt(ctx.get(), scene, element, names, instruction, specCatalog()), scene.duration, { scene, instruction, element });
      if (ctx.cancelled()) {
        revert(ctx, scene.id);
        throw new Error("작업을 중지했습니다");
      }
      patchScene(ctx, scene.id, { three: { code: "", spec: art.spec }, status: "ready" });
      if (art.note) ctx.log(`편집 내용: ${art.note}`);
      return art.note;
    } catch (e) {
      if (ctx.cancelled() || isCancelled(e)) revert(ctx, scene.id);
      else patchScene(ctx, scene.id, { status: "ready", error: errMsg(e) });
      throw e;
    }
  }
  try {
    const art = await callThree(ctx, "three-element-edit", `요소 수정: ${scene.title} / ${element}`, threeElementEditPrompt(ctx.get(), scene, element, names, instruction, assetCatalog()), scene.duration);
    if (ctx.cancelled()) {
      revert(ctx, scene.id);
      throw new Error("작업을 중지했습니다");
    }
    patchScene(ctx, scene.id, { three: { code: art.code }, status: "ready" });
    if (art.note) ctx.log(`편집 내용: ${art.note}`);
    return art.note;
  } catch (e) {
    if (ctx.cancelled() || isCancelled(e)) revert(ctx, scene.id);
    else patchScene(ctx, scene.id, { status: "ready", error: errMsg(e) });
    throw e;
  }
}

/** "Background" of an HTML / 3D scene means the whole picture: a full-scene edit. */
async function applyPromptEditToScene(ctx: Ctx, scene: Scene, instruction: string): Promise<string> {
  await editVisual(ctx, scene.id, instruction);
  return "";
}
