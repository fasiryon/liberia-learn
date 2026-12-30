import { reserveAiLimit, type SpendBooking } from "@/lib/ai/directSpend";
import { chunkTextForTTS } from "@/lib/audio/chunkText";
import { buildLessonAudioIntegrity } from "@/lib/audio/lessonAudioIntegrity";
import { lessonAudioObjectPath } from "@/lib/audio/lessonAudioPath";
import { ELEVENLABS_MODEL, estimateElevenLabsCostUsd, generateSpeech } from "@/lib/elevenlabs";
import { uploadBinaryToSupabase } from "@/lib/supabaseStorage";

export const ELEVENLABS_LESSON_VOICE = "elevenlabs-rachel";

/** Narrates the whole text in order, one stored file per chunk. Any failure throws, so no partial set is recorded. */
export async function generateElevenLabsLessonAudio(input: { lessonId: string; contentVersion: string; grade: number; subject: string; text: string; schoolId?: string | null; userId?: string | null }) {
  const chunks = chunkTextForTTS(input.text);
  if (!chunks.length) throw new Error("Lesson has no readable text.");
  // The whole order is booked before the first part: stopping between parts would throw away the parts already paid for.
  const booking = await reserveAiLimit({ schoolId: input.schoolId, userId: input.userId }, chunks.reduce((sum, chunk) => sum + estimateElevenLabsCostUsd(chunk), 0));
  try {
    return await narrate(input, chunks, booking);
  } finally {
    await booking.release();
  }
}

async function narrate(input: Parameters<typeof generateElevenLabsLessonAudio>[0], chunks: string[], booking: SpendBooking) {
  const audioParts = [];
  for (const [index, chunk] of chunks.entries()) {
    const paid = () => booking.record({ route: "lib/lessons/elevenLabsLessonAudio", requestType: "tts_section", provider: "elevenlabs", model: ELEVENLABS_MODEL,
      contentId: input.lessonId, lessonId: input.lessonId, contentVersion: input.contentVersion, costUsd: estimateElevenLabsCostUsd(chunk), metadata: { partNumber: index + 1, characters: chunk.length } });
    const audio = await generateSpeech(chunk).catch(async (error) => { if (error?.mayBeBilled) await paid(); throw error; });
    await paid();
    const storageUrl = await uploadBinaryToSupabase({
      bucket: process.env.SUPABASE_LESSON_AUDIO_BUCKET ?? "lesson-audio",
      path: lessonAudioObjectPath({ ...input, voice: ELEVENLABS_LESSON_VOICE, sourceText: input.text, audio, partNumber: index + 1 }),
      contentType: "audio/mpeg", body: audio, immutable: true,
    });
    audioParts.push({ partNumber: index + 1, storageUrl, status: "GENERATED" as const, charLength: chunk.length,
      ...buildLessonAudioIntegrity({ sourceText: input.text, audio }) });
  }
  return { storageUrl: audioParts[0].storageUrl, audioParts };
}
