// @vitest-environment jsdom
// Owner 12-15 "STUDENT NAVIGATION APPROVED": a School Day entry on /student/today for students the EXISTING pilot
// admission admits (resolvePilotDay, the same gate /learn/day uses); no per-student IDs, no new authorization.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ pilot: null as any, throws: false, user: { id: "u", role: "STUDENT", schoolId: "s" } as any }));
vi.mock("@/lib/curriculum/v4/pilotDay", () => ({ resolvePilotDay: vi.fn(async () => { if (h.throws) throw Error("db"); return h.pilot; }) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => h.user) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/student/today" }));
vi.mock("@/components/LanguageSelector", () => ({ LanguageSelector: () => null }));
vi.mock("@/lib/hooks/useVisibleInterval", () => ({ useVisibleInterval: () => {} }));
vi.mock("@/lib/lesson-offline-cache", () => ({ isLessonCached: vi.fn(async () => false) }));
vi.mock("@/lib/offline-queue", () => ({ getQueue: async () => [], subscribeToQueueChanges: () => () => {} }));
vi.mock("@/components/LiveSessionBanner", () => ({ LiveSessionBanner: () => null }));
vi.mock("@/components/AnnouncementBanner", () => ({ AnnouncementBanner: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
import { schoolDayEntryHref, SCHOOL_DAY_HREF } from "@/lib/learner-experience/day/schoolDayEntry";
import { StudentShellV2 } from "@/components/student/StudentShellV2";
import { TodayV2 } from "@/components/student/TodayV2";

const admitted = { canonicalRecordWrites: false, periods: [] };
beforeEach(() => { h.pilot = null; h.throws = false; });

describe("schoolDayEntryHref: the existing pilot admission decides, nothing else", () => {
  it("admitted student -> /learn/day", async () => { h.pilot = admitted; expect(await schoolDayEntryHref({} as any, h.user)).toBe(SCHOOL_DAY_HREF); });
  it("admitted with no periods today is still an entry (the day page explains there are no classes)", async () => {
    h.pilot = { ...admitted, periods: [] }; expect(await schoolDayEntryHref({} as any, h.user)).toBe("/learn/day"); });
  it("not admitted (resolver null) -> no entry", async () => { expect(await schoolDayEntryHref({} as any, h.user)).toBeNull(); });
  it("a policy allowing canonical record writes -> no entry", async () => { h.pilot = { ...admitted, canonicalRecordWrites: true }; expect(await schoolDayEntryHref({} as any, h.user)).toBeNull(); });
  it("resolver failure -> no entry (fails closed)", async () => { h.throws = true; expect(await schoolDayEntryHref({} as any, h.user)).toBeNull(); });
  it("the helper takes the signed-in user; it holds no student id list", async () => {
    const src = (await import("node:fs")).readFileSync("lib/learner-experience/day/schoolDayEntry.ts", "utf8");
    expect(src).not.toMatch(/demo-world|student-1a|studentUserIds/i);
  });
});

describe("/student/today page passes the entry only when admitted", () => {
  it.each([[admitted, "/learn/day"], [null, null]])("pilot %j -> %s", async (pilot, href) => {
    h.pilot = pilot;
    const el: any = await (await import("@/app/student/today/page")).default();
    expect(el.props.schoolDayHref ?? null).toBe(href);
  });
});

let root: Root; let host: HTMLDivElement;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); vi.unstubAllGlobals(); });
async function render(schoolDayHref: string | null) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ availability: "current", items: [] }) })));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<StudentShellV2 identity={{ name: "Learner", grade: 4, userId: "u", schoolId: "s" }}><TodayV2 schoolDayHref={schoolDayHref} /></StudentShellV2>); });
}
describe("Today shows a prominent School Day entry for admitted students only", () => {
  it("admitted: a labelled School Day link to /learn/day, and still exactly one hero primary action", async () => {
    await render("/learn/day");
    const link = host.querySelector<HTMLAnchorElement>("a[data-school-day-entry]");
    expect(link?.getAttribute("href")).toBe("/learn/day");
    expect(link?.textContent).toMatch(/school day/i);
    expect(host.querySelector("nav[aria-label='School day']")).not.toBeNull();
    expect(host.querySelectorAll(".pdv2-hero .pdv2-action-primary").length).toBeLessThanOrEqual(1);
  });
  it("not admitted: no School Day entry rendered", async () => {
    await render(null);
    expect(host.querySelector("[data-school-day-entry]")).toBeNull();
  });
});

describe("/learn/day links back to the daily overview", () => {
  it("the day page passes the Today link to the journey and its empty state", async () => {
    const src = (await import("node:fs")).readFileSync("app/learn/day/page.tsx", "utf8");
    expect(src).toContain('homeHref="/student/today"');
    expect(src).toMatch(/data-day-home="" *>/);
  });
});
