// route-policy: auth=session; scope=tenant; authority=student-guardian-teacher-or-school-admin; rationale=finds platform lessons, and lessons, events and assignments of the signed-in person's own school only
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { learnerRowAllowed, learnerScopeAllows, learnerVisibilityWhere, loadLearnerScope, type LearnerVisibilityScope } from "@/lib/curriculum/learnerEligibility";
import { lessonAudiences, maySchoolFind, SEARCH_READ_FACTOR } from "@/lib/curriculum/lessonAudience";

export const dynamic = "force-dynamic";

type SearchType = "lessons" | "events" | "assignments";

// A role that is not named here has no rule for what it may find, so it is refused.
const ROLES = new Set(["STUDENT", "GUARDIAN", "TEACHER", "ADMIN"]);
const ALLOWED_ROLES_FOR_ASSIGNMENTS = new Set(["TEACHER", "ADMIN"]);

/** Of these lessons, the ones a learner with this scope could open: the same rule as the student's lesson list and the Tutor. */
async function openToLearner(scope: LearnerVisibilityScope, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.curriculumContent.findMany({
    where: { AND: [{ id: { in: ids } }, learnerVisibilityWhere(scope)] },
    select: {
      id: true, contentId: true, grade: true, schoolId: true, teacherCreated: true, visibility: true, versionId: true, payload: true,
      curriculumVersion: { select: { status: true } },
      provenance: { select: { lifecycleState: true } },
    },
  });
  const open = new Set<string>();
  for (const row of rows) if (learnerRowAllowed(row) && (await learnerScopeAllows(prisma, row, scope))) open.add(row.id);
  return open;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    if (!ROLES.has(user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const typesParam = searchParams.get("types") ?? "lessons,events";
    const types = typesParam.split(",").map((t) => t.trim() as SearchType);

    if (!q || q.length < 2) {
      return NextResponse.json({ lessons: [], events: [], assignments: [] });
    }

    const schoolId = user.schoolId;
    const results: {
      lessons: Array<{ contentId: string; title: string | null; subject: string; grade: number }>;
      events: Array<{ id: string; title: string; eventDate: string; description: string | null }>;
      assignments: Array<{ id: string; title: string; subject: string; dueAt: string | null }>;
    } = { lessons: [], events: [], assignments: [] };

    const tsQuery = q
      .replace(/[^a-zA-Z0-9 ]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => `${word}:*`)
      .join(" & ");

    if (!tsQuery) {
      return NextResponse.json(results);
    }

    // Lessons
    if (types.includes("lessons")) {
      const lessonsRaw = await prisma.$queryRawUnsafe<
        Array<{ id: string; contentId: string; title: string | null; subject: string; grade: number }>
      >(
        `SELECT "id", "contentId", "title", "subject", "grade"
         FROM "CurriculumContent"
         WHERE to_tsvector('english', coalesce(title, '') || ' ' || coalesce(subject, '')) @@ to_tsquery('english', $1)
         AND status = 'published'
         AND ("schoolId" = $2 OR "schoolId" IS NULL)
         LIMIT ${10 * SEARCH_READ_FACTOR}`,
        tsQuery,
        schoolId ?? null
      );
      // The query only narrows the rows; lessonAudiences decides who may find a lesson.
      const audiences = await lessonAudiences(lessonsRaw.map((row) => row.id));
      // A guardian finds platform lessons only, until their children's classes decide what they may see.
      const isGuardian = user.role === "GUARDIAN";
      const inSchool = lessonsRaw.filter((row) => maySchoolFind(audiences.get(row.id), isGuardian ? null : schoolId));
      const scope = isGuardian ? { schoolId: null, classIds: [] } : user.role === "STUDENT" ? await loadLearnerScope(prisma, user) : null;
      const open = scope ? await openToLearner(scope, inSchool.map((row) => row.id)) : null;
      results.lessons = inSchool
        .filter((row) => !open || open.has(row.id))
        .slice(0, 10)
        .map(({ contentId, title, subject, grade }) => ({ contentId, title, subject, grade }));
    }

    // Events
    if (types.includes("events") && schoolId) {
      const eventsRaw = await prisma.$queryRawUnsafe<
        Array<{ id: string; title: string; eventDate: Date; description: string | null }>
      >(
        `SELECT id, title, "eventDate", description
         FROM "SchoolEvent"
         WHERE "schoolId" = $1
         AND to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '')) @@ to_tsquery('english', $2)
         ORDER BY "eventDate" ASC
         LIMIT 10`,
        schoolId,
        tsQuery
      );
      results.events = eventsRaw.map((e) => ({
        id: e.id,
        title: e.title,
        eventDate: e.eventDate instanceof Date ? e.eventDate.toISOString() : String(e.eventDate),
        description: e.description,
      }));
    }

    // Assignments (teachers, admins, moe only)
    if (types.includes("assignments") && ALLOWED_ROLES_FOR_ASSIGNMENTS.has(user.role) && schoolId) {
      const assignmentsRaw = await prisma.$queryRawUnsafe<
        Array<{ id: string; title: string; subject: string; dueAt: Date | null }>
      >(
        `SELECT a.id, a.title, c.subject, a."dueAt"
         FROM "Assignment" a
         JOIN "Class" c ON c.id = a."classId"
         WHERE c."schoolId" = $1
         AND to_tsvector('english', coalesce(a.title, '')) @@ to_tsquery('english', $2)
         ORDER BY a."createdAt" DESC
         LIMIT 10`,
        schoolId,
        tsQuery
      );
      results.assignments = assignmentsRaw.map((a) => ({
        id: a.id,
        title: a.title,
        subject: String(a.subject).replace(/_/g, " "),
        dueAt: a.dueAt instanceof Date ? a.dueAt.toISOString() : a.dueAt ? String(a.dueAt) : null,
      }));
    }

    return NextResponse.json(results);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message ?? "Search failed" }, { status: error?.status ?? 500 });
  }
}
