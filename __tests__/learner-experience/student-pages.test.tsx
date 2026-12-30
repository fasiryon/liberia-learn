// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StudentProgressDashboard from "@/components/student/StudentProgressDashboard";
import { StudentHelp } from "@/components/student/StudentHelp";
import { LabPicture } from "@/components/student/LabPicture";
import { activeDestination } from "@/lib/learner-experience/studentNavigation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const progress = { subjectProgress: [{ subject: "MATH", label: "MATH", completedLessons: 4, totalLessons: 8 }, { subject: "ENGLISH", label: "ENGLISH", completedLessons: 0, totalLessons: 6 }] };
const work = (subject: string, score: number | null) => ({ subject, submission: { score } });
async function show(answers: { progress?: unknown; work?: unknown }) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url === "/api/student/progress" ? answers.progress : url === "/api/student/assignments" ? answers.work : { records: [] };
    return { ok: body !== undefined, json: async () => body ?? { error: "Unavailable." } };
  }));
  await act(async () => { root.render(<StudentProgressDashboard />); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
const row = (subject: string) => host.querySelector(`[data-subject=${subject}]`)?.textContent ?? "";

describe("My progress", () => {
  it("keeps finished and marked apart; a mark of 0 counts, and waiting work does not", async () => {
    await show({ progress, work: { assignments: [work("MATH", 0), work("ENGLISH", null), { subject: "ENGLISH", submission: null }], homework: [work("MATH", 7), work("CIVICS", 5)] } });
    expect(row("MATH")).toContain("4 of 8 lessons finished"); expect(row("MATH")).toContain("Your teacher has marked 2 pieces of work");
    expect(row("ENGLISH")).toContain("Nothing marked yet");
    expect(row("CIVICS")).toContain("No lessons set yet"); expect(row("CIVICS")).toContain("marked 1 piece of work");
  });
  it("says marked work is not known when it cannot be read", async () => {
    await show({ progress });
    expect(row("MATH")).toContain("Marked work is not known right now"); expect(host.textContent).not.toContain("Nothing marked yet");
  });
  it("shows no percentage for a subject without answers, and one for a subject with answers", async () => {
    const row = (subject: string, masteryPercent: number, evidenceCount: number) => ({ subject, label: subject, masteryPercent, evidenceCount, latestScorePercent: null, weakConcepts: [] });
    await show({ progress: { ...progress, learningIntelligence: { masteryBySubject: [row("CIVICS", 0, 0), row("MATH", 44, 4), row("ENGLISH", 0, 1)], weaknesses: [], nextActions: [] } } });
    const facts = [...host.querySelectorAll("[aria-labelledby=progress-skills] dl > div")].map((el) => [el.querySelector("dt")!.firstChild!.textContent, el.querySelector("dd")!.textContent]);
    expect(facts).toEqual([["CIVICS", "No answers yet"], ["MATH", "44%"], ["ENGLISH", "0%"]]);
  });
  it("shows no numbers when progress cannot be read, and keeps the records", async () => {
    await show({ work: { assignments: [] } });
    expect(host.textContent).toContain("This does not mean you have no progress."); expect(host.querySelector("[data-subject]")).toBeNull(); expect(host.querySelector("dd")).toBeNull();
    expect(host.querySelector("a[href='/student/report-cards']")).not.toBeNull();
  });
});

describe("Help", () => {
  it("offers the tutor only when it is on", () => {
    expect(renderToStaticMarkup(<StudentHelp tutor />)).toContain('href="/student/ai-tutor"');
    const off = renderToStaticMarkup(<StudentHelp tutor={false} />);
    expect(off).not.toContain("/student/ai-tutor"); expect(off).toContain("Ask your teacher."); expect(off).toContain('href="/student/messages"');
  });
  it("is one tab with the tutor", () => { expect(activeDestination("/student/help")).toBe("HELP"); expect(activeDestination("/student/ai-tutor")).toBe("HELP"); });
});

it("a lab without its own drawing gets its subject's, hidden from screen readers", () => {
  const picture = renderToStaticMarkup(<LabPicture labId="constructor" subject="SCIENCE" />);
  expect(picture).toContain('data-picture="subject"'); expect(picture).toContain('aria-hidden="true"');
});
