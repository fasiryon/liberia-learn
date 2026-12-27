import { createServer } from "vite";
import path from "node:path";
/** Usage: G4_FRACTIONS_R2_DIR=<artifacts/authoring-drafts/g4-math-pilot-input-r3> node e2e/g4-fractions-ilc/run.mjs (no network, no spend). */
const server = await createServer({ configFile: "e2e/g4-fractions-ilc/vite.config.ts", server: { strictPort: true } });
try {
  await server.listen();
  // Teacher-only statements computed in Node: the leak scan's ground truth (never sent to a learner page).
  const mod = await server.ssrLoadModule(path.resolve("e2e/g4-fractions-ilc/models.server.ts"));
  globalThis.__ilcSecrets = (await mod.buildIlcModels(process.env.G4_FRACTIONS_R2_DIR)).teacher.secrets;
  await import(process.env.ILC_ONLY === "manipulative" ? "./manipulative.mjs" : "./capture.mjs");
} finally { await server.close(); }
