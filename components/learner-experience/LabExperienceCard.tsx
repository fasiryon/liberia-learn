import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { LabPicture } from "@/components/student/LabPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { labExperienceHref, type LabExperience } from "@/lib/learner-experience/labExperience";
import { labCourseUnits } from "@/lib/learner-experience/labCourseUnits";
import type { LabSessionSummary } from "@/lib/learner-experience/labsTab";

/** One card for every lab, whatever runtime runs it. */
export function LabExperienceCard({ lab, session, reason, badge }: { lab: LabExperience; session: LabSessionSummary | null; reason: string | null; badge?: string }) {
  // A session row exists from assignment (startedAt defaults to creation), so it cannot tell "started" apart.
  const action = session?.completedAt ? "Review lab" : session ? "Go to lab" : "Open lab";
  const units = labCourseUnits(lab.labId);
  // A lab that belongs to a course unit is for that unit's grade.
  const grades = units.length ? [...new Set(units.map((unit) => `Grade ${unit.grade}`))] : lab.gradeBands;
  const facts = [badge, subjectLabel(lab.subject), ...grades, lab.estimatedMinutes != null ? `${lab.estimatedMinutes} minutes` : null, lab.offline.offlineCapable ? "Works without internet" : null, session?.completedAt ? "Finished" : null].filter(Boolean);
  return (
    <article className="lab-card" data-lab-runtime={lab.runtime.kind}>
      <LabPicture labId={lab.labId} subject={lab.subject} />
      <h3>{lab.title}</h3>
      <small>{facts.join(" · ")}</small>
      <div>{reason && <p><b>{reason}</b></p>}<p>{lab.summary}</p>
        {units.map((unit) => <p key={`${unit.courseId}:${unit.unit}`}><small>Part of {`Grade ${unit.grade} ${subjectLabel(unit.course)}, unit ${unit.unit}: ${unit.title}`}</small></p>)}</div>
      <InteractiveButton primary href={session ? `${labExperienceHref(lab)}?session=${encodeURIComponent(session.sessionId)}` : labExperienceHref(lab)}>
        {action}<span className="sr-only">: {lab.title}</span>
      </InteractiveButton>
    </article>
  );
}
