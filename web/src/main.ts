/** A bare test page: proof that real values reach the browser. Visuals come later. */
import { ModelClient } from "./model";
import { fetchOk, loadSavedTrace } from "./saved";
import { CharTokenizer } from "./tokenizer";
import { attentionRow, nextCharacterProbabilities, top, visible, type Trace } from "./trace";
import "./style.css";

declare const __COMPRESSED_BYTES__: number;

const BASE = import.meta.env.BASE_URL;
const MAX_TOKENS = 256;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("text");
const loadButton = $<HTMLButtonElement>("load");
const blockSelect = $<HTMLSelectElement>("block");
const headSelect = $<HTMLSelectElement>("head");

let tokenizer: CharTokenizer;
let info: { file: string; bytes: number; sha256: string };
let shown: Trace;
let client: ModelClient | undefined;
let loading: Promise<ModelClient> | undefined;

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1) + " MB";
const status = (text: string) => ($("status").textContent = text);

function render(trace: Trace, ms?: number): void {
  shown = trace;
  const characters = Array.from(trace.text);
  $("source").textContent =
    trace.source === "saved"
      ? "Saved run from the real model (computed in advance with PyTorch)"
      : `Live run in your browser${ms === undefined ? "" : ` (${ms.toFixed(0)} ms)`}`;
  $("tokens").textContent = characters.map(visible).join(" ");

  const probabilities = nextCharacterProbabilities(trace);
  const best = top(probabilities, 10);
  const rest = 1 - best.reduce((sum, b) => sum + b.p, 0);
  $("next").replaceChildren(
    ...best.map((b) => row(visible(tokenizer.chars[b.id]), b.p)),
    row("everything else", Math.max(0, rest)),
  );

  const to = characters.length - 1;
  const weights = attentionRow(trace, blockSelect.selectedIndex, headSelect.selectedIndex, to);
  $("attention").replaceChildren(...characters.map((c, i) => row(`${i + 1}. ${visible(c)}`, weights[i])));
}

function row(label: string, value: number): HTMLTableRowElement {
  const tr = document.createElement("tr");
  tr.insertCell().textContent = label;
  tr.insertCell().textContent = value.toFixed(4);
  return tr;
}

/** Download the model once, the first time it is wanted. */
function loadModel(otherUrl?: string): Promise<ModelClient> {
  loading ??= (async () => {
    // The checksum belongs to the published model; the test may load another file.
    const url = otherUrl ?? `${BASE}model/${info.file}`;
    const sha256 = otherUrl ? undefined : info.sha256;
    loadButton.disabled = true;
    const next = new ModelClient();
    await next.load(
      url,
      (received) => status(`Downloading model: ${megabytes(received)} of ${megabytes(info.bytes)}`),
      sha256,
    );
    status("Model ready.");
    loadButton.textContent = "Model loaded";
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
  const model = client ?? (await loadModel());
  const { outputs, ms } = await model.run(encoded.ids);
  return { trace: { source: "live", text, ids: encoded.ids, outputs }, ms };
}

// Run the newest text only: typing faster than the model must not queue old runs.
let busy = false;
async function refresh(): Promise<void> {
  const text = input.value;
  const encoded = tokenizer.encode(text, MAX_TOKENS);
  $("count").textContent = `${Array.from(text).length} / ${MAX_TOKENS} characters`;
  $("problem").textContent = encoded.ok || text === "" ? "" : encoded.message;
  if (!encoded.ok || busy) return;
  busy = true;
  try {
    const { trace, ms } = await runText(text);
    render(trace, ms);
  } catch (error) {
    status((error as Error).message);
    busy = false;
    return;
  }
  busy = false;
  if (input.value !== text) await refresh();
}

async function start(): Promise<void> {
  const [vocabulary, modelInfo, saved] = await Promise.all([
    fetchOk(`${BASE}tokenizer.json`).then((r) => r.json()),
    fetchOk(`${BASE}model/model.json`).then((r) => r.json()),
    loadSavedTrace(BASE),
  ]);
  tokenizer = new CharTokenizer(vocabulary.chars);
  info = modelInfo;

  const [blocks, heads] = saved.outputs.attention.shape;
  for (let i = 0; i < blocks; i++) blockSelect.add(new Option(`Block ${i + 1}`));
  for (let i = 0; i < heads; i++) headSelect.add(new Option(`Head ${i + 1}`));

  const size = `about ${Math.round(__COMPRESSED_BYTES__ / 1e6)} MB compressed download`;
  loadButton.textContent = `Load model (${size})`;
  $("size").textContent = `Typing or pressing the button downloads the model and its runtime: ${size}.`;
  render(saved);

  input.addEventListener("input", () => void refresh());
  loadButton.addEventListener("click", () => void loadModel().then(refresh, () => {}));
  blockSelect.addEventListener("change", () => render(shown));
  headSelect.addEventListener("change", () => render(shown));
  input.disabled = false;
  loadButton.disabled = false;

  // Used by the automated browser test.
  Object.assign(window, { insideGpt: { load: loadModel, run: runText, shown: () => shown } });
}

start().catch((error: Error) => status(error.message));
