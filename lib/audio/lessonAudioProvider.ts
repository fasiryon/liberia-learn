import OpenAI from "openai";
import { isClosed } from "@/lib/ai/modelRegistry";

export const TTS_MODEL = "tts-1";
/** False from the vendor's closing date. Existing audio is not affected; no request for new audio is sent. */
export const isNarrationOpen = (now = new Date()): boolean => !isClosed(TTS_MODEL, now.toISOString().slice(0, 10));
export const NARRATION_NOT_AVAILABLE = "narration_not_available_yet";

export type LessonAudioProvider = {
  generateMp3(input: { text: string; voice: string }): Promise<Buffer>;
  /** What the clip says, or null. Every voice needs this, except the current one, which reads the text it is given. */
  transcribe?(audio: Buffer): Promise<string | null>;
  readsExactly?: true;
};

/** Vendor-specific adapter; the lesson pipeline depends only on this contract. */
export function createOpenAiLessonAudioProvider(apiKey = process.env.OPENAI_API_KEY): LessonAudioProvider {
  if (!apiKey) throw new Error("OPENAI_API_KEY is required for lesson audio generation.");
  const client = new OpenAI({ apiKey });
  return {
    readsExactly: true,
    async generateMp3(input) {
      if (!isNarrationOpen()) throw new Error(NARRATION_NOT_AVAILABLE);
      const response = await client.audio.speech.create({
        model: TTS_MODEL,
        voice: input.voice as "alloy",
        input: input.text,
        response_format: "mp3",
      });
      return Buffer.from(await response.arrayBuffer());
    },
  };
}
