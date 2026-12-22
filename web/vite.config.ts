import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";

const require = createRequire(import.meta.url);
const wasm = require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm");
const model = new URL("./public/model/model.fp16.onnx", import.meta.url);
// GitHub Pages sends both files gzipped, so this is what a visitor really downloads.
const compressedBytes = gzipSync(readFileSync(wasm)).length + gzipSync(readFileSync(model)).length;

export default defineConfig({
  // GitHub Pages serves a project site from /<repository name>/.
  base: "/inside-a-gpt/",
  define: { __COMPRESSED_BYTES__: compressedBytes },
  worker: { format: "es" },
  build: { target: "es2022" },
  test: { include: ["tests/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
