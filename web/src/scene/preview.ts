/** Stage one of milestone 3: the still opening shot, on its own page that is not published. */
import { loadSavedTrace } from "../saved";
import { readTheme } from "../theme";
import { attentionRow } from "../trace";
import { describeCharacter } from "../view/character";
import { parseHex, heatColour } from "../view/format";
import { HEAD_COLOURS, tooFaint } from "./colours";
import { Stage, type View } from "./stage";
import "../style.css";

const [BLOCK, HEAD] = [4, 0];
const view = (new URLSearchParams(location.search).get("view") ?? "front") as View;

const trace = await loadSavedTrace(import.meta.env.BASE_URL);
const theme = readTheme();
await Promise.all([document.fonts.load(`700 20px ${theme.value}`), document.fonts.load(`800 20px ${theme.heading}`)]);
const chars = Array.from(trace.text);
const from = chars.length - 1;
const stage = new Stage(document.getElementById("stage")!, theme, trace, BLOCK, HEAD, from);
stage.look(view);

document.getElementById("character")!.textContent = describeCharacter(attentionRow(trace, BLOCK, HEAD, from), from, chars);
const faint = stage.beams.filter((b) => tooFaint(heatColour(b.weight, 1, parseHex(theme.stage), HEAD_COLOURS[HEAD]))).length;
document.getElementById("notes")!.textContent =
  `Block ${BLOCK + 1}, head ${HEAD + 1}. Showing the ${stage.beams.length} strongest beams` +
  `${faint ? `; ${faint} of them are too faint to see` : ""}. ` +
  `${stage.hidden} beams hidden, carrying ${(stage.hiddenShare * 100).toFixed(1)}% of the weight.`;
addEventListener("resize", () => stage.look(view));
Object.assign(window, { stage, ready: true });
