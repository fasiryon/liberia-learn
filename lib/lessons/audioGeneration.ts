import { prisma } from "@/lib/db";
import { isAiLimitError, reserveAiLimit, type SpendBooking } from "@/lib/ai/directSpend";
import { logAIInteraction } from "@/lib/ai/interactionLog";
import { enqueueJob, isQueueConfigured, JobType } from "@/lib/queue";
import { uploadBinaryToSupabase } from "@/lib/supabaseStorage";
import { lessonAudioObjectPath } from "@/lib/audio/lessonAudioPath";
import { selectStudentLessonAudioText } from "@/lib/curriculum/studentLessonProjection";
import {
  buildLessonAudioIntegrity,
  isLessonAudioIntegrityCurrent,
  readLessonAudioIntegrityFromParts,
  sha256Bytes,
  sha256Text,
} from "@/lib/audio/lessonAudioIntegrity";
import { NARRATION_NOT_AVAILABLE, TTS_MODEL, createOpenAiLessonAudioProvider, type LessonAudioProvider } from "@/lib/audio/lessonAudioProvider";
import { PREVIOUS_VOICE, VOICE_A, estimateNarrationCostUsd, isNarrationOpen, narrationModel, narrationSections, newRecordingVoice, openNarrationVoices, playableVoices } from "@/lib/audio/narrationVoice";
import { checkNarration, type NarrationCheck, type NarrationReview } from "@/lib/audio/narrationCheck";
import { claimRecording, claimable, isBeingRecorded, queueRecording } from "@/lib/audio/recordingClaim";
import { applyPronunciations } from "@/lib/audio/pronunciationDictionary";

export const LESSON_AUDIO_BUCKET = "lesson-audio";
export const DEFAULT_TTS_VOICE = PREVIOUS_VOICE;
export { TTS_MODEL };

/** HELD: a person must listen before learners can hear it. NOT_AVAILABLE: no voice can be asked for new audio now. */
type AudioStatus = "NOT_GENERATED" | "PENDING" | "GENERATED" | "STALE" | "FAILED" | "HELD" | "NOT_AVAILABLE";

export const estimateTtsCostUsd = (text: string, voice: string = DEFAULT_TTS_VOICE) => estimateNarrationCostUsd(text, voice);

/** A finished recording of this exact text in an older voice, when a newer voice is in use. It is played, not bought again. */
async function findOlderVoiceRecording(lessonId: string, contentVersion: string, sourceText: string | undefined) {
  const older = playableVoices().filter((voice) => voice !== newRecordingVoice());
  if (!older.length) return null;
  const audio = await prisma.lessonAudio.findFirst({ where: { lessonId, contentVersion, voice: { in: older }, status: "GENERATED" }, orderBy: { generatedAt: "desc" } });
  return audio && (sourceText === undefined || isLessonAudioIntegrityCurrent(audio.audioParts, sourceText)) ? audio : null;
}

type AudioPart = {
  partNumber: number;
  storageUrl?: string;
  status: "PENDING" | "GENERATED" | "FAILED" | "HELD";
  check?: NarrationCheck & { assetSha256: string };
  review?: NarrationReview;
  /** The words sent to the voice, with respellings. A held clip made with an older spelling is made again. */
  spokenSha256?: string;
  charLength: number;
  error?: string;
  sourceTextHash?: string;
  assetSha256?: string;
  language?: string;
  format?: string;
  generatorVersion?: string;
  byteLength?: number;
};

/** Already paid for and still useful: finished, or held for a listener who has not rejected it. */
function isKept(part: AudioPart | undefined, chunk: string): part is AudioPart {
  if (!part?.storageUrl) return false;
  return part.status === "GENERATED" || (part.status === "HELD" && part.review?.decision !== "REJECTED" && part.spokenSha256 === sha256Text(applyPronunciations(chunk).spoken));
}

function parseAudioParts(value: unknown): AudioPart[] {
  return Array.isArray(value)
    ? value.filter((part): part is AudioPart => {
        const p = part as AudioPart;
        return Number.isFinite(Number(p.partNumber)) && Number.isFinite(Number(p.charLength));
      })
    : [];
}

export async function getCurrentLessonAudio(
  lessonId: string,
  contentVersion: string,
  namedVoice?: string,
  sourceText?: string,
) {
  const voice = namedVoice ?? newRecordingVoice();
  const audio = await prisma.lessonAudio.findFirst({
    where: { lessonId, voice },
    orderBy: { generatedAt: "desc" },
  });
  const isCurrent = audio?.status === "GENERATED" && audio.contentVersion === contentVersion && (sourceText === undefined || isLessonAudioIntegrityCurrent(audio.audioParts, sourceText));
  const older = isCurrent || namedVoice ? null : await findOlderVoiceRecording(lessonId, contentVersion, sourceText);
  if (older) return { status: "GENERATED" as AudioStatus, audio: older };
  if (!audio) return { status: "NOT_GENERATED" as AudioStatus, audio: null };
  if (
    audio.status === "GENERATED" &&
    (audio.contentVersion !== contentVersion ||
      (sourceText !== undefined && !isLessonAudioIntegrityCurrent(audio.audioParts, sourceText)))
  ) {
    return { status: "STALE" as AudioStatus, audio };
  }
  if (audio.status === "PENDING" && !isNarrationOpen(voice)) return { status: "NOT_AVAILABLE" as AudioStatus, audio };
  return { status: audio.status as AudioStatus, audio };
}

export async function queueLessonAudioGeneration(input: {
  lessonId: string;
  contentVersion: string;
  voice?: string;
  schoolId?: string | null;
  userId?: string | null;
  text: string;
}) {
  const voice = input.voice ?? newRecordingVoice();
  const existing = await prisma.lessonAudio.findUnique({
    where: {
      lessonId_contentVersion_voice: {
        lessonId: input.lessonId,
        contentVersion: input.contentVersion,
        voice,
      },
    },
  });
  if (existing?.status === "GENERATED" && isLessonAudioIntegrityCurrent(existing.audioParts, input.text)) return existing;
  const older = input.voice ? null : await findOlderVoiceRecording(input.lessonId, input.contentVersion, input.text);
  if (older) return older;
  // Asking again would buy the same clip twice; a listener decides first.
  if (existing?.status === "HELD" && isLessonAudioIntegrityCurrent(existing.audioParts, input.text)) return { id: existing.id, status: "HELD" as const, storageUrl: null, audioParts: null };
  // Being recorded now. Queuing it again would buy the same sections twice.
  // A waiting lesson is left alone too: a run may claim it at this moment.
  if (existing && (isBeingRecorded(existing) || (existing.status === "PENDING" && isNarrationOpen(voice) && isLessonAudioIntegrityCurrent(existing.audioParts, input.text)))) return { id: existing.id, status: "PENDING" as const, storageUrl: null, audioParts: null };
  // Nothing is written or queued, so stored audio and its record stay as they are.
  if (!isNarrationOpen(voice)) return { id: existing?.id ?? null, status: "NOT_AVAILABLE" as const, storageUrl: null, audioParts: null };

  const estimatedCostUsd = estimateTtsCostUsd(input.text, voice);
  // Sections that an interrupted run already paid for stay, so the next run continues after them.
  const paidFor = voice === VOICE_A && isLessonAudioIntegrityCurrent(existing?.audioParts, input.text) ? parseAudioParts(existing?.audioParts).filter((part) => part.storageUrl) : [];
  const waiting = [{ partNumber: 0, status: "PENDING", charLength: input.text.length, ...buildLessonAudioIntegrity({ sourceText: input.text }) }];
  const record = await queueRecording({
    key: { lessonId: input.lessonId, contentVersion: input.contentVersion, voice },
    seen: existing,
    data: { estimatedCostUsd, audioParts: paidFor.length ? paidFor : waiting },
  });
  // Another request or run took this lesson after it was read here, so it is already on its way.
  if (!record) return { id: existing?.id ?? null, status: "PENDING" as const, storageUrl: null, audioParts: null };

  await logAIInteraction({
    route: "/api/admin/curriculum/audio",
    feature: "curriculum",
    schoolId: input.schoolId ?? null,
    userId: input.userId ?? null,
    contentId: input.lessonId,
    lessonId: input.lessonId,
    requestType: "tts_generation_queued",
    model: narrationModel(voice),
    provider: "openai",
    estimatedCostUSD: 0, // Nothing is paid yet. Each section is recorded when it is made.
    contentVersion: input.contentVersion,
    metadata: { voice, status: "PENDING", expectedCostUSD: estimatedCostUsd },
  });

  if (isQueueConfigured()) {
    await enqueueJob(JobType.GENERATE_LESSON_AUDIO, {
      lessonId: input.lessonId,
      contentVersion: input.contentVersion,
      voice,
    });
  }

  return record;
}

/** Loaded only when used, so the converter is not part of pages that only play audio. */
async function createProvider(voice: string): Promise<LessonAudioProvider> {
  if (voice !== VOICE_A) return createOpenAiLessonAudioProvider();
  return (await import("@/lib/audio/voiceAProvider")).createVoiceAProvider();
}

type NarrationOrder = {
  lessonId: string;
  contentVersion: string;
  voice?: string;
  text: string;
  grade?: number;
  subject?: string;
  schoolId?: string | null;
  userId?: string | null;
  provider?: LessonAudioProvider;
};

export async function generateLessonAudioNow(input: NarrationOrder) {
  let booking: SpendBooking | null = null;
  try {
    return await narrateLesson(input, async (totalUsd) => (booking = await reserveAiLimit({ schoolId: input.schoolId, userId: input.userId }, totalUsd)));
  } finally {
    await (booking as SpendBooking | null)?.release();
  }
}

async function narrateLesson(input: NarrationOrder, book: (totalUsd: number) => Promise<SpendBooking>) {
  const voice = input.voice ?? newRecordingVoice();
  const estimatedCostUsd = estimateTtsCostUsd(input.text, voice);
  const sourceText = input.text.trim();
  const chunks = narrationSections(sourceText, voice);
  if (chunks.length === 0) {
    throw new Error("Lesson has no readable text.");
  }
  const existing = await prisma.lessonAudio.findUnique({
    where: {
      lessonId_contentVersion_voice: {
        lessonId: input.lessonId,
        contentVersion: input.contentVersion,
        voice,
      },
    },
  });
  if (existing?.status === "GENERATED" && existing.storageUrl && isLessonAudioIntegrityCurrent(existing.audioParts, sourceText)) {
    return existing;
  }
  // Before the first write, so a refusal leaves stored audio as it is.
  if (!input.provider && !isNarrationOpen(voice)) throw new Error(NARRATION_NOT_AVAILABLE);
  if (input.provider && !input.provider.readsExactly && !input.provider.transcribe) throw new Error("narration_check_required");
  const existingParts = isLessonAudioIntegrityCurrent(existing?.audioParts, sourceText)
    ? parseAudioParts(existing?.audioParts)
    : [];

  const toBuy = chunks.filter((chunk, index) => !isKept(existingParts.find((part) => part.partNumber === index + 1), chunk));
  // Booked whole before the first section, so one lesson, or two at once, cannot go past the limit.
  const booking = toBuy.length ? await book(toBuy.reduce((sum, chunk) => sum + estimateTtsCostUsd(applyPronunciations(chunk).spoken, voice), 0)) : null;

  // Finished audio is replaced only by new audio that is ready, so a failure or a held clip leaves it playing.
  const keepsPrior = existing?.status === "GENERATED" && Boolean(existing.storageUrl);
  if (!keepsPrior) await prisma.lessonAudio.upsert({
    where: {
      lessonId_contentVersion_voice: {
        lessonId: input.lessonId,
        contentVersion: input.contentVersion,
        voice,
      },
    },
    update: {
      status: "PROCESSING",
      generatedAt: new Date(),
      estimatedCostUsd,
    },
    create: {
      lessonId: input.lessonId,
      contentVersion: input.contentVersion,
      voice,
      storageUrl: "",
      status: "PROCESSING",
      generatedAt: new Date(),
      estimatedCostUsd,
    },
  });

  const provider = input.provider ?? await createProvider(voice);
  const audioParts: AudioPart[] = [];
  let totalBytes = 0;

  for (let index = 0; index < chunks.length; index += 1) {
    const partNumber = index + 1;
    const existingPart = existingParts.find((part) => part.partNumber === partNumber);
    if (isKept(existingPart, chunks[index])) {
      audioParts.push(existingPart);
      continue;
    }

    try {
      const { spoken } = applyPronunciations(chunks[index]);
      const audioBuffer = await provider.generateMp3({ text: spoken, voice }).catch((error) => {
        // A plain refusal costs nothing. After a broken connection nobody knows, so its price stays booked.
        if (!(error?.status >= 400 && error.status < 500)) booking!.keep(estimateTtsCostUsd(spoken, voice));
        throw error;
      });
      await booking!.record({ route: "/worker/lesson-audio", requestType: "tts_section", contentId: input.lessonId, lessonId: input.lessonId, provider: "openai", model: narrationModel(voice), contentVersion: input.contentVersion, costUsd: estimateTtsCostUsd(spoken, voice), metadata: { voice, partNumber } });
      const check = provider.transcribe ? { ...checkNarration(chunks[index], await provider.transcribe(audioBuffer).catch(() => null)), assetSha256: sha256Bytes(audioBuffer) } : undefined;
      totalBytes += audioBuffer.byteLength;
      const path = lessonAudioObjectPath({
        lessonId: input.lessonId,
        contentVersion: input.contentVersion,
        voice,
        sourceText,
        audio: audioBuffer,
        grade: input.grade,
        subject: input.subject,
        partNumber,
      });
      const storageUrl = await uploadBinaryToSupabase({
        bucket: LESSON_AUDIO_BUCKET,
        path,
        contentType: "audio/mpeg",
        body: audioBuffer,
        immutable: true,
      });
      audioParts.push({
        partNumber,
        storageUrl,
        // A respelled word may still sound wrong, and no transcript can judge that, so a person listens first.
        status: spoken !== chunks[index] || check?.verdict === "HOLD" ? "HELD" : "GENERATED",
        charLength: chunks[index].length,
        spokenSha256: sha256Text(spoken),
        ...(check ? { check } : {}),
        ...buildLessonAudioIntegrity({ sourceText, audio: audioBuffer }),
      });
    } catch (error: any) {
      const message = error?.message ?? "Audio part generation failed.";
      const failedParts = [
        ...audioParts,
        { partNumber, status: "FAILED" as const, charLength: chunks[index].length, error: message },
        ...existingParts.filter((part) => part.partNumber > partNumber && isKept(part, chunks[part.partNumber - 1] ?? "")),
      ];
      if (!keepsPrior) await prisma.lessonAudio.upsert({
        where: {
          lessonId_contentVersion_voice: {
            lessonId: input.lessonId,
            contentVersion: input.contentVersion,
            voice,
          },
        },
        update: { status: "FAILED", audioParts: failedParts, estimatedCostUsd },
        create: {
          lessonId: input.lessonId,
          contentVersion: input.contentVersion,
          voice,
          status: "FAILED",
          audioParts: failedParts,
          estimatedCostUsd,
        },
      });
      throw new Error(`Audio part ${partNumber} failed: ${message}`);
    }
    // Saved after each section, because a server may stop the run before the lesson is finished.
    if (voice === VOICE_A && !keepsPrior && partNumber < chunks.length) await prisma.lessonAudio.update({
      where: { lessonId_contentVersion_voice: { lessonId: input.lessonId, contentVersion: input.contentVersion, voice } },
      data: { generatedAt: new Date(), audioParts: [...audioParts, ...existingParts.filter((part) => part.partNumber > partNumber && isKept(part, chunks[part.partNumber - 1] ?? ""))] },
    }).catch((error) => console.error("narration progress not saved", error));
  }

  const held = audioParts.some((part) => part.status === "HELD");
  const status = held ? "HELD" : "GENERATED";
  if (held && keepsPrior && readLessonAudioIntegrityFromParts(existing!.audioParts)?.sourceTextHash === sha256Text(sourceText)) throw new Error("narration_replacement_held");
  const storageUrl = held ? "" : audioParts[0]?.storageUrl ?? "";
  const record = await prisma.lessonAudio.upsert({
    where: {
      lessonId_contentVersion_voice: {
        lessonId: input.lessonId,
        contentVersion: input.contentVersion,
        voice,
      },
    },
    update: {
      storageUrl,
      audioParts,
      status,
      generatedAt: new Date(),
      estimatedCostUsd,
    },
    create: {
      lessonId: input.lessonId,
      contentVersion: input.contentVersion,
      voice,
      storageUrl,
      audioParts,
      status,
      generatedAt: new Date(),
      estimatedCostUsd,
    },
  });

  await logAIInteraction({
    route: "/worker/lesson-audio",
    feature: "curriculum",
    schoolId: input.schoolId ?? null,
    userId: input.userId ?? null,
    contentId: input.lessonId,
    lessonId: input.lessonId,
    requestType: "tts_generation_completed",
    model: narrationModel(voice),
    provider: "openai",
    estimatedCostUSD: 0, // Each section was recorded when it was made.
    contentVersion: input.contentVersion,
    metadata: { voice, byteLength: totalBytes, partCount: audioParts.length },
  });

  return record;
}

export async function processPendingLessonAudio(limit = 1) {
  const voices = openNarrationVoices();
  if (!voices.length) return [];
  const pending = await prisma.lessonAudio.findMany({
    where: claimable(voices),
    orderBy: { generatedAt: "asc" },
    take: Math.min(10, Math.max(1, limit)),
    include: {
      lesson: {
        select: {
          contentId: true,
          version: true,
          grade: true,
          subject: true,
          payload: true,
        },
      },
    },
  });

  const results: Array<{ lessonId: string; status: string; error?: string }> = [];
  for (const row of pending) {
    if (!(await claimRecording(row))) continue;
    try {
      const text = selectStudentLessonAudioText(row.lesson.payload);
      if (!text.trim()) {
        await prisma.lessonAudio.update({ where: { id: row.id }, data: { status: "FAILED" } });
        results.push({ lessonId: row.lessonId, status: "FAILED", error: "Lesson has no readable text." });
        continue;
      }
      const queuedIntegrity = readLessonAudioIntegrityFromParts(row.audioParts);
      if (
        row.contentVersion !== row.lesson.version ||
        (queuedIntegrity && queuedIntegrity.sourceTextHash !== sha256Text(text))
      ) {
        await prisma.lessonAudio.update({ where: { id: row.id }, data: { status: "STALE" } });
        results.push({ lessonId: row.lessonId, status: "STALE", error: "Lesson version or narration source changed." });
        continue;
      }
      const record = await generateLessonAudioNow({
        lessonId: row.lessonId,
        contentVersion: row.contentVersion,
        voice: row.voice,
        text,
        grade: (row.lesson as any).grade,
        subject: (row.lesson as any).subject,
      });
      results.push({ lessonId: row.lessonId, status: record.status });
    } catch (error: any) {
      if (isAiLimitError(error)) {
        // Back in the queue as it was. The other lessons would be stopped too.
        await prisma.lessonAudio.update({ where: { id: row.id }, data: { status: "PENDING" } }).catch(() => {});
        results.push({ lessonId: row.lessonId, status: "PENDING", error: error.message });
        break;
      }
      await prisma.lessonAudio.update({ where: { id: row.id }, data: { status: "FAILED" } }).catch(() => {});
      results.push({ lessonId: row.lessonId, status: "FAILED", error: error?.message ?? "Audio generation failed." });
    }
  }
  return results;
}
