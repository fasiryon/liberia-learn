import { describe, expect, it, vi } from "vitest";
import { formativeFeedbackRequester } from "@/lib/learner-experience/formativeFeedbackClient";

const runtime = { identity: { lessonId: "lesson-a", lessonVersion: "1.0.0" }, availability: "CURRENT", target: { kind: "CONTENT", contentId: "lesson-a" } } as never;
const reply = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);

describe("keyless formative feedback client", () => {
  it("posts the exact version, item and choice as same-origin JSON and returns the matching release", async () => {
    const fetchImpl = reply({ itemId: "i1", selectedIndex: 2, matchesKey: false, feedback: "Count the selected caps first." });
    const ask = formativeFeedbackRequester(runtime, true, fetchImpl)!;
    expect(await ask("i1", 2)).toEqual({ matchesKey: false, feedback: "Count the selected caps first." });
    expect(fetchImpl).toHaveBeenCalledWith("/api/student/lessons/lesson-a/formative-feedback", expect.objectContaining({
      method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: "1.0.0", itemId: "i1", selectedIndex: 2 }) }));
  });
  it("no requester offline, without a server runtime, for a non-current copy or a scheduled-work route", () => {
    expect(formativeFeedbackRequester(runtime, false)).toBeUndefined();
    expect(formativeFeedbackRequester(undefined, true)).toBeUndefined();
    expect(formativeFeedbackRequester({ ...(runtime as object), availability: "CACHED_READ_ONLY" } as never, true)).toBeUndefined();
    expect(formativeFeedbackRequester({ ...(runtime as object), target: { kind: "SCHEDULED_WORK", scheduledWorkId: "w", contentId: "lesson-a" } } as never, true)).toBeUndefined();
  });
  it("null on refusal, network failure or a reply for another item or choice", async () => {
    expect(await formativeFeedbackRequester(runtime, true, reply({ error: "UNAVAILABLE" }, false))!("i1", 0)).toBeNull();
    expect(await formativeFeedbackRequester(runtime, true, vi.fn(async () => { throw new Error("offline"); }))!("i1", 0)).toBeNull();
    expect(await formativeFeedbackRequester(runtime, true, reply({ itemId: "i2", selectedIndex: 0, matchesKey: true, feedback: "x" }))!("i1", 0)).toBeNull();
    expect(await formativeFeedbackRequester(runtime, true, reply({ itemId: "i1", selectedIndex: 1, matchesKey: true, feedback: "x" }))!("i1", 0)).toBeNull();
    expect(await formativeFeedbackRequester(runtime, true, reply({ itemId: "i1", selectedIndex: 0, matchesKey: true, feedback: " " }))!("i1", 0)).toBeNull();
  });
});
