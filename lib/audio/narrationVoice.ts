import { isClosed } from "@/lib/ai/modelRegistry";
import { chunkTextForTTS } from "@/lib/audio/chunkText";

/** "Voice A" of the December 2026 listening test, chosen by the owner. The vendor's name for it is "marin". */
export const VOICE_A = "marin";
export const PREVIOUS_VOICE = "alloy";
/**
 * `usdPerMillionCharacters` is used for budgets, so it is set above the dearest clip measured in the paid test of
 * 2026-12-22 (57.50 for speech), plus the transcript of each clip at $0.0045 a minute.
 * `sectionCharacters`: Voice A may answer with at most 4,096 tokens. The slowest clip measured used 2.7 for each character.
 */
const VOICES: Record<string, { model: string; usdPerMillionCharacters: number; sectionCharacters: number }> = {
  [PREVIOUS_VOICE]: { model: "tts-1", usdPerMillionCharacters: 15, sectionCharacters: 3500 },
  [VOICE_A]: { model: "gpt-realtime-2.1-mini", usdPerMillionCharacters: 70, sectionCharacters: 1000 },
};
const voiceOf = (voice: string) => (Object.hasOwn(VOICES, voice) ? VOICES[voice] : VOICES[PREVIOUS_VOICE]);
/** Voice A costs more, so it records nothing until NARRATION_VOICE_A_ENABLED is "true" on the server. */
export const isVoiceAEnabled = (): boolean => process.env.NARRATION_VOICE_A_ENABLED === "true";
/** The voice for new recordings when the caller names none. */
export const newRecordingVoice = (): string => (isVoiceAEnabled() ? VOICE_A : PREVIOUS_VOICE);
/** Voices whose finished recordings may be played: turning on a new voice never hides or rebuys an older recording. */
export const playableVoices = (): string[] => [...new Set([newRecordingVoice(), PREVIOUS_VOICE])];
/** A lesson's sections, one recording each. Recording, approval and the pilot check must all split a lesson this way. */
export const narrationSections = (text: string, voice: string): string[] => chunkTextForTTS(text, voiceOf(voice).sectionCharacters);
export const narrationModel = (voice: string): string => voiceOf(voice).model;
export const estimateNarrationCostUsd = (text: string, voice: string): number => Number(((text.length / 1_000_000) * voiceOf(voice).usdPerMillionCharacters).toFixed(6));
/** False from the vendor's closing date, or while Voice A is switched off. Existing audio is not affected. */
export const isNarrationOpen = (voice = newRecordingVoice(), now = new Date()): boolean =>
  (voice !== VOICE_A || isVoiceAEnabled()) && !isClosed(narrationModel(voice), now.toISOString().slice(0, 10));
export const openNarrationVoices = (): string[] => Object.keys(VOICES).filter(voice => isNarrationOpen(voice));
