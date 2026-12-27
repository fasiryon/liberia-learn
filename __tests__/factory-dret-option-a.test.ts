/**
 * D-RET option A (T1 12-13, CoS GO; Atlas 12-13 pre-provider blocker). The REAL path, keyless and synthetic:
 * registered AR1 v9 order -> package plan (every measured task resolves to an implemented delivery path) -> keyless mock
 * package -> the FOLLOW_UP_15 Assessment V2 forms GAM REGISTER accepts -> placed on the next SCHOOL day's maths period
 * (before new teaching) of the existing A/B school day; optional enrichment in the lesson day's SUPPORT block.
 * No key, provider, spend, database or record write (the modules are pure; asserted).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { toGamAssessment } from "@/lib/content-factory/v2/gamAssessmentAdapter";
import { dretComponentFor, isPlanLiveEligible, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { deliveryPathFor, enrichmentTasks, followUpDeliveries, homeworkDeliveries, homeworkTasksOf } from "@/lib/content-factory/v2/deliveryPaths";
import { carryForward, followUpAttemptKey, homeworkAttemptKey, placeEnrichment, placeFollowUp, placeHomework } from "@/lib/learner-experience/day/followUp";
import { evaluateAssessmentBlueprint } from "@/lib/curriculum/excellence/assessmentBlueprint";
import { itemState, minDueDate, MIN_DELAY_DAYS } from "@/lib/retention/schedulePolicy";
import { schoolDayFromResolved, type SchoolDay } from "@/lib/learner-experience/day/schoolDay";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const built = () => buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const pkg = async () => {
  const blueprint = built();
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-13T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(), teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock).` }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { blueprint, artifacts: proof.result.artifacts };
};

// The existing G4 resolved day (A) and a B-day of the same timetable rotated by two periods: maths moves P1 -> P5 (A/B rotation, synthetic).
const dayA = schoolDayFromResolved(JSON.parse(readFileSync("curriculum/program/stem-v1/resolved-days/g4-day1.json", "utf8")));
const rotate = (day: SchoolDay, planId: string): SchoolDay => {
  const courses = day.blocks.filter((b) => b.kind === "PERIOD").map((b) => b.course);
  const rotated = [...courses.slice(2), ...courses.slice(0, 2)]; let i = 0;
  return { ...day, planId, blocks: day.blocks.map((b) => (b.kind === "PERIOD" ? { ...b, id: b.id.replace(day.planId, planId), course: rotated[i++] } : { ...b, id: b.id.replace(day.planId, planId) })) };
};
const dayB = rotate(dayA, "stem1-g4-dayB");
const mathA = dayA.blocks.find((b) => b.kind === "PERIOD" && b.course === "MATH")!;
// Thursday 2027-01-07 lesson; Friday 2027-01-08 is a closure, so the next SCHOOL day is Monday 2027-01-11.
const calendar = { timezone: "Africa/Monrovia", terms: [{ start: "2027-01-04", end: "2027-03-31" }], closures: ["2027-01-08"] };

describe("AR1 v10: every measured task resolves to an implemented delivery path", () => {
  it("deliveryPending is EMPTY for the right reasons: every task has a path and every safety control is registered (6fcb9e09)", () => {
    const bp = built(), plan = validatePackagePlan(bp), v11 = bp.packageRequirements!.orderV11!, hw = homeworkTasksOf(bp);
    expect(plan.deliveryPending).toEqual([]);
    expect(bp.assessmentPlan.filter((t) => deliveryPathFor(t, v11, dretComponentFor, hw) === null).map((t) => t.id)).toEqual([]);
    // Reverting the homework ruling brings back exactly D-RET:g4-frac-obj4-hw-practice (proved on real order bytes below,
    // "missing: timing left END_OF_LESSON"), so the emptiness is caused by the implemented path, not by a relaxed check.
  });
  it("path per task", () => {
    const bp = built(), v11 = bp.packageRequirements!.orderV11!;
    expect(Object.fromEntries(bp.assessmentPlan.map((t) => [t.id, deliveryPathFor(t, v11, dretComponentFor, homeworkTasksOf(bp))]))).toEqual({
      "g4-frac-obj4-lesson-guided": "LESSON", "g4-frac-obj4-cw-identify": "LESSON", "g4-frac-obj4-cw-find": "LESSON",
      "g4-frac-obj4-quiz-selected": "LESSON", "g4-frac-obj4-quiz-produced": "LESSON",
      "g4-frac-obj4-quiz-explain": "FOLLOW_UP", "g4-frac-obj4-transfer-new": "FOLLOW_UP",
      "g4-frac-obj4-hw-practice": "HOMEWORK", "g4-frac-obj4-retention-7d": "D_RET", "g4-frac-obj4-extension-optional": "ENRICHMENT" });
  });
  it("the v8 labelling (END_OF_LESSON in a next-day window) is pending for BOTH follow-up tasks, not only transfer (under-report fixed)", () => {
    const bp = built(), v11 = bp.packageRequirements!.orderV11!;
    for (const id of ["g4-frac-obj4-quiz-explain", "g4-frac-obj4-transfer-new"]) {
      const t = { ...bp.assessmentPlan.find((x) => x.id === id)!, timing: "END_OF_LESSON" as const };
      expect(deliveryPathFor(t, v11, dretComponentFor, homeworkTasksOf(bp))).toBeNull();
    }
  });
  it("NEXT_SCHOOL_DAY in a window that does not say 'next school day' is pending (no guessing)", () => {
    const bp = built(), v11 = bp.packageRequirements!.orderV11!;
    const t = { ...bp.assessmentPlan.find((x) => x.id === "g4-frac-obj4-transfer-new")! };
    const moved = { ...v11, deliveryWindows: { ...v11.deliveryWindows, FOLLOW_UP_15: { ...v11.deliveryWindows.FOLLOW_UP_15, when: "after lunch" } } };
    expect(deliveryPathFor(t, moved, dretComponentFor, homeworkTasksOf(bp))).toBeNull();
  });
});

describe("the real path: Assessment V2 forms placed on the next school day", () => {
  it("each FOLLOW_UP_15 delivery is exactly one GAM form with only its own items", async () => {
    const { blueprint, artifacts } = await pkg();
    const deliveries = followUpDeliveries(blueprint);
    expect(deliveries.map((d) => [d.resourceId, d.window, d.minutes, d.taskIds])).toEqual([
      ["g4-frac-obj4-quiz-followup", "FOLLOW_UP_15", 15, ["g4-frac-obj4-quiz-explain"]],
      ["g4-frac-obj4-transfer", "FOLLOW_UP_15", 15, ["g4-frac-obj4-transfer-new"]]]);
    for (const d of deliveries) {
      const form = toGamAssessment({ blueprint, artifacts, resourceId: d.resourceId, window: d.window });
      const items = blueprint.assessmentPlan.filter((t) => d.taskIds.includes(t.id)).flatMap((t) => t.itemIds).sort();
      expect([...form.provenance.itemIds].sort()).toEqual(items);
      expect(form.provenance.window).toBe("FOLLOW_UP_15");
    }
  });
  it("placed at the start of the next SCHOOL day's maths period (skips the closure and the weekend), 15 shared minutes", () => {
    const p = placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })!;
    expect([p.dueDate, p.planId, p.slot, p.position, p.minutes]).toEqual(["2027-01-11", "stem1-g4-dayB", "P5", "BEFORE_NEW_TEACHING", 15]);
    expect(p.deliveries).toHaveLength(2);
  });
  it("refuses the wrong day, and falls back to SUPPORT only when the next day has no maths period", () => {
    const deliveries = followUpDeliveries(built());
    expect(() => placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-08", deliveries })).toThrow("follow_up_day_mismatch");
    const noMath: SchoolDay = { ...dayB, blocks: dayB.blocks.map((b) => (b.course === "MATH" ? { ...b, course: "SCIENCE" } : b)) };
    expect(placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: noMath, nextDate: "2027-01-11", deliveries })!.position).toBe("SUPPORT_BLOCK");
    const shortSupport: SchoolDay = { ...noMath, blocks: noMath.blocks.map((b) => (b.kind === "SUPPORT" ? { ...b, end: "14:30" } : b)) };
    expect(() => placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: shortSupport, nextDate: "2027-01-11", deliveries })).toThrow("follow_up_no_block");
    expect(() => placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-03-31", calendar, nextDay: dayB, nextDate: "2027-04-01", deliveries })).toThrow("follow_up_calendar_missing");
  });
  it("optional enrichment is offered in the lesson day's SUPPORT block, optional and never counted", () => {
    const e = placeEnrichment({ lessonDay: dayA, lessonBlock: mathA, taskIds: enrichmentTasks(built()) })!;
    expect([e.slot, e.optional, e.counted, e.taskIds]).toEqual(["SUPPORT", true, false, ["g4-frac-obj4-extension-optional"]]);
  });
  it("the delivery modules are pure: no database, record, mastery or provider access", () => {
    for (const f of ["lib/content-factory/v2/deliveryPaths.ts", "lib/learner-experience/day/followUp.ts"])
      expect(readFileSync(f, "utf8")).not.toMatch(/prisma|@\/lib\/db|mastery\w*\(|fetch\(|providers?\//i);
  });
});

// ---- Atlas 12-13 Option A plan (combined return): transitions, overflow, negatives, enrichment, seven-day retrieval ----
const mathB = dayB.blocks.find((b) => b.kind === "PERIOD" && b.course === "MATH")!;
const FOLLOW = ["g4-frac-obj4-quiz-explain", "g4-frac-obj4-transfer-new"];
const once = (p: { deliveries: readonly { taskIds: readonly string[] }[] }) => p.deliveries.flatMap((d) => d.taskIds).sort();

describe("both A/B transitions and a non-school-day gap", () => {
  it("A -> B across a closure and a weekend: Thursday lesson, Monday B-day maths period, each task once", () => {
    const p = placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })!;
    expect([p.dueDate, p.planId, p.slot, p.position]).toEqual(["2027-01-11", "stem1-g4-dayB", "P5", "BEFORE_NEW_TEACHING"]);
    expect(once(p)).toEqual(FOLLOW);
  });
  it("B -> A on consecutive school days: Monday B lesson, Tuesday A-day maths period P1, each task once", () => {
    const p = placeFollowUp({ lessonBlock: mathB, lessonDate: "2027-01-11", calendar, nextDay: dayA, nextDate: "2027-01-12", deliveries: followUpDeliveries(built()) })!;
    expect([p.dueDate, p.planId, p.slot, p.position]).toEqual(["2027-01-12", dayA.planId, "P1", "BEFORE_NEW_TEACHING"]);
    expect(once(p)).toEqual(FOLLOW);
  });
  it("a SUPPORT block never stands in when the day teaches the course (it would follow new teaching)", () => {
    const tooShort: SchoolDay = { ...dayB, blocks: dayB.blocks.map((b) => (b.course === "MATH" ? { ...b, end: b.start.replace(/:(\d\d)$/, (_m, mm) => `:${String(Number(mm) + 10).padStart(2, "0")}`) } : b)) };
    expect(() => placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: tooShort, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })).toThrow("follow_up_does_not_fit");
  });
});

describe("overflow carry-forward (order accommodation: next available session, without penalty, recorded)", () => {
  const first = () => placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })!;
  it("only the unfinished delivery moves to the next school day, keeps its attempt key, and the overflow is recorded", () => {
    const p = first(), c = carryForward(p, { unfinished: ["g4-frac-obj4-transfer"], calendar, nextDay: dayA, nextDate: "2027-01-12" })!;
    expect([c.dueDate, c.slot, c.position, c.lessonDate]).toEqual(["2027-01-12", "P1", "BEFORE_NEW_TEACHING", "2027-01-07"]);
    expect(once(c)).toEqual(["g4-frac-obj4-transfer-new"]);
    expect(c.attemptKeys).toEqual({ "g4-frac-obj4-transfer": p.attemptKeys["g4-frac-obj4-transfer"] });
    expect(p.attemptKeys["g4-frac-obj4-transfer"]).toBe(followUpAttemptKey("2027-01-07", { window: "FOLLOW_UP_15", resourceId: "g4-frac-obj4-transfer" }));
    expect(c.overflow).toEqual([{ fromDate: "2027-01-11", toDate: "2027-01-12", resourceIds: ["g4-frac-obj4-transfer"] }]);
  });
  it("carries no penalty or lateness field, refuses a wrong day or unknown resource, and nothing unfinished means nothing to carry", () => {
    const p = first(), c = carryForward(p, { unfinished: ["g4-frac-obj4-transfer"], calendar, nextDay: dayA, nextDate: "2027-01-12" })!;
    expect(Object.keys(c).sort()).toEqual(Object.keys(p).sort());
    expect(JSON.stringify(c)).not.toMatch(/late|penalt|deduct|timeliness/i);
    expect(() => carryForward(p, { unfinished: ["g4-frac-obj4-transfer"], calendar, nextDay: dayA, nextDate: "2027-01-13" })).toThrow("follow_up_day_mismatch");
    expect(() => carryForward(p, { unfinished: ["nope"], calendar, nextDay: dayA, nextDate: "2027-01-12" })).toThrow("follow_up_carry_unknown_resource");
    expect(carryForward(p, { unfinished: [], calendar, nextDay: dayA, nextDate: "2027-01-12" })).toBeNull();
  });
});

describe("negative: removing either binding, or the wrong window, keeps the plan ineligible for that reason", () => {
  const ORDER_JSON = () => JSON.parse(readFileSync(ORDER, "utf8"));
  const outcome = (mutate: (o: any) => void) => {
    const o = ORDER_JSON(); mutate(o);
    try {
      const plan = validatePackagePlan(buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(o) }).blueprint);
      return { refused: null as string | null, eligible: isPlanLiveEligible(plan), pending: [...plan.deliveryPending] };
    } catch (e) { return { refused: String((e as Error).message), eligible: false, pending: [] as string[] }; }
  };
  const baseline = validatePackagePlan(built()).deliveryPending;
  const task = (o: any, id: string) => o.evidence.find((t: any) => t.id === id);
  const move = (o: any, id: string, to: string) => {
    const w = o.requirements.deliveryWindows;
    w.FOLLOW_UP_15.evidence = w.FOLLOW_UP_15.evidence.filter((x: string) => x !== id); w[to].evidence.push(id); task(o, id).deliveryWindow = to;
  };
  for (const id of FOLLOW) {
    it(`${id}: timing binding removed (END_OF_LESSON) -> pending D-RET:${id}`, () => {
      const r = outcome((o) => { task(o, id).timing = "END_OF_LESSON"; });
      expect(r.refused).toBeNull(); expect(r.eligible).toBe(false);
      expect(r.pending.filter((x) => !baseline.includes(x))).toEqual([`D-RET:${id}`]);
    });
    it(`${id}: window binding removed -> the order is refused`, () => {
      expect(outcome((o) => { delete task(o, id).deliveryWindow; }).refused).toMatch(/governed_order_invalid/);
      expect(outcome((o) => { const w = o.requirements.deliveryWindows.FOLLOW_UP_15; w.evidence = w.evidence.filter((x: string) => x !== id); }).refused).toMatch(/window_omits_evidence/);
    });
    for (const to of ["CORE_45", "HOMEWORK"]) it(`${id}: wrong window ${to} -> pending D-RET:${id}`, () => {
      const r = outcome((o) => move(o, id, to));
      expect(r.eligible).toBe(false);
      if (r.refused === null) expect(r.pending.filter((x) => !baseline.includes(x))).toEqual([`D-RET:${id}`]);
      else expect(r.refused).toMatch(/governed_order_invalid/);
    });
  }
  it("the follow-up window losing its 'next school day' time -> both tasks pending", () => {
    const r = outcome((o) => { o.requirements.deliveryWindows.FOLLOW_UP_15.when = "after lunch"; });
    expect(r.eligible).toBe(false);
    expect(r.refused ?? r.pending.filter((x) => !baseline.includes(x)).sort()).toEqual(FOLLOW.map((id) => `D-RET:${id}`));
  });
});

describe("optional enrichment and the separate seven-day retrieval", () => {
  it("skipping enrichment changes no score and no completion: not in any GAM form, never mastery evidence", async () => {
    const { blueprint, artifacts } = await pkg();
    const ext = blueprint.assessmentPlan.find((t) => t.id === "g4-frac-obj4-extension-optional")!;
    expect([ext.optional, ext.scoring]).toEqual([true, "NOT_SCORED"]);
    const forms = [toGamAssessment({ blueprint, artifacts, resourceId: "g4-frac-obj4-quiz", window: "CORE_45" }),
      ...followUpDeliveries(blueprint).map((d) => toGamAssessment({ blueprint, artifacts, resourceId: d.resourceId, window: d.window }))];
    for (const f of forms) for (const i of ext.itemIds) expect(f.provenance.itemIds).not.toContain(i);
    const asTasks = (plan: typeof blueprint.assessmentPlan) => plan.map((t) => ({ ...t, objectiveIds: [...t.objectiveIds] })) as never;
    const subject = { subject: "MATHEMATICS", objectiveIds: [...new Set(blueprint.assessmentPlan.flatMap((t) => t.objectiveIds))], prerequisiteCount: 0 };
    const withExt = evaluateAssessmentBlueprint({ ...subject, tasks: asTasks(blueprint.assessmentPlan) } as never);
    const without = evaluateAssessmentBlueprint({ ...subject, tasks: asTasks(blueprint.assessmentPlan.filter((t) => t !== ext)) } as never);
    // Only the package-design rule that an extension is OFFERED (BP-EXTENSION) moves; every mastery/completion rule and the
    // selected-response share are identical, so a learner skipping it changes nothing counted.
    const rules = (e: typeof withExt) => Object.fromEntries(e.rules.filter((x) => x.ruleId !== "BP-EXTENSION").map((x) => [x.ruleId, [x.met, x.missing, x.detail]]));
    expect(rules(without)).toEqual(rules(withExt));
    expect(without.selectedResponseShareOfMastery).toBe(withExt.selectedResponseShareOfMastery);
    expect(without.blockingGaps.filter((g) => g !== "BP-EXTENSION")).toEqual(withExt.blockingGaps);
  });
  it("retention-7d stays on the D-RET scheduler: never a follow-up, due no earlier than seven days, not earnable on the follow-up day", () => {
    const bp = built(), r = bp.assessmentPlan.find((t) => t.id === "g4-frac-obj4-retention-7d")!;
    expect([r.timing, dretComponentFor(r) !== null, (r.delayDays ?? 0) >= MIN_DELAY_DAYS]).toEqual(["DELAYED", true, true]);
    expect(followUpDeliveries(bp).flatMap((d) => d.taskIds)).not.toContain(r.id);
    expect(dretComponentFor({ ...r, delayDays: 6 })).toBeNull();
    const due = minDueDate(new Date("2027-01-07T09:10:00Z"), r.delayDays!, calendar.timezone);
    expect(due >= "2027-01-14").toBe(true);
    expect(itemState({ minDueDate: due, completedAt: null, excusedAt: null }, calendar, new Date("2027-01-11T08:25:00Z"))).toBe("SCHEDULED");
  });
});

// ---- T2 academic ruling 12-13: homework assigned at lesson close, collected next school day in its own HOMEWORK window ----
describe("homework: assignment on the lesson day, collection the next school day, separately accounted", () => {
  const HW = "g4-frac-obj4-homework";
  const hw = (lessonDay: SchoolDay, lessonBlock: typeof mathA, lessonDate: string, nextDay: SchoolDay, nextDate: string) =>
    placeHomework({ lessonDay, lessonBlock, lessonDate, calendar, nextDay, nextDate, deliveries: homeworkDeliveries(built()) })!;
  it("requires Mathematics for collection and carry, even when SUPPORT exists", () => {
    const withoutMath = (day: SchoolDay): SchoolDay => ({
      ...day, blocks: day.blocks.map(b => b.course === "MATH" ? { ...b, course: "SCIENCE" } : b),
    });
    expect(() => hw(dayA, mathA, "2027-01-07", withoutMath(dayB), "2027-01-11")).toThrow("homework_no_course_period");
    const placed = hw(dayA, mathA, "2027-01-07", dayB, "2027-01-11");
    expect(() => carryForward(placed.collection, { unfinished: [HW], calendar,
      nextDay: withoutMath(dayA), nextDate: "2027-01-12" })).toThrow("homework_no_course_period");
  });
  it("one keyed homework delivery in its own window; the follow-up window keeps only its two tasks and its 15 minutes", () => {
    const bp = built();
    expect(homeworkDeliveries(bp)).toEqual([{ resourceId: HW, window: "HOMEWORK", minutes: null, taskIds: ["g4-frac-obj4-hw-practice"] }]);
    expect(followUpDeliveries(bp).flatMap((d) => d.taskIds).sort()).toEqual(FOLLOW);
    const f = placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: followUpDeliveries(bp) })!;
    expect(f.minutes).toBe(15);
    expect(bp.assessmentPlan.find((t) => t.id === "g4-frac-obj4-hw-practice")!.scoring).toBe("KEYED");
  });
  it("A -> B with a closure: assigned Thursday at the close of the maths period, collected Monday before new teaching", () => {
    const h = hw(dayA, mathA, "2027-01-07", dayB, "2027-01-11");
    expect([h.assignment.date, h.assignment.planId, h.assignment.slot, h.assignment.at, h.assignment.availableFrom]).toEqual(["2027-01-07", dayA.planId, "P1", "LESSON_CLOSE", mathA.end]);
    expect([h.collection.dueDate, h.collection.slot, h.collection.position, h.collectionMinutes]).toEqual(["2027-01-11", "P5", "BEFORE_NEW_TEACHING", null]);
    expect(h.collection.deliveries.flatMap((d) => d.taskIds)).toEqual(["g4-frac-obj4-hw-practice"]);
    expect(h.collection.attemptKeys).toEqual({ [HW]: homeworkAttemptKey("2027-01-07", { window: "HOMEWORK", resourceId: HW }) });
  });
  it("B -> A: assigned Monday at the close of the B-day maths period, collected Tuesday in the A-day maths period", () => {
    const h = hw(dayB, mathB, "2027-01-11", dayA, "2027-01-12");
    expect([h.assignment.date, h.assignment.slot, h.collection.dueDate, h.collection.slot, h.collection.position]).toEqual(["2027-01-11", "P5", "2027-01-12", "P1", "BEFORE_NEW_TEACHING"]);
  });
  it("assignment availability is checked separately from collection: never on a closure, and collection never on the wrong day", () => {
    expect(() => hw(dayA, mathA, "2027-01-08", dayB, "2027-01-11")).toThrow("homework_assignment_not_school_day");
    expect(() => hw(dayA, mathA, "2027-01-07", dayB, "2027-01-08")).toThrow("follow_up_day_mismatch");
    expect(() => hw(dayA, mathB, "2027-01-07", dayB, "2027-01-11")).toThrow("homework_lesson_block_invalid");
  });
  it("carry-forward of an uncollected homework keeps its lesson-dated attempt key (identity preserved) and records the overflow", () => {
    const h = hw(dayA, mathA, "2027-01-07", dayB, "2027-01-11");
    const c = carryForward(h.collection, { unfinished: [HW], calendar, nextDay: dayA, nextDate: "2027-01-12" })!;
    expect([c.dueDate, c.attemptKeys[HW], c.overflow.length]).toEqual(["2027-01-12", h.collection.attemptKeys[HW], 1]);
    expect(c.attemptKeys[HW]).not.toBe(placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })!.attemptKeys["g4-frac-obj4-transfer"]);
  });
  it("homework is never the seven-day retrieval", () => {
    const bp = built(), t = bp.assessmentPlan.find((x) => x.id === "g4-frac-obj4-hw-practice")!;
    expect([t.timing, dretComponentFor(t)]).toEqual(["NEXT_SCHOOL_DAY", null]);
  });
});

describe("missing or contradictory homework timing blocks eligibility (real order bytes)", () => {
  const outcome = (mutate: (o: any) => void) => {
    const o = JSON.parse(readFileSync(ORDER, "utf8")); mutate(o);
    try {
      const plan = validatePackagePlan(buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(o) }).blueprint);
      return { refused: null as string | null, eligible: isPlanLiveEligible(plan), pending: [...plan.deliveryPending] };
    } catch (e) { return { refused: String((e as Error).message), eligible: false, pending: [] as string[] }; }
  };
  const ID = "g4-frac-obj4-hw-practice", task = (o: any) => o.evidence.find((t: any) => t.id === ID), win = (o: any) => o.requirements.deliveryWindows;
  const pendingHw = (r: ReturnType<typeof outcome>) => { expect(r.eligible).toBe(false); if (r.refused === null) expect(r.pending).toEqual([`D-RET:${ID}`]); else expect(r.refused).toMatch(/governed_order_invalid/); };
  it("missing: the HOMEWORK window states no `when`", () => pendingHw(outcome((o) => { delete win(o).HOMEWORK.when; })));
  it("missing: timing left END_OF_LESSON (v9 labelling)", () => pendingHw(outcome((o) => { task(o).timing = "END_OF_LESSON"; })));
  it("contradictory: the window says next school day but not that it collects", () => pendingHw(outcome((o) => { win(o).HOMEWORK.when = "next school day, before new teaching"; })));
  it("contradictory: the window is not the next school day", () => pendingHw(outcome((o) => { win(o).HOMEWORK.when = "collect at the end of the week"; })));
  it("contradictory: homework placed in the explanation/transfer window (would spend the 15-minute budget)", () => {
    const r = outcome((o) => { win(o).HOMEWORK.evidence = []; win(o).FOLLOW_UP_15.evidence.push(ID); task(o).deliveryWindow = "FOLLOW_UP_15"; delete win(o).HOMEWORK; });
    expect(r.eligible).toBe(false);
    if (r.refused === null) expect(r.pending).toContain(`D-RET:${ID}`); else expect(r.refused).toMatch(/governed_order_invalid/);
  });
  it("contradictory: a follow-up task placed in the homework window", () => {
    const r = outcome((o) => { win(o).FOLLOW_UP_15.evidence = win(o).FOLLOW_UP_15.evidence.filter((x: string) => x !== "g4-frac-obj4-transfer-new");
      win(o).HOMEWORK.evidence.push("g4-frac-obj4-transfer-new"); task0(o, "g4-frac-obj4-transfer-new").deliveryWindow = "HOMEWORK"; });
    expect(r.eligible).toBe(false);
    if (r.refused === null) expect(r.pending).toContain("D-RET:g4-frac-obj4-transfer-new"); else expect(r.refused).toMatch(/governed_order_invalid/);
  });
  const task0 = (o: any, id: string) => o.evidence.find((t: any) => t.id === id);
  it("the unmutated v10 order is plan-eligible on delivery (no pending entry)", () => {
    expect(outcome(() => {}).pending).toEqual([]);
  });
  it.each([
    ["HOMEWORK", "next school day, after new teaching, collect the independent practice"],
    ["HOMEWORK", "next school day, before new teaching, do not collect the independent practice"],
    ["HOMEWORK", "next school day, before new teaching, discuss collections"],
    ["FOLLOW_UP_15", "next school day, after new teaching"],
  ])("rejects contradictory or unbound %s timing: %s", (window, when) => {
    const r = outcome(o => { o.requirements.deliveryWindows[window].when = when; });
    expect(r.refused !== null || r.pending.length > 0).toBe(true);
    expect(r.eligible).toBe(false);
  });
  it.each(["IN_LESSON", "PRE_LESSON"])("rejects homework relabelled %s", timing => {
    const r = outcome(o => { task0(o, "g4-frac-obj4-hw-practice").timing = timing; });
    expect(r.refused !== null || r.pending.includes("D-RET:g4-frac-obj4-hw-practice")).toBe(true);
    expect(r.eligible).toBe(false);
  });
});

describe("Atlas A4 (12-13): contradictory timing, early-lesson aliases and the SUPPORT fallback are refused", () => {
  const HW = "g4-frac-obj4-homework";
  const outcome = (mutate: (o: any) => void) => {
    const o = JSON.parse(readFileSync(ORDER, "utf8")); mutate(o);
    try {
      const plan = validatePackagePlan(buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(o) }).blueprint);
      return { refused: null as string | null, eligible: isPlanLiveEligible(plan), pending: [...plan.deliveryPending] };
    } catch (e) { return { refused: String((e as Error).message), eligible: false, pending: [] as string[] }; }
  };
  const ID = "g4-frac-obj4-hw-practice", task = (o: any) => o.evidence.find((t: any) => t.id === ID), win = (o: any) => o.requirements.deliveryWindows;
  const blocked = (r: ReturnType<typeof outcome>) => expect([r.eligible, !!r.refused || r.pending.length > 0]).toEqual([false, true]);

  it.each([
    ["wrong subject", "HOMEWORK", "next school day, before new teaching, collect the practice in Science"],
    ["ambiguous action", "HOMEWORK", "next school day, before new teaching, decide whether to collect homework"],
    ["home-after (Atlas)", "HOMEWORK", "next school day, after new teaching, collect homework"],
    ["home-negated (Atlas)", "HOMEWORK", "next school day, do not collect"],
    ["noun (Atlas)", "HOMEWORK", "next school day, discuss collections"],
    ["follow-after (Atlas)", "FOLLOW_UP_15", "next school day, after new teaching"],
    ["both positions stated", "HOMEWORK", "next school day, before new teaching or after new teaching, collect the practice"],
    ["contraction negation", "HOMEWORK", "next school day, before new teaching, don't collect the practice"],
    ["never", "HOMEWORK", "next school day, before new teaching, never collect"],
    ["past tense is not an instruction", "HOMEWORK", "next school day, before new teaching, the practice collected earlier"],
    ["no position at all", "HOMEWORK", "next school day, collect the practice"],
    ["follow-up with no position", "FOLLOW_UP_15", "next school day"],
    ["follow-up during teaching", "FOLLOW_UP_15", "next school day, before new teaching or during it"],
    ["follow-up mentioning collections", "FOLLOW_UP_15", "next school day, before new teaching, review collections"],
  ])("refused: %s", (_, key, when) => blocked(outcome((o) => { win(o)[key].when = when; })));

  it.each(["PRE_LESSON", "IN_LESSON", "END_OF_LESSON", "DELAYED"])("homework timing %s is a contradiction, not an alias", (timing) =>
    blocked(outcome((o) => { task(o).timing = timing; })));

  it("homework with a contradicting label is refused at delivery time too (no silent skip)", () => {
    const bp = built(), mutated = { ...bp, assessmentPlan: bp.assessmentPlan.map((t) => (t.id === ID ? { ...t, timing: "IN_LESSON" as const } : t)) };
    expect(() => homeworkDeliveries(mutated)).toThrow(`homework_timing_invalid:${ID}`);
  });

  it("positive: the unchanged accepted v11 order is still eligible with nothing pending", () => {
    const r = outcome(() => {});
    expect([r.refused, r.eligible, r.pending]).toEqual([null, true, []]);
  });

  const noMath: SchoolDay = { ...dayB, blocks: dayB.blocks.map((b) => (b.course === "MATH" ? { ...b, course: "SCIENCE" } : b)) };
  it("homework is never collected in a SUPPORT block when the next day has no Mathematics period (Atlas)", () => {
    expect(() => placeHomework({ lessonDay: dayA, lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: noMath, nextDate: "2027-01-11",
      deliveries: homeworkDeliveries(built()) })).toThrow("homework_no_course_period");
  });
  it("carried homework never falls back to SUPPORT either, and keeps its attempt identity when a maths period exists", () => {
    const h = placeHomework({ lessonDay: dayA, lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: dayB, nextDate: "2027-01-11", deliveries: homeworkDeliveries(built()) })!;
    expect(h.collection.supportAllowed).toBe(false);
    const noMathA: SchoolDay = { ...dayA, blocks: dayA.blocks.map((b) => (b.course === "MATH" ? { ...b, course: "SCIENCE" } : b)) };
    expect(() => carryForward(h.collection, { unfinished: [HW], calendar, nextDay: noMathA, nextDate: "2027-01-12" })).toThrow("homework_no_course_period");
    expect(carryForward(h.collection, { unfinished: [HW], calendar, nextDay: dayA, nextDate: "2027-01-12" })!.attemptKeys[HW]).toBe(h.collection.attemptKeys[HW]);
  });
  it("the permitted FOLLOW_UP fallback is unchanged: follow-ups still use SUPPORT when the day has no maths period", () => {
    const p = placeFollowUp({ lessonBlock: mathA, lessonDate: "2027-01-07", calendar, nextDay: noMath, nextDate: "2027-01-11", deliveries: followUpDeliveries(built()) })!;
    expect([p.position, p.supportAllowed]).toEqual(["SUPPORT_BLOCK", true]);
    const carried = carryForward(p, { unfinished: [p.deliveries[0]!.resourceId], calendar, nextDay: noMath, nextDate: "2027-01-12" })!;
    expect(carried.position).toBe("SUPPORT_BLOCK");
  });
});
