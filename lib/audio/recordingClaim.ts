import type { LessonAudio, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Who may record a lesson. Every path that starts a recording must claim it here first, so a lesson is bought once.
 * A run may last 300 seconds and Voice A renews the time after each section, so an older mark means the run was stopped.
 */
export const RECORDING_STALE_MS = 10 * 60_000;
type Recording = { status: string; generatedAt?: Date | null };
const staleBefore = () => new Date(Date.now() - RECORDING_STALE_MS);
export const isBeingRecorded = (audio: Recording | null | undefined): boolean => audio?.status === "PROCESSING" && Boolean(audio.generatedAt) && audio.generatedAt! >= staleBefore();
/** Waiting lessons, and lessons whose run was stopped. */
export const claimable = (voices: string[]): Prisma.LessonAudioWhereInput => ({ voice: { in: voices }, OR: [{ status: "PENDING" }, { status: "PROCESSING", generatedAt: { lt: staleBefore() } }] });
/** True for one caller only. The time is compared too, so two runs cannot both take up the same stopped lesson. */
export async function claimRecording(audio: Recording & { id: string }): Promise<boolean> {
  if (isBeingRecorded(audio)) return false;
  const where = audio.status === "PROCESSING" ? { id: audio.id, status: audio.status, generatedAt: audio.generatedAt ?? undefined } : { id: audio.id, status: "PENDING" };
  return (await prisma.lessonAudio.updateMany({ where, data: { status: "PROCESSING", generatedAt: new Date() } })).count === 1;
}

/**
 * Puts a lesson in the queue, but only if its record is still as the caller read it. Null means another request or run
 * got there first, so nothing was written. One conditional UPDATE decides: an upsert may read first and write later.
 */
export async function queueRecording<Seen extends Recording = LessonAudio>(input: {
  key: { lessonId: string; contentVersion: string; voice: string };
  seen: Seen | null | undefined;
  data: { estimatedCostUsd: number; audioParts?: Prisma.InputJsonValue };
}): Promise<Seen | LessonAudio | null> {
  const data = { status: "PENDING", ...input.data };
  if (input.seen) {
    const where = { ...input.key, status: input.seen.status, generatedAt: input.seen.generatedAt ?? null };
    return (await prisma.lessonAudio.updateMany({ where, data })).count === 1 ? { ...input.seen, ...data } as Seen : null;
  }
  try {
    return await prisma.lessonAudio.create({ data: { ...input.key, ...data } });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return null;
    throw error;
  }
}
