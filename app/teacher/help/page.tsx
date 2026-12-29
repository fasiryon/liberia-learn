import Link from "next/link";
import { requireRole } from "@/lib/auth";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export const dynamic = "force-dynamic";

const JOBS: ReadonlyArray<readonly [title: string, words: string, href: string]> = [
  ["See your classes", "Your school office makes the classes and adds the pupils. You find them under Classes.", "/teacher/students"],
  ["Plan a lesson", "Open Schedule and choose a lesson for the class and the day. Pupils see it on their Today page.", "/teacher/schedule"],
  ["Take attendance", "Mark who is here for each class.", "/teacher/attendance"],
  ["Mark work", "Read each answer and give the mark yourself. A computer suggestion is only a suggestion.", "/teacher/assignments/grading"],
  ["Write to a parent", "Send a message and read the reply in the same place.", "/teacher/messages"],
];
const PROBLEMS: ReadonlyArray<readonly [question: string, answer: string]> = [
  ["My pupils cannot see a lesson", "Check that it is on the Schedule for the right class and day, and that it is published and not a draft."],
  ["A lesson was not saved for offline use", "The pupil chooses “Save for offline” on the lesson while there is internet."],
  ["A suggested mark looks wrong", "Give the mark you think is right. Your mark is the one that counts."],
  ["A parent does not get my messages", "Ask the school office to check that the parent’s account is linked to the pupil."],
  ["I forgot my password", "Choose “Forgot password?” on the sign-in page. You get a reset link by email."],
];

export default async function TeacherHelpPage() {
  await requireRole("TEACHER");
  const guideUrl = process.env.TEACHER_GUIDE_BLOB_URL || null;

  return (
    <div className="home">
      <header className="home-top">
        <h1>Help</h1>
        {guideUrl && <a className="pdv2-action pdv2-action-primary" href={guideUrl} target="_blank" rel="noopener noreferrer">Download the guide (PDF)</a>}
      </header>
      <div className="staff-stack">
        <section className="home-panel" aria-labelledby="help-jobs">
          <h2 id="help-jobs">What do you want to do?</h2>
          <ul className="staff-list">{JOBS.map(([title, words, href]) => <li key={href}><Link className="home-row staff-row" href={href}><span><b>{title}</b><small>{words}</small></span></Link></li>)}</ul>
        </section>
        <section className="home-panel" aria-labelledby="help-problems">
          <h2 id="help-problems">When something goes wrong</h2>
          <dl className="staff-answers">{PROBLEMS.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
        </section>
        <section className="home-panel" aria-labelledby="help-contact">
          <h2 id="help-contact">Still need help?</h2>
          <p>Write to the LiberiaLearn support team.</p>
          <a className="pdv2-action" href="mailto:liberialearn52@gmail.com">liberialearn52@gmail.com</a>
        </section>
      </div>
    </div>
  );
}
