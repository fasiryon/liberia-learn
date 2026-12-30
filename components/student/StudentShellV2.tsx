"use client";

import { createContext, Fragment, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FrameMode } from "@/components/frame/FrameMode";
import { ModeSwitch } from "@/components/frame/ModeSwitch";
import { StudentPrimaryNav } from "@/components/learner-experience/StudentPrimaryNav";
import { activeDestination, type PrimaryDestination } from "@/lib/learner-experience/studentNavigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { claimSessionPartition, setActiveSessionPartition, usePupilTurn } from "@/lib/offline-session";
import { LanguageSelector } from "@/components/LanguageSelector";
import { WAEC_MIN_GRADE } from "@/lib/waec/eligibility";
import { themeStyle, type StudentMode } from "@/lib/student/schoolTheme";
import "./StudentDashboard.css";
import "./StudentTheme.css";
import "./StudentLesson.css";

export type StudentIdentity = { name: string; grade: number | null; userId: string; schoolId: string | null;
  /** Pages whose feature is switched off here: no link leads to them. */
  closed?: readonly string[] };
const Identity = createContext<StudentIdentity>({ name: "Learner", grade: null, userId: "", schoolId: null });
export const useStudentIdentity = () => useContext(Identity);
export function StudentOptionalPrompts({ children }: { children: ReactNode }) {
  const path = usePathname();
  return path === "/student/today" || path === "/student/learn" ? null : <>{children}</>;
}

const LINKS: Record<PrimaryDestination, Array<[string, string]>> = {
  TODAY: [],
  SCHEDULE: [["Class schedule", "/student/schedule"], ["My classes", "/student/classes"], ["Calendar", "/student/events"]],
  // The Homework pages have their own way to each other and back.
  HOMEWORK: [],
  LEARN: [["My classes", "/student/classes"], ["Class schedule", "/student/schedule"], ["Assignments", "/student/assignments"], ["Lesson library", "/student/lessons"], ["Practice", "/student/adaptive"], ["Exams", "/student/exams"], ["Textbooks", "/student/textbooks"], ["Projects", "/student/capstone"]],
  LABS: [],
  PROGRESS: [["Portfolio", "/student/portfolio"], ["Passport", "/student/passport"], ["Certificates", "/student/certificates"], ["Certifications", "/student/certifications"], ["Report cards", "/student/report-cards"], ["Transcript", "/student/transcript"], ["Leaderboard", "/student/leaderboard"]],
  HELP: [["Messages", "/student/messages"], ["Discussion", "/student/discussion"], ["Student guide", "/help/student"], ["Offline lessons", "/student/offline-lessons"], ["Downloads", "/student/packs"], ["Sync status", "/student/offline-status"]],
};

/** Links these pages already show themselves. The bottom of the page does not repeat them. */
const ON_PAGE: Record<string, string[]> = {
  "/student/help": ["/student/messages", "/student/offline-lessons", "/student/offline-status"],
  "/student/classes": ["/student/schedule", "/student/lessons"],
};

/** Existing safe-logout page: syncs or warns about unsynced work before NextAuth sign-out. */
export const SIGN_OUT_HREF = "/signout";

export function isFocusedStudentRoute(path: string) {
  return /^\/student\/(?:lesson|lessons|labs|interactive-labs)\/[^/]+/.test(path);
}

/** Lessons hide the tabs but keep the school's colour and the light or dark choice. Labs keep their dark screen. */
export const isLessonRoute = (path: string) => /^\/student\/lessons?\/[^/]+/.test(path);

/** `colour` is the signed-in pupil's own school's saved colour, or null. It is checked in themeStyle. */
export function StudentShellV2({ identity, children, utilities, colour = null, initialMode = "light" }: { identity: StudentIdentity; children: ReactNode; utilities?: ReactNode; colour?: string | null; initialMode?: StudentMode }) {
  const [mode, setMode] = useState<StudentMode>(initialMode);
  // The server says who is signed in. It is set before any page inside reads or saves a pupil's work, so a shared tablet
  // never starts with the last pupil's.
  const { userId, schoolId } = identity;
  const signedIn = `${userId ?? ""}|${schoolId ?? ""}`;
  const [claimed, setClaimed] = useState(() => { if (typeof window !== "undefined" && userId) claimSessionPartition({ userId, schoolId }); return signedIn; });
  // Another pupil in the same open page: the page inside waits, unseen, until the device is theirs.
  useEffect(() => { if (userId) setActiveSessionPartition({ userId, schoolId }); setClaimed(`${userId ?? ""}|${schoolId ?? ""}`); }, [userId, schoolId]);
  const turn = usePupilTurn();
  const path = usePathname() ?? "";
  const active = activeDestination(path);
  const focused = isFocusedStudentRoute(path);
  const lesson = isLessonRoute(path);
  const themed = lesson || !focused;
  // Leaving an exam is recorded against the learner, so the page itself offers no way out of it.
  const inExam = /^\/student\/exams\/[^/]+$/.test(path);
  const age = identity.grade != null && identity.grade >= 1 && identity.grade <= 3 ? "young" : "middle";
  return <Identity.Provider value={identity}>
    <div className={`pdv2 ${focused ? "pdv2-focused" : "pdv2-shell"}${lesson ? " pdv2-lesson" : ""}`} data-age-band={age} data-mode={themed ? mode : undefined} style={themed ? themeStyle(colour) as CSSProperties : undefined}>
      {!focused && <>
        <a className="pdv2-skip" href="#student-content">Skip to learning</a>
        <aside className="pdv2-rail">
          <Link className="pdv2-brand" href="/student/today"><span aria-hidden="true" />LiberiaLearn</Link>
          <StudentPrimaryNav active={active} path={path} />
          <ModeSwitch mode={mode} onChange={setMode} />
          <details className="pdv2-account-menu"><summary>Account</summary><div>
            <a className="pdv2-action pdv2-action-quiet" href={SIGN_OUT_HREF}>Sign out</a>
            <InteractiveButton href="/student/change-pin">Change PIN →</InteractiveButton>
          </div></details>
          <div className="pdv2-rail-support"><a className="pdv2-action pdv2-action-quiet" href={SIGN_OUT_HREF}>Sign out</a></div>
        </aside>
      </>}
      <div className="pdv2-body" id="student-content" tabIndex={-1}>
        <FrameMode.Provider value={lesson ? { mode, onChange: setMode } : null}><Fragment key={`${turn}|${signedIn}`}>{claimed === signedIn ? children : null}</Fragment></FrameMode.Provider>
        {!focused && !inExam && active && LINKS[active].length > 0 && path !== "/student/learn" && path !== "/student/progress" && path !== "/student/schedule" && <nav className="pdv2-secondary" aria-label={`${active.toLowerCase()} resources`}>
          <h2>{active === "SCHEDULE" ? "Classes and dates" : active === "HELP" ? "Support and communication" : active === "PROGRESS" ? "Your records" : "Learning resources"}</h2>
          <div>{LINKS[active].filter(([, href]) => href !== path && !identity.closed?.includes(href) && !ON_PAGE[path]?.includes(href)).map(([label, href]) => <InteractiveButton key={href} href={href}>{label} →</InteractiveButton>)}
            {active === "LEARN" && identity.grade != null && identity.grade >= WAEC_MIN_GRADE && <InteractiveButton href="/student/waec">WAEC Prep →</InteractiveButton>}
          </div>
        </nav>}
        {!focused && !inExam && <details className="pdv2-secondary"><summary>Account and preferences</summary><div>
          <LanguageSelector compact />
          <InteractiveButton href="/student/change-pin">Change PIN →</InteractiveButton>
          <InteractiveButton href="/student/placement">Placement →</InteractiveButton>
          <InteractiveButton href="/student/onboarding">Getting started →</InteractiveButton>
          <a className="pdv2-action pdv2-action-quiet" href={SIGN_OUT_HREF}>Sign out</a>
        </div></details>}
        {utilities}
      </div>
    </div>
  </Identity.Provider>;
}
