import { describe, expect, it } from "vitest";
import { assertShapesHold, shapeFaultsInText } from "@/lib/curriculum/mutations/shapeFacts";

/**
 * A search with a fixed seed. Every trapezoid is built first, so its true measures are known without asking the checker.
 * Then one measure is made wrong, or written in another unit. What the checker lets through is a gap.
 */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** Right triangles in whole numbers: every measure of a shape made from them is exact. */
const LEGS = [[3, 4, 5], [4, 3, 5], [6, 8, 10], [8, 6, 10], [5, 12, 13], [12, 5, 13], [8, 15, 17], [12, 9, 15], [4, 0, 4], [6, 0, 6], [12, 0, 12]] as const;
type Shape = { p: number; q: number; h: number; l: number; r: number; perimeter: number; area: number };
type Key = "h" | "l" | "r" | "perimeter" | "area";
const NAME: Record<Key, string> = { h: "Its height is", l: "One leg is", r: "The other leg is", perimeter: "Its perimeter is", area: "Its area is" };
/** `level`: equal parallel sides, where both slanted sides lean the same way. */
function build(rnd: () => number, level: boolean): Shape {
  const pick = () => LEGS[Math.floor(rnd() * LEGS.length)], [h, x, l] = pick(), p = 2 + Math.floor(rnd() * 12);
  let other = pick(); while (other[0] !== h || (!level && x + other[1] === 0)) other = pick();
  const [y, r] = level ? [-x, l] : [other[1], other[2]], q = p + x + y;
  return { p, q, h, l, r, perimeter: p + q + l + r, area: (p + q) * h / 2 };
}
const ways = (rnd: () => number, level: boolean) => { let shape = build(rnd, level); while (!level && shape.p === shape.q) shape = build(rnd, level); return shape; };
const unit = (key: string, name = "cm") => key === "area" ? `square ${name}` : name;
const say = (shape: Shape, keys: readonly Key[], ask: string, odd?: Key, name = "mm") => `A trapezoid has bases ${shape.p} cm and ${shape.q} cm. ${keys.map((key) => `${NAME[key]} ${shape[key]} ${unit(key, key === odd ? name : "cm")}.`).join(" ")} ${ask}`;
const ASK = ["Find the area.", "Find the perimeter.", "Find the area and perimeter."];
const chosen = (rnd: () => number) => (["h", "l", "r", "perimeter", "area"] as Key[]).filter((key, at) => at === 0 || rnd() < 0.55).filter((key, _, all) => key !== "r" || all.includes("l"));
/** True only when the numbers cannot belong to one shape, by rules that hold for every trapezoid. */
function impossible(s: Shape, keys: readonly Key[]): boolean {
  const has = (key: Key) => keys.includes(key), gap = Math.abs(s.p - s.q), legs = [has("l") ? s.l : 0, has("r") ? s.r : 0].filter(Boolean);
  return legs.some((leg) => leg < s.h * 0.95) || (has("area") && Math.abs(s.area - (s.p + s.q) * s.h / 2) > s.area * 0.1)
    || (has("perimeter") && (s.perimeter < (s.p + s.q + 2 * s.h) * 0.95 || (legs.length === 2 && Math.abs(s.perimeter - s.p - s.q - s.l - s.r) > 1)))
    || (legs.length === 2 && Math.abs(s.l - s.r) > gap + 1) || (gap === 0 && has("perimeter") && legs.length > 0 && Math.abs(s.perimeter - 2 * s.p - 2 * legs[0]) > 1);
}
const refused = (text: string) => {
  const found = shapeFaultsInText(text).length > 0;
  let stopped = false; try { assertShapesHold({ payload: { scenes: [{ blocks: [{ prompt: text }] }] } }); } catch { stopped = true; }
  // Approval and release both go through assertShapesHold, so the two answers may never differ.
  expect(stopped, text).toBe(found);
  return found;
};

describe("a search for trapezoids that pass although they cannot exist", () => {
  for (const level of [false, true]) it(`finds none with ${level ? "equal" : "unequal"} bases, and refuses no true shape`, () => {
    const rnd = random(level ? 11 : 7), missed: string[] = [], wrongly: string[] = []; let tried = 0;
    for (let i = 0; i < 2500; i++) {
      const shape = ways(rnd, level), keys = chosen(rnd), at = Math.floor(rnd() * 3), needsLegs = at > 0 && !(keys.includes("l") && keys.includes("r"));
      if (!needsLegs && refused(say(shape, keys, ASK[at]))) wrongly.push(say(shape, keys, ASK[at]));
      const key = keys[Math.floor(rnd() * keys.length)], bad = { ...shape, [key]: Math.max(1, Math.round(shape[key] * (rnd() < 0.5 ? 0.3 : 3))) };
      if (!impossible(bad, keys)) continue;
      tried++; if (!refused(say(bad, keys, ASK[at]))) missed.push(say(bad, keys, ASK[at]));
    }
    expect(tried).toBeGreaterThan(1000);
    expect(missed).toEqual([]);
    expect(wrongly).toEqual([]);
  });

  it("never passes a question whose measures are in different units, right or wrong", () => {
    const rnd = random(23), missed: string[] = []; let tried = 0;
    for (let i = 0; i < 1500; i++) {
      const shape = ways(rnd, rnd() < 0.3), keys = chosen(rnd), text = say(shape, keys, ASK[Math.floor(rnd() * 3)], keys[Math.floor(rnd() * keys.length)], ["mm", "m", "km", "feet"][Math.floor(rnd() * 4)]);
      tried++; if (!refused(text)) missed.push(text);
    }
    expect(tried).toBe(1500);
    expect(missed).toEqual([]);
  });

  it("reads four sides without names, with and without the parallel ones", () => {
    const rnd = random(31), missed: string[] = [], wrongly: string[] = [];
    for (let i = 0; i < 600; i++) {
      const s = ways(rnd, false), list = `A trapezoid has sides ${s.p} cm, ${s.l} cm, ${s.q} cm, and ${s.r} cm.`, named = rnd() < 0.5 ? ` The parallel sides are ${s.p} cm and ${s.q} cm.` : "";
      if (refused(`${list}${named} Its perimeter is ${s.perimeter} cm. Find the perimeter.`)) wrongly.push(`${list}${named} ${s.perimeter}`);
      for (const wrong of [`Its perimeter is ${s.perimeter * 3} cm.`, `Its perimeter is ${s.perimeter} m.`, `Its area is ${s.area * 90} square cm.`]) if (!refused(`${list}${named} ${wrong} Find the perimeter.`)) missed.push(`${list}${named} ${wrong}`);
    }
    expect(missed).toEqual([]);
    expect(wrongly).toEqual([]);
  });
});

describe("the cases of the review, one by one", () => {
  const T = "A trapezoid has bases 6 cm and 10 cm.", E = "A trapezoid has bases 6 cm and 6 cm. Its height is 3 cm.", codes = (text: string) => shapeFaultsInText(text).map((fault) => fault.code);
  it.each([[`${T} Its height is 3 cm. One leg is 1 mm. Find the area.`, "trapezoid_units_differ"], [`${T} Its height is 50 m. Find the area.`, "trapezoid_units_differ"], [`${T} Its height is 3 cm. Its area is 24 square m. Find the area.`, "trapezoid_units_differ"],
    [`${E} Its perimeter is 13 cm. Find the area.`, "trapezoid_cannot_exist"], [`${E} Both legs are 5 cm. Its perimeter is 40 cm. Find the area.`, "trapezoid_cannot_exist"],
    [`${E} One leg is 5 cm. The other leg is 7 cm. Find the area.`, "trapezoid_cannot_exist"], [`${E} The base angles are 60° and 70°. Find the area.`, "trapezoid_cannot_exist"], [`${E} One angle is 60 degrees. Its perimeter is 40 cm. Find the area.`, "trapezoid_cannot_exist"],
    [`The farmer is happy. ${T} Its height is 3 cm. Its perimeter is 17 cm. Find the area.`, "trapezoid_cannot_exist"],
    [`${T} Its height is 3 cm. Its area is double that of a square with side 1 cm. Find the area.`, "trapezoid_height_missing"],
    ["A triangle has sides 3 cm, 4 cm and 5 m. Find the perimeter.", "triangle_cannot_exist"], ["A rhombus has side 5 cm. Its diagonals are 8 m and 6 m. Find the area.", "rhombus_cannot_exist"]])("%s", (text, code) => { expect(codes(text)).toContain(code); expect(refused(text)).toBe(true); });
  it.each([`${T} Its height is 3 cm. Find the area.`, `${E} Find the area.`, `${E} Both legs are 5 cm. Its perimeter is 22 cm. Find the area.`, `${E} One angle is 60 degrees. Find the area.`, `The farmer is happy. ${T} Its height is 3 cm. Find the area.`,
    `${T} Its height is 3 cm. A square has a side of 1 cm. Find the area of the trapezoid.`, "A trapezoid has bases 6 and 10 cm. Its height is 3 cm. Find the area.", "A triangle has sides 3 cm, 4 cm and 50 mm. Find the perimeter.", "A rhombus has side 5 cm. Its diagonals are 80 mm and 60 mm. Find the area."])("still accepts: %s", (text) => { expect(refused(text)).toBe(false); });
});
