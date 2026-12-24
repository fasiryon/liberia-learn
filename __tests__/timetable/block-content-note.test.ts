// Owner 12-15: no 45-minute lesson stretched into a 90-minute block; an empty block says so honestly.
import { describe, expect, it } from "vitest";
import { BLOCK_CONTENT_GAP_NOTE, blockContentNote } from "@/lib/timetable/blockContentNote";
import { timetableRows } from "@/scripts/e2e/demo-world-timetable";

describe("blockContentNote", () => {
  it("labels an empty 90-minute block", () => expect(blockContentNote("08:00", "09:30", false)).toBe(BLOCK_CONTENT_GAP_NOTE));
  it("never labels a block that has content, a 45-minute period, or unknown times", () => {
    expect(blockContentNote("08:00", "09:30", true)).toBeNull();
    expect(blockContentNote("08:20", "09:05", false)).toBeNull();
    expect(blockContentNote(null, "09:30", false)).toBeNull();
    expect(blockContentNote("bad", "09:30", false)).toBeNull();
  });
  it("demo world: every School B block row is labelled; no School A period is", () => {
    for (const grade of [4, 9] as const) {
      expect(timetableRows("b", grade, "BLOCK_90").every((r) => blockContentNote(r.startTime, r.endTime, false) === BLOCK_CONTENT_GAP_NOTE)).toBe(true);
      expect(timetableRows("a", grade, "TRADITIONAL_45").every((r) => blockContentNote(r.startTime, r.endTime, false) === null)).toBe(true);
    }
  });
});
