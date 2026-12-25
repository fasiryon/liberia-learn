// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarkingPage from "@/app/teacher/assignments/grading/page";
import type { MarkingRow } from "@/lib/teacher/marking";

/** The teacher gives the mark. The software only suggests. */
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const row = (id: string, extra: Partial<MarkingRow> = {}): MarkingRow => ({
  key: `assignment:${id}`, kind: "assignment", id, workId: "work", title: "Fractions", classId: "c-1", className: "Grade 7", subject: "MATH", pupil: id, handedInAt: "2027-01-12T09:00:00.000Z", late: false,
  href: null, instructions: "Show your steps.", answers: [{ question: null, answer: `Answer of ${id}` }], unreadable: false, points: 20, mark: null, comment: "", saved: { score: null }, suggestion: null, ...extra,
});
const idea = (percent: number, mark: number | null) => ({ percent, mark, reason: "Clear steps", comment: "Well done" });
const homework = row("Hawa", { key: "homework:h-1", kind: "homework", id: "h-1", workId: "hw", title: "Halves", points: 100, saved: { score: null, revision: null }, href: "/teacher/homework/hw", answers: [{ question: "Half of 24?", answer: "" }] });

let root: Root, box: HTMLElement, work: MarkingRow[], reply: () => Response | Promise<Response>;
const sent: { url: string; body: any }[] = [];
const button = (text: string) => [...box.querySelectorAll("button")].filter((b) => b.textContent!.includes(text));
const click = (b: Element) => act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const mark = () => box.querySelector<HTMLInputElement>("input[type=number]")!;
const type = (field: Element, value: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
const save = () => act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const heading = () => box.querySelector("#work-open")?.textContent;
const start = async (rows: MarkingRow[], more = false) => {
  work = rows;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ work, more });
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return reply();
  }));
  await act(async () => root.render(<MarkingPage />));
};
beforeEach(() => { sent.length = 0; reply = () => Response.json({ ok: true }); box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("the mark box", () => {
  it("starts empty even with a suggestion, and an empty box is never 0", async () => {
    await start([row("Real", { suggestion: idea(85, 17) })]);
    expect(box.textContent).toContain("The computer suggests 17 out of 20 (85%)");
    expect(mark().value).toBe("");
    await save();
    expect(sent).toEqual([]);
    expect(box.querySelector("[role=alert]")!.textContent).not.toBe(undefined);
    expect(box.textContent).toContain("Type a mark first.");
  });

  it("takes the suggestion only when the teacher chooses it, and sends the mark they see", async () => {
    await start([row("Real", { suggestion: idea(85, 17) })]);
    await click(button("Use this mark")[0]);
    expect([mark().value, box.querySelector("textarea")!.value]).toEqual(["17", ""]);
    await save();
    expect(sent).toEqual([{ url: "/api/teacher/assignments/submissions/Real/grade", body: { grade: 17, feedback: "", expectedScore: null, seenTurnedInAt: "2027-01-12T09:00:00.000Z" } }]);
  });

  it("offers no mark for a possible placeholder", async () => {
    await start([row("Placeholder", { suggestion: idea(50, null) })]);
    expect(box.textContent).toContain("The computer suggests no mark for this work");
    expect(button("Use this mark")).toEqual([]);
  });

  it("refuses more than the work is worth", async () => {
    await start([row("Real")]);
    await type(mark(), "21"); await save();
    expect(sent).toEqual([]);
    expect(box.textContent).toContain("from 0 to 20");
  });
});

describe("saving", () => {
  it("saves and opens the next pupil", async () => {
    await start([row("First"), row("Second"), row("Third")]);
    await click(button("Second")[0]);
    await type(mark(), "12"); await save();
    expect(heading()).toBe("Third");
    expect(document.activeElement?.id).toBe("work-open");
    expect(box.textContent).toContain("Saved: Second, 12 out of 20.");
    expect(box.textContent).toContain("2 pieces of work from 1 class");
    expect(mark().value).toBe("");
  });

  it("marks homework through its own route, with the version the page showed", async () => {
    await start([homework]);
    expect(box.textContent).toContain("Half of 24?No answer");
    await type(mark(), "82.5"); await type(box.querySelector("textarea")!, " Check b "); await save();
    expect(sent).toEqual([{ url: "/api/homework/grade", body: { submissionId: "h-1", teacherScore: 82.5, teacherNotes: "Check b", expectedTeacherScore: null, expectedRevision: null, seenTurnedInAt: "2027-01-12T09:00:00.000Z" } }]);
    expect(box.textContent).toContain("Nothing to mark");
  });

  it.each([
    ["no connection", () => Promise.reject(new Error("offline")), "Your words are still here"],
    ["a mark changed meanwhile", () => Response.json({ code: "MARK_CHANGED" }, { status: 409 }), "This mark changed after you opened the page"],
  ])("keeps the words after %s", async (_name, answer, words) => {
    await start([row("First"), row("Second")]); reply = answer as typeof reply;
    await type(mark(), "12"); await type(box.querySelector("textarea")!, "Try again"); await save();
    expect(box.textContent).toContain(words);
    await click(button("Second")[0]); await click(button("First")[0]);
    expect([heading(), mark().value, box.querySelector("textarea")!.value]).toEqual(["First", "12", "Try again"]);
  });
});

describe("suggestions for several pupils", () => {
  it("lists each mark and comment first, and sends only those", async () => {
    await start([row("One", { suggestion: idea(85, 17) }), row("Two", { suggestion: idea(70, 14) }), row("Placeholder", { suggestion: idea(50, null) }), homework]);
    const list = box.querySelector(".marking-together")!;
    expect(list.textContent).toContain("One: 17 out of 20Well done"); expect(list.textContent).not.toContain("Placeholder");
    reply = () => Response.json({ ok: true, approved: 1, approvedIds: ["One"], waiting: 0, changed: 1 });
    await click(button("Save these 2 marks")[0]);
    expect(sent).toEqual([{ url: "/api/teacher/assignments/bulk-approve", body: { assignmentId: "work", marks: { One: 17, Two: 14 }, seenTurnedInAt: { One: "2027-01-12T09:00:00.000Z", Two: "2027-01-12T09:00:00.000Z" } } }]);
    expect(box.textContent).toContain("1 mark is saved. 1 had changed, so nothing was saved there.");
  });
});

describe("what the page says", () => {
  it("does not call unreadable answers empty", async () => {
    await start([{ ...homework, unreadable: true }]);
    expect(box.textContent).toContain("They are not lost"); expect(box.textContent).not.toContain("No answer");
  });

  it("says when there is nothing, and when there is more", async () => {
    await start([]); expect(box.textContent).toContain("Nothing to mark"); expect(box.querySelector("form")).toBeNull();
    await act(async () => root.unmount()); root = createRoot(box);
    await start([row("First")], true); expect(box.textContent).toContain("There is more.");
  });

  it("does not say nothing is waiting when the list could not load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await act(async () => root.render(<MarkingPage />));
    expect(box.textContent).toContain("The work could not load."); expect(box.textContent).not.toContain("Nothing to mark");
  });

  it("every box has a name, and marked work shows the teacher's own mark", async () => {
    await start([row("Old", { mark: 15, comment: "Good", saved: { score: 15 } })]);
    await click(button("Marked")[0]);
    expect(box.textContent).toContain("15 out of 20"); expect(mark().value).toBe("15");
    expect([...box.querySelectorAll<HTMLInputElement>("input,select,textarea")].filter((field) => !field.labels?.length)).toEqual([]);
  });
});
