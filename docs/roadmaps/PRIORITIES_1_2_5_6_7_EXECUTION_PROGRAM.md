> **SUPERSEDED FOR SEQUENCING (2026-12-22).** Sequencing now comes from the LiberiaLearn Pilot Completion Program (r2, 2026-12-21; revision r3 pending independent review). P1, P2 and P5 map to its security, curriculum-authority and offline requirements. P6 (distribution) and P7 (measurement, experiments, quality operations) are preserved as program requirements, with P6 and the experiment runtime scheduled after the pilot.
>
> The program, its requirement register and its execution plan are maintained in the coordination workspace, outside this public repository. Index: [`docs/roadmaps/README.md`](README.md).
> Nothing in this file was deleted. Its capabilities are carried into the program's requirement register; none was dropped.

# Priorities 1, 2, 5, 6, and 7 Execution Program

## Purpose

This program turns the requested trust, curriculum-authority, offline,
distribution, and experimentation priorities into bounded sprints. It follows
the repository rule of one sprint per unattended cycle. No national-readiness
claim is allowed until the applicable gates below pass.

## Program order

### P1-A: Minor AI safety and safeguarding delivery truth

Status: COMPLETE and merged through PR #76 on 2026-08-03, merge commit
`8f3ad56d`.

Deliverables:

- Minor-facing AI moderation fails closed when the classifier is uncertain,
  malformed, or unavailable.
- Student tutor input and output are moderated.
- Adaptive-practice and newly generated WAEC content are moderated before use
  or persistence.
- Existing minor-facing tutor, grading, and lab paths treat every non-safe
  moderation result as blocked.
- Safeguarding delivery distinguishes intended recipients from confirmed
  durable inbox delivery.
- Failed safeguarding delivery does not create a success marker and remains
  eligible for retry.
- The 24-hour tier requires confirmed platform-fallback delivery.
- Sensitive safeguarding completion markers use required audit writes.

Gate:

- Standard code gate.
- Forced moderation-provider failure returns no raw student-facing AI output.
- Forced inbox and fallback-email failures create failure evidence, not a sent
  marker, and a later run remains retryable.

### P1-B: Tenant isolation, revocation, and required audit transitions

Status: COMPLETE and merged through PR #77 on 2026-08-03, merge commit
`c9363568`.

Deliverables:

- Fix school scoping when activating lesson videos.
- Filter curriculum video supplements by school, approval status, and active
  state before resolving private media URLs.
- Distinguish network failure from server rejection in offline lesson fallback.
- Add signed content version and revocation checks to cached content.
- Apply required audit writes to curriculum approval, rejection, privileged
  access changes, and other named sensitive mutations.
- Add route-level tenant tests for every corrected path.

Gate:

- Cross-school activation and media-read tests fail before the fix and pass
  after it.
- Revoked cached content cannot be opened offline after a manifest refresh.
- A forced audit-store failure prevents each named sensitive transition.

### P1-C: Privileged identity hardening

Status: ENGINEERING COMPLETE on `codex/privileged-mfa-hardening` as of
2026-08-05. Review, merge, Auth0 tenant configuration, migration deployment,
privileged-user enrollment, enforcement activation, and live walkthrough
remain pending. This is not an operational-completion claim.

Deliverables:

- MFA enrollment and recovery for ADMIN, MOE, and platform-admin accounts.
- Step-up authentication for exports, role changes, curriculum approval, and
  national controls.
- Session invalidation after role, school, password, or MFA-state changes.
- Recovery-code rotation, rate limiting, and audited break-glass procedure.

Escalation:

- Provider choice and any production-live User schema change require review.

### P1-D: Infrastructure and independent security proof

Deliverables:

- Re-run the literal NR-2 500-job flood and record actual drain time.
- Stop acknowledging unimplemented or unknown worker jobs as successful.
- Complete the external penetration test and remediate all critical and high
  findings, or record formal MOE acceptance.

External actions:

- A qualified independent penetration-testing vendor must be contracted.
- Production credentials and test windows must be approved by the owner.

## Curriculum authority

### P2-A: Immutable lesson provenance and lifecycle

Status: FEATURE COMPLETE IN STAGING as of 2026-08-13 on
`codex/p2a-provenance-step1`. Production deployment and cutover remain
prohibited pending final explicit authorization. See
`CURRENT_EXECUTION_STATE.md` for the live database, backfill, E2E, validation,
and deployment evidence.

Deliverables:

- Record source standards, generator and model, prompt version, evidence links,
  reviewer identity, reviewer qualification, review date, content version,
  risk score, approval basis, and revocation state.
- Preserve an immutable version history rather than overwriting provenance.
- Separate machine quality-gate success from human and MOE approval.
- Backfill legacy content as `legacy_unverified`, not falsely human-approved.

Escalation:

- CurriculumContent is production-live. Any schema change must stop for review
  before implementation.

### P2-B: Qualified review operations

Deliverables:

- Reviewer roster with subject, grade-band, and credential scope.
- Risk-based queues with two-person review for high-risk cells.
- Fully usable approve, reject, return-for-revision, and revoke interface.
- Required audit writes and conflict-safe review locking.
- Sampling and calibration reports by reviewer and content cell.

### P2-C: WAEC baseline alignment, curriculum benchmarking, and authority/
evidence governance

**SUPERSEDED 2026-08-17.** The scope below (a curated, licensed WAEC
past-paper import pipeline with a named licensing owner and contracted WAEC
reviewers) was the original P2-C definition and is explicitly retired. The
founder redefined P2-C to treat WAEC as a minimum external competency
baseline, not a content library to license or ingest: no past-paper
ingestion, no licensing deal, no claimed WAEC partnership or endorsement.
Liberia MOE remains the sole curriculum authority; LiberiaLearn's own
mastery target is expected to sit above the WAEC baseline. Full scope,
phase-by-phase requirements, and hard-stop conditions live in the founder
decision record captured at the top of the P2-C entry in
`docs/roadmaps/CURRENT_EXECUTION_STATE.md`, and research evidence is tracked
in `docs/research/WAEC_LIBERIA_BASELINE_AND_CURRICULUM_ALIGNMENT.md`.
Current deliverables under the redefined scope:

- Authoritative MOE/WAEC source registry with provenance, versioning, and
  lightweight rights governance (reference-only sources are never
  redistributed) — `lib/curriculum/benchmarking/rightsPolicy.ts`,
  `sourceVersioning.ts`, `prisma/schema.prisma` `CurriculumAuthoritySource*`.
- MOE-to-WAEC-baseline alignment graph with an explicit cognitive-demand
  depth taxonomy and baseline/mastery/extension distinction —
  `lib/curriculum/benchmarking/types.ts`, `depth.ts`.
- AI `WAEC_ALIGNMENT` SME reused from the P2-B independent-review
  architecture, labeled `AI_ASSESSED_ALIGNMENT` and never `WAEC_APPROVED` —
  `lib/curriculum/benchmarking/aiWaecAlignment.ts`,
  `lib/curriculum/review/aiReview.ts`.
- Deterministic curriculum gap/coverage engine and an above-baseline
  guarantee check, never based on title-similarity alone —
  `lib/curriculum/benchmarking/gapEngine.ts`.
- Original, LiberiaLearn-generated exam-preparation content only; no past
  papers, no systematic paraphrase of protected items —
  `lib/curriculum/benchmarking/originalAssessment.ts`.
- Report-only anti-teach-to-test signals so Curriculum V2 does not later
  collapse into exam drilling — `lib/curriculum/benchmarking/antiTeachToTest.ts`.

External actions under the redefined scope (optional, future, non-blocking):

- No license or written permission is required for the current scope
  (public-requirement analysis, not content reproduction).
- A future formal WAEC relationship remains a future external gate the
  program does not depend on to close.

## Offline core architecture

### P5-A: Signed offline packs and revocation manifests

Deliverables:

- Versioned school and grade packs with size budgets and integrity hashes.
- Signed manifest containing content versions, minimum client version, expiry,
  and revocations.
- Resumable range downloads and storage-pressure handling.
- A revoked item is blocked even when its lesson body remains on the device.

### P5-B: Offline synchronization and conflict policy

Status: COMPLETE in engineering on `feat/p5-b-offline-sync` (2026-08-27).

The canonical contract, supported writes, outbox states, idempotency behavior,
trust interaction, conflict policy, auth-expiry behavior, and unsupported
actions are documented in `docs/ops/OFFLINE_SYNCHRONIZATION_P5B.md` and tracked
in `CURRENT_EXECUTION_STATE.md`. No schema migration or production/staging
mutation was required.

Deliverables:

- Idempotent event IDs, resumable upload cursors, retry budgets, and dead-letter
  visibility.
- Explicit policies for assignment, grade, attendance, enrollment, and content
  conflicts.
- Shared-device logout, data partitioning, encryption, and wipe behavior.
- Multi-day disconnection and clock-skew test suite.

### P5-C: Classroom hub and device field proof

Deliverables:

- Local school-hub reference architecture and remote update process.
- Device-sharing mode and local-network discovery.
- Solar and battery sizing worksheet plus replacement process.
- Field test on named low-cost Android devices and measured 2G and 3G profiles.

External gate:

- Do not select hub hardware until pilot schools provide electricity, device,
  network, security, and support constraints.

## Distribution moat

### P6-A: Ministry and county adoption package

Deliverables:

- MOE decision brief, data-processing terms, safeguarding responsibilities,
  implementation RACI, pilot success measures, and exit plan.
- County onboarding checklist and school-readiness assessment.
- Teacher-champion selection, training, certification, and feedback loop.

### P6-B: Telecom, device, and financing partnerships

Deliverables:

- Telecom technical packet for zero-rating or education bundles.
- Device and classroom-hub specification with warranty and repair requirements.
- Donor investment case tied to learning outcomes and cost per active learner.
- Partner tracker with owner, next action, decision date, and evidence link.

External actions:

- MOE endorsement, telecom terms, device procurement, and donor commitments
  require named human owners and counterpart meetings.

### P6-C: Repeatable school onboarding

Deliverables:

- Safeguarding staff assignment is mandatory before activation.
- First academic year, classes, teachers, students, timetable, and first lesson
  are created and verified.
- Support channel, escalation path, and service-level expectations are tested.
- A school cannot become active while required readiness checks are incomplete.

## Experimentation and quality engine

### P7-A: Governed measurement foundation

Deliverables:

- Versioned event taxonomy for learning dosage, retention, mastery movement,
  teacher adoption, workflow completion, tutor helpfulness, AI grounding,
  hallucination, and safety decisions.
- Privacy-safe cohort definitions and synthetic-data exclusion.
- Metric definitions include numerator, denominator, window, eligibility,
  missing-data treatment, and owner.

### P7-B: Controlled experiment runtime

Deliverables:

- School or class-level assignment, holdouts, exposure logging, guardrails,
  sample-ratio checks, and early-stop rules.
- No individual child is assigned to a materially inferior safety policy.
- Analysis distinguishes exposure from assignment and reports uncertainty.

### P7-C: Quality operations

Deliverables:

- Red-team and regression sets by age, subject, language, and safety category.
- Human review sampling for tutor helpfulness, hallucination, and moderation
  false positives and false negatives.
- Release gates and rollback thresholds connected to measured quality.

## Future program: Learner Experience V2 (not started)

`docs/product/LEARNER_EXPERIENCE_V2_INTERACTIVE_RUNTIME.md` is the canonical
capture of an approved future major program (Learner Experience V2 /
Interactive Learning Runtime, Curriculum V2, Global Pedagogy Intelligence,
Teacher Experience V2, adaptive mastery/remediation expansion). It is
sequenced to start after P2-B, P2-C, and P5-A close, and does not change
their order. It uses its own `Phase A`-`F` lettering, deliberately distinct from this
document's `P1`-`P7` scheme, to avoid implying it is next in this specific
numbered queue. Do not drop it while executing P2/P5/P6/P7.

## Program-level outcome gate

This program is complete only when:

1. Trust defects are closed with live delivery and external security evidence.
2. Approved curriculum has defensible human or MOE provenance.
3. Offline learning survives realistic multi-day disconnection and revocation.
4. Distribution agreements have named owners and recorded counterpart action.
5. Product decisions can be evaluated through governed experiments and
   learning-quality measures.
