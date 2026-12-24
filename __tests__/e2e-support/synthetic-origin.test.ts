/**
 * CoS 12-22 (demo-h on 8721f34b failed before any test): under E2E_SYNTHETIC=1 the Playwright config and the school-day
 * launcher accept exactly the two loopback names of the disposable server, http://127.0.0.1:3100 and
 * http://localhost:3100, and refuse everything else. The default stays 127.0.0.1 (school-day suites).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
const { SYNTHETIC_ORIGINS, syntheticOrigin } = require("../../scripts/e2e/school-day-origin.cjs") as {
  SYNTHETIC_ORIGINS: readonly string[]; syntheticOrigin: (value?: string) => string;
};

const REFUSED = ["http://localhost:3000", "https://localhost:3100", "http://[::1]:3100", "http://0.0.0.0:3100", "http://127.0.0.1:3100/",
  "http://127.0.0.1:3100/x", "http://LOCALHOST:3100", "https://app.synthetic.example", "http://127.0.0.2:3100", ""];

describe("synthetic browser runs: only the two loopback origins of the disposable server", () => {
  it("accepts exactly 127.0.0.1:3100 and localhost:3100; default is 127.0.0.1:3100", () => {
    expect([...SYNTHETIC_ORIGINS]).toEqual(["http://127.0.0.1:3100", "http://localhost:3100"]);
    for (const origin of SYNTHETIC_ORIGINS) expect(syntheticOrigin(origin)).toBe(origin);
    expect(syntheticOrigin(undefined)).toBe("http://127.0.0.1:3100");
  });
  it.each(REFUSED)("refuses %j", (origin) => {
    expect(() => syntheticOrigin(origin)).toThrow("school_day_browser_requires_local_disposable_server");
  });

  const listWith = (base: string) => spawnSync(process.execPath, [resolve("node_modules/@playwright/test/cli.js"), "test", "--list", "e2e/demo-world.spec.ts", "--project=chromium"], {
    env: { ...process.env, E2E_SYNTHETIC: "1", PLAYWRIGHT_BASE_URL: base, CI: "true" }, encoding: "utf8", timeout: 120_000,
  });
  it("the Playwright config loads under E2E_SYNTHETIC=1 with localhost:3100 and refuses a remote origin", () => {
    const ok = listWith("http://localhost:3100");
    expect(`${ok.stdout}${ok.stderr}`).not.toContain("school_day_browser_requires_local_disposable_server");
    const refused = listWith("https://app.synthetic.example");
    expect(`${refused.stdout}${refused.stderr}`).toContain("school_day_browser_requires_local_disposable_server");
  }, 240_000);

  it("the school-day launcher refuses a foreign NEXTAUTH_URL before any file copy or launch", () => {
    const cwd = mkdtempSync(join(tmpdir(), "synthetic-origin-"));
    const result = spawnSync(process.execPath, [resolve("scripts/e2e/start-school-day.cjs")], { cwd, encoding: "utf8", env: { ...process.env, CI: "true", E2E_SYNTHETIC: "1",
      VERCEL: undefined, VERCEL_ENV: undefined, DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/e2e", DIRECT_URL: undefined, NEXTAUTH_URL: "https://app.synthetic.example" } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("school_day_browser_requires_local_disposable_server");
    expect(existsSync(join(cwd, ".next"))).toBe(false);
  });
});
