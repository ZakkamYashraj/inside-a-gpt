/** The 3D stage. It draws one moment of the show, or one head being explored, from the same Trace as the 2D view. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Theme } from "../theme";
import { attentionRow, type Trace } from "../trace";
import { parseHex, type Rgb } from "../view/format";
import { HEAD_COLOURS } from "./colours";
import { arcPoint, arcs, chooseBeams, LAST_FEW, layOut, LAMPS_OVER, LONGEST_ROW, MOST_CHARACTERS, ORBIT, phoneRise, ROW, rowsKept, stand, TILE, type Arc, type Beam, type Layout, type Point } from "./layout";
import { buildBars, type Bars } from "./bars";
import { beam, face, GLYPH_ROOM, KIND, pool } from "./shaders";
import type { Prepared } from "./motion";
import { buildLamps, lampX, type Lamps } from "./rig";
import { dimensions, type Dimensions } from "./set";
import { buildStrips, setStrips, type StripValues } from "./strips";
import { Theatre, type SetChange } from "./theatre";

const BEAM_POINTS = 64;
const MOVE_MS = 280;
const MAX_ZOOM = 5;
const PLINTH_DEPTH = 0.5;
/** The fewest pixels drawn for each CSS pixel, and the frame time in ms that is too slow even then. */
const LOWEST = 0.75;
const CRAWL = 50;
/** The most pixels a phone draws, to keep it cool. */
const PHONE_PIXELS = 1.2e6;
/** How far the viewer has moved from the seat the show gives them. */
const HOME = { turn: 0, lift: 0, zoom: 1, panX: 0, panY: 0 };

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

/** The whole stage; everyone and the lamps; everyone; the last few characters; or the bars with the last few characters. */
export type Frame = "whole" | "cast" | "rows" | "lead" | "bars";
const CLOSE_UP = 7;
/** A phone's close view: so many of the last characters, and up to two more to begin with a whole word. */
const PHONE_CLOSE = 6;
/** How much of a row that has no part in what is shown is left in a close view. */
const ASIDE = 0.4;
/** On a phone, how far the top of the lamps' plates is above their pipe. */
const PLATE_TOP = 1.02;
/** How many rows stay readable while someone types, with a keyboard over half the screen. */
const TYPING_ROWS = 3;

/** Where the audience sits, and what fills the picture. */
export interface Seat {
  turn: number;
  lift: number;
  frame: Frame;
  /** On a phone: the characters a close view pulls back to keep in the picture. */
  reach?: number[];
}

/** Everything about one moment except who looks at whom. */
export interface Scenery {
  set: SetChange;
  /** `move` is how far the view has gone from `was` to `at`. */
  camera: { was?: Seat; at: Seat; move: number };
  strips: StripValues;
  /** How far the curtain is open, how far each character has come on, and how far the beams have grown. All 1 when left out. */
  curtain?: number;
  enter?: number[];
  reach?: number;
  /** How far the lamps are lowered, and how clearly their numbers show. */
  lamps: number;
  numbers: number;
  /** Each head's strongest weight from the character looking, written on its lamp. */
  readings?: string[];
  /** The characters whose beams are drawn. Left out, the strongest few are. */
  beams?: number[];
  /** Give those beams a hairline each, so the paths of faint ones can be seen. */
  hairlines?: boolean;
  /** Nobody is looking: no beams, and every lamp off. */
  quiet?: boolean;
  /** The bars of this run or of the one before: how far their platform is up, and how far they have grown. */
  bars?: { of: "now" | "before"; in: number; rise: number; dim: boolean };
  /** How far the back rows have sunk to make way for the bars, 0 to 1. */
  sunk?: number;
  /** Everyone but the last character is dimmed. */
  dimmed?: boolean;
  /** The last character is on its way from the wings to its place, 0 to 1. */
  walk?: number;
  /** How far the others have moved over to make room for it. */
  shift?: number;
}

export interface Events {
  /** A beam or character is pointed at. */
  onPoint(to: number): void;
  /** A character is chosen to do the looking. */
  onSelect(from: number): void;
  onHead(head: number): void;
  /** The view turned, zoomed or changed size, so anything laid over the picture has to follow. */
  onMove(): void;
  /** Even at the lowest resolution, frames keep taking too long. */
  onSlow(): void;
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
      for (const { value } of Object.values((material as THREE.ShaderMaterial).uniforms ?? {})) if (value instanceof THREE.Texture) value.dispose();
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
  private layout!: Layout;
  private size!: Dimensions;
  private theatre?: Theatre;
  /** What the theatre and lamps were built for. They stay up while it is the same. */
  private built = "";
  private lamps?: Lamps;
  private tiles?: ReturnType<Stage["buildTiles"]>;
  private scenery!: Scenery;
  private stands?: ReturnType<Stage["buildStands"]>;
  private barsBefore?: Bars;
  bars?: Bars;
  private readonly beams: Ribbons;
  private readonly outline: Ribbons;
  private readonly hairlines: Ribbons;
  private readonly pool: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  private shown?: Shown;
  private drawn: Beam[] = [];
  /** An arc for every character that may be looked at, drawn or not. */
  private arcs: Arc[] = [];
  private standing: Point[] = [];
  /** Where everyone stood before the last character joined. */
  private stood?: Point[];
  /** How many rows stay in front of the bars. */
  private kept = 1;
  private move?: { from: Point[]; to: Point[]; start: number };
  private frame = 0;
  private slow = { last: 0, times: [] as number[], ratio: Math.min(devicePixelRatio, 2), crawling: 0 };
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragged = 0;
  private paused = false;
  private calm = false;
  /** Whether pressing a number would pick a character. */
  keysOn = false;
  /** Room at the top of the picture, in CSS pixels, for words laid over it. */
  headroom = 0;
  /** Someone is typing, so only the characters matter. */
  typing = false;
  /** Laid out for a phone. */
  private phone = false;
  /** The text has not been read by the model: nobody looks, so nobody has stepped out. */
  private unread = false;
  /** Puts the same people on stage again, and the shape of the picture they were placed for. */
  private again?: { enter: () => void; aspect: number };
  /** Whoever the edge of a phone's picture would cut through. They are not drawn. */
  private cut = new Set<number>();
  /** How far the lamps still have to come down. */
  private lampsUp = 0;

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
    this.hairlines = this.ribbons(MOST_CHARACTERS, beam.hairline, THREE.AddEquation, beam.width);
    this.hairlines.renderOrder = 9;
    this.hairlines.visible = false;
    this.scene.add(...this.lights(), this.pool, this.beams, this.outline, this.hairlines);
    this.outline.renderOrder = 11;
    this.canvas.addEventListener("webglcontextlost", () => events.onLost());
    new ResizeObserver(() => this.resize()).observe(holder);
    this.listen();
  }

  /** Show the number keys under the bars as usable only while they are. */
  setKeys(on: boolean): void {
    if (on === this.keysOn) return;
    this.keysOn = on;
    this.bars?.keys(on);
    this.request();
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

  /** Put one run's characters on stage. `before` is the run the last of them has just joined. */
  setCast(now: Prepared, before?: Prepared, picked?: number): void {
    this.trace = now.trace;
    this.enter(now.chars, now.rows, now.across);
    this.unread = false;
    this.stood = before && stand(layOut(before.rows, before.across, this.layout.up), before.lead);
    this.kept = Math.max(rowsKept(now.rows), before ? rowsKept(before.rows) : 1);
    this.stands = this.buildStands({ each: now.steps[0].each, top: now.steps[0].top });
    const bars = ({ bars }: Prepared, without?: number) =>
      buildBars(bars, this.kept, this.aspect, dimensions(this.layout, "finale"), this.theme, (tops, size) => this.buildCrowd(bars.chars, tops, size, without));
    this.bars = bars(now);
    this.barsBefore = before && bars(before, picked);
    this.bars.keys(this.keysOn);
    this.scene.add(this.stands.group, this.bars.group);
    if (this.barsBefore) this.scene.add(this.barsBefore.group);
    this.again = { enter: () => this.setCast(now, before, picked), aspect: this.aspect };
  }

  /** Put characters on stage that the model has not read. They have no numbers, so none are drawn. */
  setText(chars: string[], rows: number[], across: number): void {
    this.enter(chars, rows, across);
    this.unread = true;
    this.stood = undefined;
    this.kept = 1;
    this.stands = this.buildStands({ each: chars.map(() => [0]), top: 1 });
    this.stands.strips.visible = false;
    this.scene.add(this.stands.group);
    this.again = { enter: () => this.setText(chars, rows, across), aspect: this.aspect };
  }

  /** The characters and the theatre around them. */
  private enter(chars: string[], rows: number[], across: number): void {
    this.chars = chars;
    this.phone = across < LONGEST_ROW;
    const { clientWidth, clientHeight } = this.holder;
    // While someone types the rows stand close, so that more of them fit over the keyboard.
    this.layout = layOut(rows, across, this.phone && !this.typing ? phoneRise(rows, (clientHeight - this.headroom) / Math.max(1, clientWidth)) : undefined);
    this.shown = undefined;
    this.move = undefined;
    for (const part of [this.tiles, this.stands, this.bars, this.barsBefore]) if (part) dispose(part.group);
    this.bars = this.barsBefore = undefined;
    this.cut.clear();
    const wanted = `${rows.length} ${this.layout.width} ${across} ${this.layout.up}`;
    if (wanted !== this.built) {
      if (this.theatre) dispose(this.theatre.group);
      if (this.lamps) dispose(this.lamps.group);
      this.built = wanted;
      this.theatre = new Theatre(this.layout, this.theme);
      this.size = this.theatre.size;
      this.lamps = buildLamps(this.size, this.theme);
      this.scene.add(this.theatre.group, this.lamps.group);
    }
    this.tiles = this.buildTiles(chars, 1);
    this.scene.add(this.tiles.group);
  }

  private get aspect(): number {
    return this.holder.clientWidth / Math.max(1, this.holder.clientHeight);
  }

  /** Build every set now, so that nothing has to be built while the show runs. */
  rehearse(): void {
    this.theatre!.buildAll();
  }

  /** Draw one moment: the scenery, and who looks at whom. */
  perform(scenery: Scenery, shown: Shown): void {
    this.scenery = scenery;
    setStrips(this.stands!.strips, scenery.strips);
    this.show(shown);
  }

  show(next: Shown): void {
    const before = this.shown;
    this.shown = { ...next };
    const { block, head, from, top, allBeams } = next;
    const { quiet = false, beams, hairlines = false, walk, dimmed, readings, bars, lamps } = this.scenery;
    // Nobody looks at anyone in a text the model has not read.
    const weights: ArrayLike<number> = quiet ? [] : attentionRow(this.trace, block, head, from);
    this.drawn = quiet ? [] : chooseBeams(weights, from, allBeams || beams ? Infinity : undefined).beams;
    if (beams) this.drawn = this.drawn.filter((b) => beams.includes(b.to));

    if (!before || before.from !== from) {
      const target = this.unread ? [...this.layout.places, this.layout.places.at(-1)!] : stand(this.layout, from);
      // The empty place opens where the character was standing, so only the characters move.
      const start = this.standing.length === target.length && before ? [...this.standing.slice(0, -1), target.at(-1)!] : target;
      this.move = this.calm || !before ? undefined : { from: start, to: target, start: this.paused ? 0 : performance.now() };
      this.standing = this.move ? start : target;
    }

    const colour = this.colours()[head];
    const high = screen(colour);
    for (const mesh of [this.beams, this.pool, this.tiles!.face]) (mesh.material as THREE.ShaderMaterial).uniforms.high.value.copy(high);
    this.lamps!.light(quiet ? -1 : head, this.colours(), readings);
    this.lampsUp = (1 - lamps) * 6;
    this.lamps!.group.position.y = this.lampsUp;
    this.lamps!.group.visible = lamps > 0;
    for (const [name, group] of [["now", this.bars], ["before", this.barsBefore]] as const) group?.set(bars?.of === name ? bars : { in: 0, rise: 0, dim: false });
    // Someone walking on is followed by a plain spotlight.
    this.pool.visible = !quiet || walk !== undefined;
    if (quiet) this.pool.material.uniforms.high.value.copy(screen(parseHex(this.theme.tungsten)));

    const level = (weight: number) => Math.min(1, weight / top);
    // A character lights up when its beam arrives.
    const reach = this.scenery.reach ?? 1;
    const onTile = (weight: number) => (quiet || reach < 1 ? 0 : level(weight));
    for (const mesh of [this.beams, this.hairlines]) mesh.material.uniforms.reach.value = reach;
    const info = this.tiles!.face.geometry.attributes.info as THREE.InstancedBufferAttribute;
    this.chars.forEach((char, i) => {
      const kind = this.unread ? KIND.plain : i === from ? KIND.selected : i > from || dimmed ? KIND.later : KIND.plain;
      const pointed = next.outlined && i === next.to && i !== from;
      info.setXYZW(i, this.tiles!.unique.indexOf(char), i < from ? onTile(weights[i]) : 0, kind, pointed ? 1 : 0);
    });
    // The selected character's weight on itself belongs to its empty place.
    info.setXYZW(this.chars.length, 0, onTile(weights[from]), KIND.empty, next.outlined && next.to === from ? 1 : 0);
    info.needsUpdate = true;

    const levels = this.beams.geometry.attributes.level as THREE.InstancedBufferAttribute;
    this.drawn.forEach((b, i) => levels.setX(i, level(b.weight)));
    levels.needsUpdate = true;
    this.beams.geometry.instanceCount = this.drawn.length;
    this.outline.visible = next.outlined && next.to <= from;
    this.hairlines.visible = hairlines;
    this.hairlines.geometry.instanceCount = this.drawn.length;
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
    const seat = this.seat();
    this.pose.turn = clamp(this.pose.turn + turn, -ORBIT.turn - seat.turn, ORBIT.turn - seat.turn);
    this.pose.lift = clamp(this.pose.lift + lift, ORBIT.lowest - seat.lift, ORBIT.highest - seat.lift);
    this.request();
  }

  /** Where the show wants the viewer now. */
  private seat(): { turn: number; lift: number } {
    const { was, at, move } = this.scenery.camera;
    const from = was ?? at;
    return { turn: from.turn + (at.turn - from.turn) * move, lift: from.lift + (at.lift - from.lift) * move };
  }

  /** The seat, plus how far the viewer has moved from it. */
  private view(): { turn: number; lift: number } {
    const { turn, lift } = this.seat();
    const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
    return { turn: clamp(turn + this.pose.turn, -ORBIT.turn, ORBIT.turn), lift: clamp(lift + this.pose.lift, ORBIT.lowest, ORBIT.highest) };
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
    const { turn, lift } = this.view();
    camera.aspect = this.aspect;
    // Far enough back for the acting area and a strip of curtain, whichever way is tighter.
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const [low, high] = [-0.75, top + 0.5];
    const span = high - low;
    const away = (Math.max((half + 1) / (tan * camera.aspect), span / 2 / tan) + front - 0.7) * (1 + 0.12 * Math.abs(turn));
    const middle = low + span / 2;
    camera.position.set(
      Math.sin(turn) * Math.cos(lift) * away,
      middle + Math.sin(lift) * away,
      Math.cos(turn) * Math.cos(lift) * away,
    );
    camera.lookAt(0, middle, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const { zoom, x, y } = this.framing();
    const crop = new THREE.Matrix4().makeScale(zoom * pose.zoom, zoom * pose.zoom, 1).setPosition(x * pose.zoom + pose.panX, y * pose.zoom + pose.panY, 0);
    camera.projectionMatrix.premultiply(crop);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    const open = this.scenery.curtain ?? 1;
    const hung = this.phone ? this.hangLamps() : 0;
    if (this.phone) this.shade();
    this.theatre!.place(this.scenery.set, open, turn, 2.4 * Math.max(0, lift - 0.12) + hung, this.sunk, this.kept);
    this.lamps!.frame(camera, open === 1 ? this.scenery.numbers : 0, this.phone ? this.ceiling : 1);
  }

  /** How far down the back rows are. Low enough to be under the stage. */
  private get sunk(): number {
    return (this.scenery.sunk ?? 0) * (this.layout.rows.length * this.layout.up + 2);
  }

  /** Zoom and shift that make the wanted part of the stage fill the picture, whatever its shape. */
  private framing(): { zoom: number; x: number; y: number } {
    const { at, was = at, move } = this.scenery.camera;
    if (this.phone) {
      const b = this.fitPhone(at);
      const a = move === 1 ? b : this.fitPhone(was);
      const mix = (from: number, to: number) => from + (to - from) * move;
      return { zoom: mix(a.zoom, b.zoom), x: mix(a.x, b.x), y: mix(a.y, b.y) };
    }
    const fit = (what: Frame) => {
      const first = what === "lead" ? this.chars.length - this.closeUp : what === "bars" ? Math.max(0, this.chars.length - LAST_FEW) : 0;
      const corners: Point[] = [];
      this.standing.forEach(([x, y, z], i) => {
        if (i < first) return;
        for (const a of what === "lead" ? [-0.52, 0.62] : [-0.5, 0.5]) for (const b of [-ROW.plinth - (what === "lead" ? 0.55 : 0.1), TILE.height]) corners.push([x + a * TILE.width, y + b, z + PLINTH_DEPTH / 2]);
      });
      if (what === "bars") corners.push(...(this.scenery.bars?.of === "before" ? this.barsBefore : this.bars)!.frame);
      if (what === "cast") {
        const { rig: at, half } = this.size;
        for (const x of [-1, 1]) for (const y of [-1.3, 1]) corners.push([x * half * 0.9, at.y + y, at.z]);
      }
      const seen = corners.map((p) => this.project(p));
      const [left, right] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))];
      const [bottom, top] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))];
      if (what === "whole") {
        // The stage as it is. Only from the steepest angles must it shift, so nobody leaves the picture.
        const shift = (min: number, max: number) => Math.max(0, -0.97 - min) - Math.max(0, max - 0.97);
        return { zoom: 1, x: shift(left, right), y: shift(bottom, top) };
      }
      const zoom = Math.min(4, Math.max(what === "lead" ? 1 : 0.8, Math.min((what === "lead" ? 2 : 1.92) / (right - left), 1.88 / (top - bottom))));
      // The close-up starts at the top of the front row, so no half of another row shows above it.
      if (what === "lead") return { zoom, x: (-(left + right) / 2) * zoom, y: 0.95 - top * zoom };
      return { zoom, x: (-(left + right) / 2) * zoom, y: (-(bottom + top) / 2) * zoom };
    };
    const b = fit(at.frame);
    const a = move === 1 ? b : fit(was.frame);
    const mix = (from: number, to: number) => from + (to - from) * move;
    return { zoom: mix(a.zoom, b.zoom), x: mix(a.x, b.x), y: mix(a.y, b.y) };
  }

  /** The top of the part of the picture that no words lie over, from -1 to 1. */
  private get ceiling(): number {
    return 1 - (2 * this.headroom) / Math.max(1, this.holder.clientHeight);
  }

  /** The first character of a phone's close view. */
  private get closeFrom(): number {
    const first = Math.max(0, this.chars.length - PHONE_CLOSE);
    for (let i = first; i >= Math.max(0, first - 2); i--) if (i === 0 || this.chars[i - 1] === " " || this.chars[i - 1] === "\n") return i;
    return first;
  }

  /** Whether a seat is close to the last few characters. It is not when a beam reaches past them. */
  private isClose({ frame, reach = [] }: Seat): boolean {
    const { closeFrom } = this;
    return !this.typing && (frame === "lead" || frame === "rows") && closeFrom > 0 && reach.every((to) => to >= closeFrom);
  }

  /** The same for a phone: everything wanted fills the picture, below the words at the top. */
  private fitPhone(seat: Seat): { zoom: number; x: number; y: number } {
    const count = this.chars.length;
    const { rows } = this.layout;
    const close = this.isClose(seat);
    const bars = seat.frame === "bars" ? (this.scenery.bars?.of === "before" ? this.barsBefore : this.bars) : undefined;
    let first = 0;
    if (this.typing) first = rows.slice(0, -TYPING_ROWS).reduce((a, b) => a + b, 0);
    else if (close) first = this.closeFrom;
    else if (bars) first = count - Math.max(rows.at(-1)!, Math.min(count, LAST_FEW));
    const corners: Point[] = [];
    for (let i = first; i < this.standing.length; i++) {
      const [x, y, z] = this.standing[i];
      for (const a of [-0.55, 0.55]) for (const b of [-ROW.plinth - 0.95, TILE.height + 0.1]) corners.push([x + a * TILE.width, y + b, z + PLINTH_DEPTH / 2]);
    }
    if (bars) corners.push(...bars.frame);
    else if (!this.typing) {
      // Every beam there could be, so that the view does not depend on which are drawn yet.
      this.arcs.forEach((arc, to) => to >= first && corners.push(...[0.2, 0.35, 0.5, 0.65, 0.8].map((t) => arcPoint(arc, t))));
      if (!close) {
        const { rig } = this.size;
        for (const x of [-1, 1]) corners.push([x * this.rigReach, rig.y + PLATE_TOP + 0.4, rig.z]);
      }
    }
    const seen = corners.map((p) => this.project(p));
    const [left, right] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))];
    const [bottom, top] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))];
    const { ceiling } = this;
    const zoom = Math.min(4, 1.95 / (right - left), (ceiling + 0.98) / (top - bottom));
    const spare = ceiling + 0.98 - (top - bottom) * zoom;
    // A text that nobody has read has no beams or lamps over it, so it stands in the middle.
    const below = this.unread && !this.typing ? spare * 0.45 : Math.min(0.08, spare / 4);
    return { zoom, x: (-(left + right) / 2) * zoom, y: -0.98 + below - bottom * zoom };
  }

  /** How far the lamps reach to each side, numbers included. */
  private get rigReach(): number {
    return lampX(this.size, HEAD_COLOURS.length - 1) + (lampX(this.size, 1) - lampX(this.size, 0)) / 2;
  }

  /**
   * On a phone the lamps always hang right under the words, over the middle of the picture, so all
   * six numbers can be read from every seat. Returns how far they were raised.
   */
  private hangLamps(): number {
    const { group } = this.lamps!;
    const { y, z } = this.size.rig;
    const reach = this.rigReach;
    const [a, b, c] = [this.project([-reach, y, z]), this.project([reach, y, z]), this.project([0, y + 1, z])];
    const across = b.x - a.x;
    const up = c.y - (a.y + b.y) / 2;
    const scale = Math.min(1, 1.9 / across);
    const room = Math.max(0, 0.95 - (scale * across) / 2);
    const middle = (a.x + b.x) / 2;
    const x = ((Math.min(room, Math.max(-room, middle)) - middle) / across) * 2 * reach;
    // Seen from the side, one end is higher than the other.
    const highest = Math.max(...[-reach, reach].map((end) => this.project([end, y + PLATE_TOP, z]).y));
    const wanted = (this.ceiling - 0.045 - highest) / up + PLATE_TOP * (1 - scale);
    // Never lower than the highest beam allows. No beam is that high in a close view, only heads.
    const { at, was = at, move } = this.scenery.camera;
    const close = Number(this.isClose(was)) * (1 - move) + Number(this.isClose(at)) * move;
    const lowest = -close * (LAMPS_OVER.first + LAMPS_OVER.each * (this.layout.rows.length - 1) - 1.2);
    // Without room for them they go up out of the picture, not half behind the words.
    const raised = wanted >= lowest - 0.2 ? Math.max(lowest, wanted) : lowest + 6 * (lowest - 0.2 - wanted);
    group.scale.setScalar(scale);
    group.position.set(x, raised + y * (1 - scale) + this.lampsUp, z * (1 - scale));
    return Math.max(0, raised);
  }

  /** On a phone's close view, rows that have no part in it go dark, and so does whoever is cut off by the edge. */
  private shade(): void {
    const { at, was = at, move } = this.scenery.camera;
    const close = Number(this.isClose(was)) * (1 - move) + Number(this.isClose(at)) * move;
    const { rowOf } = this.layout;
    const taking = new Set([rowOf[this.shown?.from ?? this.chars.length - 1], ...this.drawn.map(({ to }) => rowOf[to])]);
    const { ceiling } = this;
    const { body, face: faces } = this.tiles!;
    const { blocks, strips } = this.stands!;
    const colour = new THREE.Color();
    const cut = new Set<number>();
    const onFace = faces.geometry.attributes.shade as THREE.InstancedBufferAttribute;
    const onStrip = strips.geometry.attributes.shade as THREE.InstancedBufferAttribute;
    this.standing.forEach((place, i) => {
      const own = i < this.chars.length;
      const [x, y, z] = own ? this.spot(i) : place;
      const low = this.project([x - TILE.width / 2, y - ROW.plinth, z + TILE.depth / 2]);
      const high = this.project([x + TILE.width / 2, y + TILE.height, z + TILE.depth / 2]);
      const out = Math.max((-1 - low.x) / (high.x - low.x), (high.x - 1) / (high.x - low.x), (high.y - Math.max(ceiling, 0)) / (high.y - low.y) - 0.1, 0);
      // Whoever is looked at closely with opera glasses is left alone.
      const edge = this.pose.zoom > 1 || (this.scenery.enter && own && this.scenery.enter[i] < 1) ? 1 : Math.max(0, 1 - out / 0.12);
      if (!edge) cut.add(i);
      const light = edge * (!own || taking.has(rowOf[i]) ? 1 : 1 - (1 - ASIDE) * close);
      onFace.setX(i, light);
      colour.setScalar(light);
      blocks.setColorAt(i, colour);
      if (!own) return;
      body.setColorAt(i, colour);
      onStrip.setX(i, light);
    });
    onFace.needsUpdate = onStrip.needsUpdate = body.instanceColor!.needsUpdate = blocks.instanceColor!.needsUpdate = true;
    if (cut.size === this.cut.size && [...cut].every((i) => this.cut.has(i))) return;
    this.cut = cut;
    this.place();
  }

  // ---- Drawing ------------------------------------------------------------------------------

  request(): void {
    this.frame ||= requestAnimationFrame((now) => this.tick(now));
  }

  private tick(now: number): void {
    this.frame = 0;
    if (!this.shown || !this.holder.clientWidth) return;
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
    this.events.onMove();
    if (this.move && !this.paused) this.request();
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
    // A gap this long means that nothing was moving. A phone may really be that slow.
    if (gap > (this.phone ? 1200 : 200)) return void (slow.times = []);
    slow.times.push(gap);
    if (slow.times.length < 30) return;
    const middle = slow.times.sort((a, b) => a - b)[15];
    slow.times = [];
    if (this.phone && slow.ratio === LOWEST && middle > CRAWL) {
      if (++slow.crawling === 3) this.events.onSlow();
    } else slow.crawling = 0;
    if (middle > 24 && slow.ratio > LOWEST) {
      slow.ratio = this.phone && middle > CRAWL ? LOWEST : Math.max(LOWEST, slow.ratio * 0.8);
      this.resize();
    }
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.holder;
    if (!width || !height) return;
    this.renderer.setPixelRatio(this.phone ? Math.min(this.slow.ratio, Math.sqrt(PHONE_PIXELS / (width * height))) : this.slow.ratio);
    this.renderer.setSize(width, height);
    // A phone's rows and bars are placed for the shape of the picture. Someone typing sees neither change.
    if (this.phone && this.shown && this.again && !this.typing && Math.abs(this.again.aspect / this.aspect - 1) > 0.03) {
      const { shown } = this;
      this.again.enter();
      this.perform(this.scenery, shown);
    }
    // Draw at once: resizing clears the picture, and waiting would flash.
    if (!this.shown) return;
    this.render();
    this.events.onMove();
  }

  /** Where character `i` is now, on its way on or to its new place. */
  private spot(i: number): Point {
    const [x, y, z] = this.above(i);
    return [x, this.isBehind(i) ? y - this.sunk : y, z];
  }

  /** In a row that makes way for the bars. */
  private isBehind(i: number): boolean {
    return this.layout.rowOf[i] < this.layout.rows.length - this.kept;
  }

  private above(i: number): Point {
    const [x, y, z] = this.standing[i];
    const { enter, walk, shift = 1 } = this.scenery;
    if (walk !== undefined && i === this.chars.length - 1) {
      // From the wings along the floor in small steps, then up onto the plinth.
      const wing = this.size.half + 1;
      const climb = Math.max(0, (walk - 0.75) / 0.25);
      const { base } = this.layout;
      return [wing + (x - wing) * walk, base + (y - base) * climb + 0.1 * Math.abs(Math.sin(walk * 5 * Math.PI)), z + 0.5 * (1 - climb)];
    }
    if (shift < 1 && this.stood) return this.stood[i].map((from, k) => from + (this.standing[i][k] - from) * shift) as Point;
    // Before the show starts everyone waits off to the right, in order.
    return [x + (1 - (enter?.[i] ?? 1)) * (this.size.half * 2 + 2), y, z];
  }

  /** Still in the wings: past the side curtain, where the audience could see round its outer edge. */
  private offstage(x: number): boolean {
    return !!this.scenery.enter && x > this.size.half + 3.5;
  }

  /** The lead has arrived, so its own place can be marked. */
  private get placed(): boolean {
    return !this.unread && (this.scenery.enter?.at(-1) ?? 1) === 1;
  }

  /** Put tiles, beams and pool where everyone is standing now. */
  private place(): void {
    const { standing } = this;
    const { from, to } = this.shown!;
    const { body, face: faces } = this.tiles!;
    const matrix = new THREE.Matrix4();
    this.placeStands(matrix);
    standing.forEach((_, i) => {
      const isTile = i < this.chars.length;
      const [x, y, z] = isTile ? this.spot(i) : standing[i];
      // Someone walking rocks from foot to foot.
      const { walk = 1 } = this.scenery;
      const lean = walk < 1 && i === this.chars.length - 1 ? 0.13 * Math.cos(walk * 5 * Math.PI) : 0;
      const put = (mesh: THREE.InstancedMesh, forward: number) => mesh.setMatrixAt(i, matrix.makeRotationZ(lean).setPosition(x, y + TILE.height / 2, z + forward));
      if (isTile) put(body, 0);
      put(faces, isTile ? TILE.depth / 2 + 0.004 : 0);
      if (this.cut.has(i) || (isTile ? this.offstage(x) : !this.placed)) {
        matrix.makeScale(0, 0, 0);
        faces.setMatrixAt(i, matrix);
        if (isTile) body.setMatrixAt(i, matrix);
      }
    });
    body.instanceMatrix.needsUpdate = faces.instanceMatrix.needsUpdate = true;
    const [x, y, z] = this.spot(from);
    this.pool.position.set(x, (this.walking ? this.layout.base : y - ROW.plinth) + 0.012, z + 0.1);

    this.arcs = arcs(standing, from, this.layout);
    this.setArcs(this.beams, this.drawn.map((b) => this.arcs[b.to]));
    if (to <= from) this.setArcs(this.outline, [this.arcs[to]]);
    if (this.scenery.hairlines) this.setArcs(this.hairlines, this.drawn.map((b) => this.arcs[b.to]));
  }

  /** The last character is still on the floor. */
  private get walking(): boolean {
    return (this.scenery.walk ?? 1) < 1;
  }

  /** Plinths go with their characters, and one stays under the empty place. */
  private placeStands(matrix: THREE.Matrix4): void {
    if (!this.stands) return;
    const { blocks, strips } = this.stands;
    const lead = this.chars.length - 1;
    const joining = this.scenery.walk !== undefined;
    this.standing.forEach((_, i) => {
      const own = i < this.chars.length;
      const [x, y, z] = own ? this.spot(i) : this.standing[i];
      const hidden = this.cut.has(i) || (own ? this.offstage(x) : !this.placed);
      if (hidden || (this.walking && i === lead)) matrix.makeScale(0, 0, 0);
      else matrix.makeTranslation(x, y - ROW.plinth / 2, z);
      blocks.setMatrixAt(i, matrix);
      if (!own) return;
      // Someone who has only just joined has no numbers yet.
      if (joining && i === lead) matrix.makeScale(0, 0, 0);
      strips.setMatrixAt(i, matrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, PLINTH_DEPTH / 2 + 0.004)));
    });
    blocks.instanceMatrix.needsUpdate = strips.instanceMatrix.needsUpdate = true;
  }

  private setArcs(mesh: THREE.Mesh, list: Arc[]): void {
    const { start, end, rise, bow } = mesh.geometry.attributes as Record<string, THREE.InstancedBufferAttribute>;
    list.forEach((arc, i) => {
      start.setXYZ(i, ...arc.start);
      end.setXYZ(i, ...arc.end);
      rise.setX(i, arc.rise);
      bow.setX(i, arc.bow);
    });
    for (const attribute of [start, end, rise, bow]) attribute.needsUpdate = true;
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

  /** Everyone's plinth and strip. */
  private buildStands(values: StripValues) {
    const blocks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(TILE.width, ROW.plinth, PLINTH_DEPTH),
      new THREE.MeshLambertMaterial({ color: "#3d3225" }),
      values.each.length + 1,
    );
    blocks.frustumCulled = false;
    const strips = buildStrips(new THREE.PlaneGeometry(TILE.width - 0.06, ROW.plinth - 0.06), values, this.theme);
    return { group: new THREE.Group().add(blocks, strips), blocks, strips };
  }

  /** The ten likeliest characters, each standing on its bar. One who was picked has left. */
  private buildCrowd(chars: string[], tops: Point[], size: number, picked = -1): THREE.Object3D {
    const { group, body, face: faces, unique } = this.buildTiles(chars, 0);
    const matrix = new THREE.Matrix4();
    const info = faces.geometry.attributes.info as THREE.InstancedBufferAttribute;
    chars.forEach((char, i) => info.setXYZW(i, unique.indexOf(char), 0, picked < 0 ? KIND.plain : KIND.later, 0));
    // They ride up on their bars.
    group.userData.place = (y: (i: number) => number) => {
      tops.forEach(([x, , z], i) => {
        if (i === picked) matrix.makeScale(0, 0, 0);
        else matrix.makeScale(size, size, size).setPosition(x, y(i) + (TILE.height / 2) * size, z);
        body.setMatrixAt(i, matrix);
        faces.setMatrixAt(i, matrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, TILE.depth / 2 + 0.004)));
      });
      body.instanceMatrix.needsUpdate = faces.instanceMatrix.needsUpdate = true;
    };
    return group;
  }

  /** `spare` faces are for empty places. */
  private buildTiles(chars: string[], spare: number) {
    const count = chars.length;
    const unique = [...new Set(chars)];
    const body = new THREE.InstancedMesh(
      new RoundedBoxGeometry(TILE.width, TILE.height, TILE.depth, 2, 0.07),
      new THREE.MeshLambertMaterial({ color: "#6d5a42" }),
      count,
    );
    const columns = Math.ceil(Math.sqrt(unique.length));
    const faces = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(face.size.width, face.size.height),
      new THREE.ShaderMaterial({
        uniforms: {
          glyphs: { value: this.glyphs(unique, columns) },
          columns: { value: columns },
          low: { value: screen(parseHex(this.theme.stage)) },
          high: { value: new THREE.Vector3() },
          chalk: { value: screen(parseHex(this.theme.chalk)) },
          cue: { value: screen(parseHex(this.theme.cue)) },
        },
        vertexShader: face.vertex,
        fragmentShader: face.fragment,
      }),
      count + spare,
    );
    faces.geometry.setAttribute("shade", new THREE.InstancedBufferAttribute(new Float32Array(count + spare).fill(1), 1));
    faces.geometry.setAttribute("info", new THREE.InstancedBufferAttribute(new Float32Array((count + spare) * 4), 4));
    // Tiles move, so the bounds worked out from their first positions would go stale.
    body.frustumCulled = faces.frustumCulled = false;
    return { group: new THREE.Group().add(body, faces), body, face: faces, unique };
  }

  /** Every different character once, white on black. */
  private glyphs(unique: string[], columns: number): THREE.CanvasTexture {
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
    unique.forEach((char, i) => {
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
    for (const [name, size] of [["start", 3], ["end", 3], ["rise", 1], ["bow", 1], ["level", 1]] as const) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(most * size), size));
    }
    geometry.instanceCount = 1;
    const brightest = blendEquation === THREE.MaxEquation;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        width: { value: width },
        reach: { value: 1 },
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

  /** The box around each of the ten choices on the canvas, in CSS pixels. */
  choiceBoxes(): { x: number; y: number; width: number; height: number }[] {
    this.aim();
    return (this.bars?.boxes ?? []).map((corners) => {
      const [low, high] = corners.map((p) => this.toPixels(this.project(p)));
      return { x: low.x, y: high.y, width: high.x - low.x, height: low.y - high.y };
    });
  }

  /** How many of the last characters the close-up shows. Fewer in a taller picture, so they fill it. */
  get closeUp(): number {
    if (this.phone) return Math.min(this.chars.length - this.closeFrom, this.layout.rows.at(-1)!);
    return Math.min(CLOSE_UP, Math.floor(this.camera.aspect * 3), this.layout.rows.at(-1)!);
  }

  /** The floor just in front of a character, in CSS pixels, and how wide a character is there. */
  feetOf(i: number): { x: number; y: number; width: number } {
    const [x, y, z] = this.standing[i];
    const at = (dx: number) => this.toPixels(this.project([x + dx, y - ROW.plinth, z + PLINTH_DEPTH / 2]));
    return { ...at(0), width: at(0.5).x - at(-0.5).x };
  }

  lampCentre(head: number): { x: number; y: number } {
    const { rig: at } = this.size;
    const lamp = new THREE.Vector3(lampX(this.size, head), at.y - 0.62, at.z + 0.6);
    if (this.phone) lamp.applyMatrix4(this.lamps!.group.matrix);
    return this.toPixels(this.project([lamp.x, lamp.y, lamp.z]));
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
      if (this.sunk && this.isBehind(i)) continue; // nobody can see it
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
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) this.dragged = 0;
      // So that the arrow and number keys work after a click, in every browser.
      this.holder.focus({ preventScroll: true });
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.shown) return;
      const at = local(e);
      const last = pointers.get(e.pointerId);
      if (!last) {
        if (e.pointerType !== "mouse") return;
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
