// route-policy: auth=session; scope=record; authority=class-teacher-subject-coteacher-or-school-admin; rationale=lists titles of published lessons a person may add to one class, for the class and subjects lib/authz/classAuthority allows them
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { normalizeClassSubject } from "@/lib/authz/classAuthority";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { inferClassGrade } from "@/lib/teacher/lessonAuthoring";
import { listSchedulableLessons } from "@/lib/teacher/schedulableLessons";
import { NOT_ASSIGNED, subjectsToAdd } from "@/lib/teacher/scheduleAccess";

export const dynamic = "force-dynamic";

const Query = z.object({ classId: z.string().min(1), grade: z.coerce.number().int().min(1).max(12).optional() });

/** The published lessons this person may choose for a class. Titles only. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const query = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!query.success) return NextResponse.json({ error: "Choose a class first." }, { status: 400 });
    const subjects = await subjectsToAdd(user, query.data.classId);
    if (!user.schoolId || subjects?.length === 0) return NextResponse.json(NOT_ASSIGNED, { status: 403 });

    let grade = query.data.grade ?? null;
    if (!grade) {
      const row = await prisma.class.findFirst({
        where: { id: query.data.classId, schoolId: user.schoolId },
        select: { gradeLevel: true, enrollments: { select: { Student: { select: { currentGrade: true } } } } },
      });
      grade = row ? row.gradeLevel ?? inferClassGrade(row.enrollments) : null;
    }
    if (!grade) return NextResponse.json({ grade: null, lessons: [], more: false });

    const { lessons, more } = await listSchedulableLessons(user.schoolId, grade);
    return NextResponse.json({ grade, more, lessons: subjects === null ? lessons : lessons.filter((row) => subjects.includes(normalizeClassSubject(row.subject) as string)) });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
