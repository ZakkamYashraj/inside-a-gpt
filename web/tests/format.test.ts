import { describe, expect, it } from "vitest";
import { exactWeight, formatWeight, headTop, heatColour, percent } from "../src/view/format";
import { describeHead } from "../src/view/pattern";

describe("how values are shown", () => {
  it("writes a weight so the exact 32-bit number can be read back", () => {
    for (const w of [0, 1, 1 / 3, 0.0001234567, 1.5e-9, Math.fround(0.1)]) {
      expect(Math.fround(Number(exactWeight(Math.fround(w))))).toBe(Math.fround(w));
    }
  });

  it("colours linearly in the weight", () => {
    const low = [0, 0, 0] as const;
    const high = [200, 100, 40] as const;
    expect(heatColour(0.25, 1, [...low], [...high])).toEqual([50, 25, 10]);
    expect(heatColour(0.25, 0.5, [...low], [...high])).toEqual([100, 50, 20]);
    expect(heatColour(1, 0.5, [...low], [...high])).toEqual([200, 100, 40]);
  });

  it("finds a head's largest weight below the first row", () => {
    expect(headTop(Float32Array.from([1, 0, 0.75, 0.25]), 2)).toBe(0.75);
  });

  it("shows three decimals and never a small weight as zero", () => {
    expect(formatWeight(0.123456)).toBe("0.123");
    expect(formatWeight(0.0004999)).toBe("<0.001");
    expect(formatWeight(1e-30)).toBe("<0.001");
    expect(formatWeight(0.0005)).toBe("0.001");
    expect(formatWeight(0)).toBe("0");
  });

  it("never rounds a weight up to exactly 1", () => {
    expect(formatWeight(0.9994)).toBe("0.999");
    expect(formatWeight(0.9995)).toBe(">0.999");
    expect(formatWeight(Math.fround(0.99999994))).toBe(">0.999");
    expect(formatWeight(1)).toBe("1.000");
    expect(percent(0.99999)).toBe(">99.99%");
    expect(percent(1)).toBe("100.00%");
  });

  it("never rounds a small probability down to nothing", () => {
    expect(percent(0.000001)).toBe("<0.01%");
    expect(percent(0)).toBe("0.00%");
    expect(percent(0.12345)).toBe("12.35%");
  });
});

describe("the sentence about a head", () => {
  const chars = Array.from("ab cde");
  const T = chars.length;
  /** A matrix where each row gives `share` to one column and spreads the rest. */
  const matrix = (column: (row: number) => number, share: number) =>
    Float32Array.from({ length: T * T }, (_, i) => {
      const [row, col] = [Math.floor(i / T), i % T];
      if (col > row) return 0;
      if (row === 0) return 1;
      return col === column(row) ? share : (1 - share) / row;
    });

  it("names the pattern and its average weight", () => {
    expect(describeHead(matrix((r) => r - 1, 0.9), chars)).toBe(
      "Here, this head mostly looks at the previous character (average weight 0.900).",
    );
    expect(describeHead(matrix((r) => r, 0.8), chars)).toContain("mostly looks at itself (average weight 0.800)");
    expect(describeHead(matrix(() => 0, 0.9), chars)).toContain("the first character of the text");
  });

  it("says when no simple habit matches", () => {
    expect(describeHead(matrix((r) => r - 1, 0.45), chars)).toContain("doesn't match any of the simple habits this page checks for");
  });

  it("says when the text is too short", () => {
    expect(describeHead(Float32Array.from([1, 0, 0.5, 0.5]), ["a", "b"])).toContain("too short");
  });
});
