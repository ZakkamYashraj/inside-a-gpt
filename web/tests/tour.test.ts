/** The tour's script against the saved run it narrates. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { loadSavedTrace } from "../src/saved";
import { flight, prepare } from "../src/scene/motion";
import { STOPS, stopTimes, tourMinutes } from "../src/tour";
import { attentionRow } from "../src/trace";

vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(`public/${url}`)));
const trace = await loadSavedTrace("");
const chars = JSON.parse(readFileSync("public/tokenizer.json", "utf8")).chars as string[];
const now = prepare(trace, chars);
const show = flight(now);
const [blocks, heads] = trace.outputs.attention.shape;
const script = STOPS.flatMap((s) => [s.deep, s.flat]);

describe("the tour", () => {
  it("has 8 stops of at most two sentences", () => {
    expect(STOPS).toHaveLength(8);
    for (const words of script) expect(words.split(/[.!?](?:\s|$)/).filter(Boolean).length).toBeLessThanOrEqual(2);
  });

  it("walks the whole show in order, with no gaps", () => {
    const times = stopTimes(show);
    expect(times[0].from).toBe(0);
    times.forEach(({ from, to }, i) => {
      expect(to).toBeGreaterThanOrEqual(from);
      if (i) expect(from).toBe(times[i - 1].to);
    });
    expect(times.at(-1)!.to).toBe(show.length);
  });

  it("states a reading time worked out from its own words", () => {
    const words = STOPS.reduce((sum, s) => sum + s.deep.split(" ").length, 0);
    expect(tourMinutes(show)).toBe(1);
    // Within a minute of an unhurried reading of every word.
    expect(Math.abs(words / 200 - tourMinutes(show))).toBeLessThan(0.75);
  });

  it("says what the saved run really shows", () => {
    const lead = trace.ids.length - 1;
    const said = script.join(" ");
    expect(trace.text[lead]).toBe(" ");
    expect(trace.outputs.residuals.shape.at(-1)).toBe(384);
    expect(blocks).toBe(6);
    expect(heads).toBe(6);
    for (const claim of ["384 numbers", "six blocks", "six ways", "“e” just before it", "“s”", "14.5%"]) expect(said).toContain(claim);

    // Stop 3: the beam shown in block 1 goes from the space to the "e" right before it.
    const row = attentionRow(trace, 0, now.blocks[0].head, lead);
    expect(row.indexOf(Math.max(...row))).toBe(lead - 1);
    expect(trace.text[lead - 1]).toBe("e");
    expect(Math.max(...row)).toBeGreaterThan(0.99);

    // Stop 6: the head followed is the one with the strongest beam.
    now.blocks.forEach(({ head, strongest }, block) => {
      const all = Array.from({ length: heads }, (_, h) => Math.max(...attentionRow(trace, block, h, lead)));
      expect(all[head]).toBe(Math.max(...all));
      expect(strongest).toBe(all[head]);
    });

    // Stop 7.
    expect(now.bars.chars[0]).toBe("s");
    expect((now.bars.best[0].p * 100).toFixed(1)).toBe("14.5");
  });
});
