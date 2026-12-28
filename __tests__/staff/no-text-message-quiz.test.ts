import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);

describe("quizzes by text message are hidden for the pilot", () => {
  it("opens the assignments from an old link", async () => {
    const { default: Page } = await import("@/app/teacher/assignments/[id]/page");
    Page();
    expect(redirect).toHaveBeenCalledWith("/teacher/assignments");
  });

  it("no teacher page offers one", () => {
    const pages = ["app/teacher", "components/teacher", "components/staff", "lib/staff"].flatMap(files);
    expect(pages.length).toBeGreaterThan(50);
    expect(pages.filter((file) => /sms-send|sms-status|sms quiz/i.test(readFileSync(file, "utf8")))).toEqual([]);
  });
});
