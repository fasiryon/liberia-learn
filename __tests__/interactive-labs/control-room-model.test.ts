// Mount Coffee Control Room: the year, its rules, and what may be saved. Numbers come from the sample the owner approved.
import { describe, expect, it } from "vitest";
import { deriveSimulation, initialFidelityState, isValidFidelityState, transitionFidelity, validateFidelityAction } from "@/lib/interactive-labs/v2/fidelity/engine";
import type { FidelityAction, FidelityState, HighFidelitySpec, VariableDefinition } from "@/lib/interactive-labs/v2/fidelity/types";
import { controlRoomModel, NEXT_TURN, planAllowed, yearReport } from "@/lib/interactive-labs/v2/definitions/controlRoomModel";

const variable = (id: string, max: number, initial = 0): VariableDefinition => ({ id, label: id, kind: "discrete", min: 0, max, step: 1, initial, learnerControlled: true });
const spec = {
  variables: [variable("hospital", 1, 1), variable("homes", 4), variable("markets", 4), variable("factory", 1), variable("fuel", 4), variable("repair", 1)],
  simulation: controlRoomModel, validateVariables: planAllowed, turns: { count: 6, overloadQuantityId: "overload", nextTurn: NEXT_TURN },
  exploded: [], layers: [], assemblies: [], flows: [], components: [], cutaways: [], poseTransitions: [], guidedPath: [], camera: { defaultPresetId: "valley", presets: [{ id: "valley" }] },
} as unknown as HighFidelitySpec;
const act = (state: FidelityState, action: FidelityAction) => { const verdict = validateFidelityAction(spec, state, action); if ("reason" in verdict) throw new Error(verdict.reason); return transitionFidelity(spec, state, action); };
const turn = (state: FidelityState, plan: Record<string, number>) => act(act(state, { type: "set-variables", values: plan }), { type: "finish-turn" });
const now = (state: FidelityState) => deriveSimulation(spec, state).quantities;
const start = () => initialFidelityState(spec);

describe("a year at Mount Coffee", () => {
  it("gives the river's power for each two months: 62, 88, 88, 36, 10 and 10 MW", () => {
    let state = start(); const power: number[] = [];
    for (let t = 0; t < 6; t++) { power.push(now({ ...state, variables: { ...state.variables, repair: 0 } }).riverMW); state = turn(state, { homes: 0, repair: t === 0 ? 1 : 0 }); }
    expect(power).toEqual([62, 88, 88, 36, 10, 10]); expect(now(state).finished).toBe(1);
  });
  it("goes dark when the plan asks too much, counts it, and stays in the same months with the same plan", () => {
    const state = turn(start(), { homes: 4, markets: 4, factory: 1 });
    expect(state.turns).toEqual({ played: [], stops: 1 }); expect(state.variables.homes).toBe(4); expect(now(state)).toMatchObject({ turn: 0, neededMW: 80, availableMW: 62, overload: 1 });
  });
  it("lets the repair in May cost no power, because three machines can still use the whole river", () => {
    const state = turn(start(), { homes: 4, markets: 2, repair: 1 });
    expect(yearReport(state.turns!.played)[0]).toMatchObject({ availableMW: 62, repaired: true }); expect(now(state)).toMatchObject({ machine3Worn: 0, machine3Broken: 0, unitsReady: 4 }); expect(state.variables).toMatchObject({ repair: 0, homes: 4 });
  });
  it("breaks the worn machine in September without a repair, takes four tanks, and gives it back in January", () => {
    let state = turn(turn(start(), { homes: 4, markets: 2 }), { homes: 4, markets: 4, factory: 1 });
    expect(now(state)).toMatchObject({ turn: 2, machine3Broken: 1, fuelLeft: 4, fuelLost: 4, riverMW: 66, unitsReady: 3 });
    state = turn(state, { homes: 4, markets: 3, factory: 0 }); expect(now(state).machine3Broken).toBe(1);
    state = turn(state, { homes: 2, markets: 2 }); expect(now(state)).toMatchObject({ turn: 4, machine3Broken: 0, fuelLeft: 4 });
  });
  it("takes only the fuel that is left when the machine breaks", () => {
    const state = turn(turn(start(), { fuel: 4 }), { fuel: 3 }); expect(now(state)).toMatchObject({ fuelLeft: 0, fuelLost: 1 });
  });
  it("refuses fuel that is not there, a repair that is not needed, and any change after the year", () => {
    let state = turn(start(), { repair: 1, fuel: 4 }); expect(validateFidelityAction(spec, state, { type: "set-variable", variableId: "repair", value: 1 })).toEqual({ ok: false, reason: "machine_not_worn" });
    state = turn(state, { fuel: 4 }); expect(validateFidelityAction(spec, state, { type: "set-variable", variableId: "fuel", value: 1 })).toEqual({ ok: false, reason: "fuel_not_left" });
    for (let t = 2; t < 6; t++) state = act(state, { type: "finish-turn" });
    expect(now(state).finished).toBe(1);
    for (const action of [{ type: "finish-turn" }, { type: "set-variable", variableId: "homes", value: 1 }] as FidelityAction[]) expect(validateFidelityAction(spec, state, action)).toEqual({ ok: false, reason: "turns_finished" });
    expect(isValidFidelityState(spec, JSON.parse(JSON.stringify(state)))).toBe(true);
  });
  it("does not open a saved year that these rules could not have given", () => {
    const good = turn(turn(start(), { homes: 4, markets: 2 }), { homes: 4, markets: 4, factory: 1 }), bad = (change: (state: FidelityState) => void) => { const copy = JSON.parse(JSON.stringify(good)) as FidelityState; change(copy); return isValidFidelityState(spec, copy); };
    expect(bad(() => undefined)).toBe(true);
    expect(bad((s) => { s.turns!.played[0].factory = 1; })).toBe(false); // more than the river gave
    expect(bad((s) => { s.turns!.played[0].fuel = 5; })).toBe(false);
    expect(bad((s) => { s.turns!.played[0].repair = 1; s.turns!.played[1].repair = 1; })).toBe(false); // repaired twice
    expect(bad((s) => { delete s.turns!.played[0].homes; })).toBe(false);
    expect(bad((s) => { s.turns!.played[0].extra = 1; })).toBe(false);
    expect(bad((s) => { s.turns!.stops = -1; })).toBe(false);
    expect(bad((s) => { s.turns!.played = Array(7).fill(s.turns!.played[0]); })).toBe(false);
    expect(bad((s) => { delete s.turns; })).toBe(false);
  });
  it("does not let a lab without turns hold any", () => {
    const plain = { ...spec, turns: undefined } as HighFidelitySpec, state = initialFidelityState(plain); expect(state.turns).toBeUndefined();
    expect(validateFidelityAction(plain, state, { type: "finish-turn" })).toEqual({ ok: false, reason: "turns_undeclared" });
    expect(isValidFidelityState(plain, { ...state, turns: { played: [], stops: 0 } })).toBe(false);
  });
});
