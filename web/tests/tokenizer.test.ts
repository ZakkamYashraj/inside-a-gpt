import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CharTokenizer } from "../src/tokenizer";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf-8"));
const tokenizer = new CharTokenizer(read("../public/tokenizer.json").chars);
const golden: { text: string; ids: number[] }[] = read("../../fixtures/golden/manifest.json").prompts;

const message = (text: string) => {
  const result = tokenizer.encode(text, 256);
  if (result.ok) throw new Error("expected a rejection");
  return result.message;
};

describe("tokenizer", () => {
  it("gives the same ids as the Python tokenizer on every golden prompt", () => {
    for (const { text, ids } of golden) expect(tokenizer.encode(text, 256)).toEqual({ ok: true, ids });
  });

  it("explains unknown characters instead of dropping them", () => {
    const text = message('I have 7 "cafés" 🙂\t7');
    for (const part of ["U+0037", "position 8, 20", "U+0022", "U+00E9", "without accents", "U+1F642", "tab"]) {
      expect(text).toContain(part);
    }
  });

  it("counts an emoji as one character", () => {
    expect(message("🙂x7")).toContain("position 3");
  });

  it("rejects empty and over-long text without trimming", () => {
    expect(message("")).toContain("at least one");
    expect(message("a".repeat(257))).toContain("remove 1");
    expect(tokenizer.encode("a".repeat(256), 256).ok).toBe(true);
  });
});
