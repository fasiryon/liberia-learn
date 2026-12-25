import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { demoWeekMoves } from "@/lib/demo/demoWeek";

export const dynamic = "force-dynamic";

const DEMO_CLASS_IDS = [
  "class_mca_7a",
  "class_mca_8b",
  "class_pcs_6a",
  "class_pcs_9a",
  "class_krs_5a",
  "class_krs_10a",
  "cha-class-grade9a",
];

// ID for the CHA multimedia demo lesson — always pinned to today
const CHA_DEMO_SW_ID = "cha-demo-student1-multimedia-lesson";

// route-policy: auth=cron; scope=none; authority=required-header-secret; rationale=missing configuration and URL credentials never authorize demo schedule reads or writes
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const explicit = req.headers.get("x-cron-secret");
  const authorized = explicit !== null ? explicit === expected : req.headers.get("authorization") === `Bearer ${expected}`;
  if (!expected?.trim() || !authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const scheduledWorks = await prisma.scheduledWork.findMany({
    where: { classId: { in: DEMO_CLASS_IDS } },
    select: { id: true, classId: true, contentId: true, scheduledDate: true, createdAt: true, periodNumber: true, startTime: true, status: true },
  });

  // One lesson per class, day and period moves; older lessons keep their dates and nothing is deleted.
  const moves = demoWeekMoves(scheduledWorks, now, CHA_DEMO_SW_ID);
  for (const move of moves) {
    await prisma.scheduledWork.update({ where: { id: move.id }, data: { scheduledDate: move.scheduledDate } });
  }

  // CHA multimedia demo lesson is always pinned to today so it shows up on any day
  await prisma.scheduledWork.updateMany({
    where: { id: CHA_DEMO_SW_ID },
    data: { scheduledDate: today },
  });

  return NextResponse.json({ updated: moves.length + 1, message: "Demo schedule refreshed to current week" });
}
