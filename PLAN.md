# Inside a GPT: plan

Status: **approved** (character model, art direction A).
**Milestones 1, 2, 3 and 4 are complete** (2026-12-22). The model source is `../Mini-GPT`, read-only.

**Wording rule:** the model predicts the **next character**. The site and README never say "next word".

Labels used below: **[measured]** means I ran it on your checkpoint on 2026-12-22;
**[to verify]** means it is an expectation that a milestone must prove.

## 1. What your model really is

The model comes from my `mini-gpt-from-scratch` project, expected in `../Mini-GPT` and only read.

| Property | Value |
|---|---|
| Checkpoint | `checkpoints/small/best.pt`, 43 MB, loads cleanly, all values finite |
| Which step | 1,750 of 5,000 (lowest validation loss, 1.465) |
| Parameters | 10,745,088, float32 |
| Transformer blocks | 6 |
| Heads per block | 6 (36 in total), each 64 wide |
| Embedding size | 384 |
| Context length | 256 tokens |
| Tokenizer | **Character-level, 65 characters** |
| Block design | LayerNorm, attention, add; then LayerNorm, feed-forward (384 → 1536 → 384, GELU), add |
| Other | Learned position embeddings, no bias terms, output layer shares the token-embedding weights |

Nothing needed for the project is missing. Three facts shape the plan:

1. **One token is one character.** The model predicts the next **character**, never a whole word at once. After `To be, or not to b` it says `e` 91%, `r` 4%, `u` 2%. See section 9.
2. **Only 65 characters exist:** letters, newline, space, and `! $ & ' , - . 3 : ; ?`.
   No digits except 3, no quotes, no brackets, no accents. The input box must explain a
   rejected character, never silently drop it.
3. **Attention weights are already available** from every block and head
   (`GPT.attention_maps`), so no model change is needed to expose them.

The checkpoint is not part of this repository or that one.

## 2. Stack

| | **Recommended:** TypeScript, Vite, Three.js, ONNX Runtime Web | **Alternative:** React, React Three Fiber, hand-written WebGPU inference |
|---|---|---|
| Matching PyTorch | A mature engine runs the graph exported from *your* code | We re-implement every operation, and every one can be wrong |
| Extra download | 14.8 MB uncompressed WebAssembly file **[measured]** | Almost none |
| Browser support | Any modern browser, on the CPU | Needs WebGPU, so also a fallback |
| 3D code | Direct Three.js: more manual, but one concept to learn | Neater components, but React's model on top of Three.js |
| Your learning curve | TypeScript and Three.js | TypeScript, React, Three.js and GPU shaders |

I recommend your choice, without a UI framework. The correctness rule is the hardest one
here, and this stack makes it easiest to prove.

- **Run on the CPU (WebAssembly), not WebGPU.** The model is small: one pass in
  single-threaded PyTorch took about 60 ms for 128 tokens **[measured]**. Browser speed is
  **[to verify]**; the budget is 300 ms for 64 tokens. WebGPU needs a runtime file twice
  the size and adds GPU-specific rounding.
- **Inference runs in a Web Worker** (a background thread), so the camera never stutters.
- **Tests:** pytest for Python, Vitest for TypeScript, Playwright for a real browser.

## 3. Data flow

```text
best.pt ── export script (Python, this repo) ──► model.onnx + tokenizer.json + golden test data
                                                        │
typed text ► tokenizer (TS) ► Web Worker: ONNX Runtime ► "Trace" ► 3D view / 2D view / tour
```

A **Trace** is the one typed object holding everything from a single model run. Both views
read only from it, which is how "never fake data" is enforced in code. It contains:

- token ids, logits, and probabilities for the next character
- attention weights: 6 blocks × 6 heads × T × T
- each token's 384-number vector on entry and after every block
- attention and feed-forward outputs per block

The exporter imports your model code read-only and wraps it to return these extra values.

Planned layout: `export/` (Python), `web/` (site),
`fixtures/` (golden data). This project gets its own Python environment; yours is untouched.

## 4. Model size and proof of correctness

Storage options compared with float32, over 48 validation passages of 256 tokens
(12,288 predictions) **[measured in PyTorch, by rounding the weights]**:

| Weights stored as | Size | Worst probability error | Worst attention error | Same top choice | Same top-10 order |
|---|---:|---:|---:|---:|---:|
| float32 | 43.0 MB | – | – | – | – |
| **float16** | **21.5 MB** | 0.0014 | 0.0008 | 100% | 99.3% |
| int8, per row | 10.7 MB | 0.025 | 0.022 | 99.5% | 81.7% |
| int4, per row | 5.4 MB | 0.49 | 0.36 | 92.1% | 5.9% |

**Recommendation: float16 storage, converted back to float32 when loaded.** It meets the
25 MB limit and is almost indistinguishable. int8 is the fallback if 21.5 MB feels slow,
but it visibly reorders the top-10 bars about one time in five.

The 25 MB target covers the model only. The runtime adds 14.8 MB before compression, so
a first visit is about 36 MB uncompressed. The site will show progress and cache both.

**Tolerances (largest allowed difference for any single value)**

| Check | Logits | Attention | Why |
|---|---:|---:|---|
| float32 ONNX vs PyTorch | 1e-4 | 2e-5 | About 10× ordinary rounding noise (1.2e-5 for logits, 2e-6 for attention **[measured]**) |
| Shipped float16 vs PyTorch | 2e-2 | 2e-3 | About 3× the measured float16 error (5.7e-3 and 8.2e-4) |

1A added tolerances for the other values the site draws, fixed from PyTorch-only
measurements before ONNX Runtime was run (`export/measure_noise.py`, `export/tolerances.py`):

| Check | Residual vectors | Attention output | Feed-forward output | Probabilities |
|---|---:|---:|---:|---:|
| float32 ONNX vs PyTorch | 2e-4 | 4e-5 | 1e-4 | 3e-5 |
| Shipped float16 vs PyTorch | 2e-2 | 5e-3 | 1.5e-2 | 5e-3 |

The float32 check proves the *export* is right. The float16 check then isolates the cost of
shrinking. For float16, probabilities must also agree within 5e-3. The top choice must match
unless PyTorch's own top two are closer than that tolerance.

**Repository size**

- The float32 model is never committed.
- Golden data is capped at **20 MB in total**, enforced by a test.
- The float16 model is committed once, in 1B, after the browser test passed. Commit it again
  only if the checkpoint changes.
- Exports are cleaned of local file paths before they can be published.

**Automated test.** Python writes golden outputs for about 20 prompts: 1 character, 256
characters, newlines, repeated text, every vocabulary character. Playwright loads the real
site files in Chromium and compares every logit and attention weight. To stay under the
cap, golden files hold the internal vectors at a few positions per prompt; the Python test
compares every position against live PyTorch. It also checks that
attention rows sum to 1 and future tokens get exactly 0. GitHub has no checkpoint, so the
golden files are committed, with a hash tying them to `best.pt`.

## 5. The experience, using real values

| Stage | What you see | Real value behind it |
|---|---|---|
| Tokens | Characters become separate tiles (`␣` space, `↵` newline) | Token ids |
| Embedding | Each tile gains a strip of cells | Its 384 numbers |
| Attention (×6 blocks) | Beams from the selected token to earlier ones | Attention weights |
| Feed-forward (×6) | Strips update | Vector before and after |
| Prediction | Ten bars rise | Top 10 probabilities, plus "everything else" |
| Pick | Chosen character joins the text, journey repeats | A fresh model run |

**Honesty rules in the UI**

- **Beam brightness is linear in the weight.** Glow effects and overlapping beams can
  distort that, so beams skip tone mapping, and hover always shows the exact number.
- **Default view: one receiving token at a time.** A 41-character sentence has 30,996
  weights across all heads **[measured]**; drawing them all is unreadable and slow. The UI
  says how many beams are hidden and what share of the weight they carry.
- **Block 2 will look dim, because it is.** Its heads spread attention over about 46
  tokens on average (your `attention_stats.md`). An optional exposure control brightens it
  and shows the multiplier on screen.
- The 384 numbers are shown grouped into averaged cells, labelled as such.
- Positions in space are layout, not data. The legend says so. No random motion.
- Attention shows where a head looks, not *why* the model chose a character. The tour says so.

**Instant start.** The site opens on a small precomputed Trace of one short prompt, made by
the exporter from your checkpoint and labelled **"Saved run from the real model"** (about
1 MB before compression **[to verify]**). The full model downloads only when you type or ask
for it, and the button shows the download size first, runtime included.

**Limits.** 3D input is capped at 64 characters for legibility and 2D at 256. The cap is a
visible counter, because silent trimming would change the prediction.

**Reduced motion** gets the 2D view by default: heatmap, block stepper, and bars, with the same
Trace and the same tour. Phones start in 3D like everyone else (see "Phones" in section 7). Anyone
can switch. Core controls work by keyboard.

## 6. Art direction

**Chosen: A, Black Box Theatre.** The other two are kept for the record.

**Head colours** have the **same perceived lightness** (chosen in the OKLCH colour space),
so no head looks stronger because of its hue: only the attention weight changes how bright a
beam looks. A **single-colour** option is provided. Heads are also labelled by number,
because equal-lightness colours are harder to tell apart with some colour vision. A test
checks that the colours' lightness matches.

All avoid purple gradients and glass cards. All fonts are open-licensed and self-hosted.

### A. Black Box Theatre (chosen)
Your model learned from plays, and attention is literally a spotlight. Blocks are lighting
rigs on a dark stage; tokens are actors; beams are lamps with coloured gels per head.
- **Palette:** stage black `#12110F`, curtain `#5A1A1E`, tungsten `#FFC46B`, chalk `#EDE6D6`, cue green `#4FA37A`
- **Type:** Sofia Sans Extra Condensed (playbill headings), Spline Sans Mono (values)
- **Mood:** hushed, warm, dramatic. The tour reads like cue cards.
- **Risk:** dark and glowing can drift towards generic; hard-edged light and real stage detail prevent it.

### B. Engraved Atlas
A scientific plate you can fly into. Beams are ink lines on pale paper; stronger weight means denser ink.
- **Palette:** plate `#E3E8E1`, ink `#17303A`, verdigris `#2F7F79`, vermilion `#D1432B`, ochre `#C6972F`
- **Type:** IM Fell English (titles), Alegreya Sans (text and values)
- **Mood:** calm, scholarly, precise; the most readable.
- **Risk:** beams would not glow, so it bends your spec from "brightness" to "ink density".

### C. Signal Box
A 1960s railway control panel. Tokens are stations, blocks are panels, attention is lit track.
- **Palette:** enamel green `#2E4A43`, cream `#EFE9D2`, lamp amber `#FFB000`, signal red `#D8352A`, black `#161816`
- **Type:** Overpass (signage), Overpass Mono (values)
- **Mood:** mechanical, playful, tactile.
- **Risk:** track routes suit flat panels, so it gives the weakest sense of flying.

## 7. Milestones

Each ends with a demo and your approval before the next begins.

| # | Deliverable | Done when |
|---|---|---|
| 1A | Exporter, golden data, float32 and float16 checks with ONNX Runtime in Python | Every check is within tolerance; model under 25 MB; golden data under 20 MB; committed |
| 1B | TypeScript tokenizer, Web Worker, bare test page, Playwright browser test, real GitHub Pages deployment, saved-run Trace | Browser test passes for float32 and float16, locally and on the live site |
| 2 | 2D heatmap: saved run on open, type, pick block and head, hover for values | Hovered values equal the Trace; works by keyboard and at phone width |
| 3 | 3D scene for one block, Black Box Theatre | Beams match Trace values in a test; head colours match in lightness; single-colour option; orbit, pause and hover work; 60 fps target, 30 fps floor on integrated graphics |
| 4 | Six-block flight, top-10 next-character bars, pick and repeat | Full loop works; repeated picks do not leak memory; 3D and 2D agree |
| 5 | Guided tour, polish, README and GIF, final deployment | Live site passes the same browser test; reduced-motion and phone checks pass |

**Milestone 1 results.** The site is live at https://zakkamyashraj.github.io/inside-a-gpt/ and
passes the browser test there, within the tolerances in section 4. A visitor downloads about
1 MB for the saved run and about 24 MB more (compressed) for the model and runtime. One run of
64 characters took 41 ms on the development machine. float32 was checked locally only.

**Milestone 2 results.** The 2D attention view is live and passes the browser tests there:
hovered and keyed weights, cell colours, highlighted characters and next-character bars equal
the Trace, and a second visit downloads neither the model nor the runtime. At 256 characters,
redrawing after a key, head change or zoom took about 8 ms on the development machine. Phone
layout was checked in Edge's phone emulation, not on a real phone.

**Milestone 3 results.** The 3D stage is live and passes the browser tests there; the float32 check
runs locally only. Every drawn beam equals the Trace for all 36 heads and all
33 characters of the saved run, and the centre line of the strongest beam is the head's colour
times the weight, to within one screen level. Orbiting on Intel UHD Graphics (144 Hz screen,
1152 by 532 stage) ran at 144 fps with 33 characters and 144 fps with 64; at twice the resolution
it was 140 and 139 fps. The slowest case, 64 characters with all 64 beams at twice the
resolution, ran at 95 fps. Decisions made on the way:

- The site opens on block 5, head 1, and suggests block 1, head 1.
- The selected character steps out beside its own place, which stays as a dashed outline, so no
  tile covers another. Orbiting is limited to about 30 degrees each way for the same reason.
- Zoom narrows the view instead of moving the camera, so it cannot create new overlaps.
- Weak beams are honestly faint. The page says how many are too faint to see, and outlines the
  one pointed at without changing its brightness.

**Milestone 4 storyboard (approved 2026-12-22).** The *lead* is the last character, because the
prediction is read from its vector.

| Scene | Length | What the Trace gives |
|---|---:|---|
| Entrance: characters walk on | 1.8 s | `text`, `ids` |
| Strips: each character becomes a list of numbers | 1.4 s | `residuals[0]`, letter and position already added |
| Block 1 | 4.2 s | `attention`, `attn_out`, `mlp_out` |
| Blocks 2 to 5 | 3.0 s each | the same |
| Block 6 | 2.4 s | the same |
| Finale: ten bars and "everything else" | 3.0 s | softmax of the last row of `logits` |

That is 24.8 s, then the show waits for a pick. Block 1 holds its last picture longest, because it
teaches the pattern. A repeat takes 5.0 s: walk on 0.8, new strip 0.4, six
blocks at 0.4 each, bars 1.4.

- **Captions:** one per act, at most 8 words, for people who know nothing about AI. They say what
  the data shows, never why. One that comes back starts with "Again". Feed-forward is "each character updates on its own"; its technical
  name appears only in the panel.
- **Head shown:** the one with the strongest single beam from the lead. The screen says so.
- **Finale:** the back rows sink, so the bars stand just behind the last row and the camera comes
  close. The ten choices are the largest thing on screen, with the last characters in front. In a
  5 s repeat everyone comes back up for the six blocks.
- **Beams** grow in length, never in brightness. Repeats cut between beams, with no cross-fade and
  fewer than three flashes per second.
- **Acts** differ in set, camera and entrance, never in colour, which already means "head".
- **First pick:** all ten are saved as real runs and one is loaded when picked, so the first repeat
  needs no model. Earlier characters cannot see a later one, so only the new character's values
  are stored.
- **"Finish this word"** repeats top choices up to a space or line break, 16 characters at most.
  The first gets the 5 s repeat and later ones about 1.5 s.
- **Automatic flight:** once per visit, only while the stage is on screen and the tab is active.
  Skip is visible from the first frame.
- **Reduced motion:** the same beats as still pictures, from one seat for the show and one for
  the bars.
- **Limits:** past 64 characters the show continues in 2D. At 256, picking stops. Both say why.
- **Brighten**, in 3D, scales to the selected character's strongest beam, and is offered when that
  is under 0.25. Rows keep their line breaks when a character joins.

**Milestone 4 results.** The six-block show is live and passes the browser tests there; the float32
check runs locally only. The whole show is a function of the Trace and
the time, so playing, stepping and skipping cannot disagree. Browser tests check that:

- at every step, strips, beams and bars equal the Trace, and 3D and 2D say the same;
- lamp numbers are fully in the picture or absent throughout the flight, and at every step all
  characters and words fit, at 1440, 1024 and 780 px;
- 50 picks and 5 replays leave nothing behind on the graphics chip, and memory stays level
  (8 to 9 MB of JavaScript heap);
- the page stays where it was scrolled to, and the stage keeps its size, through a flight, a pick
  and a finished word, at five window sizes;
- at the bars, the ten choices are the largest thing on screen;
- picks, "Finish this word", reduced motion, and the limits at 64 and 256 characters work.

A real-time flight took 24.8 s with a median frame of 6.9 ms on the development machine (144 Hz).
99% of frames took under 8 ms; the slowest took about 60 ms locally and 83 ms on the live site. From the highest seats a lamp can
hang in front of up to 2% of the beams. Phones were checked in emulation only.

**Milestone 5 (published 2026-12-22, not yet announced).**

- **Tour:** eight stops over the show's own timeline, always on the saved run. It never starts by
  itself; its button states the reading time and is pointed out once after the automatic show.
  It keeps the view that was chosen. A test checks each fact it states.
- **Number keys** pick only while the show has the focus, and their labels on stage dim otherwise.
- **Failures** (show or model not loading, a stalled download, no JavaScript) say what happened and
  offer another try.
- **Body font:** self-hosted Sofia Sans (OFL, one 40 kB Latin file), so lines break alike on every
  computer. The space kept by the page is the backup for when it fails to load. A font that cannot
  be fetched no longer stops the show.
- **Safari bug fixed:** spaces typed or pasted into the empty text box became non-breaking spaces.
- **Launch:** link preview (`web/public/preview.jpg`) and demo GIF, both made from the built site by
  `web/tools/media.mjs`.
- **Checks:** Chromium, Firefox and Playwright's WebKit; an automated accessibility scan; 320 px and
  200% zoom; a 1.6 Mbit/s first visit showed words in 1.2 s and the saved run in 7.6 s on this
  computer. Real phones and real Safari are untested.

**Phones (published 2026-12-23, not yet announced).** This replaces the rule that phones start in 2D.

- **One screen that does not scroll:** a slim bar, the stage, one row of buttons, and the text box with
  Run. Everything else is in a menu that slides up. On its side, the controls stand beside the stage.
- **Framing:** rows of at most 10 characters (14 sideways), spaced to fill the height. The view stays
  close to the last 6 to 8 characters and pulls back when a beam reaches further. Rows with no part
  in a close view are dimmed, never one that a beam goes to.
- **Beams** peak just above the row behind, or above the row they go to. A test follows every beam of
  the saved run and all ten picks, in every block, at six screen sizes.
- **Finale:** two rows of five on one scale, each at least 44 by 44 px to touch.
- **Typing** before the download shows plain characters and no numbers, since there are none yet.
  Only Run starts the download, and its button says how large it is.
- **Text box:** text that wraps shows exactly two whole lines, scrolled to the end, never part of one.
- **Battery:** at most 1.2 million pixels, and nothing is drawn while nothing moves, or while the
  stage is out of sight. If 3D stays under about 20 frames a second at the lowest resolution, the
  show goes on in 2D and says so.
- **Checks:** the live site passes the browser tests, and the phone tests in WebKit too. The keyboard,
  the notch and Safari's toolbar have only been simulated, so this version still needs a real phone.
- **Rule for tests:** never expect movement within a fixed short time, because GitHub's machine draws
  about 7 frames a second. Wait for it instead (`web/tests/moving.ts`). A check that nothing is drawn
  stays at exactly 0.

## 8. Biggest risks

| Risk | Why it matters | Response |
|---|---|---|
| **Character tokens disappoint** | Each pick adds one character, so one word takes several journeys | Say "next character" everywhere; offer "finish this word"; after the first full flight, repeats use a short version |
| **Beam clutter or misleading glow** | It is the central visual, and pretty effects can break "brightness = weight" | One receiving token by default; build the honest 2D view first and compare against it |
| **Export or float16 behaves differently in the browser** | My float16 numbers come from PyTorch, not ONNX Runtime Web | Milestone 1 tests exactly this before any visuals exist |
| **New tool versions** | You use Python 3.14 and PyTorch 2.14. Export packages resolve for them, but I have not installed or run them | Do the export first; pin versions; use an older Python for export only if needed |
| **GitHub Pages limits** | It cannot set the headers that multi-threaded WebAssembly needs, and serves from a sub-path | Design for one thread; test under the sub-path from milestone 1 |
| **Slow laptops** | 36 heads, labels and effects add up | Instanced drawing, capped resolution, automatic drop in effects, 2D fallback |
| **Expectations of quality** | It is a small Shakespeare model and will write odd text | Say so plainly on the site; offer good starter prompts |

Publishing the site makes the model weights public. The code is MIT-licensed.

## 9. Decisions

1. **Model:** the 10.7M character model. A "finish this word" button repeats real
   top-choice next-character predictions until a space.
2. **Art direction:** A, Black Box Theatre.
