# Provisional adaptive practice history

REC-10 preserves the Grade 4 authority guard introduced by e3fc5471. Practice
submissions remain `PROVISIONAL_UNBOUND`, with `masteryUpdated: false`. They do
not write StudentAdaptiveAttempt, AssessmentAttempt, mastery, grades or official
progression. Existing difficulty calculations and mastery-gap detection are
unchanged.

Generation seals protocol version 2 metadata: learner, school, subject, grade,
served difficulty, strand, question hash, option bounds and the server answer
key. Old sessions without this context must be regenerated. Client-supplied
keys or academic metadata cannot change scoring. The existing two-hour expiry
is unchanged.

A successful submission atomically stores one required AuditLog receipt, keyed
by `adaptive-practice:<server practice set UUID>`. It includes the versioned
calculation, served context, provisional score, next difficulty, sequence,
timestamp and answer fingerprint. Raw answers and answer keys are not stored
in the receipt. A transaction advisory lock serializes history changes for the
learner, school, subject, grade and strand. Current learner membership is checked
again inside that transaction. Audit failure rolls back the operation.

An identical authenticated retry returns the receipt without requiring the
grading cookie or key. A different answer payload or tenant binding conflicts.
The route checks current learner and school before accessing a receipt. Invalid
or incomplete stored receipts fail closed instead of fabricating history.

Subsequent generation can use these receipts as practice-only instructional
advice. Responses identify `PROVISIONAL_PRACTICE` versus `EXISTING_GAP`; a
provisional target is never persisted as a mastery gap. History uses the existing
ten-result difficulty window within the exact subject and grade. Active strand
catalog compatibility is checked before generation. Existing historical attempts
remain a read-only fallback when provisional receipts are absent.

Native PostgreSQL acceptance covers concurrency, audit rollback, changed tenant
authority, payload conflicts, no-key replay, Grade 4 and Grade 9, and zero writes
to guarded academic tables. Provider generation is synthetic in these tests.
Independent acceptance and final composition review remain Atlas's authority.
