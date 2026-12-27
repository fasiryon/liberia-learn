/**
 * A6 (CoS 12-13, owner rule A11: every outbound prompt verified exactly). Fails if any prompt the factory live path can send
 * is unlocked, or if its registered hash, its archive file or its lock entry disagree. Also proves the A6 archive moves are
 * byte-identical (each moved template hashes to the value it had when it was registered inline at 6db95856), so A6 is not a
 * prompt change.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// The live path: the factory runner and review panel (the live CLI reaches prompts only through these) and the lesson pipeline.
import "@/lib/content-factory/v2/modelExecutors";
import "@/lib/content-factory/v2/independentReview";
import "@/lib/curriculum/v2/pipeline";
import { getPrompt, listPrompts } from "@/lib/ai/promptRegistry";
import { CURRENT_GOVERNED_PROMPT_VERSIONS } from "@/lib/ai/prompts/currentVersions";
import { curriculumV2PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.0.0";
import { curriculumV4PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.1.0";
import { curriculumV4_2PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.2.0";
import { RUBRIC_REVIEW_CHECKS } from "@/lib/content-factory/v2/packageCheck";
import { BASE_AGENTS } from "@/lib/curriculum/review/aiReviewPrompts";
import { AI_REVIEW_DIMENSIONS } from "@/lib/curriculum/review/aiEvidenceValidator";

type Lock = { key: string; version: string; path: string; fileSha256: string; promptSha256: string };
const LOCK: Lock[] = JSON.parse(readFileSync("lib/ai/prompts/prompt-manifest.lock.json", "utf8")).entries;
const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const LESSON_PAIR: Record<string, string> = { "1.0.0": curriculumV2PromptHash, "1.1.0": curriculumV4PromptHash, "1.2.0": curriculumV4_2PromptHash };

/** Every registered prompt the live path can send, as {key@version -> hash the request records}. */
function sendable(): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of listPrompts()) if (p.key.startsWith("factory.")) out.set(`${p.key}@${p.version}`, p.hash);
  for (const [v, h] of Object.entries(LESSON_PAIR)) out.set(`curriculum.v2.lesson@${v}`, h); // recorded as the system:user pair hash
  return out;
}
/** Problems between what can be sent and the lock (empty = verified exactly). */
function lockProblems(sent: Map<string, string>, lock: readonly Lock[]): string[] {
  const problems: string[] = [];
  for (const [ident, hash] of sent) {
    const e = lock.find((l) => `${l.key}@${l.version}` === ident);
    if (!e) { problems.push(`unlocked:${ident}`); continue; }
    if (e.promptSha256 !== hash) problems.push(`hash_differs:${ident}`);
    let bytes: Buffer | null = null;
    try { bytes = readFileSync(e.path); } catch { problems.push(`archive_missing:${ident}`); }
    if (bytes && sha(bytes) !== e.fileSha256) problems.push(`file_differs:${ident}`);
  }
  return problems;
}

describe("every factory prompt the live path can send is locked and verified exactly", () => {
  it("no unlocked prompt, no hash or file mismatch", () => {
    expect(lockProblems(sendable(), LOCK)).toEqual([]);
  });
  it("the guard itself fails on an unlocked prompt, a changed hash and a changed archive file", () => {
    const sent = sendable();
    expect(lockProblems(sent, LOCK.filter((l) => l.key !== "factory.v2.rubric-reviewer"))).toContain("unlocked:factory.v2.rubric-reviewer@1.1.0");
    expect(lockProblems(sent, LOCK.map((l) => (l.key === "factory.v2.answer-key-solver" ? { ...l, promptSha256: "0".repeat(64) } : l)))).toEqual(["hash_differs:factory.v2.answer-key-solver@1.0.0"]);
    expect(lockProblems(sent, LOCK.map((l) => (l.key === "factory.v2.assessment_designer" && l.version === "1.0.0" ? { ...l, fileSha256: "0".repeat(64) } : l)))).toEqual(["file_differs:factory.v2.assessment_designer@1.0.0"]);
  });
  it("each factory archive file registers exactly its locked key and version", () => {
    for (const e of LOCK.filter((l) => l.key.startsWith("factory."))) {
      expect(e.path).toBe(`lib/ai/prompts/archive/${e.key}/${e.version}.ts`);
      const src = readFileSync(e.path, "utf8");
      expect(src).toContain(`key: ${JSON.stringify(e.key)}, version: ${JSON.stringify(e.version)}`);
      expect(getPrompt(e.key, e.version).hash).toBe(e.promptSha256);
    }
  });
  it("no prompt is registered inline on the live path (a new one must be an archive, hence locked)", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
    const offenders = [...walk("lib/content-factory/v2"), ...walk("lib/curriculum/v2"), ...walk("scripts/content-factory-v4"), "lib/curriculum/review/aiReviewPrompts.ts"]
      .filter((f) => /\bregisterPrompt(?:Definition)?\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("A6 moves are byte-identical (not a prompt change)", () => {
  // Hashes of the templates as registered INLINE at 6db95856 (T1 lock map 12-13; generator read them from the live registry).
  const BEFORE: Record<string, string> = {
    "factory.v2.curriculum_architect@1.0.0": "400a3c5307b64300a27171c78f85c578928f519fb5d63b783f9b66ced6b1df32",
    "factory.v2.learning_science_designer@1.0.0": "7ffc075157e8527dbaf3a1b3f9c2e8e9a7cc6cd73925df44e1a20cc5be11c6d3",
    "factory.v2.lesson_author@1.0.0": "d2aaef387b639385006d65d2bf30c20fe8eaf6d06164319739ed7b7686dead88",
    "factory.v2.assessment_designer@1.0.0": "c7768d74ca31b2180d92846704cc64db7a3431ef0930d0b9619d2dd33f423abd",
    "factory.v2.project_practical_designer@1.0.0": "8d7d416f6144ca89e497974f130d3ff07ede53d86b30e8ecc0b410c2d6e3c70f",
    "factory.v2.media_accessibility@1.0.0": "271bd7c9a902718588915db2a040e1163cd85aa7a985b0d3bb6a7c01969d7f93",
    "factory.v2.independent_quality_reviewer@1.0.0": "49ef575fbc441a6d70310302c631609a98bd100c9fb3b22207d2e943cb74e322",
    "factory.v2.answer-key-solver@1.0.0": "71abd3e675335f650ba82f72fb694866bfc27c349469d7e1436467ab6ed1edd4",
    "factory.v2.rubric-reviewer@1.0.0": "5cdf9d20e2586e738bb1f959976571c92f559276ebe20b23b3fc91bf41bf90fe",
    "factory.v2.rubric-reviewer@1.1.0": "ac880260bdc8154e64438e00481d83bfe427accd055cb8023a99791407fb367e",
  };
  it("the ten module-level templates hash exactly as before the move", () => {
    for (const [ident, hash] of Object.entries(BEFORE)) { const [k, v] = ident.split("@"); expect(getPrompt(k, v).hash, ident).toBe(hash); }
  });
  it("the role prompts are the same role template with only the role name varying", () => {
    for (const role of ["CURRICULUM_ARCHITECT", "LEARNING_SCIENCE_DESIGNER", "LESSON_AUTHOR", "ASSESSMENT_DESIGNER", "PROJECT_PRACTICAL_DESIGNER", "MEDIA_ACCESSIBILITY", "INDEPENDENT_QUALITY_REVIEWER"])
      expect(getPrompt(`factory.v2.${role.toLowerCase()}`, "1.0.0").template).toBe(`You perform the ${role} role in the existing LiberiaLearn factory. Produce draft resources only. Never assert approval, human review, release, or official grades. Follow the pinned blueprint and resource contracts. Return only JSON {"resources":[]} with exactly the planned ResourceDraft objects (id, version, payload); no extra fields. Input: {{brief}}`);
  });
  it("the three p2b prompts equal what runFactoryReviewPanel built lazily before (same construction, current BASE_AGENTS)", () => {
    // VERBATIM copy of the template literal at lib/content-factory/v2/independentReview.ts:92 (6db95856).
    const legacy = (d: { system: string }) => `${d.system} Return JSON recommendation (APPROVE, REJECT, RETURN_FOR_REVISION, ESCALATE), confidence (0-100), rationale, and dimensions keyed by ${AI_REVIEW_DIMENSIONS.join(",")}, each with status (PASS, CONCERN, FAIL, NOT_APPLICABLE), severity, rationale, evidenceRefs. AI recommendation is advisory only. No human approval or release. Input: {{brief}}`.trim();
    const agents = BASE_AGENTS.filter((a) => a.specialty !== "WAEC_ALIGNMENT");
    expect(agents.map((a) => a.promptKey).sort()).toEqual(["p2b.ai.adjudicator.v1", "p2b.ai.curriculum-sme.v1", "p2b.ai.subject-sme.v1"]);
    for (const a of agents) expect(getPrompt(`factory.${a.promptKey}`, "1.0.0").template).toBe(legacy(a));
  });
  it("frozen text still matches the shared constants it was built from (a constant change must become a new prompt version)", () => {
    for (const v of ["1.0.0", "1.1.0"]) expect(getPrompt("factory.v2.rubric-reviewer", v).template).toContain(RUBRIC_REVIEW_CHECKS.join(", "));
  });
});

describe("the canary's 11 keys (rehearsal manifest 3194aedf) are current and locked at the version sent", () => {
  const SENT: Record<string, string> = {
    "curriculum.v2.lesson": "1.2.0", "factory.v2.curriculum_architect": "1.0.0", "factory.v2.learning_science_designer": "1.0.0",
    "factory.v2.assessment_designer": "1.0.0", "factory.v2.media_accessibility": "1.0.0", "factory.v2.project_practical_designer": "1.0.0",
    "factory.v2.answer-key-solver": "1.0.0", "factory.v2.rubric-reviewer": "1.1.0", "factory.p2b.ai.subject-sme.v1": "1.0.0",
    "factory.p2b.ai.curriculum-sme.v1": "1.0.0", "factory.p2b.ai.adjudicator.v1": "1.0.0",
  };
  // M1 C2 (T1 12-14): the five non-lesson authoring roles moved deliberately to the per-resource, contract-bearing 1.1.0.
  // SENT stays the historical canary-1 record; every sent version stays locked so canary-1 remains reproducible.
  const C2_BUMPED = ["factory.v2.curriculum_architect", "factory.v2.learning_science_designer", "factory.v2.assessment_designer",
    "factory.v2.media_accessibility", "factory.v2.project_practical_designer"];
  it("current governed versions name exactly the sent version (C2 keys exactly 1.1.0), and each is locked", () => {
    expect(Object.keys(SENT)).toHaveLength(11);
    for (const [k, v] of Object.entries(SENT)) {
      const current = (CURRENT_GOVERNED_PROMPT_VERSIONS as Record<string, string>)[k];
      expect(current, k).toBe(C2_BUMPED.includes(k) ? "1.1.0" : v);
      expect(LOCK.some((l) => l.key === k && l.version === v), `${k}@${v}`).toBe(true);
      expect(LOCK.some((l) => l.key === k && l.version === current), `${k}@${current}`).toBe(true);
    }
  });
});

describe("no factory prompt template embeds existing protected material (owner data-sharing ruling 12-13; Atlas checks the A6 payload)", () => {
  // Every prompt the live path can send, by its exact template text (lesson prompts by their system and user halves).
  const templates = listPrompts().filter((p) => p.key.startsWith("factory.") || p.key.startsWith("curriculum.v2.lesson"))
    .map((p) => [`${p.key}@${p.version}`, getPrompt(p.key, p.version).template] as const);
  it("the only runtime input of every template is {{brief}} (content reaches a provider only through the gated brief)", () => {
    expect(templates.length).toBeGreaterThanOrEqual(19);
    // System halves are fully static (no placeholder); every other template takes exactly {{brief}}.
    for (const [id, t] of templates) expect([...t.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).filter((n) => n !== "brief"), id).toEqual([]);
    expect(templates.filter(([, t]) => t.includes("{{brief}}")).length).toBeGreaterThanOrEqual(16);
  });
  it("no template contains any string of the repository's assessment and protected corpus", () => {
    // Corpus: every tracked curriculum package (assessment definitions, sealed exam inputs, Form B and item sources, answer keys),
    // every test fixture (incl. protected teacher-only fixtures) and the placement item bank; each quoted string of 30+ chars.
    // Excluded: curriculum/factory-model-proof/, recorded TRANSCRIPTS of these same prompts (they contain the prompt text itself).
    const files = execFileSync("git", ["ls-files", "curriculum", "__tests__/fixtures", "lib/placementAuthority/itemBank.ts"], { encoding: "utf8" })
      .split("\n").filter((f) => /\.(json|ts|txt)$/.test(f) && !f.startsWith("curriculum/factory-model-proof/"));
    const corpus = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/"((?:[^"\\\n]|\\.){30,})"/g)) {
      let text = m[1]; try { text = JSON.parse(`"${m[1]}"`); } catch { /* keep raw */ }
      corpus.add(text);
    }
    expect(files.length).toBeGreaterThan(450);
    expect(corpus.size).toBeGreaterThan(30000);
    const hits = templates.flatMap(([id, t]) => [...corpus].filter((c) => t.includes(c)).map((c) => `${id}:${createHash("sha256").update(c).digest("hex").slice(0, 12)}`));
    expect(hits).toEqual([]);
  });
});
