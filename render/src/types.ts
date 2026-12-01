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

/** How a scene's picture is authored: SVG layers (canvas) or HTML + CSS animation (Remotion export). */
export type SceneFormat = "svg" | "html";

export interface Scene {
  id: string;
  /** Missing = "svg" (projects from before HTML scenes existed). */
  format?: SceneFormat;
  /** HTML scenes: one root <div> with its own <style>, authored at design size. */
  html?: string;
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
}

export interface Reference {
  id: string;
  name: string;
  kind: "image" | "video";
  /** Downscaled JPEG frames as data URLs (1 for images, several for video). */
  frames: string[];
  durationSec?: number;
  note: string;
}

export interface StoryRange {
  start: number;
  end: number;
}

export interface Project {
  version: 1;
  name: string;
  story: { fileName: string; text: string };
  range: StoryRange;
  style: StyleSettings;
  references: Reference[];
  styleGuide: string;
  /** Recurring characters / places visual bible, kept consistent across scenes. */
  bible: string;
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
};

export function newProject(): Project {
  return {
    version: 1,
    name: "새 프로젝트",
    story: { fileName: "", text: "" },
    range: { start: 0, end: 0 },
    style: { ...DEFAULT_STYLE },
    references: [],
    styleGuide: "",
    bible: "",
    scenes: [],
  };
}

/** Fills in fields added in later versions (old autosaves and project files). */
export function normalizeProject(p: Partial<Project>): Project {
  const base = newProject();
  const style = { ...base.style, ...(p.style ?? {}) };
  style.narration = { ...DEFAULT_NARRATION, ...(p.style?.narration ?? {}) };
  if (style.sceneFormat !== "html") style.sceneFormat = "svg";
  return { ...base, ...p, style } as Project;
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

export const sceneFormat = (s: Scene): SceneFormat => (s.format === "html" ? "html" : "svg");
export const hasHtmlScenes = (p: Project): boolean => p.scenes.some((s) => sceneFormat(s) === "html");
