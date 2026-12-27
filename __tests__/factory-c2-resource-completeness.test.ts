/**
 * M1 C2 → C3 bridge: per-resource completeness DELEGATES to CoS's packageCompleteness (every C5 check; owner D4: REFER
 * blocks COMPLETE). The bridge can withhold COMPLETE, never grant it. $0, fixture content (never presented as AI output).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { resourceCompleteness } from "@/lib/content-factory/v2/resourceCompleteness";
import { packageCompleteness } from "@/lib/content-factory/v2/packageCompleteness";
import { generationDiagnostics } from "@/lib/content-factory/v2/generationDiagnostics";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const blueprint = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const art = (id: string, payload: unknown) => ({ id, version: "1.0.0", contentHash: "a".repeat(64), payload } as never);
const guide = "g4-frac-obj4-teacher-guide";

describe("C2 → C3 per-resource completeness bridge", () => {
  const evidenceFor = (artifacts: unknown[]) => resourceCompleteness(blueprint, artifacts, null);
  it("the verdict is exactly packageCompleteness(...).resources[id]: the bridge never decides it", () => {
    const a = art(guide, { kind: "DOCUMENT", title: "Guide", sections: [{ heading: "Phase 1", text: "TODO" }] });
    const pc = packageCompleteness({ resources: blueprint.resources.map((r) => ({ id: r.id, kind: r.kind, dependsOn: r.dependsOn })), version: blueprint.version,
      artifacts: [a], planStatements: blueprint.objectives.map((o) => o.statement) });
    expect(evidenceFor([a])(a)).toEqual(pc.resources[guide]);
  });
  it("skeleton, placeholder and empty payloads are never COMPLETE", () => {
    for (const payload of [undefined, { kind: "DOCUMENT", title: "Guide", sections: [] }, { kind: "DOCUMENT", title: "Guide", sections: [{ heading: "Explicit teaching", text: "[insert worked example]" }] }]) {
      const a = art(guide, payload);
      expect(evidenceFor([a])(a)?.complete, JSON.stringify(payload)).toBe(false);
    }
  });
  it("an artifact outside the plan gets no evidence (stays GENERATED, never COMPLETE)", () => {
    const a = art("not-planned", { kind: "DOCUMENT", title: "x", sections: [] });
    expect(evidenceFor([a])(a)).toBeNull();
  });
  it("a planned resource with no artifact is REJECT, and a LESSON with no lesson requirements is REJECT (not run is not pass)", () => {
    const ev = evidenceFor([]);
    for (const r of blueprint.resources) expect(ev({ id: r.id } as never), r.id).toEqual({ complete: false, codes: ["EMPTY_REQUIRED:REJECT"] });
    const lesson = blueprint.resources.find((r) => r.kind === "LESSON")!;
    const a = art(lesson.id, { kind: "LESSON", candidate: { scenes: [] } });
    expect(evidenceFor([a])(a)?.codes).toContain("EMPTY_REQUIRED:REJECT");
  });
  it("in the live summary, a refused resource is GENERATED with its codes and the package is not complete", () => {
    const resources = blueprint.resources.map((r) => ({ id: r.id, kind: r.kind, role: r.role, audience: r.audience }));
    const artifacts = [art(guide, { kind: "DOCUMENT", title: "Guide", sections: [{ heading: "Phase 1", text: "TODO" }] })];
    const d = generationDiagnostics({ status: "AWAITING_HUMAN_REVIEW", events: [], resources, responsesRetained: 0, completeness: evidenceFor(artifacts), artifacts });
    const row = d.resources.find((r) => r.id === guide)!;
    expect(row.outcome).toBe("GENERATED");
    expect(row.reason).toContain("PLACEHOLDER:REJECT");
    expect(d.packageComplete).toBe(false);
  });

  it("package-wide answer positions: a pattern ACROSS assessments blocks COMPLETE for every assessment, not other kinds", () => {
    // Two keys per assessment is an insufficient sample per assessment; across the package all four keys are last.
    const quizLike = (id: string) => {
      const items = [1, 2].map((n) => ({ itemId: `${id}-i${n}`, version: "1.0.0", itemType: "SINGLE_SELECT",
        stimulus: { prompt: `Question ${n}`, options: ["a", "b", "c"].map((o) => ({ optionId: o, text: o })) } }));
      return { kind: "ASSESSMENT", items, specs: items.map((i) => ({ itemId: i.itemId, itemVersion: "1.0.0", key: { kind: "SINGLE_SELECT", correctOptionId: "c" }, misconceptionSignals: [] })),
        form: { items: items.map((i) => ({ itemId: i.itemId, itemVersion: "1.0.0" })) } };
    };
    const artifacts = [art("g4-frac-obj4-quiz", quizLike("q")), art("g4-frac-obj4-retention", quizLike("r")), art(guide, { kind: "DOCUMENT", title: "G", sections: [] })];
    const ev = evidenceFor(artifacts);
    for (const id of ["g4-frac-obj4-quiz", "g4-frac-obj4-retention"]) {
      const e = ev(artifacts.find((a: { id: string }) => a.id === id))!;
      expect(e.complete).toBe(false);
      expect(e.codes).toContain("POSITION_PATTERN:REJECT");
    }
    expect(ev(artifacts[2])!.codes).not.toContain("POSITION_PATTERN:REJECT");
  });
});
