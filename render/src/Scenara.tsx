// The production composition: a whole Scenara project, mixing SVG scenes
// (drawn like the app's canvas renderer) and HTML scenes, with subtitles and
// an optional narration track.
import { AbsoluteFill, Audio, staticFile, useCurrentFrame, useVideoConfig, type CalculateMetadataFunction } from "remotion";
import type { Project } from "./types";
import { sceneFormat } from "./types";
import { SceneView, Subtitle, TRANSITION, clamp01, designSize, easeInOut } from "./ProjectVideo";
import { HtmlSceneView } from "./HtmlSceneView";

export type ScenaraProps = {
  project: Project | null;
  /** File name inside the bundle's public folder, or null. */
  audioFile: string | null;
};

function outputSize(project: Project) {
  const d = designSize(project.style.aspect);
  const k = (project.style.resolution || 720) / Math.min(d.w, d.h);
  return { width: Math.round((d.w * k) / 2) * 2, height: Math.round((d.h * k) / 2) * 2 };
}

export const scenaraMetadata: CalculateMetadataFunction<ScenaraProps> = ({ props }) => {
  const p = props.project;
  if (!p) return { durationInFrames: 30, fps: 30, width: 1280, height: 720 };
  const fps = p.style.fps || 30;
  const total = p.scenes.reduce((a, s) => a + s.duration, 0) || 1;
  return { durationInFrames: Math.ceil(total * fps), fps, ...outputSize(p) };
};

export const Scenara = ({ project, audioFile }: ScenaraProps) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  if (!project || !project.scenes.length) return <AbsoluteFill style={{ background: "#000" }} />;
  const scenes = project.scenes;
  const d = designSize(project.style.aspect);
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
  const view = (s: typeof scene, lt: number, alpha: number) =>
    sceneFormat(s) === "html" ? (
      <HtmlSceneView key={s.id} html={s.html ?? ""} local={lt} alpha={alpha} W={W} designW={d.w} designH={d.h} />
    ) : (
      <SceneView key={s.id} project={project} scene={s} local={lt} alpha={alpha} W={W} H={H} />
    );
  void clamp01;
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {prev && view(prev, prev.duration, 1)}
      {prev && subtitles && <Subtitle scene={prev} local={prev.duration - 0.001} alpha={1 - a} W={W} H={H} />}
      {view(scene, local, a)}
      {subtitles && <Subtitle scene={scene} local={local} alpha={a} W={W} H={H} />}
      {audioFile && <Audio src={staticFile(audioFile)} volume={project.style.narration?.volume ?? 1} />}
    </AbsoluteFill>
  );
};
