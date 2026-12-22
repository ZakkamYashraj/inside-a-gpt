import { describe, expect, it } from "vitest";
import { exactWeight, headTop, heatColour, percent } from "../src/view/format";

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

  it("never rounds a small probability down to nothing", () => {
    expect(percent(0.000001)).toBe("<0.01%");
    expect(percent(0)).toBe("0.00%");
    expect(percent(0.12345)).toBe("12.35%");
  });
});
