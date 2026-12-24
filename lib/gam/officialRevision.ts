/**
 * Official homework-mark revision (Atlas evening P2; founder decision 2026-11-05: audit-based, no schema change).
 * A submission's revision is the id of its HEAD `homework.grade.official` audit row (append-only, never reused).
 *
 * Atlas R2 (G-3 REVISE on 5cf77124): the head is NOT the newest createdAt. AuditLog.createdAt is now() = transaction
 * start, so a writer that began earlier but took the per-student advisory lock later records an older timestamp, and
 * millisecond ties are possible. Each official audit therefore records `revisionSeq` = head seq + 1, assigned under the
 * lock, and the head is the greatest revisionSeq. Audits written before this change carry no seq; they are ordered by
 * createdAt/id only when no sequenced audit exists. One rule (`officialHead`) serves the write path and the read DTOs.
 */
export const OFFICIAL_MARK_AUDIT_ACTION = "homework.grade.official";

type AuditRow = { id: string; createdAt: Date | string; details: unknown };
type AuditReader = {
  auditLog: { findMany: (args: any) => Promise<AuditRow[]> };
};

const seqOf = (details: unknown): number | null => {
  const seq = (details as { revisionSeq?: unknown } | null)?.revisionSeq;
  return typeof seq === "number" && Number.isInteger(seq) && seq > 0 ? seq : null;
};

/** The head revision among one submission's official audits: greatest revisionSeq; legacy (no seq) by createdAt, id. */
export function officialHead(audits: ReadonlyArray<AuditRow>): { id: string; seq: number } | null {
  let sequenced: { id: string; seq: number } | null = null;
  let legacy: AuditRow | null = null;
  for (const audit of audits) {
    const seq = seqOf(audit.details);
    if (seq !== null) {
      if (!sequenced || seq > sequenced.seq) sequenced = { id: audit.id, seq };
    } else {
      const at = new Date(audit.createdAt).getTime();
      const best = legacy ? new Date(legacy.createdAt).getTime() : -Infinity;
      if (!legacy || at > best || (at === best && audit.id > legacy.id)) legacy = audit;
    }
  }
  if (sequenced) return sequenced;
  return legacy ? { id: legacy.id, seq: 0 } : null;
}

/** The head of one submission's official audits, read through the given client (the write path passes its tx). */
export async function loadOfficialHead(db: AuditReader, schoolId: string, submissionId: string): Promise<{ id: string; seq: number } | null> {
  const audits = await db.auditLog.findMany({
    where: { action: OFFICIAL_MARK_AUDIT_ACTION, schoolId, details: { path: ["submissionId"], equals: submissionId } },
    select: { id: true, createdAt: true, details: true },
  });
  return officialHead(audits);
}

/** Head official revision per submission id (absent = no official mark yet). One bounded query for the given ids. */
export async function loadOfficialRevisions(db: AuditReader, schoolId: string, submissionIds: readonly string[]): Promise<Map<string, string>> {
  const revisions = new Map<string, string>();
  if (submissionIds.length === 0) return revisions;
  const audits = await db.auditLog.findMany({
    where: {
      action: OFFICIAL_MARK_AUDIT_ACTION,
      schoolId,
      OR: submissionIds.map((id) => ({ details: { path: ["submissionId"], equals: id } })),
    },
    select: { id: true, createdAt: true, details: true },
  });
  const bySubmission = new Map<string, AuditRow[]>();
  for (const audit of audits) {
    const sid = (audit.details as { submissionId?: unknown } | null)?.submissionId;
    if (typeof sid !== "string") continue;
    const list = bySubmission.get(sid) ?? [];
    list.push(audit);
    bySubmission.set(sid, list);
  }
  for (const [sid, list] of bySubmission) {
    const head = officialHead(list);
    if (head) revisions.set(sid, head.id);
  }
  return revisions;
}

