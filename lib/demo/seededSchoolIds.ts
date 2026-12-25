/**
 * The ids of the seeded synthetic demo schools (scripts/seed-demo.ts SCHOOL_DEFS), kept as a dependency-free constant so
 * server guards can use it without importing the seed script. Drift is pinned by __tests__/security/fd2-audit-followup.test.ts.
 */
export const SEEDED_DEMO_SCHOOL_IDS = Object.freeze([
  "school-cha", "school-mcs", "school-scs", "school-cte", "school-sps",
  "school-gua", "school-tds", "school-gcs", "school-sra", "school-sal",
] as const);
