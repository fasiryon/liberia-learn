// Reusable high-fidelity state engine: structural inspection, variables, assemblies, tracing and
// direct-manipulation checks. Pure and deterministic; the renderer and the evidence layer only read its output.
import type { InteractiveLabDefinition, LabAction, LabState, LearningCheck } from "../types";
import { FIDELITY_ACTION_TYPES, type ExplanationLine, type FidelityAction, type FidelityCheck, type FidelityState, type HighFidelitySpec, type SceneView, type SimulationOutput } from "./types";
import { initialVariables, validateVariableValue } from "./variables";

type Verdict = { ok: true } | { ok: false; reason: string };
const OK: Verdict = { ok: true };
const reject = (reason: string): Verdict => ({ ok: false, reason });

export function isFidelityAction(action: LabAction): action is FidelityAction {
  return (FIDELITY_ACTION_TYPES as readonly string[]).includes(action.type);
}

export function initialFidelityState(spec: HighFidelitySpec): FidelityState {
  return {
    variables: initialVariables(spec.variables),
    explode: Object.fromEntries(spec.exploded.map((view) => [view.assemblyId, 0])),
    activeCutawayId: null,
    hiddenLayerIds: spec.layers.filter((layer) => !layer.defaultVisible).map((layer) => layer.id),
    isolatedId: null,
    labelsVisible: true,
    cameraPresetId: spec.camera.defaultPresetId,
    placements: Object.fromEntries(spec.assemblies.filter((assembly) => assembly.slots?.length).map((assembly) => [assembly.id, Object.fromEntries(assembly.slots!.map((slot) => [slot.id, slot.initialComponentId]))])),
    disassembled: [],
    tracedPaths: Object.fromEntries(spec.flows.map((flow) => [flow.id, []])),
    inspectedComponentId: null,
    guidedStepIndex: 0,
    hiddenFlowIds: spec.flows.filter((flow) => !flow.visibleByDefault).map((flow) => flow.id),
    ...(spec.turns ? { turns: { played: [], stops: 0, stopped: [] } } : {}),
  };
}

export function assemblyOf(spec: HighFidelitySpec, componentId: string) {
  return spec.assemblies.find((assembly) => assembly.componentIds.includes(componentId) || assembly.rootComponentId === componentId) ?? null;
}

/** An open assembly renders its components instead of its root object. */
export function isAssemblyOpen(spec: HighFidelitySpec, state: FidelityState, assemblyId: string): boolean {
  const assembly = spec.assemblies.find((candidate) => candidate.id === assemblyId);
  if (!assembly) return false;
  if (!assembly.rootObjectId && !assembly.rootComponentId) return true;
  if ((state.explode[assemblyId] ?? 0) > 0 || state.disassembled.includes(assemblyId)) return true;
  const cutaway = spec.cutaways.find((candidate) => candidate.id === state.activeCutawayId);
  if (cutaway?.revealsComponentIds.some((id) => assembly.componentIds.includes(id))) return true;
  return spec.poseTransitions.some((pose) => pose.assemblyId === assemblyId && (state.variables[pose.variableId] ?? 0) > 0);
}

/** Whether a component can currently be seen (and therefore inspected) at any capability profile. */
export function isComponentRevealed(spec: HighFidelitySpec, state: FidelityState, componentId: string): boolean {
  const component = spec.components.find((candidate) => candidate.id === componentId);
  if (!component) return false;
  if (component.layerId && state.hiddenLayerIds.includes(component.layerId)) return false;
  const cutaway = spec.cutaways.find((candidate) => candidate.id === state.activeCutawayId);
  if (cutaway?.removesComponentIds.includes(componentId)) return false;
  const assembly = assemblyOf(spec, componentId);
  if (assembly?.rootComponentId === componentId) return !isAssemblyOpen(spec, state, assembly.id);
  const rootBackedAssemblyOpen = !!assembly && (!!assembly.rootObjectId || !!assembly.rootComponentId) && isAssemblyOpen(spec, state, assembly.id);
  if (component.internal && !cutaway?.revealsComponentIds.includes(componentId) && !rootBackedAssemblyOpen) return false;
  return !assembly || isAssemblyOpen(spec, state, assembly.id);
}

export const playedTurns = (state: FidelityState): readonly Readonly<Record<string, number>>[] => state.turns?.played ?? [];

export function validateVariablePatch(spec: HighFidelitySpec, state: FidelityState, patch: unknown): Verdict {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return reject("variables_patch_invalid");
  if (spec.turns && playedTurns(state).length >= spec.turns.count) return reject("turns_finished");
  const entries = Object.entries(patch);
  if (!entries.length || entries.length > 64) return reject("variables_patch_size_invalid");
  for (const [id, value] of entries) {
    const variable = spec.variables.find(candidate => candidate.id === id);
    if (!variable) return reject("variable_unknown");
    if (!variable.learnerControlled) return reject("variable_not_learner_controlled");
    if (typeof value !== "number") return reject("variable_value_not_finite");
    const scalar = validateVariableValue(variable, value);
    if (!scalar.ok) return scalar;
  }
  return spec.validateVariables?.({ ...state.variables, ...patch }, playedTurns(state)) ?? OK;
}

export function validateFidelityAction(spec: HighFidelitySpec, state: FidelityState, action: FidelityAction, sceneObjectIds: readonly string[] = []): Verdict {
  switch (action.type) {
    case "set-variable": {
      return validateVariablePatch(spec, state, { [action.variableId]: action.value });
    }
    case "set-variables":
      return validateVariablePatch(spec, state, action.values);
    case "set-explode":
      if (!spec.exploded.some((view) => view.assemblyId === action.assemblyId)) return reject("exploded_view_unknown");
      return typeof action.factor === "number" && Number.isFinite(action.factor) && action.factor >= 0 && action.factor <= 1 ? OK : reject("explode_factor_out_of_bounds");
    case "set-cutaway":
      return action.cutawayId === null || spec.cutaways.some((cutaway) => cutaway.id === action.cutawayId) ? OK : reject("cutaway_unknown");
    case "toggle-layer":
      return spec.layers.some((layer) => layer.id === action.layerId) ? OK : reject("layer_unknown");
    case "isolate":
      return action.targetId === null || spec.components.some((component) => component.id === action.targetId) || sceneObjectIds.includes(action.targetId) ? OK : reject("isolate_target_unknown");
    case "toggle-labels":
      return OK;
    case "camera-preset":
      return spec.camera.presets.some((preset) => preset.id === action.presetId) ? OK : reject("camera_preset_unknown");
    case "clear-assembly":
      return spec.assemblies.some((assembly) => assembly.id === action.assemblyId && assembly.slots?.length) ? OK : reject("assembly_not_buildable");
    case "place-component": {
      const assembly = spec.assemblies.find((candidate) => candidate.id === action.assemblyId);
      if (!assembly?.slots?.some((slot) => slot.id === action.slotId)) return reject("assembly_slot_unknown");
      if (action.componentId !== null && !assembly.componentIds.includes(action.componentId)) return reject("component_not_in_assembly");
      return state.disassembled.includes(assembly.id) ? OK : reject("assembly_not_disassembled");
    }
    case "trace-node": {
      const flow = spec.flows.find((candidate) => candidate.id === action.flowId);
      if (!flow) return reject("flow_unknown");
      return flow.nodes.some((node) => node.id === action.nodeId && node.traceable) ? OK : reject("flow_node_not_traceable");
    }
    case "clear-trace":
    case "toggle-flow":
      return spec.flows.some((flow) => flow.id === action.flowId) ? OK : reject("flow_unknown");
    case "inspect-component": {
      const component = spec.components.find((candidate) => candidate.id === action.componentId);
      if (!component || component.selectable === false) return reject("component_not_selectable");
      return isComponentRevealed(spec, state, action.componentId) ? OK : reject("component_not_visible");
    }
    case "guided-step": {
      if (!Number.isInteger(action.index) || action.index < 0 || action.index >= spec.guidedPath.length) return reject("guided_step_out_of_range");
      const start = spec.guidedPath[action.index].variables;
      return spec.validateVariables && start && Object.keys(start).length ? validateVariablePatch(spec, state, start) : OK;
    }
    case "finish-turn": {
      if (!spec.turns) return reject("turns_undeclared");
      if (playedTurns(state).length >= spec.turns.count) return reject("turns_finished");
      const blocker = spec.turns.blocker?.(state.variables) ?? null;
      return blocker === null ? OK : reject(blocker);
    }
    case "reset-protection": {
      const status = protectionStatus(spec, state);
      if (!status) return reject("protection_undeclared");
      if (!status.latched) return reject("protection_not_tripped");
      return status.blocker === null ? OK : reject("protection_reset_blocked");
    }
  }
}

/** The latch, and why a reset would fail now (null when it is safe). Null when the lab declares no protection. */
export function protectionStatus(spec: HighFidelitySpec, state: FidelityState): { latched: boolean; blocker: string | null; resetLabel: string } | null {
  const protection = spec.protection;
  if (!protection) return null;
  const latched = state.variables[protection.latchVariableId] === 1;
  return { latched, blocker: latched ? protection.resetBlocker(deriveSimulation(spec, state).quantities) : null, resetLabel: protection.resetLabel };
}

/** Latch the protection when the new state is an overload; otherwise the latch keeps its value (no automatic recovery). */
function applyProtection(spec: HighFidelitySpec, state: FidelityState): FidelityState {
  const protection = spec.protection;
  if (!protection || state.variables[protection.latchVariableId] === 1) return state;
  if (deriveSimulation(spec, state).quantities[protection.overloadQuantityId] !== 1) return state;
  return { ...state, variables: { ...state.variables, [protection.latchVariableId]: 1 } };
}

function toggle(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((candidate) => candidate !== id) : [...list, id];
}

export function transitionFidelity(spec: HighFidelitySpec, state: FidelityState, action: FidelityAction): FidelityState {
  switch (action.type) {
    case "set-variable":
    case "clear-assembly":
    case "place-component":
      return applyProtection(spec, applyFidelityAction(spec, state, action));
    case "reset-protection":
      return { ...state, variables: { ...state.variables, [spec.protection!.latchVariableId]: 0 } };
    default:
      return applyFidelityAction(spec, state, action);
  }
}

function applyFidelityAction(spec: HighFidelitySpec, state: FidelityState, action: Exclude<FidelityAction, { type: "reset-protection" }>): FidelityState {
  switch (action.type) {
    case "set-variable":
      return { ...state, variables: { ...state.variables, [action.variableId]: action.value } };
    case "set-variables":
      return { ...state, variables: { ...state.variables, ...action.values } };
    case "set-explode": {
      const view = spec.exploded.find((candidate) => candidate.assemblyId === action.assemblyId);
      return { ...state, explode: { ...state.explode, [action.assemblyId]: action.factor }, cameraPresetId: action.factor > 0 && view?.cameraPresetId ? view.cameraPresetId : state.cameraPresetId };
    }
    case "set-cutaway": {
      const cutaway = spec.cutaways.find((candidate) => candidate.id === action.cutawayId);
      const next = { ...state, activeCutawayId: action.cutawayId, cameraPresetId: cutaway?.cameraPresetId ?? state.cameraPresetId };
      const cleared = {
        ...next,
        ...(next.inspectedComponentId && !isComponentRevealed(spec, next, next.inspectedComponentId) ? { inspectedComponentId: null } : {}),
        // A plain scene object (not a spec component) is never hidden by a cutaway, so its isolation is kept.
        ...(next.isolatedId && spec.components.some((component) => component.id === next.isolatedId) && !isComponentRevealed(spec, next, next.isolatedId) ? { isolatedId: null } : {}),
      };
      return cleared;
    }
    case "toggle-layer":
      return { ...state, hiddenLayerIds: toggle(state.hiddenLayerIds, action.layerId) };
    case "isolate":
      return { ...state, isolatedId: action.targetId };
    case "toggle-labels":
      return { ...state, labelsVisible: !state.labelsVisible };
    case "camera-preset":
      return { ...state, cameraPresetId: action.presetId };
    case "clear-assembly":
      return { ...state, placements: { ...state.placements, [action.assemblyId]: {} }, disassembled: state.disassembled.includes(action.assemblyId) ? state.disassembled : [...state.disassembled, action.assemblyId] };
    case "place-component": {
      const current = Object.fromEntries(Object.entries(state.placements[action.assemblyId] ?? {}).filter(([slotId, componentId]) => slotId !== action.slotId && componentId !== action.componentId));
      if (action.componentId !== null) current[action.slotId] = action.componentId;
      return { ...state, placements: { ...state.placements, [action.assemblyId]: current } };
    }
    case "trace-node": {
      const flow = spec.flows.find((candidate) => candidate.id === action.flowId)!;
      const prior = state.tracedPaths[action.flowId] ?? [];
      if (prior[prior.length - 1] === action.nodeId) return state;
      const limit = flow.nodes.length * 2;
      return { ...state, tracedPaths: { ...state.tracedPaths, [action.flowId]: [...prior, action.nodeId].slice(-limit) } };
    }
    case "clear-trace":
      return { ...state, tracedPaths: { ...state.tracedPaths, [action.flowId]: [] } };
    case "inspect-component":
      return { ...state, inspectedComponentId: action.componentId };
    case "guided-step": {
      const step = spec.guidedPath[action.index];
      const next = { ...state, guidedStepIndex: action.index, cameraPresetId: step.cameraPresetId ?? state.cameraPresetId };
      const seen = step.view ? applyView(spec, next, step.view) : next;
      return step.variables ? applyStartVariables(spec, seen, step.variables) : seen;
    }
    case "toggle-flow":
      return { ...state, hiddenFlowIds: toggle(state.hiddenFlowIds, action.flowId) };
    case "finish-turn": {
      const played = [...playedTurns(state)], stops = state.turns?.stops ?? 0, stopped = state.turns?.stopped ?? [], plan = { ...state.variables };
      if (deriveSimulation(spec, state).quantities[spec.turns!.overloadQuantityId] === 1) return { ...state, variables: { ...plan, ...spec.turns!.afterStop }, turns: { played, stops: Math.min(MAX_STOPS, stops + 1), stopped: [...stopped, { turn: played.length, plan }].slice(-KEPT_STOPS) } };
      return { ...state, variables: { ...plan, ...spec.turns!.nextTurn }, turns: { played: [...played, plan], stops, stopped } };
    }
  }
}

const MAX_STOPS = 999, KEPT_STOPS = 20;
const EMPTY_SIMULATION: SimulationOutput = Object.freeze({ quantities: {}, flows: {}, componentStates: {}, explanation: [] }) as SimulationOutput;

/** Runs the simulation rule layer. The renderer never computes consequences itself. */
export function deriveSimulation(spec: HighFidelitySpec, state: FidelityState): SimulationOutput {
  return spec.simulation ? spec.simulation.evaluate({ variables: state.variables, placements: state.placements, turns: playedTurns(state) }) : EMPTY_SIMULATION;
}

/** Grade-filtered explanation layer built from simulation output and the structural explainer. */
export function explainState(spec: HighFidelitySpec, state: FidelityState, grade: number): ExplanationLine[] {
  const lines = [...deriveSimulation(spec, state).explanation, ...(spec.explain?.(state) ?? [])];
  return lines.filter((line) => (line.minGrade ?? 0) <= grade);
}

export function expectedTrace(spec: HighFidelitySpec, flowId: string): string[] {
  return spec.flows.find((flow) => flow.id === flowId)?.nodes.filter((node) => node.traceable).map((node) => node.id) ?? [];
}

export function isAssemblyComplete(spec: HighFidelitySpec, state: FidelityState, assemblyId: string): boolean {
  const assembly = spec.assemblies.find((candidate) => candidate.id === assemblyId);
  if (!assembly?.slots?.length) return false;
  const placements = state.placements[assemblyId] ?? {};
  const used = new Set<string>();
  return assembly.slots.every((slot) => {
    const componentId = placements[slot.id];
    const component = spec.components.find((candidate) => candidate.id === componentId);
    if (!component || used.has(component.id) || component.shapeKey !== slot.accepts) return false;
    used.add(component.id);
    return true;
  });
}

export function evaluateFidelityCheck(spec: HighFidelitySpec, state: FidelityState, check: FidelityCheck): boolean {
  if (spec.validateVariables && (!spec.variables.every(v=>validateVariableValue(v,state.variables[v.id]).ok)||!spec.validateVariables(state.variables,playedTurns(state)).ok)) return false;
  switch (check.kind) {
    case "reach-target": {
      const value = deriveSimulation(spec, state).quantities[check.quantityId];
      return typeof value === "number" && Number.isFinite(value) && value >= check.min && value <= check.max;
    }
    case "trace-path": {
      const flow = deriveSimulation(spec, state).flows[check.flowId];
      if (flow && !flow.active) return false;
      const traced = state.tracedPaths[check.flowId] ?? [];
      const expected = expectedTrace(spec, check.flowId);
      return expected.length > 0 && traced.length === expected.length && traced.every((nodeId, index) => nodeId === expected[index]);
    }
    case "assemble":
      return state.disassembled.includes(check.assemblyId) && isAssemblyComplete(spec, state, check.assemblyId);
    case "identify-component":
      return state.inspectedComponentId === check.componentId && isComponentRevealed(spec, state, check.componentId);
  }
}

/** Every kept turn must be a plan the learner could have finished at that point, and every kept stop one that asked too much there. */
function validTurns(spec: HighFidelitySpec, state: FidelityState): boolean {
  if (!spec.turns) return state.turns === undefined;
  const turns = state.turns;
  if (!turns || !Array.isArray(turns.played) || turns.played.length > spec.turns.count || !Number.isInteger(turns.stops) || turns.stops < 0 || turns.stops > MAX_STOPS) return false;
  if (!Array.isArray(turns.stopped) || turns.stopped.length !== Math.min(KEPT_STOPS, turns.stops)) return false;
  const ids = spec.variables.map((variable) => variable.id).sort().join("|");
  const fits = (plan: Record<string, number>, turn: number, stops: boolean) => {
    if (!plan || typeof plan !== "object" || Object.keys(plan).sort().join("|") !== ids) return false;
    const before = turns.played.slice(0, turn);
    return spec.variables.every((variable) => validateVariableValue(variable, plan[variable.id]).ok) && (spec.validateVariables?.(plan, before).ok ?? true)
      && (spec.turns!.blocker?.(plan) ?? null) === null && (spec.simulation?.evaluate({ variables: plan, placements: state.placements ?? {}, turns: before }).quantities[spec.turns!.overloadQuantityId] === 1) === stops;
  };
  // A stop belongs to a turn that has been reached, and they are in the order in which they happened.
  return turns.played.every((plan, index) => fits(plan, index, false)) && turns.stopped.every((stop, index) => !!stop && Number.isInteger(stop.turn)
    && stop.turn >= (index ? turns.stopped[index - 1].turn : 0) && stop.turn <= turns.played.length && stop.turn < spec.turns!.count && fits(stop.plan, stop.turn, true));
}

/** Structural validation for restored checkpoints: a corrupt or tampered fidelity slice is rejected, not repaired. */
export function isValidFidelityState(spec: HighFidelitySpec, value: unknown): value is FidelityState {
  if (!value || typeof value !== "object") return false;
  const state = value as FidelityState;
  if (!state.variables || typeof state.variables !== "object") return false;
  const variableIds = Object.keys(state.variables).sort();
  if (variableIds.join("|") !== spec.variables.map((variable) => variable.id).sort().join("|")) return false;
  if (!spec.variables.every((variable) => validateVariableValue(variable, state.variables[variable.id]).ok)) return false;
  if (!validTurns(spec, state)) return false;
  if (spec.validateVariables && !spec.validateVariables(state.variables, playedTurns(state)).ok) return false;
  if (!state.explode || !Object.entries(state.explode).every(([id, factor]) => spec.exploded.some((view) => view.assemblyId === id) && typeof factor === "number" && factor >= 0 && factor <= 1)) return false;
  if (state.activeCutawayId !== null && !spec.cutaways.some((cutaway) => cutaway.id === state.activeCutawayId)) return false;
  if (!spec.camera.presets.some((preset) => preset.id === state.cameraPresetId)) return false;
  if (!Number.isInteger(state.guidedStepIndex) || state.guidedStepIndex < 0 || (spec.guidedPath.length > 0 && state.guidedStepIndex >= spec.guidedPath.length)) return false;
  if (!Array.isArray(state.hiddenLayerIds) || !Array.isArray(state.disassembled) || !Array.isArray(state.hiddenFlowIds)) return false;
  if (!state.placements || !Object.entries(state.placements).every(([assemblyId, slots]) => {
    const assembly = spec.assemblies.find((candidate) => candidate.id === assemblyId);
    return !!assembly && Object.entries(slots ?? {}).every(([slotId, componentId]) => assembly.slots?.some((slot) => slot.id === slotId) && assembly.componentIds.includes(componentId));
  })) return false;
  if (!state.tracedPaths || !Object.entries(state.tracedPaths).every(([flowId, nodes]) => Array.isArray(nodes) && nodes.every((nodeId) => spec.flows.find((flow) => flow.id === flowId)?.nodes.some((node) => node.id === nodeId)))) return false;
  // An overload with the protection unlatched cannot arise through the engine.
  if (spec.protection && state.variables[spec.protection.latchVariableId] !== 1 && deriveSimulation(spec, state).quantities[spec.protection.overloadQuantityId] === 1) return false;
  return true;
}

/** Shared check bookkeeping so every lab records completion, retries and COMPLETE mode the same way. */
export function recordCheckResult(state: LabState, checks: readonly LearningCheck[], checkId: string, correct: boolean): LabState {
  const completedChecks = correct && !state.completedChecks.includes(checkId) ? [...state.completedChecks, checkId] : state.completedChecks;
  const allDone = checks.every((check) => completedChecks.includes(check.id));
  return { ...state, completedChecks, retries: correct ? state.retries : state.retries + 1, lastFeedback: correct ? "correct" : "incorrect", mode: correct && allDone ? "COMPLETE" : state.mode };
}

/**
 * Attaches a high-fidelity layer to a definition without a bespoke architecture: fidelity actions and
 * direct-manipulation checks go through the reusable engine, everything else goes to the definition's own rules.
 */
export function composeHighFidelity(base: InteractiveLabDefinition<LabState>, spec: HighFidelitySpec): InteractiveLabDefinition<LabState> {
  const sceneObjectIds = base.scene.objects.map((object) => object.id);
  const fidelityChecks = new Map(base.checks.filter((check) => check.fidelity).map((check) => [check.id, check.fidelity!]));
  const current = (state: LabState) => state.fidelity ?? initialFidelityState(spec);
  return {
    ...base,
    fidelity: spec,
    initialState: { ...base.initialState, fidelity: initialFidelityState(spec) },
    validateAction: (state, action) => {
      if (spec.independentAssessment && state.mode === "ASSESSMENT" && (action.type === "reset" || action.type === "mode" && action.mode !== "ASSESSMENT")) return reject("independent_assessment_in_progress");
      if (action.type !== "reset" && spec.validateVariables) {
        if(!spec.variables.every(v=>validateVariableValue(v,current(state).variables[v.id]).ok))return reject("variables_state_invalid");
        const valid = spec.validateVariables(current(state).variables, playedTurns(current(state)));
        if (!valid.ok) return valid;
        if (action.type === "mode") {
          const start = spec.modeStart?.[action.mode]?.variables;
          if (start && Object.keys(start).length) {
            const validStart = validateVariablePatch(spec, current(state), start);
            if (!validStart.ok) return validStart;
          }
        }
      }
      if (isFidelityAction(action)) return validateFidelityAction(spec, current(state), action, sceneObjectIds);
      if (action.type === "check" && fidelityChecks.has(action.checkId)) return OK;
      return base.validateAction(state, action);
    },
    transition: (state, action) => {
      if (action.type === "reset") return { ...base.transition(state, action), fidelity: initialFidelityState(spec) };
      if (isFidelityAction(action)) return { ...state, fidelity: transitionFidelity(spec, current(state), action), lastFeedback: null };
      const fidelityCheck = action.type === "check" ? fidelityChecks.get(action.checkId) : undefined;
      if (action.type === "check" && fidelityCheck) return recordCheckResult(state, base.checks, action.checkId, evaluateFidelityCheck(spec, current(state), fidelityCheck));
      const next = { ...base.transition(state, action), fidelity: current(state) };
      return action.type === "mode" ? applyModeStart(spec, next, action.mode) : next;
    },
  };
}

/** Apply a declared mode start (variables on their step grid, known camera preset); invalid entries are ignored. */
function applyModeStart(spec: HighFidelitySpec, state: LabState, mode: LabState["mode"]): LabState {
  const start = spec.modeStart?.[mode as keyof NonNullable<HighFidelitySpec["modeStart"]>];
  if (!start || !state.fidelity) return state;
  const cameraPresetId = start.cameraPresetId && spec.camera.presets.some((preset) => preset.id === start.cameraPresetId) ? start.cameraPresetId : state.fidelity.cameraPresetId;
  const seen = start.view ? applyView(spec, state.fidelity, start.view) : state.fidelity;
  return { ...state, fidelity: applyStartVariables(spec, { ...seen, cameraPresetId }, start.variables ?? {}) };
}

/** Open or close what a step or mode is about. A part picked or isolated before no longer hides the new view. */
function applyView(spec: HighFidelitySpec, fidelity: FidelityState, view: SceneView): FidelityState {
  return {
    ...fidelity, isolatedId: null, inspectedComponentId: null,
    ...(view.cutawayId !== undefined ? { activeCutawayId: view.cutawayId } : {}),
    ...(view.explode ? { explode: { ...fidelity.explode, ...view.explode } } : {}),
    ...(view.shownFlowIds ? { hiddenFlowIds: spec.flows.map((flow) => flow.id).filter((id) => !view.shownFlowIds!.includes(id)) } : {}),
  };
}

/**
 * A mode or guided-step start: set learner variables on their step grid (invalid entries are ignored). It is a fresh
 * start, so the protection is cleared, then re-latched if the start itself is an overload.
 */
function applyStartVariables(spec: HighFidelitySpec, fidelity: FidelityState, start: Record<string, number>): FidelityState {
  const variables = { ...fidelity.variables };
  for (const [id, value] of Object.entries(start)) {
    const variable = spec.variables.find((candidate) => candidate.id === id);
    if (variable?.learnerControlled && validateVariableValue(variable, value).ok) variables[id] = value;
  }
  if (spec.protection) variables[spec.protection.latchVariableId] = 0;
  return applyProtection(spec, { ...fidelity, variables });
}
