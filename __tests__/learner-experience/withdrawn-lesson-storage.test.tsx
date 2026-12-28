// @vitest-environment jsdom
// A pupil must be told that a lesson is unavailable even when the storage on their device never answers.
// Removing the saved copy still starts every time, and its steps keep their order.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const h = vi.hoisted(() => ({
  push: vi.fn(), calls: [] as string[], refresh: async (): Promise<boolean> => true,
  session: async (): Promise<unknown> => null, remove: (): Promise<boolean> => new Promise(() => {}),
}));
const router = vi.hoisted(() => ({ push: (href: string) => h.push(href) }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ contentId: "lesson-1" }) }));
vi.mock("@/components/toolkit/toolComponents", () => ({ TOOL_COMPONENTS: {} }));
vi.mock("@/components/interactive-labs/v2/InteractiveLabPlayer", () => ({ InteractiveLabPlayer: () => null }));
vi.mock("@/lib/lesson-offline-cache", () => ({
  loadCachedLesson: async () => null, isLessonCached: async () => false, cacheLessonContent: async () => true,
  refreshLessonAvailability: () => { h.calls.push("refresh"); return h.refresh(); },
  removeCachedLesson: (id: string) => { h.calls.push(`remove ${id}`); return h.remove(); },
}));
vi.mock("@/lib/offline/lessonSession", () => ({ cacheLessonSession: async () => {}, loadCachedLessonSession: () => { h.calls.push("session"); return h.session(); } }));
vi.mock("@/lib/trackEvent", () => ({ trackEvent: () => undefined, EVENTS: { LESSON_VIEW: "v", LESSON_COMPLETE: "c" } }));

import LessonViewerClient from "@/app/student/lesson/[contentId]/LessonViewerClient";
import LessonDeliveryClient from "@/app/student/lessons/[id]/LessonDeliveryClient";

const NEVER = <T,>() => new Promise<T>(() => {});
let root: Root | null = null, host: HTMLDivElement;
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function open(node: React.ReactNode, routes: Record<string, [number, unknown]>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const [status, body] = routes[Object.keys(routes).find((prefix) => url.startsWith(prefix)) ?? ""] ?? [404, { compatibility: "UNAVAILABLE", error: "UNAVAILABLE" }];
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }));
  await act(async () => { root = createRoot(host); root.render(node); });
  await flush(); await flush();
}
const reason = () => host.querySelector("[data-lesson-unavailable]")?.getAttribute("data-lesson-unavailable");
const DENIED: [number, unknown] = [410, { compatibility: "UNAVAILABLE", format: "NATIVE_V2", reason: "REVOKED" }];

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  h.push.mockReset(); h.calls = []; h.refresh = async () => true; h.session = async () => null; h.remove = NEVER;
  host = document.createElement("div"); document.body.appendChild(host);
});
afterEach(() => { act(() => root?.unmount()); root = null; host.remove(); vi.unstubAllGlobals(); });

describe("library lesson page, storage never answers", () => {
  const page = <LessonViewerClient enabledToolIds={[]} />;
  it("shows a lesson that the new format has withdrawn", async () => {
    await open(page, { "/api/student/lessons/lesson-1/experience": DENIED });
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(["remove lesson-1"]);
  });
  it("shows a withdrawn lesson that came without a signed notice", async () => {
    await open(page, { "/api/curriculum/lesson-1": [410, { error: "Content revoked", offlineManifest: null }] });
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(["remove lesson-1"]);
  });
  it("shows a withdrawn lesson while its signed notice is still being saved", async () => {
    h.refresh = NEVER;
    await open(page, { "/api/curriculum/lesson-1": [410, { error: "Content revoked", offlineManifest: { payload: {} } }] });
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(["refresh"]);
  });
  it.each([[true, ["refresh"]], [false, ["refresh", "remove lesson-1"]]])("signed notice accepted: %s", async (accepted, calls) => {
    h.refresh = async () => accepted;
    await open(page, { "/api/curriculum/lesson-1": [410, { error: "Content revoked", offlineManifest: { payload: {} } }] });
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(calls);
  });
  it.each([401, 403])("moves to sign-in after a %s, with the removal already started", async (status) => {
    h.push.mockImplementation(() => { h.calls.push("sign in"); });
    await open(page, { "/api/curriculum/lesson-1": [status, {}] });
    expect(h.push).toHaveBeenCalledWith("/login"); expect(h.calls).toEqual(["remove lesson-1", "sign in"]);
  });
});

describe("assigned lesson page, storage never answers", () => {
  const page = <LessonDeliveryClient lessonId="work-1" enabledToolIds={[]} />;
  const routes = { "/api/student/lessons/work-1/experience": DENIED };
  it("shows a withdrawn lesson while the saved session cannot be read", async () => {
    h.session = NEVER; await open(page, routes);
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(["session"]);
  });
  it("shows a withdrawn lesson while the saved copy is still being removed", async () => {
    h.session = async () => ({ contentId: "lesson-1" }); await open(page, routes);
    expect(reason()).toBe("REVOKED"); expect(h.calls).toEqual(["session", "remove lesson-1"]);
  });
});
