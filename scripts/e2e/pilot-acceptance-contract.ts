/**
 * Pilot Acceptance Harness: CONTRACT (T1 WP-15 / CoS PCR, 2026-12-22). Synthetic only.
 *
 * The harness judges the product as one connected school system. This file fixes, BEFORE any run:
 *   - every pilot scenario, its group, and the work package that makes it runnable;
 *   - the MINIMUM evidence level each scenario must reach (a mocked unit test never satisfies a browser requirement);
 *   - where already-existing coverage lives (spec file + test title fragment);
 *   - how a run receipt is judged (evaluateReceipt).
 *
 * Integrity rules (owner: never weaken tests or approvals to obtain a passing score):
 *   - SKIPPED, NOT_RUN, a missing result and an unknown scenario id never count as PASS;
 *   - a PASS observed below the required evidence level is BELOW_REQUIRED_EVIDENCE, not PASS;
 *   - the pilot verdict is READY only when every scenario is PASS at its required level;
 *   - expectations live in the specs and are fixed before the run; this contract never relaxes them.
 */

/** Evidence levels, weakest first. HOSTED and DEVICE are strictly stronger than BROWSER for this contract. */
export const EVIDENCE_LEVELS = ["MOCK", "NATIVE_DB", "BROWSER", "HOSTED", "DEVICE"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];
export const evidenceRank = (level: EvidenceLevel): number => EVIDENCE_LEVELS.indexOf(level);

export const SCENARIO_GROUPS = {
  G1: "School configuration, calendar, enrolment and roles",
  G2: "Complete school day (traditional 8x45 and A/B 4x90), desktop and mobile",
  G3: "Submission, teacher marking and approval, official record, guardian view",
  G4: "Evidence -> Student Learning Model -> next action",
  G5: "Delayed retention (day +7) and remediation/transfer",
  G6: "Offline and reconnect",
  G7: "Negative and isolation (cross-school, unauthorized, stale/retired content, answer keys)",
  G8: "Failure and recovery",
  G9: "Reporting (school admin, district, Ministry)",
  G10: "Term events (closures, late enrolment, transfers, term-end summative, report cards)",
  G11: "Onboarding (consent gate, placement -> initial learner state)",
  G12: "Authentication and privileged two-step",
} as const;
export type ScenarioGroup = keyof typeof SCENARIO_GROUPS;

export type ExistingCoverage = { spec: string; title: string; observed: EvidenceLevel };

export type PilotScenario = {
  id: string;
  group: ScenarioGroup;
  title: string;
  /** Minimum evidence for this scenario to count. */
  requires: EvidenceLevel;
  /** Work packages (T1 program r2 / CoS PCR) that must land before the scenario can be implemented in full. */
  blockedBy: readonly string[];
  /** Coverage that already exists on the demo line (may be partial; `observed` is its evidence level). */
  existing?: readonly ExistingCoverage[];
};

const DW = "e2e/demo-world.spec.ts";
const TWO = "e2e/demo-world-two-step.spec.ts";

export const PILOT_SCENARIOS: readonly PilotScenario[] = [
  // G1
  { id: "G1.calendar", group: "G1", title: "Admin configures term and closures; timetable and retention read them", requires: "BROWSER", blockedBy: ["WP-1", "WP-16"] },
  { id: "G1.timetable-both-models", group: "G1", title: "Admin configures traditional 8x45 and A/B 4x90 timetables", requires: "BROWSER", blockedBy: ["WP-1"] },
  { id: "G1.enrol-assign", group: "G1", title: "Admin enrols students and assigns teachers; roles see only their scope", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: DW, title: "teacher", observed: "BROWSER" }] },
  { id: "G1.ineligible-binding-refused", group: "G1", title: "Admin cannot bind an unreleased or other-grade package to a period", requires: "NATIVE_DB", blockedBy: ["WP-4", "WP-16"] },
  // G2
  { id: "G2.day-traditional", group: "G2", title: "Grade 4 and Grade 9 students at School A complete a full 8x45 day of released content", requires: "BROWSER", blockedBy: ["WP-4", "WP-16"],
    existing: [{ spec: "e2e/g4-school-day.spec.ts", title: "Grade 4", observed: "BROWSER" }] },
  { id: "G2.day-ab-block", group: "G2", title: "Grade 4 and Grade 9 students at School B complete Day A and Day B 4x90 blocks", requires: "BROWSER", blockedBy: ["WP-4", "WP-16", "WP-17"],
    existing: [{ spec: "e2e/ab-school-day.spec.ts", title: "Day A", observed: "BROWSER" }] },
  { id: "G2.term-days", group: "G2", title: "Ten consecutive simulated school days resolve date -> rotation -> period -> lesson without drift", requires: "BROWSER", blockedBy: ["WP-16"] },
  { id: "G2.mobile", group: "G2", title: "The school day is usable on a phone viewport (keyboard and axe clean)", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: DW, title: "phone", observed: "BROWSER" }] },
  { id: "G2.device", group: "G2", title: "One physical low-end Android device completes a school day", requires: "DEVICE", blockedBy: ["WP-16"] },
  // G3
  { id: "G3.submit-mark-approve", group: "G3", title: "Student submits; teacher marks and approves; one official record is written", requires: "BROWSER", blockedBy: ["WP-7"] },
  { id: "G3.guardian-sees-approved", group: "G3", title: "Guardian sees the approved record for their own child only", requires: "BROWSER", blockedBy: ["WP-7"],
    existing: [{ spec: DW, title: "guardian", observed: "BROWSER" }] },
  { id: "G3.record-writer-race", group: "G3", title: "Concurrent official writes produce exactly one record (connection_limit=1)", requires: "NATIVE_DB", blockedBy: ["WP-7"] },
  // G4
  { id: "G4.evidence-to-slm", group: "G4", title: "Lesson, practice, homework and assessment evidence append governed SLM events with the release hash", requires: "NATIVE_DB", blockedBy: ["WP-5"] },
  { id: "G4.next-action-changes", group: "G4", title: "After new evidence the teacher view and the student's next action change", requires: "BROWSER", blockedBy: ["WP-5"] },
  // G5
  { id: "G5.retention-due-day7", group: "G5", title: "Day +7: retention review is due, completed and credited once", requires: "BROWSER", blockedBy: ["WP-1", "WP-5", "WP-16"] },
  { id: "G5.missed-vs-pending-sync", group: "G5", title: "A pending-sync review is never marked missed; excused absence is honoured", requires: "NATIVE_DB", blockedBy: ["WP-1", "WP-16"] },
  { id: "G5.remediate-transfer", group: "G5", title: "Orchestrator issues REMEDIATE and TRANSFER actions from SLM state", requires: "NATIVE_DB", blockedBy: ["WP-5"] },
  // G6
  { id: "G6.offline-lesson-read", group: "G6", title: "A saved lesson opens offline", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: "e2e/offline-sync.spec.ts", title: "offline", observed: "BROWSER" }] },
  { id: "G6.offline-queue-replay", group: "G6", title: "Queued work survives restart and replays bound to the learner; held when auth expired", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: "e2e/p5e-offline-hardening.spec.ts", title: "replay", observed: "BROWSER" }] },
  { id: "G6.offline-governed-evidence", group: "G6", title: "Offline review/practice -> reconnect -> exactly one governed event; conflicting replay refused", requires: "BROWSER", blockedBy: ["WP-1", "WP-5"] },
  // G7
  { id: "G7.cross-school", group: "G7", title: "Teacher, admin and guardian are refused across schools", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: DW, title: "other school", observed: "BROWSER" }] },
  { id: "G7.unauthorized-marking", group: "G7", title: "A foreign teacher cannot mark or approve", requires: "NATIVE_DB", blockedBy: ["WP-7"] },
  { id: "G7.stale-retired-content", group: "G7", title: "Stale-version and RETIRED content is refused at delivery", requires: "BROWSER", blockedBy: ["WP-4"] },
  { id: "G7.answer-key-payload-scan", group: "G7", title: "No learner network response contains answer keys or rubrics", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: DW, title: "no learner response carries an answer-key field", observed: "BROWSER" }] },
  { id: "G7.db-isolation", group: "G7", title: "Database-level isolation holds for the application role (not only app code)", requires: "NATIVE_DB", blockedBy: ["WP-12"] },
  // G8
  { id: "G8.db-restart-mid-submit", group: "G8", title: "A database restart mid-submit loses nothing and duplicates nothing", requires: "NATIVE_DB", blockedBy: ["WP-13"] },
  { id: "G8.session-expiry-mid-queue", group: "G8", title: "Session expiry mid-queue holds work until re-authentication", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: "e2e/p5e-offline-hardening.spec.ts", title: "expired", observed: "BROWSER" }] },
  { id: "G8.restore-drill", group: "G8", title: "Backup restores evidence, SLM and records tables with exact counts and hashes", requires: "HOSTED", blockedBy: ["WP-13"] },
  // G9
  { id: "G9.school-admin-performance", group: "G9", title: "School admin performance matches seeded truth from official records", requires: "BROWSER", blockedBy: ["WP-7", "WP-8"] },
  { id: "G9.district-moe-aggregates", group: "G9", title: "District and Ministry aggregates match seeded truth with minimum-cell suppression", requires: "BROWSER", blockedBy: ["WP-8"] },
  // G10
  { id: "G10.closure-mid-rotation", group: "G10", title: "A closure mid-rotation shifts A/B days and due dates correctly", requires: "NATIVE_DB", blockedBy: ["WP-16"] },
  { id: "G10.late-enrolment-transfer", group: "G10", title: "Late enrolment, class change and cross-school transfer keep records and SLM continuous yet isolated", requires: "NATIVE_DB", blockedBy: ["WP-5", "WP-7"] },
  { id: "G10.term-end-summative", group: "G10", title: "Term-end summative window keeps exam content confidential; report cards issue", requires: "BROWSER", blockedBy: ["WP-7"] },
  // G11
  { id: "G11.consent-gate", group: "G11", title: "AI tutor is unavailable until consent and policy acceptance are recorded", requires: "BROWSER", blockedBy: ["WP-11"] },
  { id: "G11.placement-seeds-slm", group: "G11", title: "Placement result seeds the initial learner state", requires: "NATIVE_DB", blockedBy: ["WP-5"] },
  // G12
  { id: "G12.role-sign-in", group: "G12", title: "Every role signs in and lands on its own portal", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: DW, title: "sign", observed: "BROWSER" }] },
  { id: "G12.privileged-two-step", group: "G12", title: "Privileged roles require the second factor; invalid, reused and stale factors are refused", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: TWO, title: "", observed: "BROWSER" }] },
  { id: "G12.step-up-return", group: "G12", title: "Aged assurance gets 428; re-verification returns to the originating page; action repeated explicitly", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: TWO, title: "step-up", observed: "BROWSER" }] },
  { id: "G12.revocation", group: "G12", title: "Sign-out-everywhere and disable end live sessions", requires: "BROWSER", blockedBy: [],
    existing: [{ spec: TWO, title: "revoke", observed: "BROWSER" }] },
  { id: "G12.hosted-idp", group: "G12", title: "Real identity provider: factor behaviour, throttling and lockout", requires: "HOSTED", blockedBy: ["WP-12"] },
] as const;

export type Outcome = "PASS" | "FAIL" | "SKIPPED" | "NOT_RUN";
export type ScenarioResult = { id: string; outcome: Outcome; observed: EvidenceLevel };
export type ScenarioVerdict = "PASS" | "FAIL" | "BELOW_REQUIRED_EVIDENCE" | "NOT_RUN";

export type ReceiptEvaluation = {
  verdicts: Record<string, ScenarioVerdict>;
  unknownIds: string[];
  duplicateIds: string[];
  counts: Record<ScenarioVerdict, number>;
  /** Passing results by the evidence level actually observed (mocked never hides inside "passed"). */
  passedByEvidence: Record<EvidenceLevel, number>;
  pilot: "READY" | "NOT_READY";
};

/** Judges a run receipt against the contract. Pure; never relaxes a requirement. */
export function evaluateReceipt(results: readonly ScenarioResult[], scenarios: readonly PilotScenario[] = PILOT_SCENARIOS): ReceiptEvaluation {
  const known = new Map(scenarios.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const unknownIds: string[] = [];
  const duplicateIds: string[] = [];
  const verdicts: Record<string, ScenarioVerdict> = Object.fromEntries(scenarios.map((s) => [s.id, "NOT_RUN" as ScenarioVerdict]));
  const passedByEvidence = Object.fromEntries(EVIDENCE_LEVELS.map((l) => [l, 0])) as Record<EvidenceLevel, number>;

  for (const r of results) {
    const scenario = known.get(r.id);
    if (!scenario) { unknownIds.push(r.id); continue; }
    if (seen.has(r.id)) { duplicateIds.push(r.id); verdicts[r.id] = "FAIL"; continue; }
    seen.add(r.id);
    if (r.outcome === "FAIL") verdicts[r.id] = "FAIL";
    else if (r.outcome !== "PASS") verdicts[r.id] = "NOT_RUN";
    else if (evidenceRank(r.observed) < evidenceRank(scenario.requires)) verdicts[r.id] = "BELOW_REQUIRED_EVIDENCE";
    else { verdicts[r.id] = "PASS"; passedByEvidence[r.observed]++; }
  }

  const counts = { PASS: 0, FAIL: 0, BELOW_REQUIRED_EVIDENCE: 0, NOT_RUN: 0 } as Record<ScenarioVerdict, number>;
  for (const v of Object.values(verdicts)) counts[v]++;
  const pilot = counts.PASS === scenarios.length && unknownIds.length === 0 && duplicateIds.length === 0 ? "READY" : "NOT_READY";
  return { verdicts, unknownIds, duplicateIds, counts, passedByEvidence, pilot };
}

/** One-line receipt summary for CI step summaries (counts only; no response bodies). */
export function summarizeEvaluation(e: ReceiptEvaluation): string {
  const ev = EVIDENCE_LEVELS.map((l) => `${l}=${e.passedByEvidence[l]}`).join(" ");
  return `PILOT_ACCEPTANCE ${e.pilot} pass=${e.counts.PASS} fail=${e.counts.FAIL} below_evidence=${e.counts.BELOW_REQUIRED_EVIDENCE} not_run=${e.counts.NOT_RUN}` +
    ` unknown=${e.unknownIds.length} duplicate=${e.duplicateIds.length} | passed_by_evidence ${ev}`;
}
