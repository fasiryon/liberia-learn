// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=giving a taught lesson's homework is lesson support for the class, decided by lib/authz/classAuthority class.lesson.support with no subject; questions come from the scheduled lesson on the server, and answers are never sent or stored
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireRole, type SessionUser } from "@/lib/auth";
import { logAuditRequired } from "@/lib/audit";
import { assertLegacyRecordWriteAllowed, legacyRecordRefusalResponse } from "@/lib/academic-records/demo/legacyGuard";
import { authorizeClassAccessWithClient, isClassAccessAllowed } from "@/lib/authz/classAuthority";
import { readLessonHomework, refuse } from "@/lib/homework/fromLesson";
import { readMoeAlignmentCodes } from "@/lib/moe/alignmentReader";

export const dynamic = "force-dynamic";
type Context = { params: { id: string } };
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => new Date(Date.parse(today()) + days * 86_400_000);
/** Only a suggestion: the app does not know the school's closures, so the teacher chooses the day. */
const nextWeekday = () => { let days = 1; while ([0, 6].includes(daysFromToday(days).getUTCDay())) days++; return daysFromToday(days).toISOString().slice(0, 10); };
const bodySchema = z.object({ dueOn: z.iso.date("Choose a real due date.") }, "Choose a real due date.");

async function readForTeacher(tx: Tx, user: SessionUser, id: string) {
  const lesson = await readLessonHomework(tx, id, user.schoolId);
  const access = await authorizeClassAccessWithClient(tx, user, { classId: lesson.work.classId, fn: "class.lesson.support" });
  if (!isClassAccessAllowed(access)) throw refuse(403, "Not your class.");
  return lesson;
}

function failed(error: unknown): Response {
  const refused = legacyRecordRefusalResponse(error);
  if (refused) return refused;
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number" && status < 500) return NextResponse.json({ error: (error as Error).message }, { status });
  console.error("lesson homework failed", error);
  return NextResponse.json({ error: "The homework could not be saved. Try again." }, { status: 500 });
}

export async function GET(_req: Request, { params }: Context) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const { work, homework, questions, refusal, outdatedLabs } = await prisma.$transaction((tx) => readForTeacher(tx, user, params.id));
    const lesson = { title: work.content.title?.trim() || "Lesson", className: work.class.name, scheduledDate: work.scheduledDate, startTime: work.startTime, endTime: work.endTime };
    return NextResponse.json({ lesson, homework, questions, refusal: refusal?.message ?? null, outdatedLabs, suggestedDueOn: nextWeekday() });
  } catch (error) { return failed(error); }
}

export async function POST(req: Request, { params }: Context) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    await assertLegacyRecordWriteAllowed(user.schoolId, user.id);
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    const result = await prisma.$transaction(async (tx) => {
      // Two people closing one lesson wait for each other here, so the second one sees the first one's homework.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lesson-homework:${params.id}`}))`;
      const { work, homework, questions, items, refusal } = await readForTeacher(tx, user, params.id);
      if (homework) return { homework, already: true };
      if (refusal) throw refusal;
      if (!parsed.success) throw refuse(422, parsed.error.issues[0].message);
      const { dueOn } = parsed.data;
      if (dueOn < today() || dueOn > daysFromToday(60).toISOString().slice(0, 10)) throw refuse(422, "Choose a due date from today to 60 days from now.");
      const created = await tx.homework.create({
        data: {
          title: `Homework: ${work.content.title?.trim() || "lesson"}`.slice(0, 200), classId: work.classId, createdById: user.id,
          scheduledWorkId: work.id, contentId: work.contentId, generationMethod: "lesson", moeStandardCodes: readMoeAlignmentCodes(work.content.moeAlignments),
          questions: items.map((item, index) => ({ id: `q${index + 1}`, type: "FR", points: 5, ...item })),
          dueAt: new Date(`${dueOn}T23:59:59.000Z`),
        },
        select: { id: true, title: true, dueAt: true },
      });
      await logAuditRequired({ userId: user.id, schoolId: user.schoolId ?? undefined, action: "homework.created_from_lesson", resourceType: "homework", resourceId: created.id,
        details: { classId: work.classId, scheduledWorkId: work.id, contentId: work.contentId, questions: questions.length } }, tx);
      return { homework: created, already: false };
    });
    return NextResponse.json(result, { status: result.already ? 200 : 201 });
  } catch (error) { return failed(error); }
}
