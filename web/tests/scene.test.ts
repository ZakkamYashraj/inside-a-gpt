/** The parts of the 3D view that need no browser: colours, layout, beams and sentences. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKDROP, HEAD_COLOURS, LIGHTNESS, tooFaint } from "../src/scene/colours";
import { arcPoint, arcs, chooseBeams, extendRows, layOut, splitRows, stand, STEP_OUT, TILE } from "../src/scene/layout";
import { describeCharacter } from "../src/view/character";

const header = JSON.parse(readFileSync("public/saved/trace.json", "utf8"));
const raw = readFileSync("public/saved/trace.bin");
const values = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const chars = Array.from(header.text as string);
const [blocks, heads, T] = header.arrays.attention.shape as number[];
const row = (block: number, head: number, from: number) => {
  const start = header.arrays.attention.offset + ((block * heads + head) * T + from) * T;
  return values.subarray(start, start + T);
};

/** OKLab lightness of a screen colour, worked out the other way round from the page. */
function lightness(rgb: number[]): number {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return (
    0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) +
    0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) -
    0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  );
}

describe("head colours", () => {
  it("have the same perceived lightness and are all different", () => {
    expect(HEAD_COLOURS).toHaveLength(heads);
    for (const colour of HEAD_COLOURS) expect(Math.abs(lightness(colour) - LIGHTNESS)).toBeLessThan(0.004);
    expect(new Set(HEAD_COLOURS.map(String)).size).toBe(heads);
  });

  it("call a beam faint only when it is close to the backdrop", () => {
    expect(tooFaint(BACKDROP)).toBe(true);
    for (const colour of HEAD_COLOURS) expect(tooFaint(colour)).toBe(false);
  });
});

describe("beams", () => {
  it("carry the saved run's own weights, and shown plus hidden is everything", () => {
    for (let block = 0; block < blocks; block++)
      for (let head = 0; head < heads; head++)
        for (let from = 0; from < T; from++) {
          const weights = row(block, head, from);
          const { beams, hidden, hiddenShare } = chooseBeams(weights, from);
          expect(beams).toHaveLength(Math.min(8, from + 1));
          expect(hidden).toBe(from + 1 - beams.length);
          for (const b of beams) expect(b.weight).toBe(weights[b.to]);
          const weakest = beams.at(-1)!.weight;
          const kept = new Set(beams.map((b) => b.to));
          for (let to = 0; to <= from; to++) if (!kept.has(to)) expect(weights[to]).toBeLessThanOrEqual(weakest);
          expect(beams.reduce((sum, b) => sum + b.weight, hiddenShare)).toBeCloseTo(1, 5);
        }
  });
});

describe("the layout", () => {
  it("breaks rows after spaces and loses nothing", () => {
    expect(splitRows(chars)).toEqual([17, 16]);
    for (const text of ["a", "x".repeat(64), "ROMEO:\nO, ", "ab ".repeat(21)]) {
      const rows = splitRows(Array.from(text));
      expect(rows.reduce((a, b) => a + b)).toBe(text.length);
      expect(Math.max(...rows)).toBeLessThanOrEqual(24);
    }
  });

  it("keeps every line break when a character joins, up to a full row", () => {
    expect(extendRows([17, 16])).toEqual([17, 17]);
    expect(extendRows([17, 24])).toEqual([17, 24, 1]);
  });

  it("stands the selected character clear of its own place and both neighbours", () => {
    const layout = layOut(splitRows(chars));
    for (let from = 0; from < T; from++) {
      const points = stand(layout, from);
      points.forEach((p, i) => {
        if (i === from || p[1] !== points[from][1]) return;
        expect(Math.abs(p[0] - points[from][0])).toBeGreaterThanOrEqual(TILE.width + STEP_OUT.air + 0.05);
      });
    }
  });

  it("carries every beam over the tiles between its ends", () => {
    const layout = layOut(splitRows(chars));
    for (let from = 0; from < T; from++) {
      const points = stand(layout, from);
      arcs(points, from, layout).forEach((arc, to) => {
        expect(arcPoint(arc, 0)).toEqual(arc.start);
        expect(arc.end[0]).toBeCloseTo(points[to === from ? T : to][0], 9);
        for (let t = 0.02; t < 1; t += 0.02) {
          const [x, y, z] = arcPoint(arc, t);
          for (const [px, py, pz] of points) {
            if (Math.abs(x - px) < TILE.width / 2 && Math.abs(z - pz) < TILE.depth / 2) expect(y).toBeGreaterThan(py + TILE.height);
          }
        }
      });
    }
  });
});

describe("the sentence about a character", () => {
  it("is worked out from the saved run", () => {
    expect(describeCharacter(row(4, 0, T - 1), T - 1, chars)).toBe("This space looks mostly at the opening T (0.676).");
    expect(describeCharacter(row(0, 0, T - 1), T - 1, chars)).toBe("This space looks mostly at the “e” just before it (0.998).");
  });

  it("names itself, the first character and a wide spread", () => {
    const text = Array.from("ab c");
    expect(describeCharacter(Float32Array.from([1, 0, 0, 0]), 0, text)).toContain("can only look at itself");
    expect(describeCharacter(Float32Array.from([0.1, 0.1, 0.1, 0.7]), 3, text)).toBe("This “c” looks mostly at itself (0.700).");
    expect(describeCharacter(Float32Array.from([0.2, 0.3, 0.25, 0.25]), 3, text)).toBe(
      "This “c” spreads its attention. It looks most at the “b” 2 places back (0.300).",
    );
  });
});
