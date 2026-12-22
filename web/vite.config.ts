import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";

const require = createRequire(import.meta.url);
const wasm = require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm");
const model = new URL("./public/model/model.fp16.onnx", import.meta.url);
// GitHub Pages sends both files gzipped, so `compressed` is what a visitor really downloads.
const measure = (path: string | URL) => {
  const data = readFileSync(path);
  return { bytes: data.length, compressed: gzipSync(data).length, sha256: createHash("sha256").update(data).digest("hex") };
};

export default defineConfig({
  // GitHub Pages serves a project site from /<repository name>/.
  base: "/inside-a-gpt/",
  define: { __RUNTIME__: measure(wasm), __MODEL_COMPRESSED__: measure(model).compressed },
  worker: { format: "es" },
  // The 3D code is one 574 kB file (145 kB compressed), loaded only when the 3D view is shown.
  build: { target: "es2022", chunkSizeWarningLimit: 650 },
  test: { include: ["tests/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
