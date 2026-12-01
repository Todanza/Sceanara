/**
 * Production bible: characters and look that the user fixes by hand.
 *
 * The model-written `bible` is regenerated (and cleared) on every storyboard
 * run, so nothing the user wrote there survives. The production bible lives
 * in separate fields (`cast`, `look`) that only the user edits, and it is
 * placed in every scene prompt above the model's own notes.
 *
 * Cast tokens follow the casting-sheet convention: one English sentence of
 * fixed appearance (no lighting, angle, mood or expression), at most 40 words,
 * copied verbatim into every shot.
 */
import type { CastMember, LookBible, Project, Scene } from "../types";

export const TOKEN_WORD_LIMIT = 40;

/** Words that belong to lighting / camera / emotion, not to a character's fixed look. */
const TOKEN_FORBIDDEN = /\b(lighting|lit|backlit|rim light|shadow|angle|close-?up|wide shot|low angle|high angle|mood|moody|emotion|smiling|crying|angry|sad|happy|expression)\b/i;

export const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/** Problems with one cast token, in the user's language. Empty = fine. */
export function tokenProblems(m: CastMember): string[] {
  const out: string[] = [];
  if (!m.name.trim()) out.push("이름이 비어 있습니다");
  if (!m.token.trim()) out.push("고정 토큰이 비어 있습니다");
  const n = wordCount(m.token);
  if (n > TOKEN_WORD_LIMIT) out.push(`토큰이 ${n}단어입니다(상한 ${TOKEN_WORD_LIMIT})`);
  const bad = m.token.match(TOKEN_FORBIDDEN);
  if (bad) out.push(`토큰에 조명·앵글·감정 낱말이 있습니다: ${bad[0]}`);
  return out;
}

export const hasProductionBible = (p: Project): boolean =>
  p.cast.some((m) => m.token.trim()) || !!(p.look.anchor.trim() || p.look.palette.length || p.look.negative.trim());

/** Cast members of a scene (by the scene's `cast` names), or every member when the scene has no tags. */
export function sceneCast(p: Project, s?: Scene): CastMember[] {
  const all = p.cast.filter((m) => m.token.trim());
  if (!s?.cast?.length) return all;
  const names = new Set(s.cast.map((n) => n.trim()));
  const tagged = all.filter((m) => names.has(m.name.trim()));
  return tagged.length ? tagged : all;
}

/** Prompt block for the fixed cast. */
export function castBlock(p: Project, s?: Scene): string {
  const cast = sceneCast(p, s);
  if (!cast.length) return "";
  const lines = cast.map((m) => `- ${m.name}: ${m.token.trim()}${m.notes.trim() ? ` (note: ${m.notes.trim()})` : ""}`);
  return `FIXED CAST (set by the author; this overrides any other description, including the visual bible and the scene's visual description):
${lines.join("\n")}
Draw each named character exactly as written here in every scene: same face, age, build, hair, clothing and colours. Do not add, drop or restyle any of these features. Lighting, pose and expression may change with the scene; the fixed appearance may not.`;
}

/** Prompt block for the fixed look. */
export function lookBlock(p: Project): string {
  const l = p.look;
  const parts: string[] = [];
  if (l.anchor.trim()) parts.push(`Look anchor (one visual signature for the whole film): ${l.anchor.trim()}`);
  if (l.palette.length) parts.push(`Palette (use these colours for characters, key props and the dominant tones; neutrals and tints of them are fine): ${l.palette.join(", ")}`);
  if (l.negative.trim()) parts.push(`Never: ${l.negative.trim()}`);
  if (l.notes.trim()) parts.push(`Look notes: ${l.notes.trim()}`);
  return parts.length ? `FIXED LOOK (set by the author):\n${parts.join("\n")}` : "";
}

/** Storyboard requirement that asks the model to tag scenes with fixed cast names. */
export function castTagRule(p: Project): string {
  const names = p.cast.filter((m) => m.token.trim()).map((m) => m.name.trim());
  if (!names.length) return "";
  return `- Fixed cast names: ${names.join(", ")}. Give every scene a "cast" array listing which of these names appear in it (an empty array if none). In "visualDescription" refer to them by these exact names and do not restate or change their appearance; the fixed cast sheet is added to every illustration prompt.`;
}

const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;

const expand = (h: string): string => {
  const x = h.toLowerCase();
  return x.length === 4 ? `#${x[1]}${x[1]}${x[2]}${x[2]}${x[3]}${x[3]}` : x;
};

const rgb = (h: string): [number, number, number] => {
  const x = expand(h);
  return [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)];
};

const isNeutral = ([r, g, b]: [number, number, number]): boolean => Math.max(r, g, b) - Math.min(r, g, b) < 24;

const dist = (a: [number, number, number], b: [number, number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * How far an SVG strays from the palette: the share of saturated colours that
 * are not near any palette colour. Greys, black and white are ignored, and a
 * colour within `tolerance` (RGB distance) of a palette entry counts as on-palette.
 * Returns null when there is no palette or no saturated colour to judge.
 */
export function paletteDrift(svg: string, palette: string[], tolerance = 70): { ratio: number; off: string[]; total: number } | null {
  const pal = palette.filter((c) => /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(c)).map(rgb);
  if (!pal.length) return null;
  const used = [...new Set((svg.match(HEX) ?? []).map(expand))].filter((h) => !isNeutral(rgb(h)));
  if (!used.length) return null;
  const off = used.filter((h) => !pal.some((c) => dist(rgb(h), c) <= tolerance));
  return { ratio: off.length / used.length, off, total: used.length };
}

const emptyLook = (): LookBible => ({ anchor: "", palette: [], negative: "", notes: "" });

const newCastId = (): string => `c${Math.random().toString(36).slice(2, 10)}`;

export const newCastMember = (name = "", token = ""): CastMember => ({ id: newCastId(), name, token, notes: "" });

const PALETTE_KEYS = /^(palette|팔레트|색|colou?rs?)\s*[:：]/i;
const TOKEN_KEYS = /^(token|토큰|고정\s*토큰|appearance|외형)\s*[:：]/i;
const ANCHOR_KEYS = /^(anchor|앵커|필믹\s*앵커|look|룩)\s*[:：]/i;
const NEG_KEYS = /^(negative|네거티브|공통\s*negative|never|금지)\s*[:：]/i;
const NOTE_KEYS = /^(notes?|메모|비고)\s*[:：]/i;

const afterColon = (line: string): string => line.slice(line.search(/[:：]/) + 1).trim();

/**
 * Reads a production bible from a file.
 *
 * JSON: { "cast": [{ "name", "token", "notes"? }], "look": { "anchor", "palette": [...], "negative", "notes" } }.
 *
 * Markdown (the shape the casting sheet and look book use):
 *   # 캐릭터            (or 인물 / Cast)
 *   ## 춘향
 *   토큰: young Korean woman, ...
 *   메모: ...
 *   # 룩                (or Look)
 *   앵커: ...
 *   팔레트: #b3412d, #3f6b8a
 *   금지: ...
 * A "고정 토큰" heading followed by a paragraph or a fenced block is read as the token too.
 */
export function parseProductionBible(text: string): { cast: CastMember[]; look: LookBible } {
  const t = text.trim();
  if (t.startsWith("{")) {
    const v = JSON.parse(t) as { cast?: unknown; look?: unknown };
    const cast = Array.isArray(v.cast)
      ? v.cast
          .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
          .map((c) => ({ ...newCastMember(String(c.name ?? ""), String(c.token ?? "")), notes: String(c.notes ?? "") }))
      : [];
    const lk = (v.look && typeof v.look === "object" ? v.look : {}) as Record<string, unknown>;
    return {
      cast,
      look: {
        anchor: String(lk.anchor ?? ""),
        palette: Array.isArray(lk.palette) ? lk.palette.map(String) : [],
        negative: String(lk.negative ?? ""),
        notes: String(lk.notes ?? ""),
      },
    };
  }

  const cast: CastMember[] = [];
  const look = emptyLook();
  let section: "cast" | "look" | "" = "";
  let current: CastMember | null = null;
  let awaitToken = false;
  let inFence = false;
  let fence: string[] = [];

  for (const raw of t.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      if (inFence) {
        if (awaitToken && current) current.token = fence.join(" ").trim();
        inFence = false;
        awaitToken = false;
        fence = [];
      } else inFence = true;
      continue;
    }
    if (inFence) {
      fence.push(line);
      continue;
    }
    const h1 = /^#\s+(.*)$/.exec(line);
    if (h1) {
      const name = h1[1];
      section = /캐릭터|인물|등장|cast|character/i.test(name) ? "cast" : /룩|look|스타일|style/i.test(name) ? "look" : "";
      current = null;
      continue;
    }
    const h2 = /^#{2,}\s+(.*)$/.exec(line);
    if (h2) {
      const name = h2[1].replace(/[*`]/g, "").trim();
      if (/고정\s*토큰|fixed\s*token/i.test(name)) {
        awaitToken = true;
        continue;
      }
      if (section === "cast" || section === "") {
        section = "cast";
        current = newCastMember(name);
        cast.push(current);
      }
      continue;
    }
    if (!line) continue;
    const body = line.replace(/^[-*]\s+/, "").replace(/\*\*/g, "");
    if (section === "look") {
      if (ANCHOR_KEYS.test(body)) look.anchor = afterColon(body);
      else if (PALETTE_KEYS.test(body)) look.palette = afterColon(body).match(HEX) ?? [];
      else if (NEG_KEYS.test(body)) look.negative = afterColon(body);
      else if (NOTE_KEYS.test(body)) look.notes = [look.notes, afterColon(body)].filter(Boolean).join(" ");
      continue;
    }
    if (current) {
      if (TOKEN_KEYS.test(body)) current.token = afterColon(body);
      else if (NOTE_KEYS.test(body)) current.notes = afterColon(body);
      else if (awaitToken && !current.token) current.token = body;
      awaitToken = false;
    }
  }
  return { cast: cast.filter((m) => m.name || m.token), look };
}
