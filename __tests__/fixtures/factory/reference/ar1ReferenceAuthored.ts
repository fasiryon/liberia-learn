/**
 * AR1 SAMPLE ITEMS: one entry per task id of GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1, in the form each task asks for
 * (naming a fraction of a set, finding a fraction of a number, detection probes where the order puts them). Built from
 * numbers by ../sampleItems. FIXTURE: passing the checks proves the pipeline, not the factory's teaching.
 */
import type { Authored } from "../contractCompletePackage";
import { sampleBoxes, sampleChoice, sampleMarked, sampleNumeric, samplePart, sampleSwapped } from "../sampleItems";

export const AR1_REFERENCE_AUTHORED: Record<string, Authored[]> = {
  "g4-frac-obj4-cw-identify": [sampleMarked(7, 3, "counters", "COUNTERS_SET"), sampleMarked(8, 1, "cards"), sampleMarked(10, 9, "discs")],
  "g4-frac-obj4-cw-find": [samplePart(2, 3, 21, "tiles"), samplePart(2, 5, 20, "pegs")],
  "g4-frac-obj4-quiz-selected": [sampleChoice(9, 7, "pegs", 1), sampleChoice(11, 7, "bricks", 0)],
  "g4-frac-obj4-quiz-produced": [sampleMarked(13, 6, "tiles", "PICTURE_SET"), samplePart(3, 4, 20, "blocks"),
    samplePart(2, 3, 18, "sticks", "The picture shows 18 sticks in 3 equal groups of 6.")],
  "g4-frac-obj4-quiz-explain": [sampleSwapped(6, 5, "counters")],
  "g4-frac-obj4-hw-practice": [sampleMarked(6, 1, "buttons"), samplePart(1, 4, 28, "beads"), samplePart(2, 3, 24, "cards")],
  "g4-frac-obj4-retention-7d": [sampleMarked(13, 4, "blocks", "PICTURE_SET"), samplePart(2, 5, 30, "discs"), samplePart(1, 3, 27, "bricks")],
  "g4-frac-obj4-transfer-new": [sampleBoxes(30, 5, 3, "tiles")],
  "g4-frac-obj4-extension-optional": [sampleNumeric("Sample question: 1/5 of a pile of beads is 7 beads. How many beads are in the whole pile?", 35, "One of 5 equal groups is 7, so 5 × 7 = 35.")],
};
