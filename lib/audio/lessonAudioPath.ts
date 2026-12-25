import { sha256Bytes, sha256Text } from "./lessonAudioIntegrity";

const safe = (value: string) => value.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "x";

/**
 * Storage path for one part of a lesson's narration. It names the lesson version, the voice, the text and the audio
 * bytes, so a new version or a new recording never replaces a file that an older record still points to.
 */
export function lessonAudioObjectPath(input: {
  lessonId: string; contentVersion: string; voice: string; sourceText: string; audio: Uint8Array;
  grade?: number; subject?: string; partNumber: number;
}): string {
  const folder = input.grade && input.subject
    ? `grade-${input.grade}/${safe(input.subject.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`
    : "lessons/audio";
  const text = sha256Text(input.sourceText).slice(0, 12), bytes = sha256Bytes(input.audio).slice(0, 16);
  return `${folder}/${safe(input.lessonId)}/${safe(input.contentVersion)}/${safe(input.voice.toLowerCase())}/${text}/part-${input.partNumber}-${bytes}.mp3`;
}
