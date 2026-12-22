/** The 3D scene for one block and head, drawn from the same Trace as the 2D view. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Theme } from "../theme";
import { attentionRow, type Trace } from "../trace";
import { parseHex, type Rgb } from "../view/format";
import { HEAD_COLOURS } from "./colours";
import { ARC_POWER, arcs, chooseBeams, FORWARD, layOut, TILE, type Arc, type Beam, type Layout } from "./layout";
import { buildSet, type Dimensions } from "./set";

const BEAM_WIDTH = 0.19;
const BEAM_POINTS = 64;

export type View = "front" | "left" | "right" | "close";

/** Screen values from 0 to 1. The data shaders write these directly, with no tone mapping or lighting. */
const screen = (rgb: Rgb) => new THREE.Vector3(...rgb).divideScalar(255);

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 120);
  private readonly layout: Layout;
  private readonly size: Dimensions;
  private readonly curtains: THREE.Object3D[];
  private readonly flats: THREE.Object3D[];
  readonly beams: Beam[];
  readonly arcs: Arc[];
  readonly hidden: number;
  readonly hiddenShare: number;

  constructor(
    private readonly holder: HTMLElement,
    private readonly theme: Theme,
    trace: Trace,
    block: number,
    head: number,
    private readonly from: number,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color("#070605");
    holder.append(this.renderer.domElement);

    const chars = Array.from(trace.text);
    const weights = attentionRow(trace, block, head, from);
    const high = screen(HEAD_COLOURS[head]);
    this.layout = layOut(chars);
    ({ beams: this.beams, hidden: this.hidden, hiddenShare: this.hiddenShare } = chooseBeams(weights, from));
    this.arcs = arcs(this.beams, from, this.layout);

    const set = buildSet(this.layout, theme, HEAD_COLOURS, head);
    this.size = set.size;
    this.curtains = set.sides;
    this.flats = set.flats;
    this.scene.add(set.group, ...this.lights());
    this.scene.add(...this.tiles(chars, weights, high), this.drawBeams(high));
    this.look("front");
  }

  /** Only tile edges and metalwork use these. Faces and beams, which carry weights, do not. */
  private lights(): THREE.Object3D[] {
    const key = new THREE.DirectionalLight("#ffd9a0", 2.6);
    key.position.set(-6, 14, 9);
    const back = new THREE.DirectionalLight("#ffc46b", 1.6);
    back.position.set(5, 12, -9);
    return [key, back, new THREE.HemisphereLight("#8d8474", "#3a2a1a", 0.9)];
  }

  private tiles(chars: string[], weights: Float32Array, high: THREE.Vector3): THREE.Object3D[] {
    const { width, height, depth } = TILE;
    const count = chars.length;
    const body = new THREE.InstancedMesh(
      new RoundedBoxGeometry(width, height, depth, 2, 0.07),
      new THREE.MeshLambertMaterial({ color: "#6d5a42" }),
      count,
    );
    const unique = [...new Set(chars)];
    const columns = Math.ceil(Math.sqrt(unique.length));
    const face = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(width - 0.1, height - 0.1),
      new THREE.ShaderMaterial({
        uniforms: {
          glyphs: { value: this.glyphs(unique, columns) },
          columns: { value: columns },
          low: { value: screen(parseHex(this.theme.stage)) },
          high: { value: high },
          chalk: { value: screen(parseHex(this.theme.chalk)) },
          cue: { value: screen(parseHex(this.theme.cue)) },
        },
        vertexShader: `
          attribute vec3 info; // glyph, weight, 1 if selected or 2 for its empty place
          varying vec2 at; varying vec3 data;
          void main() {
            at = uv; data = info;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform sampler2D glyphs; uniform float columns;
          uniform vec3 low, high, chalk, cue;
          varying vec2 at; varying vec3 data;
          void main() {
            // The same rule as the 2D map: linear from stage black to the head's colour.
            vec3 cell = mix(low, high, data.y);
            float selected = data.z;
            bool empty = selected > 1.5;
            vec2 slot = vec2(mod(data.x, columns), columns - 1.0 - floor(data.x / columns));
            // The face is taller than wide, so the square glyph is fitted to its width.
            vec2 inner = vec2(at.x, (at.y - 0.5) * ${((height - 0.1) / (width - 0.1)).toFixed(4)} + 0.5);
            float ink = 0.0;
            if (!empty && inner.y > 0.0 && inner.y < 1.0) ink = texture2D(glyphs, (slot + inner) / columns).r;
            // Dark letters once the tile is bright, so they stay readable.
            vec3 letter = data.y > 0.45 ? low : chalk * mix(0.74, 1.0, selected);
            vec3 colour = mix(cell, letter, ink);
            vec2 edge = min(at, 1.0 - at) * vec2(${(width - 0.1).toFixed(2)}, ${(height - 0.1).toFixed(2)});
            if (selected > 0.5 && min(edge.x, edge.y) < (empty ? 0.03 : 0.075)) colour = cue;
            gl_FragColor = vec4(colour, 1.0);
          }`,
      }),
      count + 1,
    );
    const info = new Float32Array((count + 1) * 3);
    const matrix = new THREE.Matrix4();
    chars.forEach((char, i) => {
      const [x, y, z] = this.layout.places[i];
      const forward = i === this.from ? FORWARD : 0;
      body.setMatrixAt(i, matrix.makeTranslation(x, y + height / 2, z + forward));
      face.setMatrixAt(i, matrix.makeTranslation(x, y + height / 2, z + forward + depth / 2 + 0.004));
      // Its own weight belongs to the empty place, not to the character that stepped forward.
      info.set([unique.indexOf(char), i === this.from ? 0 : weights[i], i === this.from ? 1 : 0], i * 3);
    });
    const [x, y, z] = this.layout.places[this.from];
    face.setMatrixAt(count, matrix.makeTranslation(x, y + height / 2, z));
    info.set([0, weights[this.from], 2], count * 3);
    face.geometry.setAttribute("info", new THREE.InstancedBufferAttribute(info, 3));
    return [body, face];
  }

  /** Every different character once, white on black. */
  private glyphs(unique: string[], columns: number): THREE.CanvasTexture {
    const cell = 192;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = cell * columns;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#000";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = c.strokeStyle = "#fff";
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    c.font = `700 ${cell * 0.9}px ${this.theme.value}`;
    unique.forEach((char, i) => {
      const x = (i % columns) * cell;
      const y = Math.floor(i / columns) * cell;
      c.save();
      c.beginPath();
      c.rect(x + 3, y + 3, cell - 6, cell - 6); // no letter may spill into its neighbour
      c.clip();
      c.lineWidth = cell * 0.075;
      c.beginPath();
      if (char === " ") {
        c.moveTo(x + cell * 0.24, y + cell * 0.62);
        c.lineTo(x + cell * 0.24, y + cell * 0.78);
        c.lineTo(x + cell * 0.76, y + cell * 0.78);
        c.lineTo(x + cell * 0.76, y + cell * 0.62);
        c.stroke();
      } else if (char === "\n") {
        c.moveTo(x + cell * 0.74, y + cell * 0.3);
        c.lineTo(x + cell * 0.74, y + cell * 0.62);
        c.lineTo(x + cell * 0.26, y + cell * 0.62);
        c.moveTo(x + cell * 0.42, y + cell * 0.46);
        c.lineTo(x + cell * 0.26, y + cell * 0.62);
        c.lineTo(x + cell * 0.42, y + cell * 0.78);
        c.stroke();
      } else c.fillText(char, x + cell / 2, y + cell * 0.76);
      c.restore();
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 8;
    return texture;
  }

  private drawBeams(high: THREE.Vector3): THREE.Object3D {
    const geometry = new THREE.InstancedBufferGeometry();
    const along: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= BEAM_POINTS; i++) {
      along.push(i / BEAM_POINTS, -1, 0, i / BEAM_POINTS, 1, 0);
      if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(along, 3));
    geometry.setIndex(index);
    const instanced = (values: number[], size: number) => new THREE.InstancedBufferAttribute(new Float32Array(values), size);
    geometry.setAttribute("start", instanced(this.arcs.flatMap((a) => a.start), 3));
    geometry.setAttribute("end", instanced(this.arcs.flatMap((a) => a.end), 3));
    geometry.setAttribute("rise", instanced(this.arcs.map((a) => a.rise), 1));
    geometry.setAttribute("lean", instanced(this.arcs.map((a) => a.lean), 1));
    geometry.setAttribute("weight", instanced(this.beams.map((b) => b.weight), 1));
    geometry.instanceCount = this.beams.length;
    const material = new THREE.ShaderMaterial({
      uniforms: { low: { value: screen(parseHex(this.theme.stage)) }, high: { value: high } },
      vertexShader: `
        attribute vec3 start, end; attribute float rise, lean, weight;
        varying float shown;
        void main() {
          float t = position.x;
          vec3 point = mix(start, end, t);
          float s = 2.0 * t - 1.0;
          float bend = pow(abs(s), ${ARC_POWER} - 1.0);
          // Sideways as the viewer sees it, so a short beam never hides behind its own tile.
          vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
          vec3 bow = right * lean + vec3(0.0, rise, 0.0);
          point += bow * (1.0 - bend * abs(s));
          vec3 tangent = end - start;
          tangent -= bow * 2.0 * ${ARC_POWER} * bend * sign(s);
          // A flat strip of constant width, always turned to face the camera.
          vec3 across = normalize(cross(tangent, cameraPosition - point));
          shown = weight;
          gl_Position = projectionMatrix * viewMatrix * vec4(point + across * position.y * ${(BEAM_WIDTH / 2).toFixed(3)}, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 low, high; varying float shown;
        void main() { gl_FragColor = vec4(mix(low, high, shown), 1.0); }`,
      // Where beams cross, the brighter one shows. They never add up, and never darken what is behind.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false; // its real extent is worked out on the graphics chip
    mesh.renderOrder = 10;
    return mesh;
  }

  /** Seen from the side, the nearer curtain is drawn back with the wall beyond it, so neither hides a character. */
  private drawAside(turn: number): void {
    this.curtains.forEach((curtain, i) => {
      const side = i ? 1 : -1;
      curtain.position.x = side * 9 * Math.max(0, Math.sin(turn * side) - 0.15);
      this.flats[i].visible = turn * side < 0.15;
    });
  }

  look(view: View): void {
    const { clientWidth: width, clientHeight: height } = this.holder;
    this.renderer.setSize(width, height);
    const camera = this.camera;
    camera.aspect = width / height;
    const { half, top, front } = this.size;
    // Far enough back for the acting area and a strip of curtain, whichever way is tighter.
    const tall = top + 1.6;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const away = Math.max((half + 1.5) / (tan * camera.aspect), tall / 2 / tan) + front - 0.7;
    const middle = top / 2 - 0.1;
    if (view === "close") {
      const [x, y] = this.layout.places[this.from];
      camera.position.set(x + 1.5, y + 3.4, 13);
      camera.lookAt(x - 2.6, y + 1.9, 0);
    } else {
      const turn = { front: 0, left: -0.75, right: 0.75 }[view];
      const far = away * (1 + 0.12 * Math.abs(turn));
      camera.position.set(Math.sin(turn) * far, middle + 2.6, Math.cos(turn) * far);
      this.drawAside(turn);
      camera.lookAt(0, middle, 0);
    }
    camera.updateProjectionMatrix();
    this.renderer.render(this.scene, camera);
  }
}
