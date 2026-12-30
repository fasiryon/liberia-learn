import { AuthenticationError, BadInputError, CredentialsMissedError, NotEnoughCreditsError, ValidationError } from "@higgsfield/client";
import { higgsfield } from "@higgsfield/client/v2";

import { recordDirectCall, requireAiLimit } from "@/lib/ai/directSpend";
import { generateCanvaAsset } from "@/lib/canva/canvaMcp";
import { logAssetGenerationTelemetry } from "@/lib/assets/generationTelemetry";
import {
  configureHiggsfieldClient,
  isHiggsfieldConfigured,
  HIGGSFIELD_VIDEO_ENDPOINT,
  HIGGSFIELD_VIDEO_ESTIMATE_USD,
} from "@/lib/higgsfield/config";

export async function generateCertificationBanner(input: {
  title: string;
  subject: string;
  grade: number;
  schoolId?: string | null;
  actorUserId?: string | null;
  route?: string;
  jobName?: string;
  queueWaitMs?: number | null;
  retryCount?: number | null;
}): Promise<{ canvaUrl: string }> {
  const startTime = new Date();
  const route = input.route ?? "worker.certificationAssets";
  try {
    const response = await generateCanvaAsset(`Create a cinematic academic Canva banner for a LiberiaLearn certification pathway.

Certification: ${input.title}
Subject: ${input.subject}
Grade: Grade ${input.grade}

Requirements:
- certification pathway identity
- future-career oriented visuals
- LiberiaLearn national branding
- professional education tone
- dashboard and social-ready banner layout

Return the Canva design URL.`, { schoolId: input.schoolId, userId: input.actorUserId });

    await logAssetGenerationTelemetry({
      provider: "anthropic_canva_mcp",
      model: response.model,
      assetType: "certification_banner",
      tenantId: input.schoolId ?? null,
      schoolId: input.schoolId ?? null,
      userId: input.actorUserId ?? null,
      route,
      jobName: input.jobName ?? null,
      startTime,
      endTime: new Date(),
      queueWaitMs: input.queueWaitMs ?? null,
      retryCount: input.retryCount ?? null,
      success: true,
      tokensUsed: response.tokensUsed,
    });
    return { canvaUrl: response.canvaUrl };
  } catch (error: any) {
    await logAssetGenerationTelemetry({
      provider: "anthropic_canva_mcp",
      model: process.env.ANTHROPIC_CANVA_MODEL ?? null,
      assetType: "certification_banner",
      tenantId: input.schoolId ?? null,
      schoolId: input.schoolId ?? null,
      userId: input.actorUserId ?? null,
      route,
      jobName: input.jobName ?? null,
      startTime,
      endTime: new Date(),
      queueWaitMs: input.queueWaitMs ?? null,
      retryCount: input.retryCount ?? null,
      success: false,
      failureReason: error?.message ?? "Certification banner generation failed",
    });
    throw error;
  }
}

/** The vendor turned the request away before any work. Every other failure may have been charged. */
const VIDEO_REFUSALS = [AuthenticationError, BadInputError, CredentialsMissedError, NotEnoughCreditsError, ValidationError];

export async function generateHiggsfieldPromoVideo(input: {
  title: string;
  subject: string;
  grade: number;
  schoolId?: string | null;
  actorUserId?: string | null;
  route?: string;
  jobName?: string;
  queueWaitMs?: number | null;
  retryCount?: number | null;
}): Promise<{ videoUrl: string }> {
  const startTime = new Date();
  const route = input.route ?? "worker.certificationAssets";

  if (!isHiggsfieldConfigured()) {
    const error = Object.assign(new Error("Higgsfield unavailable"), { status: 503 });
    await logAssetGenerationTelemetry({
      provider: "higgsfield_v2",
      assetType: "certification_video",
      tenantId: input.schoolId ?? null,
      schoolId: input.schoolId ?? null,
      userId: input.actorUserId ?? null,
      route,
      jobName: input.jobName ?? null,
      startTime,
      endTime: new Date(),
      queueWaitMs: input.queueWaitMs ?? null,
      retryCount: input.retryCount ?? null,
      success: false,
      failureReason: error.message,
    });
    throw error;
  }

  try {
    await requireAiLimit({ schoolId: input.schoolId });
    configureHiggsfieldClient();
    const paid = () => recordDirectCall({ route, requestType: "video_generation", schoolId: input.schoolId, userId: input.actorUserId, provider: "higgsfield",
      model: HIGGSFIELD_VIDEO_ENDPOINT, costUsd: HIGGSFIELD_VIDEO_ESTIMATE_USD, metadata: { priceBasis: "high_estimate" } });
    const response = await higgsfield.subscribe(HIGGSFIELD_VIDEO_ENDPOINT, {
      input: {
        prompt: `Create a short cinematic 15-30 second promo video for the ${input.title} certification pathway in Grade ${input.grade} ${input.subject}. Use an education and future workforce tone suitable for marketing and social media in Liberia.`,
        duration: 10,
        quality: "720p",
        aspect_ratio: "16:9",
      },
      withPolling: true,
    }).catch(async (error) => { if (!VIDEO_REFUSALS.some((refusal) => error instanceof refusal)) await paid(); throw error; });
    await paid();

    const videoUrl = response.video?.url ?? "";
    if (!videoUrl) {
      throw Object.assign(new Error("Higgsfield URL not returned"), { status: 502 });
    }

    await logAssetGenerationTelemetry({
      provider: "higgsfield_v2",
      assetType: "certification_video",
      tenantId: input.schoolId ?? null,
      schoolId: input.schoolId ?? null,
      userId: input.actorUserId ?? null,
      route,
      jobName: input.jobName ?? null,
      startTime,
      endTime: new Date(),
      queueWaitMs: input.queueWaitMs ?? null,
      retryCount: input.retryCount ?? null,
      success: true,
    });
    return { videoUrl };
  } catch (error: any) {
    await logAssetGenerationTelemetry({
      provider: "higgsfield_v2",
      assetType: "certification_video",
      tenantId: input.schoolId ?? null,
      schoolId: input.schoolId ?? null,
      userId: input.actorUserId ?? null,
      route,
      jobName: input.jobName ?? null,
      startTime,
      endTime: new Date(),
      queueWaitMs: input.queueWaitMs ?? null,
      retryCount: input.retryCount ?? null,
      success: false,
      failureReason: error?.message ?? "Higgsfield generation failed",
    });
    throw error;
  }
}
