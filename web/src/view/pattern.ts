/** One plain sentence about what a head does in this text, worked out from its weights. */
import { formatWeight } from "./format";

/** Which character a simple habit would look at from `row`, or -1 where it does not apply. */
type Target = (row: number, chars: string[]) => number;

const PATTERNS: { name: string; target: Target }[] = [
  { name: "the previous character", target: (row) => row - 1 },
  { name: "itself", target: (row) => row },
  { name: "the character two places back", target: (row) => row - 2 },
  // From the second row the first character is also the previous one, so start later.
  { name: "the first character of the text", target: (row) => (row >= 2 ? 0 : -1) },
  {
    name: "the latest space or line break before it",
    target: (row, chars) => {
      for (let i = row - 1; i >= 0; i--) if (chars[i] === " " || chars[i] === "\n") return i;
      return -1;
    },
  },
];

/** "Mostly" means more than this share of the attention, on average. */
const MOSTLY = 0.5;
const FEWEST_ROWS = 3;

/** The simple habit that gets the most weight on average. The first row is left out: it is always 1 on itself. */
export function strongestPattern(matrix: Float32Array, chars: string[]): { name: string; average: number } | undefined {
  const T = chars.length;
  let best: { name: string; average: number } | undefined;
  for (const { name, target } of PATTERNS) {
    let sum = 0;
    let rows = 0;
    for (let row = 1; row < T; row++) {
      const col = target(row, chars);
      if (col < 0) continue;
      sum += matrix[row * T + col];
      rows++;
    }
    if (rows >= FEWEST_ROWS && (!best || sum / rows > best.average)) best = { name, average: sum / rows };
  }
  return best;
}

export function describeHead(matrix: Float32Array, chars: string[]): string {
  const best = strongestPattern(matrix, chars);
  if (!best) return "This text is too short to show what this head tends to do.";
  const average = `average weight ${formatWeight(best.average)}`;
  return best.average > MOSTLY
    ? `Here, this head mostly looks at ${best.name} (${average}).`
    : `Here, this head doesn't match any of the simple habits this page checks for. The closest is looking at ${best.name} (${average}).`;
}
