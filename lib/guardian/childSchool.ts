import { legacyAssignmentScoreAuthority } from "@/lib/academic-records/v2/gradeCalculation";
import { isAssignmentVisibleToStudent, listAssignmentTargeting } from "@/lib/assignments/targeting";
import { extractCurriculumTitle } from "@/lib/curriculum/title";
import { prisma } from "@/lib/db";
import { presentClasses } from "@/lib/guardian/childClasses";
import { addDays, attendanceDays, dayOf, type AttendanceDay } from "@/lib/guardian/childAttendance";
import type { Child } from "@/lib/guardian/parentVisitor";
import { listStudentHomework } from "@/lib/homework/classWork";

/** Every reader takes a child that parentVisitor found linked to the signed-in parent. Null means it could not be read. */
export const known = async <T,>(read: () => Promise<T>): Promise<T | null> => { try { return await read(); } catch { return null; } };

export type WorkToDo = { key: string; title: string; subject: string; dueAt: string | null; late: boolean };
export type MarkedWork = { key: string; title: string; subject: string; mark: number; points: number; words: string | null; at: string };
export type SubjectState = { subject: string; state: "WELL" | "PRACTICE" | null };
export type Schoolwork = { toDo: WorkToDo[]; marked: MarkedWork[]; waiting: number };

/** The teacher's own words. A mark approved in bulk carries the software's words, which are not shown as the teacher's. */
const ownWords = (feedback: string | null, drafted: string | null) => { const words = feedback?.trim(); return words && words !== drafted?.trim() ? words : null; };

/** The classes the child sees. A parent never sees more than the child. */
const ownClasses = (child: Child) => presentClasses(child.schoolId, child.grade);

/** One list of homework and assignments, as the child has them. Only a mark a teacher gave or approved is a mark. */
export async function childSchoolwork(child: Child, now = new Date()): Promise<Schoolwork | null> {
  if (!child.schoolId) return null;
  const [homework, assignments] = await Promise.all([
    listStudentHomework({ id: child.id, schoolId: child.schoolId, currentGrade: child.grade }),
    prisma.assignment.findMany({
      where: { Class: { ...ownClasses(child), enrollments: { some: { studentId: child.id } } } },
      select: {
        id: true, title: true, dueAt: true, points: true, Class: { select: { subject: true } },
        submissions: { where: { studentId: child.id }, take: 1, select: { score: true, feedback: true, aiFeedback: true, turnedInAt: true, gradedAt: true, gradedBy: true, teacherApproved: true, autoReleasedAt: true, aiGrade: true } },
      },
    }),
  ]);
  const markedHomework = homework.filter((row) => typeof row.submission?.score === "number").map((row) => row.id);
  const [targeting, notes] = await Promise.all([
    listAssignmentTargeting(assignments.map((row) => row.id), { failClosed: true }),
    markedHomework.length ? prisma.homeworkSubmission.findMany({ where: { studentId: child.id, homeworkId: { in: markedHomework }, teacherScore: { not: null } }, select: { homeworkId: true, teacherNotes: true } }) : [],
  ]);
  const homeworkWords = new Map<string, string | null>();
  for (const row of notes) homeworkWords.set(row.homeworkId, row.teacherNotes?.trim() || null);
  const toDo: WorkToDo[] = [], marked: MarkedWork[] = [];
  let waiting = 0;
  for (const row of homework) {
    const base = { key: `h:${row.id}`, title: row.title, subject: row.subject };
    if (!row.submission) toDo.push({ ...base, dueAt: row.dueAt, late: row.isOverdue });
    else if (row.submission.score === null) waiting += 1;
    else marked.push({ ...base, mark: row.submission.score, points: 100, words: homeworkWords.get(row.id) ?? null, at: row.submission.turnedInAt });
  }
  for (const row of assignments.filter((entry) => isAssignmentVisibleToStudent(entry.id, child.id, targeting))) {
    const base = { key: `a:${row.id}`, title: row.title, subject: String(row.Class.subject) }, sent = row.submissions[0];
    if (sent && sent.score !== null && legacyAssignmentScoreAuthority(sent) === "TEACHER") marked.push({ ...base, mark: sent.score, points: row.points, words: ownWords(sent.feedback, sent.aiFeedback), at: (sent.gradedAt ?? sent.turnedInAt ?? now).toISOString() });
    else if (sent?.turnedInAt || (sent && sent.score !== null)) waiting += 1;
    else toDo.push({ ...base, dueAt: row.dueAt?.toISOString() ?? null, late: row.dueAt !== null && row.dueAt < now });
  }
  toDo.sort((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  return { toDo, marked: marked.sort((a, b) => b.at.localeCompare(a.at)), waiting };
}

/** Each subject the child takes. It says nothing until there is an assessed result. */
export async function childSubjects(child: Child): Promise<SubjectState[]> {
  const [classes, results] = await Promise.all([
    prisma.enrollment.findMany({ where: { studentId: child.id, Class: ownClasses(child) }, select: { Class: { select: { subject: true } } } }),
    prisma.studentMasteryProfile.findMany({ where: { studentId: child.id, lastAssessedAt: { not: null } }, select: { subject: true, proficiencyState: true, masteryState: true } }),
  ]);
  return [...new Set(classes.map((row) => String(row.Class.subject)))].sort().map((subject) => {
    const own = results.filter((row) => String(row.subject) === subject);
    if (own.some((row) => row.proficiencyState === "BELOW_PROFICIENT" || row.masteryState === "DECAYING")) return { subject, state: "PRACTICE" as const };
    return { subject, state: own.length && own.every((row) => row.proficiencyState === "PROFICIENT") ? "WELL" as const : null };
  });
}

/** From the register, `to` left out. The teacher's own notes in the register are not read. */
export async function childAttendance(child: Child, from: string, to: string): Promise<AttendanceDay[]> {
  return attendanceDays(await prisma.attendance.findMany({ where: { studentId: child.id, date: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${to}T00:00:00Z`) } }, select: { date: true, status: true, classId: true } }));
}

export async function lessonsFinishedOn(child: Child, date: string): Promise<Array<{ title: string | null; subject: string }>> {
  const rows = await prisma.studentProgress.findMany({
    where: { studentId: child.userId, completedAt: { gte: new Date(`${date}T00:00:00Z`), lt: new Date(`${addDays(date, 1)}T00:00:00Z`) } }, orderBy: { completedAt: "asc" },
    select: { scheduledWork: { select: { class: { select: { subject: true } }, content: { select: { payload: true } } } } },
  });
  return rows.map((row) => ({ title: extractCurriculumTitle(row.scheduledWork.content.payload), subject: String(row.scheduledWork.class.subject) }));
}

export type ChildTeacher = { id: string; name: string; classIds: string[]; subjects: string[] };
export async function childTeachers(child: Child): Promise<ChildTeacher[]> {
  const rows = await prisma.enrollment.findMany({ where: { studentId: child.id, Class: { ...ownClasses(child), Teacher: { schoolId: child.schoolId ?? "" } } }, select: { Class: { select: { id: true, subject: true, teacherId: true, Teacher: { select: { name: true } } } } } });
  const teachers = new Map<string, ChildTeacher>();
  for (const { Class: row } of rows) {
    if (!row.teacherId) continue;
    const teacher = teachers.get(row.teacherId) ?? { id: row.teacherId, name: row.Teacher?.name?.trim() || "Teacher", classIds: [], subjects: [] };
    teacher.classIds.push(row.id); if (!teacher.subjects.includes(String(row.subject))) teacher.subjects.push(String(row.subject));
    teachers.set(row.teacherId, teacher);
  }
  return [...teachers.values()];
}

export type AwayDay = { date: string; classId: string };
/** Days away in the last week that the parent has sent no message about since. */
export async function awayWithoutWord(guardianId: string, child: Child, now = new Date()): Promise<AwayDay[]> {
  const today = dayOf(now), from = addDays(today, -7);
  const away = (await childAttendance(child, from, addDays(today, 1))).filter((day) => day.state === "AWAY");
  if (!away.length) return [];
  const last = await prisma.guardianMessage.findFirst({ where: { guardianId, studentId: child.id, fromRole: "guardian" }, orderBy: { sentAt: "desc" }, select: { sentAt: true } });
  return away.filter((day) => !last || dayOf(last.sentAt) < day.date).map(({ date, classId }) => ({ date, classId }));
}

export type ChildHome = { today: string; week: AttendanceDay[] | null; lessons: Array<{ title: string | null; subject: string }> | null; work: Schoolwork | null; away: AwayDay[] | null; messages: Array<{ id: string; from: string; at: string }> | null };
export async function childHome(guardianId: string, child: Child, now = new Date()): Promise<ChildHome> {
  const today = dayOf(now), weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7, monday = addDays(today, -weekday);
  const [week, lessons, work, away, messages] = await Promise.all([
    known(() => childAttendance(child, monday, addDays(monday, 7))),
    known(() => lessonsFinishedOn(child, today)),
    known(() => childSchoolwork(child, now)),
    known(() => awayWithoutWord(guardianId, child, now)),
    known(async () => (await prisma.guardianMessage.findMany({ where: { guardianId, studentId: child.id, fromRole: "teacher", read: false }, orderBy: { sentAt: "desc" }, take: 5, select: { id: true, sentAt: true, teacher: { select: { name: true } } } }))
      .map((row) => ({ id: row.id, from: row.teacher.name?.trim() || "the teacher", at: row.sentAt.toISOString() }))),
  ]);
  return { today, week, lessons, work, away, messages };
}
