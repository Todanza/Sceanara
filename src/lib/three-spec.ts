// 3D scene specs. Instead of a Three.js program, the model writes a small JSON
// spec (set kit, assets and their placement, characters, lights, particles,
// camera move, post-processing). cleanSpec() clamps every number, keeps only
// known asset names and caps counts; buildSpecScene() is fixed app code that
// turns the clean spec into a Three.js scene. Nothing the model writes is run
// as code.
//
// World: metres, +y up, +x to the right of the default camera, which stands
// near z = 0 and looks toward -z. An alley set runs from z = 0 to z = -length.
import * as THREE from "three";

// ---------- spec ----------

export type Vec3 = [number, number, number];

export interface SpecLantern {
  id: string;
  position: Vec3;
  radius: number;
  color: string;
  power: number;
  pattern: "none" | "rooftops" | "waves" | "flowers";
  patternColor: string;
  emptySpot: boolean;
  emptySpotFacing: Vec3;
  hang: boolean;
  /** Human id carrying it: the lantern follows that hand every frame (position is ignored). */
  heldBy: string | null;
  hand: "right" | "left";
  attach: SpecAttach | null;
}

export interface SpecProp {
  id: string;
  asset: string;
  position: Vec3;
  rotation: number;
  scale: number;
  attach: SpecAttach | null;
}

export interface SpecScatter {
  asset: string;
  count: number;
  center: [number, number];
  radius: number;
  scale: [number, number];
  seed: number;
}

export interface SpecCharacter {
  id: string;
  kind: "human" | "cat" | "animal";
  /** human: a pack character; animal: a pack model with clips (dog, deer, fox, robot-character). */
  model: string;
  colors: Record<string, string>;
  height: number;
  position: [number, number];
  moveTo: [number, number] | null;
  facing: number | null;
  animation: string;
  lookAt: Vec3 | null;
  attachTo: string | null;
  attachPoint: "left_shoulder" | "right_shoulder" | "head" | "ground";
  /** Sit on / ride an object (seat), or be carried. */
  attach: SpecAttach | null;
}

export interface SpecLight {
  id: string;
  position: Vec3;
  color: string;
  power: number;
  attach: SpecAttach | null;
}

/** Where something rides along: a bone of a character, or a point of an object/prop. */
export interface SpecAttach {
  to: string;
  point: (typeof ATTACH_POINTS)[number];
  offset: Vec3;
  rotation: Vec3;
  /** Arm pose when held in a hand: carry (forearm forward), raise (overhead), out (held out), none (keep the clip). */
  hold: "carry" | "raise" | "out" | "none";
}

export const ATTACH_POINTS = ["hand.r", "hand.l", "head", "back", "shoulder.l", "shoulder.r", "seat", "top", "origin"] as const;

export type PartShape = "box" | "sphere" | "dome" | "cylinder" | "cone" | "torus" | "capsule" | "plane";

export interface SpecPart {
  shape: PartShape;
  size: Vec3;
  position: Vec3;
  rotation: Vec3;
  color: string;
  roughness: number;
  metalness: number;
  opacity: number;
  emissive: string | null;
  emissiveStrength: number;
  texture: string | null;
  /** torus: ring thickness as a fraction of its diameter. */
  thickness: number;
}

export const OBJECT_PRESETS = ["chair", "table", "umbrella", "boat", "bicycle"] as const;

/** Default main / accent colours of each preset. */
const PRESET_COLORS: Record<(typeof OBJECT_PRESETS)[number], [string, string]> = {
  chair: ["#8a5a3a", "#b04a3a"],
  table: ["#9a6a46", "#6a4a32"],
  umbrella: ["#2f6fd6", "#e8e8e8"],
  boat: ["#a8743e", "#e0d6c0"],
  bicycle: ["#c8332e", "#222222"],
};

/** A generic object built from primitive parts (or a preset), with an optional light. */
export interface SpecObject {
  id: string;
  preset: (typeof OBJECT_PRESETS)[number] | null;
  colors: { main: string; accent: string };
  parts: SpecPart[];
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** umbrella: 0 closed .. 1 open. */
  open: number;
  light: { kind: "point" | "spot"; color: string; power: number; offset: Vec3; direction: Vec3; angle: number } | null;
  attach: SpecAttach | null;
}

export type TrackValue = number | string | number[] | { to: string; point: string } | null;

/** A property changing over the scene: keys are [seconds, value] pairs. */
export interface SpecTrack {
  target: string;
  property: string;
  keys: [number, TrackValue][];
  ease: "linear" | "inout" | "step";
  /** Repeat the keys every `loop` seconds (bobbing boats, blinking lights). */
  loop: number | null;
}

export interface SceneSpec {
  set: {
    kind: "alley" | "open" | "room";
    ground: string;
    wall: string | null;
    plinth: string | null;
    wood: string | null;
    roof: string | null;
    length: number;
    width: number;
    wallHeight: number;
    size: number;
    hills: "none" | "low" | "mountains";
    hillColor: string;
    windowChance: number;
    windowColor: string;
    windowGlow: number;
    scatter: SpecScatter[];
    seed: number;
  };
  sky: { hdri: string | null; strength: number; rotation: number; color: string };
  lighting: {
    exposure: number;
    fog: number;
    fogColor: string;
    sun: { color: string; strength: number; azimuth: number; elevation: number };
  };
  lanterns: SpecLantern[];
  lights: SpecLight[];
  props: SpecProp[];
  objects: SpecObject[];
  characters: SpecCharacter[];
  tracks: SpecTrack[];
  particles: { kind: "none" | "fireflies" | "snow" | "dust" | "petals" | "rain"; count: number; color: string; secondaryColor: string; center: Vec3; size: Vec3; brightness: number; drift: number; seed: number };
  camera: { lens: number; from: { position: Vec3; target: Vec3 }; to: { position: Vec3; target: Vec3 }; focus: string | null; fstop: number };
  post: { bloom: number; vignette: number };
}

export const SPEC_LIMITS = { lanterns: 24, lights: 8, props: 40, scatter: 6, scatterTotal: 240, characters: 6, particles: 400, objects: 30, parts: 24, tracks: 40, keys: 24 };

/** Track properties per kind of target. */
export const TRACK_PROPS = {
  character: ["position", "rotation", "scale", "visible", "animation", "attach"],
  object: ["position", "rotation", "scale", "visible", "color", "power", "open", "attach"],
  prop: ["position", "rotation", "scale", "visible", "attach"],
  lantern: ["position", "visible", "color", "power", "attach"],
  light: ["position", "visible", "color", "power", "attach"],
  sun: ["strength", "elevation", "azimuth", "color"],
  sky: ["strength"],
  fog: ["density", "color"],
  exposure: ["value"],
  particles: ["amount"],
  camera: ["position", "target", "lens"],
} as const;

/** Animation names the spec may use, mapped per rig to clip names. */
export const HUMAN_ANIMATIONS = ["idle", "walk", "run", "cheer", "wave", "interact", "pickup", "use", "sit", "sit_floor", "lie", "jump", "cast", "hit"] as const;
export const KAYKIT_CLIPS: Record<string, string> = {
  idle: "Idle",
  walk: "Walking_A",
  run: "Running_A",
  cheer: "Cheer",
  wave: "Cheer",
  interact: "Interact",
  pickup: "PickUp",
  use: "Use_Item",
  sit: "Sit_Chair_Idle",
  sit_floor: "Sit_Floor_Idle",
  lie: "Lie_Idle",
  jump: "Jump_Idle",
  cast: "Spellcasting",
  hit: "Hit_A",
};
/** Recolour slots of the KayKit rogue texture: atlas cells (row, column) in an 8 x 4 grid. */
export const KAYKIT_ROGUE_SLOTS: Record<string, [number, number][]> = {
  coat: [[1, 1]],
  top: [[1, 0]],
  pants: [[2, 3]],
  boots: [[1, 7]],
  gloves: [[2, 5]],
  belt: [[0, 6], [0, 5]],
  hair: [[0, 1]],
  skin: [[0, 0]],
};

export interface SpecAssetInfo {
  kind: "hdri" | "texture" | "model" | "character";
  clips?: string[];
}

export const SPEC_DOC = `World: metres, +y up. +x is to the right of the default camera, which stands near z = 0 and looks toward -z.
facing angles (degrees): 0 = facing the camera (+z), 90 = facing +x (screen right), -90 = facing -x, 180 = facing away (-z).

{
  "set": {
    "kind": "alley" | "open" | "room",
    // alley: narrow stone lane between tiled-roof East-Asian (hanok) walls, from z = 0 to z = -length, walls at x = ±width/2
    // open:  ground disc of radius "size" (village square, field, forest clearing, mountaintop), optional hills on the horizon
    // room:  interior; floor width x length, walls of wallHeight, the camera side (z > 0) left open
    "ground": TEXTURE,                       // required
    "wall": TEXTURE, "plinth": TEXTURE, "wood": TEXTURE, "roof": TEXTURE,   // alley / room
    "length": 6..40, "width": 2.4..12, "wallHeight": 2.2..4,
    "size": 8..80, "hills": "none" | "low" | "mountains", "hillColor": "#rrggbb",
    "windowChance": 0..1, "windowColor": "#rrggbb", "windowGlow": 0..10,   // glowing paper lattice windows in alley/room walls
    "scatter": [ { "asset": MODEL, "count": 1..80, "center": [x, z], "radius": 1..60, "scale": [min, max], "seed": int } ],  // up to 6 groups (trees, rocks, grass…)
    "seed": int
  },
  "sky": { "hdri": HDRI | null, "strength": 0..3, "rotation": -180..180, "color": "#rrggbb" },   // strength is normalised: 1 = natural for that sky. color is used when hdri is null
  "lighting": { "exposure": -2..2, "fog": 0..1, "fogColor": "#rrggbb",
                "sun": { "color": "#rrggbb", "strength": 0..5, "azimuth": -180..180, "elevation": 2..90 } },  // sun or moon key light (casts shadows); azimuth 0 = light comes from behind the camera
  "lanterns": [ { "id": "string", "position": [x, y, z], "radius": 0.1..0.6, "color": "#rrggbb", "power": 0..100,
                  "pattern": "none" | "rooftops" | "waves" | "flowers", "patternColor": "#rrggbb",
                  "emptySpot": bool, "emptySpotFacing": [x, y, z], "hang": bool,
                  "heldBy": "<human id>" | null, "hand": "right" | "left", "attach": ATTACH | null } ],   // round paper lanterns with a light inside (up to 24)
                  // heldBy: the character carries it in that hand; it follows the hand as they walk or move, and position/hang are ignored. Use it whenever someone holds or carries a lantern (radius 0.08..0.15 for a hand lantern)
  "lights": [ { "id": "string", "position": [x, y, z], "color": "#rrggbb", "power": 0..100, "attach": ATTACH | null } ],  // extra warm/cool point lights (campfire, window glow), up to 8
  "props": [ { "id": "string", "asset": MODEL, "position": [x, y, z], "rotation": -180..180, "scale": 0.1..5, "attach": ATTACH | null } ],   // up to 40, real-world size at scale 1 for Poly Haven props
  "objects": [ {   // up to 30: ANY thing the pack does not have (umbrella, boat, piano, phone, rose, awning, music stand, banner…), built from simple parts
      "id": "string", "preset": "chair" | "table" | "umbrella" | "boat" | "bicycle" | null,   // a preset is a ready-made object ("parts" may then be empty, extra parts are added to it)
      "colors": { "main": "#rrggbb", "accent": "#rrggbb" },   // preset colours
      "parts": [ { "shape": "box" | "sphere" | "dome" | "cylinder" | "cone" | "torus" | "capsule" | "plane",
                   "size": [w, h, d],                       // metres, the part's bounding box (dome: h = dome height; torus: a ring standing in the x-y plane; plane: w x h facing +z)
                   "position": [x, y, z], "rotation": [rx, ry, rz],   // part centre relative to the object's origin (put the origin on the ground under the object), degrees
                   "color": "#rrggbb", "roughness": 0..1, "metalness": 0..1, "opacity": 0.05..1, "thickness": 0.02..0.5 (torus),
                   "emissive": "#rrggbb" | null, "emissiveStrength": 0..10, "texture": TEXTURE | null } ],   // up to 24 parts
      "position": [x, y, z], "rotation": [rx, ry, rz], "scale": number | [sx, sy, sz],
      "open": 0..1,                                          // umbrella preset: 0 closed .. 1 open
      "light": null | { "kind": "point" | "spot", "color": "#rrggbb", "power": 0..100, "offset": [x, y, z], "direction": [x, y, z], "angle": 5..80 },   // a lamp, candle, phone torch (spot), stage light (spot)
      "attach": ATTACH | null } ],
  // ATTACH = { "to": "<id>", "point": "hand.r" | "hand.l" | "head" | "back" | "shoulder.l" | "shoulder.r" | "seat" | "top" | "origin",
  //            "offset": [x, y, z], "rotation": [rx, ry, rz], "hold": "carry" | "raise" | "out" | "none" }
  //   The thing follows that point every frame, upright, turning with the holder. hand.*/head/back/shoulder.* are points on a character (its own right/left);
  //   seat/top/origin are points on an object or prop (seat = where a person sits on the chair/boat/bicycle presets; top = top centre of anything).
  //   hold (hands only): carry = forearm forward at the waist (bag, lantern, basket), raise = arm up (umbrella overhead, torch), out = arm held out (giving, showing, a phone).
  //   A human attached to a seat sits or rides there (give it animation "sit"). offset is in metres, in the holder's facing frame (+z = forward).
  "characters": [
    { "id": "string", "kind": "human", "model": CHARACTER,
      "colors": { "coat": "#rrggbb", "top": "#rrggbb", "pants": "#rrggbb", "boots": "#rrggbb", "gloves": "#rrggbb", "hair": "#rrggbb", "skin": "#rrggbb" },
      "height": 0.6..2.2, "position": [x, z], "moveTo": [x, z] | null, "facing": deg | null,   // facing null = face the walking direction / the camera
      "animation": ANIMATION, "lookAt": [x, y, z] | null, "attach": ATTACH | null },   // attach to a "seat" to sit on a chair, row a boat, ride a bicycle
    { "id": "string", "kind": "cat", "colors": { "fur": "#rrggbb", "stripes": "#rrggbb", "eyes": "#rrggbb", "tailTip": "#rrggbb" },
      "height": 0.15..0.6, "attachTo": "<human id>" | null, "attachPoint": "left_shoulder" | "right_shoulder" | "head" | "ground",
      "position": [x, z], "facing": deg | null, "lookAt": [x, y, z] | null },
    { "id": "string", "kind": "animal", "model": ANIMAL, "height": 0.2..2.5, "position": [x, z], "moveTo": [x, z] | null,
      "facing": deg | null, "animation": "idle" | "walk" | "run" | "eat" }
  ],   // up to 6. Shoulders: the character's own left/right. Keep a shoulder pet on the side that faces the camera.
  "particles": { "kind": "none" | "fireflies" | "snow" | "dust" | "petals" | "rain", "count": 0..400, "color": "#rrggbb",
                 "secondaryColor": "#rrggbb", "center": [x, y, z], "size": [sx, sy, sz], "brightness": 0..10, "drift": 0..1, "seed": int },
  "camera": { "lens": 14..135,              // mm, full-frame
              "from": { "position": [x, y, z], "target": [x, y, z] },   // first frame
              "to":   { "position": [x, y, z], "target": [x, y, z] },   // last frame (eased move over the whole scene)
              "focus": "<character, object or lantern id>" | null, "fstop": 1.4..16 },   // depth of field when focus is set
  "post": { "bloom": 0..2, "vignette": 0..1 },
  "tracks": [ { "target": "<id>" | "sun" | "sky" | "fog" | "exposure" | "particles" | "camera", "property": "...",
                "keys": [[seconds, value], ...], "ease": "inout" | "linear" | "step", "loop": seconds | null } ]   // up to 40: everything that CHANGES during the scene
  // character: position [x, z], rotation (facing, deg), scale, visible (1/0), animation (an ANIMATION name; switches at each key), attach (ATTACH or null)
  // object / prop / lantern / light: position [x, y, z], rotation [rx, ry, rz] (prop: deg), scale, visible, color, power (its light), open (umbrella), attach
  // sun: strength, elevation, azimuth, color · sky: strength · fog: density (0..1), color · exposure: value (-2..2) · particles: amount (0..1, how many are visible)
  // camera: position [x, y, z], target [x, y, z], lens (mm); keys replace the from/to move, so the camera can follow a path
  // Examples: lights going out (power to 0), sunrise (sun elevation + sky strength + fog density), rain starting/stopping (particles amount), a bicycle crossing (position),
  // a boat bobbing (rotation with loop), opening an umbrella (open), walking then stopping and sitting (position + animation), handing over a rose (attach from one hand to the other's hand).
}`;

// ---------- cleaning ----------

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? clampN(v, lo, hi) : d;
}
const int = (v: unknown, lo: number, hi: number, d: number) => Math.round(num(v, lo, hi, d));
const color = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
function vec(v: unknown, n: 2, lo: number, hi: number, d: [number, number]): [number, number];
function vec(v: unknown, n: 3, lo: number, hi: number, d: Vec3): Vec3;
function vec(v: unknown, n: number, lo: number, hi: number, d: number[]): number[] {
  return Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? v.map((x) => clampN(x as number, lo, hi)) : [...d];
}
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const ident = (v: unknown, d: string) => (typeof v === "string" && /^[\w-]{1,32}$/.test(v) ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Validates and normalises a spec. Unknown asset names are errors (sent back
 * to the model); everything else is clamped or defaulted.
 */
export function cleanSpec(raw: unknown, asset: (name: string) => SpecAssetInfo | undefined): { spec: SceneSpec; errors: string[] } {
  const errors: string[] = [];
  const r = obj(raw);
  const pick = (v: unknown, kinds: SpecAssetInfo["kind"][], what: string, required: boolean): string | null => {
    if (v === null || v === undefined || v === "") {
      if (required) errors.push(`${what} is required`);
      return null;
    }
    const a = typeof v === "string" ? asset(v) : undefined;
    if (!a || !kinds.includes(a.kind)) {
      errors.push(`unknown ${kinds.join("/")} "${String(v)}" for ${what}`);
      return null;
    }
    return v as string;
  };

  const s = obj(r.set);
  const kind = oneOf(s.kind, ["alley", "open", "room"] as const, "open");
  const length = num(s.length, 6, 40, 20);
  const width = num(s.width, 2.4, 12, kind === "room" ? 6 : 3.4);
  const scatter: SpecScatter[] = [];
  let scatterTotal = 0;
  for (const g of arr(s.scatter).slice(0, SPEC_LIMITS.scatter)) {
    const o = obj(g);
    const name = pick(o.asset, ["model"], "set.scatter.asset", true);
    if (!name) continue;
    const count = Math.min(int(o.count, 1, 80, 10), SPEC_LIMITS.scatterTotal - scatterTotal);
    if (count <= 0) break;
    scatterTotal += count;
    const sc = vec(o.scale, 2, 0.1, 5, [0.8, 1.2]);
    scatter.push({ asset: name, count, center: vec(o.center, 2, -100, 100, [0, -10]), radius: num(o.radius, 1, 60, 10), scale: [Math.min(sc[0], sc[1]), Math.max(sc[0], sc[1])], seed: int(o.seed, 0, 1e6, scatter.length + 1) });
  }
  const set: SceneSpec["set"] = {
    kind,
    ground: pick(s.ground, ["texture"], "set.ground", true) ?? "",
    wall: pick(s.wall, ["texture"], "set.wall", kind !== "open"),
    plinth: pick(s.plinth, ["texture"], "set.plinth", false),
    wood: pick(s.wood, ["texture"], "set.wood", false),
    roof: pick(s.roof, ["texture"], "set.roof", false),
    length,
    width,
    wallHeight: num(s.wallHeight, 2.2, 4, 2.7),
    size: num(s.size, 8, 80, 30),
    hills: oneOf(s.hills, ["none", "low", "mountains"] as const, "none"),
    hillColor: color(s.hillColor, "#3a4a5a"),
    windowChance: num(s.windowChance, 0, 1, 0.4),
    windowColor: color(s.windowColor, "#ffb46a"),
    windowGlow: num(s.windowGlow, 0, 10, 3),
    scatter,
    seed: int(s.seed, 0, 1e6, 7),
  };

  const sky = obj(r.sky);
  const li = obj(r.lighting);
  const sun = obj(li.sun);

  const pos3 = (v: unknown, d: Vec3): Vec3 => vec(v, 3, -200, 200, d);
  /** A rotation given as [rx, ry, rz] degrees or as one number (turn about +y). */
  const rot3 = (v: unknown): Vec3 => (typeof v === "number" && Number.isFinite(v) ? [0, clampN(v, -360, 360), 0] : vec(v, 3, -360, 360, [0, 0, 0]));
  const scale3 = (v: unknown, d: number): Vec3 => (typeof v === "number" && Number.isFinite(v) ? [clampN(v, 0.05, 20), clampN(v, 0.05, 20), clampN(v, 0.05, 20)] : vec(v, 3, 0.05, 20, [d, d, d]));
  const attachOf = (v: unknown): SpecAttach | null => {
    const a = obj(v);
    if (typeof a.to !== "string" || !a.to) return null;
    return {
      to: a.to,
      point: oneOf(a.point, ATTACH_POINTS, "" as (typeof ATTACH_POINTS)[number]),
      offset: vec(a.offset, 3, -5, 5, [0, 0, 0]),
      rotation: rot3(a.rotation),
      hold: oneOf(a.hold, ["carry", "raise", "out", "none"] as const, "carry"),
    };
  };
  const lanterns: SpecLantern[] = arr(r.lanterns)
    .slice(0, SPEC_LIMITS.lanterns)
    .map((x, i) => {
      const l = obj(x);
      return {
        id: ident(l.id, `lantern${i + 1}`),
        position: pos3(l.position, [0, 2.2, -3 - i * 2]),
        radius: num(l.radius, 0.1, 0.6, 0.28),
        color: color(l.color, "#ff9a3c"),
        power: num(l.power, 0, 100, 40),
        pattern: oneOf(l.pattern, ["none", "rooftops", "waves", "flowers"] as const, "none"),
        patternColor: color(l.patternColor, "#3a2a5a"),
        emptySpot: l.emptySpot === true,
        emptySpotFacing: vec(l.emptySpotFacing, 3, -1, 1, [0, 0, 1]),
        hang: l.hang !== false,
        heldBy: typeof l.heldBy === "string" ? l.heldBy : null,
        hand: oneOf(l.hand, ["right", "left"] as const, "right"),
        attach: attachOf(l.attach),
      };
    });
  const lights: SpecLight[] = arr(r.lights)
    .slice(0, SPEC_LIMITS.lights)
    .map((x, i) => {
      const l = obj(x);
      return { id: ident(l.id, `light${i + 1}`), position: pos3(l.position, [0, 1, -2]), color: color(l.color, "#ffb060"), power: num(l.power, 0, 100, 30), attach: attachOf(l.attach) };
    });
  const props: SpecProp[] = [];
  arr(r.props)
    .slice(0, SPEC_LIMITS.props)
    .forEach((x, i) => {
      const p = obj(x);
      const name = pick(p.asset, ["model"], `props[${i}].asset`, true);
      if (name) props.push({ id: ident(p.id, `${name}-${i + 1}`), asset: name, position: pos3(p.position, [0, 0, -3]), rotation: num(p.rotation, -180, 180, 0), scale: num(p.scale, 0.1, 5, 1), attach: attachOf(p.attach) });
    });

  const objects: SpecObject[] = [];
  arr(r.objects)
    .slice(0, SPEC_LIMITS.objects)
    .forEach((x, i) => {
      const o = obj(x);
      const id = ident(o.id, `object${i + 1}`);
      const preset = OBJECT_PRESETS.includes(o.preset as (typeof OBJECT_PRESETS)[number]) ? (o.preset as (typeof OBJECT_PRESETS)[number]) : null;
      if (o.preset !== undefined && o.preset !== null && !preset) errors.push(`objects[${i}] "${id}": unknown preset "${String(o.preset)}" (use one of ${OBJECT_PRESETS.join(", ")} or null with parts)`);
      const parts: SpecPart[] = arr(o.parts)
        .slice(0, SPEC_LIMITS.parts)
        .map((v, k) => {
          const q = obj(v);
          const size = typeof q.size === "number" && Number.isFinite(q.size) ? ([q.size, q.size, q.size].map((n) => clampN(n, 0.005, 50)) as Vec3) : vec(q.size, 3, 0.005, 50, [0.3, 0.3, 0.3]);
          return {
            shape: oneOf(q.shape, ["box", "sphere", "dome", "cylinder", "cone", "torus", "capsule", "plane"] as const, "box"),
            size,
            position: vec(q.position, 3, -50, 50, [0, size[1] / 2, 0]),
            rotation: rot3(q.rotation),
            color: color(q.color, "#9a9a9a"),
            roughness: num(q.roughness, 0, 1, 0.6),
            metalness: num(q.metalness, 0, 1, 0),
            opacity: num(q.opacity, 0.05, 1, 1),
            emissive: typeof q.emissive === "string" && /^#[0-9a-fA-F]{6}$/.test(q.emissive) ? q.emissive.toLowerCase() : null,
            emissiveStrength: num(q.emissiveStrength, 0, 10, 1),
            texture: pick(q.texture, ["texture"], `objects[${i}].parts[${k}].texture`, false),
            thickness: num(q.thickness, 0.02, 0.5, 0.12),
          };
        });
      if (!preset && !parts.length) {
        errors.push(`objects[${i}] "${id}" has neither a preset nor parts`);
        return;
      }
      const lt = o.light && typeof o.light === "object" ? obj(o.light) : null;
      const cs = obj(o.colors);
      objects.push({
        id,
        preset,
        colors: { main: color(cs.main, PRESET_COLORS[preset ?? "chair"][0]), accent: color(cs.accent, PRESET_COLORS[preset ?? "chair"][1]) },
        parts,
        position: pos3(o.position, [0, 0, -3]),
        rotation: rot3(o.rotation),
        scale: scale3(o.scale, 1),
        open: num(o.open, 0, 1, 1),
        light: lt
          ? { kind: oneOf(lt.kind, ["point", "spot"] as const, "point"), color: color(lt.color, "#ffd9a0"), power: num(lt.power, 0, 100, 20), offset: vec(lt.offset, 3, -20, 20, [0, 0.5, 0]), direction: vec(lt.direction, 3, -1, 1, [0, 0, 1]), angle: num(lt.angle, 5, 80, 25) }
          : null,
        attach: attachOf(o.attach),
      });
    });

  const characters: SpecCharacter[] = [];
  for (const [i, x] of arr(r.characters).slice(0, SPEC_LIMITS.characters).entries()) {
    const c = obj(x);
    const k = oneOf(c.kind, ["human", "cat", "animal"] as const, "human");
    const colors: Record<string, string> = {};
    for (const [key, v] of Object.entries(obj(c.colors))) if (/^\w{1,16}$/.test(key)) colors[key] = color(v, "");
    for (const key of Object.keys(colors)) if (!colors[key]) delete colors[key];
    let model = "";
    if (k === "human") model = pick(c.model, ["character"], `characters[${i}].model`, true) ?? "";
    if (k === "animal") model = pick(c.model, ["model"], `characters[${i}].model`, true) ?? "";
    if (k !== "cat" && !model) continue;
    const anims = k === "human" ? HUMAN_ANIMATIONS : (["idle", "walk", "run", "eat"] as const);
    characters.push({
      id: ident(c.id, `${k}${i + 1}`),
      kind: k,
      model,
      colors,
      height: k === "cat" ? num(c.height, 0.15, 0.6, 0.3) : num(c.height, k === "human" ? 0.6 : 0.2, k === "human" ? 2.2 : 2.5, k === "human" ? 1.4 : 0.6),
      position: vec(c.position, 2, -200, 200, [0, -3]),
      moveTo: Array.isArray(c.moveTo) ? vec(c.moveTo, 2, -200, 200, [0, -3]) : null,
      facing: typeof c.facing === "number" && Number.isFinite(c.facing) ? clampN(c.facing, -360, 360) : null,
      animation: oneOf(c.animation, anims as readonly string[], "idle"),
      lookAt: Array.isArray(c.lookAt) ? pos3(c.lookAt, [0, 1.5, 0]) : null,
      attachTo: typeof c.attachTo === "string" ? c.attachTo : null,
      attachPoint: oneOf(c.attachPoint, ["left_shoulder", "right_shoulder", "head", "ground"] as const, "ground"),
      attach: attachOf(c.attach),
    });
  }
  const humans = new Set(characters.filter((c) => c.kind === "human").map((c) => c.id));
  for (const c of characters) if (c.kind === "cat" && (c.attachPoint === "ground" || !c.attachTo || !humans.has(c.attachTo))) {
    c.attachPoint = "ground";
    c.attachTo = null;
  }
  for (const l of lanterns) {
    if (l.heldBy !== null && !humans.has(l.heldBy)) l.heldBy = null;
    if (l.heldBy !== null) l.hang = false;
  }

  // What each id is, for attach points and tracks.
  const kindOf = new Map<string, "human" | "creature" | "object" | "prop" | "lantern" | "light">();
  for (const c of characters) kindOf.set(c.id, c.kind === "human" ? "human" : "creature");
  for (const o of objects) kindOf.set(o.id, "object");
  for (const p of props) kindOf.set(p.id, "prop");
  for (const l of lanterns) kindOf.set(l.id, "lantern");
  for (const l of lights) kindOf.set(l.id, "light");
  const BODY_POINTS = ["hand.r", "hand.l", "head", "back", "shoulder.l", "shoulder.r"];
  /** Fills in the default point and returns an error, or null when the attachment is valid. */
  const checkAttach = (a: SpecAttach, self: string, where: string): string | null => {
    const k = kindOf.get(a.to);
    if (!k) return `${where}: attach.to "${a.to}" is not an id in this spec`;
    if (a.to === self) return `${where}: cannot attach to itself`;
    if (!a.point) a.point = k === "human" ? "hand.r" : k === "creature" ? "back" : "top";
    if (k === "human" && !BODY_POINTS.includes(a.point)) return `${where}: point "${a.point}" is not on a character (use ${BODY_POINTS.join(", ")})`;
    if (k === "creature" && !["head", "back", "top", "origin"].includes(a.point)) return `${where}: an animal has only head, back, top, origin`;
    if ((k === "object" || k === "prop" || k === "lantern" || k === "light") && BODY_POINTS.includes(a.point)) return `${where}: point "${a.point}" needs a character; on "${a.to}" use seat, top or origin`;
    if (a.point === "seat" && !(k === "object" || k === "prop")) return `${where}: only objects and props have a seat`;
    return null;
  };
  const attachable: { id: string; holder: { attach: SpecAttach | null } }[] = [...characters, ...objects, ...props, ...lanterns, ...lights].map((h) => ({ id: h.id, holder: h }));
  for (const x of attachable) {
    const a = x.holder.attach;
    if (!a) continue;
    const err = checkAttach(a, x.id, `"${x.id}"`);
    if (err) {
      errors.push(err);
      x.holder.attach = null;
    }
  }
  // No loops (a on b on a): drop the attachment that closes the loop.
  const attachedTo = new Map(attachable.filter((x) => x.holder.attach).map((x) => [x.id, x.holder.attach!.to]));
  for (const x of attachable) {
    const seen = new Set([x.id]);
    let cur = attachedTo.get(x.id);
    while (cur) {
      if (seen.has(cur)) {
        errors.push(`"${x.id}": attachments form a loop`);
        x.holder.attach = null;
        attachedTo.delete(x.id);
        break;
      }
      seen.add(cur);
      cur = attachedTo.get(cur);
    }
  }

  const tracks: SpecTrack[] = [];
  const SPECIAL = ["sun", "sky", "fog", "exposure", "particles", "camera"] as const;
  const animsOf = (id: string) => (kindOf.get(id) === "human" ? (HUMAN_ANIMATIONS as readonly string[]) : ["idle", "walk", "run", "eat"]);
  for (const [i, x] of arr(r.tracks).slice(0, SPEC_LIMITS.tracks).entries()) {
    const t = obj(x);
    const target = typeof t.target === "string" ? t.target : "";
    const k = (SPECIAL as readonly string[]).includes(target) ? (target as (typeof SPECIAL)[number]) : kindOf.get(target);
    if (!k) {
      errors.push(`tracks[${i}]: unknown target "${target}"`);
      continue;
    }
    const group = k === "human" || k === "creature" ? "character" : k;
    const allowed = TRACK_PROPS[group] as readonly string[];
    const property = typeof t.property === "string" ? t.property : "";
    if (!allowed.includes(property)) {
      errors.push(`tracks[${i}]: "${target}" has no property "${property}" (use ${allowed.join(", ")})`);
      continue;
    }
    const value = (v: unknown): TrackValue | undefined => {
      switch (property) {
        case "position":
        case "target":
          if (Array.isArray(v) && v.length === 2 && group === "character") return [...vec(v, 2, -200, 200, [0, 0])];
          return Array.isArray(v) && v.length === 3 ? [...pos3(v, [0, 0, 0])] : undefined;
        case "rotation":
          return typeof v === "number" || Array.isArray(v) ? [...rot3(v)] : undefined;
        case "color":
          return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : undefined;
        case "animation":
          return typeof v === "string" && animsOf(target).includes(v) ? v : undefined;
        case "attach": {
          if (v === null) return null;
          const a = attachOf(v);
          if (!a) return undefined;
          const err = checkAttach(a, target, `tracks[${i}]`);
          if (err) {
            errors.push(err);
            return undefined;
          }
          return a;
        }
        case "visible":
          return v === true || v === 1 ? 1 : v === false || v === 0 ? 0 : undefined;
        default: {
          if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
          const range: Record<string, [number, number]> = { scale: [0.01, 20], power: [0, 100], open: [0, 1], strength: [0, 5], elevation: [-10, 90], azimuth: [-180, 180], density: [0, 1], value: [-2, 2], amount: [0, 1], lens: [14, 135] };
          const [lo, hi] = range[property] ?? [-1e6, 1e6];
          return clampN(v, lo, hi);
        }
      }
    };
    const keys: [number, TrackValue][] = [];
    for (const kv of arr(t.keys).slice(0, SPEC_LIMITS.keys)) {
      if (!Array.isArray(kv) || typeof kv[0] !== "number" || !Number.isFinite(kv[0])) continue;
      const v = value(kv[1]);
      if (v !== undefined) keys.push([clampN(kv[0], 0, 120), v]);
    }
    if (!keys.length) {
      errors.push(`tracks[${i}] (${target}.${property}): no usable keys; keys are [[seconds, value], ...]`);
      continue;
    }
    keys.sort((a, b) => a[0] - b[0]);
    const discrete = property === "animation" || property === "attach" || property === "visible";
    const loop = typeof t.loop === "number" && Number.isFinite(t.loop) ? clampN(t.loop, 0.2, 60) : null;
    tracks.push({ target, property, keys, ease: discrete ? "step" : oneOf(t.ease, ["linear", "inout", "step"] as const, "inout"), loop });
  }

  const pa = obj(r.particles);
  const cam = obj(r.camera);
  const shot = (v: unknown, dp: Vec3, dt: Vec3) => {
    const o = obj(v);
    return { position: pos3(o.position, dp), target: pos3(o.target, dt) };
  };
  const from = shot(cam.from, [0, 1.6, 4], [0, 1.2, -4]);
  const ids = new Set([...characters.map((c) => c.id), ...lanterns.map((l) => l.id), ...props.map((p) => p.id), ...objects.map((o) => o.id)]);
  const post = obj(r.post);
  const spec: SceneSpec = {
    set,
    sky: { hdri: pick(sky.hdri, ["hdri"], "sky.hdri", false), strength: num(sky.strength, 0, 3, 1), rotation: num(sky.rotation, -180, 180, 0), color: color(sky.color, "#1b2230") },
    lighting: {
      exposure: num(li.exposure, -2, 2, 0),
      fog: num(li.fog, 0, 1, 0.2),
      fogColor: color(li.fogColor, "#6a7a9a"),
      sun: { color: color(sun.color, "#ffffff"), strength: num(sun.strength, 0, 5, 1), azimuth: num(sun.azimuth, -180, 180, 30), elevation: num(sun.elevation, 2, 90, 40) },
    },
    lanterns,
    lights,
    props,
    objects,
    characters,
    tracks,
    particles: {
      kind: oneOf(pa.kind, ["none", "fireflies", "snow", "dust", "petals", "rain"] as const, "none"),
      count: int(pa.count, 0, SPEC_LIMITS.particles, 60),
      color: color(pa.color, "#ffd27a"),
      secondaryColor: color(pa.secondaryColor, "#8fd4ff"),
      center: pos3(pa.center, [0, 2, -4]),
      size: vec(pa.size, 3, 0.2, 80, [6, 3, 8]),
      brightness: num(pa.brightness, 0, 10, 3),
      drift: num(pa.drift, 0, 1, 0.4),
      seed: int(pa.seed, 0, 1e6, 3),
    },
    camera: {
      lens: num(cam.lens, 14, 135, 35),
      from,
      to: shot(cam.to, from.position, from.target),
      focus: typeof cam.focus === "string" && ids.has(cam.focus) ? cam.focus : null,
      fstop: num(cam.fstop, 1.4, 16, 4),
    },
    post: { bloom: num(post.bloom, 0, 2, 0.6), vignette: num(post.vignette, 0, 1, 0.3) },
  };
  return { spec, errors };
}

/** Pack assets a spec uses (to load before building). */
export function specAssetNames(spec: SceneSpec): string[] {
  const out = new Set<string>();
  const s = spec.set;
  for (const t of [s.ground, s.wall, s.plinth, s.wood, s.roof]) if (t) out.add(t);
  for (const g of s.scatter) out.add(g.asset);
  if (spec.sky.hdri) out.add(spec.sky.hdri);
  for (const p of spec.props) out.add(p.asset);
  for (const o of spec.objects) for (const q of o.parts) if (q.texture) out.add(q.texture);
  for (const c of spec.characters) if (c.model) out.add(c.model);
  return Array.from(out);
}

// ---------- building ----------

/** What the stage provides to the builder (loaded pack assets). */
export interface SpecKit {
  /** PBR maps of a texture asset (shared; the builder clones before changing repeat). */
  texture(name: string): { diff: THREE.Texture; nor_gl: THREE.Texture; rough: THREE.Texture };
  /** A model clone (props, animals) and its clips. */
  model(name: string): { object: THREE.Object3D; clips: THREE.AnimationClip[] };
  /** A character clone with recoloured materials and its clips. */
  character(name: string, colors: Record<string, string>): { object: THREE.Object3D; clips: THREE.AnimationClip[] };
  /** HDRI texture and the mean radiance of its upper half (sky). */
  hdri(name: string): { texture: THREE.Texture; skyMean: number };
}

export interface SpecRuntime {
  update(t: number, p: number): void;
  /** Toward which the depth of field focuses (world position), per frame. */
  focus(): THREE.Vector3 | null;
  exposure: number;
  bloom: number;
  vignette: number;
  fstop: number;
}

/** Sky brightness (mean radiance of the upper half after scaling) for strength 1, per pack HDRI. */
const SKY_LEVEL: Record<string, number> = {
  "sky-night": 0.05,
  "sky-night-moon": 0.06,
  "sky-dusk": 0.35,
  "sky-sunset": 0.9,
  "sky-day": 1.0,
  "sky-overcast": 0.9,
  "misty-forest": 0.9,
};

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const DEG = Math.PI / 180;
/** Handle cord between the fist and the top of a hand-held lantern (m). */
const HELD_CORD = 0.08;

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A box whose UVs are in metres / tile on every face, so one material tiles evenly on any size. */
function meterBox(w: number, h: number, d: number, tile: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  // Face order: +x, -x, +y, -y, +z, -z (4 vertices each).
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, (uv.getX(k) * dims[f][0]) / tile, (uv.getY(k) * dims[f][1]) / tile);
  }
  uv.needsUpdate = true;
  return g;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

function canvasTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Paper lantern: colour map + glow mask, drawn on the sphere's equirectangular UVs. */
function lanternTextures(l: SpecLantern): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const W = 1024;
  const H = 512;
  const [mc, m] = canvas(W, H);
  const [gc, g] = canvas(W, H);
  m.fillStyle = "#f3e2c4";
  m.fillRect(0, 0, W, H);
  // glow: brighter at the equator, dimmer at the poles
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#555");
  grad.addColorStop(0.5, "#fff");
  grad.addColorStop(1, "#555");
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  const paint = (fn: (ctx: CanvasRenderingContext2D) => void) => {
    m.fillStyle = l.patternColor;
    g.fillStyle = "#0b0b0b";
    fn(m);
    fn(g);
  };
  if (l.pattern === "rooftops") {
    paint((c) => {
      c.beginPath();
      c.moveTo(0, H * 0.72);
      for (let i = 0; i <= 14; i++) {
        const x = (i / 14) * W;
        c.lineTo(x - W / 28, H * 0.52);
        c.lineTo(x, H * 0.44 + (i % 3) * H * 0.03);
        c.lineTo(x + W / 28, H * 0.52);
      }
      c.lineTo(W, H * 0.72);
      c.closePath();
      c.fill();
    });
  } else if (l.pattern === "waves") {
    paint((c) => {
      for (let band = 0; band < 3; band++) {
        c.beginPath();
        const y0 = H * (0.32 + band * 0.16);
        for (let x = 0; x <= W; x += 8) c.lineTo(x, y0 + Math.sin((x / W) * Math.PI * 16) * H * 0.04);
        for (let x = W; x >= 0; x -= 8) c.lineTo(x, y0 + H * 0.05 + Math.sin((x / W) * Math.PI * 16) * H * 0.04);
        c.closePath();
        c.fill();
      }
    });
  } else if (l.pattern === "flowers") {
    const rand = rng(Math.round(l.position[0] * 100 + l.position[2] * 37 + 11));
    paint((c) => {
      for (let i = 0; i < 26; i++) {
        const x = rand() * W;
        const y = H * (0.25 + rand() * 0.5);
        const r = H * (0.025 + rand() * 0.02);
        for (let k = 0; k < 5; k++) {
          c.beginPath();
          c.arc(x + Math.cos((k * 2 * Math.PI) / 5) * r, y + Math.sin((k * 2 * Math.PI) / 5) * r, r * 0.75, 0, Math.PI * 2);
          c.fill();
        }
      }
    });
  }
  if (l.emptySpot && l.pattern !== "none") {
    // The facing direction in the sphere's own UVs (SphereGeometry: x = -cos(u·2π)·sinθ, z = sin(u·2π)·sinθ, y = cosθ).
    const f = new THREE.Vector3(...l.emptySpotFacing);
    if (f.lengthSq() < 1e-6) f.set(0, 0, 1);
    f.normalize();
    const theta = Math.acos(clampN(f.y, -1, 1));
    let u = Math.atan2(f.z, -f.x) / (2 * Math.PI);
    if (u < 0) u += 1;
    const cx = u * W;
    const cy = (theta / Math.PI) * H;
    const rx = W * 0.05;
    const ry = H * 0.1;
    for (const dx of [-W, 0, W]) {
      m.fillStyle = "#f3e2c4";
      m.beginPath();
      m.ellipse(cx + dx, cy, rx, ry, 0, 0, Math.PI * 2);
      m.fill();
      m.strokeStyle = l.patternColor;
      m.lineWidth = 6;
      m.beginPath();
      m.ellipse(cx + dx, cy, rx * 1.15, ry * 1.15, 0, 0, Math.PI * 2);
      m.stroke();
      g.fillStyle = "#fff";
      g.beginPath();
      g.ellipse(cx + dx, cy, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#0b0b0b";
      g.lineWidth = 6;
      g.beginPath();
      g.ellipse(cx + dx, cy, rx * 1.15, ry * 1.15, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }
  return { map: canvasTexture(mc), glow: canvasTexture(gc) };
}

function latticeTexture(): THREE.CanvasTexture {
  const [c, x] = canvas(256, 256);
  x.fillStyle = "#fff";
  x.fillRect(0, 0, 256, 256);
  x.fillStyle = "#000";
  for (let i = 0; i <= 5; i++) x.fillRect((i * 256) / 5 - 5, 0, 10, 256);
  for (let i = 0; i <= 6; i++) x.fillRect(0, (i * 256) / 6 - 5, 256, 10);
  return canvasTexture(c);
}

function spriteTexture(): THREE.CanvasTexture {
  const [c, x] = canvas(64, 64);
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.8)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return canvasTexture(c);
}

/** A built spec entity that attachments and tracks can move. */
interface SpecNode {
  id: string;
  kind: "human" | "creature" | "object" | "prop" | "lantern" | "light";
  obj: THREE.Object3D;
  baseScale: THREE.Vector3;
  /** Height of the top above the origin at build time (for "top"). */
  topY: number;
  seat?: THREE.Object3D;
  height?: number;
  bones?: Map<string, THREE.Bone>;
  attach: SpecAttach | null;
  lights: { light: THREE.PointLight | THREE.SpotLight; k: number }[];
  setColor?: (c: THREE.Color) => void;
  setPower?: (v: number) => void;
  setOpen?: (v: number) => void;
}

/** Unit primitive (bounding box 1 x 1 x 1, centred on the origin) for an object part. */
function partGeometry(shape: PartShape, thickness: number): THREE.BufferGeometry {
  switch (shape) {
    case "sphere":
      return new THREE.SphereGeometry(0.5, 32, 16);
    case "dome":
      return new THREE.SphereGeometry(0.5, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1).translate(0, -0.5, 0);
    case "cylinder":
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 28);
    case "cone":
      return new THREE.CylinderGeometry(0, 0.5, 1, 28);
    case "torus": {
      const tube = clampN(thickness, 0.02, 0.5) / 2;
      return new THREE.TorusGeometry(0.5 - tube, tube, 12, 40);
    }
    case "capsule":
      return new THREE.CapsuleGeometry(0.25, 0.5, 6, 16).scale(2, 1, 2);
    case "plane":
      return new THREE.PlaneGeometry(1, 1);
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

const part = (shape: PartShape, size: Vec3, position: Vec3, color: string, extra: Partial<SpecPart> = {}): SpecPart => ({
  shape,
  size,
  position,
  rotation: [0, 0, 0],
  color,
  roughness: 0.7,
  metalness: 0,
  opacity: 1,
  emissive: null,
  emissiveStrength: 1,
  texture: null,
  thickness: 0.12,
  ...extra,
});

/** A rod (cylinder) of diameter d from a to b, as a part. */
function rod(a: Vec3, b: Vec3, d: number, color: string, extra: Partial<SpecPart> = {}): SpecPart {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const e = new THREE.Euler().setFromQuaternion(q);
  const mid = va.add(vb).multiplyScalar(0.5);
  return part("cylinder", [d, dir.length(), d], [mid.x, mid.y, mid.z], color, { rotation: [e.x / DEG, e.y / DEG, e.z / DEG], ...extra });
}

/**
 * A mixer that switches clips at the keys of an animation track, with a short
 * crossfade, as a pure function of the scene time (no accumulated state).
 */
function animationDriver(object: THREE.Object3D, clipOf: (anim: string) => THREE.AnimationClip | undefined, initial: string, track: SpecTrack, offset: number) {
  const mixer = new THREE.AnimationMixer(object);
  const segs: [number, string][] = [[0, initial]];
  for (const [t, v] of track.keys) {
    if (typeof v !== "string") continue;
    if (t <= 0.001) segs[0] = [0, v];
    else segs.push([t, v]);
  }
  const actions = new Map<string, THREE.AnimationAction>();
  for (const [, a] of segs) {
    if (actions.has(a)) continue;
    const clip = clipOf(a);
    if (!clip) continue;
    const act = mixer.clipAction(clip);
    act.play();
    actions.set(a, act);
  }
  const FADE = 0.3;
  return {
    mixer,
    speed: 1,
    offset,
    drive(t: number) {
      let i = 0;
      for (let k = 0; k < segs.length; k++) if (segs[k][0] <= t) i = k;
      const cur = segs[i];
      const prev = i > 0 ? segs[i - 1] : null;
      const w = prev && prev[1] !== cur[1] ? clampN((t - cur[0]) / FADE, 0, 1) : 1;
      for (const act of actions.values()) act.setEffectiveWeight(0);
      const play = (seg: [number, string], weight: number) => {
        const act = actions.get(seg[1]);
        if (!act) return;
        const dur = act.getClip().duration || 1;
        const local = Math.max(0, t - seg[0]) + offset;
        // update(0) does not wrap looping actions, so wrap the time here.
        act.time = ((local % dur) + dur) % dur;
        act.setEffectiveWeight(weight);
      };
      if (w < 1 && prev) play(prev, 1 - w);
      play(cur, w);
      mixer.update(0);
    },
  };
}

/** Ready-made objects: parts (origin on the ground, front = +z) and where a person sits. */
function presetParts(preset: (typeof OBJECT_PRESETS)[number], main: string, accent: string): { parts: SpecPart[]; seat?: Vec3; canopy?: number } {
  const metal = { metalness: 0.8, roughness: 0.35 };
  switch (preset) {
    case "chair": {
      const parts = [part("box", [0.46, 0.05, 0.46], [0, 0.47, 0], accent), part("box", [0.46, 0.42, 0.04], [0, 0.72, -0.21], main)];
      for (const x of [-0.19, 0.19]) for (const z of [-0.19, 0.19]) parts.push(part("cylinder", [0.04, 0.45, 0.04], [x, 0.225, z], main));
      return { parts, seat: [0, 0.5, 0.02] };
    }
    case "table": {
      const parts = [part("box", [1.2, 0.05, 0.75], [0, 0.73, 0], main)];
      for (const x of [-0.54, 0.54]) for (const z of [-0.31, 0.31]) parts.push(part("box", [0.06, 0.7, 0.06], [x, 0.35, z], accent));
      return { parts, seat: [0, 0.76, 0] };
    }
    case "umbrella":
      // Origin at the grip, so a hand holding it (attach point hand.*) holds the handle.
      return {
        parts: [
          part("capsule", [0.035, 0.12, 0.035], [0, 0.06, 0], "#3a2a20"),
          part("cylinder", [0.016, 0.95, 0.016], [0, 0.55, 0], accent, metal),
          part("dome", [1.05, 0.3, 1.05], [0, 0.88, 0], main, { roughness: 0.55 }),
          part("cylinder", [0.02, 0.08, 0.02], [0, 1.07, 0], accent, metal),
        ],
        canopy: 2,
      };
    case "boat": {
      const parts = [
        part("dome", [1.1, 0.45, 3.0], [0, 0.225, 0], main, { rotation: [180, 0, 0], roughness: 0.8 }),
        part("box", [0.05, 0.06, 2.5], [-0.53, 0.43, 0], accent),
        part("box", [0.05, 0.06, 2.5], [0.53, 0.43, 0], accent),
        part("box", [1.0, 0.05, 0.28], [0, 0.3, 0], accent),
        part("box", [0.8, 0.05, 0.24], [0, 0.3, 0.95], accent),
      ];
      return { parts, seat: [0, 0.33, 0] };
    }
    case "bicycle": {
      const tyre = { thickness: 0.09, roughness: 0.9, rotation: [0, 90, 0] as Vec3 };
      const parts = [
        part("torus", [0.66, 0.66, 0.05], [0, 0.33, -0.52], accent, tyre),
        part("torus", [0.66, 0.66, 0.05], [0, 0.33, 0.52], accent, tyre),
        rod([0, 0.3, -0.02], [0, 0.82, -0.15], 0.035, main, metal),
        rod([0, 0.78, -0.13], [0, 0.78, 0.36], 0.032, main, metal),
        rod([0, 0.3, -0.02], [0, 0.76, 0.38], 0.035, main, metal),
        rod([0, 0.3, -0.02], [0, 0.33, -0.52], 0.022, main, metal),
        rod([0, 0.78, -0.13], [0, 0.33, -0.52], 0.022, main, metal),
        rod([0, 0.8, 0.38], [0, 0.33, 0.52], 0.03, main, metal),
        rod([0, 0.8, 0.38], [0, 0.98, 0.33], 0.028, accent, metal),
        part("box", [0.5, 0.03, 0.03], [0, 0.98, 0.33], accent, metal),
        part("box", [0.12, 0.05, 0.24], [0, 0.85, -0.17], accent),
      ];
      return { parts, seat: [0, 0.88, -0.16] };
    }
  }
}

/**
 * Builds the scene described by a clean spec into `scene`/`camera` and
 * returns the per-frame runtime. Top-level objects are named by spec ids so
 * element editing and click selection work as for programs.
 */
export function buildSpecScene(spec: SceneSpec, scene: THREE.Scene, camera: THREE.PerspectiveCamera, kit: SpecKit, duration: number): SpecRuntime {
  const mixers: { mixer: THREE.AnimationMixer; speed: number; offset: number; drive?: (t: number) => void }[] = [];
  const perFrame: ((t: number, p: number) => void)[] = [];
  // Bones that perFrame rotates relative to their current pose: reset to rest before the
  // mixers run, so a bone the clip does not animate does not compound frame after frame.
  const restPoses: { bone: THREE.Object3D; q: THREE.Quaternion }[] = [];
  const held: { grp: THREE.Group; l: SpecLantern }[] = [];
  /** Walking along moveTo: runs before tracks and attachments, which may override it. */
  const movers: ((t: number, p: number) => void)[] = [];
  /** Every spec id that attachments and tracks can move. */
  const nodes = new Map<string, SpecNode>();
  const register = (n: Omit<SpecNode, "baseScale" | "topY" | "lights"> & { lights?: SpecNode["lights"] }) => {
    n.obj.updateMatrixWorld(true);
    const box3 = new THREE.Box3().setFromObject(n.obj, true);
    const node: SpecNode = { ...n, lights: n.lights ?? [], baseScale: n.obj.scale.clone(), topY: box3.isEmpty() ? 0 : box3.max.y - n.obj.position.y };
    nodes.set(n.id, node);
    return node;
  };
  const S = spec.set;

  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const pbr = (name: string | null, tile: number, tint = "#ffffff", fallback = "#8a8a8a"): THREE.MeshStandardMaterial => {
    const key = `${name}|${tile}|${tint}|${fallback}`;
    let m = matCache.get(key);
    if (m) return m;
    if (!name) {
      m = new THREE.MeshStandardMaterial({ color: fallback, roughness: 0.9 });
    } else {
      const maps = kit.texture(name);
      const rep = (t: THREE.Texture) => {
        const c = t.clone();
        c.wrapS = c.wrapT = THREE.RepeatWrapping;
        c.repeat.set(1, 1);
        c.needsUpdate = true;
        return c;
      };
      m = new THREE.MeshStandardMaterial({ map: rep(maps.diff), normalMap: rep(maps.nor_gl), roughnessMap: rep(maps.rough), color: tint, roughness: 1 });
      void tile;
    }
    matCache.set(key, m);
    return m;
  };
  const box = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, tile = 1.5) => {
    const mesh = new THREE.Mesh(meterBox(w, h, d, tile), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // ----- set -----
  const set = new THREE.Group();
  set.name = "set";
  scene.add(set);
  const rand = rng(S.seed);
  const groundSize = S.kind === "open" ? S.size * 2 : S.kind === "alley" ? Math.max(S.length + 20, 30) : Math.max(S.width, S.length) + 4;
  {
    const g = new THREE.PlaneGeometry(groundSize, groundSize, 1, 1);
    const tile = 2;
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * groundSize) / tile, (uv.getY(i) * groundSize) / tile);
    const ground = new THREE.Mesh(g, pbr(S.ground, tile));
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = S.kind === "alley" ? -S.length / 2 : S.kind === "room" ? -S.length / 2 : 0;
    ground.receiveShadow = true;
    set.add(ground);
  }

  const windowMat = new THREE.MeshStandardMaterial({
    color: "#d9c9a8",
    map: latticeTexture(),
    emissive: new THREE.Color(S.windowColor),
    emissiveMap: latticeTexture(),
    emissiveIntensity: S.windowGlow * 0.4,
    roughness: 0.8,
  });
  const lightCandidates: { pos: THREE.Vector3; color: string; power: number; parent?: THREE.Object3D; owner?: string }[] = [];

  if (S.kind === "alley") {
    const L = S.length;
    const H = S.wallHeight;
    const half = S.width / 2;
    const mWall = pbr(S.wall, 1.5, "#f2e8d6");
    const mPlinth = pbr(S.plinth ?? S.wall, 1.2);
    const mWood = pbr(S.wood, 1, "#8a6a52", "#4a3426");
    const mRoof = pbr(S.roof, 1, "#9a9aa4", "#3a3d44");
    for (const side of [-1, 1]) {
      let z = 4;
      while (z > -L - 2) {
        const seg = 2.4 + rand() * 1.2;
        const zc = z - seg / 2;
        const x = side * half;
        box(set, 0.4, 0.45, seg, x + side * 0.1, 0.225, zc, mPlinth, 1.2);
        box(set, 0.18, H - 0.45, seg - 0.2, x + side * 0.12, 0.45 + (H - 0.45) / 2, zc, mWall, 1.5);
        box(set, 0.2, H, 0.2, x, H / 2, z, mWood, 1);
        box(set, 0.22, 0.22, seg, x, H - 0.11, zc, mWood, 1);
        if (rand() < S.windowChance && seg > 1.6) {
          const ww = Math.min(1.1, seg - 0.8);
          const wh = 0.95;
          const wz = zc + (rand() - 0.5) * 0.4;
          const win = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), windowMat);
          win.position.set(x - side * 0.04, 1.25 + wh / 2, wz);
          win.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
          set.add(win);
          for (const [dz, dy, sz, sy] of [[0, wh / 2 + 0.04, ww + 0.16, 0.08], [0, -wh / 2 - 0.04, ww + 0.16, 0.08], [ww / 2 + 0.04, 0, 0.08, wh], [-ww / 2 - 0.04, 0, 0.08, wh]] as const)
            box(set, 0.07, sy, sz, x - side * 0.05, win.position.y + dy, wz + dz, mWood, 1);
          if (S.windowGlow > 0.5) lightCandidates.push({ pos: new THREE.Vector3(x - side * 0.6, 1.7, wz), color: S.windowColor, power: S.windowGlow * 2.5 });
        }
        // Eave: from high outside to low over the lane, with round tile ridges and rafter ends.
        const eave = 0.75;
        const xo = side * (half + 2.2);
        const yo = H + 1.15;
        const xi = side * (half - eave);
        const yi = H + 0.18;
        const len = Math.hypot(xi - xo, yi - yo);
        const ang = Math.atan2(yi - yo, xi - xo);
        const roof = box(set, len, 0.14, seg + 0.02, (xi + xo) / 2, (yi + yo) / 2, zc, mRoof, 1);
        roof.rotation.z = ang;
        const ridgeGeo = new THREE.CylinderGeometry(0.055, 0.055, len, 10);
        const ridges = new THREE.InstancedMesh(ridgeGeo, mRoof, Math.max(1, Math.floor(seg / 0.24)));
        const tmp = new THREE.Object3D();
        for (let i = 0; i < ridges.count; i++) {
          tmp.position.set((xi + xo) / 2, (yi + yo) / 2 + 0.07, z - 0.12 - i * 0.24);
          tmp.rotation.set(0, 0, ang - Math.PI / 2);
          tmp.updateMatrix();
          ridges.setMatrixAt(i, tmp.matrix);
        }
        ridges.castShadow = ridges.receiveShadow = true;
        set.add(ridges);
        const rafters = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.045, 0.9, 10), mWood, Math.max(1, Math.floor(seg / 0.3)));
        for (let i = 0; i < rafters.count; i++) {
          tmp.position.set(xi + side * 0.35, yi - 0.1, z - 0.15 - i * 0.3);
          tmp.rotation.set(0, 0, ang - Math.PI / 2);
          tmp.updateMatrix();
          rafters.setMatrixAt(i, tmp.matrix);
        }
        set.add(rafters);
        box(set, eave + 0.4, 0.04, seg, side * (half - eave / 2 + 0.2), H + 0.02, zc, mWood, 1);
        z -= seg;
      }
    }
    // The far end: steps up to one more house.
    for (let i = 0; i < 6; i++) box(set, S.width, 0.18 * (i + 1), 0.35, 0, 0.09 * (i + 1), -L - 2 - i * 0.35, mPlinth, 1.2);
    box(set, S.width + 4, H + 0.6, 0.3, 0, 1.08 + (H + 0.6) / 2, -L - 4.6, mWall, 1.5);
    const far = box(set, S.width + 5, 0.14, 2.4, 0, 1.08 + H + 1.0, -L - 5.2, mRoof, 1);
    far.rotation.x = 25 * DEG;
  } else if (S.kind === "room") {
    const W = S.width;
    const D = S.length;
    const H = S.wallHeight;
    const mWall = pbr(S.wall, 1.5, "#f2e8d6");
    const mWood = pbr(S.wood, 1, "#8a6a52", "#4a3426");
    box(set, W, H, 0.15, 0, H / 2, -D, mWall);
    box(set, 0.15, H, D, -W / 2, H / 2, -D / 2, mWall);
    box(set, 0.15, H, D, W / 2, H / 2, -D / 2, mWall);
    box(set, W, 0.12, D, 0, H, -D / 2, mWood, 1);
    for (const x of [-W / 2 + 0.1, W / 2 - 0.1]) box(set, 0.18, 0.18, D, x, H - 0.1, -D / 2, mWood, 1);
    if (S.windowChance > 0) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.1), windowMat);
      win.position.set(0, 1.5, -D + 0.09);
      set.add(win);
      lightCandidates.push({ pos: new THREE.Vector3(0, 1.6, -D + 1), color: S.windowColor, power: S.windowGlow * 4 });
    }
  } else if (S.hills !== "none") {
    // Hills on the horizon: low-poly cones in a ring, tinted, fading in the fog.
    const hillMat = new THREE.MeshStandardMaterial({ color: S.hillColor, roughness: 1, flatShading: true });
    const n = 26;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand() * 0.2;
      const dist = S.size * (1.25 + rand() * 0.5);
      const h = (S.hills === "mountains" ? 16 : 5) * (0.6 + rand() * 0.8) * (S.size / 30);
      const r = Math.min(h * (1.6 + rand()), dist * 0.3);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7, 1), hillMat);
      cone.position.set(Math.sin(a) * dist, h / 2 - 0.2, -Math.cos(a) * dist);
      cone.rotation.y = rand() * Math.PI;
      set.add(cone);
    }
  }

  // Scatter groups (trees, rocks, grass) as instanced clones.
  for (const g of S.scatter) {
    const r = rng(g.seed);
    for (let i = 0; i < g.count; i++) {
      const { object } = kit.model(g.asset);
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * g.radius;
      object.position.set(g.center[0] + Math.cos(a) * d, 0, g.center[1] + Math.sin(a) * d);
      object.rotation.y = r() * Math.PI * 2;
      const s = g.scale[0] + r() * (g.scale[1] - g.scale[0]);
      object.scale.multiplyScalar(s);
      set.add(object);
    }
  }

  // ----- lanterns -----
  const capMat = new THREE.MeshStandardMaterial({ color: "#20140c", roughness: 0.7 });
  const tasselMat = new THREE.MeshStandardMaterial({ color: "#8a1a10", roughness: 0.8 });
  const wireMat = new THREE.MeshStandardMaterial({ color: "#111", roughness: 0.6 });
  for (const l of spec.lanterns) {
    const grp = new THREE.Group();
    grp.name = l.id;
    grp.position.set(...l.position);
    const tex = lanternTextures(l);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(l.radius, 40, 24),
      new THREE.MeshStandardMaterial({ map: tex.map, emissive: new THREE.Color(l.color), emissiveMap: tex.glow, emissiveIntensity: 0.5 + l.power / 40, roughness: 0.9 }),
    );
    ball.scale.y = 0.88;
    grp.add(ball);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(l.radius * 0.35, l.radius * 0.35, 0.05, 16), capMat);
    top.position.y = l.radius * 0.88;
    const bot = top.clone();
    bot.position.y = -l.radius * 0.88;
    const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, l.radius * 0.9, 8), tasselMat);
    tassel.position.y = -l.radius * 0.88 - l.radius * 0.45;
    grp.add(top, bot, tassel);
    if (l.heldBy) {
      // Short handle cord up to the fist; the group's origin is moved under the hand each frame.
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, HELD_CORD, 6), wireMat);
      cord.position.y = l.radius * 0.88 + HELD_CORD / 2;
      grp.add(cord);
      held.push({ grp, l });
    } else if (l.hang) {
      const topY = l.radius * 0.88 + 0.03;
      const wireY = S.kind === "alley" && l.position[1] + topY < S.wallHeight ? Math.min(S.wallHeight + 0.15, l.position[1] + topY + 0.5) : l.position[1] + topY + 0.25;
      const cordLen = wireY - (l.position[1] + topY);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, cordLen, 6), wireMat);
      cord.position.y = topY + cordLen / 2;
      grp.add(cord);
      if (S.kind === "alley") {
        const half = S.width / 2 + 0.2;
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-half - l.position[0], wireY + 0.12 - l.position[1], 0),
          new THREE.Vector3(0, wireY - 0.1 - l.position[1], 0),
          new THREE.Vector3(half - l.position[0], wireY + 0.12 - l.position[1], 0),
        );
        const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.006, 5, false), wireMat);
        // The street-wide wire is not what the user means by "the lantern": keep it out of the element box.
        wire.userData.noBox = true;
        grp.add(wire);
      }
    }
    grp.traverse((o) => (o.castShadow = false));
    scene.add(grp);
    const ballMat = ball.material as THREE.MeshStandardMaterial;
    register({
      id: l.id,
      kind: "lantern",
      obj: grp,
      attach: l.attach,
      setColor: (c) => ballMat.emissive.copy(c),
      // Power 0 is a lantern that has gone out: the paper stops glowing too.
      setPower: (v) => (ballMat.emissiveIntensity = v > 0.01 ? 0.5 + v / 40 : 0.03),
    });
    if (l.heldBy) {
      // Rough spot for ranking and dimming: beside the holder at hand height, halfway along their walk.
      const h = spec.characters.find((c) => c.id === l.heldBy)!;
      const [x, z] = h.moveTo ? [(h.position[0] + h.moveTo[0]) / 2, (h.position[1] + h.moveTo[1]) / 2] : h.position;
      lightCandidates.push({ pos: new THREE.Vector3(x, h.height * 0.3, z), color: l.color, power: l.power, parent: grp, owner: l.id });
    } else lightCandidates.push({ pos: new THREE.Vector3(...l.position), color: l.color, power: l.power, parent: grp, owner: l.id });
  }
  for (const l of spec.lights) {
    const marker = new THREE.Object3D();
    marker.name = l.id;
    marker.position.set(...l.position);
    scene.add(marker);
    register({ id: l.id, kind: "light", obj: marker, attach: l.attach });
    lightCandidates.push({ pos: new THREE.Vector3(...l.position), color: l.color, power: l.power, parent: marker, owner: l.id });
  }
  // Point lights: the ones nearest the camera path (forward rendering cost grows per light).
  const camMid = new THREE.Vector3(...spec.camera.from.position).lerp(new THREE.Vector3(...spec.camera.to.position), 0.5);
  lightCandidates.sort((a, b) => a.pos.distanceTo(camMid) - b.pos.distanceTo(camMid));
  // A light right next to a face or the lens burns the frame white (1/d²): scale it down so
  // nothing within 1 m of it gets more light than it would at 1 m.
  const sensitive = [
    new THREE.Vector3(...spec.camera.from.position),
    new THREE.Vector3(...spec.camera.to.position),
    ...spec.characters.filter((c) => c.kind === "human").map((c) => new THREE.Vector3(c.position[0], c.height * 0.75, c.position[1])),
  ];
  for (const c of lightCandidates.slice(0, 10)) {
    const near = Math.min(...sensitive.map((p) => p.distanceTo(c.pos)));
    const k = near < 1 ? Math.max(near, 0.25) ** 2 : 1;
    const pl = new THREE.PointLight(c.color, c.power * 0.08 * k, 0, 2);
    if (c.parent) c.parent.add(pl);
    else {
      pl.position.copy(c.pos);
      scene.add(pl);
    }
    if (c.owner) nodes.get(c.owner)?.lights.push({ light: pl, k: 0.08 * k });
  }

  // ----- props -----
  for (const p of spec.props) {
    const { object } = kit.model(p.asset);
    const grp = new THREE.Group();
    grp.name = p.id;
    grp.position.set(...p.position);
    grp.rotation.y = p.rotation * DEG;
    grp.scale.setScalar(p.scale);
    grp.add(object);
    scene.add(grp);
    register({ id: p.id, kind: "prop", obj: grp, attach: p.attach });
  }

  // ----- objects (anything the pack lacks, built from primitive parts or a preset) -----
  for (const o of spec.objects) {
    const grp = new THREE.Group();
    grp.name = o.id;
    grp.position.set(...o.position);
    grp.rotation.set(o.rotation[0] * DEG, o.rotation[1] * DEG, o.rotation[2] * DEG);
    grp.scale.set(...o.scale);
    const preset = o.preset ? presetParts(o.preset, o.colors.main, o.colors.accent) : null;
    const all = [...(preset?.parts ?? []), ...o.parts];
    const mats: { mat: THREE.MeshStandardMaterial; main: boolean; emissive: number }[] = [];
    const meshes: THREE.Mesh[] = [];
    for (const q of all) {
      const mat = q.texture ? pbr(q.texture, 1, q.color).clone() : new THREE.MeshStandardMaterial({ color: q.color });
      mat.roughness = q.texture ? 1 : q.roughness;
      mat.metalness = q.metalness;
      if (q.opacity < 1) {
        mat.transparent = true;
        mat.opacity = q.opacity;
        mat.depthWrite = q.opacity > 0.6;
      }
      if (q.emissive) {
        mat.emissive = new THREE.Color(q.emissive);
        mat.emissiveIntensity = q.emissiveStrength;
      }
      // Open shapes (a dome canopy, a boat hull, a sign) are seen from both sides.
      if (q.shape === "dome" || q.shape === "plane" || q.opacity < 1) mat.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(partGeometry(q.shape, q.thickness), mat);
      mesh.scale.set(...q.size);
      mesh.position.set(...q.position);
      mesh.rotation.set(q.rotation[0] * DEG, q.rotation[1] * DEG, q.rotation[2] * DEG);
      mesh.castShadow = q.opacity > 0.5 && !q.emissive;
      mesh.receiveShadow = true;
      grp.add(mesh);
      meshes.push(mesh);
      mats.push({ mat, main: preset ? q.color === o.colors.main : !q.texture, emissive: q.emissive ? q.emissiveStrength : 0 });
    }
    let seat: THREE.Object3D | undefined;
    if (preset?.seat) {
      seat = new THREE.Object3D();
      seat.position.set(...preset.seat);
      grp.add(seat);
    }
    let setOpen: ((v: number) => void) | undefined;
    if (preset?.canopy !== undefined) {
      const canopy = meshes[preset.canopy];
      // Closed: a narrow furled cone around the shaft; open: the full dome.
      setOpen = (v: number) => {
        const k = clampN(v, 0, 1);
        const w = 0.12 + (1.05 - 0.12) * k;
        canopy.scale.set(w, 0.72 + (0.3 - 0.72) * k, w);
        canopy.position.y = 0.66 + (0.88 - 0.66) * k;
      };
      setOpen(o.open);
    }
    const lights: SpecNode["lights"] = [];
    if (o.light) {
      const L0 = o.light;
      if (L0.kind === "spot") {
        const sp = new THREE.SpotLight(L0.color, L0.power * 0.5, 0, L0.angle * DEG, 0.45, 2);
        sp.position.set(...L0.offset);
        const dir = new THREE.Vector3(...L0.direction);
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
        dir.normalize();
        sp.target.position.copy(sp.position.clone().addScaledVector(dir, 5));
        grp.add(sp, sp.target);
        lights.push({ light: sp, k: 0.5 });
        // A faint visible beam, so a torch or a stage light reads on screen: brightest at the
        // lamp and fading out along its length. Only the outside is drawn, so a camera
        // standing inside a beam (or behind a crowd of torches) is not washed white.
        const len = 4;
        const beamGeo = new THREE.CylinderGeometry(0.01, Math.tan(L0.angle * DEG) * len, len, 24, 8, true).translate(0, -len / 2, 0);
        const ys = beamGeo.getAttribute("position");
        const tint = new THREE.Color(L0.color);
        const base = Math.min(0.07, 0.015 + L0.power / 900);
        const rgba = new Float32Array(ys.count * 4);
        for (let i = 0; i < ys.count; i++) {
          const a = base * Math.pow(1 - clampN(-ys.getY(i) / len, 0, 1), 2);
          rgba.set([tint.r, tint.g, tint.b, a], i * 4);
        }
        beamGeo.setAttribute("color", new THREE.BufferAttribute(rgba, 4));
        const beam = new THREE.Mesh(
          beamGeo,
          new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide }),
        );
        beam.position.copy(sp.position);
        beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
        beam.raycast = () => {};
        grp.add(beam);
      } else {
        const pl = new THREE.PointLight(L0.color, L0.power * 0.04, 0, 2);
        pl.position.set(...L0.offset);
        grp.add(pl);
        lights.push({ light: pl, k: 0.04 });
      }
    }
    scene.add(grp);
    const basePower = o.light?.power || 20;
    register({
      id: o.id,
      kind: "object",
      obj: grp,
      seat,
      attach: o.attach,
      lights,
      setOpen,
      setColor: (c) => mats.forEach((m) => m.main && m.mat.color.copy(c)),
      setPower: (v) => mats.forEach((m) => m.emissive && (m.mat.emissiveIntensity = (m.emissive * v) / basePower)),
    });
  }

  // ----- characters -----
  const humans = new Map<string, { root: THREE.Object3D; bones: Map<string, THREE.Bone> }>();
  const headTargets = new Map<string, () => THREE.Vector3>();
  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpQ2 = new THREE.Quaternion();

  const fitHeight = (o: THREE.Object3D, h: number) => {
    o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o, true);
    const sz = b.getSize(new THREE.Vector3());
    if (sz.y > 1e-6) o.scale.multiplyScalar(h / sz.y);
    o.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(o, true);
    o.position.y -= b2.min.y;
  };
  const placeMover = (c: SpecCharacter, root: THREE.Object3D) => {
    const start = new THREE.Vector3(c.position[0], 0, c.position[1]);
    const end = c.moveTo ? new THREE.Vector3(c.moveTo[0], 0, c.moveTo[1]) : start.clone();
    const dir = end.clone().sub(start);
    const facing = c.facing !== null ? c.facing * DEG : dir.lengthSq() > 1e-4 ? Math.atan2(dir.x, dir.z) : 0;
    root.position.copy(start);
    root.rotation.y = facing;
    if (c.moveTo) movers.push((_t, p) => root.position.lerpVectors(start, end, p));
  };
  const lookHead = (root: THREE.Object3D, head: THREE.Object3D | undefined, target: THREE.Vector3 | (() => THREE.Vector3), maxYaw = 70 * DEG, maxPitch = 35 * DEG) => {
    if (!head) return;
    restPoses.push({ bone: head, q: head.quaternion.clone() });
    perFrame.push(() => {
      root.updateMatrixWorld(true);
      const t = typeof target === "function" ? target() : target;
      const hp = head.getWorldPosition(tmpV.set(0, 0, 0));
      const local = root.worldToLocal(t.clone()).sub(root.worldToLocal(hp.clone()));
      const yaw = clampN(Math.atan2(local.x, local.z), -maxYaw, maxYaw);
      const pitch = clampN(Math.atan2(local.y, Math.hypot(local.x, local.z)), -maxPitch, maxPitch);
      // Rotation in the character's frame, applied on top of the animated head pose.
      const rootQ = root.getWorldQuaternion(tmpQ);
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, "YXZ"));
      const worldLook = rootQ.clone().multiply(look).multiply(rootQ.clone().invert());
      const headWorld = head.getWorldQuaternion(tmpQ2);
      const target2 = worldLook.multiply(headWorld);
      const parentQ = head.parent ? head.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      head.quaternion.copy(parentQ.invert().multiply(target2));
    });
  };

  for (const c of spec.characters) {
    if (c.kind !== "human") continue;
    const { object, clips } = kit.character(c.model, c.colors);
    const root = new THREE.Group();
    root.name = c.id;
    root.add(object);
    fitHeight(object, c.height);
    placeMover(c, root);
    scene.add(root);
    const bones = new Map<string, THREE.Bone>();
    // GLTFLoader strips "." from node names (upperarm.l -> upperarml); key bones by the original name.
    object.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone);
    });
    for (const n of ["upperarm.l", "upperarm.r", "lowerarm.l", "lowerarm.r", "hand.l", "hand.r", "handslot.l", "handslot.r"]) {
      const b = bones.get(THREE.PropertyBinding.sanitizeNodeName(n));
      if (b) bones.set(n, b);
    }
    const clipOf = (anim: string) => clips.find((x) => x.name === (KAYKIT_CLIPS[anim] ?? "Unarmed_Idle")) ?? clips.find((x) => x.name === "Idle");
    const offset = (c.id.length * 0.37) % 1;
    const animTrack = spec.tracks.find((t) => t.target === c.id && t.property === "animation");
    if (animTrack) mixers.push(animationDriver(object, clipOf, c.animation, animTrack, offset));
    else {
      const clip = clipOf(c.animation);
      if (clip) {
        const mixer = new THREE.AnimationMixer(object);
        mixer.clipAction(clip).play();
        mixers.push({ mixer, speed: 1, offset });
      }
    }
    // Arms may be posed for holding (attach hold): reset them every frame like the head.
    for (const n of ["upperarm.l", "upperarm.r", "lowerarm.l", "lowerarm.r"]) {
      const b = bones.get(n);
      if (b) restPoses.push({ bone: b, q: b.quaternion.clone() });
    }
    humans.set(c.id, { root, bones });
    register({ id: c.id, kind: "human", obj: root, height: c.height, bones, attach: c.attach });
    headTargets.set(c.id, () => (bones.get("head") ?? root).getWorldPosition(new THREE.Vector3()));
    if (c.lookAt) lookHead(root, bones.get("head"), new THREE.Vector3(...c.lookAt));
  }

  for (const c of spec.characters) {
    if (c.kind === "animal") {
      const { object, clips } = kit.model(c.model);
      const root = new THREE.Group();
      root.name = c.id;
      root.add(object);
      fitHeight(object, c.height);
      placeMover(c, root);
      scene.add(root);
      const clipOf = (anim: string) => {
        const want = { idle: /idle/i, walk: /walk/i, run: /run|gallop/i, eat: /eat/i }[anim as "idle"] ?? /idle/i;
        return clips.find((x) => want.test(x.name)) ?? clips.find((x) => /idle|survey/i.test(x.name)) ?? clips[0];
      };
      const animTrack = spec.tracks.find((t) => t.target === c.id && t.property === "animation");
      if (animTrack) mixers.push(animationDriver(object, clipOf, c.animation, animTrack, 0.3));
      else {
        const clip = clipOf(c.animation);
        if (clip) {
          const mixer = new THREE.AnimationMixer(object);
          mixer.clipAction(clip).play();
          mixers.push({ mixer, speed: 1, offset: 0.3 });
        }
      }
      register({ id: c.id, kind: "creature", obj: root, height: c.height, attach: c.attach });
      headTargets.set(c.id, () => root.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, c.height * 0.8, 0)));
    } else if (c.kind === "cat") {
      const cat = buildCat(c);
      cat.root.name = c.id;
      scene.add(cat.root);
      const host = c.attachTo ? humans.get(c.attachTo) : undefined;
      if (host) {
        const boneName = c.attachPoint === "head" ? "head" : c.attachPoint === "left_shoulder" ? "upperarm.l" : "upperarm.r";
        const bone = host.bones.get(boneName);
        const chest = host.bones.get("chest");
        const hostH = spec.characters.find((h) => h.id === c.attachTo)?.height ?? 1.4;
        perFrame.push(() => {
          host.root.updateMatrixWorld(true);
          const p = (bone ?? chest ?? host.root).getWorldPosition(new THREE.Vector3());
          if (c.attachPoint === "head") p.y += hostH * 0.62;
          else {
            // Chibi heads are about as wide as the shoulders: sit the pet out beside the head,
            // a little forward, on top of the shoulder.
            const side = p.clone().sub(chest ? chest.getWorldPosition(new THREE.Vector3()) : host.root.position);
            side.y = 0;
            if (side.lengthSq() > 1e-8) p.addScaledVector(side.normalize(), hostH * 0.17);
            const fwd = new THREE.Vector3(Math.sin(host.root.rotation.y), 0, Math.cos(host.root.rotation.y));
            p.addScaledVector(fwd, hostH * 0.04);
            p.y += hostH * 0.04;
          }
          cat.root.position.copy(p);
          cat.root.rotation.y = c.facing !== null ? c.facing * DEG : host.root.rotation.y;
        });
      } else {
        cat.root.position.set(c.position[0], 0, c.position[1]);
        cat.root.rotation.y = (c.facing ?? 0) * DEG;
      }
      perFrame.push((t) => cat.animate(t));
      if (!host) register({ id: c.id, kind: "creature", obj: cat.root, height: c.height, attach: c.attach });
      if (c.lookAt) lookHead(cat.root, cat.head, new THREE.Vector3(...c.lookAt), 60 * DEG, 30 * DEG);
      headTargets.set(c.id, () => cat.head.getWorldPosition(new THREE.Vector3()));
    }
  }

  // Hand-held lanterns: the holding arm takes a carrying pose on top of the clip (upper arm down and a little
  // forward, forearm forward), so the fist sits in front of the waist and the lantern hangs clear of the body.
  const aimBone = (bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3) => {
    const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3()));
    if (from.lengthSq() < 1e-10) return;
    const turn = new THREE.Quaternion().setFromUnitVectors(from.normalize(), dir);
    const world = turn.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
    const parentQ = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    bone.quaternion.copy(parentQ.invert().multiply(world));
    bone.updateMatrixWorld(true);
  };
  for (const { grp, l } of held) {
    const host = humans.get(l.heldBy!);
    if (!host) continue;
    const s = l.hand === "left" ? "l" : "r";
    const upper = host.bones.get(`upperarm.${s}`);
    const lower = host.bones.get(`lowerarm.${s}`);
    const hand = host.bones.get(`hand.${s}`);
    const grip = host.bones.get(`handslot.${s}`) ?? hand;
    const chest = host.bones.get("chest");
    for (const b of [upper, lower]) if (b) restPoses.push({ bone: b, q: b.quaternion.clone() });
    perFrame.push(() => {
      host.root.updateMatrixWorld(true);
      if (upper && lower && hand) {
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(host.root.getWorldQuaternion(new THREE.Quaternion()));
        const side = upper.getWorldPosition(new THREE.Vector3()).sub(chest ? chest.getWorldPosition(new THREE.Vector3()) : host.root.position);
        side.y = 0;
        if (side.lengthSq() > 1e-8) side.normalize();
        const down = new THREE.Vector3(0, -1, 0);
        aimBone(upper, lower, down.clone().addScaledVector(fwd, 0.35).addScaledVector(side, 0.2).normalize());
        aimBone(lower, hand, fwd.clone().addScaledVector(down, 0.3).normalize());
      }
      const p = (grip ?? host.root).getWorldPosition(new THREE.Vector3());
      if (!grip) p.y += 0.5;
      p.y -= l.radius * 0.88 + HELD_CORD;
      grp.position.copy(p);
    });
  }

  // ----- particles -----
  const pa = spec.particles;
  let particles: { geo: THREE.BufferGeometry; n: number } | null = null;
  if (pa.kind !== "none" && pa.count > 0) {
    const r = rng(pa.seed);
    const n = pa.count;
    const base = new Float32Array(n * 3);
    const phase = new Float32Array(n * 3);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const c1 = new THREE.Color(pa.color);
    const c2 = new THREE.Color(pa.secondaryColor);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        base[i * 3 + k] = pa.center[k] + (r() - 0.5) * pa.size[k];
        phase[i * 3 + k] = r() * Math.PI * 2;
      }
      const c = r() < 0.7 ? c1 : c2;
      const f = pa.kind === "fireflies" ? 0.5 + r() * 0.5 : 1;
      col[i * 3] = c.r * f;
      col[i * 3 + 1] = c.g * f;
      col[i * 3 + 2] = c.b * f;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const glowing = pa.kind === "fireflies";
    const size = { fireflies: 0.05, snow: 0.04, dust: 0.02, petals: 0.05, rain: 0.03 }[pa.kind];
    const mat = new THREE.PointsMaterial({
      size,
      map: spriteTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: glowing ? THREE.AdditiveBlending : THREE.NormalBlending,
      color: new THREE.Color(1, 1, 1).multiplyScalar(glowing ? 1 + pa.brightness * 2 : 1),
      toneMapped: !glowing,
    });
    particles = { geo, n };
    const pts = new THREE.Points(geo, mat);
    pts.name = "particles";
    pts.frustumCulled = false;
    scene.add(pts);
    const top = pa.center[1] + pa.size[1] / 2;
    const fall = { snow: 0.6, rain: 7, petals: 0.5, dust: 0.05, fireflies: 0 }[pa.kind];
    perFrame.push((t) => {
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        const dr = pa.drift;
        let x = base[j] + Math.sin(t * 0.6 + phase[j]) * 0.4 * dr;
        let y = base[j + 1] + Math.sin(t * 0.8 + phase[j + 1]) * 0.25 * dr;
        const z = base[j + 2] + Math.cos(t * 0.5 + phase[j + 2]) * 0.4 * dr;
        if (fall > 0) {
          const h = pa.size[1];
          y = top - ((((top - base[j + 1]) + fall * t) % h) + h) % h;
          if (pa.kind === "petals" || pa.kind === "snow") x += Math.sin(t * 1.3 + phase[j]) * 0.3;
        }
        pos[j] = x;
        pos[j + 1] = y;
        pos[j + 2] = z;
      }
      geo.attributes.position.needsUpdate = true;
    });
  }

  // ----- sky, sun, fog -----
  const hasTrack = (target: string) => spec.tracks.some((t) => t.target === target);
  /** Background/environment intensity per unit of sky strength (HDRI skies). */
  let skyUnit = 0;
  if (spec.sky.hdri) {
    const { texture, skyMean } = kit.hdri(spec.sky.hdri);
    skyUnit = (SKY_LEVEL[spec.sky.hdri] ?? 1) / Math.max(skyMean, 1e-4);
    const k = spec.sky.strength * skyUnit;
    scene.background = texture;
    scene.environment = texture;
    scene.backgroundIntensity = k;
    scene.environmentIntensity = k;
    scene.backgroundRotation.set(0, spec.sky.rotation * DEG, 0);
    scene.environmentRotation.set(0, spec.sky.rotation * DEG, 0);
    // A soft neutral fill so colours still read under strongly tinted practical lights.
    scene.add(new THREE.HemisphereLight("#b8c4dc", "#3a3026", 0.35));
  } else {
    scene.background = new THREE.Color(spec.sky.color);
    scene.add(new THREE.HemisphereLight(spec.sky.color, "#202020", 0.4));
  }
  const L = spec.lighting;
  let sunLight: THREE.DirectionalLight | null = null;
  const sunCentre = new THREE.Vector3(0, 0, S.kind === "open" ? 0 : -Math.min(S.length, 20) / 2);
  const placeSun = (sun: THREE.DirectionalLight, elevation: number, azimuth: number) => {
    const el = elevation * DEG;
    const az = azimuth * DEG;
    sun.position.set(sunCentre.x + Math.sin(az) * Math.cos(el) * 40, Math.sin(el) * 40, sunCentre.z + Math.cos(az) * Math.cos(el) * 40);
  };
  if (L.sun.strength > 0 || hasTrack("sun")) {
    const sun = new THREE.DirectionalLight(L.sun.color, L.sun.strength * 1.3);
    sunLight = sun;
    placeSun(sun, L.sun.elevation, L.sun.azimuth);
    const centre = sunCentre;
    sun.target.position.copy(centre);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const ext = S.kind === "open" ? Math.min(S.size, 30) : Math.max(S.length, S.width) / 2 + 4;
    Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 120 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
  }
  if (L.fog > 0 || hasTrack("fog")) scene.fog = new THREE.FogExp2(L.fogColor, L.fog > 0 ? 0.004 + L.fog * 0.06 : 0);

  // ----- tracks (properties that change during the scene) -----
  const lerpValue = (a: TrackValue, b: TrackValue, u: number): TrackValue => {
    if (typeof a === "number" && typeof b === "number") return a + (b - a) * u;
    if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => x + ((b[i] ?? x) - x) * u);
    if (typeof a === "string" && typeof b === "string" && a.startsWith("#") && b.startsWith("#")) return "#" + new THREE.Color(a).lerp(new THREE.Color(b), u).getHexString();
    return u < 1 ? a : b;
  };
  const sample = (tr: SpecTrack, t: number): TrackValue => {
    const k = tr.keys;
    let tt = t;
    if (tr.loop) tt = ((t % tr.loop) + tr.loop) % tr.loop;
    if (tt <= k[0][0] || k.length === 1) return k[0][1];
    if (tt >= k[k.length - 1][0]) return k[k.length - 1][1];
    let i = 0;
    while (i < k.length - 2 && tt >= k[i + 1][0]) i++;
    if (tr.ease === "step") return k[i][1];
    const span = k[i + 1][0] - k[i][0];
    const u = span > 0 ? (tt - k[i][0]) / span : 1;
    return lerpValue(k[i][1], k[i + 1][1], tr.ease === "inout" ? easeInOut(u) : u);
  };
  const num3 = (v: TrackValue): number[] => (Array.isArray(v) ? v : [0, 0, 0]);
  const facingFixed = new Set(spec.characters.filter((c) => c.facing !== null).map((c) => c.id));
  const rotationTracked = new Set(spec.tracks.filter((t) => t.property === "rotation").map((t) => t.target));
  let exposureNow = Math.pow(2, L.exposure);
  let camPos: THREE.Vector3 | null = null;
  let camTarget: THREE.Vector3 | null = null;
  const hemi = scene.children.find((o) => (o as THREE.HemisphereLight).isHemisphereLight) as THREE.HemisphereLight | undefined;
  const hemiBase = hemi?.intensity ?? 0;

  const applyTracks = (t: number) => {
    camPos = camTarget = null;
    for (const tr of spec.tracks) {
      if (tr.property === "animation" || tr.property === "attach") continue;
      const v = sample(tr, t);
      switch (tr.target) {
        case "sun":
          if (!sunLight) break;
          if (tr.property === "strength") sunLight.intensity = (v as number) * 1.3;
          else if (tr.property === "color") sunLight.color.set(v as string);
          else {
            const el = tr.property === "elevation" ? (v as number) : (sample(spec.tracks.find((x) => x.target === "sun" && x.property === "elevation") ?? { ...tr, keys: [[0, L.sun.elevation]] }, t) as number);
            const az = tr.property === "azimuth" ? (v as number) : (sample(spec.tracks.find((x) => x.target === "sun" && x.property === "azimuth") ?? { ...tr, keys: [[0, L.sun.azimuth]] }, t) as number);
            placeSun(sunLight, el, az);
          }
          break;
        case "sky":
          if (skyUnit) {
            scene.backgroundIntensity = scene.environmentIntensity = (v as number) * skyUnit;
          }
          if (hemi) hemi.intensity = hemiBase * Math.min(1.5, (v as number) / Math.max(0.05, spec.sky.strength));
          break;
        case "fog":
          if (scene.fog instanceof THREE.FogExp2) {
            if (tr.property === "density") scene.fog.density = (v as number) > 0 ? 0.004 + (v as number) * 0.06 : 0;
            else scene.fog.color.set(v as string);
          }
          break;
        case "exposure":
          exposureNow = Math.pow(2, v as number);
          break;
        case "particles":
          if (particles) particles.geo.setDrawRange(0, Math.round(particles.n * (v as number)));
          break;
        case "camera":
          if (tr.property === "position") camPos = new THREE.Vector3(...num3(v));
          else if (tr.property === "target") camTarget = new THREE.Vector3(...num3(v));
          else camera.setFocalLength(v as number);
          break;
        default: {
          const n = nodes.get(tr.target);
          if (!n) break;
          const o = n.obj;
          switch (tr.property) {
            case "position": {
              const a = num3(v);
              if (n.kind === "human" || n.kind === "creature") {
                if (a.length === 2) o.position.set(a[0], 0, a[1]);
                else o.position.set(a[0], a[1], a[2]);
                // Walk facing the way they move, unless told otherwise.
                if (!facingFixed.has(n.id) && !rotationTracked.has(n.id)) {
                  const ahead = num3(sample(tr, t + 0.12));
                  const behind = num3(sample(tr, Math.max(0, t - 0.12)));
                  const dx = ahead[0] - behind[0];
                  const dz = (ahead.length === 2 ? ahead[1] : ahead[2]) - (behind.length === 2 ? behind[1] : behind[2]);
                  if (dx * dx + dz * dz > 1e-4) o.rotation.y = Math.atan2(dx, dz);
                }
              } else o.position.set(a[0], a[1], a[2]);
              break;
            }
            case "rotation": {
              const a = num3(v);
              if (n.kind === "human" || n.kind === "creature") o.rotation.y = a[1] * DEG;
              else o.rotation.set(a[0] * DEG, a[1] * DEG, a[2] * DEG);
              break;
            }
            case "scale":
              o.scale.copy(n.baseScale).multiplyScalar(v as number);
              break;
            case "visible":
              o.visible = (v as number) > 0.5;
              break;
            case "color": {
              const c = new THREE.Color(v as string);
              n.setColor?.(c);
              for (const l of n.lights) l.light.color.copy(c);
              break;
            }
            case "power":
              for (const l of n.lights) l.light.intensity = (v as number) * l.k;
              n.setPower?.(v as number);
              break;
            case "open":
              n.setOpen?.(v as number);
              break;
          }
        }
      }
    }
  };

  // ----- attachments (held, worn, seated, riding; may change over time) -----
  const attachTracks = new Map(spec.tracks.filter((t) => t.property === "attach").map((t) => [t.target, t]));
  const attachAt = (n: SpecNode, t: number): SpecAttach | null => {
    const tr = attachTracks.get(n.id);
    if (!tr) return n.attach;
    let cur = n.attach;
    for (const [kt, v] of tr.keys) if (kt <= t + 1e-6) cur = v as SpecAttach | null;
    return cur;
  };
  const yawOf = (o: THREE.Object3D) => new THREE.Euler().setFromQuaternion(o.getWorldQuaternion(new THREE.Quaternion()), "YXZ").y;
  const poseArm = (h: SpecNode, side: "l" | "r", hold: SpecAttach["hold"]) => {
    const b = h.bones;
    const upper = b?.get(`upperarm.${side}`);
    const lower = b?.get(`lowerarm.${side}`);
    const hand = b?.get(`hand.${side}`);
    if (!upper || !lower || !hand || hold === "none") return;
    const chest = b?.get("chest");
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(h.obj.getWorldQuaternion(new THREE.Quaternion()));
    const sideV = upper.getWorldPosition(new THREE.Vector3()).sub(chest ? chest.getWorldPosition(new THREE.Vector3()) : h.obj.position);
    sideV.y = 0;
    if (sideV.lengthSq() > 1e-8) sideV.normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const down = new THREE.Vector3(0, -1, 0);
    const dir = (...v: [THREE.Vector3, number][]) => v.reduce((acc, [x, k]) => acc.addScaledVector(x, k), new THREE.Vector3()).normalize();
    if (hold === "raise") {
      aimBone(upper, lower, dir([up, 1], [sideV, 0.3], [fwd, 0.25]));
      aimBone(lower, hand, dir([up, 1], [fwd, 0.15]));
    } else if (hold === "out") {
      aimBone(upper, lower, dir([fwd, 1], [down, 0.45], [sideV, 0.12]));
      aimBone(lower, hand, dir([fwd, 1], [down, 0.08]));
    } else {
      aimBone(upper, lower, dir([down, 1], [fwd, 0.35], [sideV, 0.2]));
      aimBone(lower, hand, dir([fwd, 1], [down, 0.3]));
    }
  };
  /** World position and facing of an attach point (posing the holder's arm when needed). */
  const pointOf = (target: SpecNode, a: SpecAttach): { p: THREE.Vector3; yaw: number } => {
    const o = target.obj;
    o.updateMatrixWorld(true);
    const yaw = yawOf(o);
    const h = target.height ?? 1.4;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const world = (x: THREE.Object3D | undefined) => (x ?? o).getWorldPosition(new THREE.Vector3());
    if (target.kind === "human") {
      const b = target.bones!;
      switch (a.point) {
        case "hand.r":
        case "hand.l": {
          const side = a.point === "hand.l" ? "l" : "r";
          poseArm(target, side, a.hold);
          return { p: world(b.get(`handslot.${side}`) ?? b.get(`hand.${side}`)), yaw };
        }
        case "head":
          return { p: world(b.get("head")).add(new THREE.Vector3(0, h * 0.36, 0)), yaw };
        case "back":
          return { p: world(b.get("chest")).addScaledVector(fwd, -h * 0.17).add(new THREE.Vector3(0, h * 0.03, 0)), yaw };
        default: {
          const side = a.point === "shoulder.l" ? "l" : "r";
          const p = world(b.get(`upperarm.${side}`));
          const out = p.clone().sub(world(b.get("chest")));
          out.y = 0;
          if (out.lengthSq() > 1e-8) p.addScaledVector(out.normalize(), h * 0.12);
          return { p: p.add(new THREE.Vector3(0, h * 0.05, 0)), yaw };
        }
      }
    }
    const scaleY = o.scale.y / (target.baseScale.y || 1);
    if (target.kind === "creature") {
      if (a.point === "head") return { p: headTargets.get(target.id)?.() ?? world(undefined), yaw };
      if (a.point === "origin") return { p: world(undefined), yaw };
      return { p: world(undefined).add(new THREE.Vector3(0, h * 0.92 * scaleY, 0)), yaw };
    }
    if (a.point === "seat" && target.seat) return { p: world(target.seat), yaw };
    if (a.point === "origin") return { p: world(undefined), yaw };
    return { p: world(undefined).add(new THREE.Vector3(0, target.topY * scaleY, 0)), yaw };
  };
  const resolveAttachments = (t: number) => {
    const pending = new Map<string, { n: SpecNode; a: SpecAttach }>();
    for (const n of nodes.values()) {
      const a = attachAt(n, t);
      if (a && nodes.has(a.to)) pending.set(n.id, { n, a });
    }
    // Targets before the things on them (a rose in the hand of a boy in a boat).
    for (let guard = 0; pending.size && guard < 40; guard++) {
      for (const [id, { n, a }] of Array.from(pending)) {
        if (pending.has(a.to)) continue;
        pending.delete(id);
        const { p, yaw } = pointOf(nodes.get(a.to)!, a);
        const off = new THREE.Vector3(...a.offset).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        n.obj.position.copy(p).add(off);
        n.obj.rotation.set(a.rotation[0] * DEG, yaw + a.rotation[1] * DEG, a.rotation[2] * DEG);
        if (n.kind === "human" && n.bones && (a.point === "seat" || a.point === "top" || a.point === "back")) {
          // Sit the hips on the point, not the feet.
          n.obj.updateMatrixWorld(true);
          const hips = n.bones.get("hips");
          if (hips) {
            const d = p.clone().add(off).sub(hips.getWorldPosition(new THREE.Vector3()));
            n.obj.position.add(d).add(new THREE.Vector3(0, (n.height ?? 1.4) * 0.03, 0));
          }
        }
        n.obj.updateMatrixWorld(true);
      }
    }
  };

  // ----- camera -----
  const cam = spec.camera;
  camera.filmGauge = 36;
  camera.setFocalLength(cam.lens);
  camera.near = 0.05;
  camera.far = 400;
  const fromP = new THREE.Vector3(...cam.from.position);
  const toP = new THREE.Vector3(...cam.to.position);
  const fromT = new THREE.Vector3(...cam.from.target);
  const toT = new THREE.Vector3(...cam.to.target);
  const look = new THREE.Vector3();

  const focusOf = (): THREE.Vector3 | null => {
    if (!cam.focus) return null;
    const h = headTargets.get(cam.focus);
    if (h) return h();
    const o = scene.getObjectByName(cam.focus);
    return o ? o.getWorldPosition(new THREE.Vector3()) : null;
  };

  return {
    update(t: number, p: number) {
      for (const { bone, q } of restPoses) bone.quaternion.copy(q);
      for (const m of mixers) {
        if (m.drive) m.drive(Math.max(0, t));
        else m.mixer.setTime(Math.max(0, t) * m.speed + m.offset);
      }
      for (const f of movers) f(t, p);
      applyTracks(t);
      scene.updateMatrixWorld(true);
      resolveAttachments(t);
      for (const f of perFrame) f(t, p);
      const e = easeInOut(clampN(p, 0, 1));
      camera.position.copy(camPos ?? new THREE.Vector3().lerpVectors(fromP, toP, e));
      look.copy(camTarget ?? new THREE.Vector3().lerpVectors(fromT, toT, e));
      camera.lookAt(look);
      void duration;
    },
    focus: focusOf,
    get exposure() {
      return exposureNow;
    },
    bloom: spec.post.bloom,
    vignette: spec.post.vignette,
    fstop: cam.fstop,
  };
}

// ---------- the cat (no CC0 rigged cat with a fixed URL, so it is modelled here) ----------

function buildCat(c: SpecCharacter): { root: THREE.Group; head: THREE.Group; animate(t: number): void } {
  const fur = c.colors.fur ?? "#8a8a8c";
  const stripes = c.colors.stripes ?? "#3c3c40";
  const [cv, x] = canvas(256, 256);
  x.fillStyle = fur;
  x.fillRect(0, 0, 256, 256);
  x.fillStyle = stripes;
  for (let i = 0; i < 9; i++) {
    x.beginPath();
    const y = 10 + i * 28;
    x.moveTo(0, y);
    for (let k = 0; k <= 256; k += 16) x.lineTo(k, y + Math.sin(k * 0.05 + i) * 5);
    for (let k = 256; k >= 0; k -= 16) x.lineTo(k, y + 9 + Math.sin(k * 0.05 + i) * 5);
    x.fill();
  }
  const furMat = new THREE.MeshStandardMaterial({ map: canvasTexture(cv), roughness: 0.9 });
  const plain = new THREE.MeshStandardMaterial({ color: fur, roughness: 0.9 });
  const k = c.height / 0.3; // proportions below are for a 0.3 m sitting cat
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(k);
  root.add(body);
  const sphere = (r: number, sx: number, sy: number, sz: number, px: number, py: number, pz: number, m: THREE.Material, parent: THREE.Object3D) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), m);
    s.scale.set(sx, sy, sz);
    s.position.set(px, py, pz);
    s.castShadow = true;
    parent.add(s);
    return s;
  };
  sphere(0.085, 1, 0.85, 1.15, 0, 0.075, -0.01, furMat, body); // haunches
  sphere(0.065, 0.95, 1.2, 0.95, 0, 0.14, 0.03, furMat, body); // chest
  for (const sx of [-1, 1]) sphere(0.022, 1, 2.6, 1, sx * 0.03, 0.05, 0.06, plain, body); // front legs
  const head = new THREE.Group();
  head.position.set(0, 0.215, 0.05);
  body.add(head);
  sphere(0.07, 1.1, 0.95, 1, 0, 0, 0, furMat, head);
  sphere(0.032, 1.2, 0.8, 0.9, 0, -0.022, 0.052, new THREE.MeshStandardMaterial({ color: "#e8e0d8", roughness: 0.9 }), head); // muzzle
  const eyeMat = new THREE.MeshStandardMaterial({ color: c.colors.eyes ?? "#ffb000", emissive: c.colors.eyes ?? "#ffb000", emissiveIntensity: 0.25, roughness: 0.2 });
  const pupil = new THREE.MeshStandardMaterial({ color: "#0a0a0a", roughness: 0.2 });
  for (const sx of [-1, 1]) {
    sphere(0.016, 1, 1.1, 0.6, sx * 0.03, 0.01, 0.06, eyeMat, head);
    sphere(0.007, 0.6, 1.4, 0.5, sx * 0.03, 0.01, 0.07, pupil, head);
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.05, 4), plain);
    ear.position.set(sx * 0.038, 0.06, 0);
    ear.rotation.set(0, Math.PI / 4, sx * -0.25);
    head.add(ear);
  }
  sphere(0.008, 1.2, 0.8, 0.8, 0, -0.008, 0.083, new THREE.MeshStandardMaterial({ color: "#d88a8a" }), head); // nose
  const tail = new THREE.Group();
  tail.position.set(0, 0.04, -0.09);
  body.add(tail);
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.05, 0.03, -0.05), new THREE.Vector3(0.08, 0.12, -0.04), new THREE.Vector3(0.06, 0.2, 0)]);
  tail.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.014, 8, false), furMat));
  sphere(0.016, 1, 1.4, 1, 0.06, 0.205, 0, new THREE.MeshStandardMaterial({ color: c.colors.tailTip ?? "#f4f4f0", roughness: 0.9 }), tail);
  root.traverse((o) => (o.castShadow = true));
  return {
    root,
    head,
    animate(t: number) {
      tail.rotation.y = Math.sin(t * 1.6) * 0.35;
      tail.rotation.z = Math.sin(t * 0.9) * 0.1;
      body.scale.y = k * (1 + Math.sin(t * 2.4) * 0.01);
    },
  };
}
