// One HTML + CSS scene, authored at design size, shown at local scene time.
// All CSS animations under the scene root are paused and moved to that time
// before Remotion captures the frame, so output is deterministic.
import { useEffect, useRef } from "react";
import { AbsoluteFill, continueRender, delayRender } from "remotion";

export function HtmlSceneView({ html, local, alpha, W, designW, designH }: { html: string; local: number; alpha: number; W: number; designW: number; designH: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const handle = delayRender("seek CSS animations");
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      for (const anim of root.getAnimations({ subtree: true })) {
        anim.pause();
        anim.currentTime = local * 1000;
      }
      raf2 = requestAnimationFrame(() => continueRender(handle));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      continueRender(handle);
    };
  }, [local, html]);
  return (
    <AbsoluteFill style={{ opacity: alpha, overflow: "hidden", background: "#000" }}>
      <div
        ref={ref}
        style={{ position: "absolute", left: 0, top: 0, width: designW, height: designH, transformOrigin: "0 0", transform: `scale(${W / designW})`, overflow: "hidden" }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </AbsoluteFill>
  );
}
