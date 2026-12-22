/** The show's captions, chosen heads, strips and bars, against the saved run. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSavedPick, loadSavedTrace } from "../src/saved";
import { actCaption, CAPTIONS, chooseHead, FAINT, finaleBars, leadOf, mostOf, strip, STRIP, stripTop } from "../src/scene/show";
import { attentionRow, softmax } from "../src/trace";

vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(`public/${url}`)));
afterEach(() => vi.restoreAllMocks());
const trace = await loadSavedTrace("");
const chars = JSON.parse(readFileSync("public/tokenizer.json", "utf8")).chars as string[];
const lead = leadOf(trace);
const { best, rest, others, axis } = finaleBars(trace);
const words = (text: string) => text.split(" ").length;

describe("captions", () => {
  const row = (length: number, peaks: Record<number, number>) => Array.from({ length }, (_, i) => peaks[i] ?? 0);
  it("have at most 8 words, for every head, character and shape of attention", () => {
    const [blocks, heads, T] = trace.outputs.attention.shape;
    for (let b = 0; b < blocks; b++)
      for (let h = 0; h < heads; h++)
        for (let t = 0; t < T; t++) expect(words(actCaption(attentionRow(trace, b, h, t).subarray(0, t + 1)))).toBeLessThanOrEqual(8);
    for (const caption of Object.values(CAPTIONS)) expect(words(caption)).toBeLessThanOrEqual(8);
  });
  it("say what the weights show", () => {
    expect(actCaption(row(9, { 7: 0.9 }))).toBe("The last character looks mostly at its neighbour");
    expect(actCaption(row(9, { 8: 0.4, 0: 0.3 }))).toBe("The last character looks most at itself");
    expect(actCaption(row(9, { 0: 0.6 }))).toBe("The last character looks mostly at the first");
    expect(actCaption(row(9, { 3: 0.6 }))).toBe("The last character looks mostly 5 places back");
    expect(actCaption(Array(9).fill(1 / 9))).toBe("This head spreads its attention widely");
    expect(actCaption([1])).toMatch(/only/);
  });
});

describe("the head shown", () => {
  it("has the largest single weight from the last character", () => {
    for (let block = 0; block < 6; block++) {
      const { head, strongest } = chooseHead(trace, block);
      const all = strongest.map((_, h) => Math.max(...attentionRow(trace, block, h, lead)));
      expect(strongest).toEqual(all);
      expect(all[head]).toBe(Math.max(...all));
    }
  });
  it("spreads widely in block 2 of the saved run, and not in block 1", () => {
    const weights = (block: number) => attentionRow(trace, block, chooseHead(trace, block).head, lead);
    expect(Math.max(...weights(1))).toBeLessThan(FAINT);
    expect(mostOf(weights(1)).length).toBeGreaterThan(8);
    expect(mostOf(weights(0))).toEqual([lead - 1]);
  });
  it("counts the fewest characters that hold 90%", () => {
    expect(mostOf([0.5, 0.1, 0.4])).toEqual([0, 2]);
  });
});

describe("strips", () => {
  it("are plain averages of the vector", () => {
    const { data, shape } = trace.outputs.residuals;
    const vector = data.subarray((3 * shape[1] + 5) * 384, (3 * shape[1] + 6) * 384);
    for (const bars of Object.values(STRIP)) {
      const size = 384 / bars;
      strip(trace, 3, 5, bars).forEach((v, i) => {
        const mean = vector.subarray(i * size, (i + 1) * size).reduce((a, b) => a + b, 0) / size;
        expect(v).toBeCloseTo(mean, 6);
      });
    }
  });
  it("cut only a few bars", () => {
    const all = trace.ids.map((_, i) => strip(trace, 0, i, STRIP.each));
    const top = stripTop(all);
    const cut = all.flat().filter((v) => Math.abs(v) > top).length;
    expect(cut).toBeGreaterThan(0);
    expect(cut / all.flat().length).toBeLessThanOrEqual(0.021);
  });
});

describe("bars", () => {
  it("are the ten largest probabilities and everything else, under the axis top", () => {
    const all = softmax(trace.outputs.logits.data.subarray(-65)).sort((a, b) => b - a);
    expect(best.map((b) => b.p)).toEqual(all.slice(0, 10));
    expect(best.reduce((s, b) => s + b.p, rest)).toBeCloseTo(1, 12);
    expect(others).toBe(55);
    expect([0.25, 0.5, 1]).toContain(axis);
    expect(Math.max(rest, best[0].p)).toBeLessThanOrEqual(axis);
  });
});

describe("a saved first pick", () => {
  it("exists for all ten bars and joins the saved run", async () => {
    for (const { id } of best) {
      const after = await loadSavedPick("", trace, id, chars[id]);
      const T = lead + 2;
      expect(after.text).toBe(trace.text + chars[id]);
      expect(after.outputs.attention.shape).toEqual([6, 6, T, T]);
      for (let block = 0; block < 6; block++)
        for (let head = 0; head < 6; head++) {
          expect(attentionRow(after, block, head, 5).subarray(0, T - 1)).toEqual(attentionRow(trace, block, head, 5));
          expect(attentionRow(after, block, head, T - 1).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
        }
      // Before + attention + feed-forward = after, for the new character in the last block.
      const last = ({ data }: { data: Float32Array }, back = 1) => data.subarray(data.length - (back - 1) * T * 384 - 384, data.length - (back - 1) * T * 384);
      const { residuals, attn_out, mlp_out } = after.outputs;
      last(residuals).forEach((v, i) => expect(v).toBeCloseTo(last(residuals, 2)[i] + last(attn_out)[i] + last(mlp_out)[i], 4));
    }
  });
});
