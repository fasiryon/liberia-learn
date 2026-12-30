/**
 * Labs that pupils worked in and that have since been replaced. The old lab no longer opens, but what a pupil did in it
 * stays readable for the pupil and the teacher. Add a line here whenever a lab that pupils used gets a new version.
 */
export type PastLab = Readonly<{ id: string; version: string; title: string; checks: readonly Readonly<{ id: string; prompt: string }>[] }>;

const PAST_LABS: readonly PastLab[] = [{
  id: "mount-coffee-hydropower", version: "1.1.0", title: "Mount Coffee hydropower",
  checks: [
    { id: "trace-water", prompt: "Trace the water through the six nodes, in order." },
    { id: "find-generator", prompt: "Open the powerhouse section and identify unit 3's generator." },
    { id: "dry-season-output", prompt: "With all four units on, set the season so the plant can make only about 10 MW (8–12)." },
    { id: "dry-season-peak", prompt: "In the dry season, keep the hospital lit and switch on as much other load as fits without a trip." },
    { id: "repair-unit-3", prompt: "Rebuild unit 3 with its runner, shaft and generator in the matching slots." },
  ],
}];

type Row = Readonly<{ id: string; labId: string; studentId: string; schoolId: string; observations: unknown }>;
export type PastWork = Readonly<{ lab: PastLab; finished: boolean; completedChecks: readonly string[]; retries: number; updatedAt: string | null }>;

/** The version a saved piece of work was made with, or null when it does not say. */
export function savedVersion(observations: unknown): string | null {
  const version = (observations as { labVersion?: unknown } | null)?.labVersion;
  return typeof version === "string" ? version : null;
}

/** Work saved in a replaced version. Null when it is unknown, damaged, or names another pupil, school, lab or session than its row. */
export function readPastWork(row: Row, currentVersion: string | null | undefined): PastWork | null {
  const saved = row.observations as Record<string, unknown> | null, version = savedVersion(saved);
  if (!saved || !version || version === currentVersion) return null;
  const lab = PAST_LABS.find((past) => past.id === row.labId && past.version === version);
  if (!lab || saved.labId !== row.labId || saved.sessionId !== row.id || saved.learnerId !== row.studentId || saved.tenantId !== row.schoolId || !Array.isArray(saved.completedChecks)) return null;
  const at = new Date(String(saved.updatedAt));
  return {
    lab, finished: saved.mode === "COMPLETE", completedChecks: lab.checks.map((check) => check.id).filter((id) => (saved.completedChecks as unknown[]).includes(id)),
    retries: Number.isInteger(saved.retries) && (saved.retries as number) > 0 ? (saved.retries as number) : 0,
    updatedAt: Number.isNaN(at.getTime()) ? null : at.toISOString(),
  };
}
