import { describe, it, expect } from "vitest";
import { resolveAttendance } from "@/lib/offline-sync/policies";

describe("offline sync policies", () => {
  it("rejects stale attendance updates (server newer)", () => {
    const server = {
      meetingId: "m1",
      studentId: "s1",
      status: "PRESENT" as const,
      markedAt: new Date("2026-02-20T12:00:10.000Z"),
    };
    const client = {
      meetingId: "m1",
      studentId: "s1",
      status: "ABSENT" as const,
      clientUpdatedAt: "2026-02-20T12:00:00.000Z",
    };

    const result = resolveAttendance(server, client);
    expect(result).toEqual({ action: "conflict", hint: "attendance_requires_teacher_review" });
  });
});
