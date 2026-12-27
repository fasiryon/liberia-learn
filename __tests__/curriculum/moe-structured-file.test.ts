/**
 * CoS 12-06 (owner provenance rule): MOE_STRUCTURED_PATH may point tests at the SYNTHETIC fixture, and that override is
 * honoured ONLY under a test runner. Production always reads curriculum/structured/moe-structured-v1.json.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MOE_STRUCTURED_DEFAULT_PATH, moeStructuredFile } from "@/lib/curriculum/moeStructuredFile";

const cwd = path.resolve("/repo");
describe("moeStructuredFile", () => {
  it("production ignores the override even when the env var is set", () => {
    expect(moeStructuredFile(cwd, { MOE_STRUCTURED_PATH: "x.json", NODE_ENV: "production" })).toBe(path.join(cwd, MOE_STRUCTURED_DEFAULT_PATH));
    expect(moeStructuredFile(cwd, { MOE_STRUCTURED_PATH: "x.json" })).toBe(path.join(cwd, MOE_STRUCTURED_DEFAULT_PATH));
  });
  it("a test runner honours the override", () => {
    expect(moeStructuredFile(cwd, { MOE_STRUCTURED_PATH: "fx.json", VITEST: "true" })).toBe(path.resolve(cwd, "fx.json"));
    expect(moeStructuredFile(cwd, { MOE_STRUCTURED_PATH: "fx.json", NODE_ENV: "test" })).toBe(path.resolve(cwd, "fx.json"));
  });
  it("no override -> the real path, under tests too", () => {
    expect(moeStructuredFile(cwd, { VITEST: "true" })).toBe(path.join(cwd, MOE_STRUCTURED_DEFAULT_PATH));
  });
  it("the synthetic fixture declares itself synthetic and carries no MOE source URI", async () => {
    const fx = JSON.parse((await import("node:fs")).readFileSync("__tests__/fixtures/moe/moe-structured-synthetic.json", "utf8"));
    expect(fx.authorityNote).toMatch(/^SYNTHETIC TEST FIXTURE/);
    expect(JSON.stringify(fx)).not.toMatch(/moe\.gov\.lr|\.zip/);
  });
});
