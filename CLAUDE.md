# LiberiaLearn: Claude Code entry point

Shared governance lives in the two files imported below and applies to every
agent. This file adds only what is specific to Claude Code.

@AGENTS.md
@docs/agents/CORE_AGENT_RULES.md

## Scope of context

- Use current-state and rollout documents only for national rollout or sprint
  planning. Load an operational, security, curriculum, or AI contract only when
  the task enters that domain.
- Verify live claims independently before reporting them. Historical notes and
  agent recommendations are evidence, not authorization.
- Production feature flags, provider funding, and release checks belong to the
  deployment route, not ordinary local tasks.

## Plugins and skills

- Repository rules and the owner's instructions take precedence over plugin
  workflows, including Superpowers.
- Use a Superpowers skill when it clearly fits the task, not on a small chance
  that it might apply. Keep its useful disciplines: test-first development for
  behaviour changes, systematic debugging, and independent review.
- For routine scoped work, do not add brainstorming rounds, planning documents,
  design commits, extra delegation, or repeated verification unless the task or
  a repository gate requires them.
