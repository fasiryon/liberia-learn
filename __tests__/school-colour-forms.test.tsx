// @vitest-environment jsdom
// Neither form may save a colour that nobody picked.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "a1", role: "ADMIN", schoolId: null }) }));
vi.mock("@/lib/permissions", () => ({ assertPermission: () => {}, PERMISSIONS: { SCHOOL_CREATE: "SCHOOL_CREATE" } }));
vi.mock("@/lib/db", () => ({ prisma: { school: { create: m.create, update: vi.fn() } } }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/queue", () => ({ enqueueJob: vi.fn(), JobType: {} }));
const router = { push: vi.fn() };
import SchoolBrandingPage from "@/app/admin/school-branding/page";
import { POST } from "@/app/api/admin/schools/route";

describe("creating a school", () => {
  beforeEach(() => { m.create.mockReset(); vi.stubEnv("ENABLE_SCHOOL_ONBOARDING_KITS", "false"); });
  afterEach(() => vi.unstubAllEnvs());
  const send = async (fields: Record<string, string>) => {
    const formData = new FormData();
    for (const [name, value] of Object.entries(fields)) formData.set(name, value);
    await POST({ formData: async () => formData, url: "http://localhost/api/admin/schools" } as unknown as Request);
    return m.create.mock.calls[0][0].data;
  };
  it("saves no colour when the boxes are left empty", async () => {
    expect(await send({ name: "Test School", primaryHex: "", secondaryHex: "" })).toMatchObject({ primaryHex: null, secondaryHex: null });
  });
  it("saves the colour that was typed", async () => {
    expect((await send({ name: "Test School", primaryHex: "#1f5fa8" })).primaryHex).toBe("#1f5fa8");
  });
});

describe("the branding page", () => {
  let root: Root, host: HTMLDivElement;
  beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  async function savedAfterOnlyChangingNothing(stored: Record<string, string | null>) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => stored }));
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    await act(async () => { root.render(<SchoolBrandingPage />); });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    return JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body));
  }
  it("saving the page without picking a colour saves none", async () => {
    expect(await savedAfterOnlyChangingNothing({ primaryHex: null })).toMatchObject({ primaryHex: "", secondaryHex: "", accentHex: "" });
  });
  it("clears the old automatic green and keeps a picked colour", async () => {
    expect(await savedAfterOnlyChangingNothing({ primaryHex: "#22c55e", accentHex: "#1f5fa8" })).toMatchObject({ primaryHex: "", accentHex: "#1f5fa8" });
  });
});
