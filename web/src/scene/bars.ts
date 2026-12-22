/** The finale: ten characters standing on bars as tall as their probability, and one bar for everything else. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Theme } from "../theme";
import { ROW, TILE, type Point } from "./layout";
import { box, canvasTexture, type Dimensions } from "./set";
import { shortPercent, type finaleBars } from "./show";

/** How clearly the number keys show while they would do nothing. */
const KEYS_OFF = 0.22;
/** Dark and thin, because it is not a choice. */
const REST = "#454037";
/** Room for the bars and whoever stands on them, in steps from bar to bar. More where the picture is less wide. */
const tall = (aspect: number) => Math.min(4.2, Math.max(2.4, 13.2 / aspect - 1.9));
/** The widest step from bar to bar. A short text has a narrower stage. */
const STEP = 1.9;

export interface Bars {
  group: THREE.Group;
  /** Show the number keys as usable or not. */
  keys(on: boolean): void;
  /** Bring the platform up from below, grow the bars, and dim them once they have done their job. */
  set(state: { in: number; rise: number; dim: boolean }): void;
  /** Where each of the ten characters stands: the top of its bar. */
  tops: Point[];
  /** Each bar's height as drawn, and the height of the whole axis. "Everything else" is last. */
  heights: number[];
  /** How large the ten characters are, next to those of the text. */
  size: number;
  full: number;
  /** Around each choice: its character, bar and label. Opposite corners. */
  boxes: [Point, Point][];
  /** Around all of it, words included. Opposite corners. */
  frame: [Point, Point];
}

/** `crowd` is the ten characters, in the given size, standing on the full bars. It rides up on them. `kept` rows of text stay in front. `aspect` is the picture's width over its height. */
export function buildBars(run: ReturnType<typeof finaleBars>, kept: number, aspect: number, d: Dimensions, theme: Theme, crowd: (tops: Point[], size: number) => THREE.Object3D): Bars {
  if (d.tall) return tallBars(run, kept, aspect, theme, crowd);
  const { best, rest, others, axis } = run;
  const group = new THREE.Group();
  const standing = new THREE.Group();
  /** Values are written only once the bars have reached them. */
  const written = new THREE.Group();
  const shaded: THREE.MeshBasicMaterial[] = [];
  group.add(standing, written);
  const all = [...best.map((b) => b.p), rest];
  const step = Math.min(STEP, (d.half * 2 - 1.6) / (all.length + 0.6));
  // The choices are larger than the characters of the text.
  const size = 0.78 * step;
  const [WIDTH, REST_WIDTH] = [0.84 * step, 0.4 * step];
  const LABEL = { width: 1.11 * step, height: 0.65 * step };
  // They stand on their own platform, just behind and above the rows that stay.
  const floor = (kept - 1) * ROW.up + ROW.plinth + TILE.height + LABEL.height + 0.1;
  const z = -(kept - 1) * ROW.back - 1.9;
  // Below the top curtain.
  const ROOM = Math.min(tall(aspect) * step, Math.max(tall(Infinity) * step, d.top - floor - 0.6));
  // As tall as fits, with room for whoever stands on the tallest bar, and for the words over the last one.
  const full = Math.min(ROOM, ...best.map(({ p }) => (ROOM - TILE.height * size) / (p / axis)), (ROOM - 1.35) / (rest / axis));
  const heights = all.map((p) => (p / axis) * full);
  const x = (i: number) => (i - (all.length - 1) / 2 + (i === best.length ? 0.6 : 0)) * step + 0.2;

  const left = x(0) - step * 0.6;
  const right = x(best.length) + step * 0.6;
  const middle = (left + right) / 2;
  const plain = (geometry: THREE.BufferGeometry, colour: string) => group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour })));
  plain(box(right - left + 0.8, floor, 1.1, middle, floor / 2, z), "#100f0d");
  plain(box(right - left + 0.8, 0.07, 0.06, middle, floor - 0.035, z + 0.56), "#7d5c38");

  // The same axis lines run behind every bar, so heights can be compared.
  const gap = axis > 0.5 ? 25 : axis > 0.2 ? 10 : 5;
  const end = Math.round(axis * 100);
  const steps = Array.from({ length: Math.floor(end / gap) }, (_, i) => (i + 1) * gap).filter((v) => end - v >= gap / 2 || v === end);
  const marks = [...new Set([...steps, end])].map((v) => ({ y: floor + (v / end) * full, text: `${v}%` }));
  plain(mergeGeometries(marks.map(({ y }) => box(right - left, 0.03, 0.02, middle, y, z - 0.6))), "#4d463b");

  const front = (colour: string, list: number[]) => {
    const shade = new THREE.Color(colour);
    const geometry = mergeGeometries(
      list.map((i) => {
        const bar = box(i === best.length ? REST_WIDTH : WIDTH, heights[i], 0.9, x(i), heights[i] / 2, z);
        const normal = bar.attributes.normal;
        const paint = new Float32Array(normal.count * 3);
        for (let k = 0; k < normal.count; k++) {
          const light = normal.getZ(k) > 0.5 ? 1 : normal.getY(k) > 0.5 ? 0.75 : 0.3;
          paint.set([shade.r * light, shade.g * light, shade.b * light], k * 3);
        }
        return bar.setAttribute("color", new THREE.BufferAttribute(paint, 3));
      }),
    );
    const material = new THREE.MeshBasicMaterial({ vertexColors: true });
    shaded.push(material);
    standing.add(new THREE.Mesh(geometry, material));
  };
  front(theme.tungsten, best.map((_, i) => i));
  front(REST, [best.length]);

  // Under each bar: its key, and its probability.
  const cell = { w: 360, h: 210 };
  const labels = canvasTexture(cell.w * all.length, cell.h, (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    all.forEach((p, i) => {
      const at = cell.w * (i + 0.5);
      c.fillStyle = i === best.length ? "#8a8375" : theme.chalk;
      c.font = `700 88px ${theme.value}`;
      c.fillText(shortPercent(p), at, 52);
    });
  });
  // The number keys are a layer of their own, so that they can fade when they would do nothing.
  const keyBoxes = canvasTexture(cell.w * all.length, cell.h, (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.strokeStyle = c.fillStyle = theme.chalk;
    c.lineWidth = 5;
    c.font = `600 62px ${theme.value}`;
    best.forEach((_, i) => {
      const at = cell.w * (i + 0.5);
      c.strokeRect(at - 42, 112, 84, 84);
      c.fillText(String((i + 1) % 10), at, 158);
    });
  });
  const planes = all.map((_, i) => {
    const plane = new THREE.PlaneGeometry(LABEL.width, LABEL.height).translate(x(i), floor - 0.1 - LABEL.height / 2, z + 0.57);
    const { uv } = plane.attributes;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / all.length);
    return plane;
  });
  const under = mergeGeometries(planes);
  const keyMaterial = new THREE.MeshBasicMaterial({ map: keyBoxes, transparent: true, opacity: KEYS_OFF });
  const keyMesh = new THREE.Mesh(under.clone().translate(0, 0, 0.002), keyMaterial);
  written.add(new THREE.Mesh(under, new THREE.MeshBasicMaterial({ map: labels, transparent: true })), keyMesh);
  const keys = (on: boolean) => void (keyMaterial.opacity = on ? 0.95 : KEYS_OFF);

  const text = (parent: THREE.Group, words: string[], width: number, height: number, at: Point) => {
    const map = canvasTexture(Math.round(width * 200), Math.round(height * 200), (c) => {
      c.textAlign = "center";
      c.textBaseline = "middle";
      if (words.length > 1) {
        // The axis lines stop behind these words.
        c.fillStyle = "#100f0d";
        c.fillRect(0, 0, width * 200, height * 200);
      }
      c.fillStyle = words.length > 1 ? "#9a9284" : "#c9c1b1";
      const line = (height * 200) / words.length;
      words.forEach((word, i) => {
        c.font = `${i ? 500 : 700} ${line * (words.length > 1 ? 0.7 : 0.78)}px ${theme.heading}`;
        c.fillText(word, width * 100, line * (i + 0.55), width * 190);
      });
    });
    // No depth is written: on a fine axis the boxes of neighbouring values overlap, and their digits would flicker.
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    plane.position.set(...at);
    parent.add(plane);
  };
  for (const { y, text: mark } of marks) text(group, [mark], 1.3, 0.62, [left - 0.75, y, z - 0.5]);
  text(written, ["Everything else", `${others} others, not a choice`], 3.1, 1.2, [x(best.length), floor + heights[best.length] + 0.72, z + 0.2]);

  const boxes = best.map((_, i): [Point, Point] => [
    [x(i) - step * 0.47, floor - 0.12 - LABEL.height, z + 0.57],
    [x(i) + step * 0.47, floor + heights[i] + TILE.height * size + 0.08, z + 0.45],
  ]);
  const tops = best.map((_, i): Point => [x(i), floor + heights[i], z + 0.2]);
  const people = crowd(tops, size);
  group.add(people);
  standing.position.y = floor;
  const set: Bars["set"] = ({ in: up, rise, dim }) => {
    group.visible = up > 0;
    group.position.y = -(1 - up) * (floor + ROOM + 1);
    // The bars start as thin plates, since nothing can be scaled to exactly zero.
    standing.scale.y = Math.max(rise, 0.001);
    people.userData.place((i: number) => floor + heights[i] * rise);
    written.visible = rise === 1;
    for (const material of shaded) material.color.setScalar(dim ? 0.16 : 1);
  };
  return { group, keys, set, tops, heights, size, full, boxes, frame: [[left - 1.4, 0, z], [right + 0.8, floor + ROOM, z]] };
}

/** Choices to a row on an upright phone. */
const ACROSS = 5;

/**
 * The same bars on an upright phone, where ten in a line would be too narrow to touch: one to five
 * above, six to ten below, on one shared scale. "Everything else" stands beside the upper five.
 */
function tallBars({ best, rest, others, axis }: ReturnType<typeof finaleBars>, kept: number, aspect: number, theme: Theme, crowd: (tops: Point[], size: number) => THREE.Object3D): Bars {
  const group = new THREE.Group();
  const written = new THREE.Group();
  const shaded: THREE.MeshBasicMaterial[] = [];
  group.add(written);
  const all = [...best.map((b) => b.p), rest];
  const step = 1.9;
  const size = 1.15;
  const [WIDTH, REST_WIDTH] = [0.84 * step, 0.5 * step];
  const LABEL = { width: 0.98 * step, height: 0.72 };
  /** The height of the whole axis, the same for both rows: as tall as the shape of the picture allows. */
  const full = Math.min(6.4, Math.max(3.4, 10 / aspect - 8.5));
  const heights = all.map((p) => (p / axis) * full);
  const z = -(kept - 1) * ROW.back - 1.9;
  const column = (i: number) => (i === best.length ? ACROSS : i % ACROSS);
  const x = (i: number) => (column(i) - ACROSS / 2) * step + (i === best.length ? 0.15 : 0);
  const low = (kept - 1) * ROW.up + ROW.plinth + TILE.height + LABEL.height + 0.15;
  const tallest = Math.max(...heights.slice(ACROSS, best.length));
  const high = low + tallest + TILE.height * size + LABEL.height + 0.35;
  const floors = all.map((_, i) => (i >= ACROSS && i < best.length ? low : high));
  const left = x(0) - step * 0.55;
  const right = x(best.length) + step * 0.5;
  const middle = (left + right) / 2;
  const plain = (geometry: THREE.BufferGeometry, colour: string) => group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour })));
  plain(box(right - left + 0.4, low, 1.1, middle, low / 2, z), "#100f0d");
  plain(box(right - left + 0.4, LABEL.height + 0.14, 1.1, middle, high - (LABEL.height + 0.14) / 2, z), "#100f0d");
  for (const floor of [low, high]) plain(box(right - left + 0.4, 0.07, 0.06, middle, floor - 0.035, z + 0.56), "#7d5c38");

  const gap = axis > 0.5 ? 25 : axis > 0.2 ? 10 : 5;
  const end = Math.round(axis * 100);
  const marks = Array.from({ length: Math.floor(end / gap) }, (_, i) => (i + 1) * gap);
  const lines = [low, high].flatMap((floor) =>
    marks
      .map((v) => ({ y: floor + (v / end) * full, text: `${v}%` }))
      // The lower row's lines stop under the upper row's platform.
      .filter(({ y }) => floor === high || y < high - LABEL.height - 0.4),
  );
  if (lines.length) plain(mergeGeometries(lines.map(({ y }) => box(right - left, 0.03, 0.02, middle, y, z - 0.6))), "#4d463b");

  /** One mesh for each row, so that each grows from its own floor. */
  const rising = [low, high].map((floor) => {
    const holder = new THREE.Group();
    holder.position.y = floor;
    group.add(holder);
    for (const [colour, rests] of [[theme.tungsten, false], [REST, true]] as const) {
      const list = all.map((_, i) => i).filter((i) => floors[i] === floor && (i === best.length) === rests);
      if (!list.length) continue;
      const shade = new THREE.Color(colour);
      const geometry = mergeGeometries(
        list.map((i) => {
          const bar = box(rests ? REST_WIDTH : WIDTH, heights[i], 0.9, x(i), heights[i] / 2, z);
          const normal = bar.attributes.normal;
          const paint = new Float32Array(normal.count * 3);
          for (let k = 0; k < normal.count; k++) {
            const light = normal.getZ(k) > 0.5 ? 1 : normal.getY(k) > 0.5 ? 0.75 : 0.3;
            paint.set([shade.r * light, shade.g * light, shade.b * light], k * 3);
          }
          return bar.setAttribute("color", new THREE.BufferAttribute(paint, 3));
        }),
      );
      const material = new THREE.MeshBasicMaterial({ vertexColors: true });
      shaded.push(material);
      holder.add(new THREE.Mesh(geometry, material));
    }
    return holder;
  });

  const cell = { w: 360, h: Math.round((360 * LABEL.height) / LABEL.width) };
  const labels = canvasTexture(cell.w * all.length, cell.h, (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    all.forEach((p, i) => {
      c.fillStyle = i === best.length ? "#8a8375" : theme.chalk;
      c.font = `700 104px ${theme.value}`;
      c.fillText(shortPercent(p), cell.w * (i + 0.5), cell.h / 2, cell.w - 10);
    });
  });
  const planes = all.map((_, i) => {
    const plane = new THREE.PlaneGeometry(LABEL.width, LABEL.height).translate(x(i), floors[i] - 0.1 - LABEL.height / 2, z + 0.57);
    const { uv } = plane.attributes;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / all.length);
    return plane;
  });
  written.add(new THREE.Mesh(mergeGeometries(planes), new THREE.MeshBasicMaterial({ map: labels, transparent: true })));

  const words = ["Everything", "else", `${others} others,`, "not a choice"];
  const note = { width: 1.75, height: 1.9 };
  const map = canvasTexture(Math.round(note.width * 200), Math.round(note.height * 200), (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    const line = (note.height * 200) / words.length;
    words.forEach((word, i) => {
      c.fillStyle = i < 2 ? "#c9c1b1" : "#9a9284";
      c.font = `${i < 2 ? 700 : 500} ${line * 0.86}px ${theme.heading}`;
      c.fillText(word, note.width * 100, line * (i + 0.55), note.width * 195);
    });
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(note.width, note.height), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  sign.position.set(x(best.length), high + heights[best.length] + note.height / 2 + 0.1, z + 0.2);
  written.add(sign);

  const boxes = best.map((_, i): [Point, Point] => [
    [x(i) - step * 0.49, floors[i] - 0.12 - LABEL.height, z + 0.57],
    [x(i) + step * 0.49, floors[i] + heights[i] + TILE.height * size + 0.08, z + 0.45],
  ]);
  const tops = best.map((_, i): Point => [x(i), floors[i] + heights[i], z + 0.2]);
  const people = crowd(tops, size);
  group.add(people);
  const top = high + Math.max(...heights.slice(0, ACROSS).map((h) => h + TILE.height * size), heights[best.length] + note.height);
  const set: Bars["set"] = ({ in: up, rise, dim }) => {
    group.visible = up > 0;
    group.position.y = -(1 - up) * (top + 1);
    for (const holder of rising) holder.scale.y = Math.max(rise, 0.001);
    people.userData.place((i: number) => floors[i] + heights[i] * rise);
    written.visible = rise === 1;
    for (const material of shaded) material.color.setScalar(dim ? 0.16 : 1);
  };
  // A phone has no number keys to show.
  return { group, keys: () => {}, set, tops, heights, size, full, boxes, frame: [[left - 0.2, 0, z], [right + 0.2, top, z]] };
}
