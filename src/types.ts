export type ProviderId = "claude" | "codex" | "custom" | "mock";

/** "" = the CLI's own default. */
export type Effort = "" | "low" | "medium" | "high" | "xhigh" | "max";

export interface Settings {
  provider: ProviderId;
  /** Model for text tasks (storyboard, edit planning, style analysis). "" = CLI default. */
  model: string;
  effort: Effort;
  /** Model for drawing tasks (scene art, art edits, element edits). "" = same as text. */
  visualModel: string;
  visualEffort: Effort;
  cliPath: string;
  customCommand: string;
  concurrency: number;
  timeoutSec: number;
  /** Chrome/Edge executable for the render worker; "" = auto-detect. */
  chromePath: string;
}

/** Camera framing. zoom >= 1, (x, y) is the focus point in 0..1 of the frame. */
export interface Camera {
  zoom: number;
  x: number;
  y: number;
}

export type EnterEffect = "none" | "fade" | "pop" | "slide-left" | "slide-right" | "slide-up";

export interface PartKeyframe {
  /** 0..1 within the cycle (loop) or within the scene (no loop). */
  t: number;
  rotate?: number;
  dx?: number;
  dy?: number;
  scale?: number;
  opacity?: number;
}

/** A piece inside a layer (an element with this id in the layer SVG) that animates on its own. */
export interface LayerPart {
  id: string;
  /** Rotation/scale centre in the layer's viewBox units (e.g. a shoulder joint). */
  pivot?: [number, number];
  /** true: keyframes repeat every `period` seconds; false: they span the whole scene. */
  loop?: boolean;
  period?: number;
  keyframes: PartKeyframe[];
}

/** A movable illustration placed on top of the background (design-space px). */
export interface Layer {
  name: string;
  svg: string;
  x: number;
  y: number;
  w: number;
  h: number;
  motion?: { dx?: number; dy?: number; scale?: number; rotate?: number };
  enter?: EnterEffect;
  parts?: LayerPart[];
}

export interface Caption {
  text: string;
  position: "top" | "center" | "bottom";
}

/**
 * How a scene's picture is authored: SVG layers (canvas), HTML + CSS
 * animation (Remotion export), a Three.js scene (WebGL, canvas export) or a
 * motion-graphics slide (lecture decks, drawn on canvas) or a line-art scene
 * (ink figures animated by fixed app code, drawn on canvas; prototype).
 */
export type SceneFormat = "svg" | "html" | "three" | "motion" | "lineart";

/** Line-art scenes: a JSON spec (lib/lineart-scene.ts) drawn by fixed app code. */
export interface LineartScene {
  spec: unknown;
}

/** Motion-graphics slides: a JSON spec (lib/motion-spec.ts) drawn by fixed app code with the project's theme. */
export interface MotionScene {
  spec: unknown;
}

/** 3D scenes: a Three.js program written by the model, run in an isolated scope (see lib/three-scene.ts). */
export interface ThreeScene {
  /** Function body receiving (THREE, scene, camera, assets, tools) and returning { update(t) }. Empty for spec scenes. */
  code: string;
  /** JSON scene spec (lib/three-spec.ts) assembled by fixed app code; when present it is used instead of code. */
  spec?: unknown;
}

export interface Scene {
  id: string;
  /** Missing = "svg" (projects from before HTML scenes existed). */
  format?: SceneFormat;
  /** HTML scenes: one root <div> with its own <style>, authored at design size. */
  html?: string;
  /** 3D scenes: the Three.js program. */
  three?: ThreeScene;
  /** Lecture slides: the motion-graphics spec. */
  motion?: MotionScene;
  /** Line-art scenes: the figure spec. */
  lineart?: LineartScene;
  title: string;
  summary: string;
  narration: string;
  duration: number;
  mood?: string;
  visualDescription: string;
  background: string;
  layers: Layer[];
  camera: { from: Camera; to: Camera };
  transition: "cut" | "fade";
  caption?: Caption | null;
  /** Names of fixed cast members in this scene (set by the storyboard; empty or missing = unknown). */
  cast?: string[];
  status: "pending" | "generating" | "ready" | "error";
  error?: string;
}

export type Aspect = "16:9" | "9:16" | "1:1";

export type TtsEngine = "none" | "system" | "edge" | "supertonic";

/** How scene length reacts to narration audio length. */
export type NarrationFit = "extend" | "fit" | "none";

export interface NarrationSettings {
  engine: TtsEngine;
  voice: string;
  /** 1 = normal speed. */
  rate: number;
  fit: NarrationFit;
  /** 0..1 */
  volume: number;
}

export const DEFAULT_NARRATION: NarrationSettings = { engine: "none", voice: "", rate: 1, fit: "extend", volume: 1 };

export interface StyleSettings {
  artStyle: string;
  aspect: Aspect;
  resolution: 720 | 1080;
  fps: 24 | 30;
  subtitles: boolean;
  targetSeconds: number;
  language: string;
  narration: NarrationSettings;
  /** Format used for newly generated scenes. */
  sceneFormat: SceneFormat;
  /** 3D scenes: the model writes a JSON spec assembled by app code ("spec") or a Three.js program ("code"). */
  threeAuthoring: "spec" | "code";
  /** Lecture decks: visual theme of the motion-graphics slides (lib/motion-themes.ts). */
  theme: string;
}

/** What the project makes: an illustrated story video, or an animated lecture presentation. */
export type ProjectKind = "story" | "lecture";

export interface Reference {
  id: string;
  name: string;
  kind: "image" | "video";
  /** Downscaled JPEG frames as data URLs (1 for images, several for video). */
  frames: string[];
  durationSec?: number;
  note: string;
}

/** A character fixed by the author (production bible). */
export interface CastMember {
  id: string;
  /** Name as it appears in the story; the storyboard tags scenes with it. */
  name: string;
  /** One English sentence of fixed appearance, at most 40 words, no lighting / angle / emotion. */
  token: string;
  notes: string;
}

/** The film's fixed look (production bible). */
export interface LookBible {
  /** One visual signature for the whole film. */
  anchor: string;
  /** Hex colours, e.g. "#b3412d". */
  palette: string[];
  /** Things never to show. */
  negative: string;
  notes: string;
}

export interface StoryRange {
  start: number;
  end: number;
}

export interface Project {
  version: 1;
  name: string;
  kind: ProjectKind;
  story: { fileName: string; text: string };
  range: StoryRange;
  style: StyleSettings;
  references: Reference[];
  styleGuide: string;
  /** Recurring characters / places visual bible, written by the model and rebuilt on every storyboard. */
  bible: string;
  /** Characters fixed by the author; never touched by the model (lib/production-bible.ts). */
  cast: CastMember[];
  /** Look fixed by the author; never touched by the model. */
  look: LookBible;
  scenes: Scene[];
}

export const DEFAULT_STYLE: StyleSettings = {
  artStyle: "따뜻한 색감의 플랫 일러스트, 부드러운 그라디언트, 그림책 느낌",
  aspect: "16:9",
  resolution: 720,
  fps: 30,
  subtitles: true,
  targetSeconds: 60,
  language: "한국어",
  narration: DEFAULT_NARRATION,
  sceneFormat: "svg",
  threeAuthoring: "spec",
  theme: "corporate",
};

export function newProject(): Project {
  return {
    version: 1,
    name: "새 프로젝트",
    kind: "story",
    story: { fileName: "", text: "" },
    range: { start: 0, end: 0 },
    style: { ...DEFAULT_STYLE },
    references: [],
    styleGuide: "",
    bible: "",
    cast: [],
    look: { anchor: "", palette: [], negative: "", notes: "" },
    scenes: [],
  };
}

/** Fills in fields added in later versions (old autosaves and project files). */
export function normalizeProject(p: Partial<Project>): Project {
  const base = newProject();
  const style = { ...base.style, ...(p.style ?? {}) };
  style.narration = { ...DEFAULT_NARRATION, ...(p.style?.narration ?? {}) };
  if (style.sceneFormat !== "html" && style.sceneFormat !== "three" && style.sceneFormat !== "motion" && style.sceneFormat !== "lineart") style.sceneFormat = "svg";
  if (style.threeAuthoring !== "code") style.threeAuthoring = "spec";
  if (typeof style.theme !== "string" || !style.theme) style.theme = "corporate";
  const kind = p.kind === "lecture" ? "lecture" : "story";
  const cast = Array.isArray(p.cast) ? p.cast : [];
  const look = { ...base.look, ...(p.look ?? {}) };
  if (!Array.isArray(look.palette)) look.palette = [];
  return { ...base, ...p, kind, style, cast, look } as Project;
}

export function designSize(aspect: Aspect): { w: number; h: number } {
  if (aspect === "9:16") return { w: 1080, h: 1920 };
  if (aspect === "1:1") return { w: 1080, h: 1080 };
  return { w: 1920, h: 1080 };
}

export function outputSize(style: StyleSettings): { w: number; h: number } {
  const d = designSize(style.aspect);
  const short = style.resolution;
  const k = short / Math.min(d.w, d.h);
  return { w: Math.round((d.w * k) / 2) * 2, h: Math.round((d.h * k) / 2) * 2 };
}

export const sceneFormat = (s: Scene): SceneFormat => (s.format === "html" || s.format === "three" || s.format === "motion" || s.format === "lineart" ? s.format : "svg");
export const hasThreeScenes = (p: Project): boolean => p.scenes.some((s) => sceneFormat(s) === "three");
export const hasHtmlScenes = (p: Project): boolean => p.scenes.some((s) => sceneFormat(s) === "html");
