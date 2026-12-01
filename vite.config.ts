import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { llmDevBridge } from "./dev/llm-bridge.ts";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), llmDevBridge()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // Pre-bundle deps that are only reached lazily (dynamic Tauri imports, 3D
  // post-processing). Otherwise Vite discovers them mid-session, re-optimizes,
  // and the already-open window gets 504 "Outdated Optimize Dep" on import().
  optimizeDeps: {
    include: [
      "@tauri-apps/api/core",
      "@tauri-apps/plugin-dialog",
      "three",
      "three/examples/jsm/loaders/GLTFLoader.js",
      "three/examples/jsm/loaders/RGBELoader.js",
      "three/examples/jsm/postprocessing/BokehPass.js",
      "three/examples/jsm/postprocessing/EffectComposer.js",
      "three/examples/jsm/postprocessing/OutputPass.js",
      "three/examples/jsm/postprocessing/RenderPass.js",
      "three/examples/jsm/postprocessing/ShaderPass.js",
      "three/examples/jsm/postprocessing/UnrealBloomPass.js",
      "three/examples/jsm/utils/SkeletonUtils.js",
    ],
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari15",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
