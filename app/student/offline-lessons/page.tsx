"use client";

/**
 * Learner-facing offline storage management. Lesson bytes are re-downloadable;
 * the P5-B outbox is a separate partition and is never touched by removal.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";
import {
  evictSafeCachedLessons,
  removeCachedLesson,
  type CachedLessonEntry,
} from "@/lib/lesson-offline-cache";
import {
  getOfflineStorageSnapshot,
  storageUsagePercent,
  type OfflineStorageSnapshot,
} from "@/lib/offline/storageManagement";
import { detectAndSetActiveSessionPartition, type SessionPartition } from "@/lib/offline-session";

function formatBytes(bytes: number | null): string {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "Unknown";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

const statusLabels: Record<CachedLessonEntry["status"], string> = {
  "trusted-current": "Ready to use",
  expired: "Too old. Save it again when you are online",
  revoked: "This lesson was withdrawn",
  "update-required": "Needs an update before you can use it",
  incomplete: "Not fully saved. Remove it and save it again",
  corrupt: "Damaged. Remove it and save it again",
};

export default function OfflineLessonsPage() {
  const [snapshot, setSnapshot] = useState<OfflineStorageSnapshot | null>(null);
  const [partition, setPartition] = useState<SessionPartition | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    const current = await detectAndSetActiveSessionPartition();
    setPartition(current);
    const next = await getOfflineStorageSnapshot(current);
    setSnapshot(next);
    setLoading(false);
  }

  useEffect(() => {
    load().catch(() => setLoading(false));
  }, []);

  async function handleRemove(contentId: string) {
    const removed = await removeCachedLesson(contentId, partition ?? undefined);
    setActionMessage(
      removed
        ? "Lesson removed. Your work is still saved."
        : "The lesson could not be removed. Your work is still saved.",
    );
    await load();
  }

  async function handleFreeSafeSpace() {
    const result = await evictSafeCachedLessons({ maxItems: 1, partition: partition ?? undefined });
    setActionMessage(
      result.removed.length > 0
        ? `Removed ${result.removed[0]} (${formatBytes(result.freedBytes)}). Your work is still saved.`
        : "No saved lesson can be removed right now.",
    );
    await load();
  }

  const estimate = snapshot?.estimate;
  const usagePercent = estimate ? storageUsagePercent(estimate) : null;

  const lessons = snapshot?.downloadedLessons ?? [];

  return (
    <main className="home" aria-labelledby="saved-heading">
      <header className="home-top"><div><h1 id="saved-heading">Offline Storage</h1><p>Removing a lesson never removes your saved work.</p></div>
        <InteractiveButton href="/student/offline-status">Was my work sent?</InteractiveButton></header>
      <div className="pages-stack">
        {snapshot && <section className="home-panel" aria-label="Offline storage summary"><dl className="pages-facts">
          <div><dt>Space used by this app</dt><dd>{formatBytes(estimate?.usageBytes ?? null)}{estimate?.quotaBytes != null ? ` of ${formatBytes(estimate.quotaBytes)}` : ""}</dd></div>
          <div><dt>Saved lessons</dt><dd>{lessons.length} ({formatBytes(snapshot.downloadedContentBytes)})</dd></div>
          <div><dt>Work waiting to be sent</dt><dd>{snapshot.unsyncedWorkCount}</dd></div></dl></section>}
        {usagePercent != null && usagePercent >= 80 && <section className="home-panel" role="alert"><p className="home-late">Storage is almost full ({usagePercent.toFixed(0)}%).</p><p>Remove saved lessons below to free space. Work waiting to be sent stays on this device.</p></section>}
        {snapshot?.storageError && <p className="home-panel" role="alert">Some storage details could not be read. Your saved work is kept. Go online before you save another lesson.</p>}
        {loading ? <p className="home-panel" role="status">Looking for saved lessons…</p>
          : lessons.length === 0 ? <div className="home-panel"><p>No lessons saved for offline use yet.</p><InteractiveButton href="/student/lessons">Find a lesson</InteractiveButton></div>
          : <><ul className="pages-list">{lessons.map((lesson) => <li key={lesson.contentId} className="home-panel"><div className="pages-top">
            <div><Link href={`/student/lesson/${lesson.contentId}`}><b>{lesson.contentId}</b></Link>
              <small>Saved {formatDate(lesson.cachedAt)}, {formatBytes(lesson.sizeBytes)}</small>
              <p>{statusLabels[lesson.status]}{lesson.expiresAt ? `. Use before ${formatDate(lesson.expiresAt)}` : ""}</p></div>
            <InteractiveButton onClick={() => handleRemove(lesson.contentId)} aria-label={`Remove ${lesson.contentId} from offline storage`}>Remove</InteractiveButton></div></li>)}</ul>
            <div><InteractiveButton onClick={handleFreeSafeSpace}>Remove the oldest saved lesson</InteractiveButton></div></>}
        {actionMessage && <p className="home-panel" role="status">{actionMessage}</p>}
        <small>Clearing this browser&apos;s data, or removing the app, also removes what is saved here.</small>
      </div>
    </main>
  );
}
