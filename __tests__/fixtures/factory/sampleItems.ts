/**
 * TEST-ONLY sample questions, built from numbers by code. They are plain made-up sums that exist so the factory's checks
 * have something to read. They are not lesson content, were not taken from any lesson, and are never delivered.
 */
import type { Authored } from "./contractCompletePackage";

const SIGNAL = "g4-fractions-numerator-denominator-reversal";
const probe = (representation?: string) => representation ? { misconceptionDetection: { signalId: SIGNAL, representation } } : {};
const level = (points: number, descriptor: string) => ({ points, descriptor });

export const sampleNumeric = (prompt: string, value: number, explanation: string, context: string | null = null, representation?: string): Authored => ({
  prompt, context, type: "NUMERIC", maxPoints: 1, explanation, key: { kind: "NUMERIC", key: { value, absoluteTolerance: 0, acceptedUnits: [], wrongUnitCredit: 0 } }, ...probe(representation) });

/** Find part/groups of a number of things. */
export const samplePart = (part: number, groups: number, whole: number, noun: string, context: string | null = null, representation?: string): Authored => {
  const each = whole / groups;
  if (!Number.isInteger(each)) throw new Error(`sample_part_not_whole:${whole}/${groups}`);
  return sampleNumeric(`Sample question: find ${part}/${groups} of ${whole} ${noun}. Show the equal groups.`, part * each,
    `${groups} equal groups: ${whole} ÷ ${groups} = ${each} in each group. ${part} × ${each} = ${part * each}.`, context, representation);
};
const shownSet = (total: number, marked: number, noun: string) => `${total} ${noun} in a row; ${marked} marked and ${total - marked} plain.`;
const why = (total: number, marked: number, noun: string) => `The total is ${total} ${noun}, so the denominator is ${total}. ${marked} are marked, so the numerator is ${marked}: ${marked}/${total}.`;

/** Name the marked fraction of a set, written by the pupil. */
export const sampleMarked = (total: number, marked: number, noun: string, representation?: string): Authored => ({
  prompt: `Sample question: there are ${total} ${noun} and ${marked} are marked. What fraction of the ${noun} are marked?`, context: shownSet(total, marked, noun),
  type: "SHORT_CONSTRUCTED", maxPoints: 1, explanation: why(total, marked, noun),
  key: { kind: "SHORT_CONSTRUCTED", acceptedAnswers: [`${marked}/${total}`], autoScore: "EXACT_NORMALIZED" }, ...probe(representation) });

/** The same, as a choice of four; `place` is where the right answer stands. */
export const sampleChoice = (total: number, marked: number, noun: string, place: number): Authored => {
  const plain = total - marked;
  const rows: [string, string][] = [[`${total}/${marked}`, `The two numbers are swapped: the total, ${total}, is the denominator.`],
    [`${marked}/${plain}`, `${plain} counts only the plain ${noun}. The denominator is the total, ${total}.`], [`${plain}/${total}`, `This names the plain ${noun}, not the marked ones.`]];
  rows.splice(place, 0, [`${marked}/${total}`, ""]);
  const id = (i: number) => `${noun[0]}${i + 1}`;
  return { prompt: `Sample question: choose the fraction of the ${noun} that are marked.`, context: shownSet(total, marked, noun), type: "SINGLE_SELECT", maxPoints: 1,
    explanation: why(total, marked, noun), options: rows.map(([text], i) => ({ optionId: id(i), text })), key: { kind: "SINGLE_SELECT", correctOptionId: id(place) },
    optionFeedback: rows.flatMap(([, text], i) => text ? [{ optionId: id(i), text }] : []) };
};

const rubric = (rubricId: string, criteria: { criterionId: string; title: string; levels: { points: number; descriptor: string }[] }[]) =>
  ({ kind: "RUBRIC" as const, rubric: { rubricId, rubricVersion: "1.0.0", criteria } });

/** A pupil's swapped fraction to judge and correct. */
export const sampleSwapped = (total: number, marked: number, noun: string): Authored => ({
  prompt: `Sample question: a set has ${total} ${noun} and ${marked} are marked. A made-up pupil writes ${total}/${marked}. Is that right? Write the correct fraction and explain what each number means.`,
  context: null, type: "WORKED_SOLUTION", demand: "ANALYZE", maxPoints: 4, explanation: why(total, marked, noun),
  modelAnswer: `No. The fraction is ${marked}/${total}. The denominator ${total} is the total in the set and the numerator ${marked} is the number selected. The pupil swapped the two numbers.`,
  key: rubric("sample-swapped", [
    { criterionId: "judgement", title: "Judges and corrects", levels: [level(0, "Agrees with the pupil, or writes no fraction."), level(1, `Disagrees without writing ${marked}/${total}, or writes it without judging.`), level(2, `Disagrees and writes ${marked}/${total}.`)] },
    { criterionId: "meaning", title: "Explains both numbers", levels: [level(0, "Explains neither number, or swaps their meanings."), level(1, "Explains one of the two numbers correctly."), level(2, "Explains the denominator as the total and the numerator as the number selected.")] }]),
  ...probe("WRITTEN_EXPLANATION") });

/** Equal boxes, some taken: the amount, the fraction and the reason. */
export const sampleBoxes = (whole: number, boxes: number, taken: number, noun: string): Authored => {
  const each = whole / boxes, amount = taken * each;
  return { prompt: `Sample question: ${whole} ${noun} are packed equally into ${boxes} boxes, and ${taken} boxes are taken away. How many ${noun} are taken away? What fraction of all the ${noun} is that? Explain how you know.`,
    context: null, type: "WORKED_SOLUTION", demand: "ANALYZE", maxPoints: 6, explanation: `${boxes} equal groups of ${each}; ${taken} groups are ${amount}, which is ${taken}/${boxes} of the ${noun}.`,
    modelAnswer: `${whole} ÷ ${boxes} = ${each} in each box. ${taken} × ${each} = ${amount}, so ${amount} ${noun} are taken away. The ${boxes} boxes are equal groups, so ${taken} boxes are ${taken}/${boxes} of the ${noun}.`,
    key: rubric("sample-boxes", [
      { criterionId: "method", title: "Uses equal groups", levels: [level(0, "Shows no equal groups."), level(1, "Shares into boxes, but the groups are unequal or the number in a box is wrong."), level(2, `Shows ${boxes} equal groups of ${each}.`)] },
      { criterionId: "answer", title: "Gives the amount and the fraction", levels: [level(0, "Gives neither correctly."), level(1, "Gives only one of the two correctly."), level(2, `Gives ${amount} and ${taken}/${boxes}.`)] },
      { criterionId: "justification", title: "Explains why", levels: [level(0, "Gives no reason."), level(1, "Describes the calculation only."), level(2, `Explains that the ${boxes} boxes are equal groups and ${taken} were taken.`)] }]) };
};

/** A three-digit product; the explanation is worked out from the place values. */
export const sampleProduct = (a: number, b: number): Authored => {
  const parts = [Math.floor(a / 100) * 100, Math.floor((a % 100) / 10) * 10, a % 10].filter((x) => x > 0);
  return sampleNumeric(`Sample question: find ${a} × ${b}.`, a * b, `${parts.map((x) => `${x} × ${b} = ${x * b}`).join(", ")}. ${parts.map((x) => x * b).join(" + ")} = ${a * b}.`);
};
/** A multiple-choice sum; the first option is right. */
export const sampleSelect = (prompt: string, options: string[], explanation: string): Authored => ({ prompt: `Sample question: ${prompt}`, type: "SINGLE_SELECT", maxPoints: 1, explanation,
  options: options.map((text, i) => ({ optionId: `o${i + 1}`, text })), key: { kind: "SINGLE_SELECT", correctOptionId: "o1" } });
/** A written sum with a claim to judge, marked on the calculation and the reason. */
export const sampleClaim = (a: number, b: number, claim: string, reason: string): Authored => ({
  prompt: `Sample question: a made-up pupil says that ${a} × ${b} ${claim}. Is the pupil right? Show your calculation and explain.`, type: "WORKED_SOLUTION", demand: "ANALYZE", maxPoints: 4,
  explanation: `${a} × ${b} = ${a * b}. ${reason}`, modelAnswer: `The pupil is not right. ${sampleProduct(a, b).explanation} ${reason}`,
  key: rubric("sample-claim", [
    { criterionId: "calculation", title: "Calculation", levels: [level(0, "Shows no correct product."), level(1, `Gives ${a * b} with part of the method missing.`), level(2, `Gives ${a * b} with a complete method.`)] },
    { criterionId: "reason", title: "Reason", levels: [level(0, "Gives no reason."), level(1, "Says the pupil is wrong without a reason."), level(2, "Says the pupil is wrong and explains why.")] }]) });
