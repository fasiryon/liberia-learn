// Any colour a school saves must stay readable in light and dark. No colour, or a bad value, gives our gold.
import { describe, expect, it } from "vitest";
import { contrast, LIBERIALEARN_GOLD, schoolColour, schoolPalette, SURFACES, themeStyle } from "@/lib/student/schoolTheme";

const SCHOOLS = [["our gold", LIBERIALEARN_GOLD], ["dark blue", "#1f3a6e"], ["pale yellow", "#fff6c2"], ["near black", "#0b0b0d"], ["white", "#ffffff"], ["black", "#000000"], ["mid grey", "#808080"], ["our page colour", "#f5f0e8"], ["red", "#d21f1f"], ["green", "#23c45f"], ["blue", "#1f5fa8"]] as const;

describe("a school's colour", () => {
  it("accepts only a six-digit colour", () => {
    expect(schoolColour("#1F5FA8")).toBe("#1f5fa8");
    for (const bad of [null, undefined, "", "red", "#fff", "#1f5fa8ff", "1f5fa8", "#1f5fa8;}body{display:none", "url(x)", 7, "#12345g", "#22c55e", "#10B981"]) expect(schoolColour(bad)).toBe(LIBERIALEARN_GOLD);
  });
  for (const mode of ["light", "dark"] as const) describe(mode, () => {
    it.each(SCHOOLS)("%s: words at least 4.5 to 1, shapes at least 3 to 1", (_name, colour) => {
      const p = schoolPalette(colour, mode), s = SURFACES[mode], pages = [s.bg, s.card, s.muted];
      expect(contrast(p.school, p.on)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.rail, p.railOn)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.rail, s.rail)).toBeGreaterThanOrEqual(3);
      for (const page of pages) {
        expect(contrast(p.mark, page)).toBeGreaterThanOrEqual(3);
        expect(contrast(p.text, page)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.school, page)).toBeGreaterThanOrEqual(1.35);
      }
      expect(contrast(p.text, p.soft)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.ink, p.soft)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.quiet, p.soft)).toBeGreaterThanOrEqual(4.5);
    });
    it("the page's own words are readable on every surface", () => {
      const s = SURFACES[mode];
      for (const page of [s.bg, s.card, s.muted]) for (const word of [s.ink, s.quiet, s.good, s.danger, s.warning]) expect(contrast(word, page)).toBeGreaterThanOrEqual(4.5);
    });
  });
  it("leaves a colour that already works as the school chose it", () => {
    expect(schoolPalette(LIBERIALEARN_GOLD, "light").school).toBe(LIBERIALEARN_GOLD);
    expect(schoolPalette("#1f5fa8", "light")).toMatchObject({ school: "#1f5fa8", on: "#ffffff" });
  });
  it("puts nothing but six-digit colours in the page style, whatever was saved", () => {
    for (const saved of ["#1F5FA8", "red;}*{display:none}", null]) {
      const style = themeStyle(saved as any);
      expect(Object.keys(style).length).toBeGreaterThan(10);
      for (const [name, value] of Object.entries(style)) { expect(name).toMatch(/^--st-[ld]-[a-z-]+$/); expect(value).toMatch(/^#[0-9a-f]{6}$/); }
    }
  });
});
