"use client";

import { useState, type ReactNode } from "react";
import { MoeDistrictLeagueSection } from "@/components/league/MoeDistrictLeagueSection";
import { percent, plain } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { TeacherContentPanel } from "@/components/moe/TeacherContentPanel";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { WaecMoePanel } from "@/components/waec/WaecPanels";

type Num = number | null;
type Scored = { districtId: string; districtName: string; compositeScore: number };
type Compared = { averageQuizScorePct: Num; tooFewPupils?: boolean; deliveryRatePct: Num; activeRatePct: Num; districtName: string };
type Figures = {
  examStats: { totalExamsPublished: Num; nationalPassRate: Num; certificationIssued: Num; flaggedAttempts: Num; subjectBreakdown: { subject: string; attempts: number; passRate: Num }[] };
  productMetrics: { nationalLessonCompletionRate: Num; nationalExamPassRate: Num; nationalGuardianEngagementRate: Num; interventionImpactRate: Num; topPerformingDistricts: Scored[]; lowestPerformingDistricts: Scored[] };
  multimediaAnalytics: { lessonModeUsage: { mode: string; count: number; percentage: number }[]; studentEngagement: { activeLearners: number; lessonInteractions: number }; audioUsage: { playbackStarts: number; generated: number; estimatedCostUsd: number }; videoUsage: { playbackStarts: number; active: number } } | null;
  decisionIntelligence: { districtComparisons: (Compared & { districtId: string; schoolCount: number })[]; schoolComparisons: (Compared & { schoolId: string; schoolName: string })[]; subjectWeaknessHeatmap: { subject: string; districtId: string; districtName: string; averageQuizScorePct: Num }[]; curriculumAdoptionTrends: { subject: string; scheduledLessons: number; deliveredLessons: number }[]; readinessDeliverySummary: { schoolsWithActivity: number; nationalActiveRatePct: Num } } | null;
};
type Support = { national: { totalInterventions: number; avgOutcomeDelta: Num; avgOutcomeEffectSize: Num } };
type Placed = { totalStudentsPlaced: Num; averageAiConfidence: Num; nationalOverrideRate: Num; mostCommonPlacementBand: string | null; byDistrict: { districtId: string; districtName: string; suppressed?: boolean; studentsPlaced: Num; overrideRate: Num; avgAiConfidence: Num; topOverrideReason: string | null }[] };
const TOO_FEW = "Too few pupils to show";
const MODES: Record<string, string> = { read: "Reading", slides: "Slides", listen: "Listening" };

function Box({ title, says, children }: { title: string; says?: string; children: ReactNode }) {
  return <section className="home-panel" aria-label={title}><h2>{title}</h2>{says && <p>{says}</p>}{children}</section>;
}
const Rows = ({ rows }: { rows: [string, string][] }) => <dl className="ministry-rows">{rows.map(([words, value]) => <div key={words}><dt>{words}</dt><dd>{value}</dd></div>)}</dl>;
function Table({ heads, rows, none }: { heads: string[]; rows: (string | number)[][]; none: string }) {
  return !rows.length ? <p>{none}</p> : <div className="ministry-table"><table><thead><tr>{heads.map((head) => <th key={head} scope="col">{head}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}><th scope="row">{row[0]}</th>{row.slice(1).map((cell, place) => <td key={place}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
const Wait = ({ data, what }: { data: unknown; what: string }) => (data === undefined ? <p role="status">Loading…</p> : <p>{what} could not load.</p>);

/** The figures that were on the old Ministry Home and are not needed every day. None was dropped. */
export default function MinistryFiguresPage() {
  const { data } = useAnswer<Figures>("/api/moe/dashboard", (body) => !!body.examStats && !!body.productMetrics);
  const { data: support } = useAnswer<Support>("/api/moe/intervention-impact", (body) => !!body.national);
  const { data: placed } = useAnswer<Placed>("/api/moe/placements", (body) => Array.isArray(body.byDistrict));
  const [report, setReport] = useState<"" | "working" | "failed">("");
  async function makeReport() {
    setReport("working");
    try { const res = await fetch("/api/moe/reports/generate", { method: "POST" }), body = await res.json(); if (!res.ok || !body?.canvaUrl) throw new Error("unavailable"); window.open(body.canvaUrl, "_blank", "noopener,noreferrer"); setReport(""); } catch { setReport("failed"); }
  }
  const compared = data?.decisionIntelligence, media = data?.multimediaAnalytics, rates = data?.productMetrics, exams = data?.examStats;
  const compare = (row: Compared) => [percent(row.averageQuizScorePct, row.tooFewPupils ? TOO_FEW : undefined), percent(row.deliveryRatePct), percent(row.activeRatePct)];
  return <div className="home"><header className="parent-top"><h1>More figures</h1><p>Totals for the country. No pupil is named here.</p></header><div className="parent-stack">
    <Box title="Exams">{!exams ? <Wait data={data} what="The exam figures" /> : <><Rows rows={[["Exams given out", plain(exams.totalExamsPublished)], ["Passed", percent(exams.nationalPassRate, exams.subjectBreakdown.length ? TOO_FEW : "No exam taken yet")], ["Certificates", plain(exams.certificationIssued)], ["Tries to check again", plain(exams.flaggedAttempts)]]} />
      <Table heads={["Subject", "Tries", "Passed"]} none="No exam has been taken yet." rows={exams.subjectBreakdown.map((row) => [subjectLabel(row.subject), row.attempts, percent(row.passRate, row.attempts ? TOO_FEW : undefined)])} /></>}</Box>
    <div className="parent-two">
      <Box title="Finishing and taking part">{!rates ? <Wait data={data} what="These figures" /> : <Rows rows={[["Lessons finished", percent(rates.nationalLessonCompletionRate)], ["Exams passed", percent(rates.nationalExamPassRate)], ["Parents taking part", percent(rates.nationalGuardianEngagementRate)], ["Better after extra help", percent(rates.interventionImpactRate)], ["Schools with activity", compared ? plain(compared.readinessDeliverySummary.schoolsWithActivity) : "Not known"], ["Pupils active", compared ? percent(compared.readinessDeliverySummary.nationalActiveRatePct) : "Not known"]]} />}</Box>
      <Box title="Extra help for pupils">{!support ? <Wait data={support} what="The help figures" /> : <Rows rows={[["Times help was suggested", plain(support.national.totalInterventions)], ["Average change after help", plain(support.national.avgOutcomeDelta, "No data yet")], ["Size of the change", plain(support.national.avgOutcomeEffectSize, "No data yet")]]} />}</Box>
    </div>
    <Box title="Subjects, planned and taught">{!compared ? <Wait data={data} what="The subjects" /> : <Table heads={["Subject", "Lessons taught", "Lessons planned"]} none="Nothing planned yet." rows={compared.curriculumAdoptionTrends.map((row) => [subjectLabel(row.subject), row.deliveredLessons, row.scheduledLessons])} />}</Box>
    <Box title="Subjects by district" says="Average quiz mark where results are lowest. A district needs results from at least five pupils to be listed.">{!compared ? <Wait data={data} what="The results" /> : <Table heads={["Subject", "District", "Average"]} none="No results to show yet." rows={compared.subjectWeaknessHeatmap.map((row) => [subjectLabel(row.subject), row.districtName, percent(row.averageQuizScorePct)])} />}</Box>
    <Box title="Districts side by side">{!compared ? <Wait data={data} what="The districts" /> : <Table heads={["District", "Average quiz mark", "Lessons taught", "Pupils active"]} none="No district figures yet." rows={compared.districtComparisons.map((row) => [row.districtName, ...compare(row)])} />}</Box>
    <Box title="Schools side by side">{!compared ? <Wait data={data} what="The schools" /> : <Table heads={["School", "District", "Average quiz mark", "Lessons taught", "Pupils active"]} none="No school figures yet." rows={compared.schoolComparisons.map((row) => [row.schoolName, row.districtName, ...compare(row)])} />}</Box>
    <Box title="District scores" says="One number made from several figures. Read it with the figures themselves.">{!rates ? <Wait data={data} what="The scores" /> : <Table heads={["District", "Score", "List"]} none="No district has a score yet." rows={[...rates.topPerformingDistricts.map((row) => [row.districtName, row.compositeScore.toFixed(1), "Highest"]), ...rates.lowestPerformingDistricts.map((row) => [row.districtName, row.compositeScore.toFixed(1), "Lowest"])]} />}</Box>
    <Box title="Placement tests" says="Which level pupils were placed in, and how often a teacher changed it.">{!placed ? <Wait data={placed} what="The placement figures" /> : <><Rows rows={[[placed.byDistrict.some((row) => row.suppressed) ? "Pupils placed, in the districts shown" : "Pupils placed", plain(placed.totalStudentsPlaced, "Too few pupils to show")], ["Changed by a teacher", percent(placed.nationalOverrideRate)], ["How sure the computer was", percent(placed.averageAiConfidence)], ["Most common level", placed.mostCommonPlacementBand ?? "No data yet"]]} />
      <Table heads={["District", "Pupils placed", "Changed by a teacher", "How sure the computer was", "Most common reason"]} none="No pupil has been placed yet." rows={placed.byDistrict.map((row) => (row.suppressed ? [row.districtName, "Too few pupils to show", "", "", ""] : [row.districtName, plain(row.studentsPlaced), percent(row.overrideRate), percent(row.avgAiConfidence), row.topOverrideReason ?? "None shared by enough pupils"]))} /></>}</Box>
    <Box title="Reading, slides and listening" says="How lessons were used in the last 30 days.">{!media ? <Wait data={data} what="These figures" /> : <><Rows rows={[["Pupils learning", plain(media.studentEngagement.activeLearners)], ["Times a lesson was used", plain(media.studentEngagement.lessonInteractions)], ["Times audio was played", plain(media.audioUsage.playbackStarts)], ["Audio files made", plain(media.audioUsage.generated)], ["Cost of the computer voice", `$${media.audioUsage.estimatedCostUsd.toFixed(4)}`], ["Times a video was played", plain(media.videoUsage.playbackStarts)], ["Videos in use", plain(media.videoUsage.active)]]} />
      <Table heads={["Way of learning", "Times", "Share"]} none="No lesson was used yet." rows={media.lessonModeUsage.map((row) => [MODES[row.mode] ?? row.mode, row.count.toLocaleString("en-GB"), media.lessonModeUsage.some((one) => one.count) ? percent(row.percentage) : "No data yet"])} /></>}</Box>
    <WaecMoePanel /><MoeDistrictLeagueSection /><TeacherContentPanel />
    <Box title="Progress report" says="Makes a report page in Canva that you can change and print."><InteractiveButton onClick={() => void makeReport()} disabled={report === "working"}>{report === "working" ? "Making the report…" : "Make the report"}</InteractiveButton>{report === "failed" && <p role="alert">The report could not be made. Try again later.</p>}</Box>
  </div></div>;
}
