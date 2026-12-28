// Keyboard-only walkthroughs for the review harness: every step is reached with Tab and activated with Enter, so a
// passing walkthrough proves the lab's challenge and checks can be completed without a pointer. Data only; the runner
// is scripts/labs/interaction-walkthrough.ts.

export type WalkthroughStep =
  /** scope "panel": only a control outside the scene and the scene control bar counts (the 2D scene has same-named parts). */
  | { press: string; match?: "exact" | "prefix"; repeat?: number; scope?: "panel"; note?: string }
  | { expectStatus: string; note?: string }
  /** The lab is showing something and has no control to press yet. */
  | { waitMs: number; note?: string };

export type LabWalkthrough = { labId: string; scenario: string; steps: WalkthroughStep[] };

/** Mount Coffee Control Room: ask for too much and see it stop, correct the plan, then finish the year. */
const months = (name: string, next: string): WalkthroughStep[] => [
  { press: "Yes, enough", scope: "panel" }, { press: `Run ${name}`, scope: "panel" }, { waitMs: 3200, note: "the months are shown running" },
  { expectStatus: "What happened" }, { press: next, scope: "panel" },
];
const CONTROL_ROOM: LabWalkthrough = {
  labId: "mount-coffee-hydropower",
  scenario: "year-start",
  steps: [
    { press: "More neighbourhoods", repeat: 4, scope: "panel" },
    { press: "More markets", repeat: 4, scope: "panel", note: "68 MW with the hospital; the river gives about 62" },
    { expectStatus: "Your city asks for 68 MW" },
    { press: "No, too little", scope: "panel" }, { press: "Run May and June", scope: "panel" },
    { expectStatus: "Everything went dark", note: "nobody has power, not even the hospital" },
    { press: "Change the plan", scope: "panel" }, { press: "Fewer neighbourhoods", repeat: 4, scope: "panel" }, { press: "Fewer markets", repeat: 3, scope: "panel" },
    ...months("May and June", "Go to July and August"), ...months("July and August", "Go to September and October"), ...months("September and October", "Go to November and December"),
    ...months("November and December", "Go to January and February"), ...months("January and February", "Go to March and April"), ...months("March and April", "See your year"),
  ],
};

export const LAB_WALKTHROUGHS: Readonly<Record<string, LabWalkthrough>> = Object.freeze({ [CONTROL_ROOM.labId]: CONTROL_ROOM });
