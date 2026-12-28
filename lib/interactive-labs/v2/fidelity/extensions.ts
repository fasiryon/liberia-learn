// The socket optional engine features plug into. Every lab downloads the renderers, but few labs hold a scan or a
// beating part, so the renderers know only these calls. The module behind each one fills it in when a lab's
// definition imports it (geometry/scans.ts, pulse.ts, placedParts.ts).
import type { CapabilityProfile, Transform } from "../types";
import type { Mat4, Vec3 } from "./math";
import type { RenderItem, RenderList } from "./renderList";
import type { GeometryMesh, ScanDescriptor } from "./geometry/types";
import type { FidelityState, HighFidelitySpec, StateMotionDefinition } from "./types";

type ScreenPoint = { x: number; y: number; depth?: number };
export type ScreenProjector = (point: Vec3) => ScreenPoint | null;
export type NameOverlay = { update: (layer: HTMLElement, list: RenderList, project: ScreenProjector, width: number, height: number) => void; dispose: () => void };
export type EngineExtensions = {
  /** The part's surface; throws when its detail has not been loaded. */
  mesh: (scan: ScanDescriptor, detail: Exclude<CapabilityProfile, "FALLBACK_2D">) => GeometryMesh;
  /** Half-extents of the part about its own origin. */
  box: (scan: ScanDescriptor) => Vec3;
  triangles: (scan: ScanDescriptor, detail: Exclude<CapabilityProfile, "FALLBACK_2D">) => number;
  /** Depth of the nearest visible surface of the part under the pointer, or null. */
  depth: (item: RenderItem, project: ScreenProjector, pointer: ScreenPoint) => number | null;
  /** The beat of one part, from the simulation's rate. `shift` is how far the part stands from its place. */
  pulseOf?: (spec: HighFidelitySpec, componentId: string, quantities: Record<string, number>, root: Mat4, shift: Vec3) => RenderItem["pulse"];
  /** The part's matrix at this moment of its beat. */
  pulseMatrix?: (pulse: NonNullable<RenderItem["pulse"]>, base: Mat4, timeSeconds: number) => Mat4;
  /** RX-007: the next frame of the quantities that place parts, and where those parts stand. */
  easeShown?: (spec: HighFidelitySpec, displayed: FidelityState, target: FidelityState, dt: number, reducedMotion: boolean) => NonNullable<FidelityState["shown"]>;
  placeParts?: (motion: StateMotionDefinition, display: FidelityState, quantities: Record<string, number>) => Record<string, Partial<Transform>>;
  /** Names at the sides; set by ScanGate before a renderer starts. */
  overlay?: () => NameOverlay;
};
export const extensions = {} as EngineExtensions;
