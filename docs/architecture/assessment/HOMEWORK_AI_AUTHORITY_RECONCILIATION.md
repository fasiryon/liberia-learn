# REC-11: homework AI authority reconciliation

Bound composition: FD-2 c12022b994f76dabcd5a69920e9624e8c28fd725.

**Not yet on main (23 December 2026):** the FD-2 demo-school rules described below
belong to a later batch. Until it lands, the five native cases that need them fail:
one in REC-07, three in REC-11 and one in REC-12. Do not skip or remove them.

`HomeworkGrader.gradeSubmission` stores model output in HomeworkSubmission
`aiScore` and `aiFeedback`. It does not set `teacherScore` or `aiReviewed` and
does not create official Grade, AssessmentAttempt or mastery records. A teacher's
zero remains distinct from an absent score. The separate `homeworkGrader.ts`
module supplies proposals for AssignmentSubmission; it is not a second official
HomeworkSubmission writer. REC-07 addresses that assignment submission path.

FD-2's existing `assertLegacyRecordWriteAllowed` runs before AgentTask creation
or provider work. Demo-school refusal is audited; unavailable refusal audit or
misconfigured demo mode refuses grading. This reconciliation adds no competing
guard and does not change real-school behavior.

The student homework API withholds AI feedback until `aiReviewed`. The review
route is an authorized human action and has FD-2 transaction-bound class
authority. Its boolean review does not populate the separate teacher score.
Teacher homework review responses already label AI suggestions PROVISIONAL and
teacher scores TEACHER_SCORED.

Native verification uses real PostgreSQL rows, current school lookup, actual
grader persistence and FD-2 audit writes. Provider output and moderation are
synthetic; external fetch is prohibited. Tests do not assert complete provider
quality, all UI behavior, or final Records V2 composition acceptance.

The repo audit's backend question does not reproduce as an automatic official
writer on this composition. No failing backend test is manufactured. Separate
screen issues remain for T1: assignments/page.tsx, assignments/[id]/page.tsx and
teacher/student/[id]/page.tsx use a teacherScore/aiScore fallback. T1 should label
or withhold provisional values explicitly. This backend receipt cannot close
those display concerns or substitute for Atlas acceptance.
