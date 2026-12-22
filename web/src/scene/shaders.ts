/**
 * The shaders that carry weights. They write screen colours directly: no lighting, glow or
 * tone mapping. A `level` is weight / scale top, so colour is linear in the weight.
 */
import { ARC_POWER, TILE } from "./layout";

const FACE = { width: TILE.width - 0.1, height: TILE.height - 0.1 };

/** What a tile face is for. */
export const KIND = { plain: 0, selected: 1, empty: 2, later: 3 };

/** Share of each glyph's square that is used. The rest keeps neighbours apart when drawn small. */
export const GLYPH_ROOM = 0.8;

export const face = {
  size: FACE,
  vertex: `
    attribute vec4 info; // glyph, level, kind, 1 if pointed at
    varying vec2 at;
    varying vec4 data;
    void main() {
      at = uv;
      data = info;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }`,
  fragment: `
    uniform sampler2D glyphs;
    uniform float columns;
    uniform vec3 low, high, chalk, cue;
    varying vec2 at;
    varying vec4 data;
    const vec2 size = vec2(${FACE.width.toFixed(2)}, ${FACE.height.toFixed(2)});
    void main() {
      bool selected = data.z == 1.0, empty = data.z == 2.0, later = data.z == 3.0;
      // The same rule as the 2D map: linear from stage black to the head's colour.
      vec3 colour = mix(low, high, data.y);
      // The face is taller than wide, so the square glyph is fitted to its width.
      vec2 inner = vec2(at.x, (at.y - 0.5) * size.y / size.x + 0.5);
      if (!empty && inner.y > 0.0 && inner.y < 1.0) {
        vec2 slot = vec2(mod(data.x, columns), columns - 1.0 - floor(data.x / columns));
        // Dark letters once the tile is bright, so they stay readable.
        vec3 letter = data.y > 0.45 ? low : chalk * (selected ? 1.0 : later ? 0.4 : 0.74);
        colour = mix(colour, letter, texture2D(glyphs, (slot + 0.5 + (inner - 0.5) * ${GLYPH_ROOM.toFixed(2)}) / columns).r);
      }
      vec2 near = min(at, 1.0 - at) * size;
      float edge = min(near.x, near.y);
      if (selected && edge < 0.075) colour = cue;
      if (empty && edge < 0.028) {
        float along = near.x < near.y ? at.y * size.y : at.x * size.x;
        if (fract(along / 0.2 + 0.25) < 0.5) colour = mix(low, cue, 0.6);
      }
      if (data.w > 0.5 && edge < 0.05) colour = chalk;
      gl_FragColor = vec4(colour, 1.0);
    }`,
};

export const beam = {
  /** Wide enough for the soft edges; the visible core is about half of this. */
  width: 0.4,
  vertex: `
    attribute vec3 start, end;
    attribute float rise, level;
    uniform float width;
    varying float shown, off;
    void main() {
      float t = position.x;
      float s = 2.0 * t - 1.0;
      float bend = pow(abs(s), ${ARC_POWER} - 1.0);
      vec3 point = mix(start, end, t);
      point.y += rise * (1.0 - bend * abs(s));
      vec3 tangent = end - start;
      tangent.y -= 2.0 * ${ARC_POWER} * rise * bend * sign(s);
      vec3 across = normalize(cross(tangent, cameraPosition - point));
      shown = level;
      off = position.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(point + across * off * width * 0.5, 1.0);
    }`,
  // Exactly the weight's colour along the middle, fading to nothing at the edges, never above it.
  fragment: `
    uniform vec3 low, high;
    varying float shown, off;
    void main() {
      float fade = 1.0 - smoothstep(0.2, 1.0, abs(off));
      gl_FragColor = vec4(mix(low, high, shown) * fade, 1.0);
    }`,
  /** Two thin chalk lines beside a beam. The beam itself is left alone. */
  outline: `
    uniform vec3 high;
    varying float shown, off;
    void main() {
      float line = smoothstep(0.78, 0.86, abs(off)) * (1.0 - smoothstep(0.92, 1.0, abs(off)));
      gl_FragColor = vec4(high, line * 0.85);
    }`,
  /** One hairline beside a faint beam, to show where it goes. Always the same strength, whatever the weight. */
  hairline: `
    uniform vec3 high;
    varying float shown, off;
    void main() {
      gl_FragColor = vec4(high, smoothstep(0.8, 0.88, off) * (1.0 - smoothstep(0.92, 1.0, off)) * 0.55);
    }`,
};

/** A strip of bars, up for positive and down for negative. Height is linear in the value. */
export const strip = {
  vertex: `
    attribute float line;
    varying vec2 at;
    varying float row;
    void main() {
      at = uv;
      row = line;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }`,
  fragment: `
    uniform sampler2D values; // one line per character, value / full height
    uniform float bars, lines;
    uniform vec3 back, middle, ink;
    varying vec2 at;
    varying float row;
    void main() {
      vec2 room = vec2(at.x * 1.06 - 0.03, (at.y - 0.5) * 2.24);
      vec3 colour = back;
      if (room.x > 0.0 && room.x < 1.0) {
        float bar = floor(room.x * bars);
        float value = texture2D(values, vec2((bar + 0.5) / bars, (row + 0.5) / lines)).r;
        float along = fract(room.x * bars);
        float high = room.y * sign(value);
        // Edges are blended over one screen pixel, so narrow bars stay even.
        float side = fwidth(room.x) * bars;
        float step = fwidth(room.y);
        float inside = smoothstep(0.14 - side / 2.0, 0.14 + side / 2.0, along) * (1.0 - smoothstep(0.86 - side / 2.0, 0.86 + side / 2.0, along));
        inside *= step > 0.0 ? clamp(high / step + 0.5, 0.0, 1.0) * clamp((min(abs(value), 1.0) - high) / step + 0.5, 0.0, 1.0) : 0.0;
        // A bar that goes past the scale has a gap near its end.
        if (abs(value) > 1.0 && high > 0.7 && high < 0.86) inside = 0.0;
        if (abs(room.y) < 0.035) colour = middle;
        colour = mix(colour, ink, inside);
      }
      gl_FragColor = vec4(colour, 1.0);
    }`,
};

/** Fixed-strength light on the floor. It marks the active head and never depends on a weight. */
export const pool = {
  vertex: `
    varying vec2 at;
    void main() {
      at = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragment: `
    uniform vec3 high;
    varying vec2 at;
    void main() {
      float fall = max(0.0, 1.0 - dot(at, at));
      gl_FragColor = vec4(high * 0.45 * fall * fall, 1.0);
    }`,
};
