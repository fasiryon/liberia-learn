import { beforeEach, expect, it, vi } from "vitest";
const ports = vi.hoisted(() => ({ auth: vi.fn(), feedback: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: ports.auth }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: ports.transaction } }));
vi.mock("@/lib/lessons/lessonExperienceDelivery", async (original) => ({ ...await original<typeof import("@/lib/lessons/lessonExperienceDelivery")>(), resolveFormativeFeedback: ports.feedback }));
import { POST } from "@/app/api/student/lessons/[id]/formative-feedback/route";
import { LessonDeliveryError } from "@/lib/lessons/lessonExperienceDelivery";

const body = { version: "1", itemId: "item", selectedIndex: 1 };
const req = (init: { body?: unknown; origin?: string | null; type?: string; site?: string } = {}) => new Request("https://school.test/api/student/lessons/lesson/formative-feedback", {
  method: "POST",
  headers: { ...(init.type === undefined ? { "content-type": "application/json" } : init.type ? { "content-type": init.type } : {}), ...(init.origin === null ? {} : { origin: init.origin ?? "https://school.test" }), ...(init.site ? { "sec-fetch-site": init.site } : {}) },
  body: JSON.stringify(init.body ?? body),
});
beforeEach(() => {
  vi.clearAllMocks();
  ports.auth.mockResolvedValue({ id: "student", role: "STUDENT", schoolId: "school" });
  ports.transaction.mockImplementation(async (callback) => callback("tx"));
  ports.feedback.mockResolvedValue({ itemId: "item", selectedIndex: 1, matchesKey: false, feedback: "Start with the selected caps." });
});
it("STUDENT auth, same-origin JSON, repeatable-read authority; returns only the one release; never cached", async () => {
  const result = await POST(req(), { params: { id: "lesson" } });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ itemId: "item", selectedIndex: 1, matchesKey: false, feedback: "Start with the selected caps." });
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(ports.auth).toHaveBeenCalledWith("STUDENT");
  expect(ports.feedback).toHaveBeenCalledWith("tx", expect.objectContaining({ role: "STUDENT" }), "lesson", body);
  expect(ports.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
});
it.each([
  ["missing origin", { origin: null }],
  ["foreign origin", { origin: "https://evil.test" }],
  ["form content type", { type: "application/x-www-form-urlencoded" }],
  ["cross-site fetch", { site: "cross-site" }],
])("refuses %s with 403 before authority", async (_label, init) => {
  const result = await POST(req(init as never), { params: { id: "lesson" } });
  expect(result.status).toBe(403);
  expect(ports.feedback).not.toHaveBeenCalled();
});
it.each([401, 403])("denies authentication status %s without resolving", async (status) => {
  ports.auth.mockRejectedValue({ status });
  expect((await POST(req(), { params: { id: "lesson" } })).status).toBe(status);
  expect(ports.feedback).not.toHaveBeenCalled();
});
it("maps authority refusals without private detail", async () => {
  ports.feedback.mockRejectedValue(new LessonDeliveryError(404, "UNAVAILABLE"));
  const result = await POST(req(), { params: { id: "lesson" } });
  expect(result.status).toBe(404);
  expect(await result.json()).toEqual({ error: "UNAVAILABLE" });
  ports.feedback.mockRejectedValue(new Error("db exploded with secret detail"));
  const failed = await POST(req(), { params: { id: "lesson" } });
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({ error: "UNAVAILABLE" });
});
