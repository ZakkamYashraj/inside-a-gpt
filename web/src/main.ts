/** The page. The show, the 3D stage and the 2D map all draw from one Trace. */
import { isStored, removeOld, type Asset } from "./assets";
import { ModelClient, WorkerError } from "./model";
import { Player } from "./player";
import { arrange, fitKeyboard, listenToMenu, restOnLines, showWholeLines, turn as turnPhone } from "./phone";
import { fetchOk, loadSavedPick, loadSavedTrace } from "./saved";
import { HEAD_COLOURS, tooFaint } from "./scene/colours";
import { chooseBeams, LONGEST_ROW, MOST_CHARACTERS, PHONE_ROW, splitRows } from "./scene/layout";
import { flight, joined, momentAt, MOST_READ, prepare, repeat, sceneTime, type Moment, type Prepared, type Program } from "./scene/motion";
import { actCaption, FAINT, lengthOf, halfwayOf, shortPercent, vectorOf } from "./scene/show";
import type { Stage } from "./scene/stage"; // only the type: the code is loaded when 3D is wanted
import { readTheme, type Theme } from "./theme";
import { STOPS, stopTimes, tourMinutes } from "./tour";
import { CharTokenizer } from "./tokenizer";
import { attentionMatrix, attentionRow, visible, type Trace } from "./trace";
import { describeCharacter } from "./view/character";
import { characterName, exactWeight, formatWeight, headTop, heatColour, parseHex, percent } from "./view/format";
import { Heatmap, type Cell } from "./view/heatmap";
import { drawPanel } from "./view/panel";
import { describeHead } from "./view/pattern";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import "./style.css";
import "./phone.css";

declare const __RUNTIME__: { bytes: number; compressed: number; sha256: string };
declare const __MODEL_COMPRESSED__: number;

const BASE = import.meta.env.BASE_URL;
const STARTERS = ["To be, or not to b", "ROMEO:\nO, ", "First Citizen:\nBefore we "];
/** "Finish this word" gives up after this many characters. */
const LONGEST_WORD = 16;
/** From here on the page says how many places the 3D stage has left. */
const NEARLY_FULL = 60;
const BLOCKS = 6;
/** Remembers that the show has played by itself, which it does once per visit. */
const PLAYED = "inside-a-gpt:played";
/** With nothing arriving for this long, the page says so and offers to try again. */
const STALLED_MS = 30_000;
/** Other parts of the page that announce themselves. They keep quiet while the tour speaks. */
const ANNOUNCED = ["character", "cell", "status", "view-note"];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("text");
const loadButton = $<HTMLButtonElement>("load");
const zoomButton = $<HTMLButtonElement>("zoom");
const brighten = $<HTMLInputElement>("brighten");
const oneColour = $<HTMLInputElement>("one-colour");
const fullButton = $<HTMLButtonElement>("full");
const sentence = $("sentence");
const menu = $<HTMLDialogElement>("menu");

let tokenizer: CharTokenizer;
let model: Asset & { sha256: string };
let runtime: Asset & { sha256: string };
/** The text on stage, and what the show draws from it. */
let now: Prepared;
let saved: Trace;
let heatmap: Heatmap;
let player: Player;
let moment: Moment;

/** Set while the visitor looks around for themselves instead of following the show. */
let own: { block: number; head: number } | undefined;
let selected: Cell = { row: 0, col: 0 };
/** Set by pointing or by the arrow keys. */
let outlined = false;
let allBeams = false;
let full = false;
/** The bars of this text have been shown, so the page no longer has to keep them back. */
let revealed = false;

let theme: Theme;
let stage: Stage | undefined;
let stageLoading = false;
let stageProblem = "";
/** 3D ran too slowly on this phone, so the page went over to 2D. Not again once the visitor has chosen 3D. */
let wentFlat = false;
let insisted = false;
let wants3D = false;
let onScreen = false;
/** The run whose characters are on stage. */
let cast: Prepared | undefined;

/** A pick is being worked out. Anything that changes the text ends it. */
let picking = false;
let turn = 0;
let finishing: { made: number } | undefined;
let progress = 0;
/** What the next use of the model costs, in words. Empty once it is loaded. */
let download = "";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 47.99rem), (pointer: coarse) and (max-height: 32rem)");
const wide = matchMedia("(min-width: 56rem)");
/** Held upright, a phone has a stage of its own shape. */
const upright = matchMedia("(max-width: 47.99rem) and (orientation: portrait)");
/** What the next use of the model downloads, in compressed bytes. */
let missing = 0;
/** On a phone: a text that has been typed but not read by the model. There are no values to show for it. */
let draft: { chars: string[]; rows: number[] } | undefined;
/** Where the numbers on the page come from. */
let origin = "";
/** Run was tapped, so the text plays as soon as it has been read. */
let playNext = false;
let client: ModelClient | undefined;
let loading: Promise<ModelClient> | undefined;
/** The one downloading now. One that has been given up on has nothing more to say. */
let loader: ModelClient | undefined;

/** The guided tour, while it is on: its stop, and what to put back afterwards. */
let tour: { at: number; was?: Prepared; wants3D: boolean; scroll: number } | undefined;
/** The show is playing by itself, for the first time this visit. */
let firstShow = false;

const absolute = (url: string) => new URL(url, document.baseURI).href;
const status = (text: string) => write("status", text);
/** Leaves the page alone when nothing changed, so the show does not redo it on every frame. */
function write(id: string, text: string): void {
  const node = $(id);
  if (node.textContent !== text) node.textContent = text;
}

function element(tag: string, text = "", className = ""): HTMLElement {
  const made = document.createElement(tag);
  made.textContent = text;
  made.className = className;
  return made;
}

const is3D = () => $("main").dataset.view === "3d";
const lead = () => now.lead;
/** Someone has the text box of a phone, and so the keyboard is up. */
const typing = () => phone.matches && document.activeElement === input;
const across = () => (!phone.matches ? LONGEST_ROW : upright.matches ? PHONE_ROW.upright : PHONE_ROW.sideways);
/** A run, laid out for this screen. */
const staged = (trace: Trace) => prepare(trace, tokenizer.chars, across());

/** Wait for these fonts. One that cannot be fetched is done without: every one has a stand-in. */
const fonts = (...wanted: string[]) => Promise.allSettled(wanted.map((font) => document.fonts.load(font)));

// ---- A new text ----------------------------------------------------------------------------------

/** A text as page elements, one for each character. */
const tilesOf = (chars: string[]) =>
  chars.flatMap((c) => {
    const tile = element("span", visible(c), "ch");
    return c === "\n" ? [tile, element("br")] : [tile];
  });

/** Put a run on the page, and say where its show starts. */
function perform(program: Program, t: number, play: boolean, ms?: number): void {
  now = program.now;
  own = undefined;
  revealed = false;
  draft = undefined;
  forget();
  origin = now.trace.source === "saved" ? "Saved run from the real model" : `Live run in your browser${ms === undefined ? "" : ` (${ms.toFixed(0)} ms)`}`;
  write("source", origin);
  sentence.replaceChildren(...tilesOf(now.chars));
  $("cast").replaceChildren(...tilesOf(now.chars));
  showNext();
  choices();
  updateView();
  player.load(program, t, play);
}

/** The character looking, back to the last one, and nothing pointed at. */
function forget(): void {
  outlined = false;
  selected = { row: -1, col: -1 };
}

/** A typed text, or a starter. It keeps its place in the show, or rests at the bars. */
function showTrace(trace: Trace, ms?: number): void {
  const program = flight(staged(trace));
  if (playNext) {
    playNext = false;
    stage?.resetView();
    stage?.rehearse();
    return perform(program, 0, true, ms);
  }
  const resting = player.program?.kind === "flight" && !player.playing && player.t > 0 && player.t < player.program.length;
  perform(program, resting ? player.t : program.length, false, ms);
}

/** Stop whatever is being worked out: a pick, or the rest of a word. */
function interrupt(): void {
  turn++;
  picking = false;
  finishing = undefined;
}

// ---- Drawing -------------------------------------------------------------------------------------

const seen = () => own ?? (moment.block !== undefined && moment.head !== undefined ? { block: moment.block, head: moment.head } : undefined);
/** Something can be pointed at: beams have arrived, and they are not about to go. */
const looking = () => !!own || (moment.looking && !player.playing);
const colourNow = (head: number) => (oneColour.checked ? parseHex(theme.tungsten) : HEAD_COLOURS[head]);
/** The weight that gets full colour. On stage it is worked out for the character looking, on the map for the whole head. */
function scaleTop({ block, head }: { block: number; head: number }): number {
  if (!brighten.checked) return 1;
  if (is3D()) return Math.max(...attentionRow(now.trace, block, head, selected.row));
  return headTop(attentionMatrix(now.trace, block, head), now.chars.length);
}

/** Everything on the page that depends on the time in the show or on what is selected. */
function draw(): void {
  if (draft) return drawDraft();
  const { program, playing } = player;
  // On the map nothing travels, so a block's picture is there at once.
  const beat = program.beats.find((b) => player.t <= b.end + 1e-9)!;
  moment = momentAt(program, !is3D() && beat.part === "block" ? beat.end : player.t, still.matches);
  if (own) moment = { ...momentAt(flight(now), sceneTime(flight(now), own.block + 1), still.matches), ...own };
  revealed ||= moment.ready;

  const at = seen();
  if (selected.row < 0 || (!own && selected.row !== lead())) selected = { row: lead(), col: -1 };
  if (selected.col < 0) {
    const weights = at && attentionRow(now.trace, at.block, at.head, selected.row);
    selected.col = weights ? weights.indexOf(Math.max(...weights)) : selected.row;
  }

  showWords(at);
  showTour();
  showButtons();
  showKeys();
  showChip(at);
  // On a phone these are in the menu, so they need no work while it is closed.
  if (!phone.matches || !is3D() || menu.open) {
    drawPanel($("panel"), moment.panel, playing);
    showReadout(at);
  }
  if (is3D()) drawStage(at);
  else drawFlat(at);
  if (!own && selected.col >= 0 && !outlined) selected = { row: selected.row, col: -1 };
}

/** Typed on a phone, and not read by the model yet: plain characters, and no value anywhere. */
function drawDraft(): void {
  const { chars, rows } = draft!;
  write("act", "Your text");
  write("source", "");
  write("caption", loading ? "Loading the model, then your text plays" : "Tap Run to see how the model reads it");
  write("chip", "");
  write("play", "Play");
  $("finish").hidden = $("choices").hidden = true;
  $("sizes").replaceChildren();
  if (!is3D()) {
    $("flat").dataset.mode = "cast";
    return placeNext(false);
  }
  if (!stage) return;
  if (staging !== draft) {
    stage.setText(chars, rows, across());
    staging = draft;
    cast = undefined;
  }
  fitWords();
  stage.perform(
    { set: { act: 1, change: 1 }, camera: { at: { turn: 0, lift: 0.12, frame: "whole" }, move: 1 }, strips: { each: chars.map(() => [0]), top: 1 }, lamps: 0, numbers: 0, quiet: true },
    { block: 0, head: 0, from: chars.length - 1, to: chars.length - 1, outlined: false, allBeams: false, top: 1, oneColour: oneColour.checked },
  );
}
/** The draft that is on stage. */
let staging: typeof draft;

/** Back from a draft to the run the page last showed. */
function dropDraft(): void {
  if (!draft) return;
  draft = undefined;
  write("source", origin);
  $("cast").replaceChildren(...tilesOf(now.chars));
  updateView();
}

/** On a phone the words lie over the picture, which has to know how much of it they cover. */
function fitWords(): void {
  if (!stage) return;
  stage.headroom = phone.matches ? document.querySelector<HTMLElement>(".surtitle")!.offsetHeight : 0;
  stage.typing = typing();
}

function showWords(at: typeof own): void {
  const { beat } = moment;
  const playing = player.playing;
  const words = (playing && moment.brief) || moment.words;
  const { block, head } = at ?? { block: 0, head: 0 };
  const weights = own && attentionRow(now.trace, block, head, selected.row);
  write("act", beat.scene === 0 ? "Start" : beat.scene === 7 ? "Next" : `Block ${beat.scene} of ${BLOCKS}`);
  // The tour first says what the bars are, and only then that one can be picked.
  const caption = tour && STOPS[tour.at].caption ? STOPS[tour.at].caption! : !weights ? words.caption : selected.row === lead() ? actCaption(weights) : `Your choice: head ${head + 1}, character ${selected.row + 1}`;
  // The map has no beams. An empty line would let the picture jump.
  write("caption", (is3D() ? caption : caption.replace("beam", "weight")) || "\u00a0");
  write("character", picking && !client && progress < 100 ? `Loading the model, so it can read your pick: ${progress}%` : weights ? describeCharacter(weights, selected.row, now.chars) : words.sentence);
  write("pattern", own ? describeHead(attentionMatrix(now.trace, block, head), now.chars) : (words.habit ?? ""));
  write("beams", own && is3D() ? describeBeams(own) : "");

  const notes = own ? ["You chose what to look at. Step or Play goes back to the show."] : [...moment.notes, ...(is3D() ? moment.stageNotes : [])];
  if ($("note").textContent !== notes.join("")) $("note").replaceChildren(...notes.map((text) => element("span", text)));
  $("note").classList.toggle("unseen", playing);

  const faint = at && looking() && is3D() ? Math.max(...attentionRow(now.trace, at.block, at.head, selected.row)) : 1;
  const offer = $("brighten-now");
  offer.hidden = faint >= FAINT;
  offer.setAttribute("aria-pressed", String(brighten.checked));
  write("brighten-now", brighten.checked ? "Back to the usual scale" : `Brighten faint heads (×${(1 / faint).toFixed(1)})`);
  if (at) showScale(at);
}

function describeBeams(chosen: { block: number; head: number }): string {
  const { beams, hidden, hiddenShare } = chooseBeams(attentionRow(now.trace, chosen.block, chosen.head, selected.row), selected.row, allBeams ? Infinity : undefined);
  const faint = beams.filter((b) => isFaint(b.weight, chosen)).length;
  const count = (n: number) => `${n} beam${n === 1 ? "" : "s"}`;
  return [
    hidden ? `Showing the ${beams.length} strongest beams.` : `Showing ${beams.length === 1 ? "the only beam" : `all ${beams.length} beams`}.`,
    hidden ? `${count(hidden)} hidden, carrying ${percent(hiddenShare)} of the weight.` : "",
    faint ? `${faint} of the ${count(beams.length)} shown ${faint === 1 ? "is" : "are"} too faint to see. Point at ${faint === 1 ? "its character" : "the characters"}, or press ↓, for exact values.` : "",
  ].join(" ");
}

const isFaint = (weight: number, at: { block: number; head: number }) =>
  tooFaint(heatColour(weight, scaleTop(at), parseHex(theme.stage), colourNow(at.head)));

/** What the colours mean. */
function showScale(at: { block: number; head: number }): void {
  const top = scaleTop(at);
  write("middle", brighten.checked ? formatWeight(top / 2) : "0.5");
  write("top", brighten.checked ? formatWeight(top) : "1");
  write(
    "scale-note",
    !brighten.checked
      ? "Same scale, 0 to 1, for every block and head, so colours can be compared."
      : `Scale changes with the head: full colour now means ${formatWeight(top)} or more, ${is3D() ? "this character’s strongest beam" : "the largest weight in this head below the first row"}. Do not compare colours between heads.`,
  );
  $("main").style.setProperty("--head", `rgb(${colourNow(at.head)})`);
}

const radios = (name: string) => document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);

function showButtons(): void {
  const { playing, t, program } = player;
  const ended = t >= program.length && !own;
  write("play", playing ? "Pause" : "Play");
  $<HTMLButtonElement>("skip").disabled = ended;
  $<HTMLButtonElement>("forward").disabled = ended;
  $<HTMLButtonElement>("back").disabled = !own && t <= 0;
  radios("scenes").forEach((radio, i) => (radio.checked = i === moment.beat.scene));
  // No head is marked before its beam has started.
  radios("head").forEach((radio, i) => (radio.checked = i === seen()?.head));

  const length = now.chars.length;
  const picks = canPick();
  document.querySelectorAll<HTMLButtonElement>("#choices button, #next button").forEach((button) => (button.disabled = !picks));
  const finish = $<HTMLButtonElement>("finish");
  finish.hidden = !finishing && (!moment.ready || length >= MOST_READ);
  write("finish", finishing ? "Stop here" : "Finish this word");
  const free = now.trace === saved;
  write("offer", !moment.ready || finishing || length >= MOST_READ || !download ? "" : free ? `Your first pick is a saved run too. ${download}` : download);
  $("next").hidden = !revealed;
  $("next-wait").hidden = revealed;
}

const canPick = () => moment.ready && !own && !picking && !finishing && now.chars.length < MOST_READ;

/** On a phone the readout is in the menu, so a beam pointed at is also named on the stage. */
function showChip(at: typeof own): void {
  const { row, col } = selected;
  const pointed = at && looking() && outlined && col <= row;
  write("chip", pointed ? `${characterName(now.chars[row])} → ${characterName(now.chars[col])}: ${formatWeight(attentionRow(now.trace, at.block, at.head, row)[col])}` : "");
}

/** The exact weight between two characters, once there is one to read. */
function showReadout(at: typeof own): void {
  const tiles = sentence.querySelectorAll<HTMLElement>(".ch");
  tiles.forEach((tile) => tile.classList.remove("looking", "looked"));
  const readable = !!at && looking();
  $("readout").classList.toggle("nothing", !readable);
  fullButton.hidden = !readable;
  if (!readable) {
    if (!$("cell").querySelector("p")) $("cell").replaceChildren(element("p", "Pause while a character is looking to read exact weights here."));
    return;
  }
  const { row, col } = selected;
  const { chars } = now;
  const blocked = col > row;
  const weights = attentionRow(now.trace, at.block, at.head, row);
  const weight = weights[col];
  const list = element("dl");
  const line = (term: string, value: string, className = "") => list.append(element("dt", term), element("dd", value, className));
  line("Looking", `${characterName(chars[row])}, character ${row + 1}`, "from");
  line("Looks at", `${characterName(chars[col])}, character ${col + 1}`, "to");
  if (blocked) {
    line("Weight", "Blocked", "weight");
    line("", `Character ${col + 1} comes later, so character ${row + 1} cannot look at it.`);
  } else {
    line("Weight", full ? exactWeight(weight) : formatWeight(weight), "weight");
    line("", `${percent(weight)} of this character's attention`);
    if (is3D()) {
      const drawn = own ? chooseBeams(weights, row, allBeams ? Infinity : undefined).beams.some((b) => b.to === col) : moment.scenery.beams!.includes(col);
      if (!drawn) line("", "This beam is hidden. Only its outline is drawn.", "beam-note");
      else if (isFaint(weight, at)) line("", "This beam is drawn, but too faint to see.", "beam-note");
    }
  }
  $("cell").replaceChildren(list);
  fullButton.hidden = blocked;
  tiles[row].classList.add("looking");
  tiles[col].classList.add("looked");
  // Keep the looked-at character in view inside the text box, without moving the page.
  const tile = tiles[col];
  if (tile.offsetTop < sentence.scrollTop || tile.offsetTop + tile.offsetHeight > sentence.scrollTop + sentence.clientHeight) {
    sentence.scrollTop = tile.offsetTop - sentence.clientHeight / 2;
  }
}

// ---- The 3D view ---------------------------------------------------------------------------------

function drawStage(at: typeof own): void {
  placeNext(false);
  if (!stage) return;
  const { program } = player;
  if (cast !== now) {
    stage.setCast(now, program.before, program.picked);
    cast = now;
    staging = undefined;
  }
  const { block, head } = at ?? { block: moment.block ?? 0, head: 0 };
  fitWords();
  // While someone types there is only the cast: the text as it stands, before anyone looks.
  const scenery = stage.typing
    ? { ...momentAt(flight(now), flight(now).beats[1].end).scenery, lamps: 0, numbers: 0 }
    : !own
    ? moment.scenery
    : { ...moment.scenery, beams: undefined, hairlines: false, ...(now.phone && { camera: { at: { ...moment.scenery.camera.at, frame: "whole" as const }, move: 1 } }), readings: HEAD_COLOURS.map((_, h) => formatWeight(Math.max(...attentionRow(now.trace, block, h, selected.row)))) };
  stage.perform(scenery, { block, head, from: selected.row, to: selected.col, outlined, allBeams, top: scaleTop({ block, head }), oneColour: oneColour.checked });
  placeOverlays();
}

/** The parts of the picture that are ordinary page elements: ten buttons, and sizes under the close-up. */
function placeOverlays(): void {
  if (!stage || !is3D() || !cast) return;
  const holder = $("choices");
  holder.hidden = !moment.ready || !!own || typing();
  if (!holder.hidden) {
    stage.choiceBoxes().forEach(({ x, y, width, height }, i) =>
      Object.assign((holder.children[i] as HTMLElement).style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` }),
    );
  }
  const sizes = $("sizes");
  if (!moment.sizes || own || typing() || moment.block === undefined) return void (sizes.firstChild && sizes.replaceChildren());
  const { trace } = now;
  const block = moment.block;
  sizes.replaceChildren(
    ...Array.from({ length: stage.closeUp }, (_, k) => {
      const i = now.chars.length - 1 - k;
      const feet = stage!.feetOf(i);
      const before = lengthOf(halfwayOf(trace, block, i)).toFixed(1);
      // On an upright phone the two numbers go one above the other.
      const after = () => `${now.phone ? "\n" : ""}→${lengthOf(vectorOf(trace, block + 1, i)).toFixed(1)}`;
      const label = element("span", moment.sizes === "both" ? before + after() : before);
      Object.assign(label.style, { left: `${feet.x}px`, top: `${feet.y}px`, fontSize: `${now.phone ? Math.min(12, feet.width / 3.4) : Math.min(15, feet.width / 6.4)}px` });
      return label;
    }),
  );
}

/** Show the view that was asked for, if this text and this browser allow it. */
function updateView(): void {
  const { length } = draft?.chars ?? now.chars;
  const long = length > MOST_CHARACTERS;
  const next = wants3D && !long && !stageProblem ? "3d" : "2d";
  $("main").dataset.view = next;
  const [flat, deep] = radios("view");
  flat.checked = next === "2d";
  deep.checked = next === "3d";
  deep.disabled = long || !!stageProblem;
  const left = MOST_CHARACTERS - length;
  write(
    "view-note",
    stageProblem ||
      (long
        ? `Past ${MOST_CHARACTERS} characters the show goes on in 2D. Nothing was cut.`
        : wants3D && length >= NEARLY_FULL
          ? `${left ? `${left} place${left === 1 ? "" : "s"} left` : "No places left"} on the 3D stage, then the show goes on in 2D.`
          : wentFlat && !wants3D
            ? "3D was slow on this device, so this is the 2D view. The menu can bring 3D back."
            : ""),
  );
  document.querySelector(".starters")!.classList.toggle("trouble", !!stageProblem);
  placeDetails();
  if (next === "3d" && !stage) void loadStage();
}

/** Beside the map or under the stage when there is room, otherwise where a tapping thumb can see it. */
function placeDetails(): void {
  const readout = $("readout");
  if (wide.matches || is3D()) document.querySelector(".side")!.prepend(readout);
  else $("map-box").after(readout);
}

async function loadStage(): Promise<void> {
  if (stageLoading) return;
  stageLoading = true;
  const fail = (message: string) => {
    stageProblem = message;
    stage = cast = undefined;
    $("stage").replaceChildren();
    updateView();
    draw();
  };
  try {
    await fonts(...[700, 600].map((weight) => `${weight} 20px ${theme.value}`), ...[500, 700, 800].map((weight) => `${weight} 20px ${theme.heading}`));
    const { Stage } = await import("./scene/stage");
    stage = new Stage($("stage"), theme, {
      onPoint: (to) => {
        if (!looking()) return;
        outlined = true;
        selected = { row: selected.row, col: to };
        draw();
      },
      onSelect: (from) => explore({ row: from }),
      onHead: (head) => explore({ head }),
      onMove: placeOverlays,
      onSlow: () => {
        if (insisted || !player.playing) return;
        wentFlat = true;
        wants3D = false;
        updateView();
        draw();
      },
      onLost: () => fail("The 3D stage stopped working, so this is the 2D view. Reload the page to try 3D again."),
    });
  } catch {
    return fail("The 3D stage could not start in this browser, so this is the 2D view.");
  } finally {
    stageLoading = false;
  }
  stage.setCalm(still.matches);
  draw();
  if (player.t < player.program.length) stage.rehearse();
}

// ---- The 2D view ---------------------------------------------------------------------------------

let mapped = "";
/** The same show, on the map: the text, then each block's weights, then the bars. */
function drawFlat(at: typeof own): void {
  const mode = moment.beat.scene === 7 && moment.beat.part === "bars" && !own ? "bars" : at ? "map" : moment.block !== undefined ? $("flat").dataset.mode! : "cast";
  const changed = $("flat").dataset.mode !== mode;
  $("flat").dataset.mode = mode;
  placeNext(mode === "bars");
  if (mode === "map" && at) {
    const wanted = `${at.block} ${at.head} ${brighten.checked}`;
    if (wanted !== mapped || heatmapOf !== now) {
      mapped = wanted;
      heatmapOf = now;
      heatmap.setData(attentionMatrix(now.trace, at.block, at.head), now.chars, scaleTop(at));
      showZoomControls();
    }
    heatmap.mark({ ...selected });
    if (changed) {
      heatmap.reappear();
      showZoomControls();
    }
  }
}
let heatmapOf: Prepared | undefined;

/** One list of bars: in the picture when it is their turn on the map, beside it otherwise. */
function placeNext(inPicture: boolean): void {
  const home = inPicture ? $("flat") : $("next-side");
  if ($("next").parentElement !== home) home.append($("next"));
  $("next-side").classList.toggle("elsewhere", inPicture);
}

function showZoomControls(): void {
  zoomButton.hidden = !heatmap.canZoom;
  write("hint", heatmap.cellSize < 8 ? "The cells are small at this length. Zoom in to pick single ones, or use the arrow keys." : "");
}

/** The ten likeliest next characters as a list, for the 2D view and for anyone who cannot use the picture. */
function showNext(): void {
  const { best, rest, chars } = now.bars;
  const bar = (label: string, p: number, i?: number) => {
    const item = element("li", "", i === undefined ? "rest" : "");
    item.dataset.p = String(p);
    const track = element("span", "", "track");
    const fill = element("span", "", "fill");
    fill.style.width = `${p * 100}%`;
    track.append(fill);
    const parts = [element("span", label, "label"), track, element("span", percent(p), "p")];
    // The spaces are not drawn in a grid, but they are part of what the button reads as.
    const spaced = parts.flatMap((part) => [part, " "]).slice(0, -1);
    if (i === undefined) item.append(...spaced);
    else {
      const button = element("button");
      button.setAttribute("aria-label", `${label} ${percent(p)}, pick it`);
      button.append(...spaced);
      button.addEventListener("click", () => void pick(i));
      item.append(button);
    }
    return item;
  };
  $("next").replaceChildren(...best.map(({ p }, i) => bar(characterName(chars[i]), p, i)), bar("everything else", rest));
}

/** Transparent buttons over the ten bars on stage. */
function choices(): void {
  $("choices").replaceChildren(
    ...now.bars.best.map(({ p }, i) => {
      const button = element("button") as HTMLButtonElement;
      button.title = `Pick ${characterName(now.bars.chars[i])}`;
      button.setAttribute("aria-label", `Pick ${characterName(now.bars.chars[i])}, ${shortPercent(p)}, key ${(i + 1) % 10}`);
      button.addEventListener("click", () => void pick(i));
      return button;
    }),
  );
}

// ---- The tour -------------------------------------------------------------------------------------

function startTour(): void {
  interrupt();
  firstShow = false;
  $("tour-start").classList.remove("beckon");
  tour ??= { at: 0, was: now.trace === saved ? undefined : now, wants3D, scroll: scrollY };
  document.body.classList.add("touring");
  // The tour has a layout of its own, so the heights kept for the show are given up.
  letGo();
  for (const id of ANNOUNCED) $(id).setAttribute("aria-live", "off");
  perform(flight(staged(saved)), 0, false);
  stage?.resetView();
  if (is3D()) stage?.rehearse();
  if (!phone.matches) document.querySelector(".stage-frame")!.scrollIntoView({ block: "start", behavior: "instant" });
  showStop(0);
  // Shown only now, so that the first words are read once, when the card takes the focus.
  $("tour").hidden = false;
  fitCard();
  $("tour").focus({ preventScroll: true });
}

/** Play this stop's part of the show and wait there. With reduced motion, only its last picture. */
function showStop(i: number): void {
  if (!tour) return;
  const onBack = document.activeElement === $("tour-back");
  tour.at = i;
  const { from, to } = stopTimes(player.program)[i];
  follow(() => {
    if (still.matches || from === to) return player.go(to);
    player.go(from);
    player.play(to);
  });
  // A button that has just gone out of use must not take the keyboard's place with it.
  if (i === 0 && onBack) $("tour-next").focus();
}

/** On a phone the card is as tall as its longest words need, so that the stage keeps one size all along. */
function fitCard(): void {
  const text = $("tour-text");
  text.style.minHeight = "";
  if (!tour || !phone.matches) return;
  let most = 0;
  for (const stop of STOPS) {
    text.textContent = is3D() ? stop.deep : stop.flat;
    most = Math.max(most, text.offsetHeight);
  }
  text.style.minHeight = `${most}px`;
  showTour();
}

/** The card's own words, which follow the view. */
function showTour(): void {
  if (!tour) return;
  const stop = STOPS[tour.at];
  write("tour-count", `Stop ${tour.at + 1} of ${STOPS.length}`);
  write("tour-text", is3D() ? stop.deep : stop.flat);
  $<HTMLButtonElement>("tour-back").disabled = tour.at === 0;
  write("tour-next", tour.at === STOPS.length - 1 ? "Finish" : "Next");
}

/** `restore` puts back the visitor's own text, or rests the saved show at its bars. */
function endTour(restore = true): void {
  if (!tour) return;
  const { was, wants3D: wanted } = tour;
  tour = undefined;
  document.body.classList.remove("touring");
  letGo();
  $("tour").hidden = true;
  for (const id of ANNOUNCED) $(id).setAttribute("aria-live", "polite");
  wants3D = wanted;
  if (!restore) {
    updateView();
    return draw();
  }
  const program = flight(was?.across === across() ? was : staged(was?.trace ?? saved));
  perform(program, program.length, false);
}

/** Skip, Escape or Finish: everything goes back to how it was. */
function leaveTour(): void {
  if (!tour) return;
  const { scroll } = tour;
  endTour();
  scrollTo({ top: scroll, behavior: "instant" });
  $("tour-start").focus({ preventScroll: true });
}

/** Once, and gently: the tour is there for whoever has just watched the show. */
function beckon(): void {
  if (!firstShow) return;
  firstShow = false;
  $("tour-start").classList.add("beckon");
}

// ---- Looking around ------------------------------------------------------------------------------

/** Stop following the show, and look at what was asked for instead. */
function explore({ block, head, row, col }: { block?: number; head?: number; row?: number; col?: number }): void {
  interrupt();
  dropDraft();
  firstShow = false;
  // A head is chosen from the show's controls; a character or a beam from the picture being looked at.
  endTour(row === undefined && col === undefined);
  const at = seen();
  const scene = moment.beat.scene;
  const to = {
    block: block ?? at?.block ?? moment.block ?? Math.min(BLOCKS - 1, Math.max(0, scene - 1)),
    head: head ?? at?.head ?? 0,
  };
  if (head === undefined && !at) to.head = now.blocks[to.block].head;
  const from = Math.min(lead(), Math.max(0, row ?? selected.row));
  own = to;
  selected = { row: from, col: col ?? -1 };
  outlined = col !== undefined;
  // Step and Play go on from this block.
  const program = player.program.kind === "flight" ? player.program : flight(now);
  player.load(program, sceneTime(program, to.block + 1), false);
}

/** Up and down go through every beam from the selected character, strongest first. */
function stepBeam(by: number): void {
  if (player.playing) player.pause();
  const at = seen();
  if (!at || !looking()) return;
  const weights = attentionRow(now.trace, at.block, at.head, selected.row);
  const { beams } = chooseBeams(weights, selected.row, Infinity);
  const old = outlined ? beams.findIndex((b) => b.to === selected.col) : -1;
  outlined = true;
  selected = { row: selected.row, col: beams[Math.min(beams.length - 1, Math.max(0, old + by))].to };
  draw();
}

// ---- The show's own controls ---------------------------------------------------------------------

/** Go back to following the show. */
function follow(act: () => void): void {
  dropDraft();
  own = undefined;
  forget();
  act();
}

function toggle(): void {
  if (tour) endTour();
  if (player.playing) return player.pause();
  follow(() => {
    if (stage && is3D() && player.program.kind === "flight") stage.rehearse();
    stage?.resetView();
    player.play();
  });
}

function step(by: 1 | -1): void {
  endTour();
  finishing = undefined;
  // After looking around, the first step only comes back to the show.
  if (own && by < 0) follow(() => player.pause());
  else follow(() => player.step(by));
}

function goToScene(scene: number): void {
  endTour();
  firstShow = false;
  interrupt();
  const program = player.program.kind === "flight" && player.program.now === now ? player.program : flight(now);
  follow(() => player.load(program, sceneTime(program, scene), false));
}

function replay(): void {
  endTour();
  firstShow = false;
  interrupt();
  follow(() => {
    if (is3D()) stage?.rehearse();
    stage?.resetView();
    revealed = false;
    player.load(flight(now), 0, true);
  });
}

// ---- Picking -------------------------------------------------------------------------------------

/** Add one of the ten to the text, and play what the model does with it. */
async function pick(i: number, auto = false): Promise<void> {
  if (!(auto ? moment.ready : canPick())) return;
  endTour(false);
  firstShow = false;
  const mine = turn;
  const before = now;
  const char = before.bars.chars[i];
  const text = before.trace.text + char;
  const hadFocus = $("choices").contains(document.activeElement) || $("next").contains(document.activeElement);
  picking = true;
  progress = 0;
  draw();
  try {
    const { trace, ms } = await afterPick(before.trace, before.bars.best[i].id, char, text);
    if (mine !== turn) return;
    picking = false;
    // The box grows while someone types, never by itself during the show.
    input.style.height = `${input.offsetHeight}px`;
    input.value = text;
    input.scrollTop = input.scrollHeight;
    countCharacters();
    write("problem", "");
    perform(repeat(joined(trace, before), before, i, auto, auto && finishing!.made > 1), 0, true, ms);
    // The button that was pressed is gone, so the keys go on working from the stage.
    if (hadFocus) (is3D() ? $("stage") : $("play")).focus({ preventScroll: true });
  } catch (error) {
    if (mine !== turn) return;
    picking = false;
    finishing = undefined;
    report(error);
    draw();
  }
}

/** The first pick has been computed in advance, so it needs no download. */
async function afterPick(before: Trace, id: number, char: string, text: string): Promise<{ trace: Trace; ms?: number }> {
  if (before === saved) {
    try {
      return { trace: await loadSavedPick(BASE, before, id, char) };
    } catch {
      // Not there, so the model does it instead.
    }
  }
  return runText(text);
}

/** Take the likeliest character again and again, up to the end of the word. */
function finishWord(): void {
  if (finishing) {
    finishing = undefined;
    player.program.auto = false;
    return draw();
  }
  if (!canPick()) return;
  endTour(false);
  finishing = { made: 1 };
  void pick(0, true);
}

/** A show has played to its end. */
function ended(): void {
  beckon();
  if (!finishing) return;
  const last = now.chars[lead()];
  if (last === " " || last === "\n" || finishing.made >= LONGEST_WORD || now.chars.length >= MOST_READ) {
    finishing = undefined;
    player.program.auto = false;
    return draw();
  }
  finishing.made++;
  void pick(0, true);
}

/**
 * During the show the page only ever gets longer, and the row above the stage only taller. If they
 * shrank, the stage would move, or the browser would have to scroll up near the end of the page.
 */
const kept = () => [$("main"), document.querySelector<HTMLElement>(".starters")!];
const keepHeight = (e: HTMLElement) => (e.style.minHeight = phone.matches ? "" : `${e.offsetHeight}px`);

/** The visitor changed the layout or the text, so everything may take its natural height again. */
function letGo(): void {
  for (const e of kept()) e.style.minHeight = "";
  requestAnimationFrame(() => kept().forEach(keepHeight));
}

function keepLength(): void {
  const watch = new ResizeObserver((changes) => changes.forEach(({ target }) => keepHeight(target as HTMLElement)));
  for (const e of kept()) watch.observe(e);
  addEventListener("resize", letGo);
  $("more").addEventListener("toggle", letGo);
  $("view").addEventListener("change", letGo);
}

/** The keyboard came or went, or the space above it changed. */
function fit(): void {
  fitKeyboard(typing());
  if (!moment) return;
  if (typing() && player.playing) player.pause();
  else reshape();
  if (typing()) draw();
}

/** A phone has a layout of its own, and a stage of its own for each way it is held. */
function reshape(): void {
  // A keyboard can make the window wider than it is tall. That is looked at again when it has gone.
  if (typing()) return;
  const root = document.documentElement.classList;
  if (root.contains("phone") !== phone.matches) arrange(phone.matches);
  else turnPhone(phone.matches);
  letGo();
  fitCard();
  if (!now) return;
  placeDetails();
  if (draft) draft = { ...draft, rows: splitRows(draft.chars, across()) };
  if (now.across === across()) return draw();
  const { t, playing, program } = player;
  const kept = draft;
  const next = flight(staged(now.trace));
  perform(next, program.kind === "flight" ? t : next.length, playing && program.kind === "flight");
  if (kept) {
    draft = kept;
    updateView();
    draw();
  } else if (tour) showStop(tour.at);
}

function listen(): void {
  keepLength();
  listenToMenu();
  phone.addEventListener("change", reshape);
  upright.addEventListener("change", reshape);
  $("menu-open").addEventListener("click", draw);
  input.addEventListener("focus", fit);
  input.addEventListener("blur", fit);
  window.visualViewport?.addEventListener("resize", fit);
  window.visualViewport?.addEventListener("scroll", fit);
  const TURN = 0.15;
  const click = (id: string, act: () => void) => $(id).addEventListener("click", act);
  click("play", toggle);
  click("skip", () => {
    endTour();
    if (finishing) finishing = undefined;
    player.program.auto = false;
    follow(() => player.go(player.program.length));
    beckon();
  });
  click("tour-start", startTour);
  click("tour-back", () => showStop(tour!.at - 1));
  click("tour-next", () => (tour!.at === STOPS.length - 1 ? leaveTour() : showStop(tour!.at + 1)));
  click("tour-skip", leaveTour);
  // Started with a pointer, the show takes the keys. From the keyboard, focus stays where it was.
  for (const id of ["play", "replay"])
    $(id).addEventListener("click", (e) => {
      if (e.detail > 0 && is3D()) $("stage").focus({ preventScroll: true });
    });
  document.addEventListener("focusin", showKeys);
  document.addEventListener("focusout", () => queueMicrotask(showKeys));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && tour) leaveTour();
  });
  click("back", () => step(-1));
  click("forward", () => step(1));
  click("replay", replay);
  click("finish", finishWord);
  click("previous", () => explore({ row: selected.row - 1 }));
  click("following", () => explore({ row: selected.row + 1 }));
  click("turn-left", () => stage?.orbit(-TURN, 0));
  click("turn-right", () => stage?.orbit(TURN, 0));
  click("zoom-in", () => stage?.zoomBy(1.4));
  click("zoom-out", () => stage?.zoomBy(1 / 1.4));
  click("reset", () => stage?.resetView());
  click("all", () => {
    allBeams = !allBeams;
    $("all").setAttribute("aria-pressed", String(allBeams));
    write("all", allBeams ? "Show the strongest only" : "Show all beams");
    explore({ row: selected.row });
  });
  click("brighten-now", () => {
    brighten.checked = !brighten.checked;
    draw();
  });
  click("full", () => {
    full = !full;
    fullButton.setAttribute("aria-pressed", String(full));
    write("full", full ? "Show 3 decimals" : "Show full value");
    draw();
  });
  click("zoom", () => {
    const zoomed = zoomButton.getAttribute("aria-pressed") !== "true";
    zoomButton.setAttribute("aria-pressed", String(zoomed));
    write("zoom", zoomed ? "Show the whole map" : "Zoom in");
    heatmap.setZoom(zoomed);
    showZoomControls();
  });
  for (const box of [brighten, oneColour]) box.addEventListener("change", draw);
  still.addEventListener("change", () => {
    stage?.setCalm(still.matches);
    player.pause();
  });
  wide.addEventListener("change", placeDetails);
  addEventListener("resize", () => !is3D() && showZoomControls());
  new IntersectionObserver(([entry]) => (onScreen = entry.intersectionRatio >= 0.5), { threshold: [0, 0.5, 1] }).observe(document.querySelector(".picture")!);

  $("stage").addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const keys: Record<string, () => void> = {
      ...(e.shiftKey
        ? {
            ArrowLeft: () => stage?.orbit(-TURN, 0),
            ArrowRight: () => stage?.orbit(TURN, 0),
            ArrowUp: () => stage?.orbit(0, TURN / 2),
            ArrowDown: () => stage?.orbit(0, -TURN / 2),
          }
        : {
            ArrowLeft: () => step(-1),
            ArrowRight: () => step(1),
            ArrowUp: () => stepBeam(-1),
            ArrowDown: () => stepBeam(1),
            Home: () => goToScene(0),
            End: () => goToScene(7),
            " ": toggle,
          }),
      "+": () => stage?.zoomBy(1.4),
      "=": () => stage?.zoomBy(1.4),
      "-": () => stage?.zoomBy(1 / 1.4),
    };
    if (!keys[e.key]) return;
    e.preventDefault();
    keys[e.key]();
  });
  // The number keys pick only while the show has the focus, so that nothing is picked by accident.
  document.addEventListener("keydown", (e) => {
    if (!/^[0-9]$/.test(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (keysWork()) void pick((Number(e.key) + 9) % 10);
  });
}

/** The show, its list of bars or the tour's card has the focus. */
const showFocused = () => !!document.activeElement?.closest(".show, .playback, #next, #tour");
const keysWork = () => showFocused() && canPick();
/** The stage lights its number keys only while pressing one would do something. */
function showKeys(): void {
  if (moment) stage?.setKeys(keysWork());
}

/** A row of radio buttons. */
function chooser(id: string, names: string[], labels: string[], onChoose: (i: number) => void): void {
  for (let i = 0; i < names.length; i++) {
    const label = element("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = id;
    radio.setAttribute("aria-label", names[i]);
    radio.addEventListener("change", () => onChoose(i));
    label.append(radio, element("span", labels[i]));
    $(id).append(label);
  }
}

/** The model did not arrive or start. The page has already said so. */
class ModelFailure extends Error {}

/** Say what went wrong, unless that has been done. */
function report(error: unknown): void {
  if (!(error instanceof ModelFailure)) status((error as Error).message);
}

let tryAgain = () => {};
/** A problem the visitor can do something about, with a button to try again. No message takes it away. */
function trouble(message = "", again?: () => void): void {
  $("trouble").hidden = !message;
  write("trouble-text", message);
  if (again) tryAgain = again;
}

function explain(error: Error): string {
  if (error.message.includes("Reload the page")) return error.message;
  const unread = input.value && input.value !== now.trace.text ? ", so your text has not been read" : "";
  const what = error instanceof WorkerError && error.starting ? "start in this browser" : "download";
  return `The model could not ${what}${unread}. The saved show still works.`;
}

/** Give up on the download in progress, and start it again. */
function retry(otherUrl?: string): void {
  const old = loader;
  loader = loading = undefined;
  old?.stop();
  void loadModel(otherUrl).then(() => (input.value ? refresh() : undefined), () => {});
}

/** Download the model and runtime once, the first time they are wanted. */
function loadModel(otherUrl?: string): Promise<ModelClient> {
  if (loading) return loading;
  // The checksum belongs to the published model; the test may load another file.
  const wanted = otherUrl ? { url: absolute(otherUrl), bytes: model.bytes } : model;
  const bar = $<HTMLProgressElement>("progress");
  const next = (loader = new ModelClient());
  let stalled = 0;
  const watch = () => {
    clearTimeout(stalled);
    stalled = window.setTimeout(() => trouble("The download has stopped moving. Check your connection, or try again.", () => retry(otherUrl)), STALLED_MS);
  };
  loadButton.disabled = true;
  trouble();
  status("Loading the model…");
  watch();
  loading = next
    .load(wanted, runtime, (done) => {
      if (loader !== next) return;
      bar.hidden = false;
      bar.value = done;
      status(`Loading model and runtime: ${done}%`);
      showCost(done);
      progress = done;
      // Once everything has arrived, starting the model takes a moment and sends no news.
      if (done < 100) watch();
      else clearTimeout(stalled);
      trouble();
      if (picking) draw();
    })
    .then(() => {
      trouble();
      // A phone has no row to spare for this: the words beside Run have gone, which says it.
      status(phone.matches ? "" : "Model ready.");
      loadButton.textContent = "Model loaded";
      $("size").textContent = "Try a starter:";
      download = "";
      missing = 0;
      showCost();
      client = next;
      draw();
      return next;
    })
    .catch((error: Error) => {
      next.stop();
      if (loader === next) {
        loader = loading = undefined; // allow another try
        loadButton.disabled = false;
        status("");
        showCost();
        trouble(explain(error), () => retry(otherUrl));
      }
      throw new ModelFailure(error.message);
    })
    .finally(() => {
      clearTimeout(stalled);
      if (loader === next || !loader) bar.hidden = true;
    });
  return loading;
}

async function runText(text: string): Promise<{ trace: Trace; ms: number }> {
  const encoded = tokenizer.encode(text, MOST_READ);
  if (!encoded.ok) throw new Error(encoded.message);
  const ready = client ?? (await loadModel());
  const { outputs, ms } = await ready.run(encoded.ids);
  return { trace: { source: "live", text, ids: encoded.ids, outputs }, ms };
}

function countCharacters(): void {
  write("count", `${Array.from(input.value).length} / ${MOST_READ}`);
  document.querySelector(".entry")!.classList.toggle("filled", input.value !== "");
  $("count").title = `Characters. The model reads at most ${MOST_READ}.`;
  showWholeLines(input);
}

// Run the newest text only: typing faster than the model must not queue old runs.
let busy = false;
async function refresh(): Promise<void> {
  endTour(false);
  firstShow = false;
  interrupt();
  input.style.height = "";
  letGo();
  const text = input.value;
  const encoded = tokenizer.encode(text, MOST_READ);
  countCharacters();
  write("problem", encoded.ok || text === "" ? "" : `${encoded.message}\nThe results below are for the last text it could read.`);
  if (!encoded.ok || busy) {
    if (!encoded.ok) playNext = false;
    return;
  }
  busy = true;
  try {
    const { trace, ms } = await runText(text);
    showTrace(trace, ms);
  } catch (error) {
    report(error);
    busy = false;
    return;
  }
  busy = false;
  if (input.value !== text) await refresh();
}

/** On Run: what tapping it downloads, or how far the download has got. */
function showCost(done?: number): void {
  write("run", done !== undefined ? `Loading ${done}%` : missing ? `Run (${Math.round(missing / 1e6)} MB)` : "Run");
  document.querySelector(".entry")!.classList.toggle("loading", done !== undefined);
}

/** A phone's Run: read the text, put the keyboard away and play the show. */
function playText(): void {
  input.blur();
  firstShow = false;
  if (!input.value || input.value === now.trace.text) return replay();
  playNext = true;
  void refresh();
}

/**
 * The text changed. Without the model, a phone shows it as plain characters. It never starts a
 * download for that: it waits for Run.
 */
function typed(): void {
  if (!phone.matches || client) return void refresh();
  const text = input.value;
  const encoded = tokenizer.encode(text, MOST_READ);
  if (!text || text === now.trace.text) {
    dropDraft();
    draw();
  } else if (encoded.ok) {
    interrupt();
    firstShow = false;
    const chars = Array.from(text);
    draft = { chars, rows: splitRows(chars, across()) };
    $("cast").replaceChildren(...tilesOf(chars));
    updateView();
    draw();
  }
  if (loading || !missing) return void refresh();
  countCharacters();
  write("problem", encoded.ok || !text ? "" : encoded.message);
}

/** Say on the button whether pressing it downloads anything. */
async function describeDownload(): Promise<void> {
  await removeOld([model, runtime]);
  missing =
    ((await isStored(model)) ? 0 : __MODEL_COMPRESSED__) + ((await isStored(runtime)) ? 0 : __RUNTIME__.compressed);
  if (loading) return;
  showCost();
  if (missing === 0) {
    loadButton.textContent = "Load model (saved on this device)";
    write("size", "Try a starter (the model is saved on this device):");
    download = "Going on from there starts the model, which is saved on this device.";
  } else {
    const size = `about ${Math.round(missing / 1e6)} MB`;
    loadButton.textContent = `Load model (${size} compressed download)`;
    write("size", `Try a starter. Your first click (or typing) downloads the model, ${size}:`);
    download = `Going on from there downloads the model once, ${size}.`;
  }
}

/** The show plays by itself once per visit, and only in 3D. Returns whether this is that time. */
function firstVisit(): boolean {
  try {
    if (!wants3D || sessionStorage.getItem(PLAYED)) return false;
    sessionStorage.setItem(PLAYED, "yes");
    return true;
  } catch {
    return false; // storage is blocked, so there is no way to play it only once
  }
}

async function start(): Promise<void> {
  const [vocabulary, modelInfo, run] = await Promise.all([
    fetchOk(`${BASE}tokenizer.json`).then((r) => r.json()),
    fetchOk(`${BASE}model/model.json`).then((r) => r.json()),
    loadSavedTrace(BASE),
    fonts('12px "Cue Mono"', '15px "Cue Text"'), // the canvas cannot redraw itself when a font arrives
  ]);
  saved = run;
  tokenizer = new CharTokenizer(vocabulary.chars);
  model = { url: absolute(`${BASE}model/${modelInfo.file}`), bytes: modelInfo.bytes, sha256: modelInfo.sha256 };
  runtime = { url: absolute(runtimeUrl), bytes: __RUNTIME__.bytes, sha256: __RUNTIME__.sha256 };

  theme = readTheme();
  heatmap = new Heatmap($("map"), theme, ({ row, col }, clicked) => {
    // Passing over the map only reads it when a character is looking. A click always chooses.
    if (clicked || looking()) explore({ row, col });
  });
  player = new Player({
    draw,
    ended,
    watched: () => onScreen && !document.hidden && !menu.open && (!is3D() || !!stage),
    calm: () => still.matches,
  });
  const numbers = Array.from({ length: BLOCKS }, (_, i) => String(i + 1));
  chooser("view", ["2D view", "3D view"], ["2D", "3D"], (i) => {
    wants3D = insisted = i === 1;
    updateView();
    draw();
  });
  chooser("scenes", ["Start", ...numbers.map((n) => `Block ${n}`), "The bars"], ["Start", ...numbers, "Next"], goToScene);
  chooser("head", numbers.map((n) => `Head ${n}`), numbers, (head) => explore({ head }));
  listen();
  arrange(phone.matches);
  wants3D = !still.matches;
  await describeDownload();

  input.placeholder = saved.text;
  countCharacters();
  // ?t=12.5 opens the show frozen at that second.
  const asked = new URLSearchParams(location.search).get("t");
  const program = flight(staged(saved));
  if (asked && Number.isFinite(Number(asked))) perform(program, Number(asked), false);
  else {
    const play = firstVisit();
    firstShow = play;
    perform(program, play ? 0 : program.length, play);
  }
  const startButton = $<HTMLButtonElement>("tour-start");
  startButton.dataset.full = `Take the tour (${tourMinutes(program)} min)`;
  startButton.textContent = phone.matches ? "Tour" : startButton.dataset.full;
  startButton.disabled = false;
  status("");

  for (const text of STARTERS) {
    const button = element("button", text.replaceAll("\n", "↵ "));
    button.addEventListener("click", () => {
      input.value = text;
      typed();
    });
    // The keyboard stays up if it is up.
    button.addEventListener("mousedown", (e) => e.preventDefault());
    $("starters").append(button);
  }
  input.addEventListener("input", typed);
  restOnLines(input);
  $("run").addEventListener("mousedown", (e) => e.preventDefault());
  $("run").addEventListener("click", playText);
  loadButton.addEventListener("click", () => void loadModel().then(() => (input.value ? refresh() : undefined), () => {}));
  input.disabled = false;
  loadButton.disabled = false;
  $<HTMLButtonElement>("run").disabled = false;

  // Used by the automated browser test.
  Object.assign(window, {
    insideGpt: {
      load: loadModel,
      run: runText,
      shown: () => now.trace,
      stage: () => stage,
      player: () => player,
      moment: () => moment,
      picked: (trace: Trace, i: number) => repeat(joined(trace, now), now, i),
      cellCentre: (row: number, col: number) => heatmap.cellCentre({ row, col }),
    },
  });
}

document.documentElement.dataset.started = "";
const reload = () => location.reload();
$("retry").addEventListener("click", () => tryAgain());
const slow = setTimeout(() => trouble("This is taking a while. Check your connection, or try again.", reload), STALLED_MS);
start()
  .then(
    () => trouble(),
    (error: Error) => {
      console.error(error);
      document.body.classList.add("failed");
      status("");
      trouble("The show could not load. Check your connection and try again.", reload);
    },
  )
  .finally(() => clearTimeout(slow));
