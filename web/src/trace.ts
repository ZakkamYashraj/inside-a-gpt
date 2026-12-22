/** Everything from one model run. The page draws only from this. */

export const OUTPUT_NAMES = ["logits", "attention", "residuals", "attn_out", "mlp_out"] as const;
export type OutputName = (typeof OUTPUT_NAMES)[number];

export interface Tensor {
  data: Float32Array;
  /** Shape without the batch dimension. */
  shape: number[];
}

export interface Trace {
  source: "saved" | "live";
  text: string;
  ids: number[];
  /** logits: T x V. attention: blocks x heads x T x T. vectors: (blocks) x T x C. */
  outputs: Record<OutputName, Tensor>;
}

export function softmax(logits: ArrayLike<number>): number[] {
  const values = Array.from(logits);
  const max = Math.max(...values);
  const exp = values.map((v) => Math.exp(v - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((v) => v / sum);
}

/** Probabilities for the character that comes after the last one. */
export function nextCharacterProbabilities(trace: Trace): number[] {
  const { data, shape } = trace.outputs.logits;
  const vocab = shape[1];
  return softmax(data.subarray(data.length - vocab));
}

export function top(probabilities: number[], k: number): { id: number; p: number }[] {
  return probabilities
    .map((p, id) => ({ id, p }))
    .sort((a, b) => b.p - a.p)
    .slice(0, k);
}

/** One head at one block: T x T, row by row. Row = the token looking. */
export function attentionMatrix(trace: Trace, block: number, head: number): Float32Array {
  const { data, shape } = trace.outputs.attention;
  const [, heads, T] = shape;
  const start = (block * heads + head) * T * T;
  return data.subarray(start, start + T * T);
}

/** What one head at one block gives from token `to` to every token. */
export function attentionRow(trace: Trace, block: number, head: number, to: number): Float32Array {
  const T = trace.outputs.attention.shape[2];
  return attentionMatrix(trace, block, head).subarray(to * T, (to + 1) * T);
}

export function visible(char: string): string {
  return char === " " ? "␣" : char === "\n" ? "↵" : char;
}
