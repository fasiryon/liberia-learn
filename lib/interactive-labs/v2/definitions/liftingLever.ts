// Lifting lever: raise a concrete well ring with a beam, and measure what the lever gives and what it costs.
// Course fit: stem1-g9-engineering, unit 3 "Mechanical advantage" (design a lifting system for a load with measured
// efficiency). DRAFT: no release binding, and its checks have no authority mapping (RAW_OBSERVATION).
import type { InteractiveLabDefinition, LabState, Transform } from "../types";
import { composeHighFidelity } from "../fidelity/engine";
import { withPlacedParts } from "../fidelity/placedParts";
import { HIGH_FIDELITY_SPEC_VERSION, type ComponentDefinition, type HighFidelitySpec } from "../fidelity/types";
import type { InstructionalGeometryVariants, ParametricDescriptor, ScatterDescriptor } from "../fidelity/geometry/types";
import type { Vec3 } from "../fidelity/math";
import { BEAM_LENGTH, DESIGN, liftingLeverModel, MAX_PUSH, PIVOT_HEIGHT, REST_END_HEIGHT, RING, ringHeight } from "./liftingLeverModel";

withPlacedParts();

export const LIFTING_LEVER_LAB_ID = "g9-lifting-lever";
export const LIFTING_LEVER_VERSION = "1.0.0";
const OBJECTIVE_ID = "lifting-lever-mechanical-advantage";
const CONCEPT_ID = "lever-force-distance-efficiency";

/** Scene units per metre. The model is in metres; `at` puts metres into the scene (x from the resting ring, y from the ground). */
const M = 2, GROUND_Y = -2.25, X0 = -2.9;
const at = (x: number, y: number, z = 0): Vec3 => [X0 + x * M, GROUND_Y + y * M, z * M];
const half = (x: number, y: number, z: number): Vec3 => [x * M, y * M, z * M];
/** Half the beam's depth, half its width, and how far out the frame's legs stand so the ring fits between them. */
const BEAM = { rise: 0.065, side: 0.05 }, FRAME_Z = 0.56, ARROW = 0.0004;

function part(id: string, label: string, geometry: ComponentDefinition["geometry"], position: Vec3, scale: Vec3, color: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition {
  return { id, label, geometry, transform: stand(position, scale), material: { color, roughness: 0.7, metalness: 0.1 }, ...extra };
}
/** A structural piece of a named part: drawn with it, never labelled or tapped on its own. */
const piece = { showLabel: false, selectable: false } as const;
const shape = (high: ParametricDescriptor, low: ParametricDescriptor, outline: readonly (readonly [number, number])[]): InstructionalGeometryVariants =>
  ({ HIGH: high, STANDARD: { kind: "sameAs", profile: "HIGH" }, LOW: low, FALLBACK_2D: { kind: "polygon", points: outline } });
const ZERO: Vec3 = [0, 0, 0], ONE: Vec3 = [1, 1, 1];
const stand = (position: Vec3, scale = ONE, rotation = ZERO): Transform => ({ position, rotation, scale });
const scatter = (prototype: ScatterDescriptor["prototype"], transforms: Transform[]): ParametricDescriptor => ({ kind: "scatter", seed: 1, prototype, transforms });
const square = (x: number, y0: number, y1: number) => [[-x, y0], [x, y0], [x, y1], [-x, y1]] as const;

// The ring is a unit-height tube; its height is set from its mass. Corner points are doubled so its edges stay crisp.
const tube = (["inner", "outer"] as const).map((side) => RING[side] * M);
const ringProfile = [[tube[0], 0], [tube[1], 0], [tube[1], 0], [tube[1], 1], [tube[1], 1], [tube[0], 1], [tube[0], 1], [tube[0], 0]] as const;
const ringShape = shape({ kind: "lathe", profile: ringProfile, radialSegments: 48 }, { kind: "lathe", profile: ringProfile, radialSegments: 12 }, square(tube[1], 0, 1));
const slingLeg: ParametricDescriptor = { kind: "sweep", points: [[0, 0, 0], [(RING.inner + RING.outer) / 2 * M, -1, 0]], radius: 0.026, radialSegments: 8 };
const sling = [0, 1, 2].map((i) => stand(ZERO, ONE, [0, 0.5 + i * Math.PI * 2 / 3, 0]));
/** Paint marks on the beam every 10 cm from the ring's end, longer at each half metre. */
const marks = Array.from({ length: 27 }, (_, i) => stand([((i + 1) / 10 - BEAM_LENGTH / 2) * M, (i + 1) % 5 ? -0.05 : 0, 0], [1, (i + 1) % 5 ? 0.55 : 1, 1]));
const tile = (w: number, h: number, d: number): ParametricDescriptor & { kind: "extrude" } => ({ kind: "extrude", contour: [[-w, -h], [w, -h], [w, h], [-w, h]], depth: d });
/** The flat picture draws one outline per part, so a row of marks is one comb: teeth on a hairline spine. */
const beamComb: (readonly [number, number])[] = [[-2.8, -0.105], ...marks.flatMap(({ position: [x], scale: [, long] }) => { const top = long === 1 ? 0.1 : 0.005; return [[x - 0.012, -0.1], [x - 0.012, top], [x + 0.012, top], [x + 0.012, -0.1]] as [number, number][]; }), [2.8, -0.105]];
const bandComb: (readonly [number, number])[] = [[-0.075, 0], ...[0, 1, 2, 3, 4, 5].flatMap((i) => [[-0.072, i * 0.4], [0.072, i * 0.4], [0.072, i * 0.4 + 0.2], [-0.072, i * 0.4 + 0.2]] as [number, number][]), [-0.075, 2.2]];
const bands = [0, 1, 2, 3, 4, 5].map((i) => stand([0, (0.05 + i * 0.2) * M, 0]));

// Scenery for HIGH and STANDARD: a worked yard of red earth, grass and low hills, trees, a zinc-roofed store and spare rings.
const LAND = { rows: 40, columns: 72, size: [46, 30] as const, z: -5 };
const landHeight = (x: number, z: number) => {
  const away = Math.max(0, Math.hypot(x * 0.8, z * 1.15) - 5), hill = Math.max(0, -z - 7);
  return Math.round((0.012 + Math.min(0.5, away * 0.035) * (1 + 0.5 * Math.sin(x * 0.9 + z * 0.4)) + 0.02 * Math.min(1, away) * Math.sin(x * 2.7) * Math.cos(z * 2.3) + hill * (0.24 + 0.09 * Math.sin(x * 0.27 + 1))) * 1000) / 1000;
};
const land = Array.from({ length: LAND.rows * LAND.columns }, (_, i) => landHeight(((i % LAND.columns) / (LAND.columns - 1) - 0.5) * LAND.size[0], LAND.z + (Math.floor(i / LAND.columns) / (LAND.rows - 1) - 0.5) * LAND.size[1]));
const trees = Array.from({ length: 34 }, (_, i) => {
  const x = -19 + ((i * 11.3) % 38), z = -8.5 - ((i * 4.7) % 8.5), size = 0.85 + ((i * 7) % 5) * 0.13;
  return { x, y: GROUND_Y + landHeight(x, z), z, size };
});
const crown = [[0, 0], [0.5, 0.08], [0.86, 0.4], [0.95, 0.75], [0.7, 1.12], [0.36, 1.34], [0, 1.42]] as const;
const crownAt = (tree: typeof trees[number], i: number) => [[0, 1.0, 0, 1], [0.5, 0.82, 0.2, 0.72], [-0.46, 0.9, -0.12, 0.68]].map(([dx, dy, dz, s]) => stand([tree.x + dx * tree.size, tree.y + dy * tree.size, tree.z + dz * tree.size], [s * tree.size, s * tree.size * 0.95, s * tree.size], [0, i * 1.7, 0]));
/** Scenery the flat picture leaves out: a speck far outside the frame. */
const nowhere = [[90, 90], [90.01, 90], [90, 90.01]] as const;
const decor = { detail: "decor", selectable: false } as const;
const scenery = (high: ParametricDescriptor, flat: readonly (readonly [number, number])[] = nowhere) => ({ ...decor, geometryVariants: shape(high, tile(1, 1, 1), flat) });

const legs = ([[-1, 1], [1, 1], [-1, -1], [1, -1]] as const).map(([side, face], i) => ({ id: `frame-leg-${i + 1}`, side, face }));
const LEG = { spread: 0.24, top: PIVOT_HEIGHT - 0.12 }, legLength = Math.hypot(LEG.spread - 0.03, LEG.top), legLean = Math.atan2(LEG.spread - 0.03, LEG.top);

const components: ComponentDefinition[] = [
  part("beam", "Beam (3 m)", "box", at(1.5, PIVOT_HEIGHT), half(BEAM_LENGTH / 2, BEAM.rise, BEAM.side), "#b98a55", { finish: "timber", description: "A stiff timber beam. The marks are 10 cm apart.", labelOffset: [0.34, 2.6, 0] }),
  part("beam-marks", "", "box", at(1.5, PIVOT_HEIGHT), ONE, "#f6ecd2", { ...piece, carriesScale: true, geometryVariants: shape(scatter(tile(0.012, 0.1, 0.012), marks), scatter(tile(0.014, 0.1, 0.012), marks), beamComb) }),
  part("beam-strap", "", "box", at(0, PIVOT_HEIGHT), half(0.05, BEAM.rise + 0.008, BEAM.side + 0.008), "#8d959c", { ...piece, finish: "steel" }),
  part("handle", "Handle", "cylinder", at(BEAM_LENGTH, PIVOT_HEIGHT), half(0.075, 0.17, 0.075), "#2a2d31", { description: "Push straight down here.", labelOffset: [0, -0.5, 1.9] }),
  part("ring", "Concrete ring", "cylinder", at(0, 0), [1, 0.83, 1], "#b9b4a8", { finish: "concrete", description: "A well ring. A heavier ring is taller.", geometryVariants: ringShape, labelOffset: [-0.2, 0.5, tube[1] * 1.05], semanticCues: ["label", "target"] }),
  part("sling", "", "cylinder", at(0, REST_END_HEIGHT), ONE, "#7d858c", { ...piece, finish: "steel", geometryVariants: shape(scatter(slingLeg, sling), scatter({ ...slingLeg, radialSegments: 4 }, sling), [[0, 0], [tube[0], -1], [tube[0] - 0.05, -1], [0, -0.06], [0.05 - tube[0], -1], [-tube[0], -1]]) }),
  part("pivot-frame", "Pivot frame: slide it", "box", at(1.2, 0.05, FRAME_Z), half(0.34, 0.05, 0.05), "#8f5d34", { finish: "timber", description: "Holds the turning point.", labelOffset: [0, -1.4, 1.2], semanticCues: ["label", "target"],
    control: { kind: "drag-variable", variableId: "pivot", axis: "x", worldRange: [at(0.3, 0)[0], at(1.5, 0)[0]], label: "Pivot distance from the ring" } }),
  part("frame-foot-back", "", "box", at(1.2, 0.05, -FRAME_Z), half(0.34, 0.05, 0.05), "#8f5d34", { ...piece, finish: "timber" }),
  ...legs.map((leg) => part(leg.id, "", "box", at(1.2, LEG.top / 2, leg.face * FRAME_Z), half(0.04, legLength / 2, 0.04), "#8f5d34", { ...piece, finish: "timber" })),
  part("pivot-log", "Pivot: rough log", "cylinder", at(1.2, PIVOT_HEIGHT - 0.07), half(0.07, FRAME_Z + 0.09, 0.07), "#7a5230", { finish: "timber", description: "The rough wood rubs as the beam turns.", labelOffset: [0, 1.25, 0] }),
  part("pivot-pin", "Pivot: greased steel pin", "cylinder", at(1.2, PIVOT_HEIGHT - 0.032), half(0.032, FRAME_Z + 0.09, 0.032), "#aab2ba", { finish: "steel", description: "Smooth and greased: it rubs very little.", labelOffset: [0, 1.25, 0] }),
  ...[1, -1].map((face, i) => part(`pin-bearing-${i + 1}`, "", "box", at(1.2, PIVOT_HEIGHT - 0.08, face * FRAME_Z), half(0.075, 0.045, 0.06), "#59636d", { ...piece, finish: "steel" })),
  part("push-shaft", "Your push", "cylinder", at(BEAM_LENGTH, 1.6), [0.055, 0.2, 0.055], "#1d4ed8", { description: "The longer the arrow, the harder the push.", labelOffset: [0, 1.5, 0] }),
  part("push-head", "", "cone", at(BEAM_LENGTH, 1.5), [0.14, 0.14, 0.14], "#1d4ed8", piece),
  part("pull-shaft", "Ring pulls down", "cylinder", at(0, 0.8, 0.46), [0.055, 0.2, 0.055], "#c2410c", { description: "How hard the ring pulls on the beam.", labelOffset: [-9, 0.55, 0] }),
  part("pull-head", "", "cone", at(0, 0.6, 0.46), [0.14, 0.14, 0.14], "#c2410c", piece),
  part("staff", "Height staff", "box", at(-0.72, 0.6, -0.1), half(0.035, 0.6, 0.02), "#f4f1ea", { carriesScale: true, description: "Red and white bands, 10 cm each.", labelOffset: [0, 1.12, 0], mobileLabel: false }),
  part("staff-bands", "", "box", at(-0.72, 0, -0.077), ONE, "#c0392b", { ...piece, carriesScale: true, geometryVariants: shape(scatter(tile(0.072, 0.1, 0.02), bands), scatter(tile(0.072, 0.1, 0.02), bands), bandComb) }),
  part("lift-goal", "20 cm mark", "box", at(-0.72, DESIGN.lift, -0.06), half(0.11, 0.008, 0.02), "#15803d", { carriesScale: true, description: "High enough for the trolley to roll under.", labelOffset: [-2.1, 1, 0] }),
  part("lift-pointer", "", "box", at(-0.54, 0, -0.03), half(0.16, 0.01, 0.012), "#e0a100", { ...piece, carriesScale: true }),
  part("trolley", "Trolley", "box", at(0.1, 0.14, -1.25), half(0.5, 0.03, 0.34), "#a8773f", { finish: "timber", description: "It rolls under the ring once the ring is 20 cm up.", showLabel: false }),
  ...([[-0.36, 0.3], [0.36, 0.3], [-0.36, -0.3], [0.36, -0.3]] as const).map(([x, z], i) => part(`trolley-wheel-${i + 1}`, "", "cylinder", ZERO, ONE, "#33373b", { ...piece, transform: stand(at(0.1 + x, 0.075, -1.25 + z), half(0.075, 0.025, 0.075), [Math.PI / 2, 0, 0]) })),

  part("site-land", "", "box", [0, GROUND_Y, LAND.z], ONE, "#a9653c", { finish: "earth", ...scenery({ kind: "heightfield", rows: LAND.rows, columns: LAND.columns, size: LAND.size, heights: land }, [[-23, -8], [23, -8], [23, 0], [-23, 0]]) }),
  part("site-trunks", "", "cylinder", ZERO, ONE, "#6d4b30", scenery(scatter({ kind: "lathe", profile: [[0.12, -0.2], [0.075, 1.3]], radialSegments: 6 }, trees.map((tree) => stand([tree.x, tree.y, tree.z], [tree.size, tree.size, tree.size]))))),
  part("site-crowns", "", "sphere", ZERO, ONE, "#3f6d33", scenery(scatter({ kind: "lathe", profile: crown, radialSegments: 10 }, trees.flatMap(crownAt)))),
  part("site-store", "", "box", [8.7, GROUND_Y + 0.95, -7], [1.7, 1.05, 1.1], "#d9c7a3", { ...decor, finish: "concrete" }),
  part("site-store-door", "", "box", [8.2, GROUND_Y + 0.75, -5.88], [0.36, 0.75, 0.03], "#5a6f63", { ...decor, finish: "timber" }),
  part("site-store-roof", "", "box", [8.7, GROUND_Y + 2.1, -6.9], ONE, "#a3acb3", { finish: "steel", ...scenery({ kind: "extrude", contour: [[-2.05, -0.12], [0, 0.72], [2.05, -0.12], [2.05, -0.05], [0, 0.8], [-2.05, -0.05]], depth: 2.9 }) }),
  ...([[-5.6, 0, -4.1], [-3.9, 0, -4.6], [-4.8, 0.86, -4.35]] as const).map(([x, y, z], i) => part(`site-spare-${i + 1}`, "", "cylinder", [x, GROUND_Y + 0.02 + y, z], [1, 0.84, 1], "#b3aea2", { finish: "concrete", ...scenery(ringShape.HIGH as ParametricDescriptor) })),
];

/** Every moving part, from the eased tilt, pivot place, push and pull (RX-007). */
function place(q: Readonly<Record<string, number>>): Record<string, Partial<Transform>> {
  const a = q.loadArm, cos = Math.cos(q.tilt), sin = Math.sin(q.tilt), turn: Vec3 = [0, 0, q.tilt];
  /** A point fixed on the beam: `along` metres from the ring's end, `up` metres above its underside. */
  const on = (along: number, up: number, z = 0): Vec3 => at(a + (along - a) * cos - up * sin, PIVOT_HEIGHT + (along - a) * sin + up * cos, z);
  const end = [a - a * cos, PIVOT_HEIGHT - a * sin], tall = ringHeight(q.loadKg);
  const bottom = Math.max(0, end[1] - REST_END_HEIGHT), slingLength = Math.max(0.05, end[1] - bottom - tall);
  const grip = on(BEAM_LENGTH - 0.02, BEAM.rise), tip = grip[1] + 0.2;
  const push = Math.max(0.02, q.push * ARROW * M), pull = Math.max(0.02, q.ringPull * ARROW * M), pullTop = GROUND_Y + end[1] * M;
  const arrow = (length: number, visible: number): Vec3 => [0.055, Math.max(0.01, length / 2), 0.055].map((v) => v * (visible > 0.5 ? 1 : 0.02)) as Vec3;
  const head = (visible: number): Vec3 => (visible > 0.5 ? [0.14, 0.14, 0.14] : [0.003, 0.003, 0.003]);
  return {
    beam: { position: on(BEAM_LENGTH / 2, BEAM.rise), rotation: turn },
    "beam-marks": { position: on(BEAM_LENGTH / 2, BEAM.rise, BEAM.side + 0.002), rotation: turn },
    "beam-strap": { position: on(0.05, BEAM.rise), rotation: turn },
    handle: { position: on(BEAM_LENGTH - 0.1, BEAM.rise), rotation: [0, 0, q.tilt + Math.PI / 2] },
    ring: { position: at(end[0], bottom), scale: [1, tall * M, 1] },
    sling: { position: at(end[0], end[1]), scale: [1, slingLength * M, 1] },
    "lift-pointer": { position: at(-0.54, bottom + 0.012, -0.03) },
    "pivot-frame": { position: at(a, 0.05, FRAME_Z) }, "frame-foot-back": { position: at(a, 0.05, -FRAME_Z) },
    ...Object.fromEntries(legs.map((leg) => [leg.id, { position: at(a + leg.side * (LEG.spread + 0.03) / 2, LEG.top / 2, leg.face * FRAME_Z), rotation: [0, 0, leg.side * legLean] as Vec3 }])),
    "pivot-log": { position: at(a, PIVOT_HEIGHT - 0.07), rotation: [Math.PI / 2, 0, 0] },
    "pivot-pin": { position: at(a, PIVOT_HEIGHT - 0.032), rotation: [Math.PI / 2, 0, 0] },
    "pin-bearing-1": { position: at(a, PIVOT_HEIGHT - 0.08, FRAME_Z) }, "pin-bearing-2": { position: at(a, PIVOT_HEIGHT - 0.08, -FRAME_Z) },
    "push-head": { position: [grip[0], tip + 0.14, 0], rotation: [Math.PI, 0, 0], scale: head(q.push) },
    "push-shaft": { position: [grip[0], tip + 0.28 + push / 2, 0], scale: arrow(push, q.push) },
    "pull-shaft": { position: [at(end[0], 0)[0], pullTop - pull / 2, 0.46 * M], scale: arrow(pull, q.ringPull) },
    "pull-head": { position: [at(end[0], 0)[0], pullTop - pull - 0.14, 0.46 * M], rotation: [Math.PI, 0, 0], scale: head(q.ringPull) },
  };
}

const TRY = "This ring must go up 20 cm so the trolley can roll under it. Set your push to 700 N, as hard as one person can push. Does the ring rise?";
const SLIDE = "Slide the pivot frame closer to the ring until the ring rises.";
const percent = (value: number) => `${Math.round(value * 100)}%`;

export const LIFTING_LEVER_FIDELITY: HighFidelitySpec = {
  specVersion: HIGH_FIDELITY_SPEC_VERSION,
  // Short on purpose: every pupil downloads this. The full design is in docs/labs/g9-lifting-lever/DESIGN.md.
  authoring: {
    learningObjective: "Design a lever that raises a load, and explain its mechanical advantage and efficiency from measured forces and distances.",
    whyInteractive: "Moving the pivot shows push shrink as distance grows. Trying it on a real 160 kg ring is not safe.",
    scene: "A water-point work yard.",
    components: "Beam, handle, ring, sling, sliding pivot, height staff, trolley, two force arrows.",
    internalStructures: "None.",
    variables: "Ring, pivot distance, push, pivot type.",
    simulationRules: "Turning effects about the pivot, with rubbing. Efficiency = work out ÷ work in.",
    learnerControls: "Slide the pivot in the scene; set everything on the panel.",
    visualConsequences: "The beam tilts, the ring leaves the ground, the arrows follow the forces.",
    guidedPath: "Fail, move the pivot, compare distances, change the pivot type.",
    exploreMode: "Any mix of settings.",
    challenge: "Raise the 160 kg ring at least 20 cm with a push of 420 N or less and an efficiency of 90% or more.",
    assessment: "Three lifts, each read from the state of the lever.",
    evidence: "RAW_OBSERVATION only: a DRAFT without a release.",
    misconceptions: "A lever gives extra energy; the middle is the best pivot place; an easier push costs nothing.",
    accessibility: "Step buttons for every control; results in words; reduced motion skips the movement.",
    deviceProfile: "LOW leaves out scenery and surfaces.",
    offlineFallback: "No downloads. Every check works in FALLBACK_2D.",
  },
  components,
  assemblies: [], exploded: [], cutaways: [], layers: [], poseTransitions: [], flows: [],
  variables: [
    { id: "pivot", label: "Pivot distance from the ring", unit: "m", kind: "discrete", min: 0.3, max: 1.5, step: 0.1, initial: 1.2, learnerControlled: true, description: "Slide the frame along the beam." },
    { id: "push", label: "Your push", unit: "N", kind: "discrete", min: 0, max: MAX_PUSH, step: 10, initial: 0, learnerControlled: true, description: "700 N is about the weight of a 70 kg person." },
    { id: "load", label: "Ring", unit: "kg", kind: "discrete", min: 80, max: 240, step: 40, initial: 160, learnerControlled: true, description: "A heavier ring is taller." },
    { id: "pin", label: "Greased steel pin", kind: "toggle", min: 0, max: 1, step: 1, initial: 0, learnerControlled: true, description: "Off: the beam turns on a rough log." },
  ],
  simulation: liftingLeverModel,
  stateMotion: { quantityIds: ["tilt", "loadArm", "loadKg", "push", "ringPull"], place },
  environment: "DAYLIGHT",
  camera: {
    defaultPresetId: "whole",
    presets: [
      { id: "whole", label: "Whole lever", target: [0.1, -0.95, 0], distance: 9.6, yaw: -0.3, pitch: 0.17 },
      { id: "ring-close", label: "Ring and staff", target: [-2.7, -1.3, 0], distance: 5.2, yaw: 0.35, pitch: 0.2 },
      { id: "pivot-close", label: "Pivot", target: [-1, -0.7, 0], distance: 5.4, yaw: -0.45, pitch: 0.28 },
      { id: "side", label: "From the side", target: [0.1, -0.95, 0], distance: 9.6, yaw: 0, pitch: 0.04 },
    ],
    constraints: { minDistance: 3.5, maxDistance: 15, minPitch: 0.02, maxPitch: 1.1, minYaw: -1.3, maxYaw: 1.3, groundY: GROUND_Y, targetBox: { min: [-3.4, -2, -1], max: [3.2, 0.6, 1] } },
  },
  guidedPath: [
    { id: "try", prompt: TRY, cameraPresetId: "whole", highlightIds: ["handle"], variables: { pivot: 1.2, push: 0, load: 160, pin: 0 },
      promptForState: (state, { quantities: q }) => state.variables.push < MAX_PUSH && !q.raised ? TRY : q.raised ? "The ring is up. Now see how small a push will do." : "Even 700 N is not enough with the pivot here. What could you change besides the push?" },
    { id: "move", prompt: SLIDE, cameraPresetId: "pivot-close", highlightIds: ["pivot-frame"], variables: { pivot: 1.2, push: 500, load: 160, pin: 0 },
      promptForState: (_state, { quantities: q }) => q.raised ? `The ring rose with the pivot ${q.loadArm.toFixed(1)} m away. Your hands are now ${q.armRatio.toFixed(1)} times as far from the pivot as the ring is.` : SLIDE },
    { id: "trade", prompt: "Move the pivot even closer. Compare how far your hand moves with how far the ring rises.", cameraPresetId: "side", variables: { pivot: 0.7, push: 500, load: 160, pin: 0 },
      promptForState: (_state, { quantities: q }) => q.raised ? `Your hand moved ${Math.round(q.handMoveCm)} cm and the ring rose ${Math.round(q.liftCm)} cm. Move the pivot and compare again. What do you give up for an easier push?` : "The ring is down. Bring the pivot closer or push harder, then compare the two distances." },
    { id: "rub", prompt: "Find the smallest push that works on the log. Then switch to the greased steel pin and find it again.", cameraPresetId: "pivot-close", highlightIds: ["pivot-log", "pivot-pin"], variables: { pivot: 0.5, push: 400, load: 160, pin: 0 },
      promptForState: (_state, { quantities: q }) => `${q.pin ? "Steel pin" : "Rough log"}: ${q.raised ? `${Math.round(q.push)} N raises the ring at ${percent(q.efficiency)} efficiency. Try a smaller push.` : `${Math.round(q.push)} N is too little. Push a bit harder.`} Compare the log with the pin.` },
  ],
  modes: ["GUIDED", "EXPLORE", "CHALLENGE", "ASSESSMENT"],
  modeStart: {
    CHALLENGE: { variables: { pivot: 1, push: 300, load: 160, pin: 0 }, cameraPresetId: "whole" },
    ASSESSMENT: { variables: { pivot: 1.2, push: 0, load: 160, pin: 0 }, cameraPresetId: "whole" },
  },
  hud: [
    { quantityId: "weight", label: "Ring weight", unit: "N", digits: 0 },
    { quantityId: "push", label: "Your push", unit: "N", digits: 0 },
    { quantityId: "liftCm", label: "Ring up", unit: "cm", digits: 0 },
    { quantityId: "handMoveCm", label: "Hand moved", unit: "cm", digits: 0 },
    { quantityId: "efficiencyPercent", label: "Efficiency", unit: "%", digits: 0 },
  ],
  hudAlert: (q) => q.raised === 1 ? { text: `The ring is ${Math.round(q.liftCm)} cm up`, tone: "ok" } : q.push > 0 ? { text: "Not enough turning effect: the ring stays down", tone: "info" } : null,
  challengeStatus: (q) => {
    if (q.designMet) return "Design brief met: high enough, light enough and efficient enough.";
    if (q.loadKg !== DESIGN.kg) return "Use the 160 kg ring for this brief.";
    if (!q.raised) return "The ring is still on the ground.";
    return `Not yet. ${q.lift < DESIGN.lift ? "The ring is too low. " : ""}${q.push > DESIGN.push ? "The push is too big. " : ""}${q.efficiency < DESIGN.efficiency ? "Too much work is wasted." : ""}`.trim();
  },
  offline: { remoteAssets: [], maxPackageBytes: 160_000 },
};

const reach = (quantityId: string) => ({ objectiveId: OBJECTIVE_ID, conceptId: CONCEPT_ID, kind: "direct-manipulation" as const, answer: { quantityId, value: 1 }, fidelity: { kind: "reach-target" as const, quantityId, min: 1, max: 1 } });

const base: InteractiveLabDefinition<LabState> = {
  contractVersion: "interactive-lab-definition/2.0.0", id: LIFTING_LEVER_LAB_ID, version: LIFTING_LEVER_VERSION, title: "Lifting with a lever",
  summary: "Raise a heavy concrete ring with a beam. Move the pivot, measure the push and the distances, and design a lift that wastes little work.", grade: 9, subject: "Engineering",
  objectiveIds: [OBJECTIVE_ID], conceptIds: [CONCEPT_ID], releaseBinding: { releaseId: "fixture-unreleased", releaseIdentity: "fixture", activityId: LIFTING_LEVER_LAB_ID, activityVersion: LIFTING_LEVER_VERSION },
  provenance: { source: "stem1-g9-engineering unit 3", reference: "docs/labs/g9-lifting-lever/", author: "LiberiaLearn" },
  reviewState: "DRAFT", approvalState: "PENDING", scene: { objects: [], lighting: { ambient: "#9aa8c7", key: "#fff1d0" }, camera: { fov: 42, minDistance: 3.5, maxDistance: 15 } },
  interactions: ["set-variable", "inspect", "camera", "answer/check"],
  initialState: { mode: "GUIDED", selectedObjectId: null, focusedObjectId: null, rotations: {}, highlightedFeatures: {}, netObjectIds: [], completedChecks: [], retries: 0, hints: 0, lastFeedback: null },
  validateAction: (_state, action) => action.type === "mode" || action.type === "reset" ? { ok: true } : { ok: false, reason: "Use the lab controls." },
  transition: (state, action) => action.type === "reset" ? { ...base.initialState } : action.type === "mode" ? { ...state, mode: action.mode, lastFeedback: null } : state,
  checks: [
    { id: "heavy-ring", prompt: "Raise the 240 kg ring with a push of 400 N or less.", ...reach("heavyMet"), hints: ["You cannot push harder. What else changes your turning effect?"] },
    { id: "high-lift", prompt: "Raise any ring 40 cm or more.", ...reach("highMet"), hints: ["Compare how far each end of the beam moves.", "A lighter ring lets you try more pivot places."] },
    { id: "design-brief", prompt: "Meet the design brief: 160 kg ring, 20 cm or more, 420 N or less, 90% efficiency or more.", ...reach("designMet"), hints: ["Work on one limit at a time.", "Where is work lost?"] },
  ],
  accessibility: { touch: true, keyboard: true, reducedMotion: true, offline: true, fallback: "FALLBACK_2D" },
};

export const liftingLeverDefinition: InteractiveLabDefinition<LabState> = composeHighFidelity(base, LIFTING_LEVER_FIDELITY);
