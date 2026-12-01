// 작품 바이블(고정 인물·룩) 시험 — 실행: pnpm dlx tsx dev/test-production-bible.ts
import { parseProductionBible, castBlock, lookBlock, paletteDrift, tokenProblems, castTagRule } from "../src/lib/production-bible";
import { newProject, normalizeProject } from "../src/types";
import { storyboardPrompt, visualPrompt } from "../src/lib/prompts";
let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const md = `# 캐릭터
## 춘향
토큰: young Korean woman, early 20s, slim, long black braid, pale jade jeogori, deep red chima
메모: 가락지
## 월매
### 고정 토큰
\`\`\`
middle-aged Korean woman, stout, grey-streaked bun, indigo apron over faded yellow jeogori
\`\`\`
# 룩
앵커: ink-wash Joseon dusk, warm paper texture
팔레트: #b3412d, #3f6b8a, #d08a2e
금지: neon colours, modern objects
`;
const b = parseProductionBible(md);
ok(b.cast.length === 2, "markdown: 인물 둘");
ok(b.cast[0].name === "춘향" && b.cast[0].token.startsWith("young Korean"), "토큰: 줄 읽기");
ok(b.cast[1].token.startsWith("middle-aged"), "고정 토큰 + 펜스 블록 읽기");
ok(b.cast[0].notes === "가락지", "메모");
ok(b.look.palette.length === 3 && b.look.anchor.includes("ink-wash") && b.look.negative.includes("neon"), "룩 셋");
const j = parseProductionBible(JSON.stringify({ cast: [{ name: "몽룡", token: "young scholar" }], look: { palette: ["#123456"] } }));
ok(j.cast[0].name === "몽룡" && j.look.palette[0] === "#123456", "JSON 읽기");
ok(tokenProblems({ id: "x", name: "a", token: "woman in dramatic backlit lighting", notes: "" }).some((s) => s.includes("조명")), "금지 낱말 적발");
ok(tokenProblems({ id: "x", name: "a", token: Array(41).fill("w").join(" "), notes: "" }).some((s) => s.includes("41")), "40단어 상한");
const p = { ...newProject(), cast: b.cast, look: b.look };
const sb = storyboardPrompt(p, "story", 0, 1, 30, []);
ok(sb.includes("FIXED CAST") && sb.includes("춘향: young Korean") && sb.includes('"cast" array'), "스토리보드 지시에 고정 인물 + cast 태그 규칙");
ok(sb.includes("FIXED LOOK") && sb.includes("#b3412d"), "스토리보드 지시에 룩");
const scene: any = { id: "s1", title: "t", summary: "", narration: "", duration: 5, visualDescription: "v", camera: { from: { zoom: 1, x: .5, y: .5 }, to: { zoom: 1, x: .5, y: .5 } }, transition: "fade", background: "", layers: [], status: "pending", cast: ["월매"] };
const vp = visualPrompt(p, scene);
const empty = storyboardPrompt(newProject(), "story", 0, 1, 30, []);
ok(vp.includes("월매: middle-aged") && vp.includes("Fixed cast in this scene: 월매"), "그림 지시: 그 장면 인물");
ok(vp.indexOf("FIXED CAST") < vp.indexOf("SCENE"), "고정 인물이 장면 설명보다 앞");
ok(sb.slice(sb.indexOf("Return:")).includes('"cast": ['), "스토리보드 답 양식에 cast 칸(모델이 양식을 따른다)");
ok(!empty.slice(empty.indexOf("Return:")).includes('"cast": ['), "바이블 없으면 양식에 cast 칸 없음");
ok(!empty.includes("FIXED CAST") && castTagRule(newProject()) === "", "바이블 없으면 지시 그대로(회귀 없음)");
const n = normalizeProject({ name: "old" } as any);
ok(Array.isArray(n.cast) && Array.isArray(n.look.palette), "옛 프로젝트 파일 열기");
const d1 = paletteDrift("<rect fill='#b3412d'/><rect fill='#3f6b8a'/><rect fill='#ffffff'/>", b.look.palette);
ok(!!d1 && d1.ratio === 0, "팔레트 안: 이탈 0 · 흰색 무시");
const d2 = paletteDrift("<rect fill='#00ff00'/><rect fill='#ff00ff'/><rect fill='#b3412d'/>", b.look.palette);
ok(!!d2 && d2.off.length === 2, "팔레트 밖 둘 적발");
ok(paletteDrift("<rect fill='#00ff00'/>", []) === null, "팔레트 없으면 판정 안 함");
console.log(fail ? `실패 ${fail}` : "전부 통과"); process.exit(fail ? 1 : 0);
