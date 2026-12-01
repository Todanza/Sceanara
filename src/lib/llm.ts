import type { Settings } from "../types";
import { extractJson } from "./json";
import { mockComplete } from "./mock";
import { invokeLlmWithUsage, type ImageInput, type LlmUsage } from "./platform";
import { SYSTEM, type Task } from "./prompts";

export interface LlmCall {
  task: Task;
  prompt: string;
  images?: ImageInput[];
  label: string;
}

export type Logger = (msg: string, level?: "info" | "error") => void;

function explain(error: unknown, settings: Settings): Error {
  const msg = error instanceof Error ? error.message : String(error);
  const cli = settings.provider === "codex" ? "codex" : "claude";
  if (/authenticat|oauth|log ?in|401|unauthori[sz]ed/i.test(msg)) {
    return new Error(`${msg}\n→ 터미널에서 \`${cli}\`를 실행해 구독 계정으로 다시 로그인한 뒤 재시도하세요.`);
  }
  if (/not found|ENOENT/i.test(msg)) {
    return new Error(`${msg}\n→ ${cli} CLI를 설치하거나 설정에서 CLI 경로를 지정하세요.`);
  }
  return error instanceof Error ? error : new Error(msg);
}

async function callText(settings: Settings, call: LlmCall, prompt: string): Promise<{ text: string; usage: LlmUsage | null }> {
  if (settings.provider === "mock") return { text: await mockComplete(call.task, prompt), usage: null };
  try {
    return await invokeLlmFor(settings, call, prompt);
  } catch (e) {
    throw explain(e, settings);
  }
}

const DRAWING_TASKS = new Set(["visual", "visual-edit", "element-edit", "html-visual", "html-edit", "html-element-edit", "three-visual", "three-edit", "three-element-edit", "three-spec", "three-spec-edit", "three-spec-element-edit", "three-spec-check", "motion-spec", "motion-spec-edit", "motion-spec-element-edit", "lineart-spec", "lineart-spec-edit", "lineart-spec-element-edit"]);

/** Model and effort for a task: drawing tasks may use their own, otherwise the text settings. */
export function modelFor(settings: Settings, task: string): { model?: string; effort?: string } {
  const drawing = DRAWING_TASKS.has(task);
  const model = (drawing && settings.visualModel) || settings.model;
  const effort = (drawing && settings.visualEffort) || settings.effort;
  return { model: model || undefined, effort: effort || undefined };
}

function invokeLlmFor(settings: Settings, call: LlmCall, prompt: string): Promise<{ text: string; usage: LlmUsage | null }> {
  return invokeLlmWithUsage({
    provider: settings.provider as "claude" | "codex" | "custom",
    task: call.task,
    label: call.label,
    ...modelFor(settings, call.task),
    system: SYSTEM,
    prompt,
    images: call.images,
    cliPath: settings.cliPath || undefined,
    customCommand: settings.customCommand || undefined,
    timeoutSec: settings.timeoutSec,
  });
}

/**
 * Calls the model and parses + validates a JSON reply. On malformed output it
 * retries once, telling the model what was wrong.
 */
export async function callJson<T>(
  settings: Settings,
  call: LlmCall,
  validate: (value: unknown) => T,
  log: Logger,
): Promise<T> {
  let prompt = call.prompt;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = performance.now();
    log(`${call.label} 요청${attempt > 1 ? " (재시도)" : ""}`);
    const { text, usage } = await callText(settings, call, prompt);
    const cost = usage ? `, $${usage.costUsd.toFixed(4)} · ${usage.model} · 출력 ${usage.outputTokens.toLocaleString()}토큰` : "";
    try {
      const value = validate(extractJson(text));
      log(`${call.label} 완료 (${((performance.now() - started) / 1000).toFixed(1)}초${cost})`);
      return value;
    } catch (e) {
      lastError = e;
      log(`${call.label}: 응답 형식 오류 (${e instanceof Error ? e.message : e})`, "error");
      prompt = `${call.prompt}\n\nIMPORTANT: Your previous reply could not be used (${
        e instanceof Error ? e.message : e
      }). Reply again with ONLY the complete, valid JSON object.`;
    }
  }
  throw lastError;
}
