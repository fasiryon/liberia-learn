// Review scenarios for the lifting lever lab (see scenarios.ts). They add no curriculum or evidence authority.
import { LIFTING_LEVER_LAB_ID, LIFTING_LEVER_VERSION } from "../definitions/liftingLever";
import type { LabAction } from "../types";
import { LAB_REVIEW_SCENARIO_VERSION, type LabReviewScenarioSet } from "./scenarios";

const explore: LabAction = { type: "mode", mode: "EXPLORE" };
const set = (variables: Record<string, number>): LabAction[] => Object.entries(variables).map(([variableId, value]) => ({ type: "set-variable", variableId, value }));
const check = (checkId: string): LabAction => ({ type: "check", checkId, response: {} });

export const LIFTING_LEVER_REVIEW_SCENARIOS: LabReviewScenarioSet = {
  scenarioVersion: LAB_REVIEW_SCENARIO_VERSION, labId: LIFTING_LEVER_LAB_ID, labVersion: LIFTING_LEVER_VERSION,
  scenarios: [
    { id: "overview", title: "At rest: the ring is down", stage: "overview", actions: [{ type: "camera-preset", presetId: "whole" }] },
    { id: "too-little", title: "700 N is not enough here", stage: "guided", actions: set({ push: 700 }) },
    { id: "raised", title: "Pivot close, ring up", stage: "variable", actions: [explore, ...set({ pivot: 0.5, push: 500 })], motion: { frames: 10, intervalMs: 80 } },
    { id: "steel-pin", title: "On the greased steel pin", stage: "variable", actions: [explore, ...set({ pivot: 0.5, push: 330, pin: 1 }), { type: "camera-preset", presetId: "pivot-close" }] },
    { id: "heaviest", title: "240 kg, pivot at 30 cm", stage: "variable", actions: [explore, ...set({ load: 240, pivot: 0.3, push: 400 }), { type: "camera-preset", presetId: "ring-close" }] },
    { id: "challenge-met", title: "Design brief met", stage: "challenge", actions: [{ type: "mode", mode: "CHALLENGE" }, ...set({ pivot: 0.5, push: 330, pin: 1 })] },
    { id: "all-checks", title: "All three checks passed", stage: "assessment", actions: [
      { type: "mode", mode: "ASSESSMENT" }, ...set({ load: 240, pivot: 0.3, push: 400 }), check("heavy-ring"),
      ...set({ load: 80, pivot: 1, push: 500 }), check("high-lift"), ...set({ load: 160, pivot: 0.5, push: 330, pin: 1 }), check("design-brief"),
    ], expectCompletedChecks: ["heavy-ring", "high-lift", "design-brief"] },
  ],
};
