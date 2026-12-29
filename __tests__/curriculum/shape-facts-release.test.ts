// A Ministry release opens many lessons at once: one with an impossible shape stops it before anything changes.
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { updateCurriculumReleaseProjectionMany as release } from "@/lib/curriculum/mutations/repository";
const lesson = (height: number) => ({ payload: { text: `A triangle has a base of 10 m, a height of ${height} m, and sides of 6 m, 8 m and 10 m.` } });
const store = (rows: unknown[]) => ({ curriculumContent: { findMany: vi.fn(async () => rows), updateMany: vi.fn(async () => ({ count: rows.length })) } });
const where = { contentId: { in: ["a", "b"] } };
describe("a release of a curriculum version", () => {
  it("stops when one lesson has an impossible triangle", async () => {
    const tx = store([lesson(4.8), lesson(6)]);
    await expect(release(tx as any, where, { versionId: "v", status: "published" })).rejects.toMatchObject({ status: 422, code: "lesson_shape_faults" });
    expect(tx.curriculumContent.updateMany).not.toHaveBeenCalled();
  });
  it("goes ahead when every lesson is right", async () => {
    const tx = store([lesson(4.8)]); expect(await release(tx as any, where, { versionId: "v", status: "published" })).toEqual({ count: 1 });
  });
  it("still lets a faulty lesson be archived", async () => {
    const tx = store([lesson(6)]); expect(await release(tx as any, where, { versionId: "v", status: "archived" })).toEqual({ count: 1 });
    expect(tx.curriculumContent.findMany).not.toHaveBeenCalled();
  });
});
const IN_WORDS = [
  ["a height to find from a given area", "A trapezoid has parallel sides 6 cm and 10 cm. Its area is 32 square cm. Find the height.", true],
  ["a perimeter that cannot be found", "A trapezoid has bases 6 cm and 10 cm and height 4 cm. Find the area and perimeter.", false],
  ["a second triangle that cannot exist", "A triangle has sides 3 cm, 4 cm and 5 cm. A second triangle has sides 1 cm, 2 cm and 4 cm.", false],
  ["rulers that are not sides of the trapezoid", "A trapezoid has bases 6 cm and 10 cm. A pupil has a 15 cm ruler and a 20 cm ruler. Find the area and perimeter.", false],
  ["two legs that cannot meet the bases", "A trapezoid has bases 6 cm and 10 cm and legs 3 cm and 9 cm. Find the area.", false],
  ["legs shorter than the height", "A trapezoid has bases 6 cm and 10 cm, legs of 3 cm each and a height of 5 cm. Find the area.", false],
  ["bases and legs that close", "A trapezoid has bases 6 cm and 10 cm and legs 5 cm and 5 cm. Find the area.", true],
  ["one base angle, which leaves the area and perimeter open", "A trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["one angle, which leaves the area open", "A trapezoid has bases 6 cm and 10 cm. An angle measures 60 degrees. Find the area.", false],
  ["a denied right angle", "A trapezoid has bases 6 cm and 10 cm. It has no right angles. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["two legs without lengths", "A trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Both legs are unknown. Find the area and perimeter.", false],
  ["a range of base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are between 45 and 60 degrees. Find the area and perimeter.", false],
  ["denied base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are not 45 and 60 degrees. Find the area and perimeter.", false],
  ["legs that do not fit the base angle", "A trapezoid has bases 6 cm and 10 cm. Both legs are 5 cm. One base angle is 60 degrees. Find the area and perimeter.", false],
  ["two base angles", "A trapezoid has bases 6 cm and 10 cm. Its base angles are 45 and 60 degrees. Find the area and perimeter.", true],
  ["a height and an area that do not fit", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. Its area is 50 square cm. Find the area.", false],
  ["a height and a perimeter that do not fit", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. Its perimeter is 8 cm. Find the area.", false],
  ["an angle in words we do not read", "A trapezoid has bases 6 cm and 10 cm. Its legs are 5 cm and 5 cm. One base angle is about 60 degrees. Find the area.", false],
  ["the words of a school book", "The parallel sides of a trapezoid are 6 cm and 10 cm. The height of the trapezoid is 4 cm. What is the area?", true],
  ["a measure in a sentence we do not read", "A trapezoid has bases 6 cm and 10 cm. Its height is 3 cm. It covers 50 square cm. Find the area.", false],
  ["two heights offered", "A trapezoid has bases 6 cm and 10 cm. The height is 4 or 5 cm. Find the area.", false],
  ["the height of another thing", "A trapezoid has bases 6 cm and 10 cm. The height of the box is 4 cm. Find the area.", false],
  ["a plain height", "A trapezoid has bases 6 cm and 10 cm. The height is 4 cm. Find the area.", true],
  ["an isosceles trapezoid with one base angle", "An isosceles trapezoid has bases 6 cm and 10 cm. One base angle is 60 degrees. Find the area and perimeter.", true],
] as const;
it.each(IN_WORDS)("%s: a release decides on its own merits", async (_name, text, right) => {
  const tx = store([lesson(4.8), { payload: { text } }]), done = release(tx as any, where, { versionId: "v", status: "published" });
  if (right) expect(await done).toEqual({ count: 2 });
  else { await expect(done).rejects.toMatchObject({ status: 422, code: "lesson_shape_faults" }); expect(tx.curriculumContent.updateMany).not.toHaveBeenCalled(); }
});
