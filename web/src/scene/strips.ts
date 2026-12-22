/** Strips of bars drawn from averaged vectors, one line of values per character. */
import * as THREE from "three";
import type { Theme } from "../theme";
import { strip } from "./shaders";

export type Strips = THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

export interface StripValues {
  /** Each character's averages, and the value drawn at full height. */
  each: number[][];
  top: number;
  /** The averages before a change, drawn behind on the same scale. */
  before?: number[][];
}

export function buildStrips(geometry: THREE.BufferGeometry, values: StripValues, theme: Theme): Strips {
  const lines = values.each.length;
  const bars = values.each[0].length;
  const map = new THREE.DataTexture(new Float32Array(lines * bars * 2), bars, lines, THREE.RGFormat, THREE.FloatType);
  const plain = (colour: string) => ({ value: new THREE.Color(colour).convertLinearToSRGB() });
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: {
        values: { value: map },
        bars: { value: bars },
        lines: { value: lines },
        compare: { value: 0 },
        back: plain("#16130f"),
        middle: plain("#4d463b"),
        old: plain("#a07c3c"),
        ink: plain(theme.chalk),
      },
      vertexShader: strip.vertex,
      fragmentShader: strip.fragment,
    }),
    lines,
  );
  geometry.setAttribute("line", new THREE.InstancedBufferAttribute(Float32Array.from(values.each, (_, i) => i), 1));
  geometry.setAttribute("shade", new THREE.InstancedBufferAttribute(new Float32Array(lines).fill(1), 1));
  mesh.frustumCulled = false; // characters move
  setStrips(mesh, values);
  return mesh;
}

/** Change the values in place. */
export function setStrips(mesh: Strips, { each, top, before }: StripValues): void {
  const { values, compare } = mesh.material.uniforms;
  const { data } = values.value.image as { data: Float32Array };
  let at = 0;
  each.forEach((line, i) =>
    line.forEach((v, k) => {
      data[at++] = v / top;
      data[at++] = (before?.[i][k] ?? 0) / top;
    }),
  );
  values.value.needsUpdate = true;
  compare.value = before ? 1 : 0;
}
