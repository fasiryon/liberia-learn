// Lessons are shared by every school, so only a platform administrator may make, upgrade or voice them,
// and nobody approves a lesson by making it.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ actor: null as any, effects: [] as string[], content: null as any, events: [] as any[], labs: [] as any[] }));
vi.mock("@/lib/auth", () => ({
  requireRole: async (...roles: string[]) => { if (!m.actor) throw Object.assign(new Error("Unauthorized"), { status: 401 }); if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return m.actor; },
  requirePrivilegedStepUp: async () => {},
}));
vi.mock("@/lib/db", () => ({ prisma: {
  school: { findUnique: async () => ({ approvalRequired: false, allowTeacherPublish: true }) },
  standard: { findMany: async () => [] },
  virtualLab: { upsert: async (args: any) => { m.labs.push(args); return {}; } },
  curriculumContent: {
    findUnique: async () => { m.effects.push("read"); return { contentId: "c1", version: "v1", payload: {}, subject: "MATH" }; },
    findUniqueOrThrow: async () => ({ id: "row1", contentId: m.content.contentId, status: "pending_approval" }),
  },
} }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/rateLimit", () => ({ RATE_LIMIT_POLICIES: { ADMIN: { windowMs: 1, limit: 1 } }, checkRateLimit: async () => ({ allowed: true }), getRateLimitHeaders: () => ({}), rateLimitExceededResponse: () => { throw new Error("limited"); } }));
vi.mock("@/lib/ai/curriculum-factory", () => ({ generateCurriculumPayload: async () => { m.effects.push("paid"); return { title: "Fractions", body: "Text", activities: [], objectives: ["One"], labs: [{ title: "Lab", type: "HANDS_ON", durationMinutes: 20, connectionToLesson: "x" }], metadata: { model: "test" } }; } }));
vi.mock("@/lib/curriculum/mutations/repository", () => ({ provenanceWritersEnabled: () => process.env.P2A_PROVENANCE_WRITERS_DISABLED === "false",
  upsertCurriculumContent: async (_where: any, create: any) => { m.effects.push("write"); m.content = create; return { content: { id: "row1", contentId: create.contentId, status: create.status }, provenance: null, revision: { id: "rev1" } }; } }));
vi.mock("@/lib/curriculum/mutations/governanceWriter", () => ({ appendCurriculumGovernanceEvent: async (event: any) => { m.events.push(event); } }));
vi.mock("@/lib/curriculum/mediaGeneration", () => ({ generateMediaArtifactsBestEffort: () => ({}) }));
vi.mock("@/lib/courses/courseThumbnailQueue", () => ({ enqueueCourseThumbnailGeneration: async () => {} }));
vi.mock("@/lib/ai/rag/embeddingDeferral", () => ({ deferLessonEmbedding: async () => {} }));
vi.mock("@/lib/queue", () => ({ enqueueJob: async () => true, isQueueConfigured: () => false, JobType: {} }));
vi.mock("@/lib/metrics/events", () => ({ recordMetricEvent: async () => {} }));
vi.mock("@/lib/curriculum/eliteUpgrade", () => ({ createEliteUpgradeDraft: async () => { m.effects.push("paid"); return { draftContentId: "d", originalContentId: "c1", versionName: "v2", qualityScores: { delta: 1 } }; } }));
vi.mock("@/lib/curriculum/nationalFactory", () => ({ auditNationalCoverage: async () => ({}), buildGenerationPlan: () => ({}), generateNationalBatch: async () => { m.effects.push("paid"); return {}; } }));
vi.mock("@/lib/lessons/audioGeneration", () => ({ getCurrentLessonAudio: async () => ({ status: "GENERATED", audio: null }), queueLessonAudioGeneration: async () => { m.effects.push("paid"); return { status: "PENDING" }; } }));
vi.mock("@/lib/curriculum/studentLessonProjection", () => ({ selectStudentLessonAudioText: () => "Text" }));
import { POST as generate } from "@/app/api/admin/curriculum/generate/route";
import { POST as fullPack } from "@/app/api/admin/curriculum/generate-full-pack/route";
import { POST as upgrade } from "@/app/api/admin/curriculum/upgrade/route";
import { GET as factoryPlan, POST as factory } from "@/app/api/admin/curriculum/national-factory/route";
import { GET as readAudio, POST as voice } from "@/app/api/admin/curriculum/[contentId]/audio/route";

const person = (role: string, isPlatformAdmin = false) => ({ id: "u1", role, schoolId: "school-a", isPlatformAdmin });
const request = (body: object) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });
const lesson = { grade: 4, subject: "MATH", topic: "Fractions" }, params = { params: { contentId: "c1" } };
const makers: Array<[string, () => Promise<Response>]> = [
  ["generate", () => generate(request({ ...lesson, mode: "lesson" }))], ["generate a full pack", () => fullPack(request(lesson))], ["upgrade", () => upgrade(request({ contentId: "c1" }))],
  ["run the national factory", () => factory(request({ action: "generate" }))], ["voice", () => voice(request({}), params)],
];
beforeEach(() => { Object.assign(m, { actor: null, effects: [], content: null, events: [], labs: [] }); vi.stubEnv("OPENAI_API_KEY", "test-only"); vi.stubEnv("PRIVILEGED_MFA_ENFORCEMENT_ENABLED", "false"); vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", "false"); });
afterEach(() => vi.unstubAllEnvs());

describe.each(makers)("who may %s", (_name, call) => {
  it.each([["a school administrator", person("ADMIN")], ["a teacher", person("TEACHER")], ["a teacher with a platform mark", person("TEACHER", true)], ["a ministry official", person("MOE_SUPER_ADMIN")], ["a pupil", person("STUDENT")]])("not %s: nothing is read, paid for or written", async (_who, actor) => {
    m.actor = actor; const response = await call();
    expect(response.status).toBe(403); expect(m.effects).toEqual([]); expect(m.labs).toEqual([]); expect(m.events).toEqual([]);
  });
  it("a platform administrator may", async () => { m.actor = person("ADMIN", true); expect((await call()).status).toBe(200); });
  it("nobody who is signed out", async () => { m.actor = null; expect((await call()).status).toBe(401); expect(m.effects).toEqual([]); });
});
it("the factory's national plan is for the platform only", async () => { m.actor = person("ADMIN"); expect((await factoryPlan()).status).toBe(403); });
it("a teacher can still see whether a lesson has a voice", async () => { m.actor = person("TEACHER"); expect((await readAudio(request({}), params)).status).toBe(200); });

describe.each([["generate", () => generate(request({ ...lesson, mode: "lesson" }))], ["generate a full pack", () => fullPack(request(lesson))]] as const)("making is not approving: %s", (_name, call) => {
  it.each(["false", "true"])("with the writer switch at %s", async (disabled) => {
    vi.stubEnv("P2A_PROVENANCE_WRITERS_DISABLED", disabled); m.actor = person("ADMIN", true);
    const reply = await (await call()).json();
    expect(reply.approvalStatus).toBe("PENDING_APPROVAL");
    expect(m.content.status).toBe("pending_approval"); expect(m.content.payload).toMatchObject({ approvalStatus: "PENDING_APPROVAL", createdByUserId: "u1" });
    expect(m.content.payload).not.toHaveProperty("approvedByUserId"); expect(m.content.payload).not.toHaveProperty("approvedAt");
    expect(m.events.map((event) => event.eventType)).toEqual(disabled === "false" ? ["SUBMITTED"] : []);
    for (const event of m.events) { expect(event).not.toHaveProperty("approvalBasis"); expect(event).not.toHaveProperty("reviewAuthority"); }
    for (const lab of m.labs) { expect(lab.create.status).toBe("draft"); expect(lab.update.status).toBe("draft"); }
  });
});
it("the lab made with a lesson waits for review too", async () => { m.actor = person("ADMIN", true); await makers[0][1](); expect(m.labs).toHaveLength(1); expect(m.labs[0].create.status).toBe("draft"); });
