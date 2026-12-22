/** Runs the model off the main thread, so the page never freezes. */
import * as ort from "onnxruntime-web/wasm";
import { fetchStored, removeOld, type Asset } from "./assets";
import { OUTPUT_NAMES, type OutputName, type Tensor } from "./trace";

export type Request =
  | { type: "load"; id: number; model: Asset; runtime: Asset }
  | { type: "run"; id: number; ids: number[] };

export type Reply =
  | { type: "progress"; id: number; percent: number }
  | { type: "loaded"; id: number }
  | { type: "result"; id: number; outputs: Record<OutputName, Tensor>; ms: number }
  | { type: "error"; id: number; message: string; starting: boolean };

// One thread: GitHub Pages cannot send the headers that more threads would need.
ort.env.wasm.numThreads = 1;

const scope = self as unknown as Worker;
let session: ort.InferenceSession | undefined;
/** Both files have arrived, so anything that goes wrong now is this browser's. */
let arrived = false;
/** How often the page hears from a slow download, so that it does not look stopped. */
const NEWS_MS = 500;

/** Fetch both large files, reporting how much of the two together has arrived. */
async function load(request: Extract<Request, { type: "load" }>): Promise<void> {
  const { model, runtime } = request;
  // Without both checksums (the test's own model) leave what is stored alone.
  if (model.sha256) await removeOld([model, runtime]);
  const total = model.bytes + runtime.bytes;
  const received = [0, 0];
  let last = -1;
  let told = 0;
  const files = await Promise.all(
    [model, runtime].map((asset, i) =>
      fetchStored(asset, (bytes) => {
        received[i] = bytes;
        const percent = Math.min(100, Math.floor((100 * (received[0] + received[1])) / total));
        if (percent === last && performance.now() - told < NEWS_MS) return;
        told = performance.now();
        scope.postMessage({ type: "progress", id: request.id, percent: (last = percent) } satisfies Reply);
      }),
    ),
  );
  arrived = true;
  ort.env.wasm.wasmBinary = files[1].buffer;
  session = await ort.InferenceSession.create(files[0], { executionProviders: ["wasm"] });
}

async function handle(request: Request): Promise<void> {
  if (request.type === "load") {
    await load(request);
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
      scope.postMessage({ type: "error", id: event.data.id, message, starting: arrived && event.data.type === "load" } satisfies Reply);
    }),
  );
};
