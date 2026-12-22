/** One plain sentence about where the selected character looks, worked out from the Trace. */
import { formatWeight } from "./format";

/** "Mostly" means more than half of this character's attention. */
const MOSTLY = 0.5;

/** A character as a noun: a space, a line break, or the letter in quotes. */
export const thing = (char: string) => (char === " " ? "space" : char === "\n" ? "line break" : `“${char}”`);

function place(row: number, col: number, chars: string[]): string {
  if (col === row) return "itself";
  const name = thing(chars[col]);
  if (col === 0) return `the opening ${name === "space" || name === "line break" ? name : chars[0]}`;
  if (col === row - 1) return `the ${name} just before it`;
  return `the ${name} ${row - col} places back`;
}

/** `weights` is the selected character's own row of the Trace. */
export function describeCharacter(weights: Float32Array, row: number, chars: string[]): string {
  const name = `This ${thing(chars[row])}`;
  if (row === 0) return `${name} is the first character, so it can only look at itself.`;
  let best = 0;
  for (let col = 1; col <= row; col++) if (weights[col] > weights[best]) best = col;
  const where = `${place(row, best, chars)} (${formatWeight(weights[best])})`;
  return weights[best] > MOSTLY
    ? `${name} looks mostly at ${where}.`
    : `${name} spreads its attention. It looks most at ${where}.`;
}
