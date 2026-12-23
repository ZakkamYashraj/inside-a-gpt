/** Looking around on the 3D stage: what is drawn equals the Trace, and it only loads when it should. show.spec.ts tests the show. */
import { expect, test, type Page } from "@playwright/test";

const LOW = [0x12, 0x11, 0x0f];

/** Open in 3D without the show, looking at block 5, head 1. */
async function open(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("inside-a-gpt:played", "yes"));
  await page.goto("./");
  await ready(page);
  await page.locator("summary").click();
  await choose(page, 4, 0);
}
const ready = (page: Page) =>
  page.waitForFunction(() => (window as any).insideGpt?.stage()?.shown, null, { timeout: 30_000 });

const choose = async (page: Page, block: number, head: number) => {
  await page.getByRole("radio", { name: `Block ${block + 1}` }).check();
  // An event, because a click does nothing when the show has already marked this head.
  await page.getByRole("radio", { name: `Head ${head + 1}` }).evaluate((radio: HTMLInputElement) => {
    radio.checked = true;
    radio.dispatchEvent(new Event("change"));
  });
};

const weight = (page: Page, block: number, head: number, from: number, to: number) =>
  page.evaluate(
    ([b, h, f, t]) => {
      const { data, shape } = (window as any).insideGpt.shown().outputs.attention;
      return data[((b * shape[1] + h) * shape[2] + f) * shape[2] + t] as number;
    },
    [block, head, from, to],
  );

const rounded = (v: number) => (v === 0 ? "0" : v < 0.0005 ? "<0.001" : v < 1 && v >= 0.9995 ? ">0.999" : v.toFixed(3));

/** Which character is selected and which is pointed at, from the readout. */
const readout = async (page: Page) => ({
  from: Number(/character (\d+)/.exec((await page.locator("#readout .from").textContent())!)![1]) - 1,
  to: Number(/character (\d+)/.exec((await page.locator("#readout .to").textContent())!)![1]) - 1,
  weight: await page.locator("#readout .weight").textContent(),
});

/** Wait until characters have finished stepping, then give a point on the page. */
async function onPage(page: Page, what: "tileCentre" | "lampCentre" | "beamPoint", ...args: number[]) {
  await page.locator("#stage").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !(window as any).insideGpt.stage().move);
  const p = await page.evaluate(([name, list]) => (window as any).insideGpt.stage()[name as string](...(list as number[])), [what, args] as const);
  const box = (await page.locator("#stage").boundingBox())!;
  return { x: box.x + p.x, y: box.y + p.y };
}

test("every beam's value equals the Trace, for all heads and characters", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(() => {
    const gpt = (window as any).insideGpt;
    const stage = gpt.stage();
    stage.setCalm(true);
    const { data, shape } = gpt.shown().outputs.attention;
    const [blocks, heads, T] = shape;
    let checked = 0;
    const wrong: string[] = [];
    for (let block = 0; block < blocks; block++)
      for (let head = 0; head < heads; head++)
        for (let from = 0; from < T; from++)
          for (const allBeams of [false, true]) {
            stage.show({ block, head, from, to: 0, top: 1, outlined: false, allBeams, oneColour: false });
            const drawn = stage.drawnBeams();
            if (drawn.length !== (allBeams ? from + 1 : Math.min(8, from + 1))) wrong.push(`count ${block} ${head} ${from}`);
            for (const { to, level } of drawn) {
              checked++;
              const real = data[((block * heads + head) * T + from) * T + to];
              if (level !== Math.min(1, real)) wrong.push(`${block} ${head} ${from} ${to}: ${level} is not ${real}`);
            }
          }
    return { checked, wrong: wrong.slice(0, 5) };
  });
  expect(result.wrong).toEqual([]);
  expect(result.checked).toBeGreaterThan(20_000);
});

test("a beam's centre line is exactly the head's colour times the weight, and nothing is brighter", async ({ page }) => {
  await open(page);
  const results = await page.evaluate((low) => {
    const gpt = (window as any).insideGpt;
    const stage = gpt.stage();
    stage.setCalm(true);
    // This is about colour. From the highest seats a lamp can hang in front of part of a beam; the next tests count that.
    stage.lamps.group.visible = false;
    const gl = stage.renderer.getContext();
    const [W, H] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const grab = (beams: boolean) => {
      stage.beams.visible = beams;
      stage.lamps.group.visible = false;
      stage.render();
      const pixels = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const cases = [
      [4, 0, 32, 0, 0], [4, 0, 32, 9, 0], [4, 0, 32, -9, 0], [4, 0, 32, 9, 9], [4, 0, 32, -9, -9],
      [0, 0, 32, 0, 0], [1, 3, 32, 0, 0], [2, 2, 20, 5, 0], [3, 4, 12, 0, 9], [5, 5, 30, -9, 9], [2, 1, 25, 0, 0],
    ];
    return cases.map(([block, head, from, turn, lift]) => {
      stage.resetView();
      stage.orbit(turn, lift);
      stage.show({ block, head, from, to: 0, top: 1, outlined: false, allBeams: false, oneColour: false });
      const behind = grab(false);
      const front = grab(true);
      const [best] = stage.drawnBeams();
      const high = stage.beams.material.uniforms.high.value.toArray().map((v: number) => v * 255);
      const want = low.map((l, k) => l + (high[k] - l) * best.level);
      let points = 0;
      let dark = 0;
      const wrong: string[] = [];
      for (let t = 0.03; t < 0.98; t += 0.01) {
        const p = stage.beamPoint(best.to, t);
        const x = Math.floor((p.x / stage.canvas.clientWidth) * W);
        const y = Math.floor((1 - p.y / stage.canvas.clientHeight) * H);
        const at = (y * W + x) * 4;
        points++;
        const surface = [0, 1, 2].map((k) => behind[at + k]);
        // On near-black the colour must be exact. Over letters and smoothed tile edges their own
        // light may show through as well, so there it must only not be darker.
        const plain = surface.every((v, k) => v <= low[k]);
        if (plain) dark++;
        const expected = want.map((v, k) => Math.max(v, surface[k]));
        if (expected.some((v, k) => (plain ? Math.abs(front[at + k] - v) > 1.01 : front[at + k] < v - 1.01))) wrong.push(`t ${t.toFixed(2)}: ${front.slice(at, at + 3)} not ${expected.map(Math.round)}`);
      }
      // Over the whole picture, beams never add light beyond the strongest one's colour.
      let over = 0;
      let darker = 0;
      for (let i = 0; i < front.length; i += 4) {
        const plain = [0, 1, 2].every((k) => behind[i + k] <= low[k]);
        for (let k = 0; k < 3; k++) {
          if (plain && front[i + k] > want[k] + 1.01) over++;
          if (front[i + k] < behind[i + k]) darker++;
        }
      }
      return { name: `block ${block + 1} head ${head + 1} from ${from} turn ${turn} lift ${lift}`, level: best.level, points, dark, wrong: wrong.slice(0, 3), misses: wrong.length, over, darker };
    });
  }, LOW);
  for (const r of results) {
    expect(r.wrong, r.name).toEqual([]);
    expect(r.over, `${r.name}: brighter than the weight`).toBe(0);
    expect(r.darker, `${r.name}: beam darkened something`).toBe(0);
    expect(r.dark / r.points, `${r.name}: near-black behind the beam`).toBeGreaterThan(0.4);
  }
  expect(new Set(results.map((r) => r.level.toFixed(2))).size).toBeGreaterThan(5); // many different weights
});

test("the edges fade, and an outline does not change the beam", async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const stage = (window as any).insideGpt.stage();
    stage.setCalm(true);
    const gl = stage.renderer.getContext();
    const read = (to: number, t: number, off = 0) => {
      const p = stage.beamPoint(to, t);
      const pixel = new Uint8Array(4);
      const scale = gl.drawingBufferWidth / stage.canvas.clientWidth;
      gl.readPixels(Math.floor(p.x * scale), Math.floor((stage.canvas.clientHeight - p.y + off) * scale), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0];
    };
    const show = (to: number, outlined: boolean) => {
      stage.show({ block: 4, head: 0, from: 32, to, top: 1, outlined, allBeams: false, oneColour: false });
      stage.render();
    };
    // The top of the main arc is level there, so moving up the screen crosses it.
    show(0, false);
    const across = [0, 4, 6, 8, 14].map((off) => read(0, 0.45, off));
    const spots = [0.3, 0.45, 0.6];
    const compare = [0, 2, 25].map((to) => {
      show(to, false);
      const plain = spots.map((t) => read(to, t));
      show(to, true);
      return { plain, outlined: spots.map((t) => read(to, t)) };
    });
    return { across, compare };
  });
  const [centre, ...outward] = r.across;
  expect(outward[0]).toBeLessThan(centre);
  expect(outward[1]).toBeLessThan(outward[0]);
  for (const v of outward.slice(2)) expect(v).toBeLessThan(20); // back to the wall
  for (const { plain, outlined } of r.compare) expect(outlined).toEqual(plain);
});

test("letters, the selected border and the empty seat are whole when drawn without a graphics card", async ({ browser, browserName, playwright, baseURL }, info) => {
  // Chromium's software drawing gives whole numbers back slightly off, which once broke letters into stripes.
  const software = browserName === "chromium" ? await playwright.chromium.launch({ channel: info.project.use.channel, args: ["--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }) : browser;
  const context = await software.newContext({ baseURL, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await open(page);
  const r = await page.evaluate(() => {
    const stage = (window as any).insideGpt.stage();
    stage.setCalm(true);
    stage.beams.visible = stage.lamps.group.visible = false;
    const gl = stage.renderer.getContext();
    const [W, H] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const { face, unique } = stage.tiles;
    const { width, height } = face.geometry.parameters;
    const { columns, glyphs } = face.material.uniforms;
    const sheet = glyphs.value.image as HTMLCanvasElement;
    const square = sheet.width / columns.value;
    const ink = sheet.getContext("2d")!.getImageData(0, 0, sheet.width, sheet.height).data;
    /** 1 inside a stroke, 0 well away from one, undefined near its edge. */
    const drawn = (glyph: number, x: number, y: number) => {
      const cx = ((glyph % columns.value) + 0.5 + (x - 0.5) * 0.8) * square;
      const cy = (Math.floor(glyph / columns.value) + 0.5 - (y - 0.5) * 0.8) * square;
      let [least, most] = [255, 0];
      for (let dx = -8; dx <= 8; dx += 2)
        for (let dy = -8; dy <= 8; dy += 2) {
          const v = ink[(Math.round(cy + dy) * sheet.width + Math.round(cx + dx)) * 4];
          [least, most] = [Math.min(least, v), Math.max(most, v)];
        }
      return least > 250 ? 1 : most < 5 ? 0 : undefined;
    };
    const broken = new Set<string>();
    const seen = { letters: 0, border: 0, seat: 0 };
    for (const [turn, lift, from] of [[0, 0, 32], [9, 0, 32], [-9, 9, 20]]) {
      stage.resetView();
      stage.orbit(turn, lift);
      stage.show({ block: 4, head: 0, from, to: 0, top: 1, outlined: false, allBeams: false, oneColour: false });
      stage.render();
      const pixels = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      /** The colour painted at a place on a tile, from 0 to 1 across and up. */
      const at = (tile: number, u: number, v: number) => {
        const place = stage.camera.matrixWorld.clone().fromArray(face.instanceMatrix.array, tile * 16);
        const p = stage.camera.position.clone().set((u - 0.5) * width, (v - 0.5) * height, 0).applyMatrix4(place).applyMatrix4(face.matrixWorld).project(stage.camera);
        const i = (Math.floor(((p.y + 1) / 2) * H) * W + Math.floor(((p.x + 1) / 2) * W)) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      };
      /** One colour all over, give or take rounding. */
      const even = (colours: number[][]) => [0, 1, 2].every((k) => Math.max(...colours.map((c) => c[k])) - Math.min(...colours.map((c) => c[k])) <= 4);
      const view = `turn ${turn}, lift ${lift}`;
      stage.chars.forEach((char: string, tile: number) => {
        const parts: number[][][] = [[], []];
        for (let x = 0.03; x < 0.98; x += 0.015)
          for (let y = 0.03; y < 0.98; y += 0.015) {
            const is = drawn(unique.indexOf(char), x, y);
            // The square letter is fitted to the width of the taller tile. The border is left out.
            const v = ((y - 0.5) * width) / height + 0.5;
            if (is !== undefined && Math.min(x, 1 - x) * width > 0.11) parts[is].push(at(tile, x, v));
          }
        seen.letters += parts[1].length;
        if (!parts.every(even)) broken.add(`"${char}" (${tile + 1}) at ${view}`);
        if (parts[1].length && Math.abs(parts[1][0][0] - parts[0][0][0]) < 30) broken.add(`"${char}" (${tile + 1}) cannot be told from its tile at ${view}`);
      });
      const border: number[][] = [];
      const seat: number[][] = [];
      for (let k = 0.05; k < 0.96; k += 0.01) {
        border.push(at(from, k, 0.035 / height), at(from, k, 1 - 0.035 / height), at(from, 0.035 / width, k), at(from, 1 - 0.035 / width, k));
        for (let v = 0.12; v < 0.89; v += 0.02) if (k > 0.12 && k < 0.88) seat.push(at(stage.chars.length, k, v));
      }
      seen.border += border.length;
      seen.seat += seat.length;
      if (!even(border)) broken.add(`the selected border at ${view}`);
      if (!even(seat)) broken.add(`the empty seat at ${view}`);
    }
    const name = gl.getExtension("WEBGL_debug_renderer_info");
    return { broken: [...broken], seen, renderer: String(gl.getParameter(name ? name.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) };
  });
  if (browserName === "chromium") expect(r.renderer).toContain("SwiftShader");
  expect(r.seen.letters).toBeGreaterThan(1000);
  expect(r.broken).toEqual([]);
  await context.close();
  if (software !== browser) await software.close();
});

for (const [name, text] of [["the saved run", ""], ["64 characters", "First Citizen:\nBefore we proceed any further, hear me speak.\n\nAl"]])
test(`from every allowed angle, the selected tile covers nobody and its own beam can be seen: ${name}`, async ({ page }) => {
  await open(page);
  if (text) {
    await page.fill("#text", text);
    await page.waitForFunction((length) => (window as any).insideGpt.stage().chars.length === length, text.length, { timeout: 60_000 });
    await choose(page, 4, 0);
  }
  const r = await page.evaluate(() => {
    const stage = (window as any).insideGpt.stage();
    stage.setCalm(true);
    const gl = stage.renderer.getContext();
    const [W, H] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const T = stage.chars.length;
    type P = { x: number; y: number };
    const project = (x: number, y: number, z: number): P => stage.toPixels(stage.project([x, y, z]));
    /** Whether a line separates two convex shapes. */
    const apart = (a: P[], b: P[]) => {
      for (const [one, two] of [[a, b], [b, a]])
        for (let i = 0; i < one.length; i++)
          for (let j = 0; j < one.length; j++) {
            if (i === j) continue;
            const n = { x: one[j].y - one[i].y, y: one[i].x - one[j].x };
            const d = (p: P) => (p.x - one[i].x) * n.x + (p.y - one[i].y) * n.y;
            if (one.every((p) => d(p) <= 0.01) && two.every((p) => d(p) >= -0.01)) return true;
          }
      return false;
    };
    const covered: string[] = [];
    let least = { share: 1, where: "" };
    for (const [turn, lift] of [[0, 0], [9, 0], [-9, 0], [9, 9], [-9, 9], [9, -9], [-9, -9], [0, 9], [0, -9], [0.3, 0], [-0.3, 0]]) {
      stage.resetView();
      stage.orbit(turn, lift);
      for (let from = 0; from < T; from++) {
        stage.show({ block: 4, head: 0, from, to: from, top: 1, outlined: false, allBeams: false, oneColour: false });
        stage.aim();
        const [sx, sy, sz] = stage.standing[from];
        const box = [-0.5, 0.5].flatMap((a) => [0, 1.3].flatMap((b) => [-0.15, 0.15].map((c) => project(sx + a, sy + b, sz + c))));
        stage.standing.forEach(([x, y, z]: number[], i: number) => {
          if (i === from || y !== sy) return;
          const face = [[-0.45, 0.05], [0.45, 0.05], [0.45, 1.25], [-0.45, 1.25]].map(([a, b]) => project(x + a, y + b, z + (i < T ? 0.154 : 0)));
          if (!apart(box, face)) covered.push(`turn ${turn} lift ${lift}: ${from} covers ${i === T ? "its place" : i}`);
        });
        // Its own beam alone, at full level, so any point missing is hidden behind something.
        if (from % 4 === 0 || from === T - 1) {
          stage.beams.geometry.instanceCount = 1;
          stage.setArcs(stage.beams, [stage.arcs[from]]);
          stage.beams.geometry.attributes.level.setX(0, 1);
          stage.beams.geometry.attributes.level.needsUpdate = true;
          stage.render();
          const front = new Uint8Array(W * H * 4);
          gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, front);
          let clear = 0;
          let points = 0;
          for (let t = 0.03; t < 0.98; t += 0.01) {
            const p = stage.beamPoint(from, t);
            const at = (Math.floor((1 - p.y / stage.canvas.clientHeight) * H) * W + Math.floor((p.x / stage.canvas.clientWidth) * W)) * 4;
            points++;
            if (front[at] > 150) clear++; // in front of everything
          }
          if (clear / points < least.share) least = { share: clear / points, where: `from ${from} turn ${turn} lift ${lift}` };
        }
      }
    }
    return { covered: covered.slice(0, 5), count: covered.length, least };
  });
  console.log("least visible share of a beam to itself:", r.least);
  expect(r.covered, `${r.count} covered`).toEqual([]);
  expect(r.least.share, r.least.where).toBeGreaterThan(0.85);
});

test("pointing, clicking, lamps and keys all read the Trace", async ({ page }) => {
  await open(page);
  await expect(page.locator("#character")).toHaveText("This space looks mostly at the opening T (0.676).");
  await expect(page.locator("#beams")).toContainText("Showing the 8 strongest beams. 25 beams hidden, carrying 5.62% of the weight.");
  await expect(page.locator("#beams")).toContainText("too faint to see");

  for (const to of [2, 12, 25]) {
    const at = await onPage(page, "tileCentre", to);
    await page.mouse.move(at.x, at.y);
    await expect.poll(() => readout(page)).toEqual({ from: 32, to, weight: rounded(await weight(page, 4, 0, 32, to)) });
  }
  // 12 is not among the eight strongest.
  const hidden = await onPage(page, "tileCentre", 12);
  await page.mouse.move(hidden.x, hidden.y);
  await expect(page.locator(".beam-note")).toContainText("hidden");

  // A beam itself, away from any tile.
  const beam = await onPage(page, "beamPoint", 0, 0.5);
  await page.mouse.move(beam.x, beam.y);
  await expect.poll(async () => (await readout(page)).to).toBe(0);

  // A lamp changes the head and keeps the character.
  const lamp = await onPage(page, "lampCentre", 3);
  await page.mouse.click(lamp.x, lamp.y);
  await expect(page.getByRole("radio", { name: "Head 4" })).toBeChecked();
  expect((await readout(page)).from).toBe(32);

  // Clicking a character makes it do the looking.
  const tile = await onPage(page, "tileCentre", 21);
  await page.mouse.click(tile.x, tile.y);
  await expect.poll(async () => (await readout(page)).from).toBe(21);
  const later = await onPage(page, "tileCentre", 30);
  await page.mouse.move(later.x, later.y);
  await expect(page.locator("#readout .weight")).toHaveText("Blocked");

  // The next character, then with the keys its beams from strongest to weakest.
  await page.mouse.move(0, 0);
  await page.locator("#stage").focus();
  await page.locator("#following").dispatchEvent("click");
  const seen: number[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowDown");
    const now = await readout(page);
    expect(now.from).toBe(22);
    const value = await weight(page, 4, 3, 22, now.to);
    expect(now.weight).toBe(rounded(value));
    seen.push(value);
  }
  expect(seen).toEqual([...seen].sort((a, b) => b - a));
  expect(new Set(seen).size).toBe(4);

  await page.click("#all");
  await expect(page.locator("#beams")).toContainText("Showing all 23 beams.");
});

test("dragging turns, the wheel zooms only once the stage is focused, and reset undoes both", async ({ page }) => {
  await open(page);
  const pose = () => page.evaluate(() => ({ ...(window as any).insideGpt.stage().pose }));
  const home = await pose();
  await page.locator("#stage").scrollIntoViewIfNeeded();
  const box = (await page.locator("#stage").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.45];
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(100);
  expect((await pose()).zoom).toBe(1);
  await page.evaluate(() => scrollTo(0, 0));

  await page.locator("#stage").scrollIntoViewIfNeeded();
  const again = (await page.locator("#stage").boundingBox())!;
  await page.mouse.move(again.x + again.width / 2, again.y + again.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(again.x + again.width / 4, again.y + again.height * 0.45, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await pose()).turn).toBeGreaterThan(0.2);
  await page.locator("#stage").focus();
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await pose()).zoom).toBeGreaterThan(1.2);
  await page.click("#reset");
  expect(await pose()).toEqual(home);
});

test("switching views keeps the text, character, block and head", async ({ page }) => {
  await open(page);
  await choose(page, 2, 3);
  const tile = await onPage(page, "tileCentre", 24);
  await page.mouse.click(tile.x, tile.y);
  const target = await onPage(page, "tileCentre", 21);
  await page.mouse.move(target.x, target.y);
  await expect.poll(async () => (await readout(page)).to).toBe(21);
  const before = await readout(page);
  const text = await page.locator("#sentence").textContent();
  const pattern = await page.locator("#pattern").textContent();
  const character = await page.locator("#character").textContent();
  for (const name of ["2D view", "3D view"]) {
    await page.getByRole("radio", { name }).check();
    await expect(page.locator("#map")).toBeVisible({ visible: name === "2D view" });
    await expect(page.locator("#stage")).toBeVisible({ visible: name === "3D view" });
    expect(await readout(page)).toEqual(before);
    await expect(page.getByRole("radio", { name: "Block 3" })).toBeChecked();
    await expect(page.getByRole("radio", { name: "Head 4" })).toBeChecked();
    await expect(page.locator("#sentence")).toHaveText(text!);
    await expect(page.locator("#pattern")).toHaveText(pattern!);
    await expect(page.locator("#character")).toHaveText(character!);
  }
  // And a cell chosen in 2D is the one shown in 3D.
  await page.getByRole("radio", { name: "2D view" }).check();
  await page.locator("#map").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("radio", { name: "3D view" }).check();
  expect(await readout(page)).toMatchObject({ from: 23, to: 20 });
  expect(await page.evaluate(() => (window as any).insideGpt.stage().shown)).toMatchObject({ block: 2, head: 3, from: 23, to: 20 });
});

test("brightening and one colour change the colour, not the values", async ({ page }) => {
  await open(page);
  await choose(page, 1, 3);
  const before = await readout(page);
  await page.check("#brighten");
  await page.check("#one-colour");
  expect(await readout(page)).toEqual(before);
  const r = await page.evaluate(() => {
    const stage = (window as any).insideGpt.stage();
    return { first: stage.drawnBeams()[0], top: stage.shown.top, high: stage.beams.material.uniforms.high.value.toArray() };
  });
  expect(r.first.level).toBeCloseTo(r.first.weight / r.top, 6);
  expect(r.high.map((v: number) => Math.round(v * 255))).toEqual([0xff, 0xc4, 0x6b]);
  await expect(page.locator("#scale-note")).toContainText("Scale changes with the head");
});

for (const [name, options] of [
  ["a phone with reduced motion", { viewport: { width: 375, height: 740 }, hasTouch: true, reducedMotion: "reduce" }],
  ["reduced motion", { reducedMotion: "reduce" }],
] as const) {
  test(`${name} starts in 2D and fetches the 3D code only when asked`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...options, baseURL });
    const page = await context.newPage();
    const scripts: string[] = [];
    page.on("request", (r) => /\/stage-[^/]*\.js$/.test(r.url()) && scripts.push(r.url()));
    await page.goto("./");
    await expect(page.locator("#source")).toContainText("Saved run");
    await expect(page.locator("#load")).toBeEnabled();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#flat #next")).toBeVisible();
    await expect(page.locator("#stage")).toBeHidden();
    expect(scripts).toEqual([]);

    if (name !== "reduced motion") await page.click("#menu-open");
    await page.getByRole("radio", { name: "3D view" }).check({ force: true });
    await ready(page);
    expect(scripts).toHaveLength(1);
    await expect(page.locator("#stage canvas")).toBeVisible();
    if (name !== "reduced motion") expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await context.close();
  });
}

test("a browser without 3D graphics gets the 2D view and a reason", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith("webgl") ? null : (original as any).call(this, type, ...rest);
    } as any;
  });
  await page.goto("./");
  await expect(page.locator("#view-note")).toContainText("could not start");
  await expect(page.locator("#flat")).toBeVisible();
  await expect(page.getByRole("radio", { name: "3D view" })).toBeDisabled();
});

test("texts over 64 characters stay in 2D, uncut, and shorter ones come back", async ({ page }) => {
  await open(page);
  const text = "First Citizen:\nBefore we proceed any further, hear me speak.\n\nAll";
  const shown = () => page.evaluate(() => (window as any).insideGpt.shown().text as string);
  await page.fill("#text", text.slice(0, 65));
  await expect.poll(shown, { timeout: 60_000 }).toBe(text.slice(0, 65));
  await expect(page.locator("#flat")).toBeVisible();
  await expect(page.locator("#view-note")).toHaveText("Past 64 characters the show goes on in 2D. Nothing was cut.");
  await page.fill("#text", text.slice(0, 64));
  await expect.poll(shown, { timeout: 60_000 }).toBe(text.slice(0, 64));
  await expect(page.locator("#stage")).toBeVisible();
  await expect(page.locator("#view-note")).toContainText("No places left");
  expect(await page.evaluate(() => (window as any).insideGpt.stage().chars.length)).toBe(64);
});
