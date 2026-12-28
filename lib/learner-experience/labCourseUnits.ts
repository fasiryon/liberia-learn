/**
 * The course unit each interactive lab belongs to. Every entry names a unit in
 * curriculum/program/stem-v1/course-catalog.json; a test fails if it does not.
 *
 * This says where a lab belongs and nothing more. It never opens a lab to a
 * student, assigns it, or stands in for an approved LearningExperienceLink.
 */
export type LabCourseUnit = Readonly<{ courseId: string; grade: number; course: string; unit: number; title: string }>;

const LAB_COURSE_UNITS: Readonly<Record<string, readonly LabCourseUnit[]>> = Object.freeze({
  "mount-coffee-hydropower": [{ courseId: "stem1-g9-science", grade: 9, course: "SCIENCE", unit: 5, title: "Energy resources and hydropower" }],
  "g9-lifting-lever": [{ courseId: "stem1-g9-engineering", grade: 9, course: "ENGINEERING", unit: 3, title: "Mechanical advantage" }],
});

export function labCourseUnits(labId: string): readonly LabCourseUnit[] {
  return Object.hasOwn(LAB_COURSE_UNITS, labId) ? LAB_COURSE_UNITS[labId] : [];
}

export const linkedLabIds = (): readonly string[] => Object.keys(LAB_COURSE_UNITS);
