import { describe, expect, it } from "vitest";
import { drawnByProcessor, stallCounter } from "@/components/interactive-labs/v2/controlRoom/pace";

const after = (gaps: number[]) => { const stalled = stallCounter(); return gaps.map((gap) => stalled(gap)); };
describe("a computer that cannot draw the valley", () => {
  it("is known although quick pictures come between the slow ones, as measured without a graphics card", () => expect(after([1.3, 1.467, 1.35, 0.117, 2.733, 1.4, 1.4]).indexOf(true)).toBe(5));
  it("is known after four slow pictures in a row, and told once", () => expect(after([1.4, 1.3, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4])).toEqual([false, false, false, true, false, false, false, false]));
  it("is not a computer that prepared its first pictures, or a pupil who came back to the page", () => {
    expect(after([5.8, 2.7, 0.03, 0.03, 0.03, 0.03, 30, 0.02, 0.02, 0.9, 0.02]).some(Boolean)).toBe(false);
  });
  it("leaves a slow but usable picture to the slower rule", () => expect(after(Array(60).fill(0.3)).some(Boolean)).toBe(false));
});
describe("a computer without a graphics card", () => {
  const gl = (name: string, told = true) => ({ getExtension: () => (told ? { UNMASKED_RENDERER_WEBGL: 1 } : null), getParameter: (which: number) => (which === (told ? 1 : 0x1f01) ? name : null) }) as any;
  it.each(["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", "Mesa llvmpipe (LLVM 15.0)", "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)"])("is known by name: %s", (name) => { expect(drawnByProcessor(gl(name))).toBe(true); expect(drawnByProcessor(gl(name, false))).toBe(true); });
  it.each(["ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)", "Mali-G52", "Adreno (TM) 610", "Apple GPU", ""])("keeps 3D on %s", (name) => expect(drawnByProcessor(gl(name))).toBe(false));
});
