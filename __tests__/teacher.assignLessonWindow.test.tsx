// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { create, findClass, findClasses, findLesson } = vi.hoisted(() => ({ create: vi.fn(), findClass: vi.fn(), findClasses: vi.fn(), findLesson: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => ({ id: "teacher-1", schoolId: "school-1", role: "TEACHER" })) }));
vi.mock("@/lib/db", () => ({ prisma: { curriculumContent: { findUnique: findLesson }, class: { findFirst: findClass, findMany: findClasses }, teacherLessonAssignment: { create } } }));

import TeacherLessonsPage from "@/app/teacher/lessons/page";
import { POST } from "@/app/api/teacher/lessons/[contentId]/assign/route";
import { GET as gradebook } from "@/app/api/teacher/gradebook/route";

const lesson = { id: "l1", contentId: "c1", title: "Fractions", grade: 4, subject: "MATH", status: "PUBLISHED", editReviewStatus: "APPROVED", createdAt: "2026-12-01T00:00:00.000Z" };
let root: Root, box: HTMLElement, offline = false, hold: Promise<void> | null = null;
/** The page talks to the real assign and gradebook routes. Only sign-in and the database are pretend. */
const pageFetch = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/teacher/gradebook") return gradebook(new Request(`http://localhost${url}`) as never);
  if (!url.endsWith("/assign")) return Response.json({ lessons: [lesson] });
  if (offline) throw new TypeError("Failed to fetch");
  if (hold) { const wait = hold; hold = null; await wait; }
  return POST(new Request(`http://localhost${url}`, init) as never, { params: { contentId: "c1" } });
});
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)); });
const button = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === text && !b.closest("form")) ?? null;
const form = () => box.querySelector("form");
const message = () => box.querySelector('[role="alert"]')?.textContent ?? "";
async function assign(date: string) {
  await act(async () => { button("Assign")!.click(); }); await settle();
  form()!.querySelector<HTMLSelectElement>('[name="classId"]')!.value = "class-1";
  form()!.querySelector<HTMLInputElement>('[name="scheduledFor"]')!.value = date;
  await act(async () => { form()!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", pageFetch); vi.stubGlobal("alert", vi.fn()); offline = false; hold = null;
  findLesson.mockResolvedValue({ contentId: "c1", editedById: "teacher-1", editReviewStatus: "APPROVED", schoolId: "school-1" }); findClass.mockResolvedValue({ id: "class-1" }); findClasses.mockReset().mockResolvedValue([{ id: "class-1", name: "Grade 4", subject: "MATH" }]);
  create.mockReset().mockImplementation(async ({ data }) => data);
  box = document.body.appendChild(document.createElement("div")); root = createRoot(box);
  await act(async () => { root.render(<TeacherLessonsPage />); }); await settle();
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("assigning a lesson to a class", () => {
  it.each(["UTC", "America/New_York", "Pacific/Auckland"])("saves the day the teacher picked, on a device set to %s", async (zone) => {
    vi.stubEnv("TZ", zone); await assign("2027-01-15");
    expect(create).toHaveBeenCalledTimes(1); expect(create.mock.calls[0][0].data).toMatchObject({ contentId: "c1", classId: "class-1", assignedById: "teacher-1" });
    expect(create.mock.calls[0][0].data.scheduledFor.toISOString()).toBe("2027-01-15T00:00:00.000Z"); expect(form()).toBeNull();
  });
  // The pretend database holds classes only: no marks, no homework and no pupils. Any question about those would fail here.
  it("offers every class the teacher has, also one with nothing in its gradebook", async () => {
    findClasses.mockResolvedValue([{ id: "class-1", name: "Grade 4", subject: "MATH" }, { id: "class-2", name: "New class", subject: "SCIENCE" }]);
    await act(async () => { button("Assign")!.click(); }); await settle();
    expect([...form()!.querySelectorAll<HTMLOptionElement>('[name="classId"] option')].map((o) => o.value).filter(Boolean)).toEqual(["class-1", "class-2"]);
    expect(findClasses.mock.calls.at(-1)![0].where).toEqual({ schoolId: "school-1", teacherId: "teacher-1" });
  });
  it("still assigns without a date", async () => {
    await assign(""); expect(create.mock.calls[0][0].data.scheduledFor).toBeNull(); expect(form()).toBeNull();
  });
  it("keeps the window open and says so when the class already has the lesson", async () => {
    create.mockRejectedValue({ code: "P2002" }); await assign("2027-01-15"); expect(form()).not.toBeNull(); expect(message()).toContain("already has this lesson");
  });
  it("keeps the window open and says so when the teacher does not teach the class", async () => {
    findClass.mockResolvedValue(null); await assign(""); expect(create).not.toHaveBeenCalled(); expect(form()).not.toBeNull(); expect(message()).toContain("do not teach that class");
  });
  it("keeps the window open when the connection fails, and starts clean the next time", async () => {
    offline = true; await assign(""); expect(form()).not.toBeNull(); expect(message()).toContain("not assigned");
    await act(async () => { [...form()!.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click(); }); expect(form()).toBeNull();
    await act(async () => { button("Assign")!.click(); }); expect(message()).toBe("");
  });
  it.each([["made", false], ["refused", true]])("a late answer (%s) to a cancelled window does not touch the next window", async (_answer, refused) => {
    if (refused) create.mockRejectedValue({ code: "P2002" });
    let answer = () => {}; hold = new Promise((done) => { answer = done; });
    await assign(""); await act(async () => { [...form()!.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click(); });
    await act(async () => { button("Assign")!.click(); }); const submit = () => form()!.querySelector<HTMLButtonElement>('[type="submit"]')!; expect(submit().disabled).toBe(false);
    answer(); await settle(); expect(create).toHaveBeenCalledTimes(1); expect(form()).not.toBeNull(); expect(message()).toBe(""); expect(submit().disabled).toBe(false);
  });
  it.each(["2027-01-15", "2027-02-30T00:00:00.000Z", "tomorrow"])("the route still refuses %s", async (scheduledFor) => {
    const response = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ classId: "class-1", scheduledFor }) }) as never, { params: { contentId: "c1" } });
    expect(response.status).toBe(422); expect(create).not.toHaveBeenCalled();
  });
});
