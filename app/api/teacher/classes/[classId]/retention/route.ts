import { NextRequest, NextResponse } from "next/server";
// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=D-RET class view (spec §2 Teacher): lib/retention/reads.ts teacherRetentionOverview decides class.read.learning with no subject (class teacher or school ADMIN; a subject co-teacher fails closed) before any item read, scoped by the viewer's school and classId; read only, no credit; DRET_ENABLED off -> 404
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { teacherRetentionOverview } from "@/lib/retention/reads";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { classId: string } }) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const overview = await teacherRetentionOverview(prisma, { id: user.id, role: user.role, schoolId: user.schoolId ?? null }, params.classId, new Date());
    if (overview.state === "DISABLED") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (overview.state === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json(overview);
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) return NextResponse.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status });
    return NextResponse.json({ error: "retention_overview_unavailable" }, { status: 500 });
  }
}
