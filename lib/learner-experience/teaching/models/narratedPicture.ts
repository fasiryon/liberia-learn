/**
 * NARRATED_PICTURE (teaching-blocks/1.4.0): one idea, watched and heard in under a minute.
 *
 * An author chooses a picture and its numbers. The spoken sentences, what is drawn, and the question are all computed
 * from those numbers here, so the voice can never say something the picture does not show and no answer is authored.
 *
 * A picture explains; a lab is where the learner changes things and finds out. PICTURE_TOPICS keeps the two apart.
 */
import { z } from "zod";
import { compare, fractionTex, gcd, type Fraction } from "./fractions";
import type { LabId } from "@/lib/labs/types";

const whole = (min: number, max: number) => z.number().int().min(min).max(max);
const properFraction = z.strictObject({ numerator: whole(1, 11), denominator: whole(2, 12) });
/** Most equal pieces a bar can be cut into and still be seen on a phone. */
export const MAX_PIECES = 24;
export const MAX_BALANCE_UNITS = 24;

export const PICTURE_SCHEMA = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("COMPARE_FRACTIONS"), left: properFraction, right: properFraction }),
  /** boxes × x + extra = total, drawn on a balance. */
  z.strictObject({ kind: z.literal("SOLVE_ON_A_BALANCE"), boxes: whole(2, 3), extra: whole(1, 8), total: whole(4, MAX_BALANCE_UNITS) }),
  z.strictObject({ kind: z.literal("PHOTOSYNTHESIS") }),
  z.strictObject({ kind: z.literal("ATOMS_REARRANGE") }),
]);
export type Picture = z.infer<typeof PICTURE_SCHEMA>;
export type PictureKind = Picture["kind"];
export type PictureOf<K extends PictureKind> = Extract<Picture, { kind: K }>;

/** What each picture explains, where it fits, and what its lab lets the learner find out instead. */
export const PICTURE_TOPICS: Readonly<Record<PictureKind, Readonly<{
  title: string; explains: string; subject: "MATHEMATICS" | "SCIENCE"; grades: readonly [number, number];
  note?: string; lab: Readonly<{ id: LabId; explores: string }> | null;
}>>> = Object.freeze({
  COMPARE_FRACTIONS: { title: "Which fraction is greater?", explains: "Equal pieces let us compare two fractions.", subject: "MATHEMATICS", grades: [4, 8], lab: null },
  SOLVE_ON_A_BALANCE: { title: "Solve it on a balance", explains: "Doing the same to both sides keeps an equation true.", subject: "MATHEMATICS", grades: [6, 9], lab: null },
  PHOTOSYNTHESIS: { title: "How a leaf makes food", explains: "What goes into a leaf, and what comes out.", subject: "SCIENCE", grades: [4, 10], note: "This picture is a model. The parts are not drawn to scale.", lab: null },
  ATOMS_REARRANGE: { title: "Where do the atoms go?", explains: "In a reaction atoms join in a new way, and none are lost.", subject: "SCIENCE", grades: [7, 10], note: "This picture is a model. Atoms are far too small to see, and they do not have these colours.",
    lab: { id: "chemical-reaction", explores: "change the temperature, the catalyst and the amounts" } },
});

export type PictureStep = Readonly<{ say: string; tex?: string; text?: string }>;
export type PictureQuestion = Readonly<{ prompt: string; options: readonly Readonly<{ text: string; correct: boolean; feedback: string }>[] }>;

// ── Words for numbers, so every voice reads them the same way ────────────────────────────────
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
export const numberWord = (n: number): string => (n <= 20 ? ONES[n] : `twenty-${ONES[n - 20]}`);
const PART: Readonly<Record<number, string>> = { 2: "half", 3: "third", 4: "quarter", 5: "fifth", 8: "eighth", 9: "ninth", 12: "twelfth", 20: "twentieth", 21: "twenty-first", 22: "twenty-second", 23: "twenty-third", 24: "twenty-fourth" };
const partWord = (denominator: number, many: boolean): string => (denominator === 2 ? (many ? "halves" : "half") : `${PART[denominator] ?? `${numberWord(denominator)}th`}${many ? "s" : ""}`);
export const fractionWords = ({ numerator, denominator }: Fraction): string => `${numberWord(numerator)}-${partWord(denominator, numerator !== 1)}`;
const sentence = (text: string): string => text[0].toUpperCase() + text.slice(1);

// ── The facts each picture is drawn from ─────────────────────────────────────────────────────
export function fractionFacts({ left, right }: PictureOf<"COMPARE_FRACTIONS">) {
  const pieces = (left.denominator * right.denominator) / gcd(left.denominator, right.denominator);
  const inPieces = (f: Fraction) => (f.numerator * pieces) / f.denominator;
  return { pieces, left: inPieces(left), right: inPieces(right), relation: compare(left, right) };
}
export const boxValue = ({ boxes, extra, total }: PictureOf<"SOLVE_ON_A_BALANCE">): number => (total - extra) / boxes;

/** Problems the schema alone cannot see. Empty means the picture can be drawn and is true. */
export function pictureProblems(picture: Picture): string[] {
  if (picture.kind === "COMPARE_FRACTIONS") return [
    ...([picture.left, picture.right].some((f) => f.numerator >= f.denominator) ? ["picture_fraction_not_less_than_one"] : []),
    ...(picture.left.denominator === picture.right.denominator ? ["picture_pieces_already_equal"] : []),
    ...(fractionFacts(picture).pieces > MAX_PIECES ? ["picture_too_many_pieces"] : []),
  ];
  if (picture.kind === "SOLVE_ON_A_BALANCE") return Number.isInteger(boxValue(picture)) && boxValue(picture) >= 1 && boxValue(picture) <= 9 ? [] : ["picture_box_not_a_whole_number_1_to_9"];
  return [];
}

/** The sentences, in order. The question is asked before the last one. */
export function pictureSteps(picture: Picture): readonly PictureStep[] {
  switch (picture.kind) {
    case "COMPARE_FRACTIONS": {
      const { left, right } = picture, facts = fractionFacts(picture);
      const same = (f: Fraction, count: number): PictureStep => {
        const cut = { numerator: count, denominator: facts.pieces };
        return f.denominator === facts.pieces ? { say: `The other bar already shows ${fractionWords(f)}.`, tex: fractionTex(f) }
          : { say: `${sentence(fractionWords(f))} is the same as ${fractionWords(cut)}.`, tex: `${fractionTex(f)} = ${fractionTex(cut)}` };
      };
      // The bar that needs cutting is always described first, so "the other bar" is clear.
      const told = [same(left, facts.left), same(right, facts.right)];
      const words = { ">": "is greater than", "<": "is less than", "=": "is equal to" }[facts.relation];
      return [
        { say: `Which is greater, ${fractionWords(left)} or ${fractionWords(right)}?`, tex: `${fractionTex(left)} \\;?\\; ${fractionTex(right)}` },
        { say: `Cut both bars into ${partWord(facts.pieces, true)}, so every piece is the same size.`, tex: `${fractionTex(left)} \\;?\\; ${fractionTex(right)}` },
        ...(left.denominator === facts.pieces ? told.reverse() : told),
        { say: `So ${fractionWords(left)} ${words} ${fractionWords(right)}.`, tex: `${fractionTex(left)} ${facts.relation} ${fractionTex(right)}` },
      ];
    }
    case "SOLVE_ON_A_BALANCE": {
      const { boxes, extra, total } = picture, x = boxValue(picture), rest = total - extra;
      return [
        { say: `${sentence(numberWord(boxes))} x plus ${numberWord(extra)} equals ${numberWord(total)}.`, tex: `${boxes}x + ${extra} = ${total}` },
        { say: "Each box hides the same number. We call it x.", tex: `${boxes}x + ${extra} = ${total}` },
        { say: `Subtract ${numberWord(extra)} from both sides.`, tex: `${boxes}x + ${extra} - ${extra} = ${total} - ${extra}` },
        { say: `Now ${numberWord(boxes)} x equals ${numberWord(rest)}.`, tex: `${boxes}x = ${rest}` },
        { say: `Divide both sides by ${numberWord(boxes)}.`, tex: `${boxes}x \\div ${boxes} = ${rest} \\div ${boxes}` },
        { say: `So x equals ${numberWord(x)}.`, tex: `x = ${x}` },
      ];
    }
    case "PHOTOSYNTHESIS": return [
      { say: "Plants make their own food. This is called photosynthesis." },
      { say: "Chlorophyll, the green colour in the leaf, takes in sunlight.", text: "sunlight" },
      { say: "Carbon dioxide from the air goes in through tiny holes.", text: "sunlight + carbon dioxide" },
      { say: "Water comes up from the soil, through the roots and the stem.", text: "sunlight + carbon dioxide + water" },
      { say: "The leaf uses the sunlight to turn them into glucose, a sugar.", text: "carbon dioxide + water → glucose" },
      { say: "It also gives out oxygen through the tiny holes, called stomata.", text: "carbon dioxide + water → glucose + oxygen" },
    ];
    case "ATOMS_REARRANGE": return [
      { say: "Here are two hydrogen molecules and one oxygen molecule.", tex: "2\\mathrm{H_2} + \\mathrm{O_2}" },
      { say: "Count the atoms: four hydrogen and two oxygen.", tex: "2\\mathrm{H_2} + \\mathrm{O_2}" },
      { say: "When hydrogen burns, these molecules break apart.", tex: "2\\mathrm{H_2} + \\mathrm{O_2} \\rightarrow \\;?" },
      { say: "The atoms join in a new way and make two water molecules.", tex: "2\\mathrm{H_2} + \\mathrm{O_2} \\rightarrow 2\\mathrm{H_2O}" },
      { say: "Count again: four hydrogen and two oxygen. No atom is lost.", tex: "2\\mathrm{H_2} + \\mathrm{O_2} \\rightarrow 2\\mathrm{H_2O}" },
    ];
  }
}

/** One question before the last sentence. Formative: feedback on the page only, never scored or saved. */
export function pictureQuestion(picture: Picture): PictureQuestion {
  switch (picture.kind) {
    case "COMPARE_FRACTIONS": {
      const { left, right } = picture, facts = fractionFacts(picture), piece = partWord(facts.pieces, true);
      const counted = `Look at the pieces: ${facts.left} ${piece} and ${facts.right} ${piece}.`;
      return { prompt: "Which is greater?", options: [
        { text: `${left.numerator}/${left.denominator}`, correct: facts.relation === ">", feedback: counted },
        { text: `${right.numerator}/${right.denominator}`, correct: facts.relation === "<", feedback: counted },
        { text: "They are equal", correct: facts.relation === "=", feedback: counted },
      ] };
    }
    case "SOLVE_ON_A_BALANCE": {
      const { boxes, extra, total } = picture, x = boxValue(picture), rest = total - extra;
      const test = (value: number) => `${boxes} × ${value} + ${extra} = ${boxes * value + extra}.`;
      const near = x === 1 ? 4 : x - 1;
      return { prompt: "What number is in one box?", options: [
        { text: String(near), correct: false, feedback: `Try it: ${test(near)} We need ${total}.` },
        { text: String(rest), correct: false, feedback: `${rest} is what all ${boxes} boxes hold together. Share it equally.` },
        { text: String(x), correct: true, feedback: test(x) },
      ].sort((a, b) => Number(a.text) - Number(b.text)) };
    }
    case "PHOTOSYNTHESIS": return { prompt: "Which gas do you think comes out of the leaf?", options: [
      { text: "Carbon dioxide", correct: false, feedback: "The leaf took carbon dioxide in to make food." },
      { text: "Oxygen", correct: true, feedback: "We breathe oxygen." },
      { text: "Glucose", correct: false, feedback: "Glucose is the food. It is a sugar, not a gas." },
    ] };
    case "ATOMS_REARRANGE": return { prompt: "How many atoms are there now?", options: [
      { text: "2", correct: false, feedback: "There are 2 molecules. Count the atoms inside them." },
      { text: "4", correct: false, feedback: "That counts only the hydrogen. Count the oxygen too." },
      { text: "6", correct: true, feedback: "4 hydrogen and 2 oxygen, the same as before." },
    ] };
  }
}

/** About how long a sentence takes to say, in seconds. The picture moves at this pace; the sound decides when it ends. */
export const speakingSeconds = (say: string): number => Math.max(1.6, say.split(/\s+/).length / 2.3) + 0.5;
export const pictureSeconds = (picture: Picture): number => Math.ceil(pictureSteps(picture).reduce((sum, step) => sum + speakingSeconds(step.say), 0));
export const pictureTextAlternative = (picture: Picture): string => pictureSteps(picture).map((step) => step.say).join(" ");
