import { chromium } from "@playwright/test";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
/**
 * Labs, Progress and Help in the approved look: light and dark, four school colours, phone and laptop.
 * Production components with made-up answers from the server; not sign-in, real records or device proof.
 */
const base = process.env.PAGES_BASE ?? "http://127.0.0.1:3191";
const out = process.env.PAGES_OUT ?? "artifacts/student-pages";
await fs.mkdir(out, { recursive: true });
const axeSource = await fs.readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const progress = { totalLessonsCompleted: 6, totalLessonsAssigned: 14, averageQuizScorePercent: 72, currentStreakDays: 3, overallCurriculumCompletionPercent: 43,
  subjectProgress: [{ subject: "MATH", label: "MATH", completedLessons: 4, totalLessons: 8 }, { subject: "ENGLISH", label: "ENGLISH", completedLessons: 2, totalLessons: 6 }, { subject: "SCIENCE", label: "SCIENCE", completedLessons: 0, totalLessons: 5 }],
  recentActivity: [{ id: "a1", type: "lesson_completed", title: "Comparing whole numbers", subject: "MATH", occurredAt: "2026-10-13T10:00:00Z" }, { id: "a2", type: "quiz_submitted", title: "Reading for meaning", subject: "ENGLISH", occurredAt: "2026-10-12T14:00:00Z", scorePercent: 80 }],
  badges: [], examReadiness: null, learningIntelligence: { generatedAt: "", weaknesses: [], masteryBySubject: [{ subject: "MATH", label: "Math", masteryPercent: 61, confidenceTier: "medium", evidenceCount: 7, weakConcepts: [{ conceptKey: "pv", label: "Place value", masteryPercent: 40 }] }],
    recommendedNextActions: [{ type: "review_weak_lesson", label: "Review: Place value in large numbers", reason: "Two recent quiz answers were wrong.", href: "/student/lesson/x", priority: 1 }] } };
const work = (id, subject, score) => ({ id, title: id, subject, dueAt: null, isOverdue: false, className: "Class 7A", points: 10, description: "", isNew: false, submission: { turnedInAt: "2026-10-12T14:00:00Z", score } });
const assignments = { assignments: [work("a", "MATH", 8), work("b", "ENGLISH", null), { ...work("Fractions practice", "MATH", null), description: "Answer questions 1 to 5.", dueAt: "2026-10-12T14:00:00Z", isOverdue: true, isNew: true, submission: null }], homework: [work("c", "MATH", 0), work("d", "CIVICS", 7)] };
const questions = ["Colour three quarters of a circle.\nThen write the fraction.", "Which is larger, 2/3 or 3/4? Say how you know."];
const homeworkWork = { "hw-write": { submission: null }, "hw-marked": { submission: { answers: ["3/4", "3/4 is larger."], aiReviewed: true, teacherScore: 80, teacherNotes: "Good start. Check part two." } } };
const handedIn = [];
const exam = { attemptId: "at1", title: "Grade 7 Math: end of term", timeLimit: 40, questions: [{ id: "q1", prompt: "Which fraction is equal to 1/2?", options: ["2/4", "2/3", "1/4", "3/4"], moeCode: "x", points: 1 }, { id: "q2", prompt: "A box holds 6 rows of 8 nails. How many nails is that?", options: ["14", "42", "48", "56"], moeCode: "x", points: 1 }] };
const passport = { studentId: "s", generatedAt: "2026-10-09T10:00:00Z", totalStrands: 9, masteredStrands: 4, overallMasteryPct: 44, avgCurrentScore: 0.612, latestActivityAt: "2026-10-08T10:00:00Z", interventionSummary: { total: 2, open: 1, inProgress: 0, closed: 1 },
  subjects: [{ subject: "MATH", strandCount: 5, masteredStrandCount: 3, avgCurrentScore: 0.66, avgGrowthDelta: 0.12, dominantMasteryState: "MASTERED", openInterventionChainCount: 1, lastAssessedAt: "2026-10-08T10:00:00Z" }, { subject: "ENGLISH", strandCount: 4, masteredStrandCount: 1, avgCurrentScore: 0.52, avgGrowthDelta: null, dominantMasteryState: "DEVELOPING", openInterventionChainCount: 0, lastAssessedAt: null }],
  badges: [{ id: "b", label: "Fractions", category: "x", earned: true, earnedAt: "2026-10-01T10:00:00Z", evidence: [], criteria: "Five fraction tasks correct on your own" }], examReadiness: { readinessScore: null, strongSubjects: [], weakSubjects: [], recommendedPractice: [], nextBestAction: null },
  pathwayHooks: [{ id: "h", pathwayKey: "x", label: "Building and making", readinessLevel: "emerging", supportingBadges: [], supportingSubjects: [], gaps: [], recommendedNextActions: ["Finish the measuring unit."], readinessTags: [], skillSignals: ["Measuring"] }] };
let marks = "ready", loaded = true;
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ reducedMotion: "reduce" });
await context.route("**/api/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/api/student/progress") return loaded ? route.fulfill({ json: progress }) : route.fulfill({ status: 503, json: { error: "Progress is unavailable." } });
  if (path === "/api/student/assignments") return marks === "ready" ? route.fulfill({ json: assignments }) : route.fulfill({ status: 503, json: {} });
  const hw = homeworkWork[path.split("/")[3]];
  if (hw && path.startsWith("/api/homework/")) return route.fulfill({ json: { homework: { id: path.split("/")[3], title: "Fractions of a whole", instructions: "Show your steps.", questions }, pupilId: "fixture", ...hw } });
  if (path === "/api/student/exams/e1/start") return route.fulfill({ json: { ...exam, startedAt: new Date().toISOString() } });
  if (path === "/api/student/passport") return route.fulfill({ json: passport });
  if (path === "/api/homework/submit") { handedIn.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); }
  if (path === "/api/adaptive/mastery") return route.fulfill({ json: { records: [{ skillKey: "MATH:G7:u1", score: 0.6, consecutiveCorrect: 2, masteredAt: null }] } });
  return route.fulfill({ json: {} });
});
const errors = [];
const open = async () => { const tab = await context.newPage(); tab.setDefaultTimeout(60000); tab.on("pageerror", (error) => errors.push(error.message)); return tab; };
const page = await open();
const row = (subject, tab = page) => tab.locator(`.pages-row[data-subject=${subject}]`);
const PAGES = { labs: ["/student/labs?showcase=all", "#labs-heading"], progress: ["/student/progress?progress=1", "#progress-heading"], help: ["/student/help?help=1", "#help-heading"], assignments: ["/student/assignments?list=1", "#assignments-todo"], todo: ["/student/assignments/a1?work=todo", "form"], sent: ["/student/assignments/a1?work=sent", ".ll3-chip"], marked: ["/student/assignments/a1?work=marked", ".ll3-chip"], homework: ["/student/homework?homework=1", "#homework-heading"], "homework-write": ["/student/homework/hw-write?h=1", "textarea >> nth=0"], exam: ["/student/exams/e1?e=1", ".exam-options"], passport: ["/student/passport?p=1", "#passport-subjects"], "homework-marked": ["/student/homework/hw-marked?h=1", "#mark-heading"], schedule: ["/student/schedule?s=1", "#schedule-heading"], week: ["/student/schedule?view=week", "#schedule-heading"] };
const COLOURS = { gold: "", blue: "#123a7a", yellow: "#fff3b0", black: "#0c0c0c" };
const problems = [];
// PAGES_ONLY=labs,help looks at just those pages while working on them; a full run leaves it out.
const only = process.env.PAGES_ONLY?.split(",");
await Promise.all(Object.entries(PAGES).filter(([name]) => !only || only.includes(name)).map(async ([name, [path, ready]]) => { const page = await open(); for (const mode of ["light", "dark"]) for (const [colour, value] of Object.entries(COLOURS)) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}${path}&grade=7&mode=${mode}${value ? `&colour=${encodeURIComponent(value)}` : ""}`); await page.locator(ready).waitFor();
  if (name === "progress") await row("MATH", page).getByText("Your teacher has marked").waitFor();
  await page.evaluate(axeSource);
  for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width > 700 ? 800 : 844 }); await page.waitForTimeout(80);
    const bad = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll("main :is(a,button)")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.textContent) }));
    if (bad.wide || bad.small.length) problems.push({ name, mode, colour, width, ...bad });
    if (width === 320) continue;
    const scan = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] }));
    for (const v of scan.violations.filter((v) => ["serious", "critical"].includes(v.impact))) problems.push({ name, mode, colour, width, rule: v.id, nodes: v.nodes.slice(0, 3).map((n) => `${n.html.slice(0, 110)} | ${n.any[0]?.message ?? ""}`) });
    await page.screenshot({ path: `${out}/${name}-${mode}-${colour}-${width}.png`, fullPage: true });
  }
} await page.close(); }));
// Finished and marked are two facts. A mark of 0 is a mark; unmarked work is not; a subject with only marked work still shows.
await page.goto(`${base}${PAGES.progress[0]}&grade=7`);
await row("MATH").getByText("Your teacher has marked 2 pieces of work").waitFor(); await row("MATH").getByText("4 of 8 lessons finished").waitFor();
await row("ENGLISH").getByText("Nothing marked yet").waitFor(); await row("CIVICS").getByText("No lessons set yet").waitFor();
marks = "failed"; await page.reload(); await row("MATH").getByText("Marked work is not known right now").waitFor();
assert.equal(await page.getByText("Nothing marked yet").count(), 0, "a failed read is not 'nothing marked'");
loaded = false; await page.reload(); await page.getByText("This does not mean you have no progress.").waitFor(); assert.equal(await page.locator(".pages-row").count(), 0);
await page.goto(`${base}/student/help?help=off`); await page.getByText("The tutor is not available right now. Ask your teacher.").waitFor();
assert.deepEqual(await page.locator("main a").evaluateAll((links) => links.map((a) => a.getAttribute("href"))), ["/student/messages", "/student/offline-lessons", "/student/offline-status"]);
await page.goto(`${base}/student/homework?homework=1`); await page.getByText("Not marked yet").waitFor(); await page.getByText("Teacher's mark: 0").waitFor();
assert.equal(await page.locator("section[aria-labelledby=homework-todo] li").count(), 2);
await page.goto(`${base}/student/homework?homework=none`); await page.getByText("No homework here yet.").waitFor();
// One homework: write, hand in once, and the way back is the Homework page. Marked work cannot be changed.
await page.goto(`${base}/student/homework/hw-write?h=1`); await page.getByLabel("Answer to question 1").fill("3/4"); await page.getByRole("button", { name: "Hand in" }).click();
await page.getByText("Handed in", { exact: true }).waitFor(); assert.equal(await page.getByRole("button", { name: "Hand in" }).count(), 0); assert.equal(handedIn.length, 1); assert.deepEqual(handedIn[0].answers, ["3/4", ""]);
assert.equal(await page.getByRole("link", { name: "Back to Homework" }).getAttribute("href"), "/student/homework");
await page.goto(`${base}/student/homework/hw-marked?h=1`); await page.getByText("80%").waitFor(); assert.equal(await page.locator("textarea:enabled").count(), 0);
// No page repeats at the bottom the links it has at the top, and no page links to itself.
for (const path of ["/student/schedule?s=1", "/student/homework?homework=1", "/student/homework/hw-write?h=1", "/student/assignments/a1?work=todo", "/student/help?help=1", "/student/classes?c=1", "/student/passport?p=1", "/student/exams/e1?e=1"]) {
  await page.goto(`${base}${path}`); await page.locator("main h1").waitFor();
  const links = await page.evaluate(() => [...document.querySelectorAll("#student-content a")].map((a) => a.getAttribute("href")).filter((href) => href?.startsWith("/student/") && !href.includes("?")));
  const here = path.split("?")[0], twice = links.filter((href, at) => links.indexOf(href) !== at && !/^\/student\/(classes|homework|lessons?)\/./.test(href));
  if (path.includes("/schedule")) assert(!links.includes("/student/homework"));
  assert.deepEqual(twice, [], `${path} repeats ${twice}`); assert(path.includes("/schedule") || !links.includes(here), `${path} links to itself`);
}
await browser.close();
assert.deepEqual({ problems, errors }, { problems: [], errors: [] });
console.log("Labs, Progress, Help, Homework, Assignments and Schedule passed: 2 modes, 4 school colours, 3 widths, contrast scans, and true counts.");
