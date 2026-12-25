// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GradingInboxPage from "@/app/teacher/assignments/grading/page";

/** The mark a teacher sees on the button is the mark that is sent. */
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const work = (id: string, extra: object) => ({
  id, assignmentId: "work", assignmentTitle: "Fractions", className: "7A", subject: "MATH", points: 20, dueAt: null, studentId: id, studentName: id,
  submittedAt: null, score: null, feedback: "", content: "My answer", aiGrade: null, aiFeedback: null, aiRationale: null, aiGradedAt: null,
  teacherApproved: false, approvedAt: null, autoReleasedAt: null, ...extra,
});
let root: Root, box: HTMLElement;
const sent: { url: string; body: any }[] = [];
const button = (text: string) => [...box.querySelectorAll("button")].filter((b) => b.textContent!.includes(text));
const click = (b: Element) => act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

beforeEach(async () => {
  sent.length = 0;
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("alert", vi.fn());
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ submissions: [work("Real", { aiGrade: 85 }), work("Placeholder", { aiGrade: 50 }), work("Old", { score: 85, teacherApproved: true })] });
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ approved: 1, approvedIds: ["Real"], waiting: 1, submission: { grade: 17, approvedAt: null } });
  }));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root.render(<GradingInboxPage />));
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("the marking page", () => {
  it("shows the suggestion as a percent and as a mark, and sends the mark shown", async () => {
    expect(box.textContent).toContain("85% = 17/20");
    await click(button("Approve 17/20")[0]);
    expect(sent).toEqual([{ url: "/api/teacher/assignments/submissions/Real/approve", body: { expectedMark: 17 } }]);
  });

  it("offers no approval for a possible placeholder, and an empty box is not 0", async () => {
    expect(button("Approve 1")).toHaveLength(1);
    const boxes = [...box.querySelectorAll<HTMLInputElement>("input[type=number]")];
    expect(boxes.map((b) => [b.value, b.max])).toEqual([["", "20"]]);
    await click(button("Save")[0]);
    expect(sent).toEqual([]);
    expect(box.textContent).toContain("from 0 to 20");
  });

  it("lists every mark before approving them together, and sends only those", async () => {
    await click(button("Approve suggested marks (1)")[0]);
    expect(vi.mocked(confirm).mock.calls[0][0]).toContain("Real: 17/20");
    expect(sent[0].body).toEqual({ assignmentId: "work", marks: { Real: 17 } });
    expect(vi.mocked(alert).mock.calls[0][0]).toContain("1 still need a mark");
  });

  it("asks for a check of an older mark above the points", async () => {
    await click(button("Graded")[0]);
    expect(box.textContent).toContain("85/20 (check this mark)");
  });
});
