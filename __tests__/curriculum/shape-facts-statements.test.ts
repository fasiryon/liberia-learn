/**
 * What a text SAYS about a trapezoid, not which words stand in it: "no right angles" is no right angle, and "both legs are
 * unknown" gives no lengths. Two trapezoids with bases 6 and 10 and a base angle of 60 degrees can have different heights, so
 * without equal legs or a right angle the question has no single answer. Atlas and T2 found the first of these on 17499d04.
 */
import { describe, expect, it } from "vitest";
import { shapeFaultsInText } from "@/lib/curriculum/mutations/shapeFacts";

const ask = (statement: string) => shapeFaultsInText(`A trapezoid has bases 6 cm and 10 cm. ${statement} Find the area and perimeter.`).map((one) => one.code);
/** Two things stay open, or the statement is a denial, a doubt, a limit or a remark about something else. */
const OPEN = [
  "It has no right angles. One base angle is 60 degrees.",
  "It is not right-angled. One base angle is 60 degrees.",
  "It is not a right trapezoid. One base angle is 60 degrees.",
  "Both legs are unknown. One base angle is 60 degrees.",
  "The legs are not equal. One base angle is 60 degrees.",
  "It is not isosceles. One base angle is 60 degrees.",
  "It is neither isosceles nor right-angled. One base angle is 60 degrees.",
  "The legs are unequal. One base angle is 60 degrees.",
  "Each leg is longer than 3 cm. One base angle is 60 degrees.",
  "Both legs are longer than 3 cm. One base angle is 60 degrees.",
  "Both base angles are acute. One base angle is 60 degrees.",
  "The diagonals meet at a right angle. One base angle is 60 degrees.",
  "No angle is 90 degrees. One base angle is 60 degrees.",
  "All base angles are less than 90 degrees. One base angle is 60 degrees.",
  "The legs have different lengths. One base angle is 60 degrees.",
  "The sum of the legs is equal to 12 cm. One base angle is 60 degrees.",
  "It does not have equal legs. One base angle is 60 degrees.",
  "It is not known whether the legs are equal. One base angle is 60 degrees.",
  "It has no right angles, equal legs or equal angles. One base angle is 60 degrees.",
  "It doesn't have a right angle. One base angle is 60 degrees.",
  "The legs are divided into equal parts. One base angle is 60 degrees.",
  "One slanted side is unknown. The other slanted side is 5 cm.",
  "It is isosceles. Each base angle is less than 60 degrees.",
  "It is not, however, isosceles. One base angle is 60 degrees.",
  "Both legs are drawn in blue. One base angle is 60 degrees.",
  "It is unknown whether it has a right angle. One base angle is 60 degrees.",
  "The legs are not equal. One leg is 5 cm.",
  "It is a non-isosceles trapezoid. One base angle is 60 degrees.",
  "It isn’t isosceles. One base angle is 60 degrees.",
  "The bases are equal in color. One base angle is 60 degrees.",
  "Is it right-angled? One base angle is 60 degrees.",
  "It might be isosceles. One base angle is 60 degrees.",
  "The legs together are equal to 12 cm. One base angle is 60 degrees.",
  "It is turned 90 degrees. One base angle is 60 degrees.",
  "None of its angles is a right angle. One base angle is 60 degrees.",
  "There isn't a right angle in it. One base angle is 60 degrees.",
  "Neither leg is perpendicular to the bases, so there is no right angle. One base angle is 60 degrees.",
  "No leg is equal to the other. One base angle is 60 degrees.",
  "One leg is longer than the other. One base angle is 60 degrees.",
  "The left leg is 5 cm. The right leg is unknown.",
  "Both legs need to be found. One base angle is 60 degrees.",
  "Both of the legs are missing. One base angle is 60 degrees.",
  "The legs are not necessarily equal. One base angle is 60 degrees.",
  "We cannot say that the legs are equal. One base angle is 60 degrees.",
  "It is false that it is isosceles. One base angle is 60 degrees.",
  "Isosceles trapezoids have equal legs, but this one does not. One base angle is 60 degrees.",
  "Each leg has a different length. One base angle is 60 degrees.",
  "The legs are never equal here. One base angle is 60 degrees.",
  "It is almost isosceles. One base angle is 60 degrees.",
  "It is nearly right-angled. One base angle is 60 degrees.",
  "Its angles are not right angles. One base angle is 60 degrees.",
  "The trapezoid is scalene. One base angle is 60 degrees.",
  "Both legs are shorter than 9 cm. One base angle is 60 degrees.",
  "Only one leg is known. It is 5 cm.",
  "It is isosceles.",
  "It has a right angle.",
  "Two angles are acute. One base angle is 60 degrees.",
  "Each base angle is smaller than 90 degrees. One base angle is 60 degrees.",
  "The two legs are not each 5 cm. One base angle is 60 degrees.",
  "The base angles are different. One base angle is 60 degrees.",
  "The angle between the diagonals is 90 degrees. One base angle is 60 degrees.",
  "All angles add up to 360 degrees. One base angle is 60 degrees.",
  "Both legs are 5 cm or longer. One base angle is 60 degrees.",
  "The legs are about equal. One base angle is 60 degrees.",
  "The legs do not have the same length. One base angle is 60 degrees.",
  "It is isosceles. No base angle is 60 degrees.",
  "If it were isosceles, the legs would be equal. One base angle is 60 degrees.",
  "A student asks if the legs are equal. One base angle is 60 degrees.",
  "The perimeter of a different isosceles trapezoid is 30 cm. One base angle is 60 degrees.",
];
/** One shape only: the pupil can work both out. */
const SETTLED = [
  "It is isosceles. One base angle is 60 degrees.",
  "The legs are equal. One base angle is 60 degrees.",
  "It has equal legs. One base angle is 60 degrees.",
  "Both legs are 5 cm.",
  "Each leg is 5 cm.",
  "The legs are 5 cm each.",
  "The legs each measure 5 cm.",
  "The slanted sides are both 5 cm.",
  "The two legs are each 5 cm long.",
  "The legs have the same length. One base angle is 60 degrees.",
  "The base angles are equal. One base angle is 60 degrees.",
  "Both base angles are 60 degrees.",
  "Each base angle is 60 degrees.",
  "It has a right angle. One base angle is 60 degrees.",
  "It is right-angled. One base angle is 60 degrees.",
  "It has two right angles. One base angle is 60 degrees.",
  "One angle is 90 degrees. One base angle is 60 degrees.",
  "The non-parallel sides are equal. One base angle is 60 degrees.",
  "The base angles are 50 degrees and 60 degrees.",
  "The non-parallel sides are congruent. One base angle is 60 degrees.",
  "The legs are 5 cm and 5 cm.",
  "It is isosceles. The height is 4 cm.",
  "The left leg is 5 cm. The right leg is 5 cm.",
  "Its two legs are equal in length. One base angle is 60 degrees.",
  "Both of the legs are 5 cm long.",
  "It has a right angle and a base angle of 60°.",
  "The two base angles are both 60°.",
  "The left leg is 5 cm and the right leg is 5 cm.",
  "It is isosceles and its height is 4 cm.",
  "Its legs are equal and each base angle is 60 degrees.",
  "The slanted sides are equal, and one base angle is 60 degrees.",
  "The legs measure 5 cm each.",
  "The legs are both 5 cm long.",
];
/** Right, but not in a listed form: back to the editor, who can say it in short sentences. Never a claim that the text is wrong. */
const SENT_BACK = [
  "The legs, which are equal, are drawn in blue. One base angle is 60 degrees.",
  "It is not isosceles. It has a right angle. One base angle is 60 degrees.",
  "It is not right-angled, but its legs are equal. One base angle is 60 degrees.",
  "The legs are equal. The bases are not equal. One base angle is 60 degrees.",
  "It has no right angles and the legs are equal. One base angle is 60 degrees.",
  "It is isosceles, so its legs are equal. One base angle is 60 degrees.",
  "It has two right angles, one at each end of the left side. One base angle is 60 degrees.",
  "It is symmetrical and isosceles. One base angle is 60 degrees.",
  "It is a right-angled trapezoid with a 60 degree angle.",
  "Its angles are 60°, 60°, 120° and 120°. It is isosceles.",
];
const WHOLE_SENT_BACK = [
  "An isosceles trapezoid with no right angles has bases 6 cm and 10 cm. One base angle is 60 degrees. Find the area and perimeter.",
  "Without a calculator, find the area and perimeter of an isosceles trapezoid with bases 6 cm and 10 cm and a base angle of 60 degrees.",
  "Find the area and perimeter of a trapezoid with bases 6 cm and 10 cm if it is isosceles and one base angle is 60 degrees.",
];
/** Atlas and T2 on 4ce0ce94, and more of the same kind: numbers that are near the right words and give nothing. */
const NUMBERS_NOT_GIVEN = [
  "Its base angles are between 45 and 60 degrees.",
  "Its base angles are not 45 and 60 degrees.",
  "Its base angles are at least 45 and 60 degrees.",
  "Its base angles are 45 or 60 degrees.",
  "Its base angles could be 45 and 60 degrees.",
  "Its base angles are about 45 and 60 degrees.",
  "Are its base angles 45 and 60 degrees?",
  "If its base angles are 45 and 60 degrees, it leans.",
  "Its base angles are 45 and 60 degrees in the drawing only.",
  "Ben hopes that its base angles are 45 and 60 degrees.",
  "Its base angles are 60 and 120 degrees.",
  "The legs are equal in the drawing only. One base angle is 60 degrees.",
  "Its legs are equal. That is not true. One base angle is 60 degrees.",
  "Each leg is 5 cm or longer. One base angle is 60 degrees.",
  "The legs are 5 cm and 6 cm or longer.",
  "If the legs are 5 cm and 5 cm, it is symmetrical.",
  "The legs could be 5 cm and 5 cm.",
  "Perhaps the left leg is 5 cm. The right leg is 5 cm.",
  "It is isosceles or right-angled. One base angle is 60 degrees.",
  "It is isosceles. One base angle is 60 degrees or more.",
  "It is isosceles. One outside angle is 60 degrees.",
];
/** Given measures that no one trapezoid with bases 6 cm and 10 cm has. */
const DOES_NOT_FIT = [
  "Both legs are 5 cm. One base angle is 60 degrees.",
  "The legs are 5 cm and 5 cm. The base angles are 60 degrees and 60 degrees.",
  "Its base angles are 0 and 60 degrees.",
  "Its base angles are 45 and 180 degrees.",
  "Its base angles are 45 and 60 degrees. The height is 4 cm.",
  "It is isosceles. The height is 4 cm. One base angle is 45 degrees.",
  "It is isosceles. It has a right angle.",
  "It has a right angle. The legs are 5 cm and 5 cm.",
  "It is isosceles. The legs are 3 cm and 4 cm.",
  "Each leg is 1 cm.",
  "It is isosceles. The height is 4 cm. The perimeter is 40 cm.",
];
const FITS = [
  "Its base angles are 45 and 60 degrees.",
  "The angles at the ends of the longer base are 45 and 60 degrees.",
  "The angles at the two ends of the shorter base are 135 and 120 degrees.",
  "Its base angles are 45 and 60 degrees. The height is 2.54 cm.",
  "Both legs are 4 cm. One base angle is 60 degrees.",
  "Both legs are 4 cm. One base angle is 120 degrees.",
  "It has a right angle. The legs are 3 cm and 5 cm.",
  "It has a right angle. The height is 3 cm. One leg is 5 cm.",
  "It is isosceles. The perimeter is 24 cm.",
  "It is isosceles. The area is 24 square cm.",
];
const WHOLE = [
  "An isosceles trapezoid has a shorter base of 6 cm, a longer base of 10 cm and a height of 4 cm. Find the area and perimeter.",
];
describe("a trapezoid question is judged by what its text states", () => {
  it.each(OPEN)("refuses: %s", (statement) => expect(ask(statement)).toContain("trapezoid_side_missing"));
  it.each(SETTLED)("accepts: %s", (statement) => expect(ask(statement)).toEqual([]));
  it.each(SENT_BACK)("sends back: %s", (statement) => expect(ask(statement)).toEqual(["trapezoid_height_missing", "trapezoid_side_missing"]));
  it.each(WHOLE_SENT_BACK)("sends back: %s", (text) => expect(shapeFaultsInText(text).map((one) => one.code)).toEqual(["trapezoid_height_missing", "trapezoid_side_missing"]));
  it.each(NUMBERS_NOT_GIVEN)("reads no measure in: %s", (statement) => expect(ask(statement)).toEqual(expect.arrayContaining(["trapezoid_height_missing", "trapezoid_side_missing"])));
  it.each(DOES_NOT_FIT)("finds that it does not fit: %s", (statement) => expect(ask(statement)).toContain("trapezoid_cannot_exist"));
  it.each(FITS)("accepts: %s", (statement) => expect(ask(statement)).toEqual([]));
  it.each(WHOLE)("accepts: %s", (text) => expect(shapeFaultsInText(text)).toEqual([]));
});
