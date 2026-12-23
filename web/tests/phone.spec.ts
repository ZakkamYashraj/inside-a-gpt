/** The page on a phone: one screen, a stage of its own shape, and a keyboard that comes and goes. */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectDrawing, expectStill } from "./moving";

const SCREENS = [[360, 640], [375, 667], [375, 812], [412, 915], [812, 375], [640, 360]] as const;
const SAVED = "To be, or not to be, that is the ";
const phoneAt = async (browser: Browser, baseURL: string | undefined, width: number, height: number, more = {}) => {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, deviceScaleFactor: 2, baseURL, ...more });
  return { context, page: await context.newPage() };
};

async function open(page: Page, { first = false, at = undefined as number | undefined } = {}) {
  if (!first) await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto(at === undefined ? "./" : `./?t=${at}`);
  await page.waitForFunction(() => (window as any).insideGpt?.stage()?.shown, null, { timeout: 60_000 });
}
const shownText = (page: Page) => page.evaluate(() => (window as any).insideGpt.shown().text as string);
const time = (page: Page) => page.evaluate(() => (window as any).insideGpt.player().t as number);
const resting = (page: Page) => page.waitForFunction(() => !(window as any).insideGpt.player().playing, null, { timeout: 60_000 });
const onStage = (page: Page) => page.evaluate(() => (window as any).insideGpt.stage().chars.join("") as string);
/** The sheet has stopped sliding. */
const openMenu = async (page: Page) => {
  await page.locator("#menu-open").tap();
  await page.locator("#menu").evaluate((menu) => Promise.all(menu.getAnimations().map((a) => a.finished)));
};
/** The keyboard as a phone reports it: only the visible part of the page gets smaller. */
const keyboard = (page: Page, left: number) =>
  page.evaluate((height) => {
    Object.defineProperty(visualViewport, "height", { configurable: true, get: () => height });
    visualViewport!.dispatchEvent(new Event("resize"));
  }, left);

for (const [width, height] of SCREENS)
  test(`at ${width} by ${height} everything is on one screen that does not scroll, and each choice can be touched`, async ({ browser, baseURL }) => {
    const { context, page } = await phoneAt(browser, baseURL, width, height);
    await open(page);
    const r = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const parts = [".masthead", "#tour-start", "#menu-open", ".picture", "#play", "#replay", "#finish", "#text", "#run"];
      const picture = box(".picture");
      scrollTo(0, 500);
      return {
        lost: parts.filter((s) => box(s).left < 0 || box(s).top < 0 || box(s).right > innerWidth || box(s).bottom > innerHeight),
        small: ["#tour-start", "#menu-open", "#play", "#replay", "#finish", "#text", "#run"].filter((s) => box(s).height < 43.9 || box(s).width < 43.9),
        choices: [...document.querySelectorAll("#choices button")].map((b) => b.getBoundingClientRect()).map((b) => ({
          size: Math.min(b.width, b.height),
          inside: b.left >= picture.left && b.right <= picture.right && b.top >= picture.top && b.bottom <= picture.bottom,
        })),
        apart: [...document.querySelectorAll("#choices button")].every((a, i, all) => all.every((b, k) => {
          const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
          return i === k || p.right <= q.left + 1 || q.right <= p.left + 1 || p.bottom <= q.top + 1 || q.bottom <= p.top + 1;
        })),
        scrolled: scrollY,
        zooms: parseFloat(getComputedStyle(document.getElementById("text")!).fontSize) < 16,
        // Swiping up or down over the stage is left to the browser.
        touch: getComputedStyle(document.querySelector("#stage canvas")!).touchAction,
      };
    });
    expect(r.lost).toEqual([]);
    expect(r.small).toEqual([]);
    expect(r.choices).toHaveLength(10);
    for (const c of r.choices) expect(c.size).toBeGreaterThanOrEqual(44);
    expect(r.choices.every((c) => c.inside)).toBe(true);
    expect(r.apart).toBe(true);
    expect(r).toMatchObject({ scrolled: 0, zooms: false, touch: "pan-y" });
    await context.close();
  });

/** At rest on a block: every beam drawn, where it runs, and what hangs or stands in its way. */
const beamsNow = (page: Page) =>
  page.evaluate(() => {
    const stage = (window as any).insideGpt.stage();
    stage.render();
    const { clientWidth: w, clientHeight: h } = stage.holder;
    const wrong: string[] = [];
    const gl = stage.renderer.getContext();
    const scale = stage.canvas.width / w;
    const pixel = new Uint8Array(4);
    const lamps = [0, 1, 2, 3, 4, 5].map((i) => stage.lampCentre(i));
    const wide = Math.abs(lamps[1].x - lamps[0].x) / 2;
    const material = stage.beams.material.uniforms;
    const drawn = stage.drawnBeams();
    const strongest = drawn[0];
    for (const { to } of drawn) {
      const points = Array.from({ length: 41 }, (_, i) => stage.beamPoint(to, i / 40));
      const words = document.querySelector(".surtitle")!.getBoundingClientRect().height;
      if (points.some((p) => p.x < 0 || p.x > w || p.y > h)) wrong.push(`beam to ${to} leaves the picture`);
      if (points.some((p) => p.y < words)) wrong.push(`beam to ${to} runs behind the words`);
      if (points.some((p) => lamps.some((l) => Math.abs(l.x - p.x) < wide && p.y < l.y + wide * 0.5))) wrong.push(`beam to ${to} reaches the lamps`);
    }
    // The strongest is one unbroken line: nothing along it is darker than its own colour.
    let dark = 0;
    for (let i = 1; i < 40; i++) {
      const p = stage.beamPoint(strongest.to, i / 40);
      gl.readPixels(Math.round(p.x * scale), Math.round((h - p.y) * scale), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const want = [0, 1, 2].map((k) => 255 * (material.low.value.getComponent(k) + (material.high.value.getComponent(k) - material.low.value.getComponent(k)) * strongest.level));
      if ([0, 1, 2].some((k) => pixel[k] < want[k] - 12)) dark++;
    }
    if (dark) wrong.push(`the strongest beam is broken at ${dark} of 39 points`);
    return { wrong, count: drawn.length, plates: stage.lamps.plates().filter((p: any) => p.opacity > 0.95).length, close: stage.isClose(stage.scenery.camera.at) };
  });

for (const [width, height] of SCREENS)
  test(`at ${width} by ${height} every beam is whole and below the lamps, for the saved run and all ten picks`, async ({ browser, baseURL }) => {
    const { context, page } = await phoneAt(browser, baseURL, width, height);
    await open(page);
    const scene = (n: number) => page.evaluate((i) => (document.querySelectorAll('input[name="scenes"]')[i] as HTMLElement).click(), n);
    const wrong: string[] = [];
    const seen = { close: 0, whole: 0 };
    for (let run = -1; run < 10; run++) {
      if (run >= 0) {
        await open(page);
        await page.locator("#choices button").nth(run).dispatchEvent("click");
        await expect.poll(async () => (await shownText(page)).length).toBe(SAVED.length + 1);
      }
      for (let block = 1; block <= 6; block++) {
        await scene(block);
        const r = await beamsNow(page);
        expect(r.count).toBeGreaterThan(0);
        seen[r.close ? "close" : "whole"]++;
        if (!r.close && r.plates !== 6) r.wrong.push(`only ${r.plates} lamp numbers can be read`);
        wrong.push(...r.wrong.map((w) => `${run < 0 ? "saved run" : `pick ${run + 1}`}, block ${block}: ${w}`));
      }
    }
    expect(wrong).toEqual([]);
    // The view does follow the action.
    expect(seen.close).toBeGreaterThan(0);
    expect(seen.whole).toBeGreaterThan(0);
    await context.close();
  });

test("a first visit opens in 3D, behind the curtain, and the show plays by itself", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  await open(page, { first: true });
  await expect(page.locator("#stage canvas")).toBeVisible();
  const { playing, curtain } = await page.evaluate(() => ({ playing: (window as any).insideGpt.player().playing, curtain: (window as any).insideGpt.stage().scenery.curtain }));
  expect(playing).toBe(true);
  expect(curtain).toBeLessThanOrEqual(1);
  // The show's clock runs slow when frames do.
  await expect.poll(() => time(page), { timeout: 30_000 }).toBeGreaterThan(1);
  await expect(page.locator("#finish")).toBeHidden();
  const [play, replay] = [await page.locator("#play").boundingBox(), await page.locator("#replay").boundingBox()];
  expect(play!.width + replay!.width).toBeGreaterThan(375 * 0.9);
  await context.close();
});

test("typing before the download shows plain characters, with no value anywhere, and downloads nothing", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  const fetched: string[] = [];
  page.on("request", (r) => /\.(onnx|wasm)$/.test(r.url()) && fetched.push(r.url()));
  await open(page);
  await expect(page.locator("#run")).toHaveText("Run (24 MB)");
  await expect(page.locator("#starters")).toBeHidden();
  await page.locator("#text").tap();
  await expect(page.locator("#starters")).toBeVisible();
  await keyboard(page, 360);
  const box = (await page.locator("#text").boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(360);
  expect((await page.locator("#stage").boundingBox())!.height).toBeGreaterThan(200);
  for (const text of ["O", "O Ro", "O Romeo, "]) {
    await page.fill("#text", text);
    await expect.poll(() => onStage(page)).toBe(text);
    expect(
      await page.evaluate(() => {
        const stage = (window as any).insideGpt.stage();
        stage.render();
        const levels = stage.tiles.face.geometry.attributes.info;
        return { strips: stage.stands.strips.visible, beams: stage.drawnBeams().length, bars: !!stage.bars, lit: Array.from({ length: levels.count }, (_, i) => levels.getY(i)).some((v) => v !== 0), lamps: stage.lamps.plates().length };
      }),
    ).toEqual({ strips: false, beams: 0, bars: false, lit: false, lamps: 0 });
  }
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator("#caption")).toHaveText("Tap Run to see how the model reads it");
  await expect(page.locator("#source")).toBeEmpty();
  await expect(page.locator("#starters")).toBeHidden();
  await expect(page.locator("#choices")).toBeHidden();
  expect(fetched).toEqual([]);
  expect(await shownText(page)).toBe(SAVED);

  // Run: the keyboard goes, the model comes, and the show plays.
  await page.locator("#text").tap();
  await page.locator("#run").tap();
  await expect(page.locator("#text")).not.toBeFocused();
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe("O Romeo, ");
  expect(fetched.length).toBe(2);
  expect(await page.evaluate(() => (window as any).insideGpt.player().playing)).toBe(true);
  await expect(page.locator("#run")).toHaveText("Run");
  await expect(page.locator("#source")).toContainText("Live run");
  // Now every key is a real run.
  await page.fill("#text", "O Romeo, w");
  await expect.poll(() => shownText(page)).toBe("O Romeo, w");
  expect(await page.evaluate(() => (window as any).insideGpt.stage().stands.strips.visible)).toBe(true);
  await context.close();
});

test("a character the model does not know is explained, and clearing the box brings the saved run back", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  await open(page);
  await page.fill("#text", "O 7");
  await expect(page.locator("#problem")).not.toBeEmpty();
  await page.fill("#text", "O R");
  await expect(page.locator("#problem")).toBeEmpty();
  await page.fill("#text", "");
  await expect.poll(() => onStage(page)).toBe(SAVED);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator("#source")).toHaveText("Saved run from the real model");
  // Past what the stage holds, the text goes on in 2D, uncut.
  const long = "To be or not to be. ".repeat(4);
  await page.fill("#text", long);
  await expect(page.locator("#cast")).toBeVisible();
  expect(await page.locator("#cast .ch").count()).toBe(long.length);
  await expect(page.locator("#view-note")).toContainText("Past 64 characters");
  await context.close();
});

test("the menu holds everything else, and choosing a scene or a head closes it", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  await open(page);
  await openMenu(page);
  const menu = page.getByRole("dialog");
  await expect(menu).toBeVisible();
  const rows = async (id: string) => {
    const boxes = await page.locator(`${id} label`).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: b.width, h: b.height })));
    expect(boxes.every((b) => b.w >= 44 && b.h >= 43.9)).toBe(true);
    return [new Set(boxes.map((b) => b.x)).size, new Set(boxes.map((b) => b.y)).size];
  };
  expect(await rows("#scenes")).toEqual([4, 2]);
  expect(await rows("#head")).toEqual([6, 1]);
  await page.getByRole("radio", { name: "Block 5" }).check({ force: true });
  await expect(menu).toBeHidden();
  expect(await time(page)).toBe(18);
  await openMenu(page);
  // The panel was not kept up to date while nobody could see it.
  await expect(page.locator("#panel")).toContainText("Overall size: 40.4");
  await expect(page.locator("#character")).toContainText("0.676");
  await page.getByRole("radio", { name: "Head 2" }).check({ force: true });
  await expect(menu).toBeHidden();
  await expect(page.locator("#caption")).toBeVisible();
  await openMenu(page);
  await page.getByRole("radio", { name: "2D view" }).check({ force: true });
  await expect(page.locator("#map")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await context.close();
});

for (const [width, height] of SCREENS)
  test(`the tour at ${width} by ${height}: in 3D, one size of stage, and only the card beside it`, async ({ browser, baseURL }) => {
    const { context, page } = await phoneAt(browser, baseURL, width, height);
    await open(page);
    await page.locator("#tour-start").tap();
    const sizes = new Set<string>();
    for (let i = 1; i <= 8; i++) {
      await expect(page.locator("#tour-count")).toHaveText(`Stop ${i} of 8`);
      // The way there is another test's business.
      await page.evaluate(() => {
        const player = (window as any).insideGpt.player();
        if (player.playing) player.t = Math.max(player.t, player.until - 0.05);
      });
      await resting(page);
      const r = await page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const card = document.getElementById("tour")!;
        const [picture, tour] = [box(".picture"), box("#tour")];
        return {
          size: `${Math.round(picture.width)}x${Math.round(picture.height)}`,
          share: (picture.width * picture.height) / (innerWidth * innerHeight),
          apart: picture.bottom <= tour.top + 1 || picture.right <= tour.left + 1,
          whole: card.scrollHeight <= card.clientHeight + 1 && tour.bottom <= innerHeight + 0.5,
          others: [".masthead", ".playback", ".entry"].filter((s) => box(s).height > 0),
          small: [...card.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height < 43.9).length,
          view: document.getElementById("main")!.dataset.view,
        };
      });
      sizes.add(r.size);
      expect(r, `stop ${i}`).toMatchObject({ apart: true, whole: true, others: [], small: 0, view: "3d" });
      expect(r.share).toBeGreaterThan(0.6);
      if (i >= 7) await expect(page.locator("#caption")).toHaveText(i === 7 ? "How likely is each next character?" : "Pick what comes next");
      if (i < 8) await page.locator("#tour-next").tap();
    }
    expect(sizes.size).toBe(1);
    await page.locator("#tour-next").tap();
    await expect(page.locator("#text")).toBeVisible();
    await expect(page.locator("#stage canvas")).toBeVisible();
    await context.close();
  });

test("turning the phone keeps the text, the moment and the view", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  await open(page, { at: 18 });
  const rows = () => page.evaluate(() => (window as any).insideGpt.stage().layout.rows as number[]);
  expect(await rows()).toEqual([10, 7, 9, 7]);
  await page.setViewportSize({ width: 667, height: 375 });
  await expect.poll(rows).toEqual([10, 11, 12]);
  expect(await time(page)).toBe(18);
  expect((await beamsNow(page)).wrong).toEqual([]);
  // A keyboard that makes the window low does not turn the stage.
  await page.setViewportSize({ width: 375, height: 667 });
  await expect.poll(rows).toEqual([10, 7, 9, 7]);
  await page.locator("#text").tap();
  await page.setViewportSize({ width: 375, height: 330 });
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => document.documentElement.classList.contains("sideways"))).toBe(false);
  await context.close();
});

test("nothing is drawn while nothing moves, while the menu covers the stage, or while the page is hidden", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 412, 915, { deviceScaleFactor: 3.5 });
  await open(page);
  await expectStill(page);
  // The picture has a limited number of pixels, however fine the screen is.
  expect(await page.evaluate(() => { const { width, height } = (window as any).insideGpt.stage().canvas; return width * height; })).toBeLessThanOrEqual(1.21e6);
  await page.locator("#replay").tap();
  await expectDrawing(page);
  await openMenu(page);
  await expectStill(page);
  await page.locator("#menu-close").tap();
  await expectDrawing(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  });
  await expectStill(page);
  await context.close();
});

test("if 3D keeps crawling, the show goes on in 2D and says so, once", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 667);
  await open(page);
  await page.locator("#replay").tap();
  // Every frame reported as slow, as on a phone that cannot keep up.
  const crawl = () =>
    page.evaluate(() => {
      const stage = (window as any).insideGpt.stage();
      let at = performance.now();
      for (let i = 0; i < 200; i++) stage.keepQuick((at += 90));
    });
  await crawl();
  await expect(page.locator("#view-note")).toContainText("3D was slow on this device");
  await expect(page.locator("#flat")).toBeVisible();
  expect(await page.evaluate(() => (window as any).insideGpt.player().playing)).toBe(true);
  await openMenu(page);
  await page.getByRole("radio", { name: "3D view" }).check({ force: true });
  await expect(page.locator("#stage canvas")).toBeVisible();
  await crawl();
  await expect(page.locator("#stage canvas")).toBeVisible();
  await context.close();
});

test("the ten values, their bars and the sizes under the front row equal the Trace", async ({ browser, baseURL }) => {
  const { context, page } = await phoneAt(browser, baseURL, 375, 812);
  await open(page);
  const bars = await page.evaluate(() => {
    const { bars } = (window as any).insideGpt.stage();
    const list = (window as any).insideGpt.player().program.now.bars;
    return { drawn: bars.heights.map((h: number) => h / bars.full), wanted: [...list.best.map((b: any) => b.p), list.rest].map((p: number) => p / list.axis) };
  });
  expect(bars.drawn).toHaveLength(11);
  bars.drawn.forEach((h: number, i: number) => expect(h).toBeCloseTo(bars.wanted[i], 9));
  await open(page, { at: 7.4 });
  const sizes = await page.evaluate(() => {
    const { trace, chars } = (window as any).insideGpt.player().program.now;
    const { data, shape } = trace.outputs.residuals;
    const [, T, C] = shape;
    const labels = [...document.querySelectorAll<HTMLElement>("#sizes span")];
    const floor = (window as any).insideGpt.stage().toPixels((window as any).insideGpt.stage().project([0, 0.35, 2.7])).y;
    const top = document.querySelector("#stage")!.getBoundingClientRect().top;
    return labels.map((label, k) => {
      const at = (T + chars.length - 1 - k) * C;
      return { said: label.textContent!.split("→")[1], real: Math.hypot(...data.subarray(at, at + C)).toFixed(1), clear: label.getBoundingClientRect().bottom - top < floor };
    });
  });
  expect(sizes).toHaveLength(7);
  for (const { said, real, clear } of sizes) {
    expect(said).toBe(real);
    expect(clear).toBe(true);
  }
  await context.close();
});

for (const [width, height] of [[360, 640], [375, 667], [412, 915], [812, 375]])
  test(`at ${width} by ${height} the text box never shows part of a line`, async ({ browser, baseURL }) => {
    const { context, page } = await phoneAt(browser, baseURL, width, height);
    await open(page);
    const box = page.locator("#text");
    /** Text cut off at the top or bottom would have ink right at that edge. */
    const inkAtEdges = async () => {
      const shot = (await box.screenshot({ caret: "hide", animations: "disabled" })).toString("base64");
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
        const pen = canvas.getContext("2d")!;
        pen.drawImage(image, 0, 0);
        // Two pixels to one: the row just inside the border, away from the corners.
        const ink = (y: number) => {
          const { data } = pen.getImageData(12, y, image.width - 24, 1);
          let brightest = 0;
          for (let i = 0; i < data.length; i += 4) brightest = Math.max(brightest, data[i]);
          return brightest > 60;
        };
        return [ink(4), ink(image.height - 5)];
      }, shot);
    };
    const whole = async (what: string, atEnd = true) => {
      // It comes to rest a moment after the last scroll. Wait for that, and not for a clean picture:
      // on a slow machine one screenshot can take seconds while the show plays.
      const rested = await box.evaluate(async (e) => {
        const start = performance.now();
        let [at, since, frames] = [e.scrollTop, start, 0];
        while (performance.now() - since < 250 || frames < 5) {
          if (performance.now() - start > 5000) return false;
          await new Promise(requestAnimationFrame);
          frames++;
          if (e.scrollTop !== at) [at, since, frames] = [e.scrollTop, performance.now(), 0];
        }
        return true;
      });
      expect(rested, `${what}: still scrolling`).toBe(true);
      expect(await inkAtEdges(), what).toEqual([false, false]);
      const r = await box.evaluate((e: HTMLTextAreaElement) => ({ left: e.scrollHeight - e.clientHeight - e.scrollTop, height: e.getBoundingClientRect().height }));
      if (atEnd) expect(Math.abs(r.left), `${what}: not at the end`).toBeLessThanOrEqual(1);
      expect(r.height, what).toBeCloseTo(44, 0);
    };

    await whole("the example");
    // The first pick is saved, so it needs no download.
    await page.locator("#choices button").first().click();
    await expect(box).toHaveValue(SAVED + "s");
    await whole("after a pick");

    await box.tap();
    for (const text of ["O", "O Romeo, Romeo, wherefore art thou", "ROMEO:\nO, she", "To be, or not to be. ".repeat(13).slice(0, 256), "O\n".repeat(128)]) {
      await box.fill(text);
      await whole(`${text.length} characters, typing`);
    }
    await box.pressSequentially("\b");
    // Wherever it is scrolled to, it settles on whole lines.
    for (const to of [0, 31, 100]) {
      await box.evaluate((e, top) => (e.scrollTop = top), to);
      await whole(`scrolled to ${to}`, false);
    }
    await box.fill("To be, or not to be. ".repeat(13).slice(0, 256));
    await box.evaluate((e: HTMLElement) => e.blur());
    await whole("256 characters, at rest");
    await page.setViewportSize({ width: height, height: width });
    await whole("256 characters, turned");
    await context.close();
  });
