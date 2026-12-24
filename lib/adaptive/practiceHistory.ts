import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logAuditRequired } from "@/lib/audit";
import { computeDifficultyTier, type DifficultyTier } from "./difficultyAdapter";
import { detectMasteryGaps, type MasteryGap } from "./gapDetector";
import { isAdaptivePracticeContext, type AdaptivePracticeContext, type AdaptivePracticeSession } from "./practiceSession";
import { gradeToBand } from "@/lib/moe/alignment-engine";

const ACTION = "student.adaptive.attempt.submitted";
const CALCULATION_VERSION = "adaptive.difficulty.v1";
type Scope = { userId: string; schoolId: string; studentId: string };
type AuditClient = Pick<Prisma.TransactionClient, "auditLog">;
type ReceiptRow = Prisma.AuditLogGetPayload<Record<string, never>>;
type Receipt = AdaptivePracticeContext & {
  practiceSetId: string; strandCode: string; studentId: string; sequence: number;
  provisionalScore: number; nextTier: DifficultyTier; answersFingerprint: string;
  scoredAt: string; questionHash: string;
};
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const failure = (message: string, status: number) => Object.assign(new Error(message), { status });
const tier = (value: unknown): value is DifficultyTier => typeof value === "string" && ["remedial", "standard", "stretch"].includes(value);
const receiptId = (practiceSetId: string) => `adaptive-practice:${practiceSetId}`;

export function practiceAnswersFingerprint(practiceSetId: string, strandCode: string, answers: number[]): string {
  return createHash("sha256").update(JSON.stringify({ practiceSetId, strandCode, answers })).digest("hex");
}

function parseReceipt(row: ReceiptRow, scope: Scope): Receipt {
  const data = object(row.details);
  const context = { schoolId: row.schoolId, subject: data.subject, grade: data.grade, difficultyTier: data.servedDifficultyTier };
  if (row.userId !== scope.userId || row.schoolId !== scope.schoolId || data.studentId !== scope.studentId) throw failure("practice_receipt_scope_conflict", 409);
  if (row.action !== ACTION || data.receiptVersion !== 1 || data.calculationVersion !== CALCULATION_VERSION ||
      data.evidenceStatus !== "PROVISIONAL_UNBOUND" || data.masteryUpdated !== false || !isAdaptivePracticeContext(context) ||
      typeof row.resourceId !== "string" || data.practiceSetId !== row.resourceId ||
      typeof data.strandCode !== "string" || typeof data.answersFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(data.answersFingerprint) ||
      typeof data.questionHash !== "string" || !/^[a-f0-9]{64}$/.test(data.questionHash) ||
      typeof data.provisionalScore !== "number" || !Number.isFinite(data.provisionalScore) || data.provisionalScore < 0 || data.provisionalScore > 1 ||
      typeof data.sequence !== "number" || !Number.isSafeInteger(data.sequence) || data.sequence < 1 || !tier(data.nextTier) ||
      typeof data.scoredAt !== "string" || !Number.isFinite(Date.parse(data.scoredAt))) throw failure("practice_receipt_unavailable", 503);
  return { ...context, practiceSetId: row.resourceId, studentId: scope.studentId,
    strandCode: data.strandCode, sequence: data.sequence, provisionalScore: data.provisionalScore,
    nextTier: data.nextTier, answersFingerprint: data.answersFingerprint, scoredAt: data.scoredAt, questionHash: data.questionHash };
}

export async function findPracticeReceipt(scope: Scope, practiceSetId: string, strandCode: string, fingerprint: string, client: AuditClient = prisma) {
  const row = await client.auditLog.findUnique({ where: { id: receiptId(practiceSetId) } });
  if (!row) return null;
  const receipt = parseReceipt(row, scope);
  if (receipt.strandCode !== strandCode || receipt.answersFingerprint !== fingerprint) throw failure("practice_attempt_replay_conflict", 409);
  return receipt;
}

async function history(scope: Scope, strandCode: string, client: AuditClient = prisma) {
  // Read provisional receipts only. Do not populate the guarded mastery or
  // StudentAdaptiveAttempt tables, or reinterpret older unversioned audit rows.
  const rows = await client.auditLog.findMany({ where: { userId: scope.userId, schoolId: scope.schoolId, action: ACTION,
    AND: [{ details: { path: ["receiptVersion"], equals: 1 } }, { details: { path: ["studentId"], equals: scope.studentId } }, { details: { path: ["strandCode"], equals: strandCode } }],
  }, orderBy: { createdAt: "desc" }, take: 100 });
  return rows.map(row => parseReceipt(row, scope)).sort((a, b) => Date.parse(b.scoredAt) - Date.parse(a.scoredAt) || b.sequence - a.sequence);
}

const inContext = (receipts: Receipt[], context: Pick<AdaptivePracticeContext, "subject" | "grade">) => receipts
  .filter(row => row.subject === context.subject && row.grade === context.grade).sort((a, b) => b.sequence - a.sequence);

export function practiceReceiptResponse(receipt: Receipt, replayed: boolean) {
  return { score: receipt.provisionalScore, passed: receipt.provisionalScore >= 0.7, nextTier: receipt.nextTier,
    evidenceStatus: "PROVISIONAL_UNBOUND", masteryUpdated: false, persisted: true, replayed };
}

export async function recordPracticeReceipt(input: {
  scope: Scope; session: AdaptivePracticeSession; score: number; fingerprint: string;
}) {
  if (input.session.context.schoolId !== input.scope.schoolId) throw failure("practice_school_context_changed", 403);
  return prisma.$transaction(async tx => {
    const lock = `provisional-practice:${input.scope.schoolId}:${input.scope.studentId}:${input.session.context.subject}:${input.session.context.grade}:${input.session.strandCode}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    const student = await tx.student.findFirst({ where: { id: input.scope.studentId, userId: input.scope.userId, deletedAt: null, user: { schoolId: input.scope.schoolId, role: "STUDENT" } }, select: { id: true } });
    if (!student) throw failure("practice_student_context_changed", 403);
    const existing = await findPracticeReceipt(input.scope, input.session.practiceSetId, input.session.strandCode, input.fingerprint, tx);
    if (existing) return { receipt: existing, replayed: true };
    const catalogs = await tx.strandCatalog.findMany({ where: { strandKey: input.session.strandCode, isActive: true }, select: { subject: true, gradeBand: true } });
    if (!catalogs.some(row => String(row.subject) === input.session.context.subject && row.gradeBand === gradeToBand(input.session.context.grade))) throw failure("practice_strand_unavailable", 404);
    const prior = inContext(await history(input.scope, input.session.strandCode, tx), input.session.context);
    const scoredAt = new Date();
    const recent = [{ score: input.score, completedAt: scoredAt }, ...prior.slice(0, 9).map(row => ({ score: row.provisionalScore, completedAt: new Date(row.scoredAt) }))];
    const gap: MasteryGap = { strand: input.session.strandCode, subject: input.session.context.subject, grade: input.session.context.grade,
      averageScore: recent.reduce((sum, row) => sum + row.score, 0) / recent.length, attemptCount: recent.length, lastAttemptAt: scoredAt };
    const nextTier = computeDifficultyTier(gap, recent);
    const sequence = (prior[0]?.sequence ?? 0) + 1;
    await logAuditRequired({ id: receiptId(input.session.practiceSetId), userId: input.scope.userId, schoolId: input.scope.schoolId,
      action: ACTION, resourceType: "adaptive_attempt", resourceId: input.session.practiceSetId,
      details: { receiptVersion: 1, calculationVersion: CALCULATION_VERSION, sessionProtocolVersion: 2,
        studentId: input.scope.studentId, practiceSetId: input.session.practiceSetId, strandCode: input.session.strandCode,
        subject: input.session.context.subject, grade: input.session.context.grade, servedDifficultyTier: input.session.context.difficultyTier,
        provisionalScore: input.score, nextTier, sequence, scoredAt: scoredAt.toISOString(), questionHash: input.session.questionHash,
        answersFingerprint: input.fingerprint, evidenceStatus: "PROVISIONAL_UNBOUND", masteryUpdated: false },
    }, tx);
    const receipt = await findPracticeReceipt(input.scope, input.session.practiceSetId, input.session.strandCode, input.fingerprint, tx);
    if (!receipt) throw failure("practice_receipt_unavailable", 503);
    return { receipt, replayed: false };
  }, { maxWait: 5000, timeout: 10000 });
}

/** Practice targeting is instructional advice. Its provisional fallback must
 * never be written back as a mastery gap or official evidence. */
export async function resolvePracticeTarget(scope: Scope, strandCode: string) {
  const [gaps, receipts] = await Promise.all([detectMasteryGaps(scope.studentId), history(scope, strandCode)]);
  const existing = gaps.find(gap => gap.strand === strandCode);
  const latest = receipts[0];
  if (!existing && !latest) return null;
  const base: MasteryGap = existing ?? { strand: strandCode, subject: latest.subject, grade: latest.grade,
    averageScore: latest.provisionalScore, attemptCount: 1, lastAttemptAt: new Date(latest.scoredAt) };
  const prior = inContext(receipts, base).slice(0, 10);
  const legacy = prior.length ? [] : await prisma.studentAdaptiveAttempt.findMany({ where: { studentId: scope.studentId, strandCode, subject: base.subject, grade: base.grade }, orderBy: { completedAt: "desc" }, take: 10, select: { score: true, completedAt: true } });
  const recent = prior.length ? prior.map(row => ({ score: row.provisionalScore, completedAt: new Date(row.scoredAt) })) : legacy;
  const target = prior.length ? { ...base, averageScore: recent.reduce((sum, row) => sum + row.score, 0) / recent.length,
    attemptCount: recent.length, lastAttemptAt: recent[0].completedAt } : base;
  const difficultyTier = computeDifficultyTier(target, recent);
  const context: AdaptivePracticeContext = { schoolId: scope.schoolId, subject: target.subject, grade: target.grade, difficultyTier };
  if (!isAdaptivePracticeContext(context)) throw failure("practice_target_unavailable", 409);
  const catalogs = await prisma.strandCatalog.findMany({ where: { strandKey: strandCode, isActive: true }, select: { subject: true, gradeBand: true } });
  if (!catalogs.some(row => String(row.subject) === context.subject && row.gradeBand === gradeToBand(context.grade))) return null;
  return { gap: target, context, basis: prior.length ? "PROVISIONAL_PRACTICE" : "EXISTING_GAP" };
}
