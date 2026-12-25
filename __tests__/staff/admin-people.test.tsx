// @vitest-environment jsdom
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Parents from "@/app/admin/guardian-link/page";
import Pupils from "@/app/admin/students/page";
import { AdminTeachersManager as Teachers } from "@/components/admin/AdminTeachersManager";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const teacher = (id: string, name: string, extra = {}) => ({ id, name, email: `${id}@teacher.local`, loginId: `L-${id}`, phone: "0770000000", classes: [], subjectSpecialty: null, status: "ACTIVE", ...extra });
let root: Root, box: HTMLElement, sent: Array<{ url: string; method: string; body: any }>, reads: Record<string, any>, answer: { status: number; body: any };
const start = async (Page: ComponentType) => {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!init?.method) return reads[url] ? new Response(JSON.stringify(reads[url])) : new Response("{}", { status: 500 });
    sent.push({ url, method: init.method, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  await act(async () => root.render(<Page />));
};
const buttons = (name: string) => [...box.querySelectorAll("button")].filter((row) => row.textContent === name);
const press = (name: string) => act(async () => buttons(name)[0].click());
const field = (name: string) => [...box.querySelectorAll("label")].find((row) => row.textContent!.startsWith(name))!.querySelector("input,select") as HTMLInputElement;
const fill = (name: string, value: string) => act(async () => { const target = field(name); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")!.set!.call(target, value); target.dispatchEvent(new Event(target.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
beforeEach(() => {
  sent = []; answer = { status: 200, body: { ok: true } }; vi.stubGlobal("confirm", () => true); box = document.body.appendChild(document.createElement("div")); root = createRoot(box);
  reads = {
    "/api/admin/students": { students: [{ id: "p1", name: "Zoe Flomo", loginId: "S-1", currentGrade: 7, className: "Grade 7" }, { id: "p2", name: "Ade Toe", loginId: null, currentGrade: null, className: null }] },
    "/api/admin/classes": { classes: [{ id: "c1", name: "Grade 7", subject: "MATH" }] },
    "/api/admin/teachers": { teachers: [teacher("t1", "Mary"), teacher("t2", "John Toe", { status: "INACTIVE" })] },
    "/api/admin/guardian-link": { links: [{ id: "l1", studentName: "Zoe Flomo", guardianName: "Ann Flomo", guardianEmail: "ann@example.org", guardianPhone: null, preferredChannel: "EMAIL", relation: "Mother" }] },
  };
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("Pupils", () => {
  const typeAll = async () => { await press("Add a pupil"); await fill("First name", "Finda"); await fill("Last name", "Pewu"); await fill("Grade", "7"); await fill("Class", "c1"); };
  it("lists pupils by name and finds one", async () => { await start(Pupils); expect([...box.querySelectorAll("li b")].map((row) => row.textContent)).toEqual(["Ade Toe", "Zoe Flomo"]); expect(box.textContent).toContain("Not in a class yet"); await fill("Find a pupil", "s-1"); expect(box.querySelectorAll("li")).toHaveLength(1); });
  it("says the grade once when the class has the same name", async () => {
    await start(Pupils); expect(box.textContent).toContain("Grade 7 · ID S-1"); expect(box.textContent).not.toContain("Grade 7 · Grade 7");
  });
  it("keeps the grade when the class has another name", async () => {
    reads["/api/admin/students"] = { students: [{ id: "p1", name: "Zoe Flomo", loginId: "S-1", currentGrade: 7, className: "Science B" }] };
    await start(Pupils); expect(box.textContent).toContain("Science B · Grade 7 · ID S-1");
  });
  it("adds a pupil and shows the first PIN once", async () => {
    answer = { status: 200, body: { userId: "u9", loginId: "S-9", tempPin: "4821", phone: null } }; await start(Pupils); expect(box.textContent).not.toContain("4821"); await typeAll(); await press("Add this pupil");
    expect(sent[0].body).toEqual({ firstName: "Finda", lastName: "Pewu", grade: 7, classId: "c1" }); expect(box.textContent).toContain("4821"); expect(buttons("Send by text message")).toHaveLength(0);
    await press("Done"); expect(box.textContent).not.toContain("4821");
  });
  it("says why in plain words and keeps what was typed", async () => { answer = { status: 409, body: { error: "Duplicate student with same name and date of birth" } }; await start(Pupils); await typeAll(); await press("Add this pupil"); expect(box.textContent).toContain("already in your school. Your words are still here."); expect(field("First name").value).toBe("Finda"); });
  it("never repeats a server fault to the reader", async () => { answer = { status: 500, body: { error: "PrismaClient secret" } }; await start(Pupils); await typeAll(); await press("Add this pupil"); expect(box.textContent).toContain("The pupil was not added."); expect(box.textContent).not.toContain("Prisma"); });
  it("does not say there are no pupils when they could not load", async () => { delete reads["/api/admin/students"]; await start(Pupils); expect(box.textContent).toContain("The pupils could not load."); expect(box.textContent).not.toContain("No pupils yet"); });
});

describe("Teachers", () => {
  it("changes a teacher without doubling a one-word name or losing the phone", async () => {
    await start(Teachers); await press("Change"); expect(field("Full name").value).toBe("Mary"); expect(field("Email").value).toBe(""); await fill("Email", "mary1234567@example.org"); await press("Save");
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { id: "t1", action: "edit", fullName: "Mary", email: "mary1234567@example.org", phone: "0770000000" } });
  });
  it("needs a way to reach a new teacher", async () => { await start(Teachers); await press("Add a teacher"); await fill("Full name", "Sam Kollie"); await press("Add this teacher"); expect(sent).toEqual([]); expect(box.textContent).toContain("Give an email address or a phone number"); });
  it("a closed account can only be opened again with a new PIN", async () => {
    await start(Teachers); expect(box.textContent).toContain("Account closed"); expect(buttons("Change")).toHaveLength(1); expect(buttons("Close account")).toHaveLength(1);
    answer.body = { userId: "t2", loginId: "L-t2", tempPin: "9034", phone: null }; await press("Open again with a new PIN"); expect(sent[0].body).toMatchObject({ id: "t2", action: "resendInvite" }); expect(box.textContent).toContain("9034");
  });
  it("makes no new PIN and closes no account without a yes", async () => { vi.stubGlobal("confirm", () => false); await start(Teachers); await press("New PIN"); await press("Close account"); expect(sent).toEqual([]); });
  it("does not show an address that was made up", async () => { await start(Teachers); expect(box.textContent).not.toContain("teacher.local"); });
});

describe("Parents", () => {
  it("shows whose parent each one is", async () => { await start(Parents); expect(box.textContent).toContain("Mother of Zoe Flomo"); });
  it("sends no text messages without a phone and a yes from the parent", async () => {
    await start(Parents); await press("Add a parent"); await fill("Child", "p1"); await fill("Parent's email", "b@example.org"); await fill("How to reach them", "SMS"); await press("Make the invite"); expect(sent).toEqual([]);
    answer.body = { ok: true, inviteUrl: "https://example.org/i" }; await fill("Phone", "0771111111"); await act(async () => { (box.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); }); await press("Make the invite");
    expect(sent[0].body).toMatchObject({ studentId: "p1", preferredChannel: "SMS", smsOptIn: true, guardianPhone: "0771111111" }); expect(box.textContent).toContain("https://example.org/i"); expect(box.textContent).toContain("Send this link to the parent only.");
  });
});
