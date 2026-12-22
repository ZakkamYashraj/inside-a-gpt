# Inside a GPT

A website that shows what happens inside a small GPT as it predicts the **next character**.
You type some text, a model with 10.7 million parameters trained on Shakespeare runs in your
browser, and every number you see comes from that run.

**Current state:** a 25-second flight through all six blocks, ending at the ten likeliest next
characters. Pick one, and the model reads the longer text. A guided tour is still to come.
The plan is in [PLAN.md](PLAN.md).

## What you can do today

- See a saved run from the real model as soon as the page opens, with no large download.
- Type your own text. The model then downloads (about 24 MB, compressed download) and runs on
  your own device. Your text is not sent anywhere. The browser keeps the download, so a
  later visit does not fetch it again.
- Watch the flight, or go through it step by step. Then pick the next character, or let the page
  finish the word with the model's top choices. The first pick is a saved run; after that the
  model downloads.
- See where each character looks, for any block and head, on a 3D stage: characters are tiles,
  and beams of light run from one character to the ones it looks at. A beam's brightness is
  linear in the real weight. Turn, zoom, and point at anything for its value.
- Switch to a 2D heatmap of the same text, character, block and head. Phones and devices set to
  reduce motion start there, and download the 3D code (about 145 kB compressed) only if you switch.
  The stage holds up to 64 characters; longer text is shown in 2D.
- Read the top ten probabilities for the next character.

The model knows 65 characters: English letters, space, new line and `! $ & ' , - . 3 : ; ?`.
It reads at most 256 characters. It is small, so it writes odd text.

## The model

| | |
|---|---|
| Transformer blocks | 6 |
| Attention heads per block | 6 |
| Embedding size | 384 |
| Context | 256 characters |
| Tokenizer | one token per character |
| Training data | Tiny Shakespeare |

It comes from my [mini-gpt-from-scratch](https://github.com/ZakkamYashraj/mini-gpt-from-scratch)
project.

## Does the browser match PyTorch?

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

## How this was built

I planned and coded this with [Claude Code](https://claude.com/claude-code), with me directing
it: I set the requirements, chose between the options and approved each step. The attention
exercise in [learn/attention.py](learn/attention.py) is mine to write and is still in progress.

## Run it yourself

You need Node 24. The browser test uses Microsoft Edge; set `CI=1` to use Playwright's Chromium.

```bash
cd web
npm ci
npm test              # tokenizer, layout, colour and wording checks
npm run test:browser  # builds the site and compares it with PyTorch's values
npm run preview       # then open http://127.0.0.1:4173/inside-a-gpt/
```

Rebuilding the model files also needs Python and the trained checkpoint, which is not in this
repository. It is read from `../Mini-GPT` (or `MINI_GPT_DIR`).

| Command | What it does |
|---|---|
| `python -m pytest` | Checks the exported model against PyTorch |
| `python -m pytest learn` | Checks the attention exercise in [learn/attention.py](learn/attention.py) |
| `python -m export.make_web_assets` | Rebuilds the model and saved run in `web/public/` |
| `python -m export.make_golden` | Rebuilds the reference values in `fixtures/` |

The attention tests fail until the exercise is done. Until then the site runs the model's
original attention code.
