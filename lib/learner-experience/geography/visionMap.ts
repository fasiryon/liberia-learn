import geography from "./liberia-adm1-2021.json";

/** A county for the front page: its border, and how many borders the light crosses to reach it. */
export type VisionCounty = Readonly<{ id: string; step: number; path: string }>;
export type VisionMap = Readonly<{ viewBox: readonly [number, number, number, number]; start: readonly [number, number]; counties: readonly VisionCounty[] }>;

export const VISION_START = "montserrado";
type Point = readonly [number, number];
/** The verified file writes only absolute points: "M x,y L x,y ... Z". Anything else is refused rather than drawn wrongly. */
export function rings(path: string): Point[][] {
  if (!/^[MLZ\d\s.,-]+$/.test(path)) throw new Error("unexpected_map_path");
  return path.split("M").filter((part) => part.trim()).map((part) => {
    const n = (part.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (n.length % 2 || n.length < 6) throw new Error("unexpected_map_path");
    return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i], n[2 * i + 1]] as const);
  });
}

/**
 * The verified map weighs 105 KB, too much for a front page on a slow phone. Every point goes to the nearest whole unit, about half
 * a pixel on a large screen. Neighbours share their border points, so both sides move alike and no gap opens between two counties.
 */
function small(path: string): string {
  return rings(path).map((ring) => {
    const points = ring.map(([x, y]) => [Math.round(x), Math.round(y)] as const).filter(([x, y], i, all) => i === 0 || x !== all[i - 1][0] || y !== all[i - 1][1]);
    const end = points[points.length - 1];
    if (points.length > 1 && end[0] === points[0][0] && end[1] === points[0][1]) points.pop();
    return `M${points[0].join(" ")}l${points.slice(1).map(([x, y], i) => `${x - points[i][0]} ${y - points[i][1]}`).join(" ").replace(/ -/g, "-")}z`;
  }).join("");
}

export function buildVisionMap(): VisionMap {
  const steps = new Map<string, number>([[VISION_START, 0]]);
  for (const id of steps.keys()) for (const next of geography.counties.find((county) => county.id === id)!.neighbours) if (!steps.has(next)) steps.set(next, steps.get(id)! + 1);
  const all = geography.counties.flatMap((county) => rings(county.path).flat()), pad = 6;
  const xs = all.map(([x]) => x), ys = all.map(([, y]) => y), left = Math.floor(Math.min(...xs)) - pad, top = Math.floor(Math.min(...ys)) - pad;
  const start = geography.counties.find((county) => county.id === VISION_START)!.centroid;
  return {
    viewBox: [left, top, Math.ceil(Math.max(...xs)) + pad - left, Math.ceil(Math.max(...ys)) + pad - top],
    start: [Math.round(start[0]), Math.round(start[1])],
    counties: geography.counties.map((county) => ({ id: county.id, step: steps.get(county.id)!, path: small(county.path) })).sort((a, b) => a.step - b.step || a.id.localeCompare(b.id)),
  };
}
