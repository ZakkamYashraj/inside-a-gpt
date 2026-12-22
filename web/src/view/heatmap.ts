/**
 * The attention heatmap: rows look, columns are looked at. Only the visible part
 * is drawn, so large texts stay quick to scroll even when zoomed in.
 */
import { visible } from "../trace";
import type { Theme } from "../theme";
import { heatColour, parseHex } from "./format";

export interface Cell {
  row: number;
  col: number;
}

const ZOOMED = 24;
const LARGEST = 28;
/** Below this many pixels a character no longer fits, so positions are numbered instead. */
const LETTERS_FROM = 8;

export class Heatmap {
  private readonly canvas: HTMLCanvasElement;
  private readonly spacer: HTMLElement;
  /** One pixel per cell, scaled up when drawn. Blocked cells stay transparent. */
  private readonly image = document.createElement("canvas");
  private readonly hatch: CanvasPattern;
  private chars = [""];
  private selected: Cell = { row: 0, col: 0 };
  private zoomed = false;
  private cell = 1;
  private margin = 18;
  private side = 0;
  private frame = 0;
  /** Scrolling under a moving pointer would be confusing. */
  private hovering = false;

  constructor(
    private readonly scroller: HTMLElement,
    private readonly theme: Theme,
    /** `clicked` is false when the pointer only passes over. */
    private readonly onSelect: (cell: Cell, clicked: boolean) => void,
  ) {
    this.spacer = document.createElement("div");
    this.canvas = document.createElement("canvas");
    this.spacer.append(this.canvas);
    scroller.append(this.spacer);
    this.hatch = this.makeHatch();

    scroller.addEventListener("scroll", () => this.schedule());
    // A frame later: laying out changes the height of what is watched, which Safari reports as a loop.
    new ResizeObserver(() => requestAnimationFrame(() => this.layout())).observe(scroller.parentElement!);
    this.canvas.addEventListener("pointermove", (e) => e.pointerType === "mouse" && this.pick(e, false));
    this.canvas.addEventListener("click", (e) => this.pick(e, true));
    scroller.addEventListener("keydown", (e) => this.key(e));
  }

  get length(): number {
    return this.chars.length;
  }

  /** Whether zooming would make the cells any bigger. */
  get canZoom(): boolean {
    return this.zoomed || this.fitCell() < ZOOMED - 4;
  }

  get cellSize(): number {
    return this.cell;
  }

  setData(matrix: Float32Array, chars: string[], top: number): void {
    const resized = chars.length !== this.chars.length;
    this.chars = chars;
    const T = chars.length;
    this.image.width = this.image.height = T;
    const context = this.image.getContext("2d")!;
    const pixels = context.createImageData(T, T);
    const low = parseHex(this.theme.stage);
    const high = parseHex(this.theme.tungsten);
    for (let row = 0; row < T; row++) {
      for (let col = 0; col <= row; col++) {
        const at = (row * T + col) * 4;
        pixels.data.set(heatColour(matrix[row * T + col], top, low, high), at);
        pixels.data[at + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    if (resized) this.layout();
    else this.schedule();
  }

  /** Outline a cell. The page decides which. */
  mark(cell: Cell): void {
    if (cell.row === this.selected.row && cell.col === this.selected.col) return;
    this.selected = cell;
    if (!this.hovering) this.reveal();
    this.schedule();
  }

  private select({ row, col }: Cell, clicked: boolean): void {
    const clamp = (v: number) => Math.min(this.length - 1, Math.max(0, v));
    this.onSelect({ row: clamp(row), col: clamp(col) }, clicked);
  }

  /** Call when the map comes back on screen: its size cannot be worked out while it is hidden. */
  reappear(): void {
    this.layout();
    this.reveal();
  }

  setZoom(zoomed: boolean): void {
    this.zoomed = zoomed;
    this.layout();
    this.reveal();
  }

  /** Where the middle of a cell is on screen. Used by the automated test. */
  cellCentre({ row, col }: Cell): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    return {
      x: box.left + this.margin + (col + 0.5) * this.cell - this.scroller.scrollLeft,
      y: box.top + this.margin + (row + 0.5) * this.cell - this.scroller.scrollTop,
    };
  }

  private available(): number {
    const width = this.scroller.parentElement!.clientWidth - 2; // the border
    return Math.floor(Math.min(width, Math.max(320, innerHeight * 0.6)));
  }

  private fitCell(): number {
    const room = this.available() - 18;
    const small = room / this.length < LETTERS_FROM;
    return Math.min(LARGEST, (this.available() - (small ? 28 : 18)) / this.length);
  }

  private layout(): void {
    if (!this.scroller.parentElement!.clientWidth) return; // hidden
    // The same room for any text, so the page does not move as one grows.
    this.scroller.parentElement!.style.minHeight = `${this.available() + 2}px`;
    this.cell = this.zoomed ? Math.max(ZOOMED, this.fitCell()) : this.fitCell();
    this.margin = this.cell >= LETTERS_FROM ? 18 : 28;
    const total = Math.ceil(this.margin + this.cell * this.length);
    this.side = Math.min(total, this.available());
    this.scroller.style.width = this.scroller.style.height = `${this.side + 2}px`;
    this.scroller.style.overflow = total > this.side ? "auto" : "hidden";
    this.spacer.style.width = this.spacer.style.height = `${total}px`;
    // With scroll bars the visible square is a little smaller than the box.
    const width = total > this.side ? this.scroller.clientWidth : this.side;
    const height = total > this.side ? this.scroller.clientHeight : this.side;
    this.canvas.width = Math.round(width * devicePixelRatio);
    this.canvas.height = Math.round(height * devicePixelRatio);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.draw();
  }

  private reveal(): void {
    const show = (position: number, size: number, scroll: number) => {
      const start = position * this.cell;
      const room = size - this.margin;
      if (start < scroll) return start;
      if (start + this.cell > scroll + room) return start + this.cell - room;
      return scroll;
    };
    const s = this.scroller;
    s.scrollLeft = show(this.selected.col, s.clientWidth, s.scrollLeft);
    s.scrollTop = show(this.selected.row, s.clientHeight, s.scrollTop);
  }

  private schedule(): void {
    if (this.scroller.clientWidth) this.frame ||= requestAnimationFrame(() => this.draw());
  }

  private makeHatch(): CanvasPattern {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 8;
    const c = tile.getContext("2d")!;
    // Quiet stripes, but no part of them is the plain black of a zero weight.
    c.fillStyle = this.theme.stage;
    c.fillRect(0, 0, 8, 8);
    c.fillStyle = "#000";
    c.globalAlpha = 0.35;
    c.fillRect(0, 0, 8, 8);
    c.strokeStyle = this.theme.curtain;
    c.globalAlpha = 0.55;
    c.lineWidth = 1.5;
    c.beginPath();
    for (const offset of [-8, 0, 8]) {
      c.moveTo(offset, 8);
      c.lineTo(offset + 8, 0);
    }
    c.stroke();
    return c.createPattern(tile, "repeat")!;
  }

  private draw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const c = this.canvas.getContext("2d")!;
    const { cell, margin, selected, theme } = this;
    const T = this.length;
    const width = this.canvas.width / devicePixelRatio;
    const height = this.canvas.height / devicePixelRatio;
    const x = margin - this.scroller.scrollLeft;
    const y = margin - this.scroller.scrollTop;
    const size = T * cell;
    c.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    c.clearRect(0, 0, width, height);

    c.save();
    c.beginPath();
    c.rect(margin, margin, width - margin, height - margin);
    c.clip();
    c.fillStyle = this.hatch;
    // The blocked area is everything right of the diagonal's staircase.
    c.beginPath();
    for (let i = 0; i < T; i++) c.rect(x + (i + 1) * cell, y + i * cell, size - (i + 1) * cell, cell);
    c.fill();
    c.imageSmoothingEnabled = false;
    c.drawImage(this.image, x, y, size, size);

    // The selected row and column, then the cell itself.
    const rowY = y + selected.row * cell;
    const colX = x + selected.col * cell;
    c.lineWidth = 1;
    c.strokeStyle = theme.cue;
    c.strokeRect(x, rowY - 0.5, size, Math.max(cell, 2) + 1);
    c.strokeStyle = theme.tungsten;
    c.strokeRect(colX - 0.5, y, Math.max(cell, 2) + 1, size);
    const box = Math.max(cell, 7);
    c.lineWidth = 2;
    c.strokeStyle = theme.chalk;
    c.strokeRect(colX + cell / 2 - box / 2, rowY + cell / 2 - box / 2, box, box);
    c.restore();

    // Labels stay put while the cells scroll.
    const letters = cell >= LETTERS_FROM;
    const step = letters ? 1 : 32;
    c.font = `${letters ? Math.min(13, Math.max(8, cell * 0.8)) : 10}px ${theme.value}`;
    const label = (i: number) => (letters ? visible(this.chars[i]) : String(i + 1));
    for (let axis = 0; axis < 2; axis++) {
      const across = axis === 0;
      const chosen = across ? selected.col : selected.row;
      const origin = across ? x : y;
      const end = across ? width : height;
      c.textAlign = across ? (letters ? "center" : "left") : "right";
      c.textBaseline = across ? "alphabetic" : "middle";
      for (let i = 0; i < T; i++) {
        const middle = origin + (i + 0.5) * cell;
        if (middle < margin || middle > end) continue;
        const isChosen = i === chosen && letters;
        if (i % step !== 0 && !isChosen) continue;
        c.fillStyle = isChosen ? (across ? theme.tungsten : theme.cue) : theme.chalk;
        if (across) c.fillText(label(i), letters ? middle : middle - cell / 2, margin - 5);
        else c.fillText(label(i), margin - 3, middle);
      }
    }
  }

  private pick(event: MouseEvent, clicked: boolean): void {
    const col = Math.floor((event.offsetX - this.margin + this.scroller.scrollLeft) / this.cell);
    const row = Math.floor((event.offsetY - this.margin + this.scroller.scrollTop) / this.cell);
    if (event.offsetX < this.margin || event.offsetY < this.margin || row >= this.length || col >= this.length) return;
    if (!clicked && row === this.selected.row && col === this.selected.col) return;
    this.hovering = true;
    this.select({ row, col }, clicked);
    this.hovering = false;
  }

  private key(event: KeyboardEvent): void {
    const step = event.shiftKey ? 10 : 1;
    const { row, col } = this.selected;
    const moves: Record<string, Cell> = {
      ArrowUp: { row: row - step, col },
      ArrowDown: { row: row + step, col },
      ArrowLeft: { row, col: col - step },
      ArrowRight: { row, col: col + step },
      Home: { row, col: 0 },
      End: { row, col: row },
    };
    const next = moves[event.key];
    if (!next || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    this.select(next, true);
  }
}
