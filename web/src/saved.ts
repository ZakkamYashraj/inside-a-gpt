import { OUTPUT_NAMES, type OutputName, type Tensor, type Trace } from "./trace";

interface Header {
  text: string;
  ids: number[];
  arrays: Record<OutputName, { offset: number; shape: number[] }>;
}

/** The small run computed in advance from the real model, shown before any download. */
export async function loadSavedTrace(base: string): Promise<Trace> {
  const [header, buffer] = await Promise.all([
    fetchOk(`${base}saved/trace.json`).then((r) => r.json() as Promise<Header>),
    fetchOk(`${base}saved/trace.bin`).then((r) => r.arrayBuffer()),
  ]);
  const all = new Float32Array(buffer);
  const outputs = {} as Record<OutputName, Tensor>;
  for (const name of OUTPUT_NAMES) {
    const { offset, shape } = header.arrays[name];
    const size = shape.reduce((a, b) => a * b, 1);
    outputs[name] = { shape, data: all.subarray(offset, offset + size) };
  }
  return { source: "saved", text: header.text, ids: header.ids, outputs };
}

export async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
  return response;
}

/**
 * The saved run after one of the likeliest characters is picked. The file holds only the new
 * character's values: earlier ones cannot look at it, so theirs are those of the run before.
 */
export async function loadSavedPick(base: string, before: Trace, id: number, char: string): Promise<Trace> {
  const file = await fetchOk(`${base}saved/picks/${id}.bin`);
  const added = new Float32Array(await file.arrayBuffer());
  const T = before.ids.length;
  const outputs = {} as Record<OutputName, Tensor>;
  let at = 0;
  for (const name of OUTPUT_NAMES) {
    const old = before.outputs[name];
    const square = name === "attention";
    const width = old.shape.at(-1)! + (square ? 1 : 0);
    const layers = old.shape.slice(0, -2);
    const count = layers.reduce((a, b) => a * b, 1);
    const data = new Float32Array(count * (T + 1) * width); // zeros where an earlier character would look ahead
    for (let layer = 0; layer < count; layer++) {
      const from = layer * T * old.shape.at(-1)!;
      const to = layer * (T + 1) * width;
      if (square) for (let row = 0; row < T; row++) data.set(old.data.subarray(from + row * T, from + (row + 1) * T), to + row * width);
      else data.set(old.data.subarray(from, from + T * width), to);
      data.set(added.subarray(at, at + width), to + T * width);
      at += width;
    }
    outputs[name] = { shape: [...layers, T + 1, width], data };
  }
  if (at !== added.length) throw new Error("The saved pick does not match the saved run.");
  return { source: "saved", text: before.text + char, ids: [...before.ids, id], outputs };
}
