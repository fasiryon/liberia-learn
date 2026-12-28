/**
 * In the two-school showcase a pupil meets work of their own grade and nothing else, on every page and by every direct
 * link. Ordinary schools may teach across grades, so nothing changes there. The older demo schools are left out on
 * purpose: their classes mix Grades 1 to 12 with Grade 7 lessons, so the rule would empty them. The school and the
 * grade are read from the database by the caller. They never come from the browser.
 */
const SHOWCASE_SCHOOLS: ReadonlySet<string> = new Set(["demo-world-school-a", "demo-world-school-b"]);
/** No lesson has this grade, so a demo pupil without a grade sees none. */
const NO_GRADE = -1;

/** The only grade this pupil may see, or null when there is no such limit. */
export function demoGradeLimit(schoolId: string | null | undefined, currentGrade: number | null | undefined): number | null {
  return schoolId && SHOWCASE_SCHOOLS.has(schoolId) ? currentGrade ?? NO_GRADE : null;
}
/** For a direct link: true when the pupil may see work of this grade. Work without a grade is refused in the showcase. */
export function demoGradeAllows(schoolId: string | null | undefined, currentGrade: number | null | undefined, grade: number | null | undefined): boolean {
  const limit = demoGradeLimit(schoolId, currentGrade);
  return limit === null || grade === limit;
}
/** For a direct link to class work: the class is of the pupil's own grade, or of no set grade. */
export function demoGradeAllowsClass(schoolId: string | null | undefined, currentGrade: number | null | undefined, gradeLevel: number | null | undefined): boolean {
  const limit = demoGradeLimit(schoolId, currentGrade);
  return limit === null || gradeLevel == null || gradeLevel === limit;
}
/** For lists of class work: the classes of the pupil's own grade, or of no set grade. Empty when there is no limit. */
export function demoGradeClasses(schoolId: string | null | undefined, currentGrade: number | null | undefined) {
  const limit = demoGradeLimit(schoolId, currentGrade);
  return limit === null ? {} : { OR: [{ gradeLevel: null }, { gradeLevel: limit }] };
}
