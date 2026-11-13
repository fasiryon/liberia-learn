import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "crypto";
import type { PracticeQuestion, PracticeSet } from "@/lib/adaptive/practiceGenerator";
import type { DifficultyTier } from "@/lib/adaptive/difficultyAdapter";

const TTL_MS = 2 * 60 * 60 * 1000;

export type AdaptivePracticeContext = {
  schoolId: string;
  subject: string;
  grade: number;
  difficultyTier: DifficultyTier;
};

export function isAdaptivePracticeContext(value: unknown): value is AdaptivePracticeContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const context = value as Record<string, unknown>;
  return typeof context.schoolId === "string" && Boolean(context.schoolId.trim()) &&
    typeof context.subject === "string" && Boolean(context.subject.trim()) &&
    Number.isInteger(context.grade) && Number(context.grade) >= 1 && Number(context.grade) <= 12 &&
    typeof context.difficultyTier === "string" && ["remedial", "standard", "stretch"].includes(context.difficultyTier);
}

export type AdaptivePracticeSession = {
  protocolVersion: 2;
  context: AdaptivePracticeContext;
  optionCounts: number[];
  questionHash: string;
  correctIndices: number[];
  expiresAt: number;
  practiceSetId: string;
  strandCode: string;
  userId: string;
};

type AdaptivePracticeSessionInput = Pick<AdaptivePracticeSession, "strandCode" | "userId"> & {
  context: AdaptivePracticeContext;
  questions: PracticeQuestion[];
};

function key() {
  return createHash("sha256")
    .update(process.env.NEXTAUTH_SECRET || "liberialearn-local-adaptive-session")
    .digest();
}

export function sealAdaptivePracticeSession(input: AdaptivePracticeSessionInput) {
  const session: AdaptivePracticeSession = {
    protocolVersion: 2,
    context: input.context,
    optionCounts: input.questions.map(question => question.options.length),
    questionHash: createHash("sha256").update(JSON.stringify(input.questions)).digest("hex"),
    correctIndices: input.questions.map(({ correctIndex }) => correctIndex),
    practiceSetId: randomUUID(),
    expiresAt: Date.now() + TTL_MS,
    strandCode: input.strandCode,
    userId: input.userId,
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
  return {
    practiceSetId: session.practiceSetId,
    token: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url"),
  };
}

export function openAdaptivePracticeSession(token: string, userId: string, practiceSetId: string) {
  try {
    const raw = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const session = JSON.parse(
      Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString()
    ) as AdaptivePracticeSession;
    if (
      session.protocolVersion !== 2 || !isAdaptivePracticeContext(session.context) ||
      typeof session.expiresAt !== "number" || !Number.isFinite(session.expiresAt) ||
      session.expiresAt < Date.now() ||
      session.userId !== userId ||
      session.practiceSetId !== practiceSetId ||
      !Array.isArray(session.correctIndices) ||
      session.correctIndices.length === 0 ||
      session.correctIndices.some((index) => !Number.isInteger(index) || index < 0) ||
      !Array.isArray(session.optionCounts) || session.optionCounts.length !== session.correctIndices.length ||
      session.optionCounts.some((count, index) => !Number.isInteger(count) || count < 2 || count > 10 || session.correctIndices[index] >= count) ||
      typeof session.questionHash !== "string" || !/^[a-f0-9]{64}$/.test(session.questionHash)
    ) return null;
    return session;
  } catch {
    return null;
  }
}

export function projectAdaptivePracticeForLearner(
  practice: PracticeSet,
  practiceSetId: string
) {
  return {
    strand: practice.strand,
    difficultyTier: practice.difficultyTier,
    generatedAt: practice.generatedAt,
    practiceSetId,
    questions: practice.questions.map(({ id, prompt, options, hintText }) => ({
      id,
      prompt,
      options,
      hintText,
    })),
  };
}

export function scoreAdaptiveAnswers(answers: number[], correctIndices: number[]) {
  if (answers.length === 0 || answers.length !== correctIndices.length) {
    throw Object.assign(new Error("Invalid adaptive attempt payload"), { status: 400 });
  }
  const incorrectAnswerIndices = answers.reduce<number[]>((indices, answer, index) => {
    if (answer !== correctIndices[index]) indices.push(index);
    return indices;
  }, []);
  return {
    score: Math.round(((answers.length - incorrectAnswerIndices.length) / answers.length) * 10000) / 10000,
    incorrectAnswerIndices,
  };
}
