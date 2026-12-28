// Review scenarios for the two human heart labs (see scenarios.ts). They add no curriculum or evidence authority.
import { HEART_G4_LAB_ID, HEART_G9_LAB_ID, HEART_LAB_VERSION } from "../definitions/heart";
import type { LabAction } from "../types";
import { LAB_REVIEW_SCENARIO_VERSION, type LabReviewScenario, type LabReviewScenarioSet } from "./scenarios";

const assessment: LabAction = { type: "mode", mode: "ASSESSMENT" };
const tap = (componentId: string, checkId: string): LabAction[] => [{ type: "inspect-component", componentId }, { type: "check", checkId, response: {} }];
const shared: LabReviewScenario[] = [
  { id: "overview", title: "The whole heart, beating", stage: "overview", actions: [{ type: "camera-preset", presetId: "front" }], motion: { frames: 8, intervalMs: 90 } },
  { id: "taken-apart", title: "Taken apart", stage: "exploded", actions: [{ type: "guided-step", index: 1 }], motion: { frames: 8, intervalMs: 90 } },
  { id: "cut-open", title: "Cut open: four rooms", stage: "cutaway", actions: [{ type: "guided-step", index: 2 }] },
  { id: "blood", title: "Blood moving through the open heart", stage: "process", actions: [{ type: "guided-step", index: 3 }], motion: { frames: 10, intervalMs: 80 } },
  { id: "part-picked", title: "Left lower room picked", stage: "guided", actions: [{ type: "guided-step", index: 1 }, { type: "inspect-component", componentId: "lv" }] },
  { id: "fast", title: "Heart rate 160", stage: "variable", actions: [{ type: "mode", mode: "EXPLORE" }, { type: "set-variable", variableId: "rate", value: 160 }], motion: { frames: 8, intervalMs: 60 } },
  { id: "back", title: "Seen from behind", stage: "guided", actions: [{ type: "mode", mode: "EXPLORE" }, { type: "camera-preset", presetId: "back" }] },
];

export const HEART_G9_REVIEW_SCENARIOS: LabReviewScenarioSet = {
  scenarioVersion: LAB_REVIEW_SCENARIO_VERSION, labId: HEART_G9_LAB_ID, labVersion: HEART_LAB_VERSION,
  scenarios: [
    ...shared,
    { id: "challenge-met", title: "Challenge: 150 beats, 10.5 litres", stage: "challenge", actions: [{ type: "mode", mode: "CHALLENGE" }, { type: "set-variable", variableId: "rate", value: 150 }] },
    { id: "all-checks", title: "All four checks passed", stage: "assessment", actions: [
      assessment, ...tap("lv", "whole-body-pump"), ...tap("mit", "no-way-back"),
      ...["svc", "ra", "tri", "rv", "pul", "pa"].map((nodeId): LabAction => ({ type: "trace-node", flowId: "poor", nodeId })), { type: "check", checkId: "body-to-lungs", response: {} },
      { type: "set-variable", variableId: "rate", value: 150 }, { type: "check", checkId: "ten-litres", response: {} },
    ], expectCompletedChecks: ["whole-body-pump", "no-way-back", "body-to-lungs", "ten-litres"] },
  ],
};
export const HEART_G4_REVIEW_SCENARIOS: LabReviewScenarioSet = {
  scenarioVersion: LAB_REVIEW_SCENARIO_VERSION, labId: HEART_G4_LAB_ID, labVersion: HEART_LAB_VERSION,
  scenarios: [...shared, { id: "challenge-met", title: "Challenge: a running heart, 150 beats", stage: "challenge", actions: [{ type: "mode", mode: "CHALLENGE" }, { type: "set-variable", variableId: "rate", value: 150 }] }, { id: "all-checks", title: "Both checks passed", stage: "assessment", actions: [assessment, ...tap("lv", "whole-body"), ...tap("la", "from-lungs")], expectCompletedChecks: ["whole-body", "from-lungs"] }],
};
