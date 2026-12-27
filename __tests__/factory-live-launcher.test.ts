/** CoS 12-13: the owner-operated launchers add no authority and fail closed. No network, no key, no pilot file. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 120_000 });

describe("run-live-canary.cjs", () => {
  it("only forwards to runLiveCli (no other gate, flag or authority)", () => {
    const src = readFileSync("scripts/content-factory-v4/run-live-canary.cjs", "utf8");
    expect(src).toContain("module.runLiveCli(process.argv.slice(2))");
    expect(src).not.toMatch(/initializePilotBalance|completePinned|process\.env\.[A-Z_]+\s*=/);
  });
  it("no arguments: refused with a code only, exit 1", () => {
    const r = run("scripts/content-factory-v4/run-live-canary.cjs", []);
    expect(r.status).toBe(1); expect(r.stdout).toBe("");
    expect(r.stderr.trim()).toMatch(/^factory_live_/); expect(r.stderr).not.toMatch(/\n\s+at /);
  });
  it("ambient routing refused through the launcher before anything else", () => {
    const r = run("scripts/content-factory-v4/run-live-canary.cjs", ["--live", "--order", "GO-X", "--allocation", "a", "--budget-usd", "1", "--env-file", "package.json", "--out", "artifacts/none"],
      { OPENAI_BASE_URL: "https://evil.example/v1" });
    expect(r.status).toBe(1); expect(r.stderr.trim()).toBe("factory_live_ambient_routing_refused:OPENAI_BASE_URL");
  });
  // Node 24 validates any "--env-file <path>" in argv (exit 9 if missing) but must NOT load it into process.env when it
  // follows the script name. If it did, keys would sit in the environment before any gate. Proven with a routing variable.
  it("Node does not load the run's --env-file into process.env (an env file setting OPENAI_BASE_URL does not trip ambient routing)", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ll-launcher-")), envFile = path.join(dir, "probe.env");
    writeFileSync(envFile, "OPENAI_BASE_URL=https://evil.example/v1\n");
    const env = { ...process.env }; delete env.OPENAI_BASE_URL; delete env.ANTHROPIC_BASE_URL;
    const r = spawnSync(process.execPath, ["scripts/content-factory-v4/run-live-canary.cjs", "--live", "--order", "GO-X", "--allocation", "a", "--budget-usd", "1",
      "--env-file", envFile, "--out", "artifacts/none"], { encoding: "utf8", env, timeout: 120_000 });
    expect(r.status).toBe(1); expect(r.stderr).not.toContain("ambient_routing"); expect(r.stderr.trim()).toMatch(/^factory_/);
  });
});
describe("modelProofCli still refuses --live", () => {
  it("unchanged refusal", () => expect(readFileSync("scripts/content-factory-v4/modelProofCli.ts", "utf8")).toContain('throw new Error("factory_live_execution_not_authorized")'));
});
describe("init-pilot-balance.cjs", () => {
  it("takes no arguments and writes only the canonical path through the real initializer (wx)", () => {
    const src = readFileSync("scripts/content-factory-v4/init-pilot-balance.cjs", "utf8");
    expect(src).toContain("module.initializePilotBalance(file)"); expect(src).toContain("module.canonicalPilotBalancePath()");
    const r = run("scripts/content-factory-v4/init-pilot-balance.cjs", ["--path", "x"]);
    expect(r.status).toBe(1); expect(r.stderr.trim()).toBe("factory_pilot_init_takes_no_arguments");
  });
});
