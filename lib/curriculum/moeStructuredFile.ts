import path from "node:path";

/** The repository's structured MOE source. Production always reads exactly this path. */
export const MOE_STRUCTURED_DEFAULT_PATH = "curriculum/structured/moe-structured-v1.json";

/**
 * Where to read the structured MOE source (CoS 12-06, owner provenance rule): the real file is NOT exported to the cloud
 * sandbox because its usage rights are undocumented. Tests may point MOE_STRUCTURED_PATH at a small SYNTHETIC fixture,
 * and that override is honoured ONLY under a test runner (VITEST or NODE_ENV=test). Anywhere else the env var is ignored.
 */
export function moeStructuredFile(cwd: string = process.cwd(), env: Record<string, string | undefined> = process.env): string {
  const override = env.MOE_STRUCTURED_PATH;
  const testRun = env.VITEST === "true" || env.NODE_ENV === "test";
  return override && testRun ? path.resolve(cwd, override) : path.join(cwd, MOE_STRUCTURED_DEFAULT_PATH);
}
