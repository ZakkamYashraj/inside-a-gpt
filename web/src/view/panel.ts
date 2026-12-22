/** The front of the stage: the last character's strip, the scale it is drawn on, and how its vector has grown. */
import { drawStrip } from "./strip";

export interface PanelState {
  /** Whose strip it is, in words. */
  name: string;
  /** Averages now, and before a change if both should show. Without `top` there is nothing to draw yet. */
  values: number[];
  before?: number[];
  /** The value drawn at full height, and the one used before it last changed. */
  top?: number;
  was?: number;
  /** While the scale is changing, the value it is changing to. */
  to?: number;
  /** The block that changed the scale, and whether it is that block's turn now. */
  changedIn?: number;
  changing?: boolean;
  /** Changing at this moment. While playing, only this gets a tag, and a text here replaces the usual words. */
  fresh?: boolean | string;
  /** The vector's real length on entry and after each block. Only the first `reached` + 1 have happened. */
  lengths: number[];
  reached: number;
  /** During a block: its length partway, and how far the next column has grown. */
  halfway?: number;
  grown?: number;
}

const two = (v: number) => Number(v.toPrecision(2)).toString();
const make = (tag: string, className: string, text = "") => Object.assign(document.createElement(tag), { className, textContent: text });

/** `playing` leaves out everything technical, because it goes by too fast to read. */
export function drawPanel(root: HTMLElement, state: PanelState, playing = false): void {
  const { fresh, name, values, before, top, was, to = top, changedIn, changing, lengths, reached, halfway, grown = 0 } = state;
  if (!root.firstChild) {
    root.innerHTML = `<div class="who"><p class="name"></p><p class="scale"></p></div>
      <svg class="strip" role="img"></svg>
      <div class="growth"><p class="size"></p><ol></ol></div>`;
    root.querySelector("ol")!.append(...lengths.map((_, i) => {
      const column = make("li", "");
      column.append(make("span", "value"), make("span", "column"), make("span", "step", i ? String(i) : "Start"));
      return column;
    }));
  }
  const $ = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  $(".name").textContent = playing ? name : `${name}: 48 averages of 8 numbers`;
  const scale = $<HTMLElement>(".scale");
  scale.classList.toggle("changing", top !== undefined && !!(playing ? fresh : changing));
  scale.textContent = top === undefined ? "" : playing ? (fresh ? (fresh === true ? "New scale" : fresh) : "") : changing ? `New scale: full bar ${two(was!)} → ${two(to!)}` : `Full bar = ${two(top)}${was === undefined ? "" : ` (was ${two(was)} before block ${changedIn})`}`;
  const svg = $<SVGSVGElement>(".strip");
  svg.setAttribute("aria-label", top === undefined ? "No numbers yet" : `${values.length} averages, largest bar ${two(top)}`);
  if (top === undefined) svg.replaceChildren();
  else drawStrip(svg, values, top, before);

  const tallest = Math.max(...lengths);
  const now = halfway === undefined ? lengths[reached].toFixed(1) : `${lengths[reached].toFixed(1)} → ${halfway.toFixed(1)}${grown === 1 ? ` → ${lengths[reached + 1].toFixed(1)}` : ""}`;
  $(".size").textContent = top === undefined ? "Overall size" : `Overall size: ${now}`;
  root.querySelectorAll<HTMLElement>("li").forEach((column, i) => {
    const next = i === reached + 1 && halfway !== undefined;
    const shown = top !== undefined && (i <= reached || next);
    const height = !shown ? 0 : next ? halfway! + (lengths[i] - halfway!) * grown : lengths[i];
    column.classList.toggle("now", shown && (halfway === undefined ? i === reached : next));
    column.querySelector<HTMLElement>(".column")!.style.setProperty("--share", String(height / tallest));
    // Only real lengths are written, never one from the middle of the movement.
    column.querySelector(".value")!.textContent = shown && (!next || grown === 1) ? lengths[i].toFixed(1) : "";
  });
}
