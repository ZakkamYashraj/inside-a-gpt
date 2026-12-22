/** The 2D view: everything on screen comes from one Trace. */
import { isStored, removeOld, type Asset } from "./assets";
import { ModelClient } from "./model";
import { fetchOk, loadSavedTrace } from "./saved";
import { readTheme } from "./theme";
import { CharTokenizer } from "./tokenizer";
import { attentionMatrix, attentionRow, nextCharacterProbabilities, top, visible, type Trace } from "./trace";
import { characterName, exactWeight, formatWeight, headTop, percent } from "./view/format";
import { Heatmap, type Cell } from "./view/heatmap";
import { describeHead } from "./view/pattern";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import "./style.css";

declare const __RUNTIME__: { bytes: number; compressed: number; sha256: string };
declare const __MODEL_COMPRESSED__: number;

const BASE = import.meta.env.BASE_URL;
const MAX_TOKENS = 256;
const STARTERS = ["To be, or not to b", "ROMEO:\nO, ", "First Citizen:\nBefore we "];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("text");
const loadButton = $<HTMLButtonElement>("load");
const zoomButton = $<HTMLButtonElement>("zoom");
const brighten = $<HTMLInputElement>("brighten");
const fullButton = $<HTMLButtonElement>("full");
const sentence = $("sentence");

let tokenizer: CharTokenizer;
let model: Asset & { sha256: string };
let runtime: Asset & { sha256: string };
let shown: Trace;
let characters: string[] = [];
let heatmap: Heatmap;
let selected: Cell = { row: 0, col: 0 };
let block = 0;
let head = 0;
let full = false;
let client: ModelClient | undefined;
let loading: Promise<ModelClient> | undefined;

const absolute = (url: string) => new URL(url, document.baseURI).href;
const status = (text: string) => ($("status").textContent = text);

function element(tag: string, text = "", className = ""): HTMLElement {
  const made = document.createElement(tag);
  made.textContent = text;
  made.className = className;
  return made;
}

/** A new run: rebuild the text and the bars, then look from the last character. */
function showTrace(trace: Trace, ms?: number): void {
  shown = trace;
  characters = Array.from(trace.text);
  $("source").textContent =
    trace.source === "saved"
      ? "Saved run from the real model (computed in advance with PyTorch)"
      : `Live run in your browser${ms === undefined ? "" : ` (${ms.toFixed(0)} ms)`}`;

  sentence.replaceChildren(
    ...characters.flatMap((c) => {
      const tile = element("span", visible(c), "ch");
      return c === "\n" ? [tile, element("br")] : [tile];
    }),
  );
  showNext(trace);

  const to = characters.length - 1;
  const row = attentionRow(trace, block, head, to);
  showMatrix();
  heatmap.select({ row: to, col: row.indexOf(Math.max(...row)) });
  showZoomControls();
}

function showNext(trace: Trace): void {
  const probabilities = nextCharacterProbabilities(trace);
  const best = top(probabilities, 10);
  const rest = Math.max(0, 1 - best.reduce((sum, b) => sum + b.p, 0));
  const bar = (label: string, p: number, className = "") => {
    const item = element("li", "", className);
    item.dataset.p = String(p);
    const track = element("span", "", "track");
    const fill = element("span", "", "fill");
    fill.style.width = `${p * 100}%`;
    track.append(fill);
    item.append(element("span", label, "label"), track, element("span", percent(p), "p"));
    return item;
  };
  $("next").replaceChildren(
    ...best.map((b) => bar(characterName(tokenizer.chars[b.id]), b.p)),
    bar("everything else", rest, "rest"),
  );
}

/** Draw the chosen block and head, and say what the colour scale is. */
function showMatrix(): void {
  const matrix = attentionMatrix(shown, block, head);
  const scaleTop = brighten.checked ? headTop(matrix, characters.length) : 1;
  heatmap.setData(matrix, characters, scaleTop);
  $("pattern").textContent = describeHead(matrix, characters);
  $("middle").textContent = brighten.checked ? formatWeight(scaleTop / 2) : "0.5";
  $("top").textContent = brighten.checked ? formatWeight(scaleTop) : "1";
  $("scale-note").textContent = brighten.checked
    ? `Scale changes with the head: full colour now means ${formatWeight(scaleTop)} or more, the largest weight in this head below the first row. Do not compare colours between heads.`
    : "Same scale, 0 to 1, for every block and head, so colours can be compared.";
}

/** The readout and the two highlighted characters. */
function showCell(cell: Cell): void {
  selected = cell;
  const { row, col } = cell;
  const blocked = col > row;
  const weight = attentionRow(shown, block, head, row)[col];
  const list = element("dl");
  const line = (term: string, value: string, className = "") =>
    list.append(element("dt", term), element("dd", value, className));
  line("Looking", `${characterName(characters[row])}, character ${row + 1}`, "from");
  line("Looks at", `${characterName(characters[col])}, character ${col + 1}`, "to");
  if (blocked) {
    line("Weight", "Blocked", "weight");
    line("", `Character ${col + 1} comes later, so character ${row + 1} cannot look at it.`);
  } else {
    line("Weight", full ? exactWeight(weight) : formatWeight(weight), "weight");
    line("", `${percent(weight)} of this character's attention`);
  }
  $("cell").replaceChildren(list);
  fullButton.hidden = blocked;

  const tiles = sentence.querySelectorAll<HTMLElement>(".ch");
  tiles.forEach((tile) => tile.classList.remove("looking", "looked"));
  tiles[row].classList.add("looking");
  tiles[col].classList.add("looked");
  // Keep the looked-at character in view inside the text box, without moving the page.
  const tile = tiles[col];
  if (tile.offsetTop < sentence.scrollTop || tile.offsetTop + tile.offsetHeight > sentence.scrollTop + sentence.clientHeight) {
    sentence.scrollTop = tile.offsetTop - sentence.clientHeight / 2;
  }
}

function showZoomControls(): void {
  zoomButton.hidden = !heatmap.canZoom;
  const tiny = heatmap.cellSize < 8;
  $("hint").textContent = tiny ? "The cells are small at this length. Zoom in to pick single ones, or use the arrow keys." : "";
}

function chooser(id: string, name: string, count: number, onChoose: (i: number) => void): void {
  for (let i = 0; i < count; i++) {
    const label = element("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = id;
    radio.checked = i === 0;
    radio.setAttribute("aria-label", `${name} ${i + 1}`);
    radio.addEventListener("change", () => {
      onChoose(i);
      showMatrix();
      showCell(selected);
    });
    label.append(radio, element("span", String(i + 1)));
    $(id).append(label);
  }
}

/** Download the model and runtime once, the first time they are wanted. */
function loadModel(otherUrl?: string): Promise<ModelClient> {
  loading ??= (async () => {
    // The checksum belongs to the published model; the test may load another file.
    const wanted = otherUrl ? { url: absolute(otherUrl), bytes: model.bytes } : model;
    loadButton.disabled = true;
    status("Loading the model…");
    const bar = $<HTMLProgressElement>("progress");
    const next = new ModelClient();
    try {
      await next.load(wanted, runtime, (done) => {
        bar.hidden = false;
        bar.value = done;
        status(`Loading model and runtime: ${done}%`);
      });
    } catch (error) {
      next.stop();
      throw error;
    } finally {
      bar.hidden = true;
    }
    status("Model ready.");
    loadButton.textContent = "Model loaded";
    $("size").textContent = "Try a starter:";
    return (client = next);
  })().catch((error: Error) => {
    loading = undefined; // allow another try
    loadButton.disabled = false;
    status(error.message);
    throw error;
  });
  return loading;
}

async function runText(text: string): Promise<{ trace: Trace; ms: number }> {
  const encoded = tokenizer.encode(text, MAX_TOKENS);
  if (!encoded.ok) throw new Error(encoded.message);
  const ready = client ?? (await loadModel());
  const { outputs, ms } = await ready.run(encoded.ids);
  return { trace: { source: "live", text, ids: encoded.ids, outputs }, ms };
}

// Run the newest text only: typing faster than the model must not queue old runs.
let busy = false;
async function refresh(): Promise<void> {
  const text = input.value;
  const encoded = tokenizer.encode(text, MAX_TOKENS);
  $("count").textContent = `${Array.from(text).length} / ${MAX_TOKENS} characters`;
  $("problem").textContent = encoded.ok || text === "" ? "" : `${encoded.message}\nThe results below are for the last text it could read.`;
  if (!encoded.ok || busy) return;
  busy = true;
  try {
    const { trace, ms } = await runText(text);
    showTrace(trace, ms);
  } catch (error) {
    status((error as Error).message);
    busy = false;
    return;
  }
  busy = false;
  if (input.value !== text) await refresh();
}

/** Say on the button whether pressing it downloads anything. */
async function describeDownload(): Promise<void> {
  await removeOld([model, runtime]);
  const missing =
    ((await isStored(model)) ? 0 : __MODEL_COMPRESSED__) + ((await isStored(runtime)) ? 0 : __RUNTIME__.compressed);
  if (loading) return;
  if (missing === 0) {
    loadButton.textContent = "Load model (saved on this device)";
    $("size").textContent = "Try a starter (the model is saved on this device):";
  } else {
    const size = `about ${Math.round(missing / 1e6)} MB compressed download`;
    loadButton.textContent = `Load model (${size})`;
    $("size").textContent = `Try a starter. Your first click (or typing) downloads the model, about ${Math.round(missing / 1e6)} MB:`;
  }
}

async function start(): Promise<void> {
  const [vocabulary, modelInfo, saved] = await Promise.all([
    fetchOk(`${BASE}tokenizer.json`).then((r) => r.json()),
    fetchOk(`${BASE}model/model.json`).then((r) => r.json()),
    loadSavedTrace(BASE),
    document.fonts.load('12px "Cue Mono"'), // the canvas cannot redraw itself when a font arrives
  ]);
  tokenizer = new CharTokenizer(vocabulary.chars);
  model = { url: absolute(`${BASE}model/${modelInfo.file}`), bytes: modelInfo.bytes, sha256: modelInfo.sha256 };
  runtime = { url: absolute(runtimeUrl), bytes: __RUNTIME__.bytes, sha256: __RUNTIME__.sha256 };

  // Beside the map when there is room, otherwise straight under it, where a tapping thumb can see it.
  const wide = matchMedia("(min-width: 56rem)");
  const placeReadout = () => (wide.matches ? document.querySelector(".side")!.prepend($("readout")) : $("under-map").append($("readout")));
  wide.addEventListener("change", placeReadout);
  placeReadout();

  heatmap = new Heatmap($("map"), readTheme(), showCell);
  const [blocks, heads] = saved.outputs.attention.shape;
  chooser("block", "Block", blocks, (i) => (block = i));
  chooser("head", "Head", heads, (i) => (head = i));
  await describeDownload();
  showTrace(saved);
  input.placeholder = saved.text;
  for (const text of STARTERS) {
    const button = element("button", text.replaceAll("\n", "↵ "));
    button.addEventListener("click", () => {
      input.value = text;
      void refresh();
    });
    $("starters").append(button);
  }
  fullButton.addEventListener("click", () => {
    full = !full;
    fullButton.setAttribute("aria-pressed", String(full));
    fullButton.textContent = full ? "Show 3 decimals" : "Show full value";
    showCell(selected);
  });

  input.addEventListener("input", () => void refresh());
  loadButton.addEventListener("click", () => void loadModel().then(refresh, () => {}));
  brighten.addEventListener("change", showMatrix);
  zoomButton.addEventListener("click", () => {
    const zoomed = zoomButton.getAttribute("aria-pressed") !== "true";
    zoomButton.setAttribute("aria-pressed", String(zoomed));
    zoomButton.textContent = zoomed ? "Show the whole map" : "Zoom in";
    heatmap.setZoom(zoomed);
    showZoomControls();
  });
  addEventListener("resize", showZoomControls);
  input.disabled = false;
  loadButton.disabled = false;

  // Used by the automated browser test.
  Object.assign(window, {
    insideGpt: {
      load: loadModel,
      run: runText,
      shown: () => shown,
      cellCentre: (row: number, col: number) => heatmap.cellCentre({ row, col }),
    },
  });
}

start().catch((error: Error) => status(error.message));
