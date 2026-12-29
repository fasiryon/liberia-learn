import "fake-indexeddb/auto";
import { clear } from "idb-keyval";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildNr12GenerationPlan } from "@/lib/curriculum/nr12GradeDeserts";
import { buildNr13GenerationPlan } from "@/lib/curriculum/nr13Grades58";
import { clearQueue, enqueueOfflineOperation, getQueue, getReadyQueue, markSyncTerminalFailure, retryFailedOperations, toSyncOperation } from "@/lib/offline-queue";
import { safeLogout } from "@/lib/safe-logout";
import { flushSubmissionQueue } from "@/lib/offline/flushQueue";
import { validateOfflineOperation } from "@/lib/offline/syncProtocol";

const partition = { userId: "learner-hash", schoolId: "school-hash", deviceId: "device-hash" };
const lessons = [
  { writer: "NR12", ...buildNr12GenerationPlan(2, "MATH")[0] },
  { writer: "NR13", ...buildNr13GenerationPlan(5, "MATH")[0] },
];

async function enqueueHash(contentHash: string | null) {
  return enqueueOfflineOperation({
    resourceType: "lesson_progress",
    resourceId: "scheduled-hash-lesson",
    operationType: "progress.complete",
    contentId: "hash-lesson",
    contentVersion: "1",
    contentHash,
    payload: { scheduledWorkId: "scheduled-hash-lesson", completedAt: "2026-11-14T15:00:00.000Z" },
    clientCreatedAt: "2026-11-14T15:00:00.000Z",
  }, partition);
}

beforeEach(async () => { await clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("offline completion content hash compatibility", () => {
  it.each(lessons)("dispatches a real $writer hash unchanged and retains work until acknowledgement", async lesson => {
    expect(lesson.hash).toMatch(/^[0-9a-f]{40}$/);
    const queued = await enqueueOfflineOperation({
      resourceType: "lesson_progress", resourceId: "scheduled-hash-lesson", operationType: "progress.complete",
      contentId: lesson.contentId, contentVersion: lesson.version, contentHash: lesson.hash,
      payload: { scheduledWorkId: "scheduled-hash-lesson", completedAt: "2026-11-14T15:00:00.000Z" },
      clientCreatedAt: "2026-11-14T15:00:00.000Z",
    }, partition);
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: [{ status: "synced" }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect((await flushSubmissionQueue(partition)).deferred).toBe(1);
    expect((await getQueue(partition))[0]).toMatchObject({ contentHash: lesson.hash, syncState: "RETRYABLE_FAILURE" });
    expect((await flushSubmissionQueue(partition)).flushed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = JSON.parse(fetchMock.mock.calls[0][1].body).items[0];
    const retry = JSON.parse(fetchMock.mock.calls[1][1].body).items[0];
    expect(first).toMatchObject({ operationId: queued.operationId, contentHash: lesson.hash, contentId: lesson.contentId });
    expect(retry).toEqual(first);
    expect(await getQueue(partition)).toHaveLength(0);
  });

  it.each(["c".repeat(16), "b".repeat(40), "a".repeat(64)])("dispatches an approved identity %s for exact server comparison", async hash => {
    await enqueueHash(hash);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ status: "synced" }] })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await flushSubmissionQueue(partition);
    expect(result.flushed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["C".repeat(16), "g".repeat(16), "synthetic-legacy-hash"])("keeps malformed legacy hash %s refused before dispatch", async hash => {
    await enqueueHash(hash);
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await flushSubmissionQueue(partition)).failed).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getQueue(partition))[0]).toMatchObject({ contentHash: hash, status: "failed" });
  });

  it.each(["C".repeat(16), "g".repeat(16), "synthetic-legacy-hash"])("observes retained failure, explicit retry, logout and deletion for %s", async hash => {
    const original = await enqueueHash(hash);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await flushSubmissionQueue(partition)).failed).toBe(1);
    expect((await getQueue(partition))[0]).toMatchObject({ operationId: original.operationId, contentHash: hash, syncState: "TERMINAL_FAILURE", status: "failed", lastError: "invalid_offline_operation" });
    expect(await getReadyQueue(partition)).toHaveLength(0);
    expect((await flushSubmissionQueue(partition)).failed).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await safeLogout({ partition })).toMatchObject({ completed: false, unsyncedCount: 1 });
    expect(await safeLogout({ partition, keepPendingWork: true })).toMatchObject({ completed: true, preservedCount: 1 });
    expect((await getQueue(partition))[0].operationId).toBe(original.operationId);
    expect(await retryFailedOperations([original.id], partition)).toBe(1);
    expect((await getReadyQueue(partition))[0]).toMatchObject({ operationId: original.operationId, contentHash: hash, status: "pending" });
    expect((await flushSubmissionQueue(partition)).failed).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    await clearQueue(partition);
    expect(await getQueue(partition)).toHaveLength(0);
  });

  it.each([16, 40])("recovers an original failed %s-hex op only after explicit retry", async length => {
    const original = await enqueueHash("a".repeat(length));
    await markSyncTerminalFailure([original.id], "invalid_offline_operation", partition);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ status: "synced" }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect((await flushSubmissionQueue(partition)).flushed).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await safeLogout({ partition, keepPendingWork: true })).toMatchObject({ preservedCount: 1 });
    expect(await retryFailedOperations([original.id], partition)).toBe(1);
    expect((await flushSubmissionQueue(partition)).flushed).toBe(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).items[0]).toMatchObject({ operationId: original.operationId, contentHash: original.contentHash, payload: original.payload });
    expect(await getQueue(partition)).toHaveLength(0);
  });

  it("does not widen non-lesson digests or accept a trailing newline", async () => {
    const op = toSyncOperation(await enqueueHash("a".repeat(40)));
    expect(validateOfflineOperation({ ...op, resourceType: "assessment_attempt", operationType: "assessment_attempt.append" })).toBe(false);
    for (const resourceType of ["assessment_attempt", "assignment_submission", "homework_submission", "lab_session", "attendance"]) {
      expect(validateOfflineOperation({ ...op, resourceType, contentHash: "a".repeat(16) })).toBe(false);
    }
    expect(validateOfflineOperation({ ...op, contentHash: `${"a".repeat(64)}\n` })).toBe(false);
  });

  it.each([null, "a".repeat(64)])("preserves existing accepted hash %s", async hash => {
    expect(validateOfflineOperation(toSyncOperation(await enqueueHash(hash)))).toBe(true);
  });

  it.each(["", "a".repeat(15), "a".repeat(17), `${"a".repeat(16)}\n`, ` ${"a".repeat(16)}`, "a".repeat(39), "a".repeat(41), "a".repeat(63), "a".repeat(65), "A".repeat(40), "A".repeat(64), "g".repeat(40), ` ${"a".repeat(40)}`, `${"a".repeat(40)}\n`])(
    "retains malformed hash %s as terminal without dispatch", async hash => {
      await enqueueHash(hash);
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      expect((await flushSubmissionQueue(partition)).failed).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect((await getQueue(partition))[0]).toMatchObject({ contentHash: hash, syncState: "TERMINAL_FAILURE", lastError: "invalid_offline_operation" });
    },
  );
});
