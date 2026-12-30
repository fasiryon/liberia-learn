// @vitest-environment jsdom
// Every step of a lesson has its own name, and the number tool on a slide belongs to that slide.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { MomentView } from "@/components/experience/LessonMoment";
import { lessonMoments } from "@/lib/learner-experience/lessonMoments";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FIXED = ["Overview", "Lesson video", "Hand in", "Lesson quiz", "Finish", "Activities", "Simulations", "Lab activity", "Code exercises", "AI literacy", "Question 1", "Problem 3"];

it("a section named like a fixed page of the lesson keeps its title and gets its own name", () => {
  const moments = lessonMoments(FIXED.map((title) => `## ${title}\n\nSome words about it.`).join("\n\n"), "Fractions");
  expect(moments.map((moment) => moment.title)).toEqual(FIXED);
  expect(new Set(moments.map((moment) => moment.id)).size).toBe(FIXED.length);
  for (const { id } of moments) expect(id).not.toMatch(/^(overview|lesson-video|hand-in|lesson-quiz|finish|activities|simulations|lab-activity|code-exercises|ai-literacy|question-\d+|problem-.+)$/);
});
it("other names stay as they were, so saved places still open", () => {
  expect(lessonMoments("## Equal parts\n\nWords.\n\n## Worked example\n\nWords.", "Fractions").map((moment) => moment.id)).toEqual(["equal-parts", "worked-example"]);
});
it("the number tool shows a number of the slide that is open", async () => {
  const [first, second] = lessonMoments("## Big towns\n\nThe town has 4,512 people.\n\n## Small towns\n\nThe village has 7,836 people.", "Place value");
  const host = document.createElement("div"), root = createRoot(host);
  const show = (moment: typeof first) => act(async () => root.render(<MomentView moment={moment} headingId="h" look="slides" subject="MATH" />));
  await show(first); expect(host.querySelector("[data-number-lens]")!.textContent).toContain("4,512");
  await show(second); const lens = host.querySelector("[data-number-lens]")!.textContent; expect(lens).toContain("7,836"); expect(lens).not.toContain("4,512");
  await act(async () => root.unmount());
});
