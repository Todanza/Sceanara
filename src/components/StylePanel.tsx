import type { Aspect, Project } from "../types";
import { importReference } from "../lib/references";
import { pickFiles } from "../lib/platform";
import { NarrationSettings } from "./NarrationSettings";
import { SceneFormatSettings } from "./SceneFormatSettings";
import type { Settings } from "../types";
import { THEMES } from "../lib/motion-themes";
import { ProductionBible } from "./ProductionBible";

const PRESETS = [
  "따뜻한 색감의 플랫 일러스트, 부드러운 그라디언트, 그림책 느낌",
  "수채화 느낌의 번짐과 종이 질감, 파스텔 톤",
  "일본 애니메이션 셀 스타일, 선명한 외곽선과 하이라이트",
  "미니멀 기하학 도형, 제한된 3색 팔레트",
  "흑백 누아르, 강한 명암 대비와 실루엣",
  "레트로 8비트 픽셀 아트",
];

interface Props {
  project: Project;
  update: (fn: (p: Project) => Project) => void;
  busy: boolean;
  onAnalyze: () => void;
  onGenerateNarration: () => void;
  settings: Settings;
  log: (m: string, level?: "info" | "error") => void;
}

export function StylePanel({ project, update, busy, onAnalyze, onGenerateNarration, settings, log }: Props) {
  const st = project.style;
  const set = (patch: Partial<typeof st>) => update((p) => ({ ...p, style: { ...p.style, ...patch } }));

  const addRefs = async () => {
    const files = await pickFiles("image/*,video/*,.mp4,.mov,.webm", true);
    for (const f of files) {
      try {
        const ref = await importReference(f);
        update((p) => ({ ...p, references: [...p.references, ref] }));
        log(`레퍼런스 추가: ${f.name}${ref.kind === "video" ? ` (프레임 ${ref.frames.length}장 추출)` : ""}`);
      } catch (e) {
        log(`레퍼런스 추가 실패 (${f.name}): ${e instanceof Error ? e.message : e}`, "error");
      }
    }
  };

  const lecture = project.kind === "lecture";

  return (
    <div className="panel-body">
      {lecture ? (
        <div className="field">
          <label>발표 테마</label>
          <div className="themes">
            {THEMES.map((t) => (
              <button key={t.id} className={`theme ${st.theme === t.id ? "on" : ""}`} onClick={() => set({ theme: t.id })}>
                <span className="swatches">
                  {[t.colors.page, t.colors.accentBg, t.colors.accent, t.colors.accent2, t.colors.text].map((c, i) => (
                    <span key={i} style={{ background: c }} />
                  ))}
                </span>
                <span className="theme-name">{t.name}</span>
                <span className="muted small-text">{t.description}</span>
              </button>
            ))}
          </div>
          <div className="muted small-text">테마는 색·글꼴·크기·움직임만 정합니다. 바꾸면 이미 만든 슬라이드도 다시 생성하지 않고 바로 바뀝니다.</div>
        </div>
      ) : (
      <div className="field">
        <label>그림 스타일</label>
        <textarea rows={3} value={st.artStyle} onChange={(e) => set({ artStyle: e.target.value })} />
        <div className="chips">
          {PRESETS.map((p) => (
            <button key={p} className={`chip ${st.artStyle === p ? "on" : ""}`} onClick={() => set({ artStyle: p })}>
              {p.split(",")[0]}
            </button>
          ))}
        </div>
      </div>
      )}

      <div className="grid2">
        <div className="field">
          <label>화면 비율</label>
          <select value={st.aspect} onChange={(e) => set({ aspect: e.target.value as Aspect })}>
            <option value="16:9">16:9 가로</option>
            <option value="9:16">9:16 세로 (쇼츠)</option>
            <option value="1:1">1:1 정사각</option>
          </select>
        </div>
        <div className="field">
          <label>해상도</label>
          <select value={st.resolution} onChange={(e) => set({ resolution: +e.target.value as 720 | 1080 })}>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
          </select>
        </div>
        <div className="field">
          <label>프레임</label>
          <select value={st.fps} onChange={(e) => set({ fps: +e.target.value as 24 | 30 })}>
            <option value={24}>24 fps</option>
            <option value={30}>30 fps</option>
          </select>
        </div>
        <div className="field">
          <label>자막·내레이션 언어</label>
          <input value={st.language} onChange={(e) => set({ language: e.target.value })} />
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={st.subtitles} onChange={(e) => set({ subtitles: e.target.checked })} /> 자막 표시
      </label>

      {!lecture && <SceneFormatSettings project={project} update={update} settings={settings} log={log} />}

      <NarrationSettings project={project} update={update} busy={busy} onGenerate={onGenerateNarration} log={log} />

      {!lecture && (
        <>
      <div className="section-title">레퍼런스 (선택)</div>
      <div className="muted small-text">
        비슷한 느낌으로 만들고 싶은 이미지나 동영상을 추가하세요. 동영상은 프레임 몇 장을 추출해서 분석합니다.
      </div>
      <div className="refs">
        {project.references.map((r) => (
          <div key={r.id} className="ref">
            <div className="ref-frames">
              {r.frames.slice(0, 3).map((f, i) => (
                <img key={i} src={f} alt="" />
              ))}
            </div>
            <div className="ref-meta">
              <div className="ellipsis">
                {r.kind === "video" ? "🎞" : "🖼"} {r.name}
              </div>
              <input
                placeholder="참고할 점 (예: 색감만, 카메라 움직임)"
                value={r.note}
                onChange={(e) =>
                  update((p) => ({ ...p, references: p.references.map((x) => (x.id === r.id ? { ...x, note: e.target.value } : x)) }))
                }
              />
            </div>
            <button className="icon" title="삭제" onClick={() => update((p) => ({ ...p, references: p.references.filter((x) => x.id !== r.id) }))}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="row">
        <button onClick={addRefs}>이미지·동영상 추가</button>
        <button className="primary" disabled={busy || !project.references.length} onClick={onAnalyze}>
          스타일 분석
        </button>
      </div>
      <div className="field">
        <label>스타일 가이드 (분석 결과, 직접 수정 가능 · 비우면 사용 안 함)</label>
        <textarea rows={7} value={project.styleGuide} onChange={(e) => update((p) => ({ ...p, styleGuide: e.target.value }))} />
      </div>
        </>
      )}
      {!lecture && <ProductionBible project={project} update={update} log={log} />}
      {project.bible && (
        <details className="field">
          <summary>{lecture ? "발표 자료 메모 (자동 생성: 청중, 핵심 용어, 자료 속 숫자)" : "등장인물·배경 설정 (자동 생성)"}</summary>
          <textarea rows={6} value={project.bible} onChange={(e) => update((p) => ({ ...p, bible: e.target.value }))} />
        </details>
      )}
    </div>
  );
}
