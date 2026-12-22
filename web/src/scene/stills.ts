/** Preview only, not part of the published site: one still picture per scene of the show, for review. */
import { loadSavedPick } from "../saved";
import type { Trace } from "../trace";
import { characterName, percent } from "../view/format";
import type { PanelState } from "../view/panel";
import { LENGTH, momentAt, panelAt, prepare } from "./motion";
import { $, begin, choose, describe, make, openPreview, say, showSizes } from "./preview";
import { CAPTIONS, finaleBars, shortPercent, STRIP } from "./show";
import type { Scenery } from "./stage";

const STILLS = {
  strips: "Strips", "block-1": "Block 1", update: "Update, close up", "block-2": "Block 2", "block-3": "Block 3", "block-4": "Block 4",
  "block-5": "Block 5", "block-6": "Block 6", finale: "Finale", pick: "A pick walks on",
};
type Name = keyof typeof STILLS;

interface Still {
  trace: Trace;
  scenery: Scenery;
  panel: PanelState;
  act: string;
  caption: string;
  notes: string[];
  scene: number;
  /** The block being shown, or a sentence of its own. */
  about: number | string;
}

const SEATS: Record<number, Scenery["camera"]> = {
  1: { turn: 0, lift: 0.12, frame: "whole" },
  2: { turn: 0, lift: 0.3, frame: "whole" },
  3: { turn: -0.25, lift: 0.07, frame: "cast" },
  4: { turn: 0, lift: 0.16, frame: "cast" },
  5: { turn: 0.27, lift: 0.12, frame: "cast" },
  6: { turn: 0, lift: 0.1, frame: "cast" },
};

function act(trace: Trace, number: 1 | 2 | 3 | 4 | 5 | 6): Still {
  const p = prepare(trace);
  const { caption, note, readings, beams, hairlines } = p.blocks[number - 1];
  const { each, top } = p.steps[number - 1];
  return {
    trace,
    scenery: { act: number, camera: SEATS[number], strips: { each, top }, readings, beams, hairlines },
    panel: panelAt(p, number - 1),
    act: `Block ${number} of 6`,
    caption,
    notes: [note, ...(hairlines ? ["Thin lines trace the beams. Only the glow shows weight."] : [])],
    scene: number,
    about: number - 1,
  };
}

async function build(name: Name, saved: Trace, chars: string[]): Promise<Still> {
  const front = SEATS[1];
  const p = prepare(saved);
  const found = finaleBars(saved);
  const bars = { ...found, chars: found.best.map((b) => chars[b.id]) };
  const last = (trace: Trace) => {
    const ready = prepare(trace);
    return { strips: ready.steps[6], panel: panelAt(ready, 6) };
  };
  switch (name) {
    case "strips": {
      const [entry] = p.steps;
      return {
        trace: saved, act: "Start", caption: CAPTIONS.strips, scene: 0, about: "Every character enters as 384 numbers.", panel: panelAt(p, 0),
        notes: [`Under each character: its 384 numbers as ${STRIP.each} averages, up for positive, down for negative. Full bar = ${entry.top.toPrecision(2)}.`],
        scenery: { act: 1, camera: { ...front, frame: "rows" }, strips: entry, quiet: true },
      };
    }
    case "update": {
      const { scenery, panel, act, caption, notes } = momentAt(p, LENGTH);
      return { trace: saved, scenery: { ...scenery, act: 1 }, panel, act, caption, notes, scene: 1, about: 0 };
    }
    case "finale": {
      const { strips, panel } = last(saved);
      return {
        trace: saved, act: "Next", caption: CAPTIONS.finale, scene: 7, panel,
        about: `“${bars.chars[0]}” is the most likely next character, at ${percent(found.best[0].p)}.`,
        notes: ["Bar height is the chance the model gives each character. Click one, or press its key."],
        scenery: { act: "finale", camera: front, strips, quiet: true, bars },
      };
    }
    case "pick": {
      const { id } = found.best[0];
      const after = await loadSavedPick(import.meta.env.BASE_URL, saved, id, chars[id]);
      const { strips, panel } = last(after);
      return {
        trace: after, act: "Next", caption: CAPTIONS.pick, scene: 7, about: `“${chars[id]}” is now the last of ${after.ids.length} characters.`,
        panel: { ...panel, top: undefined, reached: 0 },
        notes: ["Its own list of numbers comes next. Dim bars: the run before this pick."],
        scenery: { act: "finale", camera: front, strips, quiet: true, bars: { ...bars, picked: 0 }, walk: 0.4 },
      };
    }
    default:
      return act(saved, Number(name.slice(-1)) as 1);
  }
}

async function start(): Promise<void> {
  const asked = new URLSearchParams(location.search).get("still") as Name | null;
  const name: Name = asked && asked in STILLS ? asked : "strips";
  const { saved, chars, stage } = await openPreview();
  const still = await build(name, saved, chars);
  const { trace, scenery, about, scene } = still;
  say(still);
  $<HTMLTextAreaElement>("text").value = trace.text;
  choose("scenes", scene);
  if (typeof about === "number") describe(trace, about);
  else $("character").textContent = about;
  $("finish").hidden = name !== "finale";
  begin(stage, trace, scenery, typeof about === "number" ? about : 5);

  const { best } = finaleBars(saved);
  if (name === "finale") {
    $("choices").append(...best.map(({ id, p }, i) => make("button", "", { title: `Pick ${characterName(chars[id])}`, ariaLabel: `Pick ${characterName(chars[id])}, ${shortPercent(p)}, key ${(i + 1) % 10}` })));
  }
  const overlay = () => {
    stage.render();
    showSizes(stage, trace, 0, name === "update");
    stage.choiceBoxes().forEach(({ x, y, width, height }, i) => {
      const button = $("choices").children[i] as HTMLElement | undefined;
      if (button) Object.assign(button.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    });
  };
  new ResizeObserver(overlay).observe($("stage"));

  const nav = make("nav", "", { id: "stills", ariaLabel: "Stills, preview only" });
  for (const [key, label] of Object.entries(STILLS)) {
    const link = make("a", label, { href: `?still=${key}` });
    if (key === name) link.setAttribute("aria-current", "page");
    nav.append(link);
  }
  nav.append(make("a", "Motion test", { href: "motion.html" }));
  document.body.append(nav);
  Object.assign(window, { still: { stage, trace, scenery, about } });
}

start().catch((error: Error) => document.body.append(error.message));
