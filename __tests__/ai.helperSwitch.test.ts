import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { read, rag, user } = vi.hoisted(() => ({ read: vi.fn(), rag: vi.fn(), user: vi.fn() }));
vi.mock("@vercel/edge-config", () => ({ get: read }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...await original<object>(), isRagTutorEnabled: rag, isAiTutorEnabled: () => true }));
vi.mock("@/lib/auth", () => ({ getOptionalUser: user, requireUser: user, requireRole: user }));
vi.mock("@/lib/db", () => ({ prisma: { student: { findUnique: async () => null } } }));
vi.mock("@/lib/slo/tracker", () => ({ recordSloEvent: vi.fn() }));
vi.mock("@/components/rag/GlobalAssistantShell", () => ({ default: () => null }));

import { AI_TUTOR_FLAG, isAiTutorFlagEnabled } from "@/lib/flags";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import GlobalAssistantMount from "@/components/rag/GlobalAssistantMount";
import { POST as ask } from "@/app/api/rag/query/route";
import { POST as tutor } from "@/app/api/student/tutor/route";

const request = () => new Request("http://localhost/api", { method: "POST", body: "{}" }) as never;
const closed: [string, () => void][] = [
  ["missing", () => read.mockResolvedValue(undefined)],
  ["false", () => read.mockResolvedValue(false)],
  ["the text \"true\"", () => read.mockResolvedValue("true")],
  ["the number 1", () => read.mockResolvedValue(1)],
  ["unreadable", () => read.mockRejectedValue(new Error("no store"))],
  ["refused for its name", () => read.mockRejectedValue(new TypeError("invalid key"))],
];

describe("the AI helper's off switch", () => {
  beforeEach(() => {
    vi.clearAllMocks(); vi.spyOn(console, "error").mockImplementation(() => {});
    rag.mockReturnValue(true); user.mockResolvedValue({ id: "u1", role: "STUDENT", schoolId: "s1" });
  });

  it("has a name that Vercel accepts, and opens only on true", async () => {
    // https://vercel.com/docs/global-config/global-config-limits
    expect(AI_TUTOR_FLAG).toMatch(/^[\w-]{1,256}$/);
    read.mockResolvedValue(true);
    expect(await isAiHelperOpen()).toBe(true);
    expect(read).toHaveBeenCalledWith(AI_TUTOR_FLAG);
    expect(await GlobalAssistantMount({})).not.toBeNull();
    rag.mockReturnValue(false);
    expect(await isAiHelperOpen()).toBe(false);
  });

  it.each(closed)("closes both routes and the box when the value is %s", async (_label, set) => {
    set();
    expect(await isAiTutorFlagEnabled()).toBe(false);
    expect(await GlobalAssistantMount({})).toBeNull();
    expect((await ask(request())).status).toBe(404);
    expect((await tutor(request())).status).toBe(404);
    expect(user).not.toHaveBeenCalled();
  });

  it("does not show the box to a parent", async () => {
    read.mockResolvedValue(true); user.mockResolvedValue({ id: "p1", role: "GUARDIAN", schoolId: "s1" });
    expect(await GlobalAssistantMount({})).toBeNull();
  });

  it("no page asks the older half of the switch by itself", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []; });
    expect([...files("app"), ...files("components")].filter((path) => readFileSync(path, "utf8").includes("isRagTutorEnabled"))).toEqual([]);
  });
});
