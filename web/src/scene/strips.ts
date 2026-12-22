/** Strips of bars drawn from averaged vectors, one line of values per character. */
import * as THREE from "three";
import type { Theme } from "../theme";
import { strip } from "./shaders";

export type Strips = THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** `lines` holds each character's values. `top` is the value drawn at full height. */
export function buildStrips(geometry: THREE.BufferGeometry, lines: number[][], top: number, theme: Theme): Strips {
  const bars = lines[0].length;
  const values = new THREE.DataTexture(Float32Array.from(lines.flat(), (v) => v / top), bars, lines.length, THREE.RedFormat, THREE.FloatType);
  values.needsUpdate = true;
  const plain = (colour: string) => ({ value: new THREE.Color(colour).convertLinearToSRGB() });
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: {
        values: { value: values },
        bars: { value: bars },
        lines: { value: lines.length },
        back: plain("#16130f"),
        middle: plain("#4d463b"),
        ink: plain(theme.chalk),
      },
      vertexShader: strip.vertex,
      fragmentShader: strip.fragment,
    }),
    lines.length,
  );
  geometry.setAttribute("line", new THREE.InstancedBufferAttribute(Float32Array.from(lines, (_, i) => i), 1));
  mesh.frustumCulled = false; // characters move
  return mesh;
}
