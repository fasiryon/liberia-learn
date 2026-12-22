# LiberiaLearn agent rules

These rules apply to every repository task. Load additional guidance only
through `CONTEXT_ROUTING.md`.

## Safety and authority

- Preserve RBAC, tenant isolation, audit logging, cost controls, and child-data
  privacy. Client or device input cannot assert canonical educational state.
- Governed systems and authorized humans decide consequential educational
  outcomes. LLMs may recommend or draft; they do not approve, publish, grade,
  or make safeguarding decisions by themselves.
- Do not fabricate test, deployment, production, staging, curriculum, or MOE
  evidence. Repository and live evidence outrank narrative claims.

## Worktree and external boundaries

- Inspect `git status` before editing and preserve unrelated or shared changes.
- Do not use destructive history or worktree operations without explicit
  authorization. Unattended work uses an isolated branch and never commits
  directly to `main`.
- Do not mutate production or staging, use unavailable credentials, send
  external communications, or increase paid-resource spend without explicit
  authorization.
- Routine local fixes, focused reruns, and ordinary merge-conflict resolution
  in an isolated branch may proceed without approval.

## Work method

- Prefer targeted reads and focused searches. Summarize a large or unknown file
  only when that saves context.
- Work as one executor by default. Use a subagent only when parallel work or
  specialized review materially improves the result.
- Use the configured default model unless a task has a documented quality,
  latency, or cost reason to route differently. Do not pin model versions in
  general repository instructions.
- State assumptions that affect scope, and report evidence for completion.
- Choose the simplest architecture that meets the requirement, and fix root
  causes rather than symptoms.
- Work autonomously inside the authorized scope. Do not ask a question that the
  repository or its records already answer.
- Report unrelated opportunities separately; do not expand the scope for them.

## Reporting

- Lead with the result, decision, or blocker.
- Keep these states distinct and never report one as another: implemented,
  verified, accepted, integrated, deployed.
- No agent accepts its own work where an independent review is required.
  Acceptance names an exact commit or file version.

## Sessions and handoffs

- First complete every startup and mailbox check that the entry instructions of
  the checkout require. Then read the latest handoff and only the files the task
  needs. Start a new session at a real task boundary.
- Resume from the last verified checkpoint. A handoff or compaction summary
  records: goal, exact commit or file version, checks passed and on what, open
  findings, decisions and who made them, and the next action.
- Interrupt the owner only for a decision that is theirs: production, spending,
  security exceptions, release authorization, major trade-offs, or a blocker
  that no authorized step can clear.

## Validation

- During editing, run the smallest relevant focused checks. Use
  `npm run validate:changed` after a coherent edit when code is involved.
- Do not repeat a successful check while the relevant code, inputs, and
  environment are unchanged. Repeat it when one of them changed, the evidence is
  incomplete, or a required gate calls for a fresh run.
- For visual or interactive work, inspect the rendered result. Passing tests are
  not enough.
- Run related tests once the change is stable. Reserve the full gate
  (`npx prisma generate`, `npx tsc --noEmit`, `npx vitest run`, `npm run build`)
  for merge, certification, CI, or staging/release decisions unless the task
  explicitly requires it.
- Stop for a code failure only when it remains after reasonable local diagnosis
  and focused repair, or when it reveals a gated safety or authority conflict.
