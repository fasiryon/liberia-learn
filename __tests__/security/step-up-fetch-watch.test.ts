import { describe, expect, it, vi } from "vitest";
import { STEP_UP_EVENT, installStepUpFetchWatch, stepUpUrlFrom } from "@/components/StepUpRequiredPrompt";

const ORIGIN = "https://app.synthetic.invalid";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const required = (stepUpUrl: string) => ({ code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl });

function host(response: Response) {
  const events: string[] = [];
  const target = {
    fetch: vi.fn(async () => response.clone()) as unknown as typeof fetch,
    location: { origin: ORIGIN },
    dispatchEvent: (e: Event) => { events.push((e as CustomEvent<{ stepUpUrl: string }>).detail.stepUpUrl); return true; },
  };
  installStepUpFetchWatch(target);
  return { target, events };
}

describe("step-up fetch watch: a 428 from a gated API offers re-verification, never a replay", () => {
  it("same-origin 428 PRIVILEGED_STEP_UP_REQUIRED announces the server's stepUpUrl; the caller still gets the 428", async () => {
    const { target, events } = host(json(428, required("/auth/step-up?callbackUrl=%2Fadmin%2Fgovernance")));
    const r = await target.fetch("/api/admin/governance/exports/jobs", { method: "POST" });
    expect(r.status).toBe(428);
    expect(await r.json()).toMatchObject({ code: "PRIVILEGED_STEP_UP_REQUIRED" });
    expect(events).toEqual(["/auth/step-up?callbackUrl=%2Fadmin%2Fgovernance"]);
    expect(target.fetch).toBeDefined();
  });
  it("the request is made exactly once (no automatic retry)", async () => {
    const response = json(428, required("/auth/step-up"));
    const original = vi.fn(async () => response.clone());
    const target = { fetch: original as unknown as typeof fetch, location: { origin: ORIGIN }, dispatchEvent: () => true };
    installStepUpFetchWatch(target);
    await target.fetch("/api/admin/curriculum/approve", { method: "POST" });
    expect(original).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["cross-origin request", "https://other.invalid/api/x", json(428, required("/auth/step-up"))],
    ["other 428 code", "/api/x", json(428, { code: "SOMETHING_ELSE", stepUpUrl: "/auth/step-up" })],
    ["non-JSON 428", "/api/x", new Response("nope", { status: 428 })],
    ["200", "/api/x", json(200, required("/auth/step-up"))],
  ])("%s: no prompt", async (_label, url, response) => {
    const { target, events } = host(response);
    await target.fetch(url);
    expect(events).toEqual([]);
  });
  it.each(["https://evil.invalid/auth/step-up", "//evil.invalid", "/api/admin/x", "/auth/step-up?callbackUrl=%2Fa&next=x", "/auth/step-upx", "javascript:alert(1)"])
  ("an unsafe stepUpUrl (%s) is never offered", (url) => {
    expect(stepUpUrlFrom(required(url))).toBeNull();
  });
  it("installs once", async () => {
    const original = vi.fn(async () => json(428, required("/auth/step-up")));
    const events: string[] = [];
    const target = { fetch: original as unknown as typeof fetch, location: { origin: ORIGIN }, dispatchEvent: (e: Event) => { events.push(e.type); return true; } };
    installStepUpFetchWatch(target); installStepUpFetchWatch(target);
    await target.fetch("/api/x");
    expect(events).toEqual([STEP_UP_EVENT]);
  });
});
