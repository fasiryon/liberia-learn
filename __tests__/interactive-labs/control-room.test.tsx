// @vitest-environment jsdom
// The Control Room in the real player: a whole year by keyboard-reachable buttons, honest results, and every way down to a lighter picture.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptLabAction, initializeLab, restoreSession } from "@/lib/interactive-labs/v2/kernel";
import { controlRoomDefinition as lab } from "@/lib/interactive-labs/v2/definitions/controlRoom";
import { hydropowerDefinition } from "@/lib/interactive-labs/v2/definitions/hydropower";
import { LAB_WALKTHROUGHS } from "@/lib/interactive-labs/v2/review/walkthroughs";
import type { OwnLabParts } from "@/lib/interactive-labs/v2/ownParts";
import type { LabAction, LabState } from "@/lib/interactive-labs/v2/types";

const scene = vi.hoisted(() => ({ props: null as null | Record<string, any>, fail: false }));
vi.mock("@/components/interactive-labs/v2/controlRoom/ValleyScene", () => ({ ValleyScene: (props: Record<string, unknown>) => { if (scene.fail) throw new Error("file_missing"); scene.props = props; return <div data-testid="valley" />; } }));
vi.mock("@/components/interactive-labs/v2/WebGLScene", () => ({ WebGLScene: ({ state }: { state: LabState }) => <div data-testid="simple">{JSON.stringify(state.fidelity!.variables)}</div> }));
import { LabPlayer } from "@/components/interactive-labs/v2/LabPlayer";
import { controlRoomParts } from "@/components/interactive-labs/v2/controlRoom/ControlRoom";
import { floodNumbers, SOLAR_CARD } from "@/components/interactive-labs/v2/controlRoom/year";

let host: HTMLDivElement, root: Root | null = null;
const render = (node: React.ReactNode) => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); act(() => root!.render(node)); };
const cleanup = () => { if (root) act(() => root!.unmount()); root = null; host?.remove(); };
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)], nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent ?? "";
const maybe = (name: string) => all("button").find((el) => nameOf(el) === name) as HTMLButtonElement | undefined;
const button = (name: string) => { const found = maybe(name); if (!found) throw new Error(`no button "${name}" among: ${all("button").map(nameOf).join(", ")}`); return found; };
const press = (name: string, times = 1) => { for (let i = 0; i < times; i++) act(() => button(name).click()); };
const type = (value: string) => { const field = host.querySelector("input")!; act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); }); };
const simple = () => vi.waitFor(async () => { await act(async () => { await new Promise((done) => setTimeout(done, 10)); }); const el = host.querySelector("[data-testid=simple]"); if (!el) throw new Error("no simple picture"); return JSON.parse(el.textContent!); }, 5000);
const panel = () => document.getElementById("lab-controls")!.textContent!;
let state: LabState, actions: LabAction[];
const open = (own: OwnLabParts = controlRoomParts, props: Partial<React.ComponentProps<typeof LabPlayer>> = {}) => {
  actions = [];
  return render(<LabPlayer definition={lab} own={own} internalPreview override="FALLBACK_2D" onStateChange={(next) => { state = next; }} onAction={(action) => { actions.push(action); }} {...props} />);
};
const run = (months: string, prediction = "Yes, enough") => { press(prediction); press(`Run ${months}`); };
const YEAR = ["May and June", "July and August", "September and October", "November and December", "January and February", "March and April"];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  scene.props = null; scene.fail = false; window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: /reduce/.test(query) || /1024/.test(query), addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("WebGLRenderingContext", class {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the Control Room", () => {
  it("opens on the plan, says what is made up, and never shows the available power before the months have run", () => {
    open();
    expect(host.textContent).toContain("needs, the fuel and the worn machine are made up");
    press("More neighbourhoods", 4); press("More markets", 2);
    expect(panel()).toContain("Your city asks for 60 MW.");
    press("Yes, enough"); press("Run May and June");
    expect(panel()).toContain("The station could give 62 MW"); expect(panel()).toContain("You said it would be enough, and it was enough.");
  });
  it("asks for a prediction, takes 'not sure', and lets the plan change after it", () => {
    open();
    const go = () => button("Run May and June");
    expect(go().disabled).toBe(true); press("Not sure"); expect(go().disabled).toBe(false);
    press("More markets"); expect(go().disabled).toBe(false); press("Run May and June");
    expect(panel()).toContain("You were not sure: it was enough.");
  });
  it("does not hold a pupil back for missing or wrong working, and keeps what was written", () => {
    open(); run(YEAR[0]); press(`Go to ${YEAR[1]}`);
    type("12,5");
    run(YEAR[1]); expect(panel()).toContain("about 88 MW from the river. You wrote 12.5 MW.");
    expect(state.fidelity!.turns!.played[1].estimate).toBe(12.5); expect(state.fidelity!.turns!.played[0].estimate).toBe(-1); expect(state.fidelity!.variables.estimate).toBe(-1);
  });
  it("shows a stop as darkness for everybody, keeps the plan, and asks again what the pupil expects", () => {
    open(); press("More neighbourhoods", 4); press("More markets", 4); press("Factory"); run(YEAR[0]);
    const alert = host.querySelector("[role=alert]")!.textContent; expect(alert).toContain("asked for 80 MW and the station could give 62 MW"); expect(alert).toContain("not even the hospital");
    expect(document.activeElement?.textContent).toBe("May and June");
    press("Change the plan"); expect(button("Run May and June").disabled).toBe(true);
    expect(button("Factory").getAttribute("aria-pressed")).toBe("true");
    expect(state.fidelity!.turns!).toMatchObject({ played: [], stops: 1 });
  });
  it("plays a whole year, notes once that it was finished, and keeps stops out of the finished months", () => {
    open(); press("More neighbourhoods", 4); press("More markets", 4); press("Factory"); run(YEAR[0], "No, too little"); press("Change the plan"); press("Factory"); press("Fewer neighbourhoods", 4); press("Fewer markets", 3);
    YEAR.forEach((months, i) => { run(months); press(i === 5 ? "See your year" : `Go to ${YEAR[i + 1]}`); });
    expect(state.completedChecks).toEqual(["whole-year"]); expect(actions.filter((action) => action.type === "check")).toHaveLength(1);
    const [lights, power, stops] = all("table") as HTMLTableElement[];
    expect(lights.rows).toHaveLength(5); expect(power.rows).toHaveLength(7);
    expect(stops.rows[1].textContent).toBe("May, Jun80620too little");
    expect(document.body.textContent).toContain("The lab does not give a mark."); expect(document.body.textContent).not.toMatch(/\bscore\b|\bpoints\b/i);
    // What a written answer needs stays in the report: the flood months in numbers, and the made-up solar card.
    expect(panel()).toContain("brought 557 m³ of water a second. 4 machines were ready. One machine can use 107.5 m³ a second, so together they used 430. 127 m³ a second went past them.");
    expect(panel()).toContain(SOLAR_CARD); expect(SOLAR_CARD).toContain("These are assumptions for this exercise.");
    const plan = state.fidelity!.turns!.played[1];
    expect(floodNumbers([plan, { ...plan, repair: 1 }])).toContain("3 machines were ready"); expect(floodNumbers([plan, { ...plan, repair: 1 }])).toContain("they used 322.5. 234.5 m³"); expect(floodNumbers([plan])).toBeNull();
    const again = initializeLab(lab); let kept = again; for (const action of actions) { const result = acceptLabAction(lab, kept, action); if ("reason" in result) throw new Error(result.reason); kept = result.state; }
    expect(kept).toEqual(state); // the server, given the same actions, reaches the same year
    expect(restoreSession({ labId: lab.id, labVersion: lab.version, state: JSON.parse(JSON.stringify(state)), completedChecks: state.completedChecks }, lab)).not.toBeNull();
  });
  it("can be played by every step of its keyboard walkthrough", () => {
    open();
    for (const step of LAB_WALKTHROUGHS[lab.id].steps) {
      if ("press" in step) press(step.press, step.repeat ?? 1);
      else if ("expectStatus" in step) expect(all("[role=status], [role=alert]").map((el) => el.textContent).join(" | ")).toContain(step.expectStatus);
    }
    expect(host.textContent).toContain("Your year in the control room"); expect(state.fidelity!.turns).toMatchObject({ stops: 1 });
  });
  it("opens a saved year where it was left", () => {
    open(); run(YEAR[0]); const saved = structuredClone(state); cleanup(); open(controlRoomParts, { initialState: saved });
    expect(host.querySelector("h2")!.textContent).toBe(YEAR[1]);
  });
  it("tells the news of the broken machine and of its return", () => {
    open(); run(YEAR[0]); press(`Go to ${YEAR[1]}`); run(YEAR[1]); press(`Go to ${YEAR[2]}`);
    expect(panel()).toContain("Machine 3 has broken down"); expect(panel()).toContain("3 machines can run"); expect(maybe("Repair machine 3")).toBeUndefined();
  });
  it("names every control, and has no heading or button without words", () => {
    open(); for (const one of all("button, input, select")) expect(nameOf(one) || host.querySelector(`label[for="${one.id}"]`)?.textContent).toMatch(/\w/);
    expect(all("h1")).toHaveLength(1);
  });
});

describe("its own scene (RX-010)", () => {
  const detailed = async () => { open(controlRoomParts, { override: "HIGH" }); await vi.waitFor(async () => { await act(async () => { await new Promise((done) => setTimeout(done, 10)); }); expect(scene.props).not.toBeNull(); }, 5000); };
  it("gets the state and ordinary actions only", async () => {
    await detailed(); expect(Object.keys(scene.props!).sort()).toEqual(["dispatch", "onDowngrade", "onReady", "profile", "reducedMotion", "state"]);
    act(() => scene.props!.dispatch({ type: "set-variable", variableId: "homes", value: 9 })); expect(state.fidelity!.variables.homes).toBe(0);
    act(() => scene.props!.dispatch({ type: "set-variable", variableId: "homes", value: 2 })); expect(state.fidelity!.variables.homes).toBe(2);
  });
  it("steps down to the simple picture with the same year when it cannot start", async () => {
    await detailed(); run(YEAR[0]); press(`Go to ${YEAR[1]}`); press("More markets", 3);
    act(() => scene.props!.onDowngrade("creation"));
    expect(await simple()).toMatchObject({ markets: 3 }); expect(state.fidelity!.turns!.played).toHaveLength(1); expect(panel()).toContain(YEAR[1]);
  });
  it("steps down in the same way when its file cannot be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); scene.fail = true; open(controlRoomParts, { override: "HIGH" });
    await simple(); press("More markets"); expect(state.fidelity!.variables.markets).toBe(1);
  });
  it("shows the shared pictures the months just played, and darkness after a stop, without changing the year", async () => {
    open(controlRoomParts, { override: "LOW" });
    press("More tanks of fuel", 2); run(YEAR[0]); expect((await simple()).fuel).toBe(2); expect(state.fidelity!.variables.fuel).toBe(0); press(`Go to ${YEAR[1]}`); expect((await simple()).fuel).toBe(0);
    press("More neighbourhoods", 4); press("More markets", 4); press("Factory"); press("Repair machine 3"); run(YEAR[1]);
    expect(await simple()).toMatchObject({ hospital: 0, homes: 0, markets: 0, factory: 0 }); expect(state.fidelity!.variables).toMatchObject({ hospital: 1, homes: 4 });
  });
  it("asks only for pictures that are in its list, and carries none that nobody asks for", () => {
    const dir = path.join(process.cwd(), "components/interactive-labs/v2/controlRoom"), source = readFileSync(path.join(dir, "valley.ts"), "utf8"), list = readFileSync(path.join(dir, "images.ts"), "utf8");
    const asked = new Set([...[...source.matchAll(/\bpbr\("(\w+)"/g)].flatMap(([, name]) => ["c", "n", "r"].map((kind) => `${name}_${kind}`)), ...[...source.matchAll(/\btx\("(\w+)"/g)].map(([, name]) => name), "sky_wet", "sky_dry"]);
    const files = readdirSync(path.join(dir, "images")).map((file) => file.replace(".webp", "")), named = [...list.matchAll(/^  (\w+): address/gm)].map(([, name]) => name);
    expect(named.sort()).toEqual([...files].sort()); expect([...asked].filter((name) => !files.includes(name))).toEqual([]);
    expect(files.filter((name) => !asked.has(name) && !source.includes(name))).toEqual([]);
  });
});

describe("version 2.0.0 of the same lab", () => {
  it("keeps the id, and never opens work saved in 1.1.0 as its own", () => {
    expect([lab.id, lab.version, lab.grade]).toEqual([hydropowerDefinition.id, "2.0.0", 9]); expect(lab.approvalState).toBe("PENDING");
    expect(restoreSession({ labId: lab.id, labVersion: "1.1.0", state: hydropowerDefinition.initialState, completedChecks: [] }, lab)).toBeNull();
  });
  it("switches a place when it is tapped in the simple or flat picture", () => {
    const tap = lab.fidelity!.componentAction!, plan = { hospital: 1, homes: 2, markets: 0, factory: 0 };
    expect([tap("city-hospital", plan), tap("city-factory", plan), tap("city-homes-b4", plan), tap("city-homes-b1", plan), tap("city-shops-b1", plan), tap("dam-wall", plan)]).toEqual([
      { type: "set-variable", variableId: "hospital", value: 0 }, { type: "set-variable", variableId: "factory", value: 1 }, { type: "set-variable", variableId: "homes", value: 4 }, { type: "set-variable", variableId: "homes", value: 0 }, { type: "set-variable", variableId: "markets", value: 1 }, null]);
  });
});
