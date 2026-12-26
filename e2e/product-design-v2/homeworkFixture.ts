import type { StudentHomework } from "../../lib/homework/classWork";
/** Made-up homework in the shape listStudentHomework returns; never a real pupil. */
const item = (id: string, title: string, subject: string, dueAt: string | null, late: boolean, score?: number | null): StudentHomework => ({
  kind: "HOMEWORK", id, title, subject, classId: "c", className: "Grade 7A", scheduledWorkId: null, contentId: null, dueAt, createdAt: "2026-10-01T08:00:00.000Z", isOverdue: late,
  submission: score === undefined ? null : { id: `s-${id}`, turnedInAt: "2026-10-05T08:00:00.000Z", score } });
export const homeworkFixture = (none: boolean): StudentHomework[] => none ? [] : [
  item("h1", "Measure something at home", "MATH", "2026-10-06T12:00:00.000Z", true), item("h2", "Write a letter to a friend", "ENGLISH", null, false),
  item("h3", "Draw a plant and label it", "SCIENCE", "2026-10-05T12:00:00.000Z", false, null), item("h4", "Name the counties", "CIVICS", "2026-10-04T12:00:00.000Z", false, 0)];
