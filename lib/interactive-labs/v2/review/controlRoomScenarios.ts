// Review states of the Mount Coffee Control Room (2.0.0): the year at its telling moments. Every one is played through the real rules.
import type { LabAction } from "../types";
import { LAB_REVIEW_SCENARIO_VERSION, type LabReviewScenarioSet } from "./scenarios";

const set = (variableId: string, value: number): LabAction => ({ type: "set-variable", variableId, value });
const share = (hospital: number, homes: number, markets: number, factory: number): LabAction[] => [set("hospital", hospital), set("homes", homes), set("markets", markets), set("factory", factory)];
const run: LabAction[] = [set("prediction", 1), { type: "finish-turn" }];
/** May to October with a repair in May; nothing asks for more than the river gives. */
const RAINS: LabAction[] = [set("repair", 1), ...share(1, 4, 2, 0), ...run, ...share(1, 4, 4, 1), ...run, ...run];
const YEAR: LabAction[] = [...RAINS, ...share(1, 2, 1, 0), ...run, ...share(1, 0, 1, 0), set("fuel", 1), ...run, set("fuel", 1), ...run];
const motion = { frames: 10, intervalMs: 90 };

export const CONTROL_ROOM_REVIEW_SCENARIOS: LabReviewScenarioSet = {
  scenarioVersion: LAB_REVIEW_SCENARIO_VERSION, labId: "mount-coffee-hydropower", labVersion: "2.0.0",
  scenarios: [
    { id: "year-start", title: "May: only the hospital has power", stage: "overview", actions: [] },
    { id: "year-homes-on", title: "May: homes and markets switched on", stage: "guided", actions: share(1, 4, 2, 0), motion },
    { id: "year-stopped", title: "May: too much was asked, the station stopped, the same months again", stage: "fault", actions: [...share(1, 4, 4, 1), ...run], motion },
    { id: "year-high-river", title: "July: the river is high and everyone has power", stage: "process", actions: [set("repair", 1), ...share(1, 4, 2, 0), ...run, ...share(1, 4, 4, 1)] },
    { id: "year-machine-broken", title: "September: machine 3 broke, because it was not repaired", stage: "fault", actions: [...run, ...run] },
    { id: "year-low-river", title: "January: keep the hospital on while the river is at its lowest", stage: "challenge", actions: [...RAINS, ...share(1, 2, 1, 0), ...run, ...share(1, 0, 1, 0)] },
    { id: "year-backup-fuel", title: "January: two tanks of fuel keep one more place on", stage: "variable", actions: [...RAINS, ...share(1, 0, 2, 0), ...run, set("fuel", 2)] },
    { id: "year-finished", title: "The whole year is finished", stage: "assessment", actions: [...YEAR, { type: "check", checkId: "whole-year", response: {} }], expectCompletedChecks: ["whole-year"] },
  ],
};
