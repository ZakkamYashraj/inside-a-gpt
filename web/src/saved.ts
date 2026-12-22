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
