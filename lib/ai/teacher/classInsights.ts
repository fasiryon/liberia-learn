import { buildPrompt, getPromptMetadata } from "@/lib/ai/promptRegistry";
import { routedCompletion } from "@/lib/ai/router";
import { buildTrustSignal } from "@/lib/ai/trust";
import type { AITrustSignal } from "@/lib/ai/trust";
import type { TeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";

export type TeacherClassInsightsResult = {
  recommendations: string[];
  strugglingLesson: string;
  reteachApproach: string;
  hadFallback: boolean;
  estimatedCostUSD: number;
  tokensUsed: number;
  trustSignal?: AITrustSignal;
};

type TeacherClassInsightsUsageContext = {
  route: string;
  schoolId?: string | null;
  userId?: string | null;
  classId?: string | null;
};

const systemPromptMetadata = getPromptMetadata("teacher.classInsights.system");
const userPromptMetadata = getPromptMetadata("teacher.classInsights.user");

const FALLBACK: TeacherClassInsightsResult = {
  recommendations: [
    "Start the week by reteaching the hardest lesson with one worked example on the board and a quick pair explanation.",
    "Use a short oral check after each step so you can catch confusion before independent practice begins.",
    "Group confident learners with classmates who need support for one guided practice round before homework.",
  ],
  strugglingLesson: "Recent lesson quiz",
  reteachApproach:
    "Break the lesson into one small step at a time, model each step, then ask the whole class to respond before moving on.",
  hadFallback: true,
  estimatedCostUSD: 0,
  tokensUsed: 0,
  trustSignal: buildTrustSignal({
    groundingScore: 0.5,
    hadFallback: true,
    retrievalUsed: false,
    role: "TEACHER",
  }),
};

function buildSystemPrompt() {
  return buildPrompt("teacher.classInsights.system");
}

type Pupil = { studentId: string; name: string };

/** Each pupil's label for this one request. Only this side knows who it is. */
function pupilLabels(input: TeacherClassPerformance) {
  const pupils: Pupil[] = [
    ...input.topStudents, ...input.bottomStudents, ...input.findingItHard, ...input.notStartedOrAway,
    ...(input.intelligence?.strugglingStudents ?? []), ...(input.intelligence?.topPerformers ?? []),
  ];
  const names = new Map(pupils.map((pupil) => [pupil.studentId, pupil.name]));
  const ids = [...names.keys()];
  const label = (id: string) => `Student ${ids.indexOf(id) + 1}`;
  // Longest first, so that one pupil's name inside another's is not left half replaced.
  const byLength = ids.filter((id) => names.get(id)!.trim()).sort((a, b) => names.get(b)!.length - names.get(a)!.length);
  return {
    label,
    hide: (text: string) => byLength.reduce((said, id) => said.split(names.get(id)!).join(label(id)), text),
    restore: (text: string) => text.replace(/\bStudent (\d+)\b/gi, (said, number) => names.get(ids[Number(number) - 1]) ?? said),
  };
}

/** What the adviser is sent, field by field, so that a field added to the report later is not sent by itself. */
function performanceForAdvice(input: TeacherClassPerformance, { label, hide }: ReturnType<typeof pupilLabels>) {
  const standings = (rows: TeacherClassPerformance["topStudents"]) => rows.map((row) => ({ student: label(row.studentId), averageQuizScore: row.averageQuizScore, attemptCount: row.attemptCount }));
  const lessons = (rows: TeacherClassPerformance["lessonQuizPerformance"]) => rows.map((row) => ({ lessonTitle: row.lessonTitle, averageQuizScore: row.averageQuizScore, attemptCount: row.attemptCount }));
  return {
    studentCount: input.studentCount, lessonCount: input.lessonCount, lessonCompletionRate: input.lessonCompletionRate, averageQuizScore: input.averageQuizScore,
    lessonQuizPerformance: lessons(input.lessonQuizPerformance),
    strugglingLesson: input.strugglingLesson ? lessons([input.strugglingLesson])[0] : null,
    topStudents: standings(input.topStudents), bottomStudents: standings(input.bottomStudents), findingItHard: standings(input.findingItHard),
    notStartedOrAway: input.notStartedOrAway.map((row) => ({ student: label(row.studentId), daysSinceActivity: row.daysSinceActivity })),
    suggestions: (input.intelligence?.interventionSuggestions ?? []).map((row) => ({ type: row.type, label: hide(row.label), reason: hide(row.reason), priority: row.priority })),
  };
}

function buildUserPrompt(input: TeacherClassPerformance, labels: ReturnType<typeof pupilLabels>) {
  return buildPrompt("teacher.classInsights.user", {
    className: input.className,
    subject: input.subject.replace(/_/g, " "),
    performanceJson: JSON.stringify(performanceForAdvice(input, labels)),
  });
}

function parseAndValidate(raw: string): TeacherClassInsightsResult | null {
  try {
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;

    const recommendations = Array.isArray(parsed.recommendations)
      ? parsed.recommendations
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [];

    if (
      recommendations.length !== 3 ||
      typeof parsed.strugglingLesson !== "string" ||
      !parsed.strugglingLesson.trim() ||
      typeof parsed.reteachApproach !== "string" ||
      !parsed.reteachApproach.trim()
    ) {
      return null;
    }

    return {
      recommendations,
      strugglingLesson: parsed.strugglingLesson.trim(),
      reteachApproach: parsed.reteachApproach.trim(),
      hadFallback: false,
      estimatedCostUSD: 0,
      tokensUsed: 0,
    };
  } catch {
    return null;
  }
}

export async function getTeacherClassInsightsResponse(
  input: TeacherClassPerformance,
  usageContext?: TeacherClassInsightsUsageContext
): Promise<TeacherClassInsightsResult> {
  try {
    const labels = pupilLabels(input);
    const result = await routedCompletion({
      messages: [
        { role: "system", content: buildSystemPrompt() },
        { role: "user", content: buildUserPrompt(input, labels) },
      ],
      maxTokens: 500,
      forceSmartTier: true,
      aiUsage: usageContext
        ? {
            route: usageContext.route,
            feature: "teacherAssist",
            schoolId: usageContext.schoolId ?? null,
            userId: usageContext.userId ?? null,
            subject: input.subject,
            requestType: "class_insights",
            promptKey: `${systemPromptMetadata.key}+${userPromptMetadata.key}`,
            promptVersion: systemPromptMetadata.version,
            promptHash: systemPromptMetadata.hash,
            metadata: {
              classId: usageContext.classId ?? null,
              className: input.className,
            },
            budgetFallbackContent: JSON.stringify({
              recommendations: FALLBACK.recommendations,
              strugglingLesson: FALLBACK.strugglingLesson,
              reteachApproach: FALLBACK.reteachApproach,
            }),
          }
        : undefined,
    });

    const parsed = parseAndValidate(result.content);
    if (!parsed) {
      return { ...FALLBACK };
    }

    parsed.recommendations = parsed.recommendations.map(labels.restore);
    parsed.reteachApproach = labels.restore(parsed.reteachApproach);
    parsed.hadFallback = result.budgetBlocked === true;
    parsed.estimatedCostUSD = result.estimatedCostUSD;
    parsed.tokensUsed = result.inputTokens + result.outputTokens;
    parsed.trustSignal = buildTrustSignal({
      groundingScore: parsed.hadFallback ? 0.5 : 0.82,
      hadFallback: parsed.hadFallback,
      retrievalUsed: false,
      role: "TEACHER",
    });
    return parsed;
  } catch {
    return { ...FALLBACK };
  }
}
