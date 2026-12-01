import { useCallback, useEffect, useRef, useState } from "react";
import type { Project, Settings } from "./types";
import { hasHtmlScenes, hasThreeScenes, newProject, normalizeProject } from "./types";
import "./lib/three-scene";
import { setMotionTheme } from "./lib/motion-scene";
import { renderWithWorker } from "./lib/export-remotion";
import { sanitizeHtml } from "./lib/html";
import { Player } from "./components/Player";
import { Timeline } from "./components/Timeline";
import { StoryPanel } from "./components/StoryPanel";
import { StylePanel } from "./components/StylePanel";
import { EditPanel, type EditScope } from "./components/EditPanel";
import { SettingsDialog } from "./components/SettingsDialog";
import { analyzeReferences, applyElementEdit, applyPromptEdit, generateStoryboard, generateVisuals, hasArt, type Ctx } from "./lib/pipeline";
import { exportMp4 } from "./lib/exporter";
import { BACKGROUND_ELEMENT, retainExternal, sceneStarts, sharedCache, totalDuration, type ElementRef } from "./lib/renderer";
import { cancelAll, isCancelled, pickFiles, saveBytes } from "./lib/platform";
import { ensureNarration, fittedScenes, mixNarration } from "./lib/narration";

const SETTINGS_KEY = "scenara.settings";
const AUTOSAVE_KEY = "scenara.autosave";

const DEFAULT_SETTINGS: Settings = {
  provider: "claude",
  model: "",
  effort: "",
  visualModel: "",
  visualEffort: "",
  cliPath: "",
  customCommand: "",
  concurrency: 3,
  timeoutSec: 600,
  chromePath: "",
};

/** HTML scenes are rendered inside the app page, so anything loaded from disk is re-sanitised. */
function sanitizeProject(p: Project): Project {
  return { ...p, scenes: p.scenes.map((s) => (s.format === "html" && s.html ? { ...s, html: sanitizeHtml(s.html) ?? "" } : s)) };
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

interface LogLine {
  time: string;
  msg: string;
  level: "info" | "error";
}

export default function App() {
  const [project, setProject] = useState<Project>(() => sanitizeProject(normalizeProject(loadJson(AUTOSAVE_KEY, newProject()))));
  const projectRef = useRef(project);
  const [settings, setSettings] = useState<Settings>(() => loadJson(SETTINGS_KEY, DEFAULT_SETTINGS));
  const [selected, setSelected] = useState<string[]>([]);
  const [element, setElement] = useState<ElementRef | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [tab, setTab] = useState<"story" | "style">("story");
  const [showSettings, setShowSettings] = useState(false);
  const [editHistory, setEditHistory] = useState<{ scope: string; instruction: string; note: string }[]>([]);
  const undoStack = useRef<Project[]>([]);
  const redoStack = useRef<Project[]>([]);
  const [, setHistoryTick] = useState(0);
  const cancelRef = useRef(false);
  const [stopping, setStopping] = useState(false);
  const logEnd = useRef<HTMLDivElement>(null);

  const update = useCallback((fn: (p: Project) => Project) => {
    projectRef.current = fn(projectRef.current);
    setProject(projectRef.current);
  }, []);

  const log = useCallback((msg: string, level: "info" | "error" = "info") => {
    const time = new Date().toLocaleTimeString("ko-KR", { hour12: false });
    setLogs((l) => [...l.slice(-300), { time, msg, level }]);
  }, []);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }, [settings]);

  // Autosave (best effort: very large projects may exceed browser storage).
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
      } catch {
        /* ignore quota errors */
      }
    }, 1000);
    sharedCache.retain(project.scenes);
    retainExternal(project.scenes);
    void sharedCache.loadScenes(project.scenes);
    return () => clearTimeout(id);
  }, [project]);

  // Keep selection valid when scenes change.
  useEffect(() => {
    setSelected((sel) => sel.filter((id) => project.scenes.some((s) => s.id === id)));
    setElement((el) => {
      if (!el) return el;
      const s = project.scenes.find((x) => x.id === el.sceneId);
      if (!s) return null;
      if (el.element === BACKGROUND_ELEMENT) return el;
      if (s.format === "html") return s.html?.includes(el.element.startsWith("#") ? el.element.slice(1) : el.element.replace(/^\[data-name="|"\]$/g, "")) ? el : null;
      if (s.format === "three") return s.three?.code.includes(el.element) || JSON.stringify(s.three?.spec ?? "").includes(`"${el.element}"`) ? el : null;
      if (s.format === "motion") return JSON.stringify(s.motion?.spec ?? "").includes(`"${el.element}"`) ? el : null;
      if (s.format === "lineart") return JSON.stringify(s.lineart?.spec ?? "").includes(`"${el.element}"`) ? el : null;
      return s.layers.some((l) => l.name === el.element) ? el : null;
    });
  }, [project.scenes]);

  // An element only stays selected while its scene is the single selected scene.
  useEffect(() => {
    setElement((el) => (el && selected.length === 1 && selected[0] === el.sceneId ? el : null));
  }, [selected]);

  const onPick = (ref: ElementRef | null) => {
    if (!ref) return;
    setSelected([ref.sceneId]);
    setElement(ref);
  };

  const snapshot = () => {
    undoStack.current = [...undoStack.current.slice(-40), projectRef.current];
    redoStack.current = [];
    setHistoryTick((n) => n + 1);
  };
  const undo = () => {
    const prev = undoStack.current.pop();
    if (!prev || busy) return;
    redoStack.current.push(projectRef.current);
    update(() => prev);
    setHistoryTick((n) => n + 1);
  };
  const redo = () => {
    const next = redoStack.current.pop();
    if (!next || busy) return;
    undoStack.current.push(projectRef.current);
    update(() => next);
    setHistoryTick((n) => n + 1);
  };

  // Before children draw (their effects run before this component's): slides use the project's theme.
  setMotionTheme(project.style.theme);

  const ctx: Ctx = { settings, get: () => projectRef.current, update, log, cancelled: () => cancelRef.current, playhead: () => time };

  const run = async (label: string, fn: () => Promise<void>, withSnapshot = true) => {
    if (busy) return;
    if (withSnapshot) snapshot();
    cancelRef.current = false;
    setBusy(label);
    setPlaying(false);
    try {
      await fn();
      if (cancelRef.current) log(`${label}: 중지했습니다`);
    } catch (e) {
      if (cancelRef.current || isCancelled(e)) log(`${label}: 중지했습니다`);
      else log(`${label} 실패: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      if (cancelRef.current) {
        // Nothing may be left looking like it is still being drawn.
        update((p) => ({
          ...p,
          scenes: p.scenes.map((s) => (s.status === "generating" ? { ...s, status: hasArt(s) ? "ready" : "pending" } : s)),
        }));
      }
      setStopping(false);
      setBusy(null);
    }
  };

  const onStop = () => {
    if (cancelRef.current) return;
    cancelRef.current = true;
    setStopping(true);
    void cancelAll();
  };

  const onGenerate = () =>
    run(projectRef.current.kind === "lecture" ? "발표 구성 생성" : "스토리보드 생성", async () => {
      setSelected([]);
      setTime(0);
      await generateStoryboard(ctx);
      const p = projectRef.current;
      log(p.kind === "lecture" ? `슬라이드 ${p.scenes.length}장, 총 ${totalDuration(p.scenes).toFixed(1)}초 발표를 만들었습니다` : `장면 ${p.scenes.length}개, 총 ${totalDuration(p.scenes).toFixed(1)}초 영상을 만들었습니다`);
    });

  const onAnalyze = () =>
    run(
      "레퍼런스 분석",
      async () => {
        const summary = await analyzeReferences(ctx);
        log(`스타일 분석 완료: ${summary}`);
      },
      false,
    );

  const onApplyEdit = (instruction: string, scope: EditScope) =>
    run("프롬프트 편집", async () => {
      if (scope === "element" && element) {
        const note = await applyElementEdit(ctx, element.sceneId, element.element, instruction);
        const label = element.element === BACKGROUND_ELEMENT ? "배경" : element.element;
        setEditHistory((h) => [...h, { scope: `요소: ${label}`, instruction, note }]);
        return;
      }
      const whole = scope === "whole";
      const note = await applyPromptEdit(ctx, whole ? null : selected, instruction);
      setEditHistory((h) => [...h, { scope: whole ? "전체" : `장면 ${selected.length}개`, instruction, note }]);
    });

  /** Generates missing narration audio and applies the scene-length rule. */
  const prepareNarration = async (): Promise<boolean> => {
    const p = projectRef.current;
    if (p.style.narration.engine === "none") return false;
    const r = await ensureNarration(p, { log, cancelled: () => cancelRef.current });
    if (r.missing) log(`음성이 없는 장면 ${r.missing}개는 자막만 나옵니다`, "error");
    const fitted = fittedScenes(projectRef.current);
    if (fitted) {
      update((q) => ({ ...q, scenes: fitted }));
      log(`음성 길이에 맞춰 장면 길이를 조정했습니다 (총 ${totalDuration(fitted).toFixed(1)}초)`);
    }
    return true;
  };

  const onGenerateNarration = () =>
    run("내레이션 음성 만들기", async () => {
      await prepareNarration();
      log("내레이션 음성 준비가 끝났습니다. 재생해서 확인하세요.");
    });

  const onRegenerate = (ids: string[]) => run("그림 다시 생성", () => generateVisuals(ctx, ids));

  const onDelete = (ids: string[]) => {
    snapshot();
    update((p) => ({ ...p, scenes: p.scenes.filter((s) => !ids.includes(s.id)) }));
  };

  const onMove = (id: string, dir: -1 | 1) => {
    const i = projectRef.current.scenes.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= projectRef.current.scenes.length) return;
    snapshot();
    update((p) => {
      const scenes = [...p.scenes];
      [scenes[i], scenes[j]] = [scenes[j], scenes[i]];
      return { ...p, scenes };
    });
    setTime(sceneStarts(projectRef.current.scenes)[j] + 0.01);
  };

  const onExport = () =>
    run(
      "MP4 내보내기",
      async () => {
        if (projectRef.current.style.narration.engine !== "none") {
          const before = projectRef.current;
          await prepareNarration();
          if (projectRef.current !== before) {
            undoStack.current = [...undoStack.current.slice(-40), before];
            setHistoryTick((n) => n + 1);
          }
        }
        const p = projectRef.current;
        const missing = p.scenes.filter((s) => !hasArt(s)).length;
        if (missing) log(`그림이 없는 장면 ${missing}개는 빈 화면으로 내보냅니다`, "error");
        setExportProgress(0);
        try {
          const started = performance.now();
          const audio = await mixNarration(p);
          if (hasHtmlScenes(p)) {
            if (hasThreeScenes(p)) throw new Error("HTML 장면과 3D 장면이 함께 있는 프로젝트는 아직 내보낼 수 없습니다. 한 형식으로 통일하세요 (3D 장면은 캔버스로, HTML 장면은 렌더 워커로 내보냅니다).");
            log("HTML 장면이 있어 렌더 워커(Remotion + Chrome)로 내보냅니다. 캔버스 내보내기보다 시간이 더 걸립니다.");
            const out = await renderWithWorker(p, settings, audio, `${p.name || "scenara"}.mp4`, (pr) => {
              setExportProgress(pr.stage === "render" ? pr.fraction : 0);
              if (pr.stage === "bundle" && pr.fraction === 0) log("렌더 워커를 처음 준비하는 중입니다 (한 번만 걸립니다)…");
            });
            if (out) log(`저장했습니다: ${out} (${((performance.now() - started) / 1000).toFixed(1)}초 소요${audio ? ", 음성 포함" : ""})`);
            return;
          }
          const result = await exportMp4(p, sharedCache, setExportProgress, () => cancelRef.current, audio);
          const bytes = result.bytes;
          if (result.warning) log(result.warning, "error");
          log(
            `인코딩 완료: ${(bytes.length / 1048576).toFixed(1)}MB, ${((performance.now() - started) / 1000).toFixed(1)}초 소요${
              result.audio ? `, 음성 포함 (${result.audio.toUpperCase()})` : ""
            }`,
          );
          const path = await saveBytes(bytes, `${p.name || "scenara"}.mp4`, { name: "MP4 video", extensions: ["mp4"] });
          if (path) log(`저장했습니다: ${path}`);
        } finally {
          setExportProgress(null);
        }
      },
      false,
    );

  const onSave = async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(projectRef.current));
    const path = await saveBytes(bytes, `${projectRef.current.name || "scenara"}.scenara.json`, { name: "Scenara project", extensions: ["json"] });
    if (path) log(`프로젝트를 저장했습니다: ${path}`);
  };

  const onOpen = async () => {
    const [file] = await pickFiles(".json,application/json");
    if (!file) return;
    try {
      const p = JSON.parse(await file.text()) as Project;
      if (p.version !== 1 || !Array.isArray(p.scenes)) throw new Error("Scenara 프로젝트 파일이 아닙니다");
      snapshot();
      update(() => sanitizeProject(normalizeProject(p)));
      setSelected([]);
      setTime(0);
      log(`프로젝트를 열었습니다: ${file.name}`);
    } catch (e) {
      log(`열기 실패: ${e instanceof Error ? e.message : e}`, "error");
    }
  };

  const onNew = () => {
    snapshot();
    update(() => newProject());
    setSelected([]);
    setTime(0);
    setEditHistory([]);
  };

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, select");
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void onSave();
      } else if (e.code === "Space" && !typing) {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const providerLabel =
    settings.provider === "claude" ? "Claude Code" : settings.provider === "codex" ? "Codex" : settings.provider === "custom" ? "사용자 명령" : "목업";
  const usesModels = settings.provider === "claude" || settings.provider === "codex";
  const textModel = [settings.model, settings.effort].filter(Boolean).join(" ");
  const drawModel = [settings.visualModel || settings.model, settings.visualEffort || settings.effort].filter(Boolean).join(" ");
  const modelLabel = !usesModels ? "" : textModel === drawModel ? (textModel ? ` · ${textModel}` : "") : ` · ${textModel || "기본"} / 그림 ${drawModel || "기본"}`;

  return (
    <div className="app">
      <header>
        <div className="logo">▶ Scenara</div>
        <input className="project-name" value={project.name} onChange={(e) => update((p) => ({ ...p, name: e.target.value }))} />
        <div className="header-actions">
          <button onClick={onNew} disabled={!!busy}>새로 만들기</button>
          <button onClick={onOpen} disabled={!!busy}>열기</button>
          <button onClick={onSave}>저장</button>
          <button onClick={undo} disabled={!!busy || !undoStack.current.length} title="되돌리기 (⌘Z)">↶</button>
          <button onClick={redo} disabled={!!busy || !redoStack.current.length} title="다시 실행 (⇧⌘Z)">↷</button>
          <button className="provider" onClick={() => setShowSettings(true)} title="AI 모델 설정">
            ● {providerLabel}
            {modelLabel}
          </button>
          <button className="primary" onClick={onExport} disabled={!!busy || !project.scenes.length}>
            MP4 내보내기
          </button>
        </div>
      </header>

      <main>
        <aside className="left">
          <div className="tabs">
            <button className={tab === "story" ? "on" : ""} onClick={() => setTab("story")}>{project.kind === "lecture" ? "강의 자료" : "이야기"}</button>
            <button className={tab === "style" ? "on" : ""} onClick={() => setTab("style")}>
              스타일·레퍼런스{project.references.length ? ` (${project.references.length})` : ""}
            </button>
          </div>
          {tab === "story" ? (
            <StoryPanel project={project} update={update} busy={!!busy} onGenerate={onGenerate} log={log} />
          ) : (
            <StylePanel project={project} update={update} busy={!!busy} onAnalyze={onAnalyze} onGenerateNarration={onGenerateNarration} settings={settings} log={log} />
          )}
        </aside>

        <section className="center">
          <Player project={project} time={time} onTime={setTime} playing={playing} onPlaying={setPlaying} element={element} onPick={onPick} />
          <Timeline project={project} selected={selected} onSelect={setSelected} time={time} onSeek={setTime} />
          <div className="log">
            {busy && (
              <div className="busy">
                <span className="spinner" /> {stopping ? `${busy} 중지하는 중…` : busy}
                {exportProgress !== null && !stopping && ` ${Math.round(exportProgress * 100)}%`}
                <button className="small" disabled={stopping} onClick={onStop}>
                  중지
                </button>
              </div>
            )}
            {logs.map((l, i) => (
              <div key={i} className={`log-line ${l.level}`}>
                <span className="log-time">{l.time}</span> {l.msg}
              </div>
            ))}
            <div ref={logEnd} />
          </div>
        </section>

        <aside className="right">
          <EditPanel
            project={project}
            selected={selected}
            busy={!!busy}
            history={editHistory}
            element={element}
            onElement={setElement}
            onApply={onApplyEdit}
            onRegenerate={onRegenerate}
            onDelete={onDelete}
            onMove={onMove}
          />
        </aside>
      </main>

      {showSettings && <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
