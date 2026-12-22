/**
 * One colour per head. All share one OKLCH lightness and chroma, so no head looks
 * stronger because of its hue: only the weight changes how bright a beam is.
 */
import type { Rgb } from "../view/format";

export const LIGHTNESS = 0.78;
const CHROMA = 0.11;
/** Head 1 is close to tungsten. The rest are spread round the wheel, neighbours far apart. */
const HUES = [75, 195, 325, 125, 255, 25];

export function oklchToRgb(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  }) as Rgb;
}

/** The lightest surface a beam can pass in front of, a shade under stage black. */
export const BACKDROP: Rgb = [16, 15, 13];

const luminance = (rgb: number[]) =>
  rgb
    .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Whether a beam of this colour is too close to the backdrop to make out. */
export function tooFaint(beam: number[]): boolean {
  return (luminance(beam) + 0.05) / (luminance(BACKDROP) + 0.05) < 1.07;
}

export const HEAD_COLOURS: Rgb[] = HUES.map((hue) => oklchToRgb(LIGHTNESS, CHROMA, hue));
