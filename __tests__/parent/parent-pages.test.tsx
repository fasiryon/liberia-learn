// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParentAttendance } from "@/components/parent/ParentAttendance";
import { ParentHome } from "@/components/parent/ParentHome";
import { ParentMessages } from "@/components/parent/ParentMessages";
import { ParentSchoolwork } from "@/components/parent/ParentSchoolwork";
import { ParentShell } from "@/components/parent/ParentShell";
import { activeParentTab, PARENT_TABS } from "@/lib/guardian/parentNavigation";

const at = vi.hoisted(() => ({ path: "/guardian/dashboard", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useRouter: () => ({ refresh: at.refresh, push: vi.fn() }) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const child = { id: "s1", userId: "u1", schoolId: "x", name: "Finda Pewu", first: "Finda", grade: 7, school: "A School" }, brother = { ...child, id: "s2", name: "Boima Pewu", first: "Boima" };
const home = { today: "2026-12-07", week: [], lessons: [], work: { toDo: [], marked: [], waiting: 0 }, away: [], messages: [] };
const teacher = { id: "t1", name: "Ms K", classIds: ["c1"], subjects: ["MATH"] };
let root: Root, box: HTMLElement, ok: boolean, sent: any[];
const draw = (node: ReactNode) => act(async () => root.render(node));
const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find((row) => row.textContent === name)!.click());
const area = () => box.querySelector("textarea")!;
const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), value); area().dispatchEvent(new Event("input", { bubbles: true })); });
beforeEach(() => { ok = true; sent = []; at.path = "/guardian/dashboard"; at.refresh.mockReset(); box = document.body.appendChild(document.createElement("div")); root = createRoot(box);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { if (init?.method) { sent.push([url, init.method, init.body && JSON.parse(String(init.body))]); return new Response("{}", { status: ok ? 200 : 500 }); } return new Response(JSON.stringify([{ messageId: "m1", guardianId: "g", teacherId: "t1", studentId: "s1", guardianName: "G", teacherName: "Ms K", studentName: "Finda", subject: "MATH", fromRole: "teacher", fromName: "Ms K", body: "Hello", sentAt: "2026-12-07T08:00:00Z", read: false }])); }); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("Home", () => {
  it("does not call a child away when attendance is not taken", async () => { await draw(<ParentHome family={[child]} child={child} home={home} />); expect(box.textContent).toContain("Attendance is not taken yet"); expect(box.textContent).toContain("Nothing needs you today."); expect(box.textContent).not.toMatch(/away|Talk about it tonight|Your children/); });
  it("offers a way to tell the school, and does not once it is told", async () => {
    const away = { ...home, week: [{ date: home.today, state: "AWAY" as const, classId: "c1" }] };
    await draw(<ParentHome family={[child]} child={child} home={{ ...away, away: [{ date: home.today, classId: "c1" }] }} />); expect(box.querySelector(".home-next a")!.getAttribute("href")).toBe("/guardian/attendance");
    await draw(<ParentHome family={[child]} child={child} home={away} />); expect(box.querySelector(".home-next a")!.getAttribute("href")).toBe("/guardian/schoolwork");
  });
  it("never says nothing is needed when something could not load", async () => { await draw(<ParentHome family={[child]} child={child} home={{ ...home, week: null, work: null, away: null }} />); expect(box.textContent).toContain("Today's attendance could not load"); expect(box.textContent).toContain("may be missing"); expect(box.textContent).not.toContain("Nothing needs you"); });
  it("remembers the chosen child", async () => { await draw(<ParentHome family={[child, brother]} child={child} home={home} />); expect(box.querySelector("[aria-pressed=true]")!.textContent).toContain("Finda"); await act(async () => (box.querySelector("[aria-pressed=false]") as HTMLElement).click()); expect(at.refresh).toHaveBeenCalled(); });
});

it("Schoolwork says so when there is not enough work or a mark cannot be right", async () => {
  await draw(<ParentSchoolwork family={[child]} child={child} now={new Date("2026-12-07T12:00:00Z")} subjects={[{ subject: "MATH", state: null }]} work={{ toDo: [{ key: "a", title: "Measure", subject: "MATH", dueAt: "2026-12-08T00:00:00Z", late: false }], waiting: 1, marked: [{ key: "b", title: "Old", subject: "MATH", mark: 85, points: 20, words: null, at: "" }] }} />);
  for (const words of ["due tomorrow", "Not enough work yet to say", "Ask the teacher about this mark", "1 piece of work is handed in"]) expect(box.textContent).toContain(words); expect(box.textContent).not.toContain("85 out of 20");
});

describe("telling the school", () => {
  const show = () => draw(<ParentAttendance family={[child]} child={child} month="2026-12" older="2026-11" newer={null} days={[]} away={[{ date: "2026-12-03", classId: "c1" }]} teachers={[{ ...teacher, id: "t0", name: "Mr A", classIds: [] }, teacher]} canWrite />);
  it("sends an ordinary message to the teacher who marked the day", async () => { await show(); await press("Sick"); await press("Send to the teacher"); expect(sent).toEqual([["/api/guardian/messages", "POST", { studentId: "s1", teacherId: "t1", body: "Finda was away on Thursday 3 December. They were sick." }]]); expect(box.textContent).toContain("The message is sent to Ms K."); });
  it("keeps the words when it fails", async () => { ok = false; await show(); await press("Something else"); await type("We travelled."); await press("Send to the teacher"); expect(area().value).toBe("We travelled."); expect(box.textContent).toContain("was not sent. Your words are still here."); });
});

describe("Messages", () => {
  const family = [{ id: "s1", name: "Finda", teachers: [teacher] }];
  it("marks a message read only when it is opened", async () => { await draw(<ParentMessages family={family} child="s1" />); expect(box.textContent).toContain("1 new"); expect(sent).toEqual([]); await press("Open"); expect(sent[0].slice(0, 2)).toEqual(["/api/guardian/messages/m1/read", "PATCH"]); });
  it("keeps the words when a message fails to send", async () => { ok = false; await draw(<ParentMessages family={family} child="s1" />); await press("Open"); await type("Thank you"); await press("Send"); expect(area().value).toBe("Thank you"); expect(box.textContent).toContain("Your words are still here."); });
  it("shows an earlier talk but no box when the teacher has changed", async () => { await draw(<ParentMessages family={[{ ...family[0], teachers: [] }]} child="s1" />); await press("Open"); expect(box.textContent).toContain("Hello"); expect(box.querySelector("textarea")).toBeNull(); });
});

describe("the frame", () => {
  it("lights the right place for old and new addresses", () => { expect(["/guardian/grades", "/guardian/assignments", "/guardian/progress"].map(activeParentTab)).toEqual(["WORK", "WORK", "WORK"]); expect(activeParentTab("/guardian/settings/phone")).toBe("MORE"); expect(activeParentTab("/guardian/student/s1")).toBe("REPORTS"); });
  it("leaves joining pages alone and hides what is switched off", async () => { at.path = "/guardian/register"; await draw(<ParentShell name={null} schoolName={null}>Join</ParentShell>); expect(box.querySelector("nav")).toBeNull(); at.path = "/guardian/more"; await draw(<ParentShell name="P" schoolName="S" off={["/guardian/messages"]}>x</ParentShell>); expect([...box.querySelectorAll("nav a")].map((row) => row.getAttribute("href"))).toEqual(PARENT_TABS.map((tab) => tab.href).filter((href) => href !== "/guardian/messages")); });
});
