/**
 * D-RET teacher routes (spec §2 Teacher, §3 Authority). Thin HTTP over the tested library (reads.ts / excuse.ts):
 *  GET  /api/teacher/classes/[classId]/retention   -> teacherRetentionOverview(prisma, viewer, classId, now)
 *       DISABLED 404 (feature absent), FORBIDDEN 403, OK 200 with the overview.
 *  POST /api/teacher/retention/items/[itemId]/excuse {reason} -> excuseRetentionItem(prisma, viewer, {itemId, reason}, now)
 *       ok 200; DISABLED 404; INVALID_REASON 400; FORBIDDEN 403; NOT_FOUND 404; ALREADY_* / CONFLICT 409.
 *       Only {reason} is accepted (no date, no student, no completion: excuse is the only teacher write).
 * Both: TEACHER or ADMIN session only; the viewer is the session user, never the request body.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ overview: vi.fn(), excuse: vi.fn(), user: { id: "t-1", role: "TEACHER", schoolId: "school-1" } as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async (...roles: string[]) => {
  if (!m.user || !roles.includes(m.user.role as string)) throw Object.assign(new Error("Forbidden"), { status: m.user ? 403 : 401 });
  return m.user;
}) }));
vi.mock("@/lib/db", () => ({ prisma: { marker: "prisma" } }));
vi.mock("@/lib/retention/reads", () => ({ teacherRetentionOverview: m.overview }));
vi.mock("@/lib/retention/excuse", () => ({ excuseRetentionItem: m.excuse, MAX_EXCUSE_REASON: 500 }));

import { GET } from "@/app/api/teacher/classes/[classId]/retention/route";
import { POST } from "@/app/api/teacher/retention/items/[itemId]/excuse/route";

const get = () => GET(new NextRequest("http://localhost/api/teacher/classes/class-1/retention"), { params: { classId: "class-1" } });
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/teacher/retention/items/item-1/excuse",
  { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: { itemId: "item-1" } });

beforeEach(() => { vi.clearAllMocks(); m.user = { id: "t-1", role: "TEACHER", schoolId: "school-1" }; });

describe("GET class retention overview", () => {
  it("OK -> 200 with the overview; the viewer is the session user", async () => {
    m.overview.mockResolvedValue({ state: "OK", classId: "class-1", objectives: [], learners: [] });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "OK", classId: "class-1", objectives: [], learners: [] });
    expect(m.overview).toHaveBeenCalledWith({ marker: "prisma" }, { id: "t-1", role: "TEACHER", schoolId: "school-1" }, "class-1", expect.any(Date));
  });
  it("DISABLED -> 404, FORBIDDEN -> 403", async () => {
    m.overview.mockResolvedValue({ state: "DISABLED" });
    expect((await get()).status).toBe(404);
    m.overview.mockResolvedValue({ state: "FORBIDDEN" });
    expect((await get()).status).toBe(403);
  });
  it("a STUDENT or signed-out caller never reaches the read", async () => {
    m.user = { id: "s-1", role: "STUDENT", schoolId: "school-1" };
    expect((await get()).status).toBe(403);
    m.user = null;
    expect((await get()).status).toBe(401);
    expect(m.overview).not.toHaveBeenCalled();
  });
});

describe("POST excuse", () => {
  it("ok -> 200; passes only the reason and the path item id", async () => {
    m.excuse.mockResolvedValue({ ok: true, itemId: "item-1", excusedAt: "2026-11-16T10:00:00.000Z" });
    const res = await post({ reason: "Sick (note from parent)" });
    expect(res.status).toBe(200);
    expect(m.excuse).toHaveBeenCalledWith({ marker: "prisma" }, { id: "t-1", role: "TEACHER", schoolId: "school-1" }, { itemId: "item-1", reason: "Sick (note from parent)" }, expect.any(Date));
  });
  it("maps every refusal code", async () => {
    const cases: Array<[string, number]> = [["DISABLED", 404], ["INVALID_REASON", 400], ["FORBIDDEN", 403], ["NOT_FOUND", 404],
      ["ALREADY_COMPLETED", 409], ["ALREADY_EXCUSED", 409], ["CONFLICT", 409]];
    for (const [code, status] of cases) {
      m.excuse.mockResolvedValueOnce({ ok: false, code });
      const res = await post({ reason: "x" });
      expect(res.status, code).toBe(status);
      expect(await res.json()).toEqual({ error: code });
    }
  });
  it("refuses any other field (no backdating, no completion, no student) and malformed bodies before the write", async () => {
    for (const body of [{ reason: "x", excusedAt: "2026-01-01" }, { reason: "x", studentId: "s" }, { reason: 5 }, {}, "not json", [] as unknown]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(m.excuse).not.toHaveBeenCalled();
  });
  it("a STUDENT never reaches the write", async () => {
    m.user = { id: "s-1", role: "STUDENT", schoolId: "school-1" };
    expect((await post({ reason: "x" })).status).toBe(403);
    expect(m.excuse).not.toHaveBeenCalled();
  });
});
