import { useEffect, useRef, useState } from "react";
import type { Project, Scene } from "../types";
import { designSize } from "../types";
import { drawFrame, sceneAt, sceneStarts, sharedCache, subscribeExternal } from "../lib/renderer";
import { HtmlThumb } from "./HtmlStage";
import { sceneFormat } from "../types";

function Thumb({ project, scene }: { project: Project; scene: Scene }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const offA = sharedCache.subscribe(bump);
    const offB = subscribeExternal(bump);
    return () => {
      offA();
      offB();
    };
  }, []);
  const d = designSize(project.style.aspect);
  const W = 192;
  const H = Math.round((W * d.h) / d.w);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const solo: Project = { ...project, style: { ...project.style, subtitles: false }, scenes: [{ ...scene, transition: "cut" }] };
    // Slides build up over their narration: show them complete.
    const at = sceneFormat(scene) === "motion" ? Math.max(0, scene.duration - 0.05) : Math.min(scene.duration * 0.6, 3);
    drawFrame(c.getContext("2d")!, W, H, solo, at, sharedCache);
  }, [project.style, scene, tick, H]);
  if (sceneFormat(scene) === "html") return <HtmlThumb scene={scene} width={W} design={d} at={Math.min(scene.duration * 0.6, 3)} />;
  return <canvas ref={ref} width={W} height={H} />;
}

interface Props {
  project: Project;
  selected: string[];
  onSelect: (ids: string[]) => void;
  time: number;
  onSeek: (t: number) => void;
}

export function Timeline({ project, selected, onSelect, time, onSeek }: Props) {
  const starts = sceneStarts(project.scenes);
  const current = project.scenes.length ? sceneAt(project.scenes, time).index : -1;
  const anchor = useRef<string | null>(null);

  const click = (e: React.MouseEvent, scene: Scene, i: number) => {
    if (e.shiftKey && anchor.current) {
      const a = project.scenes.findIndex((s) => s.id === anchor.current);
      const [lo, hi] = a < i ? [a, i] : [i, a];
      onSelect(project.scenes.slice(lo, hi + 1).map((s) => s.id));
    } else if (e.metaKey || e.ctrlKey) {
      onSelect(selected.includes(scene.id) ? selected.filter((x) => x !== scene.id) : [...selected, scene.id]);
      anchor.current = scene.id;
    } else {
      onSelect([scene.id]);
      anchor.current = scene.id;
    }
    // A slide builds up over its narration: land on its finished state, not on the fade from the previous one.
    onSeek(starts[i] + (sceneFormat(scene) === "motion" ? Math.max(0.01, scene.duration - 0.3) : 0.01));
  };

  if (!project.scenes.length) return <div className="timeline empty">장면이 아직 없습니다</div>;
  return (
    <div className="timeline">
      {project.scenes.map((s, i) => (
        <div
          key={s.id}
          className={`card ${selected.includes(s.id) ? "selected" : ""} ${i === current ? "current" : ""} status-${s.status}`}
          onClick={(e) => click(e, s, i)}
          title={s.summary}
        >
          <div className="thumb">
            <Thumb project={project} scene={s} />
            <span className="badge">{i + 1}</span>
            <span className="dur">{s.duration.toFixed(1)}s</span>
            {sceneFormat(s) === "html" && <span className="fmt">HTML</span>}
            {sceneFormat(s) === "three" && <span className="fmt">3D</span>}
            {sceneFormat(s) === "lineart" && <span className="fmt">선화</span>}
            {s.status === "generating" && <span className="spinner" />}
            {s.status === "error" && <span className="err">!</span>}
          </div>
          <div className="card-title">{s.title}</div>
        </div>
      ))}
    </div>
  );
}
