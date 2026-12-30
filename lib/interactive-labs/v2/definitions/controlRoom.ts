// Mount Coffee Control Room, version 2.0.0 of the Mount Coffee lab: one year at the station, in six turns.
// The rules are in controlRoomModel.ts. The simple and flat pictures reuse the parts of version 1.1.0 (hydropower.ts), driven
// by the same year; the detailed valley is this lab's own scene (RX-010). Design: docs/labs/mount-coffee-control-room/DESIGN.md
import type { InteractiveLabDefinition, LabState } from "../types";
import { composeHighFidelity } from "../fidelity/engine";
import { HIGH_FIDELITY_SPEC_VERSION, type HighFidelitySpec, type SimulationModel, type SimulationOutput } from "../fidelity/types";
import { controlRoomModel, FUEL_TANKS, MAX_TANKS_PER_TURN, NEXT_TURN, PERIODS, planAllowed, tapPlace } from "./controlRoomModel";
import { hydropowerDefinition } from "./hydropower";
import { hydropowerModel, UNIT3_STACK } from "./hydropowerModel";

const LAB_ID = "mount-coffee-hydropower", VERSION = "2.0.0", OBJECTIVE_ID = "hydropower-cause-and-effect", CONCEPT_ID = "hydropower-energy-chain";
/** No working written down. It is optional, and a wrong number never holds a pupil back. */
export const NO_WORKING = -1;
/** What the pupil expects before running two months. "Not sure" is an answer too. */
export const PREDICTIONS = Object.freeze([{ value: 1, label: "Yes, enough" }, { value: 2, label: "No, too little" }, { value: 3, label: "Not sure" }]);
const NOT_CHOSEN = 0;
const old = hydropowerDefinition.fidelity!;

// The old lab's switches, meters and take-apart machine are not part of this one: the plan panel has the controls.
const LEFT_OUT = /^(gauge-|desk-|breaker-|river-gauge-post|demand-|u3-)/;
/** The simple pictures use the same names as the plan panel. */
const inPanelWords = (label: string) => label.replace(/^Homes/, "Neighbourhoods").replace(/^Shops/, "Markets").replace(/^Unit(?= \d)/, "Machine");
const template = old.components.find((part) => part.id === "city-hospital")!;
const components: HighFidelitySpec["components"] = [
  ...old.components.filter((part) => !LEFT_OUT.test(part.id)).map(({ semanticCues: _cues, control: _control, ...part }) => ({ ...part, label: inPanelWords(part.label) })),
  { ...template, id: "city-factory", label: "Factory", semanticCues: undefined, transform: { ...template.transform, position: [9.75, 0.3, 0.1], scale: [0.6, 0.8, 0.6] } },
];
const known = new Set(components.map((part) => part.id));
const LIT = { intensity: 1, color: "#ffd166" }, UNLIT = { intensity: 0 };

/** The year's rules, and what the simple pictures need to show the same months. */
const model: SimulationModel = {
  ...controlRoomModel, id: "mount-coffee-control-room-lab",
  evaluate: (input): SimulationOutput => {
    const year = controlRoomModel.evaluate(input), q = year.quantities, plan = input.variables;
    const ready = { "slot-runner": "u3-runner", "slot-shaft": "u3-shaft", "slot-generator": "u3-generator" };
    const water = hydropowerModel.evaluate({ variables: { riverFlow: q.riverFlow, unitsOnline: 4, feederHospital: 0, homesBlocks: 0, shopsBlocks: 0, protectionLatched: 0 }, placements: { "unit-3": q.unitsReady === 4 ? ready : {} } });
    const states = Object.fromEntries(Object.entries(water.componentStates).filter(([id]) => known.has(id)));
    states["city-hospital"] = plan.hospital ? LIT : UNLIT; states["city-factory"] = plan.factory ? LIT : UNLIT;
    for (let k = 1; k <= 4; k++) { states[`city-homes-b${k}`] = k <= plan.homes ? LIT : UNLIT; states[`city-shops-b${k}`] = k <= plan.markets ? LIT : UNLIT; }
    const wire = (active: boolean, share: number) => ({ active, rate: active ? share : 0, direction: 1 as const });
    return {
      quantities: { ...water.quantities, ...q }, componentStates: states, explanation: year.explanation,
      flows: { ...water.flows, "power-line": wire(q.neededMW > 0, q.neededMW / 88), "feeder-hospital": wire(plan.hospital === 1, 1 / 12), "feeder-homes": wire(plan.homes > 0, plan.homes / 4), "feeder-shops": wire(plan.markets > 0, plan.markets / 12) },
    };
  },
};

const spec: HighFidelitySpec = {
  specVersion: HIGH_FIDELITY_SPEC_VERSION, environment: "DAYLIGHT", surfaces: old.surfaces, components,
  authoring: {
    learningObjective: "Explain, with worked numbers, how river flow and working machines limit the power a run-of-river station can give, and defend how that power is shared through the year.",
    whyInteractive: "Each choice changes what is possible months later, and the pupil says what will happen before it happens.",
    scene: "The Mount Coffee valley at evening: river, dam, machine hall and a city whose lights are the pupil's choices.",
    components: "Dam, gates, four pipes, four upright machines, switchyard, hospital, four neighbourhoods, four markets and a factory.",
    internalStructures: "The machine hall opens to show the four machines; one that has no water, or is out for repair, stands still.",
    variables: "Hospital, neighbourhoods, markets, factory, tanks of backup fuel, the repair of machine 3, the pupil's prediction, and optional working.",
    simulationRules: "Six turns of two months. 22 MW for each 107.5 cubic metres a second, up to four machines, nothing stored between seasons. A worn machine breaks in September unless it was repaired. Asking for more than there is stops everything: nothing is delivered, no fuel is burned, and the same months are planned again.",
    learnerControls: "Switches and steppers in the plan panel; the same places can be tapped in the valley.",
    visualConsequences: "River height, open gates, turning machines and city lights follow the plan; asking for too much makes the whole city dark.",
    guidedPath: "The year itself leads: share the power, predict, run two months, read what happened.",
    exploreMode: "The plan can be changed freely until the two months are run.",
    challenge: "Keep the hospital on all year and leave as few places dark as possible.",
    assessment: "Written questions that the teacher marks. The lab gives no mark.",
    evidence: "That the year was finished is a raw observation. The pupil's plans, stops, predictions and working are kept for the teacher to read, without a mark.",
    misconceptions: "High water behind the dam means much power; unused power can be kept for later; a repair always costs power.",
    accessibility: "Every choice is a labelled button; results are read out; nothing depends on colour or motion; the flat picture works without 3D.",
    deviceProfile: "Detailed valley for strong devices; simple 3D or a flat picture of the same year for weak ones.",
    offlineFallback: "Works without a connection after one visit. If the valley is not on the device, the simple picture shows the same year.",
  },
  assemblies: [], exploded: [], cutaways: [], layers: [], poseTransitions: [],
  motions: old.motions?.map((motion) => ({ ...motion, componentIds: motion.componentIds.filter((id) => !UNIT3_STACK.includes(id)) })),
  flows: old.flows.map((flow) => ({ ...flow, nodes: flow.nodes.map(({ traceable: _traceable, ...node }) => node) })),
  variables: [
    { id: "hospital", label: "Hospital", kind: "toggle", min: 0, max: 1, step: 1, initial: 1, learnerControlled: true },
    { id: "homes", label: "Neighbourhoods", kind: "discrete", min: 0, max: 4, step: 1, initial: 0, learnerControlled: true },
    { id: "markets", label: "Markets", kind: "discrete", min: 0, max: 4, step: 1, initial: 0, learnerControlled: true },
    { id: "factory", label: "Factory", kind: "toggle", min: 0, max: 1, step: 1, initial: 0, learnerControlled: true },
    { id: "fuel", label: "Tanks of fuel", kind: "discrete", min: 0, max: Math.min(FUEL_TANKS, MAX_TANKS_PER_TURN), step: 1, initial: 0, learnerControlled: true },
    { id: "repair", label: "Repair machine 3", kind: "toggle", min: 0, max: 1, step: 1, initial: 0, learnerControlled: true },
    { id: "prediction", label: "Will your plan cover the demand?", kind: "discrete", min: NOT_CHOSEN, max: PREDICTIONS.length, step: 1, initial: NOT_CHOSEN, learnerControlled: true },
    { id: "estimate", label: "Power worked out", unit: "MW", kind: "discrete", min: NO_WORKING, max: 9999, step: 0.1, initial: NO_WORKING, learnerControlled: true },
  ],
  validateVariables: planAllowed, simulation: model,
  turns: { count: PERIODS.length, overloadQuantityId: "overload", nextTurn: { ...NEXT_TURN, prediction: NOT_CHOSEN, estimate: NO_WORKING }, afterStop: { prediction: NOT_CHOSEN }, blocker: (variables) => variables.prediction === NOT_CHOSEN ? "predict_first" : null },
  camera: { ...old.camera, presets: old.camera.presets.filter((preset) => ["valley", "water-path", "grid-city"].includes(preset.id)).map((preset) => preset.id === "grid-city" ? { ...preset, frame: { componentIds: components.filter((part) => part.id.startsWith("city-")).map((part) => part.id) } } : preset) },
  guidedPath: [{ id: "year", prompt: "Run the station for one year.", cameraPresetId: "valley" }],
  modes: ["EXPLORE"],
  // In the simple and flat pictures a tap on a place switches it, as in the valley.
  componentAction: (id, variables) => {
    const block = /^city-(homes|shops)-b([1-4])$/.exec(id), place = id === "city-hospital" ? "hospital" : id === "city-factory" ? "factory" : block ? (block[1] === "homes" ? "homes" : "markets") : null;
    return place ? { type: "set-variable", ...tapPlace(place, block ? Number(block[2]) - 1 : 0, variables) } : null;
  },
  offline: { remoteAssets: [], maxPackageBytes: 96_000 },
};

const base: InteractiveLabDefinition<LabState> = {
  contractVersion: "interactive-lab-definition/2.0.0", id: LAB_ID, version: VERSION, title: "Mount Coffee Control Room", grade: 9, subject: "SCIENCE",
  summary: "Run the power station for one year. The river changes, one machine is worn, and the city needs light. You decide who gets it.",
  objectiveIds: [OBJECTIVE_ID], conceptIds: [CONCEPT_ID], releaseBinding: { releaseId: "fixture-unreleased", releaseIdentity: "fixture", activityId: LAB_ID, activityVersion: VERSION },
  provenance: { source: "Mount Coffee Control Room", reference: "docs/labs/mount-coffee-control-room/", author: "LiberiaLearn Interactive Lab Production Team" },
  reviewState: "DRAFT", approvalState: "PENDING", scene: hydropowerDefinition.scene, interactions: ["set-variable", "camera", "answer/check"],
  initialState: { ...hydropowerDefinition.initialState, mode: "EXPLORE" },
  validateAction: hydropowerDefinition.validateAction,
  transition: (state, action) => action.type === "reset" ? { ...base.initialState } : action.type === "mode" ? { ...state, mode: action.mode, lastFeedback: null } : state,
  checks: [{ id: "whole-year", prompt: "Run the station for a whole year.", objectiveId: OBJECTIVE_ID, conceptId: CONCEPT_ID, kind: "direct-manipulation", answer: { quantityId: "finished", value: 1 }, fidelity: { kind: "reach-target", quantityId: "finished", min: 1, max: 1 }, hints: ["Choose who gets power, say if it will be enough, then run the two months."] }],
  accessibility: { touch: true, keyboard: true, reducedMotion: true, offline: true, fallback: "FALLBACK_2D" },
};

export const controlRoomDefinition: InteractiveLabDefinition<LabState> = composeHighFidelity(base, spec);
