import { describe, expect, it } from "vitest";
import { liftingLeverDefinition as lab, LIFTING_LEVER_LAB_ID } from "@/lib/interactive-labs/v2/definitions/liftingLever";
import { BEAM_LENGTH } from "@/lib/interactive-labs/v2/definitions/liftingLeverModel";
import { buildOfflineManifest, validateHighFidelityDefinition } from "@/lib/interactive-labs/v2/fidelity/boundary";
import { deriveSimulation, initialFidelityState } from "@/lib/interactive-labs/v2/fidelity/engine";
import { transformPoint, type Vec3 } from "@/lib/interactive-labs/v2/fidelity/math";
import { easeDisplayState, isSettled } from "@/lib/interactive-labs/v2/fidelity/presentation";
import { buildRenderList, instructionalView } from "@/lib/interactive-labs/v2/fidelity/renderList";
import type { FidelityState } from "@/lib/interactive-labs/v2/fidelity/types";
import { acceptLabAction, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import type { LabAction, LabState } from "@/lib/interactive-labs/v2/types";
import { SHOWCASE_LAB_IDS } from "@/lib/student/showcaseLabs";

const spec = lab.fidelity!;
const PROFILES = ["HIGH", "STANDARD", "LOW", "FALLBACK_2D"] as const;
const set = (variables: Record<string, number>): LabAction[] => Object.entries(variables).map(([variableId, value]) => ({ type: "set-variable", variableId, value }));
const play = (actions: LabAction[], from = initializeLab(lab)): LabState => actions.reduce((state, action) => {
  const result = acceptLabAction(lab, state, action);
  if ("reason" in result) throw new Error(`${action.type}: ${result.reason}`);
  return result.state;
}, from);
const item = (state: LabState, id: string, shown?: FidelityState) => buildRenderList({ definition: lab, state, profile: "HIGH", displayFidelity: shown }).items.find((part) => part.id === id)!;
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe("lifting lever lab", () => {
  it("passes the authoring gate, is registered, and stays off the pupils' list until it is reviewed", () => {
    expect(validateHighFidelityDefinition(lab)).toEqual([]);
    expect(getInteractiveLabDefinition(LIFTING_LEVER_LAB_ID)).toBe(lab);
    expect([lab.reviewState, lab.approvalState]).toEqual(["DRAFT", "PENDING"]);
    expect(SHOWCASE_LAB_IDS as readonly string[]).not.toContain(LIFTING_LEVER_LAB_ID);
    expect(buildOfflineManifest(lab)).toMatchObject({ withinBudget: true, remoteAssets: [] });
  });
  it("can be solved with the controls a pupil has, and refuses each wrong design", () => {
    const checks: [string, Record<string, number>, Record<string, number>][] = [
      ["heavy-ring", { load: 240, pivot: 0.3, push: 400 }, { load: 240, pivot: 0.5, push: 400 }],
      ["high-lift", { load: 80, pivot: 1, push: 500 }, { load: 80, pivot: 0.5, push: 500 }],
      ["design-brief", { load: 160, pivot: 0.5, push: 330, pin: 1 }, { load: 160, pivot: 0.5, push: 360, pin: 0 }],
    ];
    for (const [checkId, right, wrong] of checks) {
      const done = (variables: Record<string, number>) => play([{ type: "mode", mode: "ASSESSMENT" }, ...set(variables), { type: "check", checkId, response: {} }]).completedChecks;
      expect(done(wrong)).not.toContain(checkId);
      expect(done(right)).toContain(checkId);
    }
  });
  it("starts no mode with a check already met", () => {
    for (const mode of ["GUIDED", "EXPLORE", "CHALLENGE", "ASSESSMENT"] as const) {
      const q = deriveSimulation(spec, play([{ type: "mode", mode }]).fidelity!).quantities;
      expect([q.heavyMet, q.highMet, q.designMet]).toEqual([0, 0, 0]);
    }
  });
  it("keeps the beam rigid and on its pivot in every frame of a lift", () => {
    const before = play(set({ pivot: 0.5, push: 0 })), after = play(set({ push: 500 }), before);
    let shown = before.fidelity!, frames = 0, last = Infinity;
    do {
      shown = easeDisplayState(spec, shown, after.fidelity!, 1 / 30, false);
      const beam = item(after, "beam", shown), left = transformPoint(beam.matrix, [-1, -1, 0]), right = transformPoint(beam.matrix, [1, -1, 0]);
      expect(apart(left, right)).toBeCloseTo(BEAM_LENGTH * 2, 6);
      // The pivot stays 0.5 m (one scene unit) from the ring's end, on the underside of the beam.
      const contact = left.map((v, axis) => v + (right[axis] - v) * 0.5 / BEAM_LENGTH) as Vec3, log = item(after, "pivot-log", shown).center;
      expect(contact[0]).toBeCloseTo(log[0], 6);
      expect(contact[1]).toBeCloseTo(log[1] + 0.14, 6);
      expect(right[1]).toBeLessThanOrEqual(last + 1e-9); last = right[1];
      frames++;
    } while (!isSettled(shown, after.fidelity!) && frames < 400);
    expect(frames).toBeGreaterThan(10);
    expect(frames).toBeLessThan(120);
  });
  it("goes straight to the end with reduced motion, and never stores the eased copy", () => {
    const before = play(set({ pivot: 0.5 })), after = play(set({ push: 500 }), before);
    const shown = easeDisplayState(spec, before.fidelity!, after.fidelity!, 1 / 60, true);
    expect(isSettled(shown, after.fidelity!)).toBe(true);
    expect(item(after, "beam", shown).matrix).toEqual(item(after, "beam").matrix);
    expect(after.fidelity).not.toHaveProperty("shown");
    expect(initialFidelityState(spec)).not.toHaveProperty("shown");
  });
  it("shows the lift: the ring leaves the ground by exactly the measured height", () => {
    const up = play(set({ pivot: 0.5, push: 500 })), down = play(set({ pivot: 0.5, push: 100 }));
    const lift = deriveSimulation(spec, up.fidelity!).quantities.lift;
    expect(item(down, "ring").center[1]).toBeCloseTo(-2.25, 6);
    expect(item(up, "ring").center[1] + 2.25).toBeCloseTo(lift * 2, 3);
  });
  it("teaches the same thing on every kind of device", () => {
    for (const variables of [{}, { pivot: 0.3, push: 700, load: 240 }, { pivot: 0.5, push: 330, pin: 1 }, { pivot: 1.5, push: 700, load: 80 }]) {
      const views = PROFILES.map((profile) => instructionalView(buildRenderList({ definition: lab, state: play(set(variables)), profile })));
      for (const view of views) expect(view).toEqual(views[0]);
    }
  });
  it("refuses, before release, a placed part that has no quantity, no component or no number", () => {
    const gate = (stateMotion: NonNullable<typeof spec.stateMotion>) => validateHighFidelityDefinition({ ...lab, fidelity: { ...spec, stateMotion } });
    expect(gate({ ...spec.stateMotion!, quantityIds: [...spec.stateMotion!.quantityIds, "colour"] })).toContain("state_motion_quantity_unknown:colour");
    expect(gate({ quantityIds: ["tilt"], place: () => ({ ghost: { position: [0, 0, 0] } }) })).toContain("state_motion_component_unknown:ghost");
    expect(gate({ quantityIds: ["tilt"], place: () => ({ beam: { position: [NaN, 0, 0] } }) })).toContain("state_motion_invalid:beam");
    // The lab reads tilt, so leaving it out of the list is caught too.
    expect(gate({ ...spec.stateMotion!, quantityIds: ["loadArm", "loadKg", "push", "ringPull"] })).toContain("state_motion_invalid:beam");
  });
  it("places a part only with three numbers in each vector and a size above zero, before release and on screen", () => {
    const placing = (beam: object) => ({ ...lab, fidelity: { ...spec, stateMotion: { quantityIds: ["tilt"], place: () => ({ beam }) } } }) as typeof lab;
    const drawn = (beam: object, profile: (typeof PROFILES)[number] = "HIGH") => buildRenderList({ definition: placing(beam), state: initializeLab(lab), profile }).items.find((part) => part.id === "beam")!;
    for (const beam of [{ scale: [0, 1, 1] }, { scale: [-1, 1, 1] }, { scale: [1, 1] }, { scale: [1, 1, 1, 1] }, { scale: [1, 1, 1001] }, { scale: [1, NaN, 1] }, { scale: [, 1, 1] }, { position: [0, 1] }, { position: [0, 0, -1001] }, { rotation: [0, Infinity, 0] }, { rotation: [] }]) {
      expect(validateHighFidelityDefinition(placing(beam)), JSON.stringify(beam)).toContain("state_motion_invalid:beam");
      for (const profile of PROFILES) expect(() => drawn(beam, profile), JSON.stringify(beam)).toThrow("state_motion_invalid");
    }
    const small = { position: [-2, -0.5, 0], rotation: [0, 0, -0.4], scale: [0.001, 1000, 1] };
    expect(validateHighFidelityDefinition(placing(small))).not.toContain("state_motion_invalid:beam");
    expect(drawn(small).center[0] - drawn({ ...small, position: [0, -0.5, 0] }).center[0]).toBeCloseTo(-2, 6);
  });
  it("adds nothing to a lab that places no parts", () => {
    const other = getInteractiveLabDefinition("fixture-simple-circuit")!, state = initializeLab(other).fidelity!;
    expect(easeDisplayState(other.fidelity!, state, state, 1 / 60, false)).not.toHaveProperty("shown");
  });
});
