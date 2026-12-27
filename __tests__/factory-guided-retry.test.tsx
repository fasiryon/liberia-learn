// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { it, expect } from "vitest";
import { FormativeCheck } from "@/components/learner-experience/SceneViews";
import { hydropowerLessonExperience as base } from "@/lib/learner-experience/fixtures/hydropowerLesson";
import { initialProgress, recordResponse } from "@/lib/learner-experience/progress";
import type { Scene } from "@/lib/learner-experience/types";

it.each([
  ["D1", "2 of 9 caps", "9/2", "2/9", "Start with the selected caps."],
  ["D2", "3/4 of 8 caps", "2", "6", "Take three groups, not one."],
])("%s permits correction and a changed selection in the same keyed practice item", (id, prompt, wrong, right, correction) => {
  const scene = { ...base.scenes[0], id, interaction: { kind: "MULTIPLE_CHOICE", items: [
    { id, prompt, options: [wrong, right], correctIndex: 1, optionFeedback: [correction, "Well done."],
      feedback: { correct: "Correct.", incorrect: "Try again." } },
  ] } } as Scene;
  let progress = initialProgress({ ...base, scenes: [scene] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => root.render(<FormativeCheck scene={scene} progress={progress} onAnswer={(itemId, value) => {
    progress = recordResponse(progress, scene.id, itemId, value);
    render();
  }} />);
  try {
    flushSync(render);
    const radios = host.querySelectorAll("input");
    flushSync(() => radios[0].click());
    expect(host.querySelector('[role="status"]')?.textContent).toBe(correction);
    flushSync(() => radios[1].click());
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Well done.");
    expect(progress.responses[id][id]).toBe(1);
    expect(progress.sceneId).toBe(id);
    expect(radios[0].checked).toBe(false);
  } finally {
    root.unmount();
    host.remove();
  }
});
