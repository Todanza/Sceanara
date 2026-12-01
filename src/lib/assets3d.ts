// The "3D asset pack": CC0 / permissively licensed HDRIs, PBR textures and
// low-poly glTF models that 3D scenes may use. The manifest lives here (one
// place for sizes, sources and licences); the Tauri backend (or the dev
// bridge in a browser) downloads the files into the app data folder after
// the user agrees, and serves their bytes back to the webview.
import { isTauri } from "./platform";
import { PACK_V2_ASSETS } from "./pack-v2";

/** v2 = v1 (Kenney models, fox) + 2k HDRIs/textures, Poly Haven props, Quaternius nature/animals, KayKit characters. */
export const PACK_ID = "3d-pack-v2";

export type AssetKind = "hdri" | "texture" | "model" | "character";

export interface PackFile {
  path: string;
  url: string;
  size: number;
}

export interface AssetDef {
  /** Name the model uses in scene code, e.g. assets.model("fox"). */
  name: string;
  kind: AssetKind;
  /** Short English description shown to the model. */
  description: string;
  /** Approximate size of the model/bounds hint, for placement (model). */
  hint?: string;
  /** Animation clip names (model). */
  clips?: string[];
  /** Pack path of the colour atlas a model's materials reference by relative URI (Kenney kits). */
  colormap?: string;
  /** Relative URIs inside a .gltf (buffers, textures) → pack paths (Poly Haven glTF models). */
  resources?: Record<string, string>;
  /** Models: real height in metres the app scales a clone to (low-poly kits made at arbitrary scale). */
  height?: number;
  /** Characters: skeleton family, which decides clip names and recolour slots. */
  rig?: "kaykit";
  files: PackFile[];
  license: string;
  source: string;
}

const KENNEY = {
  platformer: "https://raw.githubusercontent.com/KenneyNL/Starter-Kit-3D-Platformer/3fa8a04b1c01ab23db43123d4ce814a34c3fc7f0/models",
  city: "https://raw.githubusercontent.com/KenneyNL/Starter-Kit-City-Builder/4535092b740b378b700efd9df9e27a631815b84a/models",
  racing: "https://raw.githubusercontent.com/KenneyNL/Starter-Kit-Racing/2f2e5f2646dda89cb21d4e8539bab60c6e955dc8/models",
  fps: "https://raw.githubusercontent.com/KenneyNL/Starter-Kit-FPS/185fd2326d74a5cf858cffc616f87cf9696f9cc0/models",
};
const KENNEY_COLORMAP_BYTES: Record<keyof typeof KENNEY, number> = { platformer: 10108, city: 10108, racing: 10219, fps: 9265 };
const KENNEY_LICENSE = "MIT (Kenney, GitHub starter kits; kenney.nl packs are CC0)";

function kenney(name: string, kit: keyof typeof KENNEY, file: string, size: number, description: string, hint: string, clips?: string[]): AssetDef {
  const colormap = `textures/kenney-${kit}-colormap.png`;
  return {
    name,
    kind: "model",
    description,
    hint,
    clips,
    colormap,
    files: [
      { path: `models/${name}.glb`, url: `${KENNEY[kit]}/${file}.glb`, size },
      { path: colormap, url: `${KENNEY[kit]}/Textures/colormap.png`, size: KENNEY_COLORMAP_BYTES[kit] },
    ],
    license: KENNEY_LICENSE,
    source: KENNEY[kit].replace(/\/models$/, "").replace("raw.githubusercontent.com", "github.com"),
  };
}

export const ASSETS: AssetDef[] = [
  // v1 HDRI/texture names (sky-day, forest-floor, …) are kept by the v2 list, now at 2k.
  ...PACK_V2_ASSETS,
  {
    name: "fox",
    kind: "model",
    description: "Low-poly fox (rigged), orange fur, about 1.5 units long when scaled by 0.015 (native size ~100 units)",
    hint: "native size ~100 units long: scale 0.01-0.02",
    clips: ["Survey", "Walk", "Run"],
    files: [{ path: "models/fox.glb", url: "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Fox/glTF-Binary/Fox.glb", size: 162852 }],
    license: "CC0 model (PixelMannen) + CC BY 4.0 rigging/animation (tomkranis) — credit required",
    source: "https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox",
  },
  kenney("robot-character", "platformer", "character", 87624, "Small cute robot character with antenna, arms and legs (Kenney style)", "about 1.3 units tall, faces +Z", ["idle", "walk", "jump", "static"]),
  kenney("drone-enemy", "fps", "enemy-flying", 57828, "Flying robot drone with two blasters", "about 1 unit wide"),
  kenney("cloud", "platformer", "cloud", 23788, "Stylised white cloud", "about 3 units wide"),
  kenney("flag", "platformer", "flag", 13276, "Flag on a pole", "about 2 units tall"),
  kenney("coin", "platformer", "coin", 22124, "Gold coin", "about 0.6 units"),
  kenney("grass-tuft", "platformer", "grass", 9028, "Small tuft of grass", "about 0.5 units"),
  kenney("trees", "city", "grass-trees", 38160, "Grass tile with a few low-poly trees", "2x2 unit tile, trees ~1.5 units tall"),
  kenney("trees-tall", "city", "grass-trees-tall", 47016, "Grass tile with tall low-poly trees", "2x2 unit tile, trees ~2.5 units tall"),
  kenney("house", "city", "building-small-a", 39660, "Small low-poly house / town building", "2x2 unit footprint, ~2 units tall"),
  kenney("fountain", "city", "pavement-fountain", 14076, "Pavement tile with a stone fountain", "2x2 unit tile"),
  kenney("street-lamps", "city", "road-straight-lightposts", 18216, "Straight road tile with two lamp posts", "2x2 unit tile"),
  kenney("forest-scenery", "racing", "decoration-forest", 189784, "Large patch of low-poly forest scenery (many trees)", "about 12x12 units"),
  kenney("tents", "racing", "decoration-tents", 168004, "Camp with tents and props", "about 12x12 units"),
  kenney("truck", "racing", "vehicle-truck-red", 92436, "Red low-poly pickup truck with wheels", "about 2 units long"),
];

export const PACK_FILES: PackFile[] = ASSETS.flatMap((a) => a.files).filter((f, i, all) => all.findIndex((g) => g.path === f.path) === i);
export const PACK_BYTES = PACK_FILES.reduce((a, f) => a + f.size, 0);

export const assetByName = (name: string): AssetDef | undefined => ASSETS.find((a) => a.name === name);

export interface PackStatus {
  installed: boolean;
  path: string;
  bytes: number;
  missing: string[];
}

export interface PackProgress {
  file: string;
  index: number;
  count: number;
  downloaded: number;
  size: number;
  totalDownloaded: number;
  totalSize: number;
}

async function devJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function packStatus(): Promise<PackStatus> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<PackStatus>("pack_status", { pack: PACK_ID, files: PACK_FILES });
  }
  return devJson(`/__dev/pack?op=status&pack=${PACK_ID}`, { method: "POST", body: JSON.stringify(PACK_FILES) });
}

export async function packDownload(onProgress: (p: PackProgress) => void): Promise<PackStatus> {
  if (isTauri()) {
    const { invoke, Channel } = await import("@tauri-apps/api/core");
    const channel = new Channel<PackProgress>();
    channel.onmessage = onProgress;
    return invoke<PackStatus>("pack_download", { pack: PACK_ID, files: PACK_FILES, onProgress: channel });
  }
  return devJson(`/__dev/pack?op=download&pack=${PACK_ID}`, { method: "POST", body: JSON.stringify(PACK_FILES) });
}

const bytesCache = new Map<string, Promise<ArrayBuffer>>();

/** Bytes of one pack file (cached for the session). */
export function packBytes(path: string): Promise<ArrayBuffer> {
  let p = bytesCache.get(path);
  if (!p) {
    p = (async () => {
      if (isTauri()) {
        const { invoke } = await import("@tauri-apps/api/core");
        return invoke<ArrayBuffer>("pack_read", { pack: PACK_ID, path });
      }
      const res = await fetch(`/__dev/pack?op=read&pack=${PACK_ID}&path=${encodeURIComponent(path)}`);
      if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
      return res.arrayBuffer();
    })();
    p.catch(() => bytesCache.delete(path));
    bytesCache.set(path, p);
  }
  return p;
}

/** One line per asset, for the model's prompt. */
export function assetCatalog(): string {
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))}KB`;
  return ASSETS.map((a) => {
    const size = kb(a.files[0].size);
    const extra = a.kind === "model" ? ` — ${a.hint ?? ""}${a.clips?.length ? `; clips: ${a.clips.join(", ")}` : ""}` : "";
    return `- ${a.kind} "${a.name}" (${size}): ${a.description}${extra}`;
  }).join("\n");
}

/** Pack models that are animals (rigged, with clips) for "kind": "animal" characters. */
export const ANIMAL_MODELS = ["dog", "deer", "fox", "robot-character"];

/** The asset list for scene specs, grouped by what each key accepts. */
export function specCatalog(): string {
  const by = (pred: (a: AssetDef) => boolean) => ASSETS.filter(pred);
  const line = (a: AssetDef) => `- "${a.name}": ${a.description}${a.hint ? ` (${a.hint})` : ""}`;
  return [
    "TEXTURES (set.ground / wall / plinth / wood / roof):",
    ...by((a) => a.kind === "texture").map(line),
    "\nHDRI SKIES (sky.hdri):",
    ...by((a) => a.kind === "hdri").map(line),
    "\nCHARACTERS (characters[].model for kind \"human\"; colors keys coat, top, pants, boots, gloves, belt, hair, skin work on kid and kid-hooded):",
    ...by((a) => a.kind === "character").map(line),
    "\nANIMALS (characters[].model for kind \"animal\"):",
    ...by((a) => ANIMAL_MODELS.includes(a.name)).map(line),
    "\nMODELS (props[].asset and set.scatter[].asset):",
    ...by((a) => a.kind === "model" && !ANIMAL_MODELS.includes(a.name)).map(line),
  ].join("\n");
}
