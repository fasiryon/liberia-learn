import { NextResponse } from "next/server";

export async function retentionOfflineBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > 16384) throw Object.assign(new Error("retention_request_too_large"), { status: 413 });
  const body = await request.text();
  if (Buffer.byteLength(body, "utf8") > 16384) throw Object.assign(new Error("retention_request_too_large"), { status: 413 });
  try { return JSON.parse(body); } catch { throw Object.assign(new Error("retention_request_invalid"), { status: 400 }); }
}
export function retentionOfflineFailure(error: unknown) {
  const supplied = error && typeof error === "object" && "status" in error ? error.status : null;
  const status = typeof supplied === "number" && [400, 401, 403, 404, 409, 413].includes(supplied) ? supplied : 503;
  const message = status === 503 ? "retention_offline_unavailable" : error instanceof Error ? error.message : "retention_offline_unavailable";
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}
export const retentionOfflineJson = (body: unknown) => NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
