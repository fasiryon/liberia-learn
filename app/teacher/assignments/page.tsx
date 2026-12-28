"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { AITrustBadge } from "@/components/ai/AITrustBadge";
import { markFromShare, markOutOf, markProblem, typedMark } from "@/lib/assignments/marks";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type AssignmentRow = {
  id: string;
  title: string;
  description: string;
  classId: string;
  className: string;
  teacherName: string;
  subject: string;
  points: number;
  dueAt: string | null;
  createdAt: string;
  submittedCount: number;
  completionCount: number;
  gradedCount: number;
  studentCount: number;
  averageScore: number | null;
  pendingStudents: string[];
};

type AssignmentSubmissionRow = {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  className: string;
  subject: string;
  points: number;
  dueAt: string | null;
  studentId: string;
  studentName: string;
  submittedAt: string | null;
  seenWork: string;
  score: number | null;
  feedback: string;
  content: string;
};

type FormState = Record<
  string,
  {
    grade: string;
    feedback: string;
    saving: boolean;
    assisting: boolean;
    message: string | null;
    aiSuggestion?: {
      suggestedScore: number | null;
      feedback: string;
      strengths: string[];
      improvements: string[];
      confidence: "high" | "medium" | "low";
      warning?: string;
    } | null;
  }
>;

export default function TeacherAssignmentsPage() {
  const searchParams = useSearchParams();
  const created = searchParams.get("created") === "1";
  const [submissions, setSubmissions] = useState<AssignmentSubmissionRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [formState, setFormState] = useState<FormState>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/teacher/assignments", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to load assignment grading queue");
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setAssignments((data.assignments ?? []) as AssignmentRow[]);
        const rows = (data.submissions ?? []) as AssignmentSubmissionRow[];
        setSubmissions(rows);
        setFormState(
          Object.fromEntries(
            rows.map((row) => [
              row.id,
              {
                grade: row.score?.toString() ?? "",
                feedback: row.feedback ?? "",
                saving: false,
                assisting: false,
                message: null,
                aiSuggestion: null,
              },
            ])
          )
        );
      })
      .catch((fetchError: Error) => {
        if (active) setError(fetchError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function updateField(id: string, field: "grade" | "feedback", value: string) {
    setFormState((current) => ({
      ...current,
      [id]: {
        grade: current[id]?.grade ?? "",
        feedback: current[id]?.feedback ?? "",
        saving: current[id]?.saving ?? false,
        assisting: current[id]?.assisting ?? false,
        message: null,
        aiSuggestion: current[id]?.aiSuggestion ?? null,
        [field]: value,
      },
    }));
  }

  async function requestAiAssist(submission: AssignmentSubmissionRow) {
    setFormState((state) => ({
      ...state,
      [submission.id]: {
        grade: state[submission.id]?.grade ?? "",
        feedback: state[submission.id]?.feedback ?? "",
        saving: state[submission.id]?.saving ?? false,
        assisting: true,
        message: null,
        aiSuggestion: state[submission.id]?.aiSuggestion ?? null,
      },
    }));

    try {
      const response = await fetch("/api/teacher/grading-assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: submission.id,
          studentAnswer: submission.content || "No response recorded.",
          objectives: [submission.assignmentTitle],
          rubric: `Give suggestedScore as a percent from 0 to 100. Use the assignment title and response as the grounding source.`,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error ?? "AI grading assistance is unavailable.");
      }

      // The suggestion is a percent. The teacher sees, and saves, its share of the points.
      const suggested = typeof data.suggestedScore === "number" ? data.suggestedScore : null;
      setFormState((state) => ({
        ...state,
        [submission.id]: {
          ...state[submission.id],
          grade:
            suggested !== null
              ? String(markFromShare(suggested, 100, submission.points))
              : state[submission.id]?.grade ?? "",
          feedback: typeof data.feedback === "string" ? data.feedback : state[submission.id]?.feedback ?? "",
          assisting: false,
          message: suggested === null ? "There is no suggested mark. Type a mark." : "AI suggestion added. Review before saving.",
          aiSuggestion: {
            suggestedScore: suggested,
            feedback: typeof data.feedback === "string" ? data.feedback : "",
            strengths: Array.isArray(data.strengths) ? data.strengths : [],
            improvements: Array.isArray(data.improvements) ? data.improvements : [],
            confidence:
              data.confidence === "high" || data.confidence === "medium" || data.confidence === "low"
                ? data.confidence
                : "medium",
            warning: typeof data.warning === "string" ? data.warning : undefined,
          },
        },
      }));
    } catch (error: any) {
      setFormState((state) => ({
        ...state,
        [submission.id]: {
          ...state[submission.id],
          assisting: false,
          message: error?.message ?? "AI grading assistance is unavailable.",
        },
      }));
    }
  }

  async function rejectAiAssist(submission: AssignmentSubmissionRow) {
    await fetch("/api/teacher/grading-assist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "reject",
        submissionId: submission.id,
        studentAnswer: submission.content || "No response recorded.",
        objectives: [submission.assignmentTitle],
      }),
    }).catch(() => null);
    setFormState((state) => ({
      ...state,
      [submission.id]: {
        ...state[submission.id],
        aiSuggestion: null,
        message: "AI suggestion rejected.",
      },
    }));
  }

  async function saveGrade(id: string, aiGradingAssistAction?: "accepted" | "edited") {
    const current = formState[id];
    const submission = submissions.find((row) => row.id === id);
    if (!current || !submission) return;
    const mark = typedMark(current.grade);
    const problem = markProblem(mark, submission.points);
    if (problem) {
      setFormState((state) => ({ ...state, [id]: { ...state[id], message: problem } }));
      return;
    }

    setFormState((state) => ({
      ...state,
      [id]: { ...state[id], saving: true, message: null },
    }));

    try {
      const response = await fetch(`/api/teacher/assignments/${id}/grade`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grade: mark,
          feedback: current.feedback,
          aiGradingAssistAction,
          seenWork: submission.seenWork,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? "Failed to save grade");
      }

      setSubmissions((rows) =>
        rows.map((row) =>
          row.id === id
            ? { ...row, score: data.submission.score, feedback: data.submission.feedback }
            : row
        )
      );
      setFormState((state) => ({
        ...state,
        [id]: {
          ...state[id],
          saving: false,
          grade: data.submission.score?.toString() ?? "",
          feedback: data.submission.feedback ?? "",
          message: "Saved",
        },
      }));
    } catch (saveError: any) {
      setFormState((state) => ({
        ...state,
        [id]: {
          ...state[id],
          saving: false,
          message: saveError?.message ?? "Failed to save grade",
        },
      }));
    }
  }

  const day = (iso: string) => new Date(iso).toLocaleDateString("en-LR");

  return (
    <div className="home" aria-busy={loading}>
      <header className="home-top">
        <div><h1>Assignments</h1><p>See what you have assigned, and give each answer a mark.</p></div>
        <InteractiveButton primary href="/teacher/assignments/new">Create Assignment</InteractiveButton>
      </header>

      {created && <div className="home-unsent" role="status"><p>Assignment created. Students can now open it from their assignment view, and submissions will appear here for grading.</p></div>}

      {loading ? <section className="home-panel" role="status"><p>Loading assignments…</p></section>
        : error ? <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>
        : <div className="staff-stack">
          <section className="home-panel" aria-labelledby="assigned">
            <h2 id="assigned">Recent assignments</h2>
            {assignments.length === 0 ? <p>No assignments yet. Create your first assignment to get started.</p>
              : <ul className="staff-list">{assignments.map((assignment) => <li key={assignment.id} className="staff-item">
                <div className="staff-top">
                  <div><h3>{assignment.title}</h3><small>{assignment.className} · {subjectLabel(assignment.subject)} · out of {assignment.points}</small></div>
                  <a className="pdv2-action" href={`/api/teacher/assignments/${assignment.id}/export`} aria-label={`Download ${assignment.title} as a table`}>Download as a table</a>
                </div>
                {assignment.description && <p className="staff-short">{assignment.description}</p>}
                <p>{assignment.completionCount} of {assignment.studentCount} completed · {assignment.gradedCount} marked · {assignment.averageScore == null ? "No marks yet" : `Average ${assignment.averageScore}%`}</p>
                {assignment.pendingStudents.length === 0
                  ? <p>{assignment.studentCount > 0 ? "Everyone in this class has completed the assignment." : "No students are enrolled in this class yet."}</p>
                  : <p>Not completed: {assignment.pendingStudents.slice(0, 6).join(", ")}{assignment.pendingStudents.length > 6 && ` and ${assignment.pendingStudents.length - 6} more`}</p>}
                <small>Assigned {day(assignment.createdAt)} by {assignment.teacherName} · Due {assignment.dueAt ? new Date(assignment.dueAt).toLocaleString("en-LR") : "not set"}</small>
              </li>)}</ul>}
          </section>

          <h2>Submissions</h2>
          {submissions.length === 0 && <section className="home-panel"><p>No submissions need grading yet.</p></section>}
          {submissions.map((submission) => {
            const state = formState[submission.id] ?? { grade: "", feedback: "", saving: false, assisting: false, message: null, aiSuggestion: null };
            const idea = state.aiSuggestion;
            return <section key={submission.id} className="home-panel" aria-label={`${submission.studentName}, ${submission.assignmentTitle}`}>
              <div className="staff-top">
                <div><h3>{submission.studentName}</h3><p>{submission.assignmentTitle}</p><small>{submission.className} · {subjectLabel(submission.subject)} · {submission.submittedAt ? `Handed in ${new Date(submission.submittedAt).toLocaleString("en-LR")}` : "Not submitted yet"}</small></div>
                <span className="staff-tag">{submission.score == null ? "To mark" : `Mark ${markOutOf(submission.score, submission.points)}`}</span>
              </div>
              <dl className="staff-answers"><div><dt>Student response</dt><dd>{submission.content || "No response recorded."}</dd></div></dl>
              <form className="staff-form" onSubmit={(event) => { event.preventDefault(); void saveGrade(submission.id, idea ? "edited" : undefined); }} noValidate>
                <label className="staff-field staff-mark">Mark (out of {submission.points})
                  <input type="number" min={0} max={submission.points} value={state.grade} onChange={(event) => updateField(submission.id, "grade", event.target.value)} />
                </label>
                <label className="staff-field">Feedback
                  <textarea rows={4} value={state.feedback} onChange={(event) => updateField(submission.id, "feedback", event.target.value)} placeholder="Add clear, constructive feedback for the student and guardian." />
                </label>
                {idea && <div className="staff-box">
                  <p><b>AI suggestion for teacher review</b></p>
                  <AITrustBadge confidenceScore={idea.confidence === "high" ? 0.9 : idea.confidence === "medium" ? 0.68 : 0.35} hadFallback={idea.confidence === "low"} view="teacher" />
                  <p>Suggested mark: {idea.suggestedScore === null ? "None" : `${idea.suggestedScore}% = ${markOutOf(markFromShare(idea.suggestedScore, 100, submission.points), submission.points)}`}</p>
                  <p>Strengths: {idea.strengths.slice(0, 2).join("; ") || "Review response against rubric."}</p>
                  <p>Improve next: {idea.improvements.slice(0, 2).join("; ") || "Add teacher-specific feedback."}</p>
                  {idea.warning && <p><b>{idea.warning}</b></p>}
                  <div className="staff-buttons">
                    <InteractiveButton onClick={() => saveGrade(submission.id, "accepted")} disabled={state.saving || idea.suggestedScore === null}>Accept and save</InteractiveButton>
                    <InteractiveButton onClick={() => rejectAiAssist(submission)}>Reject</InteractiveButton>
                  </div>
                  <small>Teacher approval is required. You can change the mark and the feedback above before you save.</small>
                </div>}
                {state.message && <p role="status"><b>{state.message}</b></p>}
                <div className="staff-buttons">
                  <InteractiveButton primary type="submit" disabled={state.saving}>{state.saving ? "Saving..." : "Save Grade"}</InteractiveButton>
                  <InteractiveButton onClick={() => requestAiAssist(submission)} disabled={state.assisting || !submission.content}>{state.assisting ? "Getting AI help..." : "AI grading assist"}</InteractiveButton>
                </div>
              </form>
            </section>;
          })}
        </div>}
    </div>
  );
}
