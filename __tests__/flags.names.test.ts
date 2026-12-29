import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@vercel/edge-config", () => ({ get: read }));
import * as flags from "@/lib/flags";

const switches: [string, () => Promise<boolean>, boolean][] = [
  // The AI helper opens only on an exact "true".
  ["feature_ai_tutor", flags.isAiTutorFlagEnabled, false],
  ["feature_sms", flags.isSmsFlagEnabled, true],
  ["feature_league_table", flags.isLeagueTableFlagEnabled, true],
  ["feature_portfolio", flags.isPortfolioFlagEnabled, true],
  ["feature_google_sso", flags.isGoogleSsoFlagEnabled, false],
];

describe("the switches in the settings store", () => {
  beforeEach(() => { read.mockReset(); vi.spyOn(console, "error").mockReset().mockImplementation(() => {}); });

  it("covers every switch in lib/flags.ts, each with a name that Vercel accepts", () => {
    const helpers = Object.keys(flags).filter((name) => /^is.*FlagEnabled$/.test(name));
    expect(switches).toHaveLength(helpers.length);
    const names = [...readFileSync("lib/flags.ts", "utf8").matchAll(/"(feature[^"<]*)"/g)].map((match) => match[1]);
    expect([...new Set(names)].sort()).toEqual(switches.map(([name]) => name).sort());
    // https://vercel.com/docs/global-config/global-config-limits
    for (const name of names) expect(name).toMatch(/^[\w-]{1,256}$/);
  });

  it.each(switches)("%s is read under that name, and follows the stored value", async (name, isOn) => {
    for (const stored of [true, false]) { read.mockResolvedValue(stored); expect(await isOn()).toBe(stored); }
    expect(read.mock.calls.every(([key]) => key === name)).toBe(true);
  });

  it.each(switches)("%s keeps its default when it is missing or cannot be read", async (_name, isOn, usual) => {
    read.mockResolvedValue(undefined); expect(await isOn()).toBe(usual);
    read.mockRejectedValue(new Error("no store")); expect(await isOn()).toBe(usual);
  });

  it.each(switches)("%s is off, and says so, while something other than true or false is stored", async (name, isOn) => {
    for (const stored of ["false", "true", "", 0, 1, null, {}, []]) { read.mockResolvedValue(stored); expect(await isOn()).toBe(false); }
    if (name !== flags.AI_TUTOR_FLAG) expect(vi.mocked(console.error).mock.calls).toEqual([[`[flags] ${name} holds something other than true or false; it is off until that is corrected`]]);
  });

  it("reports a switch it cannot read once, by name and without values", async () => {
    read.mockRejectedValue(new TypeError("secret detail"));
    await flags.getFlag("feature_example", true); await flags.getFlag("feature_example", true);
    expect(vi.mocked(console.error).mock.calls).toEqual([["[flags] feature_example could not be read; using its default (true):", "TypeError"]]);
  });
});
