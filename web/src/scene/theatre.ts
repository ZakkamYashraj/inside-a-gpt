/** Puts the right set on stage, and brings one on as another leaves. Pieces are shared between acts and built once. */
import * as THREE from "three";
import type { Theme } from "../theme";
import type { Layout } from "./layout";
import {
  arches, colonnade, curtains, dimensions, floor, frontEdge, gauze, ladder, LINEN, platforms, podium, revolve, ropes, scaffold, walls, workingLight,
  type Act, type Dimensions,
} from "./set";

export const ACTS: Act[] = [1, 2, 3, 4, 5, 6, "finale"];

/** Something that comes on in its own way. 0 is out of sight, 1 is in place. */
interface Piece {
  object: THREE.Object3D;
  enter(u: number): void;
  /** Only curtains: drawn apart, and drawn aside when seen from the side. */
  cloth?: ReturnType<typeof curtains>;
}

export interface SetChange {
  act: Act;
  was?: Act;
  /** How far the change from `was` to `act` has come. */
  change: number;
}

const smooth = (u: number) => u * u * (3 - 2 * u);
const part = (u: number, from: number, to: number) => smooth(Math.min(1, Math.max(0, (u - from) / (to - from))));

export class Theatre {
  readonly group = new THREE.Group();
  /** The same for every act, except how deep it is. */
  readonly size: Dimensions;
  private readonly grounds = new Map<string, THREE.Object3D>();
  private readonly pieces = new Map<string, Piece>();

  constructor(private readonly layout: Layout, private readonly theme: Theme) {
    this.size = dimensions(layout, 1);
  }

  /** Build every act now, so nothing is built during the show. */
  buildAll(): void {
    for (const act of ACTS) {
      this.groundOf(act);
      this.piecesOf(act);
    }
  }

  /** `sunk` lowers the steps behind the first `kept` rows by this much. */
  place({ act, was = act, change }: SetChange, open: number, turn: number, rise: number, sunk: number, kept: number): void {
    for (const object of this.group.children) object.visible = false;
    // The floor and walls differ too little to be seen changing, so they change at once, halfway.
    for (const object of this.groundOf(change < 0.5 ? was : act)) object.visible = true;
    for (const [name, object] of this.grounds) if (name.startsWith("platforms")) object.children.forEach((step, i) => step.position.setY(i + 1 >= kept ? -sunk : 0));
    const coming = this.piecesOf(act);
    const leaving = change < 1 ? this.piecesOf(was).filter((piece) => !coming.includes(piece)) : [];
    const staying = was === act || change === 1 ? coming : this.piecesOf(was);
    for (const piece of coming) this.show(piece, staying.includes(piece) ? 1 : part(change, 0.3, 1), open, turn, rise);
    for (const piece of leaving) this.show(piece, 1 - part(change, 0, 0.6), open, turn, rise);
  }

  private show(piece: Piece, u: number, open: number, turn: number, rise: number): void {
    piece.object.visible = u > 0;
    if (!u) return;
    piece.enter(u);
    // Nor may the front arch cross their numbers, so it grows taller.
    if (piece.object.name === "arches") piece.object.children[0].scale.y = 1 + rise / this.size.top;
    if (!piece.cloth) return;
    const { sides, flats, top } = piece.cloth;
    const { half } = this.size;
    // From a high seat the top curtain would hang in front of the lamps, so it is drawn up.
    top.position.y = rise;
    sides.forEach((curtain, i) => {
      const side = i ? 1 : -1;
      // Seen from the side, the nearer curtain is drawn back with the wall beyond it, so neither hides a character.
      const aside = side * 9 * Math.max(0, Math.sin(turn * side) - 0.15);
      // Closed, the cloth is stretched from its outer edge to just past the middle.
      const outer = half + 4.5;
      const stretch = 1 + (1 - open) * ((outer + 0.3) / 4.5 - 1);
      curtain.scale.x = stretch;
      curtain.position.x = side * outer * (1 - stretch) + aside;
      flats[i].visible = turn * side < 0.15;
    });
  }

  // ---- Floors and walls ----------------------------------------------------------------------

  private ground(name: string, build: () => THREE.Object3D): THREE.Object3D {
    let object = this.grounds.get(name);
    if (!object) {
      this.grounds.set(name, (object = build()));
      object.name = name;
      object.visible = false;
      this.group.add(object);
    }
    return object;
  }

  private groundOf(act: Act): THREE.Object3D[] {
    const deep = act === "finale";
    const size = dimensions(this.layout, act);
    return [
      ...(act === 5
        ? [this.ground("revolve", () => revolve(size))]
        : [this.ground(`floor ${deep}`, () => floor(size)), this.ground("edge", () => frontEdge(size))]),
      ...(size.base ? [this.ground(`podium ${deep}`, () => podium(size))] : []),
      this.ground(`platforms ${deep}`, () => platforms(this.layout, size)),
      this.ground(act === 1 ? "brick" : `walls ${deep}`, () => walls(size, act === 1)),
    ];
  }

  // ---- What each act brings ------------------------------------------------------------------

  private piece(name: string, build: () => THREE.Object3D, enter: (object: THREE.Object3D, away: number) => void): Piece {
    let piece = this.pieces.get(name);
    if (!piece) {
      const object = build();
      object.name = name;
      this.pieces.set(name, (piece = { object, enter: (u) => enter(object, 1 - u) }));
      object.visible = false;
      this.group.add(object);
    }
    return piece;
  }

  private cloth(name: string, colour?: string, gold?: string): Piece {
    const piece = this.piece(name, () => new THREE.Group(), this.hang);
    if (!piece.cloth) {
      piece.cloth = curtains(this.size, this.theme, colour, gold);
      const { sides, flats, top } = piece.cloth;
      piece.object.add(...sides, ...flats, top);
    }
    return piece;
  }

  /** Down from above, and back up. */
  private readonly hang = (object: THREE.Object3D, away: number) => object.position.setY(away * (this.size.top + 4));

  private piecesOf(act: Act): Piece[] {
    const { size } = this;
    const roll = (side: number) => (object: THREE.Object3D, away: number) => (object.userData.x ??= object.position.x, object.position.setX(object.userData.x + side * away * (size.half * 2 + 6)));
    switch (act) {
      case 1:
        return [this.cloth("red"), this.piece("light", () => workingLight(size), roll(-0.4)), this.piece("ladder", () => ladder(size), roll(0.4))];
      case 2:
        return [this.cloth("linen", LINEN, "#8d8474"), this.piece("gauze", () => gauze(size), this.hang)];
      case 3:
        return [this.cloth("grey", "#3b352b", "#5b554c"), this.piece("scaffold", () => scaffold(size), roll(1))];
      case 4:
        // One arch after another, the nearest first.
        return [this.piece("arches", () => arches(size), (object, away) => {
          const { children } = object;
          children.forEach((arch, i) => arch.position.setY((1 - part(1 - away, (i / children.length) * 0.5, (i / children.length) * 0.5 + 0.5)) * (size.top + 8)));
        })];
      case 5:
        return [this.cloth("red"), this.piece("colonnade", () => colonnade(size), (object, away) => {
          object.position.y = -away * size.top;
          object.rotation.y = away * 0.5;
        })];
      case 6:
        return [this.piece("ropes", () => ropes(size), this.hang)];
      default:
        return [this.cloth("red")];
    }
  }
}
