// @vitest-environment jsdom
// One menu for teachers and one for administrators, in the frame shared with pupils.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
let pathname = "/teacher/dashboard";
const m = vi.hoisted(() => ({ user: vi.fn(), school: vi.fn(), redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }) }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname, redirect: m.redirect }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth", () => ({ getOptionalUser: m.user }));
vi.mock("@/lib/auth/admittedSession", () => ({ enforceAdmittedSession: () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { school: { findUnique: m.school }, user: { findUnique: async () => ({ tourCompletedAt: new Date() }) }, teacherProfile: { findUnique: async () => ({ isOnboarded: true }) } } }));
vi.mock("@/components/rag/GlobalAssistantMount", () => ({ default: () => null }));
vi.mock("@/components/tours/TourMount", () => ({ AdminTourMount: () => null, TeacherTourMount: () => null }));
import { StaffShell } from "@/components/staff/StaffShell";
import { DashboardTopBar } from "@/components/DashboardTopBar";
import PlatformOnly from "@/components/staff/PlatformOnly";
import AdminLayout from "@/app/admin/layout";
import TeacherLayout from "@/app/teacher/layout";
import { activeStaffTab, FORWARDED, isPlatformPath, PLATFORM_LINKS, STAFF_TABS, type StaffRole } from "@/lib/staff/staffNavigation";
import { stepsForRole } from "@/lib/tours/roleTours";

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? pages(`${dir}/${entry.name}`) : entry.name === "page.tsx" ? [dir.slice("app".length)] : []);
}
const hrefs = (role: StaffRole) => STAFF_TABS[role].flatMap((tab) => [tab.href, ...tab.links.map(([, href]) => href)]);

let root: Root, host: HTMLDivElement;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  pathname = "/teacher/dashboard"; vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => [] }));
  m.user.mockResolvedValue({ id: "u1", name: "Mary Pewee", role: "ADMIN", schoolId: "school-a", isPlatformAdmin: false }); m.school.mockResolvedValue({ name: "Demo School", primaryHex: "#1F5FA8" });
});
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); vi.unstubAllGlobals(); });
async function show(element: React.ReactElement) {
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
  await act(async () => root.render(element)); return host.querySelector<HTMLElement>(".staff-shell")!;
}
const shell = (role: StaffRole, props: Record<string, unknown> = {}) => show(<StaffShell role={role} name="Mary Pewee" schoolName="Demo School" platform={false} {...props}><p>page</p></StaffShell>);
const tabs = (el: HTMLElement) => [...el.querySelectorAll(".pdv2-nav > ul > li > a")].map((a) => a.textContent);
const linked = (el: HTMLElement) => [...el.querySelectorAll(".staff-links a")].map((a) => a.getAttribute("href"));

describe("the tabs", () => {
  it.each<[StaffRole, string[]]>([["teacher", ["Home", "Schedule", "Classes", "Marking", "Lessons", "Reports", "Help"]], ["admin", ["Home", "People", "Classes", "Timetable", "Messages", "Reports", "Settings"]]])("for a %s are the ones the owner approved", async (role, names) => {
    pathname = STAFF_TABS[role][5].href; const el = await shell(role);
    expect(tabs(el)).toEqual(names);
    expect(el.querySelector(".pdv2-nav > ul > li > a[aria-current=page]")?.textContent).toBe("Reports");
    expect([...el.querySelectorAll(".pdv2-nav-more a")].map((a) => a.textContent)).toEqual(names.slice(4));
  });
  it.each<[StaffRole, string, string]>([["teacher", "/teacher/lesson/L1", "LESSONS"], ["teacher", "/teacher/lessons/L1/edit", "LESSONS"], ["teacher", "/teacher/class/c1/students", "CLASSES"], ["teacher", "/teacher/student/s1", "CLASSES"], ["teacher", "/teacher/homework/h1", "MARKING"], ["teacher", "/teacher/analytics/assessment/a1", "REPORTS"], ["teacher", "/teacher/training/m1", "HELP"], ["admin", "/admin/students/s1", "PEOPLE"], ["admin", "/admin/curriculum/L1/review", "CLASSES"], ["admin", "/admin/curriculum/units", "SETTINGS"], ["admin", "/admin/schools/s1", "SETTINGS"], ["admin", "/admin/school-branding", "SETTINGS"], ["admin", "/admin", "HOME"]])("a %s at %s is in %s", (role, path, id) => expect(activeStaffTab(role, path)).toBe(id));
});

describe("every page that existed keeps a way in", () => {
  it.each<[StaffRole, string, readonly string[]]>([["teacher", "app/teacher", []], ["admin", "app/admin", PLATFORM_LINKS.map(([, href]) => href)]])("for a %s", (role, dir, extra) => {
    const known = new Set([...hrefs(role), ...extra, ...FORWARDED]);
    // A page about one thing (a pupil, a lesson) is opened from its list; Operations has its own index.
    const missing = pages(dir).filter((path) => !path.includes("[") && !path.startsWith("/admin/ops/") && !known.has(path) && path !== "/teacher/textbooks/preview");
    expect(missing).toEqual([]);
  });
  it("and no link leads nowhere, or stands in two places", () => {
    for (const role of ["teacher", "admin"] as const) expect(new Set(hrefs(role)).size).toBe(hrefs(role).length);
    const all = [...hrefs("teacher"), ...hrefs("admin"), ...PLATFORM_LINKS.map(([, href]) => href)];
    expect(all.filter((href) => !existsSync(`app${href}/page.tsx`))).toEqual([]);
  });
  it("the old menus are gone", () => {
    for (const file of ["components/admin/AdminNav.tsx", "components/admin/AdminSidebar.tsx", "components/teacher/TeacherNav.tsx"]) expect(existsSync(file)).toBe(false);
  });
  it("the administrator tour points at tabs that are there", async () => {
    pathname = "/admin"; const el = await shell("admin");
    for (const step of stepsForRole("admin")) expect(el.querySelectorAll(step.selector), step.selector).toHaveLength(1);
  });
});

describe("LiberiaLearn's own tools", () => {
  it("are not shown to a school, and are shown to a platform administrator", async () => {
    pathname = "/admin/school-settings"; const own = PLATFORM_LINKS.map(([, href]) => href);
    expect(linked(await shell("admin")).filter((href) => own.includes(href!))).toEqual([]);
    act(() => root.unmount()); host.remove();
    expect(linked(await shell("admin", { platform: true })).filter((href) => own.includes(href!))).toEqual(own);
  });
  it("are refused by the server to everybody else", async () => {
    await expect(PlatformOnly({ children: null })).rejects.toThrow("redirect /admin");
    m.user.mockResolvedValue(null); await expect(PlatformOnly({ children: null })).rejects.toThrow("redirect /admin");
    m.user.mockResolvedValue({ isPlatformAdmin: true }); await expect(PlatformOnly({ children: "x" })).resolves.toBeTruthy();
  });
  it("a school's own record stays a school page, and the waiting list does not", () => {
    expect(isPlatformPath("/admin/schools")).toBe(false); expect(isPlatformPath("/admin/schools/school-a")).toBe(false); expect(isPlatformPath("/admin/schools/pending")).toBe(true);
    expect(readFileSync("app/admin/schools/page.tsx", "utf8")).toContain('{ id: user.schoolId ?? "__no_school__" }');
  });
  it.each(PLATFORM_LINKS.map(([, href]) => href))("%s checks for a platform administrator", (href) => {
    const page = readFileSync(`app${href}/page.tsx`, "utf8");
    const parts = href.split("/").slice(1); const above = parts.map((_, i) => `app/${parts.slice(0, i + 1).join("/")}/layout.tsx`).filter(existsSync);
    expect(/!\s*\w*\??\.?isPlatformAdmin|isPlatformAdmin !== true/.test(page) || above.some((file) => readFileSync(file, "utf8").includes("PlatformOnly"))).toBe(true);
    expect(isPlatformPath(href)).toBe(true);
  });
});

describe("the frame", () => {
  it("starts light, switches and keeps the choice", async () => {
    const el = await shell("teacher"); expect(el.dataset.mode).toBe("light");
    await act(async () => el.querySelector<HTMLButtonElement>("[data-mode-switch]")!.click());
    expect(el.dataset.mode).toBe("dark"); expect(document.cookie).toContain("ll_student_mode=dark");
  });
  it("keeps one brand and one way to sign out", async () => {
    const el = await show(<StaffShell role="teacher" name="Mary Pewee" schoolName="Demo School" platform={false}><DashboardTopBar framed roleLabel="Teacher" roleBadgeBg="" roleAccent="" /></StaffShell>);
    expect(el.querySelectorAll('a[href="/signout"]')).toHaveLength(1); expect(el.textContent!.match(/LiberiaLearn/g)).toHaveLength(1);
  });
  it("leaves out a page that is switched off", async () => {
    pathname = "/teacher/help"; expect(linked(await shell("teacher", { off: ["/teacher/rag"] }))).not.toContain("/teacher/rag");
  });
  it("shows new messages from parents only", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => [{ read: false, fromRole: "guardian" }, { read: true, fromRole: "guardian" }, { read: false, fromRole: "teacher" }] }));
    pathname = "/teacher/help"; const el = await shell("teacher");
    expect(el.querySelector(".pdv2-nav-count")?.textContent).toBe("1 new"); expect(el.textContent).toContain("Messages (1 new)");
  });
  it.each([["administrator", AdminLayout], ["teacher", TeacherLayout]] as const)("takes the %s's school from the account and passes a failed read", async (_who, Layout) => {
    const frame = (await Layout({ children: null })) as React.ReactElement<any>;
    expect(m.school).toHaveBeenCalledWith({ where: { id: "school-a" }, select: { name: true, primaryHex: true } });
    expect(frame.props).toMatchObject({ colour: "#1F5FA8", schoolName: "Demo School", platform: false, initialMode: "light" });
    m.school.mockRejectedValue(new Error("down"));
    expect(((await Layout({ children: null })) as React.ReactElement<any>).props).toMatchObject({ colour: null, schoolName: null });
  });
});
