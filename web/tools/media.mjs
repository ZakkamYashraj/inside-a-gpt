// Makes the link-preview image and the README's demo GIF from the built site, so both show real runs.
// Run from web/:  npm run build && node tools/media.mjs [preview|gif]
// The GIF needs ffmpeg: set FFMPEG to its path, or `pip install imageio-ffmpeg` in the project's .venv.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const web = new URL("..", import.meta.url);
const file = (path) => new URL(path, web).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PORT = 4180;
const SITE = `http://127.0.0.1:${PORT}/inside-a-gpt/`;
const wanted = process.argv[2];

const server = spawn(process.execPath, ["tests/pages-server.mjs"], { cwd: file("."), env: { ...process.env, PORT }, stdio: "ignore" });
await new Promise((done) => setTimeout(done, 800));
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "msedge" });

/** The stage alone, filling the window, with its own words above it. */
const STAGE_ONLY = `
  body { overflow: hidden; }
  .stage-frame { position: fixed; inset: 0; z-index: 30; margin: 0; border: 0; height: auto !important; }
  .picture { flex: 1 !important; aspect-ratio: auto !important; }
  .front, #tour-start { display: none !important; }
`;

async function open(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto(SITE);
  await page.waitForFunction(() => window.insideGpt?.stage()?.shown, null, { timeout: 60_000 });
  await page.addStyleTag({ content: STAGE_ONLY });
  await page.waitForTimeout(400);
  return page;
}

// Block 5, where the last character looks right back to the first: one long golden beam. The curtain is
// drawn in part of the way and the view zoomed, so that the letters read at thumbnail size. The lamps,
// with their values, are flown out.
async function preview() {
  const page = await open(1200, 630);
  await page.addStyleTag({
    content: `
      .surtitle { min-height: 0; padding: 12px 40px 2px; }
      .surtitle > * { display: none; }
      .surtitle::before { content: "Inside a GPT"; font: 800 92px/1 var(--font-heading); text-transform: uppercase; letter-spacing: 0.04em; color: var(--tungsten); width: 100%; }
      .surtitle::after { content: "Watch a small AI guess the next character"; font: 700 52px/1.1 var(--font-heading); color: var(--chalk); width: 100%; }
    `,
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const { player, stage, moment } = window.insideGpt;
    player().go(player().program.beats.find((beat) => beat.name === "Block 5, where it looks").end);
    const camera = { at: { turn: 0, lift: 0.1, frame: "cast" }, move: 1 };
    stage().perform({ ...moment().scenery, lamps: 0, numbers: 0, curtain: 0.84, camera }, stage().shown);
    stage().resetView();
    stage().zoomBy(1.25, { x: 0, y: 0 });
    stage().panBy(0, 0.2);
    stage().render();
  });
  await page.waitForTimeout(500);
  const out = file("public/preview.jpg");
  await page.screenshot({ path: out, type: "jpeg", quality: 86 });
  console.log(`preview.jpg ${(statSync(out).size / 1000).toFixed(0)} kB`);
  await page.close();
}

const ffmpeg = () =>
  process.env.FFMPEG ??
  execFileSync(file(process.platform === "win32" ? "../.venv/Scripts/python.exe" : "../.venv/bin/python"), ["-c", "import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())"], { encoding: "utf8" }).trim();

const FPS = 12;

async function gif() {
  const frames = join(tmpdir(), "inside-a-gpt-frames");
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  const page = await open(880, 560);
  await page.addStyleTag({ content: `.picture::after { content: "Shortened"; position: absolute; right: 10px; bottom: 6px; font: 600 13px var(--font-value); color: #9a9284; }` });
  let count = 0;
  const shoot = () => page.screenshot({ path: join(frames, `${String(count++).padStart(4, "0")}.png`) });
  /** Frames of the show between two times, then `hold` seconds on the last one. */
  async function scene(from, to, hold = 0) {
    for (let i = 0; i <= Math.round((to - from) * FPS); i++) {
      await page.evaluate((t) => {
        window.insideGpt.player().go(t);
        window.insideGpt.stage().render();
      }, from + i / FPS);
      await shoot();
    }
    for (let i = 0; i < Math.round(hold * FPS); i++) await shoot();
  }
  await scene(0, 1.8); // the curtain opens and the characters walk on
  await scene(2.0, 3.0, 0.4); // the numbers
  await scene(3.6, 4.6, 1.2); // block 1's beam
  await scene(17.2, 18.0, 1.2); // block 5 looks back to the first character
  await scene(22.0, 23.8, 1.6); // the bars
  // One pick, from the saved run: the character walks on, the blocks run again, new bars.
  await page.locator("#next button").first().dispatchEvent("click");
  await page.waitForFunction(() => window.insideGpt.player().program.kind === "repeat");
  await page.evaluate(() => window.insideGpt.player().pause());
  await scene(0, 0.8);
  await scene(1.6, 2.8);
  await scene(3.8, 4.6, 1.6);
  await page.close();

  const out = file("../docs/demo.gif");
  mkdirSync(file("../docs"), { recursive: true });
  execFileSync(ffmpeg(), [
    "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "%04d.png"),
    "-vf", "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    "-loop", "0", out,
  ]);
  console.log(`demo.gif ${(statSync(out).size / 1e6).toFixed(2)} MB, ${count} frames, ${(count / FPS).toFixed(1)} s`);
  rmSync(frames, { recursive: true, force: true });
}

try {
  if (wanted !== "gif") await preview();
  if (wanted !== "preview") await gif();
} finally {
  await browser.close();
  server.kill();
}
