// @vitest-environment jsdom
/** A teacher's lesson work is kept: the newest earlier versions stay restorable, and the create page warns before losing text. */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ versions: [] as { id: string; createdAt: Date }[], push: vi.fn() }));
const db = vi.hoisted(() => ({
  curriculumContent: { findUnique: vi.fn() },
  lessonVersion: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => ({ id: "t-1", role: "TEACHER", schoolId: "s-1" })) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/curriculum/mutations/repository", () => ({
  updateCurriculumContent: vi.fn(async () => ({ content: { id: "l-1", contentId: "c-1", editReviewStatus: null } })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push }) }));
vi.mock("@/components/editor/LessonEditor", () => ({
  LessonEditor: ({ onChange }: { onChange: (html: string) => void }) => <textarea onChange={(e) => onChange(e.target.value)} />,
}));

import { PATCH } from "@/app/api/teacher/lessons/[contentId]/route";
import LessonCreatePage from "@/app/teacher/lessons/create/page";

describe("earlier versions of a lesson", () => {
  beforeEach(() => {
    h.versions = [];
    db.curriculumContent.findUnique.mockResolvedValue({ id: "l-1", contentId: "c-1", title: "T", schoolId: "s-1", teacherCreated: true, payload: { body: "old", createdByUserId: "t-1" } });
    db.lessonVersion.create.mockImplementation(async () => { h.versions.push({ id: `v${h.versions.length + 1}`, createdAt: new Date(2026, 0, 1, 0, h.versions.length) }); });
    db.lessonVersion.findMany.mockImplementation(async ({ orderBy, skip = 0 }: any) => {
      const order = orderBy.createdAt === "asc" ? 1 : -1;
      return [...h.versions].sort((a, b) => order * (a.createdAt.getTime() - b.createdAt.getTime())).slice(skip).map(({ id }) => ({ id }));
    });
    db.lessonVersion.deleteMany.mockImplementation(async ({ where }: any) => { h.versions = h.versions.filter((v) => !where.id.in.includes(v.id)); });
  });

  it("keeps the newest 20 and drops the oldest", async () => {
    let made = 0;
    db.lessonVersion.create.mockImplementation(async () => { made += 1; h.versions.push({ id: `v${made}`, createdAt: new Date(2026, 0, 1, 0, made) }); });
    for (let i = 0; i < 23; i += 1) {
      const res = await PATCH(new NextRequest("http://localhost/x", { method: "PATCH", body: JSON.stringify({ bodyHtml: `edit ${i}` }) }), { params: { contentId: "l-1" } });
      expect(res.status).toBe(200);
    }
    expect(h.versions.map((v) => v.id)).toEqual(Array.from({ length: 20 }, (_, i) => `v${i + 4}`));
  });
});

describe("create lesson page", () => {
  let status = 200, root: Root, box: HTMLElement;
  const leave = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
  const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  beforeEach(async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    status = 200;
    h.push.mockClear();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/teacher/dashboard"
      ? new Response(JSON.stringify({ classes: [{ id: "k-1", name: "5A" }] }))
      : new Response(JSON.stringify(status === 200 ? { contentId: "c-1" } : { error: "Not saved: try again" }), { status })));
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    await act(async () => { root.render(<LessonCreatePage />); });
  });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
  const write = async () => {
    await type(box.querySelector<HTMLInputElement>("input[required]")!, "Fractions");
    await type(box.querySelector("textarea")!, "<p>Halves</p>");
  };
  const create = () => act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  it("lets a teacher leave an empty page, and warns once there is writing", async () => {
    expect(leave()).toBe(false);
    await write();
    expect(leave()).toBe(true);
  });

  it("still warns when the save was refused, and says so", async () => {
    status = 500;
    await write();
    await create();
    expect(box.textContent).toContain("Not saved: try again");
    expect(h.push).not.toHaveBeenCalled();
    expect(leave()).toBe(true);
  });

  it("stops warning once the lesson is saved", async () => {
    await write();
    await create();
    expect(h.push).toHaveBeenCalledWith("/teacher/lessons");
    expect(leave()).toBe(false);
  });

  it("sends only what the teacher wrote, with no made-up question or length", async () => {
    await write();
    await create();
    const [, init] = vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/teacher/lessons")! as [string, RequestInit];
    const sent = JSON.parse(String(init.body));
    expect(sent).toMatchObject({ title: "Fractions", content: "<p>Halves</p>" });
    expect(sent).not.toHaveProperty("assessmentQuestions");
    expect(sent).not.toHaveProperty("estimatedMinutes");
  });

  it("says when the lesson is saved", () => {
    expect(box.textContent).toContain("Your lesson is saved when you choose Create Lesson.");
  });
});
