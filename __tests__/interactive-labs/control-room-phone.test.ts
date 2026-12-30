import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SCENE_HEIGHT } from "@/components/interactive-labs/v2/sceneLayout";

const css = readFileSync("components/interactive-labs/v2/controlRoom/ControlRoom.css", "utf8");
it("the Control Room sets the height of its picture on a phone through the setting that every renderer reads", () => {
  // It once looked for the renderer's class name. That name changed, and the picture then covered most of a phone.
  expect(SCENE_HEIGHT).toContain("var(--lab-stage,"); expect(css).not.toMatch(/\[class\*=/);
  expect([...css.matchAll(/--lab-stage: ([^;]+);/g)].map((one) => one[1])).toEqual(["min(78vw, 46vh)", "72vh"]);
});
it("its text follows the size that a pupil chose", () => { expect(css).not.toMatch(/font-size: [\d.]+px/); expect(css.match(/font-size: [\d.]+rem/g)!.length).toBeGreaterThan(10); });
