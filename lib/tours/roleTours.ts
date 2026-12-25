/**
 * lib/tours/roleTours.ts — Phase 2 fix (Deliverable 2, Items 4-6)
 *
 * Pure, single-page tour definitions for the non-student demo roles. Each step
 * anchors to a `[data-tour='…']` attribute placed on a real nav link, so the
 * anchor-filtering RoleTour runner shows exactly the steps whose targets exist
 * (a missing anchor never blanks the whole tour — the bug the old direct
 * driver.js tours had). Kept pure so the step catalogue is unit-tested.
 */

export type RoleTourStep = {
  /** CSS selector of the on-page anchor. Always a data-tour attribute. */
  selector: string;
  title: string;
  body: string;
  side: "top" | "bottom" | "left" | "right";
};

export type TourRole = "teacher" | "guardian" | "admin" | "official";

// Anchored to the teacher dashboard (the landing page), which uses a card
// layout.
const TEACHER_STEPS: RoleTourStep[] = [
  {
    selector: "[data-tour='teacher-overview']",
    title: "What is waiting for you",
    body: "Work to mark, messages from parents, and classes that still have no lesson today.",
    side: "bottom",
  },
  {
    selector: "[data-tour='teacher-classes']",
    title: "Your classes",
    body: "Open a class to see its pupils and their work. The bar shows how many lessons you have marked as taught.",
    side: "top",
  },
  {
    selector: "[data-tour='teacher-grading']",
    title: "Grade & approve",
    body: "Review and grade assignments — including AI-assisted grading on writing and code that you approve before students see it.",
    side: "top",
  },
  {
    selector: "[data-tour='teacher-planner']",
    title: "Plan & assign lessons",
    body: "Plan the week and assign MOE-aligned lessons — sequenced into units that build on each other, not random.",
    side: "top",
  },
  {
    selector: "[data-tour='teacher-report']",
    title: "Track outcomes",
    body: "Weekly performance across your classes. That's the tour — explore from here!",
    side: "top",
  },
];

const GUARDIAN_STEPS: RoleTourStep[] = [
  {
    selector: "[data-tour='guardian-overview']",
    title: "Your child's week",
    body: "What happened at school today, and anything that needs you.",
    side: "bottom",
  },
  {
    selector: "[data-tour='guardian-schoolwork']",
    title: "Schoolwork",
    body: "See work still to do and the marks the teacher gave.",
    side: "bottom",
  },
  {
    selector: "[data-tour='guardian-attendance']",
    title: "Attendance",
    body: "See each school day, and tell the school why your child was away.",
    side: "bottom",
  },
  {
    selector: "[data-tour='guardian-messages']",
    title: "Talk to teachers",
    body: "Message your child's teachers — pick the right teacher for each class from here.",
    side: "bottom",
  },
  {
    selector: "[data-tour='guardian-more']",
    title: "More",
    body: "School events, adding a child and your settings are here. That's the tour!",
    side: "bottom",
  },
];

const ADMIN_STEPS: RoleTourStep[] = [
  {
    selector: "[data-tour='admin-home']",
    title: "Your school today",
    body: "What needs you today, and how your classes are doing.",
    side: "right",
  },
  {
    selector: "[data-tour='admin-people']",
    title: "People",
    body: "Pupils, teachers and parents, and how to add them.",
    side: "right",
  },
  {
    selector: "[data-tour='admin-classes']",
    title: "Classes",
    body: "Your classes, who teaches them, and the lessons waiting for review.",
    side: "right",
  },
  {
    selector: "[data-tour='admin-timetable']",
    title: "Timetable",
    body: "The school week, the calendar and the school year.",
    side: "right",
  },
  {
    selector: "[data-tour='admin-reports']",
    title: "Reports",
    body: "Report cards, attendance and what the Ministry needs. That is the tour.",
    side: "right",
  },
];

const OFFICIAL_STEPS: RoleTourStep[] = [
  {
    selector: "[data-tour='moe-dashboard']",
    title: "National overview",
    body: "The Ministry dashboard — activity and outcomes rolled up across every school on the platform.",
    side: "bottom",
  },
  {
    selector: "[data-tour='moe-districts']",
    title: "By district",
    body: "Drill into any county or district to compare participation and progress.",
    side: "bottom",
  },
  {
    selector: "[data-tour='moe-compliance']",
    title: "Compliance",
    body: "Track which schools are meeting delivery and reporting expectations.",
    side: "bottom",
  },
  {
    selector: "[data-tour='moe-exports']",
    title: "Data exports",
    body: "Export national datasets for Ministry reporting and analysis.",
    side: "bottom",
  },
  {
    selector: "[data-tour='moe-live']",
    title: "Live dashboard",
    body: "A fullscreen, real-time view for briefings and press. That's the tour!",
    side: "bottom",
  },
];

export const ROLE_TOURS: Record<TourRole, RoleTourStep[]> = {
  teacher: TEACHER_STEPS,
  guardian: GUARDIAN_STEPS,
  admin: ADMIN_STEPS,
  official: OFFICIAL_STEPS,
};

export function stepsForRole(role: TourRole): RoleTourStep[] {
  return ROLE_TOURS[role] ?? [];
}
