/** The theatre's colours and fonts, read from theme.css so every view uses the same ones. */

const VARIABLES = {
  stage: "--stage",
  curtain: "--curtain",
  tungsten: "--tungsten",
  chalk: "--chalk",
  cue: "--cue",
  heading: "--font-heading",
  value: "--font-value",
} as const;

export type Theme = Record<keyof typeof VARIABLES, string>;

export function readTheme(): Theme {
  const style = getComputedStyle(document.documentElement);
  const entries = Object.entries(VARIABLES).map(([name, variable]) => [name, style.getPropertyValue(variable).trim()]);
  return Object.fromEntries(entries) as Theme;
}
