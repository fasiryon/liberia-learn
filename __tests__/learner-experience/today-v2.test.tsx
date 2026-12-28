// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nextActionDisplay, studentTarget, dueText, type TodayData } from "@/lib/learner-experience/todayPresentation";
import { activeDestination, STUDENT_PRIMARY_NAV } from "@/lib/learner-experience/studentNavigation";
vi.mock("next/navigation", () => ({ usePathname: () => "/student/today" }));
vi.mock("@/components/LanguageSelector", () => ({ LanguageSelector: () => null }));
vi.mock("@/lib/hooks/useVisibleInterval", () => ({ useVisibleInterval: (callback: () => void) => { const React = require("react"); React.useEffect(() => { callback(); }, []); } }));
vi.mock("@/lib/lesson-offline-cache", () => ({ isLessonCached: vi.fn(async () => false) }));
const saved = vi.hoisted(() => ({ entries: [] as any[], fails: false }));
vi.mock("@/lib/offline-queue", () => ({ getQueue: async () => { if (saved.fails) throw new Error("no storage"); return saved.entries; }, subscribeToQueueChanges: () => () => {} }));
vi.mock("@/components/LiveSessionBanner", () => ({ LiveSessionBanner: () => null }));
vi.mock("@/components/AnnouncementBanner", () => ({ AnnouncementBanner: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
import { StudentShellV2 } from "@/components/student/StudentShellV2";
import { TodayV2 } from "@/components/student/TodayV2";
import { pictureFor } from "@/components/student/SubjectPicture";

const today: TodayData = { availability: "current", items: [], completedCount: 2 };
const ready = <T,>(data: T) => ({ state: "ready" as const, data });
const governed = { available: true, decisionId: "sealed", conceptLabel: "Fractions", action: { kind: "PRACTICE" as const, reason: "Server-supplied reason" } };
let root: Root; let host: HTMLDivElement;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { saved.entries = [{ status: "pending" }, { status: "sending" }]; saved.fails = false; });
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); vi.unstubAllGlobals(); });
async function render(responses: Record<string, unknown>, grade = 4, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: status === 200, status, json: async () => responses[url] })));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<StudentShellV2 identity={{ name: "Learner", grade, userId: "u", schoolId: "s" }}><TodayV2 /></StudentShellV2>); });
}
const responses = () => ({ "/api/student/today": today, "/api/student/learning-authority/next-action": governed, "/api/student/assignments": { assignments: [{ id: "due", title: "Reading", subject: "ENGLISH", dueAt: "2026-10-08T09:00:00Z", isOverdue: true, submission: null }] }, "/api/student/teacher-lessons": { lessons: [] } });

describe("Today V2 authority and navigation", () => {
  it("has exactly the approved seven tabs", () => expect(STUDENT_PRIMARY_NAV.map((n) => n.label)).toEqual(["Home", "Schedule", "Learn", "Homework", "Labs", "Progress", "Help"]));
  it.each([["/student/events", "SCHEDULE"], ["/student/class/c/discussion", "LEARN"], ["/student/discussion", "HELP"], ["/student/packs", "HELP"], ["/student/portfolio", "PROGRESS"], ["/student/lessons/old", "LEARN"], ["/student/labs/l", "LABS"], ["/assignments", "HOMEWORK"]])("preserves membership for %s", (path, target) => expect(activeDestination(path)).toBe(target));
  it("leaves account/setup outside the five primary destinations", () => expect(activeDestination("/student/change-pin")).toBeNull());
  it("opens the existing governed activity directly, ignoring arbitrary lesson/priority alternatives", () => {
    const action = nextActionDisplay(ready(governed), ready({ ...today, todayFocus: { primaryLabel: "Wrong", primaryHref: "/student/lesson/other", currentOrNext: "Other" } }));
    expect(action).toMatchObject({ href: "/student/learn", reason: "Server-supplied reason", title: "Fractions" });
  });
  it("uses the existing server schedule target only when governed action is unavailable", () => expect(nextActionDisplay(ready({ available: false }), ready({ ...today, todayFocus: { primaryLabel: "Continue", primaryHref: "/student/lesson/scheduled", currentOrNext: "Scheduled" } }))).toMatchObject({ href: "/student/lesson/scheduled" }));
  it("does not turn failed authority into a school-generated recommendation", () => expect(nextActionDisplay({ state: "error", data: null }, ready(today)).state).toBe("error"));
  it.each(["stale", "unavailable"] as const)("does not turn %s plans into empty", (availability) => expect(nextActionDisplay(ready({ available: false }), ready({ ...today, availability })).state).toBe("error"));
  it("distinguishes no valid governed resource", () => expect(nextActionDisplay(ready({ available: false, status: "NO_VALID_RESOURCE" }), ready(today)).state).toBe("unavailable"));
  it("distinguishes genuine empty", () => expect(nextActionDisplay(ready({ available: false }), ready(today)).state).toBe("empty"));
  it("reserves loading", () => expect(nextActionDisplay({ state: "loading", data: null }, ready(today)).state).toBe("loading"));
  it.each(["https://evil.test", "//evil.test", "/admin", "/student/lesson\\evil"])("rejects unsafe target %s", (url) => expect(studentTarget(url)).toBe(false));
  it("uses server submission state rather than queued status", () => expect(dueText({ id: "a", title: "t", subject: "MATH", dueAt: null, isOverdue: false, submission: null })).not.toContain("Submitted"));
  it("renders one primary action, assigned work, native nav semantics and completion copy", async () => {
    await render(responses());
    expect(host.querySelectorAll(".pdv2-hero .pdv2-action-primary").length).toBe(1);
    expect(host.querySelector(".pdv2-hero a.pdv2-action-primary")?.getAttribute("href")).toBe("/student/learn");
    expect([...host.querySelectorAll("a")].find((a) => a.textContent!.startsWith("Open assignment: Reading"))?.getAttribute("href")).toBe("/student/assignments/due");
    expect(host.textContent).toContain("Overdue"); expect(host.textContent).toContain("It does not measure mastery");
    expect(host.querySelector("a[aria-current=page]")?.textContent).toBe("Home");
    expect(host.textContent).toContain("waiting for server confirmation");
  });
  it.each([2, 6])("renders authorized grade %i variant", async (grade) => { await render(responses(), grade); expect(host.querySelector("[data-age-band]")?.getAttribute("data-age-band")).toBe(grade <= 3 ? "young" : "middle"); });
  it("exercises API failure without a cheerful empty state", async () => { await render(responses(), 4, 503); expect(host.textContent).toContain("unavailable"); expect(host.textContent).not.toContain("Nothing to hand in"); expect(host.querySelector("[data-subject]")).toBeNull(); });
  it("survives malformed partial work while retaining governed action", async () => { await render({ ...responses(), "/api/student/today": { availability: "current", items: [null] } }); expect(host.textContent).toContain("School plan could not load"); expect(host.textContent).toContain("Fractions"); });
  it("rejects malformed timetable text without crashing on disclosure", async () => { await render({ ...responses(), "/api/student/today": { ...today, schoolDay: { note: null, items: [{ id: "p", subject: 42, status: "upcoming", primaryAction: { href: "/student/lessons", label: "Open" } }] } } }); expect(host.textContent).toContain("School plan could not load"); });
  it("shows today's periods in the open, each lesson once, in its period", async () => {
    const lesson = (id: string, contentId: string, title: string) => ({ id, contentId, title, subject: "MATH", status: "not_started", lessonHref: `/student/lessons/${contentId}` });
    const slot = (id: string, periodLabel: string, subject: string | null, work: any = null) => ({ id: `period:${id}`, periodLabel, subject, scheduledWorkId: work?.id ?? null, title: work?.title ?? null, timeRange: "08:00-08:45", status: "upcoming",
      primaryAction: { href: work?.lessonHref ?? "/student/lessons", label: "Open lesson" } });
    const fractions = lesson("w1", "fractions", "Comparing fractions"), extra = lesson("w3", "extra", "Extra practice");
    await render({ ...responses(), "/api/student/today": { ...today, items: [fractions, extra], catchUpItems: [lesson("w0", "fractions", "Comparing fractions"), lesson("w00", "extra", "Extra practice")],
      schoolDay: { mode: "timetable", note: null, items: [slot("1", "Period 1 - MATH", "MATH", fractions), slot("2", "Lunch Break", null), slot("4", "Period 4 - SOCIAL_STUDIES", "CIVICS")] } } });
    const list = host.querySelector("[aria-label=\"Today's classes\"]")!;
    expect(list).not.toBeNull(); expect(list.closest("details")).toBeNull();
    const rows = [...list.children].map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Comparing fractions"); expect(rows[0]).toContain("8:00 AM"); expect(rows[0]).toContain("Period 1");
    expect(rows[1]).toContain("Lunch Break"); expect(list.children[1].querySelector("a")).toBeNull();
    expect(rows[2]).toContain("Social Studies"); expect(host.textContent).not.toMatch(/SOCIAL_STUDIES|SOCIAL STUDIES/);
    expect(host.textContent!.split("Comparing fractions").length - 1).toBe(1);
    expect(host.textContent!.split("Extra practice").length - 1).toBe(1);
    expect([...host.querySelectorAll("summary")].map((s) => s.textContent)).not.toContain("School timetable");
  });
  it("rejects malformed teacher titles while preserving the learning action", async () => { await render({ ...responses(), "/api/student/teacher-lessons": { lessons: [{ id: "l", subject: "MATH", title: {}, lessonHref: "/student/lesson/l" }] } }); expect(host.textContent).toContain("Teacher lessons could not load"); expect(host.textContent).toContain("Fractions"); });

  describe("the approved Home", () => {
    const work = (id: string, subject: string, status = "not_started") => ({ id, contentId: `c-${id}`, title: `Lesson ${id}`, subject, status, lessonHref: `/student/lessons/c-${id}` });
    const period = (id: string, subject: string, status: string, item: any) => ({ id: `period:${id}`, periodLabel: `Period ${id} - ${subject}`, subject, scheduledWorkId: item.id, title: item.title, timeRange: "08:00-08:45", status, primaryAction: { href: item.lessonHref, label: "Open lesson" } });
    const plan = (extra: object) => ({ ...responses(), "/api/student/learning-authority/next-action": { available: false }, "/api/student/today": { ...today, ...extra } });
    const cards = () => Object.fromEntries([...host.querySelectorAll<HTMLElement>("[data-subject]")].map((card) => [card.dataset.subject, card.textContent]));

    it("greets the pupil by first name, with one way to the whole schedule", async () => {
      await render(responses());
      expect(host.querySelector("h1")?.textContent).toBe("Hi, Learner!");
      expect([...host.querySelectorAll(".home a")].filter((a) => a.getAttribute("href") === "/student/schedule").map((a) => a.textContent)).toEqual(["View schedule"]);
    });
    it("keeps the day short: what is on now and next, and every other lesson once in the list to do", async () => {
      const status = ["missed", "completed", "current", ...Array(6).fill("upcoming")];
      const items = status.map((state, n) => work(`n${n}`, "MATH", state === "completed" ? "completed" : "not_started"));
      await render(plan({ items, completedCount: 1, schoolDay: { mode: "timetable", note: null, items: items.map((item, n) => period(`${n}`, "MATH", status[n], item)) } }));
      const day = [...host.querySelectorAll("[aria-label=\"Today's classes\"] > li")].map((row) => row.textContent ?? "");
      expect(day.map((row) => /Lesson (n\d)/.exec(row)?.[1])).toEqual(["n2", "n3", "n4", "n5"]);
      const toDo = host.querySelector("[aria-labelledby=more-heading]")!;
      expect(toDo.closest(".home-main")).not.toBeNull(); expect(toDo.textContent).toContain("Lesson n0"); expect(toDo.textContent).not.toContain("Lesson n1");
      await act(async () => { [...toDo.querySelectorAll("button")].find((b) => b.textContent === "Show all 4")!.click(); });
      for (const n of [0, 2, 3, 4, 5, 6, 7, 8]) expect(host.querySelector(".home-grid")!.textContent!.split(`Lesson n${n}`).length - 1, `n${n}`).toBe(1);
    });
    it("says the classes are over, and what was finished, at the end of the day", async () => {
      const a = work("a", "MATH", "completed"), b = work("b", "SCIENCE");
      await render(plan({ items: [a, b], completedCount: 1, schoolDay: { mode: "timetable", note: null, items: [period("1", "MATH", "completed", a), period("2", "SCIENCE", "missed", b)] } }));
      const day = host.querySelector("[aria-labelledby=day-heading]")!;
      expect(day.textContent).toContain("Your classes for today are over"); expect(day.textContent).toContain("1 lesson finished today");
      expect(host.querySelector("[aria-labelledby=more-heading]")?.textContent).toContain("Lesson b");
    });
    it("counts only what the school plan says, by subject", async () => {
      const [a, b, c] = [work("a", "MATH", "completed"), work("b", "MATH"), work("c", "SCIENCE")];
      await render(plan({ items: [a, b, c], schoolDay: { mode: "timetable", note: null, items: [period("1", "MATH", "completed", a), period("2", "MATH", "current", b), period("3", "SCIENCE", "upcoming", c), { ...period("4", "ENGLISH", "upcoming", c), title: null, scheduledWorkId: null }] } }));
      expect(cards()).toEqual({ Math: "Math1 of 2 lessons finished today", Science: "Science0 of 1 lesson finished today", English: "EnglishNo lesson set for today" });
      expect(host.querySelector("[data-subject=English] progress")).toBeNull();
      expect(host.querySelector("[data-subject=Math] progress")).toMatchObject({ value: 1, max: 2 });
      expect(host.querySelector("[aria-label=\"Today's classes\"] > li[data-state=current]")?.textContent).toContain("Now");
    });
    it("counts a lesson for the subject of the period it is taught in", async () => {
      const law = work("law", "CIVICS", "completed");
      await render(plan({ items: [law], schoolDay: { mode: "timetable", note: null, items: [period("1", "SOCIAL_STUDIES", "completed", law)] } }));
      expect(cards()).toEqual({ "Social Studies": "Social Studies1 of 1 lesson finished today" });
    });
    it("shows no subject counts from an old plan", async () => { await render(plan({ availability: "stale", items: [work("a", "MATH", "completed")] })); expect(cards()).toEqual({}); });
    it("draws the subject of the next lesson, and a general picture when it is not known", async () => {
      const b = work("b", "SCIENCE"), focus = { primaryLabel: "Start lesson", primaryHref: b.lessonHref, currentOrNext: b.title };
      await render(plan({ items: [b], todayFocus: focus })); expect(host.querySelector(".home-art")?.getAttribute("data-picture")).toBe("science");
      act(() => root.unmount()); host.remove();
      await render(responses()); expect(host.querySelector(".home-art")?.getAttribute("data-picture")).toBe("general");
      expect(host.querySelector(".home-art svg")?.getAttribute("aria-hidden")).toBe("true");
    });
    it.each([["MATH", "math"], ["SOCIAL_STUDIES", "social"], ["Civics", "social"], ["Language Arts", "english"], ["BIOLOGY", "science"], ["Computer Science", "general"], ["Information Technology", "general"], ["", "general"]])("draws %s as %s", (subject, picture) => expect(pictureFor(subject)).toBe(picture));
    it("puts work that is due first", async () => {
      const order = () => [...host.querySelectorAll(".home-side > section > h2")].map((h) => h.textContent);
      await render(responses()); expect(order()[0]).toBe("To hand in");
      act(() => root.unmount()); host.remove();
      await render({ ...responses(), "/api/student/assignments": { assignments: [] } }); expect(order()[0]).not.toBe("To hand in"); expect(host.textContent).toContain("Nothing to hand in");
    });
    const notice = () => host.querySelector(".home-unsent");
    it.each([[{ status: "failed" }], [{ status: "conflict" }], [{ status: "pending", syncState: "AUTH_REQUIRED" }]])("says openly, before the next lesson, that work was not sent (%o)", async (entry) => {
      saved.entries = [entry, { status: "pending" }]; await render(responses());
      expect(notice()?.textContent).toContain("Some of your work has not been sent"); expect(notice()?.closest("details")).toBeNull();
      expect(notice()?.querySelector("a")?.getAttribute("href")).toBe("/student/offline-status");
      expect(notice()!.compareDocumentPosition(host.querySelector(".home-next")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    it("says openly that work is still waiting to be sent", async () => { await render(responses()); expect(notice()?.textContent).toContain("2 pieces of work are waiting to be sent"); expect(notice()?.closest("details")).toBeNull(); });
    it("says openly when it cannot tell", async () => { saved.fails = true; await render(responses()); expect(notice()?.textContent).toContain("cannot tell if all your work was sent"); });
    it("shows no notice when nothing is waiting", async () => { saved.entries = [{ status: "synced" }]; await render(responses()); expect(notice()).toBeNull(); });
    it("says nothing about saving a lesson that is not saved while connected", async () => {
      const a = work("a", "MATH"); await render(plan({ items: [a] }));
      expect(host.textContent).toContain("Lesson a"); expect(host.textContent).not.toMatch(/Availability unknown|not verified|Connected/);
    });
  });
});

describe("live video class, hidden for the pilot", () => {
  it.each([["off", undefined, "Calendar"], ["on", "true", "Live classes and calendar"]] as const)("setting %s", async (_name, value, heading) => {
    if (value) vi.stubEnv("NEXT_PUBLIC_ENABLE_LIVE_CLASS", value);
    try {
      await render(responses());
      expect([...host.querySelectorAll("summary")].map((node) => node.textContent)).toContain(heading);
      expect(host.textContent!.includes("Live classes")).toBe(value === "true");
    } finally { vi.unstubAllEnvs(); }
  });
});
