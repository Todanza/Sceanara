import type { Settings } from "../types";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface ImageInput {
  mediaType: string;
  base64: string;
}

export interface LlmRequest {
  provider: "claude" | "codex" | "custom";
  /** Pipeline task and UI label (the dev bridge records them with token usage). */
  task?: string;
  label?: string;
  model?: string;
  effort?: string;
  system: string;
  prompt: string;
  images?: ImageInput[];
  cliPath?: string;
  customCommand?: string;
  timeoutSec?: number;
}

/** Token usage and list-price cost of one request (dev bridge with the Claude CLI only). */
export interface LlmUsage {
  model: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
}

/** Runs the request through the Tauri backend, or the Vite dev bridge in a plain browser. */
export async function invokeLlm(req: LlmRequest): Promise<string> {
  return (await invokeLlmWithUsage(req)).text;
}

/** Like invokeLlm, plus token usage when the backend reports it (dev bridge with the Claude CLI). */
export async function invokeLlmWithUsage(req: LlmRequest): Promise<{ text: string; usage: LlmUsage | null }> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return { text: await invoke<string>("llm_complete", { req }), usage: null };
  }
  const res = await fetch("/__dev/llm", { method: "POST", body: JSON.stringify(req) });
  if (!res.ok) throw new Error(`dev bridge HTTP ${res.status}`);
  const json = (await res.json()) as { ok: boolean; text?: string; error?: string; usage?: LlmUsage | null };
  if (!json.ok) throw new Error(json.error ?? "unknown LLM error");
  return { text: json.text ?? "", usage: json.usage ?? null };
}

/** Error text used by the backend and dev bridge when the user pressed Stop. */
export const CANCELLED = "작업을 중지했습니다";

export function isCancelled(e: unknown): boolean {
  return String(e instanceof Error ? e.message : e).includes(CANCELLED);
}

/** Kills every running LLM / TTS CLI process (Stop button). */
export async function cancelAll(): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("cancel_all");
    return;
  }
  await fetch("/__dev/cancel", { method: "POST" }).catch(() => {});
}

export interface ProviderStatus {
  id: string;
  found: boolean;
  path?: string | null;
  version?: string | null;
}

export async function detectProviders(settings: Settings): Promise<ProviderStatus[] | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ProviderStatus[]>("detect_providers", {
    claudePath: settings.provider === "claude" ? settings.cliPath || null : null,
    codexPath: settings.provider === "codex" ? settings.cliPath || null : null,
  });
}

/** Asks where to save and writes bytes there (Tauri) or triggers a download (browser). */
export async function saveBytes(
  bytes: Uint8Array,
  defaultName: string,
  filter: { name: string; extensions: string[] },
): Promise<string | null> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: defaultName, filters: [filter] });
    if (!path) return null;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
    return path;
  }
  if (import.meta.env.DEV) {
    // Dev bridge writes into ./exports so browser test runs leave real files.
    const res = await fetch(`/__dev/save?name=${encodeURIComponent(defaultName)}`, { method: "POST", body: bytes as BodyInit });
    if (res.ok) return ((await res.json()) as { path: string }).path;
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return defaultName;
}

/**
 * Opens a file picker and resolves with the chosen files (empty on cancel).
 * The input is attached to the document: WebKit (Tauri on macOS) may never
 * fire "change" for a detached, garbage-collectable input element.
 */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = "none";
    document.body.appendChild(input);
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => done(Array.from(input.files ?? [])), { once: true });
    input.addEventListener("cancel", () => done([]), { once: true });
    input.click();
  });
}
