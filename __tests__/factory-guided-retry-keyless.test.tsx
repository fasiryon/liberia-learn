// @vitest-environment jsdom
/**
 * T2 M1 ruling 12-18, KEYLESS learner path: per method, a wrong selection shows its specific correction (released by
 * the server), a changed selection on the SAME item shows updated feedback, inputs are never locked and the scene does
 * not advance. Without a feedback channel (offline/failed) the device says the choice is saved and never invents a
 * verdict, so retry is not demonstrated there and credit stays withheld.
 */
import { createRoot } from "react-dom/client";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { FormativeCheck } from "@/components/learner-experience/SceneViews";
import { hydropowerLessonExperience as base } from "@/lib/learner-experience/fixtures/hydropowerLesson";
import { initialProgress, recordResponse } from "@/lib/learner-experience/progress";
import type { Scene } from "@/lib/learner-experience/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UNAVAILABLE = "Your choice is saved. Feedback is not available right now.";
type Ask = (itemId: string, index: number) => Promise<{ matchesKey: boolean; feedback: string } | null>;

function mount(id: string, options: string[], requestFeedback?: Ask, { offered, saved }: { offered?: boolean; saved?: number } = {}) {
  const scene = { ...base.scenes[0], id, interaction: { kind: "MULTIPLE_CHOICE", feedbackAuthority: "SERVER_REQUIRED", items: [{ id, prompt: "Choose.", options }] } } as unknown as Scene;
  let progress = initialProgress({ ...base, scenes: [scene] });
  if (saved !== undefined) progress = recordResponse(progress, scene.id, id, saved);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => root.render(<FormativeCheck scene={scene} progress={progress} requestFeedback={requestFeedback} feedbackOffered={offered}
    onAnswer={(itemId, value) => { progress = recordResponse(progress, scene.id, itemId, value); render(); }} />);
  act(() => render());
  return { host, status: () => host.querySelector('[role="status"]')?.textContent ?? "", radios: () => [...host.querySelectorAll("input")] as HTMLInputElement[],
    connect: (next: Ask | undefined) => { requestFeedback = next; render(); }, progress: () => progress, done: () => { act(() => root.unmount()); host.remove(); } };
}

describe("keyless guided practice: same-item retry with server-released correction", () => {
  it.each([
    ["D1", ["9/2", "2/9"], "Start with the selected caps.", "Yes: 2 selected out of 9."],
    ["D2", ["2", "6"], "Take three groups, not one.", "Yes: 3 groups of 2 is 6."],
  ])("%s: wrong -> specific correction; changed -> updated feedback; never locked or advanced", async (id, options, correction, success) => {
    const asked: [string, number][] = [];
    const view = mount(id, options, async (itemId, index) => { asked.push([itemId, index]); return index === 1 ? { matchesKey: true, feedback: success } : { matchesKey: false, feedback: correction }; });
    try {
      await act(async () => { view.radios()[0].click(); });
      expect(view.status()).toBe(correction);
      expect(view.host.querySelector("[data-result]")?.getAttribute("data-result")).toBe("retry");
      expect(view.radios().every((r) => !r.disabled)).toBe(true);
      await act(async () => { view.radios()[1].click(); });
      expect(view.status()).toBe(success);
      expect(view.host.querySelector("[data-result]")?.getAttribute("data-result")).toBe("right");
      expect(asked).toEqual([[id, 0], [id, 1]]);
      expect(view.progress().responses[id][id]).toBe(1);
      expect(view.progress().sceneId).toBe(id);
    } finally { view.done(); }
  });
  it("a late reply for an earlier choice never overwrites the feedback for the current choice", async () => {
    let releaseFirst!: (v: { matchesKey: boolean; feedback: string }) => void;
    const view = mount("D2", ["2", "6"], (_itemId, index) => index === 0
      ? new Promise((resolve) => { releaseFirst = resolve; })
      : Promise.resolve({ matchesKey: true, feedback: "Yes: 6." }));
    try {
      await act(async () => { view.radios()[0].click(); });
      await act(async () => { view.radios()[1].click(); });
      await act(async () => { releaseFirst({ matchesKey: false, feedback: "Take three groups." }); });
      expect(view.status()).toBe("Yes: 6.");
    } finally { view.done(); }
  });
  it("offline or refused: the choice is saved, no verdict is invented, and the learner can still change it", async () => {
    for (const [requestFeedback, offered, said] of [[undefined, false, "Your choice is saved. This lesson does not mark it."], [undefined, true, UNAVAILABLE], [async () => null, true, UNAVAILABLE],
      [async () => { throw new Error("network"); }, true, UNAVAILABLE]] as const) {
      const view = mount("D1", ["9/2", "2/9"], requestFeedback, { offered });
      try {
        await act(async () => { view.radios()[0].click(); });
        expect(view.status()).toBe(said);
        expect(view.host.querySelector("[data-result]")).toBeNull();
        expect(view.radios().every((r) => !r.disabled)).toBe(true);
      } finally { view.done(); }
    }
  });
  it("after a reload the saved choice asks for its feedback again", async () => {
    const asked: number[] = [];
    let view!: ReturnType<typeof mount>;
    await act(async () => { view = mount("D1", ["9/2", "2/9"], async (_itemId, index) => { asked.push(index); return { matchesKey: true, feedback: "Yes: 2 out of 9." }; }, { offered: true, saved: 1 }); });
    try { expect(view.status()).toBe("Yes: 2 out of 9."); expect(asked).toEqual([1]); } finally { view.done(); }
  });
  it("offline after a reload it says feedback is not available, and asks once when the connection returns", async () => {
    let calls = 0;
    const view = mount("D1", ["9/2", "2/9"], undefined, { offered: true, saved: 0 });
    try {
      expect(view.status()).toBe(UNAVAILABLE);
      await act(async () => { view.connect(async () => { calls += 1; return null; }); });
      await act(async () => { view.connect(async () => { calls += 1; return null; }); });
      expect(view.status()).toBe(UNAVAILABLE); expect(calls).toBe(1);
      await act(async () => { view.connect(undefined); });
      await act(async () => { view.connect(async () => ({ matchesKey: false, feedback: "Start with the selected caps." })); });
      expect(view.status()).toBe("Start with the selected caps.");
    } finally { view.done(); }
  });
});
