"use client";
import runtime from "../../public/retention-offline-v1.js";
import type { RetentionReceipt, RetentionSubmission } from "./offlineProtocol";
import type { IssuedRetentionPackage } from "./offlineTypes";

export type RetentionPartition = Readonly<{ userId: string; schoolId: string; deviceId: string }>;
export type RetentionOutboxRecord = Readonly<{
  kind: "operation"; scope: RetentionPartition; request: RetentionSubmission; requestFingerprint: string;
  state: "LOCAL_PENDING" | "SENDING" | "RETRYABLE_FAILURE" | "AUTH_REQUIRED" | "REFUSED_RETAINED" | "PENDING_VERIFICATION" | "RETENTION_RECORDED";
  receipt: RetentionReceipt | null; attempts: number; lease: string | null; leaseExpiresAt: number | null; lastError: string | null;
}>;
export const RETENTION_OUTBOX_CHANGED = "liberialearn-retention-offline-changed";
export const enqueueRetentionResponse = (scope: RetentionPartition, request: RetentionSubmission, holdForOnline = false): Promise<RetentionOutboxRecord> => runtime.enqueue(scope, request, holdForOnline);
export const listRetentionResponses = (scope: RetentionPartition): Promise<RetentionOutboxRecord[]> => runtime.list(scope);
export const retryRetentionResponse = (scope: RetentionPartition, operationId: string): Promise<RetentionOutboxRecord | undefined> => runtime.retry(scope, operationId);
export const activateRetentionPartition = (scope: RetentionPartition | null): Promise<null> => runtime.setActivePartition(scope);
export const flushRetentionResponses = (scope: RetentionPartition) => runtime.drain(scope);
export const releaseOnlineRetentionResponse = (scope: RetentionPartition, id: string): Promise<RetentionOutboxRecord | undefined> => runtime.releaseOnline(scope, id);
export const saveRetentionPackage = (scope: RetentionPartition, pkg: IssuedRetentionPackage): Promise<IssuedRetentionPackage> => runtime.savePackage(scope, pkg);
export const cachedRetentionPackage = (scope: RetentionPartition, itemId: string): Promise<IssuedRetentionPackage | null> => runtime.cachedPackage(scope, itemId);
export const retentionIssuanceOperation = (scope: RetentionPartition, itemId: string, decisionId: string, proposedId: string): Promise<string> => runtime.issuanceOperation(scope, itemId, decisionId, proposedId);
