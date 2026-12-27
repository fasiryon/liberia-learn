/**
 * TEST-ONLY sample items for the AR1 obj4 order, keyed by the order's exact task ids, so the keyless mock factory can
 * produce AR1 artifacts and the GAM adapter can be proven end to end without a paid run. Built from numbers by
 * ./sampleItems; never delivered and never a substitute for the order's own generated content.
 */
import type { Authored } from "./contractCompletePackage";
import { sampleBoxes, samplePart, sampleSelect, sampleSwapped } from "./sampleItems";

export const AR1_AUTHORED: Record<string, Authored[]> = {
  "g4-frac-obj4-cw-identify": [samplePart(1, 4, 16, "counters", null, "COUNTERS_SET"), samplePart(2, 5, 25, "pegs"), samplePart(1, 2, 18, "tiles")],
  "g4-frac-obj4-cw-find": [samplePart(1, 3, 15, "cards"), samplePart(3, 4, 24, "discs")],
  "g4-frac-obj4-quiz-selected": [sampleSelect("which number is 1/4 of 32 pegs?", ["8", "4", "32", "28"], "32 ÷ 4 = 8 in each group."),
    sampleSelect("14 tiles are in 2 equal groups. Which fraction of the tiles is one group?", ["1/2", "2/1", "1/14", "2/14 of a group"], "There are 2 equal groups, so one group is 1/2.")],
  "g4-frac-obj4-quiz-produced": [samplePart(2, 3, 30, "bricks", null, "PICTURE_SET"), samplePart(1, 5, 35, "beads"), samplePart(3, 4, 28, "blocks")],
  "g4-frac-obj4-quiz-explain": [sampleSwapped(9, 4, "counters")],
  "g4-frac-obj4-hw-practice": [samplePart(1, 2, 22, "cards"), samplePart(1, 4, 36, "pegs"), samplePart(2, 5, 40, "tiles")],
  "g4-frac-obj4-retention-7d": [samplePart(1, 3, 21, "counters", null, "PICTURE_SET"), samplePart(3, 5, 45, "beads"), samplePart(1, 2, 26, "discs")],
  "g4-frac-obj4-transfer-new": [sampleBoxes(27, 3, 2, "bricks")],
  "g4-frac-obj4-extension-optional": [samplePart(5, 6, 42, "blocks")],
};
