/** What each act of the show says and draws, worked out from the Trace. No drawing here. */
import { attentionRow, nextCharacterProbabilities, top, type Trace } from "../trace";
import { formatWeight, percent } from "../view/format";

/** The lead is the last character: the prediction is read from its vector. */
export const leadOf = (trace: Trace) => trace.ids.length - 1;

/** Below this, even the selected character's strongest beam is hard to see. */
export const FAINT = 0.25;
const MOSTLY = 0.5;
/** "Most of its attention", for counting how many characters it is spread over. */
const MOST = 0.9;

/** Bars per strip. Each is the average of 384 / bars numbers. */
export const STRIP = { each: 12, lead: 48 };

/** Each head's strongest weight from the lead, and the head with the largest. */
export function chooseHead(trace: Trace, block: number): { head: number; strongest: number[] } {
  const heads = trace.outputs.attention.shape[1];
  const strongest = Array.from({ length: heads }, (_, head) => Math.max(...attentionRow(trace, block, head, leadOf(trace))));
  return { head: strongest.indexOf(Math.max(...strongest)), strongest };
}

/** The fewest characters that together get 90% of the attention, strongest first. */
export function mostOf(weights: ArrayLike<number>): number[] {
  const order = Array.from(weights, (_, i) => i).sort((a, b) => weights[b] - weights[a]);
  let sum = 0;
  const from = order.findIndex((i) => (sum += weights[i]) >= MOST);
  return order.slice(0, from < 0 ? order.length : from + 1);
}

/** Fewer characters than this is a choice between a few, not a wide spread. */
const WIDE = 8;

/**
 * At most 8 words, for someone who knows nothing about AI. It says what the weights show, never
 * why, and must hold for any text: "looks at" needs more than half of the attention. `again` is
 * for a block whose caption an earlier block has already used.
 */
export function actCaption(weights: ArrayLike<number>, again = false): string {
  const lead = weights.length - 1;
  if (lead === 0) return again ? "Again, it can only look at itself" : "The only character can only look at itself";
  const most = mostOf(weights);
  const best = most[0];
  if (again) {
    if (weights[best] < FAINT) return most.length < WIDE ? `Again, attention splits between ${most.length} characters` : "Again, attention is spread widely";
    const back = lead - best;
    const [itself, one, far] = weights[best] > MOSTLY ? ["looks mostly at itself", "looks one back", "looks"] : ["returns to itself", "reaches one back", "reaches"];
    const who = weights[best] > MOSTLY ? "the last character" : "the strongest beam";
    return `Again, ${who} ${back === 0 ? itself : back === 1 ? one : best === 0 ? `${far} ${far === "looks" ? "at the first" : "the first character"}` : `${far} ${back} places back`}`;
  }
  if (weights[best] < FAINT) return most.length < WIDE ? `This head splits its attention between ${most.length} characters` : "This head spreads its attention widely";
  const back = lead - best;
  if (weights[best] > MOSTLY) {
    if (back === 1) return "The last character looks at the one before";
    return `The last character looks mostly ${back === 0 ? "at itself" : best === 0 ? "at the first" : `${back} places back`}`;
  }
  if (back === 0) return "The strongest beam comes back to itself";
  return `The strongest beam reaches ${back === 1 ? "the one before" : best === 0 ? "the first character" : `${back} places back`}`;
}

export const CAPTIONS = {
  entrance: "Each tile is one character of the text",
  strips: "Each character becomes a list of numbers",
  update: "Each character updates on its own",
  updateAgain: "Again, each character updates on its own",
  bars: "How likely is each next character?",
  finale: "Pick what comes next",
  /** The model cannot read a longer text, so nothing can be picked. */
  full: "This text is full, so picking stops",
  pick: "Your pick joins the text",
  autoPick: "The top choice joins the text",
  strip: "The new character becomes a list of numbers",
  /** Over all six blocks of a repeat, which pass too fast for a caption each. */
  again: "The same six blocks, for the longer text",
};

/** How the head was chosen, and how far its attention is spread. */
export function headNote(head: number, weights: ArrayLike<number>): string {
  const spread = mostOf(weights).length;
  const strongest = Math.max(...Array.from(weights));
  return `Head ${head + 1} shown: strongest single beam from the last character (${formatWeight(strongest)}). ${spread === 1 ? "This beam carries" : `These ${spread} beams carry`} at least 90% of its attention. All six heads ran.`;
}

/** A character's 384 numbers. `step` 0 is on entry, then after each block. */
export function vectorOf(trace: Trace, step: number, character: number): Float32Array {
  const { data, shape } = trace.outputs.residuals;
  const [, T, C] = shape;
  return data.subarray((step * T + character) * C, (step * T + character + 1) * C);
}

/** Partway through a block: all six heads' results are added, and the character has not updated on its own yet. */
export function halfwayOf(trace: Trace, block: number, character: number): Float32Array {
  const { data, shape } = trace.outputs.attn_out;
  const start = (block * shape[1] + character) * shape[2];
  return vectorOf(trace, block, character).map((v, i) => v + data[start + i]);
}

/** The vector's real length, from all of its numbers. */
export const lengthOf = (vector: Float32Array) => Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));

/** A vector as averages of neighbouring numbers. */
export function averages(vector: Float32Array, bars: number): number[] {
  const size = vector.length / bars;
  return Array.from({ length: bars }, (_, bar) => vector.subarray(bar * size, (bar + 1) * size).reduce((a, b) => a + b, 0) / size);
}

/** The value drawn at full height. The largest 2% go past it and are marked as cut. */
export function stripTop(strips: number[][]): number {
  const sizes = strips.flat().map(Math.abs).sort((a, b) => a - b);
  return sizes[Math.floor(0.98 * (sizes.length - 1))] || 1;
}

export interface Bar {
  id: number;
  p: number;
}

/** Just above the tallest bar, on a whole 5%. */
export const axisTop = (tallest: number) => Math.min(100, (Math.floor(tallest * 20 + 1e-9) + 1) * 5) / 100;

/** The ten likeliest next characters, what is left over, and where the axis ends. */
export function finaleBars(trace: Trace): { best: Bar[]; rest: number; others: number; axis: number } {
  const probabilities = nextCharacterProbabilities(trace);
  const best = top(probabilities, 10);
  const rest = Math.max(0, 1 - best.reduce((sum, b) => sum + b.p, 0));
  return { best, rest, others: probabilities.length - best.length, axis: axisTop(Math.max(rest, best[0].p)) };
}

export const shortPercent = (p: number) => (p >= 0.001 && p < 0.9995 ? `${(p * 100).toFixed(1)}%` : percent(p));
