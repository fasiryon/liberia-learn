"use client";

import Link from "next/link";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { NotificationBell } from "@/components/NotificationBell";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { APPROVALS_HREF } from "@/lib/moe/ministryNavigation";
import { count, percent, plain, readableTaught, standing, type Taught } from "./figures";
import { useAnswer } from "./useAnswer";

const SHOWN = 5, LIST_LIMIT = 200, TIME = "Africa/Monrovia";
type County = { county: string; suppressed: boolean; studentCount: number | null; metrics: { masteryAvg: number | null } | null };
type National = {
  schools: number | null; districts: number | null; students: number | null; scheduledWork: { total: number | null; delivered: number | null }; countyBreakdown: County[];
  decisionIntelligence: { subjectResults: { subject: string; averageQuizScorePct: number | null; attempts: number }[]; readinessDeliverySummary: { schools: number; schoolsWithDeliveredLessons: number } } | null;
};
type Paper = { id: string; status: string };

function Fact({ value, words, note, href }: { value: string; words: string; note?: string; href: string }) {
  return <li><Link href={href}><span>{words}</span><b data-unknown={!/\d/.test(value) || undefined}>{value}</b>{note && <small>{note}</small>}</Link></li>;
}

/** The first thing to know. A failed answer is said, and is never "no school". */
function headline(national: National | null) {
  const taught = national?.decisionIntelligence?.readinessDeliverySummary;
  if (!national) return { title: "The country's figures could not load", says: "Nothing here is shown as zero. Try again in a moment." };
  if (!taught) return { title: "Lessons could not be counted", says: "It is not known in how many schools lessons are being taught." };
  if (!taught.schools) return { title: "No school has joined yet", says: "Schools appear here once they are set up." };
  if (!taught.schoolsWithDeliveredLessons) return { title: "No school has reported lessons yet", says: `${count(taught.schools, "school is", "schools are")} set up. A lesson counts once its teacher marks it as taught.` };
  return { title: `Lessons are being taught in ${taught.schoolsWithDeliveredLessons} of ${count(taught.schools, "school")}`, says: "In the last 30 days." };
}

export function MinistryHome({ name, toApprove, now }: { name: string | null; toApprove?: number | null; now: string }) {
  const { data: national, again } = useAnswer<National>("/api/moe/dashboard", (body) => !!body.scheduledWork && Array.isArray(body.countyBreakdown));
  const { data: taught } = useAnswer<Taught>("/api/moe/delivery-compliance", readableTaught);
  const { data: papers } = useAnswer<Paper[]>("/api/moe/submissions", Array.isArray);
  const day = new Date(now), hours = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIME, hour: "2-digit", hourCycle: "h23" }).format(day));
  const hero = national === undefined ? null : headline(national);
  const waiting = papers?.filter((row) => row.status === "SUBMITTED" || row.status === "UNDER_REVIEW").length ?? 0;
  const placed = taught?.byDistrict.filter((row) => row.schoolCount > 0) ?? [], look = placed.filter((row) => standing(row) === "LOOK").sort((a, b) => a.compliancePct! - b.compliancePct!), unplanned = placed.filter((row) => standing(row) === "NOTHING_PLANNED").length;
  const counties = national?.countyBreakdown ?? [], shown = counties.filter((row) => !row.suppressed), hidden = counties.filter((row) => row.suppressed);
  const subjects = national?.decisionIntelligence?.subjectResults, work = national?.scheduledWork;

  return <div className="home admin-home" data-testid={national === undefined ? undefined : "moe-stats-loaded"} aria-busy={national === undefined}>
    <header className="home-top"><div><h1>{hours < 12 ? "Good morning" : hours < 17 ? "Good afternoon" : "Good evening"}{name ? `, ${name}` : ""}</h1>
      <p>{day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: TIME })} · All of Liberia</p></div><div className="staff-home-tools"><NotificationBell tactile /></div></header>
    <div className="home-grid">
      <section className="pdv2-hero home-next" aria-labelledby="first-heading"><div className="home-next-words"><h2 id="first-heading">{hero?.title ?? "Loading the country's figures…"}</h2>{hero && <p>{hero.says}</p>}
        {hero && <div className="pdv2-hero-actions">{national ? <InteractiveButton primary href="/moe/compliance">See lessons by district</InteractiveButton> : <InteractiveButton primary onClick={again}>Try again</InteractiveButton>}</div>}</div></section>

      <section className="admin-facts" aria-label="The country"><ul className="staff-facts">
        <Fact words="Schools" href="/moe/districts" value={national === undefined ? "…" : plain(national?.schools)} note={typeof national?.districts === "number" ? `in ${count(national.districts, "district")}` : undefined} />
        <Fact words="Pupils" href="/moe/districts" value={national === undefined ? "…" : plain(national?.students)} />
        <Fact words="Lessons taught" href="/moe/compliance" value={national === undefined ? "…" : work?.total === 0 ? "None planned yet" : plain(work?.delivered)} note={work?.total ? `of ${plain(work.total)} due so far` : undefined} />
      </ul></section>

      <div className="home-side">
        <section className="home-panel" aria-labelledby="waiting-heading"><h2 id="waiting-heading">Waiting for you</h2>
          {papers === undefined ? <p role="status">Loading…</p> : papers === null ? <p>The papers from schools could not load.</p> : waiting ? <><p className="parent-big">{papers.length >= LIST_LIMIT ? `${waiting} or more papers` : count(waiting, "paper")} from schools</p><InteractiveButton primary href="/moe/submissions">Read them</InteractiveButton></> : !toApprove && toApprove !== null && <p>Nothing is waiting.</p>}
          {toApprove === null ? <p>The actions to approve could not be counted.</p> : !!toApprove && <><p className="parent-big">{count(toApprove, "action")} to approve</p><InteractiveButton href={APPROVALS_HREF}>See them</InteractiveButton></>}
        </section>
        <section className="home-panel" aria-labelledby="subjects-heading"><h2 id="subjects-heading">How subjects are going</h2>
          {national === undefined ? <p role="status">Loading…</p> : !subjects ? <p>The quiz results could not load.</p> : !subjects.length ? <p>No quiz results in the last 30 days.</p> :
            <><p>Average quiz mark, last 30 days</p><ul className="home-list">{subjects.map((row) => <li key={row.subject}><div className="home-row"><span><b>{subjectLabel(row.subject)}</b><small>{count(row.attempts, "quiz taken", "quizzes taken")}</small></span><strong className="home-state">{percent(row.averageQuizScorePct, "Not enough results yet")}</strong></div></li>)}</ul></>}
        </section>
      </div>

      <div className="home-main">
        <section className="home-panel" aria-labelledby="look-heading"><h2 id="look-heading">Districts that need a look</h2>
          {taught === undefined ? <p role="status">Loading…</p> : taught === null ? <p>The districts could not load.</p> : !placed.length ? <p>No district has a school yet.</p> : look.length ? <><p>Fewer than 6 in 10 of the lessons due were taught.</p>
            <ul className="home-list">{look.slice(0, SHOWN).map((row) => <li key={row.districtId}><Link className="home-row" href={`/moe/districts/${encodeURIComponent(row.districtId)}`}><span><b>{row.districtName}</b><small>{count(row.schoolCount, "school")}</small></span><span className="staff-tag">{row.scheduledWorkDelivered} of {row.scheduledWorkTotal} taught</span></Link></li>)}</ul>{look.length > SHOWN && <p>Showing {SHOWN} of {look.length}.</p>}</>
            : unplanned === placed.length ? <p>Nothing planned yet in any district.</p> : <p>No district is far behind with its lessons.</p>}
          {unplanned > 0 && unplanned < placed.length && <p>{count(unplanned, "district has", "districts have")} nothing planned yet.</p>}
          <InteractiveButton href="/moe/districts">See all districts</InteractiveButton></section>
        <section className="home-panel" aria-labelledby="counties-heading"><h2 id="counties-heading">Counties</h2>
          {national === undefined ? <p role="status">Loading…</p> : !counties.length ? <p>No county figures yet.</p> : <>
            {shown.length > 0 && <ul className="home-list">{shown.map((row) => <li key={row.county}><div className="home-row"><span><b>{row.county}</b><small>{row.studentCount === null ? "Pupils not known" : count(row.studentCount, "pupil")}</small></span><strong className="home-state">{row.metrics?.masteryAvg == null ? "No results yet" : `${percent(row.metrics.masteryAvg * 100)} average level`}</strong></div></li>)}</ul>}
            {hidden.length > 0 && <p><b>Too few pupils to show:</b> {hidden.map((row) => row.county).join(", ")}.</p>}</>}
        </section>
      </div>
    </div>
  </div>;
}
