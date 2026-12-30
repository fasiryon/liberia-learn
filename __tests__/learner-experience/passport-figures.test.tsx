// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import StudentPassportPage from "@/app/student/passport/page";
import { ScheduleView } from "@/components/student/classes/Schedule";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLElement;
const render = async (node: React.ReactNode) => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); await act(async () => { root.render(node); }); };
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const subject = { subject: "MATH", strandCount: 5, masteredStrandCount: 3, avgCurrentScore: 0.824, avgGrowthDelta: 0.12, dominantMasteryState: "MASTERED", openInterventionChainCount: 0, lastAssessedAt: null };
const passport = (change: Partial<typeof subject> = {}) => ({ studentId: "s", totalStrands: 5, masteredStrands: 3, overallMasteryPct: 60, avgCurrentScore: 0.71, latestActivityAt: null,
  interventionSummary: { total: 0, open: 0, inProgress: 0, closed: 0 }, subjects: [{ ...subject, ...change }], badges: [], examReadiness: null, pathwayHooks: [] });
const open = async (data: unknown) => { vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => data }))); await render(<StudentPassportPage />); };

describe("the learning passport", () => {
  // The database keeps a score from 0 to 1 (lib/mastery/compute.ts). A pupil reads a percentage.
  it("shows a stored score of 0.824 as 82%", async () => {
    await open(passport());
    expect(host.textContent).toContain("Average 82%"); expect(host.textContent).toContain("71%"); expect(host.textContent).not.toMatch(/0\.[78]/);
  });
  it.each([[0.12, "Higher than when you started"], [-0.2, "Lower than when you started"], [0.004, "About the same as when you started"]])("says a change of %s in words", async (avgGrowthDelta, words) => {
    await open(passport({ avgGrowthDelta })); expect(host.textContent).toContain(words); expect(host.textContent).not.toContain("Change");
  });
});

describe("the week on a phone", () => {
  const day = (date: string, isToday: boolean) => ({ date, dayName: isToday ? "Friday" : "Monday", isToday, periods: [], otherWork: [] });
  const model = (days: unknown[]) => ({ schemaVersion: "student-schedule/1", availability: "current", timeZone: "Africa/Monrovia", today: "2026-10-09", enrolled: true, timetableConfigured: true, truncated: false, days }) as never;
  it("has one step from the top to today, when other days come first", async () => {
    await render(<ScheduleView view="week" model={model([day("2026-10-05", false), day("2026-10-09", true)])} />);
    const link = [...host.querySelectorAll("a")].find((a) => a.textContent === "Go to today")!;
    expect(host.querySelector(link.getAttribute("href")!)?.textContent).toContain("Today");
  });
  it("offers no such step when today is first", async () => {
    await render(<ScheduleView view="week" model={model([day("2026-10-09", true)])} />); expect(host.textContent).not.toContain("Go to today");
  });
});
