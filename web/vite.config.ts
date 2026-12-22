import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig } from "vite";

const require = createRequire(import.meta.url);
const wasm = require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm");

export default defineConfig({
  // GitHub Pages serves a project site from /<repository name>/.
  base: "/inside-a-gpt/",
  define: { __WASM_BYTES__: statSync(wasm).size },
  worker: { format: "es" },
  build: { target: "es2022" },
  test: { include: ["tests/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
