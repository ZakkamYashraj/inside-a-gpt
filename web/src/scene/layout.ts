/** Where everything stands. Positions are layout, not data; only weights are data. No Three.js here. */

export type Point = [number, number, number];

export const TILE = { width: 1, height: 1.3, depth: 0.3, step: 1.1 };
/** How far each row stands behind and above the next, and the plinth that carries each character's strip. */
export const ROW = { back: 2.3, up: 1.88, plinth: 0.78 };
/** The selected character steps out beside its own place, with this much air on both sides. */
export const STEP_OUT = { forward: 0.28, air: 0.38 };
export const LONGEST_ROW = 24;
/** On an upright phone the rows are short, so that the letters are large enough to read. */
export const TALL_ROW = 10;
export const MOST_BEAMS = 8;
/** Longer texts stay in 2D: the letters would be too small to read. */
export const MOST_CHARACTERS = 64;

/** How far the viewer may orbit, in radians. Within this no tile covers the selected one's neighbours. */
export const ORBIT = { turn: 0.52, lowest: 0.05, highest: 0.36 };

/** Split the text into rows, only after spaces and line breaks where possible, as evenly as it can. */
export function splitRows(chars: string[], longest = LONGEST_ROW): number[] {
  const fill = (cap: number): number[] => {
    const rows: number[] = [];
    let start = 0;
    while (chars.length - start > cap) {
      let end = start + cap;
      while (end > start && chars[end - 1] !== " " && chars[end - 1] !== "\n") end--;
      if (end === start) end = start + cap; // one very long word
      rows.push(end - start);
      start = end;
    }
    return [...rows, chars.length - start];
  };
  const fewest = fill(longest).length;
  for (let cap = Math.ceil(chars.length / fewest); cap < longest; cap++) {
    const rows = fill(cap);
    if (rows.length === fewest) return rows;
  }
  return fill(longest);
}

/** A character has joined: every line break stays where it is, so nobody else changes rows. */
export function extendRows(rows: number[], longest = LONGEST_ROW): number[] {
  const last = rows.at(-1)!;
  return last < longest ? [...rows.slice(0, -1), last + 1] : [...rows, 1];
}

/** So many of the last characters stay on stage with the bars, at least. */
export const LAST_FEW = 4;
/** How many rows that takes. The rows behind them make way for the bars. */
export const rowsKept = (rows: number[]) => (rows.length === 1 || rows.at(-1)! >= LAST_FEW ? 1 : 2);

export interface Layout {
  rows: number[];
  /** Widest row, in stage units. */
  width: number;
  /** Which row each character is in. 0 is the back. */
  rowOf: number[];
  /** The point under each character, on top of its plinth, when nobody has stepped out. */
  places: Point[];
  /** Laid out for an upright phone, on a narrower stage. */
  tall: boolean;
}

export function layOut(rows: number[], tall = false): Layout {
  const widest = Math.max(...rows);
  const places: Point[] = [];
  const rowOf: number[] = [];
  rows.forEach((count, row) => {
    const behind = rows.length - 1 - row;
    for (let i = 0; i < count; i++) {
      rowOf.push(row);
      // Rows share a left margin, like lines of text.
      places.push([(i - (widest - 1) / 2) * TILE.step, behind * ROW.up + ROW.plinth, -behind * ROW.back]);
    }
  });
  return { rows, width: widest * TILE.step, rowOf, places, tall };
}

/**
 * Where everyone stands once `from` has stepped out. Its row opens up, so it stands beside
 * its empty place instead of in front of anyone. The last point is that empty place.
 */
export function stand({ places, rowOf }: Layout, from: number): Point[] {
  const extra = TILE.step + 2 * STEP_OUT.air;
  const points = places.map(([x, y, z], i): Point => {
    if (rowOf[i] !== rowOf[from]) return [x, y, z];
    if (i === from) return [x - extra / 2 + TILE.step + STEP_OUT.air, y, z + STEP_OUT.forward];
    return [x + (i < from ? -extra / 2 : extra / 2), y, z];
  });
  const [x, y, z] = places[from];
  return [...points, [x - extra / 2, y, z]];
}

export interface Beam {
  /** The character being looked at. */
  to: number;
  /** The Trace's own weight, untouched. */
  weight: number;
}

/** The strongest beams from one character, and what the ones left out add up to. */
export function chooseBeams(weights: ArrayLike<number>, from: number, most = MOST_BEAMS) {
  const all: Beam[] = Array.from({ length: from + 1 }, (_, to) => ({ to, weight: weights[to] }));
  all.sort((a, b) => b.weight - a.weight || b.to - a.to);
  const hidden = all.slice(most);
  return { beams: all.slice(0, most), hidden: hidden.length, hiddenShare: hidden.reduce((sum, b) => sum + b.weight, 0) };
}

/** Steeper at the ends and flatter on top than a parabola, so arcs clear the tiles beside them. */
export const ARC_POWER = 2.7;

export interface Arc {
  start: Point;
  end: Point;
  /** How far the middle rises above the straight line between the ends. */
  rise: number;
  /** How far the middle swings to the right. Only for someone almost straight behind. */
  bow: number;
}

/**
 * An arc to every character `from` may look at, in order. All of them rise above the rows
 * behind, and higher the farther they go, so they sit one inside another against the dark wall.
 */
export function arcs(standing: Point[], from: number, { rowOf }: Layout): Arc[] {
  const top = (p: Point): Point => [p[0], p[1] + TILE.height, p[2]];
  const source = top(standing[from]);
  const places = standing.slice(0, from).concat([standing[standing.length - 1]]); // itself: the empty place
  const reach = places.map((p) => p[0] - source[0]);
  const side = (i: number) => (reach[i] < 0 ? -1 : 1);
  // Each leaves from its own spot along the tile's top. Left-going ones use the left part, the
  // farthest nearest the middle; right-going ones mirror that. So beams going one way do not cross.
  const order = places.map((_, i) => i).sort((a, b) => side(a) - side(b) || reach[b] - reach[a]);
  const slot: number[] = [];
  order.forEach((i, at) => (slot[i] = (at + 0.5) / order.length - 0.5));

  const behind = rowOf[from];
  const clear = behind ? behind * (ROW.up + 0.42 * ROW.back) + 0.35 : 1;
  return places.map((place, i) => {
    const start: Point = [source[0] + slot[i] * TILE.width * 0.8, source[1], source[2]];
    const end = top(place);
    const distance = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    // Seen from the front, a beam going straight back would be a line sticking up. Swing it out into a loop.
    const near = Math.abs(reach[i]) / 1.7;
    const steps = i < from ? rowOf[from] - rowOf[i] : 0;
    const bow = steps > 0 && near < 1 ? 1.5 * (1 - near) : 0;
    const rise = (clear + 0.15 * distance) * (bow && steps === 1 ? 0.65 : 1);
    return { start, end, rise, bow };
  });
}

/** A point on an arc's centre line. The beam shader repeats this. */
export function arcPoint({ start, end, rise, bow }: Arc, t: number): Point {
  const out = 1 - Math.abs(2 * t - 1) ** ARC_POWER;
  return [bow, rise, 0].map((far, k) => start[k] + (end[k] - start[k]) * t + far * out) as Point;
}
