// route-policy: auth=session; scope=platform; authority=platform-admin; rationale=releasing a recording to learners requires a canonical platform ADMIN who is also a listed listener
import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformContentAdmin } from "@/lib/auth/platformContentAuthority";
import { narrationListeners } from "@/lib/audio/narrationCheck";
import { decideNarration } from "@/lib/audio/narrationReview";

export const dynamic = "force-dynamic";

const Body = z.object({
  audioId: z.string().min(1).max(100),
  partNumber: z.number().int().min(1).max(500),
  assetSha256: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(["APPROVE", "REJECT", "UNDO", "RERECORD"]),
  note: z.string().trim().max(300).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requirePlatformContentAdmin();
    if (!narrationListeners().includes(user.id)) return NextResponse.json({ error: "narration_not_a_listener" }, { status: 403 });
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: "narration_bad_request" }, { status: 400 });
    return NextResponse.json(await decideNarration({ ...body.data, userId: user.id }));
  } catch (error: any) {
    const status = error?.status ?? 500;
    if (status >= 500) console.error("narration review failed", error);
    return NextResponse.json({ error: status >= 500 ? "narration_not_saved" : error.message }, { status });
  }
}
