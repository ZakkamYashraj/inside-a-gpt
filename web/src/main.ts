/** The page. Both views draw from one Trace and share one selection. */
import { isStored, removeOld, type Asset } from "./assets";
import { ModelClient } from "./model";
import { fetchOk, loadSavedTrace } from "./saved";
import { HEAD_COLOURS, tooFaint } from "./scene/colours";
import { chooseBeams, MOST_CHARACTERS } from "./scene/layout";
import type { Stage } from "./scene/stage"; // only the type: the code is loaded when 3D is wanted
import { readTheme, type Theme } from "./theme";
import { CharTokenizer } from "./tokenizer";
import { attentionMatrix, attentionRow, nextCharacterProbabilities, top, visible, type Trace } from "./trace";
import { describeCharacter } from "./view/character";
import { characterName, exactWeight, formatWeight, headTop, heatColour, parseHex, percent } from "./view/format";
import { Heatmap, type Cell } from "./view/heatmap";
import { describeHead } from "./view/pattern";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import "./style.css";

declare const __RUNTIME__: { bytes: number; compressed: number; sha256: string };
declare const __MODEL_COMPRESSED__: number;

const BASE = import.meta.env.BASE_URL;
const MAX_TOKENS = 256;
/** Both open on the saved run, and were chosen by looking at its weights. */
const OPENING = { block: 4, head: 0 };
const TRY_NEXT = { block: 0, head: 0 };
const PLAY_MS = 1100;
const STARTERS = ["To be, or not to b", "ROMEO:\nO, ", "First Citizen:\nBefore we "];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("text");
const loadButton = $<HTMLButtonElement>("load");
const zoomButton = $<HTMLButtonElement>("zoom");
const brighten = $<HTMLInputElement>("brighten");
const oneColour = $<HTMLInputElement>("one-colour");
const fullButton = $<HTMLButtonElement>("full");
const sentence = $("sentence");

let tokenizer: CharTokenizer;
let model: Asset & { sha256: string };
let runtime: Asset & { sha256: string };
let shown: Trace;
let characters: string[] = [];
let heatmap: Heatmap;
let selected: Cell = { row: 0, col: 0 };
let { block, head } = OPENING;
let full = false;

let theme: Theme;
let stage: Stage | undefined;
let stageLoading = false;
let stageProblem = "";
let wants3D = false;
/** Set by pointing or by the arrow keys, so the opening shot has no outline. */
let outlined = false;
let allBeams = false;
let playing = 0;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 47.99rem), (pointer: coarse) and (max-height: 32rem)");
const wide = matchMedia("(min-width: 56rem)");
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

  stopPlaying();
  showMatrix();
  updateView();
  lookFrom(characters.length - 1);
  showZoomControls();
}

/** Make one character do the looking, starting with what it looks at most. */
function lookFrom(row: number): void {
  const from = Math.min(characters.length - 1, Math.max(0, row));
  const weights = attentionRow(shown, block, head, from);
  outlined = false;
  heatmap.select({ row: from, col: weights.indexOf(Math.max(...weights)) });
}

function pointAt(to: number): void {
  outlined = true;
  heatmap.select({ row: selected.row, col: to });
}

const is3D = () => $("main").dataset.view === "3d";
const colourNow = () => (oneColour.checked ? parseHex(theme.tungsten) : HEAD_COLOURS[head]);
const scaleTopNow = () => (brighten.checked ? headTop(attentionMatrix(shown, block, head), characters.length) : 1);

/** Show the view that was asked for, if this text and this browser allow it. */
function updateView(): void {
  const long = characters.length > MOST_CHARACTERS;
  const next = wants3D && !long && !stageProblem ? "3d" : "2d";
  const changed = $("main").dataset.view !== next;
  $("main").dataset.view = next;
  const [flat, deep] = document.querySelectorAll<HTMLInputElement>('input[name="view"]');
  flat.checked = next === "2d";
  deep.checked = next === "3d";
  deep.disabled = long || !!stageProblem;
  $("view-note").textContent =
    stageProblem || (long ? `The 3D stage holds up to ${MOST_CHARACTERS} characters, so this text is shown in 2D. Nothing was cut.` : "");
  placeDetails();
  if (next === "2d") {
    stopPlaying();
    if (changed) heatmap.reappear();
  } else if (stage) stage.setTrace(shown);
  else void loadStage();
}

/** Beside the map or under the stage when there is room, otherwise where a tapping thumb can see it. */
function placeDetails(): void {
  const readout = $("readout");
  if (wide.matches) document.querySelector(".side")!.prepend(readout);
  else $(is3D() ? "under-stage" : "under-map").append(readout);
  if (is3D()) $("caption").prepend($("character"));
  else readout.prepend($("character"));
}

async function loadStage(): Promise<void> {
  if (stageLoading) return;
  stageLoading = true;
  $("view-note").textContent = "Setting the stage…";
  const fail = (message: string) => {
    stageProblem = message;
    stage = undefined;
    $("stage").replaceChildren();
    updateView();
    showCell(selected);
  };
  try {
    await Promise.all([document.fonts.load(`700 20px ${theme.value}`), document.fonts.load(`800 20px ${theme.heading}`)]);
    const { Stage } = await import("./scene/stage");
    stage = new Stage($("stage"), theme, {
      onPoint: (to) => {
        stopPlaying();
        pointAt(to);
      },
      onSelect: (from) => {
        stopPlaying();
        lookFrom(from);
      },
      onHead: (i) => pick("head", i),
      onLost: () => fail("The 3D stage stopped working, so this is the 2D view. Reload the page to try 3D again."),
    });
  } catch {
    return fail("The 3D stage could not start in this browser, so this is the 2D view.");
  } finally {
    stageLoading = false;
  }
  stage.setCalm(still.matches);
  updateView();
  showCell(selected);
  raiseCurtain(stage);
}

/** The opening, once per visit. */
function raiseCurtain(on: Stage): void {
  const key = "inside-a-gpt:opened";
  try {
    if (still.matches || !is3D() || sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "yes");
  } catch {
    return; // storage is blocked, so there is no way to show it only once
  }
  on.openCurtain();
  const skip = $("skip");
  skip.hidden = false;
  const end = () => {
    on.skipCurtain();
    skip.hidden = true;
    removeEventListener("keydown", end);
    skip.removeEventListener("click", end);
  };
  addEventListener("keydown", end);
  skip.addEventListener("click", end);
  const watch = () => (on.opening ? requestAnimationFrame(watch) : end());
  watch();
}

function showStage(): void {
  if (!stage || !is3D()) return;
  const { row: from, col: to } = selected;
  stage.show({ block, head, from, to, outlined, allBeams, top: scaleTopNow(), oneColour: oneColour.checked });
  $("main").style.setProperty("--head", `rgb(${colourNow()})`);

  const { beams, hidden, hiddenShare } = chooseBeams(attentionRow(shown, block, head, from), from, allBeams ? Infinity : undefined);
  const faint = beams.filter((b) => isFaint(b.weight)).length;
  const count = (n: number) => `${n} beam${n === 1 ? "" : "s"}`;
  $("beams").textContent = [
    hidden ? `Showing the ${beams.length} strongest beams.` : `Showing ${beams.length === 1 ? "the only beam" : `all ${beams.length} beams`}.`,
    hidden ? `${count(hidden)} hidden, carrying ${percent(hiddenShare)} of the weight.` : "",
    faint ? `${faint} of the ${count(beams.length)} shown ${faint === 1 ? "is" : "are"} too faint to see. Point at ${faint === 1 ? "its character" : "the characters"}, or press ↓, for exact values.` : "",
  ].join(" ");
  $("all").hidden = !hidden && !allBeams;
}

const isFaint = (weight: number) => tooFaint(heatColour(weight, scaleTopNow(), parseHex(theme.stage), colourNow()));

/** Walk through the text, one character at a time. */
function play(): void {
  const last = characters.length - 1;
  stage?.setPaused(false);
  const next = () => {
    lookFrom(selected.row + 1);
    if (selected.row >= last) stopPlaying();
    else playing = window.setTimeout(next, PLAY_MS);
  };
  if (selected.row >= last) lookFrom(0);
  playing = window.setTimeout(next, PLAY_MS);
  showPlaying();
}

function stopPlaying(freeze = false): void {
  clearTimeout(playing);
  playing = 0;
  stage?.setPaused(freeze);
  showPlaying();
}

function showPlaying(): void {
  $("play").textContent = playing ? "Pause" : "Play";
  $("play").setAttribute("aria-pressed", String(!!playing));
}

/** Choose a block or head from anywhere, keeping its buttons in step. */
function pick(name: "block" | "head", i: number): void {
  document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)[i].checked = true;
  if (name === "block") block = i;
  else head = i;
  showMatrix();
  showCell(selected);
}

function step(by: number): void {
  stopPlaying();
  lookFrom(selected.row + by);
}

/** Up and down go through every beam from the selected character, strongest first. */
function stepBeam(by: number): void {
  stopPlaying();
  const { beams } = chooseBeams(attentionRow(shown, block, head, selected.row), selected.row, Infinity);
  const at = beams.findIndex((b) => b.to === selected.col);
  // The first press outlines the beam already in the readout.
  pointAt(beams[outlined ? Math.min(beams.length - 1, Math.max(0, at + by)) : Math.max(0, at)].to);
}

function listenToStage(): void {
  const TURN = 0.15;
  const click = (id: string, act: () => void) => $(id).addEventListener("click", act);
  click("previous", () => step(-1));
  click("following", () => step(1));
  click("play", () => (playing ? stopPlaying(true) : play()));
  click("turn-left", () => stage?.orbit(-TURN, 0));
  click("turn-right", () => stage?.orbit(TURN, 0));
  click("zoom-in", () => stage?.zoomBy(1.4));
  click("zoom-out", () => stage?.zoomBy(1 / 1.4));
  click("reset", () => stage?.resetView());
  click("all", () => {
    allBeams = !allBeams;
    $("all").setAttribute("aria-pressed", String(allBeams));
    $("all").textContent = allBeams ? "Show the strongest only" : "Show all beams";
    showCell(selected);
  });
  oneColour.addEventListener("change", () => showCell(selected));
  still.addEventListener("change", () => stage?.setCalm(still.matches));
  document.addEventListener("visibilitychange", () => document.hidden && playing && stopPlaying(true));

  $("stage").addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !stage) return;
    const keys: Record<string, () => void> = e.shiftKey
      ? {
          ArrowLeft: () => stage!.orbit(-TURN, 0),
          ArrowRight: () => stage!.orbit(TURN, 0),
          ArrowUp: () => stage!.orbit(0, TURN / 2),
          ArrowDown: () => stage!.orbit(0, -TURN / 2),
          "+": () => stage!.zoomBy(1.4),
        }
      : {
          ArrowLeft: () => step(-1),
          ArrowRight: () => step(1),
          ArrowUp: () => stepBeam(-1),
          ArrowDown: () => stepBeam(1),
          Home: () => step(-Infinity),
          End: () => step(Infinity),
          "+": () => stage!.zoomBy(1.4),
          "=": () => stage!.zoomBy(1.4),
          "-": () => stage!.zoomBy(1 / 1.4),
          "0": () => stage!.resetView(),
          " ": () => (playing ? stopPlaying(true) : play()),
        };
    const act = keys[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });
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
  const scaleTop = scaleTopNow();
  heatmap.setData(matrix, characters, scaleTop);
  $("pattern").textContent = describeHead(matrix, characters);
  const suggest = $("try");
  suggest.hidden = shown.source !== "saved" || (block === TRY_NEXT.block && head === TRY_NEXT.head);
  suggest.textContent = `Try next: block ${TRY_NEXT.block + 1}, head ${TRY_NEXT.head + 1}`;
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
  const weights = attentionRow(shown, block, head, row);
  const weight = weights[col];
  $("character").textContent = describeCharacter(weights, row, characters);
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
    if (is3D()) {
      const drawn = chooseBeams(weights, row, allBeams ? Infinity : undefined).beams.some((b) => b.to === col);
      if (!drawn) line("", "This beam is hidden. Only its outline is drawn.", "beam-note");
      else if (isFaint(weight)) line("", "This beam is drawn, but too faint to see.", "beam-note");
    }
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
  showStage();
}

function showZoomControls(): void {
  zoomButton.hidden = !heatmap.canZoom;
  const tiny = heatmap.cellSize < 8;
  $("hint").textContent = tiny ? "The cells are small at this length. Zoom in to pick single ones, or use the arrow keys." : "";
}

/** A row of radio buttons. */
function chooser(id: string, names: string[], labels: string[], chosen: number, onChoose: (i: number) => void): void {
  for (let i = 0; i < names.length; i++) {
    const label = element("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = id;
    radio.checked = i === chosen;
    radio.setAttribute("aria-label", names[i]);
    radio.addEventListener("change", () => onChoose(i));
    label.append(radio, element("span", labels[i]));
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

  wide.addEventListener("change", placeDetails);
  theme = readTheme();
  heatmap = new Heatmap($("map"), theme, showCell);
  const [blocks, heads] = saved.outputs.attention.shape;
  const numbers = (count: number) => Array.from({ length: count }, (_, i) => String(i + 1));
  chooser("view", ["2D view", "3D view"], ["2D", "3D"], 0, (i) => {
    wants3D = i === 1;
    updateView();
    showCell(selected);
  });
  chooser("block", numbers(blocks).map((n) => `Block ${n}`), numbers(blocks), block, (i) => pick("block", i));
  chooser("head", numbers(heads).map((n) => `Head ${n}`), numbers(heads), head, (i) => pick("head", i));
  $("try").addEventListener("click", () => {
    pick("block", TRY_NEXT.block);
    pick("head", TRY_NEXT.head);
  });
  listenToStage();
  wants3D = !still.matches && !phone.matches;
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
  brighten.addEventListener("change", () => {
    showMatrix();
    showCell(selected);
  });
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
      stage: () => stage,
      cellCentre: (row: number, col: number) => heatmap.cellCentre({ row, col }),
    },
  });
}

start().catch((error: Error) => status(error.message));
