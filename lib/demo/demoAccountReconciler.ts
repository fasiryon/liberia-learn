/**
 * P1-A (owner directive 2026-12-15): how a demo seed or repair treats each account state.
 *   new                   -> create inside the explicit demo scope
 *   active, same identity -> reconcile the permitted fields only (password, only when it no longer verifies)
 *   disabled              -> preserve; never reactivated by a seed (reactivation is a separate administrative operation)
 *   conflicting identity  -> refuse (role, tenancy or platform authority differs: a non-demo or altered account)
 *   privileged, active    -> preserve; a seed never rewrites an elevated account's credential or authority
 * A password change advances the security stamp (advanceSecurityStamp, SR-01/SR-06: a new, strictly later value in
 * the same transaction), so sessions issued before it end; a seed never moves it back.
 * Explicit scope: every seeded or repaired email must be a canonical demo address or on a reserved non-deliverable
 * test domain, or be named in DEMO_IDENTITY_ALLOWED_EMAILS; an override pointing at any other address is refused.
 * Every write is conditional on the row still being active and unchanged, so a concurrent disable always wins.
 * Dependency-light on purpose: imported by tsx seed scripts outside Next's path aliases.
 */
import type { Prisma, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { DISABLED_CREDENTIAL, isDisabledCredential } from "../auth/disabledCredential";
import { PRIVILEGED_ROLES } from "../auth/privilegedIdentity";
import { advanceSecurityStamp } from "../auth/sessionRevocation";

export type DemoDb = Prisma.TransactionClient;
export type DemoAccountSpec = {
  email: string; role: Role; schoolId: string | null; isPlatformAdmin: boolean;
  password: string;
  create: Omit<Prisma.UserUncheckedCreateInput, "email" | "role" | "schoolId" | "isPlatformAdmin" | "hashedPwd">;
};
export type DemoAccountState = "CREATED" | "RECONCILED" | "UNCHANGED" | "PRESERVED_DISABLED" | "PRESERVED_PRIVILEGED"
  | "PRESERVED_CONCURRENT_CHANGE";

const RESERVED_TEST_DOMAIN = /\.(invalid|test|example)$|^example\.(com|org|net)$/i;

/** P2-2 (CoS-INTERIM 12-15): the explicit demo identity allowlist, checked before any read or write. */
export function assertDemoIdentityAllowed(email: string, canonical: ReadonlySet<string>, env: Record<string, string | undefined> = process.env): void {
  const normalized = email.trim().toLowerCase();
  const domain = normalized.split("@")[1] ?? "";
  const operatorAllowed = new Set((env.DEMO_IDENTITY_ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
  if (canonical.has(normalized) || RESERVED_TEST_DOMAIN.test(domain) || operatorAllowed.has(normalized)) return;
  throw new DemoIdentityConflictError("Demo seed refused: a configured demo email is outside the explicit demo identity scope (canonical demo address, reserved test domain, or DEMO_IDENTITY_ALLOWED_EMAILS).");
}

export class DemoIdentityConflictError extends Error {}
export class DisabledSeedCredentialError extends Error {}

const ROW = { id: true, role: true, schoolId: true, isPlatformAdmin: true, hashedPwd: true } as const;
type Row = { id: string; role: Role; schoolId: string | null; isPlatformAdmin: boolean; hashedPwd: string | null };

const isPrivileged = (r: { role: string; isPlatformAdmin: boolean }) => r.isPlatformAdmin || PRIVILEGED_ROLES.has(r.role);

/** Read-only classification; throws on a conflicting identity. Never names the email (logs stay identity-free). */
export function classifyDemoAccount(spec: DemoAccountSpec, row: Row | null): "NEW" | "DISABLED" | "PRIVILEGED" | "ACTIVE" {
  if (!row) return "NEW";
  if (isDisabledCredential(row.hashedPwd)) return "DISABLED";
  if (row.role !== spec.role || row.schoolId !== spec.schoolId || row.isPlatformAdmin !== spec.isPlatformAdmin) {
    throw new DemoIdentityConflictError(`Demo seed refused: an existing ${spec.role} account conflicts with the demo identity scope (role, school or platform authority differs).`);
  }
  return isPrivileged(row) ? "PRIVILEGED" : "ACTIVE";
}

/** Whole-scope preflight before any write, so a conflict refuses the operation instead of leaving a partial seed. */
export async function preflightDemoScope(db: DemoDb, specs: readonly DemoAccountSpec[], canonical: ReadonlySet<string>): Promise<void> {
  for (const spec of specs) assertDemoIdentityAllowed(spec.email, canonical);
  if (new Set(specs.map((s) => s.email)).size !== specs.length) throw new DemoIdentityConflictError("Demo seed refused: duplicate email in the demo identity scope.");
  for (const spec of specs) classifyDemoAccount(spec, await db.user.findUnique({ where: { email: spec.email }, select: ROW }));
}

/** Call inside an interactive transaction: the password write and the stamp advance commit together. */
export async function reconcileDemoAccount(db: DemoDb, spec: DemoAccountSpec, attempt = 0): Promise<{ id: string; state: DemoAccountState }> {
  const row = await db.user.findUnique({ where: { email: spec.email }, select: ROW });
  const kind = classifyDemoAccount(spec, row);
  if (kind === "NEW") {
    try {
      const created = await db.user.create({ data: { ...spec.create, email: spec.email, role: spec.role, schoolId: spec.schoolId,
        isPlatformAdmin: spec.isPlatformAdmin, hashedPwd: await bcrypt.hash(spec.password, 10) }, select: { id: true } });
      return { id: created.id, state: "CREATED" };
    } catch (e) {
      // A concurrent creator won the UNIQUE(email) race: classify its row instead (once).
      if ((e as { code?: string }).code === "P2002" && attempt === 0) return reconcileDemoAccount(db, spec, 1);
      throw e;
    }
  }
  const existing = row as Row;
  if (kind === "DISABLED") return { id: existing.id, state: "PRESERVED_DISABLED" };
  if (kind === "PRIVILEGED") return { id: existing.id, state: "PRESERVED_PRIVILEGED" };
  if (existing.hashedPwd && await bcrypt.compare(spec.password, existing.hashedPwd)) return { id: existing.id, state: "UNCHANGED" };
  const updated = await db.user.updateMany({
    where: { id: existing.id, role: spec.role, schoolId: spec.schoolId, isPlatformAdmin: spec.isPlatformAdmin, hashedPwd: existing.hashedPwd },
    data: { hashedPwd: await bcrypt.hash(spec.password, 10) },
  });
  // 0 rows: the account was disabled or otherwise changed concurrently; that change stands and nothing is written.
  if (updated.count !== 1) return { id: existing.id, state: "PRESERVED_CONCURRENT_CHANGE" };
  await advanceSecurityStamp(db, existing.id);
  return { id: existing.id, state: "RECONCILED" };
}

/** Repair modes restore access by design, so a disabled account is refused, never skipped silently. A repair may only
 * REMOVE stray authority from the student it repairs (it writes isPlatformAdmin false, role STUDENT); it never grants any. */
export async function refuseRepairOf(db: DemoDb, email: string): Promise<void> {
  const row = await db.user.findUnique({ where: { email }, select: ROW });
  if (row && isDisabledCredential(row.hashedPwd)) throw new DisabledSeedCredentialError("Demo repair refused: the account's credential is disabled; a repair never reactivates it.");
}

/** Prisma where-fragment: only rows whose credential is not disabled. */
export const NOT_DISABLED = { NOT: { hashedPwd: { startsWith: DISABLED_CREDENTIAL } } } as const;
