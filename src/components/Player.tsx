import { useEffect, useRef, useState } from "react";
import type { Project } from "../types";
import { designSize } from "../types";
import { drawFrame, drawHighlight, hitTestAll, sceneStarts, sharedCache, subscribeExternal, totalDuration, type ElementRef, type FrameOverlays } from "../lib/renderer";
import { HtmlStage } from "./HtmlStage";
import { sceneFormat } from "../types";
import { playNarration } from "../lib/narration";

interface Props {
  project: Project;
  time: number;
  onTime: (t: number) => void;
  playing: boolean;
  onPlaying: (p: boolean) => void;
  element: ElementRef | null;
  onPick: (ref: ElementRef | null) => void;
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export function Player({ project, time, onTime, playing, onPlaying, element, onPick }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 640, h: 360 });
  const [tick, setTick] = useState(0);
  const [overlays, setOverlays] = useState<FrameOverlays>({ current: null, prev: null });
  const lastClick = useRef<{ x: number; y: number } | null>(null);
  const total = totalDuration(project.scenes);
  const d = designSize(project.style.aspect);

  // Fit the canvas into the available area while keeping the aspect ratio.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const k = Math.min(r.width / d.w, r.height / d.h);
      setBox({ w: Math.max(80, Math.floor(d.w * k)), h: Math.max(45, Math.floor(d.h * k)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [d.w, d.h]);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const offA = sharedCache.subscribe(bump);
    const offB = subscribeExternal(bump);
    return () => {
      offA();
      offB();
    };
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(box.w * dpr);
    const H = Math.round(box.h * dpr);
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const ctx = c.getContext("2d")!;
    const ov = drawFrame(ctx, W, H, project, time, sharedCache, true);
    if (element && !playing) drawHighlight(ctx, W, H, project, time, element, sharedCache);
    setOverlays((prev) =>
      prev.current?.scene === ov.current?.scene && prev.current?.local === ov.current?.local && prev.current?.alpha === ov.current?.alpha && prev.prev?.scene === ov.prev?.scene
        ? prev
        : ov,
    );
  }, [project, time, box, tick, element, playing]);

  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c || !project.scenes.length) return;
    if (playing) onPlaying(false);
    const r = c.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * c.width;
    const py = ((e.clientY - r.top) / r.height) * c.height;
    const hits = hitTestAll(project, Math.min(time, total - 0.001), px, py, c.width, c.height, sharedCache);
    if (!hits.length) return;
    // Clicking again on (about) the same spot steps down to the element underneath.
    const last = lastClick.current;
    const same = last && Math.hypot(last.x - px, last.y - py) < c.width * 0.01;
    const at = element ? hits.findIndex((h) => h.sceneId === element.sceneId && h.element === element.element) : -1;
    const next = same && at >= 0 ? hits[(at + 1) % hits.length] : hits[0];
    lastClick.current = { x: px, y: py };
    onPick(next);
  };

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let t = time >= total ? 0 : time;
    const stopAudio = playNarration(project, t);
    const step = (now: number) => {
      t += (now - last) / 1000;
      last = now;
      if (t >= total) {
        onTime(total);
        onPlaying(false);
        return;
      }
      onTime(t);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, total]);

  const starts = sceneStarts(project.scenes);
  const htmlCurrent = overlays.current && sceneFormat(overlays.current.scene) === "html";
  return (
    <div className="player">
      <div className="stage" ref={wrapRef}>
        <div className="stage-frame" style={{ width: box.w, height: box.h }}>
          {overlays.prev && (
            <HtmlStage scene={overlays.prev.scene} local={overlays.prev.local} alpha={1} playing={false} box={box} design={d} selected={null} zIndex={0} interactive={false} />
          )}
          {overlays.current && htmlCurrent && (
            <HtmlStage
              scene={overlays.current.scene}
              local={overlays.current.local}
              alpha={overlays.current.alpha}
              playing={playing}
              box={box}
              design={d}
              selected={element?.sceneId === overlays.current.scene.id ? element.element : null}
              onPick={(ref) => {
                if (playing) onPlaying(false);
                onPick(ref);
              }}
              zIndex={1}
              interactive={!playing || true}
            />
          )}
          <canvas
            ref={canvasRef}
            style={{ width: box.w, height: box.h, cursor: "crosshair", position: "relative", zIndex: 2, pointerEvents: htmlCurrent ? "none" : "auto", background: "transparent" }}
            onClick={pick}
            title="클릭해서 수정할 요소를 고르세요. 같은 자리를 다시 클릭하면 아래에 겹친 요소가 선택됩니다."
          />
        </div>
        {!project.scenes.length && <div className="stage-empty">이야기를 불러오고 스토리보드를 생성하면 여기에서 미리 볼 수 있습니다</div>}
      </div>
      <div className="transport">
        <button className="icon" onClick={() => onPlaying(!playing)} disabled={!total} title="재생/일시정지 (Space)">
          {playing ? "❚❚" : "▶"}
        </button>
        <span className="time">
          {fmt(time)} / {fmt(total)}
        </span>
        <div className="scrub">
          <input
            type="range"
            min={0}
            max={total || 1}
            step={0.01}
            value={Math.min(time, total)}
            onChange={(e) => onTime(parseFloat(e.target.value))}
            disabled={!total}
          />
          <div className="marks">
            {starts.slice(1).map((s, i) => (
              <span key={i} style={{ left: `${(s / (total || 1)) * 100}%` }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
