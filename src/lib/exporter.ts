import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { Project } from "../types";
import { outputSize } from "../types";
import { AssetCache, drawFrame, prepareExternal, totalDuration } from "./renderer";

const CODECS: { codec: string; mux: "avc" | "vp9" }[] = [
  { codec: "avc1.640028", mux: "avc" }, // H.264 High@4.0
  { codec: "avc1.4d0028", mux: "avc" }, // H.264 Main@4.0
  { codec: "avc1.640033", mux: "avc" }, // H.264 High@5.1
  { codec: "vp09.00.40.08", mux: "vp9" },
];

const IS_WEBKIT = typeof navigator !== "undefined" && /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent);
const STALL_ERROR = "비디오 인코더가 15초 넘게 응답하지 않습니다. 앱을 다시 시작한 뒤 다시 시도하세요.";

/**
 * Lets the event loop run (encoder callbacks, progress UI) without a timer,
 * so a browser's background-tab timer throttling cannot pace the loop. In the
 * Tauri webview (window hidden) the same 10 s project exported in 14 s with
 * this instead of 35 s with setTimeout yields.
 */
const yieldToEvents = (): Promise<void> =>
  new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });

const AUDIO_CODECS: { codec: string; mux: "aac" | "opus" }[] = [
  { codec: "mp4a.40.2", mux: "aac" },
  { codec: "opus", mux: "opus" },
];

async function pickAudioCodec(sampleRate: number, channels: number) {
  if (typeof AudioEncoder === "undefined") return null;
  for (const c of AUDIO_CODECS) {
    try {
      const s = await AudioEncoder.isConfigSupported({ codec: c.codec, sampleRate, numberOfChannels: channels, bitrate: 128_000 });
      if (s.supported) return c;
    } catch {
      /* try next */
    }
  }
  return null;
}

export interface ExportResult {
  bytes: Uint8Array;
  audio: "aac" | "opus" | null;
  warning?: string;
}

/**
 * Renders the project frame by frame (faster than real time where possible)
 * and encodes it to MP4 with WebCodecs, optionally with a narration track.
 */
export async function exportMp4(
  project: Project,
  cache: AssetCache,
  onProgress: (fraction: number) => void,
  cancelled: () => boolean,
  audio: AudioBuffer | null = null,
): Promise<ExportResult> {
  if (typeof VideoEncoder === "undefined") {
    throw new Error("이 환경은 WebCodecs(VideoEncoder)를 지원하지 않습니다. macOS 13.3 이상 또는 Windows WebView2가 필요합니다.");
  }
  const { w, h } = outputSize(project.style);
  const fps = project.style.fps;
  const bitrate = Math.round(w * h * fps * 0.1);

  // WebKit (Tauri on macOS): in the default "quality" latency mode the H.264
  // High/Main encoder never emits output under continuous encoding (the queue
  // sticks at 7 frames and flush() never resolves), while "realtime" encodes
  // 140 frames/s. Chromium keeps the default mode.
  const latency = IS_WEBKIT ? ({ latencyMode: "realtime" } as const) : {};
  let chosen: (typeof CODECS)[number] | null = null;
  for (const c of CODECS) {
    const support = await VideoEncoder.isConfigSupported({ codec: c.codec, width: w, height: h, bitrate, framerate: fps, ...latency });
    if (support.supported) {
      chosen = c;
      break;
    }
  }
  if (!chosen) throw new Error(`${w}x${h} 해상도를 인코딩할 수 있는 코덱이 없습니다`);

  await cache.loadScenes(project.scenes);
  await prepareExternal(project.scenes);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false })!;

  let warning: string | undefined;
  const audioCodec = audio ? await pickAudioCodec(audio.sampleRate, audio.numberOfChannels) : null;
  if (audio && !audioCodec) warning = "이 환경은 오디오 인코딩(WebCodecs AudioEncoder)을 지원하지 않아 소리 없이 내보냈습니다";

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: chosen.mux, width: w, height: h, frameRate: fps },
    ...(audio && audioCodec
      ? { audio: { codec: audioCodec.mux, sampleRate: audio.sampleRate, numberOfChannels: audio.numberOfChannels } }
      : {}),
    fastStart: "in-memory",
  });

  if (audio && audioCodec) {
    await encodeAudio(muxer, audio, audioCodec.codec);
  }
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (failure = e),
  });
  encoder.configure({
    codec: chosen.codec,
    width: w,
    height: h,
    bitrate,
    framerate: fps,
    ...latency,
    ...(chosen.mux === "avc" ? { avc: { format: "avc" as const } } : {}),
  });

  const frames = Math.ceil(totalDuration(project.scenes) * fps);
  const frameUs = 1e6 / fps;
  try {
    for (let i = 0; i < frames; i++) {
      if (cancelled()) throw new Error("내보내기를 취소했습니다");
      if (failure) throw failure;
      drawFrame(ctx, w, h, project, i / fps, cache);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameUs), duration: Math.round(frameUs) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      const waitStart = performance.now();
      while (encoder.encodeQueueSize > 6) {
        await yieldToEvents();
        if (performance.now() - waitStart > 15_000) throw new Error(STALL_ERROR);
      }
      if (i % 15 === 0) {
        onProgress(i / frames);
        await yieldToEvents();
      }
    }
    await Promise.race([encoder.flush(), new Promise((_, reject) => setTimeout(() => reject(new Error(STALL_ERROR)), 30_000))]);
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  muxer.finalize();
  onProgress(1);
  return { bytes: new Uint8Array(muxer.target.buffer), audio: audio && audioCodec ? audioCodec.mux : null, warning };
}

async function encodeAudio(muxer: Muxer<ArrayBufferTarget>, buffer: AudioBuffer, codec: string): Promise<void> {
  const sampleRate = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  let failure: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => (failure = e),
  });
  encoder.configure({ codec, sampleRate, numberOfChannels: channels, bitrate: 128_000 });
  const block = 4800; // 0.1 s at 48 kHz
  const planes = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  try {
    for (let start = 0; start < buffer.length; start += block) {
      if (failure) throw failure;
      const n = Math.min(block, buffer.length - start);
      const data = new Float32Array(n * channels);
      for (let c = 0; c < channels; c++) data.set(planes[c].subarray(start, start + n), c * n);
      const frame = new AudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: channels,
        timestamp: Math.round((start / sampleRate) * 1e6),
        data,
      });
      encoder.encode(frame);
      frame.close();
      while (encoder.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 1));
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}
