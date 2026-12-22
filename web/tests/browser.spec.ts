/** The production build, under the GitHub Pages sub-path, against PyTorch's golden data. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf-8"));
const manifest = read("../../fixtures/golden/manifest.json");
const tolerances = read("../../export/tolerances.json");
const FLOAT32 = new URL("../../export/build/model.fp32.onnx", import.meta.url);
const SITE = process.env.SITE_URL;
const BASE = SITE ?? `http://127.0.0.1:${process.env.PORT ?? 4173}/inside-a-gpt/`;
const report: Record<string, unknown> = {};

// One worker, because the tests in this file fill in one report.
test.describe.configure({ mode: "default" });

test.afterAll(() => {
  mkdirSync(new URL("../test-results/", import.meta.url), { recursive: true });
  writeFileSync(new URL(`../test-results/report${SITE ? "-live" : ""}.json`, import.meta.url), JSON.stringify(report, null, 2));
});

async function open(page: Page) {
  const requests: string[] = [];
  const problems: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  // With WIDE_FONT set, the test server withholds the body font on purpose.
  const withheld = (url: string) => !!process.env.WIDE_FONT && url.includes("/sofia-sans-latin-");
  page.on("response", (r) => r.status() >= 400 && !withheld(r.url()) && problems.push(`${r.status()} ${r.url()}`));
  // Safari's engine reports a resize notice put off to the next frame as an error. Nothing is lost by it.
  page.on("pageerror", (e) => e.message.startsWith("ResizeObserver loop") || problems.push(e.message));
  // A published site has no golden data, so hand it over from this computer.
  if (SITE) {
    await page.route("**/__test__/golden/*", (route) => {
      const name = route.request().url().split("/").pop()!;
      return route.fulfill({ body: readFileSync(new URL(`../../fixtures/golden/${name}`, import.meta.url)) });
    });
  }
  const start = Date.now();
  await page.goto("./");
  await expect(page.locator("#source")).toContainText("Saved run from the real model");
  await expect(page.locator("#load")).toBeEnabled();
  return { requests, problems, savedRunMs: Date.now() - start };
}

/** Runs inside the page: every golden prompt through the real page and worker. */
async function compareWithGolden({ manifest, tolerances }: { manifest: any; tolerances: any }) {
  const softmax = (v: Float32Array) => {
    const max = Math.max(...v);
    const e = Array.from(v, (x) => Math.exp(x - max));
    const sum = e.reduce((a, b) => a + b, 0);
    return e.map((x) => x / sum);
  };
  const worst: Record<string, number> = {};
  const note = (name: string, difference: number) => {
    // A NaN must count as a failure, and Math.max keeps it.
    worst[name] = Math.max(worst[name] ?? 0, difference);
  };
  let values = 0;
  let futureWeight = 0;
  let rowSumError = 0;
  const topChoiceFailures: string[] = [];
  const idMismatches: string[] = [];

  for (const entry of manifest.prompts) {
    const golden = new Float32Array(await (await fetch(`__test__/golden/${entry.file}`)).arrayBuffer());
    const { trace } = await (window as any).insideGpt.run(entry.text);
    if (JSON.stringify(trace.ids) !== JSON.stringify(entry.ids)) idMismatches.push(entry.text);
    const part = (name: string) => {
      const { offset, shape } = entry.arrays[name];
      return golden.subarray(offset, offset + shape.reduce((a: number, b: number) => a * b, 1));
    };
    const T = entry.ids.length;
    const V = manifest.model.vocab_size;
    const C = manifest.model.n_embd;

    const logits: Float32Array = trace.outputs.logits.data;
    const expectedLogits = part("logits");
    if (logits.length !== expectedLogits.length) throw new Error("logits have the wrong size");
    for (let i = 0; i < logits.length; i++) note("logits", Math.abs(logits[i] - expectedLogits[i]));
    values += logits.length;
    for (let t = 0; t < T; t++) {
      const p = softmax(expectedLogits.subarray(t * V, (t + 1) * V));
      const q = softmax(logits.subarray(t * V, (t + 1) * V));
      p.forEach((x, i) => note("probabilities", Math.abs(x - q[i])));
      if (t === T - 1) {
        const order = p.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]);
        const chosen = q.indexOf(Math.max(...q));
        if (order[0][0] - order[1][0] > tolerances.PROBABILITY_TIE && chosen !== order[0][1]) {
          topChoiceFailures.push(entry.text);
        }
      }
    }

    const attention: Float32Array = trace.outputs.attention.data;
    const expectedAttention = part("attention_lower");
    const heads = manifest.model.n_layer * manifest.model.n_head;
    if (attention.length !== heads * T * T) throw new Error("attention has the wrong size");
    let at = 0;
    for (let h = 0; h < heads; h++) {
      for (let row = 0; row < T; row++) {
        let sum = 0;
        for (let col = 0; col < T; col++) {
          const value = attention[(h * T + row) * T + col];
          sum += value;
          if (col <= row) note("attention", Math.abs(value - expectedAttention[at++]));
          else futureWeight = Math.max(futureWeight, Math.abs(value));
        }
        rowSumError = Math.max(rowSumError, Math.abs(sum - 1));
      }
    }
    if (at !== expectedAttention.length) throw new Error("not every golden attention weight was compared");
    values += at;

    for (const name of ["residuals", "attn_out", "mlp_out"]) {
      const { data, shape } = trace.outputs[name];
      const expected = part(name);
      let i = 0;
      for (let layer = 0; layer < shape[0]; layer++) {
        for (const position of entry.positions) {
          for (let c = 0; c < C; c++) note(name, Math.abs(data[(layer * T + position) * C + c] - expected[i++]));
        }
      }
      if (i !== expected.length) throw new Error(`not every golden ${name} value was compared`);
      values += i;
    }
  }
  return { worst, values, futureWeight, rowSumError, topChoiceFailures, idMismatches };
}

for (const kind of ["float16", "float32"] as const) {
  test(`${kind} in the browser matches PyTorch`, async ({ page }) => {
    test.skip(kind === "float32" && (!!SITE || !existsSync(FLOAT32)), "float32 is tested locally only");
    const { problems } = await open(page);
    if (kind === "float32") {
      await page.evaluate(() => (window as any).insideGpt.load("__test__/build/model.fp32.onnx").then(() => {}));
    }
    const result = await page.evaluate(compareWithGolden, { manifest, tolerances });
    report[kind] = result;

    expect(result.idMismatches).toEqual([]);
    for (const [name, limit] of Object.entries<number>(tolerances.LIMITS[kind])) {
      expect.soft(result.worst[name], `${kind} ${name}`).toBeLessThanOrEqual(limit);
    }
    expect(result.futureWeight).toBe(0);
    expect(result.rowSumError).toBeLessThanOrEqual(1e-5);
    expect(result.topChoiceFailures).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test("shows the saved run first and downloads the model only when asked", async ({ page }) => {
  const { requests, problems, savedRunMs } = await open(page);
  const heavy = () => requests.filter((u) => /\.(onnx|wasm)$/.test(u));
  expect(heavy()).toEqual([]);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false); // so one thread is the real condition
  const saved = await page.evaluate(() => {
    const t = (window as any).insideGpt.shown();
    return { text: t.text, logits: Array.from(t.outputs.logits.data as Float32Array) };
  });
  await expect(page.locator("#load")).toContainText("about 24 MB compressed download");

  const start = Date.now();
  await page.click("#load");
  await expect(page.locator("#status")).toHaveText("Model ready.", { timeout: 60_000 });
  report.load = { savedRunMs, modelReadyMs: Date.now() - start };
  expect(heavy()).toHaveLength(2);

  // The saved run and a live run of the same text agree.
  const live = await page.evaluate(async (text) => {
    const { trace } = await (window as any).insideGpt.run(text);
    return Array.from(trace.outputs.logits.data as Float32Array);
  }, saved.text);
  const difference = Math.max(...live.map((v, i) => Math.abs(v - saved.logits[i])));
  expect(difference).toBeLessThanOrEqual(tolerances.LIMITS.float16.logits);

  expect(requests.filter((u) => !u.startsWith(BASE) && !u.startsWith("blob:"))).toEqual([]);
  expect(problems).toEqual([]);
});

test("explains rejected characters and drops nothing", async ({ page }) => {
  const { requests } = await open(page);
  await page.fill("#text", "I have 7 cats");
  await expect(page.locator("#problem")).toContainText('"7" (U+0037) at position 8');
  await expect(page.locator("#text")).toHaveValue("I have 7 cats");
  await expect(page.locator("#source")).toContainText("Saved run");
  expect(requests.filter((u) => u.endsWith(".onnx"))).toEqual([]);

  await page.fill("#text", "I have cats");
  await expect(page.locator("#source")).toContainText("Live run", { timeout: 60_000 });
  await expect(page.locator("#problem")).toHaveText("");
});

test("time per run", { tag: "@alone" }, async ({ page }) => {
  await open(page);
  const longest = manifest.prompts.find((p: any) => p.ids.length === 256).text as string;
  await page.evaluate(() => (window as any).insideGpt.load().then(() => {}));
  const timing: Record<number, { median: number; max: number; roundTripMedian: number }> = {};
  for (const length of [16, 64, 256]) {
    timing[length] = await page.evaluate(async (text) => {
      const run = (window as any).insideGpt.run;
      await run(text); // warm-up, not counted
      const inside: number[] = [];
      const roundTrip: number[] = [];
      for (let i = 0; i < 15; i++) {
        const start = performance.now();
        inside.push((await run(text)).ms);
        roundTrip.push(performance.now() - start);
      }
      const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
      return { median: sorted(inside)[7], max: sorted(inside)[14], roundTripMedian: sorted(roundTrip)[7] };
    }, longest.slice(0, length));
  }
  report.timing = timing;
  // The budget is for the development laptop; shared build machines vary too much to enforce it.
  if (!process.env.CI) expect(timing[64].roundTripMedian, "budget for 64 characters").toBeLessThanOrEqual(300);
});
