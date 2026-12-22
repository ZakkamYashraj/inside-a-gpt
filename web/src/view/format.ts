/** How real values are written and coloured. No drawing here, so it can be tested directly. */

export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Linear in the weight: 0 is `low`, `top` and above is `high`. */
export function heatColour(weight: number, top: number, low: Rgb, high: Rgb): Rgb {
  const t = Math.min(1, Math.max(0, weight / top));
  return low.map((v, i) => Math.round(v + (high[i] - v) * t)) as Rgb;
}

/** Nine significant digits are enough to identify any 32-bit number exactly. */
export function exactWeight(weight: number): string {
  return String(Number(weight.toPrecision(9)));
}

/** Three decimals, never writing a weight as 0 or 1 unless it is exactly that. */
export function formatWeight(weight: number): string {
  if (weight === 0) return "0";
  if (weight < 1 && weight >= 0.9995) return ">0.999";
  return weight < 0.0005 ? "<0.001" : weight.toFixed(3);
}

export function percent(p: number): string {
  if (p > 0 && p < 0.00005) return "<0.01%";
  if (p < 1 && p >= 0.99995) return ">99.99%";
  return (p * 100).toFixed(2) + "%";
}

export function characterName(char: string): string {
  return char === " " ? "␣ space" : char === "\n" ? "↵ new line" : char;
}

/**
 * The largest weight below the first row. The first character can only look at
 * itself, so its weight is always 1 and says nothing about the head.
 */
export function headTop(matrix: Float32Array, T: number): number {
  let top = 0;
  for (let i = T; i < matrix.length; i++) top = Math.max(top, matrix[i]);
  return top || 1;
}
