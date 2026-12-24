// app/teacher/homework/new/NewHomeworkForm.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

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
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="homework-classId" className="text-sm font-medium text-[var(--ll-text)]">
          Class
        </label>
        <select
          id="homework-classId"
          name="classId"
          className="w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
        >
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="homework-title" className="text-sm font-medium text-[var(--ll-text)]">
          Title
        </label>
        <input
          id="homework-title"
          name="title"
          required
          className="w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
          placeholder="Homework 1 – Fractions practice"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="homework-instructions" className="text-sm font-medium text-[var(--ll-text)]">
          Instructions
        </label>
        <textarea
          id="homework-instructions"
          name="instructions"
          rows={3}
          className="w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
          placeholder="Explain to students what to do..."
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="homework-questions" className="text-sm font-medium text-[var(--ll-text)]">
          Questions (one per line)
        </label>
        <textarea
          id="homework-questions"
          name="questions"
          required
          rows={6}
          className="w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
          placeholder={`Example:
1) What is 3/4 + 1/2 ?
2) Explain in your own words what a fraction is.`}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="homework-dueAt" className="text-sm font-medium text-[var(--ll-text)]">
          Due date (optional)
        </label>
        <input
          id="homework-dueAt"
          type="date"
          name="dueAt"
          className="[color-scheme:dark] w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="rounded-lg bg-[var(--ll-yellow)] px-4 py-2 text-sm font-semibold text-[var(--ll-bg)] hover:opacity-90 disabled:opacity-60"
      >
        {submitting ? "Creating..." : "Create Homework"}
      </button>
    </form>
  );
}
