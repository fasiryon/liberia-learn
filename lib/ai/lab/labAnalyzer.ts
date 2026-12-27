import { z } from "zod";
import { routedCompletion } from "@/lib/ai/router";
import { buildPrompt } from "@/lib/ai/promptRegistry";
import { moderateText } from "@/lib/agents/moderation";
import { enqueueEscalation } from "@/lib/agents/escalation";
import { safetyAlert } from "@/lib/agents/safetyAlert";

const LabAnalysisSchema = z.object({
  suggestedScore: z.number().min(0).max(100),
  observationFeedback: z.string().min(10),
  conclusionFeedback: z.string().min(10),
  whatWentWell: z.array(z.string().min(3)).min(1),
  areasToImprove: z.array(z.string().min(3)).min(1),
  connectionToStandard: z.string().min(10),
  teacherNote: z.string().min(10),
});

export type LabAnalysis = z.infer<typeof LabAnalysisSchema>;

/**
 * What the analyzer returns (AT-R-LAB). A withheld analysis (moderation refused or was uncertain) carries no score at
 * all, never a zero. A model analysis carries its score only as a PROVISIONAL AI suggestion with scorer provenance;
 * it is not learner performance until an independent (teacher) review admits a score. Scorer provenance is distinct
 * from student assistance (aiAssistUsed), which this module does not decide.
 */
export type LabScoreProvenance = { scorer: "AI_MODEL"; status: "PROVISIONAL"; model: string | null };
/** AI_LIMIT: the spending limit was reached. The pupil's work is still handed in, for the teacher to review. */
export type WithheldReason = "INPUT_MODERATION" | "OUTPUT_MODERATION" | "AI_LIMIT";
export type LabAnalysisResult = Omit<LabAnalysis, "suggestedScore"> & {
  status: "ANALYZED" | "WITHHELD";
  suggestedScore: number | null;
  withheldReason: WithheldReason | null;
  scoreProvenance: LabScoreProvenance | null;
};

export type LabDefinition = {
  title: string;
  subject: string;
  gradeLevel: number;
  labObjective?: string;
  analysisQuestions?: Array<{ question: string; expectedAnswer?: string; scoringRubric?: string }>;
  connectionToLesson?: string;
};

function safeFallbackAnalysis(reason: WithheldReason): LabAnalysisResult {
  return {
    status: "WITHHELD",
    withheldReason: reason,
    suggestedScore: null,
    scoreProvenance: null,
    observationFeedback: "We could not generate feedback for this observation right now. Please talk to your teacher.",
    conclusionFeedback: "We could not generate feedback for this conclusion right now. Please talk to your teacher.",
    whatWentWell: ["Your teacher will review this lab directly."],
    areasToImprove: ["Ask your teacher for feedback on this submission."],
    connectionToStandard: "Not available. Please ask your teacher.",
    teacherNote: reason === "AI_LIMIT"
      ? "There is no AI feedback because the AI limit was reached. Please review this work directly."
      : "AI feedback was blocked by the safety moderation check and needs manual review.",
  };
}

function extractFeedbackText(analysis: LabAnalysis): string {
  return [
    analysis.observationFeedback,
    analysis.conclusionFeedback,
    ...analysis.whatWentWell,
    ...analysis.areasToImprove,
    analysis.connectionToStandard,
  ].join("\n");
}

export async function analyzeLabSession(params: {
  lab: LabDefinition;
  observations: Record<string, any>;
  conclusions: string;
  gradeLevel: number;
  schoolId?: string | null;
  studentId?: string | null;
}): Promise<LabAnalysisResult> {
  const aiUsage = {
    route: "lib/ai/lab/labAnalyzer",
    feature: "labs" as const,
    schoolId: params.schoolId ?? null,
    userId: params.studentId ?? null,
    studentId: params.studentId ?? null,
    requestType: "lab_analysis",
    promptKey: "lab.analysis.user",
  };
  const inputVerdict = await moderateText(params.conclusions, "input", { audience: "minor", schoolId: params.schoolId });
  if (inputVerdict.verdict !== "SAFE") {
    await enqueueEscalation({
      agentName: "lib.ai.lab.labAnalyzer",
      ...safetyAlert(inputVerdict, "Lab session conclusions flagged unsafe on input moderation", `(lab: ${params.lab.title})`),
    });
    return safeFallbackAnalysis(inputVerdict.limitReached ? "AI_LIMIT" : "INPUT_MODERATION");
  }

  const messages = [
    {
      role: "system" as const,
      content: buildPrompt("lab.analysis.system"),
    },
    {
      role: "user" as const,
      content: buildPrompt("lab.analysis.user", {
        payloadJson: JSON.stringify({
          lab: params.lab,
          observations: params.observations,
          conclusions: params.conclusions,
          gradeLevel: params.gradeLevel,
        }),
      }),
    },
  ];

  const result = await routedCompletion({
    forceSmartTier: true,
    maxTokens: 900,
    messages,
    aiUsage,
  });
  if (result.budgetBlocked) return safeFallbackAnalysis("AI_LIMIT");

  function parseAnalysis(raw: string): LabAnalysis {
    let text = raw.trim();
    if (text.startsWith("```")) {
      text = text.replace(/^```(?:json)?\s*/, "").replace(/```\s*$/, "");
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new Error(`Lab analysis returned invalid JSON. First 200 chars: ${raw.slice(0, 200)}`);
    }
    return LabAnalysisSchema.parse(parsedJson);
  }

  let analysis = parseAnalysis(result.content);
  let model: string | null = typeof result.model === "string" ? result.model : null;

  // Output moderation, same pattern as runtime.ts and groundedAnswerService:
  // one regeneration attempt with an explicit K-12 safety instruction, then
  // escalate and return a safe fallback if still unsafe on retry.
  const out1 = await moderateText(extractFeedbackText(analysis), "output", { audience: "minor", schoolId: params.schoolId });
  if (out1.verdict !== "SAFE") {
    messages.push(
      { role: "user" as const, content: JSON.stringify(analysis) },
      {
        role: "user" as const,
        content:
          "Your previous response was flagged as inappropriate for a K-12 audience. Provide a safe, age-appropriate response.",
      }
    );
    try {
      // Another try cannot help when the check itself did not run.
      if (out1.limitReached) throw new Error("ai_limit_reached");
      const retryResult = await routedCompletion({ forceSmartTier: true, maxTokens: 900, messages, aiUsage });
      if (retryResult.budgetBlocked) throw new Error("ai_limit_reached");
      const retryAnalysis = parseAnalysis(retryResult.content);
      const out2 = await moderateText(extractFeedbackText(retryAnalysis), "output", { audience: "minor", schoolId: params.schoolId });
      if (out2.verdict !== "SAFE") {
        throw new Error("still_unsafe_after_retry");
      }
      analysis = retryAnalysis;
      model = typeof retryResult.model === "string" ? retryResult.model : model;
    } catch {
      // Told by the first check: a finding stays a finding, even when the limit then stopped the second try.
      await enqueueEscalation({
        agentName: "lib.ai.lab.labAnalyzer",
        ...safetyAlert(out1, "Lab session AI feedback flagged unsafe twice for a K-12 audience", `(lab: ${params.lab.title})`),
      });
      return safeFallbackAnalysis(out1.limitReached ? "AI_LIMIT" : "OUTPUT_MODERATION");
    }
  }

  return { ...analysis, status: "ANALYZED", withheldReason: null, scoreProvenance: { scorer: "AI_MODEL", status: "PROVISIONAL", model } };
}
