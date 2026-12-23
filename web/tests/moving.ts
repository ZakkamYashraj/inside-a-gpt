/**
 * Whether the stage is drawing. A slow machine draws few frames in a second, so nothing here expects
 * a number of them within a fixed short time.
 */
import { expect, type Page } from "@playwright/test";

const drawn = (page: Page) => page.evaluate(() => (window as any).insideGpt.stage().renderer.info.render.frame as number);

/** The stage goes on drawing: more than 5 new frames, so one redraw before a freeze is not enough. */
export async function expectDrawing(page: Page): Promise<void> {
  const before = await drawn(page);
  await expect.poll(async () => (await drawn(page)) - before, { timeout: 5000 }).toBeGreaterThan(5);
}

/**
 * Nothing changes at all: no frame is drawn, or the show's clock stands still. What was under way gets
 * up to 5 seconds to end. The check itself lasts for at least 10 of the browser's own frames, or a
 * slow machine could pass it by not getting round to drawing.
 */
export async function expectStill(page: Page, what: "frames" | "clock" = "frames", ms = 700): Promise<void> {
  const change = await page.evaluate(
    async ([what, ms]) => {
      const { stage, player } = (window as any).insideGpt;
      const read = (): number => (what === "frames" ? stage().renderer.info.render.frame : player().t);
      const pass = async (time: number, frames: number) => {
        const start = performance.now();
        for (let i = 0; i < frames || performance.now() - start < time; i++) await new Promise(requestAnimationFrame);
      };
      const start = performance.now();
      let before: number;
      do {
        before = read();
        await pass(400, 5);
      } while (read() !== before && performance.now() - start < 5000);
      before = read();
      await pass(Number(ms), 10);
      return read() - before;
    },
    [what, ms] as const,
  );
  expect(change).toBe(0);
}
