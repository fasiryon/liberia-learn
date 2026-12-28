/**
 * TEST/HARNESS-ONLY. The owner-approved canonical AU-3 r2 B1 materials (owner decision 2026-11-19): exact paths, exact
 * payload fields and exact byte identities. The drafter's files stay outside the repository (unreviewed); harnesses read
 * them from G4_FRACTIONS_R2_DIR and FAIL CLOSED when:
 *   - a pinned file is missing or its bytes differ from the approved identity;
 *   - any OTHER lesson candidate exists anywhere in the r2 tree (two canonical candidates are never resolved by
 *     choosing one, by name or by modification time);
 *   - the folder is not the approved r2 folder.
 * The identities below are the AU-3 r3 files, byte-identical to the reviewed package AU3R3-G4-FRACTIONS-OBJ4-NARROW-20261119.zip
 * (sha256 602ef2ab…ad3ad), whose academic content the owner ACCEPTED on 2026-11-20 for quarantined no-network mocked tests.
 * (Previous pin: r2 3d97e294… / e6fa77fc… / eff89f02…, verdict REVISE.) Not a governed, importable fixture.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { MaterialRole } from "@/lib/content-factory/v2/reviewedOrders";

type Material = { role: MaterialRole; file: string; field: string; sha256: string };
const materials = (candidate: string, authored: string, documents: string): readonly Material[] => Object.freeze([
  { role: "LESSON_CANDIDATE", file: "fixture/lesson-candidate.json", field: "candidate", sha256: candidate },
  { role: "AUTHORED_ITEMS", file: "fixture/teacher-only/authored-items.json", field: "AUTHORED", sha256: authored },
  { role: "TEACHER_DOCUMENTS", file: "fixture/teacher-only/teacher-documents.json", field: "documents", sha256: documents },
]);

/**
 * The pinned sources. r3 (default): academic content ACCEPTED 2026-11-20, quarantined mock use only.
 * r4-contract: the V4 1.1.0 executable-field revision of r3 (COS-TO-T1-R4-CONTRACT-READY-20261120), a DRAFT pending the
 * focused academic review (FR-1..FR-6); loaded only when explicitly selected. Neither is a governed, importable fixture.
 */
export const G4_FRACTIONS_SOURCES = Object.freeze({
  r3: { root: "artifacts/authoring-drafts/g4-math-pilot-input-r3", status: "ACADEMIC_CONTENT_ACCEPTED_QUARANTINED_MOCK",
    materials: materials("832f256de70005cd73f1fc58f7f2e4ee9c785596fb8c63d4158e3b88be55ff8c", "4509a66315cbc94583a282384c317e68a84689e21f48c6aabeaf2fccf81416d8", "d853f7f20b074667f2edbd5f55f9df6535194578dfb83b81c5eb22d2f5ecfdfb") },
  "r4-contract": { root: "artifacts/authoring-drafts/g4-math-pilot-input-r4-contract", status: "DRAFT_PENDING_FOCUSED_REVIEW_QUARANTINED_MOCK",
    materials: materials("faf16134d5a61855b598f3b3892c220253b28ac59ed36750d418c8233f74a541", "65a26b1e793f55150e3699550c3011dd721a0a7adf329f487805ca8fadbff0e3", "0f37a3733c88de035d8ef9d3586b8f4c2151ae54f28e185b2554d6eccd351734") },
  // AU-3 r4b, frozen at f6180d57 (post-C-37; owner R4 D3: Q5/Q6 not re-presented, Musu non-blocking). DRAFT; opt-in only.
  r4b: { root: "artifacts/authoring-drafts/g4-math-pilot-input-r4b", status: "DRAFT_PENDING_FOCUSED_REVIEW_QUARANTINED_MOCK",
    materials: materials("f6180d57ec9bc52bdb53c213682329d8fe1c7ec13f5a773a8b469ae6e65bb3da", "a9a3352cc848aaf4760b6d77b6a99ed5987ede7d0ffff7ec1c192ceb22cffd06", "0f37a3733c88de035d8ef9d3586b8f4c2151ae54f28e185b2554d6eccd351734") },
} as const);
export type G4FractionsSource = keyof typeof G4_FRACTIONS_SOURCES;

export const G4_FRACTIONS_R2_ROOT = G4_FRACTIONS_SOURCES.r3.root;
export const G4_FRACTIONS_CANONICAL: readonly Material[] = G4_FRACTIONS_SOURCES.r3.materials;
/** Any file that could be taken for a lesson candidate. */
const CANDIDATE_LIKE = /candidate.*\.json$/i;
const sha = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

function walk(dir: string, rel = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name), r = rel ? `${rel}/${name}` : name;
    return statSync(full).isDirectory() ? walk(full, r) : [r];
  });
}

export class CanonicalMaterialsError extends Error { constructor(code: string) { super(`g4_fractions_canonical_refused:${code}`); } }

/** Returns each pinned file's exact bytes, or throws. */
export function loadCanonicalMaterials(dir: string, source: G4FractionsSource = "r3"): { role: MaterialRole; file: string; field: string; sha256: string; bytes: string }[] {
  if (!Object.hasOwn(G4_FRACTIONS_SOURCES, source)) throw new CanonicalMaterialsError(`unknown_source:${String(source)}`);
  const { root, materials: pins } = G4_FRACTIONS_SOURCES[source];
  const normalized = dir.replace(/\\/g, "/").replace(/\/$/, "");
  if (!normalized.endsWith(root)) throw new CanonicalMaterialsError("not_the_approved_r2_folder");
  const pinned = new Set(pins.map((m) => m.file));
  const others = walk(dir).filter((file) => CANDIDATE_LIKE.test(file) && !pinned.has(file));
  if (others.length) throw new CanonicalMaterialsError(`multiple_canonical_candidates:${others.join(",")}`);
  return pins.map((m) => {
    const full = path.join(dir, m.file);
    if (!existsSync(full)) throw new CanonicalMaterialsError(`missing:${m.file}`);
    const bytes = readFileSync(full, "utf8");
    if (sha(bytes) !== m.sha256) throw new CanonicalMaterialsError(`identity_mismatch:${m.file}`);
    return { ...m, bytes };
  });
}
