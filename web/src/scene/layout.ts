/** Where everything stands. Positions are layout, not data; only weights are data. No Three.js here. */

export type Point = [number, number, number];

export const TILE = { width: 1, height: 1.3, depth: 0.3, step: 1.1 };
export const ROW = { back: 2.3, up: 1.15 };
/** How far the selected character steps forward from its place. */
export const FORWARD = 1.15;
export const LONGEST_ROW = 24;
export const MOST_BEAMS = 8;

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

export interface Layout {
  rows: number[];
  /** Widest row, in stage units. */
  width: number;
  /** The floor point under each character's own place. First row at the back, last at the front. */
  places: Point[];
}

export function layOut(chars: string[]): Layout {
  const rows = splitRows(chars);
  const widest = Math.max(...rows);
  const places: Point[] = [];
  rows.forEach((count, row) => {
    const behind = rows.length - 1 - row;
    for (let i = 0; i < count; i++) {
      // Rows share a left margin, like lines of text.
      places.push([(i - (widest - 1) / 2) * TILE.step, behind * ROW.up, -behind * ROW.back]);
    }
  });
  return { rows, width: widest * TILE.step, places };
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
  /** How far the middle swings to the viewer's right, so a beam straight behind is not seen end-on. */
  lean: number;
}

/** Closer than this sideways, a beam would run almost straight away from the audience. */
const SAME_COLUMN = 1.05;

/**
 * Arcs over the tiles. The rise grows with distance, so beams going the same way sit one
 * inside another instead of crossing. Each leaves from its own spot along the tile's top.
 */
export function arcs(beams: Beam[], from: number, { places }: Layout): Arc[] {
  const top = (p: Point, forward = 0): Point => [p[0], p[1] + TILE.height, p[2] + forward];
  const source = top(places[from], FORWARD);
  const reach = (b: Beam) => places[b.to][0] - source[0];
  // Left-going beams use the left half, the farthest nearest the middle; right-going ones mirror that.
  const behind = beams.filter((b) => Math.abs(reach(b)) < SAME_COLUMN).sort((a, b) => b.to - a.to);
  const left = beams.filter((b) => reach(b) <= -SAME_COLUMN).sort((a, b) => reach(b) - reach(a));
  const right = beams.filter((b) => reach(b) >= SAME_COLUMN).sort((a, b) => reach(b) - reach(a));
  const order = [...left, ...behind, ...right];
  const room = TILE.width * 0.8;
  return beams.map((beam) => {
    const slot = (order.indexOf(beam) + 0.5) / order.length - 0.5;
    const start: Point = [source[0] + slot * room, source[1], source[2]];
    // A beam to itself lands on the empty place the character stepped out of.
    const end = top(places[beam.to]);
    const distance = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const rise = 0.4 + 0.235 * distance;
    return { start, end, rise, lean: behind.includes(beam) ? 0.4 + 0.5 * rise : 0 };
  });
}
