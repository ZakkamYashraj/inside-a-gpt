/** The 2D view: what is on screen equals the Trace, and the downloads are stored. */
import { expect, test, type Page } from "@playwright/test";

const SAVED = "Saved run from the real model";

async function open(page: Page) {
  await page.goto("./");
  await expect(page.locator("#source")).toContainText(SAVED);
  await expect(page.locator("#load")).toBeEnabled();
  if (await page.locator("#menu-open").isVisible()) {
    // On a phone these are in the menu, which closes after each.
    for (const name of ["2D view", "Block 1", "Head 1"]) {
      await page.click("#menu-open");
      await page.locator("#menu").evaluate((menu) => Promise.all(menu.getAnimations().map((a) => a.finished)));
      await page.getByRole("radio", { name }).check({ force: true });
    }
    return;
  }
  await page.getByRole("radio", { name: "2D view" }).check();
  await page.locator("summary").click();
  await choose(page, 0, 0);
}

/** The Trace's own numbers, straight from the page's data. */
const weight = (page: Page, block: number, head: number, row: number, col: number) =>
  page.evaluate(
    ([b, h, r, c]) => {
      const { data, shape } = (window as any).insideGpt.shown().outputs.attention;
      return data[((b * shape[1] + h) * shape[2] + r) * shape[2] + c] as number;
    },
    [block, head, row, col],
  );

/** Scroll the map onto the screen, then say where a cell is. */
const centre = async (page: Page, row: number, col: number) => {
  await page.locator("#map").scrollIntoViewIfNeeded();
  return page.evaluate(([r, c]) => (window as any).insideGpt.cellCentre(r, c) as { x: number; y: number }, [row, col]);
};

/** The colour actually painted a little inside a cell, away from the selection outlines. */
const painted = (page: Page, row: number, col: number) =>
  page.evaluate(
    async ([r, c]) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const canvas = document.querySelector<HTMLCanvasElement>("#map canvas")!;
      const box = canvas.getBoundingClientRect();
      const at = (window as any).insideGpt.cellCentre(r, c);
      const x = Math.floor((at.x - box.left) * devicePixelRatio);
      const y = Math.floor((at.y - box.top) * devicePixelRatio);
      return Array.from(canvas.getContext("2d")!.getImageData(x, y, 1, 1).data.slice(0, 3));
    },
    [row, col],
  );

/** The readout must name the cell and carry exactly the Trace's weight. */
async function expectCell(page: Page, block: number, head: number, row: number, col: number) {
  const text = await page.evaluate(() => Array.from((window as any).insideGpt.shown().text as string));
  await expect(page.locator("#readout .from")).toContainText(`character ${row + 1}`);
  await expect(page.locator("#readout .to")).toContainText(`character ${col + 1}`);
  const tiles = page.locator("#sentence .ch");
  await expect(tiles.nth(row)).toHaveClass(/looking/);
  await expect(tiles.nth(col)).toHaveClass(/looked/);
  await expect(page.locator("#sentence .looking")).toHaveCount(1);
  await expect(page.locator("#sentence .looked")).toHaveCount(1);
  const shownChar = (c: string) => (c === " " ? "␣" : c === "\n" ? "↵" : c);
  await expect(tiles.nth(row)).toHaveText(shownChar(text[row]));
  await expect(tiles.nth(col)).toHaveText(shownChar(text[col]));
  if (col > row) {
    await expect(page.locator("#readout .weight")).toHaveText("Blocked");
  } else {
    const value = await weight(page, block, head, row, col);
    const rounded = value === 0 ? "0" : value < 0.0005 ? "<0.001" : value < 1 && value >= 0.9995 ? ">0.999" : value.toFixed(3);
    await expect(page.locator("#readout .weight")).toHaveText(rounded);
    // The full value on request is exactly the Trace's.
    // dispatchEvent, so that keyboard focus stays on the map.
    await page.locator("#full").dispatchEvent("click");
    expect(Math.fround(Number(await page.locator("#readout .weight").textContent()))).toBe(value);
    await page.locator("#full").dispatchEvent("click");
  }
}

const choose = async (page: Page, block: number, head: number) => {
  await page.getByRole("radio", { name: `Block ${block + 1}` }).check();
  await page.getByRole("radio", { name: `Head ${head + 1}` }).check();
};

test("hovering shows the Trace's weights, in every block and head tried", async ({ page }) => {
  await open(page);
  for (const [block, head] of [[0, 0], [1, 3], [5, 5]]) {
    await choose(page, block, head);
    for (const [row, col] of [[0, 0], [5, 2], [32, 31], [20, 20], [4, 9]]) {
      const at = await centre(page, row, col);
      await page.mouse.move(at.x, at.y);
      await expectCell(page, block, head, row, col);
    }
  }
});

test("colour is linear in the weight and future cells are not painted as zero", async ({ page }) => {
  await open(page);
  const low = [0x12, 0x11, 0x0f];
  const high = [0xff, 0xc4, 0x6b];
  const expected = (w: number, top: number) => low.map((v, i) => Math.round(v + (high[i] - v) * Math.min(1, w / top)));
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
  const cells = [[0, 0], [8, 3], [20, 12], [32, 5], [32, 32]];

  for (const [row, col] of cells) {
    const got = await painted(page, row, col);
    expect(close(got, expected(await weight(page, 0, 0, row, col), 1)), `cell ${row},${col}: ${got}`).toBe(true);
  }
  // Blocked cells are curtain stripes: red, which no weight can produce.
  const [r, g] = await painted(page, 3, 25);
  expect(r).toBeGreaterThanOrEqual(g);
  expect(close(await painted(page, 3, 25), expected(0, 1))).toBe(false);
  expect(r).toBeLessThan(80); // quiet: near black, with faint stripes
  await expect(page.locator("#scale-note")).toContainText("Same scale, 0 to 1");

  await page.check("#brighten");
  const top = await page.evaluate(() => {
    const { data, shape } = (window as any).insideGpt.shown().outputs.attention;
    const T = shape[2];
    return Math.max(...(data as Float32Array).subarray(T, T * T));
  });
  await expect(page.locator("#scale-note")).toContainText("Scale changes with the head");
  await expect(page.locator("#top")).toHaveText(top.toFixed(3));
  for (const [row, col] of cells) {
    const got = await painted(page, row, col);
    expect(close(got, expected(await weight(page, 0, 0, row, col), top)), `bright ${row},${col}: ${got}`).toBe(true);
  }
});

test("arrow keys move between cells", async ({ page }) => {
  await open(page);
  await page.locator("#map").focus();
  const start = await centre(page, 10, 4);
  await page.mouse.click(start.x, start.y);
  await page.mouse.move(0, 0);
  await page.keyboard.press("ArrowRight");
  await expectCell(page, 0, 0, 10, 5);
  await page.keyboard.press("ArrowDown");
  await expectCell(page, 0, 0, 11, 5);
  await page.keyboard.press("Shift+ArrowRight");
  await expectCell(page, 0, 0, 11, 15); // later than row 12, so blocked
  await page.keyboard.press("End");
  await expectCell(page, 0, 0, 11, 11);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expectCell(page, 0, 0, 10, 0);
});

test("the bars are the Trace's next-character probabilities", async ({ page }) => {
  await open(page);
  const expected = await page.evaluate(() => {
    const { data, shape } = (window as any).insideGpt.shown().outputs.logits;
    const last = Array.from((data as Float32Array).subarray(data.length - shape[1]));
    const max = Math.max(...last);
    const e = last.map((v) => Math.exp(v - max));
    const sum = e.reduce((a, b) => a + b, 0);
    const best = e.map((v) => v / sum).sort((a, b) => b - a).slice(0, 10);
    return [...best, 1 - best.reduce((a, b) => a + b, 0)];
  });
  const bars = page.locator("#next li");
  await expect(bars).toHaveCount(11);
  for (const [i, p] of expected.entries()) {
    expect(Number(await bars.nth(i).getAttribute("data-p"))).toBeCloseTo(p, 12);
    const text = p > 0 && p < 0.00005 ? "<0.01%" : (p * 100).toFixed(2) + "%";
    await expect(bars.nth(i).locator(".p")).toHaveText(text);
    const width = await bars.nth(i).locator(".fill").evaluate((el) => parseFloat((el as HTMLElement).style.width));
    expect(width).toBeCloseTo(p * 100, 3);
  }
  await expect(bars.nth(10).locator(".label")).toHaveText("everything else");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

  test("fits the width, and tapping reads a cell", async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const at = await centre(page, 20, 8);
    await page.touchscreen.tap(at.x, at.y);
    await expectCell(page, 0, 0, 20, 8);
    // The value is on screen with the map, without scrolling.
    const map = (await page.locator("#map").boundingBox())!;
    const readout = (await page.locator("#readout").boundingBox())!;
    expect(readout.y - (map.y + map.height)).toBeLessThan(40);

    await page.click("#zoom");
    const zoomed = await centre(page, 20, 8);
    await page.touchscreen.tap(zoomed.x, zoomed.y);
    await expectCell(page, 0, 0, 20, 8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});

test("a second visit downloads neither the model nor the runtime", async ({ page, browserName }) => {
  // Checked by hand in a kept profile, where the files do survive.
  test.skip(browserName === "webkit", "Playwright's Safari window is a private one, which forgets stored files on reload");
  const requests: string[] = [];
  page.on("request", (r) => /\.(onnx|wasm)$/.test(r.url()) && requests.push(r.url()));
  const percentages: string[] = [];
  await page.exposeFunction("sawStatus", (text: string) => percentages.push(text));
  const watch = () =>
    page.evaluate(() => {
      const status = document.getElementById("status")!;
      new MutationObserver(() => (window as any).sawStatus(status.textContent)).observe(status, { childList: true });
    });

  await open(page);
  await expect(page.locator("#load")).toContainText("MB compressed download");
  await watch();
  await page.click("#load");
  await expect(page.locator("#status")).toHaveText("Model ready.", { timeout: 60_000 });
  expect(requests).toHaveLength(2);
  // Progress is a percentage that only rises, never a second size to compare with the button.
  const seen = percentages.map((t) => /(\d+)%$/.exec(t)?.[1]).filter(Boolean).map(Number);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen.at(-1)).toBe(100);
  expect(percentages.join(" ")).not.toContain("MB");

  // An old version left behind, and another project's cache on the same origin.
  await page.evaluate(async () => {
    await (await caches.open("inside-a-gpt:downloads")).put("old-model.onnx?sha256=0", new Response("old"));
    await (await caches.open("someone-else")).put("theirs", new Response("x"));
  });

  requests.length = 0;
  await page.reload();
  await expect(page.locator("#load")).toHaveText("Load model (saved on this device)");
  await page.click("#load");
  await expect(page.locator("#status")).toHaveText("Model ready.", { timeout: 60_000 });
  expect(requests).toEqual([]);
  const stored = await page.evaluate(async () => ({
    ours: (await (await caches.open("inside-a-gpt:downloads")).keys()).map((r) => r.url),
    theirs: (await (await caches.open("someone-else")).keys()).length,
  }));
  expect(stored.ours).toHaveLength(2);
  expect(stored.ours.every((url) => /\.(onnx|wasm)\?sha256=[0-9a-f]{64}$/.test(url))).toBe(true);
  expect(stored.theirs).toBe(1);
});

test("stays responsive with 256 characters", { tag: "@alone" }, async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  const text = "First Citizen:\nBefore we proceed any further, hear me speak.\n\n".repeat(6).slice(0, 256);
  await page.fill("#text", text);
  await expect(page.locator("#source")).toContainText("Live run", { timeout: 60_000 });
  await expect(page.locator("#sentence .ch")).toHaveCount(256);

  // Time from the input to the next painted frame: hovering, changing head, zooming.
  const times = await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    const map = document.getElementById("map")!;
    const time = async (act: (i: number) => void) => {
      const all: number[] = [];
      for (let i = 0; i < 12; i++) {
        await frame();
        const start = performance.now();
        act(i);
        await frame();
        all.push(performance.now() - start);
      }
      return all.sort((a, b) => a - b)[6];
    };
    const heads = document.querySelectorAll<HTMLInputElement>('input[name="head"]');
    return {
      key: await time(() => map.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))),
      head: await time((i) => heads[i % 6].click()),
      zoom: await time(() => document.getElementById("zoom")!.click()),
    };
  });
  console.log("256 characters, median ms to the next frame:", times);
  for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThanOrEqual(process.env.CI ? 500 : 100);

  await page.locator("#map").focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowLeft");
  const row = Number(/character (\d+)/.exec((await page.locator("#readout .from").textContent())!)![1]) - 1;
  const col = Number(/character (\d+)/.exec((await page.locator("#readout .to").textContent())!)![1]) - 1;
  await expectCell(page, 0, 5, row, col);
});

test("a small weight is never shown as zero", async ({ page }) => {
  await open(page);
  const cell = await page.evaluate(() => {
    const { data, shape } = (window as any).insideGpt.shown().outputs.attention;
    const T = shape[2];
    for (let row = T - 1; row > 0; row--)
      for (let col = 0; col <= row; col++) if (data[row * T + col] > 0 && data[row * T + col] < 0.0005) return [row, col];
  });
  const at = await centre(page, cell![0], cell![1]);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator("#readout .weight")).toHaveText("<0.001");
  await expectCell(page, 0, 0, cell![0], cell![1]);
  await page.click("#full");
  await expect(page.locator("#full")).toHaveText("Show 3 decimals");
  await expect(page.locator("#readout .weight")).not.toHaveText("<0.001");
});

test("the sentence about the head agrees with the Trace", async ({ page }) => {
  await open(page);
  const seen = new Set<string>();
  for (let block = 0; block < 6; block++) {
    for (const head of [0, 3]) {
      await choose(page, block, head);
      const text = (await page.locator("#pattern").textContent())!;
      // Work out the named pattern's average again, separately.
      const [, name, stated] = /(?:looks at|looking at) (.+) \(average weight (.+)\)\./.exec(text)!;
      const average = await page.evaluate(
        ([b, h, pattern]) => {
          const trace = (window as any).insideGpt.shown();
          const { data, shape } = trace.outputs.attention;
          const T = shape[2];
          const chars = Array.from(trace.text as string);
          let sum = 0;
          let rows = 0;
          for (let r = 1; r < T; r++) {
            let c = -1;
            if (pattern === "the previous character") c = r - 1;
            else if (pattern === "itself") c = r;
            else if (pattern === "the character two places back") c = r - 2;
            else if (pattern === "the first character of the text") c = r >= 2 ? 0 : -1;
            else c = Math.max(chars.lastIndexOf(" ", r - 1), chars.lastIndexOf("\n", r - 1));
            if (c < 0) continue;
            sum += data[((Number(b) * shape[1] + Number(h)) * T + r) * T + c];
            rows++;
          }
          return sum / rows;
        },
        [block, head, name] as const,
      );
      expect(stated).toBe(average < 0.0005 ? "<0.001" : average.toFixed(3));
      expect(text.includes("mostly")).toBe(average > 0.5);
      seen.add(text);
    }
  }
  expect(seen.size).toBeGreaterThan(3);
});

test("the placeholder is the saved run's text", async ({ page }) => {
  await open(page);
  const saved = await page.evaluate(() => (window as any).insideGpt.shown().text as string);
  expect(await page.locator("#text").getAttribute("placeholder")).toBe(saved);
});

test("a starter prompt says it downloads, then runs", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => r.url().endsWith(".onnx") && requests.push(r.url()));
  await open(page);
  await expect(page.locator("#size")).toContainText("first click (or typing) downloads the model, about 24 MB");
  await expect(page.locator("#starters button")).toHaveCount(3);
  expect(requests).toEqual([]);
  for (const i of [1, 0, 2]) {
    await page.locator("#starters button").nth(i).click();
    const text = await page.locator("#text").inputValue();
    await expect.poll(() => page.evaluate(() => (window as any).insideGpt.shown().text), { timeout: 60_000 }).toBe(text);
    await expect(page.locator("#problem")).toHaveText("");
  }
  expect(requests).toHaveLength(1);
  await expect(page.locator("#size")).toHaveText("Try a starter:");
});

test("most of the map is on screen at 1440 by 900", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const map = (await page.locator("#map").boundingBox())!;
  expect((900 - map.y) / map.height).toBeGreaterThanOrEqual(0.8);
});
