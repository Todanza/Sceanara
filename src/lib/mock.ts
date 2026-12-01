// Offline mock provider: produces plausible storyboards and SVG art without
// calling any model, so the UI, renderer and exporter can be exercised.
import type { Task } from "./prompts";

function between(text: string, tag: string): string {
  const m = text.match(new RegExp(`<<<${tag}\\n([\\s\\S]*?)\\n${tag}>>>`));
  return m?.[1] ?? "";
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
}

function frame(prompt: string): { w: number; h: number } {
  const m = prompt.match(/Frame: (\d+)x(\d+)/);
  return m ? { w: +m[1], h: +m[2] } : { w: 1920, h: 1080 };
}

function background(seed: string, w: number, h: number, tint?: string): string {
  const hue = hash(seed) % 360;
  const night = hash(seed + "n") % 4 === 0;
  const sky1 = night ? `hsl(${hue},45%,12%)` : `hsl(${hue},70%,78%)`;
  const sky2 = night ? `hsl(${(hue + 40) % 360},50%,28%)` : `hsl(${(hue + 30) % 360},80%,90%)`;
  const hill = (k: number) => `hsl(${(hue + 90 + k * 20) % 360},${35 + k * 8}%,${night ? 15 + k * 6 : 38 + k * 9}%)`;
  const hills = [0, 1, 2]
    .map((k) => {
      const y = h * (0.55 + k * 0.12);
      const a = h * (0.08 + k * 0.03);
      return `<path d='M0 ${y} C ${w * 0.25} ${y - a}, ${w * 0.5} ${y + a}, ${w} ${y - a / 2} L ${w} ${h} L 0 ${h} Z' fill='${hill(k)}'/>`;
    })
    .join("");
  const orb = night
    ? `<circle cx='${w * 0.78}' cy='${h * 0.2}' r='${h * 0.06}' fill='#f4f1d0'/>`
    : `<circle cx='${w * 0.75}' cy='${h * 0.22}' r='${h * 0.09}' fill='#fff3b0' opacity='0.9'/>`;
  const overlay = tint ? `<rect width='${w}' height='${h}' fill='${tint}' opacity='0.28'/>` : "";
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><defs><linearGradient id='s' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='${sky1}'/><stop offset='1' stop-color='${sky2}'/></linearGradient></defs><rect width='${w}' height='${h}' fill='url(#s)'/>${orb}${hills}${overlay}</svg>`;
}

function character(seed: string): string {
  const hue = hash(seed) % 360;
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 400'><ellipse cx='100' cy='385' rx='60' ry='10' fill='#000' opacity='0.2'/><g id='leg-l'><rect x='68' y='300' width='24' height='85' rx='10' fill='#3a3a4a'/></g><g id='leg-r'><rect x='108' y='300' width='24' height='85' rx='10' fill='#3a3a4a'/></g><rect x='60' y='150' width='80' height='170' rx='35' fill='hsl(${hue},60%,45%)'/><g id='arm-r'><rect x='135' y='165' width='22' height='110' rx='11' fill='hsl(${hue},60%,38%)'/></g><g id='head'><circle cx='100' cy='105' r='55' fill='#f2c9a0'/><path d='M45 100 Q100 20 155 100 Q150 60 100 50 Q50 60 45 100Z' fill='#4a2d1a'/><circle cx='82' cy='110' r='6' fill='#222'/><circle cx='118' cy='110' r='6' fill='#222'/><path d='M85 135 Q100 147 115 135' stroke='#a0522d' stroke-width='4' fill='none'/></g></svg>`;
}

const HERO_PARTS = [
  { id: "arm-r", pivot: [146, 170], loop: true, period: 1, keyframes: [{ t: 0, rotate: -20 }, { t: 0.5, rotate: 20 }, { t: 1, rotate: -20 }] },
  { id: "leg-l", pivot: [80, 305], loop: true, period: 1, keyframes: [{ t: 0, rotate: 15 }, { t: 0.5, rotate: -15 }, { t: 1, rotate: 15 }] },
  { id: "leg-r", pivot: [120, 305], loop: true, period: 1, keyframes: [{ t: 0, rotate: -15 }, { t: 0.5, rotate: 15 }, { t: 1, rotate: -15 }] },
  { id: "head", pivot: [100, 150], loop: true, period: 3, keyframes: [{ t: 0, rotate: -3 }, { t: 0.5, rotate: 3 }, { t: 1, rotate: -3 }] },
];

/** A small street with two or three people; varies with the scene title. */
function lineartSpec(seed: string): Record<string, unknown> {
  const h = hash(seed);
  const accents = ["#b3412d", "#3f6b8a", "#5a7d5a", "#d08a2e", "#7a4766"];
  return {
    time: (["day", "sunset", "night"] as const)[h % 3],
    shot: h % 4 === 0 ? "wide" : "medium",
    ground: h % 5 === 0 ? "path" : "street",
    props: [
      { id: "house", type: "house", x: 95, accent: "#5b6f8a" },
      { id: "tree", type: "tree", x: 215 },
      { id: "shop", type: "shop", x: 345, sign: "빵집", accent: accents[h % 5] },
      { id: "lamp", type: "lamp", x: 458 },
    ],
    figures: [
      { id: "행인", age: "adult", outfit: "coat", hat: "bowler", carry: "briefcase", accent: accents[(h + 1) % 5], x: 30, dir: 1, move: "walk", actions: [{ at: 2.5, do: "tip" }] },
      { id: "아이", age: "child", outfit: h % 2 ? "dress" : "shirt", hat: h % 2 ? "straw" : "cap", carry: "balloon", accent: accents[(h + 2) % 5], x: 430, dir: -1, move: "walk", actions: [{ at: 3, do: "wave" }] },
    ],
  };
}

function sentences(text: string): string[] {
  return (text.match(/[^.!?。…\n]+[.!?。…]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

function storyboard(prompt: string) {
  const story = between(prompt, "STORY");
  const seconds = Number(prompt.match(/about (\d+) seconds/)?.[1] ?? 40);
  const sents = sentences(story);
  const n = Math.max(2, Math.min(8, Math.round(seconds / 6), sents.length));
  const per = Math.ceil(sents.length / n);
  const scenes = Array.from({ length: n }, (_, i) => {
    const group = sents.slice(i * per, (i + 1) * per);
    const narration = group.slice(0, 2).join(" ").slice(0, 120) || "…";
    return {
      title: `장면 ${i + 1}`,
      summary: narration.slice(0, 60),
      narration,
      duration: Math.max(3, Math.min(10, Math.round(seconds / n))),
      mood: ["calm", "tense", "warm", "mysterious"][i % 4],
      visualDescription: `Mock scene ${i + 1}: rolling hills with a lone figure.`,
      camera: i % 2 ? { from: { zoom: 1.2, x: 0.6, y: 0.5 }, to: { zoom: 1, x: 0.5, y: 0.5 } } : { from: { zoom: 1, x: 0.5, y: 0.5 }, to: { zoom: 1.2, x: 0.45, y: 0.55 } },
      transition: i === 0 ? "cut" : "fade",
      caption: i === 0 ? { text: "MOCK 미리보기", position: "top" } : null,
    };
  });
  return { bible: "Mock hero: young person, brown hair, coloured coat.", scenes };
}

function visual(prompt: string, tint?: string) {
  const { w, h } = frame(prompt);
  const title = prompt.match(/Title: (.*)/)?.[1] ?? "scene";
  const ch = Math.round(h * 0.42);
  return {
    background: background(title, w, h, tint),
    layers: [
      {
        name: "hero",
        svg: character(title),
        x: Math.round(w * 0.3),
        y: Math.round(h * 0.86 - ch),
        w: Math.round(ch / 2),
        h: ch,
        motion: { dx: Math.round(w * 0.12), dy: 0, scale: 1, rotate: 0 },
        enter: "fade",
        parts: HERO_PARTS,
      },
    ],
  };
}

function editPlan(prompt: string) {
  const instruction = prompt.match(/USER INSTRUCTION: (.*)/)?.[1] ?? "";
  const scenes = JSON.parse(between(prompt, "SCENES") || "[]") as Record<string, unknown>[];
  return {
    scenes: scenes.map((s) => ({
      ...s,
      summary: `${s.summary} (수정: ${instruction})`,
      visualAction: "edit",
      visualInstruction: instruction,
    })),
    bible: null,
    note: `MOCK: "${instruction}" 지시를 ${scenes.length}개 장면에 반영했습니다.`,
  };
}

function htmlScene(seed: string, w: number, h: number): string {
  const hue = hash(seed) % 360;
  const cls = `sc-mock-${hash(seed) % 10000}`;
  return `<div class='${cls}' data-name='scene'><style>
.${cls}{position:absolute;inset:0;overflow:hidden;background:linear-gradient(hsl(${hue},45%,18%),hsl(${(hue + 30) % 360},55%,40%) 60%,hsl(${(hue + 90) % 360},30%,22%))}
.${cls} .cam{position:absolute;inset:0;transform-origin:50% 60%;animation:${cls}-push 8s linear forwards}
.${cls} .moon{position:absolute;left:${Math.round(w * 0.75)}px;top:${Math.round(h * 0.12)}px;width:${Math.round(h * 0.15)}px;height:${Math.round(h * 0.15)}px;border-radius:50%;background:#fff3b0;box-shadow:0 0 80px 30px rgba(255,240,180,.45);animation:${cls}-glow 3s ease-in-out infinite}
.${cls} .hill{position:absolute;left:-10%;right:-10%;bottom:-12%;height:40%;border-radius:50% 50% 0 0;background:hsl(${(hue + 120) % 360},35%,25%)}
.${cls} .hero{position:absolute;left:${Math.round(w * 0.4)}px;top:${Math.round(h * 0.45)}px;width:${Math.round(h * 0.18)}px;height:${Math.round(h * 0.4)}px}
.${cls} .hero .body{position:absolute;left:20%;top:35%;width:60%;height:50%;border-radius:40% 40% 20% 20%;background:hsl(${hue},60%,50%)}
.${cls} .hero .head{position:absolute;left:25%;top:0;width:50%;height:36%;border-radius:50%;background:#f2c9a0;transform-origin:50% 100%;animation:${cls}-nod 3s ease-in-out infinite}
.${cls} .hero .arm{position:absolute;left:72%;top:40%;width:12%;height:40%;border-radius:10px;background:hsl(${hue},60%,42%);transform-origin:50% 0;animation:${cls}-arm 1.2s ease-in-out infinite}
@keyframes ${cls}-push{from{transform:scale(1)}to{transform:scale(1.08)}}
@keyframes ${cls}-glow{0%,100%{opacity:.85}50%{opacity:1}}
@keyframes ${cls}-nod{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}
@keyframes ${cls}-arm{0%,100%{transform:rotate(-25deg)}50%{transform:rotate(25deg)}}
</style><div class='cam'><div class='moon' data-name='moon'></div><div class='hill' data-name='hill'></div><div class='hero' data-name='hero'><div class='arm'></div><div class='body'></div><div class='head'></div></div></div></div>`;
}

/** A small deterministic Three.js program: textured-looking ground, a bobbing block character, a lantern and a slow camera dolly. */
function threeScene(seed: string): string {
  const hue = hash(seed) % 360;
  const night = hash(seed + "n") % 3 === 0;
  return `scene.background = new THREE.Color(${night ? "0x0b1020" : "0x8fb7e6"});
scene.fog = new THREE.FogExp2(${night ? "0x0b1020" : "0x8fb7e6"}, 0.035);
const sun = new THREE.DirectionalLight(${night ? "0x8090ff, 1.2" : "0xfff1d0, 2.8"}); sun.name = "sun"; sun.position.set(5, 9, 4); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = sun.shadow.camera.bottom = -12; sun.shadow.camera.right = sun.shadow.camera.top = 12; scene.add(sun);
const fill = new THREE.HemisphereLight(0xbfd8ff, 0x3a3020, ${night ? "0.4" : "0.9"}); fill.name = "sky-light"; scene.add(fill);
const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 48), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(${((hue + 100) % 360) / 360}, 0.45, 0.35), roughness: 1 }));
ground.name = "ground"; ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const hero = new THREE.Group(); hero.name = "hero";
const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.8, 6, 12), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(${hue / 360}, 0.6, 0.5), roughness: 0.6 })); body.position.y = 0.95; body.castShadow = true; hero.add(body);
const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), new THREE.MeshStandardMaterial({ color: 0xf2c9a0, roughness: 0.7 })); head.position.y = 1.75; head.castShadow = true; hero.add(head);
scene.add(hero);
const lantern = new THREE.Group(); lantern.name = "lantern";
const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.4, 10), new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 0.9 })); pole.position.y = 1.2; pole.castShadow = true; lantern.add(pole);
const glow = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffd080, emissive: 0xffa040, emissiveIntensity: 3 })); glow.position.y = 2.35; lantern.add(glow);
const light = new THREE.PointLight(0xffb060, 6, 10, 2); light.position.y = 2.35; lantern.add(light);
lantern.position.set(1.8, 0, -0.5); scene.add(lantern);
const trees = new THREE.Group(); trees.name = "trees";
for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; const r = 7 + tools.random() * 6; const h = 2 + tools.random() * 2;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, h, 8), new THREE.MeshStandardMaterial({ color: 0x4a3222 })); trunk.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r); trunk.castShadow = true; trees.add(trunk);
  const crown = new THREE.Mesh(new THREE.ConeGeometry(1 + tools.random(), h, 8), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.3, 0.5, 0.25 + tools.random() * 0.1) })); crown.position.set(Math.cos(a) * r, h + h / 2 - 0.5, Math.sin(a) * r); crown.castShadow = true; trees.add(crown); }
scene.add(trees);
return { update(t, p) {
  hero.position.x = -1.5 + p * 2; hero.position.y = Math.abs(Math.sin(t * 6)) * 0.08; hero.rotation.y = 0.3;
  glow.material.emissiveIntensity = 2.5 + Math.sin(t * 9) * 0.5; light.intensity = 5 + Math.sin(t * 9) * 1.2;
  camera.position.set(3.5 - p * 1.2, 2.2 - p * 0.4, 6.5 - p * 1.5); camera.lookAt(hero.position.x, 1.1, 0);
} };`;
}

/** A deterministic scene spec: a lantern alley at night or a forest clearing by day, a hooded kid, a cat, particles and a push-in. */
function threeSpec(seed: string): Record<string, unknown> {
  const night = hash(seed + "n") % 3 !== 1;
  const alley = hash(seed + "a") % 2 === 0;
  const coat = ["#f6c21c", "#d9534f", "#4a90d9", "#5cb85c"][hash(seed) % 4];
  return {
    set: alley
      ? { kind: "alley", ground: "cobblestone", wall: "plaster", plinth: "stone-wall", wood: "dark-wood", roof: "roof-tiles", length: 24, width: 3.4, wallHeight: 2.7, windowChance: 0.45, windowColor: "#ffb46a", windowGlow: night ? 3 : 0.5, seed: hash(seed) % 1000 }
      : { kind: "open", ground: "forest-floor", size: 30, hills: "low", hillColor: "#3d5a4a", scatter: [{ asset: "tree-pine", count: 24, center: [0, -14], radius: 14, scale: [0.9, 1.4], seed: 3 }, { asset: "bush", count: 18, center: [0, -6], radius: 8, scale: [0.6, 1], seed: 5 }, { asset: "rock-moss", count: 8, center: [1, -4], radius: 6, scale: [0.3, 0.6], seed: 9 }], seed: 4 },
    sky: { hdri: night ? "sky-night-moon" : "sky-day", strength: 1, rotation: 30 },
    lighting: { exposure: night ? 0.2 : 0, fog: night ? 0.3 : 0.15, fogColor: night ? "#2a3550" : "#b8c8d8", sun: night ? { color: "#9fb6ff", strength: 0.5, azimuth: -40, elevation: 35 } : { color: "#fff1d0", strength: 2, azimuth: 40, elevation: 45 } },
    lanterns: night
      ? [0, 1, 2, 3, 4, 5].map((i) => ({ id: i === 0 ? "hero-lantern" : `lantern${i + 1}`, position: [i % 2 ? 0.6 : -0.6, i === 0 ? 1.9 : 2.2, -3 - i * 3], radius: i === 0 ? 0.3 : 0.26, color: "#ff9a3c", power: 50 - i * 4, pattern: ["rooftops", "waves", "flowers"][i % 3], patternColor: "#3a2a5a", emptySpot: i === 0, emptySpotFacing: [0.3, 0, 1], hang: true }))
      : [],
    props: [{ id: "pot", asset: "clay-pot", position: [1.4, 0, -2.5], rotation: 20, scale: 1 }, { id: "basket", asset: "basket", position: [-1.4, 0, -4], rotation: -10, scale: 1 }],
    // Generic objects, attachments and tracks: an umbrella that opens, a friend on a chair,
    // a rose handed over, a bicycle crossing, the hero lantern going out.
    objects: [
      { id: "umbrella", preset: "umbrella", colors: { main: "#2f6fd6", accent: "#dddddd" }, open: 0, attach: { to: "hero", point: "hand.r", hold: "raise" } },
      { id: "chair", preset: "chair", position: [-1.0, 0, -4.2], rotation: [0, 25, 0] },
      { id: "bike", preset: "bicycle", position: [-3, 0, -6.5], rotation: [0, 90, 0] },
      {
        id: "rose",
        parts: [
          { shape: "cylinder", size: [0.012, 0.32, 0.012], position: [0, 0.16, 0], color: "#2e7d32" },
          { shape: "sphere", size: [0.07, 0.08, 0.07], position: [0, 0.34, 0], color: "#c62828", roughness: 0.5 },
        ],
        attach: { to: "hero", point: "hand.l", hold: "out" },
      },
    ],
    tracks: [
      { target: "umbrella", property: "open", keys: [[1, 0], [2.5, 1]] },
      { target: "rose", property: "attach", keys: [[5, { to: "friend", point: "hand.r", hold: "out" }]] },
      { target: "bike", property: "position", keys: [[0, [-3, 0, -6.5]], [8, [3, 0, -6.5]]], ease: "linear" },
      ...(night ? [{ target: "hero-lantern", property: "power", keys: [[6, 46], [7, 0]] }] : [{ target: "sun", property: "strength", keys: [[0, 2], [8, 0.6]] }]),
    ],
    characters: [
      { id: "hero", kind: "human", model: "kid-hooded", colors: { coat, top: coat, pants: "#3a3a48", boots: "#1f5f5e" }, height: 1.35, position: [0.3, -3.6], facing: 20, animation: "idle", lookAt: [-0.6, 2.1, -3] },
      { id: "friend", kind: "human", model: "kid", colors: { coat: "#7e57c2", top: "#7e57c2", hair: "#3b2a1a" }, height: 1.3, position: [-1, -4.2], animation: "sit", attach: { to: "chair", point: "seat" } },
      { id: "cat", kind: "cat", colors: { fur: "#8a8a8c", stripes: "#3c3c40", eyes: "#ffb000", tailTip: "#ffffff" }, height: 0.28, attachTo: "hero", attachPoint: "left_shoulder", position: [0, 0], facing: null, lookAt: [-0.6, 2.1, -3] },
    ],
    particles: { kind: night ? "fireflies" : "dust", count: night ? 80 : 60, color: "#ffc070", secondaryColor: "#8fd4ff", center: [0, 1.6, -4], size: [3, 1.6, 5], brightness: 3, drift: 0.5, seed: 11 },
    camera: { lens: 35, from: { position: [1.0, 1.4, 0.4], target: [0, 1.4, -4] }, to: { position: [0.8, 1.45, -0.6], target: [0, 1.45, -4] }, focus: "hero", fstop: 2.8 },
    post: { bloom: 0.7, vignette: 0.35 },
  };
}

// ---------- lecture decks ----------

const KINDS = ["title", "concept", "process", "data", "comparison", "timeline", "summary"];

function lecturePlan(prompt: string) {
  const text = between(prompt, "STORY");
  const sents = sentences(text);
  const heads = text.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).filter((l) => l && l.length < 40);
  const n = Math.max(4, Math.min(7, Math.ceil(sents.length / 2)));
  const per = Math.max(1, Math.ceil(sents.length / n));
  const scenes = Array.from({ length: n }, (_, i) => {
    const kind = i === 0 ? "title" : i === n - 1 ? "summary" : KINDS[1 + ((i - 1) % 5)];
    const narration = sents.slice(i * per, i * per + 2).join(" ").slice(0, 140) || "핵심 내용을 정리합니다.";
    return {
      title: i === 0 ? heads[0] ?? "강의 제목" : kind === "summary" ? "정리" : heads[i] ?? `핵심 ${i}`,
      summary: narration.slice(0, 50),
      narration,
      duration: Math.max(6, Math.min(16, Math.round(narration.length / 7) + 1)),
      mood: kind,
      visualDescription: `Mock ${kind} slide.`,
      camera: { from: { zoom: 1, x: 0.5, y: 0.5 }, to: { zoom: 1, x: 0.5, y: 0.5 } },
      transition: "fade",
      caption: null,
    };
  });
  return { bible: "Mock deck notes: audience = new employees; numbers: 2021 32, 2022 45, 2023 61, 2024 78 (%).", scenes };
}

function motionSpec(prompt: string): Record<string, unknown> {
  const title = prompt.match(/Slide \d+ of \d+: (.*)/)?.[1] ?? "슬라이드";
  const kind = prompt.match(/\nKind: (.*)/)?.[1]?.trim() ?? "concept";
  const cues = (prompt.split("NARRATION SENTENCES")[1] ?? "").split("\n").filter((l) => /^\d+: /.test(l)).length || 1;
  const c = (k: number) => Math.min(k, cues - 1);
  const head = { id: "headline", type: "text", role: "heading", text: title, box: [7, 8, 70, 10], cue: 0, enter: "rise" };
  switch (kind) {
    case "title":
      return {
        background: "accent",
        decor: "corner",
        elements: [
          { id: "title", type: "text", role: "title", text: title, align: "center", box: [10, 30, 80, 18], at: 0.2, enter: "rise" },
          { id: "subtitle", type: "text", role: "subtitle", text: "MOCK 강의 발표", align: "center", box: [15, 50, 70, 8], at: 0.8, enter: "fade" },
          { id: "rule", type: "shape", shape: "line", color: "text", box: [44, 61, 12, 0.5], at: 1.1, enter: "draw" },
        ],
      };
    case "process":
      return {
        background: "light",
        decor: "band",
        elements: [
          head,
          { id: "steps", type: "steps", direction: "horizontal", box: [7, 30, 86, 40], cue: c(1), items: [{ title: "문제 정의", text: "무엇을 풀지 정합니다" }, { title: "가설 세우기", text: "원인을 추측합니다" }, { title: "실험", text: "작게 시험합니다" }, { title: "확산", text: "효과가 있으면 넓힙니다" }] },
        ],
      };
    case "data":
      return {
        background: "light",
        decor: "none",
        elements: [
          head,
          { id: "chart", type: "chart", chart: "bar", box: [7, 24, 54, 52], cue: c(1), labels: ["2021", "2022", "2023", "2024"], values: [32, 45, 61, 78], unit: "%", highlight: 3, title: "도입률" },
          { id: "big", type: "counter", box: [66, 30, 28, 26], cue: c(1), value: 78, suffix: "%", label: "2024년 도입률" },
          { id: "note", type: "text", role: "caption", text: "MOCK 데이터", box: [66, 60, 28, 6], cue: c(2), enter: "fade" },
        ],
      };
    case "comparison":
      return {
        background: "tint",
        decor: "none",
        elements: [
          head,
          { id: "cards", type: "cards", columns: 3, box: [7, 26, 86, 46], cue: c(1), items: [{ icon: "zap", title: "속도", text: "결과가 빨리 나옵니다" }, { icon: "shield-check", title: "안정성", text: "실수를 줄입니다" }, { icon: "users", title: "협업", text: "팀이 같은 그림을 봅니다" }] },
        ],
      };
    case "timeline":
      return {
        background: "light",
        decor: "grid",
        elements: [
          head,
          { id: "timeline", type: "timeline", box: [7, 28, 86, 44], cue: c(1), items: [{ label: "2021", title: "시작", text: "작은 팀" }, { label: "2022", title: "확장", text: "세 부서" }, { label: "2023", title: "표준화", text: "전사 도입" }, { label: "2024", title: "자동화", text: "도구 연동" }] },
        ],
      };
    case "summary":
      return {
        background: "dark",
        decor: "dots",
        elements: [
          { ...head, color: "text" },
          { id: "points", type: "bullets", marker: "check", box: [7, 26, 60, 46], cue: c(1), items: ["작게 시작해서 빠르게 배웁니다", "숫자로 확인합니다", "팀과 함께 넓힙니다"] },
          { id: "icon", type: "icon", icon: "rocket", box: [72, 30, 20, 30], cue: c(1), enter: "pop" },
        ],
      };
    default:
      return {
        background: "light",
        decor: "band",
        elements: [
          head,
          { id: "points", type: "bullets", marker: "dot", box: [7, 26, 52, 46], cue: c(1), items: ["핵심 개념을 한 문장으로", "왜 중요한지", "어디에 쓰는지"], emphasis: { cue: c(2), kind: "highlight" } },
          { id: "idea", type: "icon", icon: "lightbulb", box: [66, 28, 24, 36], cue: c(1), enter: "pop" },
        ],
      };
  }
}

export async function mockComplete(task: Task, prompt: string): Promise<string> {
  await new Promise((r) => setTimeout(r, 250 + Math.random() * 500));
  switch (task) {
    case "storyboard":
      return JSON.stringify(storyboard(prompt));
    case "visual":
      return JSON.stringify(visual(prompt));
    case "visual-edit":
      return JSON.stringify(visual(prompt, `hsl(${hash(prompt) % 360},80%,50%)`));
    case "element-edit": {
      const art = JSON.parse(between(prompt, "ART") || "{}");
      if (typeof art === "object" && art && "svg" in art) {
        return JSON.stringify({ ...art, svg: String(art.svg).replace(/hsl\((\d+)/, (_m: string, h: string) => `hsl(${(+h + 150) % 360}`), note: "MOCK: 요소 색을 바꿨습니다." });
      }
      return JSON.stringify({ background: background(String(Date.now()), frame(prompt).w, frame(prompt).h), note: "MOCK: 배경을 바꿨습니다." });
    }
    case "html-visual": {
      const { w, h } = frame(prompt);
      return JSON.stringify({ html: htmlScene(prompt.match(/Title: (.*)/)?.[1] ?? "scene", w, h), note: "MOCK: 머리 끄덕임, 팔 흔들기, 달빛, 카메라 밀어 넣기를 넣었습니다." });
    }
    case "html-edit": {
      const { w, h } = frame(prompt);
      return JSON.stringify({ html: htmlScene(String(Date.now()), w, h), note: "MOCK: 장면 색을 바꿨습니다." });
    }
    case "html-element-edit": {
      const el = between(prompt, "ELEMENT");
      return JSON.stringify({ element: el.replace(/^(<\w+)/, "$1 style='filter:hue-rotate(150deg)'"), css: "", note: "MOCK: 요소 색을 바꿨습니다." });
    }
    case "three-visual":
      return JSON.stringify({ code: threeScene(prompt.match(/Title: (.*)/)?.[1] ?? "scene"), note: "MOCK: 3D 세트(바닥, 등불, 나무)와 주인공, 카메라 돌리를 넣었습니다." });
    case "three-edit":
      return JSON.stringify({ code: threeScene(String(Date.now())), note: "MOCK: 3D 장면의 색과 시간대를 바꿨습니다." });
    case "three-element-edit": {
      const code = between(prompt, "CODE");
      const el = prompt.match(/named "([^"]+)"/)?.[1] ?? "";
      // Enlarge the named object right after it is added to the scene (visible, and not overridden by update).
      const marker = `scene.add(${el});`;
      const next = code.includes(marker) ? code.replace(marker, `${marker} ${el}.scale.multiplyScalar(1.5);`) : code;
      return JSON.stringify({ code: next, note: `MOCK: '${el}' 요소를 1.5배 키웠습니다.` });
    }
    case "three-spec":
      return JSON.stringify({ spec: threeSpec(prompt.match(/Title: (.*)/)?.[1] ?? "scene"), note: "MOCK: 등불 골목(또는 숲 공터)과 후드 아이, 고양이, 반딧불, 천천히 밀어 들어가는 카메라를 넣었습니다." });
    case "three-spec-edit":
      return JSON.stringify({ spec: threeSpec(String(Date.now())), note: "MOCK: 장면의 시간대와 세트를 바꿨습니다." });
    case "three-spec-element-edit": {
      const spec = JSON.parse(prompt.match(/CURRENT SPEC\n(.*)\n/)?.[1] ?? "{}") as Record<string, unknown>;
      const el = prompt.match(/id "([^"]+)"/)?.[1] ?? "";
      for (const key of ["characters", "lanterns", "props"]) {
        for (const item of (spec[key] as Record<string, unknown>[] | undefined) ?? []) {
          if (item.id !== el) continue;
          if (typeof item.height === "number") item.height = item.height * 1.2;
          if (typeof item.radius === "number") item.radius = item.radius * 1.4;
          if (typeof item.scale === "number") item.scale = item.scale * 1.5;
          if (item.colors) item.colors = { ...(item.colors as object), coat: "#d9534f", top: "#d9534f", fur: "#c27a3a" };
        }
      }
      return JSON.stringify({ spec, note: `MOCK: '${el}' 요소를 키우고 색을 바꿨습니다.` });
    }
    case "three-spec-check":
      return JSON.stringify({ ok: true, problem: "" });
    case "lecture-plan":
      return JSON.stringify(lecturePlan(prompt));
    case "motion-spec":
      return JSON.stringify({ spec: motionSpec(prompt), note: "MOCK: 제목과 구조 요소를 내레이션에 맞춰 차례로 나타나게 했습니다." });
    case "motion-spec-edit": {
      const spec = JSON.parse(prompt.match(/CURRENT SPEC\n(.*)\n/)?.[1] ?? "{}") as Record<string, unknown>;
      spec.background = spec.background === "dark" ? "light" : "dark";
      return JSON.stringify({ spec, note: "MOCK: 슬라이드 배경을 바꿨습니다." });
    }
    case "motion-spec-element-edit": {
      const spec = JSON.parse(prompt.match(/CURRENT SPEC\n(.*)\n/)?.[1] ?? "{}") as { elements?: Record<string, unknown>[] };
      const el = prompt.match(/id "([^"]+)"/)?.[1] ?? "";
      for (const item of spec.elements ?? []) {
        if (item.id !== el) continue;
        item.color = "accent2";
        item.emphasis = { at: 0.5, kind: "pulse" };
        if (Array.isArray(item.box)) item.box = (item.box as number[]).map((v, i) => (i >= 2 ? v * 1.1 : v));
      }
      return JSON.stringify({ spec, note: `MOCK: '${el}' 요소를 키우고 강조했습니다.` });
    }
    case "lineart-spec":
      return JSON.stringify({ spec: lineartSpec(prompt.match(/Title: (.*)/)?.[1] ?? "scene"), note: "MOCK: 거리에 집과 가게를 세우고 걷는 사람들을 넣었습니다." });
    case "lineart-spec-edit": {
      const spec = JSON.parse(prompt.match(/CURRENT SPEC\n(.*)\n/)?.[1] ?? "{}") as Record<string, unknown>;
      spec.time = spec.time === "night" ? "day" : "night";
      return JSON.stringify({ spec, note: "MOCK: 장면의 시간대를 바꿨습니다." });
    }
    case "lineart-spec-element-edit": {
      const spec = JSON.parse(prompt.match(/CURRENT SPEC\n(.*)\n/)?.[1] ?? "{}") as Record<string, Record<string, unknown>[] | undefined>;
      const el = prompt.match(/id "([^"]+)"/)?.[1] ?? "";
      for (const item of [...(spec.figures ?? []), ...(spec.props ?? [])]) {
        if (item.id !== el) continue;
        item.accent = "#3f6b8a";
        if ("hat" in item) item.hat = item.hat === "straw" ? "cap" : "straw";
      }
      return JSON.stringify({ spec, note: `MOCK: '${el}'의 색과 모자를 바꿨습니다.` });
    }
    case "edit-plan":
      return JSON.stringify(editPlan(prompt));
    case "style":
      return JSON.stringify({
        styleGuide: "Mock style guide: pastel palette (#F6D6AD, #9AD0C2, #2D3047), soft rounded shapes, no outlines.",
        summary: "MOCK: 파스텔 톤의 부드러운 플랫 일러스트 스타일입니다.",
      });
  }
}
