// @vitest-environment jsdom
// The in-place tutor button and teaching-lesson gating. The lesson steps themselves: lesson-steps.test.tsx.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { AskTutorButton, OPEN_TUTOR_EVENT } from "@/components/experience/AskTutorButton";
import { TeachingLessonPlayer } from "@/components/experience/teaching/TeachingLessonPlayer";
import { GRADE7_PLACE_VALUE } from "@/lib/learner-experience/teaching/demoLessons";
import { teachingLessonAvailability } from "@/lib/learner-experience/teaching/contract";

let root: Root | null = null;
let host: HTMLDivElement;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = vi.fn() as never;
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => { push.mockReset(); window.sessionStorage.clear(); window.history.replaceState(null, "", "/student/lesson/c1"); host = document.createElement("div"); document.body.appendChild(host); });
afterEach(() => { act(() => root?.unmount()); root = null; host.remove(); });

const render = async (node: React.ReactNode) => { await act(async () => { root = createRoot(host); root.render(node); }); };
const click = async (element: Element | null | undefined) => { expect(element).toBeTruthy(); await act(async () => { (element as HTMLElement).click(); }); };
describe("Ask the tutor in place", () => {
  it("opens the tutor shell when it answers, otherwise goes to the tutor page", async () => {
    await render(<AskTutorButton />);
    await click(host.querySelector("button"));
    expect(push).toHaveBeenCalledWith("/student/ai-tutor");
    push.mockReset();
    const answer = (event: Event) => { (event as CustomEvent<{ handled: boolean }>).detail.handled = true; };
    window.addEventListener(OPEN_TUTOR_EVENT, answer);
    await click(host.querySelector("button"));
    window.removeEventListener(OPEN_TUTOR_EVENT, answer);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("Teaching lesson player", () => {
  it("labels DEMO, gates Continue on the digit cards and explains a reversed placement", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await render(<TeachingLessonPlayer lesson={GRADE7_PLACE_VALUE} availability={teachingLessonAvailability(GRADE7_PLACE_VALUE, () => null)} initialSceneId="digits" />);
    expect(host.textContent).toContain("DEMO · not a released lesson");
    const cont = () => [...host.querySelectorAll("footer button")].pop() as HTMLButtonElement;
    expect(cont().disabled).toBe(true);
    // Place the cards in reverse order of the target's digits.
    const target = [5, 0, 4, 0, 0, 0, 9].reverse();
    for (let place = 0; place < 7; place++) {
      const card = [...host.querySelectorAll<HTMLButtonElement>(".ll4-digit-card")].find((button) => !button.disabled && button.textContent === String(target[place]))!;
      await click(card);
      await click(host.querySelectorAll(".ll4-slot")[place]);
    }
    expect(host.textContent).toMatch(/reverse order/);
    expect(cont().disabled).toBe(true);
    await click([...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Clear the places")));
    const right = [5, 0, 4, 0, 0, 0, 9];
    for (let place = 0; place < 7; place++) {
      const card = [...host.querySelectorAll<HTMLButtonElement>(".ll4-digit-card")].find((button) => !button.disabled && button.textContent === String(right[place]))!;
      await click(card);
      await click(host.querySelectorAll(".ll4-slot")[place]);
    }
    expect(host.textContent).toMatch(/You made 5,040,009/);
    expect(cont().disabled).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
