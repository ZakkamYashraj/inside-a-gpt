/** The show's captions, chosen heads, strips and bars, against the saved run. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeCharacter } from "../src/view/character";
import { formatWeight } from "../src/view/format";
import { loadSavedPick, loadSavedTrace } from "../src/saved";
import { actCaption, averages, axisTop, CAPTIONS, chooseHead, FAINT, finaleBars, halfwayOf, leadOf, lengthOf, mostOf, STRIP, stripTop, vectorOf } from "../src/scene/show";
import { flight, joined, momentAt, prepare, repeat, sceneTime, type Program } from "../src/scene/motion";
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
    expect(actCaption(row(9, { 7: 0.9 }))).toBe("The last character looks at the one before");
    expect(actCaption(row(9, { 8: 0.4, 0: 0.3 }))).toBe("The strongest beam comes back to itself");
    expect(actCaption(row(9, { 0: 0.6 }))).toBe("The last character looks mostly at the first");
    expect(actCaption(row(9, { 3: 0.6 }))).toBe("The last character looks mostly 5 places back");
    expect(actCaption(Array(9).fill(1 / 9))).toBe("This head spreads its attention widely");
    expect(actCaption(Array(5).fill(1 / 5))).toBe("This head splits its attention between 5 characters");
    expect(actCaption([1])).toMatch(/only/);
  });

  /** Reads a caption back and checks it against the weights, without using the page's own rules. */
  function untrue(caption: string, weights: number[], again = false): string | undefined {
    const last = weights.length - 1;
    const top = Math.max(...weights);
    const at = weights.indexOf(top);
    const sorted = [...weights].sort((a, b) => b - a);
    const share = (n: number) => sorted.slice(0, n).reduce((a, b) => a + b, 0);
    const claims: [RegExp, (n: number) => boolean][] = again ? [
      [/^Again, it can only look at itself$/, () => last === 0],
      [/^Again, the last character looks mostly at itself$/, () => at === last && top > 0.5],
      [/^Again, the last character looks one back$/, () => at === last - 1 && top > 0.5],
      [/^Again, the last character looks at the first$/, () => at === 0 && top > 0.5],
      [/^Again, the last character looks (\d+) places back$/, (n) => at === last - n && n > 1 && top > 0.5],
      [/^Again, the strongest beam returns to itself$/, () => at === last],
      [/^Again, the strongest beam reaches one back$/, () => at === last - 1],
      [/^Again, the strongest beam reaches the first character$/, () => at === 0],
      [/^Again, the strongest beam reaches (\d+) places back$/, (n) => at === last - n && n > 1],
      [/^Again, attention splits between (\d+) characters$/, (n) => top < 0.25 && share(n) >= 0.9 && share(n - 1) < 0.9],
      [/^Again, attention is spread widely$/, () => top < 0.25 && share(7) < 0.9],
    ] : [
      [/only character/, () => last === 0],
      [/looks at the one before$/, () => at === last - 1 && top > 0.5],
      [/looks mostly at itself$/, () => at === last && top > 0.5],
      [/looks mostly at the first$/, () => at === 0 && top > 0.5],
      [/looks mostly (\d+) places back$/, (n) => at === last - n && n > 1 && top > 0.5],
      [/beam comes back to itself$/, () => at === last && top <= 0.5],
      [/beam reaches the one before$/, () => at === last - 1],
      [/beam reaches the first character$/, () => at === 0],
      [/beam reaches (\d+) places back$/, (n) => at === last - n && n > 1],
      [/between (\d+) characters$/, (n) => top < 0.25 && share(n) >= 0.9 && share(n - 1) < 0.9],
      [/spreads its attention widely$/, () => top < 0.25 && share(7) < 0.9],
    ];
    const found = claims.filter(([pattern]) => pattern.test(caption));
    if (found.length !== 1) return `${found.length} readings of "${caption}"`;
    const [pattern, holds] = found[0];
    if (!holds(Number(pattern.exec(caption)![1]))) return `"${caption}" is not true`;
    return words(caption) > 8 ? `"${caption}" is too long` : undefined;
  }

  it("stay true and short for every block and head of the 20 golden prompts", () => {
    const folder = "../fixtures/golden/";
    const seen = new Set<string>();
    for (const { file, ids, arrays } of JSON.parse(readFileSync(`${folder}manifest.json`, "utf8")).prompts) {
      const bytes = readFileSync(folder + file);
      const values = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
      const { offset, shape } = arrays.attention_lower; // rows of the lower triangle, so the last character's comes last
      for (let i = 1; i <= 36; i++) {
        const end = offset + i * shape[2];
        const weights = Array.from(values.subarray(end - ids.length, end));
        const caption = actCaption(weights);
        expect(untrue(caption, weights)).toBeUndefined();
        expect(untrue(actCaption(weights, true), weights, true)).toBeUndefined();
        seen.add(caption.replace(/\d+/, "N"));
      }
    }
    expect(seen.size).toBeGreaterThan(6);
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
    expect(vectorOf(trace, 3, 5)).toEqual(vector);
    for (const bars of Object.values(STRIP)) {
      const size = 384 / bars;
      averages(vector, bars).forEach((v, i) => {
        let sum = 0;
        for (let k = i * size; k < (i + 1) * size; k++) sum += vector[k];
        expect(v).toBeCloseTo(sum / size, 6);
      });
    }
  });
  it("cut only a few bars", () => {
    const all = trace.ids.map((_, i) => averages(vectorOf(trace, 0, i), STRIP.each));
    const top = stripTop(all);
    const cut = all.flat().filter((v) => Math.abs(v) > top).length;
    expect(cut).toBeGreaterThan(0);
    expect(cut / all.flat().length).toBeLessThanOrEqual(0.021);
  });
  it("reach the next block by adding the heads' result, then the character's own update", () => {
    const { data } = trace.outputs.mlp_out;
    for (let block = 0; block < 6; block++) {
      const halfway = halfwayOf(trace, block, lead);
      const own = data.subarray((block * (lead + 1) + lead) * 384, (block + 1) * (lead + 1) * 384);
      vectorOf(trace, block + 1, lead).forEach((v, i) => expect(v).toBeCloseTo(halfway[i] + own[i], 4));
    }
  });
  it("have the vector's real length", () => {
    const vector = vectorOf(trace, 6, lead);
    expect(lengthOf(vector)).toBeCloseTo(Math.hypot(...vector), 3);
  });
});

describe("bars", () => {
  it("are the ten largest probabilities and everything else, under the axis top", () => {
    const all = softmax(trace.outputs.logits.data.subarray(-65)).sort((a, b) => b - a);
    expect(best.map((b) => b.p)).toEqual(all.slice(0, 10));
    expect(best.reduce((s, b) => s + b.p, rest)).toBeCloseTo(1, 12);
    expect(others).toBe(55);
    expect(axis).toBeCloseTo(0.35, 12);
  });
  it("end just above the tallest one, on a whole 5%", () => {
    expect([0.317, 0.35, 0.02, 0.91, 0.96, 1].map(axisTop)).toEqual([0.35, 0.4, 0.05, 0.95, 1, 1]);
  });
});

describe("the flight", () => {
  const p = prepare(trace, chars);
  const show = flight(p);
  const at = (t: number) => momentAt(show, t);
  const every = (program: Program, step: number) => Array.from({ length: Math.floor(program.length / step) + 1 }, (_, i) => i * step);
  const start = (block: number) => show.beats.find((b) => b.scene === block)!.start;

  it("lasts 24.8 seconds in 21 steps, with no gaps", () => {
    expect(show.length).toBeCloseTo(24.8, 9);
    expect(show.beats).toHaveLength(21);
    show.beats.forEach((b, i) => expect(b.start).toBe(i ? show.beats[i - 1].end : 0));
    const lasting = (block: number) => show.beats.filter((b) => b.scene === block).reduce((s, b) => s + b.end - b.start, 0);
    [4.2, 3, 3, 3, 3, 2.4].forEach((seconds, b) => expect(lasting(b + 1)).toBeCloseTo(seconds, 9));
  });

  it("holds only real values at the end of every step", () => {
    for (const { part, scene, end } of show.beats) {
      const { scenery, panel, head } = at(end);
      const b = scene - 1;
      const real = (i: number) => (part === "heads" ? halfwayOf(trace, b, i) : vectorOf(trace, part === "bars" ? 6 : part === "update" ? b + 1 : Math.max(0, b), i));
      if (part === "entrance") {
        expect(scenery.strips.each.flat().every((v) => v === 0)).toBe(true);
        continue;
      }
      scenery.strips.each.forEach((bars, i) => expect(bars).toEqual(averages(real(i), STRIP.each)));
      expect(panel.values).toEqual(averages(real(lead), STRIP.lead));
      if (part !== "block") continue;
      expect(head).toBe(chooseHead(trace, b).head);
      expect(scenery.reach).toBe(1);
      expect(scenery.beams).toEqual(mostOf(attentionRow(trace, b, head!, lead)));
      expect(scenery.readings).toEqual(chooseHead(trace, b).strongest.map(formatWeight));
    }
  });

  it("never changes a value while the scale is moving", () => {
    for (const { start, end } of show.beats.filter((b) => b.part === "heads")) {
      const middle = (start + end) / 2;
      for (let t = start + 0.001; t <= middle; t += 0.02) expect(at(t).panel.values).toEqual(at(start).panel.values);
      expect(at(middle).panel.top).toBeCloseTo(at(end).panel.top!, 9);
    }
  });

  it("brings everyone on in order, without overtaking", () => {
    for (let t = 0; t <= 1.8; t += 0.1) {
      const enter = at(t).scenery.enter!;
      let from = 0;
      for (const count of p.rows) {
        for (let i = from + 1; i < from + count; i++) expect(enter[i]).toBeLessThanOrEqual(enter[i - 1]);
        from += count;
      }
    }
    expect(new Set(at(1.8).scenery.enter)).toEqual(new Set([1]));
  });

  it("writes a new size only once the bars have grown", () => {
    for (const { scene, start, end } of show.beats.filter((b) => b.part === "update")) {
      const next = p.steps[scene].length.toFixed(1);
      let grown = 0;
      for (let t = start + 0.001; t <= end; t += 0.02) {
        const { panel, sizes, words } = at(t);
        if (panel.grown === 1) grown = Math.max(grown, end - t);
        else {
          expect(sizes).not.toBe("both");
          expect(words.sentence).not.toContain(next);
        }
      }
      // Block 1 is held 0.8 s longer than the first version, which held it 0.4 s.
      if (scene === 1) expect(grown).toBeGreaterThan(1.15);
    }
  });

  it("marks no head and says nothing about looking before the beam starts", () => {
    for (const t of every(show, 0.05)) {
      const { head, looking, words, scenery, beat } = at(t);
      if (head === undefined) {
        expect(scenery.quiet).toBe(true);
        expect(looking).toBe(false);
        expect(words.habit).toBeUndefined();
        expect(words.sentence).not.toMatch(/look/);
        if (beat.part === "block") expect(words.caption).toBe("");
      } else if (beat.part === "block" && scenery.reach! < 1) {
        expect(words.sentence).toBe("This space starts looking.");
      }
    }
    for (let block = 0; block < 6; block++) {
      const { words } = at(sceneTime(show, block + 1));
      expect(words.sentence).toBe(describeCharacter(attentionRow(trace, block, chooseHead(trace, block).head, lead), lead, p.chars));
    }
    // Lamp readings come with the beam, not before.
    for (const block of [1, 2, 3, 4, 5, 6]) expect(at(start(block) + 0.2).scenery.readings).toBeUndefined();
  });

  it("says so when a caption comes back", () => {
    const captions = p.blocks.map((b) => b.caption);
    expect(captions[0]).toBe("The last character looks at the one before");
    expect(captions[2]).toBe("Again, the last character looks one back");
    expect(new Set(captions).size).toBe(captions.length);
    const all = [...captions, ...show.beats.flatMap((b) => [at(b.start + 0.01).words.caption, at(b.end).words.caption])];
    for (const caption of all) expect(words(caption)).toBeLessThanOrEqual(8);
    expect(at(show.beats.find((b) => b.part === "update" && b.scene === 2)!.end).words.caption).toMatch(/^Again, /);
  });

  it("keeps lamp numbers away while the set changes", () => {
    for (const t of every(show, 0.02)) {
      const { scenery } = at(t);
      if (scenery.set.change < 1 || (scenery.curtain ?? 1) < 1) expect(scenery.numbers).toBe(0);
    }
  });

  it("keeps one seat with reduced motion, and cuts to the bars", () => {
    for (const { end, part } of show.beats) expect(momentAt(show, end, true).scenery.camera).toEqual({ at: (part === "bars" ? at(end) : at(0)).scenery.camera.at, move: 1 });
  });

  it("ends close to the bars, with the back rows out of the way", () => {
    const { camera, sunk } = at(show.length).scenery;
    expect(camera).toMatchObject({ at: { frame: "bars" }, move: 1 });
    expect(sunk).toBe(1);
    for (const { part, end } of show.beats) if (part !== "bars") expect(at(end).scenery.sunk ?? 0).toBe(0);
  });
});

describe("the repeat after a pick", async () => {
  const p = prepare(trace, chars);
  const after = joined(await loadSavedPick("", trace, best[0].id, chars[best[0].id]), p);

  it("lasts 5 seconds, or 1.5 inside a word", () => {
    expect(repeat(after, p, 0).length).toBeCloseTo(5, 9);
    expect(repeat(after, p, 0, true, true).length).toBeCloseTo(1.5, 9);
  });

  it("keeps the set still and the rows as they were", () => {
    expect(after.rows).toEqual([17, 17]);
    for (const quick of [false, true]) {
      const show = repeat(after, p, 0, quick, quick);
      for (let t = 0; t <= show.length; t += 0.05) {
        const { scenery, beat } = momentAt(show, t);
        expect(scenery.set).toEqual({ act: "finale", change: 1 });
        // The camera holds still over the six blocks, and all through a quick repeat.
        if (quick || beat.part === "again") expect(scenery.camera.move).toBe(1);
        // Everyone is back on stage while beams are drawn.
        if (beat.part === "again") expect(scenery.sunk ?? 0).toBe(0);
        if (quick) expect(scenery.sunk).toBe(1);
      }
    }
  });

  it("cuts between beams, fewer than three times in any second", () => {
    const show = repeat(after, p, 0);
    const cuts: number[] = [];
    let before = "";
    for (let t = 0; t <= show.length; t += 0.01) {
      const { scenery, block } = momentAt(show, t);
      const picture = scenery.quiet ? "" : String(block);
      if (!scenery.quiet) expect(scenery.reach ?? 1).toBe(1);
      if (picture !== before) cuts.push(t);
      before = picture;
    }
    expect(cuts).toHaveLength(7);
    for (const cut of cuts) expect(cuts.filter((c) => c >= cut && c < cut + 0.99).length).toBeLessThanOrEqual(3);
    // A flash is a pair of opposite changes, so these are at most one and a half a second.
  });

  it("shows each block's real values", () => {
    const show = repeat(after, p, 0);
    for (const { end, scene } of show.beats.filter((b) => b.part === "again")) {
      const { panel, scenery, head } = momentAt(show, end);
      expect(panel.values).toEqual(averages(vectorOf(after.trace, scene, lead + 1), STRIP.lead));
      expect(scenery.beams).toEqual(mostOf(attentionRow(after.trace, scene - 1, head!, lead + 1)));
    }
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
