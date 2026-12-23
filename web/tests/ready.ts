/** Waiting for the 3D stage. If it does not come up, the test says why instead of only that time ran out. */
import type { Page } from "@playwright/test";

/** An answer from the page, or a note that it gave none: a page that hangs must not hold up the report. */
const ask = <T>(answer: Promise<T>): Promise<T | string> =>
  Promise.race([answer.catch((e: Error) => `could not ask the page: ${e.message.split("\n")[0]}`), new Promise<string>((done) => setTimeout(done, 5000, "the page did not answer within 5 s"))]);

/** Wait until the stage has drawn something, for at most `limit` ms. */
export async function stageUp(page: Page, limit: number): Promise<void> {
  const start = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const shown = page.waitForFunction(() => (window as any).insideGpt?.stage()?.shown, null, { timeout: limit });
    shown.catch(() => {});
    // Playwright's own limit does not run out while the page hangs, so the same limit is kept here too.
    await Promise.race([shown, new Promise((_, stop) => (timer = setTimeout(() => stop(new Error("Time ran out.")), limit)))]);
  } catch (error) {
    const waited = ((Date.now() - start) / 1000).toFixed(1);
    const says = await ask(
      page.evaluate(() => {
        const text = (id: string) => document.getElementById(id)?.textContent?.trim() || "nothing";
        const stage = (window as any).insideGpt?.stage();
        return [
          `view ${document.getElementById("main")?.dataset.view ?? "unknown"}, stage ${stage ? "made but nothing drawn on it" : "not made"}`,
          `note: ${text("view-note")}`,
          `status: ${text("status")}`,
          `trouble: ${text("trouble-text")}`,
        ].join("\n    ");
      }),
    );
    const messages = await ask(page.consoleMessages().then((all) => all.filter((m) => ["error", "warning"].includes(m.type())).map((m) => `${m.type()}: ${m.text()}`)));
    const errors = await ask(page.pageErrors().then((all) => all.map((e) => `uncaught: ${e.message}`)));
    // Requests that failed, or have not arrived according to the page's own list.
    const arrived = await ask(page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name)));
    const files = await ask(
      page.requests().then((all) =>
        all
          .filter((r) => !r.isNavigationRequest())
          .map((r) => (r.failure() ? `failed (${r.failure()!.errorText}): ${r.url()}` : Array.isArray(arrived) && !arrived.includes(r.url()) ? `never arrived: ${r.url()}` : "")),
      ),
    );
    const list = [errors, messages, files].flat().filter(Boolean).map((line) => line.slice(0, 300));
    throw new Error(
      [
        `The 3D stage did not appear. Waited ${waited} s (limit ${limit / 1000} s). ${(error as Error).message.split("\n")[0]}`,
        `  The page says:\n    ${says}`,
        `  Browser errors:${list.length ? list.slice(0, 20).map((line) => `\n    ${line}`).join("") : " none"}`,
      ].join("\n"),
    );
  } finally {
    clearTimeout(timer);
  }
}
