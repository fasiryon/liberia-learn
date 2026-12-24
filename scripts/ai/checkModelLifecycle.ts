/**
 * Prints model retirement and availability warnings. Exits 1 when any is HIGH. Makes no paid call.
 * Without provider keys it checks the registered dates only, and lists the models it could not ask about.
 * Usage: node node_modules/tsx/dist/cli.mjs scripts/ai/checkModelLifecycle.ts
 */
import { checkModelAvailability } from "@/lib/ai/modelAvailability";

void checkModelAvailability().then(({ warnings, unchecked }) => {
  for (const w of warnings) console.log(`${w.severity}: ${w.message}`);
  if (unchecked.length) console.log(`NOT CHECKED with the provider: ${unchecked.join(", ")}`);
  if (warnings.some(w => w.severity === "HIGH")) process.exitCode = 1;
});
