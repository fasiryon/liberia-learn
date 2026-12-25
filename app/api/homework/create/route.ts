// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=creating homework is lesson support for the class, decided by lib/authz/classAuthority class.lesson.support with no subject, so a subject co-teacher is refused
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { authorizeClassAccess, isClassAccessDenied } from "@/lib/authz/classAuthority";
import { handleApiError } from "@/lib/errors/apiErrorHandler";

const DATE_MESSAGE = "Choose a real due date.";
const text = (max: number, message: string) => z.string(message).trim().max(max, message);
const bodySchema = z.object({
  classId: z.string("Choose a class.").trim().min(1, "Choose a class."),
  title: text(200, "The title is missing or too long.").min(1, "Add a title."),
  description: text(4000, "The description is too long.").nullish(),
  instructions: text(4000, "The instructions are too long.").nullish(),
  // A picked day means the end of that day, so homework is not late on the day it is due. Liberia is on UTC.
  dueAt: z.union([z.literal(""), z.iso.date(DATE_MESSAGE).transform((day) => `${day}T23:59:59.000Z`), z.iso.datetime(DATE_MESSAGE)], DATE_MESSAGE).nullish(),
  questions: z.array(z.object({
    prompt: text(2000, "A question is too long.").min(1, "A question is empty."),
    points: z.number("Points must be a number.").int("Points must be a whole number.").min(1, "Points must be at least 1.").max(100, "Points must be 100 or less.").default(5),
  }, "A question cannot be read."), "Add at least one question.").min(1, "Add at least one question.").max(50, "Use 50 questions or fewer."),
}, "The homework cannot be read.");

export async function POST(req: Request) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) return NextResponse.json({ error: "Your account has no school." }, { status: 403 });

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 422 });
    const { classId, title, description, instructions, dueAt, questions } = parsed.data;

    // Homework has no subject, so none is passed: the class teacher or an ADMIN of the class's school may create it.
    const access = await authorizeClassAccess(user, { classId, fn: "class.lesson.support" });
    if (isClassAccessDenied(access)) {
      // A missing class and another school's class look the same, so the answer does not reveal other schools' classes.
      const unknown = access.reason === "class_missing" || access.reason === "cross_school";
      return NextResponse.json({ error: unknown ? "Class not found." : "Not your class." }, { status: unknown ? 404 : 403 });
    }

    const homework = await prisma.homework.create({
      data: {
        title,
        description: description || null,
        instructions: instructions || null,
        questions: questions.map(({ prompt, points }, index) => ({ id: `q${index + 1}`, prompt, type: "FR", points })),
        dueAt: dueAt ? new Date(dueAt) : null,
        classId,
        createdById: user.id,
      },
    });
    return NextResponse.json({ homework });
  } catch (error) {
    return handleApiError(error, { route: "/api/homework/create", method: "POST" });
  }
}
