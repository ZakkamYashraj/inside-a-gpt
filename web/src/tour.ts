/**
 * The guided tour: eight stops over the show's own timeline, always on the saved run.
 * Every statement here is checked against that run in tests/tour.test.ts.
 */
import type { Program } from "./scene/motion";
import { CAPTIONS } from "./scene/show";

export interface Stop {
  /** The step of the show where this stop comes to rest. */
  until: string;
  /** What the card says beside the 3D stage, and beside the 2D map. */
  deep: string;
  flat: string;
  /** Over the picture, where the show's own words would run ahead of the tour. */
  caption?: string;
}

const both = (until: string, words: string): Stop => ({ until, deep: words, flat: words });

const NUMBERS = "The model works with numbers, not letters, so each character becomes a list of 384 numbers.";
const LOOKING = "Each character looks back over the text so far, which is called attention.";
const ways = (mark: string, marks: string) =>
  `Every block looks in six ways at once, and the show follows the one with the strongest ${mark}. ${marks} show where the model looks, not why it makes a choice.`;

export const STOPS: Stop[] = [
  both("Entrance", "This is a small AI model trained only on Shakespeare. It does one thing: guess the next character, which can be a letter, a space or a punctuation mark."),
  { until: "Numbers", deep: `${NUMBERS} The small bars under each tile are a summary of its list.`, flat: `${NUMBERS} The bars below the picture are a summary of the last character’s list.` },
  {
    until: "Block 1, where it looks",
    deep: `${LOOKING} This beam shows the last one, a space, looking at the “e” just before it.`,
    flat: `${LOOKING} The bright square in the bottom row shows the last one, a space, looking at the “e” just before it.`,
  },
  both("Block 1, each on its own", "Each character adds what it found to its own numbers, then updates them on its own. Those two steps together make one block."),
  both("Block 5, where it looks", "The numbers pass through six blocks, and each one looks in its own way. Nobody programmed these patterns: the model learned them by practising on Shakespeare."),
  { until: "Block 6, where it looks", deep: ways("beam", "Beams"), flat: ways("square", "Squares") },
  { caption: CAPTIONS.bars, ...both("The bars", "Now every possible next character gets a chance, and the top one here, “s”, gets only 14.5%. This is a small model, so its writing often sounds like Shakespeare but makes no sense.") },
  both("The bars", "Pick a character, and the model reads the longer text and guesses again. Chatbots like ChatGPT also write by guessing what comes next, but they are vastly bigger and usually work with chunks of words."),
];

/** When each stop starts moving and where it comes to rest. Each starts where the one before ended. */
export function stopTimes({ beats }: Program): { from: number; to: number }[] {
  let from = 0;
  return STOPS.map(({ until }) => {
    const to = beats.find((beat) => beat.name === until)!.end;
    const times = { from, to };
    from = to;
    return times;
  });
}

/** An unhurried reader, for whom the words are new. */
const WORDS_PER_MINUTE = 200;

/** How long the tour takes: each stop lasts as long as its words or its movement, whichever is longer. */
export function tourMinutes(program: Program): number {
  const seconds = stopTimes(program).reduce((sum, { from, to }, i) => sum + Math.max(to - from, (STOPS[i].deep.split(" ").length * 60) / WORDS_PER_MINUTE), 0);
  return Math.max(1, Math.round(seconds / 60));
}
