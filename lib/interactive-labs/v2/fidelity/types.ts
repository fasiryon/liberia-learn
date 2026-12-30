// High-fidelity interactive lab contract (see docs/architecture/HIGH_FIDELITY_INTERACTIVE_LABS.md).
// Scene -> Components -> Rules -> Controls -> State -> Visual consequence -> Explanation -> Learning check -> Governed evidence.
// Everything here is data or a pure function so the same definition drives HIGH/STANDARD/LOW WebGL and FALLBACK_2D.
import type { GeometryKind, LabMode, MaterialSpec, Transform } from "../types";
import type { Vec3 } from "./math";
import type { InstructionalGeometryVariants } from "./geometry/types";
import type { SurfaceDefinition } from "./surfaces";
import type { SceneControl } from "./controls";
import type { SemanticCue } from "./semanticCues";
import type { EmitterDefinition } from "./emitters";
import type { EnvironmentRigId } from "./palette";

export const HIGH_FIDELITY_SPEC_VERSION = "high-fidelity-lab/1.0.0" as const;

/** A meaningful part of a system. Transforms are local to the assembly root object (if any), otherwise world space. */
export type ComponentDefinition = {
  id: string;
  label: string;
  description?: string;
  geometry: GeometryKind;
  /** Parametric replacement for the primitive mesh; all four profile mappings are mandatory. */
  geometryVariants?: InstructionalGeometryVariants;
  transform: Transform;
  material: MaterialSpec;
  /** Surface on HIGH/STANDARD: living (muscle, vessel, valve) or built (timber, concrete, steel, earth; RX-008). */
  finish?: SurfaceFinish;
  /** Internal structures stay hidden until a cutaway reveals them. */
  internal?: boolean;
  layerId?: string;
  selectable?: boolean;
  /** Assembly slot matching key (e.g. face size). */
  shapeKey?: string;
  ports?: { id: string; position: Vec3 }[];
  /** Non-instructional scenery. LOW may omit it; it must never carry state or interaction. */
  detail?: "decor";
  /** Decorative components cannot expose instructional text. */
  showLabel?: boolean;
  /** Suppress secondary callouts on narrow screens; controls retain the complete component inventory. */
  mobileLabel?: boolean;
  /** Label anchor offset in the part's own (pre-transform) space, used identically by every renderer. */
  labelOffset?: Vec3;
  carriesSymbol?: boolean;
  carriesScale?: boolean;
  carriesPlaceIdentity?: boolean;
  /** RX-005c: an in-scene control. Activating the part dispatches the same set-variable as its panel twin. */
  control?: SceneControl;
  /** RX-005 A1: how a check-critical part is told apart on every profile (see fidelity/semanticCues.ts). */
  semanticCues?: readonly SemanticCue[];
};

export type SurfaceFinish = "muscle" | "vessel" | "valve" | BuiltFinish;
export type BuiltFinish = "timber" | "concrete" | "steel" | "earth";

/**
 * RX-007: rigid parts placed by the model. The picture eases the named simulation quantities, then `place` works out each
 * part from the eased values, so a beam stays rigid and on its pivot in every frame. Presentation only: checks,
 * explanations and evidence always read the simulation itself.
 */
export type StateMotionDefinition = { quantityIds: string[]; place: (shown: Readonly<Record<string, number>>) => Record<string, Partial<Transform>> };

/**
 * A rhythmic squeeze (a heartbeat, a pump). The simulation gives the rate; `window` is the part of each beat, 0 to 1,
 * in which the parts move by `amount` of their size about `centre` and return.
 */
export type PulseDefinition = { id: string; label: string; componentIds: string[]; perMinuteQuantityId: string; centre: Vec3; amount: number; window: [number, number] };

/** What a guided step or mode opens on screen, so the learner is never told to look at something still hidden. */
export type SceneView = { cutawayId?: string | null; explode?: Record<string, number>; shownFlowIds?: string[] };

export type ComponentMotionDefinition = {
  id: string;
  label: string;
  componentIds: string[];
  /** Shared pivot in the components' root frame, or world space without a root object. */
  pivot: Vec3;
  axis: "x" | "y" | "z";
  rpm: number;
  symmetryOrder: number;
  activeWhen: { componentId: string; statuses: string[] };
};

export type AssemblySlot = { id: string; label: string; accepts: string; transform: Transform; initialComponentId: string };

/** Parent/child assembly. When the assembly is "open", its components replace the root scene object. */
export type ComponentAssemblyDefinition = {
  id: string;
  label: string;
  rootObjectId?: string;
  /** Component shown when a component-based assembly is closed. */
  rootComponentId?: string;
  componentIds: string[];
  /** Slots make the assembly buildable: a component sits at the slot transform when placed. */
  slots?: AssemblySlot[];
  dependencies?: { from: string; to: string; label: string }[];
};

export type ExplodedViewDefinition = { assemblyId: string; offsets: Record<string, Vec3>; cameraPresetId?: string };

export type CutawayDefinition = {
  id: string;
  label: string;
  /** World-space clip plane; fragments with dot(normal, p) > offset are cut away where the device supports clipping. */
  plane: { normal: Vec3; offset: number };
  removesComponentIds: string[];
  revealsComponentIds: string[];
  /** Parts cut through but still there to study (an organ sliced open): they stay selectable. The 2D view fades them. */
  slicesComponentIds?: string[];
  cameraPresetId?: string;
};

export type LayerDefinition = { id: string; label: string; defaultVisible: boolean };

/** Variable-driven blend between two named poses of an assembly (nets, opening valves, folding). */
export type PoseTransitionDefinition = {
  id: string;
  assemblyId: string;
  variableId: string;
  from: Record<string, Transform>;
  to: Record<string, Transform>;
};

export type VariableDefinition = {
  id: string;
  label: string;
  unit?: string;
  kind: "continuous" | "discrete" | "toggle";
  min: number;
  max: number;
  step: number;
  initial: number;
  learnerControlled: boolean;
  description?: string;
};

export type SimulationInput = Readonly<{ variables: Readonly<Record<string, number>>; placements: Readonly<Record<string, Readonly<Record<string, string>>>>; /** RX-009: the plans of the turns already played. */ turns?: readonly Readonly<Record<string, number>>[] }>;
export type ExplanationLine = { id: string; text: string; minGrade?: number };
export type SimulationOutput = {
  quantities: Record<string, number>;
  flows: Record<string, { active: boolean; rate: number; direction: 1 | -1 }>;
  /** fill (0–1) draws a part at that fraction of its length along x, anchored at its left end (e.g. a gauge segment). */
  componentStates: Record<string, { intensity?: number; status?: string; color?: string; alpha?: number; pose?: number; fill?: number; position?: Vec3; scale?: Vec3; translation?: ParticleTranslation }>;
  explanation: ExplanationLine[];
};

/** Bounded presentation motion, never a physics/evidence or simulation-state writer. */
export type ParticleTranslation = { seed: number; amplitude: Vec3; frequency: number };

/** Simulation rules are separate from the renderer and from evidence: a pure, deterministic function of state. */
export type SimulationModel = {
  id: string;
  version: string;
  kind: "deterministic-rules" | "equation" | "state-machine";
  evaluate: (input: SimulationInput) => SimulationOutput;
};

export type FlowMedium = "electric-current" | "blood" | "water" | "air" | "fuel" | "heat" | "light" | "nutrients" | "force";
export type FlowNode = { id: string; label: string; position: Vec3; componentId?: string; traceable?: boolean };
/** A governed visual flow. The simulation decides active/rate/direction; the renderer only draws it. */
export type FlowDefinition = {
  id: string;
  label: string;
  medium: FlowMedium;
  sourceNodeId: string;
  destinationNodeId: string;
  /** Ordered path from source through intermediate nodes to destination. */
  nodes: FlowNode[];
  closedLoop: boolean;
  visibleByDefault: boolean;
  color: string;
  /** The drawn path, when it is not straight pieces between the nodes: see curveThrough (vessels, rivers). */
  path?: Vec3[];
};

/** RX-005d: `frame` refits the preset's target and distance to these parts for any aspect ratio (and frames 2D). */
export type CameraPreset = { id: string; label: string; target: Vec3; distance: number; yaw: number; pitch: number; frame?: { componentIds: string[] }; hideFlows?: boolean };
/**
 * RX-005d / A16 camera limits. Without a `targetBox` the target follows presets only (no panning); with one, the
 * learner may pan inside it. `groundY` keeps the camera above the declared ground or water. `guided` limits how far
 * the learner may orbit away from a guided step's preset (they can always Recentre).
 */
export type CameraConstraints = { minDistance: number; maxDistance: number; minPitch: number; maxPitch: number; minYaw: number; maxYaw: number; targetBox?: { min: Vec3; max: Vec3 }; groundY?: number; guided?: { distance: number; yaw: number; pitch: number } };
/** RX-005d: an ordered camera tour. Presentation only: each stop is a camera-preset, advanced by the learner. */
export type CameraRail = { id: string; label: string; stops: { presetId: string; durationMs?: number; easing?: "ease-in-out" | "linear" }[] };

/** `variables` puts the step in its intended state (validated like a mode start), so a step never inherits a trip. */
export type GuidedStep = { id: string; prompt: string; promptForState?: (state: FidelityState, simulation: SimulationOutput) => string; cameraPresetId?: string; railId?: string; highlightIds?: string[]; variables?: Record<string, number>; view?: SceneView };

/** Direct-manipulation learning checks. Evaluated from scene state, never from a free-text claim. */
export type FidelityCheck =
  | { kind: "reach-target"; quantityId: string; min: number; max: number }
  | { kind: "trace-path"; flowId: string }
  | { kind: "assemble"; assemblyId: string }
  | { kind: "identify-component"; componentId: string };

export type HighFidelityAuthoringRecord = {
  learningObjective: string;
  whyInteractive: string;
  scene: string;
  components: string;
  internalStructures: string;
  variables: string;
  simulationRules: string;
  learnerControls: string;
  visualConsequences: string;
  guidedPath: string;
  exploreMode: string;
  challenge: string;
  assessment: string;
  evidence: string;
  misconceptions: string;
  accessibility: string;
  deviceProfile: string;
  offlineFallback: string;
};

export type HighFidelitySpec = {
  specVersion: typeof HIGH_FIDELITY_SPEC_VERSION;
  authoring: HighFidelityAuthoringRecord;
  components: ComponentDefinition[];
  assemblies: ComponentAssemblyDefinition[];
  exploded: ExplodedViewDefinition[];
  cutaways: CutawayDefinition[];
  layers: LayerDefinition[];
  poseTransitions: PoseTransitionDefinition[];
  variables: VariableDefinition[];
  /** Exact cross-variable invariants, checked before mutation and on restored checkpoints. */
  validateVariables?: (variables: Readonly<Record<string, number>>, played?: readonly Readonly<Record<string, number>>[]) => { ok: true } | { ok: false; reason: string };
  /** Shared instructional controls; state and checks still belong to the existing kernel. */
  learningTools?: { kind: "county-map" | "water-particles" | "fraction-strips"; paperInstructions: string[]; attribution: string };
  independentAssessment?: boolean;
  componentAction?: (componentId: string, variables: Readonly<Record<string, number>>) => FidelityAction | null;
  simulation?: SimulationModel;
  motions?: ComponentMotionDefinition[];
  pulses?: PulseDefinition[];
  stateMotion?: StateMotionDefinition;
  flows: FlowDefinition[];
  camera: { defaultPresetId: string; presets: CameraPreset[]; constraints: CameraConstraints; rails?: CameraRail[] };
  guidedPath: GuidedStep[];
  modes: Exclude<LabMode, "COMPLETE">[];
  /** Optional live feedback for the active challenge, derived only from simulation quantities. */
  challengeStatus?: (quantities: Record<string, number>) => string;
  /** Grade-appropriate explanation for structural labs without a simulation model. */
  explain?: (state: FidelityState) => ExplanationLine[];
  offline: { remoteAssets: string[]; maxPackageBytes: number };
  /** Shared presentation intent. Existing labs default to STUDIO. */
  /** A10 environment rig (default STUDIO). One backdrop token per rig is shared by all four profiles. */
  environment?: EnvironmentRigId;
  /** Credit for work by others in this lab. Always on screen; required when a part is a scan. */
  credit?: { text: string; links: { label: string; href: string }[] };
  /** RX-005b: quantity-bound water (or other medium) surfaces. */
  surfaces?: SurfaceDefinition[];
  /** RX-005b: quantity-bound emitters (stream, spray, upwell, bubble, pulse). */
  emitters?: EmitterDefinition[];
  /**
   * Where a mode starts: entering the mode sets these learner variables and camera preset (validated like any
   * set-variable). Lets a challenge start under-loaded and an assessment start fresh instead of inheriting a solved state.
   */
  modeStart?: Partial<Record<LabMode, { variables?: Record<string, number>; cameraPresetId?: string; view?: SceneView }>>;
  /** RX-005e / A17: model quantities shown as always-visible scene chips (same on every profile). */
  hud?: { quantityId: string; label: string; unit?: string; digits?: number }[];
  /** Optional state banner for the HUD (e.g. "Tripped: the city is dark"). */
  hudAlert?: (quantities: Record<string, number>) => { text: string; tone: "danger" | "ok" | "info" } | null;
  /** Latched protection (a plant trip, a fuse): see ProtectionDefinition. */
  protection?: ProtectionDefinition;
  /** RX-009: a lab played in turns (months of a year, rounds of a trial): see TurnsDefinition. */
  turns?: TurnsDefinition;
};

/**
 * A latched protection. Whenever a state change makes the overload quantity 1, the engine sets the latch variable to 1
 * and leaves every learner choice as it was. Nothing clears the latch except an explicit reset-protection action,
 * which the engine accepts only while resetBlocker returns null. The model reads the latch and keeps the supply off.
 */
export type ProtectionDefinition = {
  /** Non-learner toggle variable (0/1, initial 0) that holds the latch. */
  latchVariableId: string;
  /** Simulation quantity that is 1 while the present conditions are an overload, whatever the latch says. */
  overloadQuantityId: string;
  /** Learner-facing name of the reset control, e.g. "Reset plant". */
  resetLabel: string;
  /** Why a reset would fail for these quantities (learner-facing), or null when it is safe. */
  resetBlocker: (quantities: Record<string, number>) => string | null;
};

/**
 * RX-009: a lab played in turns. The learner variables are the plan for the present turn. `finish-turn` keeps that plan
 * and starts the next turn. Everything earlier turns led to is worked out again from the kept plans by the simulation, so
 * a saved year cannot hold a result its plans did not give. A plan that asks too much is kept as a stop, never as a turn
 * that was played: nothing was delivered, the same turn comes again, and nothing it asked for was used up.
 */
export type TurnsDefinition = {
  count: number;
  /** Simulation quantity that is 1 while the present plan asks for more than there is. */
  overloadQuantityId: string;
  /** Why this turn cannot be finished yet (a code), or null. */
  blocker?: (variables: Readonly<Record<string, number>>) => string | null;
  /** Learner variables set back when a turn begins. The others keep the learner's choice. */
  nextTurn: Readonly<Record<string, number>>;
  /** Learner variables set back when a plan stopped, before the same turn is planned again. */
  afterStop: Readonly<Record<string, number>>;
};
/** A plan that asked too much, and the turn it was for (0 is the first). */
export type StoppedTurn = { turn: number; plan: Record<string, number> };

export type FidelityState = {
  /** Present only for a lab played in turns. `stops` counts every plan that asked too much; `stopped` keeps the latest of them. */
  turns?: { played: Record<string, number>[]; stops: number; stopped: StoppedTurn[] };
  variables: Record<string, number>;
  explode: Record<string, number>;
  activeCutawayId: string | null;
  hiddenLayerIds: string[];
  isolatedId: string | null;
  labelsVisible: boolean;
  cameraPresetId: string;
  placements: Record<string, Record<string, string>>;
  disassembled: string[];
  tracedPaths: Record<string, string[]>;
  inspectedComponentId: string | null;
  guidedStepIndex: number;
  hiddenFlowIds: string[];
  /** RX-007: on the displayed copy only, never in stored state. */
  shown?: { values: Record<string, number>; settled: boolean };
};

export type FidelityAction =
  | { type: "set-variable"; variableId: string; value: number }
  | { type: "set-variables"; values: Record<string, number> }
  | { type: "set-explode"; assemblyId: string; factor: number }
  | { type: "set-cutaway"; cutawayId: string | null }
  | { type: "toggle-layer"; layerId: string }
  | { type: "isolate"; targetId: string | null }
  | { type: "toggle-labels" }
  | { type: "camera-preset"; presetId: string }
  | { type: "clear-assembly"; assemblyId: string }
  | { type: "place-component"; assemblyId: string; slotId: string; componentId: string | null }
  | { type: "trace-node"; flowId: string; nodeId: string }
  | { type: "clear-trace"; flowId: string }
  | { type: "inspect-component"; componentId: string }
  | { type: "guided-step"; index: number }
  | { type: "toggle-flow"; flowId: string }
  | { type: "reset-protection" }
  | { type: "finish-turn" };

export const FIDELITY_ACTION_TYPES = /* @__PURE__ */ Object.freeze(["set-variable", "set-variables", "set-explode", "set-cutaway", "toggle-layer", "isolate", "toggle-labels", "camera-preset", "clear-assembly", "place-component", "trace-node", "clear-trace", "inspect-component", "guided-step", "toggle-flow", "reset-protection", "finish-turn"] as const);
