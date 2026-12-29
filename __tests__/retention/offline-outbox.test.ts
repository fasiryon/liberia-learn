import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import runtime from "../../public/retention-offline-v1.js";
import { retentionSubmissionFingerprint } from "@/lib/retention/offlineProtocol";

const scope = { userId: "offline-user", schoolId: "offline-school", deviceId: "offline-device" };
const request = (operationId = "d5a98b53-a492-4a28-af5e-4be6cdb48f8e") => ({
  contractVersion: "dret-offline/1.0.0" as const, operationId, packageId: `dret-package-v1-${"a".repeat(64)}`,
  packageIdentity: `sha256:${"b".repeat(64)}`, deviceId: scope.deviceId, answerIndex: 1,
  clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z",
});
function receipt(r: ReturnType<typeof request>, overrides = {}) {
  return { contractVersion: r.contractVersion, operationId: r.operationId, packageId: r.packageId, packageIdentity: r.packageIdentity,
    requestFingerprint: retentionSubmissionFingerprint(r), receiptId: `dret-receipt-v1-${"c".repeat(64)}`,
    retentionItemId: "own-retention", outcome: "PENDING_VERIFICATION", reason: "TIMING_UNVERIFIED",
    packageIssuedAt: "2026-11-15T10:00:00.000Z", serverReceivedAt: "2026-11-20T10:00:00.000Z",
    clientClaimedCompletedAt: r.clientClaimedCompletedAt, verifiedCompletedAt: null, evidenceId: null, retentionCredit: false, ...overrides };
}
const session = (userId = scope.userId) => new Response(JSON.stringify({ user: { id: userId, schoolId: scope.schoolId, role: "STUDENT" } }));
beforeEach(async () => {
  const open = indexedDB.open("liberialearn-retention-offline-v1", 1);
  await new Promise<void>((resolve, reject) => {
    open.onupgradeneeded = () => open.result.createObjectStore("records");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { const tx = open.result.transaction("records", "readwrite"); tx.objectStore("records").clear();
      tx.oncomplete = () => { open.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  });
});

it("records exact pending acknowledgement durably without deleting the pending-verification history", async () => {
  await runtime.enqueue(scope, request());
  const fetchMock = vi.fn(async (url: string) => url === "/api/auth/session" ? session() : new Response(JSON.stringify(receipt(request()))));
  expect(await runtime.drain(scope, fetchMock)).toMatchObject({ recorded: 1, pendingVerification: 1 });
  expect((await runtime.list(scope))[0]).toMatchObject({ state: "PENDING_VERIFICATION", request: request(), receipt: { retentionCredit: false, verifiedCompletedAt: null } });
  await runtime.drain(scope, fetchMock);
  expect(fetchMock.mock.calls.filter(c => c[0] !== "/api/auth/session")).toHaveLength(1);
});
it("preserves a concurrently enqueued record while the first request is in flight", async () => {
  await runtime.enqueue(scope, request());
  const second = request("7220d094-9abc-47d9-887c-089a91ddc63e");
  await runtime.drain(scope, async url => {
    if (url === "/api/auth/session") return session();
    await runtime.enqueue(scope, second);
    return new Response(JSON.stringify(receipt(request())));
  });
  expect((await runtime.list(scope)).map(r => [r.request.operationId, r.state])).toEqual([
    [second.operationId, "LOCAL_PENDING"], [request().operationId, "PENDING_VERIFICATION"],
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
});
it("parallel page/worker drains use a per-record transaction lease and send once", async () => {
  await runtime.enqueue(scope, request());
  const fetchMock = vi.fn(async (url: string) => url === "/api/auth/session" ? session() : new Response(JSON.stringify(receipt(request()))));
  await Promise.all([runtime.drain(scope, fetchMock), runtime.drain(scope, fetchMock)]);
  expect(fetchMock.mock.calls.filter(c => c[0] !== "/api/auth/session")).toHaveLength(1);
  expect((await runtime.list(scope))[0].state).toBe("PENDING_VERIFICATION");
});
it("does not send another learner's partition after a session switch", async () => {
  await runtime.enqueue(scope, request());
  const fetchMock = vi.fn(async () => session("other-user"));
  expect(await runtime.drain(scope, fetchMock)).toMatchObject({ authRequired: 1 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await runtime.list(scope))[0].state).toBe("LOCAL_PENDING");
  expect(await runtime.list({ ...scope, userId: "other-user" })).toHaveLength(0);
});
it("lost response retains the original operation and then accepts its durable replay receipt", async () => {
  await runtime.enqueue(scope, request());
  let lost = true;
  const sent: unknown[] = [];
  const fetchMock = async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/session") return session();
    sent.push(JSON.parse(String(init?.body)));
    if (lost) { lost = false; throw new TypeError("response lost after commit"); }
    return new Response(JSON.stringify(receipt(request())));
  };
  await runtime.drain(scope, fetchMock);
  expect((await runtime.list(scope))[0]).toMatchObject({ state: "RETRYABLE_FAILURE", request: request() });
  await runtime.drain(scope, fetchMock);
  expect(sent).toEqual([request(), request()]);
  expect((await runtime.list(scope))[0].state).toBe("PENDING_VERIFICATION");
});
it("refused work remains unchanged and requires explicit retry", async () => {
  await runtime.enqueue(scope, request());
  let refuse = true;
  const fetchMock = vi.fn(async (url: string) => url === "/api/auth/session" ? session() : refuse
    ? new Response(JSON.stringify({ error: "immutable_request_conflict" }), { status: 409 })
    : new Response(JSON.stringify(receipt(request()))));
  await runtime.drain(scope, fetchMock); await runtime.drain(scope, fetchMock);
  expect(fetchMock.mock.calls.filter(c => c[0] !== "/api/auth/session")).toHaveLength(1);
  expect((await runtime.list(scope))[0]).toMatchObject({ state: "REFUSED_RETAINED", request: request() });
  refuse = false; await runtime.retry(scope, request().operationId); await runtime.drain(scope, fetchMock);
  expect((await runtime.list(scope))[0].state).toBe("PENDING_VERIFICATION");
});
it("foreign or generic acknowledgements cannot remove or acknowledge local work", async () => {
  await runtime.enqueue(scope, request());
  await runtime.drain(scope, async url => url === "/api/auth/session" ? session()
    : new Response(JSON.stringify(receipt(request(), { operationId: "foreign-operation" }))));
  expect((await runtime.list(scope))[0]).toMatchObject({ state: "RETRYABLE_FAILURE", receipt: null, request: request() });
});
it("same operation with a different answer rejects without overwriting its original payload", async () => {
  await runtime.enqueue(scope, request());
  await expect(runtime.enqueue(scope, { ...request(), answerIndex: 0 })).rejects.toThrow();
  expect((await runtime.list(scope))[0].request).toEqual(request());
  await expect(runtime.enqueue(scope, request())).resolves.toMatchObject({ request: request() });
});
it("saving before an online finalization holds sync until that request finishes", async () => {
  await runtime.enqueue(scope, request(), true);
  const fetchMock = vi.fn(async (url: string) => url === "/api/auth/session" ? session() : new Response(JSON.stringify(receipt(request()))));
  await runtime.drain(scope, fetchMock);
  expect(fetchMock.mock.calls.filter(c => c[0] !== "/api/auth/session")).toHaveLength(0);
  await runtime.releaseOnline(scope, request().operationId);
  await runtime.drain(scope, fetchMock);
  expect((await runtime.list(scope))[0].state).toBe("PENDING_VERIFICATION");
});
it("package storage stays in its exact learner/device/school partition", async () => {
  const pkg = { contractVersion: "dret-offline/1.0.0", id: request().packageId, identity: request().packageIdentity,
    userId: scope.userId, deviceId: scope.deviceId, item: { id: "own-retention", schoolId: scope.schoolId } };
  await runtime.savePackage(scope, pkg);
  expect(await runtime.cachedPackage(scope, "own-retention")).toEqual(pkg);
  expect(await runtime.cachedPackage({ ...scope, userId: "other-user" }, "own-retention")).toBeNull();
  await expect(runtime.savePackage({ ...scope, userId: "other-user" }, pkg)).rejects.toThrow();
});
it("a lease created under a future device clock cannot strand work after the clock is corrected", async () => {
  await runtime.enqueue(scope, request());
  const [record] = await runtime.list(scope);
  const open = indexedDB.open("liberialearn-retention-offline-v1", 1);
  await new Promise<void>((resolve, reject) => {
    open.onsuccess = () => { const tx = open.result.transaction("records", "readwrite");
      const key = `operation:${[scope.userId, scope.schoolId, scope.deviceId].map(encodeURIComponent).join(":")}:${request().operationId}`;
      tx.objectStore("records").put({ ...record, state: "SENDING", lease: "old-future-clock", leaseExpiresAt: Date.parse("2099-01-01") }, key);
      tx.oncomplete = () => { open.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  });
  await runtime.drain(scope, async url => url === "/api/auth/session" ? session() : new Response(JSON.stringify(receipt(request()))));
  expect((await runtime.list(scope))[0].state).toBe("PENDING_VERIFICATION");
});
