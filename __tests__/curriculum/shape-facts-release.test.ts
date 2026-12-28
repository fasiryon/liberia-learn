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
