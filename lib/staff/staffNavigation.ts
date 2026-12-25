/**
 * Teacher and administrator pages: the tabs the owner approved on 24 December 2026. Every staff page
 * belongs to one tab and is linked from it. A phone shows the first four tabs and "More".
 */
export type StaffRole = "teacher" | "admin";
export type StaffTabId = "HOME" | "SCHEDULE" | "CLASSES" | "MARKING" | "LESSONS" | "PEOPLE" | "TIMETABLE" | "MESSAGES" | "REPORTS" | "SETTINGS" | "HELP";
export type StaffLink = readonly [label: string, href: string];
export type StaffTab = Readonly<{ id: StaffTabId; label: string; href: string; links: readonly StaffLink[]; matches?: readonly string[]; tour?: string }>;

const TEACHER_TABS: readonly StaffTab[] = [
  { id: "HOME", label: "Home", href: "/teacher/dashboard", matches: ["/teacher"], links: [["Morning brief", "/teacher/brief"], ["Alerts", "/teacher/alerts"], ["Suggestions to check", "/teacher/approvals"]] },
  { id: "SCHEDULE", label: "Schedule", href: "/teacher/schedule", links: [["My timetable", "/teacher/timetable"], ["School calendar", "/teacher/events"]] },
  { id: "CLASSES", label: "Classes", href: "/teacher/students", matches: ["/teacher/class", "/teacher/student"], links: [["Attendance", "/teacher/attendance"], ["Who needs help", "/teacher/intelligence"], ["Teaching different levels", "/teacher/differentiation"], ["Placement results", "/teacher/placements"], ["Discussion boards", "/teacher/discussion"]] },
  { id: "MARKING", label: "Marking", href: "/teacher/assignments/grading", links: [["Homework", "/teacher/homework"], ["New homework", "/teacher/homework/new"], ["Assignments", "/teacher/assignments"], ["New assignment", "/teacher/assignments/new"], ["Write your own assignment", "/teacher/assignments/create"], ["Exams", "/teacher/exams"], ["Lab work", "/teacher/labs"], ["Capstone projects", "/teacher/capstone"], ["Gradebook", "/teacher/gradebook"]] },
  { id: "LESSONS", label: "Lessons", href: "/teacher/lessons", matches: ["/teacher/lesson", "/teacher/content-bundles", "/teacher/textbooks"], links: [["Curriculum", "/teacher/curriculum"], ["Write a lesson", "/teacher/lessons/create"], ["Lesson helper", "/teacher/create-lesson"], ["Standards", "/teacher/standards"], ["Skills", "/teacher/skills"], ["Lessons for offline use", "/teacher/packs"]] },
  { id: "REPORTS", label: "Reports", href: "/teacher/weekly-report", matches: ["/teacher/analytics"], links: [["Lessons taught", "/teacher/delivery-report"], ["Report cards", "/teacher/report-cards"], ["Questions to the tutor", "/teacher/tutor-analytics"], ["Videos watched", "/teacher/video-analytics"]] },
  { id: "HELP", label: "Help", href: "/teacher/help", links: [["Messages", "/teacher/messages"], ["Ask about the curriculum", "/teacher/rag"], ["Training", "/teacher/training"], ["Training record", "/teacher/training/completion-record"], ["Getting started", "/teacher/onboarding"], ["Welcome", "/teacher/welcome"], ["My profile", "/teacher/profile"], ["Alert choices", "/teacher/settings/alerts"], ["Change password", "/teacher/change-password"]] },
];

const ADMIN_TABS: readonly StaffTab[] = [
  { id: "HOME", label: "Home", href: "/admin", tour: "admin-home", links: [] },
  { id: "PEOPLE", label: "People", href: "/admin/students", tour: "admin-people", links: [["Teachers", "/admin/teachers"], ["Parents", "/admin/guardian-link"], ["Enrolment", "/admin/enrollment"], ["Add people from a file", "/admin/students/import"], ["Google sign-in invites", "/admin/invites"], ["Placements", "/admin/placements"], ["Sign-in cards", "/admin/credential-card"], ["Transcripts", "/admin/credentials"]] },
  { id: "CLASSES", label: "Classes", href: "/admin/classes", tour: "admin-classes", links: [["Who teaches what", "/admin/assignments"], ["Homework", "/admin/homework"], ["Exams", "/admin/exams"], ["Curriculum", "/admin/curriculum"], ["Curriculum coverage", "/admin/curriculum/coverage"], ["Lessons to review", "/admin/content-review"], ["Videos to review", "/admin/video-moderation"]] },
  { id: "TIMETABLE", label: "Timetable", href: "/admin/timetable", tour: "admin-timetable", links: [["School calendar", "/admin/events"], ["School years", "/admin/academic-year"]] },
  { id: "MESSAGES", label: "Messages", href: "/admin/communications", links: [["Messages to check", "/admin/communications/flags"], ["Announcements", "/admin/announcements"], ["Sent notices", "/admin/notifications"], ["District updates", "/admin/district-updates"]] },
  { id: "REPORTS", label: "Reports", href: "/admin/reports", tour: "admin-reports", links: [["Report cards", "/admin/report-cards"], ["School results", "/admin/analytics"], ["Documents", "/admin/documents"], ["For the Ministry", "/admin/moe-submissions"], ["Who changed what", "/admin/audit"], ["Compliance", "/admin/compliance"], ["Data downloads", "/admin/governance/exports"], ["Readiness score", "/admin/pilot-score"], ["Readiness check", "/admin/pilot-readiness"]] },
  { id: "SETTINGS", label: "Settings", href: "/admin/school-settings", links: [["School colours", "/admin/school-branding"], ["School details", "/admin/school"], ["School record", "/admin/schools"], ["School setup", "/admin/onboarding"], ["Setup progress", "/admin/onboarding/readiness"], ["Launch checklist", "/admin/onboarding/launch-checklist"], ["Canva", "/admin/settings/canva"], ["Other systems", "/admin/interoperability"], ["Devices not syncing", "/admin/support/sync-diagnostics"], ["Training", "/admin/training/adoption"], ["Ask about the curriculum", "/admin/rag"], ["Help and guides", "/help"]] },
];

/** LiberiaLearn's own tools. Shown under Settings to platform administrators only; the pages refuse everyone else. */
export const PLATFORM_LINKS: readonly StaffLink[] = [
  ["Schools waiting", "/admin/schools/pending"], ["Operations", "/admin/ops"], ["Agents", "/admin/agents"], ["Agent runs", "/admin/agents/invocations"],
  ["Curriculum units", "/admin/curriculum/units"], ["Full-year lessons", "/admin/curriculum/year-readiness"], ["Listen and approve", "/admin/narration-review"], ["Lesson pictures", "/admin/content-media"],
  ["Lesson audio", "/admin/audio-generation"], ["Textbooks", "/admin/textbook-generation"], ["Lesson production", "/admin/pipeline-status"], ["AI costs", "/admin/ai-costs"], ["All costs", "/admin/cost-dashboard"],
  ["AI quality", "/admin/ai-quality"], ["Product numbers", "/admin/metrics"], ["Governance", "/admin/governance"], ["Demo data", "/admin/seed"], ["Demo reset", "/admin/demo-reset"],
];

/** Old addresses that only send the visitor on to a page above. */
export const FORWARDED = ["/teacher", "/admin/audit-log", "/admin/videos/review"] as const;

export const STAFF_TABS: Record<StaffRole, readonly StaffTab[]> = { teacher: TEACHER_TABS, admin: ADMIN_TABS };
export const PHONE_TABS = 4;

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
/** The longest address that fits wins, so /admin/curriculum/units is a platform page inside a school one. */
const longest = (path: string, prefixes: readonly string[]) => Math.max(0, ...prefixes.filter((prefix) => under(path, prefix)).map((prefix) => prefix.length));
export const isPlatformPath = (path: string) => longest(path, PLATFORM_LINKS.map(([, href]) => href)) > Math.max(...ADMIN_TABS.map((tab) => tabFit(tab, path)));
const tabFit = (tab: StaffTab, path: string) => longest(path, [tab.href, ...(tab.matches ?? []), ...tab.links.map(([, href]) => href)]);

export function activeStaffTab(role: StaffRole, path: string): StaffTabId {
  if (role === "admin" && isPlatformPath(path)) return "SETTINGS";
  return STAFF_TABS[role].reduce((best, tab) => (tabFit(tab, path) > tabFit(best, path) ? tab : best)).id;
}
/** The link that is this page, or the page this one was opened from. */
export function currentHref(links: readonly StaffLink[], path: string): string | null {
  return links.map(([, href]) => href).filter((href) => under(path, href)).sort((a, b) => b.length - a.length)[0] ?? null;
}
