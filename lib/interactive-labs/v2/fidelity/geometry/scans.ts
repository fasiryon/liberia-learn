// Scanned shapes: real measured surfaces (an anatomical scan, a surveyed site) that no parametric formula describes.
// A descriptor names only the asset and the part, so render lists stay small. Bounds, triangle counts and the 2D
// outline come from the asset's index and are always available; the surface itself is a separate chunk per detail,
// loaded before a WebGL renderer mounts (components/interactive-labs/v2/ScanGate.tsx).
import type { CapabilityProfile } from "../../types";
import { transformPoint, type Vec3 } from "../math";
import { extensions, type EngineExtensions } from "../extensions";
import type { GeometryMesh, InstructionalGeometryVariants, ScanDescriptor } from "./types";
import humanHeart from "../../assets/human-heart/meta.json";

export type ScanDetail = Exclude<CapabilityProfile, "FALLBACK_2D">;
type ScanPartIndex = { at: number[]; box: number[]; triangles: { high: number; standard: number; low: number }; outline: number[][] };
type PackedPart = { half: number; p: string; i: string; fat?: string; tint?: string };
type PackedScan = { parts: Record<string, PackedPart> };
type ScanAsset = { parts: Record<string, ScanPartIndex>; load: Record<ScanDetail, () => Promise<{ default: unknown }>> };

const SCANS: Readonly<Record<string, ScanAsset>> = Object.freeze({
  "human-heart": {
    parts: humanHeart.parts,
    load: {
      HIGH: () => import("../../assets/human-heart/high.json"),
      STANDARD: () => import("../../assets/human-heart/standard.json"),
      LOW: () => import("../../assets/human-heart/low.json"),
    },
  },
});

const loaded = new Map<string, PackedScan>();
const meshes = new Map<string, GeometryMesh>();
const fileKey = (asset: string, detail: ScanDetail) => `${asset}/${detail}`;

function indexOf(scan: ScanDescriptor): ScanPartIndex {
  const part = SCANS[scan.asset]?.parts[scan.part];
  if (!part) throw new Error(`invalid_parametric_geometry:scan_unknown:${scan.asset}/${scan.part}`);
  return part;
}

/** Half-extents of the part about its own origin. */
export const scanBox = (scan: ScanDescriptor): Vec3 => indexOf(scan).box as unknown as Vec3;
/** Where the part sits in the whole, in lab units. */
export const scanPosition = (scan: ScanDescriptor): Vec3 => indexOf(scan).at as unknown as Vec3;
export const scanTriangles = (scan: ScanDescriptor, detail: ScanDetail): number => indexOf(scan).triangles[detail.toLowerCase() as "high" | "standard" | "low"];

export const isScanLoaded = (asset: string, detail: ScanDetail) => loaded.has(fileKey(asset, detail));
export async function loadScan(asset: string, detail: ScanDetail): Promise<void> {
  if (isScanLoaded(asset, detail)) return;
  const file = await SCANS[asset].load[detail]();
  loaded.set(fileKey(asset, detail), file.default as PackedScan);
}

const bytes = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
/** The part's surface. Throws when its detail has not been loaded: a renderer must never draw a missing part silently. */
export function scanMesh(scan: ScanDescriptor, detail: ScanDetail): GeometryMesh {
  const key = `${fileKey(scan.asset, detail)}/${scan.part}`, cached = meshes.get(key);
  if (cached) return cached;
  const packed = loaded.get(fileKey(scan.asset, detail))?.parts[scan.part];
  if (!packed) throw new Error(`scan_not_loaded:${key}`);
  const grid = new Int16Array(bytes(packed.p).buffer), positions = Float32Array.from(grid, (value) => (value / 32767) * packed.half);
  const indices = new Uint16Array(bytes(packed.i).buffer), normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const corner of [a, b, c]) for (let axis = 0; axis < 3; axis += 1) normals[corner + axis] += n[axis];
  }
  for (let v = 0; v < normals.length; v += 3) { const length = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1; for (let axis = 0; axis < 3; axis += 1) normals[v + axis] /= length; }
  const mesh: GeometryMesh = { positions, normals, indices, triangles: indices.length / 3, ...(packed.fat ? { fat: bytes(packed.fat) } : {}), ...(packed.tint ? { tint: bytes(packed.tint) } : {}) };
  meshes.set(key, mesh);
  return mesh;
}
/** The lightest surface already in memory, for hit-testing; null before any detail has loaded. */
export function lightestScanMesh(scan: ScanDescriptor): GeometryMesh | null {
  const detail = (["LOW", "STANDARD", "HIGH"] as const).find((candidate) => isScanLoaded(scan.asset, candidate));
  return detail ? scanMesh(scan, detail) : null;
}

/** All four profile mappings for one scanned part. */
export function scanGeometry(asset: string, part: string, semanticLabel: string): InstructionalGeometryVariants {
  const scan: ScanDescriptor = { kind: "scan", asset, part };
  return { HIGH: scan, STANDARD: scan, LOW: scan, FALLBACK_2D: { kind: "polygon", points: indexOf(scan).outline as unknown as [number, number][], semanticLabel } };
}

/** Scan assets a set of parts draws, so the player can load them before a renderer starts. */
export function scanAssets(components: readonly { geometryVariants?: InstructionalGeometryVariants }[]): string[] {
  return [...new Set(components.flatMap((component) => component.geometryVariants?.LOW.kind === "scan" ? [component.geometryVariants.LOW.asset] : []))];
}

/**
 * Depth of the nearest visible triangle of a scanned part under the pointer, or null. The parts of an organ wrap round
 * each other, so their boxes overlap everywhere and only the surface itself says which one was touched.
 */
const scanDepth: EngineExtensions["depth"] = (item, project, pointer) => {
  const mesh = item.parametricGeometry?.kind === "scan" ? lightestScanMesh(item.parametricGeometry) : null;
  if (!mesh) return null;
  const { positions, indices } = mesh, count = positions.length / 3, screen = new Array<ReturnType<typeof project>>(count);
  for (let v = 0; v < count; v += 1) {
    const at = transformPoint(item.matrix, [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]);
    const cutAway = item.clip && at[0] * item.clip.normal[0] + at[1] * item.clip.normal[1] + at[2] * item.clip.normal[2] > item.clip.offset;
    screen[v] = cutAway ? null : project(at);
  }
  let nearest: number | null = null;
  for (let t = 0; t < indices.length; t += 3) {
    const a = screen[indices[t]], b = screen[indices[t + 1]], c = screen[indices[t + 2]];
    if (!a || !b || !c) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (!area) continue;
    const u = ((b.x - pointer.x) * (c.y - pointer.y) - (c.x - pointer.x) * (b.y - pointer.y)) / area, v = ((c.x - pointer.x) * (a.y - pointer.y) - (a.x - pointer.x) * (c.y - pointer.y)) / area, w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    const depth = u * (a.depth ?? 0) + v * (b.depth ?? 0) + w * (c.depth ?? 0);
    if (nearest === null || depth < nearest) nearest = depth;
  }
  return nearest;
};

Object.assign(extensions, { mesh: scanMesh, box: scanBox, triangles: scanTriangles, depth: scanDepth });
