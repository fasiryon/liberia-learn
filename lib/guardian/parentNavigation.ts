/** Parents' pages: the tabs the owner approved on 24 December 2026. A phone shows four and "More", which also lists Reports. */
export type ParentTabId = "HOME" | "WORK" | "ATTENDANCE" | "MESSAGES" | "REPORTS" | "MORE";
export const MESSAGES_HREF = "/guardian/messages";
export const PARENT_TABS: ReadonlyArray<{ id: ParentTabId; label: string; href: string; matches?: readonly string[]; tour?: string }> = [
  { id: "HOME", label: "Home", href: "/guardian/dashboard", tour: "guardian-overview" },
  { id: "WORK", label: "Schoolwork", href: "/guardian/schoolwork", matches: ["/guardian/grades", "/guardian/assignments", "/guardian/progress"], tour: "guardian-schoolwork" },
  { id: "ATTENDANCE", label: "Attendance", href: "/guardian/attendance", tour: "guardian-attendance" },
  { id: "MESSAGES", label: "Messages", href: MESSAGES_HREF, tour: "guardian-messages" },
  { id: "REPORTS", label: "Reports", href: "/guardian/report-cards", matches: ["/guardian/student"] },
  { id: "MORE", label: "More", href: "/guardian/more", matches: ["/guardian/events", "/guardian/link", "/guardian/settings"], tour: "guardian-more" },
];
/** Joining and the welcome page come before the parent has pages to move between. */
const NO_MENU = ["/guardian/register", "/guardian/welcome", "/guardian/onboarding"];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
export const hasParentMenu = (path: string) => !NO_MENU.some((prefix) => under(path, prefix));
export const activeParentTab = (path: string): ParentTabId => PARENT_TABS.find((tab) => [tab.href, ...(tab.matches ?? [])].some((prefix) => under(path, prefix)))?.id ?? "HOME";

/** Remembers which child was chosen. It only ever picks among the children the server finds linked to the parent. */
export const CHILD_COOKIE = "ll_child";
export const chosenChild = <T extends { id: string }>(children: readonly T[], wanted: string | undefined): T | null => children.find((child) => child.id === wanted) ?? children[0] ?? null;
