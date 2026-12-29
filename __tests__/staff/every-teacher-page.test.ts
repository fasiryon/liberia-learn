// Every teacher page uses the approved design. A new page outside it fails here, and the list of old ones can only get shorter.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Pages that still have their old look (addresses under /teacher; "" is /teacher itself). Take a page out when it is moved. Never add one. */
const STILL_TO_MOVE = [
  "analytics/assessment/[contentId]", "brief", "capstone",
  "class/[id]/discussion", "class/[id]/retention", "class/[id]/review", "content-bundles/[bundleId]/preview", "create-lesson",
  "delivery-report", "differentiation", "exams/[examId]", "exams", "intelligence/[studentId]", "intelligence",
  "labs/sessions/[sessionId]", "lesson/[contentId]", "lesson/[contentId]/video",
  "placements/[placementId]", "placements", "profile", "rag",
  "skills", "standards", "textbooks/preview", "timetable", "training/[moduleId]",
  "training/completion-record", "training", "tutor-analytics", "video-analytics", "welcome",
];

const ROOT = "app/teacher";
const pages = (readdirSync(ROOT, { recursive: true }) as string[]).map((file) => file.replaceAll("\\", "/")).filter((file) => /(^|\/)page\.tsx$/.test(file));

/** The page, or a part it shows, stands on the shared page frame (class "home"). */
function usesDesign(file: string, depth = 0, seen = new Set<string>()): boolean {
  if (seen.has(file) || depth > 2 || !existsSync(file)) return false;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  if (/className=(?:"|\{`)home[ "`]/.test(source)) return true;
  return [...source.matchAll(/from "(\.{1,2}\/[^"]+|@\/(?:components|app)\/[^"]+)"/g)]
    .some(([, from]) => usesDesign(`${from.startsWith("@/") ? from.slice(2) : path.posix.join(path.posix.dirname(file), from)}.tsx`, depth + 1, seen));
}

/** An address that shows nothing itself and only opens another page. */
const onlyForwards = (file: string) => { const source = readFileSync(file, "utf8"); return /\bredirect\(/.test(source) && !/<\w/.test(source); };

describe("the design of the teacher pages", () => {
  it("is on every page, except the old ones that are named here", () => {
    const old = pages.filter((file) => !onlyForwards(`${ROOT}/${file}`) && !usesDesign(`${ROOT}/${file}`)).map((file) => file.replace(/\/?page\.tsx$/, ""));
    expect(old.sort()).toEqual([...STILL_TO_MOVE].sort());
  });
});
