/**
 * M1 C2 evidence for Atlas (12-14): "Compare actual serialized messages for every role, resource, retry and reviewer to
 * approved recipients and schema-derived contracts, including constraints omitted by schema conversion. Retry codes only.
 * Keep keys out of unauthorized audiences, dependencies, diagnostics and blind-solver input. Supply locked versions,
 * hashes ... and worst-case token estimates." $0: mock transport, fixture content (never presented as AI output).
 * Set C2_INVENTORY_OUT=<path> to write the sanitized inventory (sizes and digests only; no message text).
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { AUTHORING_PROMPT_VERSION, authorDependencies, KEY_AUTHORIZED_KINDS, runModelFactory, SECTION_LESSON_PROJECTION, withoutFormativeKeys } from "@/lib/content-factory/v2/modelExecutors";
import { loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { authoringContract, LOST_IN_CONVERSION } from "@/lib/content-factory/v2/authoringContract";
import { protectedStrings } from "@/lib/assessment/v2/projection";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { fixtureRoleDrafts } from "./fixtures/factory/contractCompletePackage";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";
import { auditBody, auditBrief, jsonBlocks, PROTECTED_FIELD_NAMES, requestDigest, shortAnswersOf } from "./fixtures/factory/outboundAudit";
import { execFileSync } from "node:child_process";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const LOCK = (JSON.parse(readFileSync("lib/ai/prompts/prompt-manifest.lock.json", "utf8")).entries as { key: string; version: string; promptSha256: string }[]);
const blueprint = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const fixtureOptions = { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(),
  teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock): ask how many equal groups there are before naming the fraction.` };
const RETRY_TARGET = "g4-frac-obj4-quiz";
const CODE = /^[A-Za-z0-9_:.@\[\]\-]{1,240}$/;

type Req = { aiUsage?: { promptKey?: string; promptVersion?: string; promptHash?: string; route?: string }; messages: { content: unknown }[]; provider: string };
/** Teacher-guide section requests are labelled `<guide>#<section>` in the inventory (C2b). */
const unitOf = (body: string) => { const m = /SECTION CONTRACT \S+ for section (\S+) of (\S+)\./.exec(body); return m ? `${m[2]}#${m[1]}` : null; };
const sectionAttempt = (body: string) => (unitOf(body) ? (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt : null);
type Sent = { seq: number; key: string; version: string; hash: string; route: string; provider: string; body: string; resourceId: string | null; attempt: number | null;
  /** The exact structured request the transport received (for the request digest). */ request: unknown };

/** Failure injection: refuse (as malformed JSON) the named unit at the given attempt. Default: the quiz at attempt 1. */
type Fail = (unit: string, attempt: number) => boolean;
async function capture(fail: Fail = (u, a) => u === RETRY_TARGET && a === 1) {
  const fixture = mockProviders(blueprint, fixtureOptions);
  const sent: Sent[] = [];
  const complete = (async (req: Req) => {
    const body = req.messages.map((m) => String(m.content)).join("\n");
    const resourceId = /CONTRACT \S+ for resource (\S+) \(/.exec(body)?.[1] ?? null;
    const attempt = resourceId ? (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt : null;
    sent.push({ seq: sent.length, key: req.aiUsage?.promptKey ?? "", version: req.aiUsage?.promptVersion ?? "", hash: req.aiUsage?.promptHash ?? "",
      route: req.aiUsage?.route ?? "", provider: req.provider, body, resourceId, attempt, request: structuredClone(req) });
    // Forced refusals so the inventory includes real retry and deferral messages.
    if (resourceId && attempt !== null && fail(resourceId, attempt)) return { content: "not json", model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0, latencyMs: 1 };
    return (fixture as (r: unknown) => Promise<unknown>)(req);
  }) as never;
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z",
    complete, budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { sent, proof };
}
const briefOf = (s: Sent) => JSON.parse(s.body.slice(s.body.lastIndexOf("INPUT: ") + 7)) as Record<string, any>;
/** Protected strings of every assessment the package contains (answers, keys, rationales, model answers, feedback). */
const SECRETS = [...new Set(fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", fixtureOptions).flatMap((d) => {
  const p = d.payload as { kind: string; items?: never[]; specs?: never[] };
  return p.kind === "ASSESSMENT" ? protectedStrings(p.items ?? [], p.specs ?? []) : [];
}))].filter((s) => s.length >= 12); // long distinctive strings; short answers are checked by association (outboundAudit)
const SHORT = shortAnswersOf(fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", fixtureOptions).flatMap((d) => {
  const p = d.payload as { kind: string; specs?: never[] };
  return p.kind === "ASSESSMENT" ? (p.specs ?? []) : [];
}));
const kindOf = (id: string | null) => blueprint.resources.find((r) => r.id === id)?.kind ?? "";
/** Audiences allowed protected material: key-authorized authors (ANSWER_KEY/RUBRIC) and the rubric reviewer. */
const authorizedFor = (s: Sent) => (s.resourceId !== null && KEY_AUTHORIZED_KINDS.has(kindOf(s.resourceId))) || s.key === "factory.v2.rubric-reviewer";
const unitOfSent = (s: Sent) => s.resourceId ?? unitOf(s.body);
const attemptOfSent = (s: Sent) => s.attempt ?? sectionAttempt(s.body);
/** FIRST, RETRY (the unit was dispatched before) or FIRST_AFTER_DEFERRAL (held back at an earlier attempt). Null for reviewers. */
function dispatchKinds(sent: Sent[]) {
  const seen = new Set<string>();
  return sent.map((s) => {
    const u = unitOfSent(s), a = attemptOfSent(s);
    if (!u || a === null) return null;
    const kind = a === 1 ? "FIRST" : seen.has(u) ? "RETRY" : "FIRST_AFTER_DEFERRAL";
    seen.add(u);
    return kind;
  });
}
const deferredOf = (proof: Awaited<ReturnType<typeof capture>>["proof"]) => proof.result.events.filter((e) => e.error)
  .flatMap((e) => (e.error!.split(";").filter((c) => c.startsWith("dependency_unavailable:")).map((c) => ({ attempt: e.attempt, unit: c.split(":")[2], awaiting: c.split(":")[1] }))));

describe("C2 outbound message inventory (Atlas evidence)", async () => {
  const { sent, proof } = await capture();
  const authoring = sent.filter((s) => s.resourceId);

  it("every request names a locked prompt at the exact hash it sends", () => {
    for (const s of sent.filter((x) => x.key)) {
      const entry = LOCK.find((l) => l.key === s.key && l.version === s.version);
      expect(entry, `${s.key}@${s.version}`).toBeDefined();
      if (s.hash && !s.key.startsWith("curriculum.v2.lesson")) expect(s.hash, `${s.key}@${s.version}`).toBe(entry!.promptSha256);
    }
  });

  it("each planned non-lesson resource gets one first-attempt request carrying its own contract and exactly its dependencies", () => {
    const planned = blueprint.resources.filter((r) => r.kind !== "LESSON" && r.kind !== "TEACHER_GUIDE");
    for (const r of planned) {
      // quiz-followup's first request is attempt 2 (held back while the forced quiz refusal was repaired).
      const first = authoring.filter((s) => s.resourceId === r.id && s.attempt === (r.id === "g4-frac-obj4-quiz-followup" ? 2 : 1));
      expect(first, r.id).toHaveLength(1);
      expect(first[0].key).toBe(`factory.v2.${r.role.toLowerCase()}`);
      expect(first[0].version).toBe(AUTHORING_PROMPT_VERSION);
      expect(first[0].body).toContain(authoringContract(blueprint, r, loadOrderRules(blueprint)).text);
      const brief = briefOf(first[0]);
      expect(Object.keys(brief).sort()).toEqual(["attempt", "blueprint", "dependencies", "previousValidationCodes", "resource"]);
      expect(brief.resource.id).toBe(r.id);
      expect((brief.dependencies as { id: string }[]).map((d) => d.id).sort()).toEqual([...r.dependsOn].sort());
      if (r.id !== "g4-frac-obj4-quiz-followup") expect(brief.previousValidationCodes).toEqual([]);
    }
  });

  it("constraints lost in schema conversion are restated in every contract", () => {
    const common = LOST_IN_CONVERSION.filter((l) => !l.source.startsWith("activity validator.ts:16") && !l.source.startsWith("activity validator.ts:27"));
    for (const s of authoring) for (const l of common) expect(s.body, `${s.resourceId}: ${l.constraint}`).toContain(l.rule);
  });

  it("a retry carries validation codes only (no content), only for the refused resource; successes are not re-requested", () => {
    const retries = authoring.filter((s) => (s.attempt ?? 0) > 1);
    // The same-role dependent (quiz-followup) was held back, so it is the only other resource re-requested.
    expect(retries.map((s) => s.resourceId)).toEqual([RETRY_TARGET, "g4-frac-obj4-quiz-followup"]);
    expect(briefOf(retries[0]).previousValidationCodes).toEqual([`response_not_json:${RETRY_TARGET}`]);
    expect(briefOf(retries[1]).previousValidationCodes).toEqual([`dependency_unavailable:${RETRY_TARGET}:g4-frac-obj4-quiz-followup`]);
    for (const r of retries) for (const c of briefOf(r).previousValidationCodes as string[]) expect(c).toMatch(CODE);
  });

  it("protected answer material reaches only key-authorized authors; never the solver, the lesson or other authors", () => {
    expect(SECRETS.length).toBeGreaterThan(0);
    const kindOf = (id: string | null) => blueprint.resources.find((r) => r.id === id)?.kind ?? "";
    for (const s of sent) {
      const leaked = SECRETS.filter((x) => s.body.includes(x)).length;
      const authorized = s.resourceId !== null && KEY_AUTHORIZED_KINDS.has(kindOf(s.resourceId));
      if (!authorized && !s.route.includes("p2b") && s.key !== "factory.v2.rubric-reviewer") expect(leaked, `${s.key} ${s.resourceId ?? ""}`).toBe(0);
    }
    expect(sent.filter((s) => s.key === "factory.v2.answer-key-solver").every((s) => SECRETS.every((x) => !s.body.includes(x)))).toBe(true);
  });

  it("withheld specs are explicit for non-authorized authors that depend on an assessment", () => {
    const followup = authoring.find((s) => s.resourceId === "g4-frac-obj4-quiz-followup" && s.attempt === 2)!; // attempt 1 was held back
    const quiz = (briefOf(followup).dependencies as { id: string; payload: Record<string, unknown> }[]).find((d) => d.id === "g4-frac-obj4-quiz")!;
    expect(quiz.payload.specs).toBeUndefined();
    expect(quiz.payload.specsWithheld).toBe("PROTECTED_NOT_AUTHORIZED_FOR_THIS_RESOURCE");
    const key = authoring.find((s) => s.resourceId === "g4-frac-obj4-answer-key" && s.attempt === 1)!;
    expect((briefOf(key).dependencies as { payload: Record<string, unknown> }[])[0].payload.specs).toBeDefined();
  });

  it("Atlas (a)+(d): every row is bound to the exact structured request, its receipt and this execution", () => {
    expect(proof.receipts).toHaveLength(sent.length);
    sent.forEach((s, i) => expect(requestDigest(s.request), `seq ${i}`).toBe(proof.receipts[i].requestHash));
    const one = sent[1].request as { messages: { role: string }[]; modelOverride: string; maxTokens: number };
    expect(one.messages.map((m) => m.role)).toEqual(["user"]);
    expect(one.modelOverride).toBeTruthy();
    expect(one.maxTokens).toBe(8000);
  });

  it("Atlas (b): typed protected fields and short-answer associations reach only authorized audiences", () => {
    expect(SHORT.length).toBeGreaterThan(0);
    for (const s of sent) {
      if (authorizedFor(s)) continue;
      const f = auditBody(s.body, SHORT);
      expect(f.typedFields, `${s.key} ${unitOfSent(s) ?? ""}`).toEqual([]);
      expect(f.associations, `${s.key} ${unitOfSent(s) ?? ""}`).toEqual([]);
    }
  });

  it("T2 (4) + Atlas (d): writes the sanitized inventory with dispatch kinds, deferrals, role attempts and data classes", () => {
    const kinds = dispatchKinds(sent);
    const rows = sent.map((s, i) => {
      const audit = auditBody(s.body, SHORT);
      const req = s.request as { modelOverride?: string; maxTokens?: number; responseFormat?: string; forceSmartTier?: boolean; messages: { role: string }[] };
      return { seq: s.seq, recipient: s.route === "factory-p2b-review" ? `reviewer:${s.key}` : s.key, version: s.version, provider: s.provider,
        model: req.modelOverride ?? null, settings: { responseFormat: req.responseFormat ?? null, forceSmartTier: req.forceSmartTier ?? null, maxTokens: req.maxTokens ?? null },
        messageRoles: req.messages.map((m) => m.role), unit: unitOfSent(s), attempt: attemptOfSent(s), dispatchKind: kinds[i],
        requestDigest: requestDigest(s.request), receiptRequestHash: proof.receipts[i].requestHash, receiptStatus: proof.receipts[i].status,
        chars: s.body.length, estTokensAt3: Math.ceil(s.body.length / 3), bodySha256: createHash("sha256").update(s.body).digest("hex"),
        authorizedForProtected: authorizedFor(s),
        dataClasses: { protectedStrings: SECRETS.filter((x) => s.body.includes(x)).length, typedProtectedFields: audit.typedFields.length,
          shortAnswerAssociations: audit.associations.length, FORMATIVE_KEY: audit.formativeKeys, LESSON_FORMATIVE_FEEDBACK: audit.lessonFormativeFeedback } };
    });
    expect(rows.every((r) => r.requestDigest === r.receiptRequestHash)).toBe(true);
    // CoS 12-14: formative answer keys reach NO audience; lesson formative feedback is an explicit, reported class.
    expect(rows.filter((r) => r.dataClasses.FORMATIVE_KEY > 0).map((r) => r.unit)).toEqual([]);
    expect(rows.filter((r) => r.dataClasses.LESSON_FORMATIVE_FEEDBACK > 0).length).toBeGreaterThan(0);
    expect(proof.result.status).not.toBe("FAILED");
    const roleAttempts = proof.result.events.map((e) => `${e.role}#${e.attempt}`);
    const unitDispatches = rows.filter((r) => r.unit).length;
    expect(rows.filter((r) => r.dispatchKind === "RETRY").map((r) => r.unit)).toEqual([RETRY_TARGET]);
    expect(rows.filter((r) => r.dispatchKind === "FIRST_AFTER_DEFERRAL").map((r) => r.unit)).toEqual(["g4-frac-obj4-quiz-followup"]);
    expect(deferredOf(proof)).toEqual([{ attempt: 1, unit: "g4-frac-obj4-quiz-followup", awaiting: RETRY_TARGET }]);
    if (process.env.C2_INVENTORY_OUT) {
      const candidateCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim() !== "";
      writeFileSync(process.env.C2_INVENTORY_OUT, JSON.stringify({ order: ORDER, candidateCommit, workingTreeDirty: dirty, executionId: proof.runId,
        proofHash: proof.proofHash, orderRules: proof.orderRules, calls: rows.length, unitDispatches, roleAttempts, deferredUnits: deferredOf(proof), rows }, null, 1) + "\n");
    }
  });

  it("every author receives a lesson dependency without formativeKey but with its formative questions", () => {
    for (const s of authoring.filter((x) => x.body.includes("INPUT: "))) {
      for (const d of (briefOf(s).dependencies ?? []) as { id: string; payload: unknown; projection?: string }[]) {
        expect(auditBrief(d.payload, SHORT).formativeKeys, `${s.resourceId} <- ${d.id}`).toBe(0);
        if (d.id === "g4-frac-obj4-lesson") { expect(d.projection).toBe(SECTION_LESSON_PROJECTION); expect(JSON.stringify(d.payload)).toContain('"prompt"'); }
      }
    }
  });
  it("teacher-guide sections: six requests; each carries only the plan, its own section, the pinned lesson and its codes", () => {
    const sections = sent.filter((s) => s.key === "factory.v2.teacher_guide_section");
    expect(sections).toHaveLength(6);
    const ids = sections.map((s) => briefOf(s).section.sectionId);
    expect(new Set(ids).size).toBe(6);
    for (const s of sections) {
      const brief = briefOf(s);
      expect(Object.keys(brief).sort()).toEqual(["attempt", "lesson", "plan", "previousValidationCodes", "section"]);
      expect(brief.lesson.id).toBe("g4-frac-obj4-lesson");
      expect(s.body).not.toMatch(/"specs"\s*:/); // no protected scoring contracts, no sibling sections
      for (const other of ids.filter((x) => x !== brief.section.sectionId)) expect(s.body).not.toContain(`"sectionId":"${other}","planDigest"`);
      expect(SECRETS.filter((x) => s.body.includes(x))).toEqual([]);
      // CoS 12-14 data minimisation: no formative answer keys in any section brief (explicit exclusion).
      expect(brief.lesson.projection).toBe(SECTION_LESSON_PROJECTION);
      expect(auditBody(s.body, SHORT).formativeKeys).toBe(0);
    }
  });
});

describe("follow-up under the real bounded retry policy (T2 4)", () => {
  const followup = "g4-frac-obj4-quiz-followup";
  it("quiz succeeds, follow-up fails once: only the follow-up is retried (RETRY); the quiz is not re-dispatched", async () => {
    const { sent, proof } = await capture((u, a) => u === followup && a === 1);
    const kinds = dispatchKinds(sent);
    expect(sent.filter((s) => s.resourceId === "g4-frac-obj4-quiz")).toHaveLength(1);
    expect(sent.map((s, i) => [unitOfSent(s), kinds[i]]).filter(([, k]) => k === "RETRY")).toEqual([[followup, "RETRY"]]);
    expect(deferredOf(proof)).toEqual([]);
    expect(proof.result.status).not.toBe("FAILED");
  });
  it("quiz fails once (follow-up deferred), then the follow-up fails at attempt 2: FAILED, no third attempt", async () => {
    const { sent, proof } = await capture((u, a) => (u === RETRY_TARGET && a === 1) || (u === followup && a === 2));
    expect(sent.filter((s) => s.resourceId === followup).map((s) => s.attempt)).toEqual([2]);
    expect(deferredOf(proof)).toEqual([{ attempt: 1, unit: followup, awaiting: RETRY_TARGET }]);
    expect(proof.result.status).toBe("FAILED");
    expect(sent.some((s) => (s.attempt ?? 0) > 2)).toBe(false);
  });
});

describe("independent negative controls (Atlas c)", () => {
  const item = { itemId: "q-1", stimulus: { text: "How many of the 8 counters are shaded? 3" }, options: [{ id: "a" }, { id: "b" }] };
  const SA = [{ itemId: "q-1", answers: ["b", "3"] }];
  it("the typed-field mirror is complete against projection.ts", () => {
    const src = readFileSync("lib/assessment/v2/projection.ts", "utf8");
    const names = /const LEAK_FIELD_PATTERN = \/"\(([^)]+)\)"/.exec(src)![1].split("|").map((n) => n.replace("?", ""));
    for (const n of names) expect(PROTECTED_FIELD_NAMES.some((x) => x === n || x.startsWith(n))).toBe(true);
  });
  it("a typed protected field is found at any depth", () => {
    expect(auditBrief({ dependencies: [{ payload: { items: [{ ...item, correctOptionId: "b" }] } }] }, SA).typedFields).toEqual(["$.dependencies[0].payload.items[0].correctOptionId"]);
  });
  it("a one-character answer associated with its item outside learner-visible text is found; visible text is not", () => {
    expect(auditBrief({ items: [{ ...item, note: "b" }] }, SA).associations).toEqual(["$.items[0]:q-1"]);
    expect(auditBrief({ items: [item] }, SA).associations).toEqual([]); // "3" and "b" only in stimulus/options
  });
  it("embedded JSON in prose is audited; an unparseable leak is still caught by the raw typed-field scan", () => {
    expect(jsonBlocks('Solve this {"items":[{"itemId":"q-1","note":"b"}]} then {not json}')).toHaveLength(1);
    expect(auditBody('Solve this {"items":[{"itemId":"q-1","note":"b"}]}', SA).associations).toEqual(["$.items[0]:q-1"]);
    expect(auditBody('broken {"correctOptionId": "b", ', SA).typedFields).toEqual(["raw.correctOptionId"]);
  });
  it("JSON Schema declarations of protected field names are not data; the same name with a value is", () => {
    const schema = { type: "object", properties: { correctOptionId: { type: "string" } } };
    expect(auditBrief({ contract: schema }, SA).typedFields).toEqual([]);
    expect(auditBrief({ contract: schema, items: [{ correctOptionId: "b" }] }, SA).typedFields).toEqual(["$.items[0].correctOptionId"]);
  });
  it("feedbackPolicy timing enums are not answers; answer content under the same names is", () => {
    expect(auditBrief({ items: [{ feedbackPolicy: { explanation: "AFTER_RESPONSE", correctAnswer: "NEVER" } }] }, SA).typedFields).toEqual([]);
    expect(auditBrief({ items: [{ feedbackPolicy: { explanation: "Because 3 of 8 are shaded", correctAnswer: "3/8" } }] }, SA).typedFields)
      .toEqual(["$.items[0].feedbackPolicy.explanation", "$.items[0].feedbackPolicy.correctAnswer"]);
  });
  it("the section lesson projection removes formativeKey at any depth and keeps teaching content", () => {
    const lesson = { scenes: [{ teaching: { blocks: [{ prompt: "Which shows 2/8?", formativeKey: { expectedOptionId: "a" }, parts: [{ formativeKey: { expectedOptionId: "b" }, hint: "count all" }] }] } }] };
    const out = withoutFormativeKeys(lesson);
    expect(auditBrief(out, SA).formativeKeys).toBe(0);
    expect(auditBrief(lesson, SA).formativeKeys).toBe(2);
    expect(JSON.stringify(out)).toContain("Which shows 2/8?");
    expect(JSON.stringify(out)).toContain("count all");
  });
  it("authorDependencies strips formativeKey only where present and marks the projection (negative control)", () => {
    const res = { kind: "QUIZ", dependsOn: ["l", "x"] };
    const out = authorDependencies(res, [{ id: "l", payload: { items: [{ prompt: "p", formativeKey: { expectedOptionId: "a" } }] } }, { id: "x", payload: { a: 1 } }]);
    expect(out[0]).toEqual({ id: "l", payload: { items: [{ prompt: "p" }] }, projection: SECTION_LESSON_PROJECTION });
    expect(out[1]).toEqual({ id: "x", payload: { a: 1 } });
  });
  it("lesson option feedback and corrections are counted as LESSON_FORMATIVE_FEEDBACK", () => {
    expect(auditBrief({ options: [{ id: "a", feedback: "Yes, 2 of 8." }], correction: "Count all first." }, SA).lessonFormativeFeedback).toBe(2);
    expect(auditBrief({ options: [{ id: "a" }] }, SA).lessonFormativeFeedback).toBe(0);
  });
  it("formativeKey is reported as its own data class", () => {
    expect(auditBrief({ lesson: { checks: [{ formativeKey: { expectedOptionId: "a" } }] } }, SA).formativeKeys).toBe(1);
  });
  it("a request mutated after dispatch no longer matches its digest", () => {
    const req = { provider: "openai", messages: [{ role: "user", content: "x" }], maxTokens: 8000 };
    expect(requestDigest({ ...req, maxTokens: 7999 })).not.toBe(requestDigest(req));
    expect(requestDigest({ ...req, messages: [{ role: "system", content: "x" }] })).not.toBe(requestDigest(req));
  });
});
