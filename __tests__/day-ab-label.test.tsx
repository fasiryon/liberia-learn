// @vitest-environment jsdom
/**
 * A/B day label (D1 §9 + D-7, Atlas design PASS; T1 owns the day-UI label, T2 owns the loader).
 *
 * Loader contract (T2, 2026-11-06): the resolved pilot day carries `dayType: "A" | "B" | "NONE"` and
 * `rotationId: string | null`. The UI uses those fields only and NEVER infers A/B from the weekday or date.
 *  - "A"/"B": the day header shows "Day A"/"Day B" (data-day-type), with the rotation id as data only (not shown);
 *  - "NONE", missing, or any other value (lower case, "C", non-string): no label (traditional schedule, fails closed).
 * Display only: nothing is sent or recorded.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { SchoolDayJourney } from "@/components/experience/day/SchoolDayJourney";
import { schoolDayFromPilot } from "@/lib/learner-experience/day/pilotSchoolDay";
import type { PilotDay } from "@/lib/curriculum/v4/pilotDay";

const pilotOn = (date: string, rotation: Record<string, unknown>): PilotDay => ({
  date, status: "PILOT_ONLY", canonicalRecordWrites: false,
  periods: [{ timetableId: "t1", classId: "c1", subject: "MATH", periodLabel: "A-B1", startTime: "08:00", endTime: "09:30",
    status: "ADMITTED" as const, selection: "factory@synthetic@lesson-1", packageHash: "a".repeat(64), href: "/learn/preview/lesson-1" }],
  ...rotation,
} as PilotDay);

async function render(pilot: PilotDay) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { day, lessons } = schoolDayFromPilot(pilot, null);
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<SchoolDayJourney day={day} lessons={lessons} attendance={{ status: "NOT_RECORDED", note: "" } as never} clockAt="08:10" />));
  const label = host.querySelector<HTMLElement>("[data-day-type]");
  return { day, host, label, dispose: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe("A/B day label from the loader's dayType", () => {
  it.each([["A", "Day A"], ["B", "Day B"]])("dayType %s shows '%s' with the rotation id as data only", async (dayType, text) => {
    const r = await render(pilotOn("2026-11-09", { dayType, rotationId: "g4-rotation-2026-t1" }));
    try {
      expect(r.day.rotation).toEqual({ dayType, rotationId: "g4-rotation-2026-t1" });
      expect(r.label?.getAttribute("data-day-type")).toBe(dayType);
      expect(r.label?.textContent?.trim()).toBe(text);
      expect(r.label?.getAttribute("data-rotation-id")).toBe("g4-rotation-2026-t1");
      expect(r.host.textContent).not.toContain("g4-rotation-2026-t1");
    } finally { await r.dispose(); }
  });

  it.each([
    ["NONE", { dayType: "NONE", rotationId: null }],
    ["missing (loader not yet delivering)", {}],
    ["lower case", { dayType: "a", rotationId: "r" }],
    ["unknown letter", { dayType: "C", rotationId: "r" }],
    ["non-string", { dayType: 1, rotationId: "r" }],
  ])("%s: no label, no rotation", async (_l, rotation) => {
    const r = await render(pilotOn("2026-11-09", rotation));
    try {
      expect(r.day.rotation ?? null).toBeNull();
      expect(r.label).toBeNull();
      expect(r.host.textContent).not.toMatch(/\bDay [AB]\b/);
    } finally { await r.dispose(); }
  });

  it("never infers from the weekday: the same weekday gives A, B or nothing purely from dayType", async () => {
    // 2026-11-09 and 2026-11-16 are both Mondays (W1 starts A, W2 starts B in the founder's ABABA/BABAB rotation).
    for (const [date, dayType, expected] of [["2026-11-09", "A", "A"], ["2026-11-16", "B", "B"], ["2026-11-23", "NONE", null]] as const) {
      const r = await render(pilotOn(date, { dayType, rotationId: dayType === "NONE" ? null : "rot" }));
      try { expect(r.label?.getAttribute("data-day-type") ?? null).toBe(expected); } finally { await r.dispose(); }
    }
  });

  it("a missing or malformed rotationId still shows the A/B label (it is data only)", async () => {
    const r = await render(pilotOn("2026-11-10", { dayType: "B", rotationId: 42 }));
    try {
      expect(r.day.rotation).toEqual({ dayType: "B", rotationId: null });
      expect(r.label?.textContent?.trim()).toBe("Day B");
      expect(r.label?.hasAttribute("data-rotation-id")).toBe(false);
    } finally { await r.dispose(); }
  });
});
