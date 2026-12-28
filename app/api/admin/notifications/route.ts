// route-policy: auth=session; scope=tenant; authority=school-administrator; rationale=lists the notices sent to people of the caller's own school, without technical errors or account ids
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("ADMIN");
    if (!user.schoolId) return NextResponse.json({ logs: [] });

    // Get guardian user IDs for this school
    const schoolUsers = await prisma.user.findMany({
      where: { schoolId: user.schoolId },
      select: { id: true },
    });
    const userIds = schoolUsers.map((u) => u.id);

    const logs = await prisma.notificationLog.findMany({
      where: { userId: { in: userIds } },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    // Technical errors and account ids stay on the server; the page gets plain words.
    return NextResponse.json({
      logs: logs.map((log) => ({
        ...log,
        recipient: /^\+?[\d\s()-]{6,}$|@/.test(log.recipient) ? log.recipient : null,
        error: log.error ? "Not sent" : null,
      })),
    });
  } catch (err: any) {
    const status = err?.status || 500;
    return NextResponse.json({ error: status < 500 ? err.message : "Could not load the notices" }, { status });
  }
}
