// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clear } from "idb-keyval";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import runtime from "../../public/retention-offline-v1.js";
import { retentionSubmissionFingerprint } from "@/lib/retention/offlineProtocol";
import { RetentionOfflineProvider } from "@/lib/retention/offlineContext";
import RetentionStatus from "@/app/student/offline-status/RetentionStatus";
import OfflineStatus from "@/app/student/offline-status/page";
import { setActiveSessionPartition } from "@/lib/offline-session";

const detected = vi.hoisted(() => ({ userId: "status-user", schoolId: "status-school", deviceId: "status-device" }));
vi.mock("@/lib/offline-session", async original => {
  const actual = await original<typeof import("@/lib/offline-session")>();
  return { ...actual, detectAndSetActiveSessionPartition: vi.fn(async () => actual.resolveSessionPartition(detected)) };
});
const scope = { userId: "status-user", schoolId: "status-school", deviceId: "status-device" };
const request = { contractVersion: "dret-offline/1.0.0" as const, operationId: "d5a98b53-a492-4a28-af5e-4be6cdb48f8e",
  packageId: `dret-package-v1-${"a".repeat(64)}`, packageIdentity: `sha256:${"b".repeat(64)}`, deviceId: scope.deviceId,
  answerIndex: 0, clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z" };
const receipt = { contractVersion: request.contractVersion, operationId: request.operationId, packageId: request.packageId,
  packageIdentity: request.packageIdentity, requestFingerprint: retentionSubmissionFingerprint(request), receiptId: `dret-receipt-v1-${"c".repeat(64)}`,
  retentionItemId: "own-retention", outcome: "PENDING_VERIFICATION", reason: "TIMING_UNVERIFIED", packageIssuedAt: "2026-11-01T12:00:00.000Z",
  serverReceivedAt: "2026-11-20T12:00:00.000Z", clientClaimedCompletedAt: request.clientClaimedCompletedAt,
  verifiedCompletedAt: null, evidenceId: null, retentionCredit: false };
const body = (receipts: unknown[] = []) => new Response(JSON.stringify({ scope: { userId: scope.userId, schoolId: scope.schoolId }, receipts }));
let host: HTMLDivElement, root: Root;
async function until(check: () => boolean) {
  for (let i = 0; i < 120; i++) { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); }); if (check()) return; }
  throw new Error(`Status did not settle: ${host.textContent}`);
}
beforeEach(async () => {
  Object.assign(detected, scope); setActiveSessionPartition(scope);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await clear();
  const open = indexedDB.open("liberialearn-retention-offline-v1", 1);
  await new Promise<void>((resolve, reject) => { open.onupgradeneeded = () => open.result.createObjectStore("records");
    open.onsuccess = () => { const tx = open.result.transaction("records", "readwrite"); tx.objectStore("records").clear();
      tx.oncomplete = () => { open.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); }; });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const provider = (children: React.ReactNode, userId = scope.userId) => <RetentionOfflineProvider enabled userId={userId} schoolId={scope.schoolId}>{children}</RetentionOfflineProvider>;

it("shows local work as waiting, without claiming a server receipt or credit", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await runtime.enqueue(scope, request);
  const state = vi.fn();
  await act(async () => root.render(provider(<RetentionStatus onState={state} />)));
  await until(() => /Waiting to send/.test(host.textContent ?? ""));
  expect(host.textContent).toContain("Saved on this device.");
  expect(host.textContent).not.toMatch(/confirmed|late|practice|has been received/i);
  expect(state).toHaveBeenLastCalledWith({ userId: scope.userId, loaded: true, attention: true });
});
it("pending verification is politely visible and suppresses the generic all-sent success", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => body([receipt])));
  await act(async () => root.render(provider(<OfflineStatus />)));
  await until(() => /Pending verification/.test(host.textContent ?? ""));
  expect(host.textContent).not.toMatch(/Everything has been sent|late|practice|Retention credit confirmed/i);
  expect(host.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
});
it("a new learner cannot see the previous learner's pending record on a stale response", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => body([receipt])));
  const state = vi.fn();
  await act(async () => root.render(provider(<RetentionStatus onState={state} />)));
  await until(() => /Pending verification/.test(host.textContent ?? ""));
  detected.userId = "different-user"; setActiveSessionPartition({ ...scope, userId: detected.userId });
  await act(async () => root.render(provider(<RetentionStatus onState={state} />, detected.userId)));
  await until(() => /could not be checked/.test(host.textContent ?? ""));
  expect(host.textContent).not.toContain("Pending verification");
  expect(state).toHaveBeenLastCalledWith({ userId: detected.userId, loaded: false, attention: true });
});
it("a stale empty refresh cannot erase a newer visible saved operation", async () => {
  let resolveFirst!: (response: Response) => void;
  let calls = 0;
  const fetchMock = vi.fn(async () => ++calls === 1 ? await new Promise<Response>(resolve => { resolveFirst = resolve; }) : body());
  vi.stubGlobal("fetch", fetchMock);
  const state = vi.fn();
  await act(async () => root.render(provider(<RetentionStatus onState={state} />)));
  await until(() => calls === 1);
  await act(async () => { await runtime.enqueue(scope, request); });
  await until(() => /Waiting to send/.test(host.textContent ?? ""));
  await act(async () => { resolveFirst(body()); });
  expect(host.textContent).toContain("Waiting to send");
  expect(state).toHaveBeenLastCalledWith({ userId: scope.userId, loaded: true, attention: true });
});
