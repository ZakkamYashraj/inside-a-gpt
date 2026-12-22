/** The lamps, one per head. The chosen one is lit at a fixed strength. Beside each number stands that head's strongest weight. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Theme } from "../theme";
import type { Rgb } from "../view/format";
import { HEAD_COLOURS } from "./colours";
import { box, canvasTexture, type Dimensions } from "./set";

const COUNT = HEAD_COLOURS.length;
/** The plate with a number alone, and with a weight beside it. */
const PLAIN = { width: 0.52, height: 0.52, up: 0.3, pixels: 128 };
const VALUE = { width: 2.67, height: 0.9, up: 0.5, pixels: 380 };
/** How far inside the picture a plate must be before it shows at full strength, in screen units of 2. */
const EDGE = 0.03;

export interface Lamps {
  group: THREE.Group;
  /** `head` -1 leaves every lamp off. Nothing is painted again unless it changed. */
  light(head: number, colours: Rgb[], readings?: string[]): void;
  /** Numbers are fully in the picture or not there at all. `strength` fades them all. `ceiling` is the top of the free part of the picture. */
  frame(camera: THREE.Camera, strength: number, ceiling?: number): void;
  /** The plates showing now, with their corners and strength. For the tests. */
  plates(): { opacity: number; corners: THREE.Vector3[] }[];
}

/** On a narrow stage the lamps hang no wider than the longest row, so all six fit an upright picture. */
export const lampX = (d: Dimensions, i: number) => (i - (COUNT - 1) / 2) * ((d.phone ? (d.half * 2 - 4.4) * 0.95 : d.half * 2 * 0.82) / COUNT);

export function buildLamps(d: Dimensions, theme: Theme): Lamps {
  const group = new THREE.Group();
  const { y, z } = d.rig;
  const length = d.half * 2 + 3;
  const pipes: THREE.BufferGeometry[] = [];
  const pipe = (radius: number, from: THREE.Vector3, to: THREE.Vector3) => {
    const along = to.clone().sub(from);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
    pipes.push(
      new THREE.CylinderGeometry(radius, radius, along.length(), 8)
        .applyQuaternion(turn)
        .translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2),
    );
  };
  const V = (x: number, dy: number) => new THREE.Vector3(x, y + dy, z);
  pipe(0.07, V(-length / 2, 0), V(length / 2, 0));
  pipe(0.07, V(-length / 2, 0.6), V(length / 2, 0.6));
  const bays = Math.round(length / 1.2);
  for (let i = 0; i < bays; i++) {
    const x = (at: number) => (at / bays - 0.5) * length;
    pipe(0.035, V(x(i), i % 2 ? 0.6 : 0), V(x(i + 1), i % 2 ? 0 : 0.6));
  }
  group.add(new THREE.Mesh(mergeGeometries(pipes), new THREE.MeshLambertMaterial({ color: "#5b554c" })));

  const cans: THREE.BufferGeometry[] = [];
  const lenses = Array.from({ length: COUNT }, (_, i) => {
    // Built pointing along +z, then tipped down towards the stage.
    const tip = new THREE.Matrix4().makeRotationX(0.5).setPosition(lampX(d, i), y - 0.62, z + 0.25);
    const can = mergeGeometries([
      new THREE.CylinderGeometry(0.36, 0.27, 0.85, 20, 1, true).rotateX(Math.PI / 2),
      new THREE.CircleGeometry(0.27, 20).rotateY(Math.PI).translate(0, 0, -0.42),
      new THREE.TorusGeometry(0.37, 0.045, 8, 24).translate(0, 0, 0.42),
      box(0.62, 0.28, 0.02, 0, 0.5, 0.52).rotateX(-0.25),
      box(0.04, 0.62, 0.1, -0.44, 0.22, 0),
      box(0.04, 0.62, 0.1, 0.44, 0.22, 0),
      box(0.92, 0.04, 0.1, 0, 0.52, 0),
    ].map((g) => (g.index ? g.toNonIndexed() : g)));
    cans.push(can.applyMatrix4(tip));
    return new THREE.Mesh(new THREE.CircleGeometry(0.33, 28).translate(0, 0, 0.4).applyMatrix4(tip), new THREE.MeshBasicMaterial());
  });
  group.add(new THREE.Mesh(mergeGeometries(cans), new THREE.MeshLambertMaterial({ color: "#4a453d", side: THREE.DoubleSide })), ...lenses);

  // One texture for each kind of plate, repainted in place.
  // A phone's lamps hang closer together, so there the weight goes under the number.
  const stacked = { width: (lampX(d, 1) - lampX(d, 0)) * 0.96, height: 1, up: 0.5, pixels: 220 };
  const kinds = [PLAIN, d.phone ? stacked : VALUE].map((size) => {
    const map = canvasTexture(size.pixels * COUNT, 128, () => {});
    const plates = Array.from({ length: COUNT }, (_, i) => {
      const geometry = new THREE.PlaneGeometry(size.width, size.height).translate(lampX(d, i), y + size.up, z + 0.12);
      const { uv } = geometry.attributes;
      for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / COUNT);
      return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, transparent: true }));
    });
    group.add(...plates);
    return { map, plates, pixels: size.pixels };
  });

  let painted = "";
  let using = 0;
  const light: Lamps["light"] = (head, colours, readings) => {
    const wanted = JSON.stringify([head, colours, readings]);
    if (wanted === painted) return;
    painted = wanted;
    using = readings ? 1 : 0;
    colours.forEach((colour, i) => {
      const strength = i === head ? 1 : 0.2;
      lenses[i].material.color.setRGB(...(colour.map((v) => (v * strength) / 255) as Rgb), THREE.SRGBColorSpace);
    });
    const { map, pixels } = kinds[using];
    const c = (map.image as HTMLCanvasElement).getContext("2d")!;
    c.clearRect(0, 0, pixels * COUNT, 128);
    c.textAlign = "center";
    c.textBaseline = "middle";
    colours.forEach((colour, i) => {
      const lit = i === head;
      if (readings && d.phone) {
        const middle = (i + 0.5) * pixels;
        c.fillStyle = "#1c1a17";
        c.fillRect(i * pixels + 3, 0, pixels - 6, 128);
        c.fillStyle = lit ? `rgb(${colour})` : "#1c1a17";
        c.fillRect(middle - 32, 4, 64, 60);
        c.font = `800 60px ${theme.heading}`;
        c.fillStyle = lit ? theme.stage : "#a9a294";
        c.fillText(String(i + 1), middle, 37);
        c.font = `600 58px ${theme.value}`;
        c.fillStyle = lit ? theme.chalk : "#a9a294";
        return c.fillText(readings[i], middle, 98);
      }
      if (readings) {
        c.fillStyle = "#1c1a17";
        c.fillRect(i * pixels + 4, 4, pixels - 8, 120);
        c.font = `600 68px ${theme.value}`;
        c.fillStyle = lit ? theme.chalk : "#a9a294";
        c.fillText(readings[i], i * pixels + 250, 68);
      }
      c.font = `800 118px ${theme.heading}`;
      c.fillStyle = lit ? `rgb(${colour})` : "#1c1a17";
      c.fillRect(i * pixels + 4, 4, 120, 120);
      c.fillStyle = lit ? theme.stage : "#a9a294";
      c.fillText(String(i + 1), i * pixels + 64, 70);
    });
    map.needsUpdate = true;
  };

  const cornersOf = (mesh: THREE.Mesh) => {
    group.updateMatrix();
    const { position } = mesh.geometry.attributes;
    return Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(group.matrix));
  };
  const frame: Lamps["frame"] = (camera, strength, ceiling = 1) =>
    kinds.forEach(({ plates }, kind) =>
      plates.forEach((plate) => {
        const reach = Math.max(...cornersOf(plate).flatMap((corner) => [Math.abs(corner.project(camera).x), Math.abs(corner.y), corner.y + 1 - ceiling]));
        plate.material.opacity = kind === using ? strength * Math.min(1, Math.max(0, (1 - reach) / EDGE)) : 0;
        plate.visible = plate.material.opacity > 0;
      }),
    );
  const plates: Lamps["plates"] = () => kinds[using].plates.filter((p) => p.visible).map((p) => ({ opacity: p.material.opacity, corners: cornersOf(p) }));
  return { group, light, frame, plates };
}
