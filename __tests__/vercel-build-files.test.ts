import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { expect, it } from "vitest";

/**
 * Vercel builds without the files named in .vercelignore, and Next.js checks the types of every remaining file, scripts included.
 * GitHub's build has all files, so it cannot see an import that breaks only there.
 */
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1e8 }).split("\0").filter(Boolean);
const IMPORT = /(?:from\s*|import\s*\(?\s*|require\(\s*)["']((?:@\/|\.)[^"']+)["']/g;
const ENDINGS = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".json", "/index.ts", "/index.tsx"];

it("no file that Vercel builds imports a file that Vercel leaves out", () => {
  const files = new Set(git("ls-files", "-z")), leftOut = new Set(git("ls-files", "-z", "-c", "-i", "-X", ".vercelignore"));
  expect(leftOut.has("__tests__/vercel-build-files.test.ts")).toBe(true);
  expect(leftOut.has("app/layout.tsx")).toBe(false);
  const broken = [...files].filter((file) => !leftOut.has(file) && /\.(?:[mc]?[jt]s|[jt]sx)$/.test(file) && existsSync(file)).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(IMPORT)].flatMap(([, name]) => {
      const base = name.startsWith("@/") ? name.slice(2) : posix.join(posix.dirname(file), name);
      const target = [...ENDINGS.map((ending) => base + ending), base.replace(/\.js$/, ".ts")].find((path) => files.has(path));
      return target && leftOut.has(target) ? [`${file} -> ${target}`] : [];
    }));
  expect(broken).toEqual([]);
}, 60_000);
