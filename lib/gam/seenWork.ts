import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { WORK_CHANGED } from "@/lib/gam/markMessages";

export { WORK_CHANGED };

/**
 * A mark belongs to the work the teacher read. The server gives every piece of work a name made from its hand-in time
 * and its exact text. Each page that saves a mark sends that name back as `seenWork`. A hand-in time alone is not enough:
 * work sent from a device carries the device's time, so different answers can have the same one.
 *
 * A route compares the name with the row it read, then writes only while the row still holds exactly that work
 * (`assignmentStillHolds`, `homeworkStillHolds`), so work that arrives between the read and the write is never marked.
 */
export const RELOAD_TO_MARK = "Reload the page, read the work and mark it again.";
export const SeenWork = z.string({ message: RELOAD_TO_MARK }).regex(/^[0-9a-f]{64}$/, { message: RELOAD_TO_MARK });

export const workChangedError = () => Object.assign(new Error(WORK_CHANGED.error), { status: 409, code: WORK_CHANGED.code });

type AssignmentWork = { turnedInAt: Date | null; content: string | null };
type HomeworkWork = { submittedAt: Date; answers: Prisma.JsonValue };

const nameOf = (at: Date | null, work: unknown) => createHash("sha256").update(JSON.stringify([at?.toISOString() ?? null, work ?? null])).digest("hex");
export const assignmentWork = (row: AssignmentWork) => nameOf(row.turnedInAt, row.content);
export const homeworkWork = (row: HomeworkWork) => nameOf(row.submittedAt, row.answers);

export const assignmentStillHolds = (row: AssignmentWork) => ({ turnedInAt: row.turnedInAt, content: row.content });
export const homeworkStillHolds = (row: HomeworkWork) => ({ submittedAt: row.submittedAt, answers: { equals: row.answers ?? Prisma.AnyNull } });
