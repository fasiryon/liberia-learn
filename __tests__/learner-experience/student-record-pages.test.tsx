// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useParams: () => ({ classId: "class-1" }) }));
import ReportCards from "@/app/student/report-cards/page";
import Messages from "@/app/student/messages/page";
import { WaecPracticeClient } from "@/components/waec/WaecPracticeClient";
import Discussion from "@/app/student/class/[classId]/discussion/page";
import AdaptivePractice from "@/app/student/adaptive/AdaptivePracticeClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const calls: Array<[string, string]> = [];
const answer = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { calls.push([init?.method ?? "GET", String(url)]); return new Response(JSON.stringify(body), { status: 200 }); }));
const show = async (page: React.ReactElement) => { await act(async () => { root.render(page); }); await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
beforeEach(() => { calls.length = 0; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("pupil record pages in the approved look", () => {
  it("a report card shows the saved marks and never turns a missing mark into 0", async () => {
    answer({ studentId: "s1", reportCards: [{ id: "r1", teacherComment: null, term: { name: "First Term", academicYear: { yearLabel: "2026/2027" } }, attendanceSummary: { rate: null, present: 0, absent: 0, late: 0 },
      subjectGrades: [{ subject: "MATHEMATICS", average: 84, homeworkAverage: 80, examScore: null, masteryScore: null }, { subject: "GENERAL_SCIENCE", average: null, homeworkAverage: null, examScore: null, masteryScore: null }] }] });
    await show(<ReportCards />);
    const rows = [...host.querySelectorAll("tbody tr")].map((tr) => [...tr.children].slice(1).map((cell) => cell.textContent));
    expect(rows).toEqual([["B", "84%", "80%", "—", "—"], ["—", "—", "—", "—", "—"]]);
    expect([...host.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Subject", "Final", "Assignments Avg", "Homework", "Exam", "Mastery"]);
    expect(host.textContent).toContain("Not recorded");
  });

  it("a pupil can take back a message without a mouse, and only after saying yes", async () => {
    const message = (id: string, senderRole: string) => ({ id, body: `words ${id}`, senderRole, fromUserId: senderRole, createdAt: new Date().toISOString(), read: true, deletedBySender: false, attachmentUrl: null, attachmentName: null, attachmentType: null });
    const messages = [message("m1", "TEACHER"), message("m2", "STUDENT")];
    answer({ threads: [{ threadKey: "t1", otherId: "t1", otherName: "Teacher A", unreadCount: 0, nextCursor: null, messages, lastMessage: messages[1] }], teachers: [] });
    await show(<Messages />);
    expect([...host.querySelectorAll("button")].filter((b) => b.textContent === "Take back")).toHaveLength(1);
    await act(async () => button("Take back").click());
    expect(calls.some(([method]) => method === "DELETE")).toBe(false);
    await act(async () => button("Yes, take it back").click());
    expect(calls).toContainEqual(["DELETE", "/api/student/messages/m2"]);
  });

  it("WAEC practice keeps the pupil's answers when sending them fails", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return new Response(JSON.stringify({ subjectId: "x", subjectName: "Mathematics", questions: [{ id: "q1", topicId: "t", topicName: "Numbers", prompt: "2 + 2?", options: ["3", "4"] }] }));
      sent.push(JSON.parse(String(init.body)));
      if (sent.length === 1) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ score: 100, correct: 1, total: 1, topics: [], review: [] }));
    }));
    await show(<WaecPracticeClient slug="mathematics" subjectName="Mathematics" />);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "B4")!.click());
    await act(async () => button("Finish (1 of 1 answered)").click());
    expect(host.querySelector("[role=alert]")!.textContent).toContain("still here");
    await act(async () => button("Finish (1 of 1 answered)").click());
    expect(sent).toEqual([{ answers: [{ id: "q1", chosen: 1 }] }, { answers: [{ id: "q1", chosen: 1 }] }]);
    expect(host.textContent).toContain("100%");
  });

  // Chrome says "Failed to fetch"; Firefox and Safari use other words. The pupil must never read either.
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])("extra practice says the answers were not sent, and sends them on the next tap (%s)", async (words) => {
    let tries = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/submit") && ++tries === 1) throw new TypeError(words);
      return new Response(JSON.stringify(url.endsWith("/gaps") ? { gaps: [{ strand: "Fractions", subject: "MATHEMATICS", grade: 4, averageScore: 0.3, attemptCount: 1, lastAttemptAt: "2026-12-01" }] }
        : url.endsWith("/practice") ? { practice: { strand: "Fractions", difficultyTier: "remedial", practiceSetId: "p", generatedAt: "", questions: [{ id: "q", prompt: "Which is one half?", options: ["1/2", "2/1"], hintText: "" }] } }
        : { score: 1, passed: true, nextTier: "standard" }));
    }));
    await show(<AdaptivePractice />);
    await act(async () => button("Practise").click());
    await act(async () => button("A1/2").click());
    expect(host.querySelector("[role=alert]")!.textContent).toBe("Your answers were not sent. They are still here. Check your connection, then tap your last answer again.");
    await act(async () => button("A1/2").click());
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.textContent).toContain("You got 100%");
  });

  it("class discussion says when replies did not load, and never calls a sent reply unsent", async () => {
    const thread = { id: "t1", title: "What is a delta?", body: "", createdAt: new Date().toISOString(), pinned: false, locked: false, author: { id: "a", name: "Pupil One", role: "STUDENT" }, _count: { posts: 1 } };
    let connected = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/threads?")) return new Response(JSON.stringify([thread]));
      if (init?.method === "POST") return new Response("{}");
      if (!connected) throw new TypeError("Load failed");
      return new Response("[]");
    }));
    await show(<Discussion />);
    await act(async () => button("Read").click());
    expect(host.querySelector("[role=alert]")!.textContent).toContain("The replies did not load.");
    expect(host.textContent).not.toContain("No replies yet.");
    connected = true;
    await act(async () => button("Close").click()); await act(async () => button("Read").click());
    expect(host.querySelector("[role=alert]")).toBeNull();
    connected = false;
    const box = host.querySelector("textarea")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Where a river meets the sea."); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => button("Send reply").click());
    expect(host.querySelector("[role=alert]")!.textContent).toContain("Your reply was sent, but");
    expect(host.querySelector("textarea")!.value).toBe("");
  });

  it("extra practice shows the result in place of the last question, so it cannot be sent twice", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(["", url]); return new Response(JSON.stringify(
      url.endsWith("/gaps") ? { gaps: [{ strand: "Fractions", subject: "MATHEMATICS", grade: 4, averageScore: 0.3, attemptCount: 1, lastAttemptAt: "2026-12-01" }] }
      : url.endsWith("/practice") ? { practice: { strand: "Fractions", difficultyTier: "remedial", practiceSetId: "p", generatedAt: "", questions: [{ id: "q", prompt: "Which is one half?", options: ["1/2", "2/1"], hintText: "" }] } }
      : { score: 1, passed: true, nextTier: "standard" })); }));
    await show(<AdaptivePractice />);
    await act(async () => button("Practise").click());
    await act(async () => button("A1/2").click());
    expect(host.textContent).toContain("You got 100%");
    expect(host.textContent).not.toContain("Which is one half?");
    expect(calls.filter(([, url]) => url.endsWith("/submit"))).toHaveLength(1);
  });

  it.each(["app/student/report-cards/page.tsx", "app/student/exams/StudentExamsClient.tsx", "app/student/leaderboard/[classId]/page.tsx", "app/student/leaderboard/page.tsx", "app/student/messages/page.tsx", "app/student/textbooks/page.tsx", "components/student/StudentCertificatesClient.tsx", "app/student/offline-status/page.tsx", "app/student/discussion/page.tsx", "app/student/packs/page.tsx", "app/student/events/page.tsx", "app/student/waec/page.tsx", "app/student/waec/[subject]/page.tsx", "app/student/transcript/page.tsx", "app/student/certifications/StudentCertificationsClient.tsx", "app/student/offline-lessons/page.tsx", "app/student/portfolio/page.tsx", "app/student/change-pin/page.tsx", "app/student/placement/page.tsx", "app/student/capstone/page.tsx", "app/student/class/[classId]/discussion/page.tsx", "app/student/waec/[subject]/practice/page.tsx", "app/student/adaptive/AdaptivePracticeClient.tsx", "app/student/onboarding/page.tsx"])("%s uses the shared look and no colours of its own", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/className="home(?: pages-narrow)?"/);
    expect(source).not.toMatch(/(?:bg|text|border)-(?:red|amber|emerald|blue|cyan|white|slate)-?|--ll-yellow|ll-dashboard-shell/);
  });

  it("no pupil page or pupil document claims the Ministry's or a school's approval", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((row) => (row.isDirectory() ? files(`${dir}/${row.name}`) : [`${dir}/${row.name}`]));
    for (const file of [...files("app/student"), ...files("components/student"), ...files("lib/pdf"), ...files("app/credential")].filter((name) => /\.tsx?$/.test(name)))
      expect(readFileSync(file, "utf8"), file).not.toMatch(/(authorized|approved|adopted|endorsed|recognized) by the ministry|on behalf of the (liberia )?ministry|accepted by liberian schools|MOE logo reference|learn official transcript|— official transcript/i);
  });
});
