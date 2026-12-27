// Phase 4A — orchestrate one illustration: prompt -> Fal -> QA -> retry-once.

import { buildIllustrationPrompt } from "./stylePrompts";
import { isAiLimitError, recordDirectCall, requireAiLimit } from "@/lib/ai/directSpend";
import { FalGenerationError, generateFalImage, fetchImageBytes, FAL_COST_PER_IMAGE } from "./falClient";
import { structuralGate, visionQualityCheck } from "./imageQA";
import type { GradeBand } from "./types";

export type IllustrationResult = {
  ok: true;
  bytes: Buffer;
  contentType: string;
  prompt: string;
  attempts: number;
  cost: number; // USD spent (counts every generation attempt)
};

export type IllustrationRejection = {
  ok: false;
  bytes: null;
  reason: string;
  attempts: number;
  cost: number; // USD spent on failed attempts
  limitReached?: true; // the AI limit stopped it, so it can be tried again later
};

/**
 * Generate one illustration with a single retry. Every Fal call is billed, so
 * `cost` accumulates across attempts regardless of outcome. Returns bytes on
 * success, or a rejection with the reason (for the rejection log).
 * Each paid image is recorded here, so callers must not record `cost` again.
 */
export async function generateLessonIllustration(input: {
  subjectFocus: string;
  subject: string;
  band: GradeBand;
  isDiagram?: boolean;
  photoreal?: boolean;
}): Promise<IllustrationResult | IllustrationRejection> {
  let cost = 0;
  let lastReason = "unknown";
  const paid = async () => {
    cost += FAL_COST_PER_IMAGE;
    await recordDirectCall({ route: "lib/media", requestType: "image_generation", provider: "fal", model: "fal-ai/flux/schnell", costUsd: FAL_COST_PER_IMAGE });
  };

  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = buildIllustrationPrompt({
      subjectFocus: input.subjectFocus,
      subject: input.subject,
      band: input.band,
      isDiagram: input.isDiagram ?? input.band === "9-12",
      retry: attempt === 2,
      photoreal: input.photoreal,
    });

    try {
      await requireAiLimit();
    } catch (e) {
      if (!isAiLimitError(e)) throw e;
      return { ok: false, bytes: null, reason: (e as Error).message, attempts: attempt - 1, cost, limitReached: true };
    }

    let image;
    try {
      image = await generateFalImage({ prompt });
    } catch (e: any) {
      if (e instanceof FalGenerationError && e.mayBeBilled) await paid();
      lastReason = e?.message ?? "generation failed";
      continue;
    }
    await paid();

    let bytes: Buffer;
    try {
      bytes = await fetchImageBytes(image.url);
    } catch (e: any) {
      lastReason = e?.message ?? "download failed";
      continue;
    }

    const structural = structuralGate(bytes);
    if (!structural.ok) {
      lastReason = structural.reason ?? "structural gate failed";
      continue;
    }

    const vision = await visionQualityCheck({ imageUrl: image.url, subjectFocus: input.subjectFocus });
    if (!vision.ok) {
      lastReason = vision.reason ?? "vision gate failed";
      // The check gave no verdict. A second paid image would not change that.
      if (vision.unchecked) return { ok: false, bytes: null, reason: lastReason, attempts: attempt, cost };
      continue;
    }

    return { ok: true, bytes, contentType: image.contentType, prompt, attempts: attempt, cost };
  }

  return { ok: false, bytes: null, reason: lastReason, attempts: 2, cost };
}
