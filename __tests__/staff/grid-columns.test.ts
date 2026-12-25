// Tailwind 4 drops a column list written with commas, so the page silently stays in one column. Underscores work.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const pages = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? pages(join(dir, entry.name)) : entry.name.endsWith(".tsx") ? [join(dir, entry.name)] : []);

it("no page writes its columns in a way that is ignored", () => {
  const wrong = [...pages("app"), ...pages("components")].filter((file) => /grid-(?:cols|rows)-\[[^\]()]*,/.test(readFileSync(file, "utf8")));
  expect(wrong).toEqual([]);
});
