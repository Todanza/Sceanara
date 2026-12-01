import { useMemo } from "react";
import type { Project, ProjectKind } from "../types";
import { excerpt, parseStory } from "../lib/story";
import { STORY_ACCEPT, readStoryFile } from "../lib/documents";
import { pickFiles } from "../lib/platform";

interface Props {
  project: Project;
  update: (fn: (p: Project) => Project) => void;
  busy: boolean;
  onGenerate: () => void;
  log: (m: string, level?: "info" | "error") => void;
}

/** Heading text without the markdown "#" marker added for styled headings. */
const plain = (t: string) => t.replace(/^#{1,4}\s+/, "");

export function StoryPanel({ project, update, busy, onGenerate, log }: Props) {
  const paragraphs = useMemo(() => parseStory(project.story.text), [project.story.text]);
  const headings = paragraphs.filter((p) => p.isHeading);
  const last = Math.max(0, paragraphs.length - 1);
  const start = Math.min(project.range.start, last);
  const end = Math.min(Math.max(project.range.end, start), last);
  const text = useMemo(() => excerpt(paragraphs, { start, end }), [paragraphs, start, end]);

  const open = async () => {
    const [file] = await pickFiles(STORY_ACCEPT);
    if (!file) return;
    let content: string;
    try {
      content = await readStoryFile(file);
    } catch (e) {
      log(e instanceof Error ? e.message : String(e), "error");
      return;
    }
    const parsed = parseStory(content);
    const count = parsed.length;
    log(`${project.kind === "lecture" ? "강의 자료" : "이야기"}를 불러왔습니다: ${file.name} (문단 ${count}개, 장 ${parsed.filter((p) => p.isHeading).length}개, ${content.length.toLocaleString()}자)`);
    update((p) => ({
      ...p,
      name: p.scenes.length ? p.name : file.name.replace(/\.[^.]+$/, ""),
      story: { fileName: file.name, text: content },
      range: { start: 0, end: Math.max(0, count - 1) },
    }));
  };

  const lecture = project.kind === "lecture";
  // Lecture slides carry their own text, so subtitles start off there (the user can turn them back on).
  const setKind = (kind: ProjectKind) => update((p) => (p.kind === kind ? p : { ...p, kind, style: { ...p.style, subtitles: kind === "story" } }));

  const setRange = (s: number, e: number) => update((p) => ({ ...p, range: { start: s, end: e } }));
  const chapterRange = (headingIndex: number) => {
    const h = headings[headingIndex];
    const next = headings[headingIndex + 1];
    setRange(h.index, next ? next.index - 1 : last);
  };
  const label = (i: number) => {
    const p = paragraphs[i];
    const t = plain(p.text).replace(/\s+/g, " ");
    return `${i + 1}. ${p.isHeading ? "■ " : ""}${t.length > 34 ? `${t.slice(0, 34)}…` : t}`;
  };

  return (
    <div className="panel-body">
      <div className="seg">
        <button className={lecture ? "" : "on"} onClick={() => setKind("story")} disabled={busy}>
          이야기 영상
        </button>
        <button className={lecture ? "on" : ""} onClick={() => setKind("lecture")} disabled={busy}>
          강의 발표
        </button>
      </div>
      {lecture && <div className="muted small-text">강의 자료로 모션그래픽 슬라이드를 만들고, 발표자 내레이션에 맞춰 요소가 하나씩 나타납니다. 테마는 스타일 탭에서 고릅니다.</div>}
      <div className="row">
        <button onClick={open}>{lecture ? "강의 자료 열기" : "이야기 파일 열기"}</button>
        <span className="muted ellipsis">{project.story.fileName || ".txt · .md · .docx · .hwpx"}</span>
      </div>
      {paragraphs.length > 0 && (
        <>
          <div className="stat">
            문단 {paragraphs.length}개 · 전체 {project.story.text.length.toLocaleString()}자
          </div>

          {headings.length > 0 && (
            <div className="field">
              <label>장(章) 빠른 선택</label>
              <div className="chips">
                {headings.map((h, i) => (
                  <button key={h.index} className={`chip ${start === h.index ? "on" : ""}`} onClick={() => chapterRange(i)}>
                    {plain(h.text).length > 18 ? `${plain(h.text).slice(0, 18)}…` : plain(h.text)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="field">
            <label>읽을 범위</label>
            <select value={start} onChange={(e) => setRange(+e.target.value, Math.max(+e.target.value, end))}>
              {paragraphs.map((p) => (
                <option key={p.index} value={p.index}>
                  시작 · {label(p.index)}
                </option>
              ))}
            </select>
            <select value={end} onChange={(e) => setRange(Math.min(start, +e.target.value), +e.target.value)}>
              {paragraphs.map((p) => (
                <option key={p.index} value={p.index}>
                  끝 · {label(p.index)}
                </option>
              ))}
            </select>
            <div className="row">
              <button className="small" onClick={() => setRange(0, last)}>
                전체
              </button>
              <span className="muted">
                선택: 문단 {Math.abs(end - start) + 1}개 · {text.length.toLocaleString()}자
              </span>
            </div>
          </div>

          <div className="field">
            <label>{lecture ? "목표 발표 길이 (초)" : "목표 영상 길이 (초)"}</label>
            <input
              type="number"
              min={10}
              max={1800}
              value={project.style.targetSeconds}
              onChange={(e) => update((p) => ({ ...p, style: { ...p.style, targetSeconds: Math.max(10, +e.target.value || 60) } }))}
            />
          </div>

          <div className="excerpt">{text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text}</div>

          <button className="primary block" disabled={busy || !text.trim()} onClick={onGenerate}>
            {lecture ? (project.scenes.length ? "발표 구성 다시 생성" : "발표 구성 생성") : project.scenes.length ? "스토리보드 다시 생성" : "스토리보드 생성"}
          </button>
          {project.scenes.length > 0 && <div className="muted small-text">다시 생성하면 기존 {lecture ? "슬라이드" : "장면"}를 대체합니다. 되돌리기(⌘Z)로 복구할 수 있습니다.</div>}
        </>
      )}
    </div>
  );
}
