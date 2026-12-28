/**
 * FOUNDER DECISION 2026-11-13 (via CoS) + CoS rulings Q1/Q2 on D-RET:
 * - G = 3 school days confirmed (named constant).
 * - ON-TIME / LATE / MISSED explicit. OPEN items use the CURRENT calendar (a closure added later still helps a learner who
 *   has not finished). AT COMPLETION the due day, last grace day and timeliness are FROZEN (stored, immutable): a closure
 *   added after completion never flips LATE <-> ON_TIME.
 * - Only DUE or MISSED items can be completed. A LATE completion records its evidence, stays visibly MISSED-first
 *   (missedSince), and earns NO retentionProbe (no make-up credit). Only ON_TIME earns the probe.
 * - MISSED is not an academic failure or a zero: no grade, mark or mastery penalty; it is "no retention evidence yet".
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MISSED_GRACE_SCHOOL_DAYS, completionFacts, earnsRetentionProbe, itemView, type SchoolCalendar } from "@/lib/retention/schedulePolicy";

const cal: SchoolCalendar = { timezone: "Africa/Monrovia", terms: [{ start: "2026-09-07", end: "2026-12-18" }], closures: [] };
const open = { minDueDate: "2026-11-18", completedAt: null, excusedAt: null, dueOnAtCompletion: null, lastGraceDayAtCompletion: null, timeliness: null };
const at = (iso: string) => new Date(iso);
/** Simulates the completion transaction: freeze the facts computed at that instant, then store them on the item. */
const complete = (calendar: SchoolCalendar, completedAt: string) => {
  const facts = completionFacts(open, calendar, at(completedAt));
  if (!facts) throw new Error("not completable");
  return { ...open, completedAt, ...facts };
};

describe("grace G = 3 school days is confirmed", () => {
  it("keeps the named constant", () => expect(MISSED_GRACE_SCHOOL_DAYS).toBe(3));
});

describe("open items use the current calendar", () => {
  it("DUE through the grace window, then MISSED from the day after the last grace day (no retention evidence yet)", () => {
    expect(itemView(open, cal, at("2026-11-23T08:00:00Z"))).toMatchObject({ state: "DUE", dueOn: "2026-11-18", lastGraceDay: "2026-11-23", missedSince: null, timeliness: null });
    const missed = itemView(open, cal, at("2026-11-24T08:00:00Z"));
    expect(missed).toMatchObject({ state: "MISSED", dueOn: "2026-11-18", lastGraceDay: "2026-11-23", missedSince: "2026-11-24", retentionEvidence: "NONE_YET" });
  });
  it("a closure added BEFORE completion shifts the due day and the grace window of an open item", () => {
    const withClosures = { ...cal, closures: ["2026-11-18", "2026-11-24"] };
    // due moves to Thu 19; grace = Fri 20, Mon 23, Wed 25 (Tue 24 closed) -> still DUE on the 24th and 25th.
    expect(itemView(open, withClosures, at("2026-11-25T08:00:00Z"))).toMatchObject({ state: "DUE", dueOn: "2026-11-19", lastGraceDay: "2026-11-25" });
    expect(itemView(open, cal, at("2026-11-25T08:00:00Z")).state).toBe("MISSED");
  });
});

describe("completion freezes due day, grace and timeliness", () => {
  it("ON_TIME when completed on the due day or the last grace day (school-local date); it earns the probe", () => {
    for (const t of ["2026-11-18T09:00:00Z", "2026-11-23T23:59:00Z"]) {
      const done = complete(cal, t);
      expect(done, t).toMatchObject({ dueOnAtCompletion: "2026-11-18", lastGraceDayAtCompletion: "2026-11-23", timeliness: "ON_TIME" });
      expect(itemView(done, cal, at("2026-12-01T00:00:00Z")), t).toMatchObject({ state: "DONE", timeliness: "ON_TIME", missedSince: null, completedOn: t.slice(0, 10) });
      expect(earnsRetentionProbe(done.timeliness)).toBe(true);
    }
  });
  it("LATE after the grace period: evidence recorded, record shows BOTH completion and MISSED-first, NO probe", () => {
    const done = complete(cal, "2026-11-26T10:00:00Z");
    expect(done.timeliness).toBe("LATE");
    expect(itemView(done, cal, at("2026-12-01T00:00:00Z"))).toMatchObject({ state: "DONE", timeliness: "LATE", completedOn: "2026-11-26",
      dueOn: "2026-11-18", lastGraceDay: "2026-11-23", missedSince: "2026-11-24" });
    expect(earnsRetentionProbe(done.timeliness)).toBe(false);
  });
  it("a closure added AFTER a LATE completion leaves it LATE with the same frozen dates and no probe", () => {
    const done = complete(cal, "2026-11-26T10:00:00Z");
    const later = { ...cal, closures: ["2026-11-18", "2026-11-19", "2026-11-20"] }; // would have made it ON_TIME if open
    expect(itemView(done, later, at("2026-12-01T00:00:00Z"))).toMatchObject({ state: "DONE", timeliness: "LATE",
      dueOn: "2026-11-18", lastGraceDay: "2026-11-23", missedSince: "2026-11-24" });
    expect(earnsRetentionProbe(done.timeliness)).toBe(false);
  });
  it("timeliness uses the school timezone for the completion date", () => {
    const lagos = { ...cal, timezone: "Africa/Lagos" };
    expect(complete(lagos, "2026-11-23T23:30:00Z").timeliness).toBe("LATE"); // already the 24th in Lagos
    expect(complete(cal, "2026-11-23T23:30:00Z").timeliness).toBe("ON_TIME");
  });
  it("only DUE or MISSED items can be completed: SCHEDULED, EXCUSED, DONE and CALENDAR_MISSING cannot", () => {
    expect(completionFacts(open, cal, at("2026-11-17T12:00:00Z"))).toBeNull(); // SCHEDULED
    expect(completionFacts({ ...open, excusedAt: "2026-11-19T00:00:00Z" }, cal, at("2026-11-20T09:00:00Z"))).toBeNull();
    expect(completionFacts(complete(cal, "2026-11-18T09:00:00Z"), cal, at("2026-11-19T09:00:00Z"))).toBeNull();
    expect(completionFacts(open, { ...cal, terms: [] }, at("2026-11-18T09:00:00Z"))).toBeNull();
  });
  it("EXCUSED and CALENDAR_MISSING carry no timeliness; the view never rewrites stored facts", () => {
    expect(itemView({ ...open, excusedAt: "2026-11-20T10:00:00Z" }, cal, at("2026-12-01T00:00:00Z"))).toMatchObject({ state: "EXCUSED", timeliness: null });
    expect(itemView(open, { ...cal, terms: [] }, at("2026-11-18T08:00:00Z"))).toMatchObject({ state: "CALENDAR_MISSING", dueOn: null, timeliness: null });
    const done = Object.freeze(complete(cal, "2026-11-26T10:00:00Z"));
    expect(itemView(done, cal, at("2026-12-01T00:00:00Z"))).toMatchObject({ minDueDate: "2026-11-18", completedAt: "2026-11-26T10:00:00Z" });
  });
});

describe("MISSED is not an academic failure (no grade, mark or mastery penalty)", () => {
  it("no retention module writes grades, marks, report cards, transcripts or mastery", () => {
    const offenders = readdirSync("lib/retention").filter((f) => /\.ts$/.test(f)).filter((f) =>
      /\b(grade|gradeEntry|reportCard|transcript|masteryRecord|studentMasteryProfile|assessmentAttempt)\.(create|createMany|update|updateMany|upsert|delete)/i
        .test(readFileSync(`lib/retention/${f}`, "utf8")));
    expect(offenders).toEqual([]);
  });
});
