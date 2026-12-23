/** The show in a real browser: what it draws at each step, its controls, picking, both length limits, and memory. */
import { expect, test, type Page } from "@playwright/test";
import { expectStill } from "./moving";

const shownText = (page: Page) => page.evaluate(() => (window as any).insideGpt.shown().text as string);
const state = (page: Page) =>
  page.evaluate(() => {
    const player = (window as any).insideGpt.player();
    return { t: player.t as number, playing: player.playing as boolean, kind: player.program.kind as string, length: player.program.length as number };
  });

/** Open at the bars, unless this should be a first visit. */
async function open(page: Page, { first = false, stage = true } = {}) {
  if (!first) await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto("./");
  await page.waitForFunction(() => (window as any).insideGpt?.moment());
  if (stage) await page.waitForFunction(() => (window as any).insideGpt.stage()?.shown, null, { timeout: 30_000 });
}

/** Every place the page was scrolled to, and every place the stage was, while `act` ran. */
async function watchScroll(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    const seen = ((window as any).seen = { scroll: new Set<number>(), stage: new Set<number>(), picture: new Set<string>() });
    const look = () => {
      seen.scroll.add(Math.round(scrollY));
      seen.stage.add(Math.round(document.querySelector(".stage-frame")!.getBoundingClientRect().top));
      const picture = document.querySelector(".picture")!.getBoundingClientRect();
      seen.picture.add(`${Math.round(picture.top)}, ${Math.round(picture.height)} high`);
      (window as any).looking = requestAnimationFrame(look);
    };
    look();
  });
  await act();
  return page.evaluate(() => {
    cancelAnimationFrame((window as any).looking);
    const { scroll, stage, picture } = (window as any).seen;
    return { scroll: [...scroll], stage: [...stage], picture: [...picture] } as Record<string, unknown[]>;
  });
}

/** Type a text and wait for the model's run of it. */
async function type(page: Page, text: string) {
  await page.fill("#text", text);
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe(text);
}
const pickFirst = async (page: Page) => {
  const length = (await shownText(page)).length;
  await page.locator("#next button").first().dispatchEvent("click");
  await page.waitForFunction((n) => (window as any).insideGpt.shown().text.length === n + 1, length, { timeout: 60_000 });
};

test("plays by itself once, can be skipped from the first frame, and then nothing moves", async ({ page }) => {
  await open(page, { first: true });
  await expect(page.locator("#skip")).toBeVisible();
  await expect(page.locator("#skip")).toBeEnabled();
  expect(await state(page)).toMatchObject({ playing: true, kind: "flight" });
  await page.click("#skip");
  await expect(page.locator("#caption")).toHaveText("Pick what comes next");
  await expectStill(page, "frames", 1200);
  await page.reload();
  await page.waitForFunction(() => (window as any).insideGpt?.stage()?.shown);
  expect(await state(page)).toMatchObject({ playing: false, t: 24.8 });
});

test("waits while the stage is off screen", async ({ page }) => {
  await open(page, { first: true });
  await page.evaluate(() => {
    document.body.style.paddingBottom = "3000px";
    scrollTo(0, 2500);
  });
  await expectStill(page, "clock");
  const { t } = await state(page);
  expect(await state(page)).toMatchObject({ t, playing: true });
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(async () => (await state(page)).t).toBeGreaterThan(t);
});

test("the whole flight takes about 25 seconds and keeps its frame rate", { tag: "@alone" }, async ({ page }) => {
  await open(page, { first: true });
  await page.evaluate(() => scrollTo(0, 70));
  await page.locator("#replay").dispatchEvent("click");
  const r = await page.evaluate(async () => {
    const player = (window as any).insideGpt.player();
    const start = performance.now();
    const gaps: number[] = [];
    let last = start;
    let hidden = true;
    const scrolled = new Set<number>();
    while (player.playing) {
      scrolled.add(scrollY);
      const now = await new Promise<number>(requestAnimationFrame);
      gaps.push(now - last);
      last = now;
      if (player.playing) hidden &&= getComputedStyle(document.getElementById("note")!).visibility === "hidden";
    }
    gaps.sort((a, b) => a - b);
    return { seconds: (performance.now() - start) / 1000, middle: gaps[gaps.length >> 1], slow: gaps[Math.floor(gaps.length * 0.99)], worst: gaps.at(-1)!, hidden, scrolled: [...scrolled] };
  });
  console.log("flight:", r);
  expect(r.seconds).toBeGreaterThan(24.5);
  if (!process.env.CI) expect(r.seconds).toBeLessThan(26.5);
  expect(r.hidden).toBe(true);
  expect(r.scrolled).toEqual([70]);
  if (!process.env.CI) expect(r.middle).toBeLessThan(18);
});

test("every step draws the Trace's own numbers, in 3D and in 2D", async ({ page }) => {
  await open(page);
  const check = () =>
    page.evaluate(() => {
      const { player, stage, moment, shown } = (window as any).insideGpt;
      const { outputs, ids } = shown();
      const T = ids.length;
      const lead = T - 1;
      const attention = (b: number, h: number, to: number) => outputs.attention.data[((b * 6 + h) * T + lead) * T + to];
      const residual = (step: number, i: number, k: number) => outputs.residuals.data[(step * T + i) * 384 + k];
      const text = (id: string) => document.getElementById(id)!.textContent!;
      const words: string[] = [];
      const wrong: string[] = [];
      let numbers = 0;
      for (const beat of player().program.beats) {
        player().go(beat.end);
        const { scenery, head, block } = moment();
        const radio = [...document.querySelectorAll<HTMLInputElement>('input[name="head"]')].findIndex((r) => r.checked);
        if (radio !== (head ?? -1)) wrong.push(`${beat.name}: head ${radio} marked, not ${head}`);
        words.push(`${text("caption").replace("beam", "weight")} | ${text("character")} | ${radio}`);
        if (document.getElementById("main")!.dataset.view === "2d") continue;
        // The strips as handed to the graphics chip, against averages worked out again here.
        const step = beat.part === "bars" ? 6 : beat.part === "update" ? beat.scene : Math.max(0, beat.scene - 1);
        if (beat.part !== "entrance") {
          for (let i = 0; i < T; i++)
            scenery.strips.each[i].forEach((bar: number, n: number, all: number[]) => {
              const size = 384 / all.length;
              let sum = 0;
              for (let k = n * size; k < (n + 1) * size; k++) {
                sum += residual(step, i, k);
                if (beat.part === "heads") sum += outputs.attn_out.data[(block * T + i) * 384 + k];
              }
              numbers++;
              if (Math.abs(bar - sum / size) > 1e-4) wrong.push(`${beat.name}: strip ${i} bar ${n}`);
            });
        }
        const drawn = stage().drawnBeams();
        if (head === undefined) {
          if (drawn.length) wrong.push(`${beat.name}: beams without a head`);
          continue;
        }
        let share = 0;
        for (const { to, level } of drawn) {
          numbers++;
          share += level;
          if (level !== Math.min(1, attention(block, head, to))) wrong.push(`${beat.name}: beam to ${to}`);
        }
        if (share < 0.9 - 1e-6) wrong.push(`${beat.name}: beams carry only ${share}`);
      }
      const { heights, full } = stage()?.bars ?? {};
      return { words, wrong: wrong.slice(0, 5), numbers, heights, full };
    });
  const deep = await check();
  expect(deep.wrong).toEqual([]);
  expect(deep.numbers).toBeGreaterThan(5000);
  // Bars are as tall as their probabilities, on the axis that is printed.
  const shares = await page.locator("#next li").evaluateAll((items) => items.map((li) => Number((li as HTMLElement).dataset.p)));
  shares.forEach((p, i) => expect(deep.heights![i] / deep.full!).toBeCloseTo(p / 0.35, 6));

  await page.getByRole("radio", { name: "2D view" }).check();
  const flat = await check();
  expect(flat.wrong).toEqual([]);
  expect(flat.words).toEqual(deep.words);
});

for (const [width, height] of [[1440, 900], [1024, 768], [780, 1024]])
  test(`lamp numbers are fully in the picture or not there, all the way through, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const r = await page.evaluate(() => {
      const { player, stage } = (window as any).insideGpt;
      const wrong: string[] = [];
      let seen = 0;
      for (let t = 0; t <= player().program.length; t += 0.04) {
        player().go(t);
        stage().render();
        for (const { opacity, corners } of stage().lamps.plates()) {
          if (opacity <= 0) continue;
          seen++;
          for (const corner of corners) {
            const p = corner.clone().project(stage().camera);
            if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) wrong.push(`${t.toFixed(2)} s`);
          }
        }
      }
      return { seen, wrong: [...new Set(wrong)] };
    });
    expect(r.wrong).toEqual([]);
    expect(r.seen).toBeGreaterThan(1500);
  });

for (const [width, height] of [[1440, 900], [1024, 768], [780, 1024]])
  test(`at every step everyone, the lamps and all words fit, and nothing jumps, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const check = () =>
      page.evaluate(async () => {
        const { player, stage, moment } = (window as any).insideGpt;
        const wrong: string[] = [];
        const frames = new Set<string>();
        const box = (e: Element) => e.getBoundingClientRect();
        const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((e) => e.offsetParent !== null || e.tagName === "svg");
        for (const { name, end, part } of player().program.beats) {
          player().go(end);
          stage().render();
          const note = (text: string) => wrong.push(`${name}: ${text}`);
          const inside = (v: any) => Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
          const { sizes: near, scenery } = moment();
          // The close-up and the bars show only the last few characters.
          const close = near ? stage().chars.length - stage().closeUp : scenery.sunk ? stage().chars.length - 4 : 0;
          stage().standing.slice(close, stage().chars.length).forEach(([x, y, z]: number[], i: number) => {
            for (const [a, b] of [[-0.45, -0.75], [0.45, -0.75], [-0.45, 1.28], [0.45, 1.28]]) if (!inside(stage().project([x + a, y + b, z + 0.2]))) note(`character ${close + i + 1} is cut`);
          });
          if (part === "block" && stage().lamps.plates().filter((p: any) => p.opacity > 0.99).length !== 6) note("a lamp number is missing");
          if (moment().ready) for (const [low, high] of stage().bars.boxes) for (const corner of [low, high]) if (!inside(stage().project(corner))) note("a bar is cut");
          for (const e of all(".surtitle strong, #panel p, .growth .value, #note span, #sizes span, #character, #pattern")) if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline") note(`"${e.textContent}" is cut`);
          const parts = [...all(".surtitle"), ...all(".picture"), ...all("#panel .who"), ...all("#panel svg"), ...all("#panel .growth"), ...all("#note")].map(box);
          parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) note("words overlap"); }));
          const sizes = all("#sizes span").map(box);
          sizes.forEach((a, i) => sizes.slice(i + 1).forEach((b) => { if (a.left < b.right && b.left < a.right) note("sizes overlap"); }));
          if (document.documentElement.scrollWidth > innerWidth) note("the page scrolls sideways");
          const frame = box(document.querySelector(".stage-frame")!);
          const picture = box(document.querySelector(".picture")!);
          frames.add([frame.height, picture.height, picture.top].map(Math.round).join());
          if (frame.bottom > innerHeight) note("the stage is not all on screen");
        }
        return { wrong: [...new Set(wrong)], frames: [...frames] };
      });
    const flight = await check();
    expect(flight.wrong).toEqual([]);
    expect(flight.frames).toHaveLength(1);
    await page.locator("#next button").first().dispatchEvent("click");
    await page.waitForFunction(() => (window as any).insideGpt.player().program.kind === "repeat");
    const again = await check();
    expect(again.wrong.filter((w) => !w.startsWith("Walking on"))).toEqual([]);
    expect(again.frames).toHaveLength(1);
  });

// Small windows and the very end of the page are where a change in height moves the page.
for (const [width, height] of [[1440, 900], [1440, 720], [1024, 768], [780, 1024]])
  for (const view of ["3D", "2D"])
    test(`the page stays where it was scrolled to through a flight, a pick and a finished word: ${view} at ${width} by ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page.getByRole("radio", { name: `${view} view` }).check();
      // As far down as the show goes on: it waits when less than half of the picture is on screen.
      const end = await page.evaluate(() => {
        const { top, height } = document.querySelector(".picture")!.getBoundingClientRect();
        return Math.floor(Math.min(document.documentElement.scrollHeight - innerHeight, top + scrollY + height * 0.45));
      });
      const steady = (seen: Record<string, unknown[]>, what: string) => {
        for (const [name, values] of Object.entries(seen)) expect(values, `${what}: ${name}`).toHaveLength(1);
      };
      for (const y of [60, end]) {
        await page.evaluate((to) => scrollTo(0, to), y);
        expect(await page.evaluate(() => Math.round(scrollY))).toBe(Math.min(y, end));
        steady(await watchScroll(page, async () => {
          await page.locator("#replay").dispatchEvent("click");
          // Every step for real, but without waiting through the pauses.
          await page.evaluate(async () => {
            const player = (window as any).insideGpt.player();
            for (const { start, end } of player.program.beats) {
              player.t = Math.max(player.t, start);
              await new Promise((done) => setTimeout(done, 120));
              player.t = Math.max(player.t, end - 0.15);
              await new Promise((done) => setTimeout(done, 120));
            }
          });
          await page.waitForFunction(() => !(window as any).insideGpt.player().playing);
        }), `flight from ${y}`);
      }
      steady(await watchScroll(page, async () => {
        await pickFirst(page);
        await page.waitForFunction(() => !(window as any).insideGpt.player().playing);
      }), "pick");
      steady(await watchScroll(page, async () => {
        await page.locator("#finish").dispatchEvent("click");
        await expect(page.locator("#finish")).toHaveText("Stop here");
        await expect(page.locator("#finish")).toHaveText("Finish this word", { timeout: 120_000 });
      }), "finished word");
    });

for (const [width, height] of [[1440, 900], [1024, 768], [780, 1024]])
  test(`the ten choices are the largest thing at the bars, with the last characters in view, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    for (const text of ["", "O", "ROMEO:\nO, ", "To be or not to be. To be or not to be. To be or not to be. Tob"]) {
      if (text) await type(page, text);
      const r = await page.evaluate(() => {
        const stage = (window as any).insideGpt.stage();
        stage.render();
        const at = (p: number[]) => stage.project(p);
        const letters = stage.bars.tops.map(([x, y, z]: number[]) => at([x + 0.5, y, z]).x - at([x - 0.5, y, z]).x);
        const { length } = stage.chars;
        const text = stage.standing.slice(Math.max(0, length - 4), length).map(([x, y, z]: number[]) => ({ width: at([x + 0.5, y, z]).x - at([x - 0.5, y, z]).x, corners: [at([x - 0.5, y - 0.75, z]), at([x + 0.5, y + 1.3, z])] }));
        const size = stage.bars.size;
        const boxes = stage.choiceBoxes();
        const canvas = stage.canvas.getBoundingClientRect();
        return {
          choice: Math.min(...letters) * size,
          text: Math.max(...text.map((t: any) => t.width)),
          share: (boxes.at(-1).x + boxes.at(-1).width - boxes[0].x) / canvas.width,
          inside: [...text.flatMap((t: any) => t.corners), ...stage.bars.boxes.flat().map(at)].every((v: any) => Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1),
        };
      });
      expect(r.inside, text).toBe(true);
      expect(r.choice, text).toBeGreaterThan(r.text);
      expect(r.share, text).toBeGreaterThan(0.55);
    }
  });

test("the starters, the model's news and where the numbers come from share one row at 1440 px", async ({ page }) => {
  // Narrower than the window, as with a scroll bar.
  await page.setViewportSize({ width: 1422, height: 900 });
  await open(page);
  const oneRow = async () => {
    const boxes = await Promise.all(["#starters", "#source"].map((id) => page.locator(id).boundingBox()));
    expect(Math.abs(boxes[0]!.y + boxes[0]!.height / 2 - boxes[1]!.y - boxes[1]!.height / 2)).toBeLessThan(4);
    expect((await page.locator(".starters").boundingBox())!.height).toBeLessThan(34);
  };
  await expect(page.locator("#source")).toHaveText("Saved run from the real model");
  await oneRow();
  await type(page, "To be or not to be. ".repeat(4).slice(0, 62));
  await expect(page.locator("#view-note")).toContainText("2 places left");
  await oneRow();
});

test("technical notes and scales show when paused or stepping, not while playing", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "Block 1" }).check();
  await expect(page.locator("#note")).toBeVisible();
  await expect(page.locator("#note")).toContainText("All six heads ran");
  await expect(page.locator("#panel .scale")).toContainText("Full bar =");
  await page.click("#play");
  await expect(page.locator("#note")).toBeHidden();
  await expect(page.locator("#panel .scale")).not.toContainText("Full bar");
  await expect(page.locator("#panel .scale")).toHaveText("New scale");
  await page.click("#play");
  await expect(page.locator("#note")).toBeVisible();
  await page.click("#forward");
  await expect(page.locator("#panel .scale")).toContainText("full bar");
});

test("play, pause, step, scenes and keys", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "Start" }).check();
  await page.locator("#stage").focus();
  await page.keyboard.press("ArrowRight");
  expect((await state(page)).t).toBe(4.6);
  await expect(page.getByRole("radio", { name: "Head 5" })).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#readout .weight")).toHaveText(">0.999");
  await page.keyboard.press("ArrowLeft");
  expect((await state(page)).t).toBe(3.2);
  await page.keyboard.press("Space");
  await expect(page.locator("#play")).toHaveText("Pause");
  await expect.poll(async () => (await state(page)).t).toBeGreaterThan(3.4);
  await page.keyboard.press("Space");
  const { t } = await state(page);
  await page.waitForTimeout(300);
  expect((await state(page)).t).toBe(t);
  await page.keyboard.press("End");
  await expect(page.locator("#caption")).toHaveText("Pick what comes next");
  // Looking around, then going on with the show from there.
  await page.getByRole("radio", { name: "Head 2" }).check();
  await expect(page.locator("#act")).toHaveText("Block 6 of 6");
  await page.click("#forward");
  await expect(page.getByRole("radio", { name: "Head 4" })).toBeChecked();
});

test("the first pick is a saved run; the next one says what it costs and uses the model", async ({ page }) => {
  const models: string[] = [];
  page.on("request", (r) => r.url().endsWith(".onnx") && models.push(r.url()));
  await open(page);
  const text = await shownText(page);
  await expect(page.locator("#offer")).toContainText("Your first pick is a saved run too");
  await page.locator("#stage").focus();
  await page.keyboard.press("3");
  await expect.poll(() => shownText(page)).toBe(`${text}p`);
  expect(await state(page)).toMatchObject({ kind: "repeat", length: 5 });
  await expect(page.locator("#source")).toContainText("Saved run");
  await expect(page.locator("#text")).toHaveValue(`${text}p`);
  await page.click("#skip");
  await expect(page.locator("#offer")).toContainText("downloads the model once, about 24 MB");
  expect(models).toEqual([]);

  // On stage, the bars themselves are the buttons.
  const bar = page.locator("#choices button").first();
  await expect(bar).toHaveAttribute("aria-label", /^Pick r, 45.0%, key 1$/);
  await bar.click();
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe(`${text}pr`);
  await expect(page.locator("#source")).toContainText("Live run");
  expect(models).toHaveLength(1);
});

test("Finish this word takes the top choice up to a space or line break, and can be stopped", async ({ page }) => {
  await open(page);
  const text = await shownText(page);
  // This caption is up for a moment only, so keep every caption rather than look for it in time.
  await page.evaluate(() => {
    const caption = document.getElementById("caption")!;
    const captions: string[] = ((window as any).captions = []);
    new MutationObserver(() => captions.push(caption.textContent!)).observe(caption, { childList: true, characterData: true, subtree: true });
  });
  await page.click("#finish");
  await expect(page.locator("#finish")).toHaveText("Stop here");
  await expect(page.locator("#finish")).toHaveText("Finish this word", { timeout: 120_000 });
  expect(await page.evaluate(() => (window as any).captions)).toContain("The top choice joins the text");
  const added = (await shownText(page)).slice(text.length);
  expect(added.length).toBeLessThanOrEqual(16);
  if (added.length < 16) expect(added).toMatch(/^[^ \n]+[ \n]$/);
  // The same choices, worked out separately.
  const expected = await page.evaluate(
    async ([start, count]) => {
      const chars = (await (await fetch("tokenizer.json")).json()).chars as string[];
      let sofar = start as string;
      for (let i = 0; i < Number(count); i++) {
        const { trace } = await (window as any).insideGpt.run(sofar);
        const last = Array.from((trace.outputs.logits.data as Float32Array).subarray(-65));
        sofar += chars[last.indexOf(Math.max(...last))];
      }
      return sofar;
    },
    [text, added.length] as const,
  );
  expect(text + added).toBe(expected);

  await page.click("#finish");
  await page.waitForTimeout(300);
  await page.click("#finish");
  const { length } = await shownText(page);
  await page.waitForTimeout(6000);
  // On a slow machine the last character takes longer to play.
  await expect.poll(async () => (await state(page)).playing, { timeout: 60_000 }).toBe(false);
  expect((await shownText(page)).length).toBeLessThanOrEqual(length + 1);
});

test("at 64 characters the show goes on in 2D, and at 256 picking stops with a reason", async ({ page }) => {
  await open(page);
  const long = "To be or not to be. ".repeat(20);
  await type(page, long.slice(0, 63));
  await expect(page.locator("#view-note")).toContainText("1 place left on the 3D stage");
  await pickFirst(page);
  await expect(page.locator("#stage")).toBeVisible();
  await page.click("#skip");
  await pickFirst(page);
  await expect(page.locator("#stage")).toBeHidden();
  await expect(page.locator("#view-note")).toContainText("Nothing was cut");
  await page.click("#skip");
  await expect(page.locator("#flat #next button").first()).toBeEnabled();

  await type(page, long.slice(0, 255));
  await pickFirst(page);
  await page.click("#skip");
  await expect(page.locator("#caption")).toHaveText("This text is full, so picking stops");
  await expect(page.locator("#pattern")).toContainText("at most 256 characters");
  await expect(page.locator("#next button").first()).toBeDisabled();
  await expect(page.locator("#finish")).toBeHidden();
  await expect(page.locator("#next li")).toHaveCount(11);
  await page.keyboard.press("1");
  await page.waitForTimeout(300);
  expect((await shownText(page)).length).toBe(256);
});

test("reduced motion shows the same steps as still pictures from one seat", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", baseURL });
  const page = await context.newPage();
  await open(page, { stage: false });
  expect((await state(page)).playing).toBe(false);
  await page.getByRole("radio", { name: "3D view" }).check();
  await page.waitForFunction(() => (window as any).insideGpt.stage()?.shown);
  await page.click("#play");
  const r = await page.evaluate(async () => {
    const { player, stage } = (window as any).insideGpt;
    const times: number[] = [];
    const seats = new Set<string>();
    const start = performance.now();
    // Four pictures of 3 seconds. A slow machine gives each one more time, so it waits for them.
    while (times.length < 4 && performance.now() - start < 90_000) {
      await new Promise(requestAnimationFrame);
      if (times.at(-1) !== player().t) times.push(player().t);
      seats.add(stage().camera.matrixWorld.elements.map((v: number) => v.toFixed(3)).join());
    }
    player().pause();
    return { times, seats: seats.size };
  });
  expect(r.times).toEqual([1.8, 3.2, 4.6, 5.2]);
  expect(r.seats).toBe(1);
  await page.click("#forward");
  expect((await state(page)).t).toBe(7.4);
  await context.close();
});

test("50 picks and 5 replays leave nothing behind", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can measure its memory");
  test.slow(!!process.env.CI, "every step is drawn, and GitHub has no graphics card");
  await open(page);
  await type(page, "O Romeo, ");
  const client = await page.context().newCDPSession(page);
  const measure = async () => {
    await client.send("HeapProfiler.collectGarbage");
    const { usedSize } = await client.send("Runtime.getHeapUsage");
    const graphics = await page.evaluate(() => {
      const { stage } = (window as any).insideGpt;
      stage().render();
      const { memory, programs } = stage().renderer.info;
      // What is still in the scene. Anything more on the graphics chip has been left behind.
      const [shapes, pictures] = [new Set(), new Set()];
      stage().scene.traverse((o: any) => {
        if (o.geometry) shapes.add(o.geometry);
        for (const material of [o.material ?? []].flat())
          for (const v of [...Object.values(material), ...Object.values(material.uniforms ?? {}).map((u: any) => u.value)] as any[]) if (v?.isTexture) pictures.add(v);
      });
      return { left: Math.max(0, memory.geometries - shapes.size) + Math.max(0, memory.textures - pictures.size), geometries: memory.geometries as number, textures: memory.textures as number, programs: programs.length as number, nodes: document.querySelectorAll("*").length };
    });
    return { ...graphics, heap: usedSize / 1e6 };
  };
  const replay = async () => {
    // Every scene, so every set has been on stage.
    for (let scene = 0; scene < 8; scene++) await page.locator('input[name="scenes"]').nth(scene).dispatchEvent("click");
    await page.evaluate(() => {
      const { player, stage } = (window as any).insideGpt;
      // Draw every one. Left to the browser, a slow machine skips some, and what they need is not made.
      for (let t = 0; t <= player().program.length; t += 0.4) {
        player().go(t);
        stage().render();
      }
    });
  };
  await replay();
  const log: Awaited<ReturnType<typeof measure>>[] = [];
  for (let i = 1; i <= 50; i++) {
    await pickFirst(page);
    await page.evaluate(() => {
      const { player } = (window as any).insideGpt;
      for (let t = 0; t <= player().program.length; t += 0.5) player().go(t);
      player().go(player().program.length);
    });
    if (i % 10 === 0) {
      await replay();
      log.push(await measure());
    }
  }
  expect((await shownText(page)).length).toBe(59);
  await expect(page.locator("#stage")).toBeVisible();
  // The shortest text again: everything the longer ones needed must be gone.
  await type(page, "O Romeo, ");
  await replay();
  const start = await measure();
  for (let i = 0; i < 4; i++) await type(page, i % 2 ? "O Romeo, " : "O Romeo, O Romeo, O Romeo, O Romeo, O");
  await replay();
  const end = await measure();
  console.log("after 10, 20, 30, 40 and 50 picks:", log, "short text, then again:", start, end);
  for (const m of [...log, start, end]) {
    expect(m.left).toBe(0);
    expect(m.programs).toBeLessThan(16);
    // The bars' axis has more or fewer labels, so these move a little, but they do not climb.
    expect(m.geometries).toBeLessThan(170);
    expect(m.textures).toBeLessThan(30);
  }
  expect(end.nodes).toBe(start.nodes);
  expect(end.programs).toBe(start.programs);
  expect(end.geometries).toBe(start.geometries);
  expect(log[4].heap - log[1].heap).toBeLessThan(6);
});
