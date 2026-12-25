// @vitest-environment jsdom
import fs from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Alerts from "@/app/moe/alerts/page";
import Taught from "@/app/moe/compliance/page";
import Coverage from "@/app/moe/curriculum/coverage/page";
import Curriculum from "@/app/moe/curriculum/page";
import Districts from "@/app/moe/districts/page";
import District from "@/app/moe/districts/[districtId]/page";
import Exports from "@/app/moe/exports/MoeExportsClient";
import Figures from "@/app/moe/reports/figures/page";
import Papers from "@/app/moe/submissions/page";
import { standing, taughtCsv } from "@/components/ministry/figures";
import { MinistryHome } from "@/components/ministry/MinistryHome";
import { MinistryShell } from "@/components/ministry/MinistryShell";
import { activeMinistryTab, MINISTRY_TABS, MORE_PAGES } from "@/lib/moe/ministryNavigation";
import { ministryPagesOff } from "@/lib/moe/ministrySwitches";

const at = vi.hoisted(() => ({ path: "/moe/dashboard", flags: {} as Record<string, boolean> }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useParams: () => ({ districtId: "d1" }), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/serverFlags", () => Object.fromEntries(["isActionGovernanceEnabled", "isAutonomousMemoryEnabled", "isAutonomousOptimizationEnabled", "isDetectorMoeAggregationEnabled", "isNationalTrendAnalysisEnabled"].map((name) => [name, () => !!at.flags[name]])));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const district = (id: string, name: string, total: number, done: number, schoolCount = 2) => ({ districtId: id, districtName: name, region: "R", schoolCount, studentCount: 9, scheduledWorkTotal: total, scheduledWorkDelivered: done, compliancePct: total ? (done / total) * 100 : null });
const national = (more: object = {}) => ({ schools: 3, districts: 2, students: 40, scheduledWork: { total: 10, delivered: 4 }, countyBreakdown: [], decisionIntelligence: { subjectResults: [], districtComparisons: [], schoolComparisons: [], subjectWeaknessHeatmap: [], curriculumAdoptionTrends: [], readinessDeliverySummary: { schools: 3, schoolsWithActivity: 0, schoolsWithDeliveredLessons: 2, nationalActiveRatePct: null } }, multimediaAnalytics: null,
  examStats: { totalExamsPublished: 0, nationalPassRate: null, certificationIssued: 0, flaggedAttempts: 0, subjectBreakdown: [] }, productMetrics: { nationalLessonCompletionRate: null, nationalExamPassRate: null, nationalGuardianEngagementRate: null, interventionImpactRate: null, topPerformingDistricts: [], lowestPerformingDistricts: [] }, ...more });
const summary = (rows: ReturnType<typeof district>[]) => { const total = rows.reduce((sum, row) => sum + row.scheduledWorkTotal, 0), done = rows.reduce((sum, row) => sum + row.scheduledWorkDelivered, 0); return { national: { scheduledWorkTotal: total, scheduledWorkDelivered: done, compliancePct: total ? (done / total) * 100 : null }, byDistrict: rows }; };
let root: Root, box: HTMLElement, answers: Record<string, unknown>, sent: [string, any][];
const draw = (node: ReactNode) => act(async () => { root.render(node); for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)); });
const home = (toApprove?: number | null) => draw(<MinistryHome name="Sample" toApprove={toApprove} now="2026-12-07T09:00:00Z" />);
const says = (text: string) => expect(box.textContent).toContain(text), never = (text: string | RegExp) => typeof text === "string" ? expect(box.textContent).not.toContain(text) : expect(box.textContent).not.toMatch(text);
beforeEach(() => { at.path = "/moe/dashboard"; at.flags = {}; answers = { "/api/moe/dashboard": national(), "/api/moe/delivery-compliance": summary([]), "/api/moe/submissions": [], "/api/moe/intervention-impact": { national: { totalInterventions: 0, avgOutcomeDelta: null, avgOutcomeEffectSize: null }, byDistrict: [] }, "/api/moe/placements": { totalStudentsPlaced: 0, averageAiConfidence: null, nationalOverrideRate: null, mostCommonPlacementBand: null, byDistrict: [] } }; sent = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { if (init?.method) { sent.push([url, JSON.parse(String(init.body ?? "{}"))]); return Response.json({}); } return url in answers ? Response.json(answers[url]) : new Response("{}", { status: 500 }); });
  box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("Home", () => {
  it("says in how many schools lessons are taught, and that nothing is waiting", async () => { await home(); says("Lessons are being taught in 2 of 3 schools"); says("Nothing is waiting."); says("of 10 due so far"); expect(box.querySelector("[data-testid=moe-stats-loaded]")).not.toBeNull(); });
  it("an empty country is told in words, with no percentage", async () => {
    answers["/api/moe/dashboard"] = national({ schools: 0, districts: 0, students: 0, scheduledWork: { total: 0, delivered: 0 }, decisionIntelligence: { ...national().decisionIntelligence, readinessDeliverySummary: { schools: 0, schoolsWithDeliveredLessons: 0 } } });
    await home(); for (const text of ["No school has joined yet", "None planned yet", "No district has a school yet", "No quiz results", "No county figures yet"]) says(text); never("%");
  });
  it("no reported lesson and a count that failed are two different things", async () => {
    const data = national(); data.decisionIntelligence.readinessDeliverySummary.schoolsWithDeliveredLessons = 0; answers["/api/moe/dashboard"] = data; await home(); says("No school has reported lessons yet");
    await draw(null); answers["/api/moe/dashboard"] = { ...national(), decisionIntelligence: null }; await home(); says("Lessons could not be counted"); never("No school has reported");
  });
  it("a failed answer never becomes 0 or 'nothing'", async () => { answers = {}; await home(null); for (const text of ["could not load", "The papers from schools could not load", "The districts could not load", "could not be counted"]) says(text); never(/\b0\b/); never("Nothing is waiting"); never("No district"); });
  it("lists only districts that fell behind, never one with nothing planned", async () => {
    answers["/api/moe/delivery-compliance"] = summary([district("a", "Alpha", 0, 0), district("b", "Beta", 10, 2), district("c", "Gamma", 10, 9), district("d", "No schools", 10, 0, 0)]); await home();
    const list = box.querySelector("[aria-labelledby=look-heading]")!.textContent!; expect(list).toContain("Beta"); for (const text of ["Alpha", "Gamma", "No schools"]) expect(list).not.toContain(text); expect(list).toContain("1 district has nothing planned yet"); expect(box.querySelector('a[href="/moe/districts/b"]')).not.toBeNull();
  });
  it("names a small county without its numbers, and a subject without enough pupils without a mark", async () => {
    answers["/api/moe/dashboard"] = { ...national(), countyBreakdown: [{ county: "Bomi", suppressed: true, studentCount: null, metrics: null }, { county: "Bong", suppressed: false, studentCount: 40, metrics: { masteryAvg: 0.61 } }], decisionIntelligence: { ...national().decisionIntelligence, subjectResults: [{ subject: "MATH", averageQuizScorePct: 62, attempts: 40 }, { subject: "SCIENCE", averageQuizScorePct: null, attempts: 3 }] } }; await home();
    for (const text of ["Too few pupils to show: Bomi.", "61% average level", "40 quizzes taken", "Not enough results yet"]) says(text);
  });
  it("counts the papers and actions that wait", async () => { answers["/api/moe/submissions"] = [{ id: "1", status: "SUBMITTED" }, { id: "2", status: "UNDER_REVIEW" }, { id: "3", status: "ACKNOWLEDGED" }]; await home(1); says("2 papers from schools"); says("1 action to approve"); never("Nothing is waiting"); });
});

describe("the other pages", () => {
  it("a district with nothing planned is not low anywhere", async () => {
    expect(standing(district("a", "A", 0, 0))).toBe("NOTHING_PLANNED"); expect(standing(district("a", "A", 5, 0))).toBe("LOOK"); answers["/api/moe/delivery-compliance"] = summary([district("d1", "Alpha", 0, 0)]);
    for (const page of [<Districts key="1" />, <District key="2" />, <Taught key="3" />]) { await draw(null); await draw(page); says("Nothing planned yet"); never("Needs a look"); never("0%"); }
  });
  it("the downloaded table says when there is no data, and keeps a name a name", () => { const csv = taughtCsv([district("a", "=1+1", 0, 0), district("b", "Beta", 4, 1)]); expect(csv).toContain('"\'=1+1"'); expect(csv).toContain("No data yet"); expect(csv).toContain('"25.00"'); });
  it("every page says so when its answer fails", async () => { answers = {}; for (const page of [<Districts key="1" />, <District key="2" />, <Taught key="3" />, <Alerts key="4" />, <Curriculum key="5" />, <Coverage key="6" />, <Papers key="7" />, <Figures key="8" />]) { await draw(null); await draw(page); says("could not load"); never(/\b0%/); } });
  it("More figures shows no invented rate for an empty country, and hides small districts", async () => { answers["/api/moe/placements"] = { totalStudentsPlaced: null, averageAiConfidence: null, nationalOverrideRate: null, mostCommonPlacementBand: null, byDistrict: [{ districtId: "a", districtName: "Alpha", suppressed: true, studentsPlaced: null, overrideRate: null, avgAiConfidence: null, topOverrideReason: null }] }; await draw(<Figures />); says("No exam taken yet"); says("Too few pupils to show"); never("0%"); });
  it("offers no download with a line for each pupil", async () => { await draw(<Exports districts={["Bong"]} />); expect([...box.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/api/moe/export/national", "/api/moe/export/district/Bong", "/api/moe/export/summary-pdf"]); });
  it("sends a paper back only with a reason", async () => {
    answers["/api/moe/submissions"] = [{ id: "p1", schoolId: "s", schoolName: "A School", submittedBy: "Head", type: "OTHER", title: "Term paper", description: null, fileUrl: "/f", status: "SUBMITTED", moeNotes: null, submittedAt: "2026-12-01T00:00:00Z" }]; await draw(<Papers />);
    const back = [...box.querySelectorAll("button")].find((row) => row.textContent === "Send back")!; expect(back.disabled).toBe(true);
    const area = box.querySelector("textarea")!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Page two is missing"); area.dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { back.click(); });
    expect(sent).toEqual([["/api/moe/submissions/p1/review", { status: "RETURNED", moeNotes: "Page two is missing" }]]);
  });
});

describe("the menu", () => {
  const all = { isActionGovernanceEnabled: true, isAutonomousMemoryEnabled: true, isAutonomousOptimizationEnabled: true, isNationalTrendAnalysisEnabled: true };
  it("leaves out each page that is switched off, or that the person cannot open", () => {
    expect(ministryPagesOff({ isPlatformAdmin: true })).toEqual(["/moe/approvals", "/moe/detectors", "/moe/memory", "/moe/optimization"]); at.flags = all; expect(ministryPagesOff({ isPlatformAdmin: true })).toEqual([]); expect(ministryPagesOff({})).toEqual(["/moe/approvals", "/moe/detectors"]);
  });
  it("shows the approvals link only when it is on", async () => { at.path = "/moe/submissions"; await draw(<MinistryShell name="A" email={null} off={["/moe/approvals"]}><p>x</p></MinistryShell>); expect(box.querySelector('a[href="/moe/approvals"]')).toBeNull(); await draw(<MinistryShell name="A" email={null}><p>x</p></MinistryShell>); expect(box.querySelector('a[href="/moe/approvals"]')).not.toBeNull(); });
  it("fills the screen for the live view, which has a way back", async () => { at.path = "/moe/live"; await draw(<MinistryShell name="A" email={null}><p>x</p></MinistryShell>); expect(box.querySelector("nav")).toBeNull(); expect(fs.readFileSync("components/moe/LiveDashboardClient.tsx", "utf8")).toContain('href="/moe/dashboard"'); });
  it("lights the right place", () => { expect(["/moe/compliance", "/moe/districts/x", "/moe/curriculum/coverage", "/moe/exports", "/moe/certifications/x", "/moe/policies", "/moe/more"].map(activeMinistryTab)).toEqual(["SCHOOLS", "SCHOOLS", "CURRICULUM", "REPORTS", "REPORTS", "MORE", "MORE"]); });
  it("every address in the menu and every old address still has a page", () => {
    const old = ["alerts", "approvals", "certifications/[id]", "compliance", "curriculum", "curriculum/coverage", "dashboard", "detectors", "districts", "districts/[districtId]", "exports", "live", "login", "memory", "onboarding", "optimization", "policies", "reports/narrative", "submissions"].map((path) => `/moe/${path}`);
    for (const href of [...old, ...MINISTRY_TABS.flatMap((tab) => [tab.href, ...(tab.pages ?? []).map((page) => page.href)]), ...MORE_PAGES.map((page) => page.href)]) expect(fs.existsSync(`app${href}/page.tsx`), href).toBe(true);
  });
  it("never says the Ministry approved or adopted LiberiaLearn", () => { const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((row) => row.isDirectory() ? files(`${dir}/${row.name}`) : [`${dir}/${row.name}`]); for (const file of [...files("app/moe"), ...files("components/ministry")]) expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/(approved|adopted|endorsed) by the ministry|ministry[- ](approved|adopted|endorsed)/i); });
});
