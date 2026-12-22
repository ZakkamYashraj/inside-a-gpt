/**
 * Preview only, not part of the published site: the start and block 1 at real speed.
 * Add ?t=1.5 to the address to freeze the show at that second.
 */
import { BEATS, LENGTH, momentAt, prepare } from "./motion";
import { $, begin, choose, describe, make, openPreview, say, showSizes } from "./preview";

async function start(): Promise<void> {
  const { saved, stage } = await openPreview();
  const p = prepare(saved);
  const asked = new URLSearchParams(location.search).get("t");
  const frozen = asked !== null && Number.isFinite(Number(asked));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let t = frozen ? Math.min(LENGTH, Math.max(0, Number(asked))) : still ? BEATS[0].end : 0;
  let playing = false;
  let last = 0;

  $<HTMLTextAreaElement>("text").value = saved.text;
  describe(saved, 0);
  const clock = make("div", "", { id: "clock" });
  const slider = make("input", "", { type: "range", min: "0", max: String(LENGTH), step: "0.01", ariaLabel: "Time in the show" }) as HTMLInputElement;
  const time = make("output", "");
  clock.append(make("strong", "Motion test, block 1 only"), slider, time);
  $("stage").closest(".stage-frame")!.after(clock);
  $<HTMLButtonElement>("skip").disabled = true; // the bars are not part of this test

  function draw(): void {
    const moment = momentAt(p, t);
    say(moment);
    stage.update(moment.scenery);
    stage.render();
    showSizes(stage, saved, 0, moment.sizes);
    choose("scenes", moment.act === "Start" ? 0 : 1);
    slider.value = String(t);
    time.textContent = `${t.toFixed(2)} s of ${LENGTH} s: ${BEATS[moment.beat].name}`;
    $("play").textContent = playing ? "Pause" : "Play";
  }
  function tick(now: number): void {
    if (!playing) return;
    // A hidden tab stops drawing, and the show waits for it instead of jumping ahead.
    t = Math.min(LENGTH, t + Math.min(100, now - last) / 1000);
    last = now;
    if (t === LENGTH) playing = false;
    draw();
    if (playing) requestAnimationFrame(tick);
  }
  function play(): void {
    if (still) return step(1); // reduced motion: one still picture at a time
    if (t === LENGTH) t = 0;
    playing = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }
  function go(to: number): void {
    playing = false;
    t = to;
    draw();
  }
  const step = (by: 1 | -1) => {
    const ends = [0, ...BEATS.map((b) => b.end)];
    go(by > 0 ? (ends.find((end) => end > t + 1e-6) ?? LENGTH) : (ends.filter((end) => end < t - 1e-6).at(-1) ?? 0));
  };
  const toggle = () => (playing ? go(t) : play());

  begin(stage, saved, { ...momentAt(p, t).scenery, act: 1 }, 0);
  draw();
  new ResizeObserver(draw).observe($("stage"));
  $("play").addEventListener("click", toggle);
  $("forward").addEventListener("click", () => step(1));
  $("back").addEventListener("click", () => step(-1));
  $("replay").addEventListener("click", () => {
    go(0);
    play();
  });
  slider.addEventListener("input", () => go(Number(slider.value)));
  addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLButtonElement || e.target === slider) return;
    const act = { " ": toggle, ArrowRight: () => step(1), ArrowLeft: () => step(-1) }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });
  Object.assign(window, { motion: { stage, trace: saved, go, now: () => ({ t, playing }) } });
  if (!frozen && !still) play();
}

start().catch((error: Error) => document.body.append(error.message));
