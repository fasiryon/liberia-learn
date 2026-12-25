import { z } from "zod";
import { WORK_CHANGED } from "@/lib/gam/markMessages";

export { WORK_CHANGED };

/**
 * A mark belongs to the work the teacher read. Every page that saves a mark sends `seenTurnedInAt`, the hand-in time of
 * the work it showed, and the write itself carries that time. When the pupil has handed in new work since, nothing is saved.
 */
export const RELOAD_TO_MARK = "Reload the page, read the work and mark it again.";
export const SeenTurnedInAt = z.string({ message: RELOAD_TO_MARK }).datetime({ message: RELOAD_TO_MARK }).nullable();

export const workChangedError = () => Object.assign(new Error(WORK_CHANGED.error), { status: 409, code: WORK_CHANGED.code });

/** The stored hand-in time as a condition of the write. */
export const seenTime = (seen: string | null) => (seen === null ? null : new Date(seen));

export const isWorkSeen = (stored: Date | null | undefined, seen: string | null) => (stored?.getTime() ?? null) === (seenTime(seen)?.getTime() ?? null);
