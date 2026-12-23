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
  const client = new OpenAI({ apiKey });
  return {
    readsExactly: true,
    async generateMp3(input) {
      if (!isNarrationOpen(PREVIOUS_VOICE)) throw new Error(NARRATION_NOT_AVAILABLE);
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
