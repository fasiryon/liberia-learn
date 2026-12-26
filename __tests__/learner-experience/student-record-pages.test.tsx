// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportCards from "@/app/student/report-cards/page";
import Messages from "@/app/student/messages/page";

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

  it.each(["app/student/report-cards/page.tsx", "app/student/exams/StudentExamsClient.tsx", "app/student/leaderboard/[classId]/page.tsx", "app/student/leaderboard/page.tsx", "app/student/messages/page.tsx", "app/student/textbooks/page.tsx", "components/student/StudentCertificatesClient.tsx", "app/student/offline-status/page.tsx", "app/student/discussion/page.tsx", "app/student/packs/page.tsx", "app/student/events/page.tsx", "app/student/waec/page.tsx", "app/student/waec/[subject]/page.tsx", "app/student/transcript/page.tsx", "app/student/certifications/StudentCertificationsClient.tsx", "app/student/offline-lessons/page.tsx", "app/student/portfolio/page.tsx", "app/student/change-pin/page.tsx", "app/student/placement/page.tsx", "app/student/capstone/page.tsx"])("%s uses the shared look and no colours of its own", (file) => {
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
