# REC-15 placement policy and engineering boundary

Bound implementation: c12022b994f76dabcd5a69920e9624e8c28fd725.
This reconciliation changes no scoring table, item bank, academic specification
or application code. It is not academic validation of placement.grade.v1.

The audit conflated the ten-item session limit with the fallback bank size.
The current mathematics fallback bank contains 25 items. Native execution of
actual issuance, response scoring and completion with ten perfect fallback
responses produces an advisory grade 11. With synthetic generated items, the
same actual service path can reach the existing table's grade 12 recommendation.
Both paths preserve the learner's current grade, create no mastery or Grade row,
and return a learner result marked pending human review without the estimated
grade or answer keys.

Teacher review appends an endorsement or adjustment and preserves both the
original diagnostic result and currentGrade. An explicit school ADMIN placement
confirmation is the separate official action. A learner, platform-flagged teacher
or another school's administrator cannot perform that action. Legitimate human
confirmation preserves the diagnostic score and scoring version, records the
decision and audit, replays the same grade and refuses a conflicting decision.
A failed currentGrade update rolls back the decision and result summary.

Native verification covers these existing boundaries using real PostgreSQL.
Model responses/provider outages and notifications are synthetic; no provider
or external fetch occurs. No new universal immediate-revocation or atomic audit
guarantee is claimed: the existing completion/decision audit is after its data
transaction. These tests do not validate mathematics-only questions as sufficient
evidence of whole-grade readiness.

Concrete academic-owner disposition requested through CoS:

1. Preserve placement.grade.v1 as the existing mathematics diagnostic advice,
   with the current explicit human confirmation boundary; assess whether the
   staff-facing recommendation needs stronger limitation wording under T1.
2. If whole-grade recommendations must change, approve a new versioned policy
   with validated item coverage, calibration and grade criteria before changing
   the mapping. No arbitrary numeric cap or invented cross-subject evidence is
   an acceptable engineering substitute.

The backend automatic-grade hypothesis is not reproduced; the recommendation's
academic sufficiency remains an owner decision. Atlas independently reviews the
exact engineering candidate. CoS retains final composition and academic release
gates. Passing these tests does not authorize academic publication.
