import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import geography from "@/lib/learner-experience/geography/liberia-adm1-2021.json";
import { buildVisionMap, rings, VISION_START } from "@/lib/learner-experience/geography/visionMap";
import map from "@/components/public/liberiaVisionMap.data.json";

/** Reads the small file's own form: one absolute point, then steps from point to point. */
function read(path: string) {
  return path.split("z").filter(Boolean).map((part) => {
    const n = (part.match(/-?\d+/g) ?? []).map(Number), points = [[n[0], n[1]]];
    for (let i = 2; i < n.length; i += 2) { const last = points[points.length - 1]; points.push([last[0] + n[i], last[1] + n[i + 1]]); }
    return points;
  });
}
const area = (ring: readonly (readonly number[])[]) => Math.abs(ring.reduce((sum, [x, y], i) => { const [a, b] = ring[(i + 1) % ring.length]; return sum + x * b - a * y; }, 0)) / 2;
const verified = new Map(geography.counties.map((county) => [county.id, county]));

describe("the front page map of Liberia", () => {
  it("is the file its script makes, with all 15 counties once", () => {
    expect(map).toEqual(JSON.parse(JSON.stringify(buildVisionMap())));
    expect(map.counties.map((county) => county.id).sort()).toEqual(geography.counties.map((county) => county.id).sort());
    expect(new Set(map.counties.map((county) => county.id)).size).toBe(15);
  });

  it.each(map.counties.map((county) => [county.id, county] as const))("keeps the verified border of %s", (id, county) => {
    const real = rings(verified.get(id)!.path), drawn = read(county.path);
    expect(drawn).toHaveLength(real.length);
    real.forEach((ring, i) => {
      const kept = new Set(drawn[i].map(String)), rounded = new Set(ring.map(([x, y]) => String([Math.round(x), Math.round(y)])));
      expect([...rounded].filter((point) => !kept.has(point))).toEqual([]);
      expect([...kept].filter((point) => !rounded.has(point))).toEqual([]);
    });
    const size = (all: readonly (readonly (readonly number[])[])[]) => all.reduce((sum, ring) => sum + area(ring), 0);
    expect(Math.abs(size(drawn) / size(real) - 1)).toBeLessThan(0.01);
  });

  it("lights a county only from a neighbour that is already lit", () => {
    const step = new Map(map.counties.map((county) => [county.id, county.step]));
    expect(map.counties.filter((county) => county.step === 0).map((county) => county.id)).toEqual([VISION_START]);
    for (const county of map.counties.slice(1)) expect(Math.min(...verified.get(county.id)!.neighbours.map((id) => step.get(id)!))).toBe(county.step - 1);
  });

  it("stays small, and the front page never loads the full map", () => {
    const files = ["LiberiaVisionMap.tsx", "LiberiaVisionMap.css", "liberiaVisionMap.data.json"].map((name) => readFileSync(`components/public/${name}`));
    expect(files.reduce((sum, file) => sum + file.length, 0)).toBeLessThan(40_000);
    for (const name of ["LiberiaVisionMap.tsx", "FrontPage.tsx"]) expect(readFileSync(`components/public/${name}`, "utf8")).not.toMatch(/liberia-adm1|geography\/visionMap/);
  });

  it("refuses a path it does not know how to read", () => { for (const path of ["M1,2 C3,4 5,6 7,8Z", "M1,2 L3Z", ""]) expect(() => { if (!rings(path).length) throw new Error("empty"); }).toThrow(); });
});
