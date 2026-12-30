import OpenAI from "openai";
import { PREVIOUS_VOICE, isNarrationOpen, narrationModel } from "@/lib/audio/narrationVoice";

export const TTS_MODEL = narrationModel(PREVIOUS_VOICE);
export const NARRATION_NOT_AVAILABLE = "narration_not_available_yet";

export type LessonAudioProvider = {
  generateMp3(input: { text: string; voice: string }): Promise<Buffer>;
  /** What the clip says, or null. Every voice needs this, except the current one, which reads the text it is given. */
  transcribe?(audio: Buffer): Promise<string | null>;
  readsExactly?: true;
};

/** The previous voice. Vendor-specific adapter; the lesson pipeline depends only on this contract. */
export function createOpenAiLessonAudioProvider(apiKey = process.env.OPENAI_API_KEY): LessonAudioProvider {
  if (!apiKey) throw new Error("OPENAI_API_KEY is required for lesson audio generation.");
  // The library repeats a request by itself after a timeout or a server error, and a repeated section may be charged twice.
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 90_000 });
  return {
    readsExactly: true,
    async generateMp3(input) {
      if (!isNarrationOpen(PREVIOUS_VOICE)) throw new Error(NARRATION_NOT_AVAILABLE);
      for (let wait = 2_000; ; wait *= 4) {
        try {
          const response = await client.audio.speech.create({ model: TTS_MODEL, voice: input.voice as "alloy", input: input.text, response_format: "mp3" });
          return Buffer.from(await response.arrayBuffer());
        } catch (error) {
          // "Too many requests" is turned away before any work, so it is not charged. It is asked again after 2 and 8 seconds.
          if ((error as { status?: number }).status !== 429 || wait > 8_000) throw error;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      }
    },
  };
}
