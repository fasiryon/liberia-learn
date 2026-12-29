import { newClientAttemptId } from "@/lib/offline/attemptId";
import type { LabAction } from "./types";

/** The most actions one save may carry. The server refuses more. */
export const MAX_LAB_BATCH = 50;
const PAUSE_MS = 800, RETRY_MS = [3_000, 10_000, 30_000];

/** `unsaved`: the connection failed and it will try again. `elsewhere`, `reviewed`, `updated` and `stopped`: it will not. */
export type LabSaveStatus = "ready" | "saved" | "saving" | "unsaved" | "elsewhere" | "reviewed" | "updated" | "stopped";
/** `labVersion`: the version of the lab the pupil did these steps in. A page left open during an update keeps saying the old one. */
type Batch = { sessionId: string; labVersion: string; batchId: string; revision: string | null; actions: LabAction[] };

/** The newest revision this browser tab saved. The browser can show an older copy of a lab page, which must not be built on. */
const saved = new Map<string, string>();
export const isOlderCopy = (sessionId: string, revision: string | null) => { const newest = saved.get(sessionId); return newest !== undefined && (revision === null || newest > revision); };

/**
 * Sends a pupil's lab actions to the server in the order they were made, one save at a time.
 * A failed save is sent again with the same batch id, so an action is never done twice when only the answer was lost.
 */
export function createLabSaver({ url, sessionId, labVersion, revision, onStatus, send = fetch }: { url: string; sessionId: string; labVersion: string; revision: string | null; onStatus: (status: LabSaveStatus) => void; send?: typeof fetch }) {
  let queue: LabAction[] = [], batch: Batch | null = null, current = revision, sending = false, over = false, failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => void flush(), ms); };
  const stop = (status: LabSaveStatus) => { over = true; clearTimeout(timer); onStatus(status); };

  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (over || sending || (!batch && !queue.length)) return;
    if (!batch) { batch = { sessionId, labVersion, batchId: newClientAttemptId(), revision: current, actions: queue.slice(0, MAX_LAB_BATCH) }; queue = queue.slice(MAX_LAB_BATCH); }
    sending = true; onStatus("saving");
    // `keepalive` lets a save finish when the pupil leaves the page.
    const response = await send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch), keepalive: true }).catch(() => null);
    const answer = response ? await response.json().catch(() => null) : null;
    sending = false;
    if (response?.ok && typeof answer?.revision === "string") {
      current = answer.revision; saved.set(sessionId, current!); batch = null; failures = 0;
      if (queue.length) return flush();
      return onStatus("saved");
    }
    if (response && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) return stop(answer?.error === "newer_work_saved" ? "elsewhere" : answer?.error === "work_reviewed" ? "reviewed" : answer?.error === "lab_version_changed" ? "updated" : "stopped");
    onStatus("unsaved"); later(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
  }

  return {
    add(action: LabAction) { if (over) return; queue.push(action); if (!sending && !failures) { onStatus("saving"); later(PAUSE_MS); } },
    flush,
  };
}
