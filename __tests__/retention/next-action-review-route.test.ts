/**
 * D-RET targeted review x /api/student/learning-authority/next-action (founder decision 2026-11-14).
 *  - DRET off: ?retentionItemId is ignored (no review lookup; ordinary decision key); a POST body carrying
 *    retentionItemId is refused exactly like any unknown key today (400).
 *  - DRET on, GET ?retentionItemId=<own DUE/MISSED item>: the decision is made under the item's own idempotency key and
 *    restricted to the objective's candidates; the response says it is a retention review (state + credit), nothing else.
 *  - Not the learner's / not due / unknown: a non-disclosing 404 retention_review_unavailable; never an unrelated activity.
 *  - No reviewed resource for the objective: available:false, status RETENTION_REVIEW_NO_RESOURCE.
 *  - POST with retentionItemId re-resolves the target and recomputes the SAME restricted decision; the sealed session's
 *    decisionId must match (so a review session cannot be answered as an ordinary one, nor the reverse).
 * Boundaries are mocked (auth, db, decision store, review target, session cookie, writer); the decision and target
 * logic have their own suites (decision-restriction.test.ts, review-target.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  decide: vi.fn(), target: vi.fn(), append: vi.fn(), open: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => ({ id: "user-a", role: "STUDENT", schoolId: "school-a" })) }));
vi.mock("@/lib/db", () => ({ prisma: {
  student: { findFirst: vi.fn(async () => ({ id: "student-a", currentGrade: 4 })) },
  // The governed lesson bound to the concept: payload carries the binding hash, read back by the stubbed digest below.
  curriculumContent: { findFirst: vi.fn(async ({ where }: { where: { contentId: string } }) => {
    const { publishedReleaseForLearner: rel } = await import("@/lib/learning-authority/publishedReleases");
    const cb = rel(4)!.contentBindings.find((c) => c.contentId === where.contentId && c.contentType === "LESSON");
    return cb ? { contentId: cb.contentId, payload: { __sha: cb.contentSha256 ?? null } } : null;
  }) },
} }));
vi.mock("@/lib/learning-authority/learningDecisionStore", () => ({ decideLearningAction: m.decide }));
vi.mock("@/lib/retention/reviewTarget", () => ({ resolveRetentionReviewTarget: m.target }));
vi.mock("@/lib/learning-state/masteryWriter", () => ({ appendCanonicalMasteryUpdate: m.append }));
vi.mock("@/lib/learning-authority/releases/grade4Math2026_2", async (orig) => ({
  ...(await orig<typeof import("@/lib/learning-authority/releases/grade4Math2026_2")>()),
  lessonPayloadSha256: (payload: { __sha?: string | null }) => payload?.__sha ?? "",
}));
vi.mock("@/lib/learning-authority/diagnosticSession", () => ({ sealDiagnosticSession: vi.fn(() => "sealed"), openDiagnosticSession: m.open }));

import { GET, POST } from "@/app/api/student/learning-authority/next-action/route";
import { publishedReleaseForLearner } from "@/lib/learning-authority/publishedReleases";
import { deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";

const release = publishedReleaseForLearner(4)!;
const binding = release.bindings[0];
const item = release.items.find((i) => i.id === binding.itemId)!;
const candidate = `${binding.id}:${item.context.toLowerCase()}`;
const decisionFor = (id: string) => ({ decision: { id, status: "SELECTED", learnerStateRevision: "rev", ontologyReleaseIdentity: "x",
  action: { id: candidate, conceptId: binding.conceptId, itemId: item.id, kind: item.context, reason: "r" } }, recommendation: { id: "rec" } });
const TARGET = { ok: true, itemId: "item-1", objectiveId: "obj-1", state: "DUE", earnsRetentionCredit: true,
  candidateIds: [candidate], idempotencyKey: "student-retention-review-v1:0123456789abcdef0123456789abcdef" } as const;
const get = (qs = "") => GET(new NextRequest(`http://localhost/api/student/learning-authority/next-action${qs}`));
const post = (body: Record<string, unknown>) => POST(new NextRequest("http://localhost/api/student/learning-authority/next-action",
  { method: "POST", body: JSON.stringify(body), headers: { cookie: "governed_learning_action=sealed" } }));
const answer = (decisionId: string, extra: Record<string, unknown> = {}) => ({ decisionId, sessionId: decisionId, itemId: item.id,
  itemVersion: item.version, answerIndex: item.correctIndex, ...extra });
const sessionFor = (decisionId: string) => ({ sessionId: decisionId, decisionId, ontologyReleaseId: release.id,
  ontologyReleaseIdentity: deterministicReleaseIdentity(release), itemId: item.id, itemVersion: item.version });

beforeEach(() => {
  vi.clearAllMocks();
  m.decide.mockImplementation(async (input: { idempotencyKey: string }) => decisionFor(`decision-${input.idempotencyKey}`));
  m.target.mockResolvedValue(TARGET);
});
afterEach(() => { delete process.env.DRET_ENABLED; });

describe("DRET off: unchanged", () => {
  it("GET ignores ?retentionItemId: no review lookup, ordinary decision key, no restriction", async () => {
    const res = await get("?retentionItemId=item-1");
    expect(res.status).toBe(200);
    expect(m.target).not.toHaveBeenCalled();
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "student-next-action-v2" }));
    expect(m.decide.mock.calls[0][0].availableCandidateIds).toBeUndefined();
    expect((await res.json()).retentionReview).toBeUndefined();
  });
  it("POST with retentionItemId is refused as an unknown key (400), as today", async () => {
    expect((await post(answer("decision-x", { retentionItemId: "item-1" }))).status).toBe(400);
  });
});

describe("DRET on: targeted review", () => {
  beforeEach(() => { process.env.DRET_ENABLED = "true"; });

  it("GET with an own DUE item: restricted decision under the item's key; response marks the review", async () => {
    const res = await get("?retentionItemId=item-1");
    expect(res.status).toBe(200);
    expect(m.target).toHaveBeenCalledWith(expect.anything(), { schoolId: "school-a", studentId: "student-a" }, "item-1", expect.any(Date), release);
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: TARGET.idempotencyKey, availableCandidateIds: [candidate] }));
    const body = await res.json();
    expect(body.available).toBe(true);
    expect(body.retentionReview).toEqual({ itemId: "item-1", state: "DUE", earnsRetentionCredit: true });
  });

  it("GET without the hint is the ordinary decision even with DRET on", async () => {
    await get();
    expect(m.target).not.toHaveBeenCalled();
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "student-next-action-v2" }));
  });

  it("GET with a foreign / not-due / unknown item: non-disclosing 404, no decision is made", async () => {
    m.target.mockResolvedValue({ ok: false, code: "NOT_AVAILABLE" });
    const res = await get("?retentionItemId=item-x");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "retention_review_unavailable" });
    expect(m.decide).not.toHaveBeenCalled();
  });

  it("GET for an objective without a reviewed resource: available false, never another activity", async () => {
    m.target.mockResolvedValue({ ok: false, code: "NO_RESOURCE" });
    const res = await get("?retentionItemId=item-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: false, status: "RETENTION_REVIEW_NO_RESOURCE" });
    expect(m.decide).not.toHaveBeenCalled();
  });

  it("POST with retentionItemId recomputes the SAME restricted decision and writes the evidence", async () => {
    const id = `decision-${TARGET.idempotencyKey}`;
    m.open.mockReturnValue(sessionFor(id));
    m.append.mockResolvedValue({ duplicate: false, update: { state: { scope: {}, mastery: {} } } });
    const res = await post(answer(id, { retentionItemId: "item-1" }));
    expect(m.decide).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: TARGET.idempotencyKey, availableCandidateIds: [candidate] }));
    expect(m.append).toHaveBeenCalledTimes(1);
    expect(res.status).not.toBe(409);
  });

  it("POST: a review session answered WITHOUT the hint is stale (409); an ordinary session answered WITH it is stale (409)", async () => {
    const reviewId = `decision-${TARGET.idempotencyKey}`;
    m.open.mockReturnValue(sessionFor(reviewId));
    expect((await post(answer(reviewId))).status).toBe(409);
    const ordinaryId = "decision-student-next-action-v2";
    m.open.mockReturnValue(sessionFor(ordinaryId));
    expect((await post(answer(ordinaryId, { retentionItemId: "item-1" }))).status).toBe(409);
    expect(m.append).not.toHaveBeenCalled();
  });

  it("POST with a hint that no longer resolves (e.g. excused meanwhile): 404, nothing written", async () => {
    const id = `decision-${TARGET.idempotencyKey}`;
    m.open.mockReturnValue(sessionFor(id));      // a valid sealed review session; the item stopped resolving since
    m.target.mockResolvedValue({ ok: false, code: "NOT_AVAILABLE" });
    const res = await post(answer(id, { retentionItemId: "item-1" }));
    expect(res.status).toBe(404);
    expect(m.append).not.toHaveBeenCalled();
  });
});
