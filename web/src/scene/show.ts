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

/** At most 8 words, for someone who knows nothing about AI. It says what the weights show, never why. */
export function actCaption(weights: ArrayLike<number>): string {
  const lead = weights.length - 1;
  const best = mostOf(weights)[0];
  if (lead === 0) return "The only character can only look at itself";
  if (weights[best] < FAINT) return "This head spreads its attention widely";
  const looks = `The last character looks ${weights[best] > MOSTLY ? "mostly" : "most"} at`;
  if (best === lead) return `${looks} itself`;
  if (best === lead - 1) return `${looks} its neighbour`;
  if (best === 0) return `${looks} the first`;
  return `${looks.slice(0, -3)} ${lead - best} places back`;
}

export const CAPTIONS = {
  strips: "Each character becomes a list of numbers",
  update: "Each character updates on its own",
  finale: "The ten most likely next characters",
  pick: "Your pick joins the text",
};

/** How the head was chosen, and how far its attention is spread. */
export function headNote(head: number, weights: ArrayLike<number>): string {
  const spread = mostOf(weights).length;
  const strongest = Math.max(...Array.from(weights));
  return `Head ${head + 1} shown: strongest single beam from the last character (${formatWeight(strongest)}). ${spread === 1 ? "This beam carries" : `These ${spread} beams carry`} at least 90% of its attention. All six heads ran.`;
}

/** One character's vector as averages of neighbouring numbers. `step` 0 is on entry, then after each block. */
export function strip(trace: Trace, step: number, character: number, bars: number): number[] {
  const { data, shape } = trace.outputs.residuals;
  const [, T, C] = shape;
  const start = (step * T + character) * C;
  const size = C / bars;
  return Array.from({ length: bars }, (_, bar) => {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += data[start + bar * size + i];
    return sum / size;
  });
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

/** The ten likeliest next characters, what is left over, and where the axis ends. */
export function finaleBars(trace: Trace): { best: Bar[]; rest: number; others: number; axis: number } {
  const probabilities = nextCharacterProbabilities(trace);
  const best = top(probabilities, 10);
  const rest = Math.max(0, 1 - best.reduce((sum, b) => sum + b.p, 0));
  const highest = Math.max(rest, best[0].p);
  return { best, rest, others: probabilities.length - best.length, axis: [0.25, 0.5, 1].find((a) => a >= highest) ?? 1 };
}

export const shortPercent = (p: number) => (p >= 0.001 && p < 0.9995 ? `${(p * 100).toFixed(1)}%` : percent(p));
