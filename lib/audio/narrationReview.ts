import { prisma } from "@/lib/db";
import { logAuditRequired } from "@/lib/audit";
import { readLessonAudioIntegrity, sha256Text } from "@/lib/audio/lessonAudioIntegrity";
import { checkNarration, type NarrationCheck, type NarrationReview } from "@/lib/audio/narrationCheck";
import { PRONUNCIATIONS, applyPronunciations } from "@/lib/audio/pronunciationDictionary";
import { narrationSections } from "@/lib/audio/narrationVoice";
import { selectStudentLessonAudioText } from "@/lib/curriculum/studentLessonProjection";

/**
 * The listener's queue. A held recording reaches learners only when a listed person approves it, and an approval is for
 * one exact file, saying these words, with these spellings. Every decision is audited in the same transaction.
 */
export type NarrationAction = "APPROVE" | "REJECT" | "UNDO" | "RERECORD";
/** OUTDATED: the spelling changed after this clip was made, so nobody can approve it. */
export type HeldPartState = "WAITING" | "REJECTED" | "OUTDATED";
export type HeldPart = { partNumber: number; storageUrl: string; assetSha256: string; text: string; state: HeldPartState; note: string | null;
  names: { term: string; say: string | null }[]; differences: { expected: string; heard: string }[] };
export type HeldLesson = { audioId: string; title: string; grade: number; subject: string; lessonChanged: boolean; parts: HeldPart[] };

type Part = Record<string, unknown> & { partNumber: number; status: string; storageUrl?: string; spokenSha256?: string; review?: NarrationReview; check?: Partial<NarrationCheck> };
type Row = { voice: string; contentVersion: string; audioParts: unknown; lesson: { version: string; payload: unknown } };
const refuse = (message: string, status = 409) => Object.assign(new Error(message), { status });
const partsOf = (value: unknown): Part[] => (Array.isArray(value) ? value.filter((p): p is Part => Boolean(p) && typeof p === "object" && Number.isInteger((p as Part).partNumber)) : []);
export const isRerecordOpen = () => process.env.NARRATION_RERECORD_ENABLED?.trim() === "true";

/** The words each part should say, or null when the lesson is no longer the one that was recorded. */
function currentChunks(row: Row): string[] | null {
  const text = selectStudentLessonAudioText(row.lesson.payload).trim(), chunks = narrationSections(text, row.voice), parts = partsOf(row.audioParts);
  const same = row.contentVersion === row.lesson.version && chunks.length > 0 && parts.length === chunks.length &&
    parts.every((part, i) => part.partNumber === i + 1 && readLessonAudioIntegrity(part)?.sourceTextHash === sha256Text(text));
  return same ? chunks : null;
}
const isOutdated = (part: Part, chunk: string) => part.spokenSha256 !== sha256Text(applyPronunciations(chunk).spoken);
/** Finished parts from before spellings were recorded have no hash. They are out of date only if a spelling now applies. */
const isFinishedOutdated = (part: Part, chunk: string) => (part.spokenSha256 ? isOutdated(part, chunk) : applyPronunciations(chunk).spoken !== chunk);
const lessonFields = { select: { version: true, title: true, grade: true, subject: true, payload: true } } as const;

const PAGE = 50;
const readHeldPage = (after?: string) => prisma.lessonAudio.findMany({ where: { status: "HELD" }, orderBy: [{ generatedAt: "asc" }, { id: "asc" }], take: PAGE, ...(after ? { cursor: { id: after }, skip: 1 } : {}), include: { lesson: lessonFields } });

/**
 * Oldest first, lessons that can be decided now before those that are stuck. A lesson is stuck when its words changed or
 * its clips need a new recording. The queue is read until enough can be decided, so stuck lessons never hide the others.
 */
export async function listHeldNarration(limit = 20): Promise<{ total: number; lessons: HeldLesson[] }> {
  const waiting: HeldLesson[] = [], stuck: HeldLesson[] = [], total = await prisma.lessonAudio.count({ where: { status: "HELD" } });
  for (let after: string | undefined; ;) {
    const rows = await readHeldPage(after);
    for (const lesson of rows.map(toHeldLesson)) (lesson.parts.some((part) => part.state === "WAITING") ? waiting : stuck).push(lesson);
    stuck.length = Math.min(stuck.length, limit);
    if (rows.length < PAGE || waiting.length >= limit) return { total, lessons: [...waiting, ...stuck].slice(0, limit) };
    after = rows[rows.length - 1].id;
  }
}

function toHeldLesson(row: Awaited<ReturnType<typeof readHeldPage>>[number]): HeldLesson {
  const chunks = currentChunks(row);
  return { audioId: row.id, title: row.lesson.title, grade: row.lesson.grade, subject: String(row.lesson.subject), lessonChanged: !chunks,
    parts: !chunks ? [] : partsOf(row.audioParts).filter((part) => part.status === "HELD" && part.storageUrl).map((part) => {
      const text = chunks[part.partNumber - 1];
      return { partNumber: part.partNumber, storageUrl: part.storageUrl!, assetSha256: readLessonAudioIntegrity(part)?.assetSha256 ?? "", text, note: part.review?.note ?? null,
        state: isOutdated(part, text) ? "OUTDATED" : part.review?.decision === "REJECTED" ? "REJECTED" : "WAITING",
        names: applyPronunciations(text).found.map((term) => { const entry = PRONUNCIATIONS.find((e) => e.term === term)!; return { term, say: entry.status === "APPROVED" ? entry.say : null }; }),
        differences: (part.check?.differences ?? []).map(({ expected, heard }) => ({ expected, heard })) };
    }) };
}

export async function decideNarration(input: { audioId: string; partNumber: number; assetSha256: string; action: NarrationAction; note?: string; userId: string }): Promise<{ released: boolean }> {
  if (input.action === "RERECORD" && !isRerecordOpen()) throw refuse("narration_rerecord_off");
  return prisma.$transaction(async (tx) => {
    // Two listeners may decide on parts of the same lesson at once; the lock keeps both decisions.
    await tx.$queryRaw`SELECT "id" FROM "LessonAudio" WHERE "id" = ${input.audioId} FOR UPDATE`;
    const row = await tx.lessonAudio.findUnique({ where: { id: input.audioId }, include: { lesson: lessonFields } });
    if (!row) throw refuse("narration_not_found", 404);
    const parts = partsOf(row.audioParts), part = parts.find((p) => p.partNumber === input.partNumber);
    if (!part) throw refuse("narration_not_found", 404);
    if (!input.assetSha256 || readLessonAudioIntegrity(part)?.assetSha256 !== input.assetSha256) throw refuse("narration_clip_changed");
    let next: Part, status = "HELD", chunks: string[] | null = null;
    if (input.action === "UNDO") {
      if (!part.review || !["HELD", "GENERATED"].includes(row.status)) throw refuse("narration_nothing_to_undo");
      const { review: _review, ...rest } = part; next = { ...rest, status: "HELD" } as Part;
    } else {
      if (row.status !== "HELD" || part.status !== "HELD") throw refuse("narration_not_waiting");
      chunks = currentChunks(row);
      if (!chunks) throw refuse("narration_lesson_changed");
      const chunk = chunks[part.partNumber - 1], outdated = isOutdated(part, chunk);
      if (input.action === "RERECORD") {
        if (!outdated && part.review?.decision !== "REJECTED") throw refuse("narration_not_rejected");
        next = part; status = "PENDING";
      } else {
        if (outdated) throw refuse("narration_spelling_changed");
        const now = checkNarration(chunk, null), approved = input.action === "APPROVE";
        next = { ...part, status: approved ? "GENERATED" : "HELD", review: { decision: approved ? "APPROVED" : "REJECTED", reviewer: input.userId, reviewedOn: new Date().toISOString().slice(0, 10),
          assetSha256: input.assetSha256, sourceSha256: now.sourceSha256, pronunciationVersion: now.pronunciationVersion, ...(!approved && input.note ? { note: input.note } : {}) } };
      }
    }
    // A spelling may have changed since another part was approved. That part goes back to waiting for a new recording.
    const audioParts = parts.map((p) => {
      if (p === part) return next;
      if (input.action !== "APPROVE" || p.status !== "GENERATED" || !isFinishedOutdated(p, chunks![p.partNumber - 1])) return p;
      const { review: _review, ...rest } = p; return { ...rest, status: "HELD" } as Part;
    });
    const released = status === "HELD" && audioParts.every((p) => p.status === "GENERATED" && p.storageUrl);
    await tx.lessonAudio.update({ where: { id: row.id }, data: { status: released ? "GENERATED" : status, storageUrl: released ? audioParts[0].storageUrl! : "", audioParts: audioParts as object[] } });
    await logAuditRequired({ action: `narration.review.${input.action.toLowerCase()}`, resourceType: "LessonAudio", resourceId: row.id, userId: input.userId,
      details: { lessonId: row.lessonId, contentVersion: row.contentVersion, partNumber: part.partNumber, assetSha256: input.assetSha256, released, ...(input.note ? { note: input.note } : {}) } }, tx);
    return { released };
  });
}
