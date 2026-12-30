import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { linkedLabQuestions, outdatedLinkedLabs, type LabQuestion } from "@/lib/interactive-labs/v2/writtenQuestions";

type Db = Pick<Prisma.TransactionClient, "scheduledWork" | "homework" | "assignment">;
export const refuse = (status: number, message: string) => Object.assign(new Error(message), { status });
const MAX_QUESTIONS = 50, MAX_LENGTH = 2000;

/**
 * The lesson's written homework questions, without their answers: students can read what a homework row holds.
 * Empty when any part cannot be given as plain written questions, so no question is lost or changed on the way.
 */
export function lessonQuestions(payload: unknown): string[] {
  const items = (payload as { homework?: unknown } | null)?.homework;
  if (!Array.isArray(items) || items.length > MAX_QUESTIONS) return [];
  const texts = items.map((item) => {
    if (typeof item === "string") return item.trim();
    if (!item || typeof item !== "object" || Object.keys(item).some((key) => key !== "prompt" && key !== "answer")) return "";
    return typeof item.prompt === "string" ? item.prompt.trim() : "";
  });
  return texts.every((text) => text && text.length <= MAX_LENGTH) ? texts : [];
}

/** True when the lesson has homework of its own that `lessonQuestions` could not give. Lab questions must never stand in for it. */
const hasUnusableHomework = (payload: unknown, written: string[]): boolean => {
  const own = (payload as { homework?: unknown } | null)?.homework;
  return written.length === 0 && own !== undefined && own !== null && !(Array.isArray(own) && own.length === 0);
};

/** What one scheduled lesson can give as homework. The browser names only the scheduled lesson; the rest is read here. */
export async function readLessonHomework(db: Db, scheduledWorkId: string, schoolId: string | null | undefined) {
  const work = await db.scheduledWork.findUnique({
    where: { id: scheduledWorkId },
    select: {
      id: true, classId: true, contentId: true, isDelivered: true, bundleId: true, itemId: true, scheduledDate: true, startTime: true, endTime: true, suggestedLabs: true,
      class: { select: { schoolId: true, name: true, gradeLevel: true } }, content: { select: { title: true, payload: true, moeAlignments: true } },
    },
  });
  // Another school's lesson and a missing one look the same.
  if (!schoolId || !work || work.class.schoolId !== schoolId) throw refuse(404, "Lesson not found.");
  const homework = await db.homework.findFirst({ where: { scheduledWorkId }, select: { id: true, title: true, dueAt: true } });
  const factory = Boolean(work.bundleId || work.itemId), written = factory ? [] : lessonQuestions(work.content.payload);
  // A linked 3D lab adds its written questions to the same homework, so one teacher marks all of it in one place.
  const labQuestions = factory || hasUnusableHomework(work.content.payload, written) ? [] : linkedLabQuestions(work.suggestedLabs, work.class.gradeLevel);
  const items: Array<{ prompt: string; lab?: LabQuestion["lab"] }> = [...written.map((prompt) => ({ prompt })), ...labQuestions];
  const questions = items.map((item) => item.prompt);
  const refusal = homework ? null
    : factory ? refuse(422, "Homework from this kind of lesson is not ready yet.")
    : questions.length > MAX_QUESTIONS ? refuse(422, "This lesson and its lab have too many questions for one homework.")
    : !questions.length ? refuse(422, "This lesson has no homework questions that can be given.")
    : !work.isDelivered ? refuse(409, "Mark the lesson as delivered first.")
    : (await db.assignment.findFirst({ where: { scheduledWorkId }, select: { id: true } })) ? refuse(409, "This lesson already has an assignment.")
    : null;
  return { work, homework, questions, items, refusal, outdatedLabs: factory ? [] : outdatedLinkedLabs(work.suggestedLabs) };
}

/** A lesson's work is a homework or an assignment, never both. Call this before an assignment is made for a scheduled lesson. */
export async function assertNoLessonHomework(scheduledWorkId: string | null | undefined): Promise<void> {
  if (scheduledWorkId && (await prisma.homework.findFirst({ where: { scheduledWorkId }, select: { id: true } }))) throw refuse(409, "This lesson already has homework.");
}
