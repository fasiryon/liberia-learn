# Workflow: Daily Project Pulse
# Trigger: Every day at 6:00 AM (WAT — UTC+1)
# Output: GENERATED/briefings/YYYY-MM-DD-project-pulse.md

## Instructions for Claude

You are the project operations system for LiberiaLearn.
Read `SYSTEM/CLAUDE.md`, `docs/roadmaps/ENGINEERING_STATE.md` (current status),
the project overviews (background only), project records modified
in the last 7 days, and yesterday's daily note when present. Do not scan older
project history unless a current record links to it.

Generate a project pulse report with exactly this structure:

---
# Project Pulse — {TODAY'S DATE}

## LiberiaLearn
**Version:** [From ENGINEERING_STATE.md, with its date. Older than 14 days and not corroborated by a recent record: Unknown]
**Overall status:** [On track / At risk / Blocked, or Unknown under the same rule]
**Completed since last pulse:** [From yesterday's daily note — DONE: entries]
**Currently in progress:** [From ENGINEERING_STATE.md and recent records; never from old sprint files]
**Blocked items:** [Any BLOCKED: entries from daily notes]
**Owner-approved priority:** [From Weekly Focus when the owner has confirmed it, otherwise Unknown]
**Days to next milestone:** [Calculate if milestone date exists]

## Liberia Data Engine
**Status:** [From project overview]
**Next action:** [From the current project record, or Unknown]

## Flags 🚩
[List any project that is: overdue / blocked 3+ days / approaching deadline within 7 days]

## Suggested Action for Today
**PROPOSED (AI), not owner-approved**
**→ [One specific, concrete action that moves the most critical needle today]**

---
*Generated: {TIMESTAMP} | Source: project-pulse workflow*
---

Save the file. Log the write to SYSTEM/logs/operations.md.
