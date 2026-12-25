/**
 * REC-11 screen readers (T2 -> T1 handoff 2026-11-13, T2-TO-T1-REC11-READER-HANDOFF-20261113.md).
 *
 * Contract:
 *  - The official homework mark is the teacher's score (TEACHER_SCORED). A teacher's zero is an official zero, distinct
 *    from "no score".
 *  - The AI score (HomeworkSubmission.aiScore) is a PROVISIONAL suggestion, never an official mark.
 *  - Students see the AI score only after a teacher has reviewed it (aiReviewed), as the student homework API already
 *    does (app/api/homework/[id]/route.ts), and always labelled PROVISIONAL. Before review it is withheld.
 *  - Teachers may see an unreviewed AI score, labelled PROVISIONAL (same vocabulary as the teacher review API).
 *  - The three screens T2 named no longer merge the two scores with `teacherScore ?? aiScore`; they render through
 *    homeworkScoreDisplay.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homeworkScoreDisplay } from "@/lib/gam/homeworkScoreDisplay";
import { PROVISIONAL_LABEL } from "@/lib/gam/teacherReview";

const sub = (s: Partial<{ teacherScore: number | null; aiScore: number | null; aiReviewed: boolean }>) => ({
  teacherScore: null, aiScore: null, aiReviewed: false, ...s,
});

describe("homeworkScoreDisplay (REC-11)", () => {
  it("shows the teacher's score as the official mark, for both audiences", () => {
    for (const audience of ["student", "teacher"] as const) {
      const d = homeworkScoreDisplay(sub({ teacherScore: 82, aiScore: 40, aiReviewed: true }), audience);
      expect(d).toMatchObject({ status: "TEACHER_SCORED", score: 82 });
      expect(d.label).not.toMatch(/provisional|AI/i);
    }
  });

  it("keeps a teacher's zero as an official zero, never falling back to the AI score", () => {
    const d = homeworkScoreDisplay(sub({ teacherScore: 0, aiScore: 95, aiReviewed: true }), "student");
    expect(d).toMatchObject({ status: "TEACHER_SCORED", score: 0 });
  });

  it("withholds an unreviewed AI score from the student", () => {
    const d = homeworkScoreDisplay(sub({ aiScore: 73, aiReviewed: false }), "student");
    expect(d.status).toBe("AWAITING_REVIEW");
    expect(d.score).toBeNull();
  });

  it("shows a reviewed AI score to the student only as PROVISIONAL", () => {
    const d = homeworkScoreDisplay(sub({ aiScore: 73.4, aiReviewed: true }), "student");
    expect(d).toMatchObject({ status: "PROVISIONAL", score: 73 });
    expect(d.label).toMatch(/provisional/i);
    expect(d.label).toMatch(/not an official mark/i);
  });

  it("shows the teacher an unreviewed AI score labelled PROVISIONAL (teacher review API vocabulary)", () => {
    const d = homeworkScoreDisplay(sub({ aiScore: 61, aiReviewed: false }), "teacher");
    expect(d).toMatchObject({ status: "PROVISIONAL", score: 61, label: PROVISIONAL_LABEL });
  });

  it("reports NOT_SCORED when there is no score at all, and ignores non-finite values", () => {
    expect(homeworkScoreDisplay(sub({}), "teacher")).toMatchObject({ status: "NOT_SCORED", score: null });
    expect(homeworkScoreDisplay(sub({ teacherScore: Number.NaN, aiScore: Number.POSITIVE_INFINITY, aiReviewed: true }), "student"))
      .toMatchObject({ status: "NOT_SCORED", score: null });
  });
});

describe("REC-11 screens no longer merge the teacher and AI scores", () => {
  const screens = [
    "app/assignments/page.tsx",
    "app/assignments/[id]/page.tsx",
    "app/teacher/student/[id]/page.tsx",
  ];
  for (const file of screens) {
    it(`${file} renders through homeworkScoreDisplay`, () => {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src).not.toMatch(/teacherScore\s*\?\?\s*[\w?.]*aiScore/);
      expect(src).toMatch(/homeworkScoreDisplay\(/);
    });
  }

  it("the student screens use the student audience; the teacher screen uses the teacher audience", () => {
    for (const f of ["app/assignments/page.tsx", "app/assignments/[id]/page.tsx"])
      expect(readFileSync(join(process.cwd(), f), "utf8")).toMatch(/homeworkScoreDisplay\([^)]*"student"\)/);
    expect(readFileSync(join(process.cwd(), "app/teacher/student/[id]/page.tsx"), "utf8"))
      .toMatch(/homeworkScoreDisplay\([^)]*"teacher"\)/);
  });
});
