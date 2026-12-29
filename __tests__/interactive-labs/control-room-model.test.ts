// Mount Coffee Control Room: the year, its rules, and what may be saved. Numbers come from the sample the owner approved.
import { describe, expect, it } from "vitest";
import { deriveSimulation, initialFidelityState, isValidFidelityState, transitionFidelity, validateFidelityAction } from "@/lib/interactive-labs/v2/fidelity/engine";
import type { FidelityAction, FidelityState, HighFidelitySpec, VariableDefinition } from "@/lib/interactive-labs/v2/fidelity/types";
import { asksTooMuch, controlRoomModel, NEXT_TURN, planAllowed, stopReport, yearReport } from "@/lib/interactive-labs/v2/definitions/controlRoomModel";

const variable = (id: string, max: number, initial = 0): VariableDefinition => ({ id, label: id, kind: "discrete", min: 0, max, step: 1, initial, learnerControlled: true });
const spec = {
  variables: [variable("hospital", 1, 1), variable("homes", 4), variable("markets", 4), variable("factory", 1), variable("fuel", 4), variable("repair", 1)],
  simulation: controlRoomModel, validateVariables: planAllowed, turns: { count: 6, overloadQuantityId: "overload", nextTurn: NEXT_TURN, afterStop: {} },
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
  it("goes dark when the plan asks too much, keeps that plan, and stays in the same months", () => {
    const state = turn(start(), { homes: 4, markets: 4, factory: 1 });
    expect(state.turns).toEqual({ played: [], stops: 1, stopped: [{ turn: 0, plan: { hospital: 1, homes: 4, markets: 4, factory: 1, fuel: 0, repair: 0 } }] }); expect(state.variables.homes).toBe(4); expect(now(state)).toMatchObject({ turn: 0, neededMW: 80, availableMW: 62, overload: 1 });
  });
  it("shows a stop as nothing delivered to anybody, the hospital too, and keeps it apart from the finished months", () => {
    let state = turn(start(), { homes: 4, markets: 4, factory: 1 }); state = turn(state, { homes: 4, markets: 2, factory: 0 });
    expect(stopReport(state.turns!.played, state.turns!.stopped)).toEqual([expect.objectContaining({ turn: 0, months: "May and June", asked: { hospital: true, homes: 4, markets: 4, factory: true }, neededMW: 80, availableMW: 62, tripped: true, deliveredMW: 0, notServedMW: 80, served: { hospital: false, homes: 0, markets: 0, factory: false } })]);
    expect(yearReport(state.turns!.played)).toEqual([expect.objectContaining({ asked: { hospital: true, homes: 4, markets: 2, factory: false }, served: { hospital: true, homes: 4, markets: 2, factory: false }, tripped: false, neededMW: 60, deliveredMW: 60, notServedMW: 0, leftOffMW: 20 })]);
    // A finished turn that left the hospital off on purpose is not a stop.
    state = turn(state, { hospital: 0, homes: 1 });
    expect(yearReport(state.turns!.played)[1]).toMatchObject({ tripped: false, served: { hospital: false }, deliveredMW: 20, leftOffMW: 60 });
  });
  it("burns no fuel and repairs nothing in months that never ran", () => {
    const state = turn(start(), { homes: 4, markets: 4, factory: 1, fuel: 4, repair: 1 }); expect(state.turns!.stops).toBe(1);
    expect(now(state)).toMatchObject({ fuelLeft: 8, machine3Worn: 1 });
    expect(stopReport(state.turns!.played, state.turns!.stopped)[0]).toMatchObject({ planned: { fuel: 4, repair: true }, fuelBurned: 0, repairMade: false });
  });
  it("runs a plan that asks for exactly what there is, and stops on any more", () => {
    expect([asksTooMuch(66, 66), asksTooMuch(66, 22 * 3), asksTooMuch(66.01, 66), asksTooMuch(10.05, 22 * 49 / 107.5)]).toEqual([false, false, true, true]);
  });
  it("stops in the dry season when the fuel is gone, although the number on screen is rounded", () => {
    let state = turn(turn(start(), { fuel: 4, repair: 1 }), { fuel: 4 }); for (let t = 2; t < 4; t++) state = act(state, { type: "finish-turn" });
    state = turn(state, { homes: 1 }); expect(state.turns).toMatchObject({ stops: 1, stopped: [{ turn: 4 }] }); expect(state.turns!.played).toHaveLength(4);
    state = turn(state, { homes: 0, markets: 1 }); expect(yearReport(state.turns!.played)[4]).toMatchObject({ neededMW: 8, deliveredMW: 8 });
  });
  it("lets the repair in May cost no power, because three machines can still use the whole river", () => {
    const state = turn(start(), { homes: 4, markets: 2, repair: 1 });
    expect(yearReport(state.turns!.played)[0]).toMatchObject({ availableMW: 62, planned: { fuel: 0, repair: true }, repairMade: true }); expect(now(state)).toMatchObject({ machine3Worn: 0, machine3Broken: 0, unitsReady: 4 }); expect(state.variables).toMatchObject({ repair: 0, homes: 4 });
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
    const over = { hospital: 1, homes: 4, markets: 4, factory: 1, fuel: 0, repair: 0 }, stop = (turnNumber: number, plan: Record<string, number> = over) => ({ turn: turnNumber, plan });
    const stops = (list: unknown[], count = list.length) => bad((s) => { (s.turns as { stopped: unknown }).stopped = list; s.turns!.stops = count; });
    expect(stops([stop(0)])).toBe(true); // 80 MW asked, 62 available
    expect(stops([stop(2)])).toBe(true); // three machines, 66 MW
    expect(stops([stop(1)])).toBe(false); // 88 MW was enough, so this never stopped
    expect(stops([stop(3)])).toBe(false); // those months have not come yet
    expect(stops([stop(2), stop(0)])).toBe(false); // out of order
    expect(stops([stop(0)], 2)).toBe(false); expect(stops([], 1)).toBe(false); // a count without the plans
    expect(stops([stop(0, { ...over, fuel: 9 })])).toBe(false); expect(stops([{ plan: over }])).toBe(false); expect(stops([null])).toBe(false);
    expect(bad((s) => { delete (s.turns as { stopped?: unknown }).stopped; })).toBe(false);
    expect(bad((s) => { s.turns!.played = Array(7).fill(s.turns!.played[0]); })).toBe(false);
    expect(bad((s) => { delete s.turns; })).toBe(false);
  });
  it("keeps the latest twenty stops and still counts them all, and such a year opens again", () => {
    let state = turn(start(), { homes: 4, markets: 4, factory: 1 }); for (let k = 0; k < 24; k++) state = act(state, { type: "finish-turn" });
    expect(state.turns!.stops).toBe(25); expect(state.turns!.stopped).toHaveLength(20);
    const saved = JSON.parse(JSON.stringify(state)); expect(isValidFidelityState(spec, saved)).toBe(true);
    saved.turns.stops = 19; expect(isValidFidelityState(spec, saved)).toBe(false);
  });
  it("does not let a lab without turns hold any", () => {
    const plain = { ...spec, turns: undefined } as HighFidelitySpec, state = initialFidelityState(plain); expect(state.turns).toBeUndefined();
    expect(validateFidelityAction(plain, state, { type: "finish-turn" })).toEqual({ ok: false, reason: "turns_undeclared" });
    expect(isValidFidelityState(plain, { ...state, turns: { played: [], stops: 0, stopped: [] } })).toBe(false);
  });
});
