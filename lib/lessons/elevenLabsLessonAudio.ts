import { chunkTextForTTS } from "@/lib/audio/chunkText";
import { buildLessonAudioIntegrity } from "@/lib/audio/lessonAudioIntegrity";
import { lessonAudioObjectPath } from "@/lib/audio/lessonAudioPath";
import { generateSpeech } from "@/lib/elevenlabs";
import { uploadBinaryToSupabase } from "@/lib/supabaseStorage";

export const ELEVENLABS_LESSON_VOICE = "elevenlabs-rachel";

/** Narrates the whole text in order, one stored file per chunk. Any failure throws, so no partial set is recorded. */
export async function generateElevenLabsLessonAudio(input: { lessonId: string; contentVersion: string; grade: number; subject: string; text: string }) {
  const chunks = chunkTextForTTS(input.text);
  if (!chunks.length) throw new Error("Lesson has no readable text.");
  const audioParts = [];
  for (const [index, chunk] of chunks.entries()) {
    const audio = await generateSpeech(chunk);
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
