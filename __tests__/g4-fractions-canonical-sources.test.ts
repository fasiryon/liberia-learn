/**
 * AU-3 r4-contract as a SECOND pinned quarantined-mock source (COS-TO-T1-R4-CONTRACT-READY-20261120 step 4).
 * r3 stays the default (academic content ACCEPTED 2026-11-20); r4-contract is a DRAFT pending focused academic review and
 * is only ever loaded when explicitly selected. Both fail closed on the wrong folder, a missing or altered file, or a
 * second candidate in the tree.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { G4_FRACTIONS_CANONICAL, G4_FRACTIONS_R2_ROOT, G4_FRACTIONS_SOURCES, loadCanonicalMaterials } from "./fixtures/factory/g4FractionsCanonical";

const R4_PINS = {
  "fixture/lesson-candidate.json": "faf16134d5a61855b598f3b3892c220253b28ac59ed36750d418c8233f74a541",
  "fixture/teacher-only/authored-items.json": "65a26b1e793f55150e3699550c3011dd721a0a7adf329f487805ca8fadbff0e3",
  "fixture/teacher-only/teacher-documents.json": "0f37a3733c88de035d8ef9d3586b8f4c2151ae54f28e185b2554d6eccd351734",
};

/** A scratch tree at <tmp>/<root>, with the given files (bytes are arbitrary, so identities never match). */
function tree(root: string, files: readonly string[]) {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "ll-canon-")), ...root.split("/"));
  for (const f of files) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), "{}"); }
  return dir;
}

describe("canonical Fractions sources", () => {
  it("r3 stays the default, unchanged (accepted academic content)", () => {
    expect(G4_FRACTIONS_SOURCES.r3.root).toBe("artifacts/authoring-drafts/g4-math-pilot-input-r3");
    expect(G4_FRACTIONS_SOURCES.r3.status).toBe("ACADEMIC_CONTENT_ACCEPTED_QUARANTINED_MOCK");
    expect(G4_FRACTIONS_SOURCES.r3.materials).toEqual(G4_FRACTIONS_CANONICAL);
    expect(G4_FRACTIONS_R2_ROOT).toBe(G4_FRACTIONS_SOURCES.r3.root);
    expect(G4_FRACTIONS_CANONICAL.find((m) => m.role === "LESSON_CANDIDATE")!.sha256).toBe("832f256de70005cd73f1fc58f7f2e4ee9c785596fb8c63d4158e3b88be55ff8c");
  });
  it("r4-contract pins exactly the three CoS-posted identities and is a DRAFT, never accepted", () => {
    const r4 = G4_FRACTIONS_SOURCES["r4-contract"];
    expect(r4.root).toBe("artifacts/authoring-drafts/g4-math-pilot-input-r4-contract");
    expect(r4.status).toBe("DRAFT_PENDING_FOCUSED_REVIEW_QUARANTINED_MOCK");
    expect(Object.fromEntries(r4.materials.map((m) => [m.file, m.sha256]))).toEqual(R4_PINS);
    expect(r4.materials.map((m) => [m.role, m.field])).toEqual(G4_FRACTIONS_CANONICAL.map((m) => [m.role, m.field]));
  });
  it("never loads one source's folder as the other", () => {
    expect(() => loadCanonicalMaterials(tree(G4_FRACTIONS_SOURCES["r4-contract"].root, Object.keys(R4_PINS)))).toThrow("not_the_approved_r2_folder");
    expect(() => loadCanonicalMaterials(tree(G4_FRACTIONS_SOURCES.r3.root, Object.keys(R4_PINS)), "r4-contract")).toThrow("not_the_approved_r2_folder");
  });
  it("r4-contract fails closed on a missing file, altered bytes and a second candidate", () => {
    const root = G4_FRACTIONS_SOURCES["r4-contract"].root;
    expect(() => loadCanonicalMaterials(tree(root, Object.keys(R4_PINS).slice(1)), "r4-contract")).toThrow("missing:fixture/lesson-candidate.json");
    expect(() => loadCanonicalMaterials(tree(root, Object.keys(R4_PINS)), "r4-contract")).toThrow("identity_mismatch:fixture/lesson-candidate.json");
    expect(() => loadCanonicalMaterials(tree(root, [...Object.keys(R4_PINS), "student/lesson-candidate-copy.json"]), "r4-contract")).toThrow("multiple_canonical_candidates:student/lesson-candidate-copy.json");
  });
  it("an unknown source is refused, not defaulted", () => {
    expect(() => loadCanonicalMaterials(tree(G4_FRACTIONS_SOURCES.r3.root, []), "r5" as never)).toThrow("unknown_source");
  });
});

const R4_DIR = process.env.G4_FRACTIONS_R4_DIR;
describe.skipIf(!R4_DIR)("the real r4-contract folder loads under its pins", () => {
  it("returns the three pinned files", () => {
    const files = loadCanonicalMaterials(R4_DIR!, "r4-contract");
    expect(files.map((f) => [f.file, f.sha256])).toEqual(Object.entries(R4_PINS));
    for (const f of files) expect(JSON.parse(f.bytes)[f.field]).toBeDefined();
  });
});

/** AU-3 r4b, frozen at f6180d57 (post-C-37; CoS COS-TO-T1-R4B-F6180D57-AND-HANDOFF-PRIORITY-20261127): third opt-in source. */
const R4B_PINS = {
  "fixture/lesson-candidate.json": "f6180d57ec9bc52bdb53c213682329d8fe1c7ec13f5a773a8b469ae6e65bb3da",
  "fixture/teacher-only/authored-items.json": "a9a3352cc848aaf4760b6d77b6a99ed5987ede7d0ffff7ec1c192ceb22cffd06",
  "fixture/teacher-only/teacher-documents.json": "0f37a3733c88de035d8ef9d3586b8f4c2151ae54f28e185b2554d6eccd351734",
};
describe("r4b source (quarantined mock, explicit opt-in)", () => {
  it("pins exactly the three frozen identities; a DRAFT, never accepted; r3 stays the default", () => {
    const r4b = (G4_FRACTIONS_SOURCES as Record<string, any>)["r4b"];
    expect(r4b.root).toBe("artifacts/authoring-drafts/g4-math-pilot-input-r4b");
    expect(r4b.status).toBe("DRAFT_PENDING_FOCUSED_REVIEW_QUARANTINED_MOCK");
    expect(Object.fromEntries(r4b.materials.map((m: any) => [m.file, m.sha256]))).toEqual(R4B_PINS);
    expect(G4_FRACTIONS_R2_ROOT).toBe(G4_FRACTIONS_SOURCES.r3.root);
  });
  it("fails closed on the wrong folder and on altered bytes", () => {
    const root = (G4_FRACTIONS_SOURCES as Record<string, any>)["r4b"].root;
    expect(() => loadCanonicalMaterials(tree(G4_FRACTIONS_SOURCES["r4-contract"].root, Object.keys(R4B_PINS)), "r4b" as never)).toThrow("not_the_approved_r2_folder");
    expect(() => loadCanonicalMaterials(tree(root, Object.keys(R4B_PINS)), "r4b" as never)).toThrow("identity_mismatch:fixture/lesson-candidate.json");
  });
});
const R4B_DIR = process.env.G4_FRACTIONS_R4B_DIR;
describe.skipIf(!R4B_DIR)("the real r4b folder loads under its pins", () => {
  it("returns the three pinned files", () => expect(loadCanonicalMaterials(R4B_DIR!, "r4b" as never).map((f) => [f.file, f.sha256])).toEqual(Object.entries(R4B_PINS)));
});
