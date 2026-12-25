import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { checkModelAvailability } from "@/lib/ai/modelAvailability";
import { CHAT_ROUTE, OTHER_MODELS } from "@/lib/ai/modelRegistry";

const now = new Date("2026-12-22T05:00:00Z");
const list = (...ids: string[]) => new Response(JSON.stringify({ data: ids.map(id => ({ id })) }));
beforeEach(() => { for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY"]) vi.stubEnv(key, ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("reports a model that the provider no longer lists", async () => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic");
  vi.stubGlobal("fetch", vi.fn(async () => list(...CHAT_ROUTE.slice(1), ...Object.entries(OTHER_MODELS).filter(([, m]) => m.provider === "openai").map(([id]) => id))));
  const report = await checkModelAvailability(now);
  expect(report.missing).toEqual([CHAT_ROUTE[0]]);
  expect(report.warnings).toContainEqual(expect.objectContaining({ model: CHAT_ROUTE[0], severity: "HIGH" }));
});
it.each([["an error", async () => new Response("{}", { status: 401 })], ["no answer", async () => { throw new Error("offline"); }], ["an empty list", async () => list()]])("does not read %s as available or as retired", async (_name, answer) => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic"); vi.stubGlobal("fetch", vi.fn(answer));
  const report = await checkModelAvailability(now);
  expect(report.missing).toEqual([]);
  expect(report.unchecked).toEqual(expect.arrayContaining([...CHAT_ROUTE]));
});
it("still warns from the registered dates without any key, and calls nobody", async () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  expect((await checkModelAvailability(now)).warnings.some(w => w.model === "tts-1")).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("the ops sentinel asks once a day and raises a HIGH detection", async () => {
  const { detectModelLifecycle } = await import("@/lib/agents/opsSentinel/detectors");
  vi.stubGlobal("fetch", vi.fn());
  expect(await detectModelLifecycle(now)).toMatchObject({ detected: true, severity: "HIGH", message: expect.stringContaining("tts-1") });
  for (const time of ["2026-12-22T05:15:00Z", "2026-12-22T17:00:00Z"]) expect((await detectModelLifecycle(new Date(time))).detected).toBe(false);
});
