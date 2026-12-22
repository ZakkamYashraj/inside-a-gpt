/** Preview only, not part of the published site: one still picture per scene of the show, for review. */
import { loadSavedPick, loadSavedTrace } from "../saved";
import { readTheme } from "../theme";
import { attentionMatrix, attentionRow, type Trace } from "../trace";
import { describeCharacter } from "../view/character";
import { formatWeight, percent } from "../view/format";
import { describeHead } from "../view/pattern";
import { drawStrip } from "../view/strip";
import { actCaption, CAPTIONS, chooseHead, FAINT, finaleBars, headNote, leadOf, mostOf, strip, STRIP, stripTop } from "./show";
import { Stage, type Scenery } from "./stage";
import "../style.css";
import "../show.css";

const BASE = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STILLS = { strips: "Strips", "block-1": "Block 1", "block-2": "Block 2", "block-5": "Block 5", finale: "Finale", pick: "A pick walks on" };
type Name = keyof typeof STILLS;

interface Still {
  trace: Trace;
  scenery: Scenery;
  block: number;
  head: number;
  act: string;
  caption: string;
  /** The sentence under the stage. */
  says: string;
  notes: string[];
  scene: number;
}

const CAMERA = { front: { turn: 0, lift: 0.12 }, close: { turn: 0, lift: 0.12, zoom: 1.5, panX: 0.07, panY: 0.45 }, circle: { turn: 0, lift: 0.3 }, right: { turn: 0.27, lift: 0.12 } };

/** Everyone's strip after `step` blocks, with the scale each one is drawn on. */
function strips(trace: Trace, step: number): Scenery["strips"] {
  const each = trace.ids.map((_, i) => strip(trace, step, i, STRIP.each));
  return { each, top: stripTop(each) };
}

function act(trace: Trace, number: 1 | 2 | 5, camera: Scenery["camera"]): Still {
  const block = number - 1;
  const { head, strongest } = chooseHead(trace, block);
  const weights = attentionRow(trace, block, head, leadOf(trace));
  const scenery: Scenery = {
    act: number,
    camera,
    strips: strips(trace, block),
    beams: mostOf(weights),
    readings: strongest.map(formatWeight),
    hairlines: strongest[head] < FAINT,
  };
  return {
    trace, scenery, block, head,
    act: `Block ${number} of 6`,
    caption: actCaption(weights),
    notes: [headNote(head, weights), ...(scenery.hairlines ? ["Thin lines trace the beams. Only the glow shows weight."] : [])],
    says: describeCharacter(weights, leadOf(trace), Array.from(trace.text)),
    scene: number,
  };
}

async function build(name: Name, saved: Trace, chars: string[]): Promise<Still> {
  const quiet = (trace: Trace, scenery: Partial<Scenery>, act: string, caption: string, says: string, notes: string[], scene: number): Still => ({
    trace, block: 5, head: 0, act, caption, says, notes, scene,
    scenery: { act: "finale", camera: CAMERA.front, strips: strips(trace, 6), quiet: true, ...scenery },
  });
  const bars = { ...finaleBars(saved), chars: finaleBars(saved).best.map((b) => chars[b.id]) };
  switch (name) {
    case "strips": {
      const entry = strips(saved, 0);
      return quiet(saved, { act: 1, strips: entry, camera: CAMERA.close }, "Start", CAPTIONS.strips, "Every character enters as 384 numbers.", [`Under each character: its 384 numbers as ${STRIP.each} averages, up for positive, down for negative. Full bar: ${entry.top.toPrecision(2)}.`], 0);
    }
    case "block-1":
      return act(saved, 1, CAMERA.front);
    case "block-2":
      return act(saved, 2, CAMERA.circle);
    case "block-5":
      return act(saved, 5, CAMERA.right);
    case "finale":
      return quiet(saved, { bars }, "Next", CAPTIONS.finale, `“${bars.chars[0]}” is the most likely next character, at ${percent(bars.best[0].p)}.`, ["Bar height is the chance the model gives each character. Click a bar or press its key."], 7);
    case "pick": {
      const { id } = bars.best[0];
      const after = await loadSavedPick(BASE, saved, id, chars[id]);
      return quiet(after, { bars: { ...bars, picked: 0 }, walk: 0.4 }, "Next", CAPTIONS.pick, `“${chars[id]}” is now the last of ${after.ids.length} characters.`, ["Dim bars: the run before this pick. The next run is ready."], 7);
    }
  }
}

const spoken = (char: string) => (char === " " ? "a space" : char === "\n" ? "a line break" : `“${char}”`);

function radios(id: string, labels: string[], chosen: number): void {
  labels.forEach((text, i) => {
    const label = document.createElement("label");
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: id, checked: i === chosen });
    radio.setAttribute("aria-label", `${id} ${text}`);
    label.append(radio, Object.assign(document.createElement("span"), { textContent: text }));
    $(id).append(label);
  });
}

async function start(): Promise<void> {
  const asked = new URLSearchParams(location.search).get("still") as Name | null;
  const name: Name = asked && asked in STILLS ? asked : "strips";
  const theme = readTheme();
  const [saved, chars] = await Promise.all([
    loadSavedTrace(BASE),
    fetch(`${BASE}tokenizer.json`).then((r) => r.json()).then((v) => v.chars as string[]),
    ...[`700 20px ${theme.value}`, `600 20px ${theme.value}`, `800 20px ${theme.heading}`, `700 20px ${theme.heading}`, `500 20px ${theme.heading}`].map((f) => document.fonts.load(f)),
  ]);
  const still = await build(name, saved, chars);
  const { trace, scenery, block, head } = still;
  const lead = leadOf(trace);
  const nothing = () => {};
  const stage = new Stage($("stage"), theme, { onPoint: nothing, onSelect: nothing, onHead: nothing, onLost: nothing });
  stage.setCalm(true);
  const weights = attentionRow(trace, block, head, lead);
  stage.setTrace(trace, scenery);
  stage.show({ block, head, from: lead, to: weights.indexOf(Math.max(...weights)), outlined: false, allBeams: true, top: 1, oneColour: false });

  $("act").textContent = still.act;
  $("caption").textContent = still.caption;
  $("note").replaceChildren(...still.notes.map((t) => Object.assign(document.createElement("span"), { textContent: t })));
  $("character").textContent = still.says;
  // Someone still walking on has no strip yet, so the front of the stage waits.
  const step = still.scene === 0 ? 0 : scenery.quiet ? 6 : block;
  const values = strip(trace, step, lead, STRIP.lead);
  const leadTop = stripTop([values]);
  if (scenery.walk === undefined) drawStrip(document.querySelector<SVGSVGElement>("#lead svg")!, values, leadTop);
  $("lead-name").textContent = scenery.walk === undefined ? `The last character, ${spoken(trace.text.at(-1)!)}, up close: ${STRIP.lead} averages of 8. Full bar: ${leadTop.toPrecision(2)}.` : "Its own list of numbers comes next.";
  $("pattern").textContent = scenery.quiet ? "" : describeHead(attentionMatrix(trace, block, head), Array.from(trace.text));
  const strongest = Math.max(...weights);
  $("brighten").hidden = !!scenery.quiet || strongest >= FAINT;
  $("brighten").textContent = `Brighten faint heads (×${(1 / strongest).toFixed(1)})`;
  $("finish").hidden = name !== "finale";
  $("source").textContent = "Saved run from the real model";
  $<HTMLTextAreaElement>("text").value = trace.text;
  for (const text of ["To be, or not to b", "ROMEO:↵ O, ", "First Citizen:↵ Before we "]) $("starters").append(Object.assign(document.createElement("button"), { textContent: text }));
  radios("view", ["2D", "3D"], 1);
  radios("scenes", ["Start", "1", "2", "3", "4", "5", "6", "Next"], still.scene);
  radios("head", ["1", "2", "3", "4", "5", "6"], scenery.quiet ? -1 : head);
  for (const [key, label] of Object.entries(STILLS)) {
    const link = Object.assign(document.createElement("a"), { href: `?still=${key}`, textContent: label });
    if (key === name) link.setAttribute("aria-current", "page");
    $("stills").append(link);
  }
  Object.assign(window, { still: { stage, trace, scenery, block, head, lead } });
}

start().catch((error: Error) => ($("caption").textContent = error.message));
