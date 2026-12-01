// Export through the Remotion render worker (needed when a project has HTML
// scenes). Talks to the Tauri backend, or to the Vite dev bridge in a browser.
import type { Project, Settings } from "../types";
import { isTauri, saveBytes } from "./platform";

export interface RenderStatus {
  node: string | null;
  nodePath: string | null;
  chrome: string | null;
  workerDir: string | null;
  /** Whether the worker's npm dependencies (Remotion) are installed. */
  installed: boolean;
  installDir: string;
  installBytes: number;
  ready: boolean;
  message: string;
}

/** Installs the worker's dependencies into the app data folder (desktop app only). Streams npm output lines. */
export async function renderInstall(onLine: (line: string) => void): Promise<RenderStatus> {
  if (!isTauri()) throw new Error("브라우저 개발 모드에서는 저장소의 render/ 폴더를 그대로 씁니다 (pnpm install).");
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel<string>();
  channel.onmessage = onLine;
  return invoke<RenderStatus>("render_install", { onLine: channel });
}

export interface RenderProgress {
  stage: string;
  fraction: number;
  renderedFrames?: number | null;
  totalFrames?: number | null;
}

export async function renderStatus(settings: Settings): Promise<RenderStatus> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<RenderStatus>("render_status", { chromePath: settings.chromePath || null });
  }
  const res = await fetch(`/__dev/render-status?chrome=${encodeURIComponent(settings.chromePath || "")}`);
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as RenderStatus;
}

/** 16-bit PCM WAV bytes from an AudioBuffer. */
export function encodeWav(buffer: AudioBuffer): Uint8Array {
  const ch = buffer.numberOfChannels;
  const n = buffer.length;
  const out = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(out);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + n * ch * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, n * ch * 2, true);
  const planes = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, planes[c][i]));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out);
}

/**
 * Renders the project to MP4 with the worker. In the desktop app the user
 * picks the output path first; in the dev browser it lands in ./exports.
 * Resolves with the output path, or null if the user cancelled the dialog.
 */
export async function renderWithWorker(
  project: Project,
  settings: Settings,
  audio: AudioBuffer | null,
  defaultName: string,
  onProgress: (p: RenderProgress) => void,
): Promise<string | null> {
  const projectJson = JSON.stringify(project);
  if (isTauri()) {
    const { invoke, Channel } = await import("@tauri-apps/api/core");
    const { save } = await import("@tauri-apps/plugin-dialog");
    const outPath = await save({ defaultPath: defaultName, filters: [{ name: "MP4 video", extensions: ["mp4"] }] });
    if (!outPath) return null;
    let audioPath: string | null = null;
    if (audio) {
      audioPath = await invoke<string>("temp_file_path", { ext: "wav" });
      await invoke("save_file", encodeWav(audio), { headers: { "x-path": encodeURIComponent(audioPath) } });
    }
    const channel = new Channel<RenderProgress>();
    channel.onmessage = onProgress;
    await invoke("render_video", { projectJson, outPath, audioPath, chromePath: settings.chromePath || null, onProgress: channel });
    return outPath;
  }
  // Dev bridge: upload audio first (saved into ./exports), then stream progress lines.
  let audioName = "";
  if (audio) {
    audioName = `${defaultName.replace(/\.mp4$/i, "")}.narration.wav`;
    await saveBytes(encodeWav(audio), audioName, { name: "WAV", extensions: ["wav"] });
  }
  const res = await fetch(`/__dev/render?out=${encodeURIComponent(defaultName)}&audio=${encodeURIComponent(audioName)}&chrome=${encodeURIComponent(settings.chromePath || "")}`, {
    method: "POST",
    body: projectJson,
  });
  if (!res.ok || !res.body) throw new Error((await res.text()) || `HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let outPath: string | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const l of lines) {
      if (!l.trim()) continue;
      const ev = JSON.parse(l) as { type: string; message?: string; out?: string } & RenderProgress;
      if (ev.type === "progress") onProgress(ev);
      else if (ev.type === "error") throw new Error(ev.message ?? "render failed");
      else if (ev.type === "done") outPath = ev.out ?? defaultName;
    }
  }
  return outPath;
}
