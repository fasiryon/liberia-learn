// Side names for one object made of overlapping parts: only what can be seen is named, on the spot that shows.
import { beforeAll, describe, expect, it } from "vitest";
import { heartG9Definition } from "@/lib/interactive-labs/v2/definitions/heart";
import { nameLines, outlineAnchors, placeCallouts, visibleAnchors } from "@/lib/interactive-labs/v2/fidelity/callouts";
import { loadScan } from "@/lib/interactive-labs/v2/fidelity/geometry/scans";
import { flowPoints } from "@/lib/interactive-labs/v2/fidelity/presentation";
import { buildRenderList } from "@/lib/interactive-labs/v2/fidelity/renderList";
import { acceptLabAction, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import type { LabAction } from "@/lib/interactive-labs/v2/types";

const viewport = { width: 800, height: 600 };
/** The front view, 60 pixels to a unit. */
const front = (p: readonly number[]) => ({ x: 400 + p[0] * 60, y: 300 - p[1] * 60, depth: -p[2] / 100 });
const itemsAfter = (...actions: LabAction[]) => {
  const state = actions.reduce((current, action) => { const next = acceptLabAction(heartG9Definition, current, action); if ("reason" in next) throw new Error(next.reason); return next.state; }, initializeLab(heartG9Definition));
  return buildRenderList({ definition: heartG9Definition, state, profile: "HIGH" }).items;
};

describe("which parts can be named", () => {
  beforeAll(() => loadScan("human-heart", "LOW"));

  it("leaves out parts hidden inside, and names them once the heart is open or apart", () => {
    const whole = visibleAnchors(itemsAfter(), front, viewport), open = visibleAnchors(itemsAfter({ type: "set-cutaway", cutawayId: "open-heart" }), front, viewport);
    const apart = visibleAnchors(itemsAfter({ type: "guided-step", index: 1 }), front, viewport);
    expect([whole.has("rv"), whole.has("mit"), whole.has("sep")]).toEqual([true, false, false]);
    expect([open.has("mit"), open.has("sep")]).toEqual([true, true]);
    for (const room of ["ra", "rv", "la", "lv"]) expect(apart.has(room), room).toBe(true);
  });

  it("points at the outline drawn last where 2D outlines overlap", () => {
    const square = (id: string, left: number, right: number) => ({ id, points: [[left, 100], [right, 100], [right, 300], [left, 300]] as const });
    const anchors = outlineAnchors([square("under", 100, 500), square("over", 300, 500), square("buried", 320, 480), square("top", 300, 500)], viewport);
    expect(anchors.get("under")!.x).toBeLessThan(300);
    expect(anchors.get("top")!.x).toBeGreaterThan(300);
    expect([anchors.has("over"), anchors.has("buried")]).toEqual([false, false]);
  });
});

describe("where names go", () => {
  const anchors = new Map(itemsAfter().map((item, index) => [item.id, { x: 300 + index * 14, y: 290 + (index % 3) }]));
  it("spaces every side out, inside the picture, in the order of the parts", () => {
    const placed = placeCallouts(itemsAfter(), anchors, viewport, { perSide: 8, gap: 30, top: 24 });
    for (const side of ["left", "right"] as const) {
      const ys = placed.filter((name) => name.side === side).map((name) => name.y);
      expect(ys.length).toBeGreaterThan(3);
      ys.slice(1).forEach((y, index) => expect(y - ys[index]).toBeGreaterThanOrEqual(30));
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(15); expect(Math.max(...ys)).toBeLessThanOrEqual(585);
    }
  });
  it("keeps the picked part when a side is full", () => {
    const placed = placeCallouts(itemsAfter({ type: "inspect-component", componentId: "la" }), anchors, viewport, { perSide: 1, gap: 30, top: 24 });
    expect(placed.map((name) => name.id)).toContain("la");
  });
  it("breaks a long name at its spaces", () => expect(nameLines("Tube from the head and arms", 15)).toEqual(["Tube from the", "head and arms"]));
});

it("draws a curved blood path through every node, in order, without straying", () => {
  for (const flow of heartG9Definition.fidelity!.flows) {
    const path = flowPoints(flow), far = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    expect(path).toHaveLength((flow.nodes.length - 1) * 4 + 1);
    flow.nodes.forEach((node, index) => expect(far(path[index * 4], node.position), node.id).toBeLessThan(1e-6));
    flow.nodes.slice(1).forEach((node, index) => { const gap = far(flow.nodes[index].position, node.position); for (let k = 1; k < 4; k += 1) expect(far(path[index * 4 + k], node.position)).toBeLessThan(gap * 1.25); });
  }
});
