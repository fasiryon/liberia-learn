/**
 * ElevenLabs TTS integration for lesson audio narration.
 * Integrates with the existing LessonAudio model and audioGeneration pipeline.
 *
 * Voice IDs: https://api.elevenlabs.io/v1/voices
 * Default: Rachel (21m00Tcm4TlvDq8ikWAM) — natural, clear, suited for education
 * Override with ELEVENLABS_VOICE_ID env var.
 */

export const ELEVENLABS_VOICE_ID =
  process.env.ELEVENLABS_VOICE_ID ?? "21m00Tcm4TlvDq8ikWAM";

/** USD per 1,000 characters, from the vendor price page on 2026-12-22. */
export const ELEVENLABS_PRICES = {
  eleven_flash_v2_5: 0.04,
  eleven_multilingual_v2: 0.08,
  // Deprecated: the vendor says it equals eleven_flash_v2, which costs the same.
  eleven_turbo_v2: 0.04,
} as const;
export const ELEVENLABS_MODEL: keyof typeof ELEVENLABS_PRICES = "eleven_turbo_v2";

export async function generateSpeech(text: string): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY is not set");

  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: ELEVENLABS_MODEL,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
    }
  );

  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`ElevenLabs error ${res.status}: ${err}`);
  }

  return Buffer.from(await res.arrayBuffer());
}

/** Character-based cost estimate at the vendor list price. */
export function estimateElevenLabsCostUsd(text: string, model: keyof typeof ELEVENLABS_PRICES = ELEVENLABS_MODEL): number {
  return Number(((text.length / 1_000) * ELEVENLABS_PRICES[model]).toFixed(6));
}
