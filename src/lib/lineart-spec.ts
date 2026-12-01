// Line-art scene spec: what the model writes for a "lineart" scene. Fixed app
// code (lineart-scene.ts) draws it with the ink/gait library in lib/lineart, so
// nothing the model writes is executed. cleanLineartSpec() keeps only known
// fields with sane values.
//
// Coordinates: x is in card units, 0..480 across the frame whatever the output
// size. Everything stands on one ground line.

export type LineartTime = "day" | "sunset" | "night";
export type LineartShot = "wide" | "medium" | "close";
export type LineartGround = "street" | "path";
export type PropType = "lamp" | "tree" | "bench" | "fence" | "house" | "shop";
export type Outfit = "coat" | "shirt" | "dress";
export type Hat = "none" | "bowler" | "cap" | "straw" | "bun";
export type Carry = "none" | "briefcase" | "bag" | "balloon";
export type Move = "walk" | "run" | "stand";
export type ActionKind = "tip" | "wave" | "pause";

export interface LineartAction {
  /** Seconds into the scene. */
  at: number;
  do: ActionKind;
  /** "pause": seconds standing still. */
  for?: number;
}

export interface LineartFigure {
  id: string;
  age: "adult" | "child";
  outfit: Outfit;
  hat: Hat;
  carry: Carry;
  /** The figure's one flat colour (scarf, shirt or dress; balloon). */
  accent: string;
  /** Where the figure stands at t = 0. */
  x: number;
  dir: 1 | -1;
  move: Move;
  actions: LineartAction[];
}

export interface LineartProp {
  id: string;
  type: PropType;
  /** Centre of the prop on the ground line. */
  x: number;
  /** Shops: the signboard text. */
  sign?: string;
  /** Houses and shops: flat colour of the door or awning. */
  accent?: string;
}

export interface LineartSpec {
  time: LineartTime;
  shot: LineartShot;
  ground: LineartGround;
  props: LineartProp[];
  figures: LineartFigure[];
}

/** World units (figure space) to card units for each shot: an adult is 95 world units tall. */
export const SHOT_SCALE: Record<LineartShot, number> = { wide: 0.7, medium: 1, close: 1.3 };

export const LINEART_DOC = `{
  "time": "day" | "sunset" | "night",
  "shot": "wide" | "medium" | "close",
  "ground": "street" | "path",
  "props": [ { "id": "bakery", "type": "shop", "x": 150, "sign": "빵집", "accent": "#b3412d" } ],
  "figures": [ { "id": "mina", "age": "child", "outfit": "dress", "hat": "straw", "carry": "balloon", "accent": "#c9503c", "x": -20, "dir": 1, "move": "walk", "actions": [ { "at": 3, "do": "wave" } ] } ]
}

Coordinates
- "x" is horizontal position in card units: the frame is 0..480 wide for every aspect ratio. Everything stands on one ground line; there is no y.
- "shot" sets the size of the whole world. An adult is about 14% of the frame width tall in "wide", 20% in "medium", 26% in "close". Use "wide" when buildings matter, "close" for one or two people.

props (0-8, drawn back to front in list order, all behind the figures)
- "lamp": street lamp (lit at night). "tree". "bench" (width ~60 world units). "fence" (~90 wide).
- "house": one-storey house with a tiled roof, a door and a window (~150 wide; windows are lit at night). "accent" colours the door.
- "shop": shop front with a striped awning, a display window and a signboard (~170 wide). "sign" is the signboard text (at most 8 characters). "accent" colours the awning.
- Widths are in world units: multiply by 0.7 (wide), 1 (medium) or 1.3 (close) to get card units, and space props so that they do not overlap unless intended (a tree in front of a house is fine).

figures (1-5, drawn in list order: later ones are in front)
- "age": "adult" | "child". "outfit": "coat" (long coat with a scarf in the accent colour) | "shirt" (accent-coloured top, dark trousers) | "dress" (accent-coloured knee-length dress).
- "hat": "none" | "bowler" | "cap" | "straw" | "bun" (hair in a bun). "carry": "none" | "briefcase" | "bag" | "balloon".
- "accent": one muted flat colour as #rrggbb. Faces are never drawn: tell people apart by age, outfit, hat, what they carry and the accent colour, and keep each character's look the same in every scene.
- "dir": 1 faces and moves right, -1 left. "move": "walk" | "run" | "stand".
- Speed is fixed by the gait so that feet never slide. In card units per second: adult walk 39, child walk 35, adult run 105, child run 89, each multiplied by 0.7 (wide), 1 (medium) or 1.3 (close). Choose "x" (the position at t = 0, may be outside 0..480 to enter later) so the figure is where the story needs it: a figure that must be in view all scene long with a 7 s walk in "medium" covers 273 units.
- "actions" (0-3, in time order): { "at": seconds, "do": "tip" } stops and tips the hat (needs bowler, cap or straw; otherwise it becomes a wave, 1.6 s), { "do": "wave" } stops and waves (2.4 s), { "do": "pause", "for": 2 } stands still for that long. Walking resumes afterwards. Leave at least 3 s between actions.`;

const TIMES: LineartTime[] = ["day", "sunset", "night"];
const SHOTS: LineartShot[] = ["wide", "medium", "close"];
const GROUNDS: LineartGround[] = ["street", "path"];
const PROPS: PropType[] = ["lamp", "tree", "bench", "fence", "house", "shop"];
const OUTFITS: Outfit[] = ["coat", "shirt", "dress"];
const HATS: Hat[] = ["none", "bowler", "cap", "straw", "bun"];
const CARRIES: Carry[] = ["none", "briefcase", "bag", "balloon"];
const MOVES: Move[] = ["walk", "run", "stand"];
const ACTIONS: ActionKind[] = ["tip", "wave", "pause"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const num = (v: unknown, d: number, lo: number, hi: number): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const colour = (v: unknown, d: string): string => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);

function uniqueId(v: unknown, fallback: string, used: Set<string>): string {
  let id = (typeof v === "string" ? v : "").trim().replace(/["\\]/g, "").slice(0, 40) || fallback;
  for (let n = 2; used.has(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
  used.add(id);
  return id;
}

/** Throws when the value is not a spec at all (so the model is asked again); otherwise repairs what it can. */
export function cleanLineartSpec(raw: unknown): LineartSpec {
  if (!isObj(raw)) throw new Error("spec is not an object");
  const used = new Set<string>();
  const props: LineartProp[] = [];
  for (const v of Array.isArray(raw.props) ? raw.props.slice(0, 8) : []) {
    if (!isObj(v) || !PROPS.includes(v.type as PropType)) continue;
    const type = v.type as PropType;
    const sign = typeof v.sign === "string" ? v.sign.trim().slice(0, 8) : "";
    props.push({
      id: uniqueId(v.id, type, used),
      type,
      x: num(v.x, 240, -200, 680),
      ...(type === "shop" && sign ? { sign } : {}),
      ...(type === "house" || type === "shop" ? { accent: colour(v.accent, type === "shop" ? "#b3412d" : "#5b6f8a") } : {}),
    });
  }
  const figures: LineartFigure[] = [];
  for (const v of Array.isArray(raw.figures) ? raw.figures.slice(0, 5) : []) {
    if (!isObj(v)) continue;
    const hat = oneOf(v.hat, HATS, "none");
    const actions: LineartAction[] = [];
    for (const a of Array.isArray(v.actions) ? v.actions : []) {
      if (!isObj(a) || !ACTIONS.includes(a.do as ActionKind)) continue;
      let kind = a.do as ActionKind;
      if (kind === "tip" && (hat === "none" || hat === "bun")) kind = "wave";
      actions.push({ at: num(a.at, 0, 0, 120), do: kind, ...(kind === "pause" ? { for: num(a.for, 2, 0.5, 30) } : {}) });
    }
    actions.sort((a, b) => a.at - b.at);
    figures.push({
      id: uniqueId(v.id, "figure", used),
      age: v.age === "child" ? "child" : "adult",
      outfit: oneOf(v.outfit, OUTFITS, "coat"),
      hat,
      carry: oneOf(v.carry, CARRIES, "none"),
      accent: colour(v.accent, "#b3412d"),
      x: num(v.x, 60, -2000, 2500),
      dir: v.dir === -1 ? -1 : 1,
      move: oneOf(v.move, MOVES, "walk"),
      actions: actions.slice(0, 3),
    });
  }
  if (!figures.length && !props.length) throw new Error("spec has no figures and no props");
  return { time: oneOf(raw.time, TIMES, "day"), shot: oneOf(raw.shot, SHOTS, "medium"), ground: oneOf(raw.ground, GROUNDS, "street"), props, figures };
}

/**
 * Keeps a recurring character looking the same in every scene: a figure id that
 * appears in several specs takes its age, outfit, hat and accent from the first
 * spec (scene order). What it carries and how it moves stay per scene. Scenes are
 * generated in parallel, so the model cannot see the other scenes' choices.
 * Returns the specs that changed, by index.
 */
export function harmoniseCast(specs: unknown[]): Map<number, LineartSpec> {
  const looks = new Map<string, Pick<LineartFigure, "age" | "outfit" | "hat" | "accent">>();
  const changed = new Map<number, LineartSpec>();
  specs.forEach((raw, i) => {
    let spec: LineartSpec;
    try {
      spec = cleanLineartSpec(raw);
    } catch {
      return;
    }
    let dirty = false;
    const figures = spec.figures.map((w) => {
      const look = looks.get(w.id);
      if (!look) {
        looks.set(w.id, { age: w.age, outfit: w.outfit, hat: w.hat, accent: w.accent });
        return w;
      }
      if (look.age === w.age && look.outfit === w.outfit && look.hat === w.hat && look.accent === w.accent) return w;
      dirty = true;
      // A hat tip needs a hat that can be tipped.
      const tippable = look.hat !== "none" && look.hat !== "bun";
      return { ...w, ...look, actions: w.actions.map((a) => (a.do === "tip" && !tippable ? { ...a, do: "wave" as const } : a)) };
    });
    if (dirty) changed.set(i, { ...spec, figures });
  });
  return changed;
}
