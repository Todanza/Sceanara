// Motion-graphics slide spec: the model writes JSON (layout boxes, text,
// charts, icons, and when each element appears); fixed app code
// (motion-scene.ts) draws it on canvas. cleanMotionSpec() keeps only known
// keys, clamps numbers and rejects unknown icons, so nothing the model writes
// runs as code.
import { ICON_NAMES, ICONS } from "./motion-icons";

export type Box = [number, number, number, number];
export type Enter = "fade" | "rise" | "slide-left" | "slide-right" | "pop" | "wipe" | "draw" | "type" | "none";
export type ColorRef = string;

/** When something happens: a narration sentence index (cue) or seconds (at). */
export interface Timing {
  cue: number | null;
  at: number | null;
}

export interface Emphasis extends Timing {
  kind: "highlight" | "underline" | "pulse" | "glow";
}

interface Base extends Timing {
  id: string;
  box: Box;
  enter: Enter;
  exit: (Timing & { effect: "fade" | "sink" }) | null;
  emphasis: Emphasis | null;
}

export type TextRole = "title" | "subtitle" | "heading" | "body" | "caption" | "quote" | "label";

export type MotionElement =
  | (Base & { type: "text"; role: TextRole; text: string; align: "left" | "center" | "right"; color: ColorRef | null })
  | (Base & { type: "bullets"; items: string[]; itemCues: (number | null)[]; marker: "dot" | "number" | "check" | "arrow"; stagger: number | null })
  | (Base & { type: "steps"; items: { title: string; text: string }[]; direction: "horizontal" | "vertical"; stagger: number | null })
  | (Base & { type: "cards"; items: { icon: string | null; title: string; text: string }[]; columns: number; stagger: number | null })
  | (Base & { type: "timeline"; items: { label: string; title: string; text: string }[]; stagger: number | null })
  | (Base & { type: "chart"; chart: "bar" | "hbar" | "line" | "pie" | "donut"; labels: string[]; values: number[]; unit: string; highlight: number | null; title: string })
  | (Base & { type: "counter"; value: number; decimals: number; prefix: string; suffix: string; label: string })
  | (Base & { type: "table"; header: string[]; rows: string[][] })
  | (Base & { type: "icon"; icon: string; color: ColorRef | null })
  | (Base & { type: "shape"; shape: "rect" | "circle" | "line" | "arrow"; color: ColorRef | null; fill: boolean })
  | (Base & { type: "connector"; from: string; to: string; label: string });

export type MotionType = MotionElement["type"];

export interface MotionSpec {
  background: "light" | "tint" | "accent" | "dark";
  decor: "none" | "corner" | "band" | "grid" | "dots";
  elements: MotionElement[];
}

export const MOTION_LIMITS = { elements: 24, items: 7, chartPoints: 12, tableRows: 7, tableCols: 5 };

export const MOTION_TYPE_LABEL: Record<MotionType, string> = {
  text: "글자",
  bullets: "목록",
  steps: "단계",
  cards: "카드",
  timeline: "연표",
  chart: "그래프",
  counter: "숫자",
  table: "표",
  icon: "아이콘",
  shape: "도형",
  connector: "연결선",
};

export const MOTION_DOC = `Coordinates: "box" is [x, y, width, height] in PERCENT of the frame (0..100), origin top-left.
Timing: every element appears at "cue" = the index (0-based) of the narration sentence that talks about it (the app turns cues into times, also when voice-over changes the pace), or at "at" = seconds. Give one of them; both null = from the start.

{
  "background": "light" | "tint" | "accent" | "dark",     // theme colours. accent/dark = title and section slides
  "decor": "none" | "corner" | "band" | "grid" | "dots",  // quiet theme decoration
  "elements": [ ELEMENT, ... ]                             // up to ${MOTION_LIMITS.elements}, drawn in order (later ones on top)
}

Every ELEMENT has:
  "id": "short-unique-name",           // the user selects and edits elements by id
  "type": one of the types below,
  "box": [x, y, w, h],
  "cue": n | null, "at": seconds | null,
  "enter": "fade" | "rise" | "slide-left" | "slide-right" | "pop" | "wipe" | "draw" | "type" | "none",   // type = typewriter (text only); draw = lines/charts drawn progressively
  "exit": null | { "cue": n | null, "at": seconds | null, "effect": "fade" | "sink" },                   // to clear the stage for what comes next
  "emphasis": null | { "cue": n | null, "at": seconds | null, "kind": "highlight" | "underline" | "pulse" | "glow" }   // draw attention when the narration stresses it

Types (extra keys):
  "text":     { "role": "title" | "subtitle" | "heading" | "body" | "caption" | "quote" | "label", "text": "...", "align": "left" | "center" | "right", "color": COLOR | null }
  "bullets":  { "items": ["...", ...] (2..${MOTION_LIMITS.items}), "itemCues": [n, ...] | null, "marker": "dot" | "number" | "check" | "arrow", "stagger": seconds | null }   // items appear one by one (itemCues = the sentence for each item)
  "steps":    { "items": [{ "title": "...", "text": "..." }] (2..6), "direction": "horizontal" | "vertical", "stagger": seconds | null }   // numbered process with a connecting line
  "cards":    { "items": [{ "icon": ICON | null, "title": "...", "text": "..." }] (1..6), "columns": 1..4, "stagger": seconds | null }   // feature/comparison cards
  "timeline": { "items": [{ "label": "2019", "title": "...", "text": "..." }] (2..${MOTION_LIMITS.items}), "stagger": seconds | null }
  "chart":    { "chart": "bar" | "hbar" | "line" | "pie" | "donut", "labels": [...], "values": [numbers], "unit": "%", "highlight": index | null, "title": "..." }   // bars grow, lines draw, pies sweep
  "counter":  { "value": 87.5, "decimals": 1, "prefix": "", "suffix": "%", "label": "..." }   // a big number that counts up
  "table":    { "header": ["...", ...], "rows": [["...", ...], ...] (≤ ${MOTION_LIMITS.tableRows} rows, ≤ ${MOTION_LIMITS.tableCols} columns) }   // rows appear one by one
  "icon":     { "icon": ICON, "color": COLOR | null }
  "shape":    { "shape": "rect" | "circle" | "line" | "arrow", "color": COLOR | null, "fill": bool }   // line/arrow run from the box's top-left to bottom-right corner
  "connector":{ "from": "<element id>", "to": "<element id>", "label": "..." }   // arrow between two elements' boxes (for flows and diagrams)

COLOR: "text" | "muted" | "accent" | "accent2" | "positive" | "negative" | "#rrggbb"
ICON: ${ICON_NAMES.join(", ")}`;

// ---------- cleaning ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "");
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const numOrNull = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : null);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const ident = (v: unknown, d: string) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : d);
const color = (v: unknown): ColorRef | null =>
  typeof v === "string" && (/^#[0-9a-fA-F]{6}$/.test(v) || ["text", "muted", "accent", "accent2", "positive", "negative"].includes(v)) ? v.toLowerCase() : null;

function box(v: unknown, d: Box): Box {
  const a = arr(v);
  if (a.length !== 4 || !a.every((x) => typeof x === "number" && Number.isFinite(x))) return d;
  const [x, y, w, h] = a as number[];
  const cx = clamp(x, -10, 100);
  const cy = clamp(y, -10, 100);
  return [cx, cy, clamp(w, 0.5, 110 - cx), clamp(h, 0.5, 110 - cy)];
}

function timing(o: Obj): Timing {
  return { cue: numOrNull(o.cue, 0, 50) === null ? null : Math.round(o.cue as number), at: numOrNull(o.at, 0, 120) };
}

const ENTERS = ["fade", "rise", "slide-left", "slide-right", "pop", "wipe", "draw", "type", "none"] as const;
const TYPES = ["text", "bullets", "steps", "cards", "timeline", "chart", "counter", "table", "icon", "shape", "connector"] as const;

/** Validates and normalises a spec. Errors (unknown types, icons, ids) go back to the model. */
export function cleanMotionSpec(raw: unknown): { spec: MotionSpec; errors: string[] } {
  const r = obj(raw);
  const errors: string[] = [];
  const ids = new Set<string>();
  const elements: MotionElement[] = [];
  const icon = (v: unknown, where: string): string | null => {
    if (v === null || v === undefined || v === "") return null;
    const name = str(v, 40);
    if (ICONS[name]) return name;
    errors.push(`unknown icon "${name}" in ${where} (use one of the ICON names)`);
    return null;
  };
  arr(r.elements)
    .slice(0, MOTION_LIMITS.elements)
    .forEach((x, i) => {
      const e = obj(x);
      const type = e.type as MotionType;
      let id = ident(e.id, `${typeof e.type === "string" ? e.type : "el"}${i + 1}`);
      while (ids.has(id)) id = `${id}-${i + 1}`;
      if (!TYPES.includes(type)) {
        errors.push(`element "${id}": unknown type "${String(e.type)}"`);
        return;
      }
      ids.add(id);
      const ex = obj(e.exit);
      const em = obj(e.emphasis);
      const base: Base = {
        id,
        box: box(e.box, [10, 10, 80, 20]),
        ...timing(e),
        enter: oneOf(e.enter, ENTERS, type === "connector" || (type === "shape" && (e.shape === "line" || e.shape === "arrow")) ? "draw" : "fade"),
        exit: e.exit && typeof e.exit === "object" ? { ...timing(ex), effect: oneOf(ex.effect, ["fade", "sink"] as const, "fade") } : null,
        emphasis: e.emphasis && typeof e.emphasis === "object" ? { ...timing(em), kind: oneOf(em.kind, ["highlight", "underline", "pulse", "glow"] as const, "highlight") } : null,
      };
      const items = arr(e.items).slice(0, MOTION_LIMITS.items);
      const stagger = numOrNull(e.stagger, 0.1, 5);
      switch (type) {
        case "text": {
          const text = str(e.text, 600);
          if (!text.trim()) errors.push(`text "${id}" is empty`);
          elements.push({ ...base, type, role: oneOf(e.role, ["title", "subtitle", "heading", "body", "caption", "quote", "label"] as const, "body"), text, align: oneOf(e.align, ["left", "center", "right"] as const, "left"), color: color(e.color) });
          break;
        }
        case "bullets": {
          const list = items.map((v) => str(v, 200)).filter((s) => s.trim());
          if (!list.length) errors.push(`bullets "${id}" has no items`);
          const cues = arr(e.itemCues);
          elements.push({ ...base, type, items: list, itemCues: list.map((_, k) => (typeof cues[k] === "number" ? clamp(Math.round(cues[k] as number), 0, 50) : null)), marker: oneOf(e.marker, ["dot", "number", "check", "arrow"] as const, "dot"), stagger });
          break;
        }
        case "steps":
          elements.push({ ...base, type, items: items.slice(0, 6).map((v) => ({ title: str(obj(v).title, 80), text: str(obj(v).text, 200) })), direction: oneOf(e.direction, ["horizontal", "vertical"] as const, "horizontal"), stagger });
          break;
        case "cards":
          elements.push({ ...base, type, items: items.slice(0, 6).map((v, k) => ({ icon: icon(obj(v).icon, `${id} card ${k + 1}`), title: str(obj(v).title, 80), text: str(obj(v).text, 220) })), columns: Math.round(num(e.columns, 1, 4, Math.min(3, Math.max(1, items.length)))), stagger });
          break;
        case "timeline":
          elements.push({ ...base, type, items: items.map((v) => ({ label: str(obj(v).label, 24), title: str(obj(v).title, 80), text: str(obj(v).text, 160) })), stagger });
          break;
        case "chart": {
          const values = arr(e.values).slice(0, MOTION_LIMITS.chartPoints).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : NaN));
          if (!values.length || values.some(Number.isNaN)) errors.push(`chart "${id}" needs numeric "values"`);
          const labels = arr(e.labels).slice(0, values.length).map((v) => str(v, 30));
          while (labels.length < values.length) labels.push("");
          const kind = oneOf(e.chart, ["bar", "hbar", "line", "pie", "donut"] as const, "bar");
          if ((kind === "pie" || kind === "donut") && values.some((v) => v < 0)) errors.push(`chart "${id}": pie/donut values must be positive`);
          const hi = numOrNull(e.highlight, 0, values.length - 1);
          elements.push({ ...base, type, chart: kind, labels, values: values.map((v) => (Number.isNaN(v) ? 0 : v)), unit: str(e.unit, 12), highlight: hi === null ? null : Math.round(hi), title: str(e.title, 80) });
          break;
        }
        case "counter":
          if (typeof e.value !== "number" || !Number.isFinite(e.value)) errors.push(`counter "${id}" needs a numeric "value"`);
          elements.push({ ...base, type, value: num(e.value, -1e12, 1e12, 0), decimals: Math.round(num(e.decimals, 0, 3, 0)), prefix: str(e.prefix, 8), suffix: str(e.suffix, 12), label: str(e.label, 80) });
          break;
        case "table": {
          const header = arr(e.header).slice(0, MOTION_LIMITS.tableCols).map((v) => str(v, 40));
          const rows = arr(e.rows).slice(0, MOTION_LIMITS.tableRows).map((row) => arr(row).slice(0, MOTION_LIMITS.tableCols).map((v) => str(v, 60)));
          if (!rows.length) errors.push(`table "${id}" has no rows`);
          elements.push({ ...base, type, header, rows });
          break;
        }
        case "icon": {
          const name = icon(e.icon, id);
          if (name) elements.push({ ...base, type, icon: name, color: color(e.color) });
          break;
        }
        case "shape":
          elements.push({ ...base, type, shape: oneOf(e.shape, ["rect", "circle", "line", "arrow"] as const, "rect"), color: color(e.color), fill: e.fill !== false });
          break;
        case "connector":
          elements.push({ ...base, type, from: str(e.from, 40), to: str(e.to, 40), label: str(e.label, 40) });
          break;
      }
    });
  for (const e of elements) {
    if (e.type !== "connector") continue;
    for (const end of [e.from, e.to]) if (!ids.has(end)) errors.push(`connector "${e.id}" points to unknown element "${end}"`);
  }
  if (!elements.length) errors.push("the slide has no elements");
  return {
    spec: {
      background: oneOf(r.background, ["light", "tint", "accent", "dark"] as const, "light"),
      decor: oneOf(r.decor, ["none", "corner", "band", "grid", "dots"] as const, "none"),
      elements,
    },
    errors,
  };
}

// ---------- narration cues ----------

/** Narration split into sentences: the units "cue" refers to (shared by the prompt and the renderer). */
export function splitSentences(text: string): string[] {
  // A dot between digits (4.5시간, v2.1) does not end a sentence.
  const DOT = "\u2024";
  const safe = text.replace(/(\d)\.(?=\d)/g, `$1${DOT}`);
  return (safe.match(/[^.!?。…]+[.!?。…"”']*\s*/g) ?? [safe]).map((s) => s.replaceAll(DOT, ".").trim()).filter(Boolean);
}

/** Start time of each narration sentence, proportional to its length over the scene. */
export function cueTimes(narration: string, duration: number): number[] {
  const parts = splitSentences(narration);
  if (!parts.length) return [0];
  const total = parts.reduce((a, s) => a + s.length, 0) || 1;
  // Leave a short beat at the start so the first element does not pop in with the cut.
  const lead = Math.min(0.3, duration * 0.05);
  const span = Math.max(0.1, duration - lead);
  let t = lead;
  return parts.map((s) => {
    const at = t;
    t += (s.length / total) * span;
    return at;
  });
}

/** Seconds into the scene for a cue/at pair (null when neither is set). */
export function timeOf(t: Timing, cues: number[], duration: number): number | null {
  if (t.at !== null) return Math.min(t.at, Math.max(0, duration - 0.2));
  if (t.cue !== null) return cues[Math.min(t.cue, cues.length - 1)] ?? 0;
  return null;
}
