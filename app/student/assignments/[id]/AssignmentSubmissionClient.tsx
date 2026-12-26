"use client";

import { useEffect, useState } from "react";
import { enqueueOfflineRequest } from "@/lib/offline-queue";
import { saveDraftOffline, getDraftOffline, removeDraftOffline } from "@/lib/offline/assignmentDraftQueue";

type GradeData = {
  score: number | null;
  points: number;
  feedback: string | null;
  gradedAt: string | null;
  turnedInAt: string | null;
  teacherApproved?: boolean;
  autoReleasedAt?: string | null;
};

type Props = {
  assignmentId: string;
  title: string;
  instructions: string | null;
  existingContent: string;
  gradeData?: GradeData | null;
};

export default function AssignmentSubmissionClient(props: Props) {
  const { gradeData } = props;
  const [content, setContent] = useState(props.existingContent);
  const [status, setStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [draftBanner, setDraftBanner] = useState<string | null>(null);

  useEffect(() => {
    if (props.existingContent) return;
    getDraftOffline(props.assignmentId).then((draft) => {
      if (!draft) return;
      setContent(draft.body);
      const savedTime = new Date(draft.savedAt).toLocaleString("en-LR", { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" });
      setDraftBanner(`You have an unsaved draft from ${savedTime}`);
    });
  }, [props.assignmentId, props.existingContent]);

  function handleContentChange(value: string) {
    setContent(value);
    if (!props.existingContent) {
      saveDraftOffline(props.assignmentId, value);
    }
  }

  const wordCount = content.trim().split(/\s+/).filter(Boolean).length;

  const isGraded = gradeData?.score !== null && gradeData?.score !== undefined;
  const isSubmitted = !!props.existingContent || !!gradeData?.turnedInAt;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setStatus(null);

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await enqueueOfflineRequest({
          type: "assignment-submission",
          endpoint: "/api/student/sync",
          payload: {
            assignmentId: props.assignmentId,
            content,
            clientUpdatedAt: new Date().toISOString(),
          },
          resourceType: "assignment_submission",
          resourceId: props.assignmentId,
          operationType: "assignment.submit",
          dedupeKey: `assignment-submission:${props.assignmentId}`,
        });
        saveDraftOffline(props.assignmentId, content);
        setStatus("Saved offline — will submit when reconnected");
        return;
      }

      const response = await fetch(`/api/student/assignments/${props.assignmentId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "Failed to submit assignment.");
      await removeDraftOffline(props.assignmentId);
      setDraftBanner(null);
      setStatus("Assignment submitted successfully.");
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Failed to submit assignment.";
      setStatus(msg);
    } finally {
      setSubmitting(false);
    }
  }

  if (isGraded && gradeData) {
    return (
      <div className="space-y-5">
        {props.instructions ? (
          <section className="home-panel whitespace-pre-wrap">
            {props.instructions}
          </section>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {gradeData.autoReleasedAt && !gradeData.teacherApproved ? (
            <span className="ll3-chip">
              AI score — not confirmed by your teacher
            </span>
          ) : (
            <span className="ll3-chip">
              Graded by Teacher
            </span>
          )}
          {gradeData.gradedAt ? (
            <span className="text-sm text-[var(--ll-text-muted)]">
              {new Date(gradeData.gradedAt).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" })}
            </span>
          ) : null}
        </div>
        {gradeData.autoReleasedAt && !gradeData.teacherApproved ? (
          <p className="text-sm text-[var(--ll-text-muted)]">
            This score came from AI and is not an official grade until your teacher confirms it.
          </p>
        ) : null}

        <div className="home-panel">
          <p className="text-base font-bold">Your Score</p>
          <p className="mt-2 text-5xl font-bold text-[var(--ll-text)]">
            {gradeData.score}
            <span className="ml-1 text-2xl font-normal text-[var(--ll-text-muted)]">/ {gradeData.points}</span>
          </p>
          {gradeData.score! > gradeData.points ? <p className="mt-2 text-base text-[var(--ll-text)]">Ask your teacher to check this mark.</p> : null}
        </div>

        {gradeData.feedback ? (
          <div className="home-panel">
            <p className="text-base font-bold">Feedback</p>
            <p className="mt-3 whitespace-pre-wrap text-base text-[var(--ll-text)]">{gradeData.feedback}</p>
          </div>
        ) : null}

        {props.existingContent ? (
          <div className="home-panel">
            <p className="text-base font-bold">Your Submission</p>
            <p className="mt-3 whitespace-pre-wrap text-base text-[var(--ll-text)]">{props.existingContent}</p>
          </div>
        ) : null}
      </div>
    );
  }

  if (isSubmitted && !isGraded) {
    return (
      <div className="space-y-5">
        {props.instructions ? (
          <section className="home-panel whitespace-pre-wrap">
            {props.instructions}
          </section>
        ) : null}

        <div className="flex items-center gap-3">
          <span className="ll3-chip">
            Submitted — awaiting grade
          </span>
        </div>

        {gradeData?.feedback && gradeData.autoReleasedAt && !gradeData.teacherApproved ? (
          <div className="home-panel">
            <p className="text-base font-bold">
              AI feedback (provisional)
            </p>
            <p className="mt-1 text-sm text-[var(--ll-text-muted)]">
              This is not a grade. Your teacher will review your work and confirm your official score.
            </p>
            <p className="mt-3 whitespace-pre-wrap text-base text-[var(--ll-text)]">{gradeData.feedback}</p>
          </div>
        ) : null}

        {props.existingContent ? (
          <div className="home-panel">
            <p className="text-base font-bold">Your Submission</p>
            <p className="mt-3 whitespace-pre-wrap text-base text-[var(--ll-text)]">{props.existingContent}</p>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit}>
      {props.instructions ? (
        <section className="home-panel whitespace-pre-wrap">
          {props.instructions}
        </section>
      ) : null}

      {draftBanner ? (
        <div className="home-panel" role="status">
          {draftBanner}
        </div>
      ) : null}

      <label className="block">
        <span className="mb-2 block text-base font-medium text-[var(--ll-text)]">Your response</span>
        <textarea
          value={content}
          onChange={(event) => handleContentChange(event.target.value)}
          className="min-h-56 w-full rounded-xl border border-[var(--ll-border-strong)] bg-[var(--ll-surface)] px-4 py-3 text-base text-[var(--ll-text)]"
          placeholder="Write your assignment response here..."
          required
        />
      </label>

      <div className="flex items-center justify-between text-sm text-[var(--ll-text-muted)]">
        <span>Word count: {wordCount}</span>
        <button
          type="submit"
          disabled={submitting || !content.trim()}
          className="pdv2-action pdv2-action-primary"
        >
          {submitting ? "Submitting…" : "Submit Assignment"}
        </button>
      </div>

      {status ? <p role="status" className="text-[var(--ll-text)]">{status}</p> : null}
    </form>
  );
}
