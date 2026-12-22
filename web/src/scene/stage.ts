/** The 3D scene for one block and head, drawn from the same Trace as the 2D view. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Theme } from "../theme";
import { attentionRow, type Trace } from "../trace";
import { parseHex, type Rgb } from "../view/format";
import { HEAD_COLOURS } from "./colours";
import { arcPoint, arcs, chooseBeams, layOut, MOST_CHARACTERS, ORBIT, stand, TILE, type Arc, type Beam, type Layout, type Point } from "./layout";
import { buildSet, rig, type Dimensions } from "./set";
import { beam, face, GLYPH_ROOM, KIND, pool } from "./shaders";

const BEAM_POINTS = 64;
const MOVE_MS = 280;
const CURTAIN_MS = 2000;
const MAX_ZOOM = 5;
const HOME = { turn: 0, lift: 0.12, zoom: 1, panX: 0, panY: 0 };

export interface Shown {
  block: number;
  head: number;
  /** The character doing the looking. */
  from: number;
  /** The character pointed at. */
  to: number;
  /** Whether to outline the beam to it. */
  outlined: boolean;
  /** The weight that gets full colour. */
  top: number;
  allBeams: boolean;
  oneColour: boolean;
}

export interface Events {
  /** A beam or character is pointed at. */
  onPoint(to: number): void;
  /** A character is chosen to do the looking. */
  onSelect(from: number): void;
  onHead(head: number): void;
  /** The graphics chip stopped responding. */
  onLost(): void;
}

type Ribbons = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

/** Screen values from 0 to 1. */
const screen = (rgb: Rgb) => new THREE.Vector3(...rgb).divideScalar(255);

function dispose(object: THREE.Object3D): void {
  object.removeFromParent();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    for (const material of [child.material].flat() as THREE.Material[]) {
      (material as THREE.MeshBasicMaterial).map?.dispose();
      (material as THREE.ShaderMaterial).uniforms?.glyphs?.value.dispose();
      material.dispose();
    }
    if (child instanceof THREE.InstancedMesh) child.dispose();
  });
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 160);
  private readonly pose = { ...HOME };

  private trace!: Trace;
  private chars: string[] = [];
  private unique: string[] = [];
  private layout!: Layout;
  private size!: Dimensions;
  private set?: ReturnType<typeof buildSet>;
  private lamps?: THREE.Object3D;
  private tiles?: { group: THREE.Group; body: THREE.InstancedMesh; face: THREE.InstancedMesh };
  private readonly beams: Ribbons;
  private readonly outline: Ribbons;
  private readonly pool: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  private shown?: Shown;
  private drawn: Beam[] = [];
  /** An arc for every character that may be looked at, drawn or not. */
  private arcs: Arc[] = [];
  private standing: Point[] = [];
  private move?: { from: Point[]; to: Point[]; start: number };
  private curtain = { open: 1, start: 0 };
  private frame = 0;
  private slow = { last: 0, times: [] as number[], ratio: Math.min(devicePixelRatio, 2) };
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragged = 0;
  private paused = false;
  private calm = false;

  constructor(
    private readonly holder: HTMLElement,
    private readonly theme: Theme,
    private readonly events: Events,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.canvas = this.renderer.domElement;
    holder.append(this.canvas);
    this.scene.background = new THREE.Color("#070605");
    this.pool = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 1.5).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { high: { value: new THREE.Vector3() } },
        vertexShader: pool.vertex,
        fragmentShader: pool.fragment,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.beams = this.ribbons(MOST_CHARACTERS, beam.fragment, THREE.MaxEquation, beam.width);
    this.outline = this.ribbons(1, beam.outline, THREE.AddEquation, beam.width * 1.1);
    this.scene.add(...this.lights(), this.pool, this.beams, this.outline);
    this.outline.renderOrder = 11;
    this.canvas.addEventListener("webglcontextlost", () => events.onLost());
    new ResizeObserver(() => this.resize()).observe(holder);
    this.listen();
  }

  /** No movement at all: changes are shown at once. */
  setCalm(calm: boolean): void {
    this.calm = calm;
  }

  /** Freeze or continue anything that is moving. */
  setPaused(paused: boolean): void {
    const now = performance.now();
    if (paused && !this.paused && this.move) this.move.start -= now; // keep the time already spent
    if (!paused && this.paused && this.move) this.move.start += now;
    this.paused = paused;
    this.request();
  }

  setTrace(trace: Trace): void {
    if (trace === this.trace) return;
    this.trace = trace;
    this.chars = Array.from(trace.text);
    this.unique = [...new Set(this.chars)];
    this.layout = layOut(this.chars);
    this.shown = undefined;
    this.move = undefined;
    if (this.set) dispose(this.set.group);
    if (this.tiles) dispose(this.tiles.group);
    this.set = buildSet(this.layout, this.theme);
    this.size = this.set.size;
    this.tiles = this.buildTiles();
    this.scene.add(this.set.group, this.tiles.group);
    this.lampsFor = "";
  }

  show(next: Shown): void {
    const before = this.shown;
    this.shown = { ...next };
    const { block, head, from, top, allBeams } = next;
    const weights = attentionRow(this.trace, block, head, from);
    this.drawn = chooseBeams(weights, from, allBeams ? Infinity : undefined).beams;

    if (!before || before.from !== from) {
      const target = stand(this.layout, from);
      // The empty place opens where the character was standing, so only the characters move.
      const start = this.standing.length === target.length && before ? [...this.standing.slice(0, -1), target.at(-1)!] : target;
      this.move = this.calm || !before ? undefined : { from: start, to: target, start: this.paused ? 0 : performance.now() };
      this.standing = this.move ? start : target;
    }

    const colour = this.colours()[head];
    const high = screen(colour);
    for (const mesh of [this.beams, this.pool, this.tiles!.face]) (mesh.material as THREE.ShaderMaterial).uniforms.high.value.copy(high);
    this.lightLamp(head, next.oneColour);

    const level = (weight: number) => Math.min(1, weight / top);
    const info = this.tiles!.face.geometry.attributes.info as THREE.InstancedBufferAttribute;
    this.chars.forEach((char, i) => {
      const kind = i === from ? KIND.selected : i > from ? KIND.later : KIND.plain;
      const pointed = next.outlined && i === next.to && i !== from;
      info.setXYZW(i, this.unique.indexOf(char), i < from ? level(weights[i]) : 0, kind, pointed ? 1 : 0);
    });
    // The selected character's weight on itself belongs to its empty place.
    info.setXYZW(this.chars.length, 0, level(weights[from]), KIND.empty, next.outlined && next.to === from ? 1 : 0);
    info.needsUpdate = true;

    const levels = this.beams.geometry.attributes.level as THREE.InstancedBufferAttribute;
    this.drawn.forEach((b, i) => levels.setX(i, level(b.weight)));
    levels.needsUpdate = true;
    this.beams.geometry.instanceCount = this.drawn.length;
    this.outline.visible = next.outlined && next.to <= from;
    this.place();
    this.request();
  }

  private colours(): Rgb[] {
    return this.shown?.oneColour ? HEAD_COLOURS.map(() => parseHex(this.theme.tungsten)) : HEAD_COLOURS;
  }

  /** The beams on the graphics chip right now: who is looked at, and the level it was given. */
  drawnBeams(): { to: number; weight: number; level: number }[] {
    const levels = this.beams.geometry.attributes.level;
    return this.drawn.map((b, i) => ({ ...b, level: levels.getX(i) }));
  }

  // ---- Camera -------------------------------------------------------------------------------

  orbit(turn: number, lift: number): void {
    const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
    this.pose.turn = clamp(this.pose.turn + turn, -ORBIT.turn, ORBIT.turn);
    this.pose.lift = clamp(this.pose.lift + lift, ORBIT.lowest, ORBIT.highest);
    this.request();
  }

  /**
   * Zoom like opera glasses: the seat stays where it is, so nothing new gets covered.
   * `at` is the point to keep still, from -1 to 1. Without it, the selected character is brought in.
   */
  zoomBy(factor: number, at?: { x: number; y: number }): void {
    this.aim();
    const { pose } = this;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, pose.zoom * factor));
    let anchor = at;
    let keep = at;
    if (!anchor) {
      const [x, y, z] = this.standing[this.shown!.from];
      const p = this.project([x, y + TILE.height, z]);
      anchor = p;
      keep = { x: p.x * 0.6, y: p.y * 0.6 };
    }
    pose.panX = keep!.x - ((anchor.x - pose.panX) / pose.zoom) * zoom;
    pose.panY = keep!.y - ((anchor.y - pose.panY) / pose.zoom) * zoom;
    pose.zoom = zoom;
    this.panBy(0, 0);
  }

  panBy(x: number, y: number): void {
    const most = this.pose.zoom - 1;
    this.pose.panX = Math.min(most, Math.max(-most, this.pose.panX + x));
    this.pose.panY = Math.min(most, Math.max(-most, this.pose.panY + y));
    this.request();
  }

  resetView(): void {
    Object.assign(this.pose, HOME);
    this.request();
  }

  private aim(): void {
    const { camera, pose } = this;
    const { half, top, front } = this.size;
    camera.aspect = this.holder.clientWidth / Math.max(1, this.holder.clientHeight);
    // Far enough back for the acting area and a strip of curtain, whichever way is tighter.
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const away = (Math.max((half + 1) / (tan * camera.aspect), (top + 1.6) / 2 / tan) + front - 0.7) * (1 + 0.12 * Math.abs(pose.turn));
    const middle = top / 2 - 0.1;
    camera.position.set(
      Math.sin(pose.turn) * Math.cos(pose.lift) * away,
      middle + Math.sin(pose.lift) * away,
      Math.cos(pose.turn) * Math.cos(pose.lift) * away,
    );
    camera.lookAt(0, middle, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const crop = new THREE.Matrix4().makeScale(pose.zoom, pose.zoom, 1).setPosition(pose.panX, pose.panY, 0);
    camera.projectionMatrix.premultiply(crop);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.hang();
  }

  /** Seen from the side, the nearer curtain is drawn back with the wall beyond it, so neither hides a character. */
  private hang(): void {
    const { half } = this.size;
    const { open } = this.curtain;
    this.set!.sides.forEach((curtain, i) => {
      const side = i ? 1 : -1;
      const aside = side * 9 * Math.max(0, Math.sin(this.pose.turn * side) - 0.15);
      // Closed, the cloth is stretched from its outer edge to just past the middle.
      const outer = half + 4.5;
      const stretch = 1 + (1 - open) * ((outer + 0.3) / 4.5 - 1);
      curtain.scale.x = stretch;
      curtain.position.x = side * outer * (1 - stretch) + aside;
      this.set!.flats[i].visible = this.pose.turn * side < 0.15;
    });
  }

  // ---- Curtain ------------------------------------------------------------------------------

  /** Close the curtain and open it over about two seconds. */
  openCurtain(): void {
    this.curtain = { open: 0, start: performance.now() };
    this.request();
  }

  get opening(): boolean {
    return this.curtain.open < 1;
  }

  skipCurtain(): void {
    this.curtain.open = 1;
    this.request();
  }

  // ---- Drawing ------------------------------------------------------------------------------

  request(): void {
    this.frame ||= requestAnimationFrame((now) => this.tick(now));
  }

  private tick(now: number): void {
    this.frame = 0;
    if (!this.shown || !this.holder.clientWidth) return;
    if (this.opening) {
      const t = Math.min(1, Math.max(0, now - this.curtain.start) / CURTAIN_MS);
      this.curtain.open = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    }
    if (this.move && !this.paused) {
      const t = Math.min(1, Math.max(0, now - this.move.start) / MOVE_MS);
      const eased = t * t * (3 - 2 * t);
      const { from, to } = this.move;
      this.standing = to.map((p, i) => p.map((v, k) => from[i][k] + (v - from[i][k]) * eased) as Point);
      if (t === 1) this.move = undefined;
      this.place();
    }
    this.keepQuick(now);
    this.render();
    if (this.opening || (this.move && !this.paused)) this.request();
  }

  /** Draw now. Also used by the tests, which read the pixels back straight afterwards. */
  render(): void {
    this.aim();
    this.renderer.render(this.scene, this.camera);
  }

  /** If frames keep running slow while something moves, draw fewer pixels. */
  private keepQuick(now: number): void {
    const { slow } = this;
    const gap = now - slow.last;
    slow.last = now;
    if (gap > 200) return void (slow.times = []);
    slow.times.push(gap);
    if (slow.times.length < 30) return;
    const middle = slow.times.sort((a, b) => a - b)[15];
    slow.times = [];
    if (middle > 24 && slow.ratio > 0.75) {
      slow.ratio = Math.max(0.75, slow.ratio * 0.8);
      this.resize();
    }
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.holder;
    if (!width || !height) return;
    this.renderer.setPixelRatio(this.slow.ratio);
    this.renderer.setSize(width, height);
    // Draw at once: resizing clears the picture, and waiting would flash.
    if (this.shown) this.render();
  }

  /** Put tiles, beams and pool where everyone is standing now. */
  private place(): void {
    const { standing } = this;
    const { from, to } = this.shown!;
    const { body, face: faces } = this.tiles!;
    const matrix = new THREE.Matrix4();
    standing.forEach(([x, y, z], i) => {
      const isTile = i < this.chars.length;
      if (isTile) body.setMatrixAt(i, matrix.makeTranslation(x, y + TILE.height / 2, z));
      faces.setMatrixAt(i, matrix.makeTranslation(x, y + TILE.height / 2, z + (isTile ? TILE.depth / 2 + 0.004 : 0)));
    });
    body.instanceMatrix.needsUpdate = faces.instanceMatrix.needsUpdate = true;
    const [x, y, z] = standing[from];
    this.pool.position.set(x, y + 0.012, z + 0.1);

    this.arcs = arcs(standing, from, this.layout);
    this.setArcs(this.beams, this.drawn.map((b) => this.arcs[b.to]));
    if (to <= from) this.setArcs(this.outline, [this.arcs[to]]);
  }

  private setArcs(mesh: THREE.Mesh, list: Arc[]): void {
    const { start, end, rise } = mesh.geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
    list.forEach((arc, i) => {
      start.setXYZ(i, ...arc.start);
      end.setXYZ(i, ...arc.end);
      rise.setX(i, arc.rise);
    });
    for (const attribute of [start, end, rise]) attribute.needsUpdate = true;
  }

  // ---- Building -----------------------------------------------------------------------------

  /** Only tile edges and metalwork use these. Faces and beams, which carry weights, do not. */
  private lights(): THREE.Object3D[] {
    const key = new THREE.DirectionalLight("#ffd9a0", 2.6);
    key.position.set(-6, 14, 9);
    const back = new THREE.DirectionalLight("#ffc46b", 1.6);
    back.position.set(5, 12, -9);
    return [key, back, new THREE.HemisphereLight("#8d8474", "#3a2a1a", 0.9)];
  }

  private lampsFor = "";
  private lightLamp(head: number, oneColour: boolean): void {
    const wanted = `${head} ${oneColour}`;
    if (wanted === this.lampsFor) return;
    this.lampsFor = wanted;
    if (this.lamps) dispose(this.lamps);
    this.lamps = rig(this.size, this.theme, this.colours(), head);
    this.scene.add(this.lamps);
  }

  private buildTiles() {
    const count = this.chars.length;
    const body = new THREE.InstancedMesh(
      new RoundedBoxGeometry(TILE.width, TILE.height, TILE.depth, 2, 0.07),
      new THREE.MeshLambertMaterial({ color: "#6d5a42" }),
      count,
    );
    const columns = Math.ceil(Math.sqrt(this.unique.length));
    const faces = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(face.size.width, face.size.height),
      new THREE.ShaderMaterial({
        uniforms: {
          glyphs: { value: this.glyphs(columns) },
          columns: { value: columns },
          low: { value: screen(parseHex(this.theme.stage)) },
          high: { value: new THREE.Vector3() },
          chalk: { value: screen(parseHex(this.theme.chalk)) },
          cue: { value: screen(parseHex(this.theme.cue)) },
        },
        vertexShader: face.vertex,
        fragmentShader: face.fragment,
      }),
      count + 1,
    );
    faces.geometry.setAttribute("info", new THREE.InstancedBufferAttribute(new Float32Array((count + 1) * 4), 4));
    // Tiles move, so the bounds worked out from their first positions would go stale.
    body.frustumCulled = faces.frustumCulled = false;
    return { group: new THREE.Group().add(body, faces), body, face: faces };
  }

  /** Every different character once, white on black. */
  private glyphs(columns: number): THREE.CanvasTexture {
    const square = 224;
    const cell = square * GLYPH_ROOM;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = square * columns;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#000";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = c.strokeStyle = "#fff";
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    c.font = `700 ${cell * 0.9}px ${this.theme.value}`;
    c.lineWidth = cell * 0.075;
    const line = (x: number, y: number, points: [number, number][]) => {
      points.forEach(([a, b], i) => (i ? c.lineTo(x + a * cell, y + b * cell) : c.moveTo(x + a * cell, y + b * cell)));
      c.stroke();
    };
    this.unique.forEach((char, i) => {
      const x = (i % columns) * square + (square - cell) / 2;
      const y = Math.floor(i / columns) * square + (square - cell) / 2;
      c.save();
      c.beginPath();
      c.rect(x, y, cell, cell);
      c.clip();
      c.beginPath();
      if (char === " ") line(x, y, [[0.24, 0.62], [0.24, 0.78], [0.76, 0.78], [0.76, 0.62]]);
      else if (char === "\n") {
        line(x, y, [[0.74, 0.3], [0.74, 0.62], [0.26, 0.62]]);
        line(x, y, [[0.42, 0.46], [0.26, 0.62], [0.42, 0.78]]);
      } else c.fillText(char, x + cell / 2, y + cell * 0.76);
      c.restore();
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 8;
    return texture;
  }

  /** Strips that bend into arcs and always face the camera. */
  private ribbons(most: number, fragmentShader: string, blendEquation: THREE.BlendingEquation, width: number): Ribbons {
    const geometry = new THREE.InstancedBufferGeometry();
    const along: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= BEAM_POINTS; i++) {
      along.push(i / BEAM_POINTS, -1, 0, i / BEAM_POINTS, 1, 0);
      if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(along, 3));
    geometry.setIndex(index);
    for (const [name, size] of [["start", 3], ["end", 3], ["rise", 1], ["level", 1]] as const) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(most * size), size));
    }
    geometry.instanceCount = 1;
    const brightest = blendEquation === THREE.MaxEquation;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        width: { value: width },
        low: { value: screen(parseHex(this.theme.stage)) },
        high: { value: screen(parseHex(this.theme.chalk)) },
      },
      vertexShader: beam.vertex,
      fragmentShader,
      // Where beams cross, the brighter one shows. They never add up, and never darken what is behind.
      blending: THREE.CustomBlending,
      blendEquation,
      blendSrc: brightest ? THREE.OneFactor : THREE.SrcAlphaFactor,
      blendDst: brightest ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false; // its real extent is worked out on the graphics chip
    mesh.renderOrder = 10;
    return mesh;
  }

  // ---- Pointing -----------------------------------------------------------------------------

  private project(point: Point): { x: number; y: number } {
    const p = new THREE.Vector3(...point).project(this.camera);
    return { x: p.x, y: p.y };
  }

  /** Where a point along the beam to `to` is on the canvas, in CSS pixels. */
  beamPoint(to: number, t: number): { x: number; y: number } {
    return this.toPixels(this.project(arcPoint(this.arcs[to], t)));
  }

  /** The middle of a character's face on the canvas. The one after the last is the empty place. */
  tileCentre(i: number): { x: number; y: number } {
    const [x, y, z] = this.standing[i];
    return this.toPixels(this.project([x, y + TILE.height / 2, z + TILE.depth / 2]));
  }

  lampCentre(head: number): { x: number; y: number } {
    const { half, rig: at } = this.size;
    return this.toPixels(this.project([(head - 2.5) * ((half * 2 * 0.82) / 6), at.y - 0.62, at.z + 0.6]));
  }

  private toPixels({ x, y }: { x: number; y: number }) {
    return { x: ((x + 1) / 2) * this.holder.clientWidth, y: ((1 - y) / 2) * this.holder.clientHeight };
  }

  /** What is under a point of the canvas: a lamp, a beam or a character. */
  private under(x: number, y: number): { head?: number; to?: number; tile?: boolean } {
    const near = (p: { x: number; y: number }) => Math.hypot(p.x - x, p.y - y);
    const { from } = this.shown!;
    const reach = (this.holder.clientWidth / 1200) * this.pose.zoom;
    for (let head = 0; head < HEAD_COLOURS.length; head++) if (near(this.lampCentre(head)) < Math.max(18, 26 * reach)) return { head };

    let best = { to: -1, distance: Math.max(7, 7 * reach) };
    for (const { to } of this.drawn) {
      let last = this.beamPoint(to, 0);
      for (let i = 1; i <= 48; i++) {
        const next = this.beamPoint(to, i / 48);
        const [dx, dy] = [next.x - last.x, next.y - last.y];
        const t = Math.min(1, Math.max(0, ((x - last.x) * dx + (y - last.y) * dy) / (dx * dx + dy * dy || 1)));
        const distance = near({ x: last.x + dx * t, y: last.y + dy * t });
        if (distance < best.distance) best = { to, distance };
        last = next;
      }
    }
    if (best.to >= 0) return { to: best.to };

    // Front rows are drawn over back rows, so look at them first.
    for (let i = this.standing.length - 1; i >= 0; i--) {
      const at = i === this.standing.length - 1 ? from : i;
      const [px, py, pz] = this.standing[i];
      const corner = (a: number, b: number) =>
        this.toPixels(this.project([px + (a * TILE.width) / 2, py + b * TILE.height, pz + TILE.depth / 2]));
      const quad = [corner(-1, 0), corner(1, 0), corner(1, 1), corner(-1, 1)];
      const inside = quad.every((p, k) => {
        const q = quad[(k + 1) % 4];
        return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x) <= 0;
      });
      if (inside) return { to: at, tile: i < this.standing.length - 1 };
    }
    return {};
  }

  private listen(): void {
    const { canvas, pointers } = this;
    const local = (e: PointerEvent | WheelEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const unit = (p: { x: number; y: number }) => ({
      x: (p.x / this.holder.clientWidth) * 2 - 1,
      y: 1 - (p.y / this.holder.clientHeight) * 2,
    });

    canvas.addEventListener("pointerdown", (e) => {
      if (this.opening) this.skipCurtain();
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) this.dragged = 0;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.shown) return;
      const at = local(e);
      const last = pointers.get(e.pointerId);
      if (!last) {
        if (e.pointerType !== "mouse" || this.opening) return;
        const found = this.under(at.x, at.y);
        canvas.style.cursor = found.head !== undefined || found.to !== undefined ? "pointer" : "grab";
        if (found.to !== undefined && (found.to !== this.shown.to || !this.shown.outlined)) this.events.onPoint(found.to);
        return;
      }
      const [dx, dy] = [at.x - last.x, at.y - last.y];
      this.dragged += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
        const spread = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y);
        this.zoomBy(spread(at) / Math.max(1, spread(last)), unit({ x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 }));
      } else if (this.dragged > 5) {
        canvas.style.cursor = "grabbing";
        if (e.shiftKey) this.panBy((dx / this.holder.clientWidth) * 2, (-dy / this.holder.clientHeight) * 2);
        else this.orbit((-dx / this.holder.clientWidth) * 1.6, e.pointerType === "touch" ? 0 : (dy / this.holder.clientHeight) * 0.9);
      }
      pointers.set(e.pointerId, at);
    });
    const end = (e: PointerEvent) => {
      const wasClick = pointers.delete(e.pointerId) && e.type === "pointerup" && this.dragged <= 5;
      canvas.style.cursor = "grab";
      if (!wasClick || !this.shown) return;
      const at = local(e);
      const found = this.under(at.x, at.y);
      if (found.head !== undefined) this.events.onHead(found.head);
      else if (found.to !== undefined) {
        // A finger cannot hover, so its first tap reads a character and the second selects it.
        const first = e.pointerType !== "mouse" && found.to !== this.shown.to;
        if (found.tile && !first) this.events.onSelect(found.to);
        else this.events.onPoint(found.to);
      }
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    // Only once the scene has been clicked or focused, so it does not trap page scrolling.
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (document.activeElement !== this.holder) return;
        e.preventDefault();
        this.zoomBy(Math.exp(-e.deltaY * 0.0015), unit(local(e)));
      },
      { passive: false },
    );
  }
}
