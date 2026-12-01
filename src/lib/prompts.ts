import type { Project, Scene } from "../types";
import { designSize } from "../types";
import { SPEC_DOC, HUMAN_ANIMATIONS } from "./three-spec";
import { MOTION_DOC, splitSentences } from "./motion-spec";
import type { MotionTheme } from "./motion-themes";
import { LINEART_DOC } from "./lineart-spec";
import { castBlock as fixedCastBlock, castTagRule, lookBlock } from "./production-bible";

export type Task =
  | "storyboard"
  | "visual"
  | "edit-plan"
  | "visual-edit"
  | "element-edit"
  | "style"
  | "html-visual"
  | "html-edit"
  | "html-element-edit"
  | "three-visual"
  | "three-edit"
  | "three-element-edit"
  | "three-spec"
  | "three-spec-edit"
  | "three-spec-element-edit"
  | "three-spec-check"
  | "lecture-plan"
  | "motion-spec"
  | "motion-spec-edit"
  | "motion-spec-element-edit"
  | "lineart-spec"
  | "lineart-spec-edit"
  | "lineart-spec-element-edit";

export const SYSTEM = `You are Scenara, a film director, storyboard artist, expert vector illustrator and presentation designer.
You turn written stories into short animated videos made of illustrated scenes, and lecture material into animated motion-graphics presentations.
Always reply with exactly one JSON object and nothing else: no markdown fences, no commentary.
Inside JSON strings, write SVG attributes with single quotes (fill='#fff') so no escaping is needed.`;

const SCENE_SCHEMA = `{
  "title": "short scene title",
  "summary": "one sentence: what happens",
  "narration": "what the narrator says / subtitle text",
  "duration": 6,
  "mood": "one or two words",
  "visualDescription": "detailed ENGLISH description of the key image: setting, time of day, characters (by name, with their fixed appearance), poses, composition, lighting, colours, and which foreground elements move",
  "camera": { "from": { "zoom": 1, "x": 0.5, "y": 0.5 }, "to": { "zoom": 1.15, "x": 0.55, "y": 0.45 } },
  "transition": "fade",
  "caption": null
}`;

function styleBlock(p: Project): string {
  const d = designSize(p.style.aspect);
  return [
    `Frame: ${d.w}x${d.h} design pixels (aspect ${p.style.aspect}).`,
    `Art style: ${p.style.artStyle || "clean flat illustration"}.`,
    lookBlock(p),
    fixedCastBlock(p),
    p.styleGuide ? `Style guide derived from the user's reference material (follow it closely):\n${p.styleGuide}` : "",
    p.bible ? `Visual bible (recurring characters and places, keep them consistent):\n${p.bible}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function storyboardPrompt(p: Project, chunk: string, idx: number, total: number, seconds: number, previous: Scene[]): string {
  const prev = previous.slice(-4).map((s) => `- ${s.title}: ${s.summary}`).join("\n");
  return `Create a storyboard for part ${idx + 1} of ${total} of an animated video based on the story excerpt below.

Requirements:
- This part should run about ${Math.round(seconds)} seconds in total; use scenes of 3 to 10 seconds each.
- Write "title", "summary", "narration" and caption text in ${p.style.language}. "visualDescription" must be in English.
- Narration is spoken over the scene: faithful to the story, condensed, 1 to 3 sentences. It must be comfortably readable as subtitles: at most about 6 Korean characters (or 2.5 English words) per second, so set "duration" from the narration length (e.g. 48 Korean characters -> at least 8 seconds).
- Camera zoom is between 1 and 1.6; x/y is the focus point (0..1). Use gentle Ken Burns moves that suit the action.
- "caption" is null, or {"text": "...", "position": "top"|"center"|"bottom"} only for title cards, place/time labels or sound effects.
- "transition" is "fade" or "cut".
- Also return "bible": a concise English description of every recurring character (age, build, hair, clothing colours, distinctive features) and recurring place, so illustrators draw them consistently. ${p.bible ? "Extend the existing bible below rather than contradicting it." : ""}${p.cast.some((m) => m.token.trim()) ? " Characters in the fixed cast below are already described; copy their appearance from it instead of inventing another." : ""}
${castTagRule(p)}

${styleBlock(p)}
${prev ? `\nPreviously in the video:\n${prev}\n` : ""}
Return: {"bible": "...", "scenes": [${castTagRule(p) ? SCENE_SCHEMA.replace(/\n\}$/, ',\n  "cast": ["names from the fixed cast who appear in this scene"]\n}') : SCENE_SCHEMA}]}

STORY EXCERPT:
<<<STORY
${chunk}
STORY>>>`;
}

const VISUAL_RULES = (w: number, h: number) => `Rules:
- Subtitles are drawn over the bottom ${Math.round(h * 0.2)}px of the frame (y > ${Math.round(h * 0.8)}). Keep faces, the main character and other key subjects above that band; only ground, feet or scenery may extend into it.
- "background" is a complete SVG with viewBox='0 0 ${w} ${h}' that fills the whole canvas edge to edge (sky, ground, interior, scenery). It will be zoomed and panned, so extend scenery beyond the focal area. Draw the static parts of the scene here.
- "layers" are 0 to 4 foreground elements that animate (characters, vehicles, animals, falling petals, glowing light). Each layer "svg" has a transparent background and its own viewBox and is drawn into the box (x, y, w, h) in design pixels. Preserve the aspect ratio of its viewBox in the box.
- "motion" is the total movement over the whole scene: dx/dy in design pixels, scale multiplier reached at the end, rotate in degrees. Keep it natural (walking ~150-400px, drifting ~20-80px).
- "enter" is one of none, fade, pop, slide-left, slide-right, slide-up.
- "parts" (optional, 0-4 per layer) animate pieces INSIDE a layer so characters feel alive: give the piece an id in the layer svg (<g id='arm-r'>...</g>) and describe its motion with keyframes. {"id": "arm-r", "pivot": [x, y], "loop": true, "period": 1.6, "keyframes": [{"t": 0, "rotate": -12}, {"t": 0.5, "rotate": 12}, {"t": 1, "rotate": -12}]}. "pivot" is the joint in the layer's viewBox units; keyframe "t" runs 0..1 over one period (loop) or over the whole scene (loop false); properties are rotate (degrees), dx/dy (viewBox units), scale, opacity. Good uses: swinging arms and legs while walking (period 0.8-1.2), a swishing tail, breathing (scale 1-1.03, period 3), blinking (opacity of an eyelid group), swaying branches and grass, flickering flames, drifting mist (dx). Keep motions small and natural.
- Pure static SVG: shapes, paths, gradients, patterns and simple filters are fine. No <script>, <foreignObject>, <image>, external fonts, CSS or SMIL animation. Avoid <text> unless the scene shows signage.
- Make it rich and polished: layered depth, gradients, shading, highlights, and expressive characters. Aim for 3-20 KB per SVG.`;

const VISUAL_SCHEMA = `{"background": "<svg ...>...</svg>", "layers": [{"name": "hero", "svg": "<svg viewBox='0 0 300 500' ...>...</svg>", "x": 800, "y": 420, "w": 300, "h": 500, "motion": {"dx": 120, "dy": 0, "scale": 1, "rotate": 0}, "enter": "fade", "parts": [{"id": "arm-r", "pivot": [190, 240], "loop": true, "period": 1, "keyframes": [{"t": 0, "rotate": -15}, {"t": 0.5, "rotate": 15}, {"t": 1, "rotate": -15}]}]}]}`;

function sceneBrief(s: Scene): string {
  return `Title: ${s.title}
What happens: ${s.summary}
Narration: ${s.narration}
Mood: ${s.mood ?? ""}
Visual description: ${s.visualDescription}${s.cast?.length ? `\nFixed cast in this scene: ${s.cast.join(", ")}` : ""}
Camera: zoom ${s.camera.from.zoom} at (${s.camera.from.x}, ${s.camera.from.y}) -> zoom ${s.camera.to.zoom} at (${s.camera.to.x}, ${s.camera.to.y}). Keep key subjects inside the area the camera frames.
Duration: ${s.duration}s${
    s.caption?.text
      ? `\nCaption overlay: large text "${s.caption.text}" is drawn at the ${s.caption.position} of the frame. Keep that horizontal band free of faces and key subjects.`
      : ""
  }`;
}

export function visualPrompt(p: Project, s: Scene): string {
  const d = designSize(p.style.aspect);
  return `Illustrate this scene as SVG artwork for an animated video.

${styleBlock(p)}

SCENE
${sceneBrief(s)}

${VISUAL_RULES(d.w, d.h)}

Return: ${VISUAL_SCHEMA}`;
}

export function visualEditPrompt(p: Project, s: Scene, instruction: string): string {
  const d = designSize(p.style.aspect);
  const current = JSON.stringify({ background: s.background, layers: s.layers });
  return `Modify the existing SVG artwork of this scene according to the instruction. Change only what the instruction requires and keep everything else (composition, characters, colours) as close to the original as possible.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT ARTWORK
<<<ART
${current}
ART>>>

${VISUAL_RULES(d.w, d.h)}

Return the complete updated artwork, including EVERY existing layer (unchanged ones too, with the same names). Only drop a layer if the instruction asks to remove that element. ${VISUAL_SCHEMA}`;
}

export function sceneForPlanning(s: Scene) {
  return {
    id: s.id,
    title: s.title,
    summary: s.summary,
    narration: s.narration,
    duration: s.duration,
    mood: s.mood,
    visualDescription: s.visualDescription,
    camera: s.camera,
    transition: s.transition,
    caption: s.caption ?? null,
    layers: s.layers.map(({ svg: _svg, ...rest }) => rest),
  };
}

export function editPlanPrompt(p: Project, targets: Scene[], wholeVideo: boolean, instruction: string, storyContext: string): string {
  const scope = wholeVideo
    ? "the WHOLE video (all scenes). You may add, remove, split, merge and reorder scenes."
    : `only the ${targets.length} selected scene(s) below. Return the replacement list for exactly these scenes; you may split one into several, merge them, or add scenes between them.`;
  return `Edit an existing video storyboard according to the user's instruction.

USER INSTRUCTION: ${instruction}

Scope: ${scope}
Language for title/summary/narration/caption: ${p.style.language}. visualDescription stays in English.

${styleBlock(p)}

SCENES IN SCOPE (artwork markup omitted)
<<<SCENES
${JSON.stringify(targets.map(sceneForPlanning), null, 1)}
SCENES>>>
${storyContext ? `\nSource story for reference:\n<<<STORY\n${storyContext}\nSTORY>>>\n` : ""}
For every scene in your answer set:
- "id": the id of the scene it replaces/modifies, or null for a brand-new scene.
- all scene fields (title, summary, narration, duration, mood, visualDescription, camera, transition, caption).
- "layers" (optional): only the layers whose placement/motion/enter you change, matched by "name". Layers you do not list stay exactly as they are. To delete a layer, include {"name": "...", "remove": true}.
- "visualAction": "keep" if the picture itself does not need to change (only text, timing, camera, caption, layer motion), "edit" to modify the existing picture, "regenerate" for a new or completely different picture.
- "visualInstruction": for "edit", a precise English instruction for the illustrator.
Keep fields you are not asked to change identical.

Return: {"scenes": [...], "bible": "updated visual bible, or null if unchanged", "note": "one or two sentences in ${p.style.language} explaining what you changed"}`;
}

export function stylePrompt(p: Project, refs: { name: string; kind: string; frames: number; durationSec?: number; note: string }[]): string {
  const list = refs
    .map((r) => `- ${r.name} (${r.kind}${r.kind === "video" ? `, ${r.frames} frames sampled from ${Math.round(r.durationSec ?? 0)}s` : ""})${r.note ? `: user note "${r.note}"` : ""}`)
    .join("\n");
  return `The attached images are reference material the user wants the video to look like. They come from:
${list}

Analyse them and write a style guide for an illustrator who will draw every scene as SVG vector art. Cover: colour palette (with hex codes), shapes and line work, shading and texture, lighting, composition and framing, character design traits (proportions, faces, outlines), backgrounds, and mood. For video references also describe pacing, camera movement and transitions.
Be concrete and reproducible in SVG. Max 220 words, in English.

Return: {"styleGuide": "...", "summary": "two sentences in ${p.style.language} describing the style for the user"}`;
}

export const BACKGROUND = "__background__";

/** Edits exactly one element (a layer, or the background) of one scene. */
export function elementEditPrompt(p: Project, s: Scene, element: string, instruction: string): string {
  const d = designSize(p.style.aspect);
  const others = s.layers
    .filter((l) => l.name !== element)
    .map((l) => `- ${l.name}: box x=${Math.round(l.x)} y=${Math.round(l.y)} w=${Math.round(l.w)} h=${Math.round(l.h)}`)
    .join("\n");
  if (element === BACKGROUND) {
    return `Modify ONLY the background artwork of this scene according to the instruction. The foreground layers listed below are drawn on top and must not change, so keep the areas they occupy compatible (same ground line, lighting direction and perspective).

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

FOREGROUND LAYERS (unchanged, drawn on top)
${others || "(none)"}

CURRENT BACKGROUND
<<<ART
${s.background}
ART>>>

Rules: return a complete SVG with viewBox='0 0 ${d.w} ${d.h}' that fills the whole canvas. Change only what the instruction asks; keep everything else as close to the original as possible. Pure static SVG (no <script>, <foreignObject>, <image>, CSS or SMIL animation).

Return: {"background": "<svg ...>...</svg>", "note": "one sentence in ${p.style.language} describing the change"}`;
  }
  const layer = s.layers.find((l) => l.name === element);
  if (!layer) throw new Error(`요소를 찾을 수 없습니다: ${element}`);
  const current = JSON.stringify({ name: layer.name, svg: layer.svg, x: layer.x, y: layer.y, w: layer.w, h: layer.h, motion: layer.motion, enter: layer.enter, parts: layer.parts ?? [] });
  return `Modify ONLY the element "${layer.name}" of this scene according to the instruction. The background and the other layers stay exactly as they are and are not part of your answer.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

OTHER LAYERS (unchanged)
${others || "(none)"}

CURRENT ELEMENT
<<<ART
${current}
ART>>>

Rules:
- "svg" is the element's complete SVG with a transparent background and its own viewBox; it is drawn into the box (x, y, w, h) in design pixels of a ${d.w}x${d.h} frame, keeping the viewBox aspect ratio.
- Change the box, "motion" (dx/dy in design pixels, scale multiplier and rotate degrees reached at the end of the scene) or "enter" (none, fade, pop, slide-left, slide-right, slide-up) only if the instruction requires it.
- Keep the character's identity, colours and style consistent with the visual bible unless told otherwise.
- Subtitles cover y > ${Math.round(d.h * 0.8)}; keep faces above that line.
- "parts" animate pieces inside the element: each has an id matching a <g id='...'> in the svg, a "pivot" [x, y] in viewBox units, "loop"/"period" (seconds) and "keyframes" [{"t": 0..1, "rotate": deg, "dx": 0, "dy": 0, "scale": 1, "opacity": 1}]. Keep existing parts unless the instruction changes them; if you rename or remove a group, update parts to match.
- Pure static SVG (no <script>, <foreignObject>, <image>, CSS or SMIL animation).

Return: {"name": "${layer.name}", "svg": "<svg ...>...</svg>", "x": 0, "y": 0, "w": 0, "h": 0, "motion": {"dx": 0, "dy": 0, "scale": 1, "rotate": 0}, "enter": "fade", "parts": [...], "note": "one sentence in ${p.style.language} describing the change"}`;
}

// ---------- HTML + CSS scenes ----------

const HTML_RULES = (w: number, h: number) => `Rules:
- The scene is a ${w}x${h} box. Return "html": ONE root <div> with a unique class (e.g. sc-forest-01) containing a <style> element and the scene markup. Every CSS rule must be scoped under that root class so nothing leaks.
- Draw with HTML elements, CSS (gradients, border-radius, clip-path, box-shadow, filters, blend modes) and inline <svg> where shapes need it. No external images, fonts, scripts or network URLs; no <script>, <iframe>, <video>, position: fixed, or JavaScript.
- Animate with CSS @keyframes only (transform, opacity, filter, background-position). Give living things small natural motions (breathing scale 1-1.03 over ~3s, blinking, swaying, tail swish, walking limbs at 0.8-1.2s) plus scene motion (drifting mist, flickering light, particles) and, when it suits the shot, a slow camera move on a wrapper (scale/translate over the whole scene duration, linear, animation-fill-mode: forwards). Animations must be deterministic: no animation-delay randomness, no JS.
- Give the elements a viewer might want to change an id or data-name (e.g. data-name='hero', 'cat', 'sky', 'lantern').
- Subtitles are drawn over the bottom ${Math.round(h * 0.2)}px; keep faces and key subjects above that band. Place caption/title text areas as the scene brief says.
- Rich and polished: layered depth, soft light, consistent character design from the visual bible. Aim for 10-30 KB of HTML+CSS.`;

export function htmlVisualPrompt(p: Project, s: Scene): string {
  const d = designSize(p.style.aspect);
  return `Create this scene as a self-contained HTML + CSS animation for a storybook video.

${styleBlock(p)}

SCENE
${sceneBrief(s)}
The scene plays for ${s.duration} seconds; loop or complete all animations within that time.

${HTML_RULES(d.w, d.h)}

Return: {"html": "<div class='sc-...'><style>...</style>...</div>", "note": "one sentence in ${p.style.language} describing the animations"}`;
}

export function htmlEditPrompt(p: Project, s: Scene, instruction: string): string {
  const d = designSize(p.style.aspect);
  return `Modify the existing HTML + CSS scene according to the instruction. Change only what the instruction requires and keep everything else (markup, ids, colours, animations) as close to the original as possible.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT SCENE
<<<HTML
${s.html ?? ""}
HTML>>>

${HTML_RULES(d.w, d.h)}

Return the complete updated scene: {"html": "<div ...>...</div>", "note": "one sentence in ${p.style.language} describing the change"}`;
}

export function htmlElementEditPrompt(p: Project, s: Scene, selector: string, elementHtml: string, css: string, instruction: string): string {
  return `Modify ONLY the element matched by "${selector}" in this HTML + CSS scene. Everything else in the scene stays exactly as it is.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

THE ELEMENT (current outerHTML)
<<<ELEMENT
${elementHtml}
ELEMENT>>>

THE SCENE'S CSS (for reference; you may add rules, not rewrite them)
<<<CSS
${css.slice(0, 12000)}
CSS>>>

Rules:
- Return "element": the complete replacement outerHTML for that element, keeping the same tag and the same id/data-name so it can be swapped in place.
- Return "css": only NEW or overriding rules needed for your change (scoped under the scene's root class), or "" if none. Do not repeat existing rules.
- No scripts, external resources or position: fixed. Keep animations deterministic.

Return: {"element": "<...>", "css": "", "note": "one sentence in ${p.style.language} describing the change"}`;
}

// ---------- 3D (Three.js) scenes ----------

const THREE_RULES = (w: number, h: number, catalog: string) => `Rules for the program ("code"):
- "code" is the BODY of a JavaScript function (not a function declaration, no \`import\`/\`require\`). It receives: THREE (three.js r186 namespace; loaders removed), scene (THREE.Scene, empty), camera (THREE.PerspectiveCamera, aspect set by the app), assets (the asset pack, below), tools { clamp, lerp, smoothstep, easeInOut, random, duration, PI }. It must end with \`return { update(t, p) { ... } };\` where t is the time in seconds since the scene started and p = t / duration (0..1). The frame at time t is rendered by calling update(t) exactly for that t, so update must be DETERMINISTIC: compute every position/rotation/camera value from t (or p); never accumulate from a previous frame, never use Date, performance, timers, Math.random inside update (Math.random is seeded and fine during setup).
- Frame aspect is ${w}:${h}. Set camera.position and use camera.lookAt in update(t) for a slow, cinematic camera move (dolly in, orbit a few degrees, crane). Keep subjects in frame for the whole scene.
- Subtitles cover the bottom 20% of the frame: keep faces and key subjects in the upper 80% (aim the camera so the ground/feet fall into the band, not characters' heads).
- Lighting: use an HDRI from the pack for ambient light and sky (scene.environment = scene.background = assets.hdri("sky-sunset"); or set scene.background to a colour/fog for stylised looks) PLUS one THREE.DirectionalLight as the sun/moon with castShadow = true (shadow.mapSize 2048, shadow.camera bounds covering the set, ~20x20 units). Add a soft fill (HemisphereLight) when needed. Enable castShadow/receiveShadow on meshes (assets.model() already does).
- Materials: THREE.MeshStandardMaterial / MeshPhysicalMaterial with sensible roughness/metalness; ground and walls use assets.material("forest-floor", { repeat: 8 }) etc. for PBR textures. Build props with geometry primitives (BoxGeometry, CylinderGeometry, SphereGeometry, ConeGeometry, LatheGeometry, ExtrudeGeometry, TorusGeometry) when no pack model fits; group pieces into a THREE.Group.
- Characters: prefer pack models with animation clips; play a clip with \`const mixer = assets.play(obj, "Walk", { timeScale: 1 })\` — the app drives the mixer to the exact time t on every frame, so do NOT call mixer.update() yourself. Move/turn the character by setting obj.position/rotation from t in update.
- NAME every top-level thing you add to the scene (obj.name = "fox", "lantern", "ground", "sun", "sky-light", "camera-rig"...). The user edits the scene per named object, and clicks on objects in the preview to pick them. Put each character/prop in its own Group added directly to \`scene\`; lights too.
- Scale: 1 unit = 1 metre. Characters ~1-1.8 units tall; place the set near the origin; camera 4-12 units away. Pack models list their native size; scale them (fox: 0.015). Models face +Z by default.
- Add atmosphere where it suits the shot: scene.fog (THREE.FogExp2), particles (THREE.Points with PointsMaterial, positions from tools.random, drifting with t), emissive materials for lanterns/windows, a PointLight inside a lamp.
- Allowed: everything in THREE except loaders, and OffscreenCanvas for procedural textures (new THREE.CanvasTexture(canvas)). Forbidden: window, document, fetch, Image, import, Function, eval, constructor, URLs of any kind. Only pack assets below may be used; unknown names throw.
- Keep the code focused and under ~12 KB. Do not create a renderer or call render; the app renders.

ASSET PACK (use exact names; assets.model(name) returns a fresh clone, assets.clips(name) the animation clips, assets.texture(name, "diff"|"nor_gl"|"rough", repeat) a texture, assets.material(name, { repeat }) a MeshStandardMaterial with diffuse/normal/roughness maps, assets.hdri(name) an equirectangular texture):
${catalog}`;

const THREE_EXAMPLE = `Example shape of "code":
scene.background = scene.environment = assets.hdri("sky-sunset");
scene.fog = new THREE.FogExp2(0x9a7a60, 0.03);
const sun = new THREE.DirectionalLight(0xffe0b0, 3); sun.name = "sun"; sun.position.set(6, 10, 4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = sun.shadow.camera.bottom = -12; sun.shadow.camera.right = sun.shadow.camera.top = 12; scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), assets.material("forest-floor", { repeat: 12 })); ground.name = "ground"; ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const fox = assets.model("fox"); fox.scale.setScalar(0.015); fox.position.set(-2, 0, 0); scene.add(fox); assets.play(fox, "Walk");
return { update(t, p) { fox.position.x = -2 + 3 * p; fox.rotation.y = Math.PI / 2; camera.position.set(4 - p, 1.6, 5 - 0.5 * p); camera.lookAt(fox.position.x, 0.6, 0); } };`;

export function threeVisualPrompt(p: Project, s: Scene, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Create this scene as a Three.js 3D program for a storybook video. Aim for a lit, atmospheric, slightly stylised 3D look (PBR materials, HDRI light, soft shadows), richer and more three-dimensional than a flat illustration.

${styleBlock(p)}

SCENE
${sceneBrief(s)}
The scene plays for ${s.duration} seconds.

${THREE_RULES(d.w, d.h, catalog)}

${THREE_EXAMPLE}

Return: {"code": "...function body...", "note": "one sentence in ${p.style.language} describing the set, lights and motion"}`;
}

export function threeEditPrompt(p: Project, s: Scene, instruction: string, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Modify the existing Three.js scene program according to the instruction. Change only what the instruction requires and keep everything else (object names, set, lights, camera move) as close to the original as possible.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT PROGRAM
<<<CODE
${s.three?.code ?? ""}
CODE>>>

${THREE_RULES(d.w, d.h, catalog)}

Return the complete updated program: {"code": "...", "note": "one sentence in ${p.style.language} describing the change"}`;
}

export function threeElementEditPrompt(p: Project, s: Scene, element: string, elements: string[], instruction: string, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Modify ONLY the object named "${element}" in this Three.js scene program. The object is a top-level child of \`scene\` (what scene.getObjectByName("${element}") returns). Everything else — other named objects (${elements.filter((e) => e !== element).join(", ") || "none"}), lights, ground, camera move — must stay exactly as it is, byte for byte where possible.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT PROGRAM
<<<CODE
${s.three?.code ?? ""}
CODE>>>

How to edit:
- Only touch the statements that create, configure or animate "${element}" (its geometry, materials, colours, children, position/scale, its clip in assets.play, and its lines inside update). Keep its name "${element}" so it can still be found with scene.getObjectByName.
- If the instruction asks to remove it, delete those statements. If it asks for a different model, swap the assets.model(...) name and keep the rest.
- Do not rename, reorder or restyle any other object. Keep update(t) deterministic.

${THREE_RULES(d.w, d.h, catalog)}

Return the complete program with that one object changed: {"code": "...", "note": "one sentence in ${p.style.language} describing the change"}`;
}

// ---------- 3D scene specs (JSON assembled by fixed app code) ----------

const SPEC_RULES = (w: number, h: number, catalog: string) => `You do not write code. You write ONE JSON scene spec; the app's fixed assembly code builds the 3D scene from it.

How to design the shot:
- Frame aspect is ${w}:${h}. Subtitles cover the bottom 20% of the frame: keep faces and key subjects in the upper 80%.
- Think like a cinematographer: a readable silhouette for each character, a clear key light (sun/moon), warm practical lights (lanterns, windows, "lights") against the sky, depth through fog, repetition and the camera lens. The camera move lasts the whole scene; keep it gentle (slow push-in, drift, crane).
- Characters are rigged chibi figures from the pack (about 1.2-1.5 m for a child, 1.6-1.8 m for an adult). Chibi proportions: the head is about 40% of the height and the eyes sit at about 0.75 x height, so aim the camera at that face height (a child's face is near y = 1.0), not at adult eye level; recolour them with "colors" to match the visual bible (e.g. a yellow raincoat = "coat" and "top" yellow on kid-hooded). Give each recurring character the same model, colours and height in every scene. animation is one of: ${HUMAN_ANIMATIONS.join(", ")}.
- A shoulder pet sits on the character's own left or right shoulder: pick the shoulder that faces the camera (facing 0 = toward the camera, so the character's left shoulder is on the screen right).
- Use pack assets by exact name; real-world sizes in metres. Poly Haven props are true size at scale 1; low-poly trees/rocks list their size.
- Show the story's key thing and key action on screen. When the pack has no model for something the narration names (a boat, a piano, an umbrella, a rose, a phone, an awning, a stall, a whale), build it as an "objects" entry (a preset, or 3-15 primitive parts at real size with fitting colours) instead of substituting a lantern or an unrelated prop. Never use a lantern for anything that is not a lantern.
- Use "attach" for anything held, worn, carried, sat on or ridden (a rose in a hand, a bag on the back, a hat on the head, a person on a chair, in a boat, on a bicycle, a pet on a shoulder). Choose "hold" to match the gesture. To hand something over or put it down, add an "attach" track that changes holder at the moment it happens.
- Use "tracks" for everything that changes during the scene: things that move (bicycles, boats, a ball), lights switching on or off, sunrise or nightfall, rain starting or stopping, an umbrella opening, a character walking, stopping and changing animation. Time the keys to the narration (the scene's duration is given). Keep motion physically plausible.
- Only the keys below exist. Numbers are clamped to the ranges shown; unknown asset names make the spec fail.

SPEC FORMAT
${SPEC_DOC}

ASSET PACK
${catalog}`;

function castBlock(p: Project, s: Scene): string {
  const seen = new Map<string, string>();
  for (const other of p.scenes) {
    if (other.id === s.id) continue;
    const chars = (other.three?.spec as { characters?: { id: string; kind: string; model?: string; colors?: object; height?: number }[] } | undefined)?.characters ?? [];
    for (const c of chars) if (!seen.has(c.id)) seen.set(c.id, JSON.stringify({ id: c.id, kind: c.kind, model: c.model, colors: c.colors, height: c.height }));
  }
  return seen.size ? `\nCAST ALREADY USED IN OTHER SCENES (reuse exactly for the same characters):\n${Array.from(seen.values()).join("\n")}\n` : "";
}

export function threeSpecPrompt(p: Project, s: Scene, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Design this scene as a 3D shot for a storybook video: set, lights, characters, particles and camera, as a JSON scene spec.

${styleBlock(p)}
${castBlock(p, s)}
SCENE
${sceneBrief(s)}
The scene plays for ${s.duration} seconds.

${SPEC_RULES(d.w, d.h, catalog)}

Return: {"spec": { ...scene spec... }, "note": "one sentence in ${p.style.language} describing the set, lights and camera"}`;
}

export function threeSpecEditPrompt(p: Project, s: Scene, instruction: string, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Modify the scene spec according to the instruction. Change only what the instruction requires; keep every other key, id and value as it is.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT SPEC
${JSON.stringify(s.three?.spec ?? {})}

${SPEC_RULES(d.w, d.h, catalog)}

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}

export function threeSpecElementEditPrompt(p: Project, s: Scene, element: string, elements: string[], instruction: string, catalog: string): string {
  const d = designSize(p.style.aspect);
  return `Edit the element with id "${element}" in this scene spec (a character, lantern, light or prop) according to the instruction. The other elements (${elements.filter((e) => e !== element).join(", ") || "none"}), the set, sky, lighting, particles and camera stay as they are, except where the instruction cannot be carried out without touching them.

INSTRUCTION: ${instruction}

${styleBlock(p)}

SCENE
${sceneBrief(s)}

CURRENT SPEC
${JSON.stringify(s.three?.spec ?? {})}

How to edit:
- Change the entry whose "id" is "${element}" (its position, colours, model, animation, size…). Keep its id.
- You may also change another entry when the instruction directly needs it: e.g. the character holding or carrying it (its animation, position or path), something it would collide with, or the camera "focus". Leave everything unrelated exactly as it is, and say in the note what else you changed.
- If the instruction asks to remove it, delete that entry. If the camera "focus" pointed at it, set focus to null.

${SPEC_RULES(d.w, d.h, catalog)}

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}

/** Tells the model what the attached frame of the current scene is. */
export function specViewNote(at: number, duration: number, element: string | undefined, boxed: boolean, w: number, h: number): string {
  const box = !element
    ? ""
    : boxed
      ? ` The dashed magenta box labelled "${element}" marks the screen extent of element "${element}" in that frame (the box and label are drawn on the image; they are not part of the scene).`
      : ` Element "${element}" is not on screen in that frame.`;
  return `\n\nATTACHED IMAGE: the scene as currently rendered from CURRENT SPEC at t=${at.toFixed(1)}s of ${duration.toFixed(1)}s (${w}x${h}, the frame the user was looking at).${box} Use it to see where things really are on screen before you decide what to change: positions in the spec are world coordinates, and "higher", "left", "too big" in the instruction refer to this picture.`;
}

/** Second look after an edit: does the new frame satisfy the instruction? */
export function threeSpecCheckPrompt(instruction: string, element: string | undefined, note: string, at: number): string {
  return `You review an edit of a 3D animated scene.

INSTRUCTION the user gave${element ? ` for element "${element}"` : ""}: ${instruction}
What the editor says it changed: ${note || "(nothing stated)"}

Image 1 is the scene BEFORE the edit, image 2 is AFTER, both rendered at t=${at.toFixed(1)}s from the same camera.${element ? ` A dashed magenta box marks "${element}" (drawn on the image, not part of the scene).` : ""}

Judge only from the pictures whether the AFTER frame does what the instruction asks, clearly and without breaking anything else that is visible (an object vanishing, a character clipping into a wall, the subject leaving the frame). Do not judge style or things the instruction did not ask about. If the request is about something a single frame cannot show (motion over time, timing, sound), answer ok: true.

Reply with {"ok": true|false, "problem": "if not ok: one or two sentences in English on what is still wrong in image 2 and which way to fix it (e.g. 'the lantern is still above the man's head; it needs to be about half as high')"}`;
}

// ---------- lecture presentations (motion-graphics slides) ----------

const SLIDE_KINDS = "title, section, concept, process, comparison, data, timeline, example, quote, summary";

/** Splits lecture material into narrated slides (scenes with format "motion"). */
export function lecturePlanPrompt(p: Project, chunk: string, idx: number, total: number, seconds: number, previous: Scene[]): string {
  const prev = previous.slice(-5).map((s) => `- ${s.title}: ${s.summary}`).join("\n");
  const first = idx === 0;
  const last = idx === total - 1;
  return `Plan part ${idx + 1} of ${total} of an animated lecture presentation built from the lecture material below. Each segment is one slide: the presenter's narration plays over a motion-graphics slide whose elements appear as the narration reaches them. The same deck is exported as a narrated video and presented live.

Requirements:
- This part should run about ${Math.round(seconds)} seconds in total; one slide is 6 to 25 seconds.
- ${first ? "Start with a title slide (lecture title and a one-line subtitle). " : ""}Then one idea per slide, in the order of the material: concepts, processes, comparisons, data, timelines, examples, quotes.${last ? " End with a short summary slide of the key takeaways." : ""}
- Write "title", "summary" and "narration" in ${p.style.language}. "title" is the slide headline (short). "summary" is the one key message.
- "narration" is what the presenter says over the slide: natural spoken ${p.style.language} that explains the slide (do not read bullet points aloud), faithful to the material, 1 to 4 sentences. Speaking pace is about 7 Korean characters (or 2.7 English words) per second: set "duration" from the narration length plus about 1 second.
- "mood" is the slide kind, one of: ${SLIDE_KINDS}.
- "visualDescription" (English): what the slide shows and how it builds: the layout, the short on-screen phrases (not the script), which data, icons or diagram, and which element appears on which narration sentence.
- "transition": "fade" or "cut". "caption": null. "camera": {"from": {"zoom": 1, "x": 0.5, "y": 0.5}, "to": {"zoom": 1, "x": 0.5, "y": 0.5}}.
- Use only facts and numbers that are in the material. Never invent statistics, dates or quotes. When the material has numbers that suit a chart, keep the exact values and units.
- Also return "bible": deck notes in English for the slide designer: audience and goal of the lecture, key terms with the exact on-slide wording in ${p.style.language}, every number or data series from the material with its units and source sentence, and one icon idea per recurring concept. ${p.bible ? "Extend the existing notes below rather than contradicting them." : ""}

Frame: ${designSize(p.style.aspect).w}x${designSize(p.style.aspect).h} (aspect ${p.style.aspect}).
${p.bible ? `\nExisting deck notes:\n${p.bible}\n` : ""}${prev ? `\nPrevious slides:\n${prev}\n` : ""}
Return: {"bible": "...", "scenes": [${SCENE_SCHEMA}]}

LECTURE MATERIAL:
<<<STORY
${chunk}
STORY>>>`;
}

function slideBrief(p: Project, s: Scene): string {
  const i = p.scenes.findIndex((x) => x.id === s.id);
  const prev = i > 0 ? p.scenes[i - 1] : null;
  const next = i >= 0 && i < p.scenes.length - 1 ? p.scenes[i + 1] : null;
  const sentences = splitSentences(s.narration);
  return `Slide ${i + 1} of ${p.scenes.length}: ${s.title}
Key message: ${s.summary}
Kind: ${s.mood ?? ""}
Visual description: ${s.visualDescription}
Duration: ${s.duration}s
NARRATION SENTENCES (use these numbers as "cue"):
${sentences.map((t, k) => `${k}: ${t}`).join("\n") || "0: (no narration)"}
${prev ? `Previous slide: ${prev.title}\n` : ""}${next ? `Next slide: ${next.title}` : ""}`;
}

function motionRules(p: Project, theme: MotionTheme): string {
  const d = designSize(p.style.aspect);
  const bottom = p.style.subtitles ? 80 : 93;
  return `THEME: ${theme.name} (${theme.id}). ${theme.brief}
The theme supplies every colour, font, size and the motion feel; you choose layout, content and timing.
Frame: ${d.w}x${d.h} (aspect ${p.style.aspect}). ${
    p.style.subtitles ? "Narration subtitles cover the bottom 18% of the frame: keep every element above y = 80%." : "No subtitles: use the frame with 6-7% margins."
  }

How to design a slide:
- One clear focal point, a consistent grid, generous whitespace. Keep content inside x 6..94 and y 7..${bottom}. Align left edges of text blocks.
- On-screen text is short and scannable: headline at most about 30 Korean characters, a bullet at most about 25, card text at most about 45. Never paste the narration onto the slide.
- Prefer structure over paragraphs: a process -> "steps", options or features -> "cards" (2-3 columns) or "table", chronology -> "timeline", numbers -> "chart" or "counter", key points -> "bullets", one striking statement -> big "text" or "quote".
- Build the slide with the narration: give each element the "cue" of the sentence that introduces it (bullets can use "itemCues"); the headline appears at cue 0. Use "exit" only to clear something before a different element takes its place.
- At most one "emphasis" per slide, when the narration stresses that point.
- Chart values and counters must come from the deck notes or the slide description. Never invent data.
- Title and section slides: "accent" background, a big centred title and a subtitle. Content slides: the theme's plain background, headline at the top left.
- Text sizes come from the role; give text boxes room (a 1-line heading needs about ${Math.round(theme.sizes.heading * 100 * 1.6)}% of the frame's short side in height, a body line about ${Math.round(theme.sizes.body * 100 * 1.5)}%).
- On-screen text language: ${p.style.language}. Use 2 to 12 elements.

SPEC FORMAT
${MOTION_DOC}`;
}

export function motionSpecPrompt(p: Project, s: Scene, theme: MotionTheme): string {
  return `Design this lecture slide as a motion-graphics spec. You do not write code: the app draws your JSON with a fixed renderer and the theme below.

${motionRules(p, theme)}
${p.bible ? `\nDECK NOTES\n${p.bible}\n` : ""}
SLIDE
${slideBrief(p, s)}

Return: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the slide"}`;
}

export function motionSpecEditPrompt(p: Project, s: Scene, instruction: string, theme: MotionTheme): string {
  return `Modify this lecture slide's motion-graphics spec according to the instruction. Change what the instruction asks and keep everything else (ids, layout, timing) as it is.

INSTRUCTION: ${instruction}

${motionRules(p, theme)}
${p.bible ? `\nDECK NOTES\n${p.bible}\n` : ""}
SLIDE
${slideBrief(p, s)}

CURRENT SPEC
${JSON.stringify(s.motion?.spec ?? {})}

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}

export function motionSpecElementEditPrompt(p: Project, s: Scene, element: string, instruction: string, theme: MotionTheme): string {
  return `Modify the element with id "${element}" in this lecture slide's motion-graphics spec. Leave the other elements as they are, unless the instruction cannot be done without it (for example other elements must move to make room); then change as little as possible.

INSTRUCTION: ${instruction}

${motionRules(p, theme)}
${p.bible ? `\nDECK NOTES\n${p.bible}\n` : ""}
SLIDE
${slideBrief(p, s)}

CURRENT SPEC
${JSON.stringify(s.motion?.spec ?? {})}

Keep the element's id. If the instruction asks to remove it, delete it (and any connector that points to it).

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}

/** Tells the model what the attached picture of the current slide is. */
export function motionViewNote(at: number, duration: number, element: string | undefined, boxed: boolean, w: number, h: number): string {
  const box = !element ? "" : boxed ? ` The dashed red box marks element "${element}" (drawn on the image, not part of the slide).` : ` Element "${element}" is not visible in that frame.`;
  return `\n\nATTACHED IMAGE: the slide as currently rendered from CURRENT SPEC at t=${at.toFixed(1)}s of ${duration.toFixed(1)}s (${w}x${h}).${box} Use it to see the real layout before you change it; "bigger", "left", "overlaps" in the instruction refer to this picture.`;
}

// ---------- line-art scenes ----------

function lineartRules(p: Project): string {
  return `You do not draw and you do not write code. You write ONE JSON scene spec; the app's fixed code draws it as an ink line drawing (one thin pen on paper, faceless figures, one or two flat colours) and animates it: walks and runs are solved so feet never slide, arms, scarves, bags and balloons follow on springs.
Frame aspect: ${p.style.aspect}.${p.style.subtitles ? " Subtitles cover the strip under the ground line; nothing needs to be placed there." : ""}

How to stage a scene:
- Stage what the scene's visual description says with the pieces below. What cannot be shown (faces, weather, interiors, objects that are not listed) is left out: never substitute something unrelated.
- Pick the shot first, then place props left to right so the eye can wander, and leave plain paper between them.
- Give every recurring character the same age, outfit, hat, carry and accent in every scene (see the visual bible), and use the character's name as the "id".
- Decide where each figure is at the start and where it must be at the end, then compute "x" from the speed table. A figure that should be seen arriving starts outside the frame (x < 0 or x > 480).
- Use one or two accent colours per scene, muted (for example #b3412d, #3f6b8a, #5a7d5a, #d08a2e, #7a4766).

SPEC FORMAT
${LINEART_DOC}`;
}

const lineartBible = (p: Project): string =>
  [lookBlock(p), fixedCastBlock(p), p.bible ? `VISUAL BIBLE\n${p.bible}` : ""].filter(Boolean).map((b) => `\n${b}\n`).join("");

export function lineartSpecPrompt(p: Project, s: Scene): string {
  return `Stage this scene as a line-art scene spec.

${lineartRules(p)}
${lineartBible(p)}
SCENE
${sceneBrief(s)}

Return: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the staging"}`;
}

export function lineartSpecEditPrompt(p: Project, s: Scene, instruction: string): string {
  return `Modify this line-art scene spec according to the instruction. Change what the instruction asks and keep everything else (ids, positions, looks) as it is.

INSTRUCTION: ${instruction}

${lineartRules(p)}
${lineartBible(p)}
SCENE
${sceneBrief(s)}

CURRENT SPEC
${JSON.stringify(s.lineart?.spec ?? {})}

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}

export function lineartSpecElementEditPrompt(p: Project, s: Scene, element: string, instruction: string): string {
  return `Modify the figure or prop with id "${element}" in this line-art scene spec. Leave everything else as it is.

INSTRUCTION: ${instruction}

${lineartRules(p)}
${lineartBible(p)}
SCENE
${sceneBrief(s)}

CURRENT SPEC
${JSON.stringify(s.lineart?.spec ?? {})}

Keep the element's id. If the instruction asks to remove it, delete it.

Return the complete updated spec: {"spec": { ... }, "note": "one sentence in ${p.style.language} describing the change"}`;
}
