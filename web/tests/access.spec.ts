/** Accessibility scan, narrow and zoomed windows, and a first visit on a slow connection. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, { stage = true } = {}) {
  await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto("./");
  await page.waitForFunction(() => (window as any).insideGpt?.moment());
  if (stage) await page.waitForFunction(() => (window as any).insideGpt.stage()?.shown, null, { timeout: 60_000 });
}

/** Every rule for WCAG 2.2 level A and AA, plus axe's best practices. */
async function scan(page: Page, what: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(", ")}`), what).toEqual([]);
}

test("has no problems an automated scan can find, in any state", async ({ page }) => {
  await open(page);
  await scan(page, "3D at the bars");
  await page.getByRole("radio", { name: "Block 1" }).check();
  await page.locator("summary").click();
  await scan(page, "3D at block 1, with controls and legend open");
  await page.getByRole("radio", { name: "2D view" }).check();
  await scan(page, "2D map");
  await page.click("#tour-start");
  await scan(page, "the tour");
});

test("has no problems a scan can find when something has failed", async ({ page }) => {
  await page.route("**/*.onnx", (route) => route.abort());
  await open(page);
  await page.fill("#text", "O Romeo");
  await expect(page.locator("#trouble")).toBeVisible();
  await scan(page, "model failed");
});

// 320 px is also what a 1280 px window shows at 400% zoom; 640 by 400 is 1280 by 800 at 200%.
for (const [width, height] of [[320, 640], [640, 400]])
  test(`nothing is lost off the side at ${width} by ${height}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width, height }, baseURL });
    const page = await context.newPage();
    await open(page, { stage: false });
    // Both are narrow enough for the phone's one screen.
    const sideways = () =>
      page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth
          ? []
          : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map((e) => `${e.tagName} ${e.id} ${e.className}`),
      );
    expect(await sideways(), "as opened").toEqual([]);
    await page.click("#menu-open");
    await page.locator("#menu").evaluate((menu) => Promise.all(menu.getAnimations().map((a) => a.finished)));
    expect(await sideways(), "with the menu open").toEqual([]);
    await page.getByRole("radio", { name: "Block 1" }).check({ force: true });
    expect(await sideways(), "at block 1").toEqual([]);
    await page.click("#tour-start");
    for (let i = 1; i < 8; i++) {
      await page.click("#tour-next");
      expect(await sideways(), `tour stop ${i + 1}`).toEqual([]);
      // Every button of the card can still be reached.
      for (const id of ["#tour-next", "#tour-skip"]) await expect(page.locator(id)).toBeInViewport();
    }
    await context.close();
  });

test("on a slow connection the page says it is loading, and then shows the saved run", { tag: "@alone" }, async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can be throttled");
  test.setTimeout(120_000);
  const network = await page.context().newCDPSession(page);
  // 1.6 Mbit/s down with 300 ms round trips.
  await network.send("Network.enable");
  await network.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 200_000, uploadThroughput: 90_000 });
  const start = Date.now();
  await page.goto("./", { waitUntil: "commit" });
  await expect(page.getByText("Loading the show…")).toBeVisible();
  const words = Date.now() - start;
  await expect(page.locator("#source")).toContainText("Saved run", { timeout: 90_000 });
  console.log("slow first visit, ms to words and to the show:", words, Date.now() - start);
  await expect(page.locator("#status")).toBeEmpty();
});

/** The body font's file, and not the heading font's, whose name starts the same way. */
const BODY_FONT = /\/sofia-sans-latin-[^/]*\.woff2$/;

test("the body text has its own small font, the same on every computer", async ({ page }) => {
  test.skip(!!process.env.WIDE_FONT, "this run blocks that font");
  const sizes: number[] = [];
  page.on("response", async (r) => BODY_FONT.test(r.url()) && sizes.push((await r.body()).length));
  await open(page, { stage: false });
  expect(await page.evaluate(() => [getComputedStyle(document.body).fontFamily.split(",")[0].replaceAll('"', ""), document.fonts.check('15px "Cue Text"')])).toEqual(["Cue Text", true]);
  await expect.poll(() => sizes.length).toBe(1);
  expect(sizes[0]).toBeLessThan(60_000);
});

test("with no fonts at all the page still shows the run and takes the tour", async ({ page }) => {
  await page.route("**/*.woff2", (route) => route.abort());
  await open(page);
  await expect(page.locator("#source")).toContainText("Saved run");
  await expect(page.locator("#trouble")).toBeHidden();
  await page.click("#tour-start");
  await expect(page.locator("#tour-count")).toHaveText("Stop 1 of 8");
});
