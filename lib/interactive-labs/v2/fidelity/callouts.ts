// Names at the sides with a line to each part, for labs that show one object made of parts wrapped round each other.
// A name inside such an object would cover it, and would point at parts the learner cannot see. So the parts are drawn
// once into a very small picture to learn which one is in front at each spot; only parts seen there are named.
import type { RenderItem } from "./renderList";
import { transformPoint, type Vec3 } from "./math";
import { lightestScanMesh } from "./geometry/scans";

export type Callout = { id: string; text: string; highlighted: boolean; side: "left" | "right"; /** Middle of the name, px. */ y: number; anchor: { x: number; y: number } };
type Project = (point: Vec3) => { x: number; y: number; depth?: number } | null;
type Viewport = { width: number; height: number };

const GRID_WIDTH = 160;
/** A part seen on fewer grid cells than this is a sliver, not something to point at. */
const MIN_CELLS = 10;

/** For each scanned part in view, the spot on it nearest the middle of what can be seen of it. */
export function visibleAnchors(items: readonly RenderItem[], project: Project, viewport: Viewport): Map<string, { x: number; y: number }> {
  const scale = GRID_WIDTH / viewport.width, columns = GRID_WIDTH, rows = Math.max(1, Math.round(viewport.height * scale));
  const depth = new Float32Array(columns * rows).fill(Infinity), owner = new Int16Array(columns * rows).fill(-1);
  items.forEach((item, index) => {
    const mesh = item.inFocus && item.parametricGeometry?.kind === "scan" ? lightestScanMesh(item.parametricGeometry) : null;
    if (!mesh) return;
    const matrix = item.restMatrix ?? item.matrix, count = mesh.positions.length / 3, x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count).fill(NaN);
    for (let v = 0; v < count; v += 1) {
      const at = transformPoint(matrix, [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]]);
      if (item.clip && at[0] * item.clip.normal[0] + at[1] * item.clip.normal[1] + at[2] * item.clip.normal[2] > item.clip.offset) continue;
      const screen = project(at);
      if (screen) { x[v] = screen.x * scale; y[v] = screen.y * scale; z[v] = screen.depth ?? 0; }
    }
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const a = mesh.indices[t], b = mesh.indices[t + 1], c = mesh.indices[t + 2];
      if (Number.isNaN(z[a] + z[b] + z[c])) continue;
      const area = (x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a]);
      if (!area) continue;
      const left = Math.max(0, Math.floor(Math.min(x[a], x[b], x[c]))), right = Math.min(columns - 1, Math.ceil(Math.max(x[a], x[b], x[c])));
      const top = Math.max(0, Math.floor(Math.min(y[a], y[b], y[c]))), bottom = Math.min(rows - 1, Math.ceil(Math.max(y[a], y[b], y[c])));
      for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) {
        const px = column + 0.5, py = row + 0.5;
        const u = ((x[b] - px) * (y[c] - py) - (x[c] - px) * (y[b] - py)) / area, w = ((x[c] - px) * (y[a] - py) - (x[a] - px) * (y[c] - py)) / area;
        if (u < 0 || w < 0 || u + w > 1) continue;
        const near = u * z[a] + w * z[b] + (1 - u - w) * z[c], cell = row * columns + column;
        if (near < depth[cell]) { depth[cell] = near; owner[cell] = index; }
      }
    }
  });
  return middles(owner, items.map((item) => item.id), columns, scale);
}

/** The same for the 2D view, which draws flat outlines one over the other: the last one drawn at a spot is the one seen. */
export function outlineAnchors(outlines: readonly { id: string; points: readonly (readonly [number, number])[] }[], viewport: Viewport): Map<string, { x: number; y: number }> {
  const scale = GRID_WIDTH / viewport.width, columns = GRID_WIDTH, rows = Math.max(1, Math.round(viewport.height * scale)), owner = new Int16Array(columns * rows).fill(-1);
  outlines.forEach(({ points }, index) => {
    const at = points.map(([x, y]) => [x * scale, y * scale]), top = Math.max(0, Math.floor(Math.min(...at.map((p) => p[1])))), bottom = Math.min(rows - 1, Math.ceil(Math.max(...at.map((p) => p[1]))));
    for (let row = top; row <= bottom; row += 1) {
      const y = row + 0.5, crossings = at.flatMap((a, i) => { const b = at[(i + 1) % at.length]; return a[1] > y !== b[1] > y ? [a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])] : []; }).sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) for (let column = Math.max(0, Math.ceil(crossings[i] - 0.5)); column < Math.min(columns, crossings[i + 1] - 0.5); column += 1) owner[row * columns + column] = index;
    }
  });
  return middles(owner, outlines.map((outline) => outline.id), columns, scale);
}

function middles(owner: Int16Array, ids: readonly string[], columns: number, scale: number): Map<string, { x: number; y: number }> {
  const seen = ids.map(() => ({ cells: 0, x: 0, y: 0 }));
  owner.forEach((index, cell) => { if (index >= 0) { const part = seen[index]; part.cells += 1; part.x += cell % columns; part.y += Math.floor(cell / columns); } });
  const best = ids.map(() => ({ distance: Infinity, cell: -1 }));
  owner.forEach((index, cell) => {
    if (index < 0 || seen[index].cells < MIN_CELLS) return;
    const distance = Math.hypot(cell % columns - seen[index].x / seen[index].cells, Math.floor(cell / columns) - seen[index].y / seen[index].cells);
    if (distance < best[index].distance) best[index] = { distance, cell };
  });
  return new Map(best.flatMap(({ cell }, index) => cell < 0 ? [] : [[ids[index], { x: (cell % columns + 0.5) / scale, y: (Math.floor(cell / columns) + 0.5) / scale }] as const]));
}

/** Break a name into short lines at its spaces. */
export function nameLines(text: string, longest: number): string[] {
  return text.split(" ").reduce<string[]>((lines, word) => lines.length && `${lines[lines.length - 1]} ${word}`.length <= longest ? [...lines.slice(0, -1), `${lines[lines.length - 1]} ${word}`] : [...lines, word], []);
}

/** Share the names between the two sides, keep each in the order of its part from top to bottom, and space them out. */
export function placeCallouts(items: readonly RenderItem[], anchors: ReadonlyMap<string, { x: number; y: number }>, viewport: Viewport, options: { perSide: number; gap: number; top: number }): Callout[] {
  const wanted = items.filter((item) => item.showLabel && item.inFocus && anchors.has(item.id)).map((item) => ({ item, anchor: anchors.get(item.id)! })).sort((a, b) => a.anchor.x - b.anchor.x);
  const middle = wanted.reduce((sum, entry) => sum + entry.anchor.x, 0) / Math.max(1, wanted.length);
  return (["left", "right"] as const).flatMap((side) => {
    const own = wanted.filter((entry) => (entry.anchor.x < middle) === (side === "left"));
    // When a side is full, a picked part and the parts furthest out stay.
    const kept = [...own].sort((a, b) => Number(b.item.highlighted) - Number(a.item.highlighted) || (side === "left" ? a.anchor.x - b.anchor.x : b.anchor.x - a.anchor.x)).slice(0, options.perSide).sort((a, b) => a.anchor.y - b.anchor.y);
    const floor = viewport.height - options.gap / 2, ys = kept.map((entry) => entry.anchor.y);
    for (let index = 0; index < ys.length; index += 1) ys[index] = Math.max(ys[index], index ? ys[index - 1] + options.gap : options.top);
    for (let index = ys.length - 1; index >= 0; index -= 1) ys[index] = Math.min(ys[index], index === ys.length - 1 ? floor : ys[index + 1] - options.gap);
    return kept.map(({ item, anchor }, index) => ({ id: item.id, text: item.label, highlighted: item.highlighted, side, y: ys[index], anchor }));
  });
}
