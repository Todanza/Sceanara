// Narration audio: talks to the TTS engines (Tauri backend, or the dev
// bridge in a plain browser), caches decoded audio per scene text, adjusts
// scene lengths, mixes the soundtrack for export and plays it in preview.
import type { NarrationSettings, Project, Scene } from "../types";
import { isCancelled, isTauri } from "./platform";
import { pool } from "./json";
import { sceneStarts, totalDuration } from "./renderer";

export interface TtsVoice {
  id: string;
  name: string;
  lang: string;
  gender?: string | null;
}

export interface SupertonicStatus {
  installed: boolean;
  path: string;
  bytes: number;
  downloadBytes: number;
  source: string;
}

export interface DownloadProgress {
  file: string;
  index: number;
  count: number;
  downloaded: number;
  size: number;
  totalDownloaded: number;
  totalSize: number;
}

/** Narration starts this long after the scene starts... */
export const LEAD = 0.3;
/** ...and the scene keeps going this long after it ends. */
export const TAIL = 0.6;

export function langCode(language: string): string {
  const l = language.toLowerCase();
  if (/한국|korean|^ko/.test(l)) return "ko";
  if (/일본|japan|日本|^ja/.test(l)) return "ja";
  if (/중국|chinese|中文|^zh/.test(l)) return "zh";
  if (/영어|english|^en/.test(l)) return "en";
  if (/스페인|spanish|^es/.test(l)) return "es";
  if (/프랑스|french|^fr/.test(l)) return "fr";
  if (/독일|german|^de/.test(l)) return "de";
  return "ko";
}

async function devJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function ttsVoices(engine: string, lang: string): Promise<TtsVoice[]> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<TtsVoice[]>("tts_voices", { engine, lang });
  }
  return devJson(`/__dev/tts?op=voices&engine=${encodeURIComponent(engine)}&lang=${encodeURIComponent(lang)}`);
}

export interface SynthRequest {
  engine: string;
  voice: string;
  rate: number;
  lang: string;
  text: string;
}

export async function ttsSynthesize(req: SynthRequest): Promise<ArrayBuffer> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ArrayBuffer>("tts_synthesize", { req });
  }
  const res = await fetch("/__dev/tts?op=synth", { method: "POST", body: JSON.stringify(req) });
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function supertonicStatus(): Promise<SupertonicStatus> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<SupertonicStatus>("supertonic_status");
  }
  return devJson("/__dev/tts?op=status");
}

export async function supertonicDownload(onProgress: (p: DownloadProgress) => void): Promise<SupertonicStatus> {
  if (isTauri()) {
    const { invoke, Channel } = await import("@tauri-apps/api/core");
    const channel = new Channel<DownloadProgress>();
    channel.onmessage = onProgress;
    return invoke<SupertonicStatus>("supertonic_download", { onProgress: channel });
  }
  return devJson("/__dev/tts?op=download", { method: "POST" });
}

// ---------- decoding and cache ----------

let ctx: AudioContext | null = null;
export function audioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

const cache = new Map<string, AudioBuffer>();

function keyFor(n: NarrationSettings, lang: string, text: string): string {
  return [n.engine, n.voice, n.rate.toFixed(2), lang, text.trim()].join("\u0001");
}

export function narrationKey(p: Project, s: Scene): string | null {
  const n = p.style.narration;
  if (n.engine === "none" || !n.voice || !s.narration.trim()) return null;
  return keyFor(n, langCode(p.style.language), s.narration);
}

export function narrationBuffer(p: Project, s: Scene): AudioBuffer | undefined {
  const k = narrationKey(p, s);
  return k ? cache.get(k) : undefined;
}

export async function synthesizeToBuffer(req: SynthRequest): Promise<AudioBuffer> {
  const bytes = await ttsSynthesize(req);
  return audioContext().decodeAudioData(bytes);
}

/** Generates (and caches) narration audio for every scene that lacks it. */
export async function ensureNarration(
  p: Project,
  opts: { log: (m: string, level?: "info" | "error") => void; cancelled: () => boolean },
): Promise<{ generated: number; failed: number; missing: number }> {
  const n = p.style.narration;
  if (n.engine === "none") return { generated: 0, failed: 0, missing: 0 };
  if (!n.voice) throw new Error("내레이션 목소리를 먼저 선택하세요");
  if (n.engine === "supertonic" && !(await supertonicStatus()).installed) {
    throw new Error(
      "Supertonic 3 음성 모델이 아직 없습니다. 스타일 탭의 '내레이션 음성'에서 모델을 내려받거나 다른 엔진을 고르세요.",
    );
  }
  const lang = langCode(p.style.language);
  const todo = p.scenes.filter((s) => {
    const k = narrationKey(p, s);
    return k && !cache.has(k);
  });
  let generated = 0;
  let failed = 0;
  if (todo.length) opts.log(`내레이션 음성 ${todo.length}개를 만듭니다 (${engineLabel(n.engine)}, ${n.voice})`);
  // Local engines are CPU bound; Edge is network bound and tolerates more.
  await pool(todo, n.engine === "edge" ? 3 : 1, async (s) => {
    if (opts.cancelled()) return;
    try {
      const buf = await synthesizeToBuffer({ engine: n.engine, voice: n.voice, rate: n.rate, lang, text: s.narration });
      cache.set(narrationKey(p, s)!, buf);
      generated++;
      opts.log(`음성: ${s.title} (${buf.duration.toFixed(1)}초)`);
    } catch (e) {
      if (opts.cancelled() || isCancelled(e)) return;
      failed++;
      opts.log(`음성 실패 (${s.title}): ${e instanceof Error ? e.message : e}`, "error");
    }
  });
  const missing = p.scenes.filter((s) => narrationKey(p, s) && !narrationBuffer(p, s)).length;
  return { generated, failed, missing };
}

export function engineLabel(engine: string): string {
  return engine === "system" ? "시스템 음성" : engine === "edge" ? "Edge TTS" : engine === "supertonic" ? "Supertonic 3" : "없음";
}

/**
 * Scene durations adjusted to the narration audio according to the fit
 * mode. Returns null when nothing changes.
 */
export function fittedScenes(p: Project): Scene[] | null {
  const fit = p.style.narration.fit;
  if (p.style.narration.engine === "none" || fit === "none") return null;
  let changed = false;
  const scenes = p.scenes.map((s) => {
    const buf = narrationBuffer(p, s);
    if (!buf) return s;
    const need = Math.round((buf.duration + LEAD + TAIL) * 10) / 10;
    const duration = fit === "extend" ? Math.max(s.duration, need) : Math.max(2.5, need);
    if (Math.abs(duration - s.duration) < 0.05) return s;
    changed = true;
    return { ...s, duration };
  });
  return changed ? scenes : null;
}

/** Renders the whole narration track (stereo) for export. */
export async function mixNarration(p: Project, sampleRate = 48000): Promise<AudioBuffer | null> {
  const total = totalDuration(p.scenes);
  const starts = sceneStarts(p.scenes);
  const parts = p.scenes.map((s, i) => ({ buf: narrationBuffer(p, s), at: starts[i] + LEAD })).filter((x) => x.buf);
  if (!parts.length || total <= 0) return null;
  const off = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
  const gain = off.createGain();
  gain.gain.value = p.style.narration.volume;
  gain.connect(off.destination);
  for (const { buf, at } of parts) {
    const src = off.createBufferSource();
    src.buffer = buf!;
    src.connect(gain);
    src.start(at);
  }
  return off.startRendering();
}

/** Plays narration from time `from` (seconds) in sync with the preview. Returns a stop function. */
export function playNarration(p: Project, from: number): () => void {
  if (p.style.narration.engine === "none") return () => {};
  const ac = audioContext();
  void ac.resume();
  const gain = ac.createGain();
  gain.gain.value = p.style.narration.volume;
  gain.connect(ac.destination);
  const now = ac.currentTime + 0.05;
  const starts = sceneStarts(p.scenes);
  const sources: AudioBufferSourceNode[] = [];
  p.scenes.forEach((s, i) => {
    const buf = narrationBuffer(p, s);
    if (!buf) return;
    const at = starts[i] + LEAD;
    if (at + buf.duration <= from) return;
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(gain);
    if (at >= from) src.start(now + (at - from));
    else src.start(now, from - at);
    sources.push(src);
  });
  return () => {
    for (const s of sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    gain.disconnect();
  };
}
