"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { useStudentIdentity } from "@/components/student/StudentShellV2";
import { WAEC_MIN_GRADE } from "@/lib/waec/eligibility";
import { GovernedActivity } from "./GovernedActivity";
import { useLearnRead, useOnline } from "./useLearnRead";
import { classHref, classMeta, validStudentClasses, type StudentClasses } from "@/components/student/classes/classesPresentation";
import { ageBand, dueLabel, learnPlaces, learnTarget, subjectName, validDiscovery, type LearnDiscovery, type LearnRead, type SectionAvailability } from "./learnPresentation";

type View = "loading" | "rows" | "empty" | "unavailable" | "restricted" | "signed-out";

/** Combines the request state with the server's own section availability. */
function sectionView(read: LearnRead<LearnDiscovery>, availability: SectionAvailability | undefined): View {
  if (read.state === "loading") return "loading";
  if (read.state === "restricted" || read.state === "signed-out") return read.state;
  if (!read.data || !availability) return "unavailable";
  return availability === "current" ? "rows" : availability;
}

/**
 * Loading/failed/restricted/empty copy for one section. Never presents a
 * failure as empty, and an empty answer is only stated as current while the
 * snapshot is current: after a failed refresh or while offline it is history.
 */
function SectionState({ view, read, what, empty, reason, unknown }: { view: View; read: LearnRead<LearnDiscovery>; what: string; empty: ReactNode; reason?: string; unknown: boolean }) {
  if (view === "loading") return <p role="status" className="pdv2-meta">Loading {what}…</p>;
  if (view === "restricted" || view === "signed-out") return <p className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">{view === "restricted" ? "Restricted" : "Signed out"}</span> {read.error}</p>;
  if (view === "unavailable") return <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Unavailable</span> {reason ?? `Your ${what} could not load. This does not mean you have none.`}</p>;
  if (unknown && view === "empty") return <StaleNotice>When last checked, you had no {what}. Your current {what} could not be checked, so this may have changed.</StaleNotice>;
  if (unknown) return <StaleNotice>Your {what} could not be checked just now. These are from the last check and may have changed.</StaleNotice>;
  if (view === "empty") return <p className="pdv2-learn-empty">{empty}</p>;
  return null;
}

function StaleNotice({ children }: { children: ReactNode }) {
  return <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Last checked earlier</span> {children}</p>;
}

/** Server-decided open/unavailable state; the server's reason is shown as given. */
function RowAction({ item, label, name }: { item: { state: "open" | "unavailable"; locked: boolean; href: string | null; reason?: string }; label: string; name: string }) {
  if (item.state === "open" && !item.locked && learnTarget(item.href)) return <InteractiveButton href={item.href} aria-label={`${label}: ${name}`}>Open →</InteractiveButton>;
  return <span className="pdv2-learn-locked">{item.locked ? "Locked" : "Unavailable"}</span>;
}

/**
 * The learner's enrolled classes from the enrollment authority (`GET /api/student/classes`);
 * never derived from lesson subjects. A transient failure keeps last-loaded rows marked
 * as history; a 401/403 drops them (useLearnRead clears data on authorization failures).
 */
function MyClasses({ read, unknown, limit }: { read: LearnRead<StudentClasses>; unknown: boolean; limit: number }) {
  const rows = read.data?.classes ?? [];
  return <div role="group" aria-labelledby="my-classes-heading">
    <h3 className="pdv2-subhead" id="my-classes-heading">My classes</h3>
    {read.state === "loading" && <p role="status" className="pdv2-meta">Loading your classes…</p>}
    {(read.state === "restricted" || read.state === "signed-out") && <p className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">{read.state === "restricted" ? "Restricted" : "Signed out"}</span> {read.error}</p>}
    {read.state === "error" && !read.data && <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Unavailable</span> Your classes could not load. This does not mean you have none.</p>}
    {read.data && unknown && (rows.length
      ? <StaleNotice>Your classes could not be checked just now. These are from the last check and may have changed.</StaleNotice>
      : <StaleNotice>When last checked, no classes were listed for you. Your current classes could not be checked, so this may have changed.</StaleNotice>)}
    {read.data && !unknown && rows.length === 0 && <p className="pdv2-learn-empty">No classes are listed for you yet. Your teacher or school adds you to classes.</p>}
    {rows.length > 0 && <ul className="pdv2-plan-list">{rows.slice(0, limit).map((row) => <li key={row.classId}>
      <div><p className="pdv2-meta">{classMeta(row)}{row.teacher ? ` · ${row.teacher}` : ""}{unknown ? " · Last loaded" : ""}</p><p className="pdv2-row-title">{row.className}</p></div>
      <InteractiveButton href={classHref(row.classId)} aria-label={`Open class: ${row.className}`}>Open →</InteractiveButton>
    </li>)}</ul>}
    <div className="pdv2-support-actions">
      <InteractiveButton href="/student/classes">All my classes →</InteractiveButton>
    </div>
  </div>;
}

export function LearnV2() {
  const identity = useStudentIdentity();
  const young = ageBand(identity.grade) === "young";
  const limit = young ? 3 : 5;
  // A list that has its own page shows three rows here, so the page stays short.
  const short = 3;
  const online = useOnline();
  const [read, reload] = useLearnRead<LearnDiscovery>("/api/student/learn", validDiscovery);
  const [classes, reloadClasses] = useLearnRead<StudentClasses>("/api/student/classes", validStudentClasses);
  const [refreshing, setRefreshing] = useState(false);
  // Refresh and reconnect re-check every protected read, so a revoked session never leaves class rows behind.
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await Promise.all([reload(), reloadClasses()]); } finally { setRefreshing(false); }
  }, [reload, reloadClasses]);
  useEffect(() => {
    const reconnect = () => void refresh();
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [refresh]);

  const model = read.data;
  // Current status is unknown after a failed refresh or while offline; retained rows are history.
  const unknown = read.stale || (!online && read.data != null);
  const stale = unknown ? " · Last loaded" : "";
  const unitsView = model?.activeUnits.eligibility === "not_enrolled" && (read.state === "ready" || read.stale) ? "not-enrolled" : sectionView(read, model?.activeUnits.eligibility === "unavailable" ? "unavailable" : model?.activeUnits.availability);
  const lessonsView = sectionView(read, model?.lessons.availability);
  const workView = sectionView(read, model?.assignedWork.availability);
  const checksView = sectionView(read, model?.checks.availability);
  const resourcesView = sectionView(read, model?.resources.availability);
  const completion = new Map((model?.subjectCompletion ?? []).map((row) => [row.subject, row]));
  const closed = identity.closed ?? [];
  const places = learnPlaces(identity.grade, WAEC_MIN_GRADE).filter((place) => !closed.includes(place.href));
  const destinations = (model?.resources.destinations ?? []).filter((row) => learnTarget(row.href));

  return <main className="pdv2-today pdv2-learn" aria-labelledby="learn-heading">
    <header className="pdv2-topbar">
      <div><p className="pdv2-eyebrow">Learn</p><h1 id="learn-heading">{young ? "Let's learn" : "Your learning"}</h1></div>
      <div className="pdv2-top-actions">
        {online ? <span className="pdv2-status">Connected</span> : <p role="status" className="pdv2-offline-note"><span className="pdv2-badge pdv2-badge-warn">Offline</span> Lists show what was last loaded</p>}
        <InteractiveButton onClick={() => void refresh()} disabled={refreshing} aria-busy={refreshing}>{refreshing ? "Checking…" : "Refresh"}</InteractiveButton>
      </div>
    </header>

    <GovernedActivity />

    <div className="pdv2-learn-grid">
      <section className="pdv2-plan pdv2-learn-path" aria-labelledby="path-heading">
        <h2 id="path-heading">Your learning path</h2>

        <MyClasses read={classes} unknown={classes.stale || (!online && classes.data != null)} limit={short} />

        <h3 className="pdv2-subhead" id="units-heading">Units this week</h3>
        {unitsView === "not-enrolled"
          ? unknown ? <StaleNotice>When last checked, you were not enrolled in a class. Your current classes could not be checked, so this may have changed.</StaleNotice>
            : <p className="pdv2-learn-empty">You are not enrolled in a class yet, so no units are shown. Ask your teacher.</p>
          : <SectionState unknown={unknown} view={unitsView} read={read} what="units" empty="No units are scheduled for your class this week." />}
        {unitsView === "rows" && model && <ul className="pdv2-plan-list">{model.activeUnits.items.slice(0, limit).map((unit) => {
          const done = completion.get(unit.subject);
          return <li key={unit.unitId}>
            <div><p className="pdv2-meta">{subjectName(unit.subject)}{done && done.total > 0 ? ` · ${done.completed} of ${done.total} scheduled lessons completed` : ""}{stale}</p><p className="pdv2-row-title">{unit.title}</p>{unit.reason && <p>{unit.reason}</p>}</div>
            <RowAction item={unit} label="Open unit" name={unit.title} />
          </li>;
        })}</ul>}

        <h3 className="pdv2-subhead" id="library-heading">Lesson library</h3>
        <SectionState unknown={unknown} view={lessonsView} read={read} what="lessons" empty="No lessons are published for your grade and classes yet. Your teacher can still assign work." />
        {lessonsView === "rows" && model && <p className="pdv2-meta">{model.lessons.total} lesson{model.lessons.total === 1 ? "" : "s"} available to you.{stale} Published lessons for your grade, by subject; not all are assigned to your classes.</p>}
        <InteractiveButton href="/student/lessons">{young ? "Browse lessons" : "Browse the lesson library"} →</InteractiveButton>
      </section>

      <div className="pdv2-context-column">
        <section aria-labelledby="assigned-heading">
          <p className="pdv2-eyebrow">Required</p>
          <h2 id="assigned-heading">Assigned work</h2>
          <SectionState unknown={unknown} view={workView} read={read} what="assignments" empty="No assignments right now." />
          {workView === "rows" && model && <ul className="pdv2-plan-list">{model.assignedWork.items.slice(0, short).map((item) => <li key={item.id}>
            <div><p className="pdv2-meta">{subjectName(item.subject)}</p><p className="pdv2-row-title">{item.title}</p><p>{dueLabel(item.dueAt)}{stale}</p>{item.reason && <p>{item.reason}</p>}</div>
            <RowAction item={item} label="Open assignment" name={item.title} />
          </li>)}</ul>}
          <div className="pdv2-support-actions"><InteractiveButton href="/student/assignments">All assignments →</InteractiveButton></div>
        </section>

        <section aria-labelledby="checks-heading">
          <h2 id="checks-heading">Checks</h2>
          <SectionState unknown={unknown} view={checksView} read={read} what="checks" reason={model?.checks.reason} empty="No checks are open for you right now." />
          {checksView === "rows" && model && <ul className="pdv2-plan-list">{model.checks.items.slice(0, closed.includes("/student/exams") ? limit : short).map((check) => <li key={check.id}>
            <div><p className="pdv2-meta">{subjectName(check.subject)}{stale}</p><p className="pdv2-row-title">{check.title}</p>{check.reason && <p>{check.reason}</p>}</div>
            <RowAction item={check} label="Open check" name={check.title} />
          </li>)}</ul>}
          {!closed.includes("/student/exams") && <div className="pdv2-support-actions"><InteractiveButton href="/student/exams">All checks →</InteractiveButton></div>}
        </section>
      </div>

      <section className="pdv2-plan pdv2-learn-books" aria-labelledby="resources-heading">
        <h2 id="resources-heading">Books and resources</h2>
        <div>
        <h3 className="pdv2-subhead">Readings</h3>
        <SectionState unknown={unknown} view={resourcesView} read={read} what="readings" empty="No readings are published for your grade and classes yet." />
        {resourcesView === "rows" && model && <ul className="pdv2-plan-list">{model.resources.items.slice(0, limit).map((item) => <li key={item.id}>
          <div><p className="pdv2-meta">{subjectName(item.subject)}{stale}</p><p className="pdv2-row-title">{item.title}</p>{item.reason && <p>{item.reason}</p>}</div>
          <RowAction item={item} label="Open reading" name={item.title} />
        </li>)}</ul>}
        {destinations.length > 0 && <div className="pdv2-support-actions">{destinations.map((row) => <InteractiveButton key={row.href} href={row.href}>{row.title} →</InteractiveButton>)}</div>}
        </div>
        <div>
        <h3 className="pdv2-subhead">More in Learn</h3>
        <div className="pdv2-support-actions">{places.map((place) => <InteractiveButton key={place.id} href={place.href}>{place.label} →</InteractiveButton>)}</div>
        </div>
      </section>
    </div>
  </main>;
}
