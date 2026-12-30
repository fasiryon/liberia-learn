// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonHomework } from "@/components/teacher/LessonHomework";
import HomeworkForLessonPage from "@/app/teacher/schedule/[id]/homework/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const lesson = { title: "Halves", className: "Grade 4 A", scheduledDate: "2027-01-08T00:00:00.000Z", startTime: "09:30", endTime: "10:15" };
const ready = { lesson, homework: null, refusal: null, questions: ["Shade one half.", "Write one half."], suggestedDueOn: "2027-01-11" };
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
let root: Root, box: HTMLElement; const fetcher = vi.fn();
const show = async (props: Partial<Parameters<typeof LessonHomework>[0]> = {}) => { await act(async () => root.render(<LessonHomework scheduledWorkId="sw-1" {...props} />)); };
const button = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === name)!;
const press = async (name: string) => { await act(async () => button(name).click()); };
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal("fetch", fetcher); box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("homework at the close of a lesson", () => {
  it("shows the lesson, its class time, the questions and a due day", async () => {
    fetcher.mockResolvedValueOnce(reply(ready)); await show();
    for (const part of ["Halves", "Grade 4 A", "8 Jan 2027", "09:30 - 10:15"]) expect(box.textContent).toContain(part);
    expect(box.textContent).toContain("Shade one half.");
    expect(box.querySelector("input")!.value).toBe("2027-01-11");
    expect(box.querySelector("label")!.textContent).toContain("Due day");
  });
  it("has its own page, with a way back to the schedule", async () => {
    fetcher.mockResolvedValueOnce(reply(ready)); await act(async () => root.render(<HomeworkForLessonPage params={{ id: "sw-1" }} />));
    expect(fetcher.mock.calls[0][0]).toBe("/api/teacher/schedule/sw-1/homework"); expect(box.querySelector("h1")!.textContent).toBe("Give homework");
    expect(box.querySelector("a")!.getAttribute("href")).toBe("/teacher/schedule");
  });
  it("sends only the due day, once, and links to the homework", async () => {
    fetcher.mockResolvedValueOnce(reply(ready)); await show();
    let done!: (value: unknown) => void; fetcher.mockReturnValueOnce(new Promise((resolve) => { done = resolve; }));
    await press("Give homework"); expect(button("Saving...").disabled).toBe(true);
    await act(async () => done(reply({ homework: { id: "hw-1", title: "Homework: Halves", dueAt: "2027-01-11T23:59:59.000Z" }, already: false }, 201)));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]).toEqual(["/api/teacher/schedule/sw-1/homework", expect.objectContaining({ method: "POST", body: JSON.stringify({ dueOn: "2027-01-11" }) })]);
    expect(box.querySelector("a")!.getAttribute("href")).toBe("/teacher/homework/hw-1");
    expect(box.textContent).toContain("11 Jan 2027"); expect(button("Give homework")).toBeUndefined();
  });
  it("shows homework that was given before", async () => {
    fetcher.mockResolvedValueOnce(reply({ ...ready, homework: { id: "hw-9", title: "Homework: Halves", dueAt: null } })); await show();
    expect(box.querySelector("a")!.getAttribute("href")).toBe("/teacher/homework/hw-9"); expect(button("Give homework")).toBeUndefined();
  });
  it("says that a linked lab has a new version, and puts it on the lesson", async () => {
    const outdatedLabs = [{ labId: "lab-1", title: "Control room" }];
    fetcher.mockResolvedValueOnce(reply({ ...ready, questions: [], refusal: "This lesson has no homework questions that can be given.", outdatedLabs })); await show();
    expect(box.textContent).toContain("The lab \"Control room\" has a new version"); expect(box.textContent).toContain("Work they did in the old version is kept.");
    fetcher.mockResolvedValueOnce(reply({ ok: true, sessionCount: 1 })).mockResolvedValueOnce(reply({ ...ready, outdatedLabs: [] })); await press("Use the new version");
    expect(fetcher.mock.calls[1]).toEqual(["/api/teacher/schedule/sw-1/lab", expect.objectContaining({ method: "POST", body: JSON.stringify({ labId: "lab-1" }) })]);
    expect(button("Use the new version")).toBeUndefined(); expect(box.textContent).toContain("Shade one half.");
  });
  it("says why a lesson cannot give homework, with no button", async () => {
    fetcher.mockResolvedValueOnce(reply({ ...ready, questions: [], refusal: "This lesson has no homework questions that can be given." })); await show();
    expect(box.textContent).toContain("This lesson has no homework questions that can be given."); expect(button("Give homework")).toBeUndefined();
  });
  it("keeps the form and says what went wrong when saving fails", async () => {
    fetcher.mockResolvedValueOnce(reply(ready)); await show();
    fetcher.mockResolvedValueOnce(reply({ error: "Choose a real due date." }, 422)); await press("Give homework");
    expect(box.querySelector("[role=alert]")!.textContent).toBe("Choose a real due date."); expect(button("Give homework").disabled).toBe(false);
    fetcher.mockRejectedValueOnce(new Error("offline")); await press("Give homework");
    expect(box.querySelector("[role=alert]")!.textContent).toBe("No connection. The homework was not confirmed. Try again.");
  });
  it("can be tried again when it cannot load", async () => {
    fetcher.mockRejectedValueOnce(new Error("offline")); await show();
    expect(box.querySelector("[role=alert]")).not.toBeNull();
    fetcher.mockResolvedValueOnce(reply(ready)); await press("Try again"); expect(box.textContent).toContain("Shade one half.");
  });
});
