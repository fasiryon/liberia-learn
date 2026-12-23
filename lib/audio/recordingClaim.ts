import type { Prisma } from "@prisma/client";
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
