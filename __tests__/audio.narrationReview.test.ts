import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildLessonAudioIntegrity, sha256Text } from "@/lib/audio/lessonAudioIntegrity";
import { narrationListeners, narrationPilotBlockers, learnerAudioParts } from "@/lib/audio/narrationCheck";
import { applyPronunciations } from "@/lib/audio/pronunciationDictionary";

const s = vi.hoisted(() => ({ row: null as any, audits: [] as any[], auditFails: false, locked: 0, user: { id: "owner-1", role: "ADMIN", isPlatformAdmin: true, schoolId: null } as any }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: vi.fn(async (entry: any, client: any) => { if (s.auditFails) throw new Error("audit down"); if (!client?.lessonAudio) throw new Error("audit outside the transaction"); s.audits.push(entry); }) }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async (role: string) => { if (s.user.role !== role) throw Object.assign(new Error("Forbidden"), { status: 403 }); return s.user; }) }));
vi.mock("@/lib/db", () => {
  const lessonAudio = {
    findUnique: async () => { if (!s.locked) throw new Error("read before lock"); return structuredClone(s.row); },
    findMany: async () => (s.row?.status === "HELD" ? [structuredClone(s.row)] : []),
    count: async () => (s.row?.status === "HELD" ? 1 : 0),
    update: async ({ data }: any) => { s.row = { ...s.row, ...data }; return s.row; },
  };
  const tx = { lessonAudio, $queryRaw: async () => { s.locked += 1; return []; } };
  return { prisma: { lessonAudio, $transaction: async (work: any) => { const before = structuredClone(s.row); try { return await work(tx); } catch (e) { s.row = before; throw e; } } } };
});

const text = "Musu went to Gbarnga.", clip = Buffer.from("mp3");
const part = (over: object = {}) => ({ partNumber: 1, status: "HELD", storageUrl: "https://a/1.mp3", charLength: text.length, spokenSha256: sha256Text(applyPronunciations(text).spoken), ...buildLessonAudioIntegrity({ sourceText: text, audio: clip }), ...over });
const row = (over: object = {}) => ({ id: "audio-1", lessonId: "l1", contentVersion: "v1", voice: "alloy", status: "HELD", storageUrl: "", generatedAt: new Date("2026-12-23"), audioParts: [part()], lesson: { contentId: "l1", version: "v1", title: "Our towns", grade: 5, subject: "SOCIAL_STUDIES", payload: { body_standard: text } }, ...over });
const asset = part().assetSha256!;
const send = async (body: object) => { const { POST } = await import("@/app/api/admin/narration-review/route"); const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ audioId: "audio-1", partNumber: 1, assetSha256: asset, ...body }) })); return { status: r.status, body: await r.json() }; };

describe("narration review", () => {
  beforeEach(() => {
    vi.unstubAllEnvs(); vi.stubEnv("NARRATION_LISTENER_IDS", "owner-1");
    Object.assign(s, { row: row(), audits: [], auditFails: false, locked: 0, user: { id: "owner-1", role: "ADMIN", isPlatformAdmin: true, schoolId: null } });
  });

  it("lists only accounts named in the private setting, and nobody when it is empty", () => {
    expect(narrationListeners()).toEqual(["owner-1"]); expect(narrationListeners(" a , b,,\r\n")).toEqual(["a", "b"]); expect(narrationListeners("")).toEqual([]);
    vi.stubEnv("NARRATION_LISTENER_IDS", undefined); expect(narrationListeners()).toEqual([]);
  });
  it("shows a waiting clip with its words and how each special name should sound", async () => {
    const { listHeldNarration } = await import("@/lib/audio/narrationReview");
    expect(await listHeldNarration()).toMatchObject({ total: 1, lessons: [{ audioId: "audio-1", title: "Our towns", grade: 5, lessonChanged: false, parts: [{ partNumber: 1, text, state: "WAITING", names: [{ term: "Gbarnga", say: "Gbarn ga" }] }] }] });
  });
  it("an approval releases the clip to learners, satisfies the pilot check and is audited", async () => {
    expect(await send({ action: "APPROVE" })).toMatchObject({ status: 200, body: { released: true } });
    expect(s.row).toMatchObject({ status: "GENERATED", storageUrl: "https://a/1.mp3", audioParts: [{ status: "GENERATED", review: { decision: "APPROVED", reviewer: "owner-1", assetSha256: asset } }] });
    expect(narrationPilotBlockers(s.row, { sourceText: text, contentVersion: "v1" })).toEqual([]);
    expect(s.audits).toMatchObject([{ action: "narration.review.approve", resourceId: "audio-1", userId: "owner-1" }]);
    expect(JSON.stringify(learnerAudioParts(s.row.audioParts))).not.toMatch(/owner-1|spokenSha256|review/);
  });
  it("releases a lesson only when every held part is approved", async () => {
    const long = `${"Musu went to Gbarnga. ".repeat(160)}\n\n${"They went to Kakata. ".repeat(160)}`.trim();
    const { chunkTextForTTS } = await import("@/lib/audio/chunkText"); const chunks = chunkTextForTTS(long);
    s.row = row({ audioParts: chunks.map((c, i) => part({ partNumber: i + 1, storageUrl: `https://a/${i + 1}.mp3`, spokenSha256: sha256Text(applyPronunciations(c).spoken), ...buildLessonAudioIntegrity({ sourceText: long, audio: clip }) })), lesson: { ...row().lesson, payload: { body_standard: long } } });
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i <= chunks.length; i++) { expect((await send({ action: "APPROVE", partNumber: i })).body.released).toBe(i === chunks.length); expect(s.row.status).toBe(i === chunks.length ? "GENERATED" : "HELD"); }
  });
  it("a rejection keeps the clip from learners and stores what sounded wrong", async () => {
    expect(await send({ action: "REJECT", note: "Gbarnga sounded like Barnga" })).toMatchObject({ status: 200, body: { released: false } });
    expect(s.row).toMatchObject({ status: "HELD", storageUrl: "", audioParts: [{ status: "HELD", review: { decision: "REJECTED", note: "Gbarnga sounded like Barnga" } }] });
  });
  it("an approval can be undone, which takes the clip away from learners again", async () => {
    await send({ action: "APPROVE" });
    expect((await send({ action: "UNDO" })).status).toBe(200);
    expect(s.row).toMatchObject({ status: "HELD", storageUrl: "", audioParts: [{ status: "HELD" }] }); expect(s.row.audioParts[0].review).toBeUndefined();
  });
  it.each([
    ["an admin who is not a listed listener", () => { vi.stubEnv("NARRATION_LISTENER_IDS", "someone-else"); }, 403],
    ["a school admin, even if listed", () => { s.user.isPlatformAdmin = false; }, 403],
    ["a teacher, even if listed", () => { s.user.role = "TEACHER"; }, 403],
    ["a clip that is not the one heard", () => { s.row.audioParts[0].assetSha256 = "b".repeat(64); }, 409],
    ["a lesson with a new version", () => { s.row.lesson.version = "v2"; }, 409],
    ["a lesson whose words changed", () => { s.row.lesson.payload.body_standard = "Other words."; }, 409],
    ["a clip recorded with an older spelling", () => { s.row.audioParts[0].spokenSha256 = sha256Text("Musu went to Barn-ga."); }, 409],
    ["a clip already released", () => { s.row.status = "GENERATED"; s.row.audioParts[0].status = "GENERATED"; }, 409],
    ["a missing recording", () => { s.row = null; }, 404],
  ])("refuses %s, and changes nothing", async (_name, arrange, status) => {
    arrange(); const before = structuredClone(s.row);
    expect((await send({ action: "APPROVE" })).status).toBe(status); expect(s.row).toEqual(before); expect(s.audits).toEqual([]);
  });
  it("refuses a decision that names no action or an unknown one", async () => { expect((await send({})).status).toBe(400); expect((await send({ action: "PUBLISH" })).status).toBe(400); expect((await send({ action: "REJECT", note: "x".repeat(301) })).status).toBe(400); });
  it("changes nothing when the audit entry cannot be written", async () => { s.auditFails = true; expect((await send({ action: "APPROVE" })).status).toBe(500); expect(s.row.status).toBe("HELD"); });
  it("does not make a new recording unless that spending is switched on", async () => {
    await send({ action: "REJECT" });
    expect(await send({ action: "RERECORD" })).toMatchObject({ status: 409, body: { error: "narration_rerecord_off" } }); expect(s.row.status).toBe("HELD");
    vi.stubEnv("NARRATION_RERECORD_ENABLED", "true");
    expect((await send({ action: "RERECORD" })).status).toBe(200); expect(s.row).toMatchObject({ status: "PENDING", audioParts: [{ review: { decision: "REJECTED" } }] });
  });
  it("does not make a new recording of a clip nobody rejected", async () => { vi.stubEnv("NARRATION_RERECORD_ENABLED", "true"); expect(await send({ action: "RERECORD" })).toMatchObject({ status: 409 }); expect(s.row.status).toBe("HELD"); });
});
