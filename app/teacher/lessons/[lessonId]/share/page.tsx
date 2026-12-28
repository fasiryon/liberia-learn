"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export default function LessonSharePage() {
  const { lessonId } = useParams<{ lessonId: string }>();
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Fetch teacher dashboard to get schoolId
    fetch("/api/teacher/dashboard")
      .then((r) => r.json())
      .then((data) => {
        setSchoolId(data.schoolId ?? null);
      })
      .catch(() => setError("Failed to load school context"))
      .finally(() => setLoading(false));
  }, []);

  async function handleShare() {
    if (!schoolId) return;
    setSharing(true);
    setError(null);
    setSaved(null);
    try {
      const res = await fetch(`/api/teacher/lessons/${lessonId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to share lesson");
      setSaved("This lesson is now shared with your school.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSharing(false);
    }
  }

  async function handleUnshare() {
    if (!schoolId) return;
    setSharing(true);
    setError(null);
    setSaved(null);
    try {
      const res = await fetch(`/api/teacher/lessons/${lessonId}/share`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolId }),
      });
      if (!res.ok) throw new Error("Failed to unshare lesson");
      setSaved("This lesson is no longer shared.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="home" aria-busy={loading || sharing}>
      <header className="home-top"><div><h1>Share lesson</h1></div><InteractiveButton href={`/teacher/lessons/${lessonId}/edit`}>Edit lesson</InteractiveButton></header>
      <section className="home-panel staff-narrow">
        <p>All teachers at your school can see a shared lesson under “Shared with me”.</p>
        {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}
        {saved && <p role="status"><b>{saved}</b></p>}
        <div className="staff-buttons">
          <InteractiveButton primary onClick={handleShare} disabled={sharing || !schoolId}>Share with my school</InteractiveButton>
          <InteractiveButton onClick={handleUnshare} disabled={sharing || !schoolId}>Stop sharing</InteractiveButton>
        </div>
      </section>
    </div>
  );
}
