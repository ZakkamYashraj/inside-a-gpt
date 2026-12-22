/** Runs the model off the main thread, so the page never freezes. */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { OUTPUT_NAMES, type OutputName, type Tensor } from "./trace";

export type Request =
  | { type: "load"; id: number; url: string; bytes?: number; sha256?: string }
  | { type: "run"; id: number; ids: number[] };

export type Reply =
  | { type: "progress"; id: number; received: number }
  | { type: "loaded"; id: number }
  | { type: "result"; id: number; outputs: Record<OutputName, Tensor>; ms: number }
  | { type: "error"; id: number; message: string };

// One thread: GitHub Pages cannot send the headers that more threads would need.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: wasmUrl };

const scope = self as unknown as Worker;
let session: ort.InferenceSession | undefined;

async function download(request: Extract<Request, { type: "load" }>): Promise<Uint8Array> {
  const response = await fetch(request.url);
  if (!response.ok || !response.body) throw new Error(`Model download failed (${response.status})`);
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    scope.postMessage({ type: "progress", id: request.id, received } satisfies Reply);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (request.sha256) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== request.sha256) throw new Error("The downloaded model is damaged or out of date. Reload the page.");
  }
  return bytes;
}

async function handle(request: Request): Promise<void> {
  if (request.type === "load") {
    session = await ort.InferenceSession.create(await download(request), { executionProviders: ["wasm"] });
    scope.postMessage({ type: "loaded", id: request.id } satisfies Reply);
    return;
  }
  if (!session) throw new Error("The model is not loaded yet.");
  const idx = new ort.Tensor("int64", BigInt64Array.from(request.ids, BigInt), [1, request.ids.length]);
  const start = performance.now();
  const results = await session.run({ idx });
  const ms = performance.now() - start;

  const outputs = {} as Record<OutputName, Tensor>;
  for (const name of OUTPUT_NAMES) {
    const tensor = results[name];
    // Drop the batch dimension: it is first for logits and second for the others.
    const batchAxis = name === "logits" ? 0 : 1;
    outputs[name] = {
      data: new Float32Array(tensor.data as Float32Array),
      shape: tensor.dims.filter((_, axis) => axis !== batchAxis),
    };
  }
  const buffers = OUTPUT_NAMES.map((name) => outputs[name].data.buffer as ArrayBuffer);
  scope.postMessage({ type: "result", id: request.id, outputs, ms } satisfies Reply, buffers);
}

// One request at a time: the runtime cannot run a session twice at once.
let queue = Promise.resolve();
scope.onmessage = (event: MessageEvent<Request>) => {
  queue = queue.then(() =>
    handle(event.data).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      scope.postMessage({ type: "error", id: event.data.id, message } satisfies Reply);
    }),
  );
};
