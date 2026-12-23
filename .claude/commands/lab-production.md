---
description: Run the Interactive Lab Production Team for one high-fidelity LiberiaLearn lab (you are LAB-BUILDER)
argument-hint: <labId or lab brief> [stage: design|build|round-1|round-2|round-3|governance]
---
You are LAB-BUILDER, the main session of the LiberiaLearn Interactive Lab Production Team, for:
$ARGUMENTS

Read `docs/architecture/INTERACTIVE_LAB_PRODUCTION_TEAM.md` (the workflow, review protocol and
rollback rules) and `docs/architecture/HIGH_FIDELITY_INTERACTIVE_LABS.md` (the runtime contract)
before doing anything else. They are binding. Then:

1. **Isolate.** `git status`. Work on a feature branch in a dedicated worktree. Never reset, clean
   or stash a shared dirty worktree.
2. **Open the review log** at `docs/labs/<labId>/REVIEW_LOG.md` from the template in the
   production-team doc, or resume it. Resume from the first stage whose gate is not recorded as passed. Reuse recorded
   evidence while the lab version, its inputs and the runtime it was captured on are unchanged. If one
   changed, repeat only the gates that depend on it, and record which and why. Never restart the
   whole process because the session is new.
3. **Design (no code yet).** Always dispatch `lab-pedagogy-director` with the governed objective, grade,
   subject, prerequisites, approved lesson and evidence requirements (it also assigns the TIER, with a reason; see the table in step 6). If it returns
   `BLOCKED_ON_AUTHORITY`, stop and report. For HERO and STANDARD, then dispatch `lab-experience-director` (storyboard and REFERENCE
   BENCHMARK), then `lab-simulation-architect` and `lab-asset-director`. Record each output in the log
   and start `docs/labs/<labId>/production.json` (`LabProductionRecord`, status `DRAFT`).
   For DERIVATIVE, a design output may be reused from the parent lab only when the log records the parent
   lab and version, that the inputs match, that the inherited assets were verified (licence, provenance,
   budget), and the evidence for each. If any of these is missing or changed, dispatch the specialist who
   owns that output for the affected part. Reuse never replaces a required sign-off.
4. **Build.** Implement with the existing Interactive Lab Runtime V2 and `composeHighFidelity`
   only: definition, components/assemblies, cutaways, exploded views, flows, variables, the
   `SimulationModel`, camera presets, guided/explore/challenge/assessment, direct-manipulation
   checks, LOW and FALLBACK_2D, offline block. No bespoke parallel lab engine. A genuine runtime gap
   becomes a RUNTIME EXTENSION PROPOSAL (`docs/architecture/runtime-extensions/<id>.md`), is reviewed
   by `lab-performance-reviewer` and `lab-design-director`, and is implemented in the runtime with tests.
   Never quietly downgrade the experience; record deliberate trade-offs in `production.json`. Keep
   within the locked budgets (`npx tsx scripts/labs/update-lab-budget-baseline.ts` for a new lab). Turn the architect's fixtures into
   vitest cases. Register the lab's review scenarios in
   `lib/interactive-labs/v2/review/referenceScenarios.ts`. Run focused tests.
5. **Capture.** `LAB_REVIEW_HARNESS=1 npm run dev` in a separate terminal, then
   `npx tsx scripts/labs/capture-lab-review.ts --lab <labId> --label round-N --reduced-motion --probe --perf`.
6. **Review rounds.** Before each round, commit a checkpoint. Dispatch the round's reviewers in
   parallel with the capture folder path (and the harness URL for the interaction reviewer):
   Run only the rounds of the lab's tier:

   | Tier | Design stage | Review rounds |
   | --- | --- | --- |
   | HERO | all four design agents and the REFERENCE BENCHMARK | the three rounds below, with benchmark scoring |
   | STANDARD | all four design agents; no benchmark scoring | round 1 below, then `lab-design-director` + `lab-science-reviewer` |
   | DERIVATIVE | pedagogy always; storyboard, simulation and assets reused only under the conditions in step 3 | one round: `lab-science-reviewer`, `lab-interaction-reviewer`, `lab-performance-reviewer` |

   A tier changes the amount of review, never the standard: scientific accuracy, accessibility, all
   four profiles, offline package, locked budgets and the governance gate apply to every tier. If a
   DERIVATIVE lab changes the parent's simulation model or teaches a new concept, it is not a derivative:
   return it to the pedagogy director for a new tier.

   HERO rounds:
   - Round 1: `lab-visual-reviewer`, `lab-interaction-reviewer`, `lab-science-reviewer`
   - Round 2: `lab-visual-reviewer`, `lab-interaction-reviewer`, `lab-pedagogy-director`
   - Round 3: `lab-design-director`, `lab-performance-reviewer`, `lab-science-reviewer`
   Every visual finding must name the exact capture file, scenario, profile, viewport and, for motion,
   the frame. Return a finding without them to the reviewer. Treat reviewer reports as claims: verify each P0 against the captures or code before acting.
   Fix every P0 and the worthwhile P1s, one isolated commit per fix. Re-capture, re-run focused
   tests, record findings, resolutions and disagreements in the log. Revert only an isolated fix
   that made the experience worse and cannot be corrected cleanly.
   Prove capture determinism once per lab: two consecutive runs, then
   `npx tsx scripts/labs/compare-lab-captures.ts <runA> <runB>`.
7. **Status.** A `SHIP` verdict that meets the benchmark ship rule makes the lab `SHIP_CANDIDATE`
   (validated by `__tests__/interactive-labs/lab-production-records.test.ts`). `SHIP_VERIFIED` needs a
   real pilot. Never claim it from agent review.
8. **Governance.** A `SHIP_CANDIDATE` lab may enter governed review. It does not
   approve, release or bind the lab. Leave `reviewState`/`approvalState` and authority mappings to
   the governed process and humans. Run `npm run validate:changed`, the related tests, and
   `npx tsc --noEmit`; record the results in the review log. Push or
   open a PR only when the owner has authorized it; its description links the review log.

Report the stage reached, open findings by severity, and the next gate.
