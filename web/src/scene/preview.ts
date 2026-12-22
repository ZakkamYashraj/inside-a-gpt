/** Preview only, not part of the published site: the new page layout, shared by the stills and the motion test. */
import { loadSavedTrace } from "../saved";
import { readTheme } from "../theme";
import { attentionMatrix, attentionRow, type Trace } from "../trace";
import { describeCharacter } from "../view/character";
import { describeHead } from "../view/pattern";
import { drawPanel, type PanelState } from "../view/panel";
import { chooseHead, FAINT, halfwayOf, leadOf, lengthOf, vectorOf } from "./show";
import { Stage, type Scenery } from "./stage";
import "../style.css";
import "../show.css";

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const make = (tag: string, text: string, more: object = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });

const PAGE = `
  <header class="masthead">
    <h1>Inside a GPT</h1>
    <p>A small model trained on Shakespeare reads your text and predicts the <strong>next character</strong>.</p>
    <fieldset class="choice" id="view"><legend>View</legend></fieldset>
  </header>
  <section aria-label="Your text">
    <div class="composer">
      <label for="text">Your text</label>
      <textarea id="text" rows="1" spellcheck="false" autocapitalize="off"></textarea>
      <button id="load">Load model (24 MB)</button>
    </div>
    <div class="starters"><span>Try a starter:</span><span id="starters"></span><span id="source">Saved run from the real model</span></div>
  </section>
  <main data-view="3d">
    <div class="stage-frame">
      <div class="surtitle"><span id="act"></span><strong id="caption"></strong></div>
      <div class="picture"><div id="stage" tabindex="0" role="img" aria-labelledby="caption"></div><div id="choices"></div><div id="sizes" aria-hidden="true"></div></div>
      <div class="front"><div id="panel"></div><p id="note"></p></div>
    </div>
    <div class="bar-row playback">
      <button id="play">Pause</button>
      <button id="skip">Skip to the bars</button>
      <button class="quiet" id="back">← Step</button>
      <button class="quiet" id="forward">Step →</button>
      <button class="quiet" id="replay">Replay</button>
      <fieldset class="choice" id="scenes"><legend>Scene</legend></fieldset>
      <fieldset class="choice" id="head"><legend>Head</legend></fieldset>
    </div>
    <div class="cue-card caption">
      <div><p id="character"></p><p id="pattern"></p></div>
      <button id="brighten" hidden></button>
      <button id="finish" hidden>Finish this word</button>
    </div>
    <details><summary>Controls and legend</summary></details>
  </main>`;

function radios(id: string, labels: string[]): void {
  for (const text of labels) {
    const label = document.createElement("label");
    label.append(make("input", "", { type: "radio", name: id, ariaLabel: `${id} ${text}` }), make("span", text));
    $(id).append(label);
  }
}
export function choose(id: string, i: number): void {
  document.querySelectorAll<HTMLInputElement>(`#${id} input`).forEach((radio, k) => (radio.checked = k === i));
}

export async function openPreview(): Promise<{ saved: Trace; chars: string[]; stage: Stage }> {
  document.body.insertAdjacentHTML("afterbegin", PAGE);
  radios("view", ["2D", "3D"]);
  radios("scenes", ["Start", "1", "2", "3", "4", "5", "6", "Next"]);
  radios("head", ["1", "2", "3", "4", "5", "6"]);
  choose("view", 1);
  for (const text of ["To be, or not to b", "ROMEO:↵ O, ", "First Citizen:↵ Before we "]) $("starters").append(make("button", text));
  const theme = readTheme();
  const fonts = [`700 20px ${theme.value}`, `600 20px ${theme.value}`, ...[500, 700, 800].map((weight) => `${weight} 20px ${theme.heading}`)];
  const base = import.meta.env.BASE_URL;
  const [saved, chars] = await Promise.all([
    loadSavedTrace(base),
    fetch(`${base}tokenizer.json`).then((r) => r.json()).then((v) => v.chars as string[]),
    ...fonts.map((f) => document.fonts.load(f)),
  ]);
  const nothing = () => {};
  const stage = new Stage($("stage"), theme, { onPoint: nothing, onSelect: nothing, onHead: nothing, onLost: nothing });
  stage.setCalm(true);
  return { saved, chars, stage };
}

/** The words around the picture. */
export function say({ act, caption, notes, panel }: { act: string; caption: string; notes: string[]; panel: PanelState }): void {
  $("act").textContent = act;
  $("caption").textContent = caption;
  if ($("note").textContent !== notes.join("")) $("note").replaceChildren(...notes.map((t) => make("span", t)));
  drawPanel($("panel"), panel);
}

/** The lead's sentence with the head's habit below it, and the offer to brighten. */
export function describe(trace: Trace, block: number): void {
  const { head, strongest } = chooseHead(trace, block);
  const lead = leadOf(trace);
  const text = Array.from(trace.text);
  $("character").textContent = describeCharacter(attentionRow(trace, block, head, lead), lead, text);
  $("pattern").textContent = describeHead(attentionMatrix(trace, block, head), text);
  $("brighten").hidden = strongest[head] >= FAINT;
  $("brighten").textContent = `Brighten faint heads (×${(1 / strongest[head]).toFixed(1)})`;
  choose("head", head);
}

/** Begin a scene. The last character looks, and every drawn beam is at its true strength. */
export function begin(stage: Stage, trace: Trace, scenery: Scenery, block: number): void {
  const { head } = chooseHead(trace, block);
  const lead = leadOf(trace);
  stage.setTrace(trace, scenery);
  stage.show({ block, head, from: lead, to: lead, outlined: false, allBeams: true, top: 1, oneColour: false });
}

/** Under each front-row character in the close-up: its own size before and after its update. */
export function showSizes(stage: Stage, trace: Trace, block: number, shown: boolean): void {
  const holder = $("sizes");
  if (!shown) return holder.replaceChildren();
  const width = holder.clientWidth;
  const labels = trace.ids.flatMap((_, i) => {
    const feet = stage.feetOf(i);
    if (i < trace.ids.length - stage.closeUp || feet.x < 0 || feet.x > width) return [];
    const label = make("span", `${lengthOf(halfwayOf(trace, block, i)).toFixed(1)}→${lengthOf(vectorOf(trace, block + 1, i)).toFixed(1)}`);
    Object.assign(label.style, { left: `${feet.x}px`, top: `${feet.y}px`, fontSize: `${Math.min(15, feet.width / 6.4)}px` });
    return [label];
  });
  holder.replaceChildren(...labels);
}
