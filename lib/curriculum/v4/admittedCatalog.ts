/**
 * Content resolution for scheduled instruction (owner 2026-12-15). Three layers, each with one job:
 *   - the TIMETABLE decides the scheduled subject and period (grade + curriculum subject per block);
 *   - the governed CURRICULUM decides unit, objective and progression (declared in each sealed package manifest);
 *   - this RESOLVER selects admitted, versioned resources for a block from the admission registry.
 * A newly produced resource becomes schedulable by being ADMITTED (added to a registry), never by changing timetable
 * code. Only exact registered, hash-verified packages are catalogued; nothing unregistered, no grade substitution.
 * Teacher-controlled pacing: the resolver returns candidates in curriculum order; which one a teacher delivers on a date
 * remains the teacher's choice through the existing per-period assignment (TimetableAssignment), not this module.
 */
import { GRADE4_SCHOOLDAY_ACCEPTED, loadSchooldayPackage } from "./schooldayPackage";

export type AdmittedEntry = {
  selection: string; packageHash: string; grade: number; subject: string;
  orderKind: string | null; courseId: string | null; unit: number | null; programOrderId: string | null;
};

/** Every admitted school-day package, hash-verified by the existing loader. Registries are the single source; adding an
 * admitted package (any grade) adds it here with no change to the timetable or this resolver. */
export function admittedSchooldayCatalog(root = process.cwd()): AdmittedEntry[] {
  return Object.keys(GRADE4_SCHOOLDAY_ACCEPTED).map((selection) => {
    const pkg = loadSchooldayPackage(selection, root);
    return { selection, packageHash: pkg.identity.packageHash, ...pkg.curriculum };
  });
}

/** Admitted LESSONs for one scheduled block, in curriculum progression order (unit, then program order). Support and
 * end-of-day sessions are never bound to a subject period. An empty result is an honest gap. */
export function resolveScheduledLessons(catalog: readonly AdmittedEntry[], block: { grade: number; subject: string }): AdmittedEntry[] {
  return catalog.filter((e) => e.orderKind === "LESSON" && e.grade === block.grade && e.subject === block.subject)
    .sort((a, b) => (a.unit ?? Infinity) - (b.unit ?? Infinity) || (a.programOrderId ?? "").localeCompare(b.programOrderId ?? "") || a.selection.localeCompare(b.selection));
}
