/**
 * A school's own colour on the student pages. A school may save any colour, so every use of it
 * is worked out here: words reach 4.5 to 1 and shapes 3 to 1 in light and in dark. Only
 * six-digit colours computed here are ever put into a page's style.
 */
export type StudentMode = "light" | "dark";
export const LIBERIALEARN_GOLD = "#e8b84b";
export const STUDENT_MODE_COOKIE = "ll_student_mode";
export const studentMode = (value: unknown): StudentMode => (value === "dark" ? "dark" : "light");

// The create-school form and the branding page used to save these two greens when nobody picked
// a colour. They count as "not chosen". A school that wants green can save any neighbouring shade.
const NOT_CHOSEN = new Set(["#22c55e", "#10b981"]);
export const isChosenColour = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) && !NOT_CHOSEN.has(value.toLowerCase());
export const schoolColour = (value: unknown) => (isChosenColour(value) ? value.toLowerCase() : LIBERIALEARN_GOLD);

/** The page's own colours. `rail` is the tab bar, dark in both modes. */
export const SURFACES = {
  light: { bg: "#f5f0e8", card: "#fffdf9", muted: "#ece5d9", rail: "#1a1a18", ink: "#1a1a18", quiet: "#5f5850", good: "#1d6b43", danger: "#a8242f", warning: "#7a4d00" },
  dark: { bg: "#1a1a18", card: "#242420", muted: "#2e2e28", rail: "#111110", ink: "#f5f0e8", quiet: "#b5aca0", good: "#73c99a", danger: "#ff8a95", warning: "#e8b84b" },
} as const;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
function mix(a: string, b: string, share: number) {
  const other = channels(b);
  return `#${channels(a).map((v, i) => Math.round(v * share + other[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}
/** The nearest shade of `colour`, moved towards black or white, that reaches `ratio` on every page colour. */
function shade(colour: string, pages: readonly string[], ratio: number, towards: "#000000" | "#ffffff") {
  for (let kept = 100; kept > 0; kept -= 2) {
    const next = mix(colour, towards, kept / 100);
    if (pages.every((page) => contrast(next, page) >= ratio)) return next;
  }
  return towards;
}
export const wordsOn = (fill: string) => ["#1a1a18", "#ffffff", "#000000"].find((word) => contrast(word, fill) >= 4.5) ?? "#000000";

export function schoolPalette(colour: string, mode: StudentMode) {
  const surface = SURFACES[mode];
  const pages = [surface.bg, surface.card, surface.muted];
  const towards = mode === "light" ? "#000000" : "#ffffff";
  const school = shade(colour, pages, 1.35, towards);
  // As strong a tint as the page's quiet words stay readable on.
  const soft = [0.2, 0.17, 0.14, 0.11, 0.08, 0.05].map((share) => mix(school, surface.card, share)).find((tint) => contrast(surface.quiet, tint) >= 4.5) ?? surface.card;
  const rail = shade(colour, [surface.rail], 3, "#ffffff");
  return {
    /** Large filled areas and buttons, with `on` for the words on them. */
    school, on: wordsOn(school),
    /** Bars, borders and the focus ring. */
    mark: shade(colour, pages, 3, towards),
    /** Coloured words. */
    text: shade(colour, [...pages, soft], 4.5, towards),
    soft, rail, railOn: wordsOn(rail),
  };
}

/** Both modes as CSS variables, so switching needs no new request. `saved` is untrusted. */
export function themeStyle(saved: unknown): Record<`--st-${string}`, string> {
  const colour = schoolColour(saved);
  const style: Record<`--st-${string}`, string> = {};
  for (const mode of ["light", "dark"] as const) {
    const { railOn, ...rest } = schoolPalette(colour, mode);
    for (const [name, value] of Object.entries({ ...rest, "rail-on": railOn, ...prefixed(SURFACES[mode]) })) style[`--st-${mode[0]}-${name}`] = value;
  }
  return style;
}
const prefixed = (surface: (typeof SURFACES)[StudentMode]) => Object.fromEntries(Object.entries(surface).map(([name, value]) => [`page-${name}`, value]));
