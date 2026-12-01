import { useEffect, useState } from "react";
import type { Project } from "../types";
import { BACKGROUND_ELEMENT, externalRenderer, type ElementRef } from "../lib/renderer";
import { namedElements } from "../lib/html";
import { sceneFormat } from "../types";

export type EditScope = "element" | "scenes" | "whole";

const QUICK = [
  "전체적으로 더 밝고 따뜻한 분위기로 바꿔줘",
  "내레이션을 더 짧고 리듬감 있게 다듬어줘",
  "카메라 움직임을 더 역동적으로 해줘",
  "주인공을 클로즈업으로 보여줘",
  "이 장면을 두 개의 장면으로 나눠줘",
  "밤 장면으로 바꿔줘",
];

const QUICK_LECTURE = [
  "화면 글자를 더 줄이고 핵심만 남겨줘",
  "내레이션을 더 짧고 리듬감 있게 다듬어줘",
  "목록 대신 단계 흐름으로 보여줘",
  "숫자를 그래프로 보여줘",
  "이 슬라이드를 두 장으로 나눠줘",
  "마지막에 핵심 문장을 강조해줘",
];

interface Props {
  project: Project;
  selected: string[];
  busy: boolean;
  history: { scope: string; instruction: string; note: string }[];
  element: ElementRef | null;
  onElement: (ref: ElementRef | null) => void;
  onApply: (instruction: string, scope: EditScope) => void;
  onRegenerate: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}

export function EditPanel({ project, selected, busy, history, element, onElement, onApply, onRegenerate, onDelete, onMove }: Props) {
  const [text, setText] = useState("");
  const [pref, setPref] = useState<EditScope>("scenes");
  const scenes = project.scenes.filter((s) => selected.includes(s.id));
  const single = scenes.length === 1 ? scenes[0] : null;
  const lecture = project.kind === "lecture";
  const elementScene = element ? project.scenes.find((s) => s.id === element.sceneId) : null;
  const htmlElements = elementScene && sceneFormat(elementScene) === "html" ? namedElements(elementScene.html ?? "") : [];
  const elementName = element
    ? element.element === BACKGROUND_ELEMENT
      ? elementScene && sceneFormat(elementScene) !== "svg"
        ? "장면 전체"
        : "배경"
      : (htmlElements.find((e) => e.selector === element.element)?.label ?? element.element)
    : "";
  // Picking an element switches to element scope (see effect below); the user can widen it again.
  const scope: EditScope = pref === "whole" || scenes.length === 0 ? "whole" : pref === "element" && element ? "element" : "scenes";
  const canApply = !busy && text.trim() && project.scenes.length > 0;

  useEffect(() => {
    if (element) setPref("element");
  }, [element]);

  const submit = () => {
    if (!canApply) return;
    onApply(text.trim(), scope);
    setText("");
  };

  return (
    <div className="panel-body">
      <div className="section-title">프롬프트로 편집</div>
      <div className="seg">
        <button className={scope === "element" ? "on" : ""} disabled={!element} onClick={() => setPref("element")} title="미리보기를 클릭하거나 아래 요소 목록에서 고르세요">
          {element ? `요소: ${elementName}` : "요소"}
        </button>
        <button className={scope === "scenes" ? "on" : ""} disabled={!scenes.length} onClick={() => setPref("scenes")}>
          장면 {scenes.length ? `(${scenes.length})` : ""}
        </button>
        <button className={scope === "whole" ? "on" : ""} onClick={() => setPref("whole")}>
          영상 전체
        </button>
      </div>
      <div className="muted small-text">
        {lecture
          ? "미리보기에서 글자·그래프·카드를 클릭하면 그 요소만 고칠 수 있습니다. 같은 자리를 다시 클릭하면 아래에 겹친 요소가 차례로 선택됩니다."
          : "미리보기에서 인물이나 배경을 클릭하면 그 요소만 고칠 수 있습니다. 같은 자리를 다시 클릭하면 아래에 겹친 요소가 차례로 선택됩니다."}
      </div>
      <textarea
        rows={4}
        placeholder={
          lecture
            ? scope === "whole"
              ? "예: 전체를 3분으로 줄이고 마지막에 질문 슬라이드를 추가해줘"
              : scope === "element"
                ? `예: ${elementName}을(를) 더 크게 하고 두 번째 문장에서 나타나게 해줘`
                : "예: 비교를 표 대신 카드 두 장으로 보여줘"
            : scope === "whole"
            ? "예: 전체 길이를 40초로 줄이고 마지막에 여운이 남는 장면을 추가해줘"
            : scope === "element"
              ? `예: ${elementName === "배경" ? "하늘을 노을빛으로 바꿔줘" : `${elementName}의 옷을 파란색으로 바꾸고 웃는 표정으로 해줘`}`
              : "예: 하늘을 노을빛으로 바꾸고 주인공이 왼쪽으로 걸어가게 해줘"
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
        }}
      />
      <div className="chips">
        {(lecture ? QUICK_LECTURE : QUICK).map((q) => (
          <button key={q} className="chip" onClick={() => setText(q)}>
            {q}
          </button>
        ))}
      </div>
      <button className="primary block" disabled={!canApply} onClick={submit}>
        {scope === "whole" ? "전체에 적용" : scope === "element" ? `'${elementName}'에만 적용` : `선택한 장면 ${scenes.length}개에 적용`} <span className="kbd">⌘↵</span>
      </button>

      {scenes.length > 0 && (
        <div className="row wrap">
          <button className="small" disabled={busy} onClick={() => onRegenerate(scenes.map((s) => s.id))}>
            {lecture ? "슬라이드 다시 생성" : "그림 다시 생성"}
          </button>
          {single && (
            <>
              <button className="small" disabled={busy} onClick={() => onMove(single.id, -1)}>
                ← 앞으로
              </button>
              <button className="small" disabled={busy} onClick={() => onMove(single.id, 1)}>
                뒤로 →
              </button>
            </>
          )}
          <button className="small danger" disabled={busy} onClick={() => onDelete(scenes.map((s) => s.id))}>
            삭제
          </button>
        </div>
      )}

      {single && (
        <div className="scene-detail">
          <div className="section-title">
            {project.scenes.indexOf(single) + 1}. {single.title}
          </div>
          <dl>
            <dt>길이</dt>
            <dd>
              {single.duration.toFixed(1)}초 · {single.transition === "fade" ? "페이드" : "컷"} · {single.mood}
            </dd>
            <dt>내용</dt>
            <dd>{single.summary}</dd>
            <dt>내레이션</dt>
            <dd>{single.narration}</dd>
            {single.caption && (
              <>
                <dt>캡션</dt>
                <dd>{single.caption.text}</dd>
              </>
            )}
          </dl>
          <div className="field">
            <label>요소 (클릭해서 선택)</label>
            <div className="chips">
              {(sceneFormat(single) === "html"
                ? [{ key: BACKGROUND_ELEMENT, label: "장면 전체" }, ...namedElements(single.html ?? "").map((e) => ({ key: e.selector, label: e.label }))]
                : externalRenderer(single)
                  ? [{ key: BACKGROUND_ELEMENT, label: "장면 전체" }, ...externalRenderer(single)!.elements(single)]
                  : [{ key: BACKGROUND_ELEMENT, label: "배경" }, ...single.layers.map((l) => ({ key: l.name, label: l.name }))]
              ).map(({ key, label }) => {
                const on = element?.sceneId === single.id && element.element === key;
                return (
                  <button key={key} className={`chip ${on ? "on" : ""}`} onClick={() => onElement(on ? null : { sceneId: single.id, element: key })}>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <details>
            <summary>그림 설명 (모델용)</summary>
            <p className="muted">{single.visualDescription}</p>
          </details>
          {single.error && <div className="error-box">{single.error}</div>}
        </div>
      )}
      {scenes.length > 1 && <div className="muted">장면 {scenes.length}개를 선택했습니다. ⌘/Ctrl+클릭, Shift+클릭으로 선택을 바꿀 수 있습니다.</div>}

      {history.length > 0 && (
        <>
          <div className="section-title">편집 기록</div>
          <ul className="edit-history">
            {history
              .slice()
              .reverse()
              .map((h, i) => (
                <li key={i}>
                  <span className="tag">{h.scope}</span> {h.instruction}
                  {h.note && <div className="muted">{h.note}</div>}
                </li>
              ))}
          </ul>
        </>
      )}
    </div>
  );
}
