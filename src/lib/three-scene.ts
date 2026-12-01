// 3D (Three.js) scenes. The model writes a small program (a function body
// receiving THREE, scene, camera, assets, tools) that builds a Three.js scene
// and returns { update(t) }. The program runs in an isolated scope created
// with `new Function`: every browser global that could reach the network,
// the DOM or the clock is shadowed, THREE's loaders are stripped, and assets
// come only from the downloaded asset pack. Frames are rendered offscreen
// with WebGL at an exact time t and composed into the normal canvas frame
// (subtitles, transitions, highlight) by renderer.ts.
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { clone as skeletonClone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { Aspect, Scene } from "../types";
import { designSize } from "../types";
import { ASSETS, assetByName, packBytes, type AssetDef } from "./assets3d";
import type { ImageInput } from "./platform";
import { registerExternalRenderer, type ElementBox, type ExternalRenderer, type FrameImage } from "./renderer";
import { buildSpecScene, cleanSpec, KAYKIT_ROGUE_SLOTS, specAssetNames, type SpecKit, type SpecRuntime } from "./three-spec";

// ---------- sandbox ----------

/** Browser globals shadowed inside the program (passed as undefined parameters). */
const SHADOWED = [
  "window", "document", "globalThis", "self", "top", "parent", "frames", "fetch", "XMLHttpRequest", "WebSocket", "EventSource",
  "Function", "localStorage", "sessionStorage", "indexedDB", "navigator", "location", "history", "postMessage", "Worker",
  "SharedWorker", "importScripts", "Image", "Audio", "Request", "Response", "Date", "performance", "requestAnimationFrame",
  "setTimeout", "setInterval", "queueMicrotask", "Promise", "__TAURI_INTERNALS__", "__TAURI__", "open", "alert",
];
const noop = () => {};
/** console.log in scene code is allowed but silent. */
const SILENT_CONSOLE = Object.freeze({ log: noop, warn: noop, error: noop, info: noop, debug: noop });

/** Bare identifiers that are never allowed in the program text (defence in depth next to shadowing). */
const FORBIDDEN_IDENTS = /(?<![.\w$])(import|require|fetch|XMLHttpRequest|WebSocket|EventSource|window|document|globalThis|self|eval|Function|localStorage|sessionStorage|indexedDB|navigator|location|postMessage|Worker|SharedWorker|importScripts|Image|Audio|Request|__TAURI_INTERNALS__|__TAURI__|debugger)(?![\w$])/;
/** Property paths that can climb out of the sandbox. */
const FORBIDDEN_PROPS = /\.\s*(constructor|__proto__|prototype)\b|\[\s*['"`](constructor|__proto__)['"`]\s*\]/;

/**
 * The program text with comments and string contents blanked out, so the
 * identifier check only looks at code (an English word such as "window" in a
 * comment or an object name is harmless). Template literal ${...} parts stay.
 */
export function codeOnly(code: string): string {
  let out = "";
  let i = 0;
  const stack: ("code" | "tpl")[] = ["code"];
  let braces: number[] = [0];
  while (i < code.length) {
    const c = code[i];
    const mode = stack[stack.length - 1];
    if (mode === "tpl") {
      if (c === "\\") {
        out += "  ";
        i += 2;
      } else if (c === "`") {
        out += c;
        stack.pop();
        i++;
      } else if (c === "$" && code[i + 1] === "{") {
        out += "${";
        stack.push("code");
        braces.push(0);
        i += 2;
      } else {
        out += c === "\n" ? c : " ";
        i++;
      }
      continue;
    }
    if (c === "/" && code[i + 1] === "/") {
      while (i < code.length && code[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end < 0 ? code.length : end + 2;
      out += " ";
      continue;
    }
    if (c === "'" || c === '"') {
      out += c;
      i++;
      while (i < code.length && code[i] !== c && code[i] !== "\n") {
        out += " ";
        i += code[i] === "\\" ? 2 : 1;
      }
      out += c;
      i++;
      continue;
    }
    if (c === "`") {
      out += c;
      stack.push("tpl");
      i++;
      continue;
    }
    if (c === "{") braces[braces.length - 1]++;
    if (c === "}") {
      if (braces[braces.length - 1] === 0 && stack.length > 1) {
        // end of a ${...} inside a template literal
        stack.pop();
        braces = braces.slice(0, -1);
        out += c;
        i++;
        continue;
      }
      braces[braces.length - 1]--;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * The function body that runs a program. The program sits in an inner
 * function so its own declarations (const open = ..., let history) shadow the
 * blocked globals instead of clashing with the outer parameters.
 */
const programBody = (code: string) => `"use strict";\nreturn (function () {\n${code}\n})();`;

/** Checks the program text; returns an error message or null. */
export function checkThreeCode(code: string): string | null {
  if (!code.trim()) return "code is empty";
  if (code.length > 120_000) return "code is too long";
  // Bracket access with a literal key is checked on the raw text; names are checked on code only.
  const rawProp = code.match(/\[\s*['"`](constructor|__proto__|prototype)['"`]\s*\]/);
  if (rawProp) return `forbidden property access "${rawProp[0].trim()}"`;
  const bare = codeOnly(code);
  const ident = bare.match(FORBIDDEN_IDENTS);
  if (ident) return `forbidden identifier "${ident[1]}" (no DOM, network, imports or timers in scene code)`;
  const prop = bare.match(FORBIDDEN_PROPS);
  if (prop) return `forbidden property access "${prop[0].trim()}"`;
  if (!/\breturn\b/.test(bare)) return "the program must return { update(t) }";
  try {
    // Syntax check only (not run).
    new Function(...SHADOWED, "console", "THREE", "scene", "camera", "assets", "tools", "Math", programBody(code));
  } catch (e) {
    return `syntax error: ${e instanceof Error ? e.message : String(e)}`;
  }
  return null;
}

/** THREE without anything that loads from URLs or reads the clock. */
const SAFE_THREE: Record<string, unknown> = Object.freeze(
  Object.fromEntries(
    Object.entries(THREE).filter(
      ([k]) => !/Loader$/.test(k) && !["Cache", "LoadingManager", "DefaultLoadingManager", "ImageUtils", "Clock", "Timer", "WebGLRenderer", "WebGLRenderTarget"].includes(k),
    ),
  ),
);

/** Deterministic PRNG (mulberry32) so a program's "random" is the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashCode(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function safeMath(random: () => number): Math {
  const m = Object.create(null) as Record<string, unknown>;
  for (const k of Object.getOwnPropertyNames(Math)) m[k] = (Math as unknown as Record<string, unknown>)[k];
  m.random = random;
  return Object.freeze(m) as unknown as Math;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a || 1), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// ---------- assets ----------

type Loaded =
  | { kind: "model"; gltf: GLTF; owned: Set<unknown> }
  | { kind: "texture"; maps: { diff: THREE.Texture; nor_gl: THREE.Texture; rough: THREE.Texture }; owned: Set<unknown> }
  | { kind: "hdri"; texture: THREE.Texture; skyMean: number; owned: Set<unknown> }
  | { kind: "error"; message: string; owned: Set<unknown> };

async function loadAsset(def: AssetDef): Promise<Loaded> {
  const owned = new Set<unknown>();
  try {
    if (def.kind === "hdri") {
      const buf = await packBytes(def.files[0].path);
      const data = new RGBELoader().parse(buf);
      const texture = new THREE.DataTexture(data.data, data.width, data.height, THREE.RGBAFormat, data.type);
      texture.mapping = THREE.EquirectangularReflectionMapping;
      texture.colorSpace = THREE.LinearSRGBColorSpace;
      texture.flipY = true;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
      owned.add(texture);
      return { kind: "hdri", texture, skyMean: skyMean(data.data ?? [], data.width ?? 0, data.height ?? 0), owned };
    }
    if (def.kind === "texture") {
      const load = async (file: string, srgb: boolean) => {
        const buf = await packBytes(file);
        const bitmap = await createImageBitmap(new Blob([buf], { type: "image/jpeg" }), { imageOrientation: "flipY", premultiplyAlpha: "none" });
        const tex = new THREE.Texture(bitmap);
        tex.flipY = false;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        owned.add(tex);
        return tex;
      };
      const [diff, nor_gl, rough] = await Promise.all([load(def.files[0].path, true), load(def.files[1].path, false), load(def.files[2].path, false)]);
      return { kind: "texture", maps: { diff, nor_gl, rough }, owned };
    }
    const buf = await packBytes(def.files[0].path);
    // Relative URIs inside the glTF resolve to pack bytes only (Kenney's shared colour atlas,
    // a Poly Haven model's .bin and textures); anything else gets an empty resource.
    const manager = new THREE.LoadingManager();
    const blobs = new Map<string, string>();
    const mime = (p: string) => (/\.png$/i.test(p) ? "image/png" : /\.jpe?g$/i.test(p) ? "image/jpeg" : "application/octet-stream");
    if (def.colormap) blobs.set("colormap.png", URL.createObjectURL(new Blob([await packBytes(def.colormap)], { type: "image/png" })));
    for (const [rel, path] of Object.entries(def.resources ?? {})) blobs.set(rel, URL.createObjectURL(new Blob([await packBytes(path)], { type: mime(path) })));
    manager.setURLModifier((url) => {
      if (url.startsWith("blob:") || url.startsWith("data:")) return url;
      const rel = decodeURIComponent(url).replace(/^\.?\//, "");
      for (const [k, v] of blobs) if (rel === k || rel.endsWith("/" + k) || (k === "colormap.png" && /colormap\.png$/i.test(rel))) return v;
      return "data:application/octet-stream;base64,";
    });
    const isGltfJson = def.files[0].path.endsWith(".gltf");
    const gltf = await new Promise<GLTF>((resolve, reject) => new GLTFLoader(manager).parse(isGltfJson ? new TextDecoder().decode(buf) : buf, "", resolve, reject));
    // Keep the resource bytes around until textures are uploaded (three decodes lazily); revoke later.
    if (blobs.size) setTimeout(() => blobs.forEach((u) => URL.revokeObjectURL(u)), 60_000);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) owned.add(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        owned.add(m);
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) owned.add(v);
      }
    });
    return { kind: "model", gltf, owned };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : String(e), owned };
  }
}

/** Mean radiance of the upper half (the sky) of an equirectangular HDR, sampled. */
function skyMean(data: ArrayLike<number>, w: number, h: number): number {
  const half = data instanceof Uint16Array;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < h / 2; y += 4)
    for (let x = 0; x < w; x += 4) {
      const i = (y * w + x) * 4;
      const c = half ? [0, 1, 2].map((k) => THREE.DataUtils.fromHalfFloat(data[i + k])) : [data[i], data[i + 1], data[i + 2]];
      sum += (c[0] + c[1] + c[2]) / 3;
      n++;
    }
  return n ? sum / n : 1;
}

/** KayKit body parts (weapons, shields and books in the same file are dropped). */
const KAYKIT_PART = /^(Rogue|Mage|Knight|Barbarian)_(Cape|Arm|Body|Head|Leg|Hat|Helmet)/;

/** The rogue atlas with some 8 x 4 cells recoloured (keeps each cell's shading gradient). */
function recolourAtlas(image: CanvasImageSource & { width: number; height: number }, colors: Record<string, string>): THREE.CanvasTexture | null {
  const jobs = Object.entries(colors).filter(([k]) => KAYKIT_ROGUE_SLOTS[k]);
  if (!jobs.length) return null;
  const c = document.createElement("canvas");
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const cw = c.width / 8;
  const ch = c.height / 4;
  for (const [slot, hex] of jobs) {
    // The canvas holds sRGB bytes, so take the sRGB components (THREE.Color stores linear values).
    const target = new THREE.Color(hex).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    for (const [row, col] of KAYKIT_ROGUE_SLOTS[slot]) {
      const img = ctx.getImageData(col * cw, row * ch, cw, ch);
      const d = img.data;
      let mean = 0;
      for (let i = 0; i < d.length; i += 4) mean += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      mean /= d.length / 4 || 1;
      for (let i = 0; i < d.length; i += 4) {
        const k = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / Math.max(mean, 1);
        d[i] = Math.min(255, target.r * 255 * k);
        d[i + 1] = Math.min(255, target.g * 255 * k);
        d[i + 2] = Math.min(255, target.b * 255 * k);
      }
      ctx.putImageData(img, col * cw, row * ch);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}

const ASSET_CALL = /assets\s*\.\s*(model|clips|texture|material|hdri)\s*\(\s*['"`]([\w-]+)['"`]/g;

/** Asset names a program refers to with literal strings. */
export function assetNames(code: string): string[] {
  return Array.from(new Set(Array.from(code.matchAll(ASSET_CALL), (m) => m[2])));
}

// ---------- stage ----------

interface Built {
  /** What the scene was built from (program text or spec JSON); a change rebuilds. */
  code: string;
  spec: SpecRuntime | null;
  duration: number;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update: ((t: number, p: number) => void) | null;
  mixers: { mixer: THREE.AnimationMixer; offset: number }[];
  error: string | null;
  /** Time the scene graph currently reflects. */
  at: number;
}

export interface ThreeAssets {
  names(): string[];
  model(name: string): THREE.Object3D;
  clips(name: string): THREE.AnimationClip[];
  play(object: THREE.Object3D, clip: string, opts?: { timeScale?: number; offset?: number }): THREE.AnimationMixer;
  texture(name: string, channel?: "diff" | "nor_gl" | "rough", repeat?: number | [number, number]): THREE.Texture;
  material(name: string, opts?: { repeat?: number | [number, number]; roughness?: number; metalness?: number; color?: THREE.ColorRepresentation }): THREE.MeshStandardMaterial;
  hdri(name: string): THREE.Texture;
}

const TEST_SIZE = { w: 96, h: 54 };
/** Long side of the frames shown to the model when it edits a scene (about 800 image tokens at 16:9). */
const SNAPSHOT_LONG = 1024;

const specAsset = (name: string) => {
  const d = assetByName(name);
  return d ? { kind: d.kind, clips: d.clips } : undefined;
};

/** What a scene is built from; a change means rebuild. */
const sceneKey = (s: Scene): string => (s.three?.spec !== undefined ? `spec:${JSON.stringify(s.three.spec)}` : (s.three?.code ?? ""));

/** Editable elements of a spec scene: characters, objects, lanterns, props and lights by id. */
function specElementIds(s: Scene): string[] {
  const { spec } = cleanSpec(s.three?.spec, specAsset);
  return [...spec.characters, ...spec.objects, ...spec.lanterns, ...spec.props, ...spec.lights].map((x) => x.id).slice(0, 60);
}

/** Pack assets a scene needs before it can be built. */
function sceneAssetNames(s: Scene): string[] {
  if (s.three?.spec !== undefined) return specAssetNames(cleanSpec(s.three.spec, specAsset).spec);
  return assetNames(s.three?.code ?? "");
}

/** Darkens the frame edges multiplicatively (three's VignetteShader mixes toward grey, which lifts HDR blacks). */
const VIGNETTE = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0.3 } },
  vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: "uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float v = 1.0 - amount * smoothstep(0.2, 0.75, length(d * vec2(1.25, 1.0))); gl_FragColor = vec4(c.rgb * v, c.a); }",
};

interface Post {
  composer: EffectComposer;
  render: RenderPass;
  bokeh: BokehPass;
  bloom: UnrealBloomPass;
  vignette: ShaderPass;
  output: OutputPass;
}

/** Which pack model each assets.model() clone came from (survives renaming by the program). */
const modelOrigin = new WeakMap<THREE.Object3D, string>();

export class ThreeStage {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private built = new Map<string, Built>();
  private loaded = new Map<string, Loaded>();
  private loading = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private raycaster = new THREE.Raycaster();
  private unavailable: string | null = null;
  /** Post-processing chains for spec scenes, one per output size (player, thumbnails, export). */
  private posts = new Map<string, Post>();

  private post(r: THREE.WebGLRenderer, w: number, h: number, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Post {
    const key = `${w}x${h}`;
    let p = this.posts.get(key);
    if (!p) {
      if (this.posts.size >= 4) {
        const [k, old] = this.posts.entries().next().value!;
        old.composer.dispose();
        this.posts.delete(k);
      }
      const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
      const composer = new EffectComposer(r, target);
      composer.renderToScreen = true;
      composer.setPixelRatio(1);
      composer.setSize(w, h);
      const render = new RenderPass(scene, camera);
      const bokeh = new BokehPass(scene, camera, { focus: 5, aperture: 0.001, maxblur: 0.008 });
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.25, 1.2);
      const vignette = new ShaderPass(VIGNETTE);
      const output = new OutputPass();
      composer.addPass(render);
      composer.addPass(bokeh);
      composer.addPass(bloom);
      composer.addPass(vignette);
      composer.addPass(output);
      p = { composer, render, bokeh, bloom, vignette, output };
      this.posts.set(key, p);
    }
    p.render.scene = p.bokeh.scene = scene;
    p.render.camera = p.bokeh.camera = camera;
    return p;
  }

  /** Spec scenes: HDR render, depth of field, bloom, vignette, AgX tone mapping. */
  private renderSpec(r: THREE.WebGLRenderer, b: Built, rt: SpecRuntime, w: number, h: number) {
    const p = this.post(r, w, h, b.scene, b.camera);
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = rt.exposure;
    const focus = rt.focus();
    p.bokeh.enabled = !!focus && w >= 160;
    if (focus) {
      const u = (p.bokeh as unknown as { uniforms: Record<string, { value: number }> }).uniforms;
      u.focus.value = b.camera.position.distanceTo(focus);
      u.aperture.value = 0.006 / rt.fstop;
      u.maxblur.value = 0.008;
      u.nearClip.value = b.camera.near;
      u.farClip.value = b.camera.far;
      u.aspect.value = w / h;
    }
    p.bloom.enabled = rt.bloom > 0;
    p.bloom.strength = rt.bloom * 0.3;
    p.vignette.enabled = rt.vignette > 0;
    p.vignette.uniforms.amount.value = rt.vignette * 0.8;
    p.composer.render();
  }

  /** Loaded pack assets in the form the spec builder uses. */
  private makeKit(): SpecKit {
    const loaded = (name: string) => {
      const l = this.loaded.get(name);
      if (!l || l.kind === "error") throw new Error(`자산 "${name}"을(를) 불러오지 못했습니다${l?.kind === "error" ? ` (${l.message})` : ""}. 스타일 탭에서 3D 자산 팩을 내려받았는지 확인하세요.`);
      return l;
    };
    const clone = (name: string) => {
      const l = loaded(name) as Extract<Loaded, { kind: "model" }>;
      const object = skeletonClone(l.gltf.scene);
      modelOrigin.set(object, name);
      const real = assetByName(name)?.height;
      if (real) {
        const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
        if (size.y > 1e-6) object.scale.multiplyScalar(real / size.y);
      }
      object.traverse((o) => {
        o.castShadow = true;
        o.receiveShadow = true;
      });
      return { object, clips: l.gltf.animations };
    };
    return {
      texture: (name) => (loaded(name) as Extract<Loaded, { kind: "texture" }>).maps,
      model: clone,
      character: (name, colors) => {
        const c = clone(name);
        const drop: THREE.Object3D[] = [];
        c.object.traverse((o) => {
          if ((o as THREE.Mesh).isMesh && !KAYKIT_PART.test(o.name)) drop.push(o);
        });
        drop.forEach((o) => o.removeFromParent());
        // Recolour the shared atlas once per character (the rogue texture has named slots).
        let atlas: THREE.Texture | null | undefined;
        c.object.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const m = mesh.material as THREE.MeshStandardMaterial;
          if (!m?.map || !/rogue/i.test(m.name)) return;
          if (atlas === undefined) atlas = recolourAtlas(m.map.image as HTMLImageElement, colors);
          if (!atlas) return;
          const copy = m.clone();
          copy.map = atlas;
          mesh.material = copy;
        });
        return c;
      },
      hdri: (name) => {
        const l = loaded(name) as Extract<Loaded, { kind: "hdri" }>;
        return { texture: l.texture, skyMean: l.skyMean };
      },
    };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  private ensureRenderer(): THREE.WebGLRenderer | null {
    if (this.renderer) return this.renderer;
    if (this.unavailable) return null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 2;
      const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
      r.setPixelRatio(1);
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1;
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.setScissorTest(true);
      this.canvas = canvas;
      this.renderer = r;
      return r;
    } catch (e) {
      this.unavailable = `WebGL을 사용할 수 없습니다: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  }

  // ----- assets -----

  /** Loads (once) every asset in the list; unknown names are reported when the program asks for them. */
  ensureAssets(names: string[]): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const name of names) {
      if (this.loaded.has(name)) continue;
      let p = this.loading.get(name);
      if (!p) {
        const def = assetByName(name);
        if (!def) continue;
        p = loadAsset(def).then((l) => {
          this.loaded.set(name, l);
          this.loading.delete(name);
        });
        this.loading.set(name, p);
      }
      waits.push(p);
    }
    return Promise.all(waits).then(() => undefined);
  }

  private assetsReady(names: string[]): boolean {
    return names.every((n) => !assetByName(n) || this.loaded.has(n));
  }

  private makeAssets(b: Built): ThreeAssets {
    const get = (name: string, kind: Loaded["kind"]): Loaded => {
      const def = assetByName(name);
      if (!def) throw new Error(`unknown asset "${name}". Available: ${ASSETS.map((a) => a.name).join(", ")}`);
      if (def.kind !== kind && !(kind === "model" && def.kind === "character")) throw new Error(`asset "${name}" is a ${def.kind}, not a ${kind}`);
      const l = this.loaded.get(name);
      if (!l) throw new Error(`asset "${name}" is not loaded (use literal names in assets.* calls)`);
      if (l.kind === "error") throw new Error(`자산 "${name}"을(를) 불러오지 못했습니다 (${l.message}). 스타일 탭에서 3D 자산 팩을 내려받았는지 확인하세요.`);
      return l;
    };
    const repeatOf = (r?: number | [number, number]): [number, number] => (r === undefined ? [1, 1] : typeof r === "number" ? [r, r] : [r[0], r[1]]);
    const texture = (name: string, channel: "diff" | "nor_gl" | "rough" = "diff", repeat?: number | [number, number]) => {
      const l = get(name, "texture") as Extract<Loaded, { kind: "texture" }>;
      const t = l.maps[channel].clone();
      const [rx, ry] = repeatOf(repeat);
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      return t;
    };
    const assets: ThreeAssets = {
      names: () => ASSETS.map((a) => a.name),
      model: (name) => {
        const l = get(name, "model") as Extract<Loaded, { kind: "model" }>;
        const obj = skeletonClone(l.gltf.scene);
        obj.name = name;
        modelOrigin.set(obj, name);
        obj.traverse((o) => {
          o.castShadow = true;
          o.receiveShadow = true;
        });
        return obj;
      },
      clips: (name) => (get(name, "model") as Extract<Loaded, { kind: "model" }>).gltf.animations,
      play: (object, clip, opts) => {
        // Find the clips of the model this object came from (its name, or an ancestor's).
        // The program may rename the clone or wrap it in a group, so look up where it came from, not its name.
        const fromObject = (root: THREE.Object3D): AssetDef | undefined => {
          let found: AssetDef | undefined;
          root.traverse((x) => {
            const n = modelOrigin.get(x);
            if (!found && n) found = assetByName(n);
          });
          return found;
        };
        let def = fromObject(object);
        for (let o = object.parent; o && !def; o = o.parent) def = modelOrigin.has(o) ? assetByName(modelOrigin.get(o)!) : undefined;
        if (!def) throw new Error("assets.play: pass the object returned by assets.model() (or a group containing it)");
        const clips = assets.clips(def.name);
        const c = clips.find((x) => x.name === clip) ?? clips.find((x) => x.name.toLowerCase() === clip.toLowerCase());
        if (!c) throw new Error(`model "${def.name}" has no clip "${clip}" (clips: ${clips.map((x) => x.name).join(", ") || "none"})`);
        const mixer = new THREE.AnimationMixer(object);
        mixer.timeScale = opts?.timeScale ?? 1;
        mixer.clipAction(c).play();
        b.mixers.push({ mixer, offset: opts?.offset ?? 0 });
        return mixer;
      },
      texture,
      material: (name, opts) => {
        const m = new THREE.MeshStandardMaterial({
          map: texture(name, "diff", opts?.repeat),
          normalMap: texture(name, "nor_gl", opts?.repeat),
          roughnessMap: texture(name, "rough", opts?.repeat),
          roughness: opts?.roughness ?? 1,
          metalness: opts?.metalness ?? 0,
          color: opts?.color ?? 0xffffff,
        });
        return m;
      },
      hdri: (name) => (get(name, "hdri") as Extract<Loaded, { kind: "hdri" }>).texture,
    };
    return assets;
  }

  // ----- building and running programs -----

  private build(key: string, scene: Scene): Built {
    const code = scene.three?.code ?? "";
    const three = new THREE.Scene();
    three.background = new THREE.Color(0x1b2230);
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
    camera.position.set(0, 2, 8);
    camera.lookAt(0, 1, 0);
    const b: Built = { code: sceneKey(scene), spec: null, duration: scene.duration, scene: three, camera, update: null, mixers: [], error: null, at: NaN };
    if (scene.three?.spec !== undefined) {
      // Specs are cleaned again here: a project file may come from anywhere.
      const { spec, errors } = cleanSpec(scene.three.spec, specAsset);
      if (errors.length) b.error = `장면 명세 오류: ${errors.join("; ")}`;
      else
        try {
          const rt = buildSpecScene(spec, three, camera, this.makeKit(), scene.duration);
          b.spec = rt;
          b.update = (t, p) => rt.update(t, p);
        } catch (e) {
          b.error = e instanceof Error ? e.message : String(e);
        }
      this.built.set(key, b);
      return b;
    }
    const bad = checkThreeCode(code);
    if (bad) {
      b.error = bad;
      return b;
    }
    const random = seeded(hashCode(code));
    const tools = Object.freeze({ clamp, lerp, smoothstep, easeInOut, random, duration: scene.duration, PI: Math.PI });
    try {
      const fn = new Function(...SHADOWED, "console", "THREE", "scene", "camera", "assets", "tools", "Math", programBody(code));
      const result: unknown = fn(...SHADOWED.map(() => undefined), SILENT_CONSOLE, SAFE_THREE, three, camera, this.makeAssets(b), tools, safeMath(random));
      if (typeof result === "function") b.update = result as Built["update"];
      else if (result && typeof result === "object" && typeof (result as { update?: unknown }).update === "function") b.update = (result as { update: Built["update"] }).update;
    } catch (e) {
      b.error = e instanceof Error ? e.message : String(e);
    }
    this.built.set(key, b);
    return b;
  }

  private advance(b: Built, local: number) {
    if (b.error || b.at === local) return;
    const t = Math.max(0, local);
    for (const { mixer, offset } of b.mixers) mixer.setTime(t + offset);
    try {
      b.update?.(t, clamp(t / Math.max(b.duration, 0.01), 0, 1));
    } catch (e) {
      b.error = `update(t): ${e instanceof Error ? e.message : String(e)}`;
    }
    b.at = local;
  }

  private dispose(b: Built) {
    const owned = new Set<unknown>();
    for (const l of this.loaded.values()) l.owned.forEach((x) => owned.add(x));
    b.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry && !owned.has(mesh.geometry)) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        if (owned.has(m)) continue;
        for (const v of Object.values(m)) if (v instanceof THREE.Texture && !owned.has(v)) v.dispose();
        m.dispose();
      }
    });
    for (const { mixer } of b.mixers) mixer.stopAllAction();
  }

  /** The built scene for a Scene, (re)building when its code or duration changed. Returns null while assets load. */
  private get(scene: Scene): Built | string {
    const code = sceneKey(scene);
    const key = scene.id;
    const prev = this.built.get(key);
    if (prev && prev.code === code && prev.duration === scene.duration) return prev;
    if (prev) {
      this.dispose(prev);
      this.built.delete(key);
    }
    if (!code.trim()) return "3D 장면 대기 중";
    const names = sceneAssetNames(scene);
    if (!this.assetsReady(names)) {
      void this.ensureAssets(names).then(() => this.notify());
      return "3D 자산을 불러오는 중…";
    }
    return this.build(key, scene);
  }

  /** Drops built scenes no longer in the project. */
  retain(scenes: Scene[]) {
    const keep = new Set(scenes.map((s) => s.id));
    for (const [key, b] of Array.from(this.built.entries())) {
      if (!keep.has(key)) {
        this.dispose(b);
        this.built.delete(key);
      }
    }
  }

  /** Loads assets and builds every 3D scene so later render() calls are synchronous (export). */
  async prepare(scenes: Scene[]): Promise<void> {
    const names = scenes.flatMap(sceneAssetNames);
    await this.ensureAssets(names);
    for (const s of scenes) this.get(s);
  }

  /** Renders the scene at local time into the offscreen canvas and returns the W x H region to compose. */
  render(scene: Scene, local: number, W: number, H: number): FrameImage | string {
    const r = this.ensureRenderer();
    if (!r || !this.canvas) return this.unavailable ?? "WebGL 없음";
    const b = this.get(scene);
    if (typeof b === "string") return b;
    if (b.error) return `3D 장면 오류: ${b.error}`;
    const w = Math.max(1, Math.round(W));
    const h = Math.max(1, Math.round(H));
    if (this.canvas.width < w || this.canvas.height < h) r.setSize(Math.max(this.canvas.width, w), Math.max(this.canvas.height, h), false);
    b.camera.aspect = w / h;
    b.camera.updateProjectionMatrix();
    this.advance(b, local);
    if (b.error) return `3D 장면 오류: ${b.error}`;
    r.setViewport(0, 0, w, h);
    r.setScissor(0, 0, w, h);
    try {
      if (b.spec) this.renderSpec(r, b, b.spec, w, h);
      else {
        r.toneMapping = THREE.ACESFilmicToneMapping;
        r.toneMappingExposure = 1;
        r.render(b.scene, b.camera);
      }
    } catch (e) {
      b.error = `render: ${e instanceof Error ? e.message : String(e)}`;
      return `3D 장면 오류: ${b.error}`;
    }
    // WebGL's viewport origin is bottom-left; in image coordinates the region sits at the bottom of the canvas.
    return { image: this.canvas, sx: 0, sy: this.canvas.height - h, sw: w, sh: h };
  }

  /** Top-level named objects (the ones the user may edit). */
  elements(scene: Scene): { key: string; label: string }[] {
    // A build of an older version of the scene (just edited, not drawn yet) does not count.
    const prev = this.built.get(scene.id);
    const b = prev && prev.code === sceneKey(scene) ? prev : undefined;
    const out: { key: string; label: string }[] = [];
    // Spec scenes: the editable elements are the spec's ids (the set, sky and particles are edited as a whole scene).
    if (scene.three?.spec !== undefined) return specElementIds(scene).map((id) => ({ key: id, label: id }));
    if (!b) {
      // Not built yet: fall back to names given in the code (obj.name = "x").
      for (const m of (scene.three?.code ?? "").matchAll(/\.name\s*=\s*['"`]([^'"`]{1,40})['"`]/g)) if (!out.some((o) => o.key === m[1])) out.push({ key: m[1], label: m[1] });
      return out.slice(0, 40);
    }
    for (const o of b.scene.children) if (o.name && !out.some((x) => x.key === o.name)) out.push({ key: o.name, label: o.name });
    return out.slice(0, 40);
  }

  /** Named top-level objects under canvas point (px, py), nearest first. */
  hitTest(scene: Scene, local: number, px: number, py: number, W: number, H: number): string[] {
    const b = this.built.get(scene.id);
    if (!b || b.error) return [];
    b.camera.aspect = W / H;
    b.camera.updateProjectionMatrix();
    this.advance(b, local);
    b.scene.updateMatrixWorld(true);
    this.raycaster.setFromCamera(new THREE.Vector2((px / W) * 2 - 1, -(py / H) * 2 + 1), b.camera);
    const hits = this.raycaster.intersectObjects(b.scene.children, true);
    const out: string[] = [];
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.parent !== b.scene) o = o.parent;
      if (o?.name && !out.includes(o.name)) out.push(o.name);
    }
    if (scene.three?.spec !== undefined) {
      const ids = new Set(specElementIds(scene));
      return out.filter((n) => ids.has(n));
    }
    return out;
  }

  /** Screen-space box of a top-level object at local time. */
  elementBox(scene: Scene, element: string, local: number, W: number, H: number): ElementBox | null {
    const b = this.built.get(scene.id);
    if (!b || b.error) return null;
    const obj = b.scene.children.find((o) => o.name === element);
    if (!obj) return null;
    b.camera.aspect = W / H;
    b.camera.updateProjectionMatrix();
    this.advance(b, local);
    b.scene.updateMatrixWorld(true);
    // Parts marked noBox (e.g. a lantern's street-wide wire) are left out of the box.
    const skip: [THREE.Object3D, THREE.Object3D][] = [];
    obj.traverse((o) => {
      if (o.userData.noBox && o.parent) skip.push([o, o.parent]);
    });
    for (const [o, parent] of skip) parent.remove(o);
    const box = new THREE.Box3().setFromObject(obj);
    for (const [o, parent] of skip) parent.add(o);
    if (box.isEmpty()) {
      const p = obj.getWorldPosition(new THREE.Vector3()).project(b.camera);
      const x = ((p.x + 1) / 2) * W;
      const y = ((1 - p.y) / 2) * H;
      return { x: x - W * 0.03, y: y - W * 0.03, w: W * 0.06, h: W * 0.06 };
    }
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(b.camera);
      if (p.z > 1) continue;
      x0 = Math.min(x0, ((p.x + 1) / 2) * W);
      x1 = Math.max(x1, ((p.x + 1) / 2) * W);
      y0 = Math.min(y0, ((1 - p.y) / 2) * H);
      y1 = Math.max(y1, ((1 - p.y) / 2) * H);
    }
    if (!Number.isFinite(x0)) return null;
    x0 = clamp(x0, 0, W);
    x1 = clamp(x1, 0, W);
    y0 = clamp(y0, 0, H);
    y1 = clamp(y1, 0, H);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /**
   * Renders a scene (or a spec not in the project yet) at local time as a PNG
   * for the model to look at, with a box and label around `element` if given.
   * Built under a throwaway key so the player's copy of the scene is untouched.
   */
  async snapshot(scene: Scene, local: number, aspect: Aspect, element?: string): Promise<{ image: ImageInput; w: number; h: number; boxed: boolean } | string> {
    const key = `__snap_${Date.now()}_${Math.random()}`;
    const fake: Scene = { ...scene, id: key };
    await this.ensureAssets(sceneAssetNames(fake));
    const d = designSize(aspect);
    const k = SNAPSHOT_LONG / Math.max(d.w, d.h);
    const w = Math.round(d.w * k);
    const h = Math.round(d.h * k);
    try {
      const out = this.render(fake, local, w, h);
      if (typeof out === "string") return out;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      if (!g) return "2D canvas unavailable";
      g.drawImage(out.image, out.sx, out.sy, out.sw, out.sh, 0, 0, w, h);
      const box = element ? this.elementBox(fake, element, local, w, h) : null;
      if (box && element) {
        g.lineWidth = 3;
        g.strokeStyle = "#ff2bd6";
        g.setLineDash([10, 6]);
        g.strokeRect(box.x, box.y, Math.max(box.w, 4), Math.max(box.h, 4));
        g.setLineDash([]);
        g.font = "bold 18px system-ui, sans-serif";
        const tw = g.measureText(element).width + 10;
        const ly = box.y >= 24 ? box.y - 24 : Math.min(box.y + box.h, h - 24);
        const lx = clamp(box.x, 0, Math.max(0, w - tw));
        g.fillStyle = "#ff2bd6";
        g.fillRect(lx, ly, tw, 24);
        g.fillStyle = "#fff";
        g.fillText(element, lx + 5, ly + 18);
      }
      const base64 = c.toDataURL("image/png").split(",")[1] ?? "";
      return { image: { mediaType: "image/png", base64 }, w, h, boxed: !!box };
    } finally {
      const b = this.built.get(key);
      if (b) {
        this.dispose(b);
        this.built.delete(key);
      }
    }
  }

  /**
   * Runs a program once (build, two updates, one small render) and reports
   * the first error, so the pipeline can ask the model to fix it.
   */
  async test(art: { code?: string; spec?: unknown }, duration: number, aspect: Aspect): Promise<string | null> {
    const code = art.code ?? "";
    if (art.spec === undefined) {
      const bad = checkThreeCode(code);
      if (bad) return bad;
    } else {
      const { errors } = cleanSpec(art.spec, specAsset);
      if (errors.length) return errors.join("; ");
    }
    const key = `__test_${Date.now()}_${Math.random()}`;
    const d = designSize(aspect);
    const fake: Scene = { id: key, format: "three", three: art.spec === undefined ? { code } : { code: "", spec: art.spec }, title: "", summary: "", narration: "", duration, visualDescription: "", background: "", layers: [], camera: { from: { zoom: 1, x: 0.5, y: 0.5 }, to: { zoom: 1, x: 0.5, y: 0.5 } }, transition: "cut", status: "ready" };
    await this.ensureAssets(sceneAssetNames(fake));
    try {
      const h = TEST_SIZE.h;
      const w = Math.round((h * d.w) / d.h);
      for (const t of [0, duration * 0.5, duration]) {
        const out = this.render(fake, t, w, h);
        if (typeof out === "string") return out.replace(/^3D 장면 오류: /, "");
      }
      const b = this.built.get(key);
      if (b && !b.scene.children.some((o) => (o as THREE.Mesh).isMesh || o.children.length)) return "the scene is empty (add meshes, lights and a camera move)";
      return null;
    } finally {
      const b = this.built.get(key);
      if (b) {
        this.dispose(b);
        this.built.delete(key);
      }
    }
  }
}

/** Single stage shared by the player, thumbnails and the exporter. */
export const sharedStage = new ThreeStage();

const adapter: ExternalRenderer = {
  render: (scene, local, W, H) => sharedStage.render(scene, local, W, H),
  elements: (scene) => sharedStage.elements(scene),
  hitTest: (scene, local, px, py, W, H) => sharedStage.hitTest(scene, local, px, py, W, H),
  elementBox: (scene, element, local, W, H) => sharedStage.elementBox(scene, element, local, W, H),
  subscribe: (fn) => sharedStage.subscribe(fn),
  prepare: (scenes) => sharedStage.prepare(scenes),
  retain: (scenes) => sharedStage.retain(scenes),
};
registerExternalRenderer("three", adapter);
