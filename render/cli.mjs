// Scenara render worker.
//   node cli.mjs render --project <project.json> --out <file.mp4> [--audio <narration.wav>] [--chrome <path>] [--cache <dir>]
//   node cli.mjs check [--chrome <path>]
// Prints one JSON object per line: {"type":"progress",...} / {"type":"done",...} / {"type":"error",...}
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition, ensureBrowser } from "@remotion/renderer";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const emit = (o) => process.stdout.write(JSON.stringify(o) + "\n");

/** A free TCP port: Remotion defaults to 3000, which dev servers often occupy. */
function freePort() {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

function chromeCandidates() {
  const p = process.platform;
  if (p === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ];
  }
  if (p === "win32") {
    const pf = process.env["PROGRAMFILES"] ?? "C:\\Program Files";
    const pf86 = process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
    const local = process.env["LOCALAPPDATA"] ?? "";
    return [
      `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
      `${pf86}\\Google\\Chrome\\Application\\chrome.exe`,
      `${local}\\Google\\Chrome\\Application\\chrome.exe`,
      `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${pf}\\Microsoft\\Edge\\Application\\msedge.exe`,
    ];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
}

function findChrome(explicit) {
  if (explicit && existsSync(explicit)) return explicit;
  return chromeCandidates().find((c) => existsSync(c)) ?? null;
}

/** Bundles the Remotion project once per worker version into the cache dir. */
async function getServeUrl(cacheDir) {
  const require = createRequire(import.meta.url);
  const version = require("remotion/package.json").version;
  const stamp = statSync(join(here, "src")).mtimeMs;
  const dir = join(cacheDir, `remotion-bundle-${version}`);
  const stampFile = join(dir, ".scenara-stamp");
  if (existsSync(join(dir, "index.html")) && existsSync(stampFile) && readFileSync(stampFile, "utf8") === String(stamp)) return dir;
  emit({ type: "progress", stage: "bundle", fraction: 0 });
  const out = await bundle({
    entryPoint: join(here, "src", "index.ts"),
    outDir: dir,
    publicDir: join(here, "public"),
    onProgress: (p) => emit({ type: "progress", stage: "bundle", fraction: p / 100 }),
  });
  writeFileSync(join(out, ".scenara-stamp"), String(stamp));
  return out;
}

async function main() {
  if (cmd === "check") {
    const chrome = findChrome(opt("chrome"));
    emit({ type: "done", node: process.version, chrome });
    return;
  }
  if (cmd !== "render") throw new Error("usage: cli.mjs render|check ...");
  const projectPath = resolve(opt("project"));
  const outPath = resolve(opt("out"));
  const audioPath = opt("audio") ? resolve(opt("audio")) : null;
  const cacheDir = opt("cache") ? resolve(opt("cache")) : join(here, ".cache");
  mkdirSync(cacheDir, { recursive: true });
  const chrome = findChrome(opt("chrome"));
  if (!chrome) throw new Error("Chrome 또는 Edge를 찾을 수 없습니다. 설치하거나 설정에서 경로를 지정하세요.");
  await ensureBrowser({ browserExecutable: chrome });

  const project = JSON.parse(readFileSync(projectPath, "utf8"));
  const serveUrl = await getServeUrl(cacheDir);
  // Narration audio is served from the bundle's public folder.
  let audioFile = null;
  if (audioPath && existsSync(audioPath)) {
    const publicDir = join(serveUrl, "public");
    mkdirSync(publicDir, { recursive: true });
    audioFile = `narration-${Date.now()}.wav`;
    copyFileSync(audioPath, join(publicDir, audioFile));
  }
  const inputProps = { project, audioFile };
  emit({ type: "progress", stage: "prepare", fraction: 0 });
  const port = await freePort();
  const composition = await selectComposition({ serveUrl, id: "Scenara", inputProps, browserExecutable: chrome, port });
  let last = 0;
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    outputLocation: outPath,
    inputProps,
    browserExecutable: chrome,
    port,
    imageFormat: "jpeg",
    jpegQuality: 90,
    overwrite: true,
    onProgress: ({ progress, renderedFrames, encodedFrames }) => {
      if (progress - last >= 0.01 || progress === 1) {
        last = progress;
        emit({ type: "progress", stage: "render", fraction: progress, renderedFrames, encodedFrames, totalFrames: composition.durationInFrames });
      }
    },
  });
  emit({ type: "done", out: outPath, frames: composition.durationInFrames, width: composition.width, height: composition.height });
}

main().catch((e) => {
  emit({ type: "error", message: String(e && e.message ? e.message : e) });
  process.exit(1);
});
