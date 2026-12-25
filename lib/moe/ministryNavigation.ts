/** Ministry pages: the menu in the staff design the owner asked for on 24 December 2026. A phone shows four and "More", which also lists Reports. */
export type MinistryTabId = "HOME" | "SCHOOLS" | "CURRICULUM" | "APPROVALS" | "REPORTS" | "MORE";
type Page = { label: string; href: string };
type Tab = { id: MinistryTabId; label: string; href: string; tour: string; matches?: readonly string[]; pages?: readonly Page[] };

export const APPROVALS_HREF = "/moe/approvals", DETECTORS_HREF = "/moe/detectors", OPTIMIZATION_HREF = "/moe/optimization", MEMORY_HREF = "/moe/memory";

/** `pages` are the links shown above a page when a tab holds more than one. */
export const MINISTRY_TABS: readonly Tab[] = [
  { id: "HOME", label: "Home", href: "/moe/dashboard", tour: "moe-dashboard" },
  { id: "SCHOOLS", label: "Schools", href: "/moe/districts", tour: "moe-districts", pages: [{ label: "Districts", href: "/moe/districts" }, { label: "Lessons taught as planned", href: "/moe/compliance" }] },
  { id: "CURRICULUM", label: "Curriculum", href: "/moe/curriculum", tour: "moe-curriculum", pages: [{ label: "Versions", href: "/moe/curriculum" }, { label: "Lessons ready", href: "/moe/curriculum/coverage" }] },
  { id: "APPROVALS", label: "Approvals", href: "/moe/submissions", tour: "moe-approvals", pages: [{ label: "Papers from schools", href: "/moe/submissions" }, { label: "Actions to approve", href: APPROVALS_HREF }] },
  { id: "REPORTS", label: "Reports", href: "/moe/reports/narrative", tour: "moe-reports", matches: ["/moe/reports", "/moe/certifications"], pages: [{ label: "Written reports", href: "/moe/reports/narrative" }, { label: "Downloads", href: "/moe/exports" }, { label: "More figures", href: "/moe/reports/figures" }] },
  { id: "MORE", label: "More", href: "/moe/more", tour: "moe-more" },
];

export const MORE_PAGES: readonly (Page & { says: string })[] = [
  { label: "Reports", href: "/moe/reports/narrative", says: "Written reports, downloads and more figures" },
  { label: "Alerts", href: "/moe/alerts", says: "Warnings about learning, by district" },
  { label: "Policies", href: "/moe/policies", says: "National and district rules" },
  { label: "Live view", href: "/moe/live", says: "A full screen for a meeting room" },
  { label: "Detectors", href: DETECTORS_HREF, says: "What the automatic checks found, as totals" },
  { label: "Patterns", href: MEMORY_HREF, says: "What keeps coming back, by district" },
  { label: "Optimization", href: OPTIMIZATION_HREF, says: "Suggested changes waiting for review" },
  { label: "Welcome", href: "/moe/onboarding", says: "What you can do here" },
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
/** The live view fills the screen, and signing in comes before there are pages to move between. */
export const hasMinistryMenu = (path: string) => !["/moe/live", "/moe/login"].some((prefix) => under(path, prefix));
export function activeMinistryTab(path: string): MinistryTabId {
  const tab = MINISTRY_TABS.find((row) => [row.href, ...(row.matches ?? []), ...(row.pages ?? []).map((page) => page.href)].some((prefix) => under(path, prefix)));
  return tab?.id ?? (MORE_PAGES.some((page) => under(path, page.href)) ? "MORE" : "HOME");
}
