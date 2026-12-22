/** The finale: ten characters standing on bars as tall as their probability, and one bar for everything else. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Theme } from "../theme";
import { TILE, type Layout, type Point } from "./layout";
import { box, canvasTexture, type Dimensions } from "./set";
import { shortPercent, type finaleBars } from "./show";

const REST = "#8a8375";
const WIDTH = 1.34;
const LABEL = { width: 1.8, height: 1.05 };

export interface Bars {
  group: THREE.Group;
  /** Where each of the ten characters stands: the top of its bar. */
  tops: Point[];
  /** Each bar's height as drawn, and the height of the whole axis. "Everything else" is last. */
  heights: number[];
  full: number;
}

export function buildBars({ best, rest, others, axis, picked }: ReturnType<typeof finaleBars> & { picked?: number }, layout: Layout, d: Dimensions, theme: Theme): Bars {
  const group = new THREE.Group();
  const back = layout.rows.length - 1;
  // They stand on their own platform, behind and above the last row.
  const floor = back * layout.up + layout.plinth + TILE.height + 0.75;
  const z = d.back + 1.3;
  const all = [...best.map((b) => b.p), rest];
  // As tall as fits, with room for whoever stands on the tallest bar.
  const room = d.top - floor - 0.45;
  const full = Math.min(room, (room - TILE.height) / (Math.max(...all) / axis));
  const heights = all.map((p) => (p / axis) * full);
  const step = (d.half * 2 - 2.6) / (all.length + 0.6);
  const x = (i: number) => (i - (all.length - 1) / 2 + (i === best.length ? 0.6 : 0)) * step + 0.2;

  const left = x(0) - step * 0.6;
  const right = x(best.length) + step * 0.6;
  const middle = (left + right) / 2;
  const plain = (geometry: THREE.BufferGeometry, colour: string) => group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour })));
  plain(box(right - left + 0.8, floor, 1.1, middle, floor / 2, z), "#100f0d");
  plain(box(right - left + 0.8, 0.07, 0.06, middle, floor - 0.035, z + 0.56), "#7d5c38");

  // The same axis lines run behind every bar, so heights can be compared.
  const marks = [0.5, 1].map((share) => ({ y: floor + share * full, text: `${axis * share * 100}%` }));
  plain(mergeGeometries(marks.map(({ y }) => box(right - left, 0.03, 0.02, middle, y, z - 0.6))), "#4d463b");

  const front = (colour: string, list: number[]) => {
    // Once someone has been picked, the bars have done their job.
    const shade = new THREE.Color(colour).multiplyScalar(picked === undefined ? 1 : 0.16);
    const geometry = mergeGeometries(
      list.map((i) => {
        const bar = box(WIDTH, heights[i], 0.9, x(i), floor + heights[i] / 2, z);
        const normal = bar.attributes.normal;
        const paint = new Float32Array(normal.count * 3);
        for (let k = 0; k < normal.count; k++) {
          const light = normal.getZ(k) > 0.5 ? 1 : normal.getY(k) > 0.5 ? 0.75 : 0.3;
          paint.set([shade.r * light, shade.g * light, shade.b * light], k * 3);
        }
        return bar.setAttribute("color", new THREE.BufferAttribute(paint, 3));
      }),
    );
    group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true })));
  };
  front(theme.tungsten, best.map((_, i) => i).filter((i) => i !== picked));
  front(REST, [best.length]);

  // Under each bar: its key, and its probability.
  const cell = { w: 360, h: 210 };
  const labels = canvasTexture(cell.w * all.length, cell.h, (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    all.forEach((p, i) => {
      const at = cell.w * (i + 0.5);
      c.fillStyle = theme.chalk;
      c.font = `700 88px ${theme.value}`;
      c.fillText(shortPercent(p), at, 52);
      if (i === best.length) return;
      c.strokeStyle = c.fillStyle = "#a9a294";
      c.lineWidth = 5;
      c.strokeRect(at - 42, 112, 84, 84);
      c.font = `600 62px ${theme.value}`;
      c.fillText(String((i + 1) % 10), at, 158);
    });
  });
  const planes = all.map((_, i) => {
    const plane = new THREE.PlaneGeometry(LABEL.width, LABEL.height).translate(x(i), floor - 0.1 - LABEL.height / 2, z + 0.57);
    const { uv } = plane.attributes;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / all.length);
    return plane;
  });
  group.add(new THREE.Mesh(mergeGeometries(planes), new THREE.MeshBasicMaterial({ map: labels, transparent: true })));

  const text = (words: string[], width: number, height: number, at: Point) => {
    const map = canvasTexture(Math.round(width * 200), Math.round(height * 200), (c) => {
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#c9c1b1";
      const line = (height * 200) / words.length;
      words.forEach((word, i) => {
        c.font = `${i ? 500 : 700} ${line * 0.78}px ${theme.heading}`;
        c.fillText(word, width * 100, line * (i + 0.55));
      });
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map, transparent: true }));
    plane.position.set(...at);
    group.add(plane);
  };
  for (const { y, text: mark } of marks) text([mark], 1.5, 0.72, [left - 0.85, y, z - 0.5]);
  text(["Everything else", `${others} characters`], 2.9, 1.35, [x(best.length), floor + heights[best.length] + 0.8, z + 0.2]);

  return { group, tops: best.map((_, i): Point => [x(i), floor + heights[i], z + 0.2]), heights, full };
}
