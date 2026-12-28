import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { realpathSync } from "node:fs";

/** `virtual:g4-ilc-models`: built in Node by models.server.ts (the factory proof and projections need node:crypto/fs). */
function models(): Plugin {
  let server: ViteDevServer;
  let built: Promise<{ learner: unknown; teacher: unknown }> | null = null;
  const build = async () => (built ??= server.ssrLoadModule(path.resolve(__dirname, "models.server.ts")).then((m) => m.buildIlcModels(process.env.G4_FRACTIONS_R2_DIR)));
  // Two modules: learner pages import ONLY the learner model; the teacher-only model is a separate module loaded by the
  // teacher view alone, so no teacher key ships in a learner page's JavaScript.
  const ids: Record<string, "learner" | "teacher"> = { "virtual:g4-ilc-learner": "learner", "virtual:g4-ilc-teacher": "teacher" };
  return {
    name: "g4-ilc-models",
    configureServer(s) { server = s; },
    resolveId(id) { return id in ids ? `\0${id}` : undefined; },
    async load(id) {
      const key = id.startsWith("\0") ? ids[id.slice(1)] : undefined;
      if (!key) return undefined;
      return `export default ${JSON.stringify((await build())[key])};`;
    },
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [react(), models()],
  define: { "process.env": "{}" },
  // LessonPlayerV2 calls useRouter(); outside the Next app router the harness supplies an inert stand-in (no navigation).
  resolve: { alias: [{ find: /^next\/navigation$/, replacement: path.resolve(__dirname, "next-navigation-shim.ts") }, { find: "@", replacement: path.resolve(__dirname, "../..") }] },
  server: { host: "127.0.0.1", port: 3194, fs: { allow: [path.resolve(__dirname, "../.."), realpathSync(path.resolve(__dirname, "../../node_modules"))] } },
});
