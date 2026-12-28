import "fake-indexeddb/auto";
import { clear, get, set } from "idb-keyval";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enqueueOfflineOperation, getQueue, markSyncConflict } from "@/lib/offline-queue";
import { flushSubmissionQueue } from "@/lib/offline/flushQueue";
import { resolveSessionPartition } from "@/lib/offline-session";

// Assessment reproductions, first recorded RED before the preservation fix.
// Real queue/drain/worker functions and IndexedDB; server replies are synthetic.
const partition = { userId: "reliability-learner", schoolId: "reliability-school", deviceId: "reliability-device" };
const enqueue = (work: string) => enqueueOfflineOperation({
  resourceType: "lesson_progress", resourceId: work, operationType: "progress.complete",
  contentId: "reliability-content", contentVersion: "1", contentHash: "a".repeat(64),
  payload: { scheduledWorkId: work }, clientCreatedAt: "2026-11-15T15:00:00.000Z",
}, partition);

async function worker(fetchMock: typeof fetch, command = "flushOfflineQueue();", extra: Record<string, unknown> = {}) {
  const clients = { matchAll: async () => [] };
  await runInNewContext(`${readFileSync("public/sw.js", "utf8")}\n${command}`, {
    indexedDB, fetch: fetchMock, self: { addEventListener: () => {}, clients, location: { origin: "http://localhost" } },
    clients, console, URL, TextEncoder, setTimeout, clearTimeout, ...extra,
  });
}

beforeEach(async () => {
  await clear();
  await set("liberialearn_active_partition", { key: resolveSessionPartition(partition).key });
});
afterEach(() => vi.unstubAllGlobals());

it("control: worker drains the acknowledged original when there is no competing write", async () => {
  const original = await enqueue("first-work");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [{ status: "synced", opId: original.operationId }] })));
  await worker(fetchMock);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await getQueue(partition)).toHaveLength(0);
});

it("must preserve a second operation queued while the worker waits for the first response", async () => {
  const original = await enqueue("first-work");
  let appendedId = "";
  const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => {
    appendedId = (await enqueue("second-work")).operationId;
    expect((await getQueue(partition)).map(item => item.operationId)).toEqual([original.operationId, appendedId]);
    return new Response(JSON.stringify({ results: [{ status: "synced", opId: original.operationId }] }));
  });
  await worker(fetchMock);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).items[0].operationId).toBe(original.operationId);
  expect((await getQueue(partition)).map(item => item.operationId)).toContain(appendedId);
});

it.each(["page", "worker"])("%s must retain an operation when a reply explicitly names a different operation", async mode => {
  const original = await enqueue("first-work");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [{ status: "synced", opId: "different-operation" }] })));
  if (mode === "page") {
    vi.stubGlobal("fetch", fetchMock);
    await flushSubmissionQueue(partition);
  } else {
    await worker(fetchMock);
  }
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await getQueue(partition)).map(item => item.operationId)).toContain(original.operationId);
});

it("worker preserves a newer conflict state written while its request was in flight", async () => {
  const original = await enqueue("first-work");
  const fetchMock = vi.fn(async () => {
    await markSyncConflict([{ id: original.id, resolutionHint: "newer_conflict" }], partition);
    return new Response(JSON.stringify({ results: [{ status: "synced", opId: original.operationId }] }));
  });
  await worker(fetchMock);
  expect((await getQueue(partition))[0]).toMatchObject({ operationId: original.operationId, status: "conflict", conflict: { resolutionHint: "newer_conflict" } });
});

it("an explicit worker storage abort rejects, preserves storage and permits a later valid commit", async () => {
  const original = await enqueue("first-work");
  const queueKey = `liberialearn_offline_queue::${resolveSessionPartition(partition).key}`;
  const stored = { malformedCurrentValue: true };
  await set(queueKey, stored);
  const commit = () => worker(vi.fn(), "writeQueueEntry(queueKey, [], originalQueue);", { queueKey, originalQueue: [original] });
  const outcome = await Promise.race([
    commit().then(() => "resolved", () => "rejected"),
    new Promise<string>(resolve => setTimeout(() => resolve("pending"), 100)),
  ]);
  expect(outcome).toBe("rejected");
  expect(await get(queueKey)).toEqual(stored);
  await set(queueKey, [original]);
  const retry = await Promise.race([
    commit().then(() => "resolved", () => "rejected"),
    new Promise<string>(resolve => setTimeout(() => resolve("pending"), 100)),
  ]);
  expect(retry).toBe("resolved");
  expect(await get(queueKey)).toBeUndefined();
});
