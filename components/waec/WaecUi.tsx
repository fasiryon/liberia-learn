import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import type { SubjectReadiness } from "@/lib/waec/readiness";
import { waecSlug } from "@/lib/waec/syllabus";

const TREND = { improving: "Improving.", declining: "Going down.", steady: "Steady." } as const;
export const Trend = ({ trend }: { trend: SubjectReadiness["trend"] }) => (trend === "unknown" ? null : <b>{TREND[trend]}</b>);

/** One WAEC subject. A subject without evidence says so; no number is guessed. */
export function WaecSubjectCard({ r }: { r: SubjectReadiness }) {
  return <li className="home-panel">
    <SubjectPicture subject={r.name} /><h2>{r.name}</h2>
    {!r.available ? <p>Coming soon. Content is being prepared for this subject.</p>
      : r.readiness == null ? <p>No results yet. A placement assessment shows where to start.</p>
      : <><p><b>{Math.round(r.readiness)}% ready.</b> <Trend trend={r.trend} /></p>
        <dl className="pages-facts"><div><dt>Next focus</dt><dd>{r.nextFocusName ?? "Not known yet"}</dd></div><div><dt>Syllabus covered</dt><dd>{Math.round(r.coverage * 100)}%</dd></div></dl></>}
    {r.available && <InteractiveButton primary={r.readiness != null} href={`/student/waec/${waecSlug(r.subjectId)}`} aria-label={`Open ${r.name}`}>Open</InteractiveButton>}
  </li>;
}
