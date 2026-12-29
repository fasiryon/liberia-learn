// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const navigation = vi.hoisted(() => ({ pathname: "/student/lesson/g7-addition" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));
import GlobalAssistantShell from "@/components/rag/GlobalAssistantShell";
import { getAssistantRoleConfig } from "@/lib/ai/rag/assistantAccess";

let root: Root;
let container: HTMLDivElement;
const fetchMock = vi.fn();
const render = async () => {
  await act(async () => { root.render(<GlobalAssistantShell roleConfig={getAssistantRoleConfig("STUDENT")!} initialGrade={7} suggestedSubjects={["MATH"]} initialOpen />); });
};
/** What the lesson player says when it shows a step. */
const showStep = async (contentId: string, sceneId = "explain", pathname = navigation.pathname) => {
  await act(async () => { window.dispatchEvent(new CustomEvent("liberialearn:tutor-context", { detail: { pathname, identity: { contentId, sceneId }, blocked: false } })); });
};
const ask = async (text = "Explain this topic") => {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent === text);
  expect(button).toBeDefined();
  await act(async () => { button!.click(); });
  const submit = [...container.querySelectorAll("button")].find((item) => item.textContent === "Ask Assistant")!;
  await act(async () => { submit.click(); });
  expect(fetchMock).toHaveBeenCalled();
  return JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
};
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear(); sessionStorage.clear();
  navigation.pathname = "/student/lesson/g7-addition";
  HTMLElement.prototype.scrollIntoView = vi.fn();
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ answer: "Current addition explanation", sources: [], retrievalWeak: false, hadFallback: false, isWeakGrounding: false, actions: [] }) });
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("catalog lesson tutor browser requests", () => {
  it("reads protected native context when the player mounted before the shell", async () => {
    const marker = document.createElement("div");
    marker.dataset.nativeTutorContext = JSON.stringify({ pathname: navigation.pathname, identity: { contentId: "g7-addition", sceneId: "independent" }, blocked: true });
    document.body.append(marker);
    try {
      await render();
      expect(container.textContent).toBe("");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { marker.remove(); }
  });
  it("closes help on a protected native scene and scopes permitted help to its exact scene", async () => {
    await render();
    await act(async () => window.dispatchEvent(new CustomEvent("liberialearn:tutor-context", { detail: {
      pathname: navigation.pathname, identity: { contentId: "g7-addition", sceneId: "independent" }, blocked: true,
    } })));
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
    const identity = { contentId: "g7-addition", lessonVersion: "1", experienceId: "native", experienceVersion: "1", sceneId: "explain" };
    await act(async () => window.dispatchEvent(new CustomEvent("liberialearn:tutor-context", { detail: { pathname: navigation.pathname, identity, blocked: false } })));
    await act(async () => window.dispatchEvent(new CustomEvent("liberialearn:open-tutor", { detail: { identity, handled: false } })));
    expect((await ask()).tutorContext).toEqual(identity);
  });
  it.each(["/student/lesson/g7-addition", "/student/lessons/scheduled-a"])("shows nothing beside a lesson whose step is not known: %s", async (pathname) => {
    navigation.pathname = pathname;
    await render();
    expect(container.textContent).toBe("");
    await act(async () => window.dispatchEvent(new CustomEvent("liberialearn:open-tutor", { detail: { handled: false } })));
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("sends the open step after direct navigation and after a reload", async () => {
    const step = { contentId: "g7-addition", sceneId: "explain" };
    await render(); await showStep("g7-addition");
    expect((await ask()).tutorContext).toEqual(step);
    await act(async () => root.unmount()); root = createRoot(container);
    await render(); await showStep("g7-addition");
    expect((await ask()).tutorContext).toEqual(step);
  });
  it("follows the pupil from lesson to lesson and never carries a step over", async () => {
    navigation.pathname = "/student/lessons";
    await render();
    navigation.pathname = "/student/lesson/g7-addition"; // Catalog Link navigation.
    await render(); await showStep("g7-addition");
    expect((await ask()).tutorContext).toEqual({ contentId: "g7-addition", sceneId: "explain" });
    expect(container.textContent).toContain("Current addition explanation");
    // A delayed page context from the previous route cannot pin the next lesson.
    navigation.pathname = "/student/lesson/g7-subtraction";
    await render();
    await showStep("g7-addition", "old-scene", "/student/lesson/g7-addition");
    expect(container.textContent).toBe("");
    await showStep("g7-subtraction");
    expect(container.textContent).not.toContain("Current addition explanation");
    expect((await ask()).tutorContext).toEqual({ contentId: "g7-subtraction", sceneId: "explain" });
    navigation.pathname = "/student/lessons/scheduled-a";
    await render();
    expect(container.textContent).toBe("");
  });
});
