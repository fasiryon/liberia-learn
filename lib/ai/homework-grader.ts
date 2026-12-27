// lib/ai/homework-grader.ts
import { CHAT_ROUTE } from "@/lib/ai/modelRegistry";
import { prisma } from "@/lib/db";
import { homeworkStillHolds, homeworkWork, workChangedError } from "@/lib/gam/seenWork";
import { UNMARKED_HOMEWORK } from "@/lib/homework/recordSubmission";
import { routedCompletion } from "@/lib/ai/routedCompletion";
import { moderateText } from "@/lib/agents/moderation";
import { enqueueEscalation } from "@/lib/agents/escalation";
import { safetyAlert } from "@/lib/agents/safetyAlert";
import { assertLegacyRecordWriteAllowed } from "@/lib/academic-records/demo/legacyGuard";
const AGENT_ID = "homework-grader";
const limitReached = () => Object.assign(new Error("The AI grader has reached its limit for now. You can still mark this work yourself."), { status: 503 });


export type QuestionFeedback = {
  questionIndex: number;
  score: number;      // score for this question
  maxScore: number;   // max score for this question
  feedback: string;   // explanation for the student
};

export type GradingResult = {
  overallScore: number;         // 0–100
  overallFeedback: string;      // general comment
  questions: QuestionFeedback[];
};

function scrubPII(value: unknown): unknown {
  if (typeof value === "string") {
    let s = value;
    s = s.replace(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      "[REDACTED_EMAIL]"
    );
    s = s.replace(
      /\b(?:\+?\d[\d\s\-().]{7,}\d)\b/g,
      "[REDACTED_PHONE]"
    );
    s = s.replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[REDACTED_ID]"
    );
    s = s.replace(/\bstudent\s*id\b/gi, "student");
    s = s.replace(/\buser\s*id\b/gi, "user");
    s = s.replace(/\bid\s*:\s*[A-Za-z0-9-]{6,}\b/g, "id: [REDACTED_ID]");
    return s;
  }
  if (Array.isArray(value)) {
    return value.map((v) => scrubPII(v));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubPII(v);
    }
    return out;
  }
  return value;
}

async function getOrCreateGraderAgent() {
  const name = "HomeworkGrader";

  let agent = await prisma.agent.findFirst({
    where: { name, type: "grader" },
  });

  if (!agent) {
    agent = await prisma.agent.create({
      data: {
        name,
        type: "grader",
        status: "idle",
        config: {
          model: CHAT_ROUTE[0],
          description:
            "AI agent that grades student homework and gives structured feedback.",
        },
      },
    });
  }

  return agent;
}

export class HomeworkGrader {
  /** Asks for a suggestion and saves it, only while the row still holds the answers that were graded and nobody has marked or reviewed them. */
  static async gradeSubmission(submissionId: string): Promise<GradingResult> {
    const work = await prisma.homeworkSubmission.findUnique({ where: { id: submissionId }, select: { submittedAt: true, answers: true } });
    if (!work) throw new Error(`HomeworkSubmission ${submissionId} not found`);
    const suggestion = await HomeworkGrader.suggest(submissionId, homeworkWork(work));
    const saved = await prisma.homeworkSubmission.updateMany({
      where: { id: submissionId, ...UNMARKED_HOMEWORK, ...homeworkStillHolds(work) },
      data: { aiScore: suggestion.overallScore, aiFeedback: suggestion },
    });
    if (saved.count !== 1) throw workChangedError();
    return suggestion;
  }

  /**
   * Asks the model for a suggested score and saves nothing on the submission: the caller saves it, on its own terms.
   * `seenWork` names the answers it is for (lib/gam/seenWork.ts). Other answers are refused before any call.
   */
  static async suggest(submissionId: string, seenWork: string): Promise<GradingResult> {
    // FD-2: refuse a Records V2 governed (demo) school before any AgentTask row or model call (system writer: no user).
    const owner = await prisma.homeworkSubmission.findUnique({
      where: { id: submissionId },
      select: { id: true, Student: { select: { user: { select: { id: true, schoolId: true } } } } },
    });
    await assertLegacyRecordWriteAllowed(owner?.Student?.user?.schoolId ?? null);

    const agent = await getOrCreateGraderAgent();

// Create an AgentTask row (matches prisma.schema: agentId/taskType/status/input)
const task = await prisma.agentTask.create({
  data: {
    agentId: agent.id,
    taskType: "HOMEWORK_GRADE",
    status: "running",
    input: { submissionId },
  },
});

const started = Date.now();try {
      // Load submission with related homework + student info
      const submission = await prisma.homeworkSubmission.findUnique({
        where: { id: submissionId },
        include: {
          Homework: true,
          Student: {
            include: {
              user: true,
            },
          },
        },
      });

      if (!submission) {
        throw new Error(`HomeworkSubmission ${submissionId} not found`);
      }
      if (homeworkWork(submission) !== seenWork) throw workChangedError();

      const homework = submission.Homework;
      if (!homework) {
        throw new Error(
          `HomeworkSubmission ${submissionId} has no related Homework`
        );
      }

      const questions = (homework.questions as any[]) ?? [];
      const answers = (submission.answers as any[]) ?? [];

      // Build a JSON payload for the model
      const payload = {
        homework: {
          title: homework.title,
          instructions: homework.instructions ?? "",
          questions,
        },
        submission: {
          studentLabel: "Student",
          answers,
        },
      };
      const scrubbedPayload = scrubPII(payload) as typeof payload;

      const inputVerdict = await moderateText(JSON.stringify(scrubbedPayload.submission), "input", { audience: "minor", schoolId: submission.Student.user.schoolId });
      if (inputVerdict.verdict !== "SAFE") {
        await enqueueEscalation({
          agentName: "lib.ai.homework-grader",
          userId: submission.Student.user.id,
          ...safetyAlert(inputVerdict, "Homework submission flagged unsafe on input moderation", `(submissionId: ${submissionId})`),
        });
        throw inputVerdict.limitReached ? limitReached() : new Error("content_moderation_blocked_input");
      }

      // Ask the model to grade
      const completion = await routedCompletion({
        messages: [
          {
            role: "system",
            content:
              "You are a strict but fair homework grader for middle and high school students. You must return ONLY valid JSON, no extra text.",
          },
          {
            role: "user",
            content: [
              "Grade this homework. Use this exact JSON shape:",
              "",
              `{
  "overallScore": number,          // 0-100
  "overallFeedback": string,       // short summary for the student
  "questions": [
    {
      "questionIndex": number,     // index of the question in the array
      "score": number,             // score for this question (0-1 or 0-10 is fine)
      "maxScore": number,          // max score for this question
      "feedback": string           // short explanation of what they did well or should fix
    }
  ]
}`,
              "",
              "Important: Return ONLY JSON. No backticks, no explanation, no prose. Here is the data:",
              JSON.stringify(scrubbedPayload, null, 2),
            ].join("\n"),
          },
        ],
        maxTokens: 800,
        aiUsage: {
          route: "lib/ai/homework-grader",
          feature: "grading",
          schoolId: submission.Student.user.schoolId,
          studentId: submission.Student.user.id,
          requestType: "homework_grade",
        },
      });
      if (completion.budgetBlocked) {
        throw limitReached();
      }

      const raw = completion.content ?? "{}";

      let parsed: GradingResult;
      try {
        parsed = JSON.parse(raw) as GradingResult;
      } catch (err) {
        console.error("Failed to parse grading JSON:", raw);
        throw new Error("Model returned invalid JSON for grading.");
      }

      // Basic sanity checks
      if (
        typeof parsed.overallScore !== "number" ||
        !Array.isArray(parsed.questions)
      ) {
        throw new Error("Grading result missing expected fields.");
      }

      const feedbackText = [
        parsed.overallFeedback,
        ...parsed.questions.map((q) => q.feedback),
      ].join("\n");
      const outputVerdict = await moderateText(feedbackText, "output", { audience: "minor", schoolId: submission.Student.user.schoolId });
      if (outputVerdict.verdict !== "SAFE") {
        await enqueueEscalation({
          agentName: "lib.ai.homework-grader",
          userId: submission.Student.user.id,
          ...safetyAlert(outputVerdict, "Homework grading output flagged unsafe for a K-12 audience", `(submissionId: ${submissionId})`),
        });
        throw outputVerdict.limitReached ? limitReached() : new Error("content_moderation_blocked_output");
      }

      const durationMs = Date.now() - started;

      // Mark task as completed
      await prisma.agentTask.update({
        where: { id: task.id },
        data: {
          status: "completed",
          output: {
            submissionId,
            aiScore: parsed.overallScore,
          },
          durationMs,
          completedAt: new Date(),
        },
      });

      // Update simple metrics snapshot
      await prisma.agentMetric.create({
        data: {
          agentId: agent.id,
          tasksCompleted: 1,
          tasksFailed: 0,
          avgDurationMs: durationMs,
          successRate: 1,
        },
      });

      // Also mark Agent lastRunAt
      await prisma.agent.update({
        where: { id: agent.id },
        data: {
          status: "idle",
          lastRunAt: new Date(),
        },
      });

      return parsed;
    } catch (error: any) {
      console.error("HomeworkGrader error:", error);

      const durationMs = Date.now() - started;

      // Task failed
      await prisma.agentTask.update({
        where: { id: task.id },
        data: {
          status: "failed",
          error: error?.message ?? String(error),
          durationMs,
          completedAt: new Date(),
        },
      });

      await prisma.agentMetric.create({
        data: {
          agentId: agent.id,
          tasksCompleted: 0,
          tasksFailed: 1,
          avgDurationMs: durationMs,
          successRate: 0,
        },
      });

      await prisma.systemEvent.create({
        data: {
          eventType: "HOMEWORK_GRADE_ERROR",
          severity: "error",
          source: "HomeworkGrader",
          message: "Failed to grade homework submission",
          metadata: { submissionId, error: error?.message ?? String(error) },
        },
      });

      throw error;
    }
  }
}

// Optional helper if you prefer a function-style import
export async function gradeHomeworkSubmission(
  submissionId: string
): Promise<GradingResult> {
  return HomeworkGrader.gradeSubmission(submissionId);
}
