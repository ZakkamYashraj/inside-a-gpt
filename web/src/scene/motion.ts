/** The show as a function of the Trace and the time alone, so pausing, stepping and jumping can never disagree. */
import { attentionMatrix, attentionRow, type Trace } from "../trace";
import { describeCharacter, thing } from "../view/character";
import { formatWeight } from "../view/format";
import type { PanelState } from "../view/panel";
import { describeHead } from "../view/pattern";
import { extendRows, LONGEST_ROW, splitRows, TALL_ROW } from "./layout";
import type { Act } from "./set";
import { actCaption, averages, CAPTIONS, chooseHead, FAINT, finaleBars, halfwayOf, headNote, leadOf, lengthOf, mostOf, shortPercent, STRIP, stripTop, vectorOf } from "./show";
import type { Scenery, Seat } from "./stage";

/** The longest text the model can read. */
export const MOST_READ = 256;

// ---- What a show is made of ------------------------------------------------------------------

type Part = "entrance" | "strips" | "block" | "heads" | "update" | "bars" | "walk" | "strip" | "again";

/** One step of the show. Pressing Step goes to its end. */
export interface Beat {
  name: string;
  part: Part;
  /** 0 is the start, 1 to 6 are the blocks, 7 is the bars. */
  scene: number;
  start: number;
  end: number;
}

export interface Program {
  /** The whole flight, the 5 second repeat after a pick, or the quick one inside a word. */
  kind: "flight" | "repeat" | "quick";
  now: Prepared;
  before?: Prepared;
  /** Which of the ten was picked, and whether the page picked it. */
  picked?: number;
  auto: boolean;
  beats: Beat[];
  length: number;
}

/** Block 1 is slower, because it teaches the pattern. */
const BLOCKS = [[1.4, 0.6, 2.2], ...Array.from({ length: 4 }, () => [1.6, 0.4, 1]), [1.3, 0.3, 0.8]];
/** How long the set takes to change before a block. */
const CHANGE = [0.4, 0.5, 0.5, 0.5, 0.5, 0.4];

const SEATS: Seat[] = [
  { turn: 0, lift: 0.12, frame: "whole" },
  { turn: 0, lift: 0.3, frame: "whole" },
  { turn: -0.25, lift: 0.07, frame: "cast" },
  { turn: 0, lift: 0.16, frame: "cast" },
  { turn: 0.27, lift: 0.12, frame: "cast" },
  { turn: 0, lift: 0.1, frame: "cast" },
];
const FRONT = SEATS[0];
/** Close to the ten choices, with the last few characters in front of them. */
const FINALE: Seat = { turn: 0, lift: 0.1, frame: "bars" };

function compose(parts: [Part, number, number, string][]): { beats: Beat[]; length: number } {
  let end = 0;
  const beats = parts.map(([part, scene, seconds, name]) => {
    const start = end;
    end = Math.round((end + seconds) * 1000) / 1000;
    return { part, scene, name, start, end };
  });
  return { beats, length: end };
}

export function flight(now: Prepared): Program {
  const blocks = BLOCKS.flatMap(([look, heads, update], b): [Part, number, number, string][] => [
    ["block", b + 1, look, `Block ${b + 1}, where it looks`],
    ["heads", b + 1, heads, `Block ${b + 1}, results added`],
    ["update", b + 1, update, `Block ${b + 1}, each on its own`],
  ]);
  return { kind: "flight", now, auto: false, ...compose([["entrance", 0, 1.8, "Entrance"], ["strips", 0, 1.4, "Numbers"], ...blocks, ["bars", 7, 3, "The bars"]]) };
}

/** After a pick. The set stays still, and beams are cut, never faded: 2.5 changes a second. */
export function repeat(now: Prepared, before: Prepared, picked: number, auto = false, quick = false): Program {
  const again = Array.from({ length: 6 }, (_, b): [Part, number, number, string] => ["again", b + 1, 0.4, `Block ${b + 1} again`]);
  const parts: [Part, number, number, string][] = quick
    ? [["walk", 7, 0.6, "Walking on"], ["bars", 7, 0.9, "The bars"]]
    : [["walk", 7, 0.8, "Walking on"], ["strip", 0, 0.4, "Numbers"], ...again, ["bars", 7, 1.4, "The bars"]];
  return { kind: quick ? "quick" : "repeat", now, before, picked, auto, ...compose(parts) };
}

/** The end of the step that says most about a scene. */
export function sceneTime({ beats }: Program, scene: number): number {
  const own = beats.filter((b) => b.scene === scene);
  return (own.find((b) => b.part === "block") ?? own.at(-1) ?? beats.at(-1)!).end;
}

/**
 * Everything the show draws from one Trace, worked out once. `vocabulary` is the model's characters,
 * by id. `tall` lays it out for an upright phone. `rows` keeps the line breaks of the run before.
 */
export function prepare(trace: Trace, vocabulary: string[], tall = false, rows = splitRows(Array.from(trace.text), tall ? TALL_ROW : LONGEST_ROW)) {
  const lead = leadOf(trace);
  const chars = Array.from(trace.text);
  const steps = Array.from({ length: trace.outputs.residuals.shape[0] }, (_, step) => {
    const each = trace.ids.map((_, i) => averages(vectorOf(trace, step, i), STRIP.each));
    const fine = averages(vectorOf(trace, step, lead), STRIP.lead);
    return { each, top: stripTop(each), fine, fineTop: stripTop([fine]), length: lengthOf(vectorOf(trace, step, lead)) };
  });
  const said: string[] = [];
  const blocks = steps.slice(1).map((_, block) => {
    const { head, strongest } = chooseHead(trace, block);
    const weights = attentionRow(trace, block, head, lead);
    const halfway = trace.ids.map((_, i) => halfwayOf(trace, block, i));
    const first = actCaption(weights);
    const caption = said.includes(first) ? actCaption(weights, true) : first;
    said.push(first);
    return {
      head,
      caption,
      note: headNote(head, weights),
      character: describeCharacter(weights, lead, chars),
      habit: describeHead(attentionMatrix(trace, block, head), chars),
      readings: strongest.map(formatWeight),
      beams: mostOf(weights),
      // The beams an upright phone pulls back to keep in the picture.
      reaches: mostOf(weights).filter((to, i) => i === 0 || weights[to] >= 0.1),
      hairlines: strongest[head] < FAINT,
      strongest: strongest[head],
      each: halfway.map((v) => averages(v, STRIP.each)),
      fine: averages(halfway[lead], STRIP.lead),
      length: lengthOf(halfway[lead]),
    };
  });
  const bars = finaleBars(trace);
  return { trace, vocabulary, tall, chars, lead, rows, steps, blocks, bars: { ...bars, chars: bars.best.map(({ id }) => vocabulary[id]) } };
}
export type Prepared = ReturnType<typeof prepare>;

/** The same show with one more character. Nobody changes rows. */
export const joined = (trace: Trace, before: Prepared): Prepared => prepare(trace, before.vocabulary, before.tall, extendRows(before.rows, before.tall ? TALL_ROW : LONGEST_ROW));

// ---- One moment --------------------------------------------------------------------------------

export interface Words {
  caption: string;
  /** Below the stage: what has appeared so far, and nothing else. */
  sentence: string;
  habit?: string;
}

export interface Moment {
  beat: Beat;
  /** The block being shown, and whether its beams have arrived, so there is something to point at. */
  block?: number;
  looking: boolean;
  /** The head whose beam has started. No head is marked before that. */
  head?: number;
  words: Words;
  /** While playing, when it goes by too fast to read the rest. */
  brief?: Words;
  /** Technical notes, shown when paused. The second list is about things only the 3D stage has. */
  notes: string[];
  stageNotes: string[];
  scenery: Scenery;
  panel: PanelState;
  /** Under each front-row character, now that the view is close: its size before, then after as well. */
  sizes?: "before" | "both";
  /** The bars have reached their values, so one can be picked. */
  ready: boolean;
}

const share = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const ease = (t: number, from: number, to: number) => {
  const u = share(t, from, to);
  return u * u * (3 - 2 * u);
};
/** Quick to start, gentle to stop. */
const settle = (t: number, from: number, to: number) => 1 - (1 - share(t, from, to)) ** 3;
const mix = (a: number[], b: number[], t: number) => (t === 0 ? a : t === 1 ? b : a.map((v, i) => v + (b[i] - v) * t));
const small = (v: number) => Number(v.toPrecision(2));
const spoken = (char: string) => (char === " " ? "a space" : char === "\n" ? "a line break" : `“${char}”`);
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Each row comes on from the right in reading order. Later characters lag, so nobody overtakes. */
function entering(rows: number[], t: number): number[] {
  return rows.flatMap((count, row) =>
    Array.from({ length: count }, (_, i) => {
      const start = 0.15 + (0.25 * row) / Math.max(1, rows.length - 1) + 0.018 * i;
      return settle(t, start, start + 0.95);
    }),
  );
}

/** `fixed` is for reduced motion: one seat for the show and one for the bars, with a cut between them. */
export function momentAt(program: Program, time: number, fixed = false): Moment {
  const { now, before, beats, auto, picked } = program;
  const { steps, blocks, chars, lead, bars } = now;
  const t = Math.min(program.length, Math.max(0, time));
  const beat = beats.find(({ end }) => t <= end + 1e-9)!;
  const u = t - beat.start;
  const long = beat.end - beat.start;
  const b = beat.scene - 1;
  const first = program.kind === "flight";
  const me = `this ${thing(chars[lead])}`;
  const it = spoken(chars[lead]);

  const panel = (step: number): PanelState => ({
    name: `The last character, ${it}`,
    values: steps[step].fine,
    top: steps[step].fineTop,
    was: step ? steps[step - 1].fineTop : undefined,
    changedIn: step || undefined,
    lengths: steps.map((s) => s.length),
    reached: step,
  });
  const home: Act = "finale";
  // An upright phone stays close to the last few characters, and pulls back only as far as a beam reaches.
  const { tall } = now;
  const close = (seat: Seat, reach?: number[]): Seat => ({ ...seat, frame: "lead", reach });
  const scenery = (changes: Partial<Scenery> = {}): Scenery => ({
    set: { act: first ? 1 : home, change: 1 },
    camera: { at: FRONT, move: 1 },
    strips: { each: steps[0].each, top: steps[0].top },
    lamps: 1,
    numbers: 1,
    quiet: true,
    ...changes,
    ...(fixed && { camera: { at: changes.camera?.at === FINALE ? FINALE : FRONT, move: 1 } }),
  });
  const base = { beat, looking: false, notes: [] as string[], stageNotes: [] as string[], ready: false };

  switch (beat.part) {
    case "entrance": {
      const open = ease(u, 0, 0.9);
      return {
        ...base,
        words: {
          caption: CAPTIONS.entrance,
          sentence: u < long ? "The characters walk on in reading order." : `${chars.length} character${chars.length > 1 ? "s" : ""}, in reading order.`,
        },
        stageNotes: ["A tile’s place on the stage is layout, not data."],
        scenery: scenery({ curtain: open, numbers: open === 1 ? share(u, 0.9, 1.1) : 0, enter: entering(now.rows, u), strips: { each: steps[0].each.map((v) => v.map(() => 0)), top: steps[0].top } }),
        panel: { ...panel(0), top: undefined },
      };
    }

    case "strips":
    case "strip": {
      // In a repeat the bars leave first, then the new character's numbers rise.
      const [from, to] = first ? [0.3, 0.9] : [0.15, 0.4];
      const risen = ease(u, from, to);
      const { each, top, fine, fineTop } = steps[0];
      const raise = (v: number[]) => (risen === 1 ? v : v.map((x) => x * risen));
      return {
        ...base,
        words: {
          caption: first ? CAPTIONS.strips : CAPTIONS.strip,
          sentence: first
            ? risen < 1 ? "Each character is getting its own list of numbers." : "Each character now carries 384 numbers."
            : `${capital(it)} ${risen < 1 ? "is getting" : "has"} its own list of 384 numbers.`,
        },
        stageNotes: [`Under each character: its 384 numbers as ${STRIP.each} averages. Full bar = ${small(top)}.`],
        scenery: scenery({
          strips: { each: each.map(raise), top },
          ...(first
            ? { camera: { was: FRONT, at: tall ? close(FRONT) : { ...FRONT, frame: "rows" }, move: ease(u, 0, 0.5) } }
            : {
                camera: { was: FINALE, at: FRONT, move: ease(u, 0, 0.35) },
                sunk: 1 - ease(u, 0, 0.3),
                lamps: ease(u, 0.1, 0.4),
                numbers: 0,
                bars: { of: "before", in: 1 - ease(u, 0, 0.3), rise: 1, dim: true },
              }),
        }),
        panel: { ...panel(0), values: raise(fine), top: risen ? fineTop : undefined, fresh: !first },
      };
    }

    case "block":
    case "heads":
    case "update": {
      const { head, readings, beams, hairlines, ...block } = blocks[b];
      const [entry, after] = [steps[b], steps[b + 1]];
      const seat = tall ? close(SEATS[b], blocks[b].reaches) : SEATS[b];
      const closeUp = (b === 0 || tall) && !fixed;
      const lamps = { readings, beams };
      const marks = [`Small strips: full bar = ${small(entry.top)}.`];

      if (beat.part === "block") {
        const change = CHANGE[b];
        const came: Seat = tall ? close(SEATS[Math.max(0, b - 1)]) : b === 0 ? { ...FRONT, frame: "rows" } : b === 1 ? { ...FRONT, frame: "lead" } : SEATS[b - 1];
        const moved = ease(u, 0, change);
        // The view pulls back as the beams grow.
        const pulled = tall ? ease(u, change, change + 0.5) : moved;
        const started = u >= change;
        const reach = settle(u, change, change + (b === 0 ? 0.6 : b === 5 ? 0.4 : 0.5));
        const arrived = reach === 1;
        return {
          ...base,
          block: b,
          looking: arrived,
          head: started ? head : undefined,
          words: {
            caption: started ? block.caption : "",
            sentence: arrived ? block.character : started ? `${capital(me)} starts looking.` : b ? `Block ${b + 1} begins with the numbers block ${b} left.` : "Block 1 begins.",
            habit: arrived ? block.habit : undefined,
          },
          notes: arrived ? [block.note] : [],
          stageNotes: arrived && hairlines ? ["Thin lines trace the beams. Only the glow shows weight."] : marks,
          scenery: scenery({
            set: { act: (b + 1) as Act, was: (b || 1) as Act, change: b ? moved : 1 },
            camera: { was: came, at: seat, move: pulled },
            strips: { each: entry.each, top: entry.top },
            numbers: b ? share(u, change, change + 0.1) : 1,
            quiet: !started,
            reach,
            beams,
            readings: started ? readings : undefined,
            hairlines,
          }),
          panel: panel(b),
        };
      }

      const scale = (from: number, to: number, share: number) => (share === 1 ? to : from * (to / from) ** share);
      if (beat.part === "heads") {
        // First the scale changes, then the numbers do.
        const rescaled = ease(u, 0, long / 2);
        const added = ease(u, long / 2, long);
        return {
          ...base,
          block: b,
          looking: true,
          head,
          words: {
            caption: block.caption,
            sentence: added < 1 ? block.character : "Every character has added what it looked at to its own numbers.",
            habit: added < 1 ? block.habit : undefined,
          },
          notes: ["All six heads add their results."],
          stageNotes: [`Small strips: full bar ${small(entry.top)} → ${small(after.top)}.`],
          scenery: scenery({
            set: { act: (b + 1) as Act, change: 1 },
            camera: { at: seat, move: 1 },
            strips: { each: entry.each.map((v, i) => mix(v, block.each[i], added)), top: scale(entry.top, after.top, rescaled) },
            quiet: false,
            ...lamps,
            hairlines,
          }),
          panel: {
            ...panel(b),
            values: mix(entry.fine, block.fine, added),
            top: scale(entry.fineTop, after.fineTop, rescaled),
            was: entry.fineTop,
            to: after.fineTop,
            changing: true,
            fresh: true,
            halfway: added === 1 ? block.length : undefined,
          },
        };
      }

      const [from, to] = b === 0 ? [0.35, 1] : b === 5 ? [0.05, 0.45] : [0.1, 0.6];
      const updated = ease(u, from, to);
      const near = closeUp && u >= 0.4;
      return {
        ...base,
        block: b,
        words: {
          caption: b ? CAPTIONS.updateAgain : CAPTIONS.update,
          sentence:
            updated < 1
              ? "Each character is working on its own numbers."
              : `In block ${b + 1}, ${me}’s overall size went from ${entry.length.toFixed(1)} to ${after.length.toFixed(1)}.`,
        },
        notes: ["Wide dim bars: before. Bright bars: after."],
        stageNotes: [`${near && b === 0 ? "Under each character: its own overall size. " : ""}Small strips: full bar = ${small(after.top)}.`],
        scenery: scenery({
          set: { act: (b + 1) as Act, change: 1 },
          camera: closeUp ? { was: seat, at: tall ? close(SEATS[b]) : { ...seat, frame: "lead" }, move: ease(u, 0, 0.4) } : { at: seat, move: 1 },
          strips: { each: block.each.map((v, i) => mix(v, after.each[i], updated)), top: after.top, before: block.each },
          readings,
        }),
        panel: {
          ...panel(b),
          values: mix(block.fine, after.fine, updated),
          before: block.fine,
          top: after.fineTop,
          was: entry.fineTop,
          to: after.fineTop,
          changing: true,
          fresh: u < 0.4,
          halfway: block.length,
          grown: updated,
        },
        sizes: near && b === 0 ? (updated === 1 ? "both" : "before") : undefined,
      };
    }

    case "walk": {
      const quick = program.kind === "quick";
      const { best } = before!.bars;
      const arrived = u >= long;
      return {
        ...base,
        words: {
          caption: auto ? CAPTIONS.autoPick : CAPTIONS.pick,
          sentence: arrived ? `${capital(it)} is now the last of ${chars.length} characters.` : `${capital(it)} walks on. It had a ${shortPercent(best[picked!].p)} chance.`,
        },
        stageNotes: ["Dim bars: the run before this pick.", "The strips are from that run too."],
        scenery: scenery({
          strips: { each: steps[6].each, top: before!.steps[6].top },
          camera: { at: FINALE, move: 1 },
          sunk: 1,
          lamps: 0,
          numbers: 0,
          bars: { of: "before", in: quick ? 1 - ease(u, 0.3, 0.6) : 1, rise: 1, dim: true },
          walk: ease(u, 0, long) * 0.35 + share(u, 0, long) * 0.65,
          shift: ease(u, 0, 0.35),
        }),
        panel: { ...panel(0), top: undefined },
      };
    }

    case "again": {
      const { head, readings, beams, hairlines, ...block } = blocks[b];
      const after = steps[b + 1];
      return {
        ...base,
        block: b,
        looking: true,
        head,
        words: { caption: block.caption, sentence: block.character, habit: block.habit },
        brief: { caption: CAPTIONS.again, sentence: "Earlier characters cannot look ahead, so their numbers stay the same." },
        notes: [block.note],
        stageNotes: [`Strips: after this block. Small strips: full bar = ${small(after.top)}.`],
        scenery: scenery({ strips: { each: after.each, top: after.top }, quiet: false, readings, beams, hairlines }),
        // One steady tag: six of them, coming and going, would flicker.
        panel: { ...panel(b + 1), fresh: "New scale each block" },
      };
    }

    case "bars": {
      const [change, from, to] = first ? [0.5, 0.7, 1.5] : program.kind === "repeat" ? [0.3, 0.3, 0.8] : [0.2, 0.2, 0.55];
      const rise = ease(u, from, to);
      const ready = rise === 1;
      const quick = program.kind === "quick";
      const full = chars.length >= MOST_READ;
      const best = bars.best[0];
      return {
        ...base,
        words: {
          caption: !ready || auto ? CAPTIONS.bars : full ? CAPTIONS.full : CAPTIONS.finale,
          sentence: ready
            ? `${capital(spoken(bars.chars[0]))} is the most likely next character, at ${shortPercent(best.p)}.`
            : "The last character’s numbers become a chance for every possible next character.",
          habit: full && ready ? `The model reads at most ${MOST_READ} characters, so nothing more can be picked.` : undefined,
        },
        notes: [ready ? "Each bar is the chance the model gives each character." : "The bars grow to their values.", ...(program.kind === "quick" ? ["All six blocks ran for this character too."] : [])],
        scenery: scenery({
          ...(first && { set: { was: 6, act: home, change: ease(u, 0, change) } }),
          camera: quick ? { at: FINALE, move: 1 } : { was: !first ? FRONT : tall ? close(SEATS[5]) : SEATS[5], at: FINALE, move: ease(u, 0, change) },
          sunk: quick ? 1 : ease(u, 0, change),
          strips: { each: steps[6].each, top: steps[6].top },
          lamps: quick ? 0 : 1 - ease(u, 0, change),
          numbers: 0,
          bars: { of: "now", in: ease(u, change / 5, change + 0.1), rise, dim: false },
          dimmed: rise > 0,
        }),
        panel: panel(6),
        ready,
      };
    }
  }
}
