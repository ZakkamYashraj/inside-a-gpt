/** The theatre itself: floor, platforms, walls, curtains and lighting rig. Nothing here is data. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Theme } from "../theme";
import type { Rgb } from "../view/format";
import { BACKDROP } from "./colours";
import { ROW, type Layout } from "./layout";

/** Anything a beam can pass in front of is painted no lighter than this. */
const DARK = `rgb(${BACKDROP})`;
const SEAM = "#090807";

function canvasTexture(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function box(width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
}

/** How far a platform reaches in front of the row standing on it. */
export const PLATFORM_FRONT = 1.2;

export interface Dimensions {
  /** Half the width of the acting area, to the inner edge of the curtains. */
  half: number;
  /** z of the front edge, and of the back wall. */
  front: number;
  back: number;
  /** Bottom of the top curtain. */
  top: number;
  rig: { y: number; z: number };
}

export function dimensions(layout: Layout): Dimensions {
  const half = Math.max(layout.width, 14) / 2 + 0.95;
  const rise = (layout.rows.length - 1) * ROW.up;
  const back = -(layout.rows.length - 1) * ROW.back - 3;
  const top = rise + 2.6 + half * 0.52;
  return { half, front: 2.7, back, top, rig: { y: top - 0.6, z: back + 1.6 } };
}

/** Planks. Warm where they are lit at the front edge, near-black where beams pass over. */
function floor(d: Dimensions): THREE.Object3D {
  const width = d.half * 2 + 40;
  const depth = d.front - d.back;
  const texture = canvasTexture(4096, 512, (c) => {
    c.fillStyle = DARK;
    c.fillRect(0, 0, 4096, 512);
    const lit = c.createLinearGradient(0, 512, 0, 512 * (1 - 2.3 / depth));
    lit.addColorStop(0, "#54402a");
    lit.addColorStop(0.35, "#2e2419");
    lit.addColorStop(1, DARK);
    c.fillStyle = lit;
    c.fillRect(0, 0, 4096, 512);
    // Boards run towards the audience, which shows the depth of the stage.
    const boards = Math.round(width / 0.8);
    for (let i = 0; i <= boards; i++) {
      const x = (i / boards) * 4096;
      c.fillStyle = `rgba(0,0,0,${0.06 + 0.16 * ((i * 7) % 5) / 5})`;
      c.fillRect(x, 0, 4096 / boards, 512);
      c.fillStyle = "rgba(0,0,0,0.75)";
      c.fillRect(x - 1.5, 0, 3, 512);
    }
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshBasicMaterial({ map: texture }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0, (d.front + d.back) / 2);
  return mesh;
}

/** The front edge the audience sees, with a worn nosing and small footlights. */
function frontEdge(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const width = d.half * 2 + 40;
  const face = canvasTexture(2048, 128, (c) => {
    const down = c.createLinearGradient(0, 0, 0, 128);
    down.addColorStop(0, "#3a2b1c");
    down.addColorStop(1, "#120e0a");
    c.fillStyle = down;
    c.fillRect(0, 0, 2048, 128);
    c.fillStyle = "rgba(0,0,0,0.6)";
    for (let i = 0; i < 40; i++) c.fillRect((i * 2048) / 40, 0, 2, 128);
  });
  const wood = new THREE.Mesh(new THREE.PlaneGeometry(width, 1.5), new THREE.MeshBasicMaterial({ map: face }));
  wood.position.set(0, -0.9, d.front);
  const nosing = new THREE.Mesh(box(width, 0.15, 0.2, 0, -0.075, d.front), new THREE.MeshBasicMaterial({ color: "#7d5c38" }));
  group.add(wood, nosing);

  // Scallop-shell footlights, seen from behind as the audience does.
  const shells: THREE.BufferGeometry[] = [];
  const count = Math.max(8, Math.round(d.half * 1.3));
  const ribs = 7;
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count - 0.5) * d.half * 2;
    for (let rib = 0; rib < ribs; rib++) {
      const petal = new THREE.CircleGeometry(0.21, 3, (rib * Math.PI) / ribs, Math.PI / ribs).toNonIndexed();
      const light = [0.45, 0.8][rib % 2];
      const brass = new THREE.Color("#a87a3e").multiplyScalar(light);
      const paint = new Float32Array(petal.attributes.position.count * 3);
      for (let k = 0; k < paint.length; k += 3) paint.set([brass.r, brass.g, brass.b], k);
      petal.setAttribute("color", new THREE.BufferAttribute(paint, 3));
      shells.push(petal.translate(x, 0, d.front - 0.05));
    }
  }
  group.add(new THREE.Mesh(mergeGeometries(shells), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  return group;
}

/** One stepped platform per row behind the first, each with a thin edge so the step can be seen. */
function platforms(layout: Layout, d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const solid: THREE.BufferGeometry[] = [];
  const edges: THREE.BufferGeometry[] = [];
  const width = layout.width + 2.4;
  for (let step = 1; step < layout.rows.length; step++) {
    const y = step * ROW.up;
    const front = -step * ROW.back + PLATFORM_FRONT;
    const depth = front - d.back;
    solid.push(box(width, ROW.up, depth, 0, y - ROW.up / 2, front - depth / 2));
    edges.push(box(width, 0.06, 0.05, 0, y - 0.03, front + 0.01));
  }
  if (solid.length) {
    group.add(new THREE.Mesh(mergeGeometries(solid), new THREE.MeshBasicMaterial({ color: DARK })));
    group.add(new THREE.Mesh(mergeGeometries(edges), new THREE.MeshBasicMaterial({ color: "#2b2219" })));
  }
  return group;
}

/** Back and side walls of a black box: painted brick that only just shows. */
function walls(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const height = d.top + 5;
  const brick = canvasTexture(1024, 512, (c) => {
    c.fillStyle = SEAM;
    c.fillRect(0, 0, 1024, 512);
    c.fillStyle = DARK;
    for (let row = 0; row < 16; row++) {
      for (let col = -1; col < 16; col++) c.fillRect(col * 64 + (row % 2) * 32 + 2, row * 32 + 2, 60, 28);
    }
  });
  brick.wrapS = brick.wrapT = THREE.RepeatWrapping;
  brick.repeat.set((d.half * 2 + 12) / 9, height / 4.5);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(d.half * 2 + 12, height), new THREE.MeshBasicMaterial({ map: brick }));
  back.position.set(0, height / 2 - 1, d.back);
  group.add(back);
  // Black cloth at the sides, set at an angle as stage "legs" are.
  const cloth = new THREE.MeshBasicMaterial({ color: "#090807", side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    for (let z = d.back + 1; z < d.front - 1.2; z += 2.2) {
      const leg = new THREE.Mesh(new THREE.PlaneGeometry(4, height), cloth);
      leg.position.set(side * (d.half + 2.6), height / 2 - 1, z);
      group.add(leg);
    }
  }
  return group;
}

/** Heavy cloth in folds, `width` wide, hanging down from y = 0. Vertex colours carry the light. */
function drape(width: number, height: number, folds: number, colour: string, shade: (u: number, v: number) => number) {
  const geometry = new THREE.PlaneGeometry(width, height, folds * 10, 12).translate(0, -height / 2, 0);
  const position = geometry.attributes.position;
  const colours = new Float32Array(position.count * 3);
  const base = new THREE.Color(colour);
  for (let i = 0; i < position.count; i++) {
    const u = geometry.attributes.uv.getX(i);
    const v = geometry.attributes.uv.getY(i);
    const angle = u * folds * Math.PI * 2 + Math.sin(u * 9) * 0.8;
    position.setZ(i, Math.sin(angle) * 0.22 + Math.sin(angle * 0.5) * 0.08);
    // Ridges catch the light and valleys lose it.
    const ridge = 0.5 + 0.5 * Math.sin(angle);
    const light = (0.1 + 1.25 * ridge ** 1.6) * shade(u, v);
    colours.set([base.r * light, base.g * light, base.b * light], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

/** The two side curtains, each its own group so it can be drawn back, and the one across the top. */
function curtains(d: Dimensions, theme: Theme) {
  const z = d.front - 0.7;
  const gold = "#a87a3e";
  const width = 4.5;
  const sides = [-1, 1].map((side) => {
    // Lit from the footlights below; the edge nearest the stage is brightest.
    const across = (u: number) => 0.45 + 0.55 * (side < 0 ? u : 1 - u);
    const cloth = drape(width, d.top + 2, 7, theme.curtain, (u, v) => (1.25 - 0.8 * v) * across(u));
    const hem = drape(width, 0.16, 7, gold, (u) => 0.75 * across(u));
    cloth.position.set(side * (d.half + width / 2), d.top + 2.02, z);
    hem.position.set(cloth.position.x, 0.3, z + 0.03);
    return new THREE.Group().add(cloth, hem);
  });
  const wide = d.half * 2 + 40;
  const folds = Math.round(wide * 1.1);
  const top = drape(wide, 3, folds, theme.curtain, (_, v) => 0.75 - 0.5 * v);
  const fringe = drape(wide, 0.16, folds, gold, () => 0.6);
  top.position.set(0, d.top + 3, z + 0.7);
  fringe.position.set(0, d.top + 0.16, z + 0.73);
  // The wall round the stage opening, with a gilt moulding. Only seen from the side.
  const height = d.top + 12;
  const flats = [-1, 1].map((side) => {
    const edge = side * (d.half + width - 0.3);
    const wall = new THREE.Mesh(box(30, height, 0.1, edge + side * 15, height / 2 - 1.8, d.front + 0.45), new THREE.MeshBasicMaterial({ color: "#17110d" }));
    const moulding = new THREE.Mesh(
      mergeGeometries([0, 0.55].map((x) => box(x ? 0.06 : 0.16, height, 0.12, edge + side * x, height / 2 - 1.8, d.front + 0.49))),
      new THREE.MeshBasicMaterial({ color: "#5e4523" }),
    );
    return new THREE.Group().add(wall, moulding);
  });
  return { sides, flats, top: new THREE.Group().add(top, fringe) };
}

/** A truss with one numbered lamp per head. The chosen head's lens is lit, at a fixed strength. */
export function rig(d: Dimensions, theme: Theme, colours: Rgb[], head: number): THREE.Object3D {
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
  const steel = new THREE.MeshLambertMaterial({ color: "#5b554c" });
  group.add(new THREE.Mesh(mergeGeometries(pipes), steel));

  const cans: THREE.BufferGeometry[] = [];
  const lenses: THREE.BufferGeometry[] = [];
  const plates: THREE.BufferGeometry[] = [];
  const spacing = (d.half * 2 * 0.82) / colours.length;
  colours.forEach((colour, i) => {
    const x = (i - (colours.length - 1) / 2) * spacing;
    // Built pointing along +z, then tipped down towards the stage.
    const tip = new THREE.Matrix4().makeRotationX(0.5).setPosition(x, y - 0.62, z + 0.25);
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
    const lens = new THREE.CircleGeometry(0.33, 28).translate(0, 0, 0.4).applyMatrix4(tip);
    const strength = i === head ? 1 : 0.2;
    const c = new THREE.Color(...(colour.map((v) => (v * strength) / 255) as Rgb)).convertSRGBToLinear();
    const paint = new Float32Array(lens.attributes.position.count * 3);
    for (let k = 0; k < paint.length; k += 3) paint.set([c.r, c.g, c.b], k);
    lens.setAttribute("color", new THREE.BufferAttribute(paint, 3));
    lenses.push(lens);
    const plate = new THREE.PlaneGeometry(0.52, 0.52).translate(x, y + 0.3, z + 0.12);
    const uv = plate.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / colours.length);
    plates.push(plate);
  });
  group.add(new THREE.Mesh(mergeGeometries(cans), new THREE.MeshLambertMaterial({ color: "#4a453d", side: THREE.DoubleSide })));
  group.add(new THREE.Mesh(mergeGeometries(lenses), new THREE.MeshBasicMaterial({ vertexColors: true })));
  const numbers = canvasTexture(128 * colours.length, 128, (c) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = `800 118px ${theme.heading}`;
    colours.forEach((colour, i) => {
      c.fillStyle = i === head ? `rgb(${colour})` : "#1c1a17";
      c.fillRect(i * 128 + 4, 4, 120, 120);
      c.fillStyle = i === head ? theme.stage : "#a9a294";
      c.fillText(String(i + 1), i * 128 + 64, 70);
    });
  });
  group.add(new THREE.Mesh(mergeGeometries(plates), new THREE.MeshBasicMaterial({ map: numbers, transparent: true })));
  return group;
}

/** Everything except the rig, which changes with the head. */
export function buildSet(layout: Layout, theme: Theme) {
  const size = dimensions(layout);
  const group = new THREE.Group();
  const { sides, flats, top } = curtains(size, theme);
  group.add(floor(size), frontEdge(size), platforms(layout, size), walls(size), ...sides, ...flats, top);
  return { group, size, sides, flats };
}
