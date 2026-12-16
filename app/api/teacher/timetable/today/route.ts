// route-policy: auth=session; scope=tenant; authority=teacher-or-admin-own-timetable; rationale=today's timetable rows the session user teaches, read within the session school only (teacherId + schoolId), plus block classes whose schedule is unavailable
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { getTeacherTimetableDay } from "@/lib/timetable/timetableService";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const { periods, unavailableClassIds } = await getTeacherTimetableDay(user.id, user.schoolId ?? "", new Date());

    return NextResponse.json({ periods, unavailableClassIds });
  } catch (err: any) {
    return handleApiError(err, {
      requestId: "",
      route: "/api/teacher/timetable/today",
      method: "GET",
    });
  }
}
