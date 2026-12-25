// route-policy: auth=session; scope=tenant; authority=own-classes-only; rationale=lists the pupils of the classes the caller teaches in the caller's own school, with lesson and quiz results of those classes
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { classesWithPupils } from "@/lib/teacher/classPupils";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) return NextResponse.json({ error: "School context required" }, { status: 400 });
    return NextResponse.json({ classes: await classesWithPupils(user.id, user.schoolId) });
  } catch (err: any) {
    const status = err?.status ?? 500;
    return NextResponse.json({ error: status === 500 ? "The classes could not be loaded." : err.message }, { status });
  }
}
