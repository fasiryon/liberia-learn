// The human heart labs and the engine features they brought: scanned shapes, finishes, a pulse, slices and scene views.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { pickNearest } from "@/components/interactive-labs/v2/picking";
import { createThreeSceneStores, disposeThreeSceneStores, syncThreeScene } from "@/components/interactive-labs/v2/threeSceneSync";
import { heartG4Definition, heartG9Definition, MILLILITRES_PER_BEAT } from "@/lib/interactive-labs/v2/definitions/heart";
import meta from "@/lib/interactive-labs/v2/assets/human-heart/meta.json";
import { buildParametricGeometry } from "@/lib/interactive-labs/v2/fidelity/geometry/builders";
import { loadScan, scanBox, scanMesh, scanTriangles, type ScanDetail } from "@/lib/interactive-labs/v2/fidelity/geometry/scans";
import { validateHighFidelityDefinition } from "@/lib/interactive-labs/v2/fidelity/boundary";
import { validateCamera } from "@/lib/interactive-labs/v2/fidelity/camera";
import { deriveSimulation } from "@/lib/interactive-labs/v2/fidelity/engine";
import { validateSemanticCues } from "@/lib/interactive-labs/v2/fidelity/semanticCues";
import { animatedMatrix } from "@/lib/interactive-labs/v2/fidelity/presentation";
import { buildRenderList, instructionalView } from "@/lib/interactive-labs/v2/fidelity/renderList";
import { acceptLabAction, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import type { CapabilityProfile, InteractiveLabDefinition, LabAction, LabState } from "@/lib/interactive-labs/v2/types";

const LABS = [heartG9Definition, heartG4Definition];
const PROFILES: CapabilityProfile[] = ["HIGH", "STANDARD", "LOW", "FALLBACK_2D"];
const DETAILS: ScanDetail[] = ["HIGH", "STANDARD", "LOW"];
function play(definition: InteractiveLabDefinition<LabState>, ...actions: LabAction[]): LabState {
  return actions.reduce((state, action) => { const next = acceptLabAction(definition, state, action); if ("reason" in next) throw new Error(`${action.type}: ${next.reason}`); return next.state; }, initializeLab(definition));
}
const cutOpen: LabAction = { type: "set-cutaway", cutawayId: "open-heart" };

describe("scanned shapes", () => {
  it("refuses to draw a scan that has not loaded, instead of leaving a hole", () => {
    expect(() => buildParametricGeometry({ kind: "scan", asset: "human-heart", part: "lv" }, "HIGH")).toThrow("scan_not_loaded");
    expect(() => scanBox({ kind: "scan", asset: "human-heart", part: "kidney" })).toThrow("scan_unknown");
  });

  it("loads surfaces that match their index: counts, bounds and sound triangles", async () => {
    await Promise.all(DETAILS.map((detail) => loadScan("human-heart", detail)));
    for (const detail of DETAILS) for (const part of Object.keys(meta.parts)) {
      const scan = { kind: "scan", asset: "human-heart", part } as const, mesh = scanMesh(scan, detail), box = scanBox(scan);
      expect(mesh.triangles, `${part} ${detail}`).toBe(scanTriangles(scan, detail));
      expect(Math.max(...mesh.indices), part).toBeLessThan(mesh.positions.length / 3);
      for (let i = 0; i < mesh.positions.length; i += 1) if (Math.abs(mesh.positions[i]) > box[i % 3] + 0.01) throw new Error(`${part} ${detail} leaves its box`);
      expect(mesh.normals.every(Number.isFinite)).toBe(true);
    }
  });
});

describe.each(LABS.map((definition) => [definition.id, definition] as const))("%s", (_id, definition) => {
  beforeAll(async () => { await Promise.all(DETAILS.map((detail) => loadScan("human-heart", detail))); });

  it("meets every authoring, camera and cue rule, and stays unreleased", () => {
    expect(validateHighFidelityDefinition(definition)).toEqual([]);
    expect(validateCamera(definition, buildRenderList({ definition, state: initializeLab(definition), profile: "HIGH" }).items)).toEqual([]);
    expect(validateSemanticCues(definition)).toEqual([]);
    expect([definition.reviewState, definition.approvalState]).toEqual(["DRAFT", "PENDING"]);
  });

  it("credits the makers, and cannot be used without the credit", () => {
    expect(definition.fidelity!.credit!.text).toContain("Kristen Browne and Heidi Schlehlein");
    expect(definition.fidelity!.credit!.text).toContain("CC BY 4.0");
    expect(validateHighFidelityDefinition({ ...definition, fidelity: { ...definition.fidelity!, credit: undefined } })).toContain("scan_credit_missing");
  });

  it("teaches the same thing on every profile, whole, apart and cut open", () => {
    const states = [initializeLab(definition), ...definition.fidelity!.guidedPath.map((_, index) => play(definition, { type: "guided-step", index })), play(definition, cutOpen)];
    for (const state of states) {
      const [first, ...rest] = PROFILES.map((profile) => instructionalView(buildRenderList({ definition, state, profile })));
      for (const view of rest) expect(view).toEqual(first);
    }
  });

  it("keeps sliced parts selectable and paints their cut faces without extra draws", () => {
    const state = play(definition, cutOpen), list = buildRenderList({ definition, state, profile: "HIGH" });
    expect(list.items.filter((item) => item.clip).map((item) => item.id)).not.toContain("svc");
    expect(list.items.find((item) => item.id === "lv")).toMatchObject({ selectable: true, finish: "muscle", alpha: 1 });
    expect(buildRenderList({ definition, state, profile: "FALLBACK_2D" }).items.find((item) => item.id === "lv")).toMatchObject({ clip: null, alpha: 0.35, selectable: true });
    const scene = new THREE.Scene(), stores = createThreeSceneStores(scene, false);
    syncThreeScene(stores, list, { profile: "HIGH", time: 0, reducedMotion: false, traceFlowId: null });
    expect(stores.caps.size).toBe(0);
    // The kept half is the one behind the cut, on the 3D view as on the light one.
    const { normal, offset } = list.items.find((item) => item.id === "lv")!.clip!, plane = (stores.objects.get("lv")!.material as THREE.Material).clippingPlanes![0];
    expect(normal[2]).toBeGreaterThan(0);
    expect(plane.distanceToPoint(new THREE.Vector3(...normal).multiplyScalar(offset - 1))).toBeCloseTo(1);
    disposeThreeSceneStores(stores);
  });

  it("beats at the pupil's rate, upper rooms before lower rooms, and rests for reduced motion", () => {
    const state = play(definition, { type: "set-variable", variableId: "rate", value: 120 });
    const items = buildRenderList({ definition, state, profile: "HIGH" }).items, size = (id: string, beat: number, still = false) => animatedMatrix(items.find((item) => item.id === id)!, beat / 2, still)[0];
    expect(items.find((item) => item.id === "lv")!.pulse!.hz).toBe(2);
    expect([size("ra", 0.11), size("lv", 0.11)]).toEqual([expect.closeTo(0.95, 5), 1]);
    expect([size("ra", 0.37), size("lv", 0.37)]).toEqual([1, expect.closeTo(0.93, 5)]);
    expect(size("lv", 1.37)).toBeCloseTo(size("lv", 0.37), 9);
    expect(size("lv", 0.37, true)).toBe(1);
  });

  it("opens what each guided step talks about, and clears it again", () => {
    const steps = definition.fidelity!.guidedPath, open = play(definition, { type: "inspect-component", componentId: "lv" }, { type: "guided-step", index: 3 }).fidelity!;
    expect([open.activeCutawayId, open.inspectedComponentId]).toEqual(["open-heart", null]);
    expect(open.hiddenFlowIds).not.toContain("poor");
    const last = play(definition, { type: "guided-step", index: 3 }, { type: "guided-step", index: steps.length - 1 }).fidelity!;
    expect([last.activeCutawayId, last.hiddenFlowIds]).toEqual([null, ["poor", "rich"]]);
  });
});

it("counts every scan file in each lab's own size budget, at its real size", () => {
  const folder = "lib/interactive-labs/v2/assets/human-heart", scans = ["high", "standard", "low"].map((name) => statSync(path.join(folder, `${name}.json`)).size);
  for (const definition of LABS) {
    const record = JSON.parse(readFileSync(path.join("docs/labs", definition.id, "production.json"), "utf8")) as { assets: { bytes: number }[] };
    expect(record.assets.map((asset) => asset.bytes)).toEqual(scans);
  }
});

describe("picking parts of the heart", () => {
  it("goes by the surface touched, not by overlapping boxes", () => {
    const list = buildRenderList({ definition: heartG9Definition, state: initializeLab(heartG9Definition), profile: "HIGH" });
    const front = (point: [number, number, number]) => ({ x: point[0] * 100, y: -point[1] * 100, depth: -point[2] / 10 });
    const hit = (x: number, y: number) => { const pick = pickNearest(list, front, { x: x * 100, y: -y * 100 }, null); return pick?.kind === "item" ? pick.item.id : null; };
    expect(hit(-1.25, 1.9)).toBe("svc");
    expect(hit(-1.05, -2.5)).toBe("ivc");
    expect(["rv", "cor-right", "cor-left"]).toContain(hit(0, -1.2));
    expect(hit(1.75, -1.6)).toBe("lv");
    expect(hit(3, 3)).toBeNull();
  });
});

describe("the science", () => {
  it("multiplies beats by the volume of one beat, and says what it leaves out", () => {
    const at = (rate: number) => deriveSimulation(heartG9Definition.fidelity!, play(heartG9Definition, { type: "set-variable", variableId: "rate", value: rate }).fidelity!);
    expect(at(72).quantities.litresPerMinute).toBeCloseTo((72 * MILLILITRES_PER_BEAT) / 1000);
    const words = at(160).explanation.map((line) => line.text).join(" ");
    expect(words).toContain("a real heart also pushes out more with each beat");
    expect(words).toContain("stays full of oxygen during exercise");
  });

  it("sends blood through each side in the right order", () => {
    const route = (id: string) => heartG9Definition.fidelity!.flows.find((flow) => flow.id === id)!.nodes.filter((node) => node.traceable).map((node) => node.id);
    expect(route("poor")).toEqual(["svc", "ra", "tri", "rv", "pul", "pa"]);
    expect(route("rich")).toEqual(["pv", "la", "mit", "lv", "aov", "ao"]);
  });

  it("gives Grade 4 plain words and no question about a part it does not name", () => {
    const named = heartG4Definition.fidelity!.components.filter((component) => component.selectable !== false);
    expect(named).toHaveLength(9);
    expect(named.map((component) => `${component.label} ${component.description}`).join(" ")).not.toMatch(/atrium|ventricle|vena|pulmonary|aorta/i);
    for (const check of heartG4Definition.checks) expect(named.map((component) => component.id)).toContain(check.answer.componentId);
  });
});
