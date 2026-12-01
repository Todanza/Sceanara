// Renders a Scenara project with the DOM instead of a canvas. The maths mirrors
// src/lib/renderer.ts so the two pipelines can be compared on the same input.
import { AbsoluteFill, useCurrentFrame, useVideoConfig, type CalculateMetadataFunction } from "remotion";
import type { Layer, LayerPart, PartKeyframe, Project, Scene } from "./types";
import { sliceLayer } from "./svg";

export type ProjectProps = {
  project: Project | null;
  /** -1 = whole video, otherwise only that scene. */
  sceneIndex: number;
};

export const FONT = `"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`;
export const TRANSITION = 0.6;
const ENTER = 0.7;
const LEAD = 0.3;
const TAIL = 0.6;

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const backOut = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

export function designSize(aspect: string) {
  if (aspect === "9:16") return { w: 1080, h: 1920 };
  if (aspect === "1:1") return { w: 1080, h: 1080 };
  return { w: 1920, h: 1080 };
}

function scenesOf(p: ProjectProps): Scene[] {
  if (!p.project) return [];
  return p.sceneIndex >= 0 ? [{ ...p.project.scenes[p.sceneIndex], transition: "cut" }] : p.project.scenes;
}

export const projectMetadata: CalculateMetadataFunction<ProjectProps> = ({ props }) => {
  const scenes = scenesOf(props);
  const total = scenes.reduce((a, s) => a + s.duration, 0) || 1;
  return { durationInFrames: Math.ceil(total * 30), fps: 30, width: 1280, height: 720 };
};

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function partState(part: LayerPart, local: number, duration: number) {
  const kfs = part.keyframes;
  const out = { rotate: 0, dx: 0, dy: 0, scale: 1, opacity: 1 };
  if (!kfs.length) return out;
  const period = part.period && part.period > 0.05 ? part.period : 2;
  const t = part.loop === false ? clamp01(local / Math.max(duration, 0.01)) : (((local % period) + period) % period) / period;
  let a = kfs[0];
  let b = kfs[kfs.length - 1];
  for (let i = 0; i < kfs.length - 1; i++) {
    if (t >= kfs[i].t && t <= kfs[i + 1].t) {
      a = kfs[i];
      b = kfs[i + 1];
      break;
    }
  }
  const span = b.t - a.t;
  const u = span > 0 ? easeInOut(clamp01((t - a.t) / span)) : 0;
  const pick = (k: keyof PartKeyframe, d: number) => (a[k] ?? d) + ((b[k] ?? d) - (a[k] ?? d)) * u;
  return { rotate: pick("rotate", 0), dx: pick("dx", 0), dy: pick("dy", 0), scale: pick("scale", 1), opacity: clamp01(pick("opacity", 1)) };
}

function LayerView({ layer, local, duration, dw, dh }: { layer: Layer; local: number; duration: number; dw: number; dh: number }) {
  const p = clamp01(local / duration);
  const enterT = clamp01(local / ENTER);
  let alpha = 1;
  let ox = 0;
  let oy = 0;
  let pop = 1;
  switch (layer.enter) {
    case "fade":
      alpha = enterT;
      break;
    case "pop":
      alpha = clamp01(enterT * 2);
      pop = Math.max(0.01, backOut(enterT));
      break;
    case "slide-left":
      ox = -(1 - easeOut(enterT)) * dw * 0.35;
      alpha = enterT;
      break;
    case "slide-right":
      ox = (1 - easeOut(enterT)) * dw * 0.35;
      alpha = enterT;
      break;
    case "slide-up":
      oy = (1 - easeOut(enterT)) * dh * 0.3;
      alpha = enterT;
      break;
  }
  const m = layer.motion ?? {};
  const cx = layer.x + layer.w / 2 + (m.dx ?? 0) * p + ox;
  const cy = layer.y + layer.h / 2 + (m.dy ?? 0) * p + oy;
  const scale = (1 + ((m.scale ?? 1) - 1) * p) * pop;
  const rotate = (m.rotate ?? 0) * p;
  const parts = layer.parts?.filter((x) => x.keyframes?.length) ?? [];
  const slices = parts.length ? sliceLayer(layer.svg, parts.map((x) => x.id)) : null;
  // The box aspect-fits the SVG viewBox; CSS object-fit does the same for <img>.
  const box: React.CSSProperties = {
    position: "absolute",
    left: cx - layer.w / 2,
    top: cy - layer.h / 2,
    width: layer.w,
    height: layer.h,
    opacity: alpha,
    transform: `rotate(${rotate}deg) scale(${scale})`,
    transformOrigin: "50% 50%",
  };
  if (!slices) {
    return <img src={svgUrl(layer.svg)} style={{ ...box, objectFit: "contain" }} alt="" />;
  }
  const [vx, vy, vw, vh] = slices.viewBox;
  const k = Math.min(layer.w / vw, layer.h / vh);
  const drawnW = vw * k;
  const drawnH = vh * k;
  const inset: React.CSSProperties = { position: "absolute", left: (layer.w - drawnW) / 2, top: (layer.h - drawnH) / 2, width: drawnW, height: drawnH };
  return (
    <div style={box}>
      <img src={svgUrl(slices.base)} style={inset} alt="" />
      {parts.map((part) => {
        const slice = slices.parts[part.id];
        if (!slice) return null;
        const st = partState(part, local, duration);
        const [px, py] = part.pivot ?? [vx + vw / 2, vy + vh / 2];
        const originX = (px - vx) * k;
        const originY = (py - vy) * k;
        return (
          <img
            key={part.id}
            src={svgUrl(slice)}
            alt=""
            style={{
              ...inset,
              opacity: st.opacity,
              transformOrigin: `${originX}px ${originY}px`,
              transform: `translate(${st.dx * k}px, ${st.dy * k}px) rotate(${st.rotate}deg) scale(${st.scale})`,
            }}
          />
        );
      })}
    </div>
  );
}

export function SceneView({ project, scene, local, alpha, W, H }: { project: Project; scene: Scene; local: number; alpha: number; W: number; H: number }) {
  const d = designSize(project.style.aspect);
  const e = easeInOut(clamp01(local / scene.duration));
  const { from, to } = scene.camera;
  const z = from.zoom + (to.zoom - from.zoom) * e;
  const fx = from.x + (to.x - from.x) * e;
  const fy = from.y + (to.y - from.y) * e;
  const cx = Math.min(1 - 0.5 / z, Math.max(0.5 / z, fx)) * d.w;
  const cy = Math.min(1 - 0.5 / z, Math.max(0.5 / z, fy)) * d.h;
  const s = (W / d.w) * z;
  return (
    <AbsoluteFill style={{ opacity: alpha, overflow: "hidden" }}>
      {/* design space -> screen: translate(W/2,H/2) scale(s) translate(-cx,-cy) */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: d.w,
          height: d.h,
          transformOrigin: "0 0",
          transform: `translate(${W / 2}px, ${H / 2}px) scale(${s}) translate(${-cx}px, ${-cy}px)`,
        }}
      >
        <img src={svgUrl(scene.background)} style={{ position: "absolute", left: 0, top: 0, width: d.w, height: d.h }} alt="" />
        {scene.layers.map((l) => (
          <LayerView key={l.name} layer={l} local={local} duration={scene.duration} dw={d.w} dh={d.h} />
        ))}
      </div>
      {scene.caption?.text && (
        <div
          style={{
            position: "absolute",
            left: "7%",
            right: "7%",
            top: scene.caption.position === "top" ? "14%" : scene.caption.position === "center" ? "50%" : "68%",
            transform: "translateY(-50%)",
            textAlign: "center",
            color: "#fff",
            fontFamily: FONT,
            fontWeight: 800,
            fontSize: Math.min(W, H) * 0.075,
            textShadow: "0 0 24px rgba(0,0,0,0.6)",
            opacity: clamp01(local / 0.5),
          }}
        >
          {scene.caption.text}
        </div>
      )}
    </AbsoluteFill>
  );
}

export function Subtitle({ scene, local, alpha, W, H }: { scene: Scene; local: number; alpha: number; W: number; H: number }) {
  if (!scene.narration.trim()) return null;
  const sentences = (scene.narration.match(/[^.!?。…]+[.!?。…"”']*\s*/g) ?? [scene.narration]).map((s) => s.trim()).filter(Boolean);
  const groups: string[] = [];
  for (const s of sentences) {
    const last = groups[groups.length - 1];
    if (last && last.length + s.length + 1 <= 60) groups[groups.length - 1] = `${last} ${s}`;
    else groups.push(s);
  }
  const total = groups.reduce((a, g) => a + g.length, 0) || 1;
  let t = 0;
  let text = groups[groups.length - 1];
  for (const g of groups) {
    const len = (g.length / total) * scene.duration;
    if (local >= t && local < t + len) {
      text = g;
      break;
    }
    t += len;
  }
  const size = H * 0.042;
  return (
    <div
      style={{
        position: "absolute",
        left: "10%",
        right: "10%",
        bottom: H * 0.07,
        display: "flex",
        justifyContent: "center",
        opacity: alpha,
      }}
    >
      <div
        style={{
          background: "rgba(0,0,0,0.55)",
          color: "#fff",
          fontFamily: FONT,
          fontWeight: 600,
          fontSize: size,
          lineHeight: 1.35,
          padding: `${size * 0.35}px ${size * 0.7}px`,
          borderRadius: size * 0.4,
          textAlign: "center",
          maxWidth: W * 0.8,
        }}
      >
        {text}
      </div>
    </div>
  );
}

export const ProjectVideo = (props: ProjectProps) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const project = props.project;
  const scenes = scenesOf(props);
  if (!project || !scenes.length) return <AbsoluteFill style={{ background: "#000" }} />;
  const t = frame / fps;
  let acc = 0;
  let index = scenes.length - 1;
  for (let i = 0; i < scenes.length; i++) {
    if (t < acc + scenes[i].duration) {
      index = i;
      break;
    }
    acc += scenes[i].duration;
  }
  const scene = scenes[index];
  const local = Math.max(0, Math.min(t - acc, scene.duration));
  const fading = scene.transition === "fade" && index > 0 && local < TRANSITION;
  const a = fading ? easeInOut(local / TRANSITION) : 1;
  const prev = fading ? scenes[index - 1] : null;
  const subtitles = project.style.subtitles;
  void LEAD;
  void TAIL;
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {prev && <SceneView project={project} scene={prev} local={prev.duration} alpha={1} W={W} H={H} />}
      {prev && subtitles && <Subtitle scene={prev} local={prev.duration - 0.001} alpha={1 - a} W={W} H={H} />}
      <SceneView project={project} scene={scene} local={local} alpha={a} W={W} H={H} />
      {subtitles && <Subtitle scene={scene} local={local} alpha={a} W={W} H={H} />}
    </AbsoluteFill>
  );
};
