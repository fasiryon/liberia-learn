import type { LabRun } from "@/lib/teacher/marking";

const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Monrovia" });

/** What the pupil did in the lesson's labs, beside the answers. It holds no score, and nothing on it can be changed. */
export function LabRuns({ runs, className }: { runs?: LabRun[]; className?: string }) {
  if (!runs?.length) return null;
  return <section className={className} aria-label="Work in the lab">
    {runs.map((run, index) => {
      const done = run.checks.filter((check) => check.done).length, before = run.checks.filter((check) => check.before).length;
      return <div key={index}>
        <p><b>Lab: {run.title}.</b> {run.state === "not_started" ? "The pupil has not saved any work in it."
          : run.state === "unreadable" ? "The saved work cannot be shown here. It is not lost."
          : `${done} of ${run.checks.length} tasks done${run.lastWorkedAt ? `, last worked on ${day(run.lastWorkedAt)}` : ""}.`}</p>
        {run.earlierVersion && <p>This was an earlier version of the lab. The work is kept, and can only be read.</p>}
        {before > 0 && <p>The pupil started this lab again. {before === 1 ? "1 task was" : `${before} tasks were`} done before that.</p>}
        {run.checks.length > 0 && <ul>{run.checks.map((check, at) => <li key={at}>{check.done ? "Done" : check.before ? "Done before starting again" : "Not done"}: {check.prompt}</li>)}</ul>}
        {run.wrongTries > 0 && <p>{run.wrongTries === 1 ? "1 try was" : `${run.wrongTries} tries were`} not right.</p>}
      </div>;
    })}
    <p>The lab gives no points. Mark the written answers.</p>
  </section>;
}
