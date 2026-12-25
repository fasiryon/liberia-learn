import type { Prisma } from "@prisma/client";
import { buildCurriculumContentSnapshot, type CurriculumProjectionInput } from "@/lib/curriculum/provenance/snapshot";
import { hashCurriculumSnapshot } from "@/lib/curriculum/provenance/hash";
import { isNativeCurriculumV2Payload } from "@/lib/curriculum/v2/contract";

/** Who made a lesson, and who last changed what it says. Neither may approve it. */
const MAKER_FIELDS = ["createdByUserId", "copiedByUserId", "upgradedByUserId", "importedByUserId"];
const LAST_CHANGED = "contentChangedByUserId";
/** Makers whose own field a later save left out. Kept apart, because `createdByUserId` also decides which school a lesson belongs to. */
const EARLIER_MAKERS = "earlierMakerUserIds";
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function makersOf(value: unknown, depth = 0): string[] {
  if (!isObject(value) || depth > 3) return [];
  return Object.entries(value).flatMap(([key, held]) => {
    if (key === EARLIER_MAKERS && Array.isArray(held)) return held.filter((id): id is string => typeof id === "string");
    return MAKER_FIELDS.includes(key) && typeof held === "string" ? [held] : makersOf(held, depth + 1);
  });
}
export const madeBy = (value: unknown, userId: string): boolean => makersOf(value).includes(userId);

/** What the lesson says. Its place in a unit and its standards labels are left out: changing those is not editing it. */
function words(snapshot: unknown): string {
  const { placement: _placement, standards: _standards, ...rest } = snapshot as Record<string, unknown>;
  return hashCurriculumSnapshot(1, rest as never);
}

/**
 * With revision records off there is nowhere else to keep who changed a lesson, so the lesson carries it.
 * `before` is the locked row, or null for a new lesson. Returns the data to write.
 */
export function rememberWhoChangedIt<T extends { payload?: unknown }>(before: (CurriculumProjectionInput & { payload: unknown }) | null, data: T, actorUserId?: string | null): T {
  const payload = data.payload ?? before?.payload;
  if (!isObject(payload) || isNativeCurriculumV2Payload(payload)) return data;
  const sent = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  const changed = !before || words(buildCurriculumContentSnapshot(before).snapshot) !== words(buildCurriculumContentSnapshot({ ...before, ...sent } as CurriculumProjectionInput).snapshot);
  const held = isObject(before?.payload) ? before!.payload[LAST_CHANGED] : undefined;
  const who = changed && actorUserId ? actorUserId : held;
  const named = makersOf(payload);
  const dropped = makersOf(before?.payload).filter((id) => !named.includes(id));
  const kept = {
    ...(who === undefined || payload[LAST_CHANGED] === who ? {} : { [LAST_CHANGED]: who }),
    ...(dropped.length === 0 ? {} : { [EARLIER_MAKERS]: [...new Set([...makersOf({ [EARLIER_MAKERS]: payload[EARLIER_MAKERS] }), ...dropped])] }),
  };
  return Object.keys(kept).length === 0 ? data : { ...data, payload: { ...payload, ...kept } };
}

/** The person who last changed the lesson, from the lesson itself. Older rows only have `editedById`. */
const lastChangedOnLesson = (lesson: { payload: unknown; editedById?: string | null }) =>
  (isObject(lesson.payload) && typeof lesson.payload[LAST_CHANGED] === "string" ? (lesson.payload[LAST_CHANGED] as string) : null) ?? lesson.editedById ?? null;

/** With revision records on: who wrote the first revision, and the newest one, up to the one being approved, that changed the words. */
async function fromRecords(tx: Prisma.TransactionClient, revision: { provenanceId: string; sequence: number }): Promise<{ maker: string | null; found: boolean; userId: string | null }> {
  const history = await tx.curriculumContentRevision.findMany({
    where: { provenanceId: revision.provenanceId, sequence: { lte: revision.sequence } },
    orderBy: { sequence: "desc" },
    select: { authorUserId: true, contentSnapshot: true, revisionKind: true },
  });
  const at = history.findIndex((entry, i) => i === history.length - 1 || words(entry.contentSnapshot) !== words(history[i + 1].contentSnapshot));
  const maker = history.at(-1)?.authorUserId ?? null;
  // A snapshot taken of an older lesson names nobody; the lesson itself may.
  return at < 0 || history[at].revisionKind === "BACKFILL_SNAPSHOT" ? { maker, found: false, userId: null } : { maker, found: true, userId: history[at].authorUserId };
}

export async function assertApproverDidNotWriteIt(
  tx: Prisma.TransactionClient,
  approverId: string,
  lesson: { payload: unknown; editedById?: string | null },
  revision: { provenanceId: string; sequence: number } | null,
): Promise<void> {
  const recorded = revision ? await fromRecords(tx, revision) : null;
  if (madeBy(lesson.payload, approverId) || recorded?.maker === approverId) throw refusal("made");
  if ((recorded?.found ? recorded.userId : lastChangedOnLesson(lesson)) === approverId) throw refusal("changed");
}
const refusal = (how: string) => Object.assign(new Error(`Someone else has to approve a lesson that you ${how}.`), { status: 403 });
