// @vitest-environment jsdom
// The older lessons on their two pages: one order and one place for Read, Slides and Listen, and no claim of
// being finished, answered or recorded that is not true.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ online: true, reference: null as object | null, sessions: [] as any[], load: vi.fn(), save: vi.fn(), remove: vi.fn(), queue: vi.fn() }));
vi.mock("next/navigation", () => { const router = { push: vi.fn() }; return { useRouter: () => router, useParams: () => ({ contentId: "c1" }), usePathname: () => "/student/lessons/w1" }; });
vi.mock("@/lib/trackEvent", () => ({ trackEvent: vi.fn(), EVENTS: {} }));
vi.mock("@/lib/learner-experience/lessonRuntimeClient", () => ({ loadLessonDelivery: async () => ({ kind: "NO_DELIVERY", status: store.online ? 404 : "OFFLINE" }), loadCachedNativeLesson: async () => ({ kind: "UNAVAILABLE", reason: "OFFLINE_NOT_CACHED" }) }));
vi.mock("@/lib/lesson-offline-cache", () => ({ cacheLessonContent: vi.fn(), loadCachedLesson: async () => (store.online ? null : { metadata: { subject: "MATHEMATICS", grade: 4 }, payload: { title: "Large numbers", body: "## Introduction\n\nWhy numbers matter to a market seller.\n\n## Reading large numbers\n\nGroup the digits in threes.", studentReady: true } }), removeCachedLesson: async () => {}, refreshLessonAvailability: async () => true }));
vi.mock("@/lib/offline/lessonSession", () => ({ cacheLessonSession: async (_id: string, lesson: any) => { store.sessions.push(lesson); }, loadCachedLessonSession: async () => store.reference }));
vi.mock("@/lib/offline/lessonProgress", () => ({ loadLessonProgress: store.load, saveLessonProgress: store.save, removeLessonProgress: store.remove }));
vi.mock("@/lib/offline-queue", () => ({ enqueueOfflineRequest: store.queue }));
vi.mock("@/components/student/UnitSequenceSidebar", () => ({ UnitSequenceSidebar: () => null }));
vi.mock("@/components/student/LessonQuizPanel", () => ({ LessonQuizPanel: () => <p>quiz</p> }));
vi.mock("@/components/adaptive/StuckHelper", () => ({ StuckHelper: () => null }));
vi.mock("@/components/SaveForOfflineButton", () => ({ SaveForOfflineButton: () => null }));

import { clearActiveSessionPartition, setActiveSessionPartition } from "@/lib/offline-session";
import { StudentShellV2 } from "@/components/student/StudentShellV2";
import LessonDeliveryClient from "@/app/student/lessons/[id]/LessonDeliveryClient";
import LessonViewerClient from "@/app/student/lesson/[contentId]/LessonViewerClient";

const BODY = "## Introduction\n\nWhy numbers matter to a market seller.\n\n## Reading large numbers\n\nGroup the digits in threes. Say each group.\n\n| Millions | Thousands |\n|---|---|\n| 4 | 205 |\n\n## Try it yourself\n\nWrite 4,060,200 in words.";
const work = (over: object = {}) => ({ id: "w1", contentId: "c1", contentVersion: "1", contentHash: null, title: "Large numbers", subject: "MATHEMATICS", grade: 4, teacherName: "Ms. Test", classFormat: "standard", schoolName: "School",
  bodyStandard: BODY, bodyBlock: null, body: BODY, deliveryProfile: { exitTicket: { questions: [
    { index: 0, question: "What is the value of the 5?", type: "mcq", choices: ["5,000", "500,000"] },
    { index: 2, question: "Write it in words.", type: "short_answer" }] } },
  objectives: ["Read large numbers."], pseudoLabs: [], simulationDefinitions: [], status: "not_started", completedAt: null, audio: { status: "NOT_GENERATED" }, activeVideo: null, takeawaySummary: null, problemSets: [], ...over });

let root: Root | null = null, host: HTMLDivElement;
const sent: { url: string; body: any }[] = [];
let answerWith: Record<string, () => { status: number; body: unknown }> = {};
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; window.scrollTo = vi.fn() as never; Element.prototype.scrollIntoView = vi.fn(); });
beforeEach(() => {
  sessionStorage.clear(); localStorage.clear(); sent.length = 0; answerWith = {}; store.online = true; store.reference = null; store.sessions.length = 0; vi.clearAllMocks(); store.load.mockResolvedValue(null); store.save.mockResolvedValue(undefined); store.remove.mockResolvedValue(undefined);
  setActiveSessionPartition({ userId: "pupil-a", schoolId: "s1" });
  window.history.replaceState(null, "", "/student/lessons/w1");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    const found = Object.entries(answerWith).find(([part]) => String(url).includes(part))?.[1]() ?? { status: 200, body: {} };
    return new Response(JSON.stringify(found.body), { status: found.status, headers: { "Content-Type": "application/json" } });
  }));
  host = document.createElement("div"); document.body.appendChild(host);
});
afterEach(() => { act(() => root?.unmount()); root = null; host.remove(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
const open = async (node: React.ReactNode) => { await act(async () => { root = createRoot(host); root.render(node); }); await settle(); };
const assigned = async (over: object = {}) => { answerWith["/api/student/work/"] = () => ({ status: 200, body: work(over) }); await open(<LessonDeliveryClient lessonId="w1" />); };
const library = async (payload: object, metadata: object = {}) => { answerWith["/api/curriculum/"] = () => ({ status: 200, body: { metadata: { version: "1", subject: "MATHEMATICS", grade: 4, ...metadata }, payload: { title: "Large numbers", studentReady: true, ...payload }, audio: null } }); await open(<LessonViewerClient />); };
const step = () => host.querySelector("[data-lesson-step]")?.getAttribute("data-lesson-step");
const button = (name: string | RegExp) => [...host.querySelectorAll("button")].find((item) => (typeof name === "string" ? item.textContent?.trim() === name : name.test(item.textContent ?? "")) && !item.closest("[hidden]"));
const press = async (name: string | RegExp) => { const found = button(name); expect(found, String(name)).toBeTruthy(); await act(async () => found!.click()); await settle(); };
const next = async () => { await act(async () => (host.querySelector(".ll3-footer button:last-of-type") as HTMLButtonElement).click()); };
const stages = () => [...host.querySelectorAll<HTMLElement>(".ll6-stages > li")].map((item) => item.dataset.done !== undefined);
const walk = async (last: string) => { const seen = [step()]; for (let i = 0; i < 20 && step() !== last; i++) { await next(); seen.push(step()); } return seen; };

describe("an assigned lesson", () => {
  it("has one order from start to hand-in, and one Next", async () => {
    await assigned();
    expect(await walk("hand-in")).toEqual(["overview", "introduction", "reading-large-numbers", "try-it-yourself", "question-1", "question-3", "hand-in"]);
    expect(new URL(window.location.href).searchParams.get("section")).toBe("hand-in");
  });
  it("keeps the place when the pupil changes between Read, Slides and Listen", async () => {
    await assigned(); await next(); await next();
    for (const look of ["Slides", "Listen", "Read"]) { await press(look); expect(step()).toBe("reading-large-numbers"); expect(host.textContent).toContain("205"); expect(host.textContent).not.toMatch(/Part \d/); }
  });
  it("asks for a recording once when Listen is opened, not without end", async () => {
    answerWith["/audio"] = () => ({ status: 200, body: { status: "FAILED", audio: { status: "FAILED" } } });
    await assigned(); await press("Listen"); await settle(); await settle();
    expect(sent.filter((call) => call.url.endsWith("/audio"))).toHaveLength(1);
  });
  it("does not tick a stage that was only passed by, nor the questions before they are handed in", async () => {
    window.history.replaceState(null, "", "/student/lessons/w1?section=question-1");
    await assigned();
    expect(stages()).toEqual([false, false, false, false]);
    await press(/Discover/); await next(); await next();
    expect(stages()).toEqual([true, false, false, false]);
  });
  it("cannot be handed in empty, and sends each answer under its stored number", async () => {
    await assigned(); await walk("hand-in");
    expect((button("Hand in my answers") as HTMLButtonElement).disabled).toBe(true);
    await press(/^Question 1Not answered/);
    await act(async () => (host.querySelectorAll(".ll6-choices input")[1] as HTMLInputElement).click());
    await walk("hand-in"); expect(host.textContent).toContain("You answered 1 of 2");
    await press("Hand in my answers");
    expect(sent.find((call) => call.url.endsWith("/complete"))?.body).toEqual({ exitTicketAnswers: [{ questionIndex: 0, answer: "1" }, { questionIndex: 2, answer: null }] });
    expect(host.textContent).toContain("Your answers are with your teacher."); expect(stages()).toEqual([true, true, true, true]);
  });
  it("clears the saved place of the pupil who handed in, also when another pupil signs in before the answer comes", async () => {
    setActiveSessionPartition({ userId: "pupil-a", schoolId: "s1" });
    answerWith["/complete"] = () => { setActiveSessionPartition({ userId: "pupil-b", schoolId: "s1" }); return { status: 200, body: {} }; };
    await assigned(); await walk("question-1");
    await act(async () => (host.querySelector(".ll6-choices input") as HTMLInputElement).click());
    await walk("hand-in"); await press("Hand in my answers");
    expect(store.remove.mock.calls.map(([lesson, pupil]) => [lesson, pupil?.userId])).toEqual([["w1", "pupil-a"]]);
  });
  it("does not say finished when the server refuses", async () => {
    answerWith["/complete"] = () => ({ status: 422, body: { error: "Answer the questions first." } });
    await assigned(); await walk("question-1");
    await act(async () => (host.querySelector(".ll6-choices input") as HTMLInputElement).click());
    await walk("hand-in"); await press("Hand in my answers");
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Answer the questions first."); expect(host.textContent).not.toContain("Lesson finished"); expect(store.remove).not.toHaveBeenCalled();
  });
  it("brings back unsent answers for the same version of the lesson only", async () => {
    store.load.mockResolvedValue({ lastReadSection: "exit-ticket", scrollPosition: 0, savedAt: "", draft: { version: "1", answers: { 0: "1" } } });
    await assigned(); expect(step()).toBe("question-1");
    expect((host.querySelectorAll(".ll6-choices input")[1] as HTMLInputElement).checked).toBe(true);
    act(() => root?.unmount()); sessionStorage.clear(); window.history.replaceState(null, "", "/student/lessons/w1");
    await assigned({ contentVersion: "2" }); await walk("hand-in"); expect(host.textContent).toContain("You answered 0 of 2");
  });
  it("never writes answers to storage that the next pupil on the device can read", async () => {
    await assigned(); await walk("question-3");
    await act(async () => { const area = host.querySelector(".ll6-question textarea") as HTMLTextAreaElement; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "my private words"); area.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await new Promise((done) => setTimeout(done, 400)); });
    expect(store.save.mock.calls.at(-1)?.[1].draft).toEqual({ version: "1", answers: { 2: "my private words" } });
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("my private words");
  });
  it.each([["with questions", 2], ["kept before the count was", undefined]])("does not let a saved copy %s be handed in empty", async (_what, finalQuestions) => {
    store.online = false; store.reference = { contentId: "c1", contentVersion: "1", contentHash: null, finalQuestions };
    await open(<LessonDeliveryClient lessonId="w1" />); await walk("hand-in");
    expect(host.textContent).toContain("saved copy, without the questions"); expect(host.textContent).not.toContain("This lesson has no questions");
    expect(button("Finish lesson")).toBeUndefined(); expect(button("Open the lesson again")).toBeTruthy(); expect(store.queue).not.toHaveBeenCalled();
  });
  it("lets a saved copy be finished when the lesson really has no questions", async () => {
    store.online = false; store.reference = { contentId: "c1", contentVersion: "1", contentHash: null, finalQuestions: 0 };
    await open(<LessonDeliveryClient lessonId="w1" />); await walk("hand-in");
    expect(host.textContent).toContain("This lesson has no questions"); expect(button("Finish lesson")).toBeTruthy();
  });
  it("keeps only the number of questions with the saved lesson", async () => {
    await assigned(); expect(store.sessions).toMatchObject([{ finalQuestions: 2 }]);
  });
  it("does not open the next pupil on a shared tablet at the last pupil's step", async () => {
    await assigned(); await next(); await next(); expect(step()).toBe("reading-large-numbers");
    const again = async (pupil: string) => { act(() => root?.unmount()); window.history.replaceState(null, "", "/student/lessons/w1"); setActiveSessionPartition({ userId: pupil, schoolId: "s1" }); await assigned(); };
    await again("pupil-b"); expect(step()).toBe("overview");
    await again("pupil-a"); expect(step()).toBe("reading-large-numbers");
  });
  const shell = (userId: string) => <StudentShellV2 identity={{ name: "Pupil", grade: 4, userId, schoolId: "s1" }}><LessonDeliveryClient lessonId="w1" /></StudentShellV2>;
  const choose = async () => { await act(async () => (host.querySelectorAll(".ll6-choices input")[1] as HTMLInputElement).click()); await act(async () => { await new Promise((done) => setTimeout(done, 400)); }); };
  it("reads and saves nothing for the last pupil in storage while the session is slow", async () => {
    clearActiveSessionPartition(); localStorage.setItem("liberialearn_user_id", "pupil-a"); sessionStorage.setItem("probe", "1");
    await assigned(); await walk("question-1"); await choose();
    expect(store.load).not.toHaveBeenCalled(); expect(store.save).not.toHaveBeenCalled(); expect(Object.keys({ ...sessionStorage })).toEqual(["probe"]);
    // The session answers: from now on the work is kept, for this pupil only.
    await act(async () => setActiveSessionPartition({ userId: "pupil-b", schoolId: "s1" })); await act(async () => { await new Promise((done) => setTimeout(done, 400)); });
    expect(store.load).toHaveBeenCalledTimes(1); expect(store.save).toHaveBeenCalled(); expect((host.querySelectorAll(".ll6-choices input")[1] as HTMLInputElement).checked).toBe(true);
    expect(Object.keys({ ...sessionStorage }).filter((key) => key !== "probe" && !key.includes("u:pupil-b"))).toEqual([]);
  });
  it("starts with the pupil that the server names, whoever is in storage", async () => {
    clearActiveSessionPartition(); localStorage.setItem("liberialearn_user_id", "pupil-a"); answerWith["/api/student/work/"] = () => ({ status: 200, body: work() });
    await open(shell("pupil-b")); await next();
    const keys = Object.keys({ ...sessionStorage }); expect(keys.length).toBeGreaterThan(0); expect(keys.every((key) => key.includes("u:pupil-b"))).toBe(true); expect(localStorage.getItem("liberialearn_user_id")).toBe("pupil-b");
  });
  it.each(["the page", "a late session answer"])("drops the last pupil's answers and place when %s names another", async (who) => {
    answerWith["/api/student/work/"] = () => ({ status: 200, body: work() });
    window.history.replaceState(null, "", "/student/lessons/w1?section=question-1"); await open(shell("pupil-a")); await choose(); store.save.mockClear();
    window.history.replaceState(null, "", "/student/lessons/w1");
    await act(async () => { if (who === "the page") root!.render(shell("pupil-b")); else setActiveSessionPartition({ userId: "pupil-b", schoolId: "s1" }); }); await settle();
    expect(step()).toBe("overview"); await walk("hand-in"); expect(host.textContent).toContain("You answered 0 of 2");
    await act(async () => { await new Promise((done) => setTimeout(done, 400)); }); expect(store.save.mock.calls.every(([, kept]) => !kept.draft)).toBe(true);
  });
  it("ignores saved work that arrives after the pupil has changed", async () => {
    let arrive: (value: unknown) => void = () => {}; store.load.mockImplementationOnce(() => new Promise((done) => { arrive = done; }));
    await assigned(); await act(async () => { setActiveSessionPartition({ userId: "pupil-b", schoolId: "s1" }); arrive({ lastReadSection: "question-1", scrollPosition: 0, savedAt: "", draft: { version: "1", answers: { 0: "1" } } }); }); await settle();
    expect(step()).toBe("overview"); await walk("hand-in"); expect(host.textContent).toContain("You answered 0 of 2");
  });
  it("opens at the step in a shared link, and brings no answers with it", async () => {
    window.history.replaceState(null, "", "/student/lessons/w1?section=question-1"); await assigned(); await choose(); act(() => root?.unmount());
    setActiveSessionPartition({ userId: "pupil-b", schoolId: "s1" }); await assigned(); expect(step()).toBe("question-1");
    expect([...host.querySelectorAll<HTMLInputElement>(".ll6-choices input")].some((input) => input.checked)).toBe(false);
  });
  it("can be read when the browser denies storage", async () => {
    const denied = () => { throw new DOMException("denied", "SecurityError"); }, spies = ["localStorage", "sessionStorage"].map((name) => vi.spyOn(window, name as "localStorage", "get").mockImplementation(denied));
    try { clearActiveSessionPartition(); answerWith["/api/student/work/"] = () => ({ status: 200, body: work() }); store.load.mockRejectedValue(new Error("denied")); await open(shell("pupil-b")); expect(await walk("hand-in")).toHaveLength(7); await press("Slides").catch(() => {}); }
    finally { spies.forEach((spy) => spy.mockRestore()); }
  });
  it("offers no AI helper in an older-format lesson, before or during the final questions", async () => {
    await assigned(); expect(button(/tutor/i)).toBeUndefined(); await walk("question-1"); expect(button(/tutor/i)).toBeUndefined();
  });
  it("finishes a lesson without questions, and says that it is not a mark", async () => {
    await assigned({ deliveryProfile: null }); await walk("hand-in"); expect(host.textContent).toContain("It is not a mark."); expect(host.textContent).not.toContain("Show what you know");
  });
});

describe("a library or teacher-made lesson", () => {
  it("uses the same steps, and says when finishing is not recorded", async () => {
    await library({ body: BODY, objectives: ["Read large numbers."], activities: ["Count the caps."] });
    expect(await walk("finish")).toEqual(["overview", "introduction", "reading-large-numbers", "try-it-yourself", "activities", "finish"]);
    await press("Mark as finished");
    expect(host.textContent).toContain("Library lessons do not send a completion record"); expect(sent.some((call) => call.url.includes("/complete"))).toBe(false); expect(stages().at(-1)).toBe(false);
  });
  it("records a teacher-made lesson, and says so only when the server did", async () => {
    let status = 500; answerWith["/api/student/teacher-lessons/c1/complete"] = () => ({ status, body: {} });
    await library({ body: BODY }, { teacherCreated: true }); await walk("finish"); await press("Mark as finished");
    expect(host.textContent).toContain("could not be recorded"); status = 200; await press("Try again");
    expect(host.textContent).toContain("Recorded. Your teacher can see"); expect(stages().at(-1)).toBe(true);
  });
  const COPY = { teacherCreated: true, finalQuestions: [{ index: 0, question: "How many caps?", type: "mcq", choices: ["2", "3"] }, { index: 2, question: "Say why.", type: "short_answer" }] };
  it("asks the final questions of a copied teacher lesson, and sends the answers by their stored place", async () => {
    answerWith["/api/student/teacher-lessons/c1/complete"] = () => ({ status: 200, body: {} });
    await library({ body: BODY }, COPY); expect((await walk("finish")).slice(-3)).toEqual(["question-1", "question-3", "finish"]);
    expect(host.textContent).toContain("You answered 0 of 2"); expect(button("Hand in my answers")!.disabled).toBe(true); expect(button("Mark as finished")).toBeUndefined();
    await press(/^Question 1/); await act(async () => { (host.querySelectorAll(".ll6-choices input")[1] as HTMLInputElement).click(); }); await walk("finish"); await press("Hand in my answers");
    const call = sent.find((entry) => entry.url.includes("/teacher-lessons/c1/complete"))!;
    expect(call.body).toEqual({ exitTicketAnswers: [{ questionIndex: 0, answer: "1" }, { questionIndex: 2, answer: null }] }); expect(host.textContent).toContain("Your answers are with your teacher.");
  });
  it("does not offer a useless retry when an old saved copy has no questions but the lesson does", async () => {
    answerWith["/api/student/teacher-lessons/c1/complete"] = () => ({ status: 422, body: { code: "lesson_answers_missing" } });
    await library({ body: BODY }, { teacherCreated: true }); await walk("finish"); await press("Mark as finished");
    expect(host.textContent).toContain("questions to answer first"); expect(button("Try again")).toBeUndefined();
  });
  it("shows an authored deck when there is no text, and both lesson lengths when there are two", async () => {
    await library({ slideDeckSpecs: [{ slides: [{ slideNumber: 1, title: "First idea", bullets: ["One", "Two"] }, { slideNumber: 2, title: "Second idea", bullets: ["Three"] }] }] });
    await next(); expect(host.querySelector("h1[id$='-h']")?.textContent).toContain("First idea"); expect(host.textContent).toContain("Two");
    act(() => root?.unmount()); sessionStorage.clear(); window.history.replaceState(null, "", "/student/lesson/c1");
    await library({ body_standard: BODY, body_block: "## Long investigation\n\nWork in pairs for the whole block.\n\n## Report\n\nTell the class." });
    await press("90 min block"); await next(); expect(step()).toBe("long-investigation");
  });
});
