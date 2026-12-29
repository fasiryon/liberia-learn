import { describe, expect, it } from "vitest";
import { parseRetentionSubmission, retentionSubmissionFingerprint, receiptMatchesSubmission } from "@/lib/retention/offlineProtocol";

const request = {
  contractVersion: "dret-offline/1.0.0" as const, operationId: "d5a98b53-a492-4a28-af5e-4be6cdb48f8e",
  packageId: `dret-package-v1-${"a".repeat(64)}`, packageIdentity: `sha256:${"b".repeat(64)}`,
  deviceId: "synthetic-device", answerIndex: 1, clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z",
};
const receipt = (overrides = {}) => ({
  contractVersion: request.contractVersion, operationId: request.operationId,
  packageId: request.packageId, packageIdentity: request.packageIdentity,
  requestFingerprint: retentionSubmissionFingerprint(request), receiptId: `dret-receipt-v1-${"c".repeat(64)}`,
  retentionItemId: "own-item", outcome: "PENDING_VERIFICATION", reason: "TIMING_UNVERIFIED",
  packageIssuedAt: "2026-11-15T10:00:00.000Z", serverReceivedAt: "2026-11-20T10:00:00.000Z",
  clientClaimedCompletedAt: request.clientClaimedCompletedAt, verifiedCompletedAt: null,
  evidenceId: null, retentionCredit: false, ...overrides,
});

describe("governed retention offline wire contract", () => {
  it("preserves a hostile device clock as an untrusted claim without normalizing it", () => {
    expect(parseRetentionSubmission(request)).toEqual(request);
    expect(parseRetentionSubmission({ ...request, clientClaimedCompletedAt: "clock-unavailable" }).clientClaimedCompletedAt).toBe("clock-unavailable");
  });
  it.each(["studentId", "objectiveId", "score", "retentionCredit", "verifiedCompletedAt"])("refuses client authority field %s", field => {
    expect(() => parseRetentionSubmission({ ...request, [field]: "forged" })).toThrow();
  });
  it.each([
    { contractVersion: "unknown" }, { operationId: "" }, { packageIdentity: "b".repeat(16) },
    { packageId: "foreign-shape" }, { deviceId: "" }, { answerIndex: -1 }, { answerIndex: 1.5 },
    { clientClaimedCompletedAt: "x".repeat(65) },
  ])("refuses malformed request %j", fields => expect(() => parseRetentionSubmission({ ...request, ...fields })).toThrow());
  it("binds every immutable request field without trusting the fingerprint as authority", () => {
    const parsed = parseRetentionSubmission(request);
    expect(retentionSubmissionFingerprint({ ...parsed })).toBe(retentionSubmissionFingerprint(parsed));
    expect(retentionSubmissionFingerprint({ ...parsed, answerIndex: 0 })).not.toBe(retentionSubmissionFingerprint(parsed));
    expect(retentionSubmissionFingerprint({ ...parsed, clientClaimedCompletedAt: null })).not.toBe(retentionSubmissionFingerprint(parsed));
  });
  it("accepts a precise durable pending receipt without claiming late, practice or credit", () => {
    expect(receiptMatchesSubmission(request, receipt())).toBe(true);
  });
  it.each([
    {}, { status: "synced" }, { outcome: "PRACTICE_RECORDED" }, { operationId: "another-operation" },
    { packageIdentity: `sha256:${"d".repeat(64)}` }, { requestFingerprint: "wrong" },
    { retentionCredit: true }, { verifiedCompletedAt: "2026-11-15T12:00:00.000Z" }, { evidenceId: "client-proof" },
  ])("never clears local work on a generic or mismatched receipt %j", fields => {
    const candidate = Object.keys(fields).length === 0 || "status" in fields ? fields : receipt(fields);
    expect(receiptMatchesSubmission(request, candidate)).toBe(false);
  });
  it("recognizes only the explicit existing-server-completion receipt", () => {
    const recorded = receipt({ outcome: "RETENTION_RECORDED", reason: "EXISTING_SERVER_COMPLETION",
      verifiedCompletedAt: "2026-11-15T12:00:00.000Z", evidenceId: "canonical-server-event", retentionCredit: true });
    expect(receiptMatchesSubmission(request, recorded)).toBe(true);
    expect(receiptMatchesSubmission(request, { ...recorded, evidenceId: null })).toBe(false);
  });
});
