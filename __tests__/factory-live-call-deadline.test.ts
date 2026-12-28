/** T2 ruling 2026-12-22 #2: 30 s stays the default; a paid order may pin its own deadline, never above 90 s. */
import { describe, expect, it } from "vitest";
import { parseLiveArguments } from "@/scripts/content-factory-v4/liveRunCli";

const base = ["--live", "--order", "GO-G04-X", "--allocation", "a-1", "--budget-usd", "5", "--env-file", ".env.x.local", "--out", "artifacts/x"];
const deadline = (value: string) => parseLiveArguments([...base, "--call-timeout-ms", value]).callTimeoutMs;

describe("live run call deadline", () => {
  it("is 30 seconds unless the order pins one", () => expect(parseLiveArguments(base).callTimeoutMs).toBe(30_000));
  it("accepts up to 90 seconds", () => expect([deadline("60000"), deadline("90000")]).toEqual([60_000, 90_000]));
  it.each(["90001", "0", "-1", "1.5", "abc", "29999"])("refuses %s", (value) => expect(() => deadline(value)).toThrow());
  it("refuses a second value", () => expect(() => parseLiveArguments([...base, "--call-timeout-ms", "60000", "--call-timeout-ms", "90000"])).toThrow("factory_cli_argument_invalid"));
});
