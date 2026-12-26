/**
 * Student pages: the seven tabs the owner approved on 24 December 2026. Every existing
 * student route belongs to one of them. A phone shows the first four and "More".
 */
export type PrimaryDestination = "TODAY" | "SCHEDULE" | "LEARN" | "HOMEWORK" | "LABS" | "PROGRESS" | "HELP";

export const STUDENT_PRIMARY_NAV: readonly Readonly<{ id: PrimaryDestination; label: string; href: string; matches: readonly string[] }>[] = Object.freeze([
  { id: "TODAY", label: "Home", href: "/student/today", matches: ["/dashboard", "/student/today", "/student/dashboard", "/student/work", "/student/live"] },
  { id: "SCHEDULE", label: "Schedule", href: "/student/schedule", matches: ["/student/schedule", "/student/events"] },
  { id: "LEARN", label: "Learn", href: "/student/learn", matches: ["/student/learn", "/student/lessons", "/student/lesson", "/student/units", "/student/adaptive", "/student/exams", "/student/waec", "/student/textbooks", "/student/class", "/student/classes", "/student/capstone"] },
  { id: "HOMEWORK", label: "Homework", href: "/student/homework", matches: ["/student/homework", "/student/assignments", "/assignments"] },
  { id: "LABS", label: "Labs", href: "/student/labs", matches: ["/student/labs", "/student/interactive-labs"] },
  { id: "PROGRESS", label: "Progress", href: "/student/progress", matches: ["/student/progress", "/student/passport", "/student/portfolio", "/student/certificates", "/student/certifications", "/student/report-cards", "/student/transcript", "/student/leaderboard"] },
  { id: "HELP", label: "Help", href: "/student/help", matches: ["/student/help", "/student/ai-tutor", "/student/offline-status", "/student/offline-lessons", "/student/messages", "/student/discussion", "/student/packs"] },
]);

export const PHONE_MORE: readonly PrimaryDestination[] = Object.freeze(["LABS", "PROGRESS", "HELP"]);

export function activeDestination(pathname: string): PrimaryDestination | null {
  for (const item of STUDENT_PRIMARY_NAV) {
    if (item.matches.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return item.id;
  }
  return null;
}
