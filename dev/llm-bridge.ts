// Dev-only bridge: lets the browser build (`pnpm dev`) call the same LLM CLIs
// that the Tauri backend uses, so the full pipeline can be tested without
// compiling the desktop shell. Not included in production builds.
import type { Plugin } from "vite";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface Req {
  provider: "claude" | "codex" | "custom";
  /** Pipeline task and UI label, recorded in the usage log. */
  task?: string;
  label?: string;
  model?: string;
  effort?: string;
  system: string;
  prompt: string;
  images?: { mediaType: string; base64: string }[];
  cliPath?: string;
  customCommand?: string;
  timeoutSec?: number;
}

const CANCELLED = "작업을 중지했습니다";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const running = new Set<ChildProcess>();

/** Stop button in dev mode: kill every CLI started by the bridge (whole process group). */
function cancelAll() {
  for (const child of running) {
    (child as ChildProcess & { cancelled?: boolean }).cancelled = true;
    try {
      if (process.platform === "win32") spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)]);
      else process.kill(-child.pid!, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
  running.clear();
}

function track(child: ChildProcess) {
  running.add(child);
  child.on("close", () => running.delete(child));
  return child;
}

function run(cmd: string, args: string[], stdin: string, cwd: string, timeoutMs: number) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = track(spawn(cmd, args, { cwd, shell: process.platform === "win32", detached: process.platform !== "win32" }));
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    // Decode as a stream: a Korean character split across two chunks must not turn into U+FFFD.
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if ((child as ChildProcess & { cancelled?: boolean }).cancelled) reject(new Error(CANCELLED));
      else resolve({ code, stdout, stderr });
    });
    child.stdin.end(stdin);
  });
}

/** Token usage and list-price cost reported by the Claude CLI for one request. */
export interface Usage {
  model: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  durationMs: number;
}

function usageOf(ev: Record<string, unknown>): Usage | null {
  const u = ev.usage as Record<string, number> | undefined;
  if (!u) return null;
  const models = Object.keys((ev.modelUsage as Record<string, unknown>) ?? {});
  return {
    model: models.join("+") || "?",
    costUsd: Number(ev.total_cost_usd ?? 0),
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    durationMs: Number(ev.duration_ms ?? 0),
  };
}

async function complete(req: Req): Promise<{ text: string; usage: Usage | null }> {
  const dir = mkdtempSync(join(tmpdir(), "scenara-"));
  const timeout = (req.timeoutSec ?? 600) * 1000;
  try {
    if (req.provider === "claude") {
      const args = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--tools", "", "--no-session-persistence", "--strict-mcp-config",
        "--system-prompt-file", join(dir, "system-prompt.txt"),
      ];
      writeFileSync(join(dir, "system-prompt.txt"), req.system);
      if (req.model) args.push("--model", req.model);
      if (req.effort && EFFORTS.includes(req.effort)) args.push("--effort", req.effort);
      const content: unknown[] = (req.images ?? []).map((img) => ({
        type: "image",
        source: { type: "base64", media_type: img.mediaType, data: img.base64 },
      }));
      content.push({ type: "text", text: req.prompt });
      const line = JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
      const out = await run(req.cliPath || "claude", args, line, dir, timeout);
      for (const l of out.stdout.split("\n").reverse()) {
        if (!l.trim()) continue;
        try {
          const ev = JSON.parse(l);
          if (ev.type === "result") {
            if (ev.is_error) throw new Error(String(ev.result ?? "claude error"));
            return { text: String(ev.result ?? ""), usage: usageOf(ev) };
          }
        } catch (e) {
          if (e instanceof Error && !(e instanceof SyntaxError)) throw e;
        }
      }
      throw new Error(`claude produced no result (exit ${out.code}): ${out.stderr.slice(0, 500)}`);
    }
    if (req.provider === "codex") {
      const outFile = join(dir, "last.txt");
      const args = ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--output-last-message", outFile];
      if (req.model) args.push("-m", req.model);
      if (req.effort && EFFORTS.includes(req.effort)) {
        args.push("-c", `model_reasoning_effort="${req.effort === "xhigh" || req.effort === "max" ? "high" : req.effort}"`);
      }
      (req.images ?? []).forEach((img, i) => {
        const p = join(dir, `ref${i}.${img.mediaType.split("/")[1] ?? "png"}`);
        writeFileSync(p, Buffer.from(img.base64, "base64"));
        args.push("-i", p);
      });
      args.push("-");
      const out = await run(req.cliPath || "codex", args, `${req.system}\n\n${req.prompt}`, dir, timeout);
      try {
        return { text: readFileSync(outFile, "utf8"), usage: null };
      } catch {
        throw new Error(`codex failed (exit ${out.code}): ${out.stderr.slice(0, 500)}`);
      }
    }
    const [cmd, ...args] = (req.customCommand ?? "").split(" ").filter(Boolean);
    if (!cmd) throw new Error("custom command is empty");
    const out = await run(cmd, args, `${req.system}\n\n${req.prompt}`, dir, timeout);
    if (out.code !== 0) throw new Error(`exit ${out.code}: ${out.stderr.slice(0, 500)}`);
    return { text: out.stdout, usage: null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function llmDevBridge(): Plugin {
  return {
    name: "scenara-llm-dev-bridge",
    apply: "serve",
    configureServer(server) {
      // Dev-only: lets browser testing save exported videos / projects into
      // ./exports. Same-origin requests only, fixed folder, plain file names.
      server.middlewares.use("/__dev/save", (req, res) => {
        const name = new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "";
        const origin = req.headers.origin ?? "";
        if (req.method !== "POST" || !/^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) || !/^[\w.\-가-힣 ()]{1,120}\.(mp4|json|png|wav)$/.test(name)) {
          res.statusCode = 400;
          res.end("bad request");
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const dir = resolve(server.config.root, "exports");
          mkdirSync(dir, { recursive: true });
          const path = join(dir, name);
          writeFileSync(path, Buffer.concat(chunks));
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true, path }));
        });
      });
      // Dev-only: narration TTS through the same Rust code the desktop app
      // uses (`cargo build --bin scenara-tts` in src-tauri first).
      server.middlewares.use("/__dev/tts", (req, res) => {
        const url = new URL(req.url ?? "", "http://x");
        const op = url.searchParams.get("op") ?? "";
        const bin = resolve(server.config.root, "src-tauri/target/debug/scenara-tts" + (process.platform === "win32" ? ".exe" : ""));
        const args =
          op === "voices" ? ["voices", url.searchParams.get("engine") ?? "", url.searchParams.get("lang") ?? ""] : op === "synth" ? ["synth"] : op === "status" ? ["status"] : op === "download" ? ["download"] : null;
        if (!args) {
          res.statusCode = 400;
          res.end("unknown op");
          return;
        }
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const child = track(spawn(bin, args, { detached: process.platform !== "win32" }));
          const out: Buffer[] = [];
          let err = "";
          child.stdout.on("data", (d: Buffer) => out.push(d));
          child.stderr.setEncoding("utf8");
          child.stderr.on("data", (d) => (err += d));
          child.on("error", (e) => {
            res.statusCode = 500;
            res.end(`scenara-tts를 실행할 수 없습니다 (${e.message}). src-tauri에서 cargo build --bin scenara-tts 를 먼저 실행하세요.`);
          });
          child.on("close", (code) => {
            if (res.writableEnded) return;
            if ((child as ChildProcess & { cancelled?: boolean }).cancelled) {
              res.statusCode = 500;
              res.end(CANCELLED);
              return;
            }
            if (code !== 0) {
              res.statusCode = 500;
              res.end(err.trim() || `scenara-tts exit ${code}`);
              return;
            }
            const data = Buffer.concat(out);
            if (op === "synth") {
              res.setHeader("content-type", "application/octet-stream");
              res.end(data);
            } else {
              // download prints progress lines; the last line is the final status.
              const lines = data.toString("utf8").trim().split("\n");
              res.setHeader("content-type", "application/json");
              res.end(op === "download" ? lines[lines.length - 1] : data);
            }
          });
          child.stdin.end(body);
        });
      });
      // Dev-only: 3D asset pack status / download / file bytes through the
      // same Rust code the desktop app uses (scenara-tts pack-* subcommands).
      server.middlewares.use("/__dev/pack", (req, res) => {
        const url = new URL(req.url ?? "", "http://x");
        const op = url.searchParams.get("op") ?? "";
        const pack = url.searchParams.get("pack") ?? "";
        const path = url.searchParams.get("path") ?? "";
        const bin = resolve(server.config.root, "src-tauri/target/debug/scenara-tts" + (process.platform === "win32" ? ".exe" : ""));
        const args = op === "status" ? ["pack-status", pack] : op === "download" ? ["pack-download", pack] : op === "read" ? ["pack-read", pack, path] : null;
        if (!args || !/^[\w.-]+$/.test(pack)) {
          res.statusCode = 400;
          res.end("bad request");
          return;
        }
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const child = track(spawn(bin, args, { detached: process.platform !== "win32" }));
          const out: Buffer[] = [];
          let err = "";
          child.stdout.on("data", (d: Buffer) => out.push(d));
          child.stderr.setEncoding("utf8");
          child.stderr.on("data", (d) => (err += d));
          child.on("error", (e) => {
            res.statusCode = 500;
            res.end(`scenara-tts를 실행할 수 없습니다 (${e.message}). src-tauri에서 cargo build --bin scenara-tts 를 먼저 실행하세요.`);
          });
          child.on("close", (code) => {
            if (res.writableEnded) return;
            if (code !== 0) {
              res.statusCode = 500;
              res.end(err.trim() || `scenara-tts exit ${code}`);
              return;
            }
            const data = Buffer.concat(out);
            if (op === "read") {
              res.setHeader("content-type", "application/octet-stream");
              res.end(data);
            } else {
              const lines = data.toString("utf8").trim().split("\n");
              res.setHeader("content-type", "application/json");
              res.end(lines[lines.length - 1]);
            }
          });
          child.stdin.end(body);
        });
      });
      // Dev-only: the Remotion render worker (render/cli.mjs) for projects with HTML scenes.
      const workerDir = resolve(server.config.root, "render");
      const workerArgs = (sub: string[], chrome: string) => [join(workerDir, "cli.mjs"), ...sub, ...(chrome ? ["--chrome", chrome] : [])];
      const renderStatus = (chrome: string) =>
        new Promise<Record<string, unknown>>((done) => {
          if (!existsSync(join(workerDir, "node_modules"))) {
            done({ node: null, nodePath: process.execPath, chrome: null, workerDir, installed: false, installDir: workerDir, installBytes: 0, ready: false, message: `렌더 워커 의존성이 없습니다: ${workerDir} 에서 pnpm install 을 실행하세요.` });
            return;
          }
          const child = spawn(process.execPath, workerArgs(["check"], chrome), { cwd: workerDir });
          let out = "";
          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (d) => (out += d));
          child.on("close", () => {
            const line = out.trim().split("\n").pop() ?? "{}";
            try {
              const j = JSON.parse(line) as { node?: string; chrome?: string | null };
              const ready = !!j.chrome;
              done({ node: j.node ?? null, nodePath: process.execPath, chrome: j.chrome ?? null, workerDir, installed: true, installDir: workerDir, installBytes: 0, ready, message: ready ? `Node.js ${j.node} · ${j.chrome}` : "Chrome 또는 Edge를 찾을 수 없습니다." });
            } catch {
              done({ node: null, nodePath: process.execPath, chrome: null, workerDir, installed: true, installDir: workerDir, installBytes: 0, ready: false, message: `렌더 워커 점검 실패: ${out.slice(0, 200)}` });
            }
          });
        });
      server.middlewares.use("/__dev/render-status", async (req, res) => {
        const chrome = new URL(req.url ?? "", "http://x").searchParams.get("chrome") ?? "";
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(await renderStatus(chrome)));
      });
      server.middlewares.use("/__dev/render", (req, res) => {
        const url = new URL(req.url ?? "", "http://x");
        const outName = url.searchParams.get("out") ?? "scenara.mp4";
        const audioName = url.searchParams.get("audio") ?? "";
        const chrome = url.searchParams.get("chrome") ?? "";
        if (!/^[\w.\-가-힣 ()]{1,120}\.mp4$/.test(outName)) {
          res.statusCode = 400;
          res.end("bad name");
          return;
        }
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const exports = resolve(server.config.root, "exports");
          mkdirSync(exports, { recursive: true });
          const projectFile = join(exports, `.render-${Date.now()}.json`);
          writeFileSync(projectFile, body);
          const outPath = join(exports, outName);
          const args = workerArgs(["render", "--project", projectFile, "--out", outPath, "--cache", join(workerDir, ".cache")], chrome);
          if (audioName && existsSync(join(exports, audioName))) args.push("--audio", join(exports, audioName));
          const child = track(spawn(process.execPath, args, { cwd: workerDir, detached: process.platform !== "win32" }));
          res.setHeader("content-type", "application/x-ndjson");
          res.setHeader("cache-control", "no-cache");
          child.stdout.on("data", (d: Buffer) => res.write(d));
          let err = "";
          child.stderr.setEncoding("utf8");
          child.stderr.on("data", (d) => (err += d));
          child.on("close", (code) => {
            rmSync(projectFile, { force: true });
            if ((child as ChildProcess & { cancelled?: boolean }).cancelled) res.write(JSON.stringify({ type: "error", message: CANCELLED }) + "\n");
            else if (code !== 0) res.write(JSON.stringify({ type: "error", message: err.trim().split("\n").slice(-6).join("\n") || `worker exit ${code}` }) + "\n");
            res.end();
          });
        });
      });
      server.middlewares.use("/__dev/cancel", (_req, res) => {
        cancelAll();
        res.end("ok");
      });
      // Usage log: one JSON line per Claude request, for cost measurements.
      const usageLog = resolve(server.config.root, "exports", "llm-usage.jsonl");
      server.middlewares.use("/__dev/llm", (req, res) => {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (c) => (body += c));
        req.on("end", async () => {
          try {
            const parsed = JSON.parse(body) as Req;
            const { text, usage } = await complete(parsed);
            if (usage) {
              mkdirSync(resolve(server.config.root, "exports"), { recursive: true });
              appendFileSync(usageLog, JSON.stringify({ time: new Date().toISOString(), task: parsed.task ?? "", label: parsed.label ?? "", effort: parsed.effort ?? "", promptChars: parsed.prompt.length, replyChars: text.length, ...usage }) + "\n");
            }
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: true, text, usage }));
          } catch (e) {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: false, error: String(e instanceof Error ? e.message : e) }));
          }
        });
      });
    },
  };
}
