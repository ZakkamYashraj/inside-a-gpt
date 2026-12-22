# Inside a GPT

A fun project to see what Claude Opus 5.6 and Sonnet 5.6 could build.

[![A short film of the site: the curtains open, characters turn into numbers, beams of light show where the last character looks, ten likely next characters rise on bars, and one is picked.](docs/demo.gif)](https://zakkamyashraj.github.io/inside-a-gpt/)

**Live: https://zakkamyashraj.github.io/inside-a-gpt/**

Watch a small GPT read your text and guess the **next character**, one step at a time. The model
runs in your browser, and every number on screen comes from a real run of it.

## What it shows

- **A guided tour** in eight short stops, for someone who knows nothing about AI.
- **The flight** (25 seconds): each character becomes a list of 384 numbers, passes through six
  blocks, and ends at the ten likeliest next characters. Pick one and the model reads the longer
  text, or let the page finish the word with its top choices.
- **Attention**: where each character looks, for any block and head, as beams of light on a 3D
  stage or as a 2D heatmap. A beam's brightness is linear in the real weight.
- **Your own text**, up to 256 characters. It is not sent anywhere.

It opens on a saved run from the real model, so there is something to see at once (about 1.2 MB).
The model itself, about 24 MB compressed, downloads only when you ask for it, and the browser
keeps it for next time. Phones get the same 3D stage, framed for a tall screen. Devices set to reduce
motion start in 2D.

## How it works

```mermaid
flowchart LR
    T["Your text<br>one token per character"] --> M["The model, in a Web Worker<br>ONNX Runtime, WebAssembly"]
    M --> R["One record of the run<br>numbers after each block, attention, scores"]
    R --> D["3D stage"]
    R --> F["2D view"]
    R --> G["Tour"]
```

The model is exported from PyTorch to ONNX, with its intermediate values as extra outputs. The
3D and 2D views draw from the same record of one run, and tests check that they match.

| | |
|---|---|
| Parameters | 10.7 million |
| Transformer blocks | 6 |
| Attention heads per block | 6 |
| Embedding size | 384 |
| Context | 256 characters |
| Tokenizer | one token per character, 65 characters |
| Training data | [Tiny Shakespeare](https://github.com/karpathy/char-rnn/tree/master/data/tinyshakespeare) |

The model comes from my
[mini-gpt-from-scratch](https://github.com/ZakkamYashraj/mini-gpt-from-scratch) project.

## How accuracy is tested

An automated test runs 20 prompts through the built site and compares the results with values
computed in PyTorch. Largest difference for any single value:

| Value | Downloaded model (float16) | Limit |
|---|---:|---:|
| Logits (raw next-character scores) | 0.0056 | 0.02 |
| Attention weights | 0.0006 | 0.002 |
| Next-character probabilities | 0.0008 | 0.005 |

The limits were set before the test was run, from measurements of rounding in PyTorch
([export/tolerances.py](export/tolerances.py)). The weights are stored as 16-bit numbers to
halve the download.

Other tests check that what is drawn equals the record of the run: beam levels, strip bars,
probability bars, and every fact the tour states.

## Who built what

- **Me:** the requirements, the choices and the approval of each step.
- **[Claude Code](https://claude.com/claude-code):** the exporter, the website, the 3D stage, the
  tests, the tour and this documentation.
- **Claude, in a separate chat:** helped plan the project and review each milestone.
- **The model** is from my earlier project, which was also developed with AI assistance.

## Limits

- The model is small and was trained only on Shakespeare. Its writing often sounds right and
  makes no sense.
- It guesses one **character** at a time, not a word.
- It knows 65 characters: English letters, space, new line and `! $ & ' , - . 3 : ; ?`.
- It reads at most 256 characters. The 3D stage holds 64; longer text is shown in 2D.
- Attention shows where the model looks, not why it chooses a character.
- The show follows the head with the strongest single beam, so it favours focused heads.
- Tested in Chromium, Firefox and WebKit (Safari's engine) on a computer. Real phones and Safari
  itself differ.

## Run it yourself

You need Node 24. The browser tests use Microsoft Edge; set `CI=1` to use Playwright's Chromium.

```bash
cd web
npm ci
npm test              # tokenizer, layout, colour, wording and tour checks
npm run test:browser  # builds the site and tests it, including against PyTorch's values
npm run preview       # then open http://127.0.0.1:4173/inside-a-gpt/
```

`BROWSER=firefox` or `BROWSER=webkit` runs the browser tests there, after
`npx playwright install firefox webkit`. `node tools/media.mjs` remakes the picture and the film
above from the built site. `WIDE_FONT=1` runs the tests with the body font blocked and a wide
one in its place.

Rebuilding the model files also needs Python and the trained checkpoint, which is not in this
repository. It is read from `../Mini-GPT` (or `MINI_GPT_DIR`).

| Command | What it does |
|---|---|
| `python -m pytest` | Checks the exported model against PyTorch |
| `python -m export.make_web_assets` | Rebuilds the model and saved run in `web/public/` |
| `python -m export.make_golden` | Rebuilds the reference values in `fixtures/` |

The plan and the decisions behind it are in [PLAN.md](PLAN.md).

## Licence

The code is MIT ([LICENSE](LICENSE)). Third-party licences are in
[THIRD_PARTY_NOTICES.txt](web/public/THIRD_PARTY_NOTICES.txt).
