// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** What a pupil does in a set lab is saved in order, once, and can be carried on. The real route and the real sender meet here. */
const LAB = "g4-solid-figures";
const h = vi.hoisted(() => ({ row: {} as any, open: true, inClass: true, writes: 0, player: {} as any }));
vi.mock("@/lib/learner-experience/labExperience", async (original) => ({ ...(await original<object>()), isCertifiedStudentLab: () => h.open }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => true }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "user-1", role: "STUDENT", schoolId: "s-1" }) }));
vi.mock("@/lib/student/enrollmentReadModel", () => ({ loadStudentEnrollmentScope: async () => ({ schoolId: "s-1", studentId: "student-1", classes: h.inClass ? [{ classId: "c-1" }] : [] }) }));
vi.mock("@/lib/db", () => {
  const mine = ({ where }: any) => (where.id === undefined || where.id === h.row.id) && where.studentId === h.row.studentId && where.schoolId === h.row.schoolId && where.labId === h.row.labId && (typeof where.scheduledWorkId !== "string" || where.scheduledWorkId === h.row.scheduledWorkId);
  const db: any = {
    scheduledWork: { findUnique: async () => ({ classId: "c-1", class: { schoolId: "s-1" } }) }, $queryRaw: async () => [], $transaction: async (run: any) => run(db),
    labSession: { findFirst: async (q: any) => (mine(q) ? { ...h.row } : null), findMany: async (q: any) => (mine(q) ? [{ ...h.row }] : []), update: async ({ data }: any) => { h.writes++; Object.assign(h.row, data); } },
  };
  return { prisma: db };
});
vi.mock("@/components/interactive-labs/v2/InteractiveLabPlayer", () => ({ InteractiveLabPlayer: (props: any) => { h.player = props; return null; } }));
import { POST } from "@/app/api/student/interactive-labs/[labId]/events/route";
import { SavedLabPlayer } from "@/components/learner-experience/SavedLabPlayer";
import { acceptLabAction, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import { solidsDefinition as solids } from "@/lib/interactive-labs/v2/definitions/solids";
import { createLabSaver, MAX_LAB_BATCH, type LabSaveStatus } from "@/lib/interactive-labs/v2/saver";
import type { LabAction } from "@/lib/interactive-labs/v2/types";
import { loadSavedLab } from "@/lib/student/labSession";

const sphere: LabAction = { type: "select", objectId: "sphere" }, cube: LabAction = { type: "select", objectId: "cube" };
const check: LabAction = { type: "check", checkId: "select-sphere", response: {} };
const route = (body: unknown) => POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), { params: { labId: LAB } });
const save = async (actions: unknown, more: object = {}) => { const res = await route({ sessionId: "run-1", batchId: "batch-0001", revision: h.row.observations?.updatedAt ?? null, actions, ...more }); return { status: res.status, body: await res.json() }; };
const replay = (actions: LabAction[]) => actions.reduce((state, action) => { const next = acceptLabAction(solids, state, action); return next.ok ? next.state : state; }, initializeLab(solids));
const pupil = { id: "user-1", schoolId: "s-1" };
beforeEach(() => { vi.useFakeTimers(); Object.assign(h, { open: true, inClass: true, writes: 0, row: { id: "run-1", labId: LAB, studentId: "user-1", schoolId: "s-1", scheduledWorkId: "w-1", observations: null, aiAnalysis: null } }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the save route", () => {
  it("repeats the actions itself and keeps the state they lead to", async () => {
    const { status, body } = await save([cube, sphere, check]);
    expect(status).toBe(200); expect(body).toEqual({ ok: true, revision: h.row.observations.updatedAt, mastery: "not_mutated" });
    expect(h.row.observations).toMatchObject({ learnerId: "user-1", completedChecks: ["select-sphere"], state: replay([cube, sphere, check]) });
    expect(h.row.aiAnalysis.interactiveLabEvidence).toHaveLength(1);
  });
  it("does a repeated save once", async () => {
    const first = await save([sphere, check]), again = await save([sphere, check], { revision: null });
    expect(again).toEqual(first); expect(h.writes).toBe(1);
  });
  it("refuses a save built on older work, and saves none of a batch with one bad step", async () => {
    await save([sphere]); const kept = structuredClone(h.row);
    expect(await save([cube], { batchId: "batch-0002", revision: null })).toMatchObject({ status: 409, body: { error: "newer_work_saved" } });
    expect((await save([cube, { type: "check", checkId: "made-up", response: {} }], { batchId: "batch-0003" })).status).toBe(422);
    expect(h.row).toEqual(kept);
  });
  it("lets a pupil restart and answer again, and keeps the first record", async () => {
    await save([sphere, check]); const first = h.row.aiAnalysis.interactiveLabEvidence;
    vi.advanceTimersByTime(60_000);
    expect((await save([{ type: "reset" }, sphere, check], { batchId: "batch-0002" })).status).toBe(200);
    expect(h.row.aiAnalysis.interactiveLabEvidence).toEqual(first);
  });
  it.each([["no steps", []], ["too many steps", Array(MAX_LAB_BATCH + 1).fill(sphere)], ["a finished state in place of steps", { completedChecks: ["select-sphere"] }]])("refuses %s", async (_what, actions) => {
    expect((await save(actions)).status).toBe(400); expect(h.writes).toBe(0);
  });
  it.each([["a preview", { mode: "PREVIEW" }, 422, () => {}], ["another pupil's session", {}, 403, () => { h.row.studentId = "user-2"; }], ["a pupil who left the class", {}, 403, () => { h.inClass = false; }], ["a lab that is not open to pupils", {}, 404, () => { h.open = false; }]])("saves nothing for %s", async (_what, more, status, change) => {
    change(); expect((await save([sphere], more)).status).toBe(status); expect(h.writes).toBe(0);
  });
});

describe("carrying on later", () => {
  it("opens the saved state, and only for the pupil, class and lesson it belongs to", async () => {
    await save([sphere, check]);
    expect(await loadSavedLab(pupil, solids)).toEqual({ sessionId: "run-1", revision: h.row.observations.updatedAt, state: replay([sphere, check]) });
    expect(await loadSavedLab(pupil, solids, { scheduledWorkId: "w-2" })).toBeNull();
    expect(await loadSavedLab({ ...pupil, id: "user-2" }, solids)).toBeNull();
    h.inClass = false; expect(await loadSavedLab(pupil, solids)).toBeNull();
  });
  it("never opens or replaces work from another version of the lab", async () => {
    h.row.observations = { labId: LAB, labVersion: "0.0.1", state: {}, completedChecks: [] };
    expect(await loadSavedLab(pupil, solids)).toBeNull();
    expect((await save([sphere], { revision: null })).status).toBe(409); expect(h.writes).toBe(0);
  });
});

describe("the sender", () => {
  const start = (send: (body: any) => Promise<Response>) => { const seen: LabSaveStatus[] = [], sent: any[] = []; const saver = createLabSaver({ url: "/x", sessionId: "run-1", revision: null, onStatus: (status) => seen.push(status), send: (async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); sent.push(body); return send(body); }) as typeof fetch }); return { saver, seen, sent }; };
  it("sends quick steps together and in order, against the real route", async () => {
    const { saver, seen, sent } = start(route);
    saver.add(cube); saver.add(sphere); saver.add(check); await vi.advanceTimersByTimeAsync(1_000);
    saver.add(cube); await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.map((body) => body.actions.length)).toEqual([3, 1]); expect(seen.at(-1)).toBe("saved");
    expect(h.row.observations.state).toEqual(replay([cube, sphere, check, cube]));
  });
  it("sends the same batch again when the answer was lost, so nothing is done twice", async () => {
    let lost = true; const { saver, seen, sent } = start(async (body) => { const res = await route(body); if (lost) { lost = false; throw new TypeError("Load failed"); } return res; });
    saver.add(sphere); saver.add(check); await vi.advanceTimersByTimeAsync(1_000); expect(seen.at(-1)).toBe("unsaved");
    saver.add(cube); await vi.advanceTimersByTimeAsync(3_100);
    expect(sent[1]).toEqual(sent[0]); expect(seen.at(-1)).toBe("saved"); expect(h.writes).toBe(2);
    expect(h.row.observations.state).toEqual(replay([sphere, check, cube]));
  });
  it("stops, and says why, when another page saved newer work", async () => {
    await save([cube]); const { saver, seen, sent } = start(route);
    saver.add(sphere); await vi.advanceTimersByTimeAsync(1_000); saver.add(cube); await vi.advanceTimersByTimeAsync(60_000);
    expect(seen.at(-1)).toBe("elsewhere"); expect(sent).toHaveLength(1);
  });
});

describe("the pupil's page", () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  it("sends each step and says when it is saved, and when it is not", async () => {
    let connected = false; vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { if (!connected) throw new TypeError("Failed to fetch"); return route(JSON.parse(String(init.body))); }));
    const saved = await loadSavedLab(pupil, solids); await act(async () => root.render(<SavedLabPlayer labId={LAB} saved={saved} />));
    expect(h.player.initialState).toBeUndefined();
    await act(async () => { h.player.onAction(sphere); await vi.advanceTimersByTimeAsync(1_000); });
    expect(host.querySelector("[role=alert]")!.textContent).toContain("not saved yet");
    connected = true; await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(10); });
    expect(host.querySelector("[role=status]")!.textContent).toBe("Your work is saved.");
    expect(h.row.observations.state.selectedObjectId).toBe("sphere");
  });
  it("says that nothing is saved when no teacher set the lab, and sends nothing", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); await act(async () => root.render(<SavedLabPlayer labId={LAB} saved={null} />));
    await act(async () => { h.player.onAction(sphere); await vi.advanceTimersByTimeAsync(5_000); });
    expect(host.textContent).toContain("Your work is not saved"); expect(fetcher).not.toHaveBeenCalled();
  });
});
