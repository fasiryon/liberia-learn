export type ConflictPayload = {
  status: "conflict";
  opId?: string;
  entity: string;
  serverState: unknown;
  clientState: unknown;
  resolutionHint: string;
};

export type AttendanceClient = {
  meetingId: string;
  studentId: string;
  status: "PRESENT" | "ABSENT" | "LATE";
  clientUpdatedAt: string;
};

export type AttendanceServer = {
  meetingId: string;
  studentId: string;
  status: "PRESENT" | "ABSENT" | "LATE";
  markedAt: Date | string;
};

export function resolveAttendance(
  _server: AttendanceServer | null,
  _client: AttendanceClient
): { action: "apply"; status: AttendanceClient["status"]; markedAt: Date } | { action: "conflict"; hint: string } {
  // Device timestamps never grant canonical attendance write authority.
  // Keep this compatibility resolver fail-closed; a staff-reviewed workflow
  // must use its own authenticated attendance writer.
  return { action: "conflict", hint: "attendance_requires_teacher_review" };
}
