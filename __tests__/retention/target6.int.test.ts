/**
 * D-RET TARGET 6, controlled-clock proof (spec T1-D-RET-SPEC-20261113 §4.2; online milestone #31; founder decisions
 * 2026-11-14: targeted review + e2e-only item seed). Native PostgreSQL at connection_limit=1 (FD-1).
 *
 * REAL: next-action GET/POST route handlers (governed decision store, sealed session cookie, admission, real writer +
 * D-RET claim), the teacher class-retention route, the learner read + view model used by /learn/day, the school
 * calendar, and a governed G4 lesson published through the real curriculum mutation library (synthetic reviewer).
 * STUBBED: only requireRole (the next-auth session lookup; middleware/browser are out of scope for this suite).
 * CLOCK: vitest fake Date (setSystemTime per phase); timers are real. Items are the e2e-only seed (decision 2).
 *
 * Phases (a past school term week; Monrovia = UTC):
 *   day 0  Tue 2026-11-03: correct governed attempt (prior success); items A (due Tue 11-10) and B (due Wed 11-11 = closure).
 *   day 6  Mon 2026-11-09: A absent from the learner surface; targeted review refused; an ordinary (wrong) attempt claims nothing.
 *   day 7  Tue 2026-11-10: A present; teacher sees it DUE; completing it through the targeted review claims A ON_TIME and
 *          writes exactly ONE retentionProbe event; the teacher view updates (DONE, on time).
 *   closure case B: Wed 11-11 is a closure -> B absent; Thu 11-12 (next school day) -> B present.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PrismaClient } from "@prisma/client";

const session = vi.hoisted(() => ({ user: null as null | { id: string; role: string; schoolId: string; email?: string } }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  requireRole: vi.fn(async (...roles: string[]) => {
    if (!session.user) throw Object.assign(new Error("Unauthorized"), { status: 401 });
    if (!roles.includes(session.user.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return session.user;
  }),
}));

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_DRET_DB_TEST === "1" && ["postgres:", "postgresql:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /(?:dret|test)/i.test(url.pathname) &&
    url.searchParams.get("connection_limit") === "1";
} catch { /* No disposable PostgreSQL target. */ }
if (process.env.LL_DRET_DB_TEST === "1" && !admitted) throw new Error("D-RET native requires disposable loopback PostgreSQL with connection_limit=1");

const at = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const DAY0 = "2026-11-03", DAY6 = "2026-11-09", DAY7 = "2026-11-10", CLOSED = "2026-11-11", NEXT = "2026-11-12";

describe.skipIf(!admitted)("D-RET target 6: controlled clock, real routes (native, pool-1)", () => {
  let db: PrismaClient;
  let nextAction: typeof import("@/app/api/student/learning-authority/next-action/route");
  let teacherRoute: typeof import("@/app/api/teacher/classes/[classId]/retention/route");
  let learnerRetentionItems: typeof import("@/lib/retention/reads").learnerRetentionItems;
  let toDueReviewCards: typeof import("@/lib/retention/learnerSurface").toDueReviewCards;
  let release: NonNullable<ReturnType<typeof import("@/lib/learning-authority/publishedReleases").publishedReleaseForLearner>>;
  let inventoryObjective: (itemId: string, version: string) => string;
  let PROBE_TYPE: string;

  const p = `t6-${Date.now().toString(36)}`;
  const school = `${p}-school`, cls = `${p}-class`, teacherId = `${p}-teacher`, reviewerId = `${p}-reviewer`;
  const learnerUser = `${p}-learner`, student = `${p}-student`, work = `${p}-work`, content = `${p}-content`;
  const itemA = `${p}-item-A`, itemB = `${p}-item-B`;
  const asStudent = () => { session.user = { id: learnerUser, role: "STUDENT", schoolId: school }; };
  const asTeacher = () => { session.user = { id: teacherId, role: "TEACHER", schoolId: school }; };
  const clock = (day: string) => vi.setSystemTime(at(day));
  let objective = "";

  const get = (qs = "") => nextAction.GET(new NextRequest(`http://localhost/api/student/learning-authority/next-action${qs}`));
  async function answer(qs: string, correct: boolean, extra: Record<string, unknown> = {}) {
    const res = await get(qs);
    expect(res.status, `GET next-action${qs}`).toBe(200);
    const action = await res.json();
    expect(action.available).toBe(true);
    const cookie = res.cookies.get("governed_learning_action")?.value;
    expect(cookie).toBeTruthy();
    const item = release.items.find((i) => i.id === action.item.id && i.version === action.item.version)!;
    const answerIndex = correct ? item.correctIndex : (item.correctIndex + 1) % item.options.length;
    const post = await nextAction.POST(new NextRequest("http://localhost/api/student/learning-authority/next-action", {
      method: "POST", headers: { cookie: `governed_learning_action=${cookie}`, "content-type": "application/json" },
      body: JSON.stringify({ decisionId: action.decisionId, sessionId: action.sessionId, itemId: item.id, itemVersion: item.version, answerIndex, ...extra }),
    }));
    return { action, post, body: await post.json(), item };
  }
  const learnerCards = async () => toDueReviewCards(await learnerRetentionItems(db, { schoolId: school, studentId: student }, new Date()));
  const teacherView = async () => {
    asTeacher();
    const res = await teacherRoute.GET(new NextRequest(`http://localhost/api/teacher/classes/${cls}/retention`), { params: { classId: cls } });
    asStudent();
    expect(res.status).toBe(200);
    return res.json();
  };
  const probes = () => db.learningEvent.count({ where: { studentId: student, eventType: PROBE_TYPE,
    metadata: { path: ["canonicalEvent", "retentionProbe"], equals: true } } });
  const row = (id: string) => db.retentionScheduleItem.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    process.env.DRET_ENABLED = "true";
    vi.useFakeTimers({ toFake: ["Date"] });
    clock(DAY0);
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    nextAction = await import("@/app/api/student/learning-authority/next-action/route");
    teacherRoute = await import("@/app/api/teacher/classes/[classId]/retention/route");
    ({ learnerRetentionItems } = await import("@/lib/retention/reads"));
    ({ toDueReviewCards } = await import("@/lib/retention/learnerSurface"));
    ({ CANONICAL_MASTERY_EVENT_TYPE: PROBE_TYPE } = await import("@/lib/learning-state/studentLearningModel"));
    const { publishedReleaseForLearner } = await import("@/lib/learning-authority/publishedReleases");
    const { governedInventoryForRelease, resolveInventoryActivity } = await import("@/lib/learning-authority/governedInventoryRuntime");
    release = publishedReleaseForLearner(4)!;
    inventoryObjective = (itemId, version) => resolveInventoryActivity(governedInventoryForRelease(release), itemId, version).objectiveId;

    // Synthetic tenant, people, class and a school calendar with the closure on Wed 11-11.
    await db.school.create({ data: { id: school, name: "Synthetic D-RET target 6", timezone: "Africa/Monrovia" } });
    await db.user.createMany({ data: [
      { id: teacherId, email: `${teacherId}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: reviewerId, email: `${reviewerId}@synthetic.invalid`, role: "ADMIN", schoolId: school },
      { id: learnerUser, email: `${learnerUser}@synthetic.invalid`, role: "STUDENT", schoolId: school },
    ] });
    await db.student.create({ data: { id: student, userId: learnerUser, currentGrade: 4 } });
    await db.class.create({ data: { id: cls, schoolId: school, name: "Synthetic G4", subject: "MATH", teacherId } });
    await db.enrollment.create({ data: { id: `${p}-enr`, studentId: student, classId: cls } });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: null } });
    await db.scheduledWork.create({ data: { id: work, contentId: content, classId: cls, scheduledDate: at(DAY0), createdById: teacherId } });
    const year = await db.academicYear.create({ data: { schoolId: school, yearLabel: `${p}-2026-27`, startDate: at("2026-09-07"), endDate: at("2027-07-02"), isActive: true } });
    await db.term.create({ data: { academicYearId: year.id, name: "Term 1", startDate: at("2026-09-07"), endDate: at("2026-12-18") } });
    await db.schoolClosure.create({ data: { schoolId: school, date: CLOSED, reason: "Synthetic closure (target 6 case 2)", createdById: teacherId } });

    // The governed G4 lesson(s) the release binds, published through the real curriculum library (as the authoring
    // script does), approved by a synthetic reviewer on this disposable database only.
    const { createCurriculumContent } = await import("@/lib/curriculum/mutations/repository");
    const { appendCurriculumGovernanceEvent } = await import("@/lib/curriculum/mutations/governanceWriter");
    const { GRADE4_FRACTIONS_LESSON, GRADE4_FRACTIONS_LESSON_2026_2 } = await import("@/lib/curriculum/authority/grade4FractionsLesson");
    const bound = new Set(release.contentBindings.filter((b) => b.contentType === "LESSON").map((b) => b.contentId));
    // Provenance-tracked writes are opt-in (repository.provenanceWritersEnabled: P2A_PROVENANCE_WRITERS_DISABLED=false),
    // as in the authoring workflow; enabled only for this seed step and restored after it.
    const priorWriters = process.env.P2A_PROVENANCE_WRITERS_DISABLED;
    process.env.P2A_PROVENANCE_WRITERS_DISABLED = "false";
    try {
    for (const lesson of [GRADE4_FRACTIONS_LESSON, GRADE4_FRACTIONS_LESSON_2026_2].filter((l) => bound.has(l.contentId))) {
      if (await db.curriculumContent.findFirst({ where: { contentId: lesson.contentId } })) continue;
      const created = await createCurriculumContent({ contentId: lesson.contentId, title: lesson.title, grade: lesson.grade, subject: lesson.subject,
        contentType: lesson.contentType, status: "draft", version: lesson.version, payload: lesson.payload, learningObjectives: lesson.payload.objectives,
        moeAlignments: [{ code: lesson.standardCode, source: "LiberiaLearn curriculum authority" }], schoolId: null, visibility: "public",
      } as never, { revisionKind: "HUMAN_CREATE", originKind: "HUMAN_AUTHORED", actorUserId: reviewerId, authorUserId: reviewerId,
        actorLabel: "Synthetic target-6 reviewer", requestedCompleteness: "VERIFIED", auditAction: "t1.target6.synthetic_create", idempotencyKey: `${p}-${lesson.contentId}-create` } as never);
      const revisionId = (created as { revision: { id: string } | null }).revision?.id;
      if (!revisionId) throw new Error("target6_seed: governed lesson was created without a revision (provenance writers off?)");
      await appendCurriculumGovernanceEvent({ contentId: lesson.contentId, revisionId, eventType: "SUBMITTED", actorType: "USER", actorUserId: reviewerId,
        actorLabel: "Synthetic target-6 reviewer", reason: "Synthetic disposable-database submission.", idempotencyKey: `${p}-${lesson.contentId}-sub` } as never);
      await appendCurriculumGovernanceEvent({ contentId: lesson.contentId, revisionId, eventType: "APPROVED", actorType: "USER", actorUserId: reviewerId,
        actorLabel: "Synthetic target-6 reviewer", approvalBasis: "HUMAN_REVIEW", reviewAuthority: "PLATFORM", reviewerRoleSnapshot: "FOUNDER_CURRICULUM_REVIEWER",
        reviewerQualificationRef: `synthetic-reviewer:${reviewerId}`, reviewerQualificationSnapshot: { schemaVersion: 1, basis: "LIBERIALEARN_FOUNDER_REVIEW", userId: reviewerId },
        reason: "Synthetic disposable-database approval (target 6 test only).", idempotencyKey: `${p}-${lesson.contentId}-ok` } as never);
    }
    } finally {
      if (priorWriters === undefined) delete process.env.P2A_PROVENANCE_WRITERS_DISABLED; else process.env.P2A_PROVENANCE_WRITERS_DISABLED = priorWriters;
    }
    expect(bound.size, "the release binds at least one governed lesson").toBeGreaterThan(0);
    asStudent();
  }, 120_000);
  afterAll(async () => { vi.useRealTimers(); delete process.env.DRET_ENABLED; session.user = null; await db?.$disconnect(); });

  it("day 0 (Tue 11-03): a correct governed attempt is recorded; the retention items are seeded for its objective", async () => {
    clock(DAY0);
    const { post, body, item, action } = await answer("", true);
    expect(post.status).toBe(200);
    expect(body).toMatchObject({ correct: true, duplicate: false });
    objective = inventoryObjective(item.id, item.version);
    expect(action.action.itemId).toBe(item.id);
    const seed = (id: string, anchor: string, minDueDate: string, task: string) => ({ id, schoolId: school, studentId: student, classId: cls,
      scheduledWorkId: work, contentId: content, packageId: "pkg-t6", packageVersion: "2.0.0", packageHash: "a".repeat(64), taskId: task, objectiveId: objective,
      component: "RETENTION_REVIEW" as const, required: true, policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: at(anchor), minDueDate, firstDueOn: minDueDate });
    await db.retentionScheduleItem.createMany({ data: [seed(itemA, DAY0, DAY7, "t6-task-A"), seed(itemB, "2026-11-04", CLOSED, "t6-task-B")] });
    expect(await probes()).toBe(0);
    expect(await learnerCards()).toEqual([]);
  });

  it("day 6 (Mon 11-09): absent from the learner surface, the targeted review is refused, and an attempt earns no credit", async () => {
    clock(DAY6);
    expect(await learnerCards(), "day 6: nothing due").toEqual([]);
    const refused = await get(`?retentionItemId=${encodeURIComponent(itemA)}`);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({ error: "retention_review_unavailable" });
    const { post, body } = await answer("", false);
    expect(post.status).toBe(200);
    expect(body.correct).toBe(false);
    expect(await row(itemA)).toMatchObject({ completedAt: null, completedEvidenceId: null });
    expect(await probes(), "no retention credit on day 6").toBe(0);
  });

  it("day 7 (Tue 11-10): present; completing it claims A ON_TIME with exactly one retentionProbe; the teacher view updates", async () => {
    clock(DAY7);
    const cards = await learnerCards();
    expect(cards.map((c) => c.id), "day 7: A due, B not yet").toEqual([itemA]);
    expect(cards[0]).toMatchObject({ href: `/student/review/${encodeURIComponent(itemA)}`, late: false, optional: false });
    const before = await teacherView();
    expect(before.objectives).toEqual([expect.objectContaining({ objectiveId: objective,
      counts: expect.objectContaining({ DUE: 1, SCHEDULED: 1, DONE: 0 }), doneOnTime: 0 })]);

    const { action, post, body } = await answer(`?retentionItemId=${encodeURIComponent(itemA)}`, true, { retentionItemId: itemA });
    expect(action.retentionReview).toEqual({ itemId: itemA, state: "DUE", earnsRetentionCredit: true });
    expect(post.status).toBe(200);
    expect(body).toMatchObject({ correct: true, duplicate: false });
    const done = await row(itemA);
    expect(done).toMatchObject({ timeliness: "ON_TIME", dueOnAtCompletion: DAY7 });
    expect(done.completedEvidenceId).toBeTruthy();
    const evidence = await db.learningEvent.findUniqueOrThrow({ where: { id: done.completedEvidenceId! } });
    expect((evidence.metadata as { canonicalEvent: { retentionProbe: boolean } }).canonicalEvent.retentionProbe).toBe(true);
    expect(await probes(), "exactly one qualifying retentionProbe").toBe(1);

    const after = await teacherView();
    expect(after.objectives).toEqual([expect.objectContaining({ objectiveId: objective,
      counts: expect.objectContaining({ DONE: 1, DUE: 0, SCHEDULED: 1 }), doneOnTime: 1, doneLate: 0 })]);
    expect(await learnerCards(), "a completed review leaves the learner surface").toEqual([]);
  });

  it("closure case: B's day 7 (Wed 11-11) is a closure -> absent; next school day (Thu 11-12) -> present", async () => {
    clock(CLOSED);
    expect((await learnerCards()).map((c) => c.id)).toEqual([]);
    expect((await get(`?retentionItemId=${encodeURIComponent(itemB)}`)).status).toBe(404);
    clock(NEXT);
    expect((await learnerCards()).map((c) => c.id)).toEqual([itemB]);
    expect((await row(itemB)).completedAt).toBeNull();
    expect(await probes(), "still exactly one probe").toBe(1);
  });
});
