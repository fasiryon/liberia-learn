"use client";

import { useCallback, useEffect, useState } from "react";
import { TeacherReviewBoard, type FormativePanel } from "@/components/teacher/TeacherReviewBoard";
import type { HomeworkReviewRow } from "@/lib/gam/teacherReview";

type Loaded = { state: "loading" } | { state: "denied" } | { state: "error" } | { state: "ready"; canGradeOfficial: boolean; submissions: HomeworkReviewRow[] };

/** Loads the class-scoped homework review and the (separately gated) formative practice read for one class. */
export function TeacherReviewLoader({ classId }: { classId: string }) {
  const [homework, setHomework] = useState<Loaded>({ state: "loading" });
  const [formative, setFormative] = useState<FormativePanel>({ state: "unavailable" });

  // The authoritative homework list. Re-run after every successful official save (Atlas G-3 P2-1), so the screen shows
  // the recorded teacher mark and withdraws the grading actions without a manual reload.
  const loadHomework = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/classes/${encodeURIComponent(classId)}/homework-review`, { cache: "no-store" });
      if (res.status === 403) return setHomework({ state: "denied" });
      if (!res.ok) return setHomework({ state: "error" });
      const body = await res.json();
      setHomework({ state: "ready", canGradeOfficial: body.canGradeOfficial === true, submissions: body.submissions ?? [] });
    } catch {
      setHomework({ state: "error" });
    }
  }, [classId]);

  useEffect(() => {
    const id = encodeURIComponent(classId);
    void loadHomework();
    // Formative practice is off unless the preview flags are enabled; 404 means "not enabled", not an error.
    fetch(`/api/teacher/classes/${id}/preview-evidence?limit=50`, { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 404 || res.status === 403) return setFormative({ state: "unavailable" });
        if (!res.ok) return setFormative({ state: "error" });
        const body = await res.json();
        setFormative({ state: "ready", label: String(body.label ?? ""), responses: body.responses ?? [] });
      })
      .catch(() => setFormative({ state: "error" }));
  }, [classId, loadHomework]);

  if (homework.state === "loading") return <p className="text-sm text-[var(--ll-text-muted)]">Loading submissions…</p>;
  if (homework.state === "denied") return <p className="text-sm">You do not have review access to this class.</p>;
  if (homework.state === "error") return <p className="text-sm">Submissions could not be loaded. Try again later.</p>;
  return <TeacherReviewBoard classId={classId} canGradeOfficial={homework.canGradeOfficial} submissions={homework.submissions} formative={formative} onSaved={loadHomework} />;
}
