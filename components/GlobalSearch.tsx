"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";

type SearchResults = {
  lessons: Array<{ contentId: string; title: string | null; subject: string; grade: number }>;
  events: Array<{ id: string; title: string; eventDate: string; description: string | null }>;
  assignments: Array<{ id: string; title: string; subject: string; dueAt: string | null }>;
};

type SearchAudience = "student" | "teacher";

// Result links must open pages the viewer's role can reach.
const RESULT_ROUTES: Record<SearchAudience, { lesson: (contentId: string) => string; events: string; assignments: string }> = {
  student: { lesson: (contentId) => `/student/lesson/${contentId}`, events: "/student/events", assignments: "/assignments" },
  teacher: { lesson: (contentId) => `/teacher/lesson/${contentId}`, events: "/teacher/events", assignments: "/teacher/assignments" },
};

export function GlobalSearch({ audience = "student" }: { audience?: SearchAudience } = {}) {
  const routes = RESULT_ROUTES[audience];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const allItems = results
    ? [
        ...results.lessons.map((l) => ({
          key: `lesson-${l.contentId}`,
          label: l.title ?? l.contentId,
          sub: `${l.subject.replace(/_/g, " ")} · Grade ${l.grade}`,
          href: routes.lesson(l.contentId),
          section: "Lessons",
        })),
        ...results.events.map((e) => ({
          key: `event-${e.id}`,
          label: e.title,
          sub: new Date(e.eventDate).toLocaleDateString("en-LR"),
          href: routes.events,
          section: "Events",
        })),
        ...results.assignments.map((a) => ({
          key: `asgn-${a.id}`,
          label: a.title,
          sub: `${a.subject} ${a.dueAt ? "· due " + new Date(a.dueAt).toLocaleDateString("en-LR") : ""}`,
          href: routes.assignments,
          section: "Assignments",
        })),
      ]
    : [];

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
    setQuery("");
    setResults(null);
    setActiveIdx(-1);
  }, [open]);

  useEffect(() => {
    setActiveIdx(-1);
    // Newer words, or leaving the page, stop the wait and the request, so a late answer changes nothing.
    const request = new AbortController();
    const timer = setTimeout(async () => {
      if (query.length < 2) {
        setResults(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      let found: SearchResults | null = null;
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}&types=lessons,events,assignments`, {
          cache: "no-store",
          signal: request.signal,
        });
        found = await res.json();
      } catch {
        found = null;
      }
      if (request.signal.aborted) return;
      setResults(found);
      setLoading(false);
    }, 300);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [query]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, allItems.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && activeIdx >= 0 && allItems[activeIdx]) {
      window.location.href = allItems[activeIdx].href;
      setOpen(false);
    }
  }

  const totalResults = allItems.length;

  return (
    <>
      <button
        type="button"
        aria-label="Open search"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--ll-border)] bg-[var(--ll-surface)] text-[var(--ll-text-muted)] hover:text-[var(--ll-text)] transition-colors"
      >
        <Search className="h-4 w-4" strokeWidth={1.5} />
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-16 bg-black/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-xl rounded-2xl border border-[var(--ll-border)] bg-[var(--ll-surface)] shadow-2xl">
            <div className="flex items-center gap-3 px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-[var(--ll-text-muted)]" strokeWidth={1.5} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search lessons, events, assignments..."
                className="flex-1 bg-transparent text-sm text-[var(--ll-text)] placeholder:text-[var(--ll-text-faint)] outline-none"
              />
              {loading ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--ll-border)] border-t-[var(--ll-yellow)]" />
              ) : null}
              <button
                type="button"
                aria-label="Close search"
                onClick={() => setOpen(false)}
                className="ml-1 rounded-lg p-1 text-[var(--ll-text-muted)] hover:text-[var(--ll-text)]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            {query.length >= 2 && !loading && totalResults === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-[var(--ll-text-muted)]">
                No results for &ldquo;{query}&rdquo;
              </div>
            ) : null}

            {totalResults > 0 ? (
              <div className="max-h-[60vh] overflow-y-auto divide-y divide-[var(--ll-border)] pb-2">
                {(["Lessons", "Events", "Assignments"] as const).map((section) => {
                  const sectionItems = allItems.filter((item) => item.section === section);
                  if (sectionItems.length === 0) return null;
                  return (
                    <div key={section}>
                      <p className="px-4 py-2 text-xs font-semibold uppercase tracking-widest text-[var(--ll-text-faint)]">
                        {section}
                      </p>
                      {sectionItems.map((item) => {
                        const globalIdx = allItems.indexOf(item);
                        return (
                          <Link
                            key={item.key}
                            href={item.href}
                            onClick={() => setOpen(false)}
                            className={`block px-4 py-2.5 text-sm transition-colors hover:bg-[var(--ll-surface-muted)] ${
                              globalIdx === activeIdx ? "bg-[var(--ll-accent-soft)]" : ""
                            }`}
                          >
                            <p className="font-semibold text-[var(--ll-text)]">{item.label}</p>
                            <p className="text-xs text-[var(--ll-text-muted)]">{item.sub}</p>
                          </Link>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="border-t border-[var(--ll-border)] px-4 py-2 text-xs text-[var(--ll-text-faint)]">
              Press <kbd className="rounded border border-[var(--ll-border)] px-1">Esc</kbd> to close &middot;{" "}
              <kbd className="rounded border border-[var(--ll-border)] px-1">↑↓</kbd> navigate
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
