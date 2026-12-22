/** The guided tour, the number keys and what a visitor sees when something fails. */
import { expect, test, type Page } from "@playwright/test";

const STOPS = 8;

async function open(page: Page, { first = false, stage = true } = {}) {
  if (!first) await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto("./");
  await page.waitForFunction(() => (window as any).insideGpt?.moment());
  if (stage) await page.waitForFunction(() => (window as any).insideGpt.stage()?.shown, null, { timeout: 60_000 });
}

const resting = (page: Page) => page.waitForFunction(() => !(window as any).insideGpt.player().playing, null, { timeout: 60_000 });
const time = (page: Page) => page.evaluate(() => (window as any).insideGpt.player().t as number);
const shownText = (page: Page) => page.evaluate(() => (window as any).insideGpt.shown().text as string);
const startButton = (page: Page) => page.locator("#tour-start");

/** The parts that matter are on screen and above the card. */
const clear = (page: Page, selectors: string[]) =>
  page.evaluate((list) => {
    const card = document.getElementById("tour")!.getBoundingClientRect().top;
    return list.flatMap((selector) =>
      [...document.querySelectorAll(selector)]
        .filter((e) => getComputedStyle(e).visibility !== "hidden")
        .map((e) => ({ selector, box: e.getBoundingClientRect() }))
        .filter(({ box }) => box.top < -1 || box.bottom > card + 1)
        .map(({ selector, box }) => `${selector}: ${Math.round(box.top)} to ${Math.round(box.bottom)}, card at ${Math.round(card)}`),
    );
  }, selectors);

test("eight stops, each at rest where it should be, with the picture above the card", async ({ page }) => {
  await open(page);
  await expect(startButton(page)).toHaveText("Take the tour (1 min)");
  await startButton(page).click();
  await expect(page.locator("#tour")).toBeFocused();
  await expect(page.locator("#source")).toContainText("Saved run");
  const times: number[] = [];
  for (let i = 1; i <= STOPS; i++) {
    await expect(page.locator("#tour-count")).toHaveText(`Stop ${i} of ${STOPS}`);
    await resting(page);
    times.push(await time(page));
    expect(await clear(page, [".surtitle", ".picture"]), `stop ${i}`).toEqual([]);
    await expect(page.locator("#tour-next")).toHaveText(i === STOPS ? "Finish" : "Next");
    if (i >= 7) await expect(page.locator("#caption")).toHaveText(i === 7 ? "How likely is each next character?" : "Pick what comes next");
    if (i < STOPS) await page.click("#tour-next");
  }
  expect(times).toEqual([1.8, 3.2, 4.6, 7.4, 18, 20.7, 24.8, 24.8]);
  await page.click("#tour-next");
  await expect(page.locator("#tour")).toBeHidden();
  await expect(startButton(page)).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("works from the keyboard: start, move, go back, leave with Escape", async ({ page }) => {
  await open(page);
  await startButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#tour")).toBeFocused();
  await expect(page.locator("#tour-back")).toBeDisabled();
  await page.keyboard.press("Tab");
  await expect(page.locator("#tour-next")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#tour-count")).toHaveText("Stop 2 of 8");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#tour-count")).toHaveText("Stop 1 of 8");
  // The button just pressed has gone out of use, so the focus moves on.
  await expect(page.locator("#tour-next")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#tour")).toBeHidden();
  await expect(startButton(page)).toBeFocused();
});

test("skipping brings back the visitor's own text; typing and picking end the tour", async ({ page }) => {
  await open(page);
  await page.fill("#text", "O Romeo, ");
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe("O Romeo, ");
  await startButton(page).click();
  await expect.poll(() => shownText(page)).toBe("To be, or not to be, that is the ");
  await page.click("#tour-skip");
  expect(await shownText(page)).toBe("O Romeo, ");

  await startButton(page).click();
  await page.fill("#text", "O Juliet, ");
  await expect(page.locator("#tour")).toBeHidden();
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe("O Juliet, ");

  await startButton(page).click();
  for (let i = 1; i < STOPS; i++) await page.click("#tour-next");
  await resting(page);
  await page.locator("#choices button").first().click();
  await expect(page.locator("#tour")).toBeHidden();
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe("To be, or not to be, that is the s");
});

test("choosing a head ends the tour and keeps the choice", async ({ page }) => {
  await open(page);
  await startButton(page).click();
  await page.getByRole("radio", { name: "Head 2" }).dispatchEvent("click");
  await expect(page.locator("#tour")).toBeHidden();
  await expect(page.getByRole("radio", { name: "Head 2" })).toBeChecked();
});

test("with reduced motion each stop is a still picture, in 2D or 3D", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", baseURL });
  const page = await context.newPage();
  await open(page, { stage: false });
  await startButton(page).click();
  await expect(page.locator("#tour-text")).toContainText("small AI model");
  for (const t of [3.2, 4.6]) {
    await page.click("#tour-next");
    expect(await page.evaluate(() => (window as any).insideGpt.player().playing)).toBe(false);
    expect(await time(page)).toBe(t);
  }
  await expect(page.locator("#tour-text")).toContainText("bright square");
  await page.getByRole("radio", { name: "3D view" }).dispatchEvent("click");
  await expect(page.locator("#tour-text")).toContainText("This beam");
  await context.close();
});

for (const [width, height] of [[390, 844], [375, 667]])
  test(`in 2D on a ${width} by ${height} phone each stop shows what its card is about`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, baseURL });
    const page = await context.newPage();
    await open(page, { stage: false });
    // The tour keeps the view that was chosen.
    await page.click("#menu-open");
    await page.locator("#menu").evaluate((menu) => Promise.all(menu.getAnimations().map((a) => a.finished)));
    await page.getByRole("radio", { name: "2D view" }).check({ force: true });
    await startButton(page).click();
    const about = [["#cast"], ["#cast"], ["#map"], ["#map"], ["#map"], ["#map"], ["#flat #next li"], ["#flat #next li"]];
    for (const [i, parts] of about.entries()) {
      await resting(page);
      expect(await clear(page, [".surtitle", ...parts]), `stop ${i + 1}`).toEqual([]);
      if (i === 6) await expect(page.locator("#caption")).toHaveText("How likely is each next character?");
      expect(await page.evaluate(() => document.getElementById("tour")!.scrollHeight - document.getElementById("tour")!.clientHeight)).toBe(0);
      if (i < STOPS - 1) await page.click("#tour-next");
    }
    await context.close();
  });

test("number keys pick only while the show has the focus, and their labels say so", async ({ page }) => {
  await open(page);
  const text = await shownText(page);
  const lit = () => page.evaluate(() => (window as any).insideGpt.stage().keysOn as boolean);
  expect(await lit()).toBe(false);
  await page.keyboard.press("1");
  await page.locator("#tour-start").focus();
  await page.keyboard.press("1");
  await page.waitForTimeout(300);
  expect(await shownText(page)).toBe(text);

  // Clicking an empty part of the stage gives it the focus.
  await page.locator("#stage canvas").click({ position: { x: 20, y: 20 } });
  await expect(page.locator("#stage")).toBeFocused();
  await expect.poll(lit).toBe(true);
  await page.locator("#text").focus();
  await expect.poll(lit).toBe(false);
  await page.locator("#stage").focus();
  await page.keyboard.press("1");
  await expect.poll(() => shownText(page)).toBe(`${text}s`);
});

test("starting the show with a pointer gives the stage the focus", async ({ page }) => {
  await open(page);
  await page.click("#replay");
  await expect(page.locator("#stage")).toBeFocused();
  await page.locator("#replay").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#replay")).toBeFocused();
});

test("the tour button is pointed out once, when the show that played by itself ends", async ({ page }) => {
  await open(page, { first: true });
  await expect(startButton(page)).toBeEnabled();
  await expect(startButton(page)).not.toHaveClass(/beckon/);
  await page.click("#skip");
  await expect(startButton(page)).toHaveClass(/beckon/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => (window as any).insideGpt?.moment());
  await page.click("#replay");
  await page.click("#skip");
  await expect(startButton(page)).not.toHaveClass(/beckon/);
});

test("if the saved run cannot load, the page says so and offers to try again", async ({ page }) => {
  let block = true;
  await page.route("**/saved/trace.bin", (route) => (block ? route.abort() : route.continue()));
  await page.goto("./");
  await expect(page.locator("#trouble-text")).toHaveText("The show could not load. Check your connection and try again.");
  await expect(page.locator("main")).toBeHidden();
  block = false;
  await page.click("#retry");
  await expect(page.locator("#source")).toContainText("Saved run");
  await expect(page.locator("#trouble")).toBeHidden();
});

test("if the model cannot download, the saved show still works and it can be tried again", async ({ page }) => {
  let block = true;
  await page.route("**/*.onnx", (route) => (block ? route.abort() : route.continue()));
  await open(page);
  await page.fill("#text", "O Romeo");
  await expect(page.locator("#trouble-text")).toHaveText("The model could not download, so your text has not been read. The saved show still works.");
  await expect(page.locator("#status")).toBeEmpty();
  await page.click("#replay");
  await page.click("#skip");
  await expect(page.locator("#caption")).toHaveText("Pick what comes next");
  block = false;
  await page.click("#retry");
  await expect.poll(() => shownText(page), { timeout: 60_000 }).toBe("O Romeo");
  await expect(page.locator("#trouble")).toBeHidden();
});

test("a download that stops moving is reported after 30 seconds", async ({ page }) => {
  let block = true;
  await page.route("**/*.onnx", (route) => (block ? new Promise(() => {}) : route.continue()));
  await page.clock.install();
  await open(page, { stage: false });
  await page.click("#load");
  // The runtime's two fifths arrive; the model never does. Only then is nothing moving.
  await expect(page.locator("#status")).toHaveText(/: 4\d%/, { timeout: 30_000 });
  await page.clock.fastForward(29_000);
  await expect(page.locator("#trouble")).toBeHidden();
  await page.clock.fastForward(2_000);
  await expect(page.locator("#trouble-text")).toHaveText("The download has stopped moving. Check your connection, or try again.");
  block = false;
  await page.click("#retry");
  await expect(page.locator("#status")).toHaveText("Model ready.", { timeout: 60_000 });
  await expect(page.locator("#trouble")).toBeHidden();
});

test("if the page's own code cannot run, it says so", async ({ page }) => {
  await page.route(/\/assets\/index-[^/]*\.js$/, (route) => route.abort());
  await page.goto("./");
  await expect(page.locator("#broken")).toBeVisible();
});

// Turning scripts off in an automated browser does not show <noscript>, so the file itself is checked.
test("without JavaScript there is an explanation in place of dead controls", async ({ request }) => {
  const html = await (await request.get("./")).text();
  expect(html).toMatch(/<noscript><style>[^<]*main[^<]*display:\s*none[^<]*<\/style><\/noscript>/);
  expect(html).toMatch(/<noscript><p[^>]*>This page needs JavaScript/);
});
