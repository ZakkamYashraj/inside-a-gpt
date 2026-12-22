/** The theatre itself: floor, platforms, walls, curtains and lighting rig. Nothing here is data. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Theme } from "../theme";
import { BACKDROP } from "./colours";
import { LAMPS_OVER, ROW, TILE, type Layout } from "./layout";

/** Which set is on stage: one per block, and one for the bars. Sets are layout, not data. */
export type Act = 1 | 2 | 3 | 4 | 5 | 6 | "finale";

/** Anything a beam can pass in front of is painted no lighter than this. */
const DARK = `rgb(${BACKDROP})`;
const SEAM = "#090807";

export function canvasTexture(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function box(width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry {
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
  /** From the layout. */
  up: number;
  base: number;
  phone: boolean;
}

export function dimensions(layout: Layout, act: Act): Dimensions {
  // Room for scenery beside the characters, and for bars behind them.
  const { up, base, phone } = layout;
  const half = Math.max(layout.width, phone ? 9 : 14) / 2 + 2.2;
  const behind = layout.rows.length - 1;
  const common = { half, front: 2.7, back: -behind * ROW.back - (act === "finale" ? 5 : 3), up, base, phone };
  if (phone) {
    // The lamps hang just over the highest beam, and the top curtain is out of the picture.
    const y = base + behind * up + ROW.plinth + TILE.height + LAMPS_OVER.first + LAMPS_OVER.each * behind;
    return { ...common, top: y + 3, rig: { y, z: -0.6 } };
  }
  const top = behind * up + ROW.plinth + 2.6 + half * 0.54;
  // The rig hangs over the beams, so it stays below the top curtain from every seat.
  return { ...common, top, rig: { y: top - 1.05, z: -0.6 } };
}

/** Planks. Warm where they are lit at the front edge, near-black where beams pass over. */
export function floor(d: Dimensions): THREE.Object3D {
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

/** How far the front of the stage reaches down. Tall enough that no picture shows black under it. */
const APRON = 4;

/** The front edge the audience sees, with a worn nosing and small footlights. */
export function frontEdge(d: Dimensions): THREE.Object3D {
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
  const wood = new THREE.Mesh(new THREE.PlaneGeometry(width, APRON), new THREE.MeshBasicMaterial({ map: face }));
  wood.position.set(0, -0.15 - APRON / 2, d.front);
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
export function platforms(layout: Layout, d: Dimensions): THREE.Object3D {
  // One child for each step, the front one first, so that each can sink by itself.
  const group = new THREE.Group();
  const [solid, edge] = [DARK, "#2b2219"].map((color) => new THREE.MeshBasicMaterial({ color }));
  const width = layout.width + 2.4;
  for (let step = 1; step < layout.rows.length; step++) {
    const y = d.base + step * d.up;
    const front = -step * ROW.back + PLATFORM_FRONT;
    const depth = front - d.back;
    group.add(
      new THREE.Group().add(
        new THREE.Mesh(box(width, d.up, depth, 0, y - d.up / 2, front - depth / 2), solid),
        new THREE.Mesh(box(width, 0.06, 0.05, 0, y - 0.03, front + 0.01), edge),
      ),
    );
  }
  return group;
}

/** On a phone: the step everyone stands on. Numbers are written over its front, so that is plain. */
export function podium(d: Dimensions): THREE.Object3D {
  const width = d.half * 2 + 40;
  const depth = PLATFORM_FRONT - d.back;
  return new THREE.Group().add(
    new THREE.Mesh(box(width, d.base, depth, 0, d.base / 2, PLATFORM_FRONT - depth / 2), new THREE.MeshBasicMaterial({ color: DARK })),
    new THREE.Mesh(box(width, 0.06, 0.05, 0, d.base - 0.03, PLATFORM_FRONT + 0.01), new THREE.MeshBasicMaterial({ color: "#2b2219" })),
  );
}

/** Back and side walls of a black box: painted brick that only just shows. */
export function walls(d: Dimensions, bare: boolean): THREE.Object3D {
  const group = new THREE.Group();
  const height = d.top + 5;
  if (bare) group.add(brickWall(d, height));
  else {
    // Plain black, the same shade beams pass over everywhere else.
    const plain = new THREE.Mesh(new THREE.PlaneGeometry(d.half * 2 + 80, height * 2), new THREE.MeshBasicMaterial({ color: DARK }));
    plain.position.set(0, height / 2 - 1, d.back);
    group.add(plain);
  }
  // Black cloth at the sides, set at an angle as stage "legs" are.
  const cloth = new THREE.MeshBasicMaterial({ color: bare ? "#090807" : DARK, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    for (let z = d.back + 1; z < d.front - 1.2; z += 2.2) {
      const leg = new THREE.Mesh(new THREE.PlaneGeometry(4, height), cloth);
      leg.position.set(side * (d.half + 2.6), height / 2 - 1, z);
      group.add(leg);
    }
  }
  return group;
}

function brickWall(d: Dimensions, height: number): THREE.Object3D {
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
  return back;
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
export function curtains(d: Dimensions, theme: Theme, colour = theme.curtain, gold = "#a87a3e") {
  const z = d.front - 0.7;
  const width = 4.5;
  const sides = [-1, 1].map((side) => {
    // Lit from the footlights below; the edge nearest the stage is brightest.
    const across = (u: number) => 0.45 + 0.55 * (side < 0 ? u : 1 - u);
    const cloth = drape(width, d.top + 2, 7, colour, (u, v) => (1.25 - 0.8 * v) * across(u));
    const hem = drape(width, 0.16, 7, gold, (u) => 0.75 * across(u));
    cloth.position.set(side * (d.half + width / 2), d.top + 2.02, z);
    hem.position.set(cloth.position.x, 0.3, z + 0.03);
    return new THREE.Group().add(cloth, hem);
  });
  const wide = d.half * 2 + 40;
  const folds = Math.round(wide * 1.1);
  const top = drape(wide, 3, folds, colour, (_, v) => 0.75 - 0.5 * v);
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

// ---- Scenery for the acts. Lit parts stay beside or above the beams, never behind them. --------

export const LINEN = "#b9ad94";

function painted(geometry: THREE.BufferGeometry, colour: THREE.ColorRepresentation, light: (x: number, y: number, z: number) => number) {
  const base = new THREE.Color(colour);
  const { position } = geometry.attributes;
  const paint = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const strength = light(position.getX(i), position.getY(i), position.getZ(i));
    paint.set([base.r * strength, base.g * strength, base.b * strength], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(paint, 3));
  return geometry;
}
const bySelf = () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });

/** Act 1: the bare bulb left burning on an empty stage, and the brick it lights. */
export function workingLight(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const x = -(d.half - 0.75);
  const z = d.front - 1.9;
  const stand = mergeGeometries([
    new THREE.CylinderGeometry(0.05, 0.05, 3.6, 10).translate(x, 1.8, z),
    new THREE.CylinderGeometry(0.42, 0.5, 0.12, 20).translate(x, 0.06, z),
    ...[0, 1, 2].map((i) => new THREE.TorusGeometry(0.3, 0.02, 6, 24).rotateY((i * Math.PI) / 3).translate(x, 4, z)),
  ]);
  group.add(new THREE.Mesh(stand, new THREE.MeshLambertMaterial({ color: "#6d5a42" })));
  group.add(new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14).translate(x, 4, z), new THREE.MeshBasicMaterial({ color: "#ffe9c4" })));
  // Light on the wall is painted, and gone before the beams begin.
  const glow = canvasTexture(256, 256, (c) => {
    const fall = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    fall.addColorStop(0, "rgba(255,196,107,0.42)");
    fall.addColorStop(0.45, "rgba(255,196,107,0.13)");
    fall.addColorStop(1, "rgba(255,196,107,0)");
    c.fillStyle = fall;
    c.fillRect(0, 0, 256, 256);
  });
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 8.5),
    new THREE.MeshBasicMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  wall.position.set(x - 0.9, 4.2, d.back + 0.02);
  return group.add(wall);
}

/** Act 1: a ladder nobody has cleared away. */
export function ladder(d: Dimensions): THREE.Object3D {
  const height = d.top - 2.4;
  const parts = [-0.36, 0.36].map((x) => box(0.09, height, 0.09, x, height / 2, 0));
  for (let y = 0.5; y < height; y += 0.52) parts.push(box(0.72, 0.07, 0.07, 0, y, 0));
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ color: "#8a6a44" }));
  mesh.rotation.set(-0.16, 0, 0.05);
  mesh.position.set(d.half - 0.85, 0, d.front - 1.9);
  return mesh;
}

/** Act 2: long gauze hung in layers down both sides. */
export function gauze(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const layers = 4;
  for (const side of [-1, 1]) {
    for (let i = 0; i < layers; i++) {
      const width = 2.6;
      const deep = i / (layers - 1);
      // The cloth hangs free, so its lower end narrows and drifts outwards.
      const cloth = drape(width, d.top + 1, 5, LINEN, (u, v) => (0.5 - 0.3 * deep) * (0.35 + 0.65 * v) * (0.4 + 0.6 * (side < 0 ? 1 - u : u)));
      const { position } = cloth.geometry.attributes;
      for (let k = 0; k < position.count; k++) {
        const fall = Math.min(1, -position.getY(k) / (d.top + 1));
        position.setX(k, position.getX(k) * (1 - 0.45 * fall ** 2) + side * 0.7 * fall ** 2);
      }
      cloth.position.set(side * (d.half + 0.5 - 0.62 * i), d.top + 1, d.front - 2.2 + (d.back + 0.6 - d.front + 2.2) * deep);
      group.add(cloth);
    }
  }
  return group;
}


/** 1 at the edges of the stage, 0 wherever a beam can pass. */
const beside = (d: Dimensions, x: number) => Math.min(1, Math.max(0, (Math.abs(x) / d.half - 0.84) / 0.14));

/** Act 3: two storeys of timber frame, with decks, braces and a rail. */
export function scaffold(d: Dimensions): THREE.Object3D {
  const parts: THREE.BufferGeometry[] = [];
  const z = d.back + 1.3;
  const reach = d.half + 2.2;
  const bays = 8;
  const levels = [0, (d.top - 2.6) / 2, d.top - 2.6];
  const x = (i: number) => (i / bays - 0.5) * 2 * reach;
  const pole = (from: Point3, to: Point3, thick: number) => {
    const a = new THREE.Vector3(...from);
    const along = new THREE.Vector3(...to).sub(a);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
    parts.push(new THREE.BoxGeometry(thick, along.length(), thick, 1, 12, 1).applyQuaternion(turn).translate(...a.addScaledVector(along, 0.5).toArray()));
  };
  for (let i = 0; i <= bays; i++) for (const deep of [-0.9, 0.9]) pole([x(i), 0, z + deep], [x(i), levels[2] + 1, z + deep], 0.2);
  for (let i = 0; i < bays; i++) {
    for (let level = 0; level < 2; level++) {
      const [low, high] = [levels[level], levels[level + 1]];
      const up = (i + level) % 2 === 0;
      pole([x(i), up ? low : high, z + 0.95], [x(i + 1), up ? high : low, z + 0.95], 0.11);
      parts.push(new THREE.BoxGeometry(x(1) - x(0), 0.16, 2.1, 6, 1, 1).translate((x(i) + x(i + 1)) / 2, high, z));
      parts.push(new THREE.BoxGeometry(x(1) - x(0), 0.09, 0.09, 6, 1, 1).translate((x(i) + x(i + 1)) / 2, high + 0.85, z + 0.95));
    }
  }
  const light = (px: number, py: number) => 0.013 + beside(d, px) * (0.75 - 0.4 * (py / d.top));
  return new THREE.Mesh(painted(mergeGeometries(parts), "#a77b48", light), bySelf());
}
type Point3 = [number, number, number];

/** Act 4: arches one behind another, each smaller than the last. */
export function arches(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const count = 5;
  for (let i = 0; i < count; i++) {
    const deep = i / (count - 1);
    // One at the very front, the rest behind everyone, so no arch comes between a beam and the audience.
    const z = i ? d.back + 2.4 - 2.1 * deep : d.front - 1.1;
    const wide = d.half * (i ? 1.04 - 0.3 * deep : 1.1);
    // The first arch frames the lamps. The others stand lower, behind them.
    const crown = i ? d.top - 1.6 - 1.3 * deep : d.top + 0.75;
    const spring = crown - (i ? 3.4 : 2.6);
    const opening = (grow: number) => {
      const points: THREE.Vector2[] = [new THREE.Vector2(-wide - grow, 0)];
      for (let k = 0; k <= 60; k++) {
        const turn = Math.PI * (1 - k / 60);
        points.push(new THREE.Vector2(Math.cos(turn) * (wide + grow), spring + Math.sin(turn) * (crown - spring + grow)));
      }
      return [...points, new THREE.Vector2(wide + grow, 0)];
    };
    const wall = new THREE.Shape([new THREE.Vector2(-60, 0), new THREE.Vector2(-60, 40), new THREE.Vector2(60, 40), new THREE.Vector2(60, 0)]);
    wall.holes.push(new THREE.Path(opening(0)));
    const flat = new THREE.Mesh(new THREE.ShapeGeometry(wall), new THREE.MeshBasicMaterial({ color: i ? DARK : "#15110c" }));
    flat.position.z = z;
    const arch = new THREE.Group().add(flat);
    group.add(arch);
    for (const [grow, thick, bright] of [[0.06, 0.12, 0.62], [0.5, 0.06, 0.3]]) {
      const line = new THREE.CatmullRomCurve3(opening(grow).map((p) => new THREE.Vector3(p.x, p.y, z + 0.05)), false, "catmullrom", 0.02);
      const rim = new THREE.TubeGeometry(line, 260, thick, 6);
      arch.add(new THREE.Mesh(painted(rim, "#b08950", (x, y) => 0.012 + (bright - 0.09 * i) * (i ? beside(d, x) : 1) * (1 - 0.45 * (y / d.top))), bySelf()));
    }
  }
  return group;
}

/** Act 6: everything has flown out. Only the ropes that lifted it are left, at the sides. */
export function ropes(d: Dimensions): THREE.Object3D {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const [x, z] = [side * (d.half + 0.35 + 0.42 * i), d.front - 2 - 1.1 * i];
      const low = 2.2 + ((i * 7) % 5) * 0.55;
      parts.push(new THREE.CylinderGeometry(0.03, 0.03, d.top + 4 - low, 6).translate(x, (d.top + 4 + low) / 2, z));
      parts.push(new THREE.CapsuleGeometry(0.2, 0.42, 4, 10).translate(x, low - 0.3, z));
    }
  }
  return new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g))), new THREE.MeshLambertMaterial({ color: "#6b5a40" }));
}

/** Act 5: a turning floor of ringed boards, with bulbs round its rim. */
export function revolve(d: Dimensions): THREE.Object3D {
  const group = new THREE.Group();
  const radius = d.half * 1.9;
  const centre = d.front + 0.9 - radius;
  const boards = canvasTexture(2048, 2048, (c) => {
    c.fillStyle = DARK;
    c.fillRect(0, 0, 2048, 2048);
    const lit = c.createRadialGradient(1024, 1024, 1024 * (1 - 2.4 / radius), 1024, 1024, 1024);
    lit.addColorStop(0, DARK);
    lit.addColorStop(1, "#54402a");
    c.fillStyle = lit;
    c.fillRect(0, 0, 2048, 2048);
    c.strokeStyle = "rgba(0,0,0,0.75)";
    c.lineWidth = 3;
    for (let r = 1024; r > 0; r -= (0.75 / radius) * 1024) {
      c.beginPath();
      c.arc(1024, 1024, r, 0, 7);
      c.stroke();
    }
  });
  const top = new THREE.Mesh(new THREE.CircleGeometry(radius, 160).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: boards }));
  top.position.set(0, 0, centre);
  const face = painted(new THREE.CylinderGeometry(radius, radius, APRON, 200, 6, true).translate(0, -APRON / 2, 0), "#3a2b1c", (_, y) => 1 + (y / APRON) * 0.7);
  const nosing = new THREE.TorusGeometry(radius, 0.08, 8, 200).rotateX(Math.PI / 2);
  const wood = new THREE.Mesh(face, bySelf());
  const brass = new THREE.Mesh(nosing, new THREE.MeshBasicMaterial({ color: "#7d5c38" }));
  wood.position.z = brass.position.z = centre;
  const bulbs: THREE.BufferGeometry[] = [];
  for (let i = -14; i <= 14; i++) {
    const turn = (i / 14) * Math.asin(Math.min(0.99, (d.half + 1) / radius));
    bulbs.push(new THREE.SphereGeometry(0.09, 10, 8).translate(Math.sin(turn) * (radius + 0.05), 0.08, centre + Math.cos(turn) * (radius + 0.05)));
  }
  group.add(top, wood, brass, new THREE.Mesh(mergeGeometries(bulbs), new THREE.MeshBasicMaterial({ color: "#d9a55c" })));
  return group;
}

/** Act 5: posts standing in a half circle, joined by two hoops. Only the outer ones are lit. */
export function colonnade(d: Dimensions): THREE.Object3D {
  const wide = d.half + 1.1;
  const deep = d.front - 1.4 - (d.back + 0.6);
  // Squarer than an ellipse, so the columns stay clear of the ends of every row, also when seen from the side.
  const at = (turn: number, y: number) => new THREE.Vector3(Math.sign(turn) * Math.sqrt(Math.abs(Math.sin(turn))) * wide, y, d.front - 1.4 - Math.cos(turn) * deep);
  const height = d.top - 2.6;
  const posts: THREE.BufferGeometry[] = [];
  const count = 16;
  for (let i = 0; i < count; i++) {
    const p = at((i / (count - 1) - 0.5) * Math.PI, 0);
    posts.push(new THREE.CylinderGeometry(0.15, 0.19, height, 12, 24).translate(p.x, height / 2, p.z));
    posts.push(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 12, 1).translate(p.x, height - 0.1, p.z));
  }
  const line = new THREE.CatmullRomCurve3(Array.from({ length: 40 }, (_, i) => at((i / 39 - 0.5) * Math.PI, 0)));
  const hoops = [height, height - 0.8].map((y, i) => new THREE.TubeGeometry(line, 120, i ? 0.07 : 0.14, 8).translate(0, y, 0));
  const parts = mergeGeometries([...posts, ...hoops]);
  const light = (x: number, y: number) => {
    const side = Math.min(1, Math.max(0, (Math.abs(x) / wide - 0.8) / 0.2));
    return 0.03 + 0.9 * side * (0.45 + 0.55 * (1 - y / height));
  };
  return new THREE.Mesh(painted(parts, "#8a6a3c", light), bySelf());
}
