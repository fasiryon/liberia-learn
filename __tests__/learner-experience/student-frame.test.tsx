// @vitest-environment jsdom
// The approved student page frame: seven tabs, light first, the pupil's choice kept, the school's colour.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
let pathname = "/student/today";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/components/LanguageSelector", () => ({ LanguageSelector: () => null }));
const m = vi.hoisted(() => ({ user: vi.fn(), school: vi.fn(), cookie: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: m.cookie }) }));
vi.mock("@/lib/auth", () => ({ getOptionalUser: m.user }));
vi.mock("@/lib/auth/admittedSession", () => ({ enforceAdmittedSession: () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { school: { findUnique: m.school }, user: { findUnique: async () => ({ privacyAcceptedAt: new Date(), tourCompletedAt: new Date() }) }, student: { findFirst: async () => ({ currentGrade: 7 }) } } }));
for (const path of ["@/app/student/SyncManager", "@/app/student/OfflineBanner", "@/components/rag/GlobalAssistantMount"]) vi.doMock(path, () => ({ default: () => null }));
import { StudentShellV2 } from "@/components/student/StudentShellV2";
import { FocusedHeader } from "@/components/experience/FocusedLearning";
import { activeDestination, STUDENT_PRIMARY_NAV } from "@/lib/learner-experience/studentNavigation";

let root: Root; let host: HTMLDivElement;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { pathname = "/student/today"; document.cookie = "ll_student_mode=; max-age=0; path=/"; m.cookie.mockReturnValue(undefined); m.school.mockResolvedValue({ primaryHex: "#1F5FA8" }); m.user.mockResolvedValue({ id: "u1", name: "Fatu", role: "STUDENT", schoolId: "school-a" }); });
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); });
const identity = { name: "Fatu", grade: 7, userId: "u1", schoolId: "school-a" };
async function render(props: Record<string, unknown> = {}, page = <p>page</p>) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<StudentShellV2 identity={identity} {...props}>{page}</StudentShellV2>); });
  return host.querySelector<HTMLElement>(".pdv2")!;
}
const TABS = ["Home", "Schedule", "Learn", "Homework", "Labs", "Progress", "Help"];

describe("the seven tabs", () => {
  it("are the ones the owner approved, in that order", () => expect(STUDENT_PRIMARY_NAV.map((n) => n.label)).toEqual(TABS));
  it.each([["/student/today", "TODAY"], ["/student/schedule", "SCHEDULE"], ["/student/events", "SCHEDULE"], ["/student/learn", "LEARN"], ["/student/homework", "HOMEWORK"], ["/student/homework/h1", "HOMEWORK"], ["/student/assignments/a1", "HOMEWORK"], ["/student/labs", "LABS"], ["/student/report-cards", "PROGRESS"], ["/student/messages", "HELP"]])("%s belongs to %s", (path, id) => expect(activeDestination(path)).toBe(id));
  it("marks the open page, and on a phone reaches the last three through More", async () => {
    pathname = "/student/progress";
    const shell = await render(); const nav = shell.querySelector("nav[aria-label=Student]")!;
    expect([...nav.querySelectorAll(":scope > ul > li > a")].map((a) => a.textContent)).toEqual(TABS);
    expect(nav.querySelector(":scope > ul > li > a[aria-current=page]")?.textContent).toBe("Progress");
    const more = nav.querySelector("details")!;
    expect(more.querySelector("summary")?.textContent).toBe("More");
    expect([...more.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/student/labs", "/student/progress", "/student/help"]);
  });
});

describe("during an exam", () => {
  const links = (shell: HTMLElement) => [...shell.querySelectorAll("#student-content a")].map((x) => x.getAttribute("href"));
  it("the page offers no way out, while the exam list still does", async () => {
    pathname = "/student/exams/exam-1"; expect(links(await render())).toEqual([]);
    act(() => root.unmount()); host.remove();
    pathname = "/student/exams"; expect(links(await render())).toContain("/student/lessons");
  });
});

it("no link leads to a page whose feature is switched off", async () => {
  pathname = "/student/lessons";
  const hrefs = (shell: HTMLElement) => [...shell.querySelectorAll("#student-content a")].map((x) => x.getAttribute("href"));
  expect(hrefs(await render())).toEqual(expect.arrayContaining(["/student/exams", "/student/adaptive"]));
  act(() => root.unmount()); host.remove();
  const shown = hrefs(await render({ identity: { ...identity, closed: ["/student/exams", "/student/adaptive"] } }));
  expect(shown).toContain("/student/textbooks"); expect(shown).not.toContain("/student/exams"); expect(shown).not.toContain("/student/adaptive");
});

describe("light and dark", () => {
  it("starts light", async () => expect((await render()).dataset.mode).toBe("light"));
  it("switches with one labelled button and keeps the choice", async () => {
    const shell = await render(); const button = shell.querySelector<HTMLButtonElement>("button[data-mode-switch]")!;
    expect(button.getAttribute("aria-label")).toBe("Switch to dark");
    await act(async () => { button.click(); });
    expect(shell.dataset.mode).toBe("dark"); expect(document.cookie).toContain("ll_student_mode=dark");
    expect(shell.querySelector("button[data-mode-switch]")!.getAttribute("aria-label")).toBe("Switch to light");
    await act(async () => { shell.querySelector<HTMLButtonElement>("button[data-mode-switch]")!.click(); });
    expect(document.cookie).toContain("ll_student_mode=light");
  });
});

describe("a full-screen page, where the tabs are hidden", () => {
  const header = <FocusedHeader backHref="/student/learn" backLabel="Back to Learn" title="Place value" />;
  it.each(["/student/lesson/c1", "/student/lessons/w1"])("%s keeps the school's colour and offers light and dark in its own header", async (path) => {
    pathname = path; const shell = await render({ colour: "#1F5FA8" }, header);
    expect(shell.querySelector("nav[aria-label=Student]")).toBeNull();
    expect(shell.dataset.mode).toBe("light"); expect(shell.style.getPropertyValue("--st-l-school")).toBe("#1f5fa8");
    await act(async () => { shell.querySelector<HTMLButtonElement>("header button[data-mode-switch]")!.click(); });
    expect(shell.dataset.mode).toBe("dark"); expect(document.cookie).toContain("ll_student_mode=dark");
  });
  it("a lab keeps its dark screen and has no such button", async () => {
    pathname = "/student/labs/circuit"; const shell = await render({ colour: "#1F5FA8" }, header);
    expect(shell.dataset.mode).toBeUndefined(); expect(shell.querySelector("button[data-mode-switch]")).toBeNull();
  });
  it("the lesson list is an ordinary page with tabs", async () => {
    pathname = "/student/lessons"; expect((await render()).querySelector("nav[aria-label=Student]")).not.toBeNull();
  });
});

describe("the school's colour", () => {
  it("is put on the page as plain colours; a bad value gives our gold", async () => {
    expect((await render({ colour: "#1F5FA8" })).style.getPropertyValue("--st-l-school")).toBe("#1f5fa8");
    act(() => root.unmount()); host.remove();
    expect((await render({ colour: "red;}*{display:none}" })).style.getPropertyValue("--st-l-school")).toBe("#e8b84b");
  });
  const layout = async () => { const { default: StudentLayout } = await import("@/app/student/layout"); return (await StudentLayout({ children: null }) as any).props; };
  it("comes from the signed-in pupil's own school, with the remembered mode", async () => {
    m.cookie.mockReturnValue({ value: "dark" });
    expect(await layout()).toMatchObject({ colour: "#1F5FA8", initialMode: "dark" });
    expect(m.school.mock.calls[0][0].where).toEqual({ id: "school-a" });
  });
  it("a strange remembered value is light, and a failed colour read never stops the page", async () => {
    m.cookie.mockReturnValue({ value: "<script>" }); m.school.mockRejectedValue(new Error("down"));
    expect(await layout()).toMatchObject({ colour: null, initialMode: "light" });
  });
  it("someone with no school sees no school's colour and none is read", async () => {
    m.user.mockResolvedValue({ id: "u1", name: "Fatu", role: "STUDENT", schoolId: null }); m.school.mockClear();
    expect((await layout()).colour).toBeNull(); expect(m.school).not.toHaveBeenCalled();
  });
});
