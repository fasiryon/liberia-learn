import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import type { ReportCard } from "@prisma/client";
import { legacyAssignmentScoreAuthority } from "@/lib/academic-records/v2/gradeCalculation";
import { loadHomeworkMarks } from "@/lib/homework/termMarks";
import { markPercent } from "@/lib/assignments/marks";

export type SubjectGrade = {
  subject: string;
  /** Null when no graded work exists for the term. Missing evidence is never reported as 0%. */
  average: number | null;
  assignmentCount: number;
  /** Marked homework, beside the average and never part of it. Absent when none was marked in the term. */
  homeworkAverage?: number;
  homeworkCount?: number;
  /** Nothing records exam results yet. Cards made before homework had its own column may hold a homework average here. */
  examScore?: number;
  masteryScore?: number;
};

export type AttendanceSummary = {
  totalDays: number;
  present: number;
  absent: number;
  /** Excused absences, reported separately from unexcused ones. Optional on cards generated before it existed. */
  excused?: number;
  late: number;
  /** Null when no attendance was recorded for the term. */
  rate: number | null;
};

export async function generateReportCard(
  studentId: string,
  termId: string,
  classId: string,
  createdBy: string
): Promise<ReportCard> {
  const term = await prisma.term.findUniqueOrThrow({
    where: { id: termId },
    include: { academicYear: { select: { schoolId: true } } },
  });
  const { startDate, endDate } = term;

  const existing = await prisma.reportCard.findUnique({
    where: { studentId_termId: { studentId, termId } },
  });
  if (existing?.status === "PUBLISHED") {
    return existing;
  }

  const student = await prisma.student.findUniqueOrThrow({
    where: { id: studentId },
    include: { user: { select: { schoolId: true } } },
  });
  const schoolId = student.user.schoolId;
  // A term, class or student from another school must never produce a card.
  if (!schoolId || term.academicYear.schoolId !== schoolId) {
    throw Object.assign(new Error("Term does not belong to the student's school"), { status: 409 });
  }

  // Aggregate graded submissions by subject within the term window, from this school only.
  const submissions = await prisma.assignmentSubmission.findMany({
    where: {
      studentId,
      score: { not: null },
      Assignment: { Class: { schoolId } },
      OR: [
        { gradedAt: { gte: startDate, lte: endDate } },
        { turnedInAt: { gte: startDate, lte: endDate } },
      ],
    },
    include: {
      Assignment: {
        include: { Class: { select: { subject: true } } },
      },
    },
  });

  const subjectMap = new Map<string, number[]>();
  for (const sub of submissions) {
    // LL-AEP-001: only teacher-verified scores are official. AI scores auto-released before the
    // fix still sit in `score` and never count.
    if (legacyAssignmentScoreAuthority(sub) !== "TEACHER") continue;
    const subject = String(sub.Assignment.Class.subject);
    const percent = markPercent(sub.score, sub.Assignment.points);
    if (percent === null) continue; // Above the points: it needs the teacher's check before it can count.
    if (!subjectMap.has(subject)) subjectMap.set(subject, []);
    subjectMap.get(subject)!.push(percent);
  }

  const primaryClass = await prisma.class.findFirst({
    where: { id: classId, schoolId },
    select: { subject: true },
  });
  if (!primaryClass) {
    throw Object.assign(new Error("Class does not belong to the student's school"), { status: 409 });
  }
  const primarySubject = primaryClass ? String(primaryClass.subject) : "UNKNOWN";

  // The Grade table is not read here: it holds the all-time homework average, not an exam result.
  const homework = await loadHomeworkMarks({ studentId, schoolId, startDate, endDate });

  const subjects = new Set([...subjectMap.keys(), ...homework.keys()]);
  if (subjects.size === 0) subjects.add(primarySubject);
  const subjectGrades: SubjectGrade[] = [...subjects].map((subject) => {
    const scores = subjectMap.get(subject) ?? [];
    const marks = homework.get(subject);
    return {
      subject,
      average: scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
      assignmentCount: scores.length,
      ...(marks ? { homeworkAverage: marks.average, homeworkCount: marks.count } : {}),
    };
  });

  // Attendance within the term date range for this class
  const attendanceRows = await prisma.attendance.findMany({
    where: {
      studentId,
      classId,
      date: { gte: startDate, lte: endDate },
    },
    select: { status: true },
  });

  const totalDays = attendanceRows.length;
  const present = attendanceRows.filter((a) => a.status === "PRESENT").length;
  const absent = attendanceRows.filter((a) => a.status === "ABSENT").length;
  const excused = attendanceRows.filter((a) => a.status === "EXCUSED").length;
  const late = attendanceRows.filter((a) => a.status === "LATE").length;
  const rate = totalDays > 0 ? Math.round((present / totalDays) * 100) : null;

  const attendanceSummary: AttendanceSummary = {
    totalDays,
    present,
    absent,
    excused,
    late,
    rate,
  };

  const reportCard = await prisma.reportCard.upsert({
    where: { studentId_termId: { studentId, termId } },
    create: {
      studentId,
      termId,
      schoolId,
      classId,
      subjectGrades: subjectGrades as object[],
      attendanceSummary: attendanceSummary as object,
      status: "DRAFT",
      generatedAt: new Date(),
      createdBy,
    },
    update: {
      classId,
      subjectGrades: subjectGrades as object[],
      attendanceSummary: attendanceSummary as object,
      generatedAt: new Date(),
      createdBy,
    },
  });

  void logAudit({
    userId: createdBy,
    action: "report_card.generated",
    resourceType: "ReportCard",
    resourceId: reportCard.id,
    schoolId,
    details: { studentId, termId, classId },
  });

  return reportCard;
}
