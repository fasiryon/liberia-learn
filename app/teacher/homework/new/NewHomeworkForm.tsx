// app/teacher/homework/new/NewHomeworkForm.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type ClassOption = { id: string; name: string };

export default function NewHomeworkForm({ classes }: { classes: ClassOption[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const form = e.currentTarget;
    const formData = new FormData(form);

    const classId = formData.get("classId") as string;
    const title = formData.get("title") as string;
    const instructions = (formData.get("instructions") as string) || "";
    const dueAt = (formData.get("dueAt") as string) || "";
    const questionsRaw = (formData.get("questions") as string) || "";

    // Very simple question format: 1 question per line
    const questions = questionsRaw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((prompt) => ({ prompt, points: 5 }));

    try {
      const res = await fetch("/api/homework/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId,
          title,
          instructions,
          dueAt: dueAt || null,
          questions,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "The homework was not saved. Please try again.");
      }

      // Go back to the homework list
      router.push("/teacher/homework");
      router.refresh();
    } catch (err: any) {
      console.error(err);
      setError(err.message ?? "Something went wrong");
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="staff-form">
      {error && <div role="alert" className="home-unsent" data-problem><p>{error}</p></div>}
      <label className="staff-field" htmlFor="homework-classId">Class
        <select id="homework-classId" name="classId">{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </label>
      <label className="staff-field" htmlFor="homework-title">Title
        <input id="homework-title" name="title" required placeholder="Homework 1: Fractions practice" />
      </label>
      <label className="staff-field" htmlFor="homework-instructions">Instructions
        <textarea id="homework-instructions" name="instructions" rows={3} placeholder="Explain to students what to do..." />
      </label>
      <label className="staff-field" htmlFor="homework-questions">Questions (one per line)
        <textarea id="homework-questions" name="questions" required rows={6} placeholder={"What is 3/4 + 1/2?\nExplain in your own words what a fraction is."} />
      </label>
      <label className="staff-field" htmlFor="homework-dueAt">Due date (optional)
        <input id="homework-dueAt" type="date" name="dueAt" />
      </label>
      <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create Homework"}</InteractiveButton></div>
    </form>
  );
}
