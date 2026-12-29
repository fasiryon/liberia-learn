import { NextRequest, NextResponse } from "next/server";
// route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin; rationale=D-RET excuse, the only teacher write (spec §3, CoS correction: no extend/reschedule/backdate/complete): lib/retention/excuse.ts locks the item by id within the viewer's school, re-reads the account and decides class.grade.official authority inside the write transaction with logAuditRequired; only {reason} is accepted; DRET_ENABLED off -> 404
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { excuseRetentionItem } from "@/lib/retention/excuse";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = { DISABLED: 404, INVALID_REASON: 400, FORBIDDEN: 403, NOT_FOUND: 404,
  ALREADY_COMPLETED: 409, ALREADY_EXCUSED: 409, CONFLICT: 409, LEARNER_LEFT_CLASS: 409 };

export async function POST(req: NextRequest, { params }: { params: { itemId: string } }) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => k !== "reason") || typeof body.reason !== "string") {
      return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
    }
    const result = await excuseRetentionItem(prisma, { id: user.id, role: user.role, schoolId: user.schoolId ?? null }, { itemId: params.itemId, reason: body.reason }, new Date());
    if (result.ok === true) return NextResponse.json(result);
    if (result.ok !== false) return NextResponse.json({ error: "retention_excuse_unavailable" }, { status: 500 });
    return NextResponse.json({ error: result.code }, { status: STATUS[result.code] ?? 500 });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) return NextResponse.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status });
    return NextResponse.json({ error: "retention_excuse_unavailable" }, { status: 500 });
  }
}
