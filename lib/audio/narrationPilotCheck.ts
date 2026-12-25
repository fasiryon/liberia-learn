import type { PrismaClient } from "@prisma/client";
import { narrationPilotBlockers } from "@/lib/audio/narrationCheck";
import { selectStudentLessonAudioText } from "@/lib/curriculum/studentLessonProjection";

/** For a named list of lessons: what blocks each from a pilot. Every id is reported, and an unknown lesson or an empty list blocks. */
export async function checkPilotNarration(db: Pick<PrismaClient, "curriculumContent">, contentIds: readonly string[]): Promise<{ satisfied: boolean; blockers: Record<string, string[]> }> {
  const rows = await db.curriculumContent.findMany({ where: { contentId: { in: [...contentIds] } }, select: { contentId: true, version: true, payload: true,
    audioAssets: { orderBy: { generatedAt: "desc" }, take: 1, select: { status: true, voice: true, contentVersion: true, audioParts: true } } } });
  const blockers = Object.fromEntries(contentIds.map(id => {
    const row = rows.find(r => r.contentId === id);
    return [id, row ? narrationPilotBlockers(row.audioAssets[0], { sourceText: selectStudentLessonAudioText(row.payload), contentVersion: row.version }) : ["lesson_not_found"]];
  }));
  return { satisfied: contentIds.length > 0 && Object.values(blockers).every(list => !list.length), blockers };
}
