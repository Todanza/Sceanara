import type { CastMember, Project } from "../types";
import { pickFiles } from "../lib/platform";
import { TOKEN_WORD_LIMIT, newCastMember, parseProductionBible, tokenProblems, wordCount } from "../lib/production-bible";

interface Props {
  project: Project;
  update: (fn: (p: Project) => Project) => void;
  log: (m: string, level?: "info" | "error") => void;
}

/**
 * Characters and look fixed by the author. Unlike the model's own bible these
 * are never rewritten by the storyboard or edits, and they lead every scene prompt.
 */
export function ProductionBible({ project, update, log }: Props) {
  const { cast, look } = project;
  const setCast = (fn: (c: CastMember[]) => CastMember[]) => update((p) => ({ ...p, cast: fn(p.cast) }));
  const patch = (id: string, change: Partial<CastMember>) => setCast((c) => c.map((m) => (m.id === id ? { ...m, ...change } : m)));
  const setLook = (change: Partial<Project["look"]>) => update((p) => ({ ...p, look: { ...p.look, ...change } }));

  const importFile = async () => {
    const [f] = await pickFiles(".md,.txt,.json", false);
    if (!f) return;
    try {
      const got = parseProductionBible(await f.text());
      update((p) => {
        const byName = new Map(p.cast.map((m) => [m.name.trim(), m]));
        for (const m of got.cast) {
          const old = byName.get(m.name.trim());
          byName.set(m.name.trim(), old ? { ...old, token: m.token || old.token, notes: m.notes || old.notes } : m);
        }
        const lk = got.look;
        return {
          ...p,
          cast: [...byName.values()],
          look: {
            anchor: lk.anchor || p.look.anchor,
            palette: lk.palette.length ? lk.palette : p.look.palette,
            negative: lk.negative || p.look.negative,
            notes: lk.notes || p.look.notes,
          },
        };
      });
      log(`작품 바이블 불러옴 (${f.name}): 인물 ${got.cast.length}명${got.look.anchor || got.look.palette.length ? " · 룩" : ""}`);
    } catch (e) {
      log(`작품 바이블 불러오기 실패 (${f.name}): ${e instanceof Error ? e.message : e}`, "error");
    }
  };

  return (
    <details className="field" open={cast.length > 0 || !!look.anchor}>
      <summary>작품 바이블 · 인물과 룩 고정 (모델이 바꾸지 않고, 모든 장면 지시에 맨 앞으로 들어갑니다)</summary>
      <div className="muted small-text">
        인물마다 고정 토큰을 영어 한 문장으로 적습니다(얼굴·나이·체격·머리·옷·색). 조명·앵글·표정은 넣지 않습니다. 상한 {TOKEN_WORD_LIMIT}단어.
      </div>
      {cast.map((m) => {
        const problems = tokenProblems(m);
        return (
          <div key={m.id} className="field" style={{ borderLeft: "2px solid var(--muted)", paddingLeft: 8 }}>
            <div className="row">
              <input placeholder="이름 (이야기 속 이름 그대로)" value={m.name} onChange={(e) => patch(m.id, { name: e.target.value })} />
              <button className="icon" title="삭제" onClick={() => setCast((c) => c.filter((x) => x.id !== m.id))}>
                ✕
              </button>
            </div>
            <textarea
              rows={3}
              placeholder="young Korean woman, early 20s, slim, long black hair in a single braid, pale jade jeogori, deep red chima"
              value={m.token}
              onChange={(e) => patch(m.id, { token: e.target.value })}
            />
            <input placeholder="메모 (선택)" value={m.notes} onChange={(e) => patch(m.id, { notes: e.target.value })} />
            <div className={problems.length ? "small-text" : "muted small-text"} style={problems.length ? { color: "var(--danger)" } : undefined}>
              {problems.length ? problems.join(" · ") : `${wordCount(m.token)}단어`}
            </div>
          </div>
        );
      })}
      <div className="row">
        <button onClick={() => setCast((c) => [...c, newCastMember()])}>인물 추가</button>
        <button onClick={importFile}>파일에서 불러오기 (.md · .json)</button>
      </div>
      <label>룩 앵커 (영화 전체의 한 가지 시각 서명)</label>
      <input value={look.anchor} placeholder="ink-wash Joseon street at dusk, warm paper texture, low saturation" onChange={(e) => setLook({ anchor: e.target.value })} />
      <label>팔레트 (#색 쉼표로 · 그림이 크게 벗어나면 로그에 알림)</label>
      <div className="row">
        <input
          value={look.palette.join(", ")}
          placeholder="#b3412d, #3f6b8a, #d08a2e"
          onChange={(e) => setLook({ palette: e.target.value.split(/[\s,]+/).filter(Boolean) })}
        />
        <span className="swatches">
          {look.palette.filter((c) => /^#[0-9a-fA-F]{3,6}$/.test(c)).map((c, i) => (
            <span key={i} style={{ background: c, display: "inline-block", width: 14, height: 14, borderRadius: 3, marginLeft: 2 }} />
          ))}
        </span>
      </div>
      <label>절대 넣지 않을 것</label>
      <input value={look.negative} placeholder="neon colours, modern objects, text in the image" onChange={(e) => setLook({ negative: e.target.value })} />
    </details>
  );
}
