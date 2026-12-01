// Live DOM overlay for an HTML scene in the preview. CSS animations are
// driven by the scrubber: paused and seeked when the player is paused, left
// running (started at the right offset) while it plays.
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Scene } from "../types";
import { BACKGROUND_ELEMENT, type ElementRef } from "../lib/renderer";

interface Props {
  scene: Scene;
  local: number;
  alpha: number;
  playing: boolean;
  box: { w: number; h: number };
  design: { w: number; h: number };
  /** Selected element (CSS selector) when this scene is selected. */
  selected: string | null;
  onPick?: (ref: ElementRef) => void;
  /** Below (zIndex 0) or above the canvas. */
  zIndex: number;
  interactive: boolean;
}

export function HtmlStage({ scene, local, alpha, playing, box, design, selected, onPick, zIndex, interactive }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef<{ id: string; at: number } | null>(null);

  // Sync CSS animations to the player.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const anims = root.getAnimations({ subtree: true });
    if (playing) {
      const started = startedRef.current;
      const needsStart = !started || started.id !== scene.id || Math.abs(started.at - local) > 1.5 && anims.some((a) => a.playState !== "running");
      if (needsStart || anims.some((a) => a.playState !== "running")) {
        for (const a of anims) {
          a.currentTime = local * 1000;
          a.play();
        }
        startedRef.current = { id: scene.id, at: local };
      }
    } else {
      for (const a of anims) {
        a.pause();
        a.currentTime = local * 1000;
      }
      startedRef.current = null;
    }
  }, [local, playing, scene.id, scene.html]);

  // Outline the selected element.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const el = selected && selected !== BACKGROUND_ELEMENT ? (root.querySelector(selected) as HTMLElement | null) : null;
    if (!el) return;
    const prevOutline = el.style.outline;
    const prevOffset = el.style.outlineOffset;
    el.style.outline = `${Math.max(3, design.w / 300)}px dashed #ffd84d`;
    el.style.outlineOffset = "4px";
    return () => {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOffset;
    };
  }, [selected, scene.html, design.w]);

  const pick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onPick) return;
    const root = rootRef.current;
    if (!root) return;
    let el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    let selector: string | null = null;
    while (el && el !== root) {
      const id = el.getAttribute("id");
      const name = el.getAttribute("data-name");
      if (id || name) {
        selector = id ? `#${CSS.escape(id)}` : `[data-name="${name}"]`;
        break;
      }
      el = el.parentElement;
    }
    onPick({ sceneId: scene.id, element: selector ?? BACKGROUND_ELEMENT });
  };

  const k = box.w / design.w;
  return (
    <div
      className="html-stage"
      style={{ position: "absolute", left: 0, top: 0, width: box.w, height: box.h, overflow: "hidden", opacity: alpha, zIndex, pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "crosshair" : "default" }}
      onClick={interactive ? pick : undefined}
    >
      <div
        ref={rootRef}
        style={{ position: "absolute", left: 0, top: 0, width: design.w, height: design.h, transformOrigin: "0 0", transform: `scale(${k})`, overflow: "hidden", background: "#000" }}
        dangerouslySetInnerHTML={{ __html: scene.html ?? "" }}
      />
    </div>
  );
}

/** A small, paused rendering of an HTML scene for the timeline. */
export function HtmlThumb({ scene, width, design, at }: { scene: Scene; width: number; design: { w: number; h: number }; at: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    for (const a of root.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = at * 1000;
    }
  }, [scene.html, at]);
  const k = width / design.w;
  return (
    <div style={{ position: "relative", width, height: Math.round(design.h * k), overflow: "hidden", background: "#000", pointerEvents: "none" }}>
      <div ref={ref} style={{ position: "absolute", left: 0, top: 0, width: design.w, height: design.h, transformOrigin: "0 0", transform: `scale(${k})` }} dangerouslySetInnerHTML={{ __html: scene.html ?? "" }} />
    </div>
  );
}
