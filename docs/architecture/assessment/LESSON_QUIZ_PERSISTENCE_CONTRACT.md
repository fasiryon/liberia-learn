# Legacy lesson quiz persistence contract

This contract concerns the existing five-choice lesson quiz. GAM and Records V2
services and sealed academic specifications are unchanged. These AI-assisted
formative attempts and AdaptiveMasteryRecord estimates are not official grades
or governed mastery admission.

One authenticated server-issued sealed session may commit one attempt. Its
decoded sealed bytes determine the durable LearningEvent primary key and
AssessmentAttempt.sourceEventId. Equivalent base64 spellings have one identity.
A PostgreSQL transaction lock serializes in-flight duplicates; the unique event
primary key enforces durable consumption. A new legitimately issued seal is a
new session. The encrypted cookie expires after two hours; its durable receipt
has no shorter expiry.

The optional clientAttemptId UUID remains the online/offline attempt ID. Replay
requires the same learner, school, quiz and lesson context and the same answers
by question ID. Changing a UUID cannot consume a seal again; changing answers
on a consumed intent returns409. A stored offline pending-review attempt can
replay only within its learner/school/quiz/content binding, stays unscored and
reports masteryUpdated:false. A lost-response retry can use its original UUID
without the cookie. Current lesson membership is still required.

Completed replay also requires the stored contentId to match the scheduled
lesson's current contentId. New seals contain the contentId resolved at issuance;
first submission refuses a changed contentId with409 before scoring. The
persistence transaction rechecks resolved context before writing. A legacy seal
without contentId cannot create an attempt and returns400; request a fresh quiz.
Existing completed receipts remain replayable without a cookie when their full
stored context matches. A changed curriculum payload under the same contentId
is outside this identity check; this contract does not pin payload versions.

Attempt, canonical question-order details, per-answer adaptive updates, required
audit and event commit together. A second lock serializes concurrent legitimate
sessions for the same learner/skill so the existing EMA calculation loses no
answers. Neither the calculation nor skill mapping is changed. masteryUpdated
is true only when its five writes committed. On failure the transaction rolls
back and the response leaves the sealed cookie intact for retry.

Existing APIs have additive optional transaction clients, defaulting to prisma:

- recordAnswer(input, client?) accepts adaptiveMasteryRecord.
- logLearningEvent(input, {throwOnError?, client?}) accepts learningEvent. An
  explicitly required missing or failed event writer throws.
- resolveScheduledLessonContext(user, scheduledWorkId, client?) accepts the
  existing student, scheduledWork and enrollment delegates. The quiz uses the
  same authority checks again inside its persistence transaction.

Gap analysis is optional after the durable commit, requested only by the new
issuer. Replays do not call a provider. Review persistence failure cannot erase
the quiz result and is reported as unavailable. A process stopping before this
optional review can leave it absent; this is not a provider retry/outbox promise.
Existing downstream certificates, misconceptions and performance notifications
remain post-commit services, not newly certified transactional effects. T1's
screens can keep the request format and treat409 as a retained conflict; a
fresh quiz intent needs a newly issued session, not a regenerated retry UUID.
