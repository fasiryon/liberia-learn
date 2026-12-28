import type { EarlierWork } from "@/lib/student/labSession";

const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Monrovia" });

/** What the pupil did in an earlier version of this lab. It can be read, not carried on. */
export function EarlierLabWork({ works }: { works: readonly EarlierWork[] }) {
  if (!works.length) return null;
  return <section aria-label="Your work in the earlier lab" className="mt-8 max-w-3xl rounded-lg border border-slate-600 p-4 text-sm text-slate-100">
    <h2 className="text-base font-semibold">Your work in the earlier lab</h2>
    <p className="mt-1 text-slate-300">This lab has a new version. What you did before is kept here. You cannot carry it on in the new lab.</p>
    {works.map((work) => <div key={work.sessionId} className="mt-3">
      <p>{work.title}: {work.checks.filter((check) => check.done).length} of {work.checks.length} tasks done{work.lastWorkedAt ? `, last worked on ${day(work.lastWorkedAt)}` : ""}.</p>
      <ul className="mt-1 list-disc pl-5">{work.checks.map((check) => <li key={check.prompt}>{check.done ? "Done" : "Not done"}: {check.prompt}</li>)}</ul>
      {work.teacherFeedback && <p className="mt-1">Your teacher wrote: {work.teacherFeedback}</p>}
    </div>)}
  </section>;
}
