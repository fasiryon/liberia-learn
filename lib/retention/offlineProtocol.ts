import runtime from "../../public/retention-offline-v1.js";

export const RETENTION_OFFLINE_VERSION = "dret-offline/1.0.0" as const;
export type RetentionSubmission = Readonly<{
  contractVersion: typeof RETENTION_OFFLINE_VERSION;
  operationId: string;
  packageId: string;
  packageIdentity: string;
  deviceId: string;
  answerIndex: number;
  /** Untrusted descriptive input. Never a verified completion timestamp. */
  clientClaimedCompletedAt: string | null;
}>;
export type RetentionReceipt = Readonly<{
  contractVersion: typeof RETENTION_OFFLINE_VERSION;
  operationId: string; packageId: string; packageIdentity: string; requestFingerprint: string; receiptId: string;
  retentionItemId: string; outcome: "PENDING_VERIFICATION" | "RETENTION_RECORDED"; reason: string;
  packageIssuedAt: string; serverReceivedAt: string; clientClaimedCompletedAt: string | null;
  verifiedCompletedAt: string | null; evidenceId: string | null; retentionCredit: boolean;
}>;
export function parseRetentionSubmission(value: unknown): RetentionSubmission { return runtime.parse(value) as RetentionSubmission; }
export function retentionSubmissionFingerprint(value: RetentionSubmission): string { return runtime.fingerprint(value); }
export function receiptMatchesSubmission(value: RetentionSubmission, receipt: unknown): receipt is RetentionReceipt { return runtime.matches(value, receipt); }
