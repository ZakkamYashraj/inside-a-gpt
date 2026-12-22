/** The show as a function of the Trace and the time alone, so pausing, stepping and jumping can never disagree. */
import type { Trace } from "../trace";
import { attentionRow } from "../trace";
import type { PanelState } from "../view/panel";
import { actCaption, averages, CAPTIONS, chooseHead, FAINT, halfwayOf, headNote, leadOf, lengthOf, mostOf, STRIP, stripTop, vectorOf } from "./show";
import { splitRows } from "./layout";
import type { Scenery } from "./stage";
import { formatWeight } from "../view/format";

/** So far: the start and block 1. A step goes to the end of a beat. */
export const BEATS = [
  { name: "Entrance", end: 1.8 },
  { name: "Strips", end: 3.2 },
  { name: "Beam", end: 4.6 },
  { name: "All six heads add their results", end: 5.2 },
  { name: "Each character updates", end: 6.6 },
];
export const LENGTH = BEATS.at(-1)!.end;

const share = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const ease = (t: number, from: number, to: number) => {
  const u = share(t, from, to);
  return u * u * (3 - 2 * u);
};
/** Quick to start, gentle to stop. */
const settle = (t: number, from: number, to: number) => 1 - (1 - share(t, from, to)) ** 3;
const mix = (a: number[], b: number[], t: number) => (t === 0 ? a : t === 1 ? b : a.map((v, i) => v + (b[i] - v) * t));
const spoken = (char: string) => (char === " " ? "a space" : char === "\n" ? "a line break" : `“${char}”`);

/** Everything the show draws from one Trace, worked out once. */
export function prepare(trace: Trace) {
  const lead = leadOf(trace);
  const chars = Array.from(trace.text);
  const steps = Array.from({ length: trace.outputs.residuals.shape[0] }, (_, step) => {
    const each = trace.ids.map((_, i) => averages(vectorOf(trace, step, i), STRIP.each));
    const fine = averages(vectorOf(trace, step, lead), STRIP.lead);
    return { each, top: stripTop(each), fine, fineTop: stripTop([fine]), length: lengthOf(vectorOf(trace, step, lead)) };
  });
  const blocks = steps.slice(1).map((_, block) => {
    const { head, strongest } = chooseHead(trace, block);
    const weights = attentionRow(trace, block, head, lead);
    const halfway = trace.ids.map((_, i) => halfwayOf(trace, block, i));
    return {
      head,
      caption: actCaption(weights),
      note: headNote(head, weights),
      readings: strongest.map(formatWeight),
      beams: mostOf(weights),
      hairlines: strongest[head] < FAINT,
      strongest: strongest[head],
      each: halfway.map((v) => averages(v, STRIP.each)),
      fine: averages(halfway[lead], STRIP.lead),
      length: lengthOf(halfway[lead]),
    };
  });
  return { trace, chars, lead, name: `The last character, ${spoken(chars[lead])}`, rows: splitRows(chars), steps, blocks };
}
export type Prepared = ReturnType<typeof prepare>;

/** The front panel while block `step` + 1 has not changed anything yet. */
export function panelAt({ steps, name }: Prepared, step: number): PanelState {
  return {
    name,
    values: steps[step].fine,
    top: steps[step].fineTop,
    was: step ? steps[step - 1].fineTop : undefined,
    changedIn: step || undefined,
    lengths: steps.map((s) => s.length),
    reached: step,
  };
}

export interface Moment {
  beat: number;
  act: string;
  caption: string;
  notes: string[];
  scenery: Omit<Scenery, "act" | "bars">;
  panel: PanelState;
  /** Write each front-row character's own size before and after, now that the view is close. */
  sizes: boolean;
}

const FRONT = { turn: 0, lift: 0.12 };

export function momentAt(p: Prepared, t: number): Moment {
  const { steps, blocks, chars, rows } = p;
  const [entry, after] = steps;
  const block = blocks[0];
  const beat = BEATS.findIndex(({ end }) => t <= end + 1e-9);
  const updating = t > BEATS[3].end;

  // Each row comes on from the right in reading order. Later characters lag, so nobody overtakes.
  const enter: number[] = [];
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      const start = 0.15 + (0.25 * row) / Math.max(1, rows.length - 1) + 0.018 * i;
      enter.push(settle(t, start, start + 0.95));
    }
  });

  // The numbers: rise from nothing, wait for the beam, then heads' results, then each one's own update.
  const risen = ease(t, 2.1, 2.7);
  const added = ease(t, 4.9, 5.2);
  const updated = ease(t, 5.55, 6.2);
  const rescaled = ease(t, 4.6, 4.9);
  const scale = (a: number, b: number) => a * (b / a) ** rescaled;
  const values = (from: number[], half: number[], to: number[]) => mix(mix(from, half, added), to, updated).map((v) => (risen === 1 ? v : v * risen));
  const top = scale(entry.top, after.top);

  const camera =
    t <= 3.2
      ? { ...FRONT, was: "whole" as const, frame: "rows" as const, move: ease(t, 1.8, 2.3) }
      : t <= 5.2
        ? { ...FRONT, was: "rows" as const, frame: "whole" as const, move: ease(t, 3.2, 3.6) }
        : { ...FRONT, was: "whole" as const, frame: "lead" as const, move: ease(t, 5.2, 5.6) };

  const small = (v: number) => Number(v.toPrecision(2));
  return {
    beat,
    act: t <= 3.2 ? "Start" : "Block 1 of 6",
    caption: t <= 1.8 ? CAPTIONS.entrance : t <= 3.2 ? CAPTIONS.strips : updating ? CAPTIONS.update : block.caption,
    notes:
      t <= 1.8
        ? [`${chars.length} characters, in reading order.`]
        : t <= 3.2
          ? [`Under each character: its 384 numbers as ${STRIP.each} averages. Full bar = ${small(entry.top)}.`]
          : updating
            ? ["Wide dim bars: before. Bright bars: after. Below them: each character’s own overall size.", `Small strips: full bar = ${small(after.top)}.`]
            : t > 4.9
              ? [`All six heads add their results. Small strips: full bar ${small(entry.top)} → ${small(after.top)}.`]
              : [block.note],
    scenery: {
      camera,
      curtain: ease(t, 0, 0.9),
      enter,
      reach: settle(t, 3.6, 4.2),
      quiet: t < 3.45 || updating,
      readings: t > 3.2 ? block.readings : undefined,
      beams: block.beams,
      hairlines: block.hairlines && !updating,
      strips: { each: entry.each.map((v, i) => values(v, block.each[i], after.each[i])), top, before: updating ? block.each : undefined },
    },
    panel: {
      ...panelAt(p, 0),
      values: values(entry.fine, block.fine, after.fine),
      before: updating ? block.fine : undefined,
      top: t < 2.1 ? undefined : scale(entry.fineTop, after.fineTop),
      ...(t > 4.6 && { was: entry.fineTop, to: after.fineTop, changedIn: 1, changing: true }),
      halfway: t > 4.9 ? block.length : undefined,
      grown: updated,
    },
    sizes: t >= 5.6,
  };
}
