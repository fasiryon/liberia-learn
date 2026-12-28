/**
 * The first recorded proof (2026-11-05) contains lesson text that is not public, so its file is kept outside the
 * repository. Checks that need its exact bytes run where the file is present and are reported as skipped elsewhere.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const file = join(process.env.FACTORY_PRIVATE_FIXTURES ?? "artifacts/factory-live/private-fixtures", "recorded-proof.json");
export const hasArchivedProof = existsSync(file);
export const archivedProof = () => JSON.parse(readFileSync(file, "utf8")).factory;
