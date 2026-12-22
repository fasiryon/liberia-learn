# LiberiaLearn business operating-system context

This short file is the shared context for vault workflows. It is not a source
of live deployment, sprint, test-count, curriculum-coverage, or financial
truth. Each workflow must verify facts from its named inputs.

## Identity and authority

- Product: LiberiaLearn, a multi-tenant national-scale education platform for
  Liberia.
- Primary public-sector stakeholder: Liberia Ministry of Education.
- Human review is required before external communications, financial
  commitments, curriculum approval/publication, consequential educational
  decisions, or production/staging mutation.
- LLM output is a draft or recommendation. Governed systems and authorized
  humans make decisions.

## Universal workflow boundaries

- Preserve tenant isolation and child-data privacy. Use the minimum personal
  data needed; national and MOE reporting must not expose student-level PII.
- Never invent status, metrics, contacts, commitments, deployment evidence, or
  test results. Mark missing facts as `Unknown` or `Needs human input`.
- Read only the workflow's named sources and directly relevant linked records.
  Prefer current and date-bounded records over historical scans.
- Do not send, publish, deploy, purchase, or mutate external systems. Write a
  reviewable artifact under `GENERATED/`.
- Date-stamp generated artifacts and log material automated writes in
  `SYSTEM/logs/operations.md`.

## Communication style

- Lead with the decision or status.
- Use precise, evidence-linked claims and distinguish fact from inference.
- For MOE material, use formal, plain, metric-aware language and disclose
  uncertainty or blockers.
- For technical reviews, provide actionable findings with file or evidence
  references.

## Context routes

| Workflow | Additional context |
| --- | --- |
| Daily pulse | `docs/roadmaps/ENGINEERING_STATE.md`, project overviews, records from the last 7 days, and the previous daily note |
| MOE brief | MOE overview, triggering request, and communications since the last meeting; open older records only when referenced |
| Security audit | Triggering scope plus only the relevant auth, tenant, privacy, database, or infrastructure files |
| Sprint review | Triggering sprint/date range, notes from that range, and current project overview |
| Weekly review | `docs/roadmaps/ENGINEERING_STATE.md`, weekly focus, plus records and generated artifacts from that week |
| Research | Triggering request and directly relevant existing research; verify time-sensitive claims from authoritative sources |

## Status sources

- `docs/roadmaps/ENGINEERING_STATE.md` is the current engineering state. State
  its date. When it is more than 14 days old, say so and report each status as
  `Unknown` unless a record from the last 7 days corroborates it.
- Project overviews and sprint files describe the product and its history. They
  are not evidence of current status.

## Weekly focus

Only the owner sets this section. Workflows never edit it. A suggestion from a
workflow stays in its report, labelled `PROPOSED (AI), not owner-approved`.

**Confirmed by owner on:** Needs human input

**Week of:** Needs human input
**Top priority:** Needs human input
**Secondary:** Needs human input
**Blocked on:** Needs human input
**Shipping this week:** Needs human input
